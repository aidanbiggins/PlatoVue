/**
 * measureRecruiterProductivity — one test per rule in the report contract
 * (types/recruiterProductivityTypes.ts). The fixture is small enough to count
 * by hand; every expectation below can be read off it.
 */

import { establishedSourcerIdsOf, measureRecruiterProductivity, type RecruiterProductivityInput } from '../recruiterProductivityService';
import { applySourceFilter } from '../sourceFilter';
import { reviewQueueIds, withoutReviewQueues } from '../requisitionPurpose';
import { normalizeSources } from '../enrichment/sourceNormalizer';
import * as calendar from '../interviewCalendarService';
import * as metricsFilterRules from '../metricsFilterRules';
import { CandidateDisposition, CanonicalStage, EventType } from '../../types/entities';
import type { Candidate, Event, Requisition } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';
import { UNATTRIBUTED_ROW_KEY, type AtsMeasure, type RecruiterProductivityReport } from '../../types/recruiterProductivityTypes';
import {
  ASOF, CONFIG, RANGE_NOW, RANGE_PAST, USERS, aug, cand, card, evt, interview, moved, req, sep,
} from '../__fixtures__/productivityFixtures';

const ALL_RECORDED = { SCREEN: true, HM_SCREEN: true, ONSITE: true };

function measure(
  data: { requisitions: Requisition[]; candidates: Candidate[]; events: Event[] },
  filters: MetricFilters = RANGE_NOW,
  extra: Partial<RecruiterProductivityInput> = {},
): RecruiterProductivityReport {
  return measureRecruiterProductivity({
    requisitions: data.requisitions,
    candidates: data.candidates,
    events: data.events,
    users: USERS,
    config: CONFIG,
    filters,
    complexityScores: new Map([['r1', 1.5]]),
    asOf: ASOF,
    interviewStages: ALL_RECORDED,
    ...extra,
  });
}

const rowOf = (report: RecruiterProductivityReport, key: string) => report.rows.find(r => r.key === key);
const count = (report: RecruiterProductivityReport, key: string, m: AtsMeasure) => rowOf(report, key)?.cells[m].count ?? null;
const visitIds = (report: RecruiterProductivityReport, ids: number[]) => ids.map(i => report.visits[i].candidateId).sort();

// ─────────────────────────────────────────────────────────────
// The main fixture
// ─────────────────────────────────────────────────────────────

const requisitions = [
  req({ req_id: 'r1', recruiter_id: 'rec-1' }),
  req({ req_id: 'r2', recruiter_id: 'rec-2' }),
];

function mainData() {
  const candidates = [
    cand({ candidate_id: 'c1', req_id: 'r1' }),
    cand({ candidate_id: 'c2', req_id: 'r1' }),
    cand({ candidate_id: 'c3', req_id: 'r1' }),
    cand({ candidate_id: 'c4', req_id: 'r1' }),
    cand({ candidate_id: 'c5', req_id: 'r1' }),
    // On rec-2's req, but the ATS credits no one (the owner joined after it).
    cand({ candidate_id: 'c6', req_id: 'r2', attributed_recruiter_id: null }),
    cand({ candidate_id: 'c7', req_id: 'r1' }),
    cand({ candidate_id: 'c8', req_id: 'r1' }),
    // Offers and hires.
    cand({ candidate_id: 'c9', req_id: 'r1', current_stage: CanonicalStage.OFFER, offer_extended_at: sep(2) }),
    cand({ candidate_id: 'c10', req_id: 'r2', attributed_recruiter_id: null, current_stage: CanonicalStage.OFFER, offer_extended_at: sep(8) }),
    cand({ candidate_id: 'c11', req_id: 'r1', current_stage: CanonicalStage.OFFER, offer_extended_at: sep(10) }),
    cand({ candidate_id: 'c12', req_id: 'r1', disposition: CandidateDisposition.Hired, is_hire: true, current_stage: CanonicalStage.HIRED, offer_extended_at: aug(25), offer_accepted_at: sep(4), hired_at: sep(4) }),
    cand({ candidate_id: 'c13', req_id: 'r1', disposition: CandidateDisposition.Hired, is_hire: true, current_stage: CanonicalStage.HIRED, offer_extended_at: aug(25), offer_accepted_at: sep(11), hired_at: sep(11) }),
    cand({ candidate_id: 'c14', req_id: 'r1', current_stage: CanonicalStage.OFFER, current_stage_entered_at: sep(5) }),
    // Sourced adds. Greenhouse named the channel (source type Prospecting); c18 names no one.
    cand({ candidate_id: 'c15', req_id: 'r1', applied_at: sep(1), sourced_by_id: 'src-1', normalized_source_category: 'Sourced', source_type: 'Prospecting' }),
    cand({ candidate_id: 'c16', req_id: 'r2', applied_at: sep(2), sourced_by_id: 'ref-1', normalized_source_category: 'Referral' }),
    cand({ candidate_id: 'c17', req_id: 'r1', applied_at: sep(3), sourced_by_id: 'rec-2', normalized_source_category: 'Sourced', source_type: 'Prospecting' }),
    cand({ candidate_id: 'c18', req_id: 'r1', applied_at: sep(3), normalized_source_category: 'Sourced', source_type: 'Prospecting' }),
    cand({ candidate_id: 'c19', req_id: 'r1', offer_accepted_at: sep(5) }),
    cand({ candidate_id: 'c20', req_id: 'r1', applied_at: sep(10), sourced_by_id: 'src-1', normalized_source_category: 'Sourced', source_type: 'Prospecting' }),
  ];
  const events = [
    // Screens.
    interview('s1', 'c1', 'r1', 'SCREEN', sep(2), { interviewers: ['rec-2'] }),
    interview('s2', 'c2', 'r1', 'SCREEN', sep(3), { actor: 'rec-1' }),
    interview('s3', 'c3', 'r1', 'SCREEN', sep(3), { actor: 'gh-recruiter-unknown' }),
    interview('s4', 'c4', 'r1', 'SCREEN', sep(4), { interviewers: ['rec-1', 'rec-2'] }),
    interview('s5', 'c5', 'r1', 'SCREEN', sep(4), { interviewers: ['hm-1'] }),
    // HM screens.
    interview('h1', 'c1', 'r1', 'HM_SCREEN', sep(8)),
    interview('h2', 'c6', 'r2', 'HM_SCREEN', sep(2)),
    interview('h3', 'c15', 'r1', 'HM_SCREEN', sep(8, 14)),
    // Full loops: an onsite and a final.
    interview('o1', 'c4', 'r1', 'ONSITE', sep(3)),
    interview('f1', 'c4', 'r1', 'FINAL', sep(4, 15)),
    // Booked ahead this week and next, and a booked slot that started but has no card.
    interview('b1', 'c7', 'r1', 'SCREEN', sep(10), { interviewers: ['rec-1'], type: EventType.INTERVIEW_SCHEDULED }),
    interview('b2', 'c7', 'r1', 'HM_SCREEN', sep(15), { type: EventType.INTERVIEW_SCHEDULED }),
    interview('b3', 'c8', 'r1', 'SCREEN', sep(9, 9), { interviewers: ['rec-1'], type: EventType.INTERVIEW_SCHEDULED }),
  ];
  return { requisitions, candidates, events };
}

describe('screens: credited to whoever sat them', () => {
  const report = measure(mainData());

  it('credits the recorded interviewer, else the organizer, else nobody', () => {
    expect(count(report, 'rec-1', 'screens')).toBe(2); // s2 (organizer) + s4
    expect(count(report, 'rec-2', 'screens')).toBe(2); // s1 on rec-1's req + s4
    expect(count(report, UNATTRIBUTED_ROW_KEY, 'screens')).toBe(2); // s3 (nobody) + s5 (a hiring manager)
    const bases = Object.fromEntries(report.visits.filter(v => v.stage === 'SCREEN' && v.state === 'held').map(v => [v.candidateId, v.creditBasis]));
    expect(bases).toEqual({ c1: 'interviewer', c2: 'organizer', c3: 'none', c4: 'interviewer', c5: 'interviewer' });
  });

  it('puts a screen two recruiters sat on both rows and in the team total once', () => {
    expect(report.team.screens.count).toBe(5);
    expect(visitIds(report, report.team.screens.ids)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
    expect(report.notes.screensMultiCredited).toBe(1);
    expect(report.notes.screensWithoutRowCredit).toBe(2);
  });

  it('never counts a booking as held: one for later is booked ahead, one started without a card is neither', () => {
    const screens = report.visits.filter(v => v.stage === 'SCREEN');
    expect(screens.find(v => v.candidateId === 'c7')?.state).toBe('booked');
    expect(screens.some(v => v.candidateId === 'c8')).toBe(false);
    expect(report.cadence?.thisWeek.bookedAhead.screens.count).toBe(1);
    expect(report.cadence?.thisWeek.held.screens.count).toBe(0);
  });
});

describe('HM screens, full loops, offers and hires: credited recruiter, residual Unattributed', () => {
  const report = measure(mainData());

  it('credits the application\'s credited recruiter, and a null credit to Unattributed', () => {
    expect(count(report, 'rec-1', 'hm_screens')).toBe(2); // h1, h3
    expect(count(report, UNATTRIBUTED_ROW_KEY, 'hm_screens')).toBe(1); // h2
    expect(count(report, 'rec-2', 'hm_screens')).toBe(0);
    expect(count(report, 'rec-1', 'offers')).toBe(2); // c9, and c11 extended tomorrow (in the range)
    expect(count(report, UNATTRIBUTED_ROW_KEY, 'offers')).toBe(1); // c10
    expect(count(report, 'rec-1', 'hires')).toBe(2); // c12, and c13 hired on the 11th (in the range)
  });

  it('counts onsites and finals together as full loops', () => {
    expect(count(report, 'rec-1', 'full_loops')).toBe(2);
    expect(report.team.full_loops.count).toBe(2);
    expect(report.visits.filter(v => v.state === 'held' && (v.stage === 'ONSITE' || v.stage === 'FINAL'))).toHaveLength(2);
  });

  it('recruiter rows plus Unattributed sum to the team for every measure but screens', () => {
    for (const m of ['sourced', 'hm_screens', 'full_loops', 'offers', 'hires'] as AtsMeasure[]) {
      const sum = report.rows.filter(r => r.kind !== 'sourcer').reduce((n, r) => n + r.cells[m].count, 0);
      const sourcerSourced = m === 'sourced' ? report.rows.filter(r => r.kind === 'sourcer').reduce((n, r) => n + r.cells.sourced.count, 0) : 0;
      expect(sum + sourcerSourced).toBe(report.team[m].count);
    }
  });
});

describe('sourcer rows', () => {
  const report = measure(mainData());

  it('gives a row to a Sourced-channel source credit, and none to a referrer', () => {
    expect(rowOf(report, 'src-1')?.kind).toBe('sourcer');
    expect(rowOf(report, 'ref-1')).toBeUndefined();
    expect(count(report, 'src-1', 'sourced')).toBe(1); // c15; c20 was added after the clock
    expect(count(report, 'rec-2', 'sourced')).toBe(1); // c17
    // c16 is a referral credited to its referrer: the referrer's own, inbound, so no sourced add anywhere (owner's rule, 2026-10-10).
    expect(count(report, UNATTRIBUTED_ROW_KEY, 'sourced')).toBe(0);
    expect(report.team.sourced.count).toBe(2);
    expect(report.notes.sourcedUncreditedChannelSourced).toBe(1); // c18
  });

  it('counts a sourced candidate\'s HM screen on the sourcer row as well, and once for the team', () => {
    expect(count(report, 'src-1', 'hm_screens')).toBe(1); // h3, also on rec-1's row
    expect(report.team.hm_screens.count).toBe(3);
    expect(report.notes.downstreamOnSourcerRows.hm_screens).toBe(1);
  });

  it('leaves hiring managers and departed people off the table', () => {
    expect(report.rows.map(r => r.key)).toEqual(['rec-1', 'rec-2', 'src-1', UNATTRIBUTED_ROW_KEY]);
  });
});

describe('time', () => {
  it('holds nothing after the clock, but counts every offer and hire in the range as the Overview does', () => {
    const report = measure(mainData());
    expect(report.range.countedThrough).toBe(new Date(2026, 8, 9, 23, 59, 59, 999).getTime());
    // Operator decision 2026-09-29: offers and hires count through the range end, after the clock too.
    expect(report.team.offers.count).toBe(3); // c9, c10, and c11 extended tomorrow
    expect(report.team.hires.count).toBe(2); // c12, and c13 hired on the 11th
    expect(report.items.offers.map(i => i.candidateId)).toContain('c11');
    // "This week" stays "so far": the offer extended tomorrow is not in it yet.
    expect(report.cadence!.thisWeek.offers.ids.map(i => report.items.offers[i].candidateId)).not.toContain('c11');
    // A range that ends at the clock leaves them out.
    const toClock = measure(mainData(), { ...RANGE_NOW, dateRange: { ...RANGE_NOW.dateRange, endDate: new Date(2026, 8, 9, 23, 59, 59, 999) } });
    expect(toClock.team.offers.count).toBe(2);
    expect(toClock.team.hires.count).toBe(1);
  });

  it('names an offer decided in the period with no extended date', () => {
    expect(measure(mainData()).notes.offersWithoutDate).toBe(1); // c19
  });

  it('never starts before the admin data window', () => {
    const report = measure(mainData(), RANGE_NOW, { dataWindowStart: new Date(2026, 8, 3) });
    expect(report.range.start).toBe(new Date(2026, 8, 3).getTime());
    expect(report.team.screens.count).toBe(4); // s1 on the 2nd is before the window
    expect(report.weeks[0].daysInRange).toBe(4); // Thursday to Sunday
  });

  it('shows this week and next only when the range includes the clock', () => {
    const now = measure(mainData());
    expect(now.cadence).not.toBeNull();
    expect(now.cadence!.thisWeek.start).toBe(new Date(2026, 8, 7).getTime());
    expect(now.cadence!.thisWeek.held.hm_screens.count).toBe(2); // h1, h3 on the 8th
    expect(now.cadence!.thisWeek.offers.count).toBe(1); // c10 on the 8th
    expect(now.cadence!.nextWeek.booked.hm_screens.count).toBe(1); // b2 on the 15th
    const past = measure(mainData(), RANGE_PAST);
    expect(past.cadence).toBeNull();
    expect(past.visits.some(v => v.state === 'booked')).toBe(false);
  });

  it('marks partial edge weeks, and the weeks and the after-the-clock footnote add up to the team', () => {
    const report = measure(mainData());
    expect(report.weeks.map(w => [new Date(w.start).getDate(), w.daysInRange])).toEqual([[31, 7], [7, 3]]);
    // The weeks run through the counted-through day (the 9th); c11 (extended the
    // 10th) and c13 (hired the 11th) are in the totals and the footnote, in no week.
    const after = report.notes.afterCountedThrough!;
    expect(after.offers.ids.map(i => report.items.offers[i].candidateId)).toEqual(['c11']);
    expect(after.hires.ids.map(i => report.items.hires[i].candidateId)).toEqual(['c13']);
    for (const m of ['sourced', 'screens', 'hm_screens', 'full_loops', 'offers', 'hires'] as AtsMeasure[]) {
      const footnote = m === 'offers' || m === 'hires' ? after[m] : null;
      const weekIds = report.weeks.flatMap(w => w.cells[m].ids);
      expect(weekIds.length + (footnote?.count ?? 0)).toBe(report.team[m].count);
      expect([...weekIds, ...(footnote?.ids ?? [])].sort()).toEqual([...report.team[m].ids].sort());
      const weighted = report.weeks.reduce((n, w) => n + w.cells[m].weighted, 0) + (footnote?.weighted ?? 0);
      expect(weighted).toBeCloseTo(report.team[m].weighted, 9);
    }
    const midWeek = measure(mainData(), { ...RANGE_NOW, dateRange: { ...RANGE_NOW.dateRange, startDate: new Date(2026, 8, 2) } });
    expect(midWeek.weeks[0].daysInRange).toBe(5);
  });
});

describe('unknown is not zero', () => {
  it('marks a held measure unknown when the data records no interview at its stage', () => {
    const data = { requisitions, candidates: [cand({ candidate_id: 'c1', req_id: 'r1' })], events: [interview('s1', 'c1', 'r1', 'SCREEN', sep(2), { actor: 'rec-1' })] };
    const report = measure(data, RANGE_NOW, { interviewStages: undefined });
    expect(report.recorded).toEqual({ screens: true, hm_screens: false, full_loops: false });
    expect(report.unknownNote).toBe('HM screens and full loops are unknown: this data has no HM screen or onsite interviews.');
  });

  it('asks the full store, not the slice: a slice with none at a recorded stage held 0', () => {
    const data = { requisitions, candidates: [], events: [] };
    const report = measure(data, RANGE_NOW, { interviewStages: ALL_RECORDED });
    expect(report.recorded).toEqual({ screens: true, hm_screens: true, full_loops: true });
    expect(report.unknownNote).toBeNull();
    expect(report.team.screens.count).toBe(0);
  });

  it('knows full loops from finals when the data records no onsite', () => {
    const data = { requisitions, candidates: [cand({ candidate_id: 'c1', req_id: 'r1' })], events: [interview('f1', 'c1', 'r1', 'FINAL', sep(2))] };
    const report = measure(data, RANGE_NOW, { interviewStages: { SCREEN: true, HM_SCREEN: true, ONSITE: false } });
    expect(report.recorded.full_loops).toBe(true);
    expect(report.team.full_loops.count).toBe(1);
  });
});

describe('weights', () => {
  it('carries the run\'s complexity score, or 1 for a req with none', () => {
    const report = measure(mainData());
    const rec1 = rowOf(report, 'rec-1')!;
    expect(rec1.cells.hires.weighted).toBeCloseTo(3); // c12 and c13 on r1
    expect(rowOf(report, UNATTRIBUTED_ROW_KEY)!.cells.offers.weighted).toBeCloseTo(1); // c10 on r2, unscored
    expect(report.team.screens.weighted).toBeCloseTo(5 * 1.5);
  });

  it('counts only the in-scope reqs whose weight falls back to 1 (no complexity score)', () => {
    // r3 has a score (1.3) though the scoring does not weigh its level or
    // family: it weighs 1.3, so it is not a role that "counts as 1.0". r2 has no score.
    const data = mainData();
    const withR3 = { ...data, requisitions: [...data.requisitions, req({ req_id: 'r3', recruiter_id: 'rec-1', level: 'Z9', job_family: 'Unweighed' })] };
    const report = measure(withR3, RANGE_NOW, { complexityScores: new Map([['r1', 1.5], ['r3', 1.3]]) });
    expect(report.notes.refs!.unscoredReqIds).toEqual(['r2']);
    expect(report.unscoredReqsInScope).toBe(1);
  });
});

describe('the Recruiters filter picks rows, not reqs', () => {
  const report = measure(mainData(), { ...RANGE_NOW, recruiterIds: ['rec-2'] });

  it('narrows the rows to the selected people, with no residual', () => {
    expect(report.rows.map(r => r.key)).toEqual(['rec-2']);
    expect(report.selection).toEqual(['rec-2']);
  });

  it('keeps the screens they sat on another recruiter\'s req, and counts only their items for the team', () => {
    expect(count(report, 'rec-2', 'screens')).toBe(2); // s1 and s4, both on r1
    expect(report.team.screens.count).toBe(2);
    expect(report.team.hm_screens.count).toBe(0);
    expect(report.team.sourced.count).toBe(1);
    expect(report.visits.every(v => v.creditIds.includes('rec-2'))).toBe(true);
  });

  it('records the narrowing filters and their values as the run used them', () => {
    const narrowed = measure(mainData(), { ...RANGE_NOW, functions: ['Engineering'], recruiterIds: ['rec-2'] });
    expect(narrowed.atsNarrowedBy).toEqual(['Function']);
    expect(narrowed.atsNarrowedValues).toEqual({ functions: ['Engineering'] });
    expect(report.atsNarrowedValues).toEqual({});
  });

  it('keeps a selected recruiter\'s row even when they are quiet', () => {
    const quiet = measure({ requisitions, candidates: [], events: [] }, { ...RANGE_NOW, recruiterIds: ['rec-2'] });
    expect(quiet.rows.map(r => [r.key, r.openReqsOwned])).toEqual([['rec-2', 1]]);
  });
});

describe('offers as of today', () => {
  const report = measure(mainData());

  it('counts offers waiting on the candidate and applications in the Offer stage with nothing sent', () => {
    expect(report.offersNow.waiting.ids.map(i => report.items.waiting[i].candidateId).sort()).toEqual(['c10', 'c9']);
    expect(report.offersNow.notSent.ids.map(i => report.items.notSent[i].candidateId)).toEqual(['c14']);
  });

  // A review queue ("Director Review Pool"): candidates parked at an approval
  // step mapped to Offer for someone to review; nothing is extended there.
  it('leaves a review queue out of "Offer stage, nothing sent" once the data boundary drops it', () => {
    const data = mainData();
    const queue = req({ req_id: 'reviewpool', recruiter_id: 'rec-1' });
    const parked = ['q1', 'q2', 'q3'].map(id => cand({ candidate_id: id, req_id: 'reviewpool', current_stage: CanonicalStage.OFFER, current_stage_entered_at: sep(6) }));
    const loaded = {
      requisitions: [...requisitions, queue],
      candidates: [...data.candidates, ...parked],
      events: [...data.events, moved('mq1', 'q1', 'reviewpool', CanonicalStage.OFFER, sep(6))],
    };
    const notSent = (r: RecruiterProductivityReport) => r.offersNow.notSent.ids.map(i => r.items.notSent[i].candidateId).sort();

    // Unmarked, the queue is counted like any role.
    expect(notSent(measure(loaded))).toEqual(['c14', 'q1', 'q2', 'q3']);
    // Marked, the view the dashboard hands the report has no queue in it.
    const config = { ...CONFIG, requisitionPurposes: { reviewpool: 'review_queue' as const } };
    const view = withoutReviewQueues(loaded, reviewQueueIds(config));
    const report = measure(view, RANGE_NOW, { config });
    expect(notSent(report)).toEqual(['c14']);
    expect(report.offersNow.notSent.count).toBe(1);
    expect(report).toEqual(measure(data, RANGE_NOW, { config }));
  });
});

describe('screen pass-through', () => {
  // Two candidates took 48h from screen to HM screen: the maturity window is 96h.
  const data = {
    requisitions,
    candidates: ['cA', 'cB', 'cC', 'cD'].map(id => cand({ candidate_id: id, req_id: 'r1' })),
    events: [
      interview('sA', 'cA', 'r1', 'SCREEN', aug(3), { actor: 'rec-1' }),
      moved('mA', 'cA', 'r1', CanonicalStage.HM_SCREEN, aug(5)),
      interview('sB', 'cB', 'r1', 'SCREEN', aug(4), { actor: 'rec-1' }),
      moved('mB', 'cB', 'r1', CanonicalStage.HM_SCREEN, aug(6)),
      interview('sC', 'cC', 'r1', 'SCREEN', sep(1), { actor: 'rec-1' }),
      interview('sD', 'cD', 'r1', 'SCREEN', sep(8), { actor: 'rec-1' }),
      // cD moves after the clock: not yet an advance.
      moved('mD', 'cD', 'r1', CanonicalStage.HM_SCREEN, sep(10)),
    ],
  };
  const report = measure(data, { ...RANGE_NOW, dateRange: { startDate: aug(1, 0), endDate: RANGE_NOW.dateRange.endDate } });

  it('judges only screens old enough, and never counts a pending one as a miss', () => {
    expect(report.maturityDays).toBe(4);
    const pt = rowOf(report, 'rec-1')!.screenPassThrough;
    expect(pt).toMatchObject({ matured: 3, advanced: 2, pending: 1 });
    expect(visitIds(report, pt.advancedIds)).toEqual(['cA', 'cB']);
    expect(visitIds(report, pt.missedIds)).toEqual(['cC']);
    expect(visitIds(report, pt.pendingIds)).toEqual(['cD']);
    expect(report.team.screens.count).toBe(4);
    expect(report.weeks.reduce((n, w) => n + w.screenPassThrough.matured, 0)).toBe(3);
  });

  it('leaves every screen pending when no maturity window can be measured', () => {
    const none = measure({ requisitions, candidates: data.candidates, events: data.events.filter(e => e.event_type !== EventType.STAGE_CHANGE) });
    expect(none.maturityDays).toBeNull();
    expect(none.team.screens.count).toBeGreaterThan(0);
    const pt = rowOf(none, 'rec-1')!.screenPassThrough;
    expect(pt.matured).toBe(0);
    expect(pt.pending).toBe(none.team.screens.count);
  });
});

describe('follow-ups ride along', () => {
  it('reads scorecards for sittings held in the range', () => {
    const data = {
      requisitions,
      candidates: [cand({ candidate_id: 'c1', req_id: 'r1', current_stage: CanonicalStage.ONSITE })],
      events: [
        interview('o1', 'c1', 'r1', 'ONSITE', sep(1), { interviewers: ['hm-1'], step: 501 }),
        interview('o0', 'c1', 'r1', 'ONSITE', aug(20), { interviewers: ['hm-1'], step: 502 }),
      ],
    };
    const report = measure(data);
    expect(report.followUps.scorecards.owed).toBe(1);
    expect(report.followUps.scorecards.chase[0].eventId).toBe('o1');
    expect(measure(data, RANGE_PAST).followUps.scorecards.owed).toBe(1);
    expect(measure(data, RANGE_PAST).followUps.scorecards.chase[0].eventId).toBe('o0');
  });
});

describe('the classification is worked out once per events array', () => {
  it('re-tallies a filter change without classifying again', () => {
    const data = mainData();
    const spy = jest.spyOn(calendar, 'classifyInterviewSittings');
    measure(data);
    measure(data, { ...RANGE_NOW, recruiterIds: ['rec-1'] });
    measure(data, RANGE_PAST);
    expect(spy).toHaveBeenCalledTimes(1);
    // A later clock inside the held set's validity reuses it too.
    measure(data, RANGE_NOW, { asOf: new Date(ASOF.getTime() + 60_000) });
    expect(spy).toHaveBeenCalledTimes(1);
    // A clock set back works it out again.
    measure(data, RANGE_NOW, { asOf: new Date(ASOF.getTime() - 60_000) });
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

describe('referrals are never sourced adds, whoever is credited (owner\'s rule, 2026-10-10)', () => {
  it('counts neither a referral credited to an employee nor one a recruiter loaded as a sourced add', () => {
    const report = measure({
      requisitions,
      candidates: [
        cand({ candidate_id: 'ref-own', req_id: 'r1', sourced_by_id: 'emp-9', source: 'Referral' as never, applied_at: sep(3) }),
        cand({ candidate_id: 'ref-loaded', req_id: 'r1', sourced_by_id: 'rec-1', source: 'Referral' as never, applied_at: sep(3) }),
      ],
      events: [],
    });
    expect(report.team.sourced.count).toBe(0);
    expect(report.visits.length).toBe(0);
  });
});

describe('interviews recorded by scorecard, not scheduled in Greenhouse', () => {
  // A scorecard rec-1 filed for a screen nobody booked: Greenhouse keeps the
  // card's interview day (a placeholder noon) and nothing else.
  const recordedCard = (id: string, candidateId: string, interviewedOn: Date, filedAt: Date): Event => evt({
    event_id: id,
    candidate_id: candidateId,
    req_id: 'r1',
    event_type: EventType.FEEDBACK_SUBMITTED,
    to_stage: 'SCREEN',
    event_at: filedAt,
    actor_user_id: 'rec-1',
    metadata_json: JSON.stringify({ interviewer_id: 'rec-1', gh_interview_id: 900, interview_name: 'Recruiter Screen', interviewed_at: interviewedOn.toISOString() }),
  });
  // The kit was booked on a role not loaded here (placed at no stage,
  // cancelled): a card for a kit never booked anywhere is a review step.
  const kitBooked = (): Event => evt({
      event_id: 'kit-booked', candidate_id: 'c-elsewhere', req_id: 'req-elsewhere', event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: null,
      actor_user_id: 'u-coordinator', event_at: new Date('2026-01-05T17:00:00Z'),
      metadata_json: JSON.stringify({ interview_name: 'Recruiter Screen', cancelled_at: '2026-01-04T17:00:00Z' }),
    });
  const data = () => ({
    requisitions,
    candidates: [cand({ candidate_id: 'c1', req_id: 'r1' })],
    events: [recordedCard('k1', 'c1', sep(3, 12), sep(3, 15, 30)), kitBooked()],
  });

  it('counts the card as a screen held on the day it names, marked recorded', () => {
    const report = measure(data());
    expect(report.team.screens.count).toBe(1);
    const visit = report.visits.find(v => v.candidateId === 'c1')!;
    expect(visit.state).toBe('held');
    expect(visit.startedAt).toBe(sep(3, 12).getTime());
    expect(visit.interviews[0].status).toBe('recorded');
  });

  it('credits the screen to the interviewer the card names, in recruiter form, never to the organizer', () => {
    const d = data();
    // Greenhouse writes the card's interviewer in HM form and the actor as whoever typed it in.
    d.events = [evt({
      event_id: 'k2', candidate_id: 'c1', req_id: 'r1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'SCREEN',
      event_at: sep(3, 15, 30), actor_user_id: 'gh-hm-999',
      metadata_json: JSON.stringify({ interviewer_id: 'gh-hm-2', gh_interview_id: 900, interview_name: 'Recruiter Screen', interviewed_at: sep(3, 12).toISOString() }),
    }), kitBooked()];
    const visit = measure(d).visits.find(v => v.candidateId === 'c1')!;
    expect(visit.creditIds).toEqual(['gh-recruiter-2']);
    expect(visit.creditBasis).toBe('interviewer');
  });

  it('counts nothing when the organization turns the rule off, and treats an unset key as on', () => {
    expect(measure(data(), RANGE_NOW, { config: { ...CONFIG, countScorecardOnlyInterviews: false } }).team.screens.count).toBe(0);
    const unset = { ...CONFIG };
    delete (unset as Partial<typeof CONFIG>).countScorecardOnlyInterviews;
    expect(measure(data(), RANGE_NOW, { config: unset }).team.screens.count).toBe(1);
  });

  it('classifies again when the switch flips, and reuses the classification while it stands', () => {
    const d = data();
    const spy = jest.spyOn(calendar, 'classifyInterviewSittings');
    measure(d);
    measure(d, RANGE_PAST);
    expect(spy).toHaveBeenCalledTimes(1);
    measure(d, RANGE_NOW, { config: { ...CONFIG, countScorecardOnlyInterviews: false } });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1][4]).toEqual({ countScorecardOnly: false });
    measure(d, RANGE_NOW, { config: { ...CONFIG, countScorecardOnlyInterviews: false } });
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it('never makes a recorded sitting a held booking: only bookings reach their stage that way', () => {
    // A booking that started with no card beside the recorded screen: the
    // card belongs to another step, so the booking stays unheld.
    const d = data();
    d.events.push(interview('b1', 'c1', 'r1', 'SCREEN', sep(4), { interviewers: ['rec-1'], type: EventType.INTERVIEW_SCHEDULED, step: 901 }));
    const report = measure(d);
    expect(report.team.screens.count).toBe(1);
    expect(report.visits.filter(v => v.candidateId === 'c1' && v.state === 'held')).toHaveLength(1);
  });
});

describe('data truth', () => {
  it('names a sourced add with no applied date and counts it in no period', () => {
    const data = { requisitions, candidates: [cand({ candidate_id: 'c1', req_id: 'r1', applied_at: null, sourced_by_id: 'src-1', normalized_source_category: 'Sourced', source_type: 'Prospecting' })], events: [] as Event[] };
    const report = measure(data);
    expect(report.notes.sourcedWithoutAddDate).toBe(1);
    expect(report.team.sourced.count).toBe(0);
  });

  it('carries ids only: no names in the report', () => {
    const json = JSON.stringify(measure(mainData()));
    for (const u of USERS) expect(json).not.toContain(u.name);
  });

  it('respects the dimension filters and a card filed for the booked slot makes it held', () => {
    const data = {
      requisitions: [...requisitions, req({ req_id: 'r3', recruiter_id: 'rec-1', function: 'Sales' as any })],
      candidates: [cand({ candidate_id: 'c1', req_id: 'r3' }), cand({ candidate_id: 'c2', req_id: 'r1' })],
      events: [
        interview('s1', 'c1', 'r3', 'SCREEN', sep(2), { interviewers: ['rec-1'] }),
        interview('bk', 'c2', 'r1', 'SCREEN', sep(3), { interviewers: ['rec-1'], type: EventType.INTERVIEW_SCHEDULED, step: 300 }),
        card('fb', 'c2', 'r1', sep(3, 12), 'rec-1', 300),
      ],
    };
    const report = measure(data, { ...RANGE_NOW, functions: ['Engineering'] });
    expect(report.team.screens.count).toBe(1);
    expect(report.visits[0].candidateId).toBe('c2');
    expect(report.visits[0].interviews[0].status).toBe('held');
  });
});

// ─────────────────────────────────────────────────────────────
// Review fixes, 2026-09-29
// ─────────────────────────────────────────────────────────────

describe('screen pass-through: a booking reaches its stage only when held', () => {
  // cA and cB set the maturity window (48h → 96h). cE's HM screen was booked
  // two days after the screen and never held (no scorecard): lapsed. cF's was
  // booked and held (a card was filed against it).
  const data = {
    requisitions,
    candidates: ['cA', 'cB', 'cE', 'cF'].map(id => cand({ candidate_id: id, req_id: 'r1' })),
    events: [
      interview('sA', 'cA', 'r1', 'SCREEN', aug(3), { actor: 'rec-1' }),
      moved('mA', 'cA', 'r1', CanonicalStage.HM_SCREEN, aug(5)),
      interview('sB', 'cB', 'r1', 'SCREEN', aug(4), { actor: 'rec-1' }),
      moved('mB', 'cB', 'r1', CanonicalStage.HM_SCREEN, aug(6)),
      interview('sE', 'cE', 'r1', 'SCREEN', aug(10), { actor: 'rec-1' }),
      interview('bE', 'cE', 'r1', 'HM_SCREEN', aug(12), { interviewers: ['hm-1'], type: EventType.INTERVIEW_SCHEDULED, step: 700 }),
      interview('sF', 'cF', 'r1', 'SCREEN', aug(10), { actor: 'rec-1' }),
      interview('bF', 'cF', 'r1', 'HM_SCREEN', aug(12), { interviewers: ['hm-1'], type: EventType.INTERVIEW_SCHEDULED, step: 701 }),
      card('fbF', 'cF', 'r1', aug(12, 14), 'hm-1', 701),
    ],
  };
  const report = measure(data, { ...RANGE_NOW, dateRange: { startDate: aug(1, 0), endDate: RANGE_NOW.dateRange.endDate } });

  it('counts a lapsed HM-screen booking as a miss, and a held one as an advance', () => {
    expect(report.maturityDays).toBe(4);
    const pt = rowOf(report, 'rec-1')!.screenPassThrough;
    expect(visitIds(report, pt.advancedIds)).toEqual(['cA', 'cB', 'cF']);
    expect(visitIds(report, pt.missedIds)).toEqual(['cE']);
    expect(pt.pending).toBe(0);
  });
});

describe('Juicebox-matched sourcers passed in (plan rule b)', () => {
  const users = [
    ...USERS,
    { user_id: 'jb-1', name: 'Jo Outreach', role: 'Recruiter', team: 'TA', manager_user_id: null, email: null },
  ] as typeof USERS;
  // Jo owns no req, has no sourced add and no source-credited outcome: she
  // sat a screen, and her one credit is a Job Board add, which is whoever
  // loaded it, not sourcing (owner's rule, 2026-10-10). Only outreach can
  // give her a row (rule c needs a credited outcome).
  const data = {
    requisitions,
    candidates: [
      cand({ candidate_id: 'j1', req_id: 'r1' }),
      cand({ candidate_id: 'j2', req_id: 'r1', applied_at: sep(2), sourced_by_id: 'jb-1', normalized_source_category: 'Applied (Job Board)' }),
    ],
    events: [
      interview('js', 'j1', 'r1', 'SCREEN', sep(3), { interviewers: ['jb-1'] }),
    ],
  };
  const selected = { ...RANGE_NOW, recruiterIds: ['jb-1'] };

  it('has no row for her on the board without the ids, selected or not: a credited Job Board add is not a sourced add', () => {
    const plain = measure(data, RANGE_NOW, { users });
    expect(rowOf(plain, 'jb-1')).toBeUndefined();
    expect(plain.team.sourced.count).toBe(0);
    // Selected, nothing of hers is counted: the Job Board credit is whoever
    // loaded the application, and a screen sat seeds no sourcer row.
    const report = measure(data, selected, { users });
    expect(rowOf(report, 'jb-1')).toBeUndefined();
    expect(report.team.sourced.count).toBe(0);
    // The selected total holds only what the selected rows hold: nothing.
    expect(report.team.screens.count).toBe(0);
  });

  it('gives her a sourcer row with the screens she sat, and no sourced add for the Job Board credit', () => {
    const report = measure(data, selected, { users, sourcerIds: ['jb-1'] });
    expect(report.rows.map(r => [r.key, r.kind])).toEqual([['jb-1', 'sourcer']]);
    expect(count(report, 'jb-1', 'screens')).toBe(1);
    expect(count(report, 'jb-1', 'sourced')).toBe(0);
    expect(report.team.screens.count).toBe(1);
    expect(report.sourcerIds).toEqual(['jb-1']);
  });

  it('takes her screen off Unattributed with no selection, and never seeds a recruiter row or a departed person', () => {
    const plain = measure(data, RANGE_NOW, { users });
    expect(count(plain, UNATTRIBUTED_ROW_KEY, 'screens')).toBe(1);
    const seeded = measure(data, RANGE_NOW, { users, sourcerIds: ['jb-1', 'rec-1', 'departed'] });
    // Nothing is left for the residual, so it has no row.
    expect(rowOf(seeded, UNATTRIBUTED_ROW_KEY)).toBeUndefined();
    expect(seeded.rows.map(r => [r.key, r.kind])).toEqual([['rec-1', 'recruiter'], ['rec-2', 'recruiter'], ['jb-1', 'sourcer']]);
    expect(seeded.team).toEqual(plain.team);
  });
});

describe('source-credited outcomes give a sourcer row to people who source (rule c, operator decision 2026-09-30)', () => {
  const users = [
    ...USERS,
    { user_id: 'jb-1', name: 'Jo Outreach', role: 'Recruiter', team: 'TA', manager_user_id: null, email: null },
  ] as typeof USERS;
  type Channel = 'Applied (Job Board)' | 'Referral' | 'Unknown' | 'Sourced';
  // Jo is source-credited on j2, which reached an HM screen in the range,
  // and sat j1's screen. She has no outreach. `history` adds applications
  // from before the range.
  const data = (channel: Channel, sourcedBy = 'jb-1', history: Candidate[] = []) => ({
    requisitions,
    candidates: [
      cand({ candidate_id: 'j1', req_id: 'r1' }),
      cand({ candidate_id: 'j2', req_id: 'r1', applied_at: sep(2), sourced_by_id: sourcedBy, normalized_source_category: channel }),
      ...history,
    ],
    events: [
      interview('js', 'j1', 'r1', 'SCREEN', sep(3), { interviewers: [sourcedBy] }),
      interview('jh', 'j2', 'r1', 'HM_SCREEN', sep(4)),
    ],
  });
  /**
   * An application Jo sourced in January: before the range and the recent
   * weeks. Greenhouse named its channel (source type Prospecting), which is
   * what shows she sources; a credit alone would not.
   */
  const sourcedInJanuary = (by = 'jb-1') => cand({
    candidate_id: 'old', req_id: 'r1', applied_at: new Date(2026, 0, 5), sourced_by_id: by,
    source: 'LinkedIn', raw_source: 'LinkedIn', source_type: 'Prospecting', normalized_source_category: 'Sourced',
  });
  const selected = { ...RANGE_NOW, recruiterIds: ['jb-1'] };

  it.each([
    ['a referral', 'Referral'],
    ['a job board', 'Applied (Job Board)'],
    ['an Other or unknown source', 'Unknown'],
  ] as const)('gives someone credited only through %s no row; their items stay with the recruiter and on Unattributed', (_label, channel) => {
    const report = measure(data(channel), RANGE_NOW, { users });
    // A credit on a referral, a job-board applicant or an unnamed source is
    // whoever loaded or moved it, never a sourced add (owner's rule, 2026-10-10).
    const sourcedAdd = 0;
    expect(rowOf(report, 'jb-1')).toBeUndefined();
    expect(report.recentRowKinds?.['jb-1']).toBeUndefined();
    expect(count(report, UNATTRIBUTED_ROW_KEY, 'screens')).toBe(1);
    expect(count(report, UNATTRIBUTED_ROW_KEY, 'sourced')).toBe(sourcedAdd);
    expect(count(report, 'rec-1', 'hm_screens')).toBe(1);
    expect(report.notes.downstreamOnSourcerRows.hm_screens).toBe(0);
    // Selecting them is the explicit ask: their credited add and HM screen
    // stay in view on a sourcer row of theirs, and in the selected total.
    const mine = measure(data(channel), selected, { users });
    expect(mine.rows.map(r => [r.key, r.kind])).toEqual([['jb-1', 'sourcer']]);
    expect(count(mine, 'jb-1', 'hm_screens')).toBe(1);
    expect(count(mine, 'jb-1', 'sourced')).toBe(sourcedAdd);
    expect(mine.team.hm_screens.count).toBe(1);
    expect(mine.team.sourced.count).toBe(sourcedAdd);
    expect(mine.recentRowKinds?.['jb-1']).toBe('sourcer');
  });

  it('gives someone with an old Sourced-channel credit a row with the HM screen credited this period', () => {
    const history = [sourcedInJanuary()];
    const report = measure(data('Applied (Job Board)', 'jb-1', history), selected, { users });
    expect(report.rows.map(r => [r.key, r.kind])).toEqual([['jb-1', 'sourcer']]);
    expect(count(report, 'jb-1', 'hm_screens')).toBe(1);
    // Her Job Board credit this period is not a sourced add.
    expect(count(report, 'jb-1', 'sourced')).toBe(0);
    expect(count(report, 'jb-1', 'screens')).toBe(1);
    expect(report.recentRowKinds?.['jb-1']).toBe('sourcer');
    expect(report.sourcerIds).toBeUndefined();
  });

  it('shrinks Unattributed by what her row now holds, keeps the team totals, and counts the HM screen once', () => {
    const plain = measure(data('Applied (Job Board)'), RANGE_NOW, { users });
    const report = measure(data('Applied (Job Board)', 'jb-1', [sourcedInJanuary()]), RANGE_NOW, { users });
    expect(report.rows.map(r => [r.key, r.kind])).toEqual([['rec-1', 'recruiter'], ['rec-2', 'recruiter'], ['jb-1', 'sourcer']]);
    // The HM screen is rec-1's (credited recruiter) and Jo's (source credit), once in the team.
    expect(count(report, 'rec-1', 'hm_screens')).toBe(1);
    expect(count(report, 'jb-1', 'hm_screens')).toBe(1);
    expect(report.team.hm_screens.count).toBe(1);
    expect(rowOf(report, UNATTRIBUTED_ROW_KEY)).toBeUndefined();
    // The January application is in no period, so the team is the same with or without it.
    expect(report.team).toEqual(plain.team);
  });

  it('gives a Juicebox-matched person a row in the window Juicebox matched them in', () => {
    // On the board: under a selection of her, her credits give her a row in both windows anyway.
    const range = measure(data('Applied (Job Board)'), RANGE_NOW, { users, sourcerIds: ['jb-1'] });
    expect(rowOf(range, 'jb-1')?.kind).toBe('sourcer');
    expect(count(range, 'jb-1', 'hm_screens')).toBe(1);
    // Outreach in the range only: the recent weeks do not take her.
    expect(range.recentRowKinds?.['jb-1']).toBeUndefined();
    const recent = measure(data('Applied (Job Board)'), RANGE_NOW, { users, recentSourcerIds: ['jb-1'] });
    expect(recent.recentRowKinds?.['jb-1']).toBe('sourcer');
    expect(rowOf(recent, 'jb-1')).toBeUndefined();
  });

  it('asks who sources of the store before the Sources filter, so a Referral pick keeps her credited referral', () => {
    const store = data('Referral', 'jb-1', [sourcedInJanuary()]);
    const referralOnly = { ...RANGE_NOW, sources: ['Referral'] };
    const view = applySourceFilter(store, referralOnly.sources);
    expect(view.candidates.map(c => c.candidate_id)).toEqual(['j2']);
    const established = [...establishedSourcerIdsOf(store.candidates)];
    expect(established).toEqual(['jb-1']);

    const report = measure(view, referralOnly, { users, establishedSourcerIds: established });
    expect(rowOf(report, 'jb-1')?.kind).toBe('sourcer');
    expect(count(report, 'jb-1', 'hm_screens')).toBe(1);
    expect(count(report, 'rec-1', 'hm_screens')).toBe(1);
    expect(report.team.hm_screens.count).toBe(1);
    // The filtered rows alone hold only her referral: asked of them, she would lose the row.
    // A referral is never a sourced add, so the team's sourced count is 0 either way.
    const fromView = measure(view, referralOnly, { users });
    expect(rowOf(fromView, 'jb-1')).toBeUndefined();
    expect(report.team.sourced.count).toBe(0);
    expect(fromView.team).toEqual(report.team);
    // Under her selection the referral hire's HM screen stays in view.
    const mine = measure(view, { ...referralOnly, recruiterIds: ['jb-1'] }, { users, establishedSourcerIds: established });
    expect(mine.team.hm_screens.count).toBe(1);
  });

  describe('a credit with no channel the ATS named does not show someone sources', () => {
    // How Greenhouse rows reach the app: the backfill stores source "Other"
    // and raw_source null when Greenhouse sent no source, and source_type null
    // when it sent no type. Normalization then files a credited application
    // as Sourced, because the credit is all it has.
    const ghRow = (id: string, fields: Partial<Candidate>) => cand({
      candidate_id: id, req_id: 'r1', applied_at: new Date(2026, 0, 5), sourced_by_id: 'jb-1',
      source: 'Other', raw_source: undefined, source_type: null, ...fields,
    });
    const enriched = (rows: Candidate[]) => normalizeSources(rows).candidates;

    it('reads a credited no-source row as Sourced, yet leaves its credited person out', () => {
      const [row] = enriched([ghRow('old', {})]);
      expect(row.normalized_source_category).toBe('Sourced');
      expect([...establishedSourcerIdsOf([row])]).toEqual([]);
      // The webhook leaves source unset: the same answer.
      expect([...establishedSourcerIdsOf(enriched([ghRow('old', { source: undefined as unknown as Candidate['source'] })]))]).toEqual([]);
      // A source Greenhouse named "Other", with its type: Unknown, and out.
      const [other] = enriched([ghRow('old', { raw_source: 'Other', source_type: 'Other' })]);
      expect(other.normalized_source_category).toBe('Unknown');
      expect([...establishedSourcerIdsOf([other])]).toEqual([]);
    });

    it.each([
      ['source type Prospecting', { raw_source: 'LinkedIn', source_type: 'Prospecting' }],
      ['a source named for prospecting', { source: 'LinkedIn (Prospecting)' as Candidate['source'] }],
      ['a prospect with no named source', { is_prospect: true }],
    ] as const)('counts %s as sourcing', (_label, fields) => {
      const [row] = enriched([ghRow('old', fields)]);
      expect(row.normalized_source_category).toBe('Sourced');
      expect([...establishedSourcerIdsOf([row])]).toEqual(['jb-1']);
    });

    it('gives someone credited only on no-source rows no row on the board; their selection keeps their HM screen', () => {
      const plain = measure(data('Unknown'), RANGE_NOW, { users });
      const store = data('Unknown', 'jb-1', enriched([ghRow('old', {})]));
      // The HM screen's application is itself a credited no-source row, added
      // before the range: rule a (adds in the range) does not apply, and rule
      // c must not take a no-source credit as sourcing. (An add in the range
      // still gives rule a its row, as before rule c existed.)
      store.candidates[1] = enriched([ghRow('j2', { applied_at: new Date(2026, 6, 1) })])[0];
      expect(store.candidates[1].normalized_source_category).toBe('Sourced');
      const report = measure(store, RANGE_NOW, { users, establishedSourcerIds: [...establishedSourcerIdsOf(store.candidates)] });
      expect(rowOf(report, 'jb-1')).toBeUndefined();
      expect(report.recentRowKinds?.['jb-1']).toBeUndefined();
      expect(count(report, 'rec-1', 'hm_screens')).toBe(1);
      expect(count(report, UNATTRIBUTED_ROW_KEY, 'screens')).toBe(1);
      expect(report.notes.downstreamOnSourcerRows.hm_screens).toBe(0);
      // Team totals unchanged (sourced aside: that add now sits before the range).
      for (const m of ['screens', 'hm_screens', 'full_loops', 'offers', 'hires'] as const) expect(report.team[m]).toEqual(plain.team[m]);
      // The explicit ask: selected, the HM screen credited to them stays in view.
      const mine = measure(store, selected, { users });
      expect(mine.rows.map(r => [r.key, r.kind])).toEqual([['jb-1', 'sourcer']]);
      expect(count(mine, 'jb-1', 'hm_screens')).toBe(1);
      expect(mine.team.hm_screens.count).toBe(1);
    });

    it('rule a takes only sourced adds: a credited add with no named source is not one, a Prospecting add is (owner\'s rule, 2026-10-10)', () => {
      // An established sourcer (Prospecting in January) whose adds this period
      // came through Greenhouse with no named source: the credit may be the
      // person who loaded them, so they are not sourced adds and give no row.
      const store = { requisitions, events: [] as Event[], candidates: enriched([
        ghRow('old', { raw_source: 'LinkedIn', source_type: 'Prospecting' }),
        ghRow('a1', { applied_at: sep(2) }),
        ghRow('a2', { applied_at: sep(3) }),
      ]) };
      const established = [...establishedSourcerIdsOf(store.candidates)];
      expect(established).toEqual(['jb-1']);
      const team = measure(store, RANGE_NOW, { users, establishedSourcerIds: established });
      expect(rowOf(team, 'jb-1')).toBeUndefined();
      expect(team.team.sourced.count).toBe(0);
      const mine = measure(store, selected, { users, establishedSourcerIds: established });
      expect(mine.team.sourced.count).toBe(0);
      // The same adds filed under Prospecting are hers, and give her the row.
      const named = { ...store, candidates: enriched([
        ghRow('old', { raw_source: 'LinkedIn', source_type: 'Prospecting' }),
        ghRow('a1', { applied_at: sep(2), raw_source: 'Indeed', source_type: 'Prospecting' }),
        ghRow('a2', { applied_at: sep(3), is_prospect: true }),
      ]) };
      const sourced = measure(named, RANGE_NOW, { users, establishedSourcerIds: established });
      expect(rowOf(sourced, 'jb-1')?.kind).toBe('sourcer');
      expect(count(sourced, 'jb-1', 'sourced')).toBe(2);
    });

    it('still gives a prospect\'s credited person a row with the HM screen', () => {
      const store = data('Unknown', 'jb-1', enriched([ghRow('old', { is_prospect: true })]));
      const report = measure(store, selected, { users });
      expect(report.rows.map(r => [r.key, r.kind])).toEqual([['jb-1', 'sourcer']]);
      expect(count(report, 'jb-1', 'hm_screens')).toBe(1);
    });
  });

  it('never seeds a recruiter row, a departed person or a placeholder, whatever they sourced', () => {
    const asRecruiter = measure(data('Applied (Job Board)', 'rec-2', [sourcedInJanuary('rec-2')]), RANGE_NOW, { users });
    expect(rowOf(asRecruiter, 'rec-2')?.kind).toBe('recruiter');
    for (const id of ['departed', 'gh-recruiter-unknown']) {
      const report = measure(data('Sourced', id, [sourcedInJanuary(id)]), RANGE_NOW, { users, establishedSourcerIds: [id] });
      expect(rowOf(report, id)).toBeUndefined();
      expect(report.team.hm_screens.count).toBe(1);
    }
  });
});

describe('footnotes follow the Recruiters filter and carry their rows', () => {
  const data = () => {
    const d = mainData();
    d.candidates.push(
      // rec-2's offer decided with no extended date (c19 is rec-1's), and two undated sourced adds.
      cand({ candidate_id: 'n1', req_id: 'r2', offer_declined_at: sep(3) }),
      cand({ candidate_id: 'n2', req_id: 'r1', applied_at: null, sourced_by_id: 'src-1', normalized_source_category: 'Sourced', source_type: 'Prospecting' }),
      cand({ candidate_id: 'n3', req_id: 'r1', applied_at: null, sourced_by_id: 'rec-2', normalized_source_category: 'Sourced', source_type: 'Prospecting' }),
    );
    // An interview the calendar cannot place, on each recruiter's req.
    d.events.push(
      { ...interview('u1', 'c1', 'r1', 'SCREEN', sep(2)), to_stage: null, event_type: EventType.INTERVIEW_COMPLETED },
      { ...interview('u2', 'c6', 'r2', 'SCREEN', sep(2)), to_stage: null, event_type: EventType.INTERVIEW_COMPLETED },
    );
    return d;
  };

  it('counts everyone\'s items with no filter, each with its rows', () => {
    const report = measure(data());
    expect(report.notes.offersWithoutDate).toBe(2); // c19, n1
    expect(report.notes.refs!.offersWithoutDate.map(r => r.candidateId).sort()).toEqual(['c19', 'n1']);
    expect(report.notes.refs!.offersWithoutDate.find(r => r.candidateId === 'n1')!.at).toBe(sep(3).getTime());
    expect(report.notes.sourcedWithoutAddDate).toBe(2);
    expect(report.notes.unplacedInterviews).toBe(2);
    expect(report.notes.refs!.unplacedInterviews.map(r => r.eventId).sort()).toEqual(['u1', 'u2']);
    expect(report.notes.refs!.screensMultiCredited.map(i => report.visits[i].candidateId)).toEqual(['c4']);
    expect(report.notes.refs!.screensWithoutRowCredit.map(i => report.visits[i].candidateId).sort()).toEqual(['c3', 'c5']);
    expect(report.notes.refs!.sourcedUncreditedChannelSourced.map(r => r.candidateId)).toEqual(['c18']);
    expect(report.notes.refs!.unscoredReqIds.length).toBe(report.unscoredReqsInScope);
  });

  it('counts only the selected people\'s items under the Recruiters filter', () => {
    const report = measure(data(), { ...RANGE_NOW, recruiterIds: ['rec-2'] });
    expect(report.notes.refs!.offersWithoutDate.map(r => r.candidateId)).toEqual(['n1']);
    expect(report.notes.offersWithoutDate).toBe(1);
    expect(report.notes.refs!.sourcedWithoutAddDate.map(r => r.candidateId)).toEqual(['n3']);
    expect(report.notes.refs!.unplacedInterviews.map(r => r.eventId)).toEqual(['u2']);
    expect(report.notes.refs!.sourcedUncreditedChannelSourced).toEqual([]); // c18 is rec-1's
    expect(report.notes.refs!.unscoredReqIds).toEqual(['r2']);
    expect(report.unscoredReqsInScope).toBe(1);
  });
});

describe('full loops are known from the full store\'s finals', () => {
  it('reads the main thread\'s FINAL flag, not the slice', () => {
    const slice = { requisitions, candidates: [], events: [] as Event[] };
    const stages = { SCREEN: true, HM_SCREEN: true, ONSITE: false };
    expect(measure(slice, RANGE_NOW, { interviewStages: stages }).recorded.full_loops).toBe(false);
    const report = measure(slice, RANGE_NOW, { interviewStages: stages, finalInterviewsRecorded: true });
    expect(report.recorded.full_loops).toBe(true);
    expect(report.unknownNote).toBeNull();
    expect(report.team.full_loops.count).toBe(0);
  });
});

describe('the screen maturity window is worked out once per events array', () => {
  it('reuses it for a config that arrives as a fresh copy (the worker\'s structured clone)', () => {
    const data = mainData();
    const spy = jest.spyOn(metricsFilterRules, 'screenMaturityHoursFor');
    const copy = () => ({ ...CONFIG, stageMapping: JSON.parse(JSON.stringify(CONFIG.stageMapping)) });
    measure(data, RANGE_NOW, { config: copy() });
    measure(data, RANGE_PAST, { config: copy() });
    expect(spy).toHaveBeenCalledTimes(1);
    // A different mapping works it out again.
    measure(data, RANGE_NOW, { config: { ...CONFIG, stageMapping: { ...JSON.parse(JSON.stringify(CONFIG.stageMapping)), __test__: 'x' } } });
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

describe('Sourced is unknown, not 0, when no application records a source credit', () => {
  it('says so when no candidate carries one', () => {
    const data = { requisitions, candidates: [cand({ candidate_id: 'c1', req_id: 'r1' })], events: [] as Event[] };
    expect(measure(data).notes.sourceCreditRecorded).toBe(false);
    expect(measure(mainData()).notes.sourceCreditRecorded).toBe(true);
  });

  it('asks every candidate given, or the main thread\'s full-store flag', () => {
    // A credit on a req outside the role filter still shows the data records credits.
    const data = {
      requisitions: [...requisitions, req({ req_id: 'r3', recruiter_id: 'rec-1', function: 'Sales' as any })],
      candidates: [cand({ candidate_id: 'c1', req_id: 'r3', sourced_by_id: 'src-1' })],
      events: [] as Event[],
    };
    expect(measure(data, { ...RANGE_NOW, functions: ['Engineering'] }).notes.sourceCreditRecorded).toBe(true);
    const slice = { requisitions, candidates: [], events: [] as Event[] };
    expect(measure(slice, RANGE_NOW, { sourceCreditRecorded: true }).notes.sourceCreditRecorded).toBe(true);
  });
});
