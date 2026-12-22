/**
 * One action queue for the browser and the server (item 3, slice 2).
 *
 * Parity: the metrics Worker's Command Center payload (pending HM actions and
 * pace), composed into the queue exactly as the Command Center composes it
 * (useCommandCenterData), gives the same actions, ids, priorities and order
 * as actionQueueFromRows on the same rows at the same clock.
 *
 * Privacy: titles, steps and reasons carry no candidate name, and the pack's
 * actions section carries no candidate identifier.
 *
 * A hand-built organization: three open roles, two hiring managers, two
 * recruiters, candidates waiting at every step. Names are fictional.
 */
import { DEFAULT_CONFIG } from '../../productivity-dashboard/types/config';
import type { DashboardConfig } from '../../productivity-dashboard/types/config';
import { CandidateDisposition, EventType, RequisitionStatus, UserRole } from '../../productivity-dashboard/types/entities';
import type { Candidate, Event, Requisition, User } from '../../productivity-dashboard/types/entities';
import { DEFAULT_SLA_POLICIES } from '../../productivity-dashboard/types/slaTypes';
import type { ActionItem } from '../../productivity-dashboard/types/actionTypes';
import { generateUnifiedActionQueue } from '../../productivity-dashboard/services/actionQueueService';
import { paceActions } from '../../productivity-dashboard/services/paceService';
import { actionQueueFromRows, actionQueueInputs, actionsInScope } from '../actionQueueFromRows';
import { filteredPack, type QueryRows, type ScopeLike } from '../mcpQueries';
import { EVAL_AS_OF } from '../../productivity-dashboard/evals/askEval/fixture';
import { buildDemoRows, DEMO_SEED } from '../../components/landing/demo/demoDataset';
import { prepareOrgRows } from '../prepareOrgRows';
import type { StageMapping } from '../../productivity-dashboard/types/config';

// The forecasting worker needs import.meta, which Jest cannot load; the example data's import chain reaches it, nothing here runs it.
jest.mock('../../productivity-dashboard/workers/forecastingWorkerLoader', () => ({ getForecastingWorker: () => null, resetForecastingWorker: () => undefined }));

const ASOF = new Date('2026-10-14T18:00:00Z');
const daysAgo = (n: number) => new Date(ASOF.getTime() - n * 86_400_000);

const HM_A = 'gh-hm-1';
const HM_B = 'gh-hm-2';
const REC_A = 'gh-recruiter-1';
const REC_B = 'gh-recruiter-2';
const REQ_1 = 'gh-job-201';
const REQ_2 = 'gh-job-202';
const REQ_3 = 'gh-job-203';
const REQ_CLOSED = 'gh-job-200';

/** Fictional candidate names, planted where a careless builder could copy them from. */
const PLANTED_NAMES = ['Quentin Marlowe', 'Odessa Brightwater', 'Lysander Okafor'];

function fixture(): QueryRows {
  const users: User[] = [
    { user_id: HM_A, name: 'Hana Example', role: UserRole.HiringManager, team: null, manager_user_id: null, email: 'hana@example.test' },
    { user_id: HM_B, name: 'Florian Example', role: UserRole.HiringManager, team: null, manager_user_id: null, email: 'florian@example.test' },
    { user_id: REC_A, name: 'Rae Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'rae@example.test' },
    { user_id: REC_B, name: 'Rob Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'rob@example.test' },
  ];
  const req = (over: Partial<Requisition> & Pick<Requisition, 'req_id' | 'req_title' | 'hiring_manager_id' | 'recruiter_id' | 'status'>): Requisition => ({
    req_number: null, function: null, job_family: null, level: null,
    location_type: 'Hybrid' as Requisition['location_type'], location_region: 'AMER', location_city: 'Eugene',
    comp_band_min: null, comp_band_max: null, opened_at: daysAgo(90), closed_at: null, business_unit: null,
    headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, search_firm_used: false,
    ...over,
  });
  const requisitions: Requisition[] = [
    req({ req_id: REQ_1, req_number: 'JR-201', req_title: 'Staff Engineer', function: 'Engineering', hiring_manager_id: HM_A, recruiter_id: REC_A, status: RequisitionStatus.Open }),
    req({ req_id: REQ_2, req_number: 'JR-202', req_title: 'Account Executive', function: 'Sales', hiring_manager_id: HM_B, recruiter_id: REC_B, status: RequisitionStatus.Open }),
    req({ req_id: REQ_3, req_number: 'JR-203', req_title: 'Data Engineer', function: 'Engineering', hiring_manager_id: HM_A, recruiter_id: REC_B, status: RequisitionStatus.Open }),
    req({ req_id: REQ_CLOSED, req_number: 'JR-200', req_title: 'Platform Engineer', function: 'Engineering', hiring_manager_id: HM_B, recruiter_id: REC_A, status: RequisitionStatus.Closed, closed_at: daysAgo(30) }),
  ];
  const cand = (id: string, reqId: string, stage: string, enteredDaysAgo: number, over: Partial<Candidate> = {}, name?: string): Candidate => ({
    candidate_id: id, req_id: reqId, source: 'Other', applied_at: daysAgo(60), first_contacted_at: null,
    current_stage: stage, current_stage_entered_at: daysAgo(enteredDaysAgo), disposition: CandidateDisposition.Active,
    hired_at: null, offer_extended_at: null, offer_accepted_at: null,
    // Never read by the queue; planted to prove nothing copies it out.
    ...(name ? { candidate_name: name, raw_data: { name } } as unknown as Partial<Candidate> : {}),
    ...over,
  });
  // [id, req, stage, days in stage, name?]
  const people: Array<[string, string, string, number, string?]> = [
    ['c-101', REQ_1, 'HM_SCREEN', 10, PLANTED_NAMES[0]], // review 7 days overdue: P0
    ['c-102', REQ_2, 'HM_SCREEN', 5],                    // review 2 days overdue: P1, and past HM pace (covered)
    ['c-103', REQ_3, 'FINAL', 6, PLANTED_NAMES[1]],      // decision overdue
    ['c-104', REQ_2, 'SCREEN', 9, PLANTED_NAMES[2]],     // past Screen pace: recruiter's
    ['c-105', REQ_3, 'ONSITE', 12],                      // past Onsite pace: the HM's
    ['c-106', REQ_1, 'SCREEN', 1],                       // inside pace
    ['c-107', REQ_1, 'SCREEN', 8],                       // past Screen pace on another req
    ['c-108', REQ_2, 'SCREEN', 4],                       // past Screen pace, same req as c-104
    ['c-109', REQ_3, 'HM_SCREEN', 2],                    // inside review time
    ['c-111', REQ_2, 'ONSITE', 7],                       // onsite held 5 days ago, no scorecard: feedback due
    ['c-112', REQ_1, 'HM_SCREEN', 8],                    // HM screen held and carded: a decision, not a review
    ['c-113', REQ_3, 'ONSITE', 9],                       // onsite recorded by scorecard alone (the kit is booked for c-111)
  ];
  const candidates: Candidate[] = people.map(([id, reqId, stage, days, name]) => cand(id, reqId, stage, days, {}, name));
  candidates.push(cand('c-110', REQ_1, 'SCREEN', 20, { disposition: CandidateDisposition.Rejected }));
  let n = 0;
  const entry = (candidateId: string, reqId: string, toStage: string, at: Date, name?: string): Event => ({
    event_id: `e${++n}`, candidate_id: candidateId, req_id: reqId, event_type: EventType.STAGE_CHANGE,
    from_stage: null, to_stage: toStage, actor_user_id: REC_A, event_at: at,
    metadata_json: name ? { candidate_name: name } : null,
  } as Event);
  const events: Event[] = [];
  for (const [id, reqId, stage, days, name] of people) {
    events.push(entry(id, reqId, 'APPLIED', daysAgo(60)));
    events.push(entry(id, reqId, stage, daysAgo(days), name));
  }
  events.push(entry('c-110', REQ_1, 'SCREEN', daysAgo(20)));
  // Interviews: sittings (booked kits, held when completed) and scorecards, as the Greenhouse sync records them.
  const sitting = (id: string, candidateId: string, reqId: string, stage: string, start: Date, kit: string, step: number, by: string): Event => {
    const end = new Date(start.getTime() + 3_600_000);
    return {
      event_id: id, candidate_id: candidateId, req_id: reqId, event_type: EventType.INTERVIEW_COMPLETED, from_stage: null, to_stage: stage,
      actor_user_id: by, event_at: end,
      metadata_json: JSON.stringify({ started_at: start.toISOString(), ended_at: end.toISOString(), duration_min: 60, interviewer_ids: [by], interview_name: kit, gh_interview_id: step }),
    } as unknown as Event;
  };
  const card = (id: string, candidateId: string, reqId: string, stage: string, filed: Date, kit: string, step: number, by: string, day?: Date): Event => ({
    event_id: id, candidate_id: candidateId, req_id: reqId, event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: stage,
    actor_user_id: by, event_at: filed,
    metadata_json: JSON.stringify({ interviewer_id: by, overall_recommendation: 'yes', interview_name: kit, gh_interview_id: step, ...(day ? { interviewed_at: day.toISOString() } : {}) }),
  } as unknown as Event);
  events.push(
    sitting('i-111', 'c-111', REQ_2, 'ONSITE', daysAgo(5), 'Onsite Panel', 500, HM_B),
    sitting('i-112', 'c-112', REQ_1, 'HM_SCREEN', daysAgo(6), 'Manager Chat', 600, HM_A),
    card('f-112', 'c-112', REQ_1, 'HM_SCREEN', daysAgo(6), 'Manager Chat', 600, HM_A),
    card('f-113', 'c-113', REQ_3, 'ONSITE', daysAgo(7), 'Onsite Panel', 501, HM_A, daysAgo(8)),
  );
  const config: DashboardConfig = { ...DEFAULT_CONFIG, slaPolicies: DEFAULT_SLA_POLICIES, dataWindowDays: null } as DashboardConfig;
  return { requisitions, candidates, events, users, config };
}

type Handler = (e: { data: unknown }) => void;

/** The real metrics Worker module, driven through its message handler. */
function runWorker(rows: QueryRows): any {
  let handler: Handler | null = null;
  const posted: any[] = [];
  Object.defineProperty(global, 'self', {
    configurable: true,
    writable: true,
    value: { addEventListener: (_t: string, h: Handler) => { handler = h; }, removeEventListener: () => {}, postMessage: (m: unknown) => posted.push(m) },
  });
  jest.isolateModules(() => { require('../../productivity-dashboard/workers/metrics.worker'); });
  handler!({
    data: {
      type: 'calculate', id: 'parity', datasetVersion: 'v1', rowsKey: 1,
      requisitions: rows.requisitions, candidates: rows.candidates, events: rows.events, users: rows.users, config: rows.config,
      filters: { dateRange: { startDate: daysAgo(90), endDate: ASOF }, useWeighted: false, normalizeByLoad: false },
      selectedRecruiterId: null, heldAsOf: ASOF.getTime(),
    },
  });
  expect(posted.find(m => m.type === 'error')).toBeUndefined();
  const cc = posted.find(m => m.type === 'cc-data');
  expect(cc).toBeTruthy();
  return cc.data;
}

/** The Command Center's composition of the Worker payload (useCommandCenterData), with the wall clock pinned to the run's. */
function browserQueue(cc: any, rows: QueryRows): ActionItem[] {
  jest.useFakeTimers('modern');
  jest.setSystemTime(ASOF);
  try {
    return generateUnifiedActionQueue({
      hmActions: cc.pendingActions,
      explanations: new Map(),
      requisitions: rows.requisitions,
      users: rows.users,
      datasetId: 'dataset_default',
      includeManualActions: true,
      paceActions: paceActions(cc.pace, rows.requisitions, rows.users, new Set(cc.pendingActions.map((a: any) => a.candidateId).filter((id: unknown): id is string => !!id))),
    });
  } finally {
    jest.useRealTimers();
  }
}

const summary = (q: ActionItem[]) => q.map(a => [a.action_id, a.priority, a.action_type, a.owner_type, a.req_id]);

beforeEach(() => { window.localStorage.clear(); });

describe('actionQueueFromRows: parity with the metrics Worker path', () => {
  const rows = fixture();
  const cc = runWorker(fixture());
  const browser = browserQueue(cc, rows);
  const server = actionQueueFromRows(fixture(), ASOF);

  it('the fixture exercises HM actions, pace actions, covered people and more than one priority', () => {
    const types = new Set(server.map(a => a.action_type));
    expect(types.has('REVIEW_DUE')).toBe(true);
    expect(types.has('PACE_BEHIND')).toBe(true);
    expect(types.has('DECISION_DUE')).toBe(true);
    // The interview classification feeds the queue: a held interview with no scorecard, and a held HM screen.
    expect(types.has('FEEDBACK_DUE')).toBe(true);
    expect(server.find(a => a.action_type === 'FEEDBACK_DUE')?.application_id).toBe('c-111');
    expect(server.some(a => a.action_type === 'DECISION_DUE' && a.application_id === 'c-112')).toBe(true);
    expect(new Set(server.map(a => a.priority)).size).toBeGreaterThan(1);
    // c-102 waits past HM pace but has a review action already: chased there, not twice.
    const paceIds = server.filter(a => a.action_type === 'PACE_BEHIND').flatMap(a => a.candidate_ids ?? []);
    expect(paceIds).not.toContain('c-102');
    expect(paceIds).toEqual(expect.arrayContaining(['c-104', 'c-105', 'c-107', 'c-108']));
  });

  it('gives the same action ids, priorities and order', () => {
    expect(server.length).toBeGreaterThan(0);
    expect(summary(server)).toEqual(summary(browser));
  });

  it('gives the same actions, field for field, at the same clock', () => {
    expect(server).toEqual(browser);
  });

  it('the Worker posts what the shared inputs give for the same rows', () => {
    const inputs = actionQueueInputs(fixture(), ASOF);
    expect(cc.pendingActions).toEqual(inputs.pendingActions);
    expect(cc.pace).toEqual(inputs.pace);
  });
});

describe('actionQueueFromRows: server mode', () => {
  it('never reads browser storage, and applies the done states passed in', () => {
    const getItem = jest.spyOn(Storage.prototype, 'getItem');
    const open = actionQueueFromRows(fixture(), ASOF);
    const first = open[0];
    const withStates = actionQueueFromRows(fixture(), ASOF, { [first.action_id]: 'DONE' });
    expect(getItem).not.toHaveBeenCalled();
    getItem.mockRestore();
    expect(withStates.find(a => a.action_id === first.action_id)?.status).toBe('DONE');
    expect(withStates.filter(a => a.status === 'OPEN')).toHaveLength(open.length - 1);
  });

  it('a manual action saved in this browser stays out of the server queue', () => {
    window.localStorage.setItem('platovue_manual_actions_server', JSON.stringify([{ action_id: 'manual-1', owner_type: 'TA_OPS', owner_id: 'x', owner_name: 'x', req_id: REQ_1, action_type: 'DATA_HYGIENE', title: 'Manual', priority: 'P0', due_in_days: 0, due_date: ASOF.toISOString(), evidence: { kpi_key: 'x', explain_provider_key: 'x', short_reason: 'x' }, recommended_steps: [], created_at: ASOF.toISOString(), status: 'OPEN' }]));
    expect(actionQueueFromRows(fixture(), ASOF).some(a => a.action_id === 'manual-1')).toBe(false);
  });

  it('due dates follow the clock passed in, not the wall clock', () => {
    const queue = actionQueueFromRows(fixture(), ASOF);
    for (const a of queue) expect(a.due_date.getTime()).toBe(ASOF.getTime() + a.due_in_days * 86_400_000);
  });
});

describe('actionsInScope: cut as the Command Center cuts', () => {
  const rows = fixture();
  const queue = actionQueueFromRows(fixture(), ASOF);
  const reqsOf = (q: ActionItem[]) => Array.from(new Set(q.map(a => a.req_id))).sort();

  it('the recruiter filter keeps the reqs that recruiter owns', () => {
    expect(reqsOf(actionsInScope(queue, rows.requisitions, { recruiterIds: [REC_B] }))).toEqual([REQ_2, REQ_3]);
  });

  it('the hiring manager filter keeps that manager\'s reqs', () => {
    expect(reqsOf(actionsInScope(queue, rows.requisitions, { hiringManagerIds: [HM_A] }))).toEqual([REQ_1, REQ_3]);
  });

  it('a dimension filter keeps the reqs inside it', () => {
    expect(reqsOf(actionsInScope(queue, rows.requisitions, { functions: ['Sales'] }))).toEqual([REQ_2]);
  });
});

describe('the fact pack carries the queue', () => {
  const scope = (over: Partial<ScopeLike> = {}): ScopeLike => ({
    filters: { dateRange: { startDate: daysAgo(90), endDate: ASOF }, useWeighted: false, normalizeByLoad: false },
    reqIds: null, hiringManagerIds: [], recruiterIds: [], showPeopleNames: false, timezone: 'UTC', ...over,
  });

  it('the company-wide pack reports the open actions instead of "not supplied"', () => {
    const rows = fixture();
    const queue = actionQueueFromRows(fixture(), ASOF);
    const { pack, violations } = filteredPack(rows, scope(), { orgId: 'o', orgName: 'Example Co', now: ASOF });
    expect(violations).toEqual([]);
    expect(pack.actions.available).toBe(true);
    expect(pack.control_tower.action_summary.total_open).toBe(queue.filter(a => a.status === 'OPEN').length);
  });

  it('a filtered pack counts only the actions on reqs in scope, and a req_ids cut does the same', () => {
    const rows = fixture();
    const queue = actionQueueFromRows(fixture(), ASOF);
    const byRecruiter = filteredPack(rows, scope({ filters: { ...scope().filters, recruiterIds: [REC_A] }, recruiterIds: [REC_A] }), { orgId: 'o', orgName: 'Example Co', now: ASOF });
    expect(byRecruiter.pack.control_tower.action_summary.total_open).toBe(queue.filter(a => a.req_id === REQ_1).length);
    const byReq = filteredPack(rows, scope({ reqIds: new Set([REQ_2]) }), { orgId: 'o', orgName: 'Example Co', now: ASOF });
    expect(byReq.pack.control_tower.action_summary.total_open).toBe(queue.filter(a => a.req_id === REQ_2).length);
  });

  it('with no SLA set, pace is measured on the hires of every role, so a req_ids cut to another role still finds who is late', () => {
    const rows = fixture();
    rows.config = { ...rows.config, slaPolicies: [] } as DashboardConfig;
    // Six past hires on the closed role, each 1..6 days at Recruiter Screen: the line is 6 days.
    for (let i = 1; i <= 6; i++) {
      const id = `h-${i}`;
      rows.candidates.push({
        candidate_id: id, req_id: REQ_CLOSED, source: 'Other', applied_at: daysAgo(120), first_contacted_at: null,
        current_stage: 'HIRED', current_stage_entered_at: daysAgo(40), disposition: CandidateDisposition.Hired,
        hired_at: daysAgo(40), offer_extended_at: null, offer_accepted_at: daysAgo(40),
      } as Candidate);
      rows.events.push(
        { event_id: `eh${i}a`, candidate_id: id, req_id: REQ_CLOSED, event_type: EventType.STAGE_CHANGE, from_stage: null, to_stage: 'SCREEN', actor_user_id: REC_A, event_at: daysAgo(100), metadata_json: null } as Event,
        { event_id: `eh${i}b`, candidate_id: id, req_id: REQ_CLOSED, event_type: EventType.STAGE_CHANGE, from_stage: null, to_stage: 'HM_SCREEN', actor_user_id: REC_A, event_at: daysAgo(100 - i), metadata_json: null } as Event,
      );
    }
    const byReq = filteredPack(rows, scope({ reqIds: new Set([REQ_1]) }), { orgId: 'o', orgName: 'Example Co', now: ASOF });
    // c-107 has waited 8 days at Screen on the Staff Engineer role, past the hires' 6.
    expect(byReq.pack.actions.top_p1.map(a => a.action_type)).toContain('PACE_BEHIND');
  });

  it('a req_ids cut lists the whole queue\'s own actions on that req (the queue is built over every row, then cut)', () => {
    const rows = fixture();
    const queue = actionQueueFromRows(fixture(), ASOF);
    const byReq = filteredPack(rows, scope({ reqIds: new Set([REQ_3]) }), { orgId: 'o', orgName: 'Example Co', now: ASOF });
    const listed = [...byReq.pack.actions.top_p0, ...byReq.pack.actions.top_p1].map(a => a.action_id).sort();
    const expected = queue.filter(a => a.req_id === REQ_3 && (a.priority === 'P0' || a.priority === 'P1')).map(a => a.action_id).sort();
    expect(listed).toEqual(expected);
  });
});

describe('privacy: no candidate name or identifier in the queue\'s words or the pack', () => {
  const words = (a: ActionItem) => [a.title, a.evidence.short_reason, ...a.recommended_steps].join(' \n ');

  it('the hand-built queue names nobody it planted', () => {
    const queue = actionQueueFromRows(fixture(), ASOF);
    expect(queue.length).toBeGreaterThan(0);
    for (const a of queue) {
      for (const name of PLANTED_NAMES) {
        expect(words(a)).not.toContain(name);
        expect(words(a)).not.toContain(name.split(' ')[1]);
      }
      expect(words(a)).not.toMatch(/c-1\d\d/);
    }
  });

  it('the pack\'s actions carry no candidate ids or names', () => {
    const { pack } = filteredPack(fixture(), {
      filters: { dateRange: { startDate: daysAgo(90), endDate: ASOF }, useWeighted: false, normalizeByLoad: false },
      reqIds: null, hiringManagerIds: [], recruiterIds: [], showPeopleNames: false, timezone: 'UTC',
    }, { orgId: 'o', orgName: 'Example Co', now: ASOF });
    const json = JSON.stringify({ actions: pack.actions, summary: pack.control_tower.action_summary });
    expect(json).not.toMatch(/c-1\d\d|candidate_ids|application_id/);
    for (const name of PLANTED_NAMES) expect(json).not.toContain(name);
  });

  it('the example company\'s queue names none of its candidates', () => {
    jest.useFakeTimers('modern');
    jest.setSystemTime(EVAL_AS_OF);
    try {
      const demo = buildDemoRows(EVAL_AS_OF, DEMO_SEED);
      const prepared = prepareOrgRows(
        { requisitions: demo.requisitions, candidates: demo.candidates, events: demo.events, users: demo.users },
        { stageMapping: { mappings: demo.stageMappings as StageMapping[], unmappedStages: [], isComplete: true } },
      );
      const queue = actionQueueFromRows(prepared, EVAL_AS_OF);
      expect(queue.length).toBeGreaterThan(0);
      const names = Array.from(new Set(demo.names.values()));
      const text = queue.map(words).join('\n');
      for (const name of names) expect(text).not.toContain(name);
      const ids = new Set(demo.candidates.map(c => c.candidate_id));
      for (const id of ids) expect(text).not.toContain(id);
    } finally {
      jest.useRealTimers();
    }
  });
});
