/**
 * One engine for "what to do": the Open Req inventory narrowed to one thing
 * (a recruiter's roles, a hiring manager's, one role, a set, everything),
 * each scope reading the master filters except the dimension it names, and a
 * page that already holds the build never builds a second one.
 */
import { renderHook } from '@testing-library/react';
import { entityScopeKey, scopeEntityRows, useEntityBrief } from '../useEntityBrief';
import type { OpenReqRow } from '../../services/openReqStatusService';
import type { OpenReqStatusBuild } from '../../services/openReqBuild';
import type { ApplicationJourney, ReqPipelineEvidence, StageEvidence } from '../../services/openReqPipelineEvidence';
import { PIPELINE_STAGES } from '../../services/openReqStageVisibility';
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, CanonicalStage, RequisitionStatus } from '../../types/entities';
import type { Candidate, Requisition, User } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';
import type { ScorecardChaseRow } from '../../types/recruiterProductivityTypes';

jest.mock('../useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../useOpenReqBuild', () => ({ useOpenReqStatusBuild: jest.fn() }));
jest.mock('../useMetricsReadiness', () => ({ useMetricsReadiness: jest.fn() }));
jest.mock('../dashboardContextObject', () => ({ useMemberAccess: jest.fn() }));

const { useDashboard } = jest.requireMock('../useDashboardContext') as { useDashboard: jest.Mock };
const { useMemberAccess } = jest.requireMock('../dashboardContextObject') as { useMemberAccess: jest.Mock };
const { useOpenReqStatusBuild } = jest.requireMock('../useOpenReqBuild') as { useOpenReqStatusBuild: jest.Mock };
const { useMetricsReadiness } = jest.requireMock('../useMetricsReadiness') as { useMetricsReadiness: jest.Mock };

const req = (id: string, recruiter: string, hm: string, bu: string): Requisition => ({ req_id: id, req_title: `Role ${id}`, status: RequisitionStatus.Open, recruiter_id: recruiter, hiring_manager_id: hm, business_unit: bu } as Requisition);
const row = (r: Requisition, managers: string[] = [r.hiring_manager_id as string]): OpenReqRow => ({
  req: r, openings: [], remaining: 1, capacityKnown: true, applications: [], stages: [], lastMovement: null, lastActivity: null,
  movementBusinessDays: null, signals: [], condition: 'Needs attention', managerIds: managers, ownershipVerified: true,
});
const r1 = req('r1', 'rec-a', 'hm-a', 'Sales');
const r2 = req('r2', 'rec-a', 'hm-b', 'Eng');
const r3 = req('r3', 'rec-b', 'hm-b', 'Eng');
// A role with two hiring managers: either one's page covers it.
const r4 = req('r4', 'rec-b', 'hm-c', 'Sales');
const inventory = [row(r1), row(r2), row(r3), row(r4, ['hm-c', 'hm-a'])];
const FILTERS: MetricFilters = { dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-11-01') }, useWeighted: false, normalizeByLoad: false };
const ids = (rows: OpenReqRow[]) => rows.map(item => item.req.req_id);

describe('scopeEntityRows', () => {
  it('narrows to the scope: the roles a recruiter owns, where a hiring manager is one of several, one role, a set, everything', () => {
    expect(ids(scopeEntityRows(inventory, FILTERS, { kind: 'recruiter', id: 'rec-a' }))).toEqual(['r1', 'r2']);
    expect(ids(scopeEntityRows(inventory, FILTERS, { kind: 'hm', id: 'hm-a' }))).toEqual(['r1', 'r4']);
    expect(ids(scopeEntityRows(inventory, FILTERS, { kind: 'role', reqId: 'r3' }))).toEqual(['r3']);
    expect(ids(scopeEntityRows(inventory, FILTERS, { kind: 'reqs', reqIds: ['r4', 'r2'] }))).toEqual(['r2', 'r4']);
    expect(ids(scopeEntityRows(inventory, FILTERS, { kind: 'all' }))).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  it('reads the master filters except the dimension the scope names', () => {
    const filters: MetricFilters = { ...FILTERS, businessUnits: ['Sales'], recruiterIds: ['rec-b'], hiringManagerIds: ['hm-b'] };
    // Everything: every filter applies (Sales, rec-b, hm-b leaves nothing).
    expect(ids(scopeEntityRows(inventory, filters, { kind: 'all' }))).toEqual([]);
    // A recruiter's page ignores the Recruiters filter, not the others.
    expect(ids(scopeEntityRows(inventory, { ...filters, hiringManagerIds: undefined }, { kind: 'recruiter', id: 'rec-a' }))).toEqual(['r1']);
    // A hiring manager's page ignores the Hiring managers filter (another person picked there does not empty it).
    expect(ids(scopeEntityRows(inventory, { ...filters, recruiterIds: undefined }, { kind: 'hm', id: 'hm-a' }))).toEqual(['r1', 'r4']);
    // One role, or a set the caller scoped: the role itself, whatever the filters.
    expect(ids(scopeEntityRows(inventory, filters, { kind: 'role', reqId: 'r2' }))).toEqual(['r2']);
    expect(ids(scopeEntityRows(inventory, filters, { kind: 'reqs', reqIds: ['r2'] }))).toEqual(['r2']);
  });

  it('never sets aside what an admin locked, whatever the scope', () => {
    // The reducer has already put the lock into the master filters.
    const recruiterLock = { recruiterIds: ['rec-b'] };
    const lockedFilters: MetricFilters = { ...FILTERS, recruiterIds: ['rec-b'] };
    expect(ids(scopeEntityRows(inventory, lockedFilters, { kind: 'recruiter', id: 'rec-a' }, recruiterLock))).toEqual([]);
    expect(ids(scopeEntityRows(inventory, lockedFilters, { kind: 'recruiter', id: 'rec-b' }, recruiterLock))).toEqual(['r3', 'r4']);
    const hmLock = { hiringManagerIds: ['hm-c'] };
    expect(ids(scopeEntityRows(inventory, { ...FILTERS, hiringManagerIds: ['hm-c'] }, { kind: 'hm', id: 'hm-a' }, hmLock))).toEqual(['r4']);
    const buLock = { businessUnits: ['Eng'] };
    expect(ids(scopeEntityRows(inventory, FILTERS, { kind: 'role', reqId: 'r1' }, buLock))).toEqual([]);
    expect(ids(scopeEntityRows(inventory, FILTERS, { kind: 'reqs', reqIds: ['r1', 'r2'] }, buLock))).toEqual(['r2']);
    // Everything: the master filters already hold the lock, so it changes nothing.
    const withLock: MetricFilters = { ...FILTERS, businessUnits: ['Eng'] };
    expect(scopeEntityRows(inventory, withLock, { kind: 'all' }, buLock)).toEqual(scopeEntityRows(inventory, withLock, { kind: 'all' }));
  });
});

describe('entityScopeKey', () => {
  it('is the same for the same scope however it is written', () => {
    expect(entityScopeKey({ kind: 'reqs', reqIds: ['b', 'a', 'b'] })).toBe(entityScopeKey({ kind: 'reqs', reqIds: ['a', 'b'] }));
    expect(entityScopeKey({ kind: 'hm', id: 'x' })).not.toBe(entityScopeKey({ kind: 'recruiter', id: 'x' }));
  });
});

describe('useEntityBrief', () => {
  const users = [{ user_id: 'rec-a', name: 'Rec A' }, { user_id: 'hm-a', name: 'HM A' }] as User[];
  const candidate = { candidate_id: 'c1', req_id: 'r1', disposition: CandidateDisposition.Active, current_stage: CanonicalStage.ONSITE } as Candidate;
  const journey = {
    candidate, current: CanonicalStage.ONSITE, active: true, reached: new Map(), ageDays: 2, stageEnteredAt: new Date('2026-10-29'), observedAgeDays: 2, offerAgeDays: null, nextInterview: null,
    acceptedAt: null, plannedStart: null, outcomes: new Map(), feedback: 'positive', votes: { yes: 2, no: 0 }, stageBaseline: { medianDays: 5, sampleSize: 40, cohort: 'company' }, offerChance: null,
  } as unknown as ApplicationJourney;
  const evidence = (target: OpenReqRow): ReqPipelineEvidence => ({
    stages: [...PIPELINE_STAGES, { key: 'Other' as const, label: 'Unmapped' }].map(stage => {
      const here = target.req.req_id === 'r1' && stage.key === CanonicalStage.ONSITE ? [journey] : [];
      return { key: stage.key, label: stage.label, current: here, ever: here, recent: [], stale: [], assessed: here.length, scheduled: 0, resolved: [], passed: 0, expected: null } as StageEvidence;
    }),
    accepted: [], upcomingStarts: [], staleRatio: 1.5,
  } as ReqPipelineEvidence);
  const build = { inventory, pipelineEvidence: Object.assign(evidence, { visibleStages: [] }) } as unknown as OpenReqStatusBuild;
  const cutoff = new Date('2026-10-31T12:00:00Z');
  const store = { requisitions: [r1, r2, r3, r4], candidates: [candidate], events: [], users, config: DEFAULT_CONFIG, lastImportAt: cutoff };

  beforeEach(() => {
    useDashboard.mockReturnValue({ state: { dataStore: store, filters: FILTERS, isLoading: false, workerCCDone: true }, storeWithReviewQueues: undefined });
    useOpenReqStatusBuild.mockImplementation(() => ({ build, cutoff, refreshing: false }));
    useMetricsReadiness.mockReturnValue({ ready: true });
    useMemberAccess.mockReturnValue(null);
  });

  it('keeps a locked member inside their lock on any page that reads it', () => {
    useMemberAccess.mockReturnValue({ pages: null, lockedFilters: { businessUnits: ['Eng'] }, hideOfferPay: false });
    const { result } = renderHook(() => useEntityBrief({ kind: 'recruiter', id: 'rec-a' }));
    expect(ids(result.current.rows!)).toEqual(['r2']);
    expect(result.current.brief!.closeToOffer).toEqual([]);
  });

  it('builds once and reads the brief for the scope: a recruiter\'s close-to-offer candidate', () => {
    const { result } = renderHook(() => useEntityBrief({ kind: 'recruiter', id: 'rec-a' }));
    expect(useOpenReqStatusBuild.mock.calls[0][0]).toBe(store);
    expect(ids(result.current.rows!)).toEqual(['r1', 'r2']);
    expect(result.current.brief!.closeToOffer.map(item => item.candidate.candidate_id)).toEqual(['c1']);
    expect(result.current.cutoff).toBe(cutoff);
    // No metrics report in this state: owed scorecards are not known yet.
    expect(result.current.scorecardsReady).toBe(false);
  });

  it('uses a build the page already holds, and its own build then runs over no rows', () => {
    const heldCutoff = new Date('2026-10-30T00:00:00Z');
    const { result } = renderHook(() => useEntityBrief({ kind: 'role', reqId: 'r1' }, { build: { build, cutoff: heldCutoff } }));
    const rows = useOpenReqStatusBuild.mock.calls[0][0];
    expect(rows).not.toBe(store);
    expect([rows.requisitions, rows.candidates, rows.events, rows.users].every((list: unknown[]) => list.length === 0)).toBe(true);
    expect(result.current.build).toBe(build);
    expect(result.current.cutoff).toBe(heldCutoff);
    expect(ids(result.current.rows!)).toEqual(['r1']);
  });

  it('builds over the store the page hands it, so the page\'s own worker build and this one send the same rows', () => {
    // Open Req Status's store (review queues kept) is a different set of arrays.
    const withQueues = { ...store, requisitions: [...store.requisitions], candidates: [...store.candidates], events: [], users: [...users] };
    useDashboard.mockReturnValue({ state: { dataStore: store, filters: FILTERS, isLoading: false, workerCCDone: true }, storeWithReviewQueues: withQueues });
    const pageStore = { ...store, requisitions: [r1, r2], candidates: [candidate], events: [], users: [...users] };
    renderHook(() => useEntityBrief({ kind: 'reqs', reqIds: ['r1'] }, { store: pageStore }));
    const sent = useOpenReqStatusBuild.mock.calls[0];
    expect(sent[0].requisitions).toBe(pageStore.requisitions);
    expect(sent[0].candidates).toBe(pageStore.candidates);
    expect(sent[0].events).toBe(pageStore.events);
    expect(sent[0].users).toBe(pageStore.users);
    expect(sent[1]).toBe(pageStore.config);
    // Without one, Open Req Status's store as before.
    useOpenReqStatusBuild.mockClear();
    renderHook(() => useEntityBrief({ kind: 'reqs', reqIds: ['r1'] }));
    expect(useOpenReqStatusBuild.mock.calls[0][0]).toBe(withQueues);
  });

  describe('scorecards owed on the scope\'s roles', () => {
    // hm-a interviewed for r1 (Sales; rec-a's role, hm-a its hiring manager) and owes the card.
    const owedOnR1: ScorecardChaseRow = { candidateId: 'c1', reqId: 'r1', eventId: 'e1', stage: 'ONSITE', interviewAt: Date.parse('2026-10-25T12:00:00Z'), daysWaiting: 6, interviewerId: 'hm-a', interviewName: 'Onsite', chaserId: 'rec-a' };
    const withReport = (filters: MetricFilters, scorecards: { owedRows: ScorecardChaseRow[]; owedRowsAllReqs?: ScorecardChaseRow[] }) => useDashboard.mockReturnValue({
      state: { dataStore: store, filters, isLoading: false, workerCCDone: true, ccWorkerData: null, productivityReport: { followUps: { scorecards } } },
      storeWithReviewQueues: undefined,
    });
    const owedIn = (scope: Parameters<typeof useEntityBrief>[0]) => renderHook(() => useEntityBrief(scope)).result.current.brief!.people.flatMap(person => person.scorecards.map(card => card.eventId));

    it('keeps a card the master filters cut from the follow-ups when the scope sets that filter aside', () => {
      // The master Hiring managers filter names hm-b: the follow-ups' own list lost r1's card.
      withReport({ ...FILTERS, hiringManagerIds: ['hm-b'] }, { owedRows: [], owedRowsAllReqs: [owedOnR1] });
      expect(owedIn({ kind: 'hm', id: 'hm-a' })).toEqual(['e1']);
      // A role and its candidate's page read the role whatever the filters.
      expect(owedIn({ kind: 'role', reqId: 'r1' })).toEqual(['e1']);
      // A recruiter's page sets the Recruiters filter aside.
      withReport({ ...FILTERS, recruiterIds: ['rec-b'] }, { owedRows: [], owedRowsAllReqs: [owedOnR1] });
      expect(owedIn({ kind: 'recruiter', id: 'rec-a' })).toEqual(['e1']);
      // Everything, under a filter that leaves r1 out: the card stays out.
      withReport({ ...FILTERS, businessUnits: ['Eng'] }, { owedRows: [], owedRowsAllReqs: [owedOnR1] });
      expect(owedIn({ kind: 'all' })).toEqual([]);
    });

    it('never shows a card outside a member\'s lock, and reads the filtered list from a report stored before the full one', () => {
      useMemberAccess.mockReturnValue({ pages: null, lockedFilters: { businessUnits: ['Eng'] }, hideOfferPay: false });
      withReport({ ...FILTERS, businessUnits: ['Eng'] }, { owedRows: [], owedRowsAllReqs: [owedOnR1] });
      expect(owedIn({ kind: 'hm', id: 'hm-a' })).toEqual([]);
      expect(owedIn({ kind: 'role', reqId: 'r1' })).toEqual([]);
      useMemberAccess.mockReturnValue(null);
      withReport(FILTERS, { owedRows: [owedOnR1] });
      expect(owedIn({ kind: 'role', reqId: 'r1' })).toEqual(['e1']);
    });
  });

  it('is null while the build is out, and keeps its rows across renders with the same scope written anew', () => {
    useOpenReqStatusBuild.mockImplementation(() => ({ build: null, cutoff, refreshing: false }));
    const pending = renderHook(() => useEntityBrief({ kind: 'all' }));
    expect(pending.result.current.brief).toBeNull();
    expect(pending.result.current.rows).toBeNull();
    useOpenReqStatusBuild.mockImplementation(() => ({ build, cutoff, refreshing: false }));
    const { result, rerender } = renderHook(() => useEntityBrief({ kind: 'reqs', reqIds: ['r1', 'r3'] }));
    const first = result.current.rows;
    rerender();
    expect(result.current.rows).toBe(first);
  });
});
