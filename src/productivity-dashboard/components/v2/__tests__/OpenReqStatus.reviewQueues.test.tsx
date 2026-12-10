/**
 * Reversing a review-queue classification never needs a filter change:
 * Undo in the confirmation banner and Review queues beside the title share
 * one shared-config restore path, guarded against late or duplicate results.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OpenReqStatus from '../OpenReqStatus';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { DashboardConfig } from '../../../types/config';
import { RequisitionStatus } from '../../../types/entities';
import { reviewQueueIds, withoutReviewQueues } from '../../../services/requisitionPurpose';

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
// useDashboard lives beside the context object; these screens import it from there.
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
}));
jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: jest.fn() }));
jest.mock('../../../hooks/useOpenReqTargets', () => ({ useOpenReqTargets: () => ({ ready: true, values: new Map(), error: null, reload: jest.fn(), save: jest.fn() }) }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useDataMasking: () => ({ mask: (value: string) => value }) }));
jest.mock('../OpenReqHistory', () => ({ OpenReqHistory: () => null }));
jest.mock('../OpenReqReconciliation', () => ({ OpenReqReconciliation: () => null }));
jest.mock('../OpenReqDetail', () => ({ OpenReqDetail: ({ open, purposeEditor }: { open: boolean; purposeEditor: React.ReactNode }) => open ? <div data-testid="detail">{purposeEditor}</div> : null }));

beforeAll(() => {
  (global as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!Element.prototype.hasPointerCapture) {
    (Element.prototype as any).hasPointerCapture = () => false;
    (Element.prototype as any).setPointerCapture = () => {};
    (Element.prototype as any).releasePointerCapture = () => {};
  }
  (Element.prototype as any).scrollIntoView = () => {};
});

const baseConfig = (): DashboardConfig => ({ ...DEFAULT_CONFIG, slaTargets: { ...DEFAULT_CONFIG.slaTargets, timeToFill: 42 }, requisitionPurposes: { 'other-pool': 'review_queue' } } as DashboardConfig);
const requisitions: Array<{ req_id: string; req_number: string; req_title: string; hiring_manager_id: string; business_unit: string; status: RequisitionStatus }> = [
  { req_id: 'role', req_number: 'JR1', req_title: 'Staff Engineer', hiring_manager_id: 'manager-1', business_unit: 'Northstar', status: RequisitionStatus.Open },
  { req_id: 'other-pool', req_number: 'JR2', req_title: 'Closed Finance pool', hiring_manager_id: 'manager-2', business_unit: 'Finance', status: RequisitionStatus.Closed },
];
let current: ReturnType<typeof useDashboard>['state'];
let loaded: ReturnType<typeof useDashboard>['storeWithReviewQueues'];
const updateConfig = jest.fn();
/**
 * As the dashboard provider hands it out: `state` is the view with review
 * queues out (the data boundary), and the store that keeps them sits beside
 * it for this page.
 */
const setState = (config: DashboardConfig, reqs: typeof requisitions = requisitions) => {
  loaded = { requisitions: reqs, candidates: [], events: [], users: [], config, lastImportAt: new Date('2026-09-12T12:00:00Z') } as unknown as ReturnType<typeof useDashboard>['storeWithReviewQueues'];
  current = { isLoading: false, freshness: { state: 'fresh', checkedAt: new Date() }, filters: { businessUnits: ['Northstar'] }, dataStore: withoutReviewQueues(loaded, reviewQueueIds(config)) } as ReturnType<typeof useDashboard>['state'];
  jest.mocked(useDashboard).mockImplementation(() => ({ state: current, storeWithReviewQueues: loaded, updateConfig }) as unknown as ReturnType<typeof useDashboard>);
};
const setOrg = (orgId = 'org-1') => jest.mocked(useOrgStructure).mockReturnValue({ orgId, loading: false, error: null, version: null } as unknown as ReturnType<typeof useOrgStructure>);
const View = ({ search = '?reqSearch=Staff' }: { search?: string }) => <MemoryRouter initialEntries={[`/open-req-status${search}`]}><OpenReqStatus /></MemoryRouter>;
const saves = () => updateConfig.mock.calls.map(([config]) => (config as DashboardConfig).requisitionPurposes);
const acceptSaves = () => updateConfig.mockImplementation(async (config: DashboardConfig) => { setState(config); return { saved: true }; });
const openQueues = () => fireEvent.click(screen.getByRole('button', { name: /^Review queues/ }));
/**
 * The purpose editor is a Disclosure holding the shared Select: open the
 * disclosure, open the combobox, then click the option.
 */
const chooseQueue = () => {
  fireEvent.click(screen.getByText(/^Requisition purpose · /));
  fireEvent.click(screen.getByRole('combobox', { name: 'Purpose' }));
  fireEvent.click(screen.getByRole('option', { name: /Talent pool/ }));
};
const classifyAsQueue = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Staff Engineer' }));
  chooseQueue();
  fireEvent.click(screen.getByRole('button', { name: 'Save requisition purpose' }));
  await screen.findByRole('button', { name: 'Undo: restore Staff Engineer to hiring' });
};

beforeEach(() => { jest.clearAllMocks(); setState(baseConfig()); setOrg(); });

it('offers Undo only after a confirmed review-queue save, keeps the role name, and restores without touching filters or other settings', async () => {
  acceptSaves();
  render(<View />);
  expect(screen.getByRole('button', { name: 'Review queues (1)' })).not.toBeNull();
  await classifyAsQueue();
  expect(screen.queryByTestId('detail')).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('Staff Engineer saved for your workspace as a talent pool / review queue');
  expect(screen.getByRole('button', { name: 'Review queues (2)' })).not.toBeNull();
  expect(screen.queryByRole('button', { name: 'Staff Engineer' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Undo: restore Staff Engineer to hiring' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Staff Engineer restored to hiring for your workspace'));
  expect(saves()).toEqual([{ 'other-pool': 'review_queue', role: 'review_queue' }, { 'other-pool': 'review_queue', role: 'hiring' }]);
  expect((updateConfig.mock.calls[1][0] as DashboardConfig).slaTargets.timeToFill).toBe(42);
  expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Staff Engineer' })).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Review queues (1)' })).not.toBeNull();
});

it('does not offer Undo when the save fails or when a role is saved as hiring', async () => {
  updateConfig.mockResolvedValueOnce({ saved: false, error: 'Workspace settings could not be saved' });
  render(<View />);
  fireEvent.click(screen.getByRole('button', { name: 'Staff Engineer' }));
  chooseQueue();
  fireEvent.click(screen.getByRole('button', { name: 'Save requisition purpose' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('could not be saved'));
  expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull();
  expect(screen.getByTestId('detail')).not.toBeNull();
});

it('lists every loaded queue regardless of the business-unit filter, search and status, and restores it from the list', async () => {
  acceptSaves();
  render(<View />);
  expect(screen.queryByRole('button', { name: 'Closed Finance pool' })).toBeNull();
  openQueues();
  expect(screen.getByText(/JR2 · Closed/)).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Restore Closed Finance pool to hiring' }));
  await waitFor(() => expect(screen.getAllByRole('status').some(node => node.textContent?.includes('Closed Finance pool restored to hiring'))).toBe(true));
  expect(saves()).toEqual([{ 'other-pool': 'hiring' }]);
  expect((updateConfig.mock.calls[0][0] as DashboardConfig).slaTargets.timeToFill).toBe(42);
  expect(screen.getByRole('button', { name: 'Review queues (0)' })).not.toBeNull();
  expect(screen.queryByRole('button', { name: 'Closed Finance pool' })).toBeNull();
});

it('keeps a queue in the list after a failed or unconfirmed restore and lets the reader retry', async () => {
  updateConfig.mockResolvedValueOnce({ saved: false, error: 'Workspace settings could not be saved' }).mockRejectedValueOnce(new Error('offline'));
  render(<View />);
  openQueues();
  fireEvent.click(screen.getByRole('button', { name: 'Restore Closed Finance pool to hiring' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('could not be saved'));
  fireEvent.click(screen.getByRole('button', { name: 'Restore Closed Finance pool to hiring' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('has not been removed from the list'));
  acceptSaves();
  fireEvent.click(screen.getByRole('button', { name: 'Restore Closed Finance pool to hiring' }));
  await waitFor(() => expect(screen.getAllByRole('status').some(node => node.textContent?.includes('restored to hiring'))).toBe(true));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(updateConfig).toHaveBeenCalledTimes(3);
});

it('sends one save for concurrent clicks on Undo and the list', async () => {
  let finish: (value: { saved: boolean }) => void = () => {};
  updateConfig.mockImplementationOnce(async (config: DashboardConfig) => { setState(config); return { saved: true }; }).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<View />);
  await classifyAsQueue();
  openQueues();
  const undo = screen.getByRole('button', { name: 'Undo: restore Staff Engineer to hiring' });
  fireEvent.click(undo);
  fireEvent.click(undo);
  fireEvent.click(screen.getByRole('button', { name: 'Restore Staff Engineer to hiring' }));
  expect(updateConfig).toHaveBeenCalledTimes(2);
  expect(undo.textContent).toBe('Undoing…');
  expect(screen.getByRole('button', { name: 'Restore Staff Engineer to hiring' }).textContent).toContain('Restoring…');
  setState({ ...current.dataStore.config, requisitionPurposes: { 'other-pool': 'review_queue', role: 'hiring' } });
  await act(async () => { finish({ saved: true }); });
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('restored to hiring'));
  expect(screen.queryByRole('button', { name: /Undoing|Restoring/ })).toBeNull();
});

it('ignores a restore that resolves after the workspace changed and clears the banner', async () => {
  let finish: (value: { saved: boolean }) => void = () => {};
  updateConfig.mockImplementationOnce(async (config: DashboardConfig) => { setState(config); return { saved: true }; }).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { rerender } = render(<View />);
  await classifyAsQueue();
  fireEvent.click(screen.getByRole('button', { name: 'Undo: restore Staff Engineer to hiring' }));
  setOrg('org-2');
  rerender(<View />);
  expect(screen.queryByRole('status')).toBeNull();
  await act(async () => { finish({ saved: true }); });
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: /^Review queues/ })).not.toBeNull();
});

it('withholds the shortcut on a foreign or invalid shared view', () => {
  render(<View search="?reqView=1&workspace=another-org" />);
  expect(screen.queryByRole('button', { name: /^Review queues/ })).toBeNull();
});

it('still lists an open queue behind the reviewQueues toggle although every other screen drops it at the data boundary', () => {
  const openQueue = { req_id: 'approver', req_number: 'JR901', req_title: "Approver's Review Queue", hiring_manager_id: 'manager-1', business_unit: 'Northstar', status: RequisitionStatus.Open };
  setState({ ...baseConfig(), requisitionPurposes: { 'other-pool': 'review_queue', approver: 'review_queue' } }, [...requisitions, openQueue]);
  expect(current.dataStore.requisitions.map(req => req.req_id)).toEqual(['role']);
  const { unmount } = render(<View search="" />);
  expect(screen.queryByRole('button', { name: "Approver's Review Queue" })).toBeNull();
  expect(screen.getByRole('button', { name: 'Review queues (2)' })).not.toBeNull();
  unmount();
  render(<View search="?reviewQueues=1" />);
  expect(screen.getByRole('button', { name: "Approver's Review Queue" })).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Staff Engineer' })).not.toBeNull();
});
