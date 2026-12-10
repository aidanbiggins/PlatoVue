// Phase 9g: the metrics Worker posts the recruiter productivity report in its
// cc-data payload, built from the run's own complexity scores, clock, data
// window and interview stages — the same report the service gives for the
// same inputs. A filter-only run on retained rows carries it too.

import { DEFAULT_CONFIG } from '../../types/config';
import type { MetricFilters } from '../../types';
import { measureRecruiterProductivity } from '../../services/recruiterProductivityService';
import { calculateAllComplexityScores, calculateHMFrictionMetrics, createHMWeightsMap } from '../../services/complexityScoring';
import { bookedKitsOf, interviewStagesRecorded } from '../../services/interviewCalendarService';
import { ASOF, cand, evt, sep, syntheticDataset } from '../../services/__fixtures__/productivityFixtures';
import { CandidateDisposition, EventType } from '../../types/entities';
import { commandCenterScopedRows, commandCenterScopeKey } from '../../services/commandCenterScope';
import { measureHiringRunway } from '../../services/hiringRunwayService';

const data = syntheticDataset({ reqs: 8, candidates: 200, recruiters: 3, days: 60, seed: 5 });
const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(2026, 7, 3), endDate: new Date(2026, 8, 13, 23, 59, 59, 999) },
  useWeighted: false,
  normalizeByLoad: false,
};

type Handler = (e: any) => void;

function loadWorker(): { send: (data: any) => any[] } {
  let handler: Handler | null = null;
  const posted: any[] = [];
  Object.defineProperty(global, 'self', {
    configurable: true,
    writable: true,
    value: {
      addEventListener: (_type: string, h: Handler) => { handler = h; },
      removeEventListener: () => {},
      postMessage: (m: any) => posted.push(m),
    },
  });
  jest.isolateModules(() => { require('../metrics.worker'); });
  expect(handler).toBeTruthy();
  return {
    send: (message: any) => {
      posted.length = 0;
      handler!({ data: message });
      return [...posted];
    },
  };
}

const clone = <T,>(rows: T[]): T[] => rows.map(r => ({ ...r }));

describe('metrics Worker Phase 9g: recruiter productivity', () => {
  const stages = interviewStagesRecorded(data.events);
  const windowStart = new Date(2026, 7, 10).getTime();

  it('posts the report in cc-data, as the service builds it for the run\'s inputs', () => {
    const worker = loadWorker();
    const requisitions = clone(data.requisitions);
    const candidates = clone(data.candidates);
    const events = clone(data.events);
    const posted = worker.send({
      type: 'calculate', id: 'p1', datasetVersion: 'v1', rowsKey: 1,
      requisitions, candidates, events, users: data.users, config: DEFAULT_CONFIG,
      filters: { ...FILTERS, dateRange: { ...FILTERS.dateRange } }, selectedRecruiterId: null,
      interviewStages: stages, heldAsOf: ASOF.getTime(), dataWindowStart: windowStart,
    });
    expect(posted.find(m => m.type === 'error')).toBeUndefined();
    const cc = posted.find(m => m.type === 'cc-data');
    expect(cc).toBeTruthy();
    const report = cc.data.recruiterProductivity;
    expect(report).toBeTruthy();

    const complexityScores = calculateAllComplexityScores(
      requisitions, createHMWeightsMap(calculateHMFrictionMetrics(requisitions, events, data.users, FILTERS, DEFAULT_CONFIG)), DEFAULT_CONFIG,
    );
    const expected = measureRecruiterProductivity({
      requisitions, candidates, events, users: data.users, config: DEFAULT_CONFIG, filters: FILTERS,
      complexityScores, asOf: ASOF, interviewStages: stages, dataWindowStart: windowStart,
    });
    expect(report.asOf).toBe(ASOF.getTime());
    expect(report.range.start).toBe(windowStart);
    expect(report.team).toEqual(expected.team);
    expect(report.rows).toEqual(expected.rows);
    expect(report.followUps.scorecards.owed).toBe(expected.followUps.scorecards.owed);
    expect(report.team.screens.count).toBeGreaterThan(0);

    // A filter change on the rows the Worker kept: the report follows the filter.
    const again = worker.send({
      type: 'calculate', id: 'p2', datasetVersion: 'v2', rowsKey: 1,
      users: data.users, config: DEFAULT_CONFIG,
      filters: { ...FILTERS, dateRange: { ...FILTERS.dateRange }, recruiterIds: ['rec-1'] }, selectedRecruiterId: null,
      interviewStages: stages, heldAsOf: ASOF.getTime(), dataWindowStart: windowStart,
    });
    const narrowed = again.find(m => m.type === 'cc-data').data.recruiterProductivity;
    expect(narrowed.selection).toEqual(['rec-1']);
    expect(narrowed.rows.map((r: any) => r.key)).toEqual(['rec-1']);
  });
});

describe('metrics Worker Phase 9g: what the main thread passes beside the rows', () => {
  it('seeds the Juicebox-matched people it is given as sourcer rows, and reads the store-wide flags', () => {
    const worker = loadWorker();
    const users = [...data.users, { user_id: 'jb-9', name: 'Jo Outreach', role: 'Recruiter', team: 'TA', manager_user_id: null, email: null } as any];
    const base = {
      type: 'calculate', datasetVersion: 'v1', rowsKey: 7,
      requisitions: clone(data.requisitions), candidates: clone(data.candidates), events: clone(data.events),
      users, config: DEFAULT_CONFIG, selectedRecruiterId: null,
      interviewStages: { SCREEN: true, HM_SCREEN: true, ONSITE: false }, heldAsOf: ASOF.getTime(), dataWindowStart: null,
    };
    const filters = () => ({ ...FILTERS, dateRange: { ...FILTERS.dateRange }, recruiterIds: ['jb-9'] });

    const without = worker.send({ ...base, id: 'q1', filters: filters() }).find(m => m.type === 'cc-data').data.recruiterProductivity;
    expect(without.rows).toEqual([]);

    const withInputs = worker.send({
      ...base, id: 'q2', filters: filters(),
      productivity: { sourcerIds: ['jb-9'], finalInterviewsRecorded: false, sourceCreditRecorded: true },
    }).find(m => m.type === 'cc-data').data.recruiterProductivity;
    expect(withInputs.rows.map((r: any) => [r.key, r.kind])).toEqual([['jb-9', 'sourcer']]);
    expect(withInputs.sourcerIds).toEqual(['jb-9']);
    expect(withInputs.notes.sourceCreditRecorded).toBe(true);
    // No onsite in the store and the main thread says no final either: full loops unknown.
    expect(withInputs.recorded.full_loops).toBe(false);
  });

  it('reads who sources from the main thread\'s store-wide list, not the rows it is given', () => {
    const worker = loadWorker();
    const users = [...data.users, { user_id: 'jb-9', name: 'Jo Outreach', role: 'Recruiter', team: 'TA', manager_user_id: null, email: null } as any];
    // A referral hire credited to Jo: the rows sent hold none of her Sourced-channel work.
    const referralHire = cand({
      candidate_id: 'jo-ref', req_id: data.requisitions[0].req_id, disposition: CandidateDisposition.Hired, is_hire: true,
      applied_at: sep(1), hired_at: sep(5), sourced_by_id: 'jb-9', normalized_source_category: 'Referral',
    });
    const base = {
      type: 'calculate', datasetVersion: 'v1', rowsKey: 8,
      requisitions: clone(data.requisitions), candidates: [...clone(data.candidates), referralHire], events: clone(data.events),
      users, config: DEFAULT_CONFIG, selectedRecruiterId: null,
      interviewStages: interviewStagesRecorded(data.events), heldAsOf: ASOF.getTime(), dataWindowStart: null,
    };
    // On the board, not under her selection: a selection gives a credited person a row whoever they are.
    const filters = () => ({ ...FILTERS, dateRange: { ...FILTERS.dateRange } });

    const without = worker.send({ ...base, id: 'e1', filters: filters() }).find(m => m.type === 'cc-data').data.recruiterProductivity;
    expect(without.rows.find((r: any) => r.key === 'jb-9')).toBeUndefined();

    const withList = worker.send({
      ...base, id: 'e2', filters: filters(), productivity: { establishedSourcerIds: ['jb-9'] },
    }).find(m => m.type === 'cc-data').data.recruiterProductivity;
    const jo = withList.rows.find((r: any) => r.key === 'jb-9');
    expect(jo?.kind).toBe('sourcer');
    expect(jo?.cells.hires.count).toBe(1);
  });
});

describe('metrics Worker: who the store shows sourcing, worked out here', () => {
  const users = [...data.users, { user_id: 'jb-9', name: 'Jo Outreach', role: 'Recruiter', team: 'TA', manager_user_id: null, email: null } as any];
  // Jo's prospect shows she sources; her referral hire is all a Referral-only slice keeps.
  const prospect = cand({
    candidate_id: 'jo-prospect', req_id: data.requisitions[0].req_id, applied_at: sep(2),
    sourced_by_id: 'jb-9', normalized_source_category: 'Sourced', is_prospect: true,
  });
  const referralHire = cand({
    candidate_id: 'jo-ref', req_id: data.requisitions[0].req_id, disposition: CandidateDisposition.Hired, is_hire: true,
    applied_at: sep(1), hired_at: sep(5), sourced_by_id: 'jb-9', normalized_source_category: 'Referral',
  });
  const message = (id: string, rowsKey: number, candidates: any[], storeKey: number, rowsAreStore: boolean) => ({
    type: 'calculate', id, datasetVersion: id, rowsKey,
    requisitions: clone(data.requisitions), candidates, events: clone(data.events),
    users, config: DEFAULT_CONFIG, selectedRecruiterId: null,
    filters: { ...FILTERS, dateRange: { ...FILTERS.dateRange }, recruiterIds: ['jb-9'] },
    interviewStages: interviewStagesRecorded(data.events), heldAsOf: ASOF.getTime(), dataWindowStart: null,
    productivity: { establishedSourcersOf: { storeKey, rowsAreStore } },
  });
  const reportIn = (posted: any[]) => posted.find(m => m.type === 'cc-data').data.recruiterProductivity;

  it('works the ids out of rows that are the store and reads them back for a source-filtered slice', () => {
    const worker = loadWorker();
    const store = reportIn(worker.send(message('s1', 1, [...clone(data.candidates), prospect, referralHire], 3, true)));
    expect(store.rows.map((r: any) => [r.key, r.kind])).toEqual([['jb-9', 'sourcer']]);

    const slice = reportIn(worker.send(message('s2', 2, [...clone(data.candidates), referralHire], 3, false)));
    expect(slice.rows.map((r: any) => [r.key, r.kind])).toEqual([['jb-9', 'sourcer']]);
    expect(slice.rows[0].cells.hires.count).toBe(1);
  });

  it('asks for the ids, before computing anything, when it does not hold the store named', () => {
    const worker = loadWorker();
    worker.send(message('k1', 1, [...clone(data.candidates), prospect, referralHire], 3, true));
    const posted = worker.send(message('k2', 2, [...clone(data.candidates), referralHire], 4, false));
    expect(posted.map(m => m.type)).toEqual(['ack', 'established-required']);
  });
});

describe('metrics Worker: the Productivity report alone, for new Juicebox people', () => {
  const users = [...data.users, { user_id: 'jb-9', name: 'Jo Outreach', role: 'Recruiter', team: 'TA', manager_user_id: null, email: null } as any];
  const calculate = (sourcerIds?: string[]) => ({
    type: 'calculate', id: 'c1', datasetVersion: 'v1', rowsKey: 1,
    requisitions: clone(data.requisitions), candidates: clone(data.candidates), events: clone(data.events),
    users, config: DEFAULT_CONFIG, selectedRecruiterId: null,
    filters: { ...FILTERS, dateRange: { ...FILTERS.dateRange }, recruiterIds: ['rec-1', 'jb-9'] },
    interviewStages: interviewStagesRecorded(data.events), heldAsOf: ASOF.getTime(), dataWindowStart: null,
    productivity: { finalInterviewsRecorded: false, sourceCreditRecorded: true, ...(sourcerIds ? { sourcerIds } : {}) },
  });

  it('rebuilds only the report from the last run\'s inputs, as a whole run with those people would', () => {
    const worker = loadWorker();
    const built = worker.send(calculate([])).find(m => m.type === 'cc-data').data.recruiterProductivity;
    expect(built.rows.map((r: any) => r.key)).not.toContain('jb-9');

    const posted = worker.send({ type: 'productivity', id: 'p1', datasetVersion: 'v1', sourcerIds: ['jb-9'], recentSourcerIds: [] });
    expect(posted.map(m => m.type)).toEqual(['ack', 'productivity']);
    const report = posted[1].data;
    expect(report.sourcerIds).toEqual(['jb-9']);
    expect(report.asOf).toBe(built.asOf);
    expect(report.rows.map((r: any) => [r.key, r.kind])).toContainEqual(['jb-9', 'sourcer']);

    const whole = loadWorker().send(calculate(['jb-9'])).find(m => m.type === 'cc-data').data.recruiterProductivity;
    expect(report.rows).toEqual(whole.rows);
    expect(report.team).toEqual(whole.team);
  });

  it('answers stale-cache for a version it did not build', () => {
    const worker = loadWorker();
    worker.send(calculate([]));
    const posted = worker.send({ type: 'productivity', id: 'p2', datasetVersion: 'v2', sourcerIds: ['jb-9'] });
    expect(posted.map(m => m.type)).toEqual(['ack', 'stale-cache']);
  });
});

describe('metrics Worker: one interview context per run (R7, docs/unbooked-interviews-2026-10-11.md)', () => {
  const base = (rowsKey: number, extra: { candidates?: any[]; events?: any[] } = {}) => ({
    type: 'calculate', datasetVersion: `v${rowsKey}`, rowsKey,
    requisitions: clone(data.requisitions),
    candidates: [...clone(data.candidates), ...(extra.candidates ?? [])],
    events: [...clone(data.events), ...(extra.events ?? [])],
    users: data.users, config: DEFAULT_CONFIG, selectedRecruiterId: null,
    filters: { ...FILTERS, dateRange: { ...FILTERS.dateRange } },
    interviewStages: interviewStagesRecorded(data.events), heldAsOf: ASOF.getTime(), dataWindowStart: null,
  });

  it('runs the workload screen load and the hiring runway at the run clock, not the wall clock', () => {
    const worker = loadWorker();
    const cc = worker.send({ ...base(21), id: 'c1' }).find(m => m.type === 'cc-data');
    expect(new Date(cc.data.hiringRunway.asOf).getTime()).toBe(ASOF.getTime());
    // The screens observed in the three weeks before the run clock (the data
    // ends at ASOF, weeks before the wall clock) feed the workload's screen load.
    const sources = JSON.stringify(cc.data.workloadAnalysis).match(/"source":"observed"/g) ?? [];
    expect(sources.length).toBeGreaterThan(0);
  });

  it("accepts the store's booked kits it is sent and counts the same with or without them: a card whose kit was booked only outside the slice counts at Greenhouse's stage either way", () => {
    const reqId = data.requisitions[0].req_id;
    const interviewer = data.requisitions[0].recruiter_id;
    const extra = {
      candidates: [cand({ candidate_id: 'kit-c', req_id: reqId, applied_at: sep(1) })],
      events: [evt({
        event_id: 'kit-card', candidate_id: 'kit-c', req_id: reqId, event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'SCREEN',
        event_at: sep(3, 15), actor_user_id: interviewer,
        metadata_json: JSON.stringify({ interviewer_id: interviewer, gh_interview_id: 4242, interview_name: 'Outside Kit', interviewed_at: sep(3, 12).toISOString() }),
      })],
    };
    const storeKits = [...bookedKitsOf(base(0, extra).events as any), 'outside kit'].sort();
    const screens = (message: any) => worker.send(message).find(m => m.type === 'cc-data').data.recruiterProductivity.team.screens.count;
    const worker = loadWorker();
    const withStoreKits = screens({ ...base(22, extra), id: 'k1', bookedKits: storeKits });
    const sliceOnly = screens({ ...base(23, extra), id: 'k2' });
    expect(withStoreKits).toBe(sliceOnly);
    // The card is counted at all (the same run without the card has one screen fewer).
    const noCard = screens({ ...base(24), id: 'k3' });
    expect(sliceOnly).toBe(noCard + 1);
  });

  describe("the store's booked-length medians on a source-filtered slice", () => {
    const reqId = data.requisitions[0].req_id;
    const interviewer = data.requisitions[0].recruiter_id;
    // A screen recorded by scorecard only, by the req's own recruiter, inside the window.
    const extra = {
      candidates: [cand({ candidate_id: 'med-c', req_id: reqId, applied_at: sep(1) })],
      events: [evt({
        event_id: 'med-card', candidate_id: 'med-c', req_id: reqId, event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'SCREEN',
        event_at: sep(3, 15), actor_user_id: interviewer,
        metadata_json: JSON.stringify({ interviewer_id: interviewer, gh_interview_id: 4343, interview_name: 'Outside Kit', interviewed_at: sep(3, 12).toISOString() }),
      })],
    };
    const kits = () => [...bookedKitsOf(base(0, extra).events as any), 'outside kit'].sort();
    const wire = { byPerson: [[interviewer, [['SCREEN', { minutes: 17, n: 3 }]]]], byStage: [['SCREEN', { minutes: 30, n: 40 }]] };
    const reasonsIn = (posted: any[]) => (posted.find(m => m.type === 'cc-data').data.workloadAnalysis.recruiterSummaries as any[])
      .flatMap(s => (s.screenLoad?.screens ?? []) as any[])
      .filter(r => r.candidateId === 'med-c')
      .map(r => r.reason);

    it('posts the medians a run on the store rows built, once, for the main thread to keep', () => {
      const worker = loadWorker();
      const first = worker.send({ ...base(31), id: 'm1', interviewStore: { storeKey: 5, rowsAreStore: true } });
      const posted = first.filter(m => m.type === 'length-medians');
      expect(posted).toHaveLength(1);
      expect(posted[0].data.storeKey).toBe(5);
      // Wire form: plain arrays, no Maps or functions (structured clone and JSON both carry it).
      expect(posted[0].data.medians).toEqual({ byPerson: expect.any(Array), byStage: expect.any(Array) });
      // A filter change on the same rows: same classification, same medians, not posted again.
      const again = worker.send({ type: 'calculate', id: 'm2', datasetVersion: 'v31b', rowsKey: 31, users: data.users, config: DEFAULT_CONFIG,
        filters: { ...FILTERS, dateRange: { ...FILTERS.dateRange } }, selectedRecruiterId: null, interviewStages: interviewStagesRecorded(data.events),
        heldAsOf: ASOF.getTime(), dataWindowStart: null, interviewStore: { storeKey: 5, rowsAreStore: true } });
      expect(again.some(m => m.type === 'length-medians')).toBe(false);
      expect(again.some(m => m.type === 'cc-data')).toBe(true);
    });

    it('asks for them, before computing anything, on a slice of a store it never saw', () => {
      const worker = loadWorker();
      const posted = worker.send({ ...base(32, extra), id: 'm3', bookedKits: kits(), interviewStore: { storeKey: 9, rowsAreStore: false } });
      expect(posted.map(m => m.type)).toEqual(['ack', 'medians-required']);
    });

    it('prices an unbooked screen at the medians the main thread sends, never building them from the slice', () => {
      const worker = loadWorker();
      const posted = worker.send({
        ...base(33, extra), id: 'm4', bookedKits: kits(),
        interviewStore: { storeKey: 9, rowsAreStore: false }, storeLengthMedians: { storeKey: 9, medians: wire },
      });
      expect(posted.some(m => m.type === 'length-medians')).toBe(false);
      expect(reasonsIn(posted)).toEqual(['Recorded interviewer · Recorded by scorecard, not scheduled in Greenhouse · est. 17 min, own median of 3 booked screens']);
      // Kept for the next slice run on the same store: no need to send them again.
      const next = worker.send({ ...base(34, extra), id: 'm5', bookedKits: kits(), interviewStore: { storeKey: 9, rowsAreStore: false } });
      expect(reasonsIn(next)).toEqual(['Recorded interviewer · Recorded by scorecard, not scheduled in Greenhouse · est. 17 min, own median of 3 booked screens']);
    });

    it('goes on with lengths unknown when the main thread says the store has none to give', () => {
      const worker = loadWorker();
      const posted = worker.send({
        ...base(35, extra), id: 'm6', bookedKits: kits(),
        interviewStore: { storeKey: 11, rowsAreStore: false }, storeLengthMedians: { storeKey: 11, medians: null },
      });
      expect(reasonsIn(posted)).toEqual(['Recorded interviewer · Recorded by scorecard, not scheduled in Greenhouse · length unknown']);
    });
  });
});

// The Command Center's filtered view: the Worker measures the hiring runway
// for the reqs a dimension or recruiter filter leaves, so the page never
// classifies the whole store's interviews on the main thread.
describe('metrics Worker: hiring runway for the filtered view', () => {
  const run = (worker: ReturnType<typeof loadWorker>, id: string, rowsKey: number, extra: Partial<MetricFilters> = {}) => worker.send({
    type: 'calculate', id, datasetVersion: `v-${id}`, rowsKey,
    requisitions: clone(data.requisitions), candidates: clone(data.candidates), events: clone(data.events),
    users: data.users, config: DEFAULT_CONFIG, selectedRecruiterId: null,
    filters: { ...FILTERS, dateRange: { ...FILTERS.dateRange }, ...extra },
    interviewStages: interviewStagesRecorded(data.events), heldAsOf: ASOF.getTime(), dataWindowStart: null,
  }).find((m: any) => m.type === 'cc-data').data;

  it('is absent with no filter narrowing the reqs', () => {
    const cc = run(loadWorker(), 's1', 41);
    expect(cc.hiringRunway).toBeTruthy();
    expect(cc.hiringRunwayScoped).toBeUndefined();
  });

  it('measures the view a recruiter filter leaves, under the filters\' key, as the service does for those rows', () => {
    const recruiterId = data.requisitions[0].recruiter_id as string;
    const cc = run(loadWorker(), 's2', 42, { recruiterIds: [recruiterId] });
    expect(cc.hiringRunwayScoped.scopeKey).toBe(commandCenterScopeKey({ recruiterIds: [recruiterId] }));
    const rows = commandCenterScopedRows(clone(data.requisitions), clone(data.candidates), { recruiterIds: [recruiterId] })!;
    const reqIds = new Set(rows.requisitions.map(r => r.req_id));
    const expected = measureHiringRunway({
      requisitions: rows.requisitions, candidates: rows.candidates, events: clone(data.events).filter(e => reqIds.has(e.req_id)),
      users: data.users, config: DEFAULT_CONFIG, now: ASOF,
    });
    const got = cc.hiringRunwayScoped.measurements;
    expect(got.demand.openReqs).toBe(expected.demand.openReqs);
    expect(got.demand.openReqs).toBeLessThan(cc.hiringRunway.demand.openReqs);
    expect(got.supply.weeklyCounts).toEqual(expected.supply.weeklyCounts);
    expect(got.lag.medianDays).toBe(expected.lag.medianDays);
  });
});

