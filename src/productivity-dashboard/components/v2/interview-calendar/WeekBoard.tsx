/**
 * The week at a glance: one row per stage, one column per day, one block per
 * candidate. A block is a candidate's interviews at that stage that day, so
 * a four-slot onsite is one block. The day headers carry the day's count and
 * its stage mix; the row headers carry the stage's week, last week and next.
 * A busy day shows its first few blocks per stage and opens the rest on
 * request, so every stage row stays in view.
 */
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { addWeeks, format, isSameDay } from 'date-fns';
import { ChevronRight } from 'lucide-react';
import { InfoTip } from '../../common/controls';
import { useCandidateLabel } from '../common/CandidateLabel';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useCompactPresentation } from '../../../contexts/CompactPresentationContext';
import {
  CALENDAR_STAGE_LABEL,
  hasFlags,
  visitFlags,
  type CalendarConfig,
  type CalendarStage,
  type CalendarVisit,
} from '../../../services/interviewCalendarService';
import { cardVoteSegments, clock, detailLinesOf, flagLine, recommendationChipClass, stageColor, visitClockLabel, visitDetailParts, visitVotes, voteText, zonedClock } from './calendarFormat';
import { useCalendarClock } from './calendarClock';
import { VisitHoverCard } from './VisitHoverCard';
import { FlagLine } from './FlagLine';
import type { CalendarView } from './calendarView';
import { calendarDays } from '../../../../shared/calendarDays';

const PLURAL: Record<CalendarStage, [string, string]> = {
  SCREEN: ['recruiter screen', 'recruiter screens'],
  HM_SCREEN: ['HM screen', 'HM screens'],
  ONSITE: ['onsite', 'onsites'],
  FINAL: ['final', 'finals'],
};
const countOf = (n: number, stage: CalendarStage) => `${n} ${PLURAL[stage][n === 1 ? 0 : 1]}`;

/** Blocks a day shows per stage before "+N more"; the row opens in full on request. */
const CELL_CAP = 6;

/**
 * Whether the board's grid fits its card without scrolling sideways: the
 * stage column at its widest (10rem) and each day column at its narrowest
 * (8.5rem). Measured, not counted: a week with weekend columns still fits a
 * wide screen.
 */
export function boardFits(widthPx: number, dayCount: number, remPx = 16): boolean {
  return widthPx > 0 && widthPx >= (10 + dayCount * 8.5) * remPx;
}

const rootRemPx = () => {
  if (typeof window === 'undefined' || !window.getComputedStyle) return 16;
  const px = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(px) && px > 0 ? px : 16;
};

interface WeekBoardProps {
  days: Date[];
  stages: CalendarStage[];
  visits: CalendarVisit[];
  /** Last week's blocks per stage, for the comparison; null when a search is on or the week was not kept. */
  prior: Record<CalendarStage, CalendarVisit[]> | null;
  /** Next week's blocks per stage; null when a search is on. */
  next: Record<CalendarStage, CalendarVisit[]> | null;
  /** Monday of the week on screen. */
  weekStart: Date;
  now: Date;
  config: CalendarConfig;
  onOpenVisit: (visit: CalendarVisit) => void;
  onOpenDay: (day: Date) => void;
  onOpenRows: (title: string, description: string, visits: CalendarVisit[]) => void;
  /** The calendar's source by name (calendarAtsName): Greenhouse unless the org imports files. */
  atsName?: string;
}

/**
 * The visits a count counts: a visit made only of hosted sittings (a lunch, a
 * walk-out) is shown as a block but is no interview. The same list when none
 * is hosted.
 */
export function countedVisits(visits: CalendarVisit[]): CalendarVisit[] {
  const counts = (v: CalendarVisit) => v.interviews.some(iv => !iv.hosted);
  return visits.every(counts) ? visits : visits.filter(counts);
}

export function WeekBoard({ days, stages, visits, prior, next, weekStart, now, config, onOpenVisit, onOpenDay, onOpenRows, atsName = 'Greenhouse' }: WeekBoardProps) {
  const cell = (stage: CalendarStage, day: Date) => visits.filter(v => v.stage === stage && isSameDay(v.day, day));
  const calendarClock = useCalendarClock();
  // The neighbouring weeks are named from today ("This week" when the board
  // shows last week, "2 weeks ago" before it), so a past board never calls
  // the week under way "Next week". On the week under way that still reads
  // Last week / Next week. The landing's example leaves out the caveat line.
  const compact = useCompactPresentation();
  const lastNote = compact ? null : spanNote(addWeeks(weekStart, -1), now);
  const nextNote = compact ? null : spanNote(addWeeks(weekStart, 1), now);
  const lastLabel = weekFromNow(addWeeks(weekStart, -1), now);
  const nextLabel = weekFromNow(addWeeks(weekStart, 1), now);
  // Only the week under way fades what is over; a past week reads at full strength.
  const current = weekStart <= now && now < addWeeks(weekStart, 1);
  // Rows opened in full belong to the week they were opened on: a new week
  // starts folded, and so does coming back.
  const weekKey = weekStart.getTime();
  const [expanded, setExpanded] = useState<{ week: number; stages: Set<CalendarStage> }>({ week: weekKey, stages: new Set() });
  if (expanded.week !== weekKey) setExpanded({ week: weekKey, stages: new Set() });
  const openStages = expanded.week === weekKey ? expanded.stages : NO_STAGES;
  // After a row opens or folds, focus goes somewhere that is still there.
  const boardRef = useRef<HTMLDivElement>(null);
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!focusTarget) return;
    boardRef.current?.querySelector<HTMLElement>(`[data-focus="${focusTarget}"]`)?.focus();
    setFocusTarget(null);
  }, [focusTarget]);
  const toggle = (stage: CalendarStage, focusAfter: string) => {
    setExpanded(prev => {
      const stagesNow = new Set(prev.week === weekKey ? prev.stages : NO_STAGES);
      if (stagesNow.has(stage)) stagesNow.delete(stage); else stagesNow.add(stage);
      return { week: weekKey, stages: stagesNow };
    });
    setFocusTarget(focusAfter);
  };
  // When the grid fits its card (from xl), the board lets the page scroll
  // and pins the day headers; when it does not, it keeps scrolling inside
  // its own card. Whether it fits is measured (a week with weekend columns
  // can still fit a wide screen). Once it stops being a scroller the edge
  // fade has nothing to hint at, and left on it dimmed the first letters of
  // every row header ("Last week", the stage count).
  const [fits, setFits] = useState(() => days.length <= 5);
  const dayCount = days.length;
  useLayoutEffect(() => {
    const board = boardRef.current;
    if (!board) return undefined;
    const measure = () => setFits(boardFits(board.clientWidth, dayCount, rootRemPx()));
    measure();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    ro?.observe(board);
    return () => ro?.disconnect();
  }, [dayCount]);
  const pinned = fits;
  // A board that scrolls sideways (a phone) opens with today in view, on
  // arrival and on a new week. Only the board scrolls, never the page; the
  // pinned stage column is kept clear.
  const hasToday = days.some(d => isSameDay(d, now));
  useEffect(() => {
    const board = boardRef.current;
    if (!board || !hasToday || board.scrollWidth <= board.clientWidth) return;
    const header = board.querySelector<HTMLElement>('[data-today="true"]');
    if (!header) return;
    const box = board.getBoundingClientRect();
    const cell = header.getBoundingClientRect();
    const stageColumn = board.querySelector<HTMLElement>('[role="columnheader"]')?.getBoundingClientRect().width ?? 0;
    if (cell.right > box.right) board.scrollLeft += cell.right - box.right;
    else if (cell.left < box.left + stageColumn) board.scrollLeft -= box.left + stageColumn - cell.left;
  }, [weekKey, hasToday]);
  return (
    <>
      <div ref={boardRef} className={`overflow-x-auto scroll-fade-x rounded-xl border border-border bg-card ${pinned ? 'xl:overflow-visible xl:[-webkit-mask-image:none] xl:[mask-image:none]' : ''}`}>
        <div
          className="grid min-w-[46rem]"
          // At least as wide as its narrowest columns: a grid narrower than
          // its tracks let the pinned stage column slide off the left edge
          // once the board was scrolled to the end of the week.
          style={{ gridTemplateColumns: `minmax(8.5rem, 10rem) repeat(${days.length}, minmax(8.5rem, 1fr))`, minWidth: `max(46rem, ${(days.length + 1) * 8.5}rem)` }}
          role="table"
          aria-label="Interviews this week by stage and day"
        >
          <div role="row" className="contents">
            <div role="columnheader" className={`sticky left-0 z-10 bg-card border-b border-border p-3 text-xs font-medium text-muted-foreground rounded-tl-xl ${pinned ? 'xl:top-[var(--filter-bar-h,0px)] xl:z-30' : ''}`}>
              Stage
            </div>
            {days.map((day, i) => (
              <DayHeader key={day.toISOString()} day={day} visits={visits.filter(v => isSameDay(v.day, day))} today={isSameDay(day, now)} last={i === days.length - 1} pinned={pinned} onOpen={() => onOpenDay(day)} />
            ))}
          </div>
          {stages.map(stage => {
            // `onBoard` is every block in the row; the counts (and the rows
            // they open) leave out a visit that is only a lunch or a walk-out.
            const onBoard = visits.filter(v => v.stage === stage);
            const week = countedVisits(onBoard);
            const last = prior?.[stage] ? countedVisits(prior[stage]) : null;
            const ahead = next?.[stage] ? countedVisits(next[stage]) : null;
            const label = CALENDAR_STAGE_LABEL[stage];
            const open = openStages.has(stage);
            const overflowing = days.some(day => cell(stage, day).length > CELL_CAP);
            // A stage with nothing this week is one short line, not a tall
            // empty band: the busy rows stay above the fold.
            if (onBoard.length === 0) {
              return (
                <div role="row" className="contents" key={stage}>
                  <div role="rowheader" className="sticky left-0 z-10 flex flex-col justify-center bg-card border-b border-r border-border px-3 py-2">
                    <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                      <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: stageColor(stage) }} aria-hidden="true" />
                      {label}
                    </p>
                    {/* On a phone the board is scrolled to today, and the spanning
                        note starts in Monday's column, out of view: the pinned
                        header says it instead, so the row is never a blank band. */}
                    <p className="text-xs text-muted-foreground md:hidden">None this week</p>
                  </div>
                  <div role="cell" aria-colspan={days.length} className="flex items-center border-b border-border px-3 py-1 text-xs text-muted-foreground" style={{ gridColumn: `span ${days.length}` }}>
                    {/* On a phone the counts stick just past the pinned stage
                        column, so they travel with the scroll instead of staying
                        in Monday's column; the cell itself fills its grid area. */}
                    <span className="flex flex-wrap items-center gap-x-4 max-md:sticky max-md:left-[8.5rem] max-md:w-max">
                    <span className="hidden md:inline">No {PLURAL[stage][1]} this week</span>
                    {last && (
                      <InlineCount
                        label={lastLabel}
                        count={last.length}
                        note={lastNote}
                        ariaLabel={`${countOf(last.length, stage)} ${lastLabel.toLowerCase()}${lastNote ? ` ${lastNote}` : ''}. Show ${last.length === 1 ? 'it' : 'them'}.`}
                        onClick={() => onOpenRows(`${label} · ${lastLabel.toLowerCase()}`, `Candidates with a ${PLURAL[stage][0]} the week before, one row per candidate per day${lastNote ? ` (${lastNote})` : ''}.`, last)}
                      />
                    )}
                    {ahead && (
                      <InlineCount
                        label={nextLabel}
                        count={ahead.length}
                        note={nextNote}
                        ariaLabel={`${countOf(ahead.length, stage)} ${nextLabel.toLowerCase()}${nextNote ? ` ${nextNote}` : ''}. Show ${ahead.length === 1 ? 'it' : 'them'}.`}
                        onClick={() => onOpenRows(`${label} · ${nextLabel.toLowerCase()}`, `Candidates with a ${PLURAL[stage][0]} the week after, one row per candidate per day${nextNote ? ` (${nextNote})` : ''}.`, ahead)}
                      />
                    )}
                    </span>
                  </div>
                </div>
              );
            }
            return (
              <div role="row" className="contents" key={stage}>
                <div role="rowheader" className="sticky left-0 z-10 bg-card border-b border-r border-border p-3 space-y-1">
                  <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: stageColor(stage) }} aria-hidden="true" />
                    {label}
                  </p>
                  <button
                    type="button"
                    data-focus={`count-${stage}`}
                    onClick={() => onOpenRows(`${label} · this week`, `Candidates with a ${PLURAL[stage][0]} this week, one row per candidate per day.`, week)}
                    className="block min-h-[44px] min-w-[44px] rounded-md text-left text-2xl font-semibold tabular-nums text-foreground hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors"
                    aria-label={`${countOf(week.length, stage)} this week. Show ${week.length === 1 ? 'it' : 'them'}.`}
                  >
                    {week.length}
                  </button>
                  {last && (
                    <ComparisonButton
                      label={lastLabel}
                      count={last.length}
                      note={lastNote}
                      ariaLabel={`${countOf(last.length, stage)} ${lastLabel.toLowerCase()}${lastNote ? ` ${lastNote}` : ''}. Show ${last.length === 1 ? 'it' : 'them'}.`}
                      onClick={() => onOpenRows(`${label} · ${lastLabel.toLowerCase()}`, `Candidates with a ${PLURAL[stage][0]} the week before, one row per candidate per day${lastNote ? ` (${lastNote})` : ''}.`, last)}
                    />
                  )}
                  {ahead && (
                    <ComparisonButton
                      label={nextLabel}
                      count={ahead.length}
                      note={nextNote}
                      ariaLabel={`${countOf(ahead.length, stage)} ${nextLabel.toLowerCase()}${nextNote ? ` ${nextNote}` : ''}. Show ${ahead.length === 1 ? 'it' : 'them'}.`}
                      onClick={() => onOpenRows(`${label} · ${nextLabel.toLowerCase()}`, `Candidates with a ${PLURAL[stage][0]} the week after, one row per candidate per day${nextNote ? ` (${nextNote})` : ''}.`, ahead)}
                    />
                  )}
                  {open && overflowing && (
                    <button
                      type="button"
                      data-focus={`fewer-${stage}`}
                      onClick={() => toggle(stage, `count-${stage}`)}
                      aria-expanded={true}
                      className="block min-h-[44px] md:min-h-[36px] rounded-md text-left text-xs text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 outline-none"
                    >
                      Show fewer
                    </button>
                  )}
                </div>
                {days.map(day => {
                  const items = cell(stage, day);
                  const today = isSameDay(day, now);
                  // On office time a cell reads in office clock order; with offices on
                  // different clocks that order is not the order of now, so no Now line.
                  const oneClock = new Set(items.map(v => calendarClock.zoneOf(v.first.reqId))).size <= 1;
                  const slot = cellWindow(items, open, today, now, oneClock);
                  const shown = items.slice(slot.start, slot.end);
                  const earlier = items.slice(0, slot.start);
                  const later = items.slice(slot.end);
                  const expand = (folded: CalendarVisit[]) => toggle(stage, folded[0] ? `visit-${folded[0].key}` : `fewer-${stage}`);
                  return (
                    <div role="cell" key={day.toISOString()} className={`border-b border-border p-1.5 space-y-1 ${today ? 'bg-info/5' : ''}`}>
                      {earlier.length > 0 && <FoldButton folded={earlier} where="earlier" stage={stage} day={day} now={now} config={config} onClick={() => expand(earlier)} />}
                      {shown.map((visit, i) => (
                        <React.Fragment key={visit.key}>
                          {i === slot.nowAt && <NowLine now={now} />}
                          <VisitBlock visit={visit} now={now} config={config} fadePast={current} atsName={atsName} onOpen={() => onOpenVisit(visit)} />
                        </React.Fragment>
                      ))}
                      {slot.nowAt === shown.length && <NowLine now={now} />}
                      {later.length > 0 && <FoldButton folded={later} where="later" stage={stage} day={day} now={now} config={config} onClick={() => expand(later)} />}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

const NO_STAGES: ReadonlySet<CalendarStage> = new Set();

/**
 * Which of a day's blocks show, and where the Now line goes. A folded row
 * shows six. On the day under way the six start one block before what is
 * next, so the upcoming interviews are in view, with the rest folded above
 * and below. The Now line sits between what has started and what has not,
 * wherever that falls among the blocks on show.
 */
function cellWindow(items: CalendarVisit[], open: boolean, today: boolean, now: Date, oneClock = true): { start: number; end: number; nowAt: number } {
  const next = items.findIndex(v => v.startedAt > now);
  const upcoming = next === -1 ? items.length : next;
  let start = 0;
  if (!open && today) start = Math.max(0, Math.min(upcoming - 1, items.length - CELL_CAP));
  const end = open ? items.length : Math.min(items.length, start + CELL_CAP);
  const nowAt = !oneClock || !today || items.length === 0 || upcoming < start || upcoming > end ? -1 : upcoming - start;
  return { start, end, nowAt };
}

/** "+3 earlier" / "+5 more", saying how many of the folded blocks need a look. */
function FoldButton({ folded, where, stage, day, now, config, onClick }: { folded: CalendarVisit[]; where: 'earlier' | 'later'; stage: CalendarStage; day: Date; now: Date; config: CalendarConfig; onClick: () => void }) {
  const flagged = folded.filter(v => hasFlags(visitFlags(v, now, config))).length;
  const n = folded.length;
  const word = where === 'earlier' ? 'earlier' : 'more';
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={false}
      aria-label={`${n} ${word} ${PLURAL[stage][n === 1 ? 0 : 1]} on ${format(day, 'EEEE')}${flagged ? `, ${flagged} ${flagged === 1 ? 'needs' : 'need'} a look` : ''}. Show all ${PLURAL[stage][1]} this week.`}
      className="flex w-full min-h-[44px] md:min-h-[32px] flex-wrap items-center justify-center gap-1.5 rounded-md text-xs text-muted-foreground hover:text-foreground hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors"
    >
      <span className="whitespace-nowrap">+{n} {word}</span>
      {flagged > 0 && (
        <span className="inline-flex items-center gap-1 whitespace-nowrap text-foreground">
          <span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden="true" />
          {flagged} {flagged === 1 ? 'needs' : 'need'} a look
        </span>
      )}
    </button>
  );
}

/**
 * What the marks mean, with the entries the view on screen uses; the stage
 * colours are named in the row headers and the chips. It sits in the page's
 * toolbar, beside "Needs a look", so it is read before the board rather than
 * found under it. The week board carries every mark; the day view has no
 * initials chips and its dashed edge also means a slot with no recorded end;
 * the list has only the amber dot and the votes.
 */
export interface LegendMarks {
  attention: boolean;
  live: boolean;
  struck: boolean;
  recorded: boolean;
  /** A slot with no recorded end (the day view's dashed bar). */
  noEnd: boolean;
  votes: boolean;
  initials: boolean;
}

const ALL_MARKS: LegendMarks = { attention: true, live: true, struck: true, recorded: true, noEnd: true, votes: true, initials: true };

/** The marks the visits on screen actually carry: the key names only those. */
export function legendMarks(visits: CalendarVisit[], now: Date, config: CalendarConfig): LegendMarks {
  const marks: LegendMarks = { attention: false, live: false, struck: false, recorded: false, noEnd: false, votes: false, initials: false };
  for (const visit of visits) {
    if (hasFlags(visitFlags(visit, now, config))) marks.attention = true;
    if (visit.interviews.some(iv => iv.status === 'booked' && iv.startedAt <= now && iv.endedAt !== null && iv.endedAt > now)) marks.live = true;
    if (visit.interviews.every(iv => iv.status === 'lapsed' || iv.status === 'closed' || iv.status === 'cancelled')) marks.struck = true;
    if (visit.interviews.some(iv => iv.status === 'recorded')) marks.recorded = true;
    if (visit.interviews.some(iv => iv.status !== 'recorded' && iv.endedAt === null)) marks.noEnd = true;
    if (visitVotes(visit.interviews).length > 0) marks.votes = true;
    if (visit.interviews.some(iv => iv.interviewers.length > 0)) marks.initials = true;
  }
  return marks;
}

/** Whether the key has anything to say for these marks in this view. */
export function legendHasEntries(marks: LegendMarks, mode: CalendarView, current: boolean): boolean {
  return marks.attention
    || marks.votes
    || (mode !== 'list' && (marks.struck || current))
    || (mode === 'week' && (marks.live || marks.recorded || marks.initials))
    || (mode === 'day' && (marks.recorded || marks.noEnd));
}

export function WeekLegend({ current, mode = 'week', atsName = 'Greenhouse', marks = ALL_MARKS }: { current: boolean; mode?: CalendarView; atsName?: string; marks?: LegendMarks }) {
  const showNow = current && mode !== 'list';
  if (!legendHasEntries(marks, mode, current)) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {marks.attention && <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden="true" />Needs a look</span>}
      {mode === 'week' && marks.live && <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />In progress</span>}
      {mode !== 'list' && marks.struck && <span><span className="line-through">Struck through</span>: did not happen, or the candidate closed first</span>}
      {mode === 'week' && marks.recorded && <span className="inline-flex items-center gap-1.5"><span className="inline-block h-3 border-l-[3px] border-dashed border-muted-foreground" aria-hidden="true" />Dashed edge: recorded by scorecard, not scheduled in {atsName}</span>}
      {mode === 'day' && (marks.recorded || marks.noEnd) && <span className="inline-flex items-center gap-1.5"><span className="inline-block h-3 border-l-[3px] border-dashed border-muted-foreground" aria-hidden="true" />Dashed: recorded by scorecard, or no end time recorded</span>}
      {marks.votes && <span><span className="text-success">Yes</span> · <span className="text-destructive">No</span>: scorecard votes</span>}
      {mode === 'week' && marks.initials && <span className="inline-flex items-center gap-1.5"><span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-muted px-1 text-[10px] font-semibold leading-none" aria-hidden="true">AB</span>Interviewers; coloured once that person has voted</span>}
      {showNow && <span className="inline-flex items-center gap-1.5"><span className="h-px w-4 bg-destructive/60" aria-hidden="true" />Now, on today</span>}
    </p>
  );
}

/** A week named from today: "This week", "Last week", "Next week", or "2 weeks ago". */
function weekFromNow(weekStart: Date, now: Date): string {
  const thisWeek = new Date(now);
  thisWeek.setHours(0, 0, 0, 0);
  thisWeek.setDate(thisWeek.getDate() - ((thisWeek.getDay() + 6) % 7));
  const weeks = Math.round(calendarDays(weekStart, thisWeek) / 7);
  if (weeks === 0) return 'This week';
  if (weeks === -1) return 'Last week';
  if (weeks === 1) return 'Next week';
  return weeks < 0 ? `${-weeks} weeks ago` : `In ${weeks} weeks`;
}

/**
 * A neighbouring week's count is only final once that week is over: a week
 * still ahead holds what is booked so far, one under way what has happened
 * or is booked so far. The words say which.
 */
function spanNote(weekStart: Date, now: Date): string | null {
  if (weekStart > now) return 'booked so far';
  if (addWeeks(weekStart, 1) > now) return 'so far';
  return null;
}

/** An empty stage's neighbouring week, inline: "Last week 13", the caveat after it. */
function InlineCount({ label, count, note, ariaLabel, onClick }: { label: string; count: number; note: string | null; ariaLabel: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className="-mx-1 inline-flex min-h-[44px] md:min-h-[32px] items-center gap-1.5 rounded-md px-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors"
    >
      <span>{label}</span>
      <span className="text-xs tabular-nums font-medium text-foreground">{count.toLocaleString()}</span>
      {note && <span>{note}</span>}
    </button>
  );
}

/** The label and count on one line, the count to the right; the caveat beneath. */
function ComparisonButton({ label, count, note, ariaLabel, onClick }: { label: string; count: number; note: string | null; ariaLabel: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className="block w-full min-h-[44px] md:min-h-[32px] rounded-md text-left text-xs leading-snug text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors"
    >
      <span className="flex items-baseline justify-between gap-2">
        <span>{label}</span>
        <span className="text-xs tabular-nums font-medium text-foreground">{count.toLocaleString()}</span>
      </span>
      {note && <span className="block text-micro text-muted-foreground">{note}</span>}
    </button>
  );
}

function NowLine({ now }: { now: Date }) {
  return (
    <div className="flex items-center gap-1.5 py-0.5" role="separator" aria-label={`Now, ${clock(now)}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-destructive" aria-hidden="true" />
      <span className="h-px flex-1 bg-destructive/60" aria-hidden="true" />
      <span className="text-xs font-medium text-destructive">Now</span>
    </div>
  );
}

function DayHeader({ day, visits: onDay, today, last, pinned, onOpen }: { day: Date; visits: CalendarVisit[]; today: boolean; last: boolean; pinned: boolean; onOpen: () => void }) {
  // A day of lunches alone holds no interviews.
  const visits = countedVisits(onDay);
  const counts = (['SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL'] as CalendarStage[]).map(stage => ({ stage, n: visits.filter(v => v.stage === stage).length }));
  // People, not blocks: a screen and an HM screen for one person that day are one candidate.
  const people = new Set(visits.map(v => v.first.candidateId)).size;
  const total = visits.length;
  return (
    // Opaque underneath so the rows scroll out of sight behind a pinned header.
    <div role="columnheader" data-today={today ? 'true' : undefined} className={`border-b border-border bg-card ${pinned ? 'xl:sticky xl:top-[var(--filter-bar-h,0px)] xl:z-20' : ''} ${last ? 'rounded-tr-xl' : ''}`}>
      <button
        type="button"
        onClick={onOpen}
        className={`group flex w-full h-full min-h-[44px] flex-col items-start justify-start p-3 text-left hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors ${today ? 'bg-info/5' : ''} ${last ? 'rounded-tr-xl' : ''}`}
        aria-label={`${format(day, 'EEEE, MMMM d')}: ${people} ${people === 1 ? 'candidate' : 'candidates'}. Open the day.`}
      >
        <span className="flex w-full items-baseline gap-2">
          <span className="text-xs font-medium text-muted-foreground">{format(day, 'EEE')}</span>
          <span className={`tabular-nums text-lg font-semibold group-hover:underline group-focus-visible:underline ${today ? 'text-primary' : 'text-foreground'}`}>{format(day, 'd')}</span>
          {today && <span className="text-xs font-medium text-info">Today</span>}
          {/* The header is a shortcut to the day: say so where the eye is. Shown on hover or focus; always where there is no hover. */}
          <span className="ml-auto inline-flex items-center gap-0.5 self-center text-xs text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100" aria-hidden="true">
            <span className="hidden xl:inline">Open day</span>
            <ChevronRight className="h-4 w-4" />
          </span>
        </span>
        <span className="mt-1 block text-xs text-muted-foreground tabular-nums">{total === 0 ? 'No interviews' : `${people} ${people === 1 ? 'candidate' : 'candidates'}`}</span>
        {/* The stage mix; an empty day keeps the bare track, so every header is the same height. */}
        <span className="mt-2 flex h-1.5 w-full gap-px overflow-hidden rounded-full bg-muted" aria-hidden="true">
          {counts.filter(c => c.n > 0).map(c => (
            <span key={c.stage} style={{ width: `${(c.n / total) * 100}%`, background: stageColor(c.stage) }} />
          ))}
        </span>
      </button>
    </div>
  );
}

function VisitBlock({ visit, now, config, fadePast, atsName, onOpen }: { visit: CalendarVisit; now: Date; config: CalendarConfig; fadePast: boolean; atsName: string; onOpen: () => void }) {
  const { label, pending } = useCandidateLabel(visit.first.candidateId);
  const { mask, isMasked } = useMask();
  // The landing's example: the role line may take two lines, and a cancelled block says so in words.
  const compact = useCompactPresentation();
  const flags = visitFlags(visit, now, config);
  const warning = flagLine(flags);
  const describedBy = useId();
  // One entry per person across the visit's slots; an unrecorded name stays unknown.
  // Each person's recorded vote, so the chip and the hover can carry it.
  const votes = visitVotes(visit.interviews);
  const segments = cardVoteSegments(votes);
  const voteOfPerson = new Map(votes.map(v => [v.id, v.recommendation]));
  const panel = [...new Map(visit.interviews.flatMap(iv => iv.interviewers).map(p => [p.id, { name: p.name ? mask(p.name, 'name') : null, recommendation: voteOfPerson.get(p.id) ?? null }])).values()];
  // Struck through when none of it took place: it lapsed, or the candidate closed first.
  const lapsed = visit.interviews.every(iv => iv.status === 'lapsed' || iv.status === 'closed' || iv.status === 'cancelled');
  const cancelled = visit.interviews.every(iv => iv.status === 'cancelled');
  const closed = visit.interviews.every(iv => iv.status === 'closed');
  // A sitting recorded only by its scorecard was never on the Greenhouse
  // calendar: the block says so in words and a dashed edge, never a clock.
  const recorded = visit.interviews.find(iv => iv.status === 'recorded') ?? null;
  // The block's clock is its first booked slot's; with none, the word.
  const timed = visit.interviews.filter(iv => iv.status !== 'recorded');
  const zone = useCalendarClock().zoneOf(visit.first.reqId);
  const when = timed.length ? zonedClock(timed[0].startedAt, zone) : visitClockLabel(visit, zone);
  const live = visit.interviews.some(iv => iv.status === 'booked' && iv.startedAt <= now && iv.endedAt !== null && iv.endedAt > now);
  // A lunch or a walk-out on the visit is not counted as an interview.
  const count = visit.interviews.filter(iv => !iv.hosted).length;
  const role = visit.first.reqTitle ?? visit.first.reqNumber ?? visit.first.reqId;
  const attention = hasFlags(flags);
  // On the week under way, what is over steps back: a muted name and a
  // lighter stage edge, the small text left at full contrast. What needs a
  // look never steps back.
  const faded = fadePast && !live && !attention && (visit.endedAt ?? visit.startedAt) < now;
  const edge = stageColor(visit.stage);
  // The details a hover shows, in the themed tooltip (the day view's bars
  // show the same list); screen readers get them once, as the description.
  const parts = visitDetailParts(visit, flags, name => mask(name, 'name'), atsName, config.interviewersRecorded !== false, zone);
  const details = detailLinesOf(parts);
  return (
    <InfoTip
      side="right"
      content={<VisitHoverCard parts={parts} />}
    >
    <button
      type="button"
      onClick={onOpen}
      aria-describedby={describedBy}
      data-focus={`visit-${visit.key}`}
      className="group w-full min-h-[44px] rounded-md bg-muted/30 px-2 py-1.5 text-left hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors"
      style={{ borderLeft: `3px ${recorded ? 'dashed' : 'solid'} ${faded && /^#[0-9a-f]{6}$/i.test(edge) ? `${edge}73` : edge}` }}
      aria-label={`${when}, ${CALENDAR_STAGE_LABEL[visit.stage]} with ${label} for ${role}${closed ? ', candidate closed before the slot' : cancelled ? `, cancelled in ${atsName}` : lapsed ? ', did not happen' : ''}${recorded ? ', recorded by scorecard' : ''}${live ? ', in progress now' : ''}${segments.length ? `, scorecards: ${voteText(votes)}` : ''}${attention ? ', needs a look' : ''}`}
    >
      <span className="flex items-center gap-1.5 text-xs">
        <span className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">{when}</span>
        {live && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-success motion-safe:animate-pulse" aria-hidden="true" />}
        {/* The verdict sits in the time row, so a card with scorecards in is no taller than one without. */}
        {segments.length > 0 && (
          <span className="min-w-0 truncate" aria-hidden="true">
            {segments.map((segment, index) => (
              <React.Fragment key={index}>
                <span className="text-muted-foreground">{index === 0 ? '· ' : ' · '}</span>
                <span className={segment.className}>{segment.text}</span>
              </React.Fragment>
            ))}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1" aria-hidden="true">
          <Initials people={panel} masked={isMasked} />
        </span>
      </span>
      <span className={`block truncate text-sm ${lapsed ? 'line-through text-muted-foreground' : faded ? 'text-muted-foreground' : 'text-foreground'}`}>
        {pending ? <span className="inline-block h-3 w-20 rounded bg-muted/70 motion-safe:animate-pulse align-middle" /> : label}
      </span>
      {/* The role may take two lines: a seven-column week cuts most titles off at one. */}
      <span className="block text-xs text-muted-foreground line-clamp-2 break-words">
        {count > 1 ? `${count} interviews · ` : ''}{role}
      </span>
      {closed && <span className="block truncate text-xs text-muted-foreground" aria-hidden="true">Candidate closed before the slot</span>}
      {compact && cancelled && !closed && <span className="block text-xs text-muted-foreground" aria-hidden="true">Cancelled</span>}
      {/* Why it needs a look, on the block itself and in full: a tooltip never shows on a phone. */}
      {attention && warning && <FlagLine text={warning} described />}
      <span id={describedBy} hidden>{details.join('. ')}</span>
    </button>
    </InfoTip>
  );
}

/**
 * The panel at a glance: the first person's initials (two people's on wide
 * screens), then "+N". An interviewer with no recorded name shows as "?",
 * never as initials. Under data masking the chip is the pseudonym's last two
 * digits, which still tell people apart.
 */
function Initials({ people, masked }: { people: Array<{ name: string | null; recommendation: string | null }>; masked: boolean }) {
  if (!people.length) return null;
  const names = people.map(person => person.name);
  const chipText = (name: string | null) => {
    if (!name) return '?';
    if (masked) return name.slice(-2);
    return name.split(/[\s_]+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase() ?? '').join('');
  };
  // A chip takes its person's vote colour once their scorecard is in.
  const chip = (index: number) => `h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none ${people[index].recommendation ? recommendationChipClass(people[index].recommendation) : 'bg-muted text-muted-foreground'}`;
  const more = 'shrink-0 text-[10px] text-muted-foreground';
  return (
    <span className="flex min-w-0 items-center gap-0.5 overflow-hidden">
      <span className={`inline-flex shrink-0 ${chip(0)}`}>{chipText(names[0])}</span>
      {names.length > 1 && <span className={`hidden shrink-0 2xl:inline-flex ${chip(1)}`}>{chipText(names[1])}</span>}
      {names.length > 1 && <span className={`${more} 2xl:hidden`}>+{names.length - 1}</span>}
      {names.length > 2 && <span className={`${more} hidden 2xl:inline`}>+{names.length - 2}</span>}
    </span>
  );
}
