/**
 * The interview calendar's view, kept in the URL so a link opens the same
 * week, view and filters: `week` (the Monday), `day`, `view`, `stages` and
 * `interviewer`. The search is not here: it matches candidate names, and a
 * name in a URL lands in shared links, browser history and request logs.
 */
import { addDays, format, isValid, startOfDay, startOfWeek } from 'date-fns';
import { CALENDAR_STAGES, type CalendarStage } from '../../../services/interviewCalendarService';
import { formatDateRange } from '../format';

export type CalendarView = 'week' | 'day' | 'list';
const VIEWS: CalendarView[] = ['week', 'day', 'list'];

export interface CalendarViewState {
  /** Monday of the week on screen. */
  week: Date;
  /** The day the Day view shows; null = today when today is in the week, else the Monday. */
  day: Date | null;
  /** Null when the URL names none; the page picks by screen size. */
  view: CalendarView | null;
  stages: CalendarStage[];
  interviewer: string | null;
}

const parseDay = (value: string | null): Date | null => {
  const m = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isValid(d) ? d : null;
};

export const dayParam = (d: Date) => format(d, 'yyyy-MM-dd');

export function parseCalendarView(params: URLSearchParams, now: Date): CalendarViewState {
  const week = startOfWeek(parseDay(params.get('week')) ?? now);
  const view = params.get('view');
  const stages = (params.get('stages') ?? '').split(',').filter((s): s is CalendarStage => (CALENDAR_STAGES as string[]).includes(s));
  const day = parseDay(params.get('day'));
  return {
    week,
    day: day && startOfWeek(day).getTime() === week.getTime() ? startOfDay(day) : null,
    view: VIEWS.includes(view as CalendarView) ? (view as CalendarView) : null,
    stages,
    interviewer: params.get('interviewer') || null,
  };
}

/**
 * The window the filter bar states for this page, from the page's own URL:
 * the calendar week on screen, Monday to Sunday, in the app's one date-range
 * style and the words the page's own heading uses. Sibling pages' bars read
 * "Last 90 days · Jul 12 – Oct 10, 2026"; this reads "Calendar week · Oct 5 –
 * Oct 11, 2026".
 */
export function calendarWindowLabel(search: string, now: Date): string {
  const { week } = parseCalendarView(new URLSearchParams(search), now);
  return `Calendar week · ${formatDateRange(week, addDays(week, 6))}`;
}

/** The params with `patch` applied; defaults are dropped so a plain link stays plain. */
export function writeCalendarView(params: URLSearchParams, patch: Partial<CalendarViewState>, now: Date): URLSearchParams {
  const current = parseCalendarView(params, now);
  const next = { ...current, ...patch };
  const out = new URLSearchParams(params);
  const set = (key: string, value: string | null) => { if (value) out.set(key, value); else out.delete(key); };
  set('week', next.week.getTime() === startOfWeek(now).getTime() ? null : dayParam(next.week));
  set('day', next.day ? dayParam(next.day) : null);
  set('view', next.view);
  set('stages', next.stages.length ? CALENDAR_STAGES.filter(s => next.stages.includes(s)).join(',') : null);
  set('interviewer', next.interviewer);
  // An older link may carry a search; it never stays in the address bar.
  out.delete('q');
  return out;
}
