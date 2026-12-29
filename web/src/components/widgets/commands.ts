// Command model and matching for the command palette (AIROID-owned).
import type { IconName } from '../icons';

export interface Command {
  id: string;
  label: string;
  group: string;
  icon?: IconName;
  hint?: string;
  /** Extra words that should match (e.g. a device's type). */
  keywords?: string;
  run: () => void;
}

export function filterCommands(commands: readonly Command[], query: string): Command[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...commands];
  const words = q.split(/\s+/);
  return commands.filter((c) => {
    const hay = `${c.label} ${c.group} ${c.keywords ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
