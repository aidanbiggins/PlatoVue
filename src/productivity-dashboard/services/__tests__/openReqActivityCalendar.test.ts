import { activityLevel, describeCalendarDay, openReqActivityCalendar } from '../openReqActivityCalendar';
import { openReqWeeklyActivity } from '../openReqWeeklyActivity';
import { buildOpenReqPipelineEvidence } from '../openReqPipelineEvidence';
import { buildOpenReqInventory } from '../openReqStatusService';
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../types/entities';
import type { Candidate, Requisition } from '../../types/entities';

// Local-time dates throughout: the calendar buckets by the viewer's day.
const local = (month: number, day: number, hour = 12, minute = 0) => new Date(2026, month - 1, day, hour, minute);
const cutoff = local(9, 12); // Saturday Sep 12, noon
const req = { req_id: 'role', status: RequisitionStatus.Open } as Requisition;
const person = (id: string, applied: Date | null, screen?: Date): Candidate => ({
  candidate_id: id, req_id: 'role', disposition: CandidateDisposition.Active, current_stage: screen ? 'SCREEN' : 'APPLIED',
  applied_at: applied, stage_timestamps: screen ? { screen_at: screen } : undefined,
} as Candidate);

function build(people: Candidate[], openedAt: Date | null = null, weeks = 8, keys?: string[]) {
  const row = buildOpenReqInventory([req], people, [], DEFAULT_CONFIG, cutoff)[0];
  const evidence = buildOpenReqPipelineEvidence([req], people, [], DEFAULT_CONFIG, cutoff)(row);
  const activity = openReqWeeklyActivity(evidence, cutoff, weeks, openedAt);
  return { activity, calendar: openReqActivityCalendar(activity, keys || activity.series.map(item => item.key), cutoff, openedAt) };
}
const dayOf = (calendar: ReturnType<typeof build>['calendar'], key: string) => calendar.weeks.flatMap(week => week.days).find(day => day.key === key)!;

it('lays out one Monday-to-Sunday column per week of the weekly chart', () => {
  const { activity, calendar } = build([person('a', local(9, 1))], local(1, 1));
  expect(calendar.weeks.map(week => week.key)).toEqual(activity.rows.map(row => row.key));
  for (const week of calendar.weeks) {
    expect(week.days).toHaveLength(7);
    expect(week.days[0].date.getDay()).toBe(1);
    expect(week.days[6].date.getDay()).toBe(0);
  }
});

it('puts a late Sunday arrival on Sunday of its own week and an early Monday on the next', () => {
  const { calendar } = build([person('sun', local(9, 6, 23, 30)), person('mon', local(9, 7, 0, 15))], local(1, 1));
  const sunday = dayOf(calendar, '2026-09-06');
  expect(sunday.weekKey).toBe('2026-08-31');
  expect(sunday.count).toBe(1);
  const monday = dayOf(calendar, '2026-09-07');
  expect(monday.weekKey).toBe('2026-09-07');
  expect(monday.count).toBe(1);
});

it('adds up, week by week, to the weekly chart for the same series', () => {
  const people = [person('a', local(8, 20)), person('b', local(9, 1), local(9, 9)), person('c', local(9, 2), local(9, 9, 18)), person('d', local(9, 11))];
  const { activity, calendar } = build(people, local(8, 1));
  for (const row of activity.rows) {
    const week = calendar.weeks.find(item => item.key === row.key)!;
    const plotted = Object.values(row.counts).reduce((sum, count) => sum + count, 0);
    expect(week.days.reduce((sum, day) => sum + day.count, 0)).toBe(plotted);
    for (const day of week.days) for (const item of day.bySeries) expect(day.people[item.key]).toHaveLength(item.count);
  }
  expect(dayOf(calendar, '2026-09-09').bySeries).toEqual([{ key: 'SCREEN', label: 'Recruiter screen', count: 2 }]);
});

it('counts only the series selected on the chart', () => {
  const people = [person('b', local(9, 9), local(9, 9))];
  const { calendar } = build(people, local(8, 1), 8, ['SCREEN']);
  expect(dayOf(calendar, '2026-09-09').count).toBe(1);
  expect(dayOf(calendar, '2026-09-09').bySeries.map(item => item.key)).toEqual(['SCREEN']);
});

it('leaves days before the role opened empty rather than zero, but keeps recorded arrivals', () => {
  const { calendar } = build([person('early', local(9, 1))], local(9, 2, 9));
  // Window starts the week of the first record (Mon Aug 31).
  expect(dayOf(calendar, '2026-08-31').state).toBe('preopen');
  expect(dayOf(calendar, '2026-09-01').state).toBe('day');
  expect(dayOf(calendar, '2026-09-01').count).toBe(1);
  expect(dayOf(calendar, '2026-09-02').state).toBe('day');
  expect(dayOf(calendar, '2026-09-03').count).toBe(0);
  // No open date: nothing is marked unknown.
  const { calendar: unknownOpen } = build([person('early', local(9, 1))]);
  expect(unknownOpen.weeks.flatMap(week => week.days).some(day => day.state === 'preopen')).toBe(false);
});

it('outlines today, leaves later days blank, and never counts after the cutoff', () => {
  const { calendar } = build([person('morning', local(9, 12, 9)), person('evening', local(9, 12, 18))], local(8, 1));
  const today = dayOf(calendar, '2026-09-12');
  expect(today.isToday).toBe(true);
  expect(today.state).toBe('day');
  expect(today.count).toBe(1);
  expect(dayOf(calendar, '2026-09-13').state).toBe('future');
  expect(calendar.weeks.flatMap(week => week.days).filter(day => day.isToday)).toHaveLength(1);
});

it('scales in four steps from the busiest day', () => {
  expect([0, 1, 2, 3, 4, 5, 8].map(count => activityLevel(count, 8))).toEqual([0, 1, 1, 2, 2, 3, 4]);
  expect(activityLevel(1, 1)).toBe(4);
  expect(activityLevel(0, 0)).toBe(0);
  const { calendar } = build([person('a', local(9, 9)), person('b', local(9, 9)), person('c', local(9, 10))], local(8, 1));
  expect(calendar.max).toBe(2);
  expect(calendar.total).toBe(3);
  expect(dayOf(calendar, '2026-09-09').level).toBe(4);
  expect(dayOf(calendar, '2026-09-10').level).toBe(2);
});

it('labels a month over the first column of each month, dropping a one-column lead', () => {
  const { calendar } = build([person('a', local(9, 1))], local(1, 1), 12);
  // Twelve weeks back from Sep 7: Jun 22 … Sep 7.
  expect(calendar.months.map(month => month.label)).toEqual(['Jun', 'Jul', 'Aug', 'Sep']);
  const short = build([person('a', local(8, 31))], local(8, 31), 2).calendar;
  expect(short.months.map(month => month.label)).toEqual(['Sep']);
});

it('describes a day as the tooltip reads it', () => {
  const { calendar } = build([person('a', local(9, 9), local(9, 9)), person('b', local(9, 9), local(9, 9))], local(9, 2, 9));
  expect(describeCalendarDay(dayOf(calendar, '2026-09-09'))).toBe('Wed Sep 9 · 4 events: 2 Review, 2 Recruiter screen');
  expect(describeCalendarDay(dayOf(calendar, '2026-09-10'))).toBe('Thu Sep 10 · No recorded activity');
  expect(describeCalendarDay(dayOf(calendar, '2026-09-13'))).toBe('Sun Sep 13 · Not yet');
  expect(describeCalendarDay(dayOf(calendar, '2026-08-31'))).toBe('Mon Aug 31 · Before the role opened');
});
