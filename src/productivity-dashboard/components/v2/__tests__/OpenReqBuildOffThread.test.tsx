/**
 * Open Req Status and Leader View build off the main thread in production:
 * the page shows its skeleton, asks the worker once per visit (the clock is
 * set on the first render, not reset by an effect after it), and renders the
 * worker's answer. Nothing is built on the main thread unless the worker
 * cannot answer.
 */
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OpenReqStatus from '../OpenReqStatus';
import LeaderViewV2 from '../leader/LeaderViewV2';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';
import { buildOpenReqStatus } from '../../../services/openReqBuild';
import * as leaderViewService from '../../../services/leaderViewService';
import * as openReqBuild from '../../../services/openReqBuild';
import { buildLeaderViewInWorker, buildOpenReqStatusInWorker } from '../../../services/openReqBuildClient';

jest.mock('../../../services/openReqBuildClient', () => ({ buildOpenReqStatusInWorker: jest.fn(), buildLeaderViewInWorker: jest.fn() }));
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: jest.fn() }));
jest.mock('../../../hooks/useOpenReqTargets', () => ({ useOpenReqTargets: () => ({ ready: true, values: new Map(), error: null, reload: jest.fn(), save: jest.fn() }) }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useDataMasking: () => ({ mask: (value: string) => value }), useMask: () => ({ mask: (value: string) => value, isMasked: false }) }));
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1', name: 'Org' } }) }));
jest.mock('../exec-brief/ShareReportButton', () => ({ ShareReportButton: () => null }));
jest.mock('../OpenReqHistory', () => ({ OpenReqHistory: () => null }));
jest.mock('../OpenReqDetail', () => ({ OpenReqDetail: () => null }));
jest.mock('../OpenReqPortfolio', () => ({ OpenReqPortfolio: () => null }));

const requisitions = [
  { req_id: 'alpha', req_number: 'REQ-1', req_title: 'Alpha Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'manager-1', raw_data: { openings: [{ id: 'a1', status: 'open', opened_at: '2026-07-01', application_id: null }] } },
] as unknown as Requisition[];
const candidates = [
  { candidate_id: 'c-1', req_id: 'alpha', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: new Date('2026-09-01T12:00:00') },
] as unknown as Candidate[];
const state = {
  isLoading: false,
  freshness: { state: 'fresh', checkedAt: new Date() },
  filters: {},
  dataStore: { requisitions, candidates, events: [], users: [{ user_id: 'manager-1', name: 'Manager One' }], config: DEFAULT_CONFIG, lastImportAt: new Date('2026-09-12T12:00:00Z') },
} as unknown as ReturnType<typeof useDashboard>['state'];

const environment = process.env.NODE_ENV;
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useDashboard).mockReturnValue({ state } as ReturnType<typeof useDashboard>);
  jest.mocked(useOrgStructure).mockReturnValue({ orgId: 'org-1', loading: false, error: null, version: null } as ReturnType<typeof useOrgStructure>);
  // The worker path runs only in a production build.
  (process.env as Record<string, string>).NODE_ENV = 'production';
});
afterEach(() => { (process.env as Record<string, string>).NODE_ENV = environment!; jest.restoreAllMocks(); });

it('Open Req Status shows its skeleton, asks the worker once, then renders the answer', async () => {
  const answer = deferred<ReturnType<typeof buildOpenReqStatus> | null>();
  jest.mocked(buildOpenReqStatusInWorker).mockReturnValue(answer.promise);
  const onMainThread = jest.spyOn(openReqBuild, 'buildOpenReqStatus');
  const { container } = render(<MemoryRouter initialEntries={['/open-req-status']}><OpenReqStatus /></MemoryRouter>);
  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(screen.queryByRole('region', { name: 'Portfolio summary' })).toBeNull();
  await act(async () => { await Promise.resolve(); });
  expect(buildOpenReqStatusInWorker).toHaveBeenCalledTimes(1);
  const [, , cutoff] = jest.mocked(buildOpenReqStatusInWorker).mock.calls[0];
  const value = buildOpenReqStatus({ requisitions, candidates, events: [] }, DEFAULT_CONFIG, cutoff);
  onMainThread.mockClear();
  await act(async () => { answer.resolve(value); });
  expect(await screen.findByRole('region', { name: 'Portfolio summary' })).not.toBeNull();
  expect(screen.getByRole('button', { name: "Open roles: 1" })).not.toBeNull();
  expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  expect(onMainThread).not.toHaveBeenCalled();
  expect(buildOpenReqStatusInWorker).toHaveBeenCalledTimes(1);
});

it('Open Req Status builds on the main thread when the worker cannot answer', async () => {
  jest.mocked(buildOpenReqStatusInWorker).mockResolvedValue(null);
  render(<MemoryRouter initialEntries={['/open-req-status']}><OpenReqStatus /></MemoryRouter>);
  expect(await screen.findByRole('button', { name: "Open roles: 1" })).not.toBeNull();
});

it('Leader View shows its skeleton, asks the worker once, then renders the pack', async () => {
  const answer = deferred<leaderViewService.LeaderViewPack | null>();
  jest.mocked(buildLeaderViewInWorker).mockReturnValue(answer.promise);
  const onMainThread = jest.spyOn(leaderViewService, 'buildLeaderView');
  const { container } = render(<MemoryRouter initialEntries={['/leader']}><LeaderViewV2 /></MemoryRouter>);
  expect(screen.getByText('Building this view…')).not.toBeNull();
  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  await act(async () => { await Promise.resolve(); });
  expect(buildLeaderViewInWorker).toHaveBeenCalledTimes(1);
  const [, request] = jest.mocked(buildLeaderViewInWorker).mock.calls[0];
  expect(request.masked).toBe(false);
  const pack = leaderViewService.buildLeaderView({ requisitions, candidates, events: [], users: state.dataStore.users, config: DEFAULT_CONFIG, filters: {}, structure: null, rootId: null, depth: 'all', asOf: request.asOf });
  onMainThread.mockClear();
  await act(async () => { answer.resolve(pack); });
  expect(await screen.findByText(/Whole workspace/)).not.toBeNull();
  expect(screen.queryByText('Building this view…')).toBeNull();
  expect(onMainThread).not.toHaveBeenCalled();
  expect(buildLeaderViewInWorker).toHaveBeenCalledTimes(1);
});

it('Open Req Status keeps the last build on screen while new rows build, unless the master filters changed', async () => {
  type Answer = ReturnType<typeof buildOpenReqStatus> | null;
  const answers: Array<ReturnType<typeof deferred<Answer>>> = [];
  jest.mocked(buildOpenReqStatusInWorker).mockImplementation(() => { const answer = deferred<Answer>(); answers.push(answer); return answer.promise; });
  const page = () => <MemoryRouter initialEntries={['/open-req-status']}><OpenReqStatus /></MemoryRouter>;
  const { container, rerender } = render(page());
  await act(async () => { await Promise.resolve(); });
  const [, , cutoff] = jest.mocked(buildOpenReqStatusInWorker).mock.calls[0];
  await act(async () => { answers[0].resolve(buildOpenReqStatus({ requisitions, candidates, events: [] }, DEFAULT_CONFIG, cutoff)); });
  expect(await screen.findByRole('button', { name: "Open roles: 1" })).not.toBeNull();
  expect(screen.queryByText('Refreshing data; current values may change.')).toBeNull();

  // New rows under the same filters (a refresh): the last build stays, marked as refreshing.
  const refreshed = { ...state, dataStore: { ...state.dataStore, candidates: [...candidates] } } as typeof state;
  jest.mocked(useDashboard).mockReturnValue({ state: refreshed } as ReturnType<typeof useDashboard>);
  rerender(page());
  await act(async () => { await Promise.resolve(); });
  expect(buildOpenReqStatusInWorker).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('button', { name: "Open roles: 1" })).not.toBeNull();
  expect(screen.getByText('Refreshing data; current values may change.')).not.toBeNull();
  expect(container.querySelector('[aria-busy="true"]')).toBeNull();

  // New rows from a filter change (the source filter): the old build was
  // counted under other filters, so the skeleton shows instead.
  const filtered = { ...refreshed, filters: { sources: ['Referral'] }, dataStore: { ...refreshed.dataStore, candidates: [...candidates] } } as unknown as typeof state;
  jest.mocked(useDashboard).mockReturnValue({ state: filtered } as ReturnType<typeof useDashboard>);
  rerender(page());
  await act(async () => { await Promise.resolve(); });
  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(screen.queryByRole('button', { name: "Open roles: 1" })).toBeNull();
});
