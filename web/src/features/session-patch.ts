import type { Schema } from '../api/client';

/** What a session settings form changed: only the fields that differ from where they started. */
export function sessionPatch(
  initial: Pick<
    Schema['SessionResponse'],
    'working_directory' | 'project' | 'approvals' | 'permission' | 'profile' | 'shell'
  >,
  draft: {
    workingDirectory: string;
    project: string;
    approvals: boolean;
    permission: string | null | undefined;
    profile: string;
    /** The picked shell; blank when the session's record stated none to pick from. */
    shell: string | null | undefined;
  },
): Schema['PatchSessionRequest'] {
  return {
    ...(draft.permission && draft.permission !== initial.permission
      ? { permission: draft.permission }
      : {}),
    ...(draft.profile !== initial.profile ? { profile: draft.profile } : {}),
    ...(draft.shell && draft.shell !== initial.shell ? { shell: draft.shell } : {}),
    ...(draft.workingDirectory !== (initial.working_directory ?? '')
      ? { working_directory: draft.workingDirectory }
      : {}),
    ...(draft.project !== initial.project ? { project: draft.project } : {}),
    ...(draft.approvals !== initial.approvals ? { approvals: draft.approvals } : {}),
  };
}
