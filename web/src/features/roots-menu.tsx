import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, HardDrive, TriangleAlert } from 'lucide-react';
import type { Gateway } from '../api/gateway';
import { useGateway } from '../connections/context';
import { Button } from '../components/ui/button';
import { useOverlayPadding } from '../components/visual-viewport';
import { isSameRoot } from '../files/paths';

/** The root folders as `/api/files/roots` reports them. */
export type Roots = Gateway['Roots'];
export type Root = Gateway['Root'];

const ROOTS = '/api/files/roots';

/**
 * The menu of root folders, to show another one: every native root, and the WSL distributions'
 * shares where they are offered. One menu, shared by Files and the directory chooser. A
 * discovery that could not list the distributions says so beside the roots it still has — the
 * listing is never taken away for it.
 */
export function RootsMenu({
  path,
  onGo,
  includeWsl = true,
  wslDistributions,
}: {
  path: string;
  onGo: (path: string) => void;
  /**
   * Whether WSL distribution roots are offered. Files offers them wherever Studio's user can
   * read them; a session chooser offers them only where Studio and Meka are known to see one
   * filesystem, since choosing one names where Meka will run.
   */
  includeWsl?: boolean;
  /**
   * The distributions to offer, when a chooser names the distros Meka advertises; every
   * distribution's share when it is left out.
   */
  wslDistributions?: readonly string[] | undefined;
}) {
  const collisionPadding = useOverlayPadding();
  const roots = useGateway<Roots>(ROOTS);
  const all = roots.data?.roots ?? [];
  const shown = all.filter(
    (root) =>
      root.kind !== 'wsl' ||
      (includeWsl &&
        (!wslDistributions || wslDistributions.some((name) => root.distribution === name))),
  );
  const wslError = includeWsl ? roots.data?.wsl_error : undefined;
  if (shown.length < 2 && !wslError) return null;
  const current = shown.find((root) => isSameRoot(path, root.path))?.path ?? '';
  return (
    <DropdownMenu.Root
      modal={false}
      onOpenChange={(open) => {
        if (open) void roots.refetch();
      }}
    >
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label="Roots" title="Root folders">
          <HardDrive size={14} />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="menu-panel drives-menu"
          align="start"
          sideOffset={4}
          collisionPadding={collisionPadding}
        >
          <DropdownMenu.RadioGroup value={current} onValueChange={onGo}>
            {shown.map((root) => (
              <DropdownMenu.RadioItem key={root.path} className="menu-item" value={root.path}>
                {root.label}
                <DropdownMenu.ItemIndicator className="menu-item-hint">
                  <Check size={14} />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
          {wslError && (
            <>
              <DropdownMenu.Separator className="menu-separator" />
              <DropdownMenu.Label className="directory-section">
                <TriangleAlert size={12} aria-hidden="true" /> WSL distributions unavailable:{' '}
                {wslError}
              </DropdownMenu.Label>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
