/**
 * Data Health → Juicebox outreach data: whether the Juicebox weeks are
 * current, how many weeks PlatoVue holds, and which Juicebox users match no
 * PlatoVue person. Pure; read from the shared OutreachSummary.
 *
 * The panel looks at every week PlatoVue holds, not the master date range:
 * a Juicebox user who matches no one is a mapping problem whatever the
 * period, and the Recruiters filter would hide exactly those users. Nothing
 * here feeds the hygiene score.
 */
import { utcWeekStart } from '../../shared/juiceboxSync';
import { buildOutreachSummary, outreachCopy, outreachFilterScope } from './outreachService';
import type { MetricFilters } from '../types/metrics';
import type { OutreachPerson, OutreachSnapshot, OutreachSummary, OutreachWindow } from '../types/outreach';

const WEEK_MS = 7 * 86400000;
const weekMs = (weekStart: string) => Date.parse(`${weekStart}T00:00:00Z`);

/** Every week from the first one PlatoVue read through this week. */
export function juiceboxHeldWindow(snapshot: OutreachSnapshot, now: Date): OutreachWindow {
  // The first week read, as the outreach layer counts it (ledger, rows, or the last sync's weeks).
  const { coverage } = buildOutreachSummary({ snapshot, window: { kind: 'recent', count: 0 }, filters: null, users: [], now });
  if (!coverage.firstWeek) return { kind: 'recent', count: 0 };
  const count = Math.round((weekMs(utcWeekStart(now)) - weekMs(coverage.firstWeek)) / WEEK_MS);
  return { kind: 'recent', count: Math.max(0, count) };
}

export interface JuiceboxHealthFacts {
  /** The first week read, and the last. */
  firstWeek: string | null;
  lastWeek: string | null;
  /** The last week read is this week. */
  lastIsThisWeek: boolean;
  /** Weeks read between the first and the last, both included. */
  weeksHeld: number;
  /** Weeks between the first and the last that were never read: unknown, not zero. */
  neverSynced: number;
  /** Juicebox users with outreach that no PlatoVue person owns: not matched, then no owner. */
  unmatched: OutreachPerson[];
  /** Their people put into outreach: the summary's residual rows, in full. */
  unmatchedContacted: number;
}

/** The panel's facts, from a summary over juiceboxHeldWindow. */
export function juiceboxHealthFacts(summary: OutreachSummary): JuiceboxHealthFacts {
  const firstWeek = summary.coverage.firstWeek;
  const lastWeek = summary.coverage.syncedThrough;
  const weeks = [...summary.weeks, ...(summary.currentWeek ? [summary.currentWeek] : [])]
    .filter(week => firstWeek !== null && lastWeek !== null && week.weekStart >= firstWeek && week.weekStart <= lastWeek);
  const unmatched = summary.people.filter(person => person.kind !== 'matched' && person.totals.contacted > 0);
  return {
    firstWeek,
    lastWeek,
    lastIsThisWeek: !!lastWeek && lastWeek === summary.currentWeek?.weekStart,
    weeksHeld: weeks.filter(week => week.state === 'synced').length,
    neverSynced: weeks.filter(week => week.state === 'not_synced').length,
    unmatched,
    unmatchedContacted: unmatched.reduce((n, person) => n + person.totals.contacted, 0),
  };
}

/**
 * The Data Health fact pack's Juicebox block: state and counts only, never
 * a name, an email or a Juicebox id. Null where Juicebox is not available.
 *
 * While PlatoVue holds no week read from Juicebox (loading, not connected, a
 * first sync running or one that did not finish, weekly rows that could not
 * be read) the block is the status and why, with no count at all: nothing
 * read is unknown, not 0. The master filters never narrow it; the block says
 * which ones are on.
 */
export function juiceboxHealthPack(summary: OutreachSummary, facts: JuiceboxHealthFacts, filters: MetricFilters | null): Record<string, unknown> | null {
  const { kind, lastSyncedAt, reauthDueAt, reauthSoon, syncing } = summary.status;
  if (kind === 'unavailable') return null;
  const status = kind === 'ready' ? 'ok' : kind;
  if (kind === 'loading' || kind === 'not_connected' || !facts.firstWeek) {
    // The neutral audience, as the Ask pack words it: the pack does not know who is asking.
    return { status, reason: outreachCopy.status(summary, { isAdmin: false })?.text ?? 'PlatoVue holds no Juicebox week yet.' };
  }
  // The date range, then every active master filter, in the shared labels
  // (the held window is no date range, so narrowedBy holds Recruiters at
  // most): none of them narrows this block.
  const scope = outreachFilterScope(filters, summary.window);
  const notMatched = facts.unmatched.filter(person => person.kind === 'not_matched');
  const noOwner = facts.unmatched.filter(person => person.kind === 'no_owner');
  return {
    status,
    window: 'every week PlatoVue holds',
    filters_not_applied: ['Date range', ...scope.narrowedBy, ...scope.notNarrowedBy],
    last_synced_at: lastSyncedAt ? lastSyncedAt.toISOString() : null,
    syncing_now: syncing,
    sign_in_due: reauthDueAt ? reauthDueAt.toISOString().slice(0, 10) : null,
    sign_in_due_soon: reauthSoon,
    first_week: facts.firstWeek,
    synced_through: facts.lastWeek,
    weeks_held: facts.weeksHeld,
    weeks_never_synced: facts.neverSynced,
    weeks_may_be_incomplete: summary.coverage.truncatedWeeks,
    unmatched_users: notMatched.length,
    unmatched_put_into_outreach: notMatched.reduce((n, person) => n + person.totals.contacted, 0),
    no_owner_put_into_outreach: noOwner.reduce((n, person) => n + person.totals.contacted, 0),
    note: 'A Juicebox week not synced is unknown, not zero. Juicebox numbers do not feed the hygiene score. Covers every week PlatoVue holds for the whole team; the date range and master filters do not narrow it.',
  };
}
