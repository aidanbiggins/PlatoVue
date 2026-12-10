import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { OpenReqNextSteps } from '../OpenReqNextSteps';
import { buildOpenReqInventory } from '../../../services/openReqStatusService';
import type { OpenReqRow } from '../../../services/openReqStatusService';
import { DEFAULT_CONFIG } from '../../../types/config';
import { RequisitionStatus } from '../../../types/entities';
import type { Requisition } from '../../../types/entities';

jest.mock('../../common/overlay/GlassDrawer', () => ({ GlassDrawer: ({ children, open }: { children: React.ReactNode; open: boolean }) => open ? <div>{children}</div> : null }));

const rows: OpenReqRow[] = Array.from({ length: 41 }, (_, index) => ({
  ...buildOpenReqInventory([{ req_id: `role-${index}`, req_number: `role-${index}`, req_title: `Role ${index}`, status: RequisitionStatus.Open } as Requisition], [], [], DEFAULT_CONFIG, new Date('2026-09-12'))[0],
  signals: [{ id: 'coverage', title: 'Source history incomplete', detail: 'This role needs more source evidence.', action: 'Check the source', count: null }],
}));

it('allows every grouped role to be reached without rendering an unbounded list', () => {
  const select = jest.fn();
  render(<OpenReqNextSteps open rows={rows} onSelect={select} onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Data checks · 1' }));
  fireEvent.click(screen.getByText('Affected roles and evidence'));
  expect(screen.queryByRole('button', { name: 'Role 20 · role-20' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Next roles' }));
  fireEvent.click(screen.getByRole('button', { name: 'Next roles' }));
  fireEvent.click(screen.getByRole('button', { name: 'Role 40 · role-40' }));
  expect(select).toHaveBeenCalledWith('role-40');
  expect((screen.getByRole('button', { name: 'Next roles' }) as HTMLButtonElement).disabled).toBe(true);
});

it('names the role once on a single-role card: no Affected roles list repeating it', () => {
  const blank = buildOpenReqInventory([{ req_id: 'gh-job-7', req_title: 'Role 7', status: RequisitionStatus.Open } as Requisition], [], [], DEFAULT_CONFIG, new Date('2026-09-12'))[0];
  const one: OpenReqRow[] = [{ ...blank, signals: [{ id: 'coverage', title: 'Source history incomplete', detail: 'This role needs more source evidence.', action: 'Check the source', count: null }] }];
  render(<OpenReqNextSteps open rows={one} onSelect={jest.fn()} onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Data checks · 1' }));
  // A blank req number reads 'No req number', never the internal id.
  expect(screen.getByRole('button', { name: 'Role 7 · No req number' })).toBeTruthy();
  expect(screen.queryByText('Affected roles and evidence')).toBeNull();
});

it('removes resolved checks when loaded evidence changes', () => {
  const { rerender } = render(<OpenReqNextSteps open rows={rows} onSelect={jest.fn()} onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Data checks · 1' }));
  rerender(<OpenReqNextSteps open rows={[]} onSelect={jest.fn()} onClose={jest.fn()} />);
  expect(screen.getByText('No data-check signals in this view')).not.toBeNull();
  expect(screen.queryByText('Source history incomplete')).toBeNull();
});
