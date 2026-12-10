/**
 * The metrics Worker digests the interviews held (hmInterviewDigestOf) and
 * posts them, cut to the candidates' current stages, with its Command Center
 * data; the Hiring Managers tab's fact tables read that digest instead of
 * classifying the store on the main thread. The tables built from the digest
 * (after a JSON round trip) must be the tables built from the classification:
 * completed, held and recorded sittings, a held interview's second card, a
 * review-step card, CSV completions at raw stage names, and a date range.
 */
import { buildHMFactTables, hmInterviewDigestForCandidates, hmInterviewDigestOf } from '../hmFactTables';
import { buildHMReqRollups, calculateHMLatencyMetrics, calculatePendingActions } from '../hmMetricsEngine';
import { hmInterviewSourceOf, sittingRulesOf } from '../hmHeldInterviews';
import { CONFIG, MAPPING, ASOF, USERS, req, cand, evt, moved, sep, aug } from '../__fixtures__/productivityFixtures';
import { EventType, type Candidate, type Event } from '../../types/entities';
import type { InterviewStepMap } from '../../types/config';
import type { HMFactTables } from '../../types/hmTypes';

const openReq = req({ req_id: 'open', recruiter_id: 'rec-1' });
const otherReq = req({ req_id: 'other', recruiter_id: 'rec-1' });

function sitting(id: string, candidateId: string, stage: 'SCREEN' | 'HM_SCREEN' | 'ONSITE' | 'FINAL', start: Date, opts: { type?: EventType; kit?: string; step?: number; endedAt?: Date; reqId?: string; toStage?: string } = {}): Event {
  const end = opts.endedAt ?? new Date(start.getTime() + 3_600_000);
  return evt({
    event_id: id,
    candidate_id: candidateId,
    req_id: opts.reqId ?? 'open',
    event_type: opts.type ?? (stage === 'SCREEN' ? EventType.SCREEN_COMPLETED : EventType.INTERVIEW_COMPLETED),
    to_stage: opts.toStage ?? stage,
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

const mapping = {
  ...MAPPING,
  mappings: [...MAPPING.mappings, { atsStage: 'Manager Chat', canonicalStage: 'HM_SCREEN' as never }, { atsStage: 'Panel Interview', canonicalStage: 'ONSITE' as never }],
};

// A: an onsite recorded by scorecard alone (the kit is booked for others).
// B: an onsite booked and carded but never marked done (held).
// C: an onsite marked done and carded.
// D: an Application Review card (a kit never booked): no interview.
// E: a CSV completion at a raw stage name the calendar cannot place.
// G: a CSV screen whose raw stage maps to HM screen.
// S: an onsite with a second card from someone off its panel (its write-up).
// W: an HM screen held, then an onsite still owed (another stage's interview).
const events: Event[] = [
  sitting('o-onsite', 'O', 'ONSITE', aug(20, 10), { kit: 'Onsite Panel', step: 400, reqId: 'other' }),
  moved('a-move', 'A', 'open', 'ONSITE', sep(2, 9)),
  scorecard('a-card', 'A', 'ONSITE', sep(3, 15), { kit: 'Onsite Panel', step: 401, day: sep(3, 12) }),
  moved('b-move', 'B', 'open', 'ONSITE', sep(1, 9)),
  sitting('b-held', 'B', 'ONSITE', sep(2, 10), { type: EventType.INTERVIEW_SCHEDULED, kit: 'Onsite Panel', step: 400, endedAt: sep(2, 11) }),
  scorecard('b-card', 'B', 'ONSITE', sep(2, 12), { kit: 'Onsite Panel', step: 400 }),
  moved('c-move', 'C', 'open', 'ONSITE', sep(1, 9)),
  sitting('c-done', 'C', 'ONSITE', sep(3, 9), { kit: 'Onsite Panel', step: 400, endedAt: sep(3, 10) }),
  scorecard('c-card', 'C', 'ONSITE', sep(3, 11), { kit: 'Onsite Panel', step: 400 }),
  moved('d-move', 'D', 'open', 'HM_SCREEN', sep(1, 9)),
  scorecard('d-review', 'D', 'HM_SCREEN', sep(2, 9), { kit: 'Application Review', step: 900, day: sep(2, 12) }),
  moved('e-move', 'E', 'open', 'Panel Interview', sep(1, 9)),
  sitting('e-csv', 'E', 'ONSITE', sep(3, 9), { toStage: 'Panel Interview', endedAt: sep(3, 10) }),
  moved('g-chat', 'G', 'open', 'Manager Chat', sep(1, 9)),
  sitting('g-csv', 'G', 'SCREEN', sep(2, 9), { toStage: 'Manager Chat' }),
  moved('s-move', 'S', 'open', 'ONSITE', sep(1, 9)),
  sitting('s-onsite', 'S', 'ONSITE', sep(1, 10), { kit: 'Onsite Panel', step: 400 }),
  scorecard('s-c1', 'S', 'ONSITE', sep(1, 12), { kit: 'Onsite Panel', step: 400 }),
  scorecard('s-c2', 'S', 'ONSITE', sep(1, 15), { kit: 'Onsite Panel', step: 400, by: 'hm-2', day: sep(1, 12) }),
  sitting('w-hm', 'W', 'HM_SCREEN', aug(25, 10), { kit: 'HM Screen', step: 100 }),
  moved('w-move', 'W', 'open', 'ONSITE', sep(4, 9)),
  sitting('w-onsite', 'W', 'ONSITE', sep(5, 10), { kit: 'Onsite Panel', step: 400 }),
];
const candidates: Candidate[] = [
  cand({ candidate_id: 'O', req_id: 'other', current_stage: 'ONSITE' }),
  cand({ candidate_id: 'A', req_id: 'open', current_stage: 'ONSITE' }),
  cand({ candidate_id: 'B', req_id: 'open', current_stage: 'ONSITE' }),
  cand({ candidate_id: 'C', req_id: 'open', current_stage: 'ONSITE' }),
  cand({ candidate_id: 'D', req_id: 'open', current_stage: 'HM_SCREEN' }),
  cand({ candidate_id: 'E', req_id: 'open', current_stage: 'Panel Interview' }),
  cand({ candidate_id: 'G', req_id: 'open', current_stage: 'Manager Chat' }),
  cand({ candidate_id: 'S', req_id: 'open', current_stage: 'ONSITE' }),
  cand({ candidate_id: 'W', req_id: 'open', current_stage: 'ONSITE' }),
];

/** What the tab reads off its tables. */
const read = (tables: HMFactTables) => ({
  candidates: tables.candidateFacts.map(f => [f.candidate_id, f.decisionBucket, f.stageInterviewAt?.getTime() ?? null, f.stageFeedbackAt?.getTime() ?? null, f.stageFeedbackDecision, f.stageAgeDays]),
  held: [...(tables.heldInterviewAtByReq ?? new Map())].map(([reqId, at]) => [reqId, at.getTime()]),
  actions: calculatePendingActions(tables, USERS).map(a => [a.candidateId, a.actionType]),
  rollups: buildHMReqRollups(tables, USERS),
});

describe('the Worker\'s HM interview digest', () => {
  for (const countScorecardOnlyInterviews of [true, false]) {
    it(`builds the same tables as the classification (scorecard-only ${countScorecardOnlyInterviews ? 'on' : 'off'}), across a JSON round trip`, () => {
      const rules = sittingRulesOf({ ...CONFIG, countScorecardOnlyInterviews });
      // The Worker: its own copy of the rows, classified once, digested and cut.
      const workerEvents = events.map(e => ({ ...e }));
      const digest = JSON.parse(JSON.stringify(hmInterviewDigestForCandidates(
        hmInterviewDigestOf(hmInterviewSourceOf(null, workerEvents, candidates, ASOF, rules)), candidates, mapping)));
      // The tab: the whole store, a filtered view (one req), a date range.
      for (const view of [
        { reqs: [openReq, otherReq], cands: candidates, rows: events },
        { reqs: [openReq], cands: candidates.filter(c => c.req_id === 'open'), rows: events.filter(e => e.req_id === 'open') },
        { reqs: [openReq], cands: candidates.filter(c => c.req_id === 'open'), rows: events.filter(e => e.req_id === 'open' && e.event_at >= sep(3, 0)) },
      ]) {
        const scoped = events.filter(e => view.reqs.some(r => r.req_id === e.req_id));
        const own = buildHMFactTables(view.reqs, view.cands, view.rows, USERS, mapping, ASOF, scoped, events, { candidates, rules });
        const fromWorker = buildHMFactTables(view.reqs, view.cands, view.rows, USERS, mapping, ASOF, scoped, events, { digest });
        expect(read(fromWorker)).toEqual(read(own));
      }
    });
  }

  it('reads every kind of interview held at the candidate\'s stage', () => {
    const rules = sittingRulesOf(CONFIG);
    const digest = hmInterviewDigestForCandidates(hmInterviewDigestOf(hmInterviewSourceOf(null, events, candidates, ASOF, rules)), candidates, mapping);
    const tables = buildHMFactTables([openReq, otherReq], candidates, events, USERS, mapping, ASOF, events, events, { digest });
    const at = (id: string) => tables.candidateFacts.find(f => f.candidate_id === id)!.stageInterviewAt?.getTime() ?? null;
    expect(at('A')).not.toBeNull();       // recorded by scorecard
    expect(at('B')).toBe(sep(2, 11).getTime()); // held: the slot's end
    expect(at('C')).toBe(sep(3, 10).getTime()); // completed
    expect(at('D')).toBe(sep(2, 12).getTime()); // an Application Review card (a kit never booked) counts at its stage until an admin maps the step
    expect(at('E')).toBe(sep(3, 10).getTime()); // CSV completion at its raw stage
    expect(at('G')).toBe(sep(2, 10).getTime()); // CSV screen mapped to HM screen
    expect(at('S')).toBe(sep(1, 11).getTime()); // the second card is the onsite's write-up
    // The cut keeps only interviews at a candidate's current stage: W's HM
    // screen is not there, but the HM interviews held are, for movement.
    expect(digest.stageInterviews.some(i => i.candidateId === 'W' && i.calendarStage === 'HM_SCREEN')).toBe(false);
    expect(digest.hmHeld.some(h => h.eventId === 'w-hm')).toBe(true);
  });
});

describe('a step the admin ignored (a lunch, a tour) on the hiring manager reads', () => {
  const ignoring = (kit: string) => ({ [kit]: { milestone: 'ignore' as const, decidedAt: ASOF.toISOString() } });
  // L: a technical interview with no card of its own, and a lunch booked
  // and carded by the same interviewer: the lunch's card fits the interview.
  // M: an onsite answered by its own card, and a lunch with no card at all.
  const stepEvents: Event[] = [
    moved('l-move', 'L', 'open', 'ONSITE', sep(1, 9)),
    sitting('l-real', 'L', 'ONSITE', sep(2, 10), { kit: 'Technical' }),
    sitting('l-lunch', 'L', 'ONSITE', sep(2, 12), { type: EventType.INTERVIEW_SCHEDULED, kit: 'Candidate Lunch', endedAt: sep(2, 13) }),
    scorecard('l-lunch-card', 'L', 'ONSITE', sep(2, 14), { kit: 'Candidate Lunch' }),
    moved('m-move', 'M', 'open', 'ONSITE', sep(1, 9)),
    sitting('m-real', 'M', 'ONSITE', sep(3, 10), { kit: 'Onsite Panel', step: 500 }),
    scorecard('m-card', 'M', 'ONSITE', sep(3, 12), { kit: 'Onsite Panel', step: 500 }),
    sitting('m-lunch', 'M', 'ONSITE', sep(3, 12), { kit: 'Candidate Lunch', step: 600 }),
  ];
  const stepCandidates = [cand({ candidate_id: 'L', req_id: 'open', current_stage: 'ONSITE' }), cand({ candidate_id: 'M', req_id: 'open', current_stage: 'ONSITE' })];
  const build = (interviewSteps?: InterviewStepMap) =>
    buildHMFactTables([openReq], stepCandidates, stepEvents, USERS, mapping, ASOF, stepEvents, stepEvents, { candidates: stepCandidates, rules: sittingRulesOf({ ...CONFIG, interviewSteps }) });
  const feedbackDue = (tables: HMFactTables) => calculatePendingActions(tables, USERS).filter(a => a.actionType === 'FEEDBACK_DUE').map(a => a.sourceEventId).sort();
  const openItems = (tables: HMFactTables) => calculateHMLatencyMetrics('hm-1', tables, USERS).feedbackLatency.openItems;
  const fact = (tables: HMFactTables, id: string) => tables.candidateFacts.find(f => f.candidate_id === id)!;

  it('owes no scorecard for the ignored step, and its card answers no interview', () => {
    const before = build();
    expect(feedbackDue(before)).toEqual(['m-lunch']);
    const tables = build(ignoring('candidate lunch'));
    // The lunch is owed nothing; the technical interview is owed its own card.
    expect(feedbackDue(tables)).toEqual(['l-real']);
    expect(openItems(tables)).toBe(1);
    expect(fact(tables, 'L').stageFeedbackAt).toBeNull();
    expect(fact(tables, 'L').decisionBucket).toBe('HM_FEEDBACK');
    expect(fact(tables, 'M').stageFeedbackAt?.getTime()).toBe(sep(3, 12).getTime());
    // Stage entry and movement still read the ignored records.
    expect(tables.eventFacts.map(f => f.event_id)).toEqual(stepEvents.map(e => e.event_id));
    expect(tables.eventFacts.filter(f => f.ignoredStep).map(f => f.event_id).sort()).toEqual(['l-lunch', 'l-lunch-card', 'm-lunch']);
  });

  it('reads a hosted step (no scorecard expected) as an ignored one', () => {
    const hosted: InterviewStepMap = { 'candidate lunch': { milestone: 'ONSITE', scorecard: false, decidedAt: ASOF.toISOString() } };
    const tables = build(hosted);
    expect(feedbackDue(tables)).toEqual(['l-real']);
    expect(openItems(tables)).toBe(1);
    expect(fact(tables, 'L').stageFeedbackAt).toBeNull();
    expect(fact(tables, 'M').stageFeedbackAt?.getTime()).toBe(sep(3, 12).getTime());
    expect(tables.eventFacts.filter(f => f.ignoredStep).map(f => f.event_id).sort()).toEqual(['l-lunch', 'l-lunch-card', 'm-lunch']);
    expect(read(tables)).toEqual(read(build(ignoring('candidate lunch'))));
    // Without the flag, the same answer is an interview again: its scorecard is owed.
    expect(feedbackDue(build({ 'candidate lunch': { milestone: 'ONSITE', decidedAt: ASOF.toISOString() } }))).toEqual(['m-lunch']);
  });

  it('keeps a step the mapping does not name', () => {
    expect(read(build(ignoring('candidate walk-out')))).toEqual(read(build()));
    expect(feedbackDue(build(ignoring('candidate walk-out')))).toEqual(['m-lunch']);
  });

  it('reads exactly as before with no mapping or an empty one', () => {
    const before = build();
    expect(before.eventFacts.some(f => 'ignoredStep' in f)).toBe(false);
    const empty = buildHMFactTables([openReq], stepCandidates, stepEvents, USERS, mapping, ASOF, stepEvents, stepEvents, { candidates: stepCandidates, rules: { ...sittingRulesOf(CONFIG), interviewSteps: {} } });
    expect(empty.eventFacts.some(f => 'ignoredStep' in f)).toBe(false);
    expect(read(empty)).toEqual(read(before));
    expect(openItems(empty)).toBe(openItems(before));
  });

  it('reads the same from the Worker\'s digest when the mapping crosses beside it', () => {
    const interviewSteps = ignoring('candidate lunch');
    const rules = sittingRulesOf({ ...CONFIG, interviewSteps });
    const digest = JSON.parse(JSON.stringify(hmInterviewDigestForCandidates(
      hmInterviewDigestOf(hmInterviewSourceOf(null, stepEvents.map(e => ({ ...e })), stepCandidates, ASOF, rules)), stepCandidates, mapping)));
    const fromWorker = buildHMFactTables([openReq], stepCandidates, stepEvents, USERS, mapping, ASOF, stepEvents, stepEvents, { digest, rules: { interviewSteps } });
    expect(read(fromWorker)).toEqual(read(build(interviewSteps)));
    expect(feedbackDue(fromWorker)).toEqual(['l-real']);
  });

  it('reads a hosted step the same from the Worker\'s digest', () => {
    const interviewSteps: InterviewStepMap = { 'candidate lunch': { milestone: 'ONSITE', scorecard: false, decidedAt: ASOF.toISOString() } };
    const rules = sittingRulesOf({ ...CONFIG, interviewSteps });
    const digest = JSON.parse(JSON.stringify(hmInterviewDigestForCandidates(
      hmInterviewDigestOf(hmInterviewSourceOf(null, stepEvents.map(e => ({ ...e })), stepCandidates, ASOF, rules)), stepCandidates, mapping)));
    const fromWorker = buildHMFactTables([openReq], stepCandidates, stepEvents, USERS, mapping, ASOF, stepEvents, stepEvents, { digest, rules: { interviewSteps } });
    expect(read(fromWorker)).toEqual(read(build(interviewSteps)));
    expect(feedbackDue(fromWorker)).toEqual(['l-real']);
  });
});
