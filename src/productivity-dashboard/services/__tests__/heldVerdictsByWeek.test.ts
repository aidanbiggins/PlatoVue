/**
 * Role history's Held cells: each held interview's panel verdict, week by week.
 *
 * heldVerdictsByWeek reads the same loops buildPipelineReviewWeeks counts
 * (heldLoopsByWeek), so a week's verdicts always number its Held count, and
 * the drawer's rows behind the cell carry the same panels
 * (EvidenceRow.interviewRounds). The verdict is the calendar card's agreement
 * rule; nothing here is a pass threshold.
 */
import { CandidateDisposition, EventType, type Candidate, type Event, type Requisition, type User } from '../../types/entities';
import type { InterviewStepMap } from '../../types/config';
import { buildPipelineReviewWeeks, heldVerdictsByWeek, pipelineReviewCellRows, type PipelineReviewHeldVerdicts } from '../pipelineReviewService';
import { heldVerdictOf, type HeldVerdictKind } from '../panelScorecards';

const ASOF = new Date(2026, 10, 11, 12); // Wed Nov 11 2026, noon local: the week of Nov 9 is partial
const at = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute);

let seq = 0;
function sitting(type: EventType, o: { candidate: string; req?: string; stage: string; start: Date; interviewers: string[]; step: number; kit?: string }): Event {
  const end = new Date(o.start.getTime() + 45 * 60000);
  return {
    event_id: `iv-${++seq}`, candidate_id: o.candidate, req_id: o.req ?? 'r1', event_type: type, from_stage: null, to_stage: o.stage,
    actor_user_id: 'u-coord', event_at: type === EventType.INTERVIEW_SCHEDULED ? o.start : end,
    metadata_json: JSON.stringify({
      interview_name: o.kit ?? 'Technical Interview', gh_interview_id: o.step, interviewer_ids: o.interviewers, responses: {},
      reschedule_count: 0, started_at: o.start.toISOString(), ended_at: end.toISOString(), duration_min: 45,
    }),
  } as Event;
}
const booked = (o: Parameters<typeof sitting>[1]) => sitting(EventType.INTERVIEW_SCHEDULED, o);
const completed = (o: Parameters<typeof sitting>[1]) => sitting(o.stage === 'SCREEN' ? EventType.SCREEN_COMPLETED : EventType.INTERVIEW_COMPLETED, o);

function card(o: { candidate: string; req?: string; interviewer: string; step: number; filed: Date; rec?: string | null }): Event {
  return {
    event_id: `card-${++seq}`, candidate_id: o.candidate, req_id: o.req ?? 'r1', event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: null,
    actor_user_id: o.interviewer, event_at: o.filed,
    metadata_json: JSON.stringify({ interviewer_id: o.interviewer, gh_interview_id: o.step, ...(o.rec === null ? {} : { overall_recommendation: o.rec ?? 'yes' }) }),
  } as Event;
}

/** A card that is the only record of its interview (scorecard-only), naming the day it was held. */
function recordedCard(o: { candidate: string; interviewer: string; step: number; stage: string; kit: string; filed: Date; interviewed: Date; rec: string }): Event {
  return {
    event_id: `rcard-${++seq}`, candidate_id: o.candidate, req_id: 'r1', event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: o.stage,
    actor_user_id: o.interviewer, event_at: o.filed,
    metadata_json: JSON.stringify({ interviewer_id: o.interviewer, gh_interview_id: o.step, interview_name: o.kit, overall_recommendation: o.rec, interviewed_at: o.interviewed.toISOString() }),
  } as Event;
}

/** The kit booked on another application (cancelled, no stage): a card for it is an interview, not a review step. */
const kitBooked = (kit: string): Event => ({
  event_id: `kb-${++seq}`, candidate_id: 'c-elsewhere', req_id: 'r-elsewhere', event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: null,
  actor_user_id: 'u-coord', event_at: at(1, 5, 9), metadata_json: JSON.stringify({ interview_name: kit, cancelled_at: at(1, 4, 9).toISOString() }),
} as Event);

const requisitions = [
  { req_id: 'r1', req_number: 'JR1', req_title: 'Build Engineer', recruiter_id: 'u-rec', hiring_manager_id: 'u-hm', status: 'Open', opened_at: at(6, 1, 9), raw_data: {} },
  { req_id: 'r2', req_number: 'JR2', req_title: 'Field Technician', recruiter_id: 'u-rec', hiring_manager_id: 'u-hm', status: 'Open', opened_at: at(6, 1, 9), raw_data: {} },
] as unknown as Requisition[];

const cand = (id: string, extra: Partial<Candidate> = {}) => ({
  candidate_id: id, req_id: 'r1', current_stage: 'ONSITE', disposition: CandidateDisposition.Active, applied_at: at(9, 1, 9), ...extra,
} as unknown as Candidate);

const candidates = [
  cand('c1'), cand('c2'), cand('c3'),
  cand('c4', { disposition: CandidateDisposition.Rejected, rejected_at: at(11, 6, 9), current_stage: 'REJECTED' }),
  cand('c5'), cand('c6'), cand('c7'), cand('c8'), cand('c9', { req_id: 'r2' }), cand('c10'),
];

const users = [
  { user_id: 'p1', name: 'Pat One' }, { user_id: 'p2', name: 'Pat Two' }, { user_id: 'p3', name: 'Pat Three' },
  { user_id: 'p4', name: 'Pat Four' }, { user_id: 'p5', name: 'Pat Host' },
] as unknown as User[];

const HOSTED: InterviewStepMap = { 'candidate lunch': { milestone: 'ONSITE', scorecard: false, label: 'Candidate Lunch', decidedAt: '2026-11-01T00:00:00.000Z' } };

const events: Event[] = [
  // Week of Oct 26. c1: two yes-kind votes (strong yes, yes) on a booked slot.
  booked({ candidate: 'c1', stage: 'ONSITE', start: at(10, 27, 10), interviewers: ['p1', 'p2'], step: 10 }),
  card({ candidate: 'c1', interviewer: 'p1', step: 10, filed: at(10, 27, 15), rec: 'strong_yes' }),
  card({ candidate: 'c1', interviewer: 'p2', step: 10, filed: at(10, 27, 16), rec: 'yes' }),
  // c2: completed, the panel split.
  completed({ candidate: 'c2', stage: 'ONSITE', start: at(10, 28, 10), interviewers: ['p1', 'p2'], step: 11 }),
  card({ candidate: 'c2', interviewer: 'p1', step: 11, filed: at(10, 28, 15), rec: 'yes' }),
  card({ candidate: 'c2', interviewer: 'p2', step: 11, filed: at(10, 28, 16), rec: 'no' }),
  // c6: one onsite over two days across the week line (Sun Nov 1, Mon Nov 2): one loop, in the week it began.
  completed({ candidate: 'c6', stage: 'ONSITE', start: at(11, 1, 16), interviewers: ['p1'], step: 20 }),
  completed({ candidate: 'c6', stage: 'ONSITE', start: at(11, 2, 10), interviewers: ['p2'], step: 20 }),
  card({ candidate: 'c6', interviewer: 'p1', step: 20, filed: at(11, 2, 18), rec: 'no' }),
  card({ candidate: 'c6', interviewer: 'p2', step: 20, filed: at(11, 2, 19), rec: 'definitely_not' }),

  // Week of Nov 2. c3: one yes in, one card still owed; a hosted lunch the same day owes nothing.
  completed({ candidate: 'c3', stage: 'ONSITE', start: at(11, 3, 10), interviewers: ['p1', 'p2'], step: 30 }),
  card({ candidate: 'c3', interviewer: 'p1', step: 30, filed: at(11, 3, 15), rec: 'yes' }),
  completed({ candidate: 'c3', stage: 'ONSITE', start: at(11, 3, 12), interviewers: ['p5'], step: 31, kit: 'Candidate Lunch' }),
  // c4: screen held, no card, application rejected since: nothing owed, nothing coming.
  completed({ candidate: 'c4', stage: 'SCREEN', start: at(11, 4, 10), interviewers: ['p3'], step: 40 }),
  // c5: HM screen held, card owed on an open application.
  completed({ candidate: 'c5', stage: 'HM_SCREEN', start: at(11, 4, 11), interviewers: ['p4'], step: 50 }),
  // c10: HM screen held, a card filed with no recommendation.
  completed({ candidate: 'c10', stage: 'HM_SCREEN', start: at(11, 5, 11), interviewers: ['p4'], step: 51 }),
  card({ candidate: 'c10', interviewer: 'p4', step: 51, filed: at(11, 5, 15), rec: null }),
  // c9: another role, outside the group: counted nowhere.
  completed({ candidate: 'c9', req: 'r2', stage: 'ONSITE', start: at(11, 3, 10), interviewers: ['p1'], step: 90 }),
  card({ candidate: 'c9', req: 'r2', interviewer: 'p1', step: 90, filed: at(11, 3, 15), rec: 'yes' }),

  // Week of Nov 9 (partial). c8: screen, yes. c7: recorded by its card alone, no decision.
  completed({ candidate: 'c8', stage: 'SCREEN', start: at(11, 9, 10), interviewers: ['p3'], step: 60 }),
  card({ candidate: 'c8', interviewer: 'p3', step: 60, filed: at(11, 9, 15), rec: 'yes' }),
  recordedCard({ candidate: 'c7', interviewer: 'p3', step: 70, stage: 'SCREEN', kit: 'Phone Screen', filed: at(11, 10, 18), interviewed: at(11, 10, 12), rec: 'no_decision' }),
  kitBooked('Phone Screen'),
];

const inScope = new Set(['r1']);
const COLUMNS = ['screens', 'hmScreens', 'panels'] as const;
const kindsOf = (list: ReturnType<typeof heldVerdictOf>[] | null) => (list ? list.map(v => v.kind).sort() : null);
const weekOf = (verdicts: PipelineReviewHeldVerdicts[], month: number, day: number) => verdicts.find(w => w.weekStart.getMonth() === month - 1 && w.weekStart.getDate() === day)!;

describe('heldVerdictsByWeek', () => {
  const weeks = buildPipelineReviewWeeks(inScope, candidates, events, requisitions, ASOF, undefined, undefined, true, undefined, undefined, HOSTED);
  const verdicts = heldVerdictsByWeek(inScope, candidates, events, requisitions, ASOF, undefined, undefined, true, undefined, undefined, HOSTED);

  it('returns the same weeks as the table, and as many verdicts as each Held cell counts', () => {
    expect(verdicts.map(w => w.weekStart.getTime())).toEqual(weeks.map(w => w.weekStart.getTime()));
    for (let i = 0; i < weeks.length; i++) {
      for (const column of COLUMNS) {
        const count = weeks[i][column];
        expect(verdicts[i][column] === null ? null : verdicts[i][column]!.length).toBe(count);
      }
    }
    // Several weeks hold interviews, the partial one among them.
    const counted = weeks.filter(w => COLUMNS.some(c => (w[c] ?? 0) > 0));
    expect(counted.map(w => w.weekStart.getDate())).toEqual([26, 2, 9]);
    expect(weeks[weeks.length - 1].partial).toBe(true);
  });

  it('reads each panel by the calendar agreement rule', () => {
    expect(kindsOf(weekOf(verdicts, 10, 26).panels)).toEqual(['mixed', 'no', 'yes']);
    const nov2 = weekOf(verdicts, 11, 2);
    expect(kindsOf(nov2.panels)).toEqual(['yes']);
    expect(nov2.panels![0]).toMatchObject({ kind: 'yes', complete: false, seats: 2, yes: 1, owed: 1 });
    expect(kindsOf(nov2.screens)).toEqual(['none']);
    expect(nov2.screens![0]).toMatchObject({ complete: true, closed: 1, owed: 0 });
    expect(kindsOf(nov2.hmScreens)).toEqual(['none', 'waiting']);
    expect(nov2.hmScreens!.find(v => v.kind === 'none')).toMatchObject({ unrecorded: 1, complete: true });
    const partial = weekOf(verdicts, 11, 9);
    expect(kindsOf(partial.screens)).toEqual(['noDecision', 'yes']);
  });

  it('keeps a hosted sitting out of the seats, and a two-day loop whole in the week it began', () => {
    const nov2 = weekOf(verdicts, 11, 2).panels!;
    expect(nov2[0].seats).toBe(2); // p1 and p2; the lunch host is no seat
    const oct26 = weekOf(verdicts, 10, 26).panels!;
    expect(oct26.find(v => v.kind === 'no')).toMatchObject({ seats: 2, no: 2, complete: true });
  });

  it('carries the same panels on the rows the cell opens', () => {
    for (const week of weeks) {
      const verdictWeek = verdicts.find(w => w.weekStart.getTime() === week.weekStart.getTime())!;
      for (const column of COLUMNS) {
        const rows = pipelineReviewCellRows(inScope, candidates, events, requisitions, users, ASOF, week.weekStart, column, undefined, undefined, true, undefined, undefined, HOSTED);
        expect(rows).toHaveLength((week[column] ?? 0) as number);
        const rowKinds = rows.map(row => {
          expect(row.interviewRounds).toHaveLength(1);
          expect(row.interviewRounds![0].loops).toHaveLength(1);
          return heldVerdictOf(row.interviewRounds![0].panel).kind;
        }).sort();
        expect(rowKinds).toEqual(kindsOf(verdictWeek[column]) ?? []);
      }
    }
  });

  it('names each seat from the users and dates a two-day loop by its first and last sitting', () => {
    const oct26 = weeks.find(w => w.weekStart.getMonth() === 9 && w.weekStart.getDate() === 26)!;
    const rows = pipelineReviewCellRows(inScope, candidates, events, requisitions, users, ASOF, oct26.weekStart, 'panels', undefined, undefined, true, undefined, undefined, HOSTED);
    const c6 = rows.find(row => row.candidateId === 'c6')!;
    const round = c6.interviewRounds![0];
    expect(round.stage).toBe('Onsite');
    expect(round.panel.map(seat => [seat.interviewer, seat.state, seat.recommendation])).toEqual([['Pat One', 'vote', 'no'], ['Pat Two', 'vote', 'definitely_not']]);
    expect(round.loops[0].firstHeldAt).toEqual(at(11, 1, 16));
    expect(round.loops[0].heldAt).toEqual(at(11, 2, 10));
    const c1 = rows.find(row => row.candidateId === 'c1')!;
    expect(c1.interviewRounds![0].loops[0].firstHeldAt).toBeUndefined();
  });

  it('is null where the Held count is unknown, and empty where it is 0', () => {
    const noScreens = events.filter(e => e.event_type !== EventType.SCREEN_COMPLETED && !(e.event_type === EventType.FEEDBACK_SUBMITTED && e.to_stage === 'SCREEN'));
    const report = buildPipelineReviewWeeks(inScope, candidates, noScreens, requisitions, ASOF, undefined, undefined, true, undefined, undefined, HOSTED);
    const held = heldVerdictsByWeek(inScope, candidates, noScreens, requisitions, ASOF, undefined, undefined, true, undefined, undefined, HOSTED);
    expect(report.every(w => w.screens === null)).toBe(true);
    expect(held.every(w => w.screens === null)).toBe(true);
    const empty = heldVerdictsByWeek(new Set(['r-none']), candidates, events, requisitions, ASOF, undefined, undefined, true, undefined, undefined, HOSTED);
    expect(empty.every(w => COLUMNS.every(c => w[c] !== null && w[c]!.length === 0))).toBe(true);
  });

  it('follows the org switch for scorecard-only interviews, as the counts do', () => {
    const off = heldVerdictsByWeek(inScope, candidates, events, requisitions, ASOF, undefined, undefined, false, undefined, undefined, HOSTED);
    const offWeeks = buildPipelineReviewWeeks(inScope, candidates, events, requisitions, ASOF, undefined, undefined, false, undefined, undefined, HOSTED);
    expect(kindsOf(weekOf(off, 11, 9).screens)).toEqual(['yes']);
    off.forEach((w, i) => COLUMNS.forEach(c => expect(w[c] === null ? null : w[c]!.length).toBe(offWeeks[i][c])));
  });

  it('never marks a split panel or one with no votes as a yes', () => {
    const all = verdicts.flatMap(w => COLUMNS.flatMap(c => w[c] ?? []));
    const yes: HeldVerdictKind = 'yes';
    for (const v of all) if (v.kind === yes) expect(v.no + v.noDecision).toBe(0);
  });
});
