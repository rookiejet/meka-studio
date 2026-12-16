import { useRef, useState } from 'react';
import { useConnection, useRuntime } from '../connections/context';
import { UncertainMutationError, type Schema } from '../api/client';
import type { ComposerOptions } from '../session/controller';
import { emptyComposerOptions, remainingComposerOptions } from '../session/composer-options';
import { shellForDirectory } from './working-directory';

export interface NewSessionSettings {
  workingDirectory: string;
  profile: string;
  project: string;
  permission: string;
  approvals: string;
  /**
   * The shell a new session runs its commands in, as picked here. Empty names no pick: the folder
   * settles it (`wsl` for a WSL folder, none — Meka's default — for a native one), and the pick
   * shows that settlement without becoming one, so changing the folder re-settles it.
   */
  shell: string;
}

/** What a new session has, whatever it is set up like: a folder, or a project, '' for none. */
export type NewSessionSetup = Partial<
  Pick<NewSessionSettings, 'workingDirectory' | 'project' | 'shell'>
>;

/**
 * The folder a new conversation works in: the one `chosen`, else Meka's default, else the home
 * folder, where Meka does not say which.
 */
export function newConversationFolder(chosen: string, defaultFolder: string | null | undefined) {
  return chosen || defaultFolder || '~';
}

/** Where what a new conversation in `folder` has open is kept, apart from any session's. */
export function newConversationPlace(folder: string) {
  return `new:${folder}`;
}

const serverDefaults: NewSessionSettings = {
  workingDirectory: '',
  profile: '',
  project: '',
  permission: '',
  approvals: '',
  shell: '',
};

export function useNewConversation(onCreated: (id: string) => void) {
  const { api, controller, connection, info } = useConnection();
  const runtime = useRuntime();
  const [settings, setSettings] = useState(serverDefaults);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [uncertain, setUncertain] = useState(false);
  const pending = useRef(false);
  const uncertainRef = useRef(false);
  const active = () => runtime.getSnapshot().controller === controller;
  async function start(message: string, options: ComposerOptions) {
    if (
      pending.current ||
      uncertainRef.current ||
      !api ||
      !controller ||
      !connection ||
      !info?.scopes.includes('sessions:w') ||
      (!message.trim() && !options.images.length && !options.skill)
    )
      return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    let session: Schema['SessionResponse'];
    try {
      // The shell sent with the folder is the one the folder settles on where none was picked —
      // `wsl` for a WSL folder — so the pair Meka admits cannot disagree, and a native folder
      // still sends none, leaving Meka's configured default to settle it.
      const folder = settings.workingDirectory.trim();
      const shell = settings.shell || (folder ? shellForDirectory(folder, '') : '');
      session = await api.mutate<Schema['SessionResponse']>('POST', '/v1/sessions', {
        ...(folder ? { working_directory: folder } : {}),
        ...(settings.profile ? { profile: settings.profile } : {}),
        ...(settings.project ? { project: settings.project } : {}),
        ...(settings.permission ? { permission: settings.permission } : {}),
        ...(shell ? { shell } : {}),
        ...(settings.approvals ? { approvals: settings.approvals === 'true' } : {}),
        capabilities: {
          // Reasoning renders collapsed, so there is no reason to withhold it from this client.
          supports_reasoning_stream: true,
          // This client can always answer approvals; whether calls ask is the approval mode's
          // choice. Declining here would only refuse calls while the attending feed reconnects.
          supports_permission_prompts: true,
          // A turn runs on after its tab closes, so its approval prompts wait for someone to
          // come back rather than being refused while nobody attends.
          answers_prompts_on_return: true,
          // An MCP server's question waits in the approval tray, as an approval does.
          supports_elicitation: true,
        },
      } satisfies Schema['CreateSessionRequest']);
    } catch (failure) {
      if (active()) {
        setError(failure);
        uncertainRef.current = failure instanceof UncertainMutationError;
        setUncertain(uncertainRef.current);
      }
      return;
    } finally {
      pending.current = false;
      if (active()) setBusy(false);
    }
    // A session started on a hidden project lists it with the others again.
    runtime.storage.showProject(session.project);
    if (!active()) return;
    // Transfer the draft before navigating. A failed first turn stays in this session.
    runtime.storage.saveDraft(connection.id, session.id, message);
    // The side panel too, where one was opened or closed; the next new conversation shows Files.
    const place = newConversationPlace(
      newConversationFolder(settings.workingDirectory, info.default_working_directory),
    );
    const panel = runtime.storage.workspace(place)?.panel;
    if (panel !== undefined) {
      runtime.storage.savePanel(session.id, panel);
      runtime.storage.savePanel(place, undefined);
    }
    controller.saveDraft(session.id, options);
    const admission = controller.submitInitialMessage(session, message, options);
    controller.saveDraft(
      'new',
      remainingComposerOptions(controller.draft('new') ?? emptyComposerOptions, options),
    );
    onCreated(session.id);
    void runtime.queries.invalidateQueries();
    void admission
      .then((accepted) => {
        if (!accepted || !active()) return;
        runtime.storage.clearSubmittedDraft(connection.id, session.id, message);
        controller.saveDraft(
          session.id,
          remainingComposerOptions(controller.draft(session.id) ?? emptyComposerOptions, options),
        );
      })
      .catch((failure: unknown) => {
        if (active()) setError(failure);
      });
    return session.id;
  }
  /** Sets a new session up like `session`, or with the server's defaults without one, then as
   * `setup` says. Only the message and its images stay. */
  function prepare(session?: Schema['SessionResponse'], setup: NewSessionSetup = {}) {
    setSettings({
      ...(session
        ? {
            workingDirectory: session.working_directory ?? '',
            profile: session.profile,
            project: session.project,
            permission: session.permission ?? '',
            approvals: String(session.approvals),
            shell: session.shell ?? '',
          }
        : serverDefaults),
      ...(setup.workingDirectory ? { workingDirectory: setup.workingDirectory } : {}),
      ...(setup.project !== undefined ? { project: setup.project } : {}),
      ...(setup.shell !== undefined ? { shell: setup.shell } : {}),
    });
    if (!controller) return;
    // A skill goes with the message it was picked for, so it is not carried over.
    const like = session && controller.draft(session.id);
    controller.saveDraft('new', {
      ...emptyComposerOptions,
      ...(like ? { mode: like.mode, retention: like.retention, source: like.source } : {}),
      images: controller.draft('new')?.images ?? [],
    });
  }
  return {
    settings,
    setSettings,
    prepare,
    busy,
    error,
    uncertain,
    start,
    acknowledge: () => {
      uncertainRef.current = false;
      setUncertain(false);
      setError(undefined);
    },
  };
}

export type NewConversationState = ReturnType<typeof useNewConversation>;
