/**
 * weeklyHiringUpdateService tests
 *
 * The fixture is a calendar the assertions can be read against:
 *   monthly hires 2025-09 … 2026-09 = 1,2,1,3,2,1,5,3,4,2,6,8,2
 *   asOf = Tue 8 Sep 2026 → last complete week = Mon 31 Aug – Sun 6 Sep 2026
 *   last closed month = August 2026
 */

import {
  buildWeeklyHiringUpdate,
  formatWeeklyHiringUpdateText,
  headcountKindOf,
  lastCompleteWeek,
  NAMES_NOT_IN_TEXT,
  WEEKLY_SERIES_WEEKS,
  withWeeklyOutreach,
} from '../weeklyHiringUpdateService';
import { buildOutreachSummary } from '../outreachService';
import { WEEKLY_OUTREACH_WINDOW } from '../weeklyOutreachLine';
import type { OutreachSnapshot } from '../../types/outreach';
import type { SourcingActivityRow } from '../juiceboxIntegrationService';
import {
  CandidateDisposition,
  CandidateSource,
  CanonicalStage,
  EventType,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
  UserRole,
} from '../../types/entities';
import type { Candidate, Event, Requisition, User } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';
import { DEFAULT_CONFIG } from '../../types/config';
import { bookedKitsOf, interviewStagesRecorded } from '../interviewCalendarService';
import { buildHiringUpdateSharePayload, HIRING_UPDATE_KIND, reviveHiringUpdatePack, type HiringUpdateSharePayload } from '../reportShareService';
import { sanitizeSharePayload } from '../../../shared/reportSharePolicy';

// ===== FIXTURE HELPERS =====

const AS_OF = new Date(2026, 8, 8, 9, 0, 0); // Tue 8 Sep 2026, 09:00 local

function d(y: number, m: number, day: number): Date {
  return new Date(y, m - 1, day, 12, 0, 0);
}

function makeReq(overrides: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_title: 'Senior Project Engineer',
    function: 'Engineering',
    job_family: null,
    level: null,
    location_type: LocationType.Onsite,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: d(2025, 1, 1),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'u-hm1',
    recruiter_id: 'u-rec1',
    business_unit: null,
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate {
  return {
    source: CandidateSource.Inbound,
    applied_at: null,
    first_contacted_at: null,
    current_stage: 'APPLIED',
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

// A hire carries ids only. The ATS person id, when the source recorded one,
// is what a permitted viewer's screen resolves the name and the link from.
function hire(id: string, when: Date, reqId = 'R-NEW', atsCandidateId: string | null = null): Candidate {
  return makeCandidate({
    candidate_id: id,
    req_id: reqId,
    ats_candidate_id: atsCandidateId,
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    hired_at: when,
  });
}

function makeEvent(overrides: Partial<Event> & { event_id: string; candidate_id: string; req_id: string; event_at: Date }): Event {
  return {
    event_type: EventType.STAGE_CHANGE,
    from_stage: null,
    to_stage: null,
    actor_user_id: 'u-rec1',
    metadata_json: null,
    ...overrides,
  };
}

const USERS: User[] = [
  { user_id: 'u-rec1', name: 'Dana Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'u-hm1', name: 'Hiring Manager Beta', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
  { user_id: 'u-hm2', name: 'Hiring Manager Delta', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
];

const REQS: Requisition[] = [
  makeReq({ req_id: 'R-NEW', req_number: 'JR100', req_title: 'Director, Direct Procurement', raw_data: { custom_fields: { additional_headcount_or_replacement: 'New Headcount' } } }),
  makeReq({ req_id: 'R-BF', req_number: 'JR200', req_title: 'Senior Project Engineer', hiring_manager_id: 'u-hm2', headcount_type: HeadcountType.Backfill }),
  makeReq({ req_id: 'R-UNS', req_number: 'JR300', req_title: 'Process Technician', hiring_manager_id: 'gh-hm-unknown', raw_data: { custom_fields: { additional_headcount_or_replacement: 'Unapproved Position' } } }),
];

// Monthly calendar: 2025-09 … 2026-09 = 1,2,1,3,2,1,5,3,4,2,6,8,2
const HIRE_DATES: Array<[string, Date]> = [
  ['h-2509-1', d(2025, 9, 15)],
  ['h-2510-1', d(2025, 10, 6)],
  ['h-2510-2', d(2025, 10, 7)],
  ['h-2511-1', d(2025, 11, 10)],
  ['h-2512-1', d(2025, 12, 8)],
  ['h-2512-2', d(2025, 12, 9)],
  ['h-2512-3', d(2025, 12, 10)],
  ['h-2601-1', d(2026, 1, 5)],
  ['h-2601-2', d(2026, 1, 6)],
  ['h-2602-1', d(2026, 2, 9)],
  ['h-2603-1', d(2026, 3, 2)],
  ['h-2603-2', d(2026, 3, 3)],
  ['h-2603-3', d(2026, 3, 4)],
  ['h-2603-4', d(2026, 3, 5)],
  ['h-2603-5', d(2026, 3, 6)],
  ['h-2604-1', d(2026, 4, 6)],
  ['h-2604-2', d(2026, 4, 7)],
  ['h-2604-3', d(2026, 4, 8)],
  ['h-2605-1', d(2026, 5, 4)],
  ['h-2605-2', d(2026, 5, 5)],
  ['h-2605-3', d(2026, 5, 6)],
  ['h-2605-4', d(2026, 5, 7)],
  ['h-2606-1', d(2026, 6, 1)],
  ['h-2606-2', d(2026, 6, 2)],
  ['h-2607-1', d(2026, 7, 6)],
  ['h-2607-2', d(2026, 7, 7)],
  ['h-2607-3', d(2026, 7, 13)],
  ['h-2607-4', d(2026, 7, 14)],
  ['h-2607-5', d(2026, 7, 20)],
  ['h-2607-6', d(2026, 7, 21)],
  ['h-2608-1', d(2026, 8, 3)],
  ['h-2608-2', d(2026, 8, 4)],
  ['h-2608-3', d(2026, 8, 17)],
  ['h-2608-4', d(2026, 8, 18)],
  ['h-2608-5', d(2026, 8, 19)],
  ['h-2608-6', d(2026, 8, 20)],
];

function baseCandidates(): Candidate[] {
  const list = HIRE_DATES.map(([id, when]) => hire(id, when));

  // Roles filled last week (Sun 30 Aug – Sat 5 Sep 2026): three hires, one per kind.
  list.push(hire('h-week-new', d(2026, 8, 31), 'R-NEW', '4242'));
  list.push(hire('h-week-backfill', d(2026, 8, 31), 'R-BF', null));
  list.push(hire('h-week-unspec', d(2026, 9, 2), 'R-UNS', '4243'));

  // This week, to date.
  list.push(hire('h-thisweek', d(2026, 9, 7), 'R-NEW'));

  // Hired disposition with no hired_at: not a hire anywhere.
  list.push(makeCandidate({
    candidate_id: 'h-no-date',
    req_id: 'R-NEW',
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    hired_at: null,
  }));

  return list;
}

function offerCandidates(): Candidate[] {
  const list: Candidate[] = [];
  // Three offers live right now.
  for (let i = 1; i <= 3; i += 1) {
    list.push(makeCandidate({
      candidate_id: `o-live-${i}`,
      req_id: 'R-NEW',
      current_stage: 'OFFER',
      offer_extended_at: d(2026, 9, 1),
    }));
  }
  // Five offers that were live through mid-May and resolved on 20 May.
  for (let i = 1; i <= 5; i += 1) {
    list.push(makeCandidate({
      candidate_id: `o-may-${i}`,
      req_id: 'R-NEW',
      current_stage: 'OFFER',
      disposition: CandidateDisposition.Rejected,
      offer_extended_at: d(2026, 5, 1),
      offer_declined_at: d(2026, 5, 20),
    }));
  }
  // Resolved by disposition, never dated: cannot be placed in a past week,
  // and must not count as live now.
  list.push(makeCandidate({
    candidate_id: 'o-undated',
    req_id: 'R-NEW',
    disposition: CandidateDisposition.Rejected,
    offer_extended_at: d(2026, 6, 1),
  }));
  return list;
}

function activityEvents(): Event[] {
  const events: Event[] = [];
  const push = (id: string, candidateId: string, at: Date, toStage: string, type = EventType.STAGE_CHANGE) =>
    events.push(makeEvent({ event_id: id, candidate_id: candidateId, req_id: 'R-NEW', event_at: at, to_stage: toStage, event_type: type }));

  // Screens, HM screens and onsites count interviews held; a move into the
  // stage with no interview held (a-1) is not one.
  push('e-s1', 'a-1', d(2026, 8, 31), CanonicalStage.SCREEN);
  push('e-s2', 'a-2', d(2026, 9, 1), CanonicalStage.SCREEN);
  push('e-s2-held', 'a-2', d(2026, 9, 1), CanonicalStage.SCREEN, EventType.SCREEN_COMPLETED);
  push('e-s3', 'a-3', d(2026, 9, 2), CanonicalStage.SCREEN, EventType.SCREEN_COMPLETED);
  push('e-h1', 'a-4', d(2026, 9, 2), CanonicalStage.HM_SCREEN);
  push('e-h1-held', 'a-4', d(2026, 9, 2), CanonicalStage.HM_SCREEN, EventType.INTERVIEW_COMPLETED);
  push('e-h2', 'a-5', d(2026, 9, 3), CanonicalStage.HM_SCREEN, EventType.INTERVIEW_COMPLETED);
  push('e-o1', 'a-6', d(2026, 9, 4), CanonicalStage.ONSITE, EventType.INTERVIEW_COMPLETED);
  // Outside the week: must not be counted.
  push('e-s-old', 'a-7', d(2026, 8, 20), CanonicalStage.SCREEN);
  return events;
}

function activityCandidates(): Candidate[] {
  // Four applications received during last week, one before it.
  const applied: Array<[string, Date]> = [
    ['a-1', d(2026, 8, 31)],
    ['a-2', d(2026, 9, 1)],
    ['a-3', d(2026, 9, 3)],
    ['a-4', d(2026, 9, 5)],
    ['a-5', d(2026, 8, 25)],
  ];
  const list = applied.map(([id, when]) => makeCandidate({ candidate_id: id, req_id: 'R-NEW', applied_at: when }));
  list.push(makeCandidate({ candidate_id: 'a-6', req_id: 'R-NEW' }));
  list.push(makeCandidate({ candidate_id: 'a-7', req_id: 'R-NEW' }));
  return list;
}

const FILTERS: MetricFilters = {
  // Deliberately narrow: the report ignores the date-range filter.
  dateRange: { startDate: d(2026, 9, 7), endDate: d(2026, 9, 8) },
  useWeighted: false,
  normalizeByLoad: false,
};

function build(overrides: Partial<Parameters<typeof buildWeeklyHiringUpdate>[0]> = {}) {
  return buildWeeklyHiringUpdate({
    requisitions: REQS,
    candidates: [...baseCandidates(), ...offerCandidates(), ...activityCandidates()],
    events: activityEvents(),
    users: USERS,
    config: DEFAULT_CONFIG,
    filters: FILTERS,
    asOf: AS_OF,
    ...overrides,
  });
}

// ===== WINDOWS =====

describe('windows', () => {
  it('uses the last complete Monday-to-Sunday week before asOf', () => {
    const { start, end } = lastCompleteWeek(AS_OF);
    expect(start.getDay()).toBe(1);
    expect(start.toDateString()).toBe('Mon Aug 31 2026');
    expect(end.toDateString()).toBe('Sun Sep 06 2026');
  });

  it('reports its own windows regardless of the dashboard date-range filter', () => {
    const pack = build();
    expect(pack.window.lastWeekStart.toDateString()).toBe('Mon Aug 31 2026');
    expect(pack.window.lastWeekLabel).toBe('Aug 31 – Sep 6');
    // The filter only spans 7–8 Sep, yet a year of hires is in the series.
    expect(pack.hires.monthly.length).toBe(13);
  });
});

// ===== MONTHS =====

describe('monthly hires', () => {
  it('counts every month in the dataset, gaps filled', () => {
    const pack = build();
    const series = pack.hires.monthly.map((p) => [p.month, p.hires]);
    expect(series).toEqual([
      ['2025-09', 1], ['2025-10', 2], ['2025-11', 1], ['2025-12', 3],
      ['2026-01', 2], ['2026-02', 1], ['2026-03', 5], ['2026-04', 3],
      ['2026-05', 4], ['2026-06', 2], ['2026-07', 6], ['2026-08', 8],
      ['2026-09', 2],
    ]);
  });

  it('leaves a hire dated after asOf out of its month and marks the current month as so far', () => {
    // 11 Sep is after asOf (8 Sep): the hire has not happened yet.
    const candidates = [...baseCandidates(), hire('h-future', d(2026, 9, 11))];
    const { monthly } = build({ candidates }).hires;
    const september = monthly.find((p) => p.month === '2026-09')!;
    expect(september.hires).toBe(2);
    expect(september.soFar).toBe(true);
    expect(monthly[monthly.length - 1]).toBe(september);
    expect(monthly.filter((p) => p.soFar)).toHaveLength(1);
  });

  it('draws no month after asOf when the only later hire is in a future month', () => {
    const candidates = [...baseCandidates(), hire('h-next-month', d(2026, 10, 5))];
    const { monthly } = build({ candidates }).hires;
    expect(monthly[monthly.length - 1].month).toBe('2026-09');
    expect(monthly.some((p) => p.month > '2026-09')).toBe(false);
  });

  it('counts every hire on record when the full history is given, not only the loaded window', () => {
    // Hires the data window did not load: two in March 2025, one in July 2025.
    const older = [hire('old-1', d(2025, 3, 10)), hire('old-2', d(2025, 3, 20)), hire('old-3', d(2025, 7, 2))];
    const loaded = [...baseCandidates(), ...offerCandidates(), ...activityCandidates()];
    const pack = build({ hireHistory: [...loaded, ...older], hiresCompleteFrom: null });
    const series = Object.fromEntries(pack.hires.monthly.map((p) => [p.month, p.hires]));
    expect(pack.hires.monthly[0].month).toBe('2025-03');
    expect(series['2025-03']).toBe(2);
    expect(series['2025-07']).toBe(1);
    // A month with no hire inside the full history is a real 0.
    expect(series['2025-05']).toBe(0);
    expect(pack.hires.historyNote).toBeNull();
  });

  it('starts at the first whole month the loaded hires are complete for, never showing earlier months as 0', () => {
    // The history is not in yet: a stray early hire the window kept (a
    // candidate still in play) must not draw a year of zeros behind it.
    const loaded = [...baseCandidates(), ...offerCandidates(), ...activityCandidates(), hire('stray', d(2024, 7, 15))];
    const pack = build({ candidates: loaded, hiresCompleteFrom: new Date(2025, 7, 24) });
    expect(pack.hires.monthly[0].month).toBe('2025-09');
    expect(pack.hires.monthly.some((p) => p.month < '2025-09')).toBe(false);
    expect(pack.hires.historyNote).toBe('Hires before September 2025 are not all loaded here, so these charts start there.');
    // Weeks before the cutoff are left out too, never counted as 0.
    const late = build({ candidates: loaded, hiresCompleteFrom: new Date(2026, 5, 1) });
    expect(late.hires.weekly.every((w) => w.weekStart >= new Date(2026, 5, 1))).toBe(true);
    expect(late.hires.weekly.length).toBeLessThan(WEEKLY_SERIES_WEEKS);
  });

  it('summarises the last closed month against the prior month', () => {
    const { lastClosedMonth } = build().hires;
    expect(lastClosedMonth).not.toBeNull();
    expect(lastClosedMonth!.month).toBe('2026-08');
    expect(lastClosedMonth!.name).toBe('August');
    expect(lastClosedMonth!.hires).toBe(8);
    expect(lastClosedMonth!.priorMonthName).toBe('July');
    expect(lastClosedMonth!.priorMonthHires).toBe(6);
  });

  it('flags a 12-month high only when all 11 earlier months exist and are beaten', () => {
    const { lastClosedMonth } = build().hires;
    expect(lastClosedMonth!.priorMonthsCompared).toBe(11);
    expect(lastClosedMonth!.isTwelveMonthHigh).toBe(true);
  });

  it('does not claim a 12-month high on a short series', () => {
    const candidates = [hire('s-1', d(2026, 7, 6)), hire('s-2', d(2026, 8, 3)), hire('s-3', d(2026, 8, 4))];
    const pack = build({ candidates });
    expect(pack.hires.lastClosedMonth!.priorMonthsCompared).toBe(1);
    expect(pack.hires.lastClosedMonth!.isTwelveMonthHigh).toBe(false);
    expect(pack.narrative.month).not.toContain('12-month high');
  });

  it('counts consecutive all-time record months', () => {
    // July (6) beat everything before it, August (8) beat July.
    expect(build().hires.lastClosedMonth!.consecutiveRecordMonths).toBe(2);
  });

  it('does not treat the first month of a dataset as a record', () => {
    const candidates = [hire('s-1', d(2026, 8, 3))];
    const pack = build({ candidates });
    expect(pack.hires.lastClosedMonth!.consecutiveRecordMonths).toBe(0);
  });

  it('anchors the cumulative total to the first month of the trailing 6-month window', () => {
    const { sinceAnchor } = build().hires;
    expect(sinceAnchor!.anchorMonth).toBe('2026-04');
    expect(sinceAnchor!.anchorName).toBe('April');
    expect(sinceAnchor!.throughMonth).toBe('2026-08');
    expect(sinceAnchor!.months).toBe(5);
    // 3 + 4 + 2 + 6 + 8 — the part-finished September is left out.
    expect(sinceAnchor!.hires).toBe(23);
  });
});

// ===== WEEKS =====

describe('weekly hires', () => {
  it('returns 26 complete weeks ending with last week', () => {
    const { weekly } = build().hires;
    expect(weekly.length).toBe(WEEKLY_SERIES_WEEKS);
    expect(weekly[weekly.length - 1].weekStart.toDateString()).toBe('Mon Aug 31 2026');
    expect(weekly.every((w) => w.weekStart.getDay() === 1)).toBe(true);
  });

  it('counts last week and this week to date separately', () => {
    const { lastWeek, thisWeekToDate } = build().hires;
    expect(lastWeek).toBe(3);
    expect(thisWeekToDate).toBe(1);
  });

  it('excludes hires dated after asOf from this week to date', () => {
    const candidates = [...baseCandidates(), hire('h-future', d(2026, 9, 11), 'R-NEW', 'Later Start')];
    const pack = build({ candidates });
    expect(pack.hires.thisWeekToDate).toBe(1);
    // The monthly series guards the same way: September so far is 2, not 3.
    expect(pack.hires.monthly.find((p) => p.month === '2026-09')!.hires).toBe(2);
  });

  it('marks the record week and breaks ties toward the most recent', () => {
    const { recordWeek, weekly } = build().hires;
    // Week of 3 May and week of 16 Aug both hold 4; the later one is the record.
    expect(recordWeek!.weekStart.toDateString()).toBe('Mon Aug 17 2026');
    expect(recordWeek!.hires).toBe(4);
    expect(recordWeek!.weeksCompared).toBe(WEEKLY_SERIES_WEEKS);
    expect(weekly.filter((w) => w.isRecord).length).toBe(1);
  });

  it('has no record week when nothing was hired in the window', () => {
    const pack = build({ candidates: [hire('old', d(2025, 10, 6))] });
    expect(pack.hires.recordWeek).toBeNull();
  });
});

// ===== NULL HANDLING =====

describe('null handling', () => {
  it('ignores a Hired disposition with no hired_at', () => {
    const pack = build();
    const total = pack.hires.monthly.reduce((sum, p) => sum + p.hires, 0);
    // 36 calendar hires + 3 last week + 1 this week; h-no-date is not counted.
    expect(total).toBe(40);
  });

  it('leaves an empty pack when there are no dated hires', () => {
    const pack = build({ candidates: [] });
    expect(pack.hires.monthly).toEqual([]);
    expect(pack.hires.lastClosedMonth).toBeNull();
    expect(pack.hires.sinceAnchor).toBeNull();
    expect(pack.narrative.month).toBeNull();
    expect(pack.rolesFilled.total).toBe(0);
  });
});

// ===== ACTIVITY =====

describe('last week activity', () => {
  it('reads the same counts the Overview weekly trends produce', () => {
    const { activity } = build();
    expect(activity.recruiterScreens).toBe(2);
    expect(activity.teamScreens).toBe(2);
    expect(activity.interviews).toBe(1);
    expect(activity.applicationsReceived).toBe(4);
  });

  it('leaves held interviews unknown, not 0, when the data records none', () => {
    const stageOnly = activityEvents().filter((e) => e.event_type === EventType.STAGE_CHANGE);
    const pack = build({ events: stageOnly });
    expect(pack.activity).toMatchObject({ recruiterScreens: null, teamScreens: null, interviews: null, applicationsReceived: 4 });
    expect(pack.narrative.activity).toBe('Last week: recruiter screens 2 entered, held not recorded; HM screens 1 entered, held not recorded; onsites 0 entered, held not recorded; 4 applications received.');
  });

  it('says "not recorded" for just the series whose stage the data has no interview at', () => {
    // No screen interview anywhere (the Ultimate demo's shape): screens are
    // unknown, HM screens and onsites keep their counts.
    const noScreens = activityEvents().filter((e) => e.event_type !== EventType.SCREEN_COMPLETED);
    const pack = build({ events: noScreens });
    expect(pack.activity).toMatchObject({ recruiterScreens: null, teamScreens: 2, interviews: 1, applicationsReceived: 4 });
    expect(pack.narrative.activity).toBe('Last week: recruiter screens 2 entered, held not recorded; HM screens 2 entered, 2 held; onsites 1 entered, 1 held; 4 applications received.');
  });

  it('counts an interview recorded by scorecard alone, unless the org switch is off', () => {
    // a-7 was never booked last week; the interviewer filed a scorecard
    // naming Thursday 3 Sep as the onsite day.
    const card = makeEvent({
      event_id: 'e-o-card', candidate_id: 'a-7', req_id: 'R-NEW', event_at: d(2026, 9, 4),
      event_type: EventType.FEEDBACK_SUBMITTED, to_stage: CanonicalStage.ONSITE, actor_user_id: 'u-hm1',
      metadata_json: JSON.stringify({ interviewer_id: 'u-hm1', gh_interview_id: 12, interview_name: 'Onsite', interviewed_at: d(2026, 9, 3).toISOString() }),
    });
    // The kit was booked on a role not loaded here (placed at no stage,
    // cancelled): a card for a kit never booked anywhere is a review step.
    const kitBooked = makeEvent({
      event_id: 'kit-booked', candidate_id: 'c-elsewhere', req_id: 'req-elsewhere', event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: null,
      actor_user_id: 'u-coordinator', event_at: new Date('2026-01-05T17:00:00Z'),
      metadata_json: JSON.stringify({ interview_name: 'Onsite', cancelled_at: '2026-01-04T17:00:00Z' }),
    });
    const events = [...activityEvents(), card, kitBooked];
    expect(build({ events }).activity).toMatchObject({ recruiterScreens: 2, teamScreens: 2, interviews: 2 });
    expect(build({ events, config: { ...DEFAULT_CONFIG, countScorecardOnlyInterviews: false } }).activity).toMatchObject({ recruiterScreens: 2, teamScreens: 2, interviews: 1 });
  });

  it('carries the held counts the app worked out (never-booked kits counted at Greenhouse\'s stage) through the share link unchanged', () => {
    // The link stores the activity the app built from every loaded row and the
    // store's booked-kit set; the share policy strips booking metadata, so the
    // held rule must never run again on what the link serves.
    const card = makeEvent({
      event_id: 'e-o-card', candidate_id: 'a-7', req_id: 'R-NEW', event_at: d(2026, 9, 4),
      event_type: EventType.FEEDBACK_SUBMITTED, to_stage: CanonicalStage.ONSITE, actor_user_id: 'u-hm1',
      metadata_json: JSON.stringify({ interviewer_id: 'u-hm1', gh_interview_id: 12, interview_name: 'Onsite', interviewed_at: d(2026, 9, 3).toISOString() }),
    });
    const kitBooked = makeEvent({
      event_id: 'kit-booked', candidate_id: 'c-elsewhere', req_id: 'req-elsewhere', event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: null,
      actor_user_id: 'u-coordinator', event_at: new Date('2026-01-05T17:00:00Z'),
      metadata_json: JSON.stringify({ interview_name: 'Onsite', cancelled_at: '2026-01-04T17:00:00Z' }),
    });
    // Application Review is never booked anywhere: until an admin maps the step, a-1's card counts as an HM screen.
    const reviewCard = makeEvent({
      event_id: 'e-review-card', candidate_id: 'a-1', req_id: 'R-NEW', event_at: d(2026, 9, 2),
      event_type: EventType.FEEDBACK_SUBMITTED, to_stage: CanonicalStage.HM_SCREEN, actor_user_id: 'u-hm1',
      metadata_json: JSON.stringify({ interviewer_id: 'u-hm1', gh_interview_id: 13, interview_name: 'Application Review', interviewed_at: d(2026, 9, 2).toISOString() }),
    });
    const events = [...activityEvents(), card, kitBooked, reviewCard];
    const kits = bookedKitsOf(events);
    const pack = build({ events, bookedKits: kits, interviewStages: interviewStagesRecorded(events, { bookedKits: kits }) });
    expect(pack.activity).toMatchObject({ recruiterScreens: 2, teamScreens: 3, interviews: 2 });
    // The booked-kit set changes no count: the review card counts with or without its kit in it.
    expect(build({ events, bookedKits: new Set([...kits, 'application review']) }).activity.teamScreens).toBe(3);
    expect(build({ events, bookedKits: new Set() }).activity.teamScreens).toBe(3);

    // What the share function serves a reader: the stored row, sanitized again.
    const stored = JSON.parse(JSON.stringify(buildHiringUpdateSharePayload({ pack, maskNames: false })));
    const served = sanitizeSharePayload(HIRING_UPDATE_KIND, stored).payload as unknown as HiringUpdateSharePayload;
    expect(reviveHiringUpdatePack(served.pack).activity).toEqual(pack.activity);
  });

  it('counts 0, not "not recorded", for a slice with no interviews when the unfiltered data records them', () => {
    // A source filter left only stage moves; the provider asked the data
    // before the filter, which records all three stages.
    const stageOnly = activityEvents().filter((e) => e.event_type === EventType.STAGE_CHANGE);
    const pack = build({ events: stageOnly, interviewStages: { SCREEN: true, HM_SCREEN: true, ONSITE: true } });
    expect(pack.activity).toMatchObject({ recruiterScreens: 0, teamScreens: 0, interviews: 0 });
    expect(pack.narrative.activity).toBe('Last week: recruiter screens 2 entered, 0 held; HM screens 1 entered, 0 held; onsites 0 entered, 0 held; 4 applications received.');
  });
});

// ===== ROLES FILLED =====

describe('roles filled last week', () => {
  it('lists one row per hire, grouped by headcount kind', () => {
    const { rolesFilled } = build();
    expect(rolesFilled.total).toBe(3);
    expect(rolesFilled.groups.map((g) => [g.kind, g.count])).toEqual([
      ['New', 1],
      ['Backfill', 1],
      ['Unbudgeted', 1],
    ]);
  });

  it('carries the req number, hiring manager, recruiter and the ids the screen resolves the new hire from', () => {
    const row = build().rolesFilled.rows.find((r) => r.candidateId === 'h-week-new')!;
    expect(row.reqNumber).toBe('JR100');
    expect(row.reqTitle).toBe('Director, Direct Procurement');
    expect(row.hiringManagerName).toBe('Hiring Manager Beta');
    expect(row.recruiterName).toBe('Dana Recruiter');
    expect(row.atsCandidateId).toBe('4242');
    // The pack never carries the new hire's name: a permitted viewer's screen
    // resolves it from the protected store by these ids, as a separate prop.
    expect(row).not.toHaveProperty('newHireName');
    expect(row).not.toHaveProperty('candidateName');
    expect(row).not.toHaveProperty('name');
  });

  it('keeps a missing ATS person id null rather than inventing one', () => {
    const row = build().rolesFilled.rows.find((r) => r.candidateId === 'h-week-backfill')!;
    expect(row.atsCandidateId).toBeNull();
    expect(row.hiringManagerName).toBe('Hiring Manager Delta');
  });

  it('keeps a placeholder hiring manager null', () => {
    const row = build().rolesFilled.rows.find((r) => r.candidateId === 'h-week-unspec')!;
    expect(row.hiringManagerName).toBeNull();
  });

  it('omits groups with no rows', () => {
    const candidates = [hire('h-week-new', d(2026, 8, 31), 'R-NEW')];
    const pack = build({ candidates });
    expect(pack.rolesFilled.groups.map((g) => g.kind)).toEqual(['New']);
  });
});

// ===== HEADCOUNT KIND =====

describe('headcountKindOf', () => {
  it('prefers an explicit headcount_type', () => {
    expect(headcountKindOf(makeReq({ req_id: 'x', headcount_type: HeadcountType.New }))).toBe('New');
    expect(headcountKindOf(makeReq({ req_id: 'x', headcount_type: HeadcountType.Backfill }))).toBe('Backfill');
  });

  it('leaves intern and contractor headcount unspecified rather than guessing', () => {
    expect(headcountKindOf(makeReq({ req_id: 'x', headcount_type: HeadcountType.Intern }))).toBe('Unspecified');
    expect(headcountKindOf(makeReq({ req_id: 'x', headcount_type: HeadcountType.Contractor }))).toBe('Unspecified');
  });

  it.each([
    ['New Headcount', 'New'],
    ['Addition', 'New'],
    ['Backfill', 'Backfill'],
    ['Post for Competitive Fill', 'Backfill'],
    ['Unapproved Position', 'Unbudgeted'],
    ['  new headcount  ', 'New'],
    ['Something Else', 'Unspecified'],
  ])('maps the ATS custom field %s to %s', (value, expected) => {
    const req = makeReq({ req_id: 'x', raw_data: { custom_fields: { additional_headcount_or_replacement: value } } });
    expect(headcountKindOf(req)).toBe(expected);
  });

  it('is Unspecified when nothing was recorded', () => {
    expect(headcountKindOf(makeReq({ req_id: 'x' }))).toBe('Unspecified');
    expect(headcountKindOf(makeReq({ req_id: 'x', raw_data: null }))).toBe('Unspecified');
    expect(headcountKindOf(makeReq({ req_id: 'x', raw_data: { custom_fields: {} } }))).toBe('Unspecified');
    expect(headcountKindOf(undefined)).toBe('Unspecified');
  });
});

// ===== OFFERS OUT =====

describe('offers out', () => {
  it('counts offers still waiting on an answer', () => {
    expect(build().offers.liveNow).toBe(3);
  });

  it('compares against the largest book at any prior week-end in 26 weeks', () => {
    const { offers } = build();
    expect(offers.weeksCompared).toBe(WEEKLY_SERIES_WEEKS);
    expect(offers.maxPriorWeeks).toBe(5);
    expect(offers.isHighestInWindow).toBe(false);
    expect(build().narrative.offers).toBe('Offers out: 3 live now, below the 26-week high of 5.');
  });

  it('reports a new high only when it beats every prior week', () => {
    const candidates = [...baseCandidates(), ...offerCandidates()];
    for (let i = 1; i <= 4; i += 1) {
      candidates.push(makeCandidate({ candidate_id: `o-extra-${i}`, req_id: 'R-NEW', offer_extended_at: d(2026, 9, 7) }));
    }
    const pack = build({ candidates });
    expect(pack.offers.liveNow).toBe(7);
    expect(pack.offers.isHighestInWindow).toBe(true);
    expect(pack.narrative.offers).toBe('Offers out: 7 live now, the most in 26 weeks.');
  });

  it('excludes a resolved offer with no resolution date from both counts', () => {
    const { offers } = build();
    expect(offers.unplaceableOffers).toBe(1);
  });
});

// ===== PIPELINE PUSHES =====

describe('pipeline pushes', () => {
  const pushReq = makeReq({ req_id: 'R-PUSH', req_title: 'Build Cloud Engineer' });

  function pushFixture() {
    const candidates: Candidate[] = [];
    const events: Event[] = [];
    for (let i = 1; i <= 6; i += 1) {
      candidates.push(makeCandidate({ candidate_id: `p-${i}`, req_id: 'R-PUSH', current_stage: 'SCREEN' }));
    }
    // Three recruiter screens, two team screens, one offer inside the 4-week window.
    events.push(makeEvent({ event_id: 'p-e1', candidate_id: 'p-1', req_id: 'R-PUSH', event_at: d(2026, 8, 12), to_stage: CanonicalStage.SCREEN }));
    events.push(makeEvent({ event_id: 'p-e2', candidate_id: 'p-2', req_id: 'R-PUSH', event_at: d(2026, 8, 20), to_stage: CanonicalStage.SCREEN }));
    events.push(makeEvent({ event_id: 'p-e3', candidate_id: 'p-3', req_id: 'R-PUSH', event_at: d(2026, 9, 1), to_stage: CanonicalStage.SCREEN }));
    events.push(makeEvent({ event_id: 'p-e4', candidate_id: 'p-1', req_id: 'R-PUSH', event_at: d(2026, 8, 25), to_stage: CanonicalStage.HM_SCREEN }));
    events.push(makeEvent({ event_id: 'p-e5', candidate_id: 'p-2', req_id: 'R-PUSH', event_at: d(2026, 9, 2), to_stage: CanonicalStage.HM_SCREEN }));
    events.push(makeEvent({ event_id: 'p-e6', candidate_id: 'p-1', req_id: 'R-PUSH', event_at: d(2026, 9, 3), to_stage: CanonicalStage.OFFER }));
    // Before the window: not counted.
    events.push(makeEvent({ event_id: 'p-e7', candidate_id: 'p-4', req_id: 'R-PUSH', event_at: d(2026, 6, 1), to_stage: CanonicalStage.SCREEN }));
    return { candidates, events };
  }

  it('lists a funnel line for titles with enough active candidates', () => {
    const { candidates, events } = pushFixture();
    const pack = build({ requisitions: [...REQS, pushReq], candidates, events });
    expect(pack.pipelinePushes).toEqual([
      { title: 'Build Cloud Engineer', activeCandidates: 6, recruiterScreens: 3, teamScreens: 2, offersExtended: 1 },
    ]);
  });

  it('skips titles below the active-candidate floor', () => {
    const { candidates, events } = pushFixture();
    const pack = build({ requisitions: [...REQS, pushReq], candidates: candidates.slice(0, 4), events });
    expect(pack.pipelinePushes).toEqual([]);
  });
});

// ===== NARRATIVE AND PLAIN TEXT =====

describe('narrative', () => {
  it('states the closed month with direction, comparison and streak', () => {
    expect(build().narrative.month).toBe(
      'August closed at 8 hires, a 12-month high, up from 6 in July. That is 2 record months in a row.',
    );
  });

  it('states the cumulative total and the record week with their windows', () => {
    const { narrative } = build();
    expect(narrative.sinceAnchor).toBe('Since April: 23 hires through August.');
    expect(narrative.recordWeek).toBe('Record week in the last 26 weeks: Aug 17 at 4 hires.');
  });

  it('states last week and this week to date', () => {
    expect(build().narrative.week).toBe('Last week closed at 3 hires. This week is at 1 so far.');
  });

  it('states last week activity with the labels the funnel uses', () => {
    expect(build().narrative.activity).toBe(
      'Last week: recruiter screens 3 entered, 2 held; HM screens 2 entered, 2 held; onsites 1 entered, 1 held; 4 applications received.',
    );
  });
});

describe('formatWeeklyHiringUpdateText', () => {
  const text = formatWeeklyHiringUpdateText(build(), 'Contoso Ltd');

  it('opens with the org and the week', () => {
    expect(text.startsWith('Weekly hiring update — Contoso Ltd')).toBe(true);
    expect(text).toContain('Week of Aug 31 – Sep 6, as of Sep 8, 2026');
  });

  it('carries every headline number', () => {
    expect(text).toContain('August closed at 8 hires');
    expect(text).toContain('Since April: 23 hires through August.');
    expect(text).toContain('Last week closed at 3 hires. This week is at 1 so far.');
    expect(text).toContain('Offers out: 3 live now, below the 26-week high of 5.');
  });

  it('bullets the roles as title - hiring manager, with no new-hire segment', () => {
    expect(text).toContain('Roles filled last week (3)');
    expect(text).toContain('New positions (1)');
    expect(text).toMatch(/^• Director, Direct Procurement - Hiring Manager Beta$/m);
    expect(text).toContain('Backfills (1)');
    expect(text).toMatch(/^• Senior Project Engineer - Hiring Manager Delta$/m);
    expect(text).toMatch(/^• Process Technician - —$/m);
  });

  it('ends with the footer that says names are not in copied or downloaded text', () => {
    expect(NAMES_NOT_IN_TEXT).toBe('Candidate names are not included in copied or downloaded text.');
    expect(text.endsWith(NAMES_NOT_IN_TEXT)).toBe(true);
    // Nothing that identifies a hire travels either: no candidate or ATS person ids.
    expect(text).not.toMatch(/h-week-|h-thisweek|4242|4243/);
  });

  it('contains no markdown tables', () => {
    expect(text).not.toContain('|');
  });
});

// ===== OUTREACH (JUICEBOX) =====

describe('outreach line', () => {
  // asOf is Tue 8 Sep: the last complete UTC week is Aug 31, the report's own last week.
  const SYNCED_AT = '2026-09-08T06:00:00Z';
  const WEEKS = ['2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24', '2026-08-31', '2026-09-07'];
  const outreachRow = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
    week_start: '2026-08-31', recruiter_key: 'jb-dana', recruiter_email: 'dana@example.test', recruiter_name: 'Dana Recruiter', enrolled_by: 'recruiter',
    contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
    searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
  });
  const ROWS = [
    outreachRow({ week_start: '2026-08-03', contacted: 1200 }),
    outreachRow({ week_start: '2026-08-10', contacted: 1300 }),
    outreachRow({ week_start: '2026-08-17', contacted: 1244 }),
    outreachRow({ week_start: '2026-08-24', contacted: 1200 }),
    outreachRow({ contacted: 402, replied: 60, interested: 15, still_running: 150 }),
    outreachRow({ enrolled_by: 'agent_auto', contacted: 610, replied: 34, interested: 6, still_running: 400 }),
  ];
  const snapshot = (o: Partial<OutreachSnapshot> = {}): OutreachSnapshot => ({
    orgId: 'org-1', available: true, connection: { connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null },
    connectionError: null, rows: ROWS, weeks: WEEKS.map(week_start => ({ week_start, synced_at: SYNCED_AT, truncated: false })),
    rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT, ...o,
  });
  const outreachFor = (filters: MetricFilters, o: Partial<OutreachSnapshot> = {}) =>
    buildOutreachSummary({ snapshot: snapshot(o), window: WEEKLY_OUTREACH_WINDOW, filters, users: USERS, now: AS_OF });
  /** The summary and the read times of the snapshot it was built from. */
  const withOutreach = (filters: MetricFilters, o: Partial<OutreachSnapshot> = {}) => ({ outreach: outreachFor(filters, o), outreachRead: snapshot(o) });
  const LINE = 'Outreach (Juicebox): 1,012 people put into outreach last week, 18% below the 4-week average of 1,236. 94 have replied so far, 21 positive. Agents put 610 of them into outreach with no one approving.';

  it('adds one line under last week\'s activity, with the team totals behind it', () => {
    const pack = build(withOutreach(FILTERS));
    expect(pack.narrative.outreach).toBe(LINE);
    expect(pack.outreach).toMatchObject({ state: 'ok', weekOf: '2026-08-31', contacted: 1012, priorAvgContacted: 1236, changePct: -18, agentAuto: 610, note: null });
    const text = formatWeeklyHiringUpdateText(pack, 'Contoso Ltd').split('\n');
    expect(text[text.indexOf(pack.narrative.activity) + 1]).toBe(LINE);
  });

  it('is left out under a business unit filter, saying why in the app', () => {
    const filters = { ...FILTERS, businessUnits: ['Cells'] };
    const pack = build({ filters, ...withOutreach(filters) });
    expect(pack.narrative.outreach).toBeNull();
    expect(pack.outreach).toMatchObject({ state: 'filtered_out', contacted: null });
    expect(pack.outreach!.note).toContain('Business unit does not narrow it');
    expect(formatWeeklyHiringUpdateText(pack)).not.toContain('Outreach (Juicebox)');
  });

  it('says why there is no line when Juicebox cannot tell last week, per reader', () => {
    const reauth = outreachFor(FILTERS, { connection: { connected: true, status: 'reauth_required', last_synced_at: SYNCED_AT, last_sync_started_at: null } });
    const member = build({ outreach: reauth });
    expect(member.narrative.outreach).toBeNull();
    expect(member.outreach!.note).toMatch(/^Juicebox needs a fresh sign-in\. .* An organization admin can sign in again\.$/);
    expect(build({ outreach: reauth, outreachAudience: { isAdmin: true } }).outreach!.note).not.toMatch(/organization admin/);
  });

  it('has no line while last week was read only before it ended, saying why in the app', () => {
    // The last run read Aug 31 on its Sunday evening; none since has.
    const weeks = WEEKS.map(week_start => ({ week_start, synced_at: week_start === '2026-08-31' ? '2026-09-06T20:00:00Z' : SYNCED_AT, truncated: false }));
    const pack = build(withOutreach(FILTERS, { weeks }));
    expect(pack.narrative.outreach).toBeNull();
    expect(pack.outreach).toMatchObject({ state: 'unavailable', contacted: null, note: 'Last week is not fully synced from Juicebox yet.' });
    expect(formatWeeklyHiringUpdateText(pack)).not.toContain('Outreach (Juicebox)');
    // Without read times no week can be called final.
    expect(build({ outreach: outreachFor(FILTERS) }).narrative.outreach).toBeNull();
  });

  it('carries nothing about outreach when none was given, and attaching none changes nothing', () => {
    const pack = build();
    expect('outreach' in pack).toBe(false);
    expect('outreach' in pack.narrative).toBe(false);
    expect(withWeeklyOutreach(pack, null)).toBe(pack);
    expect(formatWeeklyHiringUpdateText(pack)).not.toContain('Outreach (Juicebox)');
  });

  it('holds no person, email or Juicebox id', () => {
    const text = JSON.stringify(build(withOutreach(FILTERS)).outreach);
    for (const secret of ['@', 'jb-dana', 'Dana Recruiter']) expect(text).not.toContain(secret);
  });
});
