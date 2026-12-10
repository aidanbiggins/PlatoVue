/**
 * RoleHistoryGrid — a role's weeks read across, the way a contribution
 * calendar reads: one line per step down the side (each interview step a
 * heading with "Entered" and "Held" under it), one column per week, newest on
 * the right, and a total at the end. A week with nothing is a blank cell, not
 * a 0; a count is shaded on its own line's scale with the activity calendar's
 * levels, so a busy week stands out without reading every number. Unknown is
 * "–". Every count opens its rows (the Funnel report's counting, this role
 * only). The labels and totals stay put; only the weeks scroll, and they open
 * on the latest.
 *
 * A Held cell, given the week's verdicts, carries a thin bar along its bottom:
 * one mark per interview it counts, coloured by the panel's votes (the
 * calendar card's agreement rule: all yes, all no, a split, no vote, or
 * waiting) and outlined while scorecards are still owed. The marks are drawn
 * only when there is one per counted interview. Their legend names only the
 * kinds the grid draws, under the weeks. On a phone every line is a full
 * 44px target.
 */
import React, { useLayoutEffect, useRef } from 'react';
import { format } from 'date-fns';
import { cn } from '../../../lib/utils';
import { pipelineReviewTotals, type PipelineReviewColumn, type PipelineReviewHeldVerdicts, type PipelineReviewWeek } from '../../services/pipelineReviewService';
import type { HeldVerdict, HeldVerdictKind } from '../../services/panelScorecards';
import { LEVEL_CLASS } from './OpenReqActivityCalendar';
import { useIsMobile } from '../../hooks/useIsMobile';

const STEPS: { label: string; lines: { column: PipelineReviewColumn; sub?: 'Entered' | 'Held' }[] }[] = [
  { label: 'Applications', lines: [{ column: 'applicants' }] },
  { label: 'Recruiter screen', lines: [{ column: 'screensEntered', sub: 'Entered' }, { column: 'screens', sub: 'Held' }] },
  { label: 'HM screen', lines: [{ column: 'hmScreensEntered', sub: 'Entered' }, { column: 'hmScreens', sub: 'Held' }] },
  { label: 'Onsite', lines: [{ column: 'panelsEntered', sub: 'Entered' }, { column: 'panels', sub: 'Held' }] },
  { label: 'Offers', lines: [{ column: 'offers' }] },
  { label: 'Hires', lines: [{ column: 'hires' }] },
];

/** The grid's rows, the same in all three columns (labels, weeks, totals) so they line up. */
type Row = { kind: 'head' } | { kind: 'step'; label: string } | { kind: 'line'; column: PipelineReviewColumn; label: string; name: string; sub: boolean };
const ROWS: Row[] = [{ kind: 'head' }, ...STEPS.flatMap((step): Row[] => step.lines.length === 1
  ? [{ kind: 'line', column: step.lines[0].column, label: step.label, name: step.label, sub: false }]
  : [{ kind: 'step', label: step.label }, ...step.lines.map((line): Row => ({ kind: 'line', column: line.column, label: line.sub!, name: `${step.label}, ${line.sub!.toLowerCase()}`, sub: true }))])];
const HEIGHT: Record<Row['kind'], string> = { head: 'h-9', step: 'h-5 mt-1', line: 'h-8' };
/** A phone's rows: each count line a full 44px target, the other columns kept level with it. */
const PHONE_HEIGHT: Record<Row['kind'], string> = { ...HEIGHT, line: 'h-11' };

/** The Held lines and where their verdicts are kept. */
const HELD_VERDICT_KEY: Partial<Record<PipelineReviewColumn, 'screens' | 'hmScreens' | 'panels'>> = { screens: 'screens', hmScreens: 'hmScreens', panels: 'panels' };

/**
 * How a verdict's mark reads: filled once every card is in, outlined in the
 * same colour while one is owed. Mixed votes are never green; no vote and waiting
 * stay muted. Marks sort by kind so a cell reads as one stacked bar.
 */
const MARK: Record<HeldVerdictKind, { order: number; word: string; filled: string; owed: string }> = {
  yes: { order: 0, word: 'yes', filled: 'bg-success', owed: 'ring-1 ring-inset ring-success' },
  mixed: { order: 1, word: 'mixed', filled: 'bg-warning', owed: 'ring-1 ring-inset ring-warning' },
  no: { order: 2, word: 'no', filled: 'bg-destructive', owed: 'ring-1 ring-inset ring-destructive' },
  noDecision: { order: 3, word: 'no decision', filled: 'bg-muted-foreground/50', owed: 'ring-1 ring-inset ring-muted-foreground' },
  none: { order: 3, word: 'no vote', filled: 'bg-muted-foreground/50', owed: 'ring-1 ring-inset ring-muted-foreground' },
  waiting: { order: 4, word: 'waiting on scorecards', filled: 'bg-muted-foreground/50', owed: 'ring-1 ring-inset ring-muted-foreground' },
};
const sortedVerdicts = (verdicts: readonly HeldVerdict[]) => verdicts
  .map((verdict, index) => ({ verdict, index }))
  .sort((a, b) => MARK[a.verdict.kind].order - MARK[b.verdict.kind].order || Number(b.verdict.complete) - Number(a.verdict.complete) || a.index - b.index)
  .map(item => item.verdict);

/** The marks in words, for the cell's label: one interview's seats, or several interviews by verdict. */
export function heldMarksText(verdicts: readonly HeldVerdict[]): string {
  if (verdicts.length === 1) {
    const verdict = verdicts[0];
    const other = verdict.seats - verdict.yes - verdict.no - verdict.noDecision - verdict.unrecorded - verdict.owed - verdict.closed;
    const parts = [
      verdict.yes && `${verdict.yes} yes`,
      verdict.no && `${verdict.no} no`,
      verdict.noDecision && `${verdict.noDecision} no decision`,
      other > 0 && `${other} other recommendation`,
      verdict.unrecorded && `${verdict.unrecorded} with no recommendation`,
      verdict.owed && `${verdict.owed} owed`,
      verdict.closed && `${verdict.closed} not filed`,
    ].filter(Boolean);
    if (!parts.length) return 'No interviewer recorded on the panel';
    return `Panel ${verdict.kind === 'mixed' ? 'mixed, ' : ''}${parts.join(', ')}`;
  }
  const byWord = new Map<string, number>();
  for (const verdict of sortedVerdicts(verdicts)) byWord.set(MARK[verdict.kind].word, (byWord.get(MARK[verdict.kind].word) ?? 0) + 1);
  const owed = verdicts.filter(verdict => !verdict.complete).length;
  return `${verdicts.length} interviews: ${[...byWord].map(([word, count]) => `${count} ${word}`).join(', ')}${owed ? `; scorecards still owed on ${owed}` : ''}`;
}

/** The activity calendar's five levels: 1–4 by share of the line's busiest week. */
const levelOf = (value: number, max: number) => (value <= 0 || max <= 0 ? 0 : Math.max(1, Math.ceil(value / max * 4)));

export function RoleHistoryGrid({ weeks, verdicts, onCell }: {
  /** Oldest first, as buildPipelineReviewWeeks returns them. */
  weeks: PipelineReviewWeek[];
  /** heldVerdictsByWeek for the same inputs: the Held cells' marks. */
  verdicts?: PipelineReviewHeldVerdicts[];
  onCell: (week: PipelineReviewWeek, column: PipelineReviewColumn) => void;
}) {
  const phone = useIsMobile();
  const height = phone ? PHONE_HEIGHT : HEIGHT;
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element) element.scrollLeft = element.scrollWidth;
  }, [weeks.length]);
  // The Funnel report's totals: unknown weeks are not added as 0.
  const totals = pipelineReviewTotals(weeks);
  const max = (column: PipelineReviewColumn) => Math.max(0, ...weeks.map(week => week[column] ?? 0));
  const cell = cn('flex items-center justify-center rounded-[4px] text-xs tabular-nums', height.line);
  // A Held cell's verdicts, only when there is one per interview it counts.
  const verdictsByWeek = new Map((verdicts ?? []).map(entry => [entry.weekStart.getTime(), entry]));
  const marksOf = (week: PipelineReviewWeek, column: PipelineReviewColumn): HeldVerdict[] | null => {
    const key = HELD_VERDICT_KEY[column];
    const list = key ? verdictsByWeek.get(week.weekStart.getTime())?.[key] : null;
    const value = week[column];
    return list && value && list.length === value ? list : null;
  };
  const drawn = weeks.flatMap(week => ROWS.flatMap(row => (row.kind === 'line' ? marksOf(week, row.column) ?? [] : [])));

  const grid = <div role="group" aria-label="Role history by week" className="flex items-stretch gap-2">
    {/* Steps, fixed. */}
    <div className="flex shrink-0 flex-col gap-1">
      {ROWS.map((row, index) => <div key={index} className={cn('flex items-center', height[row.kind],
        row.kind === 'step' ? 'text-xs font-medium text-foreground' : row.kind === 'line' && row.sub ? 'pl-3 text-xs text-muted-foreground' : 'text-sm font-medium text-foreground')}>
        {row.kind === 'head' ? null : row.label}
      </div>)}
    </div>

    {/* Weeks, scrolling, newest on the right. */}
    <div ref={scroller} tabIndex={0} aria-label="Weeks" className="relative min-w-0 flex-1 overflow-x-auto scroll-fade-x rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
      <div className="grid min-w-max gap-1" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(${phone ? '2.75rem' : '2.25rem'},1fr))` }}>
        {weeks.map((week, index) => {
          const newMonth = index === 0 || week.weekStart.getMonth() !== weeks[index - 1].weekStart.getMonth();
          return <div key={week.weekStart.getTime()} className="flex flex-col gap-1">
            {ROWS.map((row, rowIndex) => {
              if (row.kind === 'head') return <span key={rowIndex} className={cn(height.head, 'flex flex-col items-center justify-end text-xs leading-tight text-muted-foreground')} title={`Week of ${format(week.weekStart, 'MMM d, yyyy')}${week.partial ? ' (so far)' : ''}`}>
                <span className="text-xs font-medium text-foreground">{newMonth ? format(week.weekStart, 'MMM') : ' '}</span>
                <span className="tabular-nums">{format(week.weekStart, 'd')}{week.partial ? '*' : ''}</span>
              </span>;
              if (row.kind === 'step') return <span key={rowIndex} aria-hidden="true" className={height.step} />;
              const value = week[row.column];
              const when = format(week.weekStart, 'MMM d');
              if (value === null) return <span key={rowIndex} className={cn(cell, 'text-muted-foreground')} title={`${row.name}, week of ${when}: not known`}>–</span>;
              if (value === 0) return <span key={rowIndex} aria-hidden="true" className={cn(cell, week.partial ? 'border border-dashed border-border' : 'bg-muted/40')} />;
              const level = levelOf(value, max(row.column));
              const marks = marksOf(week, row.column);
              return <button
                key={rowIndex}
                type="button"
                data-history-cell={row.column}
                onClick={() => onCell(week, row.column)}
                aria-label={`${row.name}: ${value} in the week of ${when}${week.partial ? ' so far' : ''}.${marks ? ` ${heldMarksText(marks)}.` : ''} Open the rows`}
                className={cn(cell, LEVEL_CLASS[level], level >= 3 ? 'font-semibold text-accent-foreground' : 'text-foreground', 'outline-none transition-shadow hover:ring-2 hover:ring-ring/40 focus-visible:ring-2 focus-visible:ring-ring/60', week.partial && 'outline-dashed outline-1 outline-offset-1 outline-border', marks && 'relative pb-2')}
              >{value}{marks && <span aria-hidden="true" data-held-marks className={cn('absolute inset-x-1 bottom-[3px] flex gap-px rounded-[2px] bg-card p-px', phone ? 'h-2' : 'h-1.5')}>
                {sortedVerdicts(marks).map((verdict, index) => <span
                  key={index}
                  data-verdict={verdict.kind}
                  data-complete={verdict.complete ? 'true' : 'false'}
                  className={cn('min-w-0 flex-1 rounded-[1px]', verdict.complete ? MARK[verdict.kind].filled : MARK[verdict.kind].owed)}
                />)}
              </span>}</button>;
            })}
          </div>;
        })}
      </div>
    </div>

    {/* Totals, fixed. */}
    <div className="flex w-10 shrink-0 flex-col gap-1">
      {ROWS.map((row, index) => <div key={index} className={cn('flex items-center justify-end tabular-nums', height[row.kind],
        row.kind === 'head' ? 'items-end text-xs font-medium text-foreground' : 'text-sm font-semibold', row.kind === 'line' && !totals[row.column] ? 'text-muted-foreground' : 'text-foreground')}>
        {row.kind === 'head' ? 'Total' : row.kind === 'line' ? (totals[row.column] ?? '–') : null}
      </div>)}
    </div>
  </div>;
  if (!drawn.length) return grid;

  // What the marks mean: only the kinds drawn, under the weeks they mark,
  // outside the scroller so it stays in view. A hidden copy of the step
  // labels gives it the weeks' left edge.
  const swatch = 'inline-block h-1.5 w-3 rounded-[1px]';
  const has = (...kinds: HeldVerdictKind[]) => drawn.some(verdict => kinds.includes(verdict.kind));
  const owedDrawn = drawn.some(verdict => !verdict.complete);
  return <div className="space-y-2">
    {grid}
    <div className="flex items-start gap-2">
      <div aria-hidden="true" className="invisible flex h-0 shrink-0 flex-col overflow-hidden">
        {ROWS.map((row, index) => <span key={index} className={row.kind === 'line' && row.sub ? 'pl-3 text-xs' : row.kind === 'step' ? 'text-xs font-medium' : 'text-sm font-medium'}>{row.kind === 'head' ? null : row.label}</span>)}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="text-xs font-medium text-foreground">Held votes:{/* caption-ok: legend */}</span>
        <ul aria-label="Held interview marks" className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {has('yes') && <li className="flex items-center gap-1.5"><span aria-hidden="true" className={cn(swatch, MARK.yes.filled)} />Yes{/* caption-ok: legend */}</li>}
          {has('no') && <li className="flex items-center gap-1.5"><span aria-hidden="true" className={cn(swatch, MARK.no.filled)} />No{/* caption-ok: legend */}</li>}
          {has('mixed') && <li className="flex items-center gap-1.5"><span aria-hidden="true" className={cn(swatch, MARK.mixed.filled)} />Mixed{/* caption-ok: legend */}</li>}
          {has('noDecision', 'none') && <li className="flex items-center gap-1.5"><span aria-hidden="true" className={cn(swatch, MARK.none.filled)} />No decision or no vote{/* caption-ok: legend */}</li>}
          {owedDrawn && <li className="flex items-center gap-1.5"><span aria-hidden="true" className={cn(swatch, MARK.waiting.owed)} />Waiting on scorecards{/* caption-ok: legend */}</li>}
        </ul>
      </div>
    </div>
  </div>;
}

export default RoleHistoryGrid;
