/**
 * HM analytics read the interviews held (docs/unbooked-interviews-2026-10-11.md):
 * completed, held (a booking with a card filed against it) and recorded (a
 * card that is the only record) HM screens, onsites and finals, plus the
 * completions the calendar cannot place (R6). A card for a kit never booked
 * is a review step, not an interview, and with the switch off recorded ones
 * drop out.
 *
 * Decision latency (R5) is from the candidate's last interview held. When
 * that one was recorded by scorecard alone it has no time: the candidate is
 * counted as untimed, never measured from an earlier interview. The Recruiter
 * page (time attribution), the Overview and the HM friction page share the
 * rule. This group computes no hours, so no length estimate is read here.
 */
import { calculateHMFrictionMetrics } from '../complexityScoring';
import { buildEventIndex, calculateOverviewMetrics, calculateTimeAttribution } from '../metricsEngine';
import { buildHMFactTables } from '../hmFactTables';
import { buildHMReqRollups, buildHMRollups, calculatePendingActions, hmDecisionNote } from '../hmMetricsEngine';
import { normalizeEventStages } from '../stageNormalization';
import { productivityClassificationOf } from '../recruiterProductivityService';
import { CONFIG, MAPPING, ASOF, USERS, RANGE_NOW, req, cand, evt, moved, sep, aug } from '../__fixtures__/productivityFixtures';
import { EventType, type Event } from '../../types/entities';
import { HMActionType } from '../../types/hmTypes';
import type { DashboardConfig } from '../../types/config';

const openReq = req({ req_id: 'open', recruiter_id: 'rec-1' });

/** An interview record with the metadata the sync writes, kit included. */
function sitting(id: string, candidateId: string, stage: 'SCREEN' | 'HM_SCREEN' | 'ONSITE' | 'FINAL', start: Date, opts: { type?: EventType; kit?: string; step?: number; endedAt?: Date; reqId?: string; toStage?: string } = {}): Event {
  const end = opts.endedAt ?? new Date(start.getTime() + 3_600_000);
  return evt({
    event_id: id,
    candidate_id: candidateId,
    req_id: opts.reqId ?? 'open',
    event_type: opts.type ?? (stage === 'SCREEN' ? EventType.SCREEN_COMPLETED : EventType.INTERVIEW_COMPLETED),
    to_stage: opts.toStage ?? stage,
    // A completion is written at its scheduled end; a booking at its start.
    event_at: opts.type === EventType.INTERVIEW_SCHEDULED ? start : end,
    metadata_json: JSON.stringify({
      started_at: start.toISOString(),
      ended_at: end.toISOString(),
      duration_min: Math.round((end.getTime() - start.getTime()) / 60000),
      interviewer_ids: ['hm-1'],
      ...(opts.kit ? { interview_name: opts.kit } : {}),
      ...(opts.step ? { gh_interview_id: opts.step } : {}),
    }),
  });
}

/** A scorecard as the sync writes it: stage, kit, step, the interview day it names. */
function scorecard(id: string, candidateId: string, stage: string, filed: Date, opts: { kit?: string; step?: number; day?: Date; reqId?: string; by?: string } = {}): Event {
  return evt({
    event_id: id,
    candidate_id: candidateId,
    req_id: opts.reqId ?? 'open',
    event_type: EventType.FEEDBACK_SUBMITTED,
    to_stage: stage,
    event_at: filed,
    metadata_json: JSON.stringify({
      interviewer_id: opts.by ?? 'hm-1',
      overall_recommendation: 'yes',
      ...(opts.kit ? { interview_name: opts.kit } : {}),
      ...(opts.step ? { gh_interview_id: opts.step } : {}),
      ...(opts.day ? { interviewed_at: opts.day.toISOString() } : {}),
    }),
  });
}

const decision = (id: string, candidateId: string, type: EventType, at: Date): Event =>
  evt({ event_id: id, candidate_id: candidateId, req_id: 'open', event_type: type, event_at: at });

// A: an HM screen marked done, then an onsite recorded by scorecard alone
// (its kit is booked for others, so it is an interview), then a rejection.
// B: an onsite booked and carded but never marked done (held), then an offer.
// C: an onsite marked done, then a rejection.
// D: an Application Review card (a kit never booked anywhere): no interview.
// E: a CSV completion at a raw stage name the calendar cannot place (R6).
// F: a recruiter screen only: not the manager's interview.
const events: Event[] = [
  sitting('a-hm', 'A', 'HM_SCREEN', sep(1, 10), { kit: 'HM Screen', step: 100 }),
  scorecard('a-card', 'A', 'ONSITE', sep(3, 15), { kit: 'Onsite Panel', step: 400, day: sep(3, 12) }),
  decision('a-rej', 'A', EventType.REJECTION_SENT, sep(5, 10)),

  sitting('b-held', 'B', 'ONSITE', sep(2, 10), { type: EventType.INTERVIEW_SCHEDULED, kit: 'Onsite Panel', step: 400, endedAt: sep(2, 11) }),
  scorecard('b-card', 'B', 'ONSITE', sep(2, 12), { kit: 'Onsite Panel', step: 400 }),
  decision('b-offer', 'B', EventType.OFFER_EXTENDED, sep(4, 11)),

  sitting('c-done', 'C', 'ONSITE', sep(3, 9), { kit: 'Onsite Panel', step: 400, endedAt: sep(3, 10) }),
  scorecard('c-card', 'C', 'ONSITE', sep(3, 11), { kit: 'Onsite Panel', step: 400 }),
  decision('c-rej', 'C', EventType.REJECTION_SENT, sep(4, 10)),

  scorecard('d-review', 'D', 'HM_SCREEN', sep(2, 9), { kit: 'Application Review', step: 900, day: sep(2, 12) }),

  sitting('e-csv', 'E', 'ONSITE', sep(3, 9), { toStage: 'Panel Interview', endedAt: sep(3, 10) }),
  decision('e-rej', 'E', EventType.REJECTION_SENT, sep(6, 10)),

  sitting('f-screen', 'F', 'SCREEN', sep(2, 9)),
];
const candidates = ['A', 'B', 'C', 'D', 'E', 'F'].map(id => cand({ candidate_id: id, req_id: 'open' }));

const switchOff: DashboardConfig = { ...CONFIG, countScorecardOnlyInterviews: false };
const frictionOf = (config: DashboardConfig, rows: Event[] = events) =>
  calculateHMFrictionMetrics([openReq], rows, USERS, RANGE_NOW, config, candidates, { asOf: ASOF }).find(f => f.hmId === 'hm-1')!;

describe('HM friction: loops and decision waits read the interviews held', () => {
  it('counts completed, held, recorded and unplaced interviews as loops, an Application Review card (a kit never booked) included until an admin maps the step; never recruiter screens', () => {
    expect(frictionOf(CONFIG).loopCount).toBe(5); // A, B, C, D (Application Review), E
  });

  it('measures a held booking from its slot end and leaves a recorded last interview untimed', () => {
    const f = frictionOf(CONFIG);
    // B 48 h from the slot end (Sep 2 11:00), C 24 h, E 72 h. A is not measured from its Sep 1 HM screen.
    expect(f.evidence.decisionWaits.map(w => [w.candidateId, w.hours]).sort()).toEqual([['B', 48], ['C', 24], ['E', 72]]);
    expect(f.decisionSampleSize).toBe(3);
    expect(f.decisionLatencyMedian).toBe(48);
    expect(f.decisionUntimedCount).toBe(1);
    expect(f.evidence.untimedDecisions?.map(u => u.candidateId)).toEqual(['A']);
    // Unknown is not open: A is in neither list.
    expect(f.evidence.openDecisions.map(w => w.candidateId)).not.toContain('A');
  });

  it('with the switch off, drops recorded interviews: A is measured from the HM screen it really had', () => {
    const f = frictionOf(switchOff);
    expect(f.loopCount).toBe(4);
    expect(f.decisionUntimedCount).toBe(0);
    const a = f.evidence.decisionWaits.find(w => w.candidateId === 'A');
    expect(a?.startedAt).toEqual(sep(1, 11)); // the completion's scheduled end
  });

  it('counts a recorded interview whose kit was never booked (Application Review) at its stage, until an admin maps the step', () => {
    const onlyReview = events.filter(e => e.candidate_id === 'D');
    expect(frictionOf(CONFIG, onlyReview).loopCount).toBe(1);
  });

  it('a card typed in by someone off the panel is the onsite\'s write-up, so the wait is measured', () => {
    // The calendar's held rule (couldAnswer) gives no booking a card whose
    // interviewer was not on its panel, and records an interview of its own.
    // Its step and time fit the completed onsite but for the panel, so the HM
    // analytics read it as that onsite's write-up (shadowRecordedOf), never
    // as a second, untimed interview.
    const rows = [
      sitting('t-done', 'T', 'ONSITE', sep(3, 9), { kit: 'Onsite Panel', step: 400, endedAt: sep(3, 10) }),
      scorecard('t-typed', 'T', 'ONSITE', sep(3, 12), { kit: 'Onsite Panel', step: 400, by: 'coordinator' }),
      decision('t-rej', 'T', EventType.REJECTION_SENT, sep(4, 10)),
    ];
    const t = cand({ candidate_id: 'T', req_id: 'open', current_stage: 'ONSITE' });
    const f = calculateHMFrictionMetrics([openReq], rows, USERS, RANGE_NOW, CONFIG, [t], { asOf: ASOF }).find(x => x.hmId === 'hm-1')!;
    expect(f.decisionSampleSize).toBe(1);
    expect(f.decisionLatencyMedian).toBe(24);
    expect(f.decisionUntimedCount).toBe(0);
    const fact = buildHMFactTables([openReq], [t], rows, USERS, MAPPING, ASOF).candidateFacts[0];
    expect(fact.stageInterviewAt).toEqual(sep(3, 10));
    expect(fact.stageFeedbackAt).toEqual(sep(3, 12));
  });

  it('reads the classification it is given instead of classifying again', () => {
    const classification = productivityClassificationOf(events, candidates, ASOF, { countScorecardOnly: true });
    const given = calculateHMFrictionMetrics([openReq], events, USERS, RANGE_NOW, CONFIG, candidates, { classification }).find(f => f.hmId === 'hm-1')!;
    expect(given.loopCount).toBe(5);
    expect(given.decisionUntimedCount).toBe(1);
  });
});

describe('one decision-wait rule on the Recruiter page, the Overview and the HM page', () => {
  it('time attribution: median of the timed waits, recorded last interview counted apart', () => {
    const t = calculateTimeAttribution(events, candidates, [openReq], 'rec-1', RANGE_NOW, CONFIG, buildEventIndex(events));
    expect(t.hmControlledTime.decisionLatency).toBe(48);
    expect(t.hmControlledTime.decisionUntimed).toBe(1);
  });

  it('overview: the same waits and the same untimed candidate', () => {
    const overview = calculateOverviewMetrics(
      [openReq], candidates, events, normalizeEventStages(events, MAPPING), USERS, RANGE_NOW, CONFIG,
      new Map(), new Map(), undefined, { skipRecruiterSummaries: true },
    );
    expect(overview.medianHMDecisionLatency).toBe(48);
    expect(overview.hmDecisionWaits?.map(w => w.candidateId).sort()).toEqual(['B', 'C', 'E']);
    expect(overview.hmDecisionUntimed?.map(u => u.candidateId)).toEqual(['A']);
  });

  it('takes the earliest decision after the interview, whatever the load order', () => {
    const late = decision('c-rej-late', 'C', EventType.REJECTION_SENT, sep(8, 10));
    const reordered = [late, ...events];
    const t = calculateTimeAttribution(reordered, candidates, [openReq], 'rec-1', RANGE_NOW, CONFIG, buildEventIndex(reordered));
    expect(t.hmControlledTime.decisionLatency).toBe(48); // C still 24 h, not 192 h
  });
});

describe('HM fact tables and the action queue read the interviews held', () => {
  // G is in HM_SCREEN since Sep 1 (8 days at the clock, past the 3-day review rule).
  const entered = moved('g-move', 'G', 'open', 'HM_SCREEN', sep(1, 9));
  const g = cand({ candidate_id: 'G', req_id: 'open', current_stage: 'HM_SCREEN' });
  // An HM screen recorded by scorecard (its kit is booked elsewhere), and a resume review.
  const bookedElsewhere = sitting('x-hm', 'X', 'HM_SCREEN', aug(20, 10), { kit: 'HM Screen', step: 100 });
  const recordedScreen = scorecard('g-card', 'G', 'HM_SCREEN', sep(2, 15), { kit: 'HM Screen', step: 100, day: sep(2, 12) });
  const resumeReview = scorecard('g-review', 'G', 'HM_SCREEN', sep(2, 15), { kit: 'Application Review', step: 900, day: sep(2, 12) });

  const actionFor = (rows: Event[], config: DashboardConfig = CONFIG) => {
    const tables = buildHMFactTables([openReq], [g], rows, USERS, MAPPING, ASOF, rows, rows, {
      rules: { countScorecardOnly: config.countScorecardOnlyInterviews ?? true },
    });
    const action = calculatePendingActions(tables, USERS).find(a => a.candidateId === 'G');
    return { action: action?.actionType, fact: tables.candidateFacts[0] };
  };

  it('a screen recorded by scorecard turns the review into a decision on the person they met', () => {
    const { action, fact } = actionFor([entered, bookedElsewhere, recordedScreen]);
    expect(action).toBe(HMActionType.DECISION_DUE);
    expect(fact.stageInterviewAt).toEqual(sep(2, 12));
    expect(hmDecisionNote(fact)).toMatch(/^Scorecard in /);
  });

  it('a resume review card (a kit never booked) counts as an HM screen held until an admin ignores the step', () => {
    const { action, fact } = actionFor([entered, bookedElsewhere, resumeReview]);
    expect(action).toBe(HMActionType.DECISION_DUE);
    expect(fact.stageInterviewAt).toEqual(sep(2, 12));
    expect(hmDecisionNote(fact)).toMatch(/^Scorecard in /);
  });

  it('a booking held but never marked done answers the stage with its own card, dated by its slot end', () => {
    const heldScreen = sitting('g-held', 'G', 'HM_SCREEN', sep(2, 10), { type: EventType.INTERVIEW_SCHEDULED, kit: 'HM Screen', step: 100, endedAt: sep(2, 10, 30) });
    const heldCard = scorecard('g-held-card', 'G', 'HM_SCREEN', sep(2, 11), { kit: 'HM Screen', step: 100 });
    const { action, fact } = actionFor([entered, heldScreen, heldCard]);
    expect(fact.stageInterviewAt).toEqual(sep(2, 10, 30));
    expect(fact.stageFeedbackAt).toEqual(sep(2, 11));
    expect(fact.stageFeedbackDecision).toBe('yes');
    expect(action).toBe(HMActionType.DECISION_DUE);
    // Without the card the booking was not held (it lapsed): nothing in the stage.
    expect(actionFor([entered, heldScreen]).fact.stageInterviewAt).toBeNull();
  });

  it('with the switch off, a card alone does not flip the review', () => {
    const { action } = actionFor([entered, bookedElsewhere, recordedScreen], switchOff);
    expect(action).toBe(HMActionType.REVIEW_DUE);
  });

  it('an interview held but never marked done is movement on the req', () => {
    const quietReq = req({ req_id: 'quiet', recruiter_id: 'rec-1' });
    const h = cand({ candidate_id: 'H', req_id: 'quiet', current_stage: 'ONSITE' });
    const rows = [
      moved('h-move', 'H', 'quiet', 'ONSITE', aug(20, 9)),
      sitting('y-onsite', 'Y', 'ONSITE', aug(10, 10), { kit: 'Onsite Panel', step: 400, reqId: 'quiet' }),
      scorecard('h-card', 'H', 'ONSITE', sep(7, 15), { kit: 'Onsite Panel', step: 401, day: sep(7, 12), reqId: 'quiet' }),
    ];
    const rollupOf = (config: DashboardConfig) => {
      const tables = buildHMFactTables([quietReq], [h], rows, USERS, MAPPING, ASOF, rows, rows, {
        rules: { countScorecardOnly: config.countScorecardOnlyInterviews ?? true },
      });
      return buildHMReqRollups(tables, USERS).find(r => r.reqId === 'quiet')!;
    };
    expect(rollupOf(CONFIG).daysSinceLastMovement).toBe(2); // Sep 7, not Aug 20
    expect(rollupOf(switchOff).daysSinceLastMovement).toBe(20);
  });
});

describe('review round: a second card on a held interview, waits around a recorded one, CSV screens, movement, zones', () => {
  const frictionFor = (rows: Event[], people: string[], config: DashboardConfig = CONFIG) =>
    calculateHMFrictionMetrics([openReq], rows, USERS, RANGE_NOW, config, people.map(id => cand({ candidate_id: id, req_id: 'open' })), { asOf: ASOF })
      .find(f => f.hmId === 'hm-1')!;
  const overviewFor = (rows: Event[], people: string[], config: DashboardConfig = CONFIG) => calculateOverviewMetrics(
    [openReq], people.map(id => cand({ candidate_id: id, req_id: 'open' })), rows, normalizeEventStages(rows, MAPPING), USERS, RANGE_NOW, config,
    new Map(), new Map(), undefined, { skipRecruiterSummaries: true },
  );
  const attributionFor = (rows: Event[], people: string[], config: DashboardConfig = CONFIG) =>
    calculateTimeAttribution(rows, people.map(id => cand({ candidate_id: id, req_id: 'open' })), [openReq], 'rec-1', RANGE_NOW, config, buildEventIndex(rows)).hmControlledTime;
  afterEach(() => { jest.useRealTimers(); });

  it('S3: a late card from someone off the panel, filed after the rejection, leaves the wait measured', () => {
    const rows = [
      sitting('s3-onsite', 'S', 'ONSITE', sep(1, 10), { kit: 'Onsite Panel', step: 400 }),
      decision('s3-rej', 'S', EventType.REJECTION_SENT, sep(2, 10)),
      scorecard('s3-late', 'S', 'ONSITE', sep(4, 10), { by: 'hm-9' }),
    ];
    const f = frictionFor(rows, ['S']);
    expect(f.decisionSampleSize).toBe(1);
    expect(f.decisionLatencyMedian).toBe(23);
    expect(f.decisionUntimedCount).toBe(0);
  });

  it('S4: a second card on the onsite naming its day is that onsite\'s write-up, on every page', () => {
    const rows = [
      sitting('s4-onsite', 'S', 'ONSITE', sep(1, 10), { kit: 'Onsite Panel', step: 400 }),
      scorecard('s4-c1', 'S', 'ONSITE', sep(1, 12), { kit: 'Onsite Panel', step: 400 }),
      scorecard('s4-c2', 'S', 'ONSITE', sep(1, 15), { kit: 'Onsite Panel', step: 400, by: 'hm-2', day: sep(1, 12) }),
      decision('s4-rej', 'S', EventType.REJECTION_SENT, sep(3, 10)),
    ];
    const f = frictionFor(rows, ['S']);
    expect([f.decisionSampleSize, f.decisionLatencyMedian, f.decisionUntimedCount]).toEqual([1, 47, 0]);
    expect(attributionFor(rows, ['S'])).toMatchObject({ decisionLatency: 47, decisionUntimed: 0 });
    expect(overviewFor(rows, ['S']).medianHMDecisionLatency).toBe(47);
  });

  it('F6: a card from someone off the panel after the panelist\'s card changes neither the waits nor the stage row', () => {
    const rows = [
      sitting('f6-final', 'S', 'FINAL', sep(1, 10), { kit: 'Final', step: 202 }),
      scorecard('f6-c1', 'S', 'FINAL', sep(1, 12), { kit: 'Final', step: 202 }),
      scorecard('f6-c2', 'S', 'FINAL', sep(1, 13), { kit: 'Final', step: 202, by: 'hm-2' }),
      decision('f6-offer', 'S', EventType.OFFER_EXTENDED, sep(3, 11)),
    ];
    const f = frictionFor(rows, ['S']);
    expect([f.decisionSampleSize, f.decisionLatencyMedian, f.decisionUntimedCount]).toEqual([1, 48, 0]);
    expect(attributionFor(rows, ['S'])).toMatchObject({ decisionLatency: 48, decisionUntimed: 0 });
    const s = cand({ candidate_id: 'S', req_id: 'open', current_stage: 'FINAL' });
    const fact = buildHMFactTables([openReq], [s], rows, USERS, MAPPING, ASOF).candidateFacts[0];
    expect(fact.stageInterviewAt).toEqual(sep(1, 11));
    expect(fact.stageFeedbackAt).toEqual(sep(1, 12));
  });

  it('S2: a candidate whose last interview was recorded and who has heard nothing is still waiting', () => {
    // An open wait runs to the clock: count it on the fixtures' day.
    jest.useFakeTimers('modern');
    jest.setSystemTime(ASOF);
    const rows = [
      // Final Chat is booked for someone on another req, so it is an interview kit.
      sitting('z-final', 'Z', 'FINAL', aug(20, 10), { kit: 'Final Chat', step: 500, reqId: 'elsewhere' }),
      sitting('x-onsite', 'X', 'ONSITE', sep(1, 10), { kit: 'Onsite Panel', step: 400 }),
      scorecard('x-final', 'X', 'FINAL', sep(5, 15), { kit: 'Final Chat', step: 501, day: sep(5, 12) }),
      sitting('y-onsite', 'Y', 'ONSITE', sep(2, 10), { kit: 'Onsite Panel', step: 400 }),
    ];
    const f = frictionFor(rows, ['X', 'Y']);
    expect(f.openDecisions.count).toBe(2);
    const x = f.evidence.openDecisions.find(w => w.candidateId === 'X');
    expect(x?.untimed).toBe(true);
    const y = f.evidence.openDecisions.find(w => w.candidateId === 'Y')!;
    // The median and longest wait are the timed one's alone: Sep 2 to Sep 9, 7 calendar days.
    expect(y.startedAt).toEqual(sep(2, 11));
    expect(f.openDecisions.medianWaitDays).toBe(7);
    expect(f.openDecisions.maxWaitDays).toBe(7);
    // Undecided is not "decided, wait unknown".
    expect(f.decisionUntimedCount).toBe(0);
    expect(f.evidence.untimedDecisions).toEqual([]);
    expect(overviewFor(rows, ['X', 'Y']).hmDecisionUntimed).toEqual([]);
    expect(attributionFor(rows, ['X', 'Y']).decisionUntimed).toBe(0);
  });

  it('S1: a CSV screen whose raw stage maps to HM screen still answers the HM screen stage', () => {
    const mapping = { ...MAPPING, mappings: [...MAPPING.mappings, { atsStage: 'Manager Chat', canonicalStage: 'HM_SCREEN' as never }] };
    const g = cand({ candidate_id: 'G', req_id: 'open', current_stage: 'Manager Chat' });
    const rows = [
      moved('g-chat', 'G', 'open', 'Manager Chat', sep(1, 9)),
      sitting('g-csv', 'G', 'SCREEN', sep(2, 9), { toStage: 'Manager Chat' }),
    ];
    const tables = buildHMFactTables([openReq], [g], rows, USERS, mapping, ASOF);
    const fact = tables.candidateFacts[0];
    expect(fact.stageInterviewAt).toEqual(sep(2, 10));
    expect(hmDecisionNote(fact)).not.toBe('No interview recorded in this stage');
    expect(calculatePendingActions(tables, USERS).find(a => a.candidateId === 'G')?.actionType).not.toBe(HMActionType.REVIEW_DUE);
  });

  it('S5: the req row and its hiring manager read the same movement', () => {
    const h = cand({ candidate_id: 'H', req_id: 'open', current_stage: 'HM_SCREEN' });
    const rows = [
      moved('h-move', 'H', 'open', 'HM_SCREEN', aug(10, 9)),
      sitting('x-hm', 'X5', 'HM_SCREEN', aug(5, 10), { kit: 'HM Screen', step: 100, reqId: 'other' }),
      scorecard('h-card', 'H', 'HM_SCREEN', sep(5, 15), { kit: 'HM Screen', step: 101, day: sep(5, 12) }),
    ];
    const tables = buildHMFactTables([openReq], [h], rows, USERS, MAPPING, ASOF, rows, rows);
    const reqRollups = buildHMReqRollups(tables, USERS);
    expect(reqRollups.find(r => r.reqId === 'open')!.daysSinceLastMovement).toBe(4);
    const hm = buildHMRollups(tables, USERS, reqRollups).find(r => r.hmUserId === 'hm-1')!;
    expect(hm.latencyMetrics.medianDaysSinceMovement).toBe(4);
  });

  it('F8: the day a card names ends at midnight in the org\'s zone, not the viewer\'s', () => {
    // Jest cannot change the process zone, so the org sits at the far west
    // (UTC-11, no daylight saving): any viewer zone east of it, the test
    // runner's included, ends Sep 1 hours before the org does.
    const pagoPago: DashboardConfig = { ...CONFIG, timezone: 'Pacific/Pago_Pago' };
    const rows = [
      // An HM screen 22:30-23:30 on Sep 1, org time.
      sitting('z-hm', 'Z', 'HM_SCREEN', new Date('2026-09-02T09:30:00Z'), { kit: 'HM Screen', step: 100 }),
      // An unbooked onsite naming Sep 1 (Greenhouse's noon, org time), filed the next day: it may have run after the screen.
      scorecard('z-onsite', 'Z', 'ONSITE', new Date('2026-09-03T01:00:00Z'), { day: new Date('2026-09-01T23:00:00Z'), by: 'hm-2' }),
      decision('z-offer', 'Z', EventType.OFFER_EXTENDED, new Date('2026-09-06T00:00:00Z')),
    ];
    const f = frictionFor(rows, ['Z'], pagoPago);
    expect([f.decisionSampleSize, f.decisionUntimedCount]).toEqual([0, 1]);
  });
});
