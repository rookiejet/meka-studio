import * as Select from '@radix-ui/react-select';
import { Box, Check, ChevronDown, Container, SquareTerminal, type LucideIcon } from 'lucide-react';
import { useOverlayPadding } from '../visual-viewport';
import { SESSION_SHELLS, type SessionShell } from './session-shells';

const shellInfo: Record<SessionShell, { Icon: LucideIcon; description: string }> = {
  host: { Icon: SquareTerminal, description: 'The native host shell' },
  managed: { Icon: Box, description: 'The bounded WSL runner target' },
  wsl: { Icon: Container, description: 'The native Linux shell of the default WSL distribution' },
};

function ShellIcon({ value }: { value: string | undefined }) {
  const Icon =
    (value && value in shellInfo ? shellInfo[value as SessionShell] : undefined)?.Icon ??
    SquareTerminal;
  return <Icon size={14} aria-hidden="true" />;
}

export function ShellSelect({
  value,
  disabled,
  busy = false,
  locked = false,
  onChange,
}: {
  value: string | undefined;
  disabled: boolean;
  busy?: boolean;
  locked?: boolean;
  onChange: (shell: string) => void;
}) {
  const collisionPadding = useOverlayPadding();
  // A pre-shell Meka states no shell, and its request types refuse the field: offer nothing
  // rather than a picker whose every pick would 422. The settled shell appears here once seen.
  if (!value) return null;
  return (
    <Select.Root value={value} onValueChange={onChange} disabled={disabled}>
      <Select.Trigger
        className="shell-trigger"
        aria-label="Session shell"
        aria-busy={busy || undefined}
        data-saving={busy || undefined}
        title={`Session shell: ${value}${locked ? ' (available when idle)' : ''}`}
      >
        <span className="composer-select-label">
          <ShellIcon value={value} />
          <Select.Value />
        </span>
        <Select.Icon className="composer-select-chevron">
          <ChevronDown size={14} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          className="profile-popup"
          aria-label="Session shell options"
          position="popper"
          side="top"
          align="end"
          sideOffset={6}
          collisionPadding={collisionPadding}
        >
          <Select.Viewport>
            {SESSION_SHELLS.map((shell) => {
              const { Icon, description } = shellInfo[shell];
              return (
                <Select.Item
                  className="composer-select-option"
                  key={shell}
                  value={shell}
                  title={description}
                >
                  <span className="composer-select-label">
                    <Icon size={14} aria-hidden="true" />
                    <Select.ItemText>{shell}</Select.ItemText>
                  </span>
                  <Select.ItemIndicator className="composer-select-check">
                    <Check size={14} />
                  </Select.ItemIndicator>
                </Select.Item>
              );
            })}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
