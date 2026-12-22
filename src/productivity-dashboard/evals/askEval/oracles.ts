/**
 * Recounts from the fixture's raw rows, for the questions whose golden value
 * should not merely repeat the pack builder. Each one reads the example
 * data's own columns (ISO dates, status words) with nothing from the app's
 * services but the calendar-day rule, so a pack change that moves a count
 * fails here even when the pack and its golden moved together.
 *
 * Months and windows are read in UTC: the eval runs with TZ pinned to UTC.
 */
import { calendarDays } from '../../../shared/calendarDays';
import type { EvalFixture } from './fixture';

type Row = Record<string, unknown>;

function dateOf(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function inWindow(d: Date | null, fx: EvalFixture): boolean {
  return !!d && d.getTime() >= fx.window.start.getTime() && d.getTime() <= fx.window.end.getTime();
}

/** A hire: the Hired disposition with a hire date (the only source of hired_at). */
function hireDate(c: Row): Date | null {
  return c.disposition === 'Hired' ? dateOf(c.hired_at) : null;
}

function hiresInMonths(fx: EvalFixture, months: string[]): number {
  return fx.rows.candidates.filter(c => {
    const d = hireDate(c);
    return !!d && months.includes(d.toISOString().slice(0, 7));
  }).length;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const openReqs = (fx: EvalFixture) => fx.rows.requisitions.filter(r => r.status === 'Open').length;
const offersInWindow = (fx: EvalFixture) => fx.rows.candidates.filter(c => inWindow(dateOf(c.offer_extended_at), fx));
const hiresInWindow = (fx: EvalFixture) => fx.rows.candidates.filter(c => inWindow(hireDate(c), fx));

export const ORACLES: Record<string, (fx: EvalFixture) => number | null> = {
  'kpi-open-reqs': openReqs,
  'help-forecast': openReqs,
  'kpi-offers-count': fx => offersInWindow(fx).length,
  'kpi-offers-count-short': fx => offersInWindow(fx).length,
  'robust-one-word-offers': fx => offersInWindow(fx).length,
  // Accepted over decided, among offers extended in the window, in whole points.
  'help-accept-rate': fx => {
    const offers = offersInWindow(fx);
    const accepted = offers.filter(c => dateOf(c.offer_accepted_at)).length;
    const declined = offers.filter(c => dateOf(c.offer_rejected_at)).length;
    return accepted + declined === 0 ? null : Math.round((100 * accepted) / (accepted + declined));
  },
  'kpi-pending-offers': fx => offersInWindow(fx).filter(c => !dateOf(c.offer_accepted_at) && !dateOf(c.offer_rejected_at)).length,
  // Req opened to hire, calendar days, over hires in the window.
  'help-ttf': fx => {
    const opened = new Map(fx.rows.requisitions.map(r => [r.req_id, dateOf(r.opened_at)]));
    const days = hiresInWindow(fx).flatMap(c => {
      const start = opened.get(c.req_id);
      const hired = hireDate(c);
      return start && hired ? [calendarDays(hired, start)] : [];
    });
    const m = median(days);
    return m === null ? null : Math.round(m);
  },
  'kpi-hires-window': fx => hiresInWindow(fx).length,
  'time-last-month': fx => hiresInMonths(fx, ['2026-11']),
  'time-november': fx => hiresInMonths(fx, ['2026-11']),
  'time-october-2026': fx => hiresInMonths(fx, ['2026-10']),
  'time-this-quarter': fx => hiresInMonths(fx, ['2026-10', '2026-11', '2026-12']),
  'time-last-quarter': fx => hiresInMonths(fx, ['2026-07', '2026-08', '2026-09']),
  'time-ytd': fx => hiresInMonths(fx, Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)),
  'kpi-recruiter-count': fx => fx.rows.users.filter(u => u.role === 'Recruiter').length,
};
