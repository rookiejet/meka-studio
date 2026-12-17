import type { Schema } from '../api/client';
import type { Gateway } from '../api/gateway';
import { canonicalWsl, isRoot, isWindows, isWslPath, within } from '../files/paths';
import type { SessionShell } from '../components/ui/session-shells';
import { compareNames, isFolder } from '../files/tree-model';

type Entry = Gateway['Entry'];

const driveRoot = /^[A-Za-z]:[\\/]$/;
const homeStart = /^~(?:[\\/]|$)/;

function trimSeparators(path: string) {
  const trimmed = path.trim();
  if (trimmed.length <= 1 || driveRoot.test(trimmed)) return trimmed;
  return trimmed.replace(/[\\/]+$/, '') || trimmed.slice(0, 1);
}

/** Distinct working directories of the given sessions, most recently updated first. */
export function recentDirectories(
  sessions: Pick<Schema['SessionResponse'], 'working_directory' | 'updated_at'>[],
  limit = 6,
) {
  const time = (value: string) => Date.parse(value) || 0;
  const directories = new Set<string>();
  // Array.prototype.sort is stable, so equal timestamps keep the server's order.
  for (const session of [...sessions].sort((a, b) => time(b.updated_at) - time(a.updated_at))) {
    const path = session.working_directory ? trimSeparators(session.working_directory) : '';
    if (path) directories.add(path);
    if (directories.size >= limit) break;
  }
  return [...directories];
}

/**
 * The shell a session opened with `directory` settles on, for a new conversation's picker:
 * a WSL directory takes a WSL shell, a native one takes `host`, and no folder names
 * leaves the pick unset. `picked` is what the user named themselves: it stands over both,
 * so picking `wsl` and then a Windows folder keeps the ask rather than silently settling
 * on `host` behind it.
 */
export function shellForDirectory(directory: string, picked: string): string {
  if (picked) return picked;
  return isWslPath(directory) ? 'wsl' : '';
}

/**
 * What a new conversation's session is created with, now that a folder pick may have changed
 * the shell it settles on: the folder as picked, and a shell only where the pick names one —
 * an explicitly picked shell, or the `wsl` a WSL folder settles on, never a native folder's
 * implicit `host`. Sending the settlement with the folder keeps the pair Meka joins itself:
 * a `wsl` shell over a native folder is refused by its door, and its own turn-1 context
 * would then name the native folder under a WSL shell, as `shell_execute` requires a WSL start.
 */
export function newSessionSetup(
  settings: { workingDirectory: string; shell: string },
  settled: string,
): { workingDirectory: string | undefined; shell: SessionShell | undefined } {
  return {
    workingDirectory: settings.workingDirectory.trim() || undefined,
    shell: (settings.shell || settled || undefined) as SessionShell | undefined,
  };
}

/** Splits a server path into its final component and the directory containing it. */
export function directoryLabel(path: string) {
  const trimmed = trimSeparators(path);
  if (trimmed.length <= 1 || driveRoot.test(trimmed)) return { name: trimmed, parent: '' };
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (index < 0) return { name: trimmed, parent: '' };
  return {
    name: trimmed.slice(index + 1),
    parent: trimmed.slice(0, index) || trimmed.slice(0, 1),
  };
}

export function sameDirectory(a: string, b: string) {
  return trimSeparators(a) === trimSeparators(b);
}

/**
 * `path` in the one spelling Meka persists for a WSL directory, `\\wsl.localhost\<distro>\…`,
 * whatever alias it came by (`\\wsl$\…`, `//wsl.localhost/…`); a native path goes on as it came.
 * A chooser's pick is named this way so the settlement meets the spelling the row will carry.
 */
export function canonicalWslDirectory(path: string): string {
  return isWslPath(path) ? canonicalWsl(path) : path;
}

/**
 * A path being typed, split where its folders end: the folder to list, as typed, and the start of
 * a name in it. None for text Meka could not take, which is neither absolute nor from `~`. A name
 * of `.` or `..` is a folder of its own.
 */
export function typedPath(text: string): { folder: string; name: string } | undefined {
  const typed = text.trim();
  if (!isWindows(typed) && !typed.startsWith('/') && !homeStart.test(typed)) return undefined;
  // After `~`, `\` separates only where the path starts `~\`, as Files reads such a path.
  const backslash = isWindows(typed) || typed.startsWith('~\\');
  let index = typed.length - 1;
  while (index >= 0 && typed[index] !== '/' && !(backslash && typed[index] === '\\')) index--;
  const name = typed.slice(index + 1);
  if (index < 0 || name === '.' || name === '..') return { folder: typed, name: '' };
  return { folder: typed.slice(0, index + 1), name };
}

/**
 * The path `text` names, typed in the folder `base`: itself where it starts from a root or `~`,
 * else within `base`; `base` itself, as a folder, where nothing is typed.
 */
export function typedWithin(base: string, text: string): string {
  const typed = text.trim();
  if (typed && typedPath(typed)) return typed;
  const end = base.at(-1);
  const windows = isWindows(base);
  const folder = end === '/' || end === '\\' ? base : `${base}${windows ? '\\' : '/'}`;
  return folder + (windows ? typed.replaceAll('/', '\\') : typed);
}

/**
 * The folders among `entries` whose names start with `name`, case aside, in the order Files shows
 * them. Hidden ones are among them only once a name is typed.
 */
export function folderChoices(entries: readonly Entry[], name: string): Entry[] {
  const start = name.toLowerCase();
  return entries
    .filter(
      (entry) =>
        isFolder(entry) && (name ? entry.name.toLowerCase().startsWith(start) : !entry.hidden),
    )
    .sort((a, b) => compareNames(a.name, b.name));
}

/** Whether a folder named `name` is among `entries`, its case aside on Windows, as there. */
export function hasFolder(entries: readonly Entry[], name: string, windows: boolean): boolean {
  const same = windows
    ? (other: string) => other.toLowerCase() === name.toLowerCase()
    : (other: string) => other === name;
  return entries.some((entry) => isFolder(entry) && same(entry.name));
}

/** `path` as people read it, from `~` where it is within the home folder `home`. */
export function fromHome(path: string, home: string | undefined): string {
  if (!home || isRoot(home)) return path;
  const base = home.replace(/[\\/]+$/, '');
  return within(path, base) ? `~${path.slice(base.length)}` : path;
}

/**
 * Whether the chooser may offer a WSL distribution as where a session will run. The distro must
 * be one Meka advertises and Studio must be able to list its share — and Studio and Meka must
 * be known to see one filesystem, which the desktop app knows of its sidecar and a standalone
 * deployment has its operator confirm. A listing that happens to name the same distribution is
 * not that knowledge; without it a WSL directory is paste-only, for Meka to validate.
 */
export function wslOffered({
  advertised,
  reachable,
  shared,
}: {
  /** The distributions Meka's discovery names, if any. */
  advertised: readonly string[] | undefined;
  /** Whether Studio lists the share of a distribution it is offered, among its roots. */
  reachable: boolean;
  /** Whether Studio and Meka are known to see one filesystem. */
  shared: boolean;
}): boolean {
  return Boolean(advertised?.length) && reachable && shared;
}

/**
 * Where a POSIX path typed inside `root`, one WSL distribution's share, lands: the corresponding
 * UNC path in the one spelling. `undefined` where it cannot be addressed — it is not absolute
 * POSIX text, or it holds a character no path may.
 */
export function posixInRoot(root: string, posix: string): string | undefined {
  if (!posix.startsWith('/')) return undefined;
  if ([...posix].some((character) => character.charCodeAt(0) < 0x20)) return undefined;
  return canonicalWsl(`${root}/${posix}`);
}
