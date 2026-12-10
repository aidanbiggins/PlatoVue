// guidance-11: a help drawer lists the keys that work on its page, from the
// one shortcut list the page finder shows.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { HelpDrawer } from '../../common/HelpDrawer';
import { KEYBOARD_SHORTCUTS, shortcutsFor } from '../keyboardShortcuts';
import { commandCenterHelp } from '../../../help/pageHelp';

describe('help drawer shortcuts', () => {
  it('Command Center lists undo, find a page and fold the sidebar; the calendar lists its week keys', () => {
    const cc = commandCenterHelp(45) as { shortcuts?: Array<{ keys: string; action: string }> };
    expect(cc.shortcuts).toEqual([
      { keys: '⌘Z / Ctrl+Z', action: 'Undo the action you just marked done' },
      { keys: '⌘K / Ctrl+K', action: 'Find a page, role or person' },
      { keys: '⌘B / Ctrl+B', action: 'Fold or open the sidebar' },
    ]);
    expect(shortcutsFor('Interview calendar')).toEqual([{ keys: '← →', action: 'Previous or next week' }]);
    // Every listed key is one the finder shows.
    for (const s of cc.shortcuts ?? []) expect(KEYBOARD_SHORTCUTS.some(k => k.keys === s.keys && k.action === s.action)).toBe(true);
  });

  it('renders a Keyboard shortcuts section only when the page has some', () => {
    const base = { whatYouSee: 'x', howItWorks: 'y', whatToLookFor: [], watchOutFor: [] };
    const { rerender } = render(<HelpDrawer isOpen onClose={() => {}} title="Interview calendar" content={{ ...base, shortcuts: shortcutsFor('Interview calendar') }} />);
    expect(screen.getByText('Keyboard shortcuts')).toBeTruthy();
    expect(screen.getByText('← →')).toBeTruthy();
    expect(screen.getByText('Previous or next week')).toBeTruthy();
    rerender(<HelpDrawer isOpen onClose={() => {}} title="Overview" content={base} />);
    expect(screen.queryByText('Keyboard shortcuts')).toBeNull();
  });
});
