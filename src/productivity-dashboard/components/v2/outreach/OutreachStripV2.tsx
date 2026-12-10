/**
 * OutreachStripV2 — the top of the funnel on the Command Center: is the team
 * reaching enough people, and how much of it did agents do alone?
 *
 * Three lines over the last four complete UTC weeks from Juicebox; every
 * number opens the Juicebox rows it adds up from (the second line is three
 * numbers, each its own target):
 *
 *   1,000 put into outreach · up 5% on the 4 weeks before
 *   120 replied so far (12%) · 30 positive · 10 scheduling
 *   600 (60%) put into outreach by agents with no one approving
 *
 * The comparison is there only when all eight weeks were synced and read
 * after they ended (outreachComparisonFinal); replies are so far, so they
 * get none. The weeks ignore the date range, as the
 * runway does, and follow the Recruiters filter (a person's own Juicebox
 * work, matched by email). Outreach is not part of the runway above it:
 * Juicebox counts are not linked to Greenhouse candidates, and the strip
 * says so.
 *
 * Nothing when Juicebox is not connected or cannot be read here; a pulse
 * while it loads. When the status check or the row refresh fails with rows
 * already read, the lines stay, from those rows, under the warning that says
 * as of when. Any other state is its one sentence from outreachCopy.
 */
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Send } from 'lucide-react';
import { LabelTitle } from '../HeadingsV2';
import { Button, Notice } from '../../common/controls';
import { formatPct } from '../format';
import { useEvidence } from '../evidence';
import { outreachEvidence } from '../../../services/evidenceRows';
import { OUTREACH_LABELS, asOfLabel, outreachCopy, outreachShowsNumbers } from '../../../services/outreachService';
import { outreachComparisonFinal, type OutreachReadTimes } from '../../../services/weeklyOutreachLine';
import type { OutreachEnrolledBy, OutreachMeasure, OutreachSummary, OutreachWindow } from '../../../types/outreach';
import { OutreachStatusNotice } from './OutreachStatusNotice';

/** The strip's weeks: Settings' four. */
export const OUTREACH_STRIP_WEEKS = 4;
export const OUTREACH_STRIP_WINDOW: OutreachWindow = { kind: 'recent', count: OUTREACH_STRIP_WEEKS };
/** Outreach by week and person. */
export const SOURCERS_OUTREACH_PATH = '/diagnose/sourcers?view=outreach';

const NOT_THE_RUNWAY = 'Not part of the runway above: Juicebox counts are not linked to Greenhouse candidates.';

/** A share as it reads beside its count ("13%"); null when there is nothing to divide by. */
const share = (part: number, whole: number) => (whole > 0 ? formatPct((part / whole) * 100) : null);

export interface OutreachStripComparison {
  direction: 'up' | 'down' | 'level';
  /** Whole percent, never negative; null when the weeks before put no one into outreach. */
  pct: number | null;
  /** "up 8% on the 4 weeks before". */
  text: string;
}

/**
 * Put into outreach against the same number of weeks just before; null
 * unless all of them were synced and every week on both sides is final.
 */
export function outreachStripComparison(summary: OutreachSummary, read: OutreachReadTimes | null): OutreachStripComparison | null {
  const { totals, prior } = summary;
  if (!totals || !prior || !outreachComparisonFinal(summary, read)) return null;
  const before = `the ${summary.weeks.length} weeks before`;
  if (prior.contacted === 0) {
    return totals.contacted > 0
      ? { direction: 'up', pct: null, text: `up from none in ${before}` }
      : { direction: 'level', pct: null, text: `none in ${before} either` };
  }
  const change = Math.round(((totals.contacted - prior.contacted) / prior.contacted) * 100);
  if (change === 0) return { direction: 'level', pct: 0, text: `level with ${before}` };
  const direction = change > 0 ? 'up' : 'down';
  return { direction, pct: Math.abs(change), text: `${direction} ${Math.abs(change)}% on ${before}` };
}

/**
 * "Function and Source filters do not narrow these counts.": the active
 * master filters outreach cannot follow, for a So-what pack's note; '' for none.
 */
export function outreachFiltersNote(summary: OutreachSummary): string {
  const not = summary.scope.notNarrowedBy;
  if (not.length === 0) return '';
  const list = not.length === 1 ? not[0] : `${not.slice(0, -1).join(', ')} and ${not[not.length - 1]}`;
  return ` ${list} ${not.length === 1 ? 'filter does' : 'filters do'} not narrow these counts.`;
}

/** A failed status check or row refresh still shows the numbers already read, under an 'as of' warning. */
export function outreachShowsCachedNumbers(summary: OutreachSummary): boolean {
  const kind = summary.status.kind;
  return (kind === 'status_unreadable' || kind === 'rows_unreadable') && outreachShowsNumbers(summary);
}

/** For a pack whose numbers are the ones already read: when they are from, and that they could not be refreshed. */
export function outreachCachedFields(summary: OutreachSummary): Record<string, unknown> {
  if (!outreachShowsCachedNumbers(summary)) return {};
  return {
    as_of: summary.asOf ? summary.asOf.toISOString() : null,
    stale_note: 'Juicebox could not be checked or refreshed just now; these are the numbers already read.',
  };
}

/**
 * The strip's numbers for the page's So-what pack: counts only, no person.
 * Null unless the strip shows its lines.
 */
export function topOfFunnelPack(summary: OutreachSummary, read: OutreachReadTimes | null): Record<string, unknown> | null {
  const { totals } = summary;
  if ((summary.status.kind !== 'ready' && !outreachShowsCachedNumbers(summary)) || !totals) return null;
  const pct = (part: number) => (totals.contacted > 0 ? Math.round((part / totals.contacted) * 100) : null);
  const comparison = outreachStripComparison(summary, read);
  return {
    source: 'Juicebox',
    window: outreachCopy.period(summary),
    complete_weeks: summary.weeks.length,
    put_into_outreach: totals.contacted,
    // Only beside a comparison the strip makes: all eight weeks synced and final.
    prior_weeks_put_into_outreach: comparison ? summary.prior?.contacted ?? null : null,
    change_direction: comparison?.direction ?? null,
    change_pct: comparison?.pct ?? null,
    replied_so_far: totals.replied,
    replied_so_far_pct: pct(totals.replied),
    positive_so_far: totals.interested,
    scheduling_so_far: totals.scheduling,
    still_in_sequences: totals.stillRunning,
    by_agents_no_one_approving: totals.byEnrolledBy.agent_auto,
    by_agents_no_one_approving_pct: pct(totals.byEnrolledBy.agent_auto),
    filters_not_applied: summary.scope.notNarrowedBy,
    ...outreachCachedFields(summary),
    note: `Counts of people put into outreach in Juicebox. Not linked to Greenhouse candidates, requisitions or the hiring runway. Replies are so far: people still in sequences may yet reply.${outreachFiltersNote(summary)}`,
  };
}

export interface OutreachStripV2Props {
  /** Outreach over OUTREACH_STRIP_WINDOW, following the master filters. */
  summary: OutreachSummary;
  /** When the snapshot behind `summary` was read: the comparison needs every week final. */
  read: OutreachReadTimes | null;
  isAdmin: boolean;
}

const TARGET = 'min-h-[44px] rounded-md py-2 text-left text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50';
const LINE = `flex w-full flex-wrap items-baseline gap-x-1.5 px-2 ${TARGET}`;
/** One number of several on a line: its own 44px target. */
const SEGMENT = `inline-flex flex-wrap items-baseline gap-x-1.5 px-1.5 ${TARGET}`;

const Count = ({ value }: { value: number }) => <span className="tabular-nums font-semibold text-foreground">{value.toLocaleString()}</span>;

export function OutreachStripV2({ summary, read, isAdmin }: OutreachStripV2Props) {
  const navigate = useNavigate();
  const { openEvidence } = useEvidence();
  const { status, totals } = summary;
  if (status.kind === 'unavailable' || status.kind === 'not_connected') return null;

  const open = (measure: OutreachMeasure, title: string, enrolledBy?: OutreachEnrolledBy) => () =>
    openEvidence(outreachEvidence(summary, { measure, enrolledBy, title }));
  const weeks = summary.weeks.length;
  // A failed status check or row refresh keeps the rows already read: the
  // lines stay, under the warning that says as of when.
  const cached = outreachShowsCachedNumbers(summary);
  const showsLines = status.kind === 'ready' || cached;
  const line = showsLines ? outreachCopy.status(summary, { isAdmin }) : null;
  const notes = showsLines ? [...outreachCopy.coverage(summary), ...outreachCopy.scope(summary)] : [];
  const comparison = outreachStripComparison(summary, read);
  const repliedShare = totals ? share(totals.replied, totals.contacted) : null;
  const agentShare = totals ? share(totals.byEnrolledBy.agent_auto, totals.contacted) : null;
  const asOf = summary.asOf ? ` · as of ${asOfLabel(summary.asOf)}` : '';

  return (
    <section className="mt-6 md:mt-8" data-testid="outreach-strip" aria-labelledby="cc-top-of-funnel">
      <div className="mb-3 pb-2 border-b border-border/50 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Send className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
          <LabelTitle id="cc-top-of-funnel">Top of funnel</LabelTitle>
        </div>
        <p className="text-xs text-muted-foreground sm:ml-auto">
          {`Juicebox · last ${weeks} complete weeks${asOf}${status.syncing ? ' · syncing now' : ''}`}
        </p>
      </div>

      {!showsLines ? (
        <OutreachStatusNotice summary={summary} isAdmin={isAdmin} showScope={false} />
      ) : (
        <div className="space-y-2">
          {line && <Notice tone={line.tone} compact>{line.text}</Notice>}
          {totals && (
            <div className="glass-panel p-1.5 md:p-2">
              <button type="button" className={LINE} onClick={open('contacted', OUTREACH_LABELS.contacted)}>
                <Count value={totals.contacted} /> put into outreach{comparison && <> · {comparison.text}</>}
              </button>
              <div className="flex w-full flex-wrap items-baseline px-0.5 text-sm text-muted-foreground">
                <button type="button" className={SEGMENT} onClick={open('replied', OUTREACH_LABELS.replied)}>
                  <Count value={totals.replied} /> replied so far{repliedShare && ` (${repliedShare})`}
                </button>
                <span aria-hidden="true">·</span>
                <button type="button" className={SEGMENT} onClick={open('interested', OUTREACH_LABELS.interested)}>
                  <Count value={totals.interested} /> positive
                </button>
                <span aria-hidden="true">·</span>
                <button type="button" className={SEGMENT} onClick={open('scheduling', OUTREACH_LABELS.scheduling)}>
                  <Count value={totals.scheduling} /> scheduling
                </button>
              </div>
              <button type="button" className={LINE} onClick={open('contacted', OUTREACH_LABELS.agentAuto, 'agent_auto')}>
                <Count value={totals.byEnrolledBy.agent_auto} />{agentShare && ` (${agentShare})`} put into outreach by agents with no one approving
              </button>
            </div>
          )}
          {notes.length > 0 && (
            <Notice tone={summary.coverage.truncatedWeeks > 0 ? 'warning' : 'neutral'} role="none" compact>
              {notes.map(text => <p key={text}>{text}</p>)}
            </Notice>
          )}
          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
            <p className="text-xs text-muted-foreground">{NOT_THE_RUNWAY}</p>
            <Button variant="ghost" onClick={() => navigate(SOURCERS_OUTREACH_PATH)} className="self-start sm:ml-auto text-muted-foreground">
              Outreach by week →
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

export default OutreachStripV2;
