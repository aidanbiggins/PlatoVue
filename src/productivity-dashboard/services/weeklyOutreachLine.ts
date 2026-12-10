/**
 * weeklyOutreachLine — last week's Juicebox outreach in one line, for the
 * two weekly reports: the weekly hiring update and the Weekly TA Brief's
 * "What changed".
 *
 * One rule for both:
 *   - The week is the last complete UTC week, Monday to Sunday: the last one
 *     whose count of people put into outreach can be final.
 *   - A week is final only when it was read after it ended
 *     (isOutreachWeekFinal). The sync writes a ledger row for the running
 *     week on every run, so just after Monday 00:00 UTC last week reads
 *     'synced' from Sunday's last run. Until a run after it ended reads it,
 *     last week gets no line, and the note says it is not fully synced yet.
 *   - Put into outreach is compared with the average of the weeks, among the
 *     four before it, that were synced and final. A week not synced is
 *     unknown, so it is left out of the average, never averaged in as 0.
 *     With fewer than two such weeks to average there is no comparison.
 *   - Never against a floor (outreachWeekCompleteness, the rule every
 *     outreach comparison uses): when last week, or one of the four before
 *     it, passed Juicebox's 100-row limit, there is no comparison. Leaving a
 *     capped week out would not do: the capped weeks are the busy ones, so
 *     the average would drop and last week would read as a rise.
 *   - Replies are so far: people still in sequences may yet reply, so
 *     replies get no comparison.
 *   - The people agents put in with no one approving sit beside the total.
 *   - A line only when Juicebox is connected and healthy, last week was
 *     synced and is final, and no role or Source filter is on: outreach has no role, so
 *     those filters cannot narrow it and the line would not match the rest
 *     of the report.
 *
 * Counts only. No person, email or Juicebox id reaches the result, so it can
 * go into an AI pack as it is. Under a Recruiters filter the counts are that
 * person's own (recruiterScoped), and a share link carries team counts only.
 */
import type { OutreachSummary, OutreachWindow } from '../types/outreach';
import { isOutreachWeekFinal, outreachCopy, outreachWeekCompleteness, weekLabel, type OutreachReadTimes } from './outreachService';

export { isOutreachWeekFinal, type OutreachReadTimes } from './outreachService';

/** Last week is compared with up to this many weeks just before it. */
export const WEEKLY_OUTREACH_EARLIER_WEEKS = 4;
/** Last week and the weeks it is compared with: the summary the line is built from. */
export const WEEKLY_OUTREACH_WINDOW: OutreachWindow = { kind: 'recent', count: WEEKLY_OUTREACH_EARLIER_WEEKS + 1 };
/** With fewer synced earlier weeks than this, last week is not compared. */
export const WEEKLY_OUTREACH_MIN_COMPARED = 2;

/** Which weekly report a line is in: the weekly hiring update or the Weekly TA Brief. */
export type WeeklyOutreachReport = 'update' | 'brief';

/** Why last week has no line while no run since it ended has read it. */
export const OUTREACH_WEEK_NOT_FINAL_NOTE = 'Last week is not fully synced from Juicebox yet.';

const WEEK_MS = 7 * 86400000;
const weekMs = (weekStart: string) => Date.parse(`${weekStart}T00:00:00Z`);
const weekKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * The window and the same number of weeks just before it (what
 * summary.prior adds up) can be compared: the summary found every week on
 * both sides complete, and every one is final by these read times too.
 */
export function outreachComparisonFinal(summary: OutreachSummary, read: OutreachReadTimes | null | undefined): boolean {
  const k = summary.weeks.length;
  if (k === 0 || !summary.prior) return false;
  const firstMs = weekMs(summary.weeks[0].weekStart);
  const before = summary.weeks.map((_, i) => weekKey(firstMs - (k - i) * WEEK_MS));
  return [...before, ...summary.weeks.map(week => week.weekStart)].every(week => isOutreachWeekFinal(read, week));
}

/**
 * 'ok': a line. 'not_connected': nothing to say. 'unavailable': Juicebox is
 * connected but last week cannot be told (the note says why).
 * 'filtered_out': a role or Source filter is on (the note says which).
 */
export type WeeklyOutreachState = 'ok' | 'not_connected' | 'unavailable' | 'filtered_out';

export interface WeeklyOutreachFacts {
  state: WeeklyOutreachState;
  /** YYYY-MM-DD, the Monday (UTC) of last week. Null unless 'ok'. */
  weekOf: string | null;
  /** Put into outreach last week. */
  contacted: number | null;
  /** Synced earlier weeks in the average; 0 when last week is not compared. */
  priorWeeksCompared: number;
  /** Their average, rounded; null when last week is not compared. */
  priorAvgContacted: number | null;
  /** Last week against that average, signed whole percent; null with no comparison or an average of 0. */
  changePct: number | null;
  repliedSoFar: number | null;
  positiveSoFar: number | null;
  /** Still in sequences: their replies are not in yet. */
  stillInSequences: number | null;
  /** Put into outreach by agents with no one approving. */
  agentAuto: number | null;
  /** Their share of last week's outreach, whole percent; null when no one was put into outreach. */
  agentAutoPct: number | null;
  /** Last week is where the Juicebox history starts. */
  firstWeekSynced: boolean;
  /** Last week passed Juicebox's 100-row limit: its count may be incomplete, and it is not compared. */
  mayBeIncomplete: boolean;
  /**
   * The Recruiters filter narrowed the counts to those people's own
   * outreach. The app shows them; a share link carries team counts only.
   */
  recruiterScoped: boolean;
  /** Why there is no line. Shown in the app only; never shared. */
  note: string | null;
}

function noLine(state: Exclude<WeeklyOutreachState, 'ok'>, note: string | null, recruiterScoped: boolean): WeeklyOutreachFacts {
  return {
    state, weekOf: null, contacted: null, priorWeeksCompared: 0, priorAvgContacted: null, changePct: null,
    repliedSoFar: null, positiveSoFar: null, stillInSequences: null, agentAuto: null, agentAutoPct: null,
    firstWeekSynced: false, mayBeIncomplete: false, recruiterScoped, note,
  };
}

/**
 * Last week's outreach from a summary over WEEKLY_OUTREACH_WINDOW built with
 * the report's master filters, and the read times of the snapshot it was
 * built from (they say which weeks are final). Null when there is no
 * outreach to speak of here at all (no summary, or no Supabase to read it from).
 */
export function weeklyOutreachFacts(
  summary: OutreachSummary | null | undefined,
  read: OutreachReadTimes | null | undefined,
  audience: { isAdmin: boolean } = { isAdmin: false },
): WeeklyOutreachFacts | null {
  if (!summary || summary.status.kind === 'unavailable') return null;
  const recruiterScoped = summary.scope.narrowedBy.includes('Recruiters');
  if (summary.status.kind === 'not_connected') return noLine('not_connected', null, recruiterScoped);

  const notNarrowed = summary.scope.notNarrowedBy;
  if (notNarrowed.length > 0) {
    const [scope] = outreachCopy.scope(summary);
    return noLine('filtered_out', `${scope} Outreach is left out of this report while ${notNarrowed.length === 1 ? 'that filter is' : 'those filters are'} on.`, recruiterScoped);
  }
  if (summary.status.kind !== 'ready') return noLine('unavailable', outreachCopy.status(summary, audience)?.text ?? null, recruiterScoped);

  const last = summary.weeks[summary.weeks.length - 1];
  if (!last) return noLine('unavailable', null, recruiterScoped);
  if (!last.counts) return noLine('unavailable', `The week of ${weekLabel(last.weekStart)} is not synced from Juicebox, so its outreach is unknown, not zero.`, recruiterScoped);
  // Read only while it was running: its count is not last week's yet.
  if (!isOutreachWeekFinal(read, last.weekStart)) return noLine('unavailable', OUTREACH_WEEK_NOT_FINAL_NOTE, recruiterScoped);

  const before = summary.weeks.slice(0, -1).slice(-WEEKLY_OUTREACH_EARLIER_WEEKS);
  const completeness = before.map(week => outreachWeekCompleteness(week, read));
  const earlier = before.filter((_, i) => completeness[i] === 'complete');
  // A capped week on either side is a floor: no comparison at all.
  const floor = last.truncated || completeness.includes('truncated');
  const compared = !floor && earlier.length >= WEEKLY_OUTREACH_MIN_COMPARED ? earlier : [];
  const counts = last.counts;
  const average = compared.length ? compared.reduce((sum, week) => sum + week.counts!.contacted, 0) / compared.length : null;
  return {
    state: 'ok',
    weekOf: last.weekStart,
    contacted: counts.contacted,
    priorWeeksCompared: compared.length,
    priorAvgContacted: average === null ? null : Math.round(average),
    changePct: average !== null && average > 0 ? Math.round(((counts.contacted - average) / average) * 100) : null,
    repliedSoFar: counts.replied,
    positiveSoFar: counts.interested,
    stillInSequences: counts.stillRunning,
    agentAuto: counts.byEnrolledBy.agent_auto,
    agentAutoPct: counts.contacted > 0 ? Math.round((counts.byEnrolledBy.agent_auto / counts.contacted) * 100) : null,
    firstWeekSynced: earlier.length === 0 && summary.coverage.firstWeek === last.weekStart,
    mayBeIncomplete: last.truncated,
    recruiterScoped,
    note: null,
  };
}

const n = (value: number) => value.toLocaleString();

/** An average as it reads: "1,236", or "under 1" when it rounds to 0 but is not 0. */
const averageText = (facts: WeeklyOutreachFacts) => (facts.priorAvgContacted === 0 ? 'under 1' : n(facts.priorAvgContacted ?? 0));

/**
 * ", 18% below the 4-week average of 1,236" (the update) or
 * ", down 18% on the 4-week average of 1,236" (the brief); '' with no comparison.
 */
function comparison(facts: WeeklyOutreachFacts, style: 'update' | 'brief'): string {
  const k = facts.priorWeeksCompared;
  if (facts.priorAvgContacted === null || k === 0) {
    return style === 'update' && facts.firstWeekSynced ? ', the first full week synced from Juicebox' : '';
  }
  if (facts.changePct === null) {
    // The weeks compared all put no one into outreach.
    return (facts.contacted ?? 0) > 0 ? `, up from none in the ${k} weeks before` : `, none in the ${k} weeks before either`;
  }
  const average = `the ${k}-week average of ${averageText(facts)}`;
  if (facts.changePct === 0) return `, level with ${average}`;
  const size = `${Math.abs(facts.changePct)}%`;
  if (style === 'update') return `, ${size} ${facts.changePct > 0 ? 'above' : 'below'} ${average}`;
  return `, ${facts.changePct > 0 ? 'up' : 'down'} ${size} on ${average}`;
}

/**
 * The weekly hiring update's line. `reportWeekStart` is the report's own
 * last week (YYYY-MM-DD, its Monday): when Juicebox's last complete UTC week
 * is that week it reads "last week", otherwise it names its week.
 */
export function weeklyUpdateOutreachLine(facts: WeeklyOutreachFacts | null | undefined, reportWeekStart: string): string | null {
  if (facts?.state !== 'ok' || facts.contacted === null || !facts.weekOf) return null;
  const contacted = facts.contacted;
  const when = facts.weekOf === reportWeekStart ? 'last week' : `in the week of ${weekLabel(facts.weekOf)}`;
  const parts = [`Outreach (Juicebox): ${n(contacted)} ${contacted === 1 ? 'person' : 'people'} put into outreach ${when}${comparison(facts, 'update')}.`];
  if (contacted > 0) {
    const replied = facts.repliedSoFar ?? 0;
    parts.push(replied === 0
      ? ((facts.stillInSequences ?? 0) > 0 ? 'No replies yet.' : 'No replies.')
      : `${n(replied)} ${replied === 1 ? 'has' : 'have'} replied so far, ${n(facts.positiveSoFar ?? 0)} positive.`);
    parts.push(`Agents put ${n(facts.agentAuto ?? 0)} of them into outreach with no one approving.`);
  }
  if (facts.mayBeIncomplete) parts.push('Juicebox\'s 100-row limit was reached that week, so the counts may be incomplete.');
  return parts.join(' ');
}

/** The Weekly TA Brief's line under "What changed". */
export function briefOutreachLine(facts: WeeklyOutreachFacts | null | undefined): string | null {
  if (facts?.state !== 'ok' || facts.contacted === null || !facts.weekOf) return null;
  const agents = facts.agentAutoPct !== null ? `; ${facts.agentAutoPct}% by agents with no one approving` : '';
  const incomplete = facts.mayBeIncomplete ? ' That week passed Juicebox\'s 100-row limit and may be incomplete.' : '';
  return `Outreach (Juicebox): ${n(facts.contacted)} put into outreach in the week of ${weekLabel(facts.weekOf)}${comparison(facts, 'brief')}${agents}.${incomplete}`;
}
