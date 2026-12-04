import { useMemo, useState, type ReactNode } from 'react';
import { Command } from 'lucide-react';
import type { Schema } from '../api/client';
import { toolSummary } from '../session/tool-summary';
import { Json } from './common';
import { toolIconKey, toolIcons } from './tool-icons';
import { FilesLink } from './files-link';
import { toolPath } from '../files/paths';

/** Calls whose cards were opened, by session, turn and call, kept as a turn moves to history. */
const opened = new Set<string>();
/** The most calls remembered so; those opened longest ago go first. */
const REMEMBERED = 500;

export function ToolCard({
  call,
  position,
  name,
  input,
  displaySummary,
  status,
  isError,
  preview,
  link,
  children,
}: {
  /** The call, the same live and saved, so a card opened live is open in history too. */
  call?: string | undefined;
  /** The history position of the message that made the call, when saved. */
  position?: number | undefined;
  name: string;
  input: unknown;
  displaySummary?: string | undefined;
  status: string;
  isError: boolean;
  /** What shows under the call, opened or not: the change an edit makes. */
  preview?: ReactNode;
  /** Where the call leads, beside its arguments, as a file's does to Files. */
  link?: ReactNode;
  children: ReactNode;
}) {
  const summary = useMemo(
    () => toolSummary(name, input, displaySummary),
    [name, input, displaySummary],
  );
  const Icon = toolIcons[toolIconKey(name)] ?? Command;
  const path = toolPath(name, input);
  const [open, setOpen] = useState(() => call !== undefined && opened.has(call));
  const card = (
    <details
      className={`tool-card ${isError ? 'tool-error' : ''}`}
      data-position={position}
      open={open}
      onToggle={(event) => {
        const now = event.currentTarget.open;
        if (call !== undefined) {
          opened.delete(call);
          if (now) opened.add(call);
          if (opened.size > REMEMBERED) opened.delete(opened.values().next().value!);
        }
        setOpen(now);
      }}
    >
      <summary>
        <Icon className="tool-symbol" size={14} aria-hidden="true" />
        <span className="tool-call-label">
          <span className="tool-name" title={name}>
            {name}
          </span>
          {summary && (
            <span className="tool-argument" title={summary}>
              <code>{summary}</code>
            </span>
          )}
        </span>
        <span className="badge tool-state">{status}</span>
      </summary>
      <div className="tool-details">
        <div className="tool-section">
          <div className="tool-section-heading">
            <h4>Arguments</h4>
            {path && <FilesLink path={path} />}
            {link}
          </div>
          <Json value={input} />
        </div>
        {children}
      </div>
    </details>
  );
  if (!preview) return card;
  return (
    <div className="tool-card-frame">
      {card}
      {preview}
    </div>
  );
}

/** One entry of a session's tool catalog: what the tool takes, and the command routes it offers. */
export function ToolCatalogEntry({ tool }: { tool: Schema['ToolView'] }) {
  return (
    <article className="tool-catalog-entry">
      <h3>
        {tool.name} <span className="badge">{tool.required_permission}</span>
        {tool.deferred && <span className="badge">Deferred</span>}
      </h3>
      <p>{tool.description}</p>
      {tool.routes?.length ? (
        <div className="card-meta">
          {/* Each route as the configuration states it: what a call names and what it takes,
              never a credential, an address, or whether the target answers. */}
          {tool.routes.map((route) => (
            <span className="tag" key={`${route.route} ${route.alias}`}>
              <code>{route.route}</code>
              {` · ${route.alias} · ${route.required_permission}`}
              {route.required_network ? ` · ${route.required_network} network` : null}
            </span>
          ))}
        </div>
      ) : null}
    </article>
  );
}
