import { addDays, format, startOfDay } from 'date-fns';
import type { ApplicationJourney, PipelineStage } from './openReqPipelineEvidence';
import type { openReqWeeklyActivity } from './openReqWeeklyActivity';

type WeeklyActivity = ReturnType<typeof openReqWeeklyActivity>;

/**
 * A day in the role's activity calendar.
 * - `day`: a counted day; `count` may be 0 (nothing recorded that day).
 * - `preopen`: before the role opened and nothing recorded — unknown, not zero.
 * - `future`: after the cutoff in the current week — not yet happened.
 */
export type CalendarDayState = 'day' | 'preopen' | 'future';

export interface CalendarDay {
  /** Local calendar date, yyyy-MM-dd. */
  key: string;
  date: Date;
  /** The Monday-start week this day belongs to — the weekly chart's row key. */
  weekKey: string;
  state: CalendarDayState;
  isToday: boolean;
  count: number;
  /** 0 = nothing recorded, 1–4 = share of the busiest day, in quarters. */
  level: 0 | 1 | 2 | 3 | 4;
  /** Per-series counts in series order, zero series left out. */
  bySeries: { key: string; label: string; count: number }[];
  /** The applications behind each series' count, keyed by series. */
  people: Record<string, ApplicationJourney[]>;
}

export interface CalendarWeek {
  key: string;
  label: string;
  partial: boolean;
  /** Monday first, Sunday last: always seven days. */
  days: CalendarDay[];
}

export interface ActivityCalendar {
  weeks: CalendarWeek[];
  /** The busiest counted day in the window — the top of the scale. */
  max: number;
  total: number;
  /** A month label over the first week column whose Monday falls in a new month. */
  months: { weekIndex: number; label: string }[];
}

/** The arrival a series records for a journey — the date the weekly chart bucketed it by. */
export function seriesArrival(journey: ApplicationJourney, seriesKey: string): Date | null {
  if (seriesKey === 'declined') return journey.declinedAt ?? null;
  if (seriesKey === 'withdrew') return journey.withdrewAt ?? null;
  return seriesKey === 'accepted' ? journey.acceptedAt ?? null : journey.reached.get(seriesKey as PipelineStage)?.first ?? null;
}

/** Quarters of the busiest day, so the scale has four steps above zero. */
export function activityLevel(count: number, max: number): CalendarDay['level'] {
  if (count <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((count / max) * 4))) as CalendarDay['level'];
}

/**
 * Splits the weekly chart's rows into days. It counts exactly what the weekly
 * chart counted — the same applications, deduped and cutoff-clamped by
 * `openReqWeeklyActivity` — re-bucketed by the local calendar day of their
 * arrival, for the series in `keys`. Days run in local time like the rest of
 * the page; weeks start Monday (src/weekStart.ts).
 */
export function openReqActivityCalendar(activity: WeeklyActivity, keys: string[], cutoff: Date, openedAt?: Date | null): ActivityCalendar {
  const series = activity.series.filter(item => keys.includes(item.key));
  const todayKey = format(cutoff, 'yyyy-MM-dd');
  const openedDay = openedAt && Number.isFinite(openedAt.getTime()) ? startOfDay(openedAt) : null;
  const weeks: CalendarWeek[] = [];
  const byDay = new Map<string, CalendarDay>();
  for (const row of activity.rows) {
    // The row key is the local Monday, yyyy-MM-dd; parse it back as local time.
    const [y, m, d] = row.key.split('-').map(Number);
    const monday = new Date(y, m - 1, d);
    const days: CalendarDay[] = [];
    for (let offset = 0; offset < 7; offset++) {
      const date = addDays(monday, offset);
      const key = format(date, 'yyyy-MM-dd');
      const day: CalendarDay = {
        key, date, weekKey: row.key, state: key > todayKey ? 'future' : 'day', isToday: key === todayKey,
        count: 0, level: 0, bySeries: [], people: {},
      };
      days.push(day);
      byDay.set(key, day);
    }
    weeks.push({ key: row.key, label: row.label, partial: row.partial, days });
    for (const item of series) for (const journey of row.people[item.key] || []) {
      const at = seriesArrival(journey, item.key);
      if (!at) continue;
      const day = byDay.get(format(at, 'yyyy-MM-dd'));
      if (!day || day.state === 'future') continue;
      day.count++;
      (day.people[item.key] ||= []).push(journey);
    }
  }
  let max = 0;
  let total = 0;
  for (const day of byDay.values()) {
    max = Math.max(max, day.count);
    total += day.count;
    // Before the role opened, an empty day is unknown rather than zero. A day
    // with recorded arrivals still shows them: the records are the truth.
    if (day.state === 'day' && !day.count && openedDay && day.date < openedDay) day.state = 'preopen';
    day.bySeries = series.flatMap(item => {
      const count = day.people[item.key]?.length || 0;
      return count ? [{ key: item.key, label: item.label, count }] : [];
    });
  }
  for (const day of byDay.values()) day.level = activityLevel(day.count, max);
  const months: ActivityCalendar['months'] = [];
  weeks.forEach((week, weekIndex) => {
    const monday = week.days[0].date;
    const previous = weeks[weekIndex - 1]?.days[0].date;
    if (!previous || previous.getMonth() !== monday.getMonth()) months.push({ weekIndex, label: format(monday, 'MMM') });
  });
  // A leading partial month one column wide would collide with the next label.
  if (months.length > 1 && months[1].weekIndex - months[0].weekIndex < 2) months.shift();
  return { weeks, max, total, months };
}

/** "Tue Sep 30 · 6 events: 2 Recruiter screen, 3 Interview, 1 Offer" */
export function describeCalendarDay(day: CalendarDay): string {
  const date = format(day.date, 'EEE MMM d');
  if (day.state === 'future') return `${date} · Not yet`;
  if (day.state === 'preopen') return `${date} · Before the role opened`;
  if (!day.count) return `${date} · No recorded activity`;
  return `${date} · ${day.count} ${day.count === 1 ? 'event' : 'events'}: ${day.bySeries.map(item => `${item.count} ${item.label}`).join(', ')}`;
}
