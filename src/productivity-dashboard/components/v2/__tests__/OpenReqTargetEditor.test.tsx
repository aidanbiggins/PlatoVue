/**
 * The shared-target editor is a controlled overlay: closing it hands the panel
 * back to the family's exit motion (open=false, still mounted) instead of
 * yanking it out of the DOM, and the parent only drops the record afterwards.
 */
import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OpenReqTargetEditor } from '../OpenReqTargetEditor';
import type { ReqTarget } from '../../../services/openReqTargets';

const target: ReqTarget = { date: '2026-12-01', source: 'TTF SLA', days: 42 };
const drawer = () => screen.getByRole('dialog', { name: 'Set the target start' });

function Harness({ onSave = jest.fn().mockResolvedValue(undefined), onAfterClose = jest.fn() }: { onSave?: jest.Mock; onAfterClose?: jest.Mock }) {
  const [open, setOpen] = useState(true);
  return <OpenReqTargetEditor open={open} title="Staff Engineer" target={target} ready loadError={null} onReload={jest.fn()} onSave={onSave} onClose={() => setOpen(false)} onAfterClose={onAfterClose} />;
}

it('names the automatic target on the button that clears a shared override, and calls it a planning target', async () => {
  const onSave = jest.fn().mockResolvedValue(undefined);
  const version = { req_id: 'r', revision: 2, target_date: '2026-12-15', updated_at: '2026-10-01T12:00:00Z', updated_by: 'u' };
  render(<OpenReqTargetEditor open title="Staff Engineer" target={{ date: '2026-12-15', source: 'Shared override' }} automatic={target} version={version} ready loadError={null} onReload={jest.fn()} onSave={onSave} onClose={jest.fn()} />);
  expect(screen.getByText(/^A target date is a planning target/)).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Use automatic target (Dec 1, 2026 · time-to-fill goal)' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(2, null));
});

it('keeps the editor mounted while it animates out after Cancel, then reports the exit once', async () => {
  const onAfterClose = jest.fn();
  render(<Harness onAfterClose={onAfterClose} />);
  expect(drawer()).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  // Still in the DOM on the very next render: the drawer is now open={false}.
  expect(drawer()).not.toBeNull();
  expect(onAfterClose).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(onAfterClose).toHaveBeenCalledTimes(1);
});

it('closes through the same controlled path after a confirmed save', async () => {
  const onSave = jest.fn().mockResolvedValue(undefined);
  render(<Harness onSave={onSave} />);
  fireEvent.change(screen.getByLabelText('Target start date'), { target: { value: '2027-01-15' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(0, '2027-01-15'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('stays open and explains an unconfirmed save', async () => {
  const onSave = jest.fn().mockRejectedValue(new Error('Save was not confirmed.'));
  render(<Harness onSave={onSave} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Save was not confirmed.'));
  expect(drawer()).not.toBeNull();
});

it('starts from the current shared target each time it opens, so a saved revision does not lock Save', async () => {
  function Reopen() {
    const [open, setOpen] = useState(true);
    const [version, setVersion] = useState({ revision: 0, target_date: null as string | null, updated_at: '2026-09-01T00:00:00Z' } as any);
    return <>
      <button type="button" onClick={() => setOpen(true)}>Reopen</button>
      <OpenReqTargetEditor open={open} title="Staff Engineer" target={{ ...target, date: version.target_date || target.date }} version={version} ready loadError={null} onReload={jest.fn()}
        onSave={async (revision, date) => { expect(revision).toBe(version.revision); setVersion({ ...version, revision: version.revision + 1, target_date: date }); }}
        onClose={() => setOpen(false)} />
    </>;
  }
  render(<Reopen />);
  fireEvent.change(screen.getByLabelText('Target start date'), { target: { value: '2026-11-04' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save for everyone' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' }));
  expect((screen.getByLabelText('Target start date') as HTMLInputElement).value).toBe('2026-11-04');
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.change(screen.getByLabelText('Target start date'), { target: { value: '2026-11-06' } });
  expect((screen.getByRole('button', { name: 'Save for everyone' }) as HTMLButtonElement).disabled).toBe(false);
});
