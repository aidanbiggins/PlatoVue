/**
 * CR5 round 2 (2026-09-30): every surface that pairs scorecards with
 * interviews reads the shared matcher (interviewFeedbackMatch), so a card is
 * never counted for two sittings anywhere in the app:
 *
 *   follow-up velocity      calculateExecutionVolumeMetrics   (round 1)
 *   HM pending feedback     findPendingFeedback               (round 1)
 *   HM decision row         buildHMFactTables                 (round 1)
 *   recruiter HM latency    calculateTimeAttribution          (moved here)
 *   weekly HM latency       calculateWeeklyTrends             (moved here)
 *   HM feedback latency     calculateHMLatencyMetrics         (moved here)
 *   HM friction latency     calculateHMFrictionMetrics        (moved here)
 *   scenario feedback days  buildScenarioContext              (moved here)
 *
 * The moved ones took the first card filed after each interview, so one card
 * answered every earlier sitting on the candidate. Round 1's matcher had its
 * own gap: a panelist's second card for the one sitting it fits made that
 * sitting's first card unknown, and the decision row could report a card
 * that no consistent pairing makes any sitting's first.
 */
import { differenceInDays, differenceInHours } from 'date-fns';
import { buildEventIndex, calculateExecutionVolumeMetrics, calculateTimeAttribution, calculateWeeklyTrends } from '../metricsEngine';
import { calculateHMLatencyMetrics, findPendingFeedback } from '../hmMetricsEngine';
import { buildHMFactTables } from '../hmFactTables';
import { calculateHMFrictionMetrics } from '../complexityScoring';
import { buildScenarioContext } from '../scenarioContextBuilder';
import { assignFeedbackByApplication } from '../interviewFeedbackMatch';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import { req, cand, interview, card, CONFIG, MAPPING, ASOF, USERS, sep, RANGE_NOW } from '../__fixtures__/productivityFixtures';
import { EventType } from '../../types/entities';
import type { Candidate, Event } from '../../types/entities';
import type { DashboardState } from '../../types';
import type { InterviewStepMap } from '../../types/config';

const openReq = req({ req_id: 'open', recruiter_id: 'rec-1' });
const person = cand({ candidate_id: 'person', req_id: 'open', current_stage: 'FINAL' });
// The HM fact tables read a scorecard in the stage its event names.
const inFinal = (e: Event): Event => ({ ...e, to_stage: 'FINAL' });
const saying = (e: Event, recommendation: string): Event =>
  ({ ...e, metadata_json: JSON.stringify({ ...JSON.parse(e.metadata_json ?? '{}'), overall_recommendation: recommendation }) });

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  return items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map(rest => [item, ...rest]));
}

const scenarioState = (requisitions: typeof openReq[], candidates: Candidate[], events: Event[]) =>
  ({ dataStore: { requisitions, candidates, events, users: USERS, config: CONFIG, dataHealth: {} } }) as unknown as DashboardState;

/** What every consumer reads from one candidate's interviews and cards (with `steps`, the admin's interview step answers). */
function readings(events: Event[], steps?: InterviewStepMap) {
  const config = steps ? { ...CONFIG, interviewSteps: steps } : CONFIG;
  const index = buildEventIndex(events);
  const finals = events.map(inFinal);
  const facts = steps
    ? buildHMFactTables([openReq], [person], finals, USERS, MAPPING, ASOF, finals, finals, { rules: { interviewSteps: steps } })
    : buildHMFactTables([openReq], [person], finals, USERS, MAPPING, ASOF);
  const week = calculateWeeklyTrends([person], events, [openReq], RANGE_NOW, undefined, index, { now: ASOF, interviewSteps: steps })
    .find(w => w.weekStart <= sep(1) && sep(1) <= w.weekEnd)!;
  const hm = calculateHMLatencyMetrics('hm-1', facts, USERS).feedbackLatency;
  const friction = calculateHMFrictionMetrics([openReq], events, USERS, RANGE_NOW, config).find(f => f.hmId === 'hm-1')!;
  const fact = facts.candidateFacts[0];
  return {
    followUpHours: calculateExecutionVolumeMetrics(events, [openReq], 'rec-1', RANGE_NOW, config, index).followUpVelocityMedian,
    timeAttributionHours: calculateTimeAttribution(events, [person], [openReq], 'rec-1', RANGE_NOW, config, index).hmControlledTime.feedbackLatency,
    weeklyHours: week.hmLatencyMedian,
    hmDays: hm.median,
    hmOpen: hm.openItems,
    hmCards: hm.samples.map(s => s.at.getTime()).sort(),
    frictionHours: friction.feedbackLatencyMedian,
    frictionCards: (friction.evidence?.feedbackWaits ?? []).map(w => w.endedAt!.getTime()).sort(),
    scenarioDays: buildScenarioContext(scenarioState([openReq], [person], events)).hiringManagers.find(h => h.hm_id === 'hm-1')?.avg_feedback_days ?? null,
    pending: findPendingFeedback('open', facts.eventFacts, ASOF, DEFAULT_HM_RULES).map(p => p.eventId).sort(),
    stage: { interviewAt: fact.stageInterviewAt, feedbackAt: fact.stageFeedbackAt, decision: fact.stageFeedbackDecision },
  };
}

/** The same readings for every ordering of `events`. */
function inEveryOrder(events: Event[], orders: Event[][] = permutations(events)) {
  const all = orders.map(order => readings(order));
  for (const each of all) expect(each).toEqual(all[0]);
  return all[0];
}

describe('one sitting, two cards from its one panelist (round-1 regression)', () => {
  const sitting = interview('s', 'person', 'open', 'FINAL', sep(1, 10), { step: 202, interviewers: ['hm-1'] });
  const first = card('c1', 'person', 'open', sep(1, 12), 'hm-1', 202);
  const again = card('c2', 'person', 'open', sep(1, 14), 'hm-1', 202);
  const answeredAtNoon = {
    followUpHours: 2, timeAttributionHours: 2, weeklyHours: 2,
    hmDays: 0, hmOpen: 0, hmCards: [sep(1, 12).getTime()],
    frictionHours: 2, frictionCards: [sep(1, 12).getTime()],
    scenarioDays: 0, pending: [],
    stage: { interviewAt: sep(1, 10), feedbackAt: sep(1, 12), decision: null },
  };

  it('measures 2 hours from the first card, and the decision row reports that card', () => {
    // Round 1: follow-up latency null, the decision row reported 14:00.
    expect(inEveryOrder([sitting, first, again])).toEqual(answeredAtNoon);
  });

  it('is unchanged by a card from someone off the panel filed in between', () => {
    const offPanel = card('c-hm2', 'person', 'open', sep(1, 13), 'hm-2', 202);
    expect(inEveryOrder([sitting, first, offPanel, again])).toEqual(answeredAtNoon);
  });
});

describe('the decision row never reports a card no pairing makes a sitting\'s first', () => {
  it('reports hm-1\'s 12:00 card and what it said for two panels of hm-1 and hm-2', () => {
    // Each panel gets one hm-1 card (11:00 or 12:00) and one hm-2 card (13:00
    // or 14:00) in every pairing, so each panel's first card is hm-1's. The
    // stage was written up by 12:00 with hm-1's "yes"; round 1 said 14:00 and
    // hm-2's "no". Neither panel's own first card is known, so no latency.
    const panelOne = interview('p1', 'person', 'open', 'FINAL', sep(1, 10), { step: 202, interviewers: ['hm-1', 'hm-2'] });
    const panelTwo = interview('p2', 'person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-1', 'hm-2'] });
    const cards = [
      saying(card('a1', 'person', 'open', sep(2, 11), 'hm-1', 202), 'yes'),
      saying(card('a2', 'person', 'open', sep(2, 12), 'hm-1', 202), 'yes'),
      saying(card('b1', 'person', 'open', sep(2, 13), 'hm-2', 202), 'no'),
      saying(card('b2', 'person', 'open', sep(2, 14), 'hm-2', 202), 'no'),
    ];
    const orders = permutations(cards).flatMap(order => [[panelOne, panelTwo, ...order], [...order, panelTwo, panelOne]]);
    expect(inEveryOrder([], orders)).toEqual({
      followUpHours: null, timeAttributionHours: null, weeklyHours: null,
      hmDays: null, hmOpen: 0, hmCards: [],
      frictionHours: null, frictionCards: [],
      scenarioDays: null, pending: [],
      stage: { interviewAt: sep(2, 10), feedbackAt: sep(2, 12), decision: 'yes' },
    });
  });
});

describe('the moved loops: one card answers one sitting', () => {
  it('measures nothing from one card that fits two sittings of one step', () => {
    // The moved loops gave this card to both sittings: 25h and 1h, a 13-hour
    // median (HM latency days 1 and 0). Now it answers neither: one sitting is
    // owed and nothing says which.
    const one = interview('sitting-1', 'person', 'open', 'FINAL', sep(1, 10), { step: 202, interviewers: ['hm-1'] });
    const two = interview('sitting-2', 'person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-1'] });
    const only = card('card', 'person', 'open', sep(2, 11), 'hm-1', 202);
    expect(inEveryOrder([one, two, only])).toEqual({
      followUpHours: null, timeAttributionHours: null, weeklyHours: null,
      hmDays: null, hmOpen: 2, hmCards: [],
      frictionHours: null, frictionCards: [],
      scenarioDays: null, pending: ['sitting-1', 'sitting-2'],
      stage: { interviewAt: sep(1, 10), feedbackAt: null, decision: null },
    });
  });

  it('measures 1 hour, not 13, when the one card names the second sitting\'s step', () => {
    // The original review reproduction: interviews 101 and 202, one card for 202.
    const i101 = interview('i101', 'person', 'open', 'FINAL', sep(1, 10), { step: 101, interviewers: ['hm-1'] });
    const i202 = interview('i202', 'person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-1'] });
    const for202 = card('card-202', 'person', 'open', sep(2, 11), 'hm-1', 202);
    expect(inEveryOrder([i101, i202, for202])).toEqual({
      followUpHours: 1, timeAttributionHours: 1, weeklyHours: 1,
      hmDays: 0, hmOpen: 1, hmCards: [sep(2, 11).getTime()],
      frictionHours: 1, frictionCards: [sep(2, 11).getTime()],
      scenarioDays: 0, pending: ['i101'],
      stage: { interviewAt: sep(1, 10), feedbackAt: null, decision: null },
    });
  });

  it('is unchanged where each sitting of a distinct step has its own card', () => {
    // 2h and 1h: a 1.5-hour median, the same as the first-card-after rule gave.
    const i101 = interview('i101', 'person', 'open', 'FINAL', sep(1, 10), { step: 101, interviewers: ['hm-1'] });
    const i202 = interview('i202', 'person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-1'] });
    const for101 = card('card-101', 'person', 'open', sep(1, 12), 'hm-1', 101);
    const for202 = card('card-202', 'person', 'open', sep(2, 11), 'hm-1', 202);
    expect(inEveryOrder([i101, i202, for101, for202])).toEqual({
      followUpHours: 1.5, timeAttributionHours: 1.5, weeklyHours: 1.5,
      hmDays: 0, hmOpen: 0, hmCards: [sep(1, 12).getTime(), sep(2, 11).getTime()],
      frictionHours: 1.5, frictionCards: [sep(1, 12).getTime(), sep(2, 11).getTime()],
      scenarioDays: 0, pending: [],
      stage: { interviewAt: sep(2, 10), feedbackAt: sep(2, 11), decision: null },
    });
  });
});

describe('a step marked "Not an interview" counts in no feedback reading', () => {
  const named = (e: Event, name: string): Event =>
    ({ ...e, metadata_json: JSON.stringify({ ...JSON.parse(e.metadata_json ?? '{}'), interview_name: name }) });
  // A lunch at 10 with a card at 10:30 (a 0-hour wait), and the real interview at 11 with its card at 13.
  const lunch = named(interview('lunch', 'person', 'open', 'FINAL', sep(1, 10), { step: 300, interviewers: ['hm-1'] }), 'Candidate Lunch');
  const lunchCard = card('lunch-card', 'person', 'open', new Date(sep(1, 10).getTime() + 30 * 60_000), 'hm-1', 300);
  const panel = named(interview('panel', 'person', 'open', 'FINAL', sep(1, 11), { step: 101, interviewers: ['hm-1'] }), 'Final Panel Interview');
  const panelCard = card('panel-card', 'person', 'open', sep(1, 13), 'hm-1', 101);
  const notAnInterview: InterviewStepMap = { 'candidate lunch': { milestone: 'ignore', label: 'Candidate Lunch', decidedAt: '2026-11-14T00:00:00.000Z' } };

  it('measures only the real interview once the lunch is marked', () => {
    const before = readings([lunch, lunchCard, panel, panelCard]);
    // Unmarked, the lunch's card is measured too: 0 and 2 hours, a median of 1.
    expect(before).toMatchObject({ followUpHours: 1, timeAttributionHours: 1, weeklyHours: 1, frictionHours: 1 });
    const after = readings([lunch, lunchCard, panel, panelCard], notAnInterview);
    expect(after).toMatchObject({
      followUpHours: 2, timeAttributionHours: 2, weeklyHours: 2,
      frictionHours: 2, frictionCards: [sep(1, 13).getTime()],
      hmOpen: 0, hmCards: [sep(1, 13).getTime()], pending: [],
    });
  });

  it('owes nothing for an unanswered lunch, and the mapping changes nothing else', () => {
    expect(readings([lunch, panel, panelCard]).pending).toEqual(['lunch']);
    expect(readings([lunch, panel, panelCard], notAnInterview).pending).toEqual([]);
    expect(readings([panel, panelCard], notAnInterview)).toEqual(readings([panel, panelCard]));
  });

  // Hosted: "Not an interview (no scorecard)". On the calendar, but no feedback reading counts it.
  const hosted: InterviewStepMap = { 'candidate lunch': { milestone: 'FINAL', scorecard: false, label: 'Candidate Lunch', decidedAt: '2026-11-14T00:00:00.000Z' } };

  it('reads a hosted lunch exactly as an ignored one', () => {
    expect(readings([lunch, lunchCard, panel, panelCard], hosted)).toEqual(readings([lunch, lunchCard, panel, panelCard], notAnInterview));
    expect(readings([lunch, panel, panelCard], hosted).pending).toEqual([]);
    expect(readings([panel, panelCard], hosted)).toEqual(readings([panel, panelCard]));
  });

  it('counts a booked hosted lunch in no interview loops scheduled', () => {
    const booked = (e: Event): Event => ({ ...e, event_id: `${e.event_id}-booked`, event_type: EventType.INTERVIEW_SCHEDULED, actor_user_id: 'rec-1' });
    const events = [booked(lunch), booked(panel)];
    const loops = (steps?: InterviewStepMap) =>
      calculateExecutionVolumeMetrics(events, [openReq], 'rec-1', RANGE_NOW, steps ? { ...CONFIG, interviewSteps: steps } : CONFIG, buildEventIndex(events)).interviewLoopsScheduled;
    expect(loops()).toBe(2);
    expect(loops(notAnInterview)).toBe(1);
    expect(loops(hosted)).toBe(1);
    expect(loops({})).toBe(2);
  });
});

/** An interview Greenhouse recorded as ending at `end` (its scheduled end) after starting at `start`. */
function heldUntil(e: Event, end: Date): Event {
  return { ...e, event_at: end };
}

/** HM friction's missing-feedback list for hm-`n`'s reqs. */
const frictionMissing = (events: Event[], reqs = [openReq], hm = 'hm-1') =>
  (calculateHMFrictionMetrics(reqs, events, USERS, RANGE_NOW, CONFIG).find(f => f.hmId === hm)?.evidence?.missingFeedback ?? [])
    .map(w => `${w.reqId}@${w.startedAt.getTime()}`).sort();

describe('one clock: a card filed before a sitting\'s recorded end', () => {
  // Greenhouse's interview event carries the scheduled end; `started_at` is
  // when it began. Round 2 matched the recruiter metrics and HM friction from
  // the end and the HM latency, pending list and decision row from the start,
  // so a card filed in between answered a different sitting in each.

  it('gives the card to the sitting it was filed during, in every consumer', () => {
    // s1 is hm-2's; s2 is hm-1's and ran 10:00-12:00 on Sep 2; hm-1 filed at 11:00.
    // Round 2: follow-up, time attribution, weekly and friction measured 25h
    // from s1 to hm-1's card, while HM latency gave the card to s2 and the
    // pending list still owed s1.
    const s1 = interview('s1', 'person', 'open', 'FINAL', sep(1, 10), { step: 202, interviewers: ['hm-2'] });
    const s2 = heldUntil(interview('s2', 'person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-1'] }), sep(2, 12));
    const c = card('c', 'person', 'open', sep(2, 11), 'hm-1', 202);
    expect(inEveryOrder([s1, s2, c])).toEqual({
      // Filed before s2's recorded end: no wait.
      followUpHours: 0, timeAttributionHours: 0, weeklyHours: 0,
      hmDays: 0, hmOpen: 1, hmCards: [sep(2, 11).getTime()],
      frictionHours: 0, frictionCards: [sep(2, 11).getTime()],
      scenarioDays: 0, pending: ['s1'],
      stage: { interviewAt: sep(1, 10), feedbackAt: null, decision: null },
    });
    // Friction owes s1 too, the sitting nobody answered.
    expect(frictionMissing([s1, s2, c])).toEqual([`open@${sep(1, 10).getTime()}`]);
  });

  it('does not call a sitting missing feedback when its only card came before the recorded end', () => {
    // Round 2: friction listed this sitting as missing (703h overdue) while
    // the pending list and the decision row had it answered.
    const s = heldUntil(interview('s', 'person', 'open', 'FINAL', sep(1, 10), { step: 202, interviewers: ['hm-1'] }), sep(1, 12));
    const c = card('c', 'person', 'open', sep(1, 11), 'hm-1', 202);
    expect(inEveryOrder([s, c])).toEqual({
      followUpHours: 0, timeAttributionHours: 0, weeklyHours: 0,
      hmDays: 0, hmOpen: 0, hmCards: [sep(1, 11).getTime()],
      frictionHours: 0, frictionCards: [sep(1, 11).getTime()],
      scenarioDays: 0, pending: [],
      stage: { interviewAt: sep(1, 12), feedbackAt: sep(1, 11), decision: null },
    });
    expect(frictionMissing([s, c])).toEqual([]);
  });
});

describe('one scope: a card answers a sitting of its own application', () => {
  it('never gives a card on one req to an interview on another', () => {
    // Round 2: the recruiter metrics matched per candidate across reqs and
    // gave this stepless card to interview a on 'open' (2h), while the HM
    // latency gave it to b on 'other' and counted a as open.
    const other = req({ req_id: 'other', recruiter_id: 'rec-1', hiring_manager_id: 'hm-2' });
    const reqs = [openReq, other];
    const a = interview('a', 'person', 'open', 'FINAL', sep(1, 10), { step: 101, interviewers: ['hm-1'] });
    const b = interview('b', 'person', 'other', 'FINAL', sep(1, 11), { step: 909, interviewers: ['hm-2'] });
    const cb = card('cb', 'person', 'other', sep(1, 12), 'hm-1', null);
    for (const events of permutations([a, b, cb])) {
      const index = buildEventIndex(events);
      expect(calculateExecutionVolumeMetrics(events, reqs, 'rec-1', RANGE_NOW, CONFIG, index).followUpVelocityMedian).toBe(1);
      expect(calculateTimeAttribution(events, [person], reqs, 'rec-1', RANGE_NOW, CONFIG, index).hmControlledTime.feedbackLatency).toBe(1);
      const facts = buildHMFactTables(reqs, [person], events, USERS, MAPPING, ASOF);
      const hm1 = calculateHMLatencyMetrics('hm-1', facts, USERS).feedbackLatency;
      const hm2 = calculateHMLatencyMetrics('hm-2', facts, USERS).feedbackLatency;
      expect([hm1.openItems, hm1.samples.length]).toEqual([1, 0]);
      expect([hm2.openItems, hm2.samples.map(s => s.reqId)]).toEqual([0, ['other']]);
      expect(findPendingFeedback('open', facts.eventFacts, ASOF, DEFAULT_HM_RULES).map(p => p.eventId)).toEqual(['a']);
      expect(findPendingFeedback('other', facts.eventFacts, ASOF, DEFAULT_HM_RULES)).toEqual([]);
      const friction = calculateHMFrictionMetrics(reqs, events, USERS, RANGE_NOW, CONFIG);
      expect(friction.find(f => f.hmId === 'hm-1')?.feedbackLatencyMedian ?? null).toBeNull();
      expect(friction.find(f => f.hmId === 'hm-2')?.feedbackLatencyMedian).toBe(1);
      expect(frictionMissing(events, reqs)).toEqual([`open@${sep(1, 10).getTime()}`]);
    }
  });
});

describe('two cards filed at one instant', () => {
  it('report the same decision whichever loads first', () => {
    const s = interview('s', 'person', 'open', 'FINAL', sep(1, 10), { step: 202, interviewers: ['hm-1'] });
    const yes = saying(card('c-yes', 'person', 'open', sep(1, 12), 'hm-1', 202), 'yes');
    const no = saying(card('c-no', 'person', 'open', sep(1, 12), 'hm-1', 202), 'no');
    // The tie goes to the lower card id, so 'c-no'.
    expect(inEveryOrder([s, yes, no]).stage).toEqual({ interviewAt: sep(1, 10), feedbackAt: sep(1, 12), decision: 'no' });
  });
});

describe('no card answers two sittings, in any consumer', () => {
  // A seeded mix of what breaks naive matching: repeated steps, panels of one
  // and two, panel-less sittings, duplicate cards, cards with no step, cards
  // typed in by someone on no panel, sittings recorded as ending hours after
  // they started with cards filed in between, and candidates with a second
  // application. Card times are distinct per application, so a card used
  // twice would show as a repeated time.
  let seed = 11;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const otherReq = req({ req_id: 'other', recruiter_id: 'rec-1' });
  const reqs = [openReq, otherReq];
  const candidates: Candidate[] = [];
  const events: Event[] = [];
  for (let c = 0; c < 60; c++) {
    const id = `cand-${c}`;
    candidates.push(cand({ candidate_id: id, req_id: 'open', current_stage: 'FINAL' }));
    const applications = rand() < 0.25 ? ['open', 'other'] : ['open'];
    for (const reqId of applications) {
      const sittings = 1 + Math.floor(rand() * 4);
      const starts: Date[] = [];
      for (let s = 0; s < sittings; s++) {
        const start = sep(1 + Math.floor(rand() * 6), 9 + s);
        starts.push(start);
        const held = interview(`${id}-${reqId}-i${s}`, id, reqId, 'FINAL', start, { step: pick([201, 202, 202]), interviewers: pick([['hm-1'], ['hm-1', 'hm-2'], ['hm-2'], null]) });
        events.push(heldUntil(held, new Date(start.getTime() + pick([0, 0, 1, 2]) * 3_600_000)));
      }
      const cards = Math.floor(rand() * 6);
      for (let k = 0; k < cards; k++) {
        // Some cards come in while the sitting is still on the clock.
        const halfHours = rand() < 0.3 ? Math.floor(rand() * 4) : Math.floor(rand() * 80);
        const at = new Date(pick(starts).getTime() + halfHours * 1_800_000 + k * 60_000);
        events.push(card(`${id}-${reqId}-c${k}`, id, reqId, at, pick(['hm-1', 'hm-1', 'hm-2', 'coordinator', null]), pick([201, 202, null])));
      }
    }
  }
  const sittingsOf = (list: Event[]) => list.filter(e => e.event_type === EventType.INTERVIEW_COMPLETED);
  const median = (values: number[]) => {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  /** Every sitting's answer, by the matcher every consumer shares. */
  const answers = assignFeedbackByApplication(events);
  const firsts = [...answers].filter(([, answer]) => answer.first).map(([sitting, answer]) => ({ sitting, card: answer.first! }));
  const unanswered = [...answers].filter(([, answer]) => !answer.answered).map(([sitting]) => sitting);
  const keyOf = (candidateId: string, reqId: string, at: Date) => `${candidateId}:${reqId}@${at.getTime()}`;
  const cardKey = (e: Event) => keyOf(e.candidate_id, e.req_id, e.event_at);

  it('the matcher gives each card to at most one sitting, of its own application', () => {
    const used = firsts.map(pair => pair.card);
    expect(new Set(used).size).toBe(used.length);
    for (const { sitting, card: c } of firsts) expect(`${c.candidate_id}:${c.req_id}`).toBe(`${sitting.candidate_id}:${sitting.req_id}`);
  });

  it('is a mix that tests something', () => {
    expect(firsts.length).toBeGreaterThan(20);
    expect(unanswered.length).toBeGreaterThan(10);
    // Cards filed before their sitting's recorded end, and second applications.
    expect(firsts.filter(({ sitting, card: c }) => c.event_at < sitting.event_at).length).toBeGreaterThan(3);
    expect(firsts.filter(({ sitting }) => sitting.req_id === 'other').length).toBeGreaterThan(3);
    // Cards the first-card-after rule the moved loops used gave to two sittings.
    const reused = candidates.filter(c => {
      const theirs = events.filter(e => e.candidate_id === c.candidate_id);
      const taken = sittingsOf(theirs).map(s => theirs.filter(k => k.event_type === EventType.FEEDBACK_SUBMITTED && k.event_at > s.event_at).sort((x, y) => x.event_at.getTime() - y.event_at.getTime())[0]).filter(Boolean);
      return new Set(taken).size < taken.length;
    });
    expect(reused.length).toBeGreaterThan(5);
  });

  it('every consumer counts exactly those pairs and owes exactly the rest, whatever the event order', () => {
    const shuffled = [...events].reverse();
    const hours = (pairs: typeof firsts) => pairs.map(({ sitting, card: c }) => Math.max(0, differenceInHours(c.event_at, sitting.event_at)));
    const expectedCards = firsts.map(pair => cardKey(pair.card)).sort();
    const owed = unanswered.map(s => s.event_id).sort();
    for (const input of [events, shuffled]) {
      const index = buildEventIndex(input);
      expect(calculateTimeAttribution(input, candidates, reqs, 'rec-1', RANGE_NOW, CONFIG, index).hmControlledTime.feedbackLatency).toBe(median(hours(firsts)));
      expect(calculateExecutionVolumeMetrics(input, reqs, 'rec-1', RANGE_NOW, CONFIG, index).followUpVelocityMedian).toBe(median(hours(firsts)));
      for (const week of calculateWeeklyTrends(candidates, input, reqs, RANGE_NOW, undefined, index, { now: ASOF })) {
        const inWeek = firsts.filter(({ sitting }) => sitting.event_at >= week.weekStart && sitting.event_at <= week.weekEnd);
        expect(week.hmLatencyMedian).toBe(median(hours(inWeek)));
      }

      const facts = buildHMFactTables(reqs, candidates, input, USERS, MAPPING, ASOF);
      const hm = calculateHMLatencyMetrics('hm-1', facts, USERS).feedbackLatency;
      const samples = hm.samples.map(s => keyOf(s.candidateId, s.reqId, s.at));
      expect(new Set(samples).size).toBe(samples.length);
      expect(samples.sort()).toEqual(expectedCards);
      expect(hm.openItems).toBe(unanswered.length);
      const pending = reqs.flatMap(r => findPendingFeedback(r.req_id, facts.eventFacts, ASOF, DEFAULT_HM_RULES).map(p => p.eventId));
      expect(pending.sort()).toEqual(owed);

      const friction = calculateHMFrictionMetrics(reqs, input, USERS, RANGE_NOW, CONFIG).find(f => f.hmId === 'hm-1')!;
      const waits = (friction.evidence?.feedbackWaits ?? []).map(w => keyOf(w.candidateId, w.reqId, w.endedAt!));
      expect(new Set(waits).size).toBe(waits.length);
      expect(waits.sort()).toEqual(expectedCards);
      // Every owed sitting is weeks past the feedback SLA, so friction lists all of them.
      const missing = (friction.evidence?.missingFeedback ?? []).map(w => keyOf(w.candidateId, w.reqId, w.startedAt));
      expect(missing.sort()).toEqual(unanswered.map(s => keyOf(s.candidate_id, s.req_id, s.event_at)).sort());

      const days = firsts.map(({ sitting, card: c }) => Math.max(0, differenceInDays(c.event_at, sitting.event_at)));
      const scenario = buildScenarioContext(scenarioState(reqs, candidates, input)).hiringManagers.find(h => h.hm_id === 'hm-1');
      expect(scenario?.avg_feedback_days ?? null).toBe(median(days));
    }
  });
});

describe('the stage a card was written for settles it (data with no step and no panel)', () => {
  // The demo data, and any import without gh_interview_id or interviewer_ids:
  // an HM screen and an onsite, each with its own card a day later. The sync
  // maps a card's interview name through the same stage mapping as the
  // interview, so the onsite card can only be the onsite's.
  const hmScreen = interview('i1', 'person', 'open', 'HM_SCREEN', sep(1, 10));
  const onsite = interview('i2', 'person', 'open', 'ONSITE', sep(3, 10));
  const forStage = (e: Event, stage: string): Event => ({ ...e, to_stage: stage });
  const hmCard = forStage(card('f1', 'person', 'open', sep(2, 10), null), 'HM_SCREEN');
  const onsiteCard = forStage(card('f2', 'person', 'open', sep(4, 10), null), 'ONSITE');

  it('answers each sitting with its own stage\'s card, in every order', () => {
    for (const events of permutations([hmScreen, onsite, hmCard, onsiteCard])) {
      const answers = assignFeedbackByApplication(events);
      expect(answers.get(hmScreen)?.first).toBe(hmCard);
      expect(answers.get(onsite)?.first).toBe(onsiteCard);
      const index = buildEventIndex(events);
      expect(calculateExecutionVolumeMetrics(events, [openReq], 'rec-1', RANGE_NOW, CONFIG, index).followUpVelocityMedian).toBe(24);
      const facts = buildHMFactTables([openReq], [person], events, USERS, MAPPING, ASOF);
      expect(findPendingFeedback('open', facts.eventFacts, ASOF, DEFAULT_HM_RULES)).toEqual([]);
    }
  });

  it('still treats a card with no stage as able to answer either sitting', () => {
    const loose = card('f3', 'person', 'open', sep(4, 10), null);
    const answers = assignFeedbackByApplication([hmScreen, onsite, loose]);
    // Filed after both, nothing says whose: it answers neither.
    expect(answers.get(hmScreen)?.answered).toBe(false);
    expect(answers.get(onsite)?.answered).toBe(false);
  });

  it('never lets a card for one stage answer a sitting at another', () => {
    const answers = assignFeedbackByApplication([hmScreen, onsiteCard]);
    expect(answers.get(hmScreen)?.answered).toBe(false);
  });
});

describe('a step both sides name outranks their stages', () => {
  // An admin re-pinned the interview's name: the interview was rebuilt as
  // FINAL, its scorecard (never re-pulled) still says ONSITE. Step 555 and
  // the panelist match, so the card is the sitting's.
  const sitting = interview('rebuilt', 'person', 'open', 'FINAL', sep(1, 10), { step: 555, interviewers: ['hm-1'] });
  const stale = { ...card('stale', 'person', 'open', sep(2, 14), 'hm-1', 555), to_stage: 'ONSITE' };

  it('answers the sitting in every consumer, as before stage was read', () => {
    const events = [sitting, stale];
    expect(assignFeedbackByApplication(events).get(sitting)?.first).toBe(stale);
    const index = buildEventIndex(events);
    expect(calculateExecutionVolumeMetrics(events, [openReq], 'rec-1', RANGE_NOW, CONFIG, index).followUpVelocityMedian).toBe(28);
    const facts = buildHMFactTables([openReq], [person], events, USERS, MAPPING, ASOF);
    expect(findPendingFeedback('open', facts.eventFacts, ASOF, DEFAULT_HM_RULES)).toEqual([]);
  });

  it('still keeps a card naming another step off the sitting', () => {
    const other = { ...card('other', 'person', 'open', sep(2, 14), 'hm-1', 556), to_stage: 'FINAL' };
    expect(assignFeedbackByApplication([sitting, other]).get(sitting)?.answered).toBe(false);
  });
});

describe('a card filed after the date range ends', () => {
  // The range ends the day after the interview; the card comes three days later.
  const range = { ...RANGE_NOW, dateRange: { startDate: RANGE_NOW.dateRange.startDate, endDate: sep(3, 23) } };
  const events = [interview('sitting', 'person', 'open', 'FINAL', sep(2, 10), { interviewers: ['hm-1'] }), card('late', 'person', 'open', sep(6, 10), 'hm-1')];
  const index = buildEventIndex(events);

  it('still answers the interview on the Recruiter page, as HM friction counts it', () => {
    const recruiter = calculateTimeAttribution(events, [person], [openReq], 'rec-1', range, CONFIG, index);
    const friction = calculateHMFrictionMetrics([openReq], events, USERS, range, CONFIG).find(f => f.hmId === 'hm-1')!;
    expect(recruiter.hmControlledTime.feedbackLatency).toBe(96);
    expect(recruiter.hmControlledTime.feedbackLatency).toBe(friction.feedbackLatencyMedian);
    expect(recruiter.waits?.feedbackLatency.candidateIds).toEqual(['person']);
  });
});

describe('a step the admin ignored (a lunch, a tour) on the Recruiter page feedback wait', () => {
  const named = (e: Event, kit: string): Event =>
    ({ ...e, metadata_json: JSON.stringify({ ...JSON.parse(e.metadata_json ?? '{}'), interview_name: kit }) });
  const ignoring = (kit: string): typeof CONFIG => ({ ...CONFIG, interviewSteps: { [kit]: { milestone: 'ignore', decidedAt: ASOF.toISOString() } } });
  const feedbackWait = (events: Event[], config: typeof CONFIG, index = buildEventIndex(events)) =>
    calculateTimeAttribution(events, [person], [openReq], 'rec-1', RANGE_NOW, config, index);

  // A real interview answered in 5 hours, and a lunch answered in 1.
  const real = named(interview('real', 'person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-1'] }), 'Technical');
  const lunch = named(interview('lunch', 'person', 'open', 'FINAL', sep(2, 12), { step: 303, interviewers: ['hm-1'] }), 'Candidate Lunch');
  const realCard = named(card('real-card', 'person', 'open', sep(2, 15), 'hm-1', 202), 'Technical');
  const lunchCard = named(card('lunch-card', 'person', 'open', sep(2, 13), 'hm-1', 303), 'Candidate Lunch');
  const events = [real, lunch, realCard, lunchCard];

  it('drops the ignored sitting and its scorecard', () => {
    expect(feedbackWait(events, CONFIG).hmControlledTime.feedbackLatency).toBe(3);
    const t = feedbackWait(events, ignoring('candidate lunch'));
    expect(t.hmControlledTime.feedbackLatency).toBe(5);
    expect(t.waits?.feedbackLatency.candidateIds).toEqual(['person']);
    expect(t.waits?.feedbackLatency.hours).toEqual([5]);
  });

  it('never lets the ignored step\'s card answer a real interview', () => {
    // No step ids: either card fits either sitting, so unmapped the real
    // sitting has no known first card. Ignored, the lunch's card is gone and
    // the real card's 6 hours stand.
    const bare = (e: Event): Event => {
      const { gh_interview_id: _step, ...rest } = JSON.parse(e.metadata_json ?? '{}');
      return { ...e, metadata_json: JSON.stringify(rest), to_stage: 'FINAL' };
    };
    const lateCard = { ...realCard, event_at: sep(2, 16) };
    const input = [real, lunch, lateCard, lunchCard].map(bare);
    expect(feedbackWait(input, CONFIG).waits?.feedbackLatency.hours).toEqual([]);
    expect(feedbackWait(input, ignoring('candidate lunch')).waits?.feedbackLatency.hours).toEqual([6]);
    // Hosted reads the same, on an index the unmapped run already matched.
    const index = buildEventIndex(input);
    expect(feedbackWait(input, CONFIG, index).waits?.feedbackLatency.hours).toEqual([]);
    const hosting = { ...CONFIG, interviewSteps: { 'candidate lunch': { milestone: 'FINAL' as const, scorecard: false as const, decidedAt: ASOF.toISOString() } } };
    expect(feedbackWait(input, hosting, index).waits?.feedbackLatency.hours).toEqual([6]);
  });

  it('keeps a step the mapping does not name', () => {
    expect(feedbackWait(events, ignoring('candidate walk-out'))).toEqual(feedbackWait(events, CONFIG));
  });

  it('drops a hosted step as it drops an ignored one, whichever mapping ran first on the index', () => {
    const hosting = (kit: string): typeof CONFIG => ({ ...CONFIG, interviewSteps: { [kit]: { milestone: 'FINAL', scorecard: false, decidedAt: ASOF.toISOString() } } });
    const index = buildEventIndex(events);
    const hosted = feedbackWait(events, hosting('candidate lunch'), index);
    expect(hosted.hmControlledTime.feedbackLatency).toBe(5);
    expect(hosted.waits?.feedbackLatency.hours).toEqual([5]);
    expect(feedbackWait(events, CONFIG, index)).toEqual(feedbackWait(events, CONFIG, buildEventIndex(events)));
    expect(feedbackWait(events, ignoring('candidate lunch'), index)).toEqual(hosted);
    // The same step with a scorecard expected is an interview again.
    const withCard = { ...CONFIG, interviewSteps: { 'candidate lunch': { milestone: 'FINAL' as const, decidedAt: ASOF.toISOString() } } };
    expect(feedbackWait(events, withCard, index)).toEqual(feedbackWait(events, CONFIG));
  });

  it('reads exactly as before with no mapping or an empty one, whichever ran first on the index', () => {
    const index = buildEventIndex(events);
    const ignored = feedbackWait(events, ignoring('candidate lunch'), index);
    const before = feedbackWait(events, CONFIG, buildEventIndex(events));
    expect(feedbackWait(events, { ...CONFIG, interviewSteps: undefined }, index)).toEqual(before);
    expect(feedbackWait(events, { ...CONFIG, interviewSteps: {} }, index)).toEqual(before);
    expect(feedbackWait(events, ignoring('candidate lunch'), index)).toEqual(ignored);
  });
});
