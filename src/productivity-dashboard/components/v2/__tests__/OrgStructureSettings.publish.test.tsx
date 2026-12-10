import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OrgStructureSettings } from '../OrgStructureSettings';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { readOrgWorkbook } from '../../../services/orgWorkbookService';
import { validateOrgPayload } from '../../../services/orgStructureParser';

jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: jest.fn() }));
jest.mock('../../../services/orgWorkbookService', () => ({ readOrgWorkbook: jest.fn() }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useDataMasking: () => ({ mask: (name: string) => name }) }));
jest.mock('../../../hooks/useDashboardContext', () => {
  const state = { dataStore: { requisitions: [], users: [{ user_id: 'hm-1', name: 'Leader Alpha', email: null, role: 'HiringManager' }] } };
  return { useDashboard: () => ({ state }) };
});
jest.mock('../../common/overlay/GlassDrawer', () => ({ GlassDrawer: ({ children, footer, open }: { children: React.ReactNode; footer: React.ReactNode; open: boolean }) => open ? <div role="dialog">{children}{footer}</div> : null }));

const headers = ['Unique Identifier', 'Name', 'Reports To'];
const rows = [
  { 'Unique Identifier': 'root', Name: 'Unmatched Leader', 'Reports To': '' },
  { 'Unique Identifier': 'manager', Name: 'Leader Alpha (On Leave)', 'Reports To': 'root' },
  { 'Unique Identifier': 'employee', Name: 'Unmatched Employee', 'Reports To': 'manager' },
];

it('opens review without a buried date, then publishes with unmatched people and intact ancestry', async () => {
  const save = jest.fn().mockResolvedValue({ revision: 2 });
  jest.mocked(useOrgStructure).mockReturnValue({ orgId: 'org', version: null, error: null, loading: false, saving: false, save, reload: jest.fn() });
  jest.mocked(readOrgWorkbook).mockResolvedValue({ headers, rows });
  render(<OrgStructureSettings />);
  fireEvent.change(screen.getByLabelText('Upload organization structure'), { target: { files: [new File(['fixture'], 'structure.csv', { type: 'text/csv' })] } });
  const review = await screen.findByRole('button', { name: 'Review & publish' });
  expect((review as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(review);
  expect(screen.getByText('Choose the export as-of date. Unmatched people do not prevent publishing.')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Publish structure' }));
  expect(save).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(screen.getByLabelText('Confirm export as-of date'));
  fireEvent.change(screen.getByLabelText('Confirm export as-of date'), { target: { value: '2026-09-12' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Publish structure' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  const payload = save.mock.calls[0][0];
  expect(payload.matches).toEqual({ manager: ['hm-1'] });
  expect(payload.nodes).toHaveLength(3);
  expect(payload.nodes.find((node: { id: string }) => node.id === 'manager').name).toBe('Leader Alpha (On Leave)');
  expect(payload.nodes.find((node: { id: string }) => node.id === 'manager').parentId).toBe('root');
  expect(validateOrgPayload(payload)).toEqual([]);
  await screen.findByText(/Version 2 published/);
});

it('still blocks structurally invalid trees rather than inventing a reporting chain', async () => {
  const save = jest.fn();
  jest.mocked(useOrgStructure).mockReturnValue({ orgId: 'org', version: null, error: null, loading: false, saving: false, save, reload: jest.fn() });
  jest.mocked(readOrgWorkbook).mockResolvedValue({ headers, rows: [{ ...rows[0], 'Reports To': 'missing-parent' }] });
  render(<OrgStructureSettings />);
  fireEvent.change(screen.getByLabelText('Upload organization structure'), { target: { files: [new File(['fixture'], 'structure.csv')] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Review & publish' }));
  fireEvent.change(screen.getByLabelText('Confirm export as-of date'), { target: { value: '2026-09-12' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /I reviewed/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Publish structure' }));
  expect(save).not.toHaveBeenCalled();
});
