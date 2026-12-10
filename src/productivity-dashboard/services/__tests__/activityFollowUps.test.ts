/**
 * buildActivityFollowUps — the scorecard, untouched and backlog rules the
 * Activity page kept, now over the page's range for scorecards. The cases
 * are the ones the old service was held to (CA1, CA6, CA7), restated here so
 * they outlive it.
 */

import { buildActivityFollowUps } from '../activityFollowUps';
import { CandidateDisposition, CanonicalStage, EventType } from '../../types/entities';
import type { Candidate, Event, Requisition } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';
import { ACTIVITY_LIST_LIMIT } from '../../types/recruiterProductivityTypes';
import { ASOF, MAPPING, ago, cand, card, evt, interview, req } from '../__fixtures__/productivityFixtures';

const DAY = 86_400_000;
/** The last 28 days to the clock: the old page's window. */
const LAST_28: MetricFilters = { dateRange: { startDate: ago(28), endDate: ASOF }, useWeighted: false, normalizeByLoad: false };

function followUps(
  data: { requisitions: Requisition[]; candidates: Candidate[]; events: Event[] },
  filters: MetricFilters = LAST_28,
  asOf: Date = ASOF,
  countScorecardOnlyInterviews?: boolean,
) {
  return buildActivityFollowUps({
    requisitions: data.requisitions,
    candidates: data.candidates,
    events: data.events,
    filters,
    asOf,
    range: { start: filters.dateRange.startDate.getTime(), end: filters.dateRange.endDate.getTime() },
    stageMapping: MAPPING,
    countScorecardOnlyInterviews,
  });
}

describe('scorecards owed', () => {
  const requisitions = [req({ req_id: 'r1', recruiter_id: 'rec-1' })];
  const candidates = [cand({ candidate_id: 'c1', req_id: 'r1', current_stage: CanonicalStage.ONSITE })];
  const sitting = (id: string, candidateId: string, at: Date, interviewers: string[] | null, step: number | null = 501, stage: 'SCREEN' | 'ONSITE' = 'ONSITE') =>
    interview(id, candidateId, 'r1', stage, at, { interviewers, step });
  const scorecard = (id: string, candidateId: string, at: Date, interviewer: string | null, step: number | null = 501) =>
    card(id, candidateId, 'r1', at, interviewer, step);

  it('does not chase a scorecard inside the 48-hour grace, and says it is not due yet', () => {
    const f = followUps({ requisitions, candidates, events: [sitting('e1', 'c1', ago(1), ['hm-1'])] });
    expect(f.scorecards.owed).toBe(0);
    expect(f.scorecards.notDue).toBe(1);
    expect(f.scorecards.notDueRefs).toEqual([{ candidateId: 'c1', at: ago(1).getTime(), eventId: 'e1', stage: 'ONSITE' }]);
  });

  it('chases a scorecard once the interview is older than the grace and none was submitted', () => {
    const f = followUps({ requisitions, candidates, events: [sitting('e1', 'c1', ago(8), ['hm-1'])] });
    expect(f.scorecards.owed).toBe(1);
    expect(f.scorecards.overdue).toBe(1);
    expect(f.scorecards.oldestOwedDays).toBe(8);
    expect(f.scorecards.chase[0]).toMatchObject({ interviewerId: 'hm-1', chaserId: 'rec-1', eventId: 'e1', reqId: 'r1', stage: 'ONSITE' });
  });

  it('clears a scorecard filed within 48 hours, and one filed later is in but late', () => {
    expect(followUps({ requisitions, candidates, events: [sitting('e1', 'c1', ago(8), ['hm-1']), scorecard('e2', 'c1', ago(7), 'hm-1')] }).scorecards)
      .toMatchObject({ owed: 0, late: 0 });
    const late = followUps({ requisitions, candidates, events: [sitting('e1', 'c1', ago(10), ['hm-1']), scorecard('e2', 'c1', ago(3), 'hm-1')] });
    expect(late.scorecards).toMatchObject({ owed: 0, late: 1 });
    expect(late.scorecards.lateRefs[0]).toMatchObject({ candidateId: 'c1', at: ago(3).getTime() });
  });

  it('reports an interview that names no interviewer as unchecked, never owed', () => {
    const events = [
      evt({ event_id: 'e1', candidate_id: 'c1', req_id: 'r1', event_type: EventType.INTERVIEW_COMPLETED, event_at: ago(4) }),
      evt({ event_id: 'e2', candidate_id: 'c1', req_id: 'r1', event_type: EventType.FEEDBACK_SUBMITTED, event_at: ago(1) }),
    ];
    const f = followUps({ requisitions, candidates, events });
    expect(f.scorecards).toMatchObject({ owed: 0, unchecked: 1, sittingsHeld: 1, interviewerMetadataAvailable: false });
    expect(f.scorecards.uncheckedRefs[0]).toMatchObject({ candidateId: 'c1', at: ago(4).getTime() });
  });

  it('never lets one application\'s scorecard clear another application\'s', () => {
    const two = [...candidates, cand({ candidate_id: 'c2', req_id: 'r1', current_stage: CanonicalStage.ONSITE })];
    const sittings = [sitting('e1', 'c1', ago(4), ['hm-1']), sitting('e2', 'c2', ago(4), ['hm-1'])];
    expect(followUps({ requisitions, candidates: two, events: sittings }).scorecards.owed).toBe(2);
    const f = followUps({ requisitions, candidates: two, events: [...sittings, scorecard('fb', 'c1', ago(3), 'hm-1')] });
    expect(f.scorecards.owed).toBe(1);
    expect(f.scorecards.chase.map(c => c.candidateId)).toEqual(['c2']);
  });

  it('lets one scorecard back one sitting when the same step repeats', () => {
    const f = followUps({ requisitions, candidates, events: [sitting('e1', 'c1', ago(10), ['hm-1']), sitting('e2', 'c1', ago(5), ['hm-1']), scorecard('fb', 'c1', ago(4), 'hm-1')] });
    expect(f.scorecards.owed).toBe(1);
    expect(f.scorecards.chase[0].interviewAt).toBe(ago(10).getTime());
  });

  it('lets a card filed 12 hours before the sitting started back it, and not one filed 2 days before', () => {
    const start = ago(5);
    const early = (hours: number) => new Date(start.getTime() - hours * 3_600_000);
    expect(followUps({ requisitions, candidates, events: [sitting('e1', 'c1', start, ['hm-1']), scorecard('fb', 'c1', early(12), 'hm-1')] }).scorecards.owed).toBe(0);
    expect(followUps({ requisitions, candidates, events: [sitting('e1', 'c1', start, ['hm-1']), scorecard('fb', 'c1', early(48), 'hm-1')] }).scorecards.owed).toBe(1);
  });

  it('treats a sitting whose missing card may be one that names nobody as unchecked, not owed', () => {
    const f = followUps({ requisitions, candidates, events: [sitting('e1', 'c1', ago(10), ['hm-1']), sitting('e2', 'c1', ago(6), ['hm-1']), scorecard('fb', 'c1', ago(5), null)] });
    expect(f.scorecards).toMatchObject({ owed: 0, unchecked: 2, late: 0 });
  });

  it('checks recruiter screens too, and names the missing interviewer', () => {
    const events = [sitting('s1', 'c1', ago(5), ['rec-1'], 300, 'SCREEN')];
    expect(followUps({ requisitions, candidates, events }).scorecards.chase[0].interviewerId).toBe('rec-1');
    expect(followUps({ requisitions, candidates, events: [...events, scorecard('fb', 'c1', ago(5), 'rec-1', 300)] }).scorecards.owed).toBe(0);
  });

  it('reads only the sittings held in the range', () => {
    const events = [sitting('old', 'c1', ago(40), ['hm-1'], 1), sitting('new', 'c1', ago(8), ['hm-1'], 2)];
    const f = followUps({ requisitions, candidates, events });
    expect(f.scorecards.owed).toBe(1);
    expect(f.scorecards.chase[0].eventId).toBe('new');
    const wide = followUps({ requisitions, candidates, events }, { ...LAST_28, dateRange: { startDate: ago(60), endDate: ASOF } });
    expect(wide.scorecards.owed).toBe(2);
  });

  it('does not count a card filed after the clock as in', () => {
    const f = followUps({ requisitions, candidates, events: [sitting('e1', 'c1', ago(8), ['hm-1']), scorecard('fb', 'c1', new Date(ASOF.getTime() + DAY), 'hm-1')] });
    expect(f.scorecards.owed).toBe(1);
  });

  it('under the Recruiters filter reads only the reqs the selected people own', () => {
    const reqs = [...requisitions, req({ req_id: 'r2', recruiter_id: 'rec-2' })];
    const two = [...candidates, cand({ candidate_id: 'c2', req_id: 'r2', current_stage: CanonicalStage.ONSITE })];
    const events = [sitting('e1', 'c1', ago(8), ['hm-1']), interview('e2', 'c2', 'r2', 'ONSITE', ago(8), { interviewers: ['hm-1'], step: 501 })];
    expect(followUps({ requisitions: reqs, candidates: two, events }).scorecards.owed).toBe(2);
    const own = followUps({ requisitions: reqs, candidates: two, events }, { ...LAST_28, recruiterIds: ['rec-2'] });
    expect(own.scorecards.owed).toBe(1);
    expect(own.scorecards.chase[0].chaserId).toBe('rec-2');
  });

  it('also lists every owed card on any req, before the filters cut the reqs, and counts nothing from that list', () => {
    const reqs = [...requisitions, req({ req_id: 'r2', recruiter_id: 'rec-2', hiring_manager_id: 'hm-2', business_unit: 'Other' })];
    const two = [...candidates, cand({ candidate_id: 'c2', req_id: 'r2', current_stage: CanonicalStage.ONSITE })];
    const events = [
      sitting('e1', 'c1', ago(8), ['hm-1']),
      interview('e2', 'c2', 'r2', 'ONSITE', ago(10), { interviewers: ['hm-9'], step: 501 }),
      // Outside the range: in neither list.
      interview('old', 'c2', 'r2', 'ONSITE', ago(40), { interviewers: ['hm-9'], step: 7 }),
      // On r2 too: not due yet, no interviewer named, and a card filed late.
      interview('n2', 'c2', 'r2', 'ONSITE', ago(1), { interviewers: ['hm-9'], step: 8 }),
      interview('u2', 'c2', 'r2', 'ONSITE', ago(5), { interviewers: null, step: 9 }),
      interview('l2', 'c2', 'r2', 'ONSITE', ago(12), { interviewers: ['hm-9'], step: 10 }),
      card('lc', 'c2', 'r2', ago(6), 'hm-9', 10),
    ];
    const whole = followUps({ requisitions: reqs, candidates: two, events });
    expect(whole.scorecards).toMatchObject({ owed: 2, sittingsHeld: 5, unchecked: 1, notDue: 1, late: 1 });
    for (const filters of [{ recruiterIds: ['rec-1'] }, { hiringManagerIds: ['hm-1'] }, { businessUnits: ['BU'] }]) {
      const f = followUps({ requisitions: reqs, candidates: two, events }, { ...LAST_28, ...filters });
      expect(f.scorecards.owedRows.map(row => row.eventId)).toEqual(['e1']);
      // Nothing on r2 is counted: held, unchecked, not due and late are r1's alone.
      expect(f.scorecards).toMatchObject({ owed: 1, sittingsHeld: 1, unchecked: 0, notDue: 0, late: 0, oldestOwedDays: 8 });
      // r2's card is outside these filters, still listed, with its own chaser; longest wait first.
      expect(f.scorecards.owedRowsAllReqs!.map(row => [row.eventId, row.chaserId])).toEqual([['e2', 'rec-2'], ['e1', 'rec-1']]);
      expect(f.scorecards.owedRowsAllReqs).toEqual(whole.scorecards.owedRowsAllReqs);
    }
    // With no filter the two lists are the same cards.
    expect(whole.scorecards.owedRows).toEqual(whole.scorecards.owedRowsAllReqs);
  });
});

describe('untouched candidates', () => {
  const requisitions = [req({ req_id: 'r1', recruiter_id: 'rec-1' })];
  const later = (days: number) => new Date(ASOF.getTime() + days * DAY);

  it('buckets active candidates by the most recent of event, stage entry and applied', () => {
    const candidates = [
      cand({ candidate_id: 'a', req_id: 'r1', current_stage: CanonicalStage.SCREEN, current_stage_entered_at: ago(3), applied_at: ago(40) }),
      cand({ candidate_id: 'b', req_id: 'r1', current_stage: CanonicalStage.SCREEN, current_stage_entered_at: ago(10), applied_at: ago(40) }),
      cand({ candidate_id: 'c', req_id: 'r1', current_stage: CanonicalStage.ONSITE, current_stage_entered_at: ago(20), applied_at: ago(40) }),
      cand({ candidate_id: 'd', req_id: 'r1', current_stage: CanonicalStage.ONSITE, current_stage_entered_at: ago(60), applied_at: ago(90) }),
    ];
    const events = [evt({ event_id: 'e1', candidate_id: 'd', req_id: 'r1', event_type: EventType.NOTE_ADDED, event_at: ago(1) })];
    const f = followUps({ requisitions, candidates, events });
    const sizes = Object.fromEntries(Object.entries(f.untouched.buckets).map(([k, v]) => [k, v.length]));
    expect(sizes).toEqual({ lt7: 2, d7to14: 1, d14to30: 1, d30plus: 0 });
    expect(f.untouched.count).toBe(1);
    expect(f.untouched.nudges[0].candidateId).toBe('c');
  });

  it('leaves out APPLIED (the backlog owns it) and candidates with no timestamp', () => {
    const candidates = [
      cand({ candidate_id: 'a', req_id: 'r1', applied_at: ago(40), current_stage_entered_at: ago(40) }),
      cand({ candidate_id: 'b', req_id: 'r1', current_stage: CanonicalStage.SCREEN, current_stage_entered_at: ago(40), applied_at: ago(50) }),
      cand({ candidate_id: 'blank', req_id: 'r1', current_stage: CanonicalStage.SCREEN, current_stage_entered_at: null, applied_at: null }),
    ];
    const f = followUps({ requisitions, candidates, events: [] });
    expect(f.untouched.count).toBe(1);
    expect(f.untouched.nudges.map(n => n.candidateId)).toEqual(['b']);
  });

  it('keeps a booking for later out of activity, and names the earliest one (CA6)', () => {
    const waiting = cand({ candidate_id: 'c1', req_id: 'r1', current_stage: CanonicalStage.FINAL, current_stage_entered_at: ago(20), applied_at: ago(20) });
    const booking = (id: string, at: Date) => evt({ event_id: id, candidate_id: 'c1', req_id: 'r1', event_type: EventType.INTERVIEW_SCHEDULED, to_stage: CanonicalStage.FINAL, event_at: at });
    const f = followUps({ requisitions, candidates: [waiting], events: [booking('b1', later(15)), booking('b2', later(4))] });
    expect(f.untouched.count).toBe(1);
    expect(f.untouched.nudges[0]).toMatchObject({ daysSinceActivity: 20, lastEventType: null, scheduledFor: later(4).getTime() });
    expect(f.untouched.refs[0].reason).toMatch(/^Interview scheduled for /);
    // Once the slot has passed it is activity.
    expect(followUps({ requisitions, candidates: [waiting], events: [booking('b1', ago(1))] }).untouched.count).toBe(0);
  });

  it('never dates last activity after the clock it is given', () => {
    const c = cand({ candidate_id: 'c1', req_id: 'r1', current_stage: CanonicalStage.SCREEN, current_stage_entered_at: ago(1), applied_at: ago(40) });
    const f = followUps({ requisitions, candidates: [c], events: [] }, LAST_28, ago(20));
    expect(f.untouched.nudges[0].lastActivityAt).toBe(ago(40).getTime());
  });

  it('ignores closed reqs and closed applications', () => {
    const reqs = [...requisitions, req({ req_id: 'r2', recruiter_id: 'rec-1', status: 'Closed' as any })];
    const candidates = [
      cand({ candidate_id: 'a', req_id: 'r2', current_stage: CanonicalStage.SCREEN, current_stage_entered_at: ago(40) }),
      cand({ candidate_id: 'b', req_id: 'r1', current_stage: CanonicalStage.SCREEN, current_stage_entered_at: ago(40), disposition: CandidateDisposition.Rejected }),
    ];
    expect(followUps({ requisitions: reqs, candidates, events: [] }).untouched.count).toBe(0);
  });

  it('caps the nudge list and keeps the count whole', () => {
    const candidates = Array.from({ length: ACTIVITY_LIST_LIMIT + 5 }, (_, i) =>
      cand({ candidate_id: `c${i}`, req_id: 'r1', current_stage: CanonicalStage.SCREEN, current_stage_entered_at: ago(20 + i), applied_at: ago(400) }));
    const f = followUps({ requisitions, candidates, events: [] });
    expect(f.untouched.count).toBe(ACTIVITY_LIST_LIMIT + 5);
    expect(f.untouched.nudges).toHaveLength(ACTIVITY_LIST_LIMIT);
    expect(f.untouched.nudges[0].daysSinceActivity).toBe(20 + ACTIVITY_LIST_LIMIT + 4);
  });
});

describe('applications waiting', () => {
  const requisitions = [req({ req_id: 'r1', recruiter_id: 'rec-1' }), req({ req_id: 'r2', recruiter_id: 'rec-2' })];

  it('counts applications in APPLIED older than seven days, falling back to the stage entry, per req', () => {
    const candidates = [
      cand({ candidate_id: 'a', req_id: 'r1', applied_at: ago(2) }),
      cand({ candidate_id: 'b', req_id: 'r1', applied_at: ago(9) }),
      cand({ candidate_id: 'c', req_id: 'r2', applied_at: null, current_stage_entered_at: ago(20) }),
      cand({ candidate_id: 'd', req_id: 'r2', applied_at: null, current_stage_entered_at: null }),
    ];
    const f = followUps({ requisitions, candidates, events: [] });
    expect(f.backlog.count).toBe(2);
    expect(f.backlog.oldestWaitingDays).toBe(20);
    expect(f.backlog.reqs.map(r => [r.reqId, r.appliedNow, r.backlog, r.oldestCandidateId])).toEqual([
      ['r1', 2, 1, 'b'],
      ['r2', 2, 1, 'c'],
    ]);
    // Null stays null: an application with no date is in the bin, not the backlog.
    expect(f.backlog.reqs[1].appliedNowRefs.map(r => r.at)).toEqual([ago(20).getTime(), null]);
  });
});

describe('interviews recorded by scorecard, not scheduled in Greenhouse', () => {
  const requisitions = [req({ req_id: 'r1', recruiter_id: 'rec-1' })];
  const candidates = [cand({ candidate_id: 'c1', req_id: 'r1', current_stage: CanonicalStage.ONSITE })];
  // A card with no sitting to answer: the interview it records was never booked.
  const recordedCard = evt({
    event_id: 'k1', candidate_id: 'c1', req_id: 'r1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'ONSITE', event_at: ago(3),
    metadata_json: JSON.stringify({ interviewer_id: 'hm-1', gh_interview_id: 700, interviewed_at: ago(4).toISOString() }),
  });

  it('counts the recorded sitting as held with its card in: nothing owed, nothing unchecked', () => {
    const f = followUps({ requisitions, candidates, events: [recordedCard] });
    expect(f.scorecards).toMatchObject({ sittingsHeld: 1, owed: 0, late: 0, unchecked: 0 });
  });

  it('is never late: the card is the only record of the interview, and its day is a placeholder noon', () => {
    const filedLongAfter = evt({
      event_id: 'k2', candidate_id: 'c1', req_id: 'r1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'ONSITE', event_at: ago(3),
      metadata_json: JSON.stringify({ interviewer_id: 'hm-1', gh_interview_id: 700, interviewed_at: ago(12).toISOString() }),
    });
    const f = followUps({ requisitions, candidates, events: [filedLongAfter] });
    expect(f.scorecards).toMatchObject({ sittingsHeld: 1, owed: 0, late: 0, lateRefs: [] });
  });

  it('counts no sitting when the organization turns the rule off; an unset key means on', () => {
    expect(followUps({ requisitions, candidates, events: [recordedCard] }, LAST_28, ASOF, false).scorecards.sittingsHeld).toBe(0);
    expect(followUps({ requisitions, candidates, events: [recordedCard] }, LAST_28, ASOF, undefined).scorecards.sittingsHeld).toBe(1);
  });
});
