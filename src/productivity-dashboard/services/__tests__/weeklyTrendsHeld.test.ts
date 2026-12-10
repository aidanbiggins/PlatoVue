/**
 * Weekly funnel: Screens, HM screens and Onsites count interviews HELD.
 *
 * A recruiter saw "18 screens" in a week where 18 candidates were moved into
 * the screen stage but 9 screens were completed. The three series now read
 * the Interview Calendar's own rule (classifyInterviewSittings): Greenhouse
 * marked the interview complete, or a scorecard was filed against the booked
 * slot. Each interview counts once (groupLoops: one Greenhouse interview
 * step, else one day, per candidate and stage), in the week of its first held
 * start.
 *
 * The parity case builds the calendar and the chart from the same rows and
 * asserts they agree week by week, so the two can never disagree.
 */
import { startOfWeek } from 'date-fns';
import {
  CandidateDisposition,
  EventType,
  type Candidate,
  type Event,
  type Requisition,
  type User,
} from '../../types';
import type { MetricFilters } from '../../types/metrics';
import { calculateWeeklyTrends, collectWeekEvidence } from '../metricsEngine';
import * as calendarService from '../interviewCalendarService';
import { buildInterviewCalendar, groupVisits, interviewStagesRecorded, isHeldStatus, RECORDED_SITTING_LABEL, type CalendarStage } from '../interviewCalendarService';

const NOW = new Date(2026, 8, 28, 12); // Mon Sep 28 2026, noon local
const at = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute);

let seq = 0;
function interview(type: EventType, opts: { candidate: string; req?: string; stage: string; start: Date; interviewers?: string[]; step?: number; kit?: string }): Event {
  const end = new Date(opts.start.getTime() + 45 * 60000);
  return {
    event_id: `iv-${++seq}`,
    candidate_id: opts.candidate,
    req_id: opts.req ?? 'r1',
    event_type: type,
    from_stage: null,
    to_stage: opts.stage,
    actor_user_id: 'u-coordinator',
    event_at: type === EventType.INTERVIEW_SCHEDULED ? opts.start : end,
    metadata_json: JSON.stringify({
      interview_name: opts.kit ?? 'Technical Interview',
      gh_interview_id: opts.step ?? 77,
      interviewer_ids: opts.interviewers ?? ['u-panel-1'],
      responses: {},
      reschedule_count: 0,
      started_at: opts.start.toISOString(),
      ended_at: end.toISOString(),
      duration_min: 45,
    }),
  } as Event;
}

function scorecard(opts: { candidate: string; req?: string; interviewer?: string; step?: number; at: Date }): Event {
  return {
    event_id: `card-${++seq}`,
    candidate_id: opts.candidate,
    req_id: opts.req ?? 'r1',
    event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null,
    to_stage: null,
    actor_user_id: opts.interviewer ?? 'u-panel-1',
    event_at: opts.at,
    metadata_json: JSON.stringify({ interviewer_id: opts.interviewer ?? 'u-panel-1', gh_interview_id: opts.step ?? 77, overall_recommendation: 'yes' }),
  } as Event;
}

/**
 * A scorecard as the sync writes it since 2026-10-10: placed at a stage, naming
 * its step, its interviewer and the day it was held (`interviewed_at`, a
 * placeholder noon). `interviewed: null` writes a card with no day.
 */
function recordedCard(opts: { candidate: string; req?: string; interviewer?: string; step?: number; stage: string; filed: Date; interviewed?: Date | null; kit?: string }): Event {
  const interviewed = opts.interviewed === undefined ? new Date(opts.filed.getFullYear(), opts.filed.getMonth(), opts.filed.getDate(), 12) : opts.interviewed;
  return {
    event_id: `rcard-${++seq}`,
    candidate_id: opts.candidate,
    req_id: opts.req ?? 'r1',
    event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null,
    to_stage: opts.stage,
    actor_user_id: opts.interviewer ?? 'u-panel-1',
    event_at: opts.filed,
    metadata_json: JSON.stringify({
      interviewer_id: opts.interviewer ?? 'u-panel-1',
      gh_interview_id: opts.step ?? 77,
      interview_name: opts.kit ?? 'Technical Interview',
      overall_recommendation: 'yes',
      ...(interviewed ? { interviewed_at: interviewed.toISOString() } : {}),
    }),
  } as Event;
}

/**
 * A booking of `kit` on another application, placed at no stage and
 * cancelled: the kit was booked somewhere in the loaded data, so a card for
 * it is an interview, not a review step (the never-booked rule).
 */
function kitBooked(kit: string): Event {
  return {
    event_id: `kb-${++seq}`, candidate_id: 'c-elsewhere', req_id: 'r-elsewhere', event_type: EventType.INTERVIEW_SCHEDULED,
    from_stage: null, to_stage: null, actor_user_id: 'u-coordinator', event_at: new Date(2026, 0, 5, 9),
    metadata_json: JSON.stringify({ interview_name: kit, cancelled_at: new Date(2026, 0, 4).toISOString() }),
  } as Event;
}

function stageChange(candidate: string, toStage: string, when: Date, req = 'r1'): Event {
  return {
    event_id: `sc-${++seq}`, candidate_id: candidate, req_id: req, event_type: EventType.STAGE_CHANGE,
    from_stage: null, to_stage: toStage, actor_user_id: 'u-rec', event_at: when, metadata_json: null,
  } as Event;
}

const REQS = [
  { req_id: 'r1', req_number: 'JR1', req_title: 'Build Engineer', recruiter_id: 'u-rec', hiring_manager_id: 'u-hm', status: 'Open', opened_at: at(1, 5, 9) },
  { req_id: 'r2', req_number: 'JR2', req_title: 'Field Technician', recruiter_id: 'u-other', hiring_manager_id: 'u-hm', status: 'Open', opened_at: at(1, 5, 9) },
] as unknown as Requisition[];

const USERS = [
  { user_id: 'u-rec', name: 'Rita Recruiter' },
  { user_id: 'u-hm', name: 'Hank Manager' },
  { user_id: 'u-panel-1', name: 'Ada Lovelace' },
  { user_id: 'u-panel-2', name: 'Grace Hopper' },
] as unknown as User[];

function cand(id: string, extra: Partial<Candidate> = {}): Candidate {
  return { candidate_id: id, ats_candidate_id: id.replace('c-', ''), req_id: 'r1', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: at(8, 1, 9), ...extra } as unknown as Candidate;
}

const FILTER: MetricFilters = {
  dateRange: { startDate: at(8, 31, 0), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

const weekOf = (d: Date) => startOfWeek(d).getTime();
const trendsFor = (candidates: Candidate[], events: Event[], filter: MetricFilters = FILTER) =>
  calculateWeeklyTrends(candidates, events, REQS, filter, undefined, undefined, { now: NOW });
const weekRow = (weeks: ReturnType<typeof trendsFor>, d: Date) => weeks.find(w => w.weekStart.getTime() === weekOf(d))!;

describe('calculateWeeklyTrends — interviews held, not stage entries', () => {
  it('does not count a candidate moved into a stage with no interview held there', () => {
    // Eighteen moved into Screen; nine screens were completed.
    const candidates = Array.from({ length: 18 }, (_, i) => cand(`c-${i}`));
    const events = [
      ...candidates.map(c => stageChange(c.candidate_id, 'SCREEN', at(9, 15, 9))),
      ...candidates.slice(0, 9).map(c => interview(EventType.SCREEN_COMPLETED, { candidate: c.candidate_id, stage: 'SCREEN', start: at(9, 16, 10) })),
    ];
    expect(weekRow(trendsFor(candidates, events), at(9, 15, 9)).screens).toBe(9);
  });

  it('counts a booked slot with a scorecard filed against it, and not one without', () => {
    const candidates = [cand('c-card'), cand('c-nocard')];
    const events = [
      interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-card', stage: 'HM_SCREEN', start: at(9, 22, 10) }),
      scorecard({ candidate: 'c-card', at: at(9, 22, 15) }),
      // Booked, started, still inside the 48 hours before it lapses: not held.
      interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-nocard', stage: 'HM_SCREEN', start: at(9, 28, 9) }),
    ];
    expect(weekRow(trendsFor(candidates, events), at(9, 22, 10)).submissions).toBe(1);
    expect(weekRow(trendsFor(candidates, events), at(9, 28, 9)).submissions).toBe(0);
  });

  it('does not count a lapsed slot, or one whose application closed before it', () => {
    const candidates = [
      cand('c-lapsed'),
      cand('c-closed', { disposition: CandidateDisposition.Rejected, rejected_at: at(9, 14, 9) }),
    ];
    const events = [
      interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-lapsed', stage: 'ONSITE', start: at(9, 15, 10) }),
      // Closed before the slot: the card cannot make it held.
      interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-closed', stage: 'ONSITE', start: at(9, 16, 10) }),
      scorecard({ candidate: 'c-closed', at: at(9, 16, 15) }),
    ];
    const calendar = buildInterviewCalendar({ requisitions: REQS, candidates, events, users: USERS, now: NOW });
    expect(calendar.interviews.map(iv => iv.status).sort()).toEqual(['closed', 'lapsed']);
    expect(weekRow(trendsFor(candidates, events), at(9, 15, 10)).onsites).toBe(0);
  });

  it('counts several interviews of one onsite day once, and another interview on a second day again', () => {
    const candidates = [cand('c-loop')];
    const events = [
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-loop', stage: 'ONSITE', start: at(9, 22, 9), kit: 'Systems', step: 71 }),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-loop', stage: 'ONSITE', start: at(9, 22, 11), kit: 'Coding', step: 72 }),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-loop', stage: 'ONSITE', start: at(9, 22, 14), kit: 'Values', step: 73 }),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-loop', stage: 'ONSITE', start: at(9, 24, 10), kit: 'Follow-up', step: 74 }),
    ];
    expect(weekRow(trendsFor(candidates, events), at(9, 22, 9)).onsites).toBe(2);
  });

  it('counts one Greenhouse interview split over two days once, in the week of its first day', () => {
    // One panel (one interview step) held Friday and finished the next
    // Monday: one onsite, in the Friday's week, none in the Monday's.
    const candidates = [cand('c-split')];
    const events = [
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-split', stage: 'ONSITE', start: at(9, 25, 9), kit: 'Final Panel Interview', step: 900, interviewers: ['u-panel-1'] }),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-split', stage: 'ONSITE', start: at(9, 25, 10), kit: 'Final Panel Interview', step: 900, interviewers: ['u-panel-2'] }),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-split', stage: 'ONSITE', start: at(9, 28, 10), kit: 'Final Panel Interview', step: 900, interviewers: ['u-panel-1'] }),
    ];
    const weeks = trendsFor(candidates, events);
    expect(weekRow(weeks, at(9, 25, 9)).onsites).toBe(1);
    expect(weekRow(weeks, at(9, 28, 10)).onsites).toBe(0);
    // The drawer: one row for the loop, listing both days.
    const rows = collectWeekEvidence(candidates, events, REQS, USERS, FILTER, at(9, 25, 9), { now: NOW }).onsites;
    expect(rows).toHaveLength(1);
    expect(rows[0].at).toEqual(at(9, 25, 9));
    expect(rows[0].interview?.days?.map(d => d.startedAt)).toEqual([at(9, 25, 9), at(9, 28, 10)]);
    expect(collectWeekEvidence(candidates, events, REQS, USERS, FILTER, at(9, 28, 10), { now: NOW }).onsites).toHaveLength(0);
  });

  it('leaves Final out and counts only requisitions in scope', () => {
    const candidates = [cand('c-final'), cand('c-out', { req_id: 'r2' })];
    const events = [
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-final', stage: 'FINAL', start: at(9, 22, 10) }),
      interview(EventType.SCREEN_COMPLETED, { candidate: 'c-out', req: 'r2', stage: 'SCREEN', start: at(9, 22, 10) }),
    ];
    const week = weekRow(trendsFor(candidates, events, { ...FILTER, recruiterIds: ['u-rec'] }), at(9, 22, 10));
    // A Final interview records no HM screen or onsite: those stay unknown.
    expect(week).toMatchObject({ screens: 0, submissions: null, onsites: null });
    expect(weekRow(trendsFor(candidates, events), at(9, 22, 10)).screens).toBe(1);
  });

  it('is unknown in every week, not 0, when the data holds no interview records', () => {
    const candidates = [cand('c-1'), cand('c-2')];
    const events = [stageChange('c-1', 'SCREEN', at(9, 15, 9)), stageChange('c-2', 'ONSITE', at(9, 16, 9))];
    const weeks = trendsFor(candidates, events);
    expect(weeks.length).toBeGreaterThan(0);
    expect(weeks.every(w => w.screens === null && w.submissions === null && w.onsites === null)).toBe(true);
    // The other series are still counted.
    expect(weeks.every(w => typeof w.hires === 'number')).toBe(true);
  });

  it('is 0, not unknown, once interview records exist', () => {
    const candidates = [cand('c-1')];
    const events = [
      interview(EventType.SCREEN_COMPLETED, { candidate: 'c-1', stage: 'SCREEN', start: at(9, 1, 10) }),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-1', stage: 'HM_SCREEN', start: at(9, 2, 10) }),
      interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-1', stage: 'ONSITE', start: at(9, 3, 10) }),
    ];
    const weeks = trendsFor(candidates, events);
    expect(weekRow(weeks, at(9, 22, 10))).toMatchObject({ screens: 0, submissions: 0, onsites: 0 });
    // A slice with none of the dataset's interviews is 0 when the caller says the data records them.
    const sliced = calculateWeeklyTrends(candidates, [], REQS, FILTER, undefined, undefined, { now: NOW, interviewStages: interviewStagesRecorded(events) });
    expect(sliced.every(w => w.screens === 0 && w.submissions === 0 && w.onsites === 0)).toBe(true);
  });

  it('decides unknown per series: a stage with no interview record is null while the others count', () => {
    // The Ultimate demo's shape: HM screens and onsites carry interview
    // records, screens are stage moves only.
    const candidates = [cand('c-1'), cand('c-2')];
    const events = [
      stageChange('c-1', 'SCREEN', at(9, 14, 9)),
      stageChange('c-2', 'SCREEN', at(9, 14, 10)),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-1', stage: 'HM_SCREEN', start: at(9, 15, 10) }),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-2', stage: 'ONSITE', start: at(9, 16, 10) }),
      scorecard({ candidate: 'c-2', at: at(9, 16, 15) }),
    ];
    const weeks = trendsFor(candidates, events);
    expect(weeks.every(w => w.screens === null)).toBe(true);
    expect(weekRow(weeks, at(9, 15, 10))).toMatchObject({ screens: null, submissions: 1, onsites: 1 });
    expect(weekRow(weeks, at(9, 22, 10))).toMatchObject({ screens: null, submissions: 0, onsites: 0 });

    const evidence = collectWeekEvidence(candidates, events, REQS, USERS, FILTER, at(9, 15, 10), { now: NOW });
    expect(evidence.interviewStages).toEqual({ SCREEN: false, HM_SCREEN: true, ONSITE: true });
    expect(evidence.submissions).toHaveLength(1);
    expect(evidence.onsites).toHaveLength(1);
  });

  it('leaves a stage unknown when the calendar cannot place its interview records', () => {
    // A CSV whose raw stage names place nothing at Onsite: its onsites are not
    // "none held". A screen is placed by its event type.
    const candidates = [cand('c-1')];
    const events = [
      interview(EventType.SCREEN_COMPLETED, { candidate: 'c-1', stage: 'Phone Screen', start: at(9, 15, 10) }),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-1', stage: 'Onsite Interview', start: at(9, 17, 10) }),
    ];
    expect(interviewStagesRecorded(events)).toEqual({ SCREEN: true, HM_SCREEN: false, ONSITE: false });
    expect(weekRow(trendsFor(candidates, events), at(9, 15, 10))).toMatchObject({ screens: 1, submissions: null, onsites: null });
  });

  it('takes the unfiltered data\'s answer for a slice: 0 at a recorded stage, unknown at the others', () => {
    // A source-filtered slice whose channel had no interviews at all, in data
    // that records HM screens and onsites but no screens.
    const full = [
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-other', stage: 'HM_SCREEN', start: at(9, 15, 10) }),
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-other', stage: 'ONSITE', start: at(9, 16, 10) }),
    ];
    const slice = [stageChange('c-1', 'HM_SCREEN', at(9, 15, 9))];
    const weeks = calculateWeeklyTrends([cand('c-1')], slice, REQS, FILTER, undefined, undefined, { now: NOW, interviewStages: interviewStagesRecorded(full) });
    expect(weeks.every(w => w.screens === null && w.submissions === 0 && w.onsites === 0)).toBe(true);
    const evidence = collectWeekEvidence([cand('c-1')], slice, REQS, USERS, FILTER, at(9, 15, 9), { now: NOW, interviewStages: interviewStagesRecorded(full) });
    expect(evidence.interviewStages).toEqual({ SCREEN: false, HM_SCREEN: true, ONSITE: true });
  });
});

describe('calculateWeeklyTrends — parity with the Interview Calendar', () => {
  // A month of mixed records: completed, held from a card, booked without a
  // card, lapsed, closed, several on one day, stage entries with no interview.
  const candidates = [
    cand('c-a'), cand('c-b'), cand('c-c'), cand('c-d'), cand('c-e'),
    cand('c-f', { disposition: CandidateDisposition.Withdrawn, withdrawn_at: at(9, 9, 9) }),
    cand('c-g'), cand('c-h', { req_id: 'r2' }),
  ];
  const events: Event[] = [
    interview(EventType.SCREEN_COMPLETED, { candidate: 'c-a', stage: 'SCREEN', start: at(9, 1, 9) }),
    interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-a', stage: 'HM_SCREEN', start: at(9, 8, 14), step: 80 }),
    interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-a', stage: 'ONSITE', start: at(9, 15, 9), step: 81, interviewers: ['u-panel-1', 'u-panel-2'] }),
    interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-a', stage: 'ONSITE', start: at(9, 15, 11), step: 82, interviewers: ['u-panel-2'] }),
    scorecard({ candidate: 'c-a', interviewer: 'u-panel-2', step: 81, at: at(9, 15, 16) }),
    interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-b', stage: 'SCREEN', start: at(9, 2, 10) }),
    interview(EventType.SCREEN_COMPLETED, { candidate: 'c-c', stage: 'SCREEN', start: at(9, 3, 10) }),
    interview(EventType.SCREEN_COMPLETED, { candidate: 'c-c', stage: 'SCREEN', start: at(9, 3, 15) }),
    interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-d', stage: 'HM_SCREEN', start: at(9, 17, 10) }),
    interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-d', stage: 'FINAL', start: at(9, 24, 10) }),
    stageChange('c-e', 'SCREEN', at(9, 10, 9)),
    stageChange('c-e', 'HM_SCREEN', at(9, 18, 9)),
    interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-f', stage: 'SCREEN', start: at(9, 10, 10) }),
    scorecard({ candidate: 'c-f', at: at(9, 10, 12) }),
    interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-g', stage: 'HM_SCREEN', start: at(9, 27, 10) }),
    scorecard({ candidate: 'c-g', at: at(9, 27, 12) }),
    interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-h', req: 'r2', stage: 'ONSITE', start: at(9, 23, 10) }),
  ];

  const SERIES: Array<[CalendarStage, 'screens' | 'submissions' | 'onsites']> = [['SCREEN', 'screens'], ['HM_SCREEN', 'submissions'], ['ONSITE', 'onsites']];

  // No interview here is split over days, so each loop is one calendar visit.
  it('counts per week exactly the held visits the calendar shows', () => {
    const calendar = buildInterviewCalendar({ requisitions: REQS, candidates, events, users: USERS, now: NOW });
    const heldVisits = groupVisits(calendar.interviews.filter(iv => isHeldStatus(iv.status)));
    const weeks = trendsFor(candidates, events);
    let total = 0;
    for (const week of weeks) {
      for (const [stage, series] of SERIES) {
        const expected = heldVisits.filter(v => v.stage === stage && weekOf(v.startedAt) === week.weekStart.getTime()).length;
        expect(week[series]).toBe(expected);
        total += expected;
      }
    }
    // The fixture is not vacuous: completed, card-held and one-day visits all land.
    expect(total).toBe(7);
    expect(weekRow(weeks, at(9, 15, 9)).onsites).toBe(1);
  });

  it('lists in the week drawer the visits it counted, one row per visit', () => {
    const weeks = trendsFor(candidates, events);
    for (const week of weeks) {
      const evidence = collectWeekEvidence(candidates, events, REQS, USERS, FILTER, week.weekStart, { now: NOW });
      expect(evidence.interviewStages).toEqual({ SCREEN: true, HM_SCREEN: true, ONSITE: true });
      expect(evidence.screens).toHaveLength(week.screens!);
      expect(evidence.submissions).toHaveLength(week.submissions!);
      expect(evidence.onsites).toHaveLength(week.onsites!);
    }
    const onsite = collectWeekEvidence(candidates, events, REQS, USERS, FILTER, at(9, 15, 9), { now: NOW }).onsites[0];
    // The calendar's row: held on the first held start, the panel, the status.
    expect(onsite.at).toEqual(at(9, 15, 9));
    expect(onsite.interview?.status).toBe('Held · not marked complete in Greenhouse');
    expect(onsite.interview?.interviewers).toEqual(['Ada Lovelace', 'Grace Hopper']);
    expect(onsite).toMatchObject({ candidateId: 'c-a', reqNumber: 'JR1', recruiterName: 'Rita Recruiter', hiringManagerName: 'Hank Manager' });
  });

  it('says the drawer rows are unknown, not empty, when the data holds no interview records', () => {
    const evidence = collectWeekEvidence(candidates, [stageChange('c-e', 'SCREEN', at(9, 10, 9))], REQS, USERS, FILTER, at(9, 10, 9), { now: NOW });
    expect(evidence.interviewStages).toEqual({ SCREEN: false, HM_SCREEN: false, ONSITE: false });
    expect(evidence.screens).toEqual([]);
  });
});

describe('calculateWeeklyTrends — interviews recorded by scorecard, not scheduled in Greenhouse', () => {
  // docs/scorecard-only-interviews-2026-10-10.md: a scorecard no sitting of
  // its candidate could be answering is the only record the interview
  // happened. It counts in the week of the day the card names.
  const OFF = { now: NOW, countScorecardOnlyInterviews: false };

  it('counts a card no sitting could be answering in the week of the day it names, not the week it was filed', () => {
    const candidates = [cand('c-rec')];
    const events = [recordedCard({ candidate: 'c-rec', stage: 'HM_SCREEN', interviewed: at(9, 16, 12), filed: at(9, 22, 9) }), kitBooked('Technical Interview')];
    const weeks = trendsFor(candidates, events);
    expect(weekRow(weeks, at(9, 16, 12)).submissions).toBe(1);
    expect(weekRow(weeks, at(9, 22, 9)).submissions).toBe(0);
  });

  it('dates a card with no interview day by its submission', () => {
    const candidates = [cand('c-rec')];
    const events = [recordedCard({ candidate: 'c-rec', stage: 'HM_SCREEN', interviewed: null, filed: at(9, 22, 9) }), kitBooked('Technical Interview')];
    const weeks = trendsFor(candidates, events);
    expect(weekRow(weeks, at(9, 16, 12)).submissions).toBe(0);
    expect(weekRow(weeks, at(9, 22, 9)).submissions).toBe(1);
  });

  it('with the switch off, the card is not counted and every number is what it was', () => {
    const candidates = [cand('c-done'), cand('c-rec')];
    const events = [
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-done', stage: 'HM_SCREEN', start: at(9, 15, 10) }),
      recordedCard({ candidate: 'c-rec', stage: 'HM_SCREEN', interviewed: at(9, 16, 12), filed: at(9, 16, 15) }),
    ];
    expect(weekRow(trendsFor(candidates, events), at(9, 15, 10)).submissions).toBe(2);
    expect(weekRow(calculateWeeklyTrends(candidates, events, REQS, FILTER, undefined, undefined, OFF), at(9, 15, 10)).submissions).toBe(1);
  });

  it('a card a booked slot could be answering makes that slot held, never a second interview', () => {
    const candidates = [cand('c-b')];
    const events = [
      interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-b', stage: 'HM_SCREEN', start: at(9, 16, 10), step: 77, interviewers: ['u-panel-1'] }),
      recordedCard({ candidate: 'c-b', stage: 'HM_SCREEN', step: 77, interviewed: at(9, 16, 12), filed: at(9, 16, 13) }),
    ];
    expect(weekRow(trendsFor(candidates, events), at(9, 16, 10)).submissions).toBe(1);
    const rows = collectWeekEvidence(candidates, events, REQS, USERS, FILTER, at(9, 16, 10), { now: NOW }).submissions;
    expect(rows).toHaveLength(1);
    expect(rows[0].interview?.status).toBe('Held · not marked complete in Greenhouse');
  });

  it('the week drawer says a recorded sitting is recorded by scorecard, how it is dated, and that its time is not recorded', () => {
    const candidates = [cand('c-day'), cand('c-filed')];
    const events = [
      recordedCard({ candidate: 'c-day', stage: 'SCREEN', kit: 'Recruiter Screen', interviewed: at(9, 16, 12), filed: at(9, 17, 9) }),
      recordedCard({ candidate: 'c-filed', stage: 'SCREEN', kit: 'Recruiter Screen', interviewed: null, filed: at(9, 17, 9, 30), interviewer: 'u-panel-2' }),
      kitBooked('Recruiter Screen'),
    ];
    const rows = collectWeekEvidence(candidates, events, REQS, USERS, FILTER, at(9, 14, 9), { now: NOW }).screens;
    expect(rows.map(r => r.candidateId).sort()).toEqual(['c-day', 'c-filed']);
    const day = rows.find(r => r.candidateId === 'c-day')!;
    expect(day.interview?.status).toBe(RECORDED_SITTING_LABEL);
    expect(day.interview?.status).toBe('Recorded by scorecard, not scheduled in Greenhouse');
    expect(day.interview?.dateOnly).toBe(true);
    expect(day.at).toEqual(at(9, 16, 12));
    expect(day.interview?.interviewers).toEqual(['Ada Lovelace']);
    expect(day.interview?.kits).toEqual(['Recruiter Screen']);
    const filed = rows.find(r => r.candidateId === 'c-filed')!;
    expect(filed.interview?.status).toBe('Recorded by scorecard, not scheduled in Greenhouse, dated by scorecard submission');
    expect(filed.at).toEqual(at(9, 17, 9, 30));
    // With the switch off the drawer lists neither, and the stage is unknown.
    const off = collectWeekEvidence(candidates, events, REQS, USERS, FILTER, at(9, 14, 9), OFF);
    expect(off.screens).toEqual([]);
    expect(off.interviewStages.SCREEN).toBe(false);
  });

  it('a stage with only scorecards is known, so its other weeks read 0 and not unknown', () => {
    const candidates = [cand('c-1')];
    const events = [recordedCard({ candidate: 'c-1', stage: 'SCREEN', interviewed: at(9, 15, 12), filed: at(9, 15, 14) }), kitBooked('Technical Interview')];
    expect(interviewStagesRecorded(events)).toEqual({ SCREEN: true, HM_SCREEN: false, ONSITE: false });
    const weeks = trendsFor(candidates, events);
    expect(weekRow(weeks, at(9, 15, 12))).toMatchObject({ screens: 1, submissions: null, onsites: null });
    expect(weekRow(weeks, at(9, 22, 12))).toMatchObject({ screens: 0, submissions: null, onsites: null });
    expect(calculateWeeklyTrends(candidates, events, REQS, FILTER, undefined, undefined, OFF).every(w => w.screens === null)).toBe(true);
  });

  it('keeps parity with the Interview Calendar, with the switch on and off', () => {
    const candidates = [cand('c-a'), cand('c-b'), cand('c-c'), cand('c-d')];
    const events: Event[] = [
      interview(EventType.SCREEN_COMPLETED, { candidate: 'c-a', stage: 'SCREEN', start: at(9, 1, 9) }),
      // Every stage carries a booking too, so the switch off leaves none unknown.
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-a', stage: 'HM_SCREEN', start: at(9, 8, 14), step: 80 }),
      interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-a', stage: 'ONSITE', start: at(9, 15, 9), step: 81, interviewers: ['u-panel-1'] }),
      scorecard({ candidate: 'c-a', step: 81, at: at(9, 15, 16) }),
      // Recorded: no sitting of c-b at all.
      recordedCard({ candidate: 'c-b', stage: 'HM_SCREEN', interviewed: at(9, 8, 12), filed: at(9, 9, 9) }),
      // Recorded beside a completed sitting of another interviewer at another step.
      interview(EventType.INTERVIEW_COMPLETED, { candidate: 'c-c', stage: 'ONSITE', start: at(9, 22, 10), step: 90, interviewers: ['u-panel-2'] }),
      recordedCard({ candidate: 'c-c', stage: 'ONSITE', step: 91, interviewed: at(9, 23, 12), filed: at(9, 23, 18) }),
      // A card the completed sitting absorbs: stays a card.
      interview(EventType.SCREEN_COMPLETED, { candidate: 'c-d', stage: 'SCREEN', start: at(9, 17, 10), interviewers: ['u-panel-1'] }),
      recordedCard({ candidate: 'c-d', stage: 'SCREEN', interviewed: at(9, 17, 12), filed: at(9, 17, 13) }),
    ];
    const SERIES: Array<[CalendarStage, 'screens' | 'submissions' | 'onsites']> = [['SCREEN', 'screens'], ['HM_SCREEN', 'submissions'], ['ONSITE', 'onsites']];
    for (const on of [true, false]) {
      const calendar = buildInterviewCalendar({ requisitions: REQS, candidates, events, users: USERS, now: NOW, config: { countScorecardOnlyInterviews: on } });
      const heldVisits = groupVisits(calendar.interviews.filter(iv => isHeldStatus(iv.status)));
      const weeks = calculateWeeklyTrends(candidates, events, REQS, FILTER, undefined, undefined, { now: NOW, countScorecardOnlyInterviews: on });
      let total = 0;
      for (const week of weeks) {
        for (const [stage, series] of SERIES) {
          const expected = heldVisits.filter(v => v.stage === stage && weekOf(v.startedAt) === week.weekStart.getTime()).length;
          expect(week[series]).toBe(expected);
          total += expected;
        }
      }
      // On: the two recorded sittings land (c-b's HM screen, c-c's second onsite day). Off: neither.
      expect(total).toBe(on ? 7 : 5);
      expect(calendar.interviews.filter(iv => iv.status === 'recorded')).toHaveLength(on ? 2 : 0);
    }
  });
});

describe('held sittings kept per events array', () => {
  // The drawer and the Worker read the held rule over the same rows again and
  // again. A kept answer must be the one classifying afresh would give.
  const T = at(9, 16, 12); // Wed Sep 16, noon
  const hour = 3600000;
  const later = (hours: number) => new Date(T.getTime() + hours * hour);
  const heldRows = (candidates: Candidate[], events: Event[], now: Date) => {
    const evidence = collectWeekEvidence(candidates, events, REQS, USERS, FILTER, T, { now });
    return [...evidence.screens, ...evidence.submissions, ...evidence.onsites].map(row => `${row.candidateId}@${row.at?.toISOString()}`).sort();
  };
  let classify: jest.SpyInstance;
  beforeEach(() => { classify = jest.spyOn(calendarService, 'classifyInterviewSittings'); });
  afterEach(() => { classify.mockRestore(); });

  it('reuses the answer past the start of a booked slot no card can make held', () => {
    const candidates = [cand('c-done'), cand('c-booked')];
    const events = [
      interview(EventType.SCREEN_COMPLETED, { candidate: 'c-done', stage: 'SCREEN', start: at(9, 15, 10) }),
      scorecard({ candidate: 'c-done', at: at(9, 15, 12) }),
      // Booked two hours after T; no scorecard for this candidate anywhere.
      interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-booked', stage: 'HM_SCREEN', start: later(2) }),
    ];
    const before = heldRows(candidates, events, T);
    expect(classify).toHaveBeenCalledTimes(1);
    const after = heldRows(candidates, events, later(3));
    expect(classify).toHaveBeenCalledTimes(1);
    // Fresh rows (a new array) at the same clock give the same held visits.
    expect(after).toEqual(heldRows(candidates, [...events], later(3)));
    expect(after).toEqual(before);
  });

  it('works it out again once a booked slot a filed card fits has started', () => {
    const candidates = [cand('c-card')];
    const events = [
      // The card was filed an hour before the slot: it fits once the slot starts.
      interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-card', stage: 'HM_SCREEN', start: later(2) }),
      scorecard({ candidate: 'c-card', at: later(1) }),
    ];
    expect(heldRows(candidates, events, T)).toEqual([]);
    const after = heldRows(candidates, events, later(3));
    expect(classify).toHaveBeenCalledTimes(2);
    expect(after).toEqual(heldRows(candidates, [...events], later(3)));
    expect(after).toHaveLength(1);
  });

  it('works it out again when the scorecard-only switch flips on the same rows', () => {
    const candidates = [cand('c-rec'), cand('c-done')];
    const events = [
      interview(EventType.SCREEN_COMPLETED, { candidate: 'c-done', stage: 'SCREEN', start: at(9, 15, 10) }),
      recordedCard({ candidate: 'c-rec', stage: 'SCREEN', interviewed: at(9, 16, 12), filed: at(9, 16, 14) }),
    ];
    const rowsWith = (on: boolean) => {
      const evidence = collectWeekEvidence(candidates, events, REQS, USERS, FILTER, T, { now: T, countScorecardOnlyInterviews: on });
      return evidence.screens.map(row => row.candidateId).sort();
    };
    expect(rowsWith(true)).toEqual(['c-done', 'c-rec']);
    expect(rowsWith(true)).toEqual(['c-done', 'c-rec']);
    expect(classify).toHaveBeenCalledTimes(1);
    expect(rowsWith(false)).toEqual(['c-done']);
    expect(classify).toHaveBeenCalledTimes(2);
    expect(rowsWith(true)).toEqual(['c-done', 'c-rec']);
    expect(classify).toHaveBeenCalledTimes(3);
  });

  it('works it out again when a slot starting later can take a card an earlier booked slot holds', () => {
    // The card was filed after both slots: the later slot takes it once it
    // has started, so the held visit moves from Wednesday to Thursday.
    const candidates = [cand('c-two')];
    const events = [
      interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-two', stage: 'ONSITE', start: later(-2) }),
      interview(EventType.INTERVIEW_SCHEDULED, { candidate: 'c-two', stage: 'ONSITE', start: later(20) }),
      scorecard({ candidate: 'c-two', at: later(22) }),
    ];
    const before = heldRows(candidates, events, T);
    expect(before).toEqual([`c-two@${later(-2).toISOString()}`]);
    const after = heldRows(candidates, events, later(21));
    expect(after).toEqual(heldRows(candidates, [...events], later(21)));
    expect(after).toEqual([`c-two@${later(20).toISOString()}`]);
  });
});
