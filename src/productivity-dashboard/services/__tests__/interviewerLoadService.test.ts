/**
 * interviewerLoad — volume, booked load, reliability, scorecard quality,
 * capacity, fairness, fragility, over-budget alternates and the chasing
 * list, all traceable to the fixture. Nothing is defaulted from thin air.
 */
import { computeInterviewerLoad, slimInterviewerLoadInput, gini, DEFAULT_INTERVIEWER_LOAD_CONFIG } from '../interviewerLoadService';
import { candidateRowLabel, greenhouseApplicationUrl } from '../atsLinks';
import { buildInterviewCalendar, isHeldStatus } from '../interviewCalendarService';
import {
  Candidate,
  CandidateDisposition,
  CandidateSource,
  Event,
  EventType,
  HeadcountType,
  LocationRegion,
  LocationType,
  Requisition,
  RequisitionStatus,
  User,
  UserRole,
} from '../../types';

// A Wednesday.
const NOW = new Date('2026-09-09T15:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000);
const daysAhead = (n: number) => new Date(NOW.getTime() + n * 86400000);
const hoursAfter = (d: Date, h: number) => new Date(d.getTime() + h * 3600000);

function req(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', job_family: 'Software', level: 'IC3',
    location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null,
    comp_band_min: null, comp_band_max: null, opened_at: daysAgo(200), closed_at: null,
    status: RequisitionStatus.Open, hiring_manager_id: 'gh-hm-1', recruiter_id: 'REC-1', business_unit: null,
    headcount_type: HeadcountType.New, priority: null, target_start_date: null,
    candidate_slate_required: false, search_firm_used: false, ...overrides,
  } as Requisition;
}
function cand(id: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: id, req_id: 'REQ-1', source: CandidateSource.Sourced, applied_at: daysAgo(60),
    first_contacted_at: null, current_stage: 'ONSITE', current_stage_entered_at: daysAgo(10),
    disposition: CandidateDisposition.Active, hired_at: null, offer_extended_at: null, offer_accepted_at: null, ...overrides,
  } as Candidate;
}
let seq = 0;
function interview(opts: { id?: string; cand: string; at: Date; interviewers: string[]; kit?: string; durationMin?: number | null; status?: 'completed' | 'scheduled'; responses?: Record<string, string>; reschedules?: number; step?: string; req?: string }): Event {
  seq += 1;
  const status = opts.status ?? 'completed';
  const dur = opts.durationMin === undefined ? 60 : opts.durationMin;
  const ended = dur === null ? null : hoursAfter(opts.at, dur / 60);
  return {
    event_id: opts.id ?? `int-${seq}`, candidate_id: opts.cand, req_id: opts.req ?? 'REQ-1',
    event_type: status === 'completed' ? EventType.INTERVIEW_COMPLETED : EventType.INTERVIEW_SCHEDULED,
    from_stage: null, to_stage: 'ONSITE', actor_user_id: 'REC-1', event_at: status === 'completed' ? (ended ?? opts.at) : opts.at,
    metadata_json: JSON.stringify({
      gh_interview_id: opts.step ?? 'step-1', interview_name: opts.kit ?? 'Onsite Panel', interviewer_ids: opts.interviewers,
      scorecards_due: opts.interviewers.length, responses: opts.responses ?? {}, reschedule_count: opts.reschedules ?? 0,
      started_at: opts.at.toISOString(), ended_at: ended ? ended.toISOString() : null, duration_min: dur,
    }),
  };
}
function scorecard(opts: { id?: string; cand: string; by: string; at: Date; rec?: string | null; words?: number | null; step?: string; interviewedAt?: Date; stepName?: string; stage?: string }): Event {
  seq += 1;
  return {
    event_id: opts.id ?? `fb-${seq}`, candidate_id: opts.cand, req_id: 'REQ-1', event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null, to_stage: opts.stage ?? 'ONSITE', actor_user_id: opts.by, event_at: opts.at,
    metadata_json: JSON.stringify({
      scorecard_id: seq, gh_interview_id: opts.step ?? 'step-1', interviewer_id: opts.by, overall_recommendation: opts.rec === undefined ? 'yes' : opts.rec, answer_words: opts.words === undefined ? 120 : opts.words,
      ...(opts.interviewedAt ? { interviewed_at: opts.interviewedAt.toISOString() } : {}),
      ...(opts.stepName ? { interview_name: opts.stepName } : {}),
    }),
  };
}
const USERS: User[] = [
  { user_id: 'gh-hm-1', name: 'Hanna Manager', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
  { user_id: 'gh-hm-2', name: 'Ian Engineer', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
  { user_id: 'gh-hm-3', name: 'Jo Engineer', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
  { user_id: 'gh-hm-4', name: 'Kai Idle', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
];

function run(events: Event[], candidates: Candidate[] = [], reqs: Requisition[] = [req()]) {
  return computeInterviewerLoad({ requisitions: reqs, candidates, events, users: USERS, now: NOW });
}

/**
 * A chase item or ledger row carries the candidate as ids only. The name,
 * the printed label and the Greenhouse link are the screen's to derive
 * (CandidateLabel), never a field the service could leak into a worker,
 * a cache or a download.
 */
function expectNoCandidateNameFields(row: object) {
  for (const key of ['candidateLabel', 'candidateHasName', 'candidateName', 'atsUrl', 'name', 'email', 'phone']) {
    expect(row).not.toHaveProperty(key);
  }
}

describe('gini', () => {
  it('is 0 when equal, approaches 1 when one person does everything, null below two people', () => {
    expect(gini([5, 5, 5, 5])).toBe(0);
    expect(gini([0, 0, 0, 100])!).toBeCloseTo(0.75, 5);
    expect(gini([7])).toBeNull();
    expect(gini([0, 0])).toBeNull();
  });
});

describe('computeInterviewerLoad', () => {
  it('counts volume per trailing window from slot lengths, and share of the org', () => {
    const events = [
      interview({ cand: 'C1', at: daysAgo(2), interviewers: ['gh-hm-2', 'gh-hm-3'], durationMin: 60 }),
      interview({ cand: 'C2', at: daysAgo(20), interviewers: ['gh-hm-2'], durationMin: 45 }),
      interview({ cand: 'C3', at: daysAgo(80), interviewers: ['gh-hm-2'], durationMin: null }),
      interview({ cand: 'C4', at: daysAgo(120), interviewers: ['gh-hm-2'], durationMin: 60 }),   // outside 90
    ];
    const r = run(events);
    const ian = r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!;
    expect(ian.name).toBe('Ian Engineer');
    expect(ian.volume.last7).toMatchObject({ interviews: 1, hours: 1, hoursUnknown: 0 });
    // No date range supplied: the period is the last 90 days.
    expect(r.period.days).toBe(90);
    // The 80-day interview has no booked length: it is counted at Ian's own
    // median booked Onsite length (60, 45 and 60 min over all loaded data:
    // 60 min), never as 0 h, and the estimate is its own figure.
    expect(ian.volume.period).toMatchObject({ interviews: 3, hours: 2.8, hoursEstimated: 1, hoursUnknown: 0, reqs: 1, functions: 1 });
    // 4 interviewer-interviews in the period across the org; Ian sat 3.
    expect(ian.volume.period.share).toBeCloseTo(0.75, 5);
    expect(r.org.interviews.period).toBe(3);
    expect(r.org.hours.period).toBe(3.8);
    expect(r.org.hoursEstimated.period).toBe(1);
    expect(r.org.hoursUnknown).toEqual({ period: 0, last7: 0 });
    expect(r.caveats.some(c => c.startsWith('1 h of the 3.8 interviewer-hours in the period are estimated.'))).toBe(true);
    expect(r.caveats.some(c => c.includes('no known length'))).toBe(false);
    // The estimate never enters the booked length (data truth).
    expect(r.ledger.find(x => x.candidateId === 'C3')).toMatchObject({ durationMin: null });
    expect(r.ledger.find(x => x.candidateId === 'C3')!.lengths).toEqual([
      { interviewerId: 'gh-hm-2', minutes: 60, basis: 'own-median', n: 3, stage: 'ONSITE', basisText: 'est. 60 min, own median of 3 booked onsites' },
    ]);
  });

  it('books future scheduled interviews by week and flags over budget with kit-matched alternates', () => {
    const events = [
      // Ian is active on 'Onsite Panel' (3 in the year) and booked 4h this week against a 3h IC budget.
      ...[100, 150, 200].map(d => interview({ cand: `H${d}`, at: daysAgo(d), interviewers: ['gh-hm-2'] })),
      ...[100, 150, 200].map(d => interview({ cand: `J${d}`, at: daysAgo(d), interviewers: ['gh-hm-3'] })),
      interview({ cand: 'S1', at: daysAhead(1), interviewers: ['gh-hm-2'], status: 'scheduled', durationMin: 120 }),
      interview({ cand: 'S2', at: daysAhead(2), interviewers: ['gh-hm-2'], status: 'scheduled', durationMin: 120 }),
      interview({ cand: 'S3', at: daysAhead(10), interviewers: ['gh-hm-2'], status: 'scheduled', durationMin: 60 }),
      interview({ cand: 'S4', at: daysAhead(20), interviewers: ['gh-hm-3'], status: 'scheduled', durationMin: 60 }),
    ];
    const r = run(events);
    const ian = r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!;
    expect(ian.isHiringManager).toBe(false);
    expect(ian.capacity.budgetHours).toBe(3);
    expect(ian.booked.byWeek[0]).toBe(4);
    expect(ian.booked.next14).toEqual({ interviews: 3, hours: 5 });
    expect(ian.booked.next28).toEqual({ interviews: 3, hours: 5 });
    expect(ian.capacity.bookedThisWeekPct).toBeCloseTo(4 / 3, 5);
    expect(ian.capacity.kitsActive).toEqual(['Onsite Panel']);
    expect(r.overBudget).toHaveLength(1);
    expect(r.overBudget[0]).toMatchObject({ interviewerId: 'gh-hm-2', bookedHours: 4, budgetHours: 3 });
    expect(r.overBudget[0].alternates[0]).toMatchObject({ interviewerId: 'gh-hm-3', bookedHours: 0, sharedKits: ['Onsite Panel'] });
    expect(r.org.bookedNext14Hours).toBe(5);
    expect(r.org.bookedNext28Hours).toBe(6);
  });

  it('gives a hiring manager the HM budget', () => {
    const r = run([interview({ cand: 'C1', at: daysAgo(3), interviewers: ['gh-hm-1'] })]);
    const hanna = r.interviewers.find(x => x.interviewerId === 'gh-hm-1')!;
    expect(hanna.isHiringManager).toBe(true);
    expect(hanna.capacity).toMatchObject({ budgetHours: 5, budgetSource: 'default-hm' });
  });

  it('measures invite declines, reschedules and interviews that did not happen', () => {
    const events = [
      interview({ cand: 'C1', at: daysAgo(5), interviewers: ['gh-hm-2'], responses: { 'gh-hm-2': 'accepted' } }),
      interview({ cand: 'C2', at: daysAgo(6), interviewers: ['gh-hm-2'], responses: { 'gh-hm-2': 'declined' }, reschedules: 2 }),
      interview({ cand: 'C3', at: daysAgo(7), interviewers: ['gh-hm-2'], responses: { 'gh-hm-2': 'tentative' } }),
      // Scheduled ten days ago, ended, never completed: did not happen.
      interview({ id: 'stale-1', cand: 'C4', at: daysAgo(10), interviewers: ['gh-hm-2'], status: 'scheduled' }),
      // Scheduled an hour ago: too recent to judge.
      interview({ id: 'fresh-1', cand: 'C5', at: hoursAfter(NOW, -1), interviewers: ['gh-hm-2'], status: 'scheduled' }),
    ];
    const r = run(events);
    const ian = r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!;
    expect(ian.reliability).toMatchObject({ invites: 3, declined: 1, tentative: 1, reschedules: 2, didNotHappen: 1 });
    expect(ian.reliability.declineRate).toBeCloseTo(1 / 3, 5);
    expect(r.caveats.some(c => c.includes('did not happen'))).toBe(true);
  });

  it('scores scorecard completion, latency bands, depth, skew against the panel and calibration', () => {
    const t1 = daysAgo(10), t2 = daysAgo(11), t3 = daysAgo(12), t4 = daysAgo(13), t5 = daysAgo(14), t6 = daysAgo(15);
    const events = [
      // Ian sits six panels with Jo; Ian says yes to everyone, Jo says no to most.
      interview({ cand: 'C1', at: t1, interviewers: ['gh-hm-2', 'gh-hm-3'] }),
      interview({ cand: 'C2', at: t2, interviewers: ['gh-hm-2', 'gh-hm-3'] }),
      interview({ cand: 'C3', at: t3, interviewers: ['gh-hm-2', 'gh-hm-3'] }),
      interview({ cand: 'C4', at: t4, interviewers: ['gh-hm-2', 'gh-hm-3'] }),
      interview({ cand: 'C5', at: t5, interviewers: ['gh-hm-2', 'gh-hm-3'] }),
      interview({ cand: 'C6', at: t6, interviewers: ['gh-hm-2', 'gh-hm-3'] }),
      // Ian: 5 of 6 submitted; latencies 1h, 2h, 3h, 60h, 70h after the 60-min slot ended.
      scorecard({ cand: 'C1', by: 'gh-hm-2', at: hoursAfter(t1, 2), rec: 'yes', words: 100 }),
      scorecard({ cand: 'C2', by: 'gh-hm-2', at: hoursAfter(t2, 3), rec: 'yes', words: 200 }),
      scorecard({ cand: 'C3', by: 'gh-hm-2', at: hoursAfter(t3, 4), rec: 'strong_yes', words: 300 }),
      scorecard({ cand: 'C4', by: 'gh-hm-2', at: hoursAfter(t4, 61), rec: 'yes', words: null }),
      scorecard({ cand: 'C5', by: 'gh-hm-2', at: hoursAfter(t5, 71), rec: 'yes', words: 50 }),
      // Jo: all six, fast, mostly no.
      ...['C1', 'C2', 'C3', 'C4', 'C5', 'C6'].map((c, i) => scorecard({ cand: c, by: 'gh-hm-3', at: hoursAfter([t1, t2, t3, t4, t5, t6][i], 2), rec: i < 2 ? 'yes' : 'no' })),
    ];
    const candidates = [
      cand('C1', { disposition: CandidateDisposition.Hired, hired_at: daysAgo(1) }),
      cand('C2', { disposition: CandidateDisposition.Rejected, rejected_at: daysAgo(1) }),
      cand('C3', { disposition: CandidateDisposition.Rejected, rejected_at: daysAgo(1) }),
      cand('C4'), cand('C5'), cand('C6'),
    ];
    const r = run(events, candidates);
    const ian = r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!;
    expect(ian.quality.owed).toBe(6);
    expect(ian.quality.submitted).toBe(5);
    expect(ian.quality.completionRate).toBeCloseTo(5 / 6, 5);
    expect(ian.quality.latencyMedianHours).toBe(3);
    expect(ian.quality.withinGoodPct).toBeCloseTo(3 / 5, 5);
    expect(ian.quality.overBadPct).toBeCloseTo(2 / 5, 5);
    expect(ian.quality.depthMedianWords).toBe(150);
    expect(ian.quality.depthSample).toBe(4);
    expect(ian.quality.passRate).toBe(1);
    expect(ian.quality.decided).toBe(5);
    // Jo's cards on the same five candidates: yes, yes, no, no, no.
    expect(ian.quality.panelPassRate).toBeCloseTo(2 / 5, 5);
    expect(ian.quality.skew).toBeCloseTo(3 / 5, 5);
    // Outcomes known for C1 (hired, Ian said yes ✓), C2 (rejected, Ian said yes ✗), C3 (rejected, Ian said strong_yes ✗).
    expect(ian.quality.calibration).toBeCloseTo(1 / 3, 5);
    expect(ian.quality.calibrationSample).toBe(3);
    // Jo's skew is the mirror image, over six decided cards.
    const jo = r.interviewers.find(x => x.interviewerId === 'gh-hm-3')!;
    expect(jo.quality.completionRate).toBe(1);
    expect(jo.quality.skew).toBeLessThan(0);
    // Chasing list: Ian owes C6, ended ~15 days ago → escalate.
    expect(r.chase).toHaveLength(1);
    expect(r.chase[0]).toMatchObject({
      interviewerId: 'gh-hm-2', candidateId: 'C6', escalate: true,
      reqTitle: 'Engineer', recruiterId: 'REC-1', recruiterName: null,   // REC-1 has no user row in the fixture
      atsCandidateId: null,                                               // no ATS person id on the row
    });
    expectNoCandidateNameFields(r.chase[0]);
    // What the screen prints and links from those ids: the raw id, and no guessed link.
    expect(candidateRowLabel(null, r.chase[0].candidateId)).toBe('C6');
    expect(greenhouseApplicationUrl({ candidate_id: r.chase[0].candidateId, ats_candidate_id: r.chase[0].atsCandidateId })).toBeNull();
    expect(r.org.scorecardCompletion).toBeCloseTo(11 / 12, 5);
  });

  it('carries the application and person ids a chased scorecard links into Greenhouse with, and never a name', () => {
    const t = daysAgo(5);
    const events = [interview({ cand: 'gh-app-123', at: t, interviewers: ['gh-hm-2'] })];
    const r = run(events, [cand('gh-app-123', { ats_candidate_id: '987' })]);
    expect(r.chase[0]).toMatchObject({ candidateId: 'gh-app-123', atsCandidateId: '987' });
    expectNoCandidateNameFields(r.chase[0]);
    // The link and the label are derived from the id pair at render time.
    expect(greenhouseApplicationUrl({ candidate_id: r.chase[0].candidateId, ats_candidate_id: r.chase[0].atsCandidateId }))
      .toBe('https://app.greenhouse.io/people/987?application_id=123');
    expect(candidateRowLabel(null, r.chase[0].candidateId)).toBe('Application 123');
    // No person id recorded: the row says so, and the screen shows no link.
    const noPerson = run(events, [cand('gh-app-123')]);
    expect(noPerson.chase[0]).toMatchObject({ candidateId: 'gh-app-123', atsCandidateId: null });
    expect(greenhouseApplicationUrl({ candidate_id: noPerson.chase[0].candidateId, ats_candidate_id: noPerson.chase[0].atsCandidateId })).toBeNull();
  });

  it('holds skew back below five decided scorecards', () => {
    const t = daysAgo(5);
    const events = [
      interview({ cand: 'C1', at: t, interviewers: ['gh-hm-2', 'gh-hm-3'] }),
      scorecard({ cand: 'C1', by: 'gh-hm-2', at: hoursAfter(t, 2), rec: 'yes' }),
      scorecard({ cand: 'C1', by: 'gh-hm-3', at: hoursAfter(t, 2), rec: 'no' }),
    ];
    const ian = run(events).interviewers.find(x => x.interviewerId === 'gh-hm-2')!;
    expect(ian.quality.passRate).toBe(1);
    expect(ian.quality.skew).toBeNull();
  });

  it('reports concentration: top-10% share, Gini, trend and by function', () => {
    const events: Event[] = [];
    // Ten interviewers; one does 30 interviews, the other nine do one each.
    for (let i = 0; i < 30; i++) events.push(interview({ cand: `A${i}`, at: daysAgo(1 + (i % 60)), interviewers: ['gh-hm-2'] }));
    for (let p = 10; p < 19; p++) events.push(interview({ cand: `B${p}`, at: daysAgo(3), interviewers: [`gh-hm-${p}`] }));
    const r = run(events);
    expect(r.fairness.interviewers).toBe(10);
    expect(r.fairness.interviews).toBe(39);
    expect(r.fairness.top10Share).toBeCloseTo(30 / 39, 5);
    expect(r.fairness.gini).toBeGreaterThan(0.6);
    expect(r.fairness.giniTrend).toHaveLength(12);
    expect(r.fairness.byFunction[0]).toMatchObject({ fn: 'Engineering', interviews: 39, interviewers: 10 });
    const ian = r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!;
    expect(ian.percentile).toBe(90);
  });

  it('flags a req whose kit has fewer than three active interviewers', () => {
    const events = [
      // 'Panel A' on REQ-1 has three active people; 'Panel B' on REQ-2 has one.
      ...[2, 3, 4].flatMap(p => [30, 60, 90].map(d => interview({ cand: `P${p}-${d}`, at: daysAgo(d), interviewers: [`gh-hm-${p}`], kit: 'Panel A' }))),
      ...[30, 60, 90].map(d => interview({ cand: `Q-${d}`, at: daysAgo(d), interviewers: ['gh-hm-4'], kit: 'Panel B', req: 'REQ-2' })),
    ];
    const reqs = [req(), req({ req_id: 'REQ-2', req_title: 'Designer' })];
    const r = run(events, [], reqs);
    const a = r.fragility.find(f => f.reqId === 'REQ-1')!;
    const b = r.fragility.find(f => f.reqId === 'REQ-2')!;
    expect(a.fragile).toBe(false);
    expect(a.kits[0]).toMatchObject({ kit: 'Panel A', activeInterviewers: 3 });
    expect(b.fragile).toBe(true);
    expect(b.kits[0]).toMatchObject({ kit: 'Panel B', activeInterviewers: 1, names: ['Kai Idle'] });
    expect(r.org.fragileReqs).toBe(1);
    expect(r.fragility[0].reqId).toBe('REQ-2'); // fragile first
  });

  it('scopes reqs by the dimension filters and measures over the master date range', () => {
    const events = [
      interview({ cand: 'C1', at: daysAgo(3), interviewers: ['gh-hm-2'] }),
      interview({ cand: 'C2', at: daysAgo(3), interviewers: ['gh-hm-3'], req: 'REQ-2' }),
      interview({ cand: 'C3', at: daysAgo(40), interviewers: ['gh-hm-3'], req: 'REQ-2' }),
    ];
    const reqs = [req(), req({ req_id: 'REQ-2', function: 'Sales', recruiter_id: 'REC-2' })];
    const r = computeInterviewerLoad({
      requisitions: reqs, candidates: [], events, users: USERS, now: NOW,
      filters: { dateRange: { startDate: daysAgo(30), endDate: NOW }, recruiterIds: ['REC-2'], useWeighted: false, normalizeByLoad: false },
    });
    expect(r.interviewers.map(x => x.interviewerId)).toEqual(['gh-hm-3']);
    expect(r.period.days).toBe(30);
    // The 40-day-old interview is outside the range; the 3-day-old one is in it and in the last 7 days.
    expect(r.interviewers[0].volume.period.interviews).toBe(1);
    expect(r.interviewers[0].volume.last7.interviews).toBe(1);
    expect(r.org.interviews.period).toBe(1);
    expect(r.caveats.some(c => c.includes('measured over the date range'))).toBe(true);
  });

  // Scorecards to chase follow the master Recruiters filter: it keeps the
  // roles the chosen recruiters own, and a chase row's recruiter is that owner.
  it('narrows scorecards to chase by the master Recruiters filter, to roles the recruiter owns', () => {
    const events = [
      interview({ cand: 'C1', at: daysAgo(3), interviewers: ['gh-hm-2'] }),
      interview({ cand: 'C2', at: daysAgo(3), interviewers: ['gh-hm-3'], req: 'REQ-2' }),
      interview({ cand: 'C3', at: daysAgo(4), interviewers: ['gh-hm-4'], req: 'REQ-3' }),
    ];
    const reqs = [req(), req({ req_id: 'REQ-2', req_title: 'Designer', recruiter_id: 'REC-2' }), req({ req_id: 'REQ-3', req_title: 'Analyst', recruiter_id: 'REC-3' })];
    const users: User[] = [
      ...USERS,
      { user_id: 'REC-1', name: 'Rae One', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
      { user_id: 'REC-2', name: 'Rae Two', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
      { user_id: 'REC-3', name: 'Rae Three', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
    ];
    const measure = (recruiterIds?: string[]) => computeInterviewerLoad({
      requisitions: reqs, candidates: [], events, users, now: NOW,
      filters: { dateRange: { startDate: daysAgo(30), endDate: NOW }, recruiterIds, useWeighted: false, normalizeByLoad: false },
    });
    // No recruiter chosen: every role's overdue scorecards.
    expect(measure().chase.map(c => c.recruiterId).sort()).toEqual(['REC-1', 'REC-2', 'REC-3']);
    // One recruiter: only the roles they own.
    const one = measure(['REC-2']);
    expect(one.chase).toHaveLength(1);
    expect(one.chase[0]).toMatchObject({ interviewerId: 'gh-hm-3', candidateId: 'C2', reqId: 'REQ-2', recruiterId: 'REC-2', recruiterName: 'Rae Two' });
    // Several recruiters: all of their roles.
    expect(measure(['REC-1', 'REC-3']).chase.map(c => c.reqId).sort()).toEqual(['REQ-1', 'REQ-3']);
  });

  it('caps the period at today and keeps booked load anchored to today', () => {
    const events = [
      interview({ cand: 'C1', at: daysAgo(3), interviewers: ['gh-hm-2'] }),
      interview({ cand: 'S1', at: daysAhead(3), interviewers: ['gh-hm-2'], status: 'scheduled', durationMin: 60 }),
    ];
    const r = computeInterviewerLoad({
      requisitions: [req()], candidates: [], events, users: USERS, now: NOW,
      filters: { dateRange: { startDate: daysAgo(10), endDate: daysAhead(30) }, useWeighted: false, normalizeByLoad: false },
    });
    expect(r.period.end.getTime()).toBe(NOW.getTime());
    expect(r.interviewers[0].booked.next14.hours).toBe(1);
  });

  it('carries a ledger row per interview: who sat it, for whom (by id), the ATS ids behind the link, and each scorecard', () => {
    const t = daysAgo(5);
    const events = [
      interview({ id: 'int-done', cand: 'gh-app-123', at: t, interviewers: ['gh-hm-2', 'gh-hm-3'], kit: 'Onsite Panel', durationMin: 90 }),
      scorecard({ cand: 'gh-app-123', by: 'gh-hm-2', at: hoursAfter(t, 3.5), rec: 'strong_yes' }),
      interview({ id: 'int-booked', cand: 'gh-app-124', at: daysAhead(3), interviewers: ['gh-hm-2'], status: 'scheduled' }),
      interview({ id: 'int-stale', cand: 'gh-app-125', at: daysAgo(4), interviewers: ['gh-hm-4'], status: 'scheduled' }),
      interview({ id: 'int-old', cand: 'gh-app-126', at: daysAgo(200), interviewers: ['gh-hm-4'] }),
    ];
    const candidates = [cand('gh-app-123', { ats_candidate_id: '987' })];
    const r = run(events, candidates);
    const done = r.ledger.find(x => x.eventId === 'int-done')!;
    expect(done).toMatchObject({
      status: 'completed', candidateId: 'gh-app-123', atsCandidateId: '987',
      reqTitle: 'Engineer', fn: 'Engineering', recruiterId: 'REC-1', kit: 'Onsite Panel', durationMin: 90,
      interviewerIds: ['gh-hm-2', 'gh-hm-3'], interviewerNames: ['Ian Engineer', 'Jo Engineer'],
    });
    expectNoCandidateNameFields(done);
    expect(greenhouseApplicationUrl({ candidate_id: done.candidateId, ats_candidate_id: done.atsCandidateId }))
      .toBe('https://app.greenhouse.io/people/987?application_id=123');
    expect(done.scorecards).toHaveLength(2);
    expect(done.scorecards[0]).toMatchObject({ interviewerId: 'gh-hm-2', recommendation: 'strong_yes' });
    expect(done.scorecards[0].latencyHours).toBeCloseTo(2, 5); // 3.5h after start, interview ran 1.5h
    expect(done.scorecards[1]).toMatchObject({ interviewerId: 'gh-hm-3', submittedAt: null, latencyHours: null, recommendation: null });
    const booked = r.ledger.find(x => x.eventId === 'int-booked')!;
    expect(booked).toMatchObject({ status: 'upcoming', candidateId: 'gh-app-124', atsCandidateId: null, scorecards: [] });
    expect(candidateRowLabel(null, booked.candidateId)).toBe('Application 124');
    expect(r.ledger.find(x => x.eventId === 'int-stale')).toMatchObject({ status: 'stale', scorecards: [] });
    // Older than any window a tile reads: not shipped.
    expect(r.ledger.find(x => x.eventId === 'int-old')).toBeUndefined();
    // Newest first.
    expect(r.ledger[0].eventId).toBe('int-booked');
  });

  it('says what is defaulted and what is a proxy', () => {
    const r = run([interview({ cand: 'C1', at: daysAgo(3), interviewers: ['gh-hm-2'] })]);
    expect(r.caveats.some(c => c.includes('No prep or debrief allowance is added'))).toBe(true);
    expect(r.caveats.some(c => c.includes(`${DEFAULT_INTERVIEWER_LOAD_CONFIG.budgetHoursIc} h for individual contributors`))).toBe(true);
    expect(r.caveats.some(c => c.includes('proxy for certification'))).toBe(true);
  });
});

describe('slimInterviewerLoadInput', () => {
  it('keeps only interview and scorecard events, the candidates they mention, and all reqs and users', () => {
    const t = daysAgo(5);
    const events = [
      interview({ cand: 'C1', at: t, interviewers: ['gh-hm-2'] }),
      scorecard({ cand: 'C1', by: 'gh-hm-2', at: hoursAfter(t, 2) }),
      { ...interview({ cand: 'C2', at: t, interviewers: ['gh-hm-3'] }), event_type: EventType.STAGE_CHANGE },
      { ...interview({ cand: 'C3', at: t, interviewers: ['gh-hm-3'] }), event_type: EventType.REJECTION_SENT },
    ];
    const candidates = [cand('C1'), cand('C2'), cand('C3'), cand('C4')];
    const slim = slimInterviewerLoadInput({ requisitions: [req()], candidates, events, users: USERS });
    expect(slim.events.map(e => e.event_type)).toEqual([EventType.INTERVIEW_COMPLETED, EventType.FEEDBACK_SUBMITTED]);
    expect(slim.candidates.map(c => c.candidate_id)).toEqual(['C1']);
    expect(slim.requisitions).toHaveLength(1);
    expect(slim.users).toBe(USERS);
  });

  it('produces the same report as the full input', () => {
    const t = daysAgo(5);
    const events = [
      interview({ cand: 'C1', at: t, interviewers: ['gh-hm-2', 'gh-hm-3'] }),
      scorecard({ cand: 'C1', by: 'gh-hm-2', at: hoursAfter(t, 2), rec: 'yes' }),
      { ...interview({ cand: 'C9', at: t, interviewers: ['gh-hm-3'] }), event_type: EventType.STAGE_CHANGE },
    ];
    const candidates = [cand('C1', { disposition: CandidateDisposition.Hired, hired_at: daysAgo(1) }), cand('C9'), cand('C8')];
    const full = computeInterviewerLoad({ requisitions: [req()], candidates, events, users: USERS, now: NOW });
    const slim = computeInterviewerLoad({ ...slimInterviewerLoadInput({ requisitions: [req()], candidates, events, users: USERS }), now: NOW });
    expect(slim).toEqual(full);
  });
});

describe('scorecard pairing: the Interview Calendar\'s, one interview per card', () => {
  // Probe: one application sits the same step twice; one card is filed after
  // the second. The card backs one sitting, so the other is still owed.
  it('chases the one sitting a single card cannot back when the same step repeats on an application', () => {
    const first = daysAgo(10);
    const second = daysAgo(5);
    const events = [
      interview({ id: 'int-first', cand: 'C1', at: first, interviewers: ['gh-hm-2'], step: 'step-1' }),
      interview({ id: 'int-second', cand: 'C1', at: second, interviewers: ['gh-hm-2'], step: 'step-1' }),
      scorecard({ cand: 'C1', by: 'gh-hm-2', at: hoursAfter(second, 2), step: 'step-1' }),
    ];
    const r = run(events, [cand('C1')]);
    expect(r.chase).toHaveLength(1);
    expect(r.chase[0]).toMatchObject({ interviewerId: 'gh-hm-2', candidateId: 'C1', endedAt: hoursAfter(first, 1) });
    const ian = r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!;
    expect(ian.quality).toMatchObject({ owed: 2, submitted: 1 });
    const filed = Object.fromEntries(r.ledger.filter(l => l.status === 'completed').map(l => [l.eventId, l.scorecards[0].submittedAt]));
    expect(filed).toEqual({ 'int-first': null, 'int-second': hoursAfter(second, 2) });
    // The worker's slim input pairs the same way.
    const slim = computeInterviewerLoad({ ...slimInterviewerLoadInput({ requisitions: [req()], candidates: [cand('C1')], events, users: USERS }), now: NOW });
    expect(slim).toEqual(r);
  });

  it('lets a recruiter screen own a card without counting the screen on this page', () => {
    const screenAt = daysAgo(6);
    const onsiteAt = daysAgo(12);
    const screen: Event = {
      ...interview({ id: 'scr', cand: 'C1', at: screenAt, interviewers: ['gh-hm-2'], step: 'step-1' }),
      event_type: EventType.SCREEN_COMPLETED,
      to_stage: 'SCREEN',
    };
    const events = [
      interview({ id: 'onsite', cand: 'C1', at: onsiteAt, interviewers: ['gh-hm-2'], step: 'step-1' }),
      screen,
      // Filed after both; the later sitting (the screen) owns it, as on the calendar.
      scorecard({ cand: 'C1', by: 'gh-hm-2', at: hoursAfter(screenAt, 3), step: 'step-1' }),
    ];
    const r = run(events, [cand('C1')]);
    expect(r.org.interviews.period).toBe(1);
    expect(r.ledger.map(l => l.eventId)).toEqual(['onsite']);
    expect(r.chase.map(c => c.candidateId)).toEqual(['C1']);
    const slim = computeInterviewerLoad({ ...slimInterviewerLoadInput({ requisitions: [req()], candidates: [cand('C1')], events, users: USERS }), now: NOW });
    expect(slim).toEqual(r);
  });
});

describe('scorecards on candidates since closed', () => {
  it('counts them against the rate but does not chase them', () => {
    const at = daysAgo(20);
    const open = cand('OPEN');
    const closed = cand('CLOSED', { disposition: CandidateDisposition.Rejected });
    const r = run([
      interview({ cand: 'OPEN', at, interviewers: ['gh-hm-2'] }),
      interview({ cand: 'CLOSED', at, interviewers: ['gh-hm-2'] }),
    ], [open, closed]);
    expect(r.chase.map(c => c.candidateId)).toEqual(['OPEN']);
    expect(r.skippedOnClosed).toEqual({ count: 1, candidateIds: ['CLOSED'] });
    expect(r.org.scorecardCompletion).toBe(0); // both are still owed
  });
});

describe('parity with the Interview Calendar: held interviews with no interviewer', () => {
  // The calendar is the reference for which interviews were held. Interviews
  // with nobody recorded carry no load, but they did happen: the page counts
  // them beside its totals instead of saying none took place.
  const events = [
    interview({ id: 'named', cand: 'C1', at: daysAgo(10), interviewers: ['gh-hm-2'] }),
    interview({ id: 'blank-onsite', cand: 'C1', at: daysAgo(20), interviewers: [] }),
    { ...interview({ id: 'blank-hm', cand: 'C2', at: daysAgo(5), interviewers: [] }), to_stage: 'HM_SCREEN' },
    interview({ id: 'blank-recent', cand: 'C2', at: daysAgo(2), interviewers: [] }),
    // Out of the 90-day period.
    interview({ id: 'blank-old', cand: 'C2', at: daysAgo(120), interviewers: [] }),
    // Never marked complete and no scorecard: did not happen, not held.
    interview({ id: 'blank-lapsed', cand: 'C2', at: daysAgo(15), interviewers: [], status: 'scheduled' }),
    // Still ahead: booked, not held.
    interview({ id: 'blank-booked', cand: 'C2', at: daysAhead(3), interviewers: [], status: 'scheduled' }),
    // A recruiter screen with nobody named: the calendar shows it, this page never counts screens.
    { ...interview({ id: 'blank-screen', cand: 'C2', at: daysAgo(4), interviewers: [] }), event_type: EventType.SCREEN_COMPLETED, to_stage: 'SCREEN' },
    // Stage and record type disagree, as they do on real Greenhouse pulls: a
    // screen record filed at Onsite stays out (it is a screen), and an
    // interview record filed at Screen stays in (it is an interview).
    { ...interview({ id: 'blank-screen-at-onsite', cand: 'C2', at: daysAgo(6), interviewers: [] }), event_type: EventType.SCREEN_COMPLETED, to_stage: 'ONSITE' },
    { ...interview({ id: 'blank-interview-at-screen', cand: 'C1', at: daysAgo(30), interviewers: [] }), to_stage: 'SCREEN' },
  ];
  const candidates = [cand('C1'), cand('C2')];

  it('counts them per window and says so', () => {
    const r = run(events, candidates);
    expect(r.org.interviews.period).toBe(1);
    expect(r.org.noInterviewer).toEqual({ period: 4, last7: 2 });
    expect(r.caveats.some(c => c.startsWith('4 interviews held in the period have no interviewer recorded'))).toBe(true);
  });

  it('carries the rows it counted, so the count opens them', () => {
    const r = run(events, candidates);
    expect(r.noInterviewerLedger.map(row => row.eventId)).toEqual(['blank-recent', 'blank-hm', 'blank-onsite', 'blank-interview-at-screen']);
    expect(r.noInterviewerLedger).toHaveLength(r.org.noInterviewer.period);
    for (const row of r.noInterviewerLedger) {
      expect(row.status).toBe('completed');
      expect(row.interviewerIds).toEqual([]);
      expect(row.scorecards).toEqual([]);
      expect(row.reqTitle).toBe(req().req_title);
    }
    // They stay out of the ledger every load tile reads.
    expect(r.ledger.some(row => row.interviewerIds.length === 0)).toBe(false);
  });

  it('agrees with the calendar: held interview records in the period = named + no interviewer', () => {
    const r = run(events, candidates);
    const calendar = buildInterviewCalendar({ requisitions: [req()], candidates, events, users: USERS, now: NOW });
    // Screens are told apart by record type, the page's rule, not by the
    // stage the calendar files a record at.
    const typeOf = new Map(events.map(e => [e.event_id, e.event_type]));
    const heldInPeriod = calendar.interviews.filter(iv =>
      typeOf.get(iv.eventId) !== EventType.SCREEN_COMPLETED && isHeldStatus(iv.status) && iv.startedAt >= r.period.start && iv.startedAt <= r.period.end);
    expect(heldInPeriod).toHaveLength(r.org.interviews.period + r.org.noInterviewer.period);
    const blank = heldInPeriod.filter(iv => iv.interviewers.length === 0).map(iv => iv.eventId).sort();
    expect(blank).toEqual(r.noInterviewerLedger.map(row => row.eventId).sort());
    // The two records whose stage and type disagree are the ones a stage rule gets wrong.
    expect(calendar.interviews.find(iv => iv.eventId === 'blank-screen-at-onsite')?.stage).toBe('ONSITE');
    expect(calendar.interviews.find(iv => iv.eventId === 'blank-interview-at-screen')?.stage).toBe('SCREEN');
  });

  it('is zero, with no caveat, when every held interview names someone', () => {
    const r = run([interview({ cand: 'C1', at: daysAgo(10), interviewers: ['gh-hm-2'] })], [cand('C1')]);
    expect(r.org.noInterviewer).toEqual({ period: 0, last7: 0 });
    expect(r.caveats.some(c => c.includes('no interviewer recorded'))).toBe(false);
  });
});

describe('Rescheduled column: unknown is never 0', () => {
  // Moves are tracked from the week of Sep 14, 2026; the report stops at today.
  const LATER = new Date(2026, 9, 7, 12);
  const on = (month: number, day: number) => new Date(2026, month - 1, day, 10);
  const filters = { dateRange: { startDate: new Date(2026, 7, 1), endDate: new Date(2026, 9, 31) }, useWeighted: false, normalizeByLoad: false };
  const events = [
    // Hanna: every interview in the range starts before tracking began.
    interview({ id: 'early-1', cand: 'R1', at: on(9, 1), interviewers: ['gh-hm-1'], reschedules: 1 }),
    // Ian: two in tracked weeks, one of them moved.
    interview({ id: 'ian-moved', cand: 'R2', at: on(9, 22), interviewers: ['gh-hm-2'], reschedules: 1 }),
    interview({ id: 'ian-kept', cand: 'R3', at: on(9, 23), interviewers: ['gh-hm-2'] }),
    // Jo: one in a tracked week, never moved.
    interview({ id: 'jo-kept', cand: 'R4', at: on(9, 24), interviewers: ['gh-hm-3'] }),
    // Kai: only a booking still to come, which the report does not reach.
    interview({ id: 'kai-next', cand: 'R5', at: on(10, 12), interviewers: ['gh-hm-4'], status: 'scheduled', reschedules: 2 }),
  ];
  const report = () => computeInterviewerLoad({
    requisitions: [req()], candidates: ['R1', 'R2', 'R3', 'R4', 'R5'].map(id => cand(id)), events, users: USERS, now: LATER, filters,
  });
  const row = (r: ReturnType<typeof report>, id: string) => r.interviewers.find(x => x.interviewerId === id)!;

  it('is null for a person with no interview in a tracked week, a count for everyone else', () => {
    const r = report();
    expect(r.reschedules.weeks.some(w => w.tracked)).toBe(true);
    expect(row(r, 'gh-hm-1').reliability.rescheduled).toBeNull();
    expect(row(r, 'gh-hm-4').reliability.rescheduled).toBeNull();
    expect(row(r, 'gh-hm-2').reliability.rescheduled).toBe(1);
    expect(row(r, 'gh-hm-3').reliability.rescheduled).toBe(0);
  });

  it('every count is the reschedule report\'s bucket for that person, so it opens those interviews', () => {
    const r = report();
    for (const x of r.interviewers) {
      const b = r.reschedules.by.interviewer.find(g => g.key === x.interviewerId);
      expect(x.reliability.rescheduled).toBe(b ? b.rescheduled : null);
    }
    expect(r.reschedules.by.interviewer.find(g => g.key === 'gh-hm-2')!.eventIds.sort()).toEqual(['ian-kept', 'ian-moved']);
    expect(r.reschedules.by.interviewer.find(g => g.key === 'gh-hm-3')!.eventIds).toEqual(['jo-kept']);
  });

  it('is the same from the slim input the worker gets', () => {
    const input = { requisitions: [req()], candidates: ['R1', 'R2', 'R3', 'R4', 'R5'].map(id => cand(id)), events, users: USERS, now: LATER, filters };
    const slim = computeInterviewerLoad(slimInterviewerLoadInput(input));
    expect(slim.interviewers.map(x => [x.interviewerId, x.reliability.rescheduled]).sort())
      .toEqual(report().interviewers.map(x => [x.interviewerId, x.reliability.rescheduled]).sort());
  });
});

describe('scorecard-only interviews', () => {
  // Jo and Kai each filed a scorecard with no booking in Greenhouse. Jo's
  // card names its interview day (a placeholder noon); Kai's names none, so
  // it is dated by its submission. Ian sat a booked interview and filed.
  const booked = daysAgo(10);
  const joDay = new Date(daysAgo(12).setUTCHours(19, 0, 0, 0));
  const events = [
    interview({ id: 'int-ian', cand: 'C1', at: booked, interviewers: ['gh-hm-2'], durationMin: 60 }),
    scorecard({ id: 'fb-ian', cand: 'C1', by: 'gh-hm-2', at: hoursAfter(booked, 2), rec: 'yes' }),
    scorecard({ id: 'fb-jo', cand: 'C2', by: 'gh-hm-3', at: daysAgo(11), rec: 'strong_yes', interviewedAt: joDay, stepName: 'Hiring Manager Screen', step: 'step-7' }),
    scorecard({ id: 'fb-kai', cand: 'C3', by: 'gh-hm-4', at: daysAgo(3), rec: 'no', step: 'step-7' }),
    // Jo's kit was booked on another role (not loaded as a requisition here):
    // the set of booked kits is carried from the store, but changes no count.
    interview({ id: 'int-elsewhere', cand: 'C-elsewhere', req: 'REQ-elsewhere', at: daysAgo(200), interviewers: ['gh-hm-9'], kit: 'Hiring Manager Screen', status: 'scheduled' }),
  ];
  const cards = events.filter(e => e.event_id !== 'int-ian' && e.event_id !== 'fb-ian' && e.event_id !== 'int-elsewhere');
  const candidates = [cand('C1'), cand('C2'), cand('C3')];
  const withConfig = (countScorecardOnlyInterviews: boolean, evs: Event[] = events) =>
    computeInterviewerLoad({ requisitions: [req()], candidates, events: evs, users: USERS, now: NOW, config: { countScorecardOnlyInterviews } });

  it('counts each as one interview at an estimated length, never as 0 h', () => {
    const r = run(events, candidates);
    expect(r.org.interviews).toEqual({ period: 3, last7: 1 });
    // Jo and Kai have no booked Onsite of their own: each is counted at the
    // org's median booked Onsite length (Ian's one 60-minute slot).
    expect(r.org.hours).toEqual({ period: 3, last7: 1 });
    expect(r.org.hoursEstimated).toEqual({ period: 2, last7: 1 });
    expect(r.org.hoursUnknown).toEqual({ period: 0, last7: 0 });
    expect(r.caveats.some(c => c.includes('no known length'))).toBe(false);
    const jo = r.interviewers.find(x => x.interviewerId === 'gh-hm-3')!;
    expect(jo.volume.period).toMatchObject({ interviews: 1, hours: 1, hoursEstimated: 1, hoursUnknown: 0, recordedByScorecard: 1 });
    expect(jo.volume.period.share).toBeCloseTo(1 / 3, 5);
    expect(r.ledger.find(x => x.eventId === 'fb-jo')!.lengths[0]).toMatchObject({ minutes: 60, basis: 'org-median', n: 1, basisText: 'est. 60 min, org median of 1 booked onsite' });
    const kai = r.interviewers.find(x => x.interviewerId === 'gh-hm-4')!;
    expect(kai.volume.last7).toMatchObject({ interviews: 1, hours: 1, hoursEstimated: 1, recordedByScorecard: 1 });
    // The kit the card names makes the person demonstrably active on it.
    expect(r.fairness.interviews).toBe(3);
  });

  it('counts them per window for the org and says so, naming the submission-dated ones', () => {
    const r = run(events, candidates);
    expect(r.org.recordedByScorecard).toEqual({ period: 2, last7: 1 });
    expect(r.caveats).toContain('2 interviews in the period are recorded by scorecard only: an interviewer filed a scorecard but no interview was scheduled in Greenhouse. They count as interviews. Their length is estimated from booked interviews at the same stage, or unknown when there are none. 1 of them are dated by the scorecard submission because the card names no interview day.');
    expect(r.caveats.some(c => c.includes('Scorecard-only interviews are not counted'))).toBe(false);
  });

  it('carries a ledger row dated by the card, with the card as a scorecard that has no latency', () => {
    const r = run(events, candidates);
    const jo = r.ledger.find(x => x.eventId === 'fb-jo')!;
    expect(jo).toMatchObject({
      status: 'completed', candidateId: 'C2', kit: 'Hiring Manager Screen', interviewerIds: ['gh-hm-3'], interviewerNames: ['Jo Engineer'],
      startedAt: joDay, endedAt: null, durationMin: null, recordedByScorecard: true, startDatedBySubmission: false,
    });
    expect(jo.scorecards).toEqual([{ interviewerId: 'gh-hm-3', interviewerName: 'Jo Engineer', submittedAt: daysAgo(11), latencyHours: null, recommendation: 'strong_yes' }]);
    const kai = r.ledger.find(x => x.eventId === 'fb-kai')!;
    expect(kai).toMatchObject({ startedAt: daysAgo(3), recordedByScorecard: true, startDatedBySubmission: true });
    expect(kai.scorecards[0]).toMatchObject({ submittedAt: daysAgo(3), latencyHours: null, recommendation: 'no' });
    // A booked interview's row is unchanged.
    expect(r.ledger.find(x => x.eventId === 'int-ian')).toMatchObject({ recordedByScorecard: false, startDatedBySubmission: false });
    expect(r.ledger.find(x => x.eventId === 'int-ian')!.scorecards[0].latencyHours).toBeCloseTo(1, 5);
  });

  it('is never chased, never skipped on a closed candidate, and never owed or submitted', () => {
    const closed = [cand('C1'), cand('C2', { disposition: CandidateDisposition.Rejected }), cand('C3', { disposition: CandidateDisposition.Rejected })];
    const r = run(events, closed);
    expect(r.chase).toEqual([]);
    expect(r.skippedOnClosed).toEqual({ count: 0, candidateIds: [] });
    for (const id of ['gh-hm-3', 'gh-hm-4']) {
      const row = r.interviewers.find(x => x.interviewerId === id)!;
      expect(row.quality).toMatchObject({ owed: 0, submitted: 0, completionRate: null, latencyMedianHours: null, decided: 0, passRate: null });
    }
    // Scorecard discipline reads only booked interviews: Ian's one card, one hour late.
    expect(r.org.scorecardCompletion).toBe(1);
    expect(r.org.latencyMedianHours).toBe(1);
    expect(r.org.latencyCount).toBe(1);
  });

  it('leaves every number as it was when the switch is off, and says so', () => {
    const off = withConfig(false);
    const without = withConfig(false, events.filter(e => !cards.includes(e)));
    expect(off.org.recordedByScorecard).toEqual({ period: 0, last7: 0 });
    expect(off.org.interviews).toEqual({ period: 1, last7: 0 });
    expect(off.ledger.map(x => x.eventId)).toEqual(['int-ian']);
    expect(off.caveats).toContain('Scorecard-only interviews are not counted (Settings › Counting rules).');
    const strip = (r: ReturnType<typeof run>) => ({ ...r, caveats: undefined });
    expect(strip(off)).toEqual(strip(without));
    expect(withConfig(true).config.countScorecardOnlyInterviews).toBe(true);
    expect(run(events, candidates).org.recordedByScorecard.period).toBe(2);
  });

  it('is the same from the slim input the worker gets', () => {
    const full = run(events, candidates);
    const slim = computeInterviewerLoad({ ...slimInterviewerLoadInput({ requisitions: [req()], candidates, events, users: USERS }), now: NOW });
    expect(slim).toEqual(full);
  });

  it('ignores a recorded recruiter screen: the page counts no screens, booked or recorded', () => {
    // Kai filed a card at the Screen stage with no booking behind it. The
    // calendar records that sitting at SCREEN; this page leaves it out of
    // every figure, the way it leaves out every booked recruiter screen.
    const screenCard = scorecard({ id: 'fb-kai-screen', cand: 'C4', by: 'gh-hm-4', at: daysAgo(2), rec: 'yes', stage: 'SCREEN', interviewedAt: daysAgo(4), stepName: 'Recruiter Screen', step: 'step-9' });
    const withCards = [cand('C1'), cand('C2'), cand('C3'), cand('C4', { current_stage: 'SCREEN' })];
    const withScreen = run([...events, screenCard], withCards);
    const without = run(events, withCards);
    expect(withScreen.org.interviews).toEqual({ period: 3, last7: 1 });
    expect(withScreen.org.recordedByScorecard).toEqual({ period: 2, last7: 1 });
    expect(withScreen.org).toEqual(without.org);
    expect(withScreen.fairness).toEqual(without.fairness);
    expect(withScreen.fragility).toEqual(without.fragility);
    expect(withScreen.ledger.map(x => x.eventId)).toEqual(without.ledger.map(x => x.eventId));
    expect(withScreen.ledger.some(x => x.eventId === 'fb-kai-screen')).toBe(false);
    expect(withScreen.interviewers.find(x => x.interviewerId === 'gh-hm-4')).toEqual(without.interviewers.find(x => x.interviewerId === 'gh-hm-4'));
    expect(withScreen.chase).toEqual(without.chase);
    expect(withScreen.caveats).toEqual(without.caveats);
  });

  it('stays out of the reschedule reports: nothing was booked', () => {
    const r = run(events, candidates);
    const without = run(events.filter(e => !cards.includes(e)), candidates);
    expect(r.reschedules.totals.booked).toBe(without.reschedules.totals.booked);
    expect(r.interviewerReschedules.totals.booked).toBe(without.interviewerReschedules.totals.booked);
    expect(r.reschedules.items.some(i => i.eventId === 'fb-jo' || i.eventId === 'fb-kai')).toBe(false);
    expect(r.interviewers.find(x => x.interviewerId === 'gh-hm-4')!.reliability.rescheduled).toBeNull();
  });

  it('agrees with the calendar: held interview records in the period = named + no interviewer', () => {
    const r = run(events, candidates);
    const calendar = buildInterviewCalendar({ requisitions: [req()], candidates, events, users: USERS, now: NOW });
    const typeOf = new Map(events.map(e => [e.event_id, e.event_type]));
    const heldInPeriod = calendar.interviews.filter(iv =>
      typeOf.get(iv.eventId) !== EventType.SCREEN_COMPLETED && isHeldStatus(iv.status) && iv.startedAt >= r.period.start && iv.startedAt <= r.period.end);
    expect(heldInPeriod).toHaveLength(r.org.interviews.period + r.org.noInterviewer.period);
    expect(heldInPeriod.filter(iv => iv.status === 'recorded')).toHaveLength(r.org.recordedByScorecard.period);
  });
});

describe('held bookings: a filed scorecard says the interview took place', () => {
  // Ian's 45-minute Onsite was booked and he filed a card 3 hours after it
  // started, but Greenhouse never marked it done. The calendar calls it
  // held; this page used to leave it booked and, two days on, count it as
  // "did not happen".
  const heldAt = daysAgo(10);
  const events = [
    interview({ id: 'int-held', cand: 'C1', at: heldAt, interviewers: ['gh-hm-2'], durationMin: 45, status: 'scheduled', step: 'step-h' }),
    scorecard({ id: 'fb-held', cand: 'C1', by: 'gh-hm-2', at: hoursAfter(heldAt, 3), step: 'step-h', rec: 'yes' }),
    // Booked, never marked done, no card: it did not happen.
    interview({ id: 'int-lapsed', cand: 'C2', at: daysAgo(12), interviewers: ['gh-hm-2'], durationMin: 60, status: 'scheduled', step: 'step-l' }),
  ];
  const candidates = [cand('C1'), cand('C2')];

  it('counts it as a completed interview with its slot, never as "did not happen"', () => {
    const r = run(events, candidates);
    expect(r.org.interviews.period).toBe(1);
    const ian = r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!;
    expect(ian.volume.period).toMatchObject({ interviews: 1, hours: 0.8, hoursEstimated: 0, hoursUnknown: 0 });
    expect(ian.reliability.didNotHappen).toBe(1);
    const row = r.ledger.find(x => x.eventId === 'int-held')!;
    expect(row).toMatchObject({ status: 'completed', durationMin: 45 });
    expect(row.lengths[0]).toMatchObject({ minutes: 45, basis: 'slot', basisText: '45 min booked slot' });
    expect(r.ledger.find(x => x.eventId === 'int-lapsed')!.status).toBe('stale');
    expect(r.caveats).toContain('1 scheduled interviews passed their end time with no completion recorded and no scorecard filed for them. Greenhouse has no cancelled state, so these are "did not happen (cancelled or never marked)" — the ATS cannot say who cancelled.');
  });

  it('keeps a held recruiter screen off the page, and never calls it "did not happen"', () => {
    // A Screen-stage booking with the recruiter's card, never marked done.
    // Marked done, the sync writes a screen record, which this page never counts.
    const screenAt = daysAgo(8);
    const screen = [
      { ...interview({ id: 'int-held-screen', cand: 'C3', at: screenAt, interviewers: ['gh-hm-4'], durationMin: 30, status: 'scheduled', step: 'step-s' }), to_stage: 'SCREEN' },
      scorecard({ id: 'fb-held-screen', cand: 'C3', by: 'gh-hm-4', at: hoursAfter(screenAt, 1), step: 'step-s', stage: 'SCREEN' }),
    ];
    const withCands = [...candidates, cand('C3', { current_stage: 'SCREEN' })];
    const withScreen = run([...events, ...screen], withCands);
    const without = run(events, withCands);
    expect(withScreen.org).toEqual(without.org);
    expect(withScreen.interviewers.some(x => x.interviewerId === 'gh-hm-4')).toBe(false);
    expect(withScreen.ledger.some(x => x.eventId === 'int-held-screen')).toBe(false);
    expect(withScreen.chase).toEqual(without.chase);
    expect(withScreen.caveats).toEqual(without.caveats);
    const calendar = buildInterviewCalendar({ requisitions: [req()], candidates: withCands, events: [...events, ...screen], users: USERS, now: NOW });
    expect(calendar.interviews.find(iv => iv.eventId === 'int-held-screen')?.status).toBe('held');
  });

  it('owes, times and credits its scorecard like any completed interview', () => {
    const r = run(events, candidates);
    const ian = r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!;
    expect(ian.quality).toMatchObject({ owed: 1, submitted: 1, completionRate: 1, latencyMedianHours: 2.25, decided: 1, passRate: 1 });
    expect(r.org.latencyMedianHours).toBe(2.25);
    expect(r.org.latencyCount).toBe(1);
    expect(r.ledger.find(x => x.eventId === 'int-held')!.scorecards[0]).toMatchObject({ interviewerId: 'gh-hm-2', latencyHours: 2.25, recommendation: 'yes' });
  });

  it('is one invite, not two', () => {
    const r = run([
      interview({ id: 'int-held', cand: 'C1', at: heldAt, interviewers: ['gh-hm-2'], durationMin: 45, status: 'scheduled', step: 'step-h', responses: { 'gh-hm-2': 'accepted' } }),
      events[1],
    ], candidates);
    expect(r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!.reliability.invites).toBe(1);
  });

  it('chases a panelist who owes a card on it', () => {
    const panel = interview({ id: 'int-held-panel', cand: 'C1', at: heldAt, interviewers: ['gh-hm-2', 'gh-hm-3'], durationMin: 45, status: 'scheduled', step: 'step-h' });
    const r = run([panel, events[1]], candidates);
    expect(r.chase.map(c => c.interviewerId)).toEqual(['gh-hm-3']);
    expect(r.org.hours.period).toBe(1.5);
  });

  it('agrees with the calendar: held interview records in the period = named + no interviewer', () => {
    const r = run(events, candidates);
    const calendar = buildInterviewCalendar({ requisitions: [req()], candidates, events, users: USERS, now: NOW });
    expect(calendar.interviews.find(iv => iv.eventId === 'int-held')?.status).toBe('held');
    const heldInPeriod = calendar.interviews.filter(iv => isHeldStatus(iv.status) && iv.startedAt >= r.period.start && iv.startedAt <= r.period.end);
    expect(heldInPeriod).toHaveLength(r.org.interviews.period + r.org.noInterviewer.period);
  });

  it('a held booking with no booked length is counted at an estimated length', () => {
    const r = run([
      interview({ id: 'int-done', cand: 'C3', at: daysAgo(30), interviewers: ['gh-hm-2'], durationMin: 50 }),
      interview({ id: 'int-held', cand: 'C1', at: heldAt, interviewers: ['gh-hm-2'], durationMin: null, status: 'scheduled', step: 'step-h' }),
      events[1],
    ], [...candidates, cand('C3')]);
    const row = r.ledger.find(x => x.eventId === 'int-held')!;
    expect(row).toMatchObject({ status: 'completed', durationMin: null, endedAt: null });
    expect(row.lengths[0]).toMatchObject({ minutes: 50, basis: 'own-median', n: 1, basisText: 'est. 50 min, own median of 1 booked onsite' });
    expect(r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!.volume.period).toMatchObject({ interviews: 2, hoursEstimated: 0.8 });
  });
});

describe('unbooked interview lengths: own median, org median, unknown (R4)', () => {
  // Booked Onsites over all loaded data: Ian 30 and 30 min, Hanna 90, 90 and
  // 90 (one of them outside the date range, still a sample). Org median 90.
  const booked = [
    interview({ id: 'b-ian-1', cand: 'B1', at: daysAgo(40), interviewers: ['gh-hm-2'], durationMin: 30 }),
    interview({ id: 'b-ian-2', cand: 'B2', at: daysAgo(41), interviewers: ['gh-hm-2'], durationMin: 30 }),
    interview({ id: 'b-han-1', cand: 'B3', at: daysAgo(42), interviewers: ['gh-hm-1'], durationMin: 90 }),
    interview({ id: 'b-han-2', cand: 'B4', at: daysAgo(43), interviewers: ['gh-hm-1'], durationMin: 90 }),
    interview({ id: 'b-han-3', cand: 'B5', at: daysAgo(200), interviewers: ['gh-hm-1'], durationMin: 90 }),
  ];
  const cards = [
    // Ian's own median: 30 min.
    scorecard({ id: 'fb-ian', cand: 'R1', by: 'gh-hm-2', at: daysAgo(5), interviewedAt: daysAgo(6), step: 'step-r1' }),
    // Jo has no booked Onsite: the org median, 90 min.
    scorecard({ id: 'fb-jo', cand: 'R2', by: 'gh-hm-3', at: daysAgo(5), interviewedAt: daysAgo(6), step: 'step-r2' }),
    // Nobody ever booked a Final: unknown, never 0 h.
    scorecard({ id: 'fb-kai-final', cand: 'R3', by: 'gh-hm-4', at: daysAgo(5), interviewedAt: daysAgo(6), step: 'step-r3', stage: 'FINAL' }),
    // A kit never booked anywhere counts at Greenhouse's stage (until an admin maps the step); nobody booked an HM screen, so its length is unknown.
    scorecard({ id: 'fb-review', cand: 'R4', by: 'gh-hm-4', at: daysAgo(5), step: 'step-r4', stage: 'HM_SCREEN', stepName: 'Application Review' }),
  ];
  const events = [...booked, ...cards];
  const candidates = ['B1', 'B2', 'B3', 'B4', 'B5', 'R1', 'R2', 'R3', 'R4'].map(id => cand(id));
  const lengthOf = (r: ReturnType<typeof run>, eventId: string) => r.ledger.find(x => x.eventId === eventId)?.lengths[0];

  it('prices each by the interviewer\'s own median, else the org\'s, else leaves it unknown', () => {
    const r = run(events, candidates);
    expect(lengthOf(r, 'fb-ian')).toEqual({ interviewerId: 'gh-hm-2', minutes: 30, basis: 'own-median', n: 2, stage: 'ONSITE', basisText: 'est. 30 min, own median of 2 booked onsites' });
    expect(lengthOf(r, 'fb-jo')).toEqual({ interviewerId: 'gh-hm-3', minutes: 90, basis: 'org-median', n: 5, stage: 'ONSITE', basisText: 'est. 90 min, org median of 5 booked onsites' });
    expect(lengthOf(r, 'fb-kai-final')).toEqual({ interviewerId: 'gh-hm-4', minutes: null, basis: 'none', n: 0, stage: 'FINAL', basisText: 'length unknown' });
    expect(lengthOf(r, 'fb-review')).toEqual({ interviewerId: 'gh-hm-4', minutes: null, basis: 'none', n: 0, stage: 'HM_SCREEN', basisText: 'length unknown' });
  });

  it('adds estimates to hours, says how much is estimated, and counts unknown lengths apart', () => {
    const r = run(events, candidates);
    const ian = r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!;
    expect(ian.volume.period).toMatchObject({ interviews: 3, hours: 1.5, hoursEstimated: 0.5, hoursUnknown: 0 });
    expect(ian.capacity).toMatchObject({ hours4: 0.5, hours4Estimated: 0.5, hours4Unknown: 0 });
    expect(ian.capacity.usedPct).toBeCloseTo(0.5 / 4 / ian.capacity.budgetHours, 5);
    const kai = r.interviewers.find(x => x.interviewerId === 'gh-hm-4')!;
    expect(kai.volume.period).toMatchObject({ interviews: 2, hours: 0, hoursEstimated: 0, hoursUnknown: 2 });
    // Booked 0.5 + 0.5 + 1.5 + 1.5 in the range, plus 0.5 (Ian's) and 1.5 (Jo's) estimated; Kai's Final and Application Review unknown.
    expect(r.org.hours.period).toBe(6);
    expect(r.org.hoursEstimated.period).toBe(2);
    expect(r.org.hoursUnknown).toEqual({ period: 2, last7: 2 });
    expect(r.caveats).toContain('2 h of the 6 interviewer-hours in the period are estimated. An interview held with no booked length is counted at the interviewer\'s own median booked length at that stage, or the org\'s median when they have none. Each interview in the drawers says which.');
    expect(r.caveats).toContain('2 interviewer-interviews in the period have no known length: no booked length, and no booked interview at that stage to estimate from. They count as interviews; their hours are left out of every total.');
  });

  it('with the switch off, counts no scorecard-only interview and estimates nothing', () => {
    const off = computeInterviewerLoad({ requisitions: [req()], candidates, events, users: USERS, now: NOW, config: { countScorecardOnlyInterviews: false } });
    expect(off.org.interviews.period).toBe(4);
    expect(off.org.hours.period).toBe(4);
    expect(off.org.hoursEstimated.period).toBe(0);
    expect(off.org.hoursUnknown).toEqual({ period: 0, last7: 0 });
    expect(off.caveats.some(c => c.includes('are estimated'))).toBe(false);
  });

  it('reads the medians from the whole store, never from a source-filtered slice', () => {
    // A source filter leaves Hanna's applications out of the page. Jo's
    // estimate still comes from every booked Onsite loaded (org median 90).
    const hanna = new Set(['b-han-1', 'b-han-2', 'b-han-3']);
    const slice = events.filter(e => !hanna.has(e.event_id));
    const sliceCandidates = candidates.filter(c => !['B3', 'B4', 'B5'].includes(c.candidate_id));
    const withStore = computeInterviewerLoad({ requisitions: [req()], candidates: sliceCandidates, events: slice, users: USERS, now: NOW, storeEvents: events, storeCandidates: candidates });
    expect(lengthOf(withStore, 'fb-jo')).toMatchObject({ minutes: 90, basis: 'org-median', n: 5 });
    // Hanna's interviews are not on the page.
    expect(withStore.ledger.some(x => hanna.has(x.eventId))).toBe(false);
    expect(withStore.org.interviews.period).toBe(run(slice, sliceCandidates).org.interviews.period);
    // From the slice alone the estimate would be Ian's two 30s.
    expect(lengthOf(run(slice, sliceCandidates), 'fb-jo')).toMatchObject({ minutes: 30, n: 2 });
    // The worker gets the same report from the slim input.
    const slim = slimInterviewerLoadInput({ requisitions: [req()], candidates: sliceCandidates, events: slice, users: USERS, storeEvents: events, storeCandidates: candidates });
    expect(slim.storeEvents).toHaveLength(events.length);
    expect(computeInterviewerLoad({ ...slim, now: NOW })).toEqual(withStore);
    // No source filter: the store does not cross twice.
    expect(slimInterviewerLoadInput({ requisitions: [req()], candidates, events, users: USERS, storeEvents: events }).storeEvents).toBeUndefined();
  });

  it('keeps counting an interview record the calendar cannot place (a CSV raw stage), by its slot or as unknown', () => {
    const raw = [
      { ...interview({ id: 'csv-slot', cand: 'X1', at: daysAgo(3), interviewers: ['gh-hm-3'], durationMin: 40 }), to_stage: 'Panel Interview' },
      { ...interview({ id: 'csv-none', cand: 'X2', at: daysAgo(4), interviewers: ['gh-hm-3'], durationMin: null }), to_stage: null },
    ];
    const r = run([...events, ...raw], [...candidates, cand('X1'), cand('X2')]);
    expect(lengthOf(r, 'csv-slot')).toEqual({ interviewerId: 'gh-hm-3', minutes: 40, basis: 'slot', n: 1, stage: null, basisText: '40 min booked slot' });
    expect(lengthOf(r, 'csv-none')).toEqual({ interviewerId: 'gh-hm-3', minutes: null, basis: 'none', n: 0, stage: null, basisText: 'length unknown' });
    const jo = r.interviewers.find(x => x.interviewerId === 'gh-hm-3')!;
    expect(jo.volume.period).toMatchObject({ interviews: 3, hoursUnknown: 1 });
  });
});

describe('review fixes: cancelled-but-held bookings, unbooked panels, unknown lengths in every window', () => {
  it('credits a booking Greenhouse cancelled, then held by a card, only to the panelists who filed one', () => {
    // An Onsite for Ian and Jo, cancelled a day before the slot. Ian filed a
    // card against it anyway, so the calendar calls it held. Jo filed none:
    // nothing says she sat it, so she gets no hours and is never chased.
    const at = daysAgo(6);
    const booking = interview({ id: 'int-cancelled', cand: 'C1', at, interviewers: ['gh-hm-2', 'gh-hm-3'], durationMin: 45, status: 'scheduled', step: 'step-c' });
    const meta = JSON.parse(booking.metadata_json as string);
    const cancelled = { ...booking, metadata_json: JSON.stringify({ ...meta, cancelled_at: hoursAfter(at, -24).toISOString() }) };
    const events = [cancelled, scorecard({ id: 'fb-ian-c', cand: 'C1', by: 'gh-hm-2', at: hoursAfter(at, 2), step: 'step-c' })];
    const r = run(events, [cand('C1')]);
    const calendar = buildInterviewCalendar({ requisitions: [req()], candidates: [cand('C1')], events, users: USERS, now: NOW });
    expect(calendar.interviews.find(iv => iv.eventId === 'int-cancelled')?.status).toBe('held');
    expect(r.org.interviews.period).toBe(1);
    expect(r.org.hours.period).toBe(0.8);
    expect(r.chase).toEqual([]);
    expect(r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!.volume.period).toMatchObject({ interviews: 1, hours: 0.8 });
    expect(r.interviewers.find(x => x.interviewerId === 'gh-hm-3')).toBeUndefined();
    expect(r.ledger.find(x => x.eventId === 'int-cancelled')).toMatchObject({ status: 'completed', interviewerIds: ['gh-hm-2'] });
  });

  // Hanna sat a booked Onsite on another application: the kit is real, and her slot is the org median.
  const bookedOnsite = interview({ id: 'int-b', cand: 'B1', at: daysAgo(20), interviewers: ['gh-hm-1'], durationMin: 60 });

  it('counts two cards filed for one unbooked panel (same step) as one interview, credited to both', () => {
    const day = daysAgo(5);
    const events = [
      bookedOnsite,
      scorecard({ id: 'fb-p-ian', cand: 'C1', by: 'gh-hm-2', at: daysAgo(4), interviewedAt: day, step: 'step-p' }),
      scorecard({ id: 'fb-p-jo', cand: 'C1', by: 'gh-hm-3', at: daysAgo(3), interviewedAt: day, step: 'step-p', rec: 'no' }),
    ];
    const r = run(events, [cand('B1'), cand('C1')]);
    expect(r.org.interviews.period).toBe(2);
    expect(r.org.recordedByScorecard).toEqual({ period: 1, last7: 1 });
    // Interviewer-hours stay per panelist: two estimated hours.
    expect(r.org.hours.period).toBe(3);
    expect(r.org.hoursEstimated.period).toBe(2);
    for (const id of ['gh-hm-2', 'gh-hm-3']) expect(r.interviewers.find(x => x.interviewerId === id)!.volume.period).toMatchObject({ interviews: 1, hours: 1, recordedByScorecard: 1 });
    // The tile opens one row for the panel, and both cards resolve on it.
    const rows = r.ledger.filter(x => x.recordedByScorecard);
    expect(rows).toHaveLength(1);
    expect(rows[0].interviewerIds.sort()).toEqual(['gh-hm-2', 'gh-hm-3']);
    expect(rows[0].scorecards.map(c => [c.interviewerId, c.recommendation]).sort()).toEqual([['gh-hm-2', 'yes'], ['gh-hm-3', 'no']]);
    expect(rows[0].lengths.map(l => l.basis)).toEqual(['org-median', 'org-median']);
    expect(r.caveats.some(c => c.startsWith('1 interviews in the period are recorded by scorecard only'))).toBe(true);
    // The calendar lists one sitting per card; this page counts the panel, as it counts a booked one.
    const calendar = buildInterviewCalendar({ requisitions: [req()], candidates: [cand('B1'), cand('C1')], events, users: USERS, now: NOW });
    expect(calendar.interviews.filter(iv => iv.status === 'recorded').map(iv => iv.eventId).sort()).toEqual(['fb-p-ian', 'fb-p-jo']);
    expect(rows[0].eventId).toBe('fb-p-ian');
  });

  it('dates an unbooked panel by a card that names the day, before one dated by its submission', () => {
    const named = new Date(daysAgo(5).setUTCHours(19, 0, 0, 0));
    const events = [
      bookedOnsite,
      // Jo's card names no day and was filed that morning, before the placeholder noon of Ian's.
      scorecard({ id: 'fb-s-jo', cand: 'C1', by: 'gh-hm-3', at: hoursAfter(named, -4), step: 'step-s' }),
      scorecard({ id: 'fb-s-ian', cand: 'C1', by: 'gh-hm-2', at: daysAgo(3), interviewedAt: named, step: 'step-s' }),
    ];
    const rows = run(events, [cand('B1'), cand('C1')]).ledger.filter(x => x.recordedByScorecard);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ eventId: 'fb-s-ian', startedAt: named, startDatedBySubmission: false });
  });

  it('keeps two unbooked cards on different steps the same day as two interviews', () => {
    const day = daysAgo(5);
    const events = [
      bookedOnsite,
      scorecard({ id: 'fb-q-ian', cand: 'C1', by: 'gh-hm-2', at: daysAgo(4), interviewedAt: day, step: 'step-q1' }),
      scorecard({ id: 'fb-q-jo', cand: 'C1', by: 'gh-hm-3', at: daysAgo(4), interviewedAt: day, step: 'step-q2' }),
    ];
    const r = run(events, [cand('B1'), cand('C1')]);
    expect(r.org.recordedByScorecard.period).toBe(2);
    expect(r.org.interviews.period).toBe(3);
  });

  it('counts unknown lengths in every window: last 7 days, the four weeks behind budget use', () => {
    // Kai's only interview: a Final card, and no Final was ever booked.
    const events = [bookedOnsite, scorecard({ id: 'fb-kai-f', cand: 'C1', by: 'gh-hm-4', at: daysAgo(3), interviewedAt: daysAgo(3), step: 'step-f', stage: 'FINAL' })];
    const r = run(events, [cand('B1'), cand('C1')]);
    const kai = r.interviewers.find(x => x.interviewerId === 'gh-hm-4')!;
    expect(kai.volume.last7).toMatchObject({ interviews: 1, hours: 0, hoursUnknown: 1 });
    // Budget use is unknown, never 0%.
    expect(kai.capacity).toMatchObject({ usedPct: null, hours4: 0, hours4Unknown: 1 });
    expect(r.org.hoursUnknown).toEqual({ period: 1, last7: 1 });
    // The recorded caveat never calls an unknown length estimated.
    expect(r.caveats).toContain('1 interviews in the period are recorded by scorecard only: an interviewer filed a scorecard but no interview was scheduled in Greenhouse. They count as interviews. Their length is estimated from booked interviews at the same stage, or unknown when there are none.');
    const hanna = r.interviewers.find(x => x.interviewerId === 'gh-hm-1')!;
    expect(hanna.capacity.hours4Unknown).toBe(0);
    expect(hanna.capacity.usedPct).not.toBeNull();
  });
});

describe('interview steps marked "not an interview"', () => {
  // A tour and a lunch beside a real onsite. Jo files a card only for the tour;
  // the lunch is booked ahead. The calendar drops an ignored step with its card.
  const ignore = (milestone: 'ignore' | 'ONSITE' = 'ignore') => ({ milestone, decidedAt: '2026-11-01T00:00:00Z' });
  const events = () => [
    interview({ id: 'onsite', cand: 'C1', at: daysAgo(5), interviewers: ['gh-hm-2'] }),
    scorecard({ cand: 'C1', by: 'gh-hm-2', at: daysAgo(4), step: 'step-1', rec: 'yes' }),
    interview({ id: 'tour', cand: 'C1', at: hoursAfter(daysAgo(5), 3), interviewers: ['gh-hm-2'], kit: 'Candidate Tour', step: 'step-tour' }),
    scorecard({ cand: 'C1', by: 'gh-hm-3', at: daysAgo(4), step: 'step-tour', stepName: 'Candidate Tour', rec: 'no' }),
    interview({ id: 'lunch', cand: 'C2', at: daysAhead(2), interviewers: ['gh-hm-2'], kit: 'Candidate Lunch', step: 'step-lunch', status: 'scheduled' }),
  ];
  const runWith = (interviewSteps?: Record<string, ReturnType<typeof ignore>>) =>
    computeInterviewerLoad({ requisitions: [req()], candidates: [cand('C1'), cand('C2')], events: events(), users: USERS, now: NOW, config: interviewSteps ? { interviewSteps } : undefined });

  it('drops an ignored step and its card from volume, bookings and the panel', () => {
    const r = runWith({ 'candidate tour': ignore(), 'candidate lunch': ignore() });
    const ian = r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!;
    expect(ian.volume.period.interviews).toBe(1);
    expect(ian.booked.next14.interviews).toBe(0);
    // Jo's only card was for the tour: it does not sway Ian's panel.
    expect(ian.quality.panelPassRate).toBeNull();
    expect(r.ledger.map(x => x.eventId).sort()).toEqual(['onsite']);
  });

  it('keeps a step the mapping does not ignore', () => {
    const r = runWith({ 'candidate lunch': ignore(), 'candidate tour': ignore('ONSITE') });
    const ian = r.interviewers.find(x => x.interviewerId === 'gh-hm-2')!;
    expect(ian.volume.period.interviews).toBe(2);
    expect(ian.booked.next14.interviews).toBe(0);
    expect(ian.quality.panelPassRate).toBe(0);
    expect(r.ledger.map(x => x.eventId)).toContain('tour');
    expect(r.ledger.map(x => x.eventId)).not.toContain('lunch');
  });

  it('changes nothing with an empty mapping', () => {
    const { config: _a, ...none } = runWith();
    const { config: _b, ...empty } = runWith({});
    expect(empty).toEqual(none);
    expect(none.interviewers.find(x => x.interviewerId === 'gh-hm-2')!.booked.next14.interviews).toBe(1);
  });
});
