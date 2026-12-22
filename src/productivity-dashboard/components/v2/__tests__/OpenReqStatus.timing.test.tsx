/**
 * The stale metric needs a verified stage-entry date, so while Greenhouse's
 * stage-entry backfill is still running the table fills with dashes. The page
 * has to say that in numbers instead of leaving a legend to carry it — and it
 * has to stay quiet once timing is verified for everything on screen.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OpenReqStatus from '../OpenReqStatus';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { useAtsSyncStatus } from '../../../hooks/useAtsSyncStatus';
import type { AtsSyncStatus } from '../../../hooks/useAtsSyncStatus';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, EventType, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Event, Requisition } from '../../../types/entities';

jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: jest.fn() }));
jest.mock('../../../hooks/useAtsSyncStatus', () => ({ useAtsSyncStatus: jest.fn() }));
jest.mock('../../../hooks/useOpenReqTargets', () => ({ useOpenReqTargets: () => ({ ready: true, values: new Map(), error: null, reload: jest.fn(), save: jest.fn() }) }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useDataMasking: () => ({ mask: (value: string) => value }) }));
jest.mock('../OpenReqHistory', () => ({ OpenReqHistory: () => null }));
jest.mock('../OpenReqDetail', () => ({ OpenReqDetail: () => null }));
jest.mock('../OpenReqPortfolio', () => ({ OpenReqPortfolio: () => null }));

const open = { req_id: 'alpha', req_number: 'REQ-1', req_title: 'Alpha Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'manager-1' } as unknown as Requisition;
const history = { req_id: 'history', req_number: 'REQ-0', req_title: 'Closed Engineer', status: RequisitionStatus.Closed } as unknown as Requisition;

/** Thirty completed SCREEN visits: the minimum a stage median is built from. */
const baselineEvents: Event[] = Array.from({ length: 30 }, (_, index) => [
  { event_id: `enter-${index}`, candidate_id: `past-${index}`, req_id: history.req_id, event_type: EventType.STAGE_CHANGE, from_stage: 'APPLIED', to_stage: 'SCREEN', event_at: new Date('2026-08-01T12:00:00Z'), metadata_json: null },
  { event_id: `exit-${index}`, candidate_id: `past-${index}`, req_id: history.req_id, event_type: EventType.STAGE_CHANGE, from_stage: 'SCREEN', to_stage: 'ONSITE', event_at: new Date('2026-08-05T12:00:00Z'), metadata_json: null },
] as unknown as Event[]).flat();
const past: Candidate[] = Array.from({ length: 30 }, (_, index) => ({ candidate_id: `past-${index}`, req_id: history.req_id, disposition: CandidateDisposition.Rejected, current_stage: 'ONSITE', applied_at: new Date('2026-07-20T12:00:00Z'), rejected_at: new Date('2026-08-06T12:00:00Z') } as unknown as Candidate));

/** A verified application: its stage entry is known, so it can be judged. */
const verified = { candidate_id: 'live-1', req_id: open.req_id, disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: new Date('2026-09-01T12:00:00Z'), current_stage_entered_at: new Date('2026-09-02T12:00:00Z') } as unknown as Candidate;
/** The reported case: a Greenhouse application with no stage-entry date yet. */
const unverified = { candidate_id: 'gh-app-2', ats_candidate_id: '2', req_id: open.req_id, disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: new Date('2026-09-02T12:00:00Z') } as unknown as Candidate;

const setState = (people: Candidate[]) => jest.mocked(useDashboard).mockReturnValue({
  state: {
    isLoading: false,
    freshness: { state: 'fresh', checkedAt: new Date() },
    filters: {},
    dataStore: { requisitions: [open, history], candidates: [...past, ...people], events: baselineEvents, users: [{ user_id: 'manager-1', name: 'Manager One' }], config: DEFAULT_CONFIG, lastImportAt: new Date('2026-09-12T12:00:00Z') },
  },
} as unknown as ReturnType<typeof useDashboard>);

const syncing = (resource: string | null) => jest.mocked(useAtsSyncStatus).mockReturnValue({
  connected: true,
  inProgress: !!resource,
  active: resource ? { resource, label: resource, status: 'running', rowsPersisted: 10, pagesFetched: 1, completedAt: null, mode: 'full' } : null,
  lastCompletedAt: null,
  newDataSince: () => false,
  resources: [],
  lastError: null,
} as unknown as AtsSyncStatus);

const View = ({ search = '?pipeline=stale' }: { search?: string }) => <MemoryRouter initialEntries={[`/open-req-status${search}`]}><OpenReqStatus /></MemoryRouter>;
const notice = () => screen.queryByText(/Timing is verified for/);

beforeEach(() => {
  jest.clearAllMocks();
  setState([verified, unverified]);
  syncing(null);
  jest.mocked(useOrgStructure).mockReturnValue({ orgId: 'org-1', loading: false, error: null, version: null } as ReturnType<typeof useOrgStructure>);
});

describe('stage-timing notice', () => {
  it('names the real numbers when some applications have no verified stage entry', () => {
    render(<View />);
    const row = notice();
    expect(row).not.toBeNull();
    expect(screen.getByText('Stage timing is still being verified')).not.toBeNull();
    expect(row?.textContent).toContain('Timing is verified for 1 of 2 current applications in this view.');
    expect(row?.textContent).toContain('means an application whose stage-entry date has not been verified yet, so it cannot be flagged stale; it is not missing activity.');
    // A standing explanation, announced once, never an alert.
    expect(row?.closest('[role="status"]')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(row?.textContent).not.toContain('syncing now');
  });

  it('adds the sync sentence only while the stage-entry backfill is running', () => {
    syncing('application_stages');
    const { unmount } = render(<View />);
    expect(notice()?.textContent).toContain('Greenhouse stage-entry dates are syncing now; this fills in as the sync completes.');
    unmount();
    // Another resource is not the one that fills these dates in.
    syncing('scorecards');
    render(<View />);
    expect(notice()?.textContent).not.toContain('syncing now');
  });

  it('stays out of the way once every visible application has verified timing', () => {
    setState([verified]);
    render(<View />);
    expect(notice()).toBeNull();
  });

  it('says nothing on a metric that does not depend on stage timing', () => {
    render(<View search="" />);
    expect(notice()).toBeNull();
    render(<View search="?pipeline=recent" />);
    expect(notice()).toBeNull();
  });
});

describe('pipeline metric in the URL', () => {
  it('lands on Current when no pipeline parameter is present', () => {
    render(<View search="" />);
    const control = screen.getByRole('group', { name: 'Boxes show' });
    expect(control.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Current', exact: true }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Stale', exact: true }).getAttribute('aria-pressed')).toBe('false');
  });

  it('labels the switch as what the boxes show, apart from the row filter, and keeps the key to three items', () => {
    render(<View search="" />);
    expect(screen.getByText('Boxes show')).toBeTruthy();
    const key = screen.getByRole('list', { name: 'How to read the pipeline cells', hidden: false });
    expect(within(key).getAllByRole('listitem').map(item => item.textContent)).toEqual([
      '3/10in stage now / ever reached',
      'green = enough if rates hold',
      'red gap = nobody coming',
    ]);
  });

  it('keeps the chosen metric in a shared view link', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<View />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await screen.findByText(/Live view copied/);
    expect(writeText).toHaveBeenCalledTimes(1);
    const shared = new URLSearchParams(new URL(writeText.mock.calls[0][0]).search);
    expect(shared.get('pipeline')).toBe('stale');
    expect(shared.get('workspace')).toBe('org-1');
  });
});
