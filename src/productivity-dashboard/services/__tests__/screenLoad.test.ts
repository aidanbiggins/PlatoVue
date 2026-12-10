/**
 * screenLoad — screens HELD per recruiter over the last N full weeks, read
 * from the one held rule (classifyInterviewSittings: completed, held, or
 * recorded by scorecard), one per screen, never assumed. Lengths are the
 * booked slot, else the person's own median booked screen length, else the
 * org's (docs/unbooked-interviews-2026-10-11.md, R1/R2/R4).
 */

import { heldScreenLoops, interviewSittingsForView, observeScreenLoad, screenDurationMinutes } from '../screenLoad';
import { interviewContextOf } from '../interviewContext';
import { Candidate, Event, EventType, Requisition, RequisitionStatus, User, UserRole } from '../../types/entities';
import { analyzeWorkload, DEFAULT_WORKLOAD_CONFIG } from '../lifecycleWorkloadService';
import { startOfWeek, subWeeks } from 'date-fns';

// A Wednesday. The current week (Mon 7 Sep → Sun 13 Sep) is incomplete and
// must be excluded; the window is the three full weeks before it.
const NOW = new Date('2026-09-09T15:00:00Z');

function screen(actor: string, at: string, durationMin?: number | null, overrides: Partial<Event> = {}): Event {
  return {
    event_id: `ev-${actor}-${at}`,
    candidate_id: `cand-${at}`,
    req_id: 'REQ-1',
    event_type: EventType.SCREEN_COMPLETED,
    from_stage: null,
    to_stage: null,
    actor_user_id: actor,
    event_at: new Date(at),
    metadata_json: durationMin === undefined ? null : JSON.stringify({ duration_min: durationMin }),
    ...overrides,
  };
}

/** A booked screen Greenhouse marked done, sat by `interviewer` (HM form), in its kit. */
function bookedScreen(interviewer: string, candidate: string, at: string, minutes: number | null, kit = 'Recruiter Screen'): Event {
  return {
    event_id: `bk-${interviewer}-${candidate}-${at}`,
    candidate_id: candidate,
    req_id: 'REQ-1',
    event_type: EventType.SCREEN_COMPLETED,
    from_stage: null,
    to_stage: 'SCREEN',
    actor_user_id: 'coordinator',
    event_at: new Date(at),
    metadata_json: JSON.stringify({
      interview_name: kit,
      interviewer_ids: [interviewer],
      started_at: new Date(at).toISOString(),
      ...(minutes === null ? {} : { duration_min: minutes }),
    }),
  };
}

/** A screen scorecard: the only record of an unbooked screen when no booking could be its. */
function scorecard(interviewer: string, candidate: string, interviewedOn: string, opts: { kit?: string; step?: number; filed?: string } = {}): Event {
  return {
    event_id: `card-${interviewer}-${candidate}-${interviewedOn}`,
    candidate_id: candidate,
    req_id: 'REQ-1',
    event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null,
    to_stage: 'SCREEN',
    actor_user_id: interviewer,
    event_at: new Date(opts.filed ?? interviewedOn),
    metadata_json: JSON.stringify({
      interviewer_id: interviewer,
      interview_name: opts.kit ?? 'Recruiter Screen',
      ...(opts.step === undefined ? {} : { gh_interview_id: opts.step }),
      overall_recommendation: 'yes',
      interviewed_at: interviewedOn,
    }),
  };
}

/** A booked screen never marked done, with a scorecard filed against it: held. */
function heldBooking(interviewer: string, candidate: string, at: string, minutes: number): Event[] {
  const start = new Date(at);
  return [
    {
      event_id: `sched-${candidate}`,
      candidate_id: candidate,
      req_id: 'REQ-1',
      event_type: EventType.INTERVIEW_SCHEDULED,
      from_stage: null,
      to_stage: 'SCREEN',
      actor_user_id: 'coordinator',
      event_at: start,
      metadata_json: JSON.stringify({
        interview_name: 'Recruiter Screen',
        gh_interview_id: 900,
        interviewer_ids: [interviewer],
        started_at: start.toISOString(),
        ended_at: new Date(start.getTime() + minutes * 60000).toISOString(),
        duration_min: minutes,
      }),
    },
    scorecard(interviewer, candidate, at, { step: 900, filed: new Date(start.getTime() + 2 * 3600000).toISOString() }),
  ];
}

const NO_CANDIDATES: Candidate[] = [];

/** The run's interview context over these events, as the metrics Worker builds it, then the observations. */
function observe(events: Event[], weeks = 3, now = NOW, opts: { countScorecardOnly?: boolean; noMedians?: boolean } = {}) {
  const context = interviewContextOf(events, NO_CANDIDATES, now, { countScorecardOnly: opts.countScorecardOnly });
  return observeScreenLoad(
    { sittings: context.classification.sittings, lengthMedians: opts.noMedians ? null : context.lengthMedians },
    weeks,
    now,
  );
}

describe('screenDurationMinutes', () => {
  it('reads a recorded length and refuses to invent one', () => {
    expect(screenDurationMinutes(screen('r', '2026-09-01T10:00:00Z', 32))).toBe(32);
    expect(screenDurationMinutes(screen('r', '2026-09-01T10:00:00Z'))).toBeNull();
    expect(screenDurationMinutes(screen('r', '2026-09-01T10:00:00Z', null))).toBeNull();
    expect(screenDurationMinutes(screen('r', '2026-09-01T10:00:00Z', -5))).toBeNull();
    expect(screenDurationMinutes(screen('r', '2026-09-01T10:00:00Z', undefined, { metadata_json: '{not json' }))).toBeNull();
  });
});

describe('observeScreenLoad', () => {
  it('uses the last N full weeks and excludes the current, incomplete one', () => {
    const obs = observe([
      screen('rec-1', '2026-09-08T10:00:00Z'),   // this week: excluded
      screen('rec-1', '2026-09-03T10:00:00Z'),   // week 3 (most recent full)
      screen('rec-1', '2026-08-26T10:00:00Z'),   // week 2
      screen('rec-1', '2026-08-18T10:00:00Z'),   // week 1 (oldest in window)
      screen('rec-1', '2026-08-10T10:00:00Z'),   // before the window: excluded
    ]);

    expect(obs.windowWeeks).toBe(3);
    // Weeks start on Monday, the boundary the Overview trends use.
    expect(obs.windowEnd.getTime()).toBe(startOfWeek(NOW).getTime());
    expect(obs.windowStart.getTime()).toBe(subWeeks(startOfWeek(NOW), 3).getTime());
    expect(obs.available).toBe(true);
    expect(obs.byRecruiter.get('rec-1')?.weeklyCounts).toEqual([1, 1, 1]);
  });

  it('takes the median across weeks, counting an empty week as zero', () => {
    const obs = observe([
      screen('rec-1', '2026-08-17T10:00:00Z'),
      screen('rec-1', '2026-08-18T10:00:00Z'),
      // nothing in week 2
      screen('rec-1', '2026-09-01T10:00:00Z'),
      screen('rec-1', '2026-09-02T10:00:00Z'),
      screen('rec-1', '2026-09-03T10:00:00Z'),
    ]);
    const r = obs.byRecruiter.get('rec-1')!;
    expect(r.weeklyCounts).toEqual([2, 0, 3]);
    expect(r.screensPerWeek).toBe(2);
  });

  it('measures call length per recruiter and across the org; a screen with no slot is estimated, never a measured length', () => {
    const obs = observe([
      screen('rec-1', '2026-09-01T10:00:00Z', 30),
      screen('rec-1', '2026-09-02T10:00:00Z', 40),
      screen('rec-1', '2026-09-03T10:00:00Z'),
      screen('rec-2', '2026-09-01T10:00:00Z', 20),
    ]);
    const r1 = obs.byRecruiter.get('rec-1')!;
    // Booked slots only in the measured list; the slotless screen is priced
    // at rec-1's own median booked screen length (35) and kept apart.
    expect(r1.durationsMin).toEqual([30, 40]);
    expect(r1.lengthsMin).toEqual([30, 40, 35]);
    expect(r1.medianDurationMin).toBe(35);
    expect([r1.bookedScreens, r1.estimatedScreens, r1.unknownLengthScreens]).toEqual([2, 1, 0]);
    expect([r1.measuredMinutes, r1.estimatedMinutes]).toEqual([70, 35]);
    expect(obs.byRecruiter.get('rec-2')?.medianDurationMin).toBe(20);
    // The org median reads booked slots only.
    expect(obs.orgMedianDurationMin).toBe(30);
    expect(obs.org).toEqual({ bookedSittings: 3, estimatedSittings: 1, unknownLengthSittings: 0, measuredMinutes: 90, estimatedMinutes: 35 });
  });

  it('is unavailable when nobody screened in the window, so the model keeps its assumption', () => {
    const obs = observe([
      screen('rec-1', '2026-07-01T10:00:00Z', 30),
      screen('rec-1', '2026-09-08T10:00:00Z', 30),
    ]);
    expect(obs.available).toBe(false);
    expect(obs.byRecruiter.size).toBe(0);
    expect(obs.orgMedianDurationMin).toBeNull();
  });

  it('counts a screen with a placeholder actor for the org but for nobody\'s load', () => {
    const obs = observe([
      screen('gh-recruiter-unknown', '2026-09-01T10:00:00Z', 45),
      screen('rec-1', '2026-09-02T10:00:00Z', 25),
    ]);
    expect(obs.available).toBe(true);
    expect(obs.orgMedianDurationMin).toBe(35);
    expect(obs.byRecruiter.has('gh-recruiter-unknown')).toBe(false);
    expect(obs.byRecruiter.get('rec-1')?.weeklyCounts).toEqual([0, 0, 1]);
  });

  it('puts a screen on the load of the interviewers who sat it, not the organizer who booked it', () => {
    const sat = (organizer: string, interviewers: string[], at: string) =>
      screen(organizer, at, undefined, { metadata_json: JSON.stringify({ interviewer_ids: interviewers, duration_min: 30 }) });
    const obs = observe([
      sat('coordinator', ['rec-2'], '2026-09-01T10:00:00Z'),
      // Two recruiters on one sitting: each carries the slot.
      sat('coordinator', ['rec-1', 'rec-2'], '2026-09-02T10:00:00Z'),
      // Greenhouse's interviewer form of gh-recruiter-7.
      sat('gh-recruiter-unknown', ['gh-hm-7'], '2026-09-03T10:00:00Z'),
    ]);
    expect(obs.byRecruiter.has('coordinator')).toBe(false);
    expect(obs.byRecruiter.get('rec-2')?.weeklyCounts).toEqual([0, 0, 2]);
    expect(obs.byRecruiter.get('rec-1')?.weeklyCounts).toEqual([0, 0, 1]);
    expect(obs.byRecruiter.get('gh-recruiter-7')?.weeklyCounts).toEqual([0, 0, 1]);
    // The org median reads each sitting once.
    expect(obs.orgMedianDurationMin).toBe(30);
    expect(obs.byRecruiter.get('rec-2')?.screens.map(r => r.reason)).toEqual([
      'Recorded interviewer · 30 min booked slot',
      'Recorded interviewer · 30 min booked slot',
    ]);
  });

  it('puts a screen with no interviewer recorded on its organizer, and says so', () => {
    const obs = observe([screen('rec-1', '2026-09-02T10:00:00Z', 25)]);
    expect(obs.byRecruiter.get('rec-1')?.screens.map(r => r.reason)).toEqual(['Organized, no interviewer recorded · 25 min booked slot']);
  });

  it('reads a screen by the stage it was held at, not the record type', () => {
    const obs = observe([
      // Not interviews, or no stage the calendar can place.
      screen('rec-1', '2026-09-01T10:00:00Z', 30, { event_type: EventType.INTERVIEW_COMPLETED }),
      screen('rec-1', '2026-09-01T11:00:00Z', 30, { event_type: EventType.STAGE_CHANGE, to_stage: 'SCREEN' }),
      // A completion record at an onsite is an onsite.
      screen('rec-1', '2026-09-02T10:00:00Z', 30, { to_stage: 'ONSITE' }),
    ]);
    expect(obs.available).toBe(false);
    const atScreen = observe([screen('rec-1', '2026-09-02T10:00:00Z', 30, { event_type: EventType.INTERVIEW_COMPLETED, to_stage: 'SCREEN' })]);
    expect(atScreen.byRecruiter.get('rec-1')?.weeklyCounts).toEqual([0, 0, 1]);
  });

  it('keeps counting a CSV screen whose stage is a raw ATS name (R6: no regression for non-Greenhouse data)', () => {
    const obs = observe([screen('rec-1', '2026-09-02T10:00:00Z', 30, { to_stage: 'Recruiter Phone Screen' })]);
    expect(obs.byRecruiter.get('rec-1')?.weeklyCounts).toEqual([0, 0, 1]);
  });

  it('prices a CSV screen with no metadata at the default in settings, and says so, never "booked screen lengths"', () => {
    // A CSV/iCIMS row: SCREEN_COMPLETED with no metadata at all, so no slot
    // anywhere in the store and no median to estimate from.
    const rows = ['2026-08-19', '2026-08-26', '2026-09-02'].map(d => screen('rec-1', `${d}T10:00:00Z`, undefined, { to_stage: 'Recruiter Phone Screen' }));
    expect(rows.every(e => e.metadata_json === null)).toBe(true);
    const obs = observe(rows);
    const r = obs.byRecruiter.get('rec-1')!;
    expect(r.weeklyCounts).toEqual([1, 1, 1]);
    expect([r.bookedScreens, r.estimatedScreens, r.unknownLengthScreens]).toEqual([0, 0, 3]);
    const users: User[] = [{ user_id: 'rec-1', name: 'Rec One', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null }];
    const reqs = [{ req_id: 'REQ-1', req_title: 'Engineer', recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', status: RequisitionStatus.Open, opened_at: new Date('2026-07-01'), closed_at: null } as unknown as Requisition];
    const load = analyzeWorkload(reqs, [], users, new Map(), DEFAULT_WORKLOAD_CONFIG, undefined, obs).recruiterSummaries[0].screenLoad!;
    expect(load.screenMinutesSource).toBe('config');
    expect(load.estimatedHoursPerWeek).toBe(load.hoursPerWeek);
    expect(load.unknownLengthPricedAt).toBe(`the default screen length in settings (${DEFAULT_WORKLOAD_CONFIG.buildMinutes.recruiterScreen} min)`);
    const step = load.steps.find(s => s.label === 'Screen hours estimated')!;
    expect(step.sourceDetail).not.toMatch(/booked screen lengths/);
    expect(step.sourceDetail).toContain('priced at the default screen length in settings');
  });
});

describe('observeScreenLoad: screens held without a Greenhouse completion', () => {
  // Booked, marked done: rec-15 books 15-minute screens, rec-30 30 and 45.
  const booked = [
    bookedScreen('gh-hm-15', 'cand-a', '2026-09-01T10:00:00Z', 15),
    bookedScreen('gh-hm-30', 'cand-c', '2026-09-02T10:00:00Z', 30),
    bookedScreen('gh-hm-30', 'cand-d', '2026-09-03T10:00:00Z', 45),
  ];

  it('counts a booked screen never marked done that has a scorecard filed against it (held), at its slot', () => {
    const obs = observe([...booked, ...heldBooking('gh-hm-30', 'cand-h', '2026-09-03T14:00:00Z', 30)]);
    const r = obs.byRecruiter.get('gh-recruiter-30')!;
    expect(r.weeklyCounts).toEqual([0, 0, 3]);
    expect(r.bookedScreens).toBe(3);
    expect(r.screens.find(s => s.candidateId === 'cand-h')?.reason).toBe('Recorded interviewer · Held · not marked complete in Greenhouse · 30 min booked slot');
  });

  it('counts a screen recorded by scorecard only for the card\'s interviewer, estimated at their own median booked screen length', () => {
    const obs = observe([...booked, scorecard('gh-hm-15', 'cand-b', '2026-09-02T12:00:00Z')]);
    const r = obs.byRecruiter.get('gh-recruiter-15')!;
    expect(r.weeklyCounts).toEqual([0, 0, 2]);
    // Their own 15 minutes, not the org's 30.
    expect(r.lengthsMin).toEqual([15, 15]);
    expect(r.medianDurationMin).toBe(15);
    expect([r.bookedScreens, r.estimatedScreens, r.unknownLengthScreens]).toEqual([1, 1, 0]);
    expect([r.measuredMinutes, r.estimatedMinutes]).toEqual([15, 15]);
    expect(r.durationsMin).toEqual([15]);
    expect(r.screens.find(s => s.candidateId === 'cand-b')?.reason)
      .toBe('Recorded interviewer · Recorded by scorecard, not scheduled in Greenhouse · est. 15 min, own median of 1 booked screen');
  });

  it('estimates at the org median booked screen length for someone with no booked screen of their own', () => {
    const obs = observe([...booked, scorecard('gh-hm-99', 'cand-e', '2026-09-02T12:00:00Z')]);
    const r = obs.byRecruiter.get('gh-recruiter-99')!;
    expect(r.lengthsMin).toEqual([30]);
    expect(r.estimatedScreens).toBe(1);
    expect(r.screens[0].reason).toContain('est. 30 min, org median of 3 booked screens');
  });

  it('counts a length as unknown, never 0, when there are no medians to estimate from', () => {
    const obs = observe([...booked, scorecard('gh-hm-99', 'cand-e', '2026-09-02T12:00:00Z')], 3, NOW, { noMedians: true });
    const r = obs.byRecruiter.get('gh-recruiter-99')!;
    expect(r.weeklyCounts).toEqual([0, 0, 1]);
    expect(r.unknownLengthScreens).toBe(1);
    expect(r.lengthsMin).toEqual([]);
    expect(r.medianDurationMin).toBeNull();
    expect(r.estimatedMinutes).toBe(0);
    expect(r.screens[0].reason).toContain('length unknown');
    expect(obs.org.unknownLengthSittings).toBe(1);
  });

  it('drops screens recorded by scorecard only when the switch is off; held bookings still count', () => {
    const events = [
      ...booked,
      scorecard('gh-hm-15', 'cand-b', '2026-09-02T12:00:00Z'),
      ...heldBooking('gh-hm-30', 'cand-h', '2026-09-03T14:00:00Z', 30),
    ];
    const off = observe(events, 3, NOW, { countScorecardOnly: false });
    expect(off.byRecruiter.get('gh-recruiter-15')?.weeklyCounts).toEqual([0, 0, 1]);
    expect(off.byRecruiter.get('gh-recruiter-30')?.weeklyCounts).toEqual([0, 0, 3]);
    const on = observe([...events]);
    expect(on.byRecruiter.get('gh-recruiter-15')?.weeklyCounts).toEqual([0, 0, 2]);
  });

  it('counts a scorecard for a kit nobody ever booked at Greenhouse\'s stage (until an admin maps the step)', () => {
    const obs = observe([...booked, scorecard('gh-hm-99', 'cand-e', '2026-09-02T12:00:00Z', { kit: 'Application Review' })]);
    expect(obs.byRecruiter.has('gh-recruiter-99')).toBe(true);
  });

  it('counts one screen once when two interviewers filed cards for it, crediting each of them', () => {
    const events = [
      ...booked,
      scorecard('gh-hm-15', 'cand-p', '2026-09-02T12:00:00Z', { step: 4242 }),
      scorecard('gh-hm-30', 'cand-p', '2026-09-02T12:00:00Z', { step: 4242 }),
    ];
    const context = interviewContextOf(events, NO_CANDIDATES, NOW);
    const loops = heldScreenLoops(context.classification.sittings, NOW).filter(l => l.first.candidateId === 'cand-p');
    expect(loops).toHaveLength(1);
    expect(loops[0].interviews).toHaveLength(2);
    const obs = observeScreenLoad({ sittings: context.classification.sittings, lengthMedians: context.lengthMedians }, 3, NOW);
    expect(obs.byRecruiter.get('gh-recruiter-15')?.screens.filter(s => s.candidateId === 'cand-p')).toHaveLength(1);
    expect(obs.byRecruiter.get('gh-recruiter-30')?.screens.filter(s => s.candidateId === 'cand-p')).toHaveLength(1);
    // Each sat it, so each carries their own estimate for their own sitting.
    expect(obs.org.estimatedSittings).toBe(2);
  });
});

describe('interviewSittingsForView', () => {
  it('reads the store\'s classification and keeps the view\'s candidates and requisitions only', () => {
    const events = [
      bookedScreen('gh-hm-15', 'cand-a', '2026-09-01T10:00:00Z', 15),
      { ...bookedScreen('gh-hm-30', 'cand-c', '2026-09-02T10:00:00Z', 30), req_id: 'REQ-2' },
      scorecard('gh-hm-15', 'cand-b', '2026-09-02T12:00:00Z'),
    ];
    const store = { events, candidates: [{ candidate_id: 'cand-a' }, { candidate_id: 'cand-b' }, { candidate_id: 'cand-c' }] as Candidate[] };
    const base = { store, config: {}, users: [], asOf: NOW };
    const all = interviewSittingsForView({ ...base, viewCandidates: store.candidates });
    expect(all.sittings.map(s => s.candidateId).sort()).toEqual(['cand-a', 'cand-b', 'cand-c']);
    // The medians are the store's whatever the view.
    expect(all.lengthMedians?.byStage.get('SCREEN')?.n).toBe(2);
    const slice = interviewSittingsForView({ ...base, viewCandidates: [store.candidates[1], store.candidates[2]] });
    expect(slice.sittings.map(s => s.candidateId).sort()).toEqual(['cand-b', 'cand-c']);
    expect(slice.lengthMedians).toBe(all.lengthMedians);
    const oneReq = interviewSittingsForView({ ...base, viewCandidates: store.candidates, reqIds: new Set(['REQ-2']) });
    expect(oneReq.sittings.map(s => s.candidateId)).toEqual(['cand-c']);
  });
});
