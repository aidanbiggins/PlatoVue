/**
 * The Recruiter page's screens are screens held (docs/unbooked-interviews-2026-10-11.md):
 * held SCREEN loops from the one held rule (completed, held or recorded by
 * scorecard alone), credited per sitting to whoever sat it, one interview
 * counted once. Their hours use the booked slot, else the person's own
 * median booked screen, else the org's, else unknown (never 0).
 */
import {
  buildEventIndex,
  calculateExecutionVolumeMetrics,
  calculateRecruiterSummaries,
  calculateTeamScreenYield,
  collectScreensByPerformer,
  combineScreenYields,
  screenYieldClockFor,
  type ScreenYieldClock,
} from '../metricsEngine';
import { normalizeEventStages } from '../stageNormalization';
import { measureRecruiterProductivity } from '../recruiterProductivityService';
import { DEFAULT_CONFIG, type DashboardConfig } from '../../types/config';
import { EventType, RequisitionStatus, type Candidate, type Event, type MetricFilters, type Requisition, type User } from '../../types';

const NOW = new Date(2026, 9, 10, 12);
const at = (month: number, day: number, hour = 10) => new Date(2026, month - 1, day, hour);

const FILTER: MetricFilters = {
  dateRange: { startDate: at(9, 1, 0), endDate: at(10, 31, 23) },
  useWeighted: false,
  normalizeByLoad: false,
};

const REQS: Requisition[] = [
  { req_id: 'req-1', req_title: 'Engineer', recruiter_id: 'gh-recruiter-50', hiring_manager_id: 'gh-hm-90', status: RequisitionStatus.Open, opened_at: at(8, 1), closed_at: null } as Requisition,
  { req_id: 'req-2', req_title: 'Designer', recruiter_id: 'gh-recruiter-60', hiring_manager_id: 'gh-hm-90', status: RequisitionStatus.Open, opened_at: at(8, 1), closed_at: null } as Requisition,
];
const USERS: User[] = [
  { user_id: 'gh-recruiter-50', name: 'Rae', role: 'recruiter', team: null, recruiter_status: 'active' } as User,
  { user_id: 'gh-recruiter-60', name: 'Sol', role: 'recruiter', team: null, recruiter_status: 'active' } as User,
];

let seq = 0;
/** A booked screen: completed (SCREEN_COMPLETED) or still a booking (INTERVIEW_SCHEDULED). */
function booking(opts: { interviewer: string; candidate?: string; start?: Date; minutes?: number | null; completed?: boolean; stage?: string | null; type?: EventType; kit?: string; step?: number }): Event {
  const start = opts.start ?? at(9, 10);
  const minutes = opts.minutes === undefined ? 30 : opts.minutes;
  const completed = opts.completed ?? true;
  seq += 1;
  return {
    event_id: `b-${seq}`,
    candidate_id: opts.candidate ?? `cand-b-${seq}`,
    req_id: 'req-1',
    event_type: opts.type ?? (completed ? EventType.SCREEN_COMPLETED : EventType.INTERVIEW_SCHEDULED),
    from_stage: null,
    to_stage: opts.stage === undefined ? 'SCREEN' : opts.stage,
    actor_user_id: 'gh-recruiter-99',
    event_at: start,
    metadata_json: JSON.stringify({
      interview_name: opts.kit ?? 'Recruiter Screen',
      gh_interview_id: opts.step ?? 500 + seq,
      interviewer_ids: [opts.interviewer],
      started_at: start.toISOString(),
      ...(minutes === null ? {} : { ended_at: new Date(start.getTime() + minutes * 60000).toISOString(), duration_min: minutes }),
    }),
  } as Event;
}

/** A scorecard. With no booking its candidate could answer, it is a screen recorded by scorecard alone. */
function card(opts: { interviewer: string; candidate?: string; day?: Date; filed?: Date; kit?: string; step?: number | null }): Event {
  seq += 1;
  const day = opts.day ?? at(9, 15, 12);
  return {
    event_id: `card-${seq}`,
    candidate_id: opts.candidate ?? `cand-c-${seq}`,
    req_id: 'req-1',
    event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null,
    to_stage: 'SCREEN',
    actor_user_id: opts.interviewer,
    event_at: opts.filed ?? new Date(day.getTime() + 4 * 3600000),
    metadata_json: JSON.stringify({
      interviewer_id: opts.interviewer,
      ...(opts.step === null ? {} : { gh_interview_id: opts.step ?? 700 + seq }),
      interview_name: opts.kit ?? 'Recruiter Screen',
      overall_recommendation: 'yes',
      interviewed_at: day.toISOString(),
    }),
  } as Event;
}

const candidatesOf = (events: Event[]): Candidate[] =>
  [...new Set(events.map(e => e.candidate_id))].map(id => ({ candidate_id: id, req_id: 'req-1', applied_at: at(8, 20) } as Candidate));

function screensOf(events: Event[], config: DashboardConfig = DEFAULT_CONFIG): { clock: ScreenYieldClock; byPerformer: ReturnType<typeof collectScreensByPerformer> } {
  const clock = screenYieldClockFor(events, candidatesOf(events), config, NOW);
  return { clock, byPerformer: collectScreensByPerformer(clock, REQS, FILTER) };
}
const countFor = (events: Event[], id: string, config?: DashboardConfig) => screensOf(events, config).byPerformer.get(id)?.length ?? 0;

/** Screen yield for one person, judged after a day (so September screens are matured). */
function yieldFor(events: Event[], id: string) {
  const { clock, byPerformer } = screensOf(events);
  return calculateExecutionVolumeMetrics(
    events, REQS, id, FILTER, DEFAULT_CONFIG, buildEventIndex(events), undefined, undefined, 24,
    byPerformer.get(id) ?? [], clock.heldBookings, NOW, clock.lengthMedians,
  );
}
const reasonsOf = (y: { advancedScreens?: { reason?: string | null }[]; missedScreens?: { reason?: string | null }[]; pendingScreens?: { reason?: string | null }[] }) =>
  [...(y.advancedScreens ?? []), ...(y.missedScreens ?? []), ...(y.pendingScreens ?? [])].map(r => r.reason);

describe('screens held on the Recruiter page', () => {
  it('counts a booked screen Greenhouse never marked done once its scorecard is filed (held)', () => {
    const slot = booking({ interviewer: 'gh-hm-50', completed: false, candidate: 'c-held', step: 41 });
    const filed = card({ interviewer: 'gh-hm-50', candidate: 'c-held', step: 41, day: at(9, 10, 12) });
    // Before: only SCREEN_COMPLETED counted, so 0. After: the held booking is a screen held.
    expect(countFor([slot, filed], 'gh-recruiter-50')).toBe(1);
    // The same booking with no card is not held (lapsed), and does not count.
    expect(countFor([slot], 'gh-recruiter-50')).toBe(0);
  });

  it('counts a screen recorded by scorecard alone, credited to the card\'s interviewer in the recruiter form', () => {
    const events = [booking({ interviewer: 'gh-hm-50' }), card({ interviewer: 'gh-hm-60' })];
    expect(countFor(events, 'gh-recruiter-60')).toBe(1);
    expect(countFor(events, 'gh-hm-60')).toBe(0);
  });

  it('counts a scorecard for a kit nobody ever booked at Greenhouse\'s stage (until an admin maps the step)', () => {
    const events = [booking({ interviewer: 'gh-hm-50' }), card({ interviewer: 'gh-hm-60', kit: 'Application Review' })];
    expect(countFor(events, 'gh-recruiter-60')).toBe(1);
  });

  it('drops screens recorded by scorecard alone when the switch is off, and keeps the booked ones', () => {
    const events = [booking({ interviewer: 'gh-hm-50' }), card({ interviewer: 'gh-hm-60' })];
    const off = { ...DEFAULT_CONFIG, countScorecardOnlyInterviews: false };
    expect(countFor(events, 'gh-recruiter-60', off)).toBe(0);
    expect(countFor(events, 'gh-recruiter-50', off)).toBe(1);
  });

  it('counts two scorecards for one unbooked screen as one screen, on both people\'s rows', () => {
    const day = at(9, 16, 12);
    const events = [
      booking({ interviewer: 'gh-hm-99' }),
      card({ interviewer: 'gh-hm-50', candidate: 'c-pair', day, step: null }),
      card({ interviewer: 'gh-hm-60', candidate: 'c-pair', day, step: null }),
    ];
    const rae = yieldFor(events, 'gh-recruiter-50');
    const sol = yieldFor(events, 'gh-recruiter-60');
    expect(rae.screensCompleted).toBe(1);
    expect(sol.screensCompleted).toBe(1);
    expect(combineScreenYields([rae.screenYield, sol.screenYield])!.screens).toBe(1);
  });

  it('reads the stage from the interview, not the record type', () => {
    // An interview record Greenhouse placed at SCREEN is a screen ...
    const interview = booking({ interviewer: 'gh-hm-50', type: EventType.INTERVIEW_COMPLETED });
    expect(countFor([interview], 'gh-recruiter-50')).toBe(1);
    // ... and a screen record placed at Onsite is not (before: it counted).
    const onsite = booking({ interviewer: 'gh-hm-50', stage: 'ONSITE' });
    expect(countFor([onsite], 'gh-recruiter-50')).toBe(0);
  });

  it('still counts a CSV\'s completed screen with a raw or empty stage name', () => {
    expect(countFor([booking({ interviewer: 'gh-hm-50', stage: 'Phone Screen' })], 'gh-recruiter-50')).toBe(1);
    expect(countFor([booking({ interviewer: 'gh-hm-50', stage: null })], 'gh-recruiter-50')).toBe(1);
  });

  it('dates a screen by its first sitting and keeps the window on it', () => {
    const early = booking({ interviewer: 'gh-hm-50', start: at(8, 20) });
    expect(countFor([early], 'gh-recruiter-50')).toBe(0);
    const units = screensOf([booking({ interviewer: 'gh-hm-50', start: at(9, 12, 9) })]).byPerformer.get('gh-recruiter-50')!;
    expect(units[0].startedAt).toEqual(at(9, 12, 9));
  });
});

describe('screen hours on the Recruiter page', () => {
  it('times an unbooked screen at the person\'s own median booked screen (15 min, not the org\'s 30)', () => {
    const events = [
      booking({ interviewer: 'gh-hm-60', minutes: 15 }),
      booking({ interviewer: 'gh-hm-60', minutes: 15 }),
      booking({ interviewer: 'gh-hm-50', minutes: 30 }),
      booking({ interviewer: 'gh-hm-50', minutes: 30 }),
      booking({ interviewer: 'gh-hm-50', minutes: 30 }),
      card({ interviewer: 'gh-hm-60' }),
    ];
    const y = yieldFor(events, 'gh-recruiter-60').screenYield!;
    expect(y.screens).toBe(3);
    expect(y.lengthBasis).toEqual({ slot: 2, ownMedian: 1, orgMedian: 0, unknown: 0 });
    expect(reasonsOf(y)).toContain('Recorded by scorecard, not scheduled in Greenhouse · est. 15 min, own median of 2 booked screens');
    expect(reasonsOf(y)).toContain('Recorded interviewer · 15 min booked slot');
    expect(y.judgedLengthBasis).toEqual({ slot: 2, ownMedian: 1, orgMedian: 0, unknown: 0 });
    // 3 judged screens × 15 min = 0.75 h, of which 0.25 h is estimated.
    expect(y.screeningHours).toBe(0.8);
    expect(y.estimatedHours).toBe(0.3);
    expect(y.medianScreenMinutes).toBe(15);
  });

  it('falls back to the org\'s median booked screen when the person has none', () => {
    const events = [
      booking({ interviewer: 'gh-hm-50', minutes: 30 }),
      booking({ interviewer: 'gh-hm-50', minutes: 30 }),
      booking({ interviewer: 'gh-hm-50', minutes: 45 }),
      card({ interviewer: 'gh-hm-60' }),
    ];
    const y = yieldFor(events, 'gh-recruiter-60').screenYield!;
    expect(y.lengthBasis).toEqual({ slot: 0, ownMedian: 0, orgMedian: 1, unknown: 0 });
    expect(reasonsOf(y)[0]).toMatch(/est\. 30 min, org median of 3 booked screens$/);
    expect(y.screeningHours).toBe(0.5);
    expect(y.estimatedHours).toBe(0.5);
  });

  it('leaves the length unknown, never 0, when no screen was ever booked with a length', () => {
    const events = [
      booking({ interviewer: 'gh-hm-50', minutes: null }),
      card({ interviewer: 'gh-hm-60' }),
    ];
    const y = yieldFor(events, 'gh-recruiter-60').screenYield!;
    expect(y.lengthBasis).toEqual({ slot: 0, ownMedian: 0, orgMedian: 0, unknown: 1 });
    expect(reasonsOf(y)[0]).toMatch(/length unknown$/);
    expect(y.screeningHours).toBeNull();
    expect(y.hoursPerAdvance).toBeNull();
    expect(y.medianScreenMinutes).toBeNull();
  });

  it('works hours per advance out from the judged screens\' hours, and keeps the booked slot as measured', () => {
    const advancedCand = 'c-adv';
    const events = [
      booking({ interviewer: 'gh-hm-50', minutes: 30, candidate: advancedCand, start: at(9, 2) }),
      { event_id: 'hm-1', candidate_id: advancedCand, req_id: 'req-1', event_type: EventType.STAGE_CHANGE, from_stage: 'SCREEN', to_stage: 'HM_SCREEN', actor_user_id: 'gh-recruiter-50', event_at: at(9, 5), metadata_json: null } as Event,
      booking({ interviewer: 'gh-hm-50', minutes: 60, start: at(9, 3) }),
    ];
    const y = yieldFor(events, 'gh-recruiter-50').screenYield!;
    expect(y.matured).toBe(2);
    expect(y.advanced).toBe(1);
    expect(y.screeningHours).toBe(1.5);
    expect(y.estimatedHours).toBe(0);
    expect(y.hoursPerAdvance).toBe(1.5);
  });
});

const advance = (candidate: string, when: Date): Event => ({
  event_id: `adv-${candidate}`, candidate_id: candidate, req_id: 'req-1', event_type: EventType.STAGE_CHANGE,
  from_stage: 'SCREEN', to_stage: 'HM_SCREEN', actor_user_id: 'gh-recruiter-50', event_at: when, metadata_json: null,
} as Event);

describe('judging a screen recorded by scorecard alone', () => {
  it('judges it from the start of its day, so an advance that same morning counts (the card is dated at noon)', () => {
    const events = [
      booking({ interviewer: 'gh-hm-50' }),
      card({ interviewer: 'gh-hm-60', candidate: 'c-am', day: at(9, 10, 12) }),
      advance('c-am', at(9, 10, 11)),
    ];
    const y = yieldFor(events, 'gh-recruiter-60').screenYield!;
    expect(y.advanced).toBe(1);
    expect(y.missedScreens).toHaveLength(0);
    // Still dated by the day the card names.
    expect(y.advancedScreens![0].at).toEqual(at(9, 10, 12));
  });

  it('judges it the same way on the Productivity page', () => {
    const events = [
      // A booked screen and its advance two days later calibrate the maturity window.
      booking({ interviewer: 'gh-hm-50', candidate: 'c-cal', start: at(9, 1, 10) }),
      advance('c-cal', at(9, 3, 10)),
      card({ interviewer: 'gh-hm-60', candidate: 'c-am', day: at(9, 10, 12) }),
      advance('c-am', at(9, 10, 11)),
    ];
    const report = measureRecruiterProductivity({
      requisitions: REQS, candidates: candidatesOf(events), events, users: USERS, config: DEFAULT_CONFIG, filters: FILTER,
      complexityScores: new Map(), asOf: NOW, interviewStages: { SCREEN: true, HM_SCREEN: true, ONSITE: true },
    });
    const pt = report.rows.find(r => r.key === 'gh-recruiter-60')!.screenPassThrough;
    expect(pt.matured).toBe(1);
    expect(pt.advanced).toBe(1);
    expect(yieldFor(events, 'gh-recruiter-60').screenYield!.advanced).toBe(1);
  });

  it('keeps judging a booked screen from its slot: an advance before the slot is not the screen\'s', () => {
    const events = [
      booking({ interviewer: 'gh-hm-50', candidate: 'c-slot', start: at(9, 11, 10) }),
      advance('c-slot', at(9, 11, 9)),
    ];
    const y = yieldFor(events, 'gh-recruiter-50').screenYield!;
    expect(y.advanced).toBe(0);
    expect(y.missedScreens).toHaveLength(1);
  });
});

describe('row labels are each person\'s own', () => {
  it('labels a booked screen by its booking even when someone else\'s card in the same loop was never booked', () => {
    const events = [
      booking({ interviewer: 'gh-hm-50', candidate: 'c-mix', step: 41, start: at(9, 10, 10) }),
      card({ interviewer: 'gh-hm-60', candidate: 'c-mix', step: 41, day: at(9, 10, 12) }),
    ];
    const rae = yieldFor(events, 'gh-recruiter-50').screenYield!;
    const sol = yieldFor(events, 'gh-recruiter-60').screenYield!;
    expect(rae.screens).toBe(1);
    expect(sol.screens).toBe(1);
    expect(reasonsOf(rae)).toEqual(['Recorded interviewer · 30 min booked slot']);
    expect(reasonsOf(sol)[0]).toMatch(/^Recorded by scorecard, not scheduled in Greenhouse · /);
    // One screen across both rows.
    expect(combineScreenYields([rae, sol])!.screens).toBe(1);
  });
});

describe('the team\'s screens held', () => {
  it('counts every held screen on the reqs in the filters, whoever sat it, each once', () => {
    const events = [
      booking({ interviewer: 'gh-hm-50' }),
      // Sat by a hiring manager with no row on the board.
      booking({ interviewer: 'gh-hm-90' }),
      // Recorded by a card in a placeholder's name: credited to nobody.
      card({ interviewer: 'gh-hm-unknown' }),
      // Two people on one screen: one screen.
      card({ interviewer: 'gh-hm-50', candidate: 'c-two', day: at(9, 16, 12), step: null }),
      card({ interviewer: 'gh-hm-60', candidate: 'c-two', day: at(9, 16, 12), step: null }),
    ];
    const { clock } = screensOf(events);
    const team = calculateTeamScreenYield(clock, REQS, FILTER, buildEventIndex(events), DEFAULT_CONFIG);
    expect(team.screens).toBe(4);
    // Hours do not pool across people: the team has none.
    expect(team.hoursPerAdvance).toBeNull();
    expect(team.medianScreenMinutes).toBeNull();
    // Every row still says how long its screen took.
    expect(reasonsOf(team).every(r => / · (\d|est\.|length unknown)/.test(r ?? ''))).toBe(true);
  });

  it('drops screens recorded by scorecard alone when the switch is off', () => {
    const events = [booking({ interviewer: 'gh-hm-50' }), card({ interviewer: 'gh-hm-90' })];
    const off = { ...DEFAULT_CONFIG, countScorecardOnlyInterviews: false };
    const clock = screenYieldClockFor(events, candidatesOf(events), off, NOW);
    expect(calculateTeamScreenYield(clock, REQS, FILTER, buildEventIndex(events), off).screens).toBe(1);
  });
});

describe('no length estimates in this view', () => {
  it('says the view has no estimates, apart from the org having no booked screen', () => {
    const events = [booking({ interviewer: 'gh-hm-50', minutes: 30 }), card({ interviewer: 'gh-hm-60' })];
    const { clock, byPerformer } = screensOf(events);
    // A run over a slice of the data with no store medians kept: null.
    const sliced = calculateExecutionVolumeMetrics(
      events, REQS, 'gh-recruiter-60', FILTER, DEFAULT_CONFIG, buildEventIndex(events), undefined, undefined, 24,
      byPerformer.get('gh-recruiter-60') ?? [], clock.heldBookings, NOW, null,
    ).screenYield!;
    expect(sliced.lengthEstimatesUnavailable).toBe(true);
    expect(sliced.screeningHours).toBeNull();
    expect(yieldFor(events, 'gh-recruiter-60').screenYield!.lengthEstimatesUnavailable).toBeFalsy();
  });
});

describe('recruiter rows read the same screens', () => {
  it('a row\'s Screens held are its screen yield\'s screens, from the rows\' own clock', () => {
    const events = [booking({ interviewer: 'gh-hm-50' }), card({ interviewer: 'gh-hm-60' }), card({ interviewer: 'gh-hm-60', kit: 'Application Review' })];
    const candidates = candidatesOf(events);
    const clock = screenYieldClockFor(events, candidates, DEFAULT_CONFIG, NOW);
    const rows = calculateRecruiterSummaries(
      REQS, candidates, events, normalizeEventStages(events, DEFAULT_CONFIG.stageMapping), USERS,
      FILTER, DEFAULT_CONFIG, new Map(), new Map(), undefined, undefined, clock,
    );
    const sol = rows.find(r => r.recruiterId === 'gh-recruiter-60')!;
    // The Application Review card (a kit never booked) counts too, as its own sitting.
    expect(sol.executionVolume.screensCompleted).toBe(2);
    expect(sol.executionVolume.screenYield!.screens).toBe(2);
  });
});
