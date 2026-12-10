/**
 * A settings card on a phone: its occasional tools sit in one ⋯ beside the
 * title, and only what stays visible (the main action, a status) is a row
 * under it. Wider screens keep the row of buttons on the right.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SettingsSection } from '../SettingsSection';

const mockPhone = jest.fn();
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone() }));

const openMenu = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for Stage targets' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

function card(onReset: () => void) {
  return (
    <SettingsSection
      title="Stage targets"
      description="How long a candidate may wait."
      actions={<button type="button" onClick={onReset}>Reset to defaults</button>}
      phoneActions={<span>Connected</span>}
      moreItems={[{ label: 'Reset response targets…', onSelect: onReset }]}
    >
      <p>Body</p>
    </SettingsSection>
  );
}

describe('SettingsSection on a phone', () => {
  test('the occasional tool moves into the ⋯ beside the title; phone actions replace the wide ones', async () => {
    mockPhone.mockReturnValue(true);
    const onReset = jest.fn();
    render(card(onReset));
    expect(screen.queryByRole('button', { name: 'Reset to defaults' })).toBeNull();
    expect(screen.getByText('Connected')).toBeTruthy();
    // The ⋯ shares the title's row.
    const title = screen.getByRole('heading', { name: 'Stage targets' });
    const more = screen.getByRole('button', { name: 'More for Stage targets' });
    expect(title.parentElement?.parentElement).toBe(more.parentElement);
    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'Reset response targets…' }));
    await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1));
  });

  test('no ⋯ and the same row of buttons from 768px up', () => {
    mockPhone.mockReturnValue(false);
    render(card(jest.fn()));
    expect(screen.getByRole('button', { name: 'Reset to defaults' })).toBeTruthy();
    expect(screen.queryByText('Connected')).toBeNull();
    expect(screen.queryByRole('button', { name: /^More for/ })).toBeNull();
  });

  test('phone actions alone still stack under the title, at every phone width', () => {
    mockPhone.mockReturnValue(true);
    render(<SettingsSection title="ATS stage mappings" actions={<button type="button">Match by name</button>} phoneActions={<button type="button">Match by name</button>}><p>Body</p></SettingsSection>);
    // No box between the title and its card sets the wide side-by-side row.
    const section = screen.getByRole('region', { name: 'ATS stage mappings' });
    const sideBySide: string[] = [];
    for (let el = screen.getByRole('heading', { name: 'ATS stage mappings' }).parentElement; el && el !== section; el = el.parentElement) {
      if (el.className.includes('sm:flex-row')) sideBySide.push(el.className);
    }
    expect(sideBySide).toEqual([]);
    expect(screen.queryByRole('button', { name: /^More for/ })).toBeNull();
  });

  test('a phone card with nothing in its ⋯ keeps its actions where they were', () => {
    mockPhone.mockReturnValue(true);
    render(<SettingsSection title="Workspace" actions={<button type="button">Sync now</button>}><p>Body</p></SettingsSection>);
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^More for/ })).toBeNull();
  });
});
