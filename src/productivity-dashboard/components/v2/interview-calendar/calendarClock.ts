/**
 * Whose clock the Interview Calendar reads in (owner 2026-10-26): the
 * viewer's, or each interview's office's (its role's office, from
 * services/officeTimeZone.ts, else the company's zone). Only times, days and
 * their labels move; anything weighed against the present moment (in
 * progress, past, overdue) keeps the real instant.
 */
import { createContext, useContext } from 'react';
import type { CalendarInterview } from '../../../services/interviewCalendarService';
import { zonedDay } from './calendarFormat';

export type ClockMode = 'viewer' | 'office';

export interface CalendarClock {
  mode: ClockMode;
  /** The zone a role's interviews read in; undefined on the viewer's clock. */
  zoneOf: (reqId: string) => string | undefined;
}

export const VIEWER_CLOCK: CalendarClock = { mode: 'viewer', zoneOf: () => undefined };

export const CalendarClockContext = createContext<CalendarClock>(VIEWER_CLOCK);
export const useCalendarClock = () => useContext(CalendarClockContext);

/**
 * The zone one interview reads in. A sitting recorded only by its scorecard
 * keeps the day its card names (already placed in the company's zone), so it
 * never moves.
 */
export const interviewZone = (clock: CalendarClock, iv: Pick<CalendarInterview, 'reqId' | 'status'>): string | undefined =>
  iv.status === 'recorded' ? undefined : clock.zoneOf(iv.reqId);

/** The day an interview is on, on the calendar's clock. */
export const interviewDay = (clock: CalendarClock, iv: Pick<CalendarInterview, 'reqId' | 'status' | 'startedAt'>): Date =>
  zonedDay(iv.startedAt, interviewZone(clock, iv));

const MODE_KEY = 'platovue.interviewCalendar.clock';

/** The viewer's last choice in this browser; their own clock until they pick. */
export function readClockMode(): ClockMode {
  try {
    return window.localStorage.getItem(MODE_KEY) === 'office' ? 'office' : 'viewer';
  } catch {
    return 'viewer';
  }
}

export function saveClockMode(mode: ClockMode): void {
  try {
    window.localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Private windows: the choice lasts this visit.
  }
}
