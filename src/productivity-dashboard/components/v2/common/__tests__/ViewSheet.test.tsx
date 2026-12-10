/**
 * The View sheet kit: one View button whose name carries the view's state, a
 * line that says it in place, and a sheet of sections whose choices apply as
 * they are made, closed with Done.
 */
import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Select } from '../../../common/controls';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from '../ViewSheet';

function Page({ onAfterClose }: { onAfterClose?: () => void }) {
  const [open, setOpen] = useState(false);
  const [sort, setSort] = useState('priority');
  const state = `All roles · sorted by ${sort === 'priority' ? 'needs attention first' : 'role name'}`;
  return <>
    <ViewButton state={state} onClick={() => setOpen(true)} />
    <ViewStateLine>{state}</ViewStateLine>
    <ViewSheet open={open} onClose={() => setOpen(false)} subtitle="Example page" onAfterClose={onAfterClose}>
      <ViewSheetSection label="Sort by" labelId="example-sheet-sort">
        <Select id="example-sheet-sort-select" labelledBy="example-sheet-sort" value={sort} onChange={setSort} options={[{ value: 'priority', label: 'Needs attention first' }, { value: 'title', label: 'Role name' }]} />
      </ViewSheetSection>
      <ViewSheetSection label="Boxes show"><p>Key</p></ViewSheetSection>
    </ViewSheet>
  </>;
}

describe('ViewSheet', () => {
  test('the button reads View and names the state; the sheet is titled View options and applies a choice as it is made', async () => {
    const onAfterClose = jest.fn();
    render(<Page onAfterClose={onAfterClose} />);
    const button = screen.getByRole('button', { name: 'View options: All roles · sorted by needs attention first' });
    expect(button.textContent).toBe('View');
    const line = screen.getByText('All roles · sorted by needs attention first', { selector: 'p' });
    fireEvent.click(button);
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    expect(within(sheet).getByText('Example page')).toBeTruthy();
    expect(within(sheet).getByText('Boxes show')).toBeTruthy();
    // The section's label names its control.
    fireEvent.click(within(sheet).getByRole('combobox', { name: /^Sort by/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Role name' }));
    // Applied at once: the line and the button say so while the sheet is still open.
    expect(line.textContent).toBe('All roles · sorted by role name');
    expect(screen.getByRole('button', { name: 'View options: All roles · sorted by role name' })).toBe(button);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'View options' })).toBeNull());
    await waitFor(() => expect(onAfterClose).toHaveBeenCalledTimes(1));
  });

  test('a title can replace the default', async () => {
    render(<ViewSheet open title="Chart options" onClose={jest.fn()}><ViewSheetSection label="Period"><p>Weeks</p></ViewSheetSection></ViewSheet>);
    expect(await screen.findByRole('dialog', { name: 'Chart options' })).toBeTruthy();
  });

  test('the state line keeps two lines of room and is never cut off', () => {
    render(<ViewStateLine>Paused roles · sorted by role name · grouped by hiring manager · boxes show stale</ViewStateLine>);
    const line = screen.getByText(/^Paused roles/);
    expect(line.tagName).toBe('P');
    expect(line.className).toBe('min-h-[2.25rem] px-1 text-xs leading-[1.125rem] text-muted-foreground');
    expect(line.className).not.toMatch(/clamp|truncate/);
  });
});
