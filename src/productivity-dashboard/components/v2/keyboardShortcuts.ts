/**
 * The keys PlatoVue answers to. The page finder's shortcuts view lists them
 * all; a page's help drawer lists the ones that work on it (shortcutsFor).
 * Kept apart from the finder index so a help drawer does not import the
 * sidebar.
 */
export const KEYBOARD_SHORTCUTS: ReadonlyArray<{ keys: string; action: string; where: string }> = [
  { keys: '⌘K / Ctrl+K', action: 'Find a page, role or person', where: 'Anywhere' },
  { keys: '⌘B / Ctrl+B', action: 'Fold or open the sidebar', where: 'Anywhere' },
  { keys: 'Esc', action: 'Close a drawer, sheet or dialog', where: 'Anywhere' },
  { keys: '↑ ↓ then Enter', action: 'Pick a result', where: 'Find' },
  { keys: 'Space', action: 'Pick up a row, or put it down', where: 'Customize navigation' },
  { keys: 'Arrow keys', action: 'Move the picked-up row', where: 'Customize navigation' },
  { keys: 'Esc', action: 'Put the row back where it was', where: 'Customize navigation' },
  { keys: '← →', action: 'Previous or next week', where: 'Interview calendar' },
  { keys: '⌘Z / Ctrl+Z', action: 'Undo the action you just marked done', where: 'Command Center' },
  { keys: 'Enter', action: 'Send your question', where: 'Ask PlatoVue' },
];

/** The shortcuts listed for one page: its own, then the chosen app-wide ones, as a help drawer shows them. */
export function shortcutsFor(where: string, anywhere: readonly string[] = []): Array<{ keys: string; action: string }> {
  return [
    ...KEYBOARD_SHORTCUTS.filter(shortcut => shortcut.where === where),
    ...KEYBOARD_SHORTCUTS.filter(shortcut => shortcut.where === 'Anywhere' && anywhere.includes(shortcut.keys)),
  ].map(({ keys, action }) => ({ keys, action }));
}
