/**
 * A saved requisition purpose on a phone: a save that can be undone stays as
 * one compact line above the totals (it answers the reader's last action);
 * a plain save, and a restore, are said in a moment's flash over the tab bar.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OpenReqStatus from '../OpenReqStatus';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { DashboardConfig } from '../../../types/config';
import { RequisitionStatus } from '../../../types/entities';
import { reviewQueueIds, withoutReviewQueues } from '../../../services/requisitionPurpose';

// A phone.
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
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
const acceptSaves = () => updateConfig.mockImplementation(async (config: DashboardConfig) => { setState(config); return { saved: true }; });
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


it('keeps a save that can be undone as one compact line above the totals, and says the undo in a flash', async () => {
  acceptSaves();
  render(<View />);
  await classifyAsQueue();
  const notice = screen.getByText('Staff Engineer is now a review queue, out of hiring totals. Undo, or restore it later from More › Review queues.');
  const summary = screen.getByRole('region', { name: 'Portfolio summary' });
  expect(notice.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Undo: restore Staff Engineer to hiring' }));
  await waitFor(() => expect(screen.getByTestId('flash-status').textContent).toBe('Restored to hiring'));
  expect(screen.queryByText(/restored to hiring for your workspace/)).toBeNull();
  expect(screen.queryByText(/is now a review queue/)).toBeNull();
});

it('says a plain save in a flash, not a notice above the list', async () => {
  acceptSaves();
  setState({ ...baseConfig(), requisitionPurposes: { 'other-pool': 'review_queue', role: 'review_queue' } } as DashboardConfig);
  render(<View search="?reqSearch=Staff&reviewQueues=1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Staff Engineer' }));
  fireEvent.click(screen.getByText(/^Requisition purpose · /));
  fireEvent.click(screen.getByRole('combobox', { name: 'Purpose' }));
  fireEvent.click(screen.getByRole('option', { name: 'Hiring role' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save requisition purpose' }));
  await waitFor(() => expect(screen.getByTestId('flash-status').textContent).toBe('Saved as a hiring role'));
  expect(screen.queryByText(/saved for your workspace as a hiring role/)).toBeNull();
});
