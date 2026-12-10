/**
 * A hand-made productivity world for the page's tests: users, roles,
 * candidates, a RecruiterProductivityReport as the metrics worker would post
 * it, and a Juicebox snapshot. Small enough to check every number by hand.
 *
 * The clock is Tue Sep 29 2026, 3 PM local; the range is September. Weeks
 * start Monday: Sep 21 (complete), Sep 28 (this week, 3 days in the range).
 *
 * Visits (index → what):
 *   0  SCREEN    held   c1 on r1, Sep 22, sat by rec-1            weight 1.2
 *   1  SCREEN    held   c2 on r1, Sep 23, sat by rec-1 and rec-2  weight 1.2
 *   2  HM_SCREEN held   c3 on r2, Sep 24, recruiter rec-2, sourced by src-1   weight 1.5
 *   3  ONSITE    held   c3 on r2, Sep 28, recruiter rec-2, sourced by src-1   weight 1.5
 *   4  SCREEN    booked c4 on r1, Oct 1 (this week, ahead)       weight 1.2
 *   5  HM_SCREEN booked c2 on r1, Oct 6 (next week)              weight 1.2
 */

import { addDays, endOfDay, startOfWeek } from 'date-fns';
import { DEFAULT_CONFIG } from '../../../../types/config';
import {
  CandidateDisposition,
  CandidateSource,
  CanonicalStage,
  Function as ReqFunction,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
  UserRole,
  type Candidate,
  type Requisition,
  type User,
} from '../../../../types/entities';
import type {
  AtsMeasure,
  PassThrough,
  ProductivityCell,
  ProductivityRow,
  RecruiterProductivityReport,
} from '../../../../types/recruiterProductivityTypes';
import type { OutreachSnapshot } from '../../../../types/outreach';
import type { SourcingActivityRow } from '../../../../services/juiceboxIntegrationService';
import { buildOutreachSummary } from '../../../../services/outreachService';
import { evidenceLookup } from '../../../../services/evidenceRows';
import type { ProductivityEvidenceContext } from '../productivityEvidence';

export const NOW = new Date(2026, 8, 29, 15, 0, 0);
export const RANGE_START = new Date(2026, 8, 1);
export const RANGE_END = endOfDay(new Date(2026, 8, 30));
const at = (month: number, day: number, hour = 10) => new Date(2026, month, day, hour).getTime();
const WEEK_21 = startOfWeek(new Date(2026, 8, 22), { weekStartsOn: 1 }).getTime();
const WEEK_28 = startOfWeek(NOW, { weekStartsOn: 1 }).getTime();
const WEEK_07 = startOfWeek(new Date(2026, 8, 8), { weekStartsOn: 1 }).getTime();
const WEEK_OCT_05 = addDays(new Date(WEEK_28), 7).getTime();
const weekEnd = (start: number) => endOfDay(addDays(new Date(start), 6)).getTime();

export const USERS: User[] = [
  { user_id: 'rec-1', name: 'Ana Recruiter', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: 'ana@co.test' },
  { user_id: 'rec-2', name: 'Ben Recruiter', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null },
  { user_id: 'src-1', name: 'Sam Sourcer', role: UserRole.Sourcer, team: 'TA', manager_user_id: null, email: 'sam@co.test' },
  { user_id: 'zed-1', name: 'Zed Outreach', role: UserRole.Sourcer, team: 'TA', manager_user_id: null, email: 'zed@co.test' },
  { user_id: 'hm-1', name: 'Hana Manager', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null },
] as User[];

function makeReq(id: string, recruiterId: string, level: string): Requisition {
  return {
    req_id: id,
    req_number: id.toUpperCase(),
    req_title: `Role ${id}`,
    function: ReqFunction.Engineering,
    job_family: 'Backend',
    level,
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date(2026, 6, 1),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'hm-1',
    recruiter_id: recruiterId,
    business_unit: 'BU',
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
  } as Requisition;
}

/** r1: IC4 remote backend = 1.2; r2: IC5 remote backend = 1.5 (DEFAULT_CONFIG). */
export const REQS: Requisition[] = [makeReq('r1', 'rec-1', 'IC4'), makeReq('r2', 'rec-2', 'IC5')];

function makeCand(id: string, reqId: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: id,
    name: null,
    req_id: reqId,
    source: CandidateSource.Inbound,
    applied_at: new Date(2026, 8, 5),
    first_contacted_at: null,
    current_stage: CanonicalStage.SCREEN,
    current_stage_entered_at: new Date(2026, 8, 20),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ats_candidate_id: `ats-${id}`,
    ...overrides,
  } as Candidate;
}

export const CANDIDATES: Candidate[] = [
  makeCand('c1', 'r1'),
  makeCand('c2', 'r1'),
  makeCand('c3', 'r2', { current_stage: CanonicalStage.ONSITE }),
  makeCand('c4', 'r1'),
  makeCand('c5', 'r1', { current_stage: CanonicalStage.OFFER, offer_extended_at: new Date(2026, 8, 25) }),
  makeCand('c6', 'r2', { current_stage: CanonicalStage.HIRED, disposition: CandidateDisposition.Hired, hired_at: new Date(2026, 8, 26) }),
];

const cell = (ids: number[], weights: number[]): ProductivityCell => ({
  count: ids.length,
  weighted: ids.reduce((n, i) => n + weights[i], 0),
  ids,
});
const emptyPt = (): PassThrough => ({ matured: 0, advanced: 0, pending: 0, advancedIds: [], missedIds: [], pendingIds: [] });

const VISIT_WEIGHTS = [1.2, 1.2, 1.5, 1.5, 1.2, 1.2];
const OFFER_WEIGHTS = [1.2];
const HIRE_WEIGHTS = [1.5];
const SOURCED_WEIGHTS = [1.5];

function cells(o: Partial<Record<AtsMeasure, number[]>>): Record<AtsMeasure, ProductivityCell> {
  return {
    sourced: cell(o.sourced ?? [], SOURCED_WEIGHTS),
    screens: cell(o.screens ?? [], VISIT_WEIGHTS),
    hm_screens: cell(o.hm_screens ?? [], VISIT_WEIGHTS),
    full_loops: cell(o.full_loops ?? [], VISIT_WEIGHTS),
    offers: cell(o.offers ?? [], OFFER_WEIGHTS),
    hires: cell(o.hires ?? [], HIRE_WEIGHTS),
  };
}

const interview = (eventId: string, startedAt: number, interviewerIds: string[], status: 'completed' | 'booked' = 'completed') => ({
  eventId, startedAt, endedAt: startedAt + 3_600_000, kit: null, status, interviewerIds,
});

export function makeReport(overrides: Partial<RecruiterProductivityReport> = {}): RecruiterProductivityReport {
  const rows: ProductivityRow[] = [
    {
      key: 'rec-1', kind: 'recruiter', openReqsOwned: 1,
      cells: cells({ screens: [0, 1], offers: [0] }),
      screenPassThrough: { matured: 1, advanced: 1, pending: 1, advancedIds: [0], missedIds: [], pendingIds: [1] },
    },
    {
      key: 'rec-2', kind: 'recruiter', openReqsOwned: 1,
      cells: cells({ screens: [1], hm_screens: [2], full_loops: [3], hires: [0] }),
      screenPassThrough: { matured: 0, advanced: 0, pending: 1, advancedIds: [], missedIds: [], pendingIds: [1] },
    },
    {
      key: 'src-1', kind: 'sourcer', openReqsOwned: 0,
      cells: cells({ sourced: [0], hm_screens: [2], full_loops: [3], hires: [0] }),
      screenPassThrough: emptyPt(),
    },
    { key: '__unattributed__', kind: 'unattributed', openReqsOwned: 0, cells: cells({}), screenPassThrough: emptyPt() },
  ];
  return {
    version: 1,
    asOf: NOW.getTime(),
    range: { start: RANGE_START.getTime(), end: RANGE_END.getTime(), countedThrough: endOfDay(NOW).getTime() },
    recorded: { screens: true, hm_screens: true, full_loops: true },
    unknownNote: null,
    selection: null,
    rows,
    team: cells({ sourced: [0], screens: [0, 1], hm_screens: [2], full_loops: [3], offers: [0], hires: [0] }),
    weeks: [
      { start: WEEK_07, end: weekEnd(WEEK_07), daysInRange: 7, cells: cells({ sourced: [0] }), screenPassThrough: emptyPt() },
      {
        start: WEEK_21, end: weekEnd(WEEK_21), daysInRange: 7,
        cells: cells({ screens: [0, 1], hm_screens: [2], offers: [0], hires: [0] }),
        screenPassThrough: { matured: 1, advanced: 1, pending: 1, advancedIds: [0], missedIds: [], pendingIds: [1] },
      },
      { start: WEEK_28, end: weekEnd(WEEK_28), daysInRange: 3, cells: cells({ full_loops: [3] }), screenPassThrough: emptyPt() },
    ],
    cadence: {
      thisWeek: {
        start: WEEK_28,
        end: weekEnd(WEEK_28),
        held: { screens: cell([], VISIT_WEIGHTS), hm_screens: cell([], VISIT_WEIGHTS), full_loops: cell([3], VISIT_WEIGHTS) },
        bookedAhead: { screens: cell([4], VISIT_WEIGHTS), hm_screens: cell([], VISIT_WEIGHTS), full_loops: cell([], VISIT_WEIGHTS) },
        offers: cell([], OFFER_WEIGHTS),
        hires: cell([], HIRE_WEIGHTS),
      },
      nextWeek: {
        start: WEEK_OCT_05,
        end: weekEnd(WEEK_OCT_05),
        booked: { screens: cell([], VISIT_WEIGHTS), hm_screens: cell([5], VISIT_WEIGHTS), full_loops: cell([], VISIT_WEIGHTS) },
      },
    },
    offersNow: { waiting: cell([0], OFFER_WEIGHTS), notSent: cell([], OFFER_WEIGHTS) },
    visits: [
      { key: 'v0', candidateId: 'c1', reqId: 'r1', stage: 'SCREEN', startedAt: at(8, 22), state: 'held', interviews: [interview('e0', at(8, 22), ['rec-1'])], creditIds: ['rec-1'], creditBasis: 'interviewer', sourceCreditId: null, weight: 1.2 },
      { key: 'v1', candidateId: 'c2', reqId: 'r1', stage: 'SCREEN', startedAt: at(8, 23), state: 'held', interviews: [interview('e1', at(8, 23), ['rec-1', 'rec-2'])], creditIds: ['rec-1', 'rec-2'], creditBasis: 'interviewer', sourceCreditId: null, weight: 1.2 },
      { key: 'v2', candidateId: 'c3', reqId: 'r2', stage: 'HM_SCREEN', startedAt: at(8, 24), state: 'held', interviews: [interview('e2', at(8, 24), ['hm-1'])], creditIds: ['rec-2'], creditBasis: 'credited_recruiter', sourceCreditId: 'src-1', weight: 1.5 },
      { key: 'v3', candidateId: 'c3', reqId: 'r2', stage: 'ONSITE', startedAt: at(8, 28), state: 'held', interviews: [interview('e3', at(8, 28), ['hm-1'])], creditIds: ['rec-2'], creditBasis: 'credited_recruiter', sourceCreditId: 'src-1', weight: 1.5 },
      { key: 'v4', candidateId: 'c4', reqId: 'r1', stage: 'SCREEN', startedAt: at(9, 1), state: 'booked', interviews: [interview('e4', at(9, 1), ['rec-1'], 'booked')], creditIds: ['rec-1'], creditBasis: 'interviewer', sourceCreditId: null, weight: 1.2 },
      { key: 'v5', candidateId: 'c2', reqId: 'r1', stage: 'HM_SCREEN', startedAt: at(9, 6), state: 'booked', interviews: [interview('e5', at(9, 6), ['hm-1'], 'booked')], creditIds: ['rec-1'], creditBasis: 'credited_recruiter', sourceCreditId: null, weight: 1.2 },
    ],
    items: {
      sourced: [{ candidateId: 'c3', reqId: 'r2', at: at(8, 10), creditId: 'src-1', sourceCreditId: 'src-1', weight: 1.5 }],
      offers: [{ candidateId: 'c5', reqId: 'r1', at: at(8, 25), creditId: 'rec-1', sourceCreditId: null, weight: 1.2 }],
      hires: [{ candidateId: 'c6', reqId: 'r2', at: at(8, 26), creditId: 'rec-2', sourceCreditId: 'src-1', weight: 1.5 }],
      waiting: [{ candidateId: 'c5', reqId: 'r1', at: at(8, 25), creditId: 'rec-1', sourceCreditId: null, weight: 1.2 }],
      notSent: [],
    },
    maturityDays: 7,
    unscoredReqsInScope: 0,
    notes: {
      offersWithoutDate: 0,
      sourcedWithoutAddDate: 0,
      unplacedInterviews: 0,
      screensWithoutRowCredit: 0,
      screensMultiCredited: 1,
      sourcedUncreditedChannelSourced: 0,
      downstreamOnSourcerRows: { hm_screens: 1, full_loops: 1, offers: 0, hires: 1 },
      refs: {
        offersWithoutDate: [],
        sourcedWithoutAddDate: [],
        sourcedUncreditedChannelSourced: [],
        unplacedInterviews: [],
        screensWithoutRowCredit: [],
        screensMultiCredited: [1],
        unscoredReqIds: [],
      },
      sourceCreditRecorded: true,
    },
    followUps: {
      asOf: NOW.getTime(),
      scorecards: {
        owed: 1, late: 0, notDue: 0, unchecked: 0, overdue: 1, oldestOwedDays: 5, sittingsHeld: 3, interviewerMetadataAvailable: true,
        owedRefs: [{ candidateId: 'c1', at: at(8, 22) }], lateRefs: [], notDueRefs: [], uncheckedRefs: [],
        chase: [{ candidateId: 'c1', reqId: 'r1', eventId: 'e0', stage: 'SCREEN', interviewAt: at(8, 22), daysWaiting: 5, interviewerId: 'rec-1', interviewName: 'Recruiter screen', chaserId: 'rec-1' }],
        owedRows: [{ candidateId: 'c1', reqId: 'r1', eventId: 'e0', stage: 'SCREEN', interviewAt: at(8, 22), daysWaiting: 5, interviewerId: 'rec-1', interviewName: 'Recruiter screen', chaserId: 'rec-1' }],
      },
      untouched: {
        count: 1,
        refs: [{ candidateId: 'c4', at: at(8, 10) }],
        buckets: { lt7: [], d7to14: [], d14to30: [{ candidateId: 'c4', at: at(8, 10), reason: 'Interview scheduled for Oct 1' }], d30plus: [] },
        nudges: [{ candidateId: 'c4', reqId: 'r1', lastActivityAt: at(8, 10), daysSinceActivity: 19, lastEventType: 'STAGE_CHANGE', scheduledFor: at(9, 1) }],
      },
      backlog: { count: 0, refs: [], oldestWaitingDays: null, reqs: [] },
    },
    ...overrides,
  };
}

// ── Juicebox ─────────────────────────────────────────────────

export const SYNCED_AT = '2026-09-29T10:00:00Z';

export const outreachRow = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
  week_start: '2026-09-21', recruiter_key: 'jb-sam', recruiter_email: 'sam@co.test', recruiter_name: 'Sam', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
} as SourcingActivityRow);

/** Sep 21 complete (Sam 100/8, Ana 40/2 by an approved agent, an unmatched user 20/1, Zed 10/0); Sep 28 running (Sam 5 so far). */
export const OUTREACH_ROWS: SourcingActivityRow[] = [
  outreachRow({ contacted: 100, interested: 8 }),
  outreachRow({ recruiter_key: 'jb-ana', recruiter_email: 'ana@co.test', recruiter_name: 'Ana', enrolled_by: 'agent_approved', contacted: 40, interested: 2 }),
  outreachRow({ recruiter_key: 'jb-ext', recruiter_email: 'ext@else.test', recruiter_name: 'Ext Person', contacted: 20, interested: 1 }),
  outreachRow({ recruiter_key: 'jb-zed', recruiter_email: 'zed@co.test', recruiter_name: 'Zed', contacted: 10 }),
  outreachRow({ week_start: '2026-09-28', contacted: 5 }),
];

export function makeSnapshot(rows: SourcingActivityRow[] = OUTREACH_ROWS, connected = true): OutreachSnapshot {
  return {
    orgId: 'org-1',
    available: true,
    connection: connected
      ? { connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null }
      : { connected: false },
    connectionError: null,
    rows: connected ? rows : [],
    weeks: connected ? [{ week_start: '2026-09-21', synced_at: SYNCED_AT, truncated: false }, { week_start: '2026-09-28', synced_at: SYNCED_AT, truncated: false }] : [],
    rowsError: null,
    checkedAt: 0,
    loadedAt: 0,
    rowsSyncedAt: connected ? SYNCED_AT : null,
  } as OutreachSnapshot;
}

export function makeSummary(snapshot: OutreachSnapshot = makeSnapshot(), recruiterIds?: string[], users: User[] = USERS) {
  return buildOutreachSummary({
    snapshot,
    window: { kind: 'range', dateRange: { startDate: RANGE_START, endDate: RANGE_END } },
    filters: { dateRange: { startDate: RANGE_START, endDate: RANGE_END }, useWeighted: false, normalizeByLoad: false, ...(recruiterIds ? { recruiterIds } : {}) },
    users,
    now: NOW,
  });
}

export function makeCtx(report: RecruiterProductivityReport = makeReport()): ProductivityEvidenceContext {
  return {
    report,
    candidateById: new Map(CANDIDATES.map(c => [c.candidate_id, c])),
    lookup: evidenceLookup(REQS, USERS),
    config: DEFAULT_CONFIG,
    hmWeights: new Map(),
  };
}
