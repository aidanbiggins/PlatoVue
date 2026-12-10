/**
 * The window the app's "last N days" preset builds (FilterBar
 * handleDatePreset): from the end of today, N days back. The end is the end
 * of the day so a hire accepted later today is inside the window and the
 * window rolls forward with the day while a tab stays open.
 *
 * Shared by the filter bar and the server jobs so a nightly number and the
 * number on screen are measured over the same boundaries (Codex adversarial
 * review, 2026-10-08: the job used `subDays(now, N)..now`). "End of day" is
 * the host's local day: the browser's for the user, UTC on the servers.
 * That difference is owner decision D10 in docs/mcp-server-plan-2026-10-08.md.
 */
import { endOfDay, subDays } from 'date-fns';

export interface DateWindow { startDate: Date; endDate: Date }

/** `days` back from the end of `today`'s day. */
export function lastDaysRange(days: number, today: Date): DateWindow {
  const endDate = endOfDay(today);
  return { startDate: subDays(endDate, days), endDate };
}
