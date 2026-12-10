// Parity harness for the benchmark measures (docs/benchmarks-plan-2026-10-08.md, section 9).
//
// A benchmark row must equal the number the app shows for the same window, so
// each measure is checked against the app's own service called the way its
// screen calls it, and against a hand-counted value so the check is not only
// the module agreeing with itself.

import { DEFAULT_CONFIG, type DashboardConfig } from '../../productivity-dashboard/types/config';
import { CandidateDisposition, EventType, RequisitionStatus } from '../../productivity-dashboard/types/entities';
import type { Candidate, Event, Requisition, User } from '../../productivity-dashboard/types/entities';
import { assessAllReqHealth, calculateTTFComparison } from '../../productivity-dashboard/services/reqHealthService';
import { DEFAULT_HYGIENE_SETTINGS } from '../../productivity-dashboard/types/dataHygieneTypes';
import { buildOfferAnalysis } from '../../productivity-dashboard/services/offerAnalysisService';
import { computeInterviewerLoad } from '../../productivity-dashboard/services/interviewerLoadService';
import { daysToFirstScreen, median } from '../../productivity-dashboard/services/rolePeerComparisonService';
import { rowsByReq } from '../../productivity-dashboard/services/roleCohortService';
import { BENCHMARK_METRIC_KEYS, BENCHMARK_PERIODS } from '../benchmarkTypes';
import { benchmarkWindow, computeBenchmarkMeasures } from '../benchmarkMetrics';
import { measuresFromRawRows } from '../benchmarkJob';
import { applyDataBoundary } from '../prepareOrgRows';
import { lastDaysRange } from '../presetRange';

const NOW = new Date('2026-10-08T12:00:00Z');
const DAY = 86400000;
const HOUR = 3600000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const QUEUE = 'REQ-QUEUE';

let seq = 0;
function fixture() {
  const config: DashboardConfig = { ...DEFAULT_CONFIG, requisitionPurposes: { [QUEUE]: 'review_queue' } } as DashboardConfig;
  const req = (id: string, openedDaysAgo: number | null, status = RequisitionStatus.Open): Requisition => ({
    req_id: id, req_number: id, req_title: `Role ${id}`, status, opened_at: openedDaysAgo === null ? null : ago(openedDaysAgo), closed_at: null,
    recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', function: 'Engineering', level: 'IC3', raw_data: null,
  } as unknown as Requisition);
  const requisitions: Requisition[] = [
    req('REQ-A', 120, RequisitionStatus.Closed),   // hire 60d ago, TTF 60 - 0.. see below
    req('REQ-B', 70, RequisitionStatus.Closed),    // hire 20d ago
    req('REQ-C', 100, RequisitionStatus.Closed),   // hire 10d ago
    req('REQ-ZOMBIE', 200),                        // open, hire 85d ago then silence: a zombie
    req('REQ-S1', 50), req('REQ-S2', 30), req('REQ-S3', 10), // opened in the 90-day window, first screens
    req('REQ-NODATE', null),                       // no open date: no first-screen value
    req('REQ-OLD', 300),                           // opened outside both windows
    req(QUEUE, 40),                                // review queue: out of every measure
  ];
  const candidates: Candidate[] = [];
  const events: Event[] = [];
  const cand = (id: string, reqId: string, over: Partial<Candidate>): Candidate => {
    const c = { candidate_id: id, req_id: reqId, source: 'Referral', current_stage: 'APPLIED', disposition: CandidateDisposition.Active, applied_at: ago(150),
      hired_at: null, offer_extended_at: null, offer_accepted_at: null, offer_declined_at: null, rejected_at: null, withdrawn_at: null, ...over } as unknown as Candidate;
    candidates.push(c);
    return c;
  };
  const ev = (candidate_id: string, req_id: string, event_type: EventType, event_at: Date, extra: Partial<Event> = {}, meta: Record<string, unknown> | null = null) => {
    events.push({ event_id: `e${seq++}`, candidate_id, req_id, event_type, event_at, from_stage: null, to_stage: null, actor_user_id: 'rec-1',
      metadata_json: meta ? JSON.stringify(meta) : null, ...extra } as Event);
  };
  const hire = (id: string, reqId: string, appliedDaysAgo: number, hiredDaysAgo: number) => cand(id, reqId, {
    applied_at: ago(appliedDaysAgo), hired_at: ago(hiredDaysAgo), disposition: CandidateDisposition.Hired, is_hire: true, current_stage: 'HIRED',
    offer_extended_at: ago(hiredDaysAgo + 3), offer_accepted_at: ago(hiredDaysAgo + 1),
  });

  // True TTF: REQ-A opened 120d ago, hired 60d ago (60); REQ-B 70 -> 20 (50); REQ-C 100 -> 10 (90). Median 60.
  hire('c-a', 'REQ-A', 110, 60); hire('c-b', 'REQ-B', 65, 20); hire('c-c', 'REQ-C', 95, 10);
  // A hire on a role left open and silent for 85 days: zombie, so it is in the raw median and not the true one.
  hire('c-z', 'REQ-ZOMBIE', 190, 85).current_stage_entered_at = ago(85);
  // A hire on the review queue: never counted.
  hire('c-q', QUEUE, 35, 5);
  // Offers extended in the 90-day window. Accepted: c-a, c-b, c-c above (extended 63, 23, 13 days ago) + one more; declined: 1; pending: 1.
  cand('o-acc', 'REQ-OLD', { offer_extended_at: ago(40), offer_accepted_at: ago(35), disposition: CandidateDisposition.Active, current_stage: 'OFFER' });
  cand('o-dec', 'REQ-OLD', { offer_extended_at: ago(30), offer_declined_at: ago(25), disposition: CandidateDisposition.Active, current_stage: 'OFFER' });
  cand('o-pend', 'REQ-OLD', { offer_extended_at: ago(5), disposition: CandidateDisposition.Active, current_stage: 'OFFER' });
  // An old offer, in the 365-day window only.
  cand('o-old-dec', 'REQ-OLD', { offer_extended_at: ago(200), offer_declined_at: ago(195), disposition: CandidateDisposition.Active, current_stage: 'OFFER' });
  // Review-queue offers must not count.
  cand('o-q-dec', QUEUE, { offer_extended_at: ago(20), offer_declined_at: ago(15), disposition: CandidateDisposition.Active, current_stage: 'OFFER' });

  // First screens: REQ-S1 opened 50d ago, screened 44d ago (6); REQ-S2 opened 30 -> screen 29 (1); REQ-S3 opened 10 -> screen 10 (0).
  // REQ-NODATE has a screen but no open date; the review queue has a screen too. REQ-OLD is outside the window.
  const screen = (id: string, reqId: string, at: Date) => {
    cand(id, reqId, { applied_at: new Date(at.getTime() - 2 * DAY), current_stage: 'SCREEN' });
    ev(id, reqId, EventType.SCREEN_COMPLETED, at, { to_stage: 'SCREEN' });
  };
  screen('s1', 'REQ-S1', ago(44)); screen('s2', 'REQ-S2', ago(29)); screen('s3', 'REQ-S3', ago(10));
  screen('s-nd', 'REQ-NODATE', ago(20)); screen('s-q', QUEUE, ago(30)); screen('s-old', 'REQ-OLD', ago(15));

  // Scorecards. Three held interviews in the last 90 days, one older; latencies 2h, 10h, 30h and 100h.
  const interview = (id: string, step: string, endedDaysAgo: number, interviewer: string, latencyHours: number | null, reqId = 'REQ-S1') => {
    const ended = ago(endedDaysAgo);
    ev(`i-${id}`, reqId, EventType.INTERVIEW_COMPLETED, ended, { to_stage: 'ONSITE' },
      { interviewer_ids: [interviewer], started_at: new Date(ended.getTime() - HOUR).toISOString(), ended_at: ended.toISOString(), duration_min: 60, gh_interview_id: step });
    cand(`i-${id}`, reqId, { applied_at: ago(endedDaysAgo + 10), current_stage: 'ONSITE' });
    if (latencyHours !== null) {
      ev(`i-${id}`, reqId, EventType.FEEDBACK_SUBMITTED, new Date(ended.getTime() + latencyHours * HOUR), {},
        { interviewer_id: interviewer, gh_interview_id: step, overall_recommendation: 'yes' });
    }
  };
  interview('1', 'st-1', 20, 'int-1', 2); interview('2', 'st-2', 15, 'int-2', 10); interview('3', 'st-3', 10, 'int-3', 30);
  interview('4', 'st-4', 200, 'int-4', 100);            // ended 200 days ago: 365-day window only
  interview('5', 'st-5', 8, 'int-5', null);             // held, no scorecard: not a latency
  interview('6', 'st-6', 9, 'int-6', 1, QUEUE);         // review queue: out

  const users = [{ user_id: 'rec-1', name: 'Rec', role: 'Recruiter' }, { user_id: 'hm-1', name: 'HM', role: 'HiringManager' }] as unknown as User[];
  return { requisitions, candidates, events, users, config };
}

const byKey = (measures: ReturnType<typeof computeBenchmarkMeasures>) =>
  Object.fromEntries(measures.map(m => [`${m.metric_key}/${m.period}`, m]));

/** The fixture past the dashboard's data boundary (prepareOrgRows.applyDataBoundary), as the job hands rows to the measures. */
function boundedFixture() {
  const base = fixture();
  return { ...base, ...applyDataBoundary(base, base.config) };
}

describe('benchmark measures: parity with the app', () => {
  const input = { ...boundedFixture(), now: NOW };
  const measures = computeBenchmarkMeasures(input);
  const got = byKey(measures);

  it('returns one measure per metric and period, in a stable order', () => {
    expect(measures).toHaveLength(BENCHMARK_METRIC_KEYS.length * BENCHMARK_PERIODS.length);
    expect(measures.map(m => `${m.metric_key}/${m.period}`)).toEqual(BENCHMARK_PERIODS.flatMap(p => BENCHMARK_METRIC_KEYS.map(k => `${k}/${p}`)));
    expect(computeBenchmarkMeasures(input)).toEqual(measures);
  });

  // The review-queue req is dropped at the dashboard's data boundary; the services are called on that view.
  const hiring = (rows: unknown[]) =>
    rows.filter(r => (r as { req_id: string }).req_id !== QUEUE);
  const requisitions = input.requisitions.filter(r => r.req_id !== QUEUE);
  const candidates = hiring(input.candidates) as Candidate[];
  const events = hiring(input.events) as Event[];

  it.each(BENCHMARK_PERIODS)('ttf_days equals Data Health true TTF (%s)', period => {
    const window = benchmarkWindow(period, NOW);
    const assessments = assessAllReqHealth(requisitions, candidates, events, DEFAULT_HYGIENE_SETTINGS, NOW);
    const ttf = calculateTTFComparison(requisitions, candidates, assessments, DEFAULT_HYGIENE_SETTINGS, window);
    expect(got[`ttf_days/${period}`].value).toBe(ttf.trueMedianTTF);
    expect(got[`ttf_days/${period}`].sample_size).toBe(ttf.trueMeasured);
  });

  it('ttf_days: hand count, zombie and review-queue hires out', () => {
    // A (60), B (50), C (90): median 60. The zombie's hire (85d ago) and the queue's are not in it.
    expect(got['ttf_days/trailing_90d']).toMatchObject({ value: 60, sample_size: 3 });
    const assessments = assessAllReqHealth(requisitions, candidates, events, DEFAULT_HYGIENE_SETTINGS, NOW);
    const ttf = calculateTTFComparison(requisitions, candidates, assessments, DEFAULT_HYGIENE_SETTINGS, benchmarkWindow('trailing_90d', NOW));
    expect(ttf.rawHireIds.length).toBeGreaterThan(ttf.trueHireIds.length); // the zombie is in the fixture and is excluded
  });

  it.each(BENCHMARK_PERIODS)('offer_accept_rate equals the Offers tile (%s)', period => {
    const offers = buildOfferAnalysis({ candidates, requisitions, users: input.users, filters: { dateRange: benchmarkWindow(period, NOW), useWeighted: false, normalizeByLoad: false } });
    expect(got[`offer_accept_rate/${period}`].value).toBe(offers.acceptRate);
    expect(got[`offer_accept_rate/${period}`].sample_size).toBe(offers.accepted + offers.declined);
  });

  it('offer_accept_rate: hand count, pending out, review queue out', () => {
    // 90d: accepted = c-a, c-b, c-c, o-acc (the zombie hire was extended 88d ago: in too) ; declined = o-dec. Pending o-pend is not decided.
    const m = got['offer_accept_rate/trailing_90d'];
    expect(m.sample_size).toBe(6);
    expect(m.value).toBeCloseTo(5 / 6, 10);
    // 365d adds the old decline.
    expect(got['offer_accept_rate/trailing_365d']).toMatchObject({ sample_size: 7 });
    expect(got['offer_accept_rate/trailing_365d'].value).toBeCloseTo(5 / 7, 10);
  });

  it.each(BENCHMARK_PERIODS)('days_to_first_screen equals the role page rule, median over roles opened in the window (%s)', period => {
    const window = benchmarkWindow(period, NOW);
    const rows = rowsByReq(candidates, events, requisitions.map(r => r.req_id));
    const days: number[] = [];
    for (const r of requisitions) {
      if (!r.opened_at || r.opened_at < window.startDate || r.opened_at > window.endDate) continue;
      const v = daysToFirstScreen({ req: r, rows: rows.get(r.req_id)! }, input.config).value;
      if (v !== null) days.push(v);
    }
    expect(got[`days_to_first_screen/${period}`].value).toBe(median(days));
    expect(got[`days_to_first_screen/${period}`].sample_size).toBe(days.length);
  });

  it('days_to_first_screen: hand count', () => {
    // S1 6 days, S2 1 day, S3 0 days: median 1. No-date, queue and old roles are not roles opened in the window with a screen.
    expect(got['days_to_first_screen/trailing_90d']).toMatchObject({ value: 1, sample_size: 3 });
  });

  it.each(BENCHMARK_PERIODS)('scorecard_latency_hours equals the Interviewers report (%s)', period => {
    const load = computeInterviewerLoad({ requisitions, candidates, events, users: input.users, now: NOW, filters: { dateRange: benchmarkWindow(period, NOW), useWeighted: false, normalizeByLoad: false } });
    expect(got[`scorecard_latency_hours/${period}`].value).toBe(load.org.latencyMedianHours);
    expect(got[`scorecard_latency_hours/${period}`].sample_size).toBe(load.org.latencyCount);
  });

  it('scorecard_latency_hours: hand count', () => {
    expect(got['scorecard_latency_hours/trailing_90d']).toMatchObject({ value: 10, sample_size: 3 });
    // The interview that ended 200 days ago joins the 365-day window: 2, 10, 30, 100 -> 20.
    expect(got['scorecard_latency_hours/trailing_365d']).toMatchObject({ value: 20, sample_size: 4 });
  });

  it('an empty organization has null values and zero samples, never 0 values', () => {
    const empty = computeBenchmarkMeasures({ requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, now: NOW });
    expect(empty).toHaveLength(8);
    for (const m of empty) {
      expect(m.value).toBeNull();
      expect(m.sample_size).toBe(0);
    }
  });

  it('applications removed in the ATS are dropped at the boundary like the dashboard drops them', () => {
    const removed = input.candidates.map(c => (c.candidate_id === 'o-dec' ? ({ ...c, removed_in_ats_at: ago(1) } as Candidate) : c));
    const m = byKey(computeBenchmarkMeasures({ ...input, ...applyDataBoundary({ ...input, candidates: removed }, input.config) }))['offer_accept_rate/trailing_90d'];
    expect(m.sample_size).toBe(5);
    expect(m.value).toBe(1);
  });
});

describe('the job path: raw table rows through the dashboard\'s own ingest steps', () => {
  it('gives the hand-counted numbers from rows as the database returns them (ISO dates, metadata jsonb)', () => {
    const base = fixture();
    const wire = <T,>(row: T) => JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
    const raw = {
      requisitions: base.requisitions.map(wire),
      // The table's column for a declined offer is offer_rejected_at; rowTransform maps it to offer_declined_at.
      candidates: base.candidates.map(c => { const { offer_declined_at, ...rest } = wire(c); return { ...rest, offer_rejected_at: offer_declined_at }; }),
      events: base.events.map(e => { const { metadata_json, ...rest } = e as unknown as Record<string, unknown>; return { ...wire(rest), metadata: metadata_json ? JSON.parse(metadata_json as string) : null }; }),
      users: base.users.map(wire),
    };
    const got = byKey(measuresFromRawRows(raw, { requisitionPurposes: base.config.requisitionPurposes }, NOW));
    expect(got['ttf_days/trailing_90d']).toMatchObject({ value: 60, sample_size: 3 });
    expect(got['offer_accept_rate/trailing_90d']).toMatchObject({ sample_size: 6 });
    expect(got['days_to_first_screen/trailing_90d']).toMatchObject({ value: 1, sample_size: 3 });
    expect(got['scorecard_latency_hours/trailing_90d']).toMatchObject({ value: 10, sample_size: 3 });
  });
});

describe('benchmark periods', () => {
  it('are the app\'s "last N days" preset: the end of today, N days back (the one shared builder)', () => {
    expect(benchmarkWindow('trailing_90d', NOW)).toEqual(lastDaysRange(90, NOW));
    expect(benchmarkWindow('trailing_365d', NOW)).toEqual(lastDaysRange(365, NOW));
    expect(benchmarkWindow('trailing_90d', NOW).endDate.getTime()).toBeGreaterThan(NOW.getTime());
  });

  it('a hire exactly on the start is in; one a millisecond earlier is out; one later today is in', () => {
    const base = fixture();
    const start = benchmarkWindow('trailing_90d', NOW).startDate;
    const withHire = (hiredAt: Date) => {
      const requisitions = [{ ...base.requisitions[0], req_id: 'REQ-EDGE', opened_at: ago(150) } as Requisition];
      const candidates = [{ candidate_id: 'edge', req_id: 'REQ-EDGE', applied_at: ago(140), hired_at: hiredAt, disposition: CandidateDisposition.Hired, is_hire: true } as unknown as Candidate];
      return byKey(computeBenchmarkMeasures({ requisitions, candidates, events: [], users: [], config: DEFAULT_CONFIG, now: NOW }))['ttf_days/trailing_90d'];
    };
    expect(withHire(start).sample_size).toBe(1);
    expect(withHire(new Date(start.getTime() - 1)).sample_size).toBe(0);
    expect(withHire(NOW).sample_size).toBe(1);
  });
});
