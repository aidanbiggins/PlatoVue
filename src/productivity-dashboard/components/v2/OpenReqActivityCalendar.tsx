import React, { useLayoutEffect, useRef, useState } from 'react';
import type { ActivityCalendar, CalendarDay } from '../../services/openReqActivityCalendar';
import { describeCalendarDay } from '../../services/openReqActivityCalendar';
import { cn } from '../../../lib/utils';

/**
 * One hue, the data accent, in four steps above an empty day. Zero is the
 * muted surface; a day before the role opened is an outline only (unknown,
 * not zero); a future day is blank.
 */
export const LEVEL_CLASS = ['bg-muted ring-1 ring-inset ring-border', 'bg-accent/25', 'bg-accent/50', 'bg-accent/75', 'bg-accent'] as const;
const PREOPEN_CLASS = 'border border-dashed border-border bg-transparent';
// 28px squares on a phone (9 weeks plus gaps fit a 332px grid; past that the
// scroll container takes it), 20px from sm, 28px again from lg. A 16px cell
// was a quarter of a fingertip and opened its neighbour.
const CELL = 'h-7 w-7 sm:h-5 sm:w-5 lg:h-7 lg:w-7 rounded-[3px]';
// Monday-start rows (src/weekStart.ts); every other row is labelled, as GitHub does.
const WEEKDAY_LABELS = ['Mon', '', 'Wed', '', 'Fri', '', ''];
// A phone's layout: one row per week, seven days across, each a full finger
// (44px) tall and a seventh of the width, which is 44px or more at 360 once
// the grid takes the panel's padding (-mx-3).
const ROW_CELL = 'h-11 w-full rounded-[3px]';
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface Tip { text: string; left: number; top: number }

export function OpenReqActivityCalendar({ calendar, selectedWeek, onDay, layout = 'columns' }: {
  calendar: ActivityCalendar;
  selectedWeek: string;
  onDay: (day: CalendarDay) => void;
  /** `rows` (a phone): weeks down, days across. `columns` (default): weeks across, as GitHub draws it. */
  layout?: 'columns' | 'rows';
}) {
  const rows = layout === 'rows';
  const wrapRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  // On a phone the grid scrolls; the most recent weeks show first.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [calendar.weeks.length]);

  const days = calendar.weeks.flatMap(week => week.days);
  const showTip = (day: CalendarDay, target: HTMLElement) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const box = wrap.getBoundingClientRect();
    const cell = target.getBoundingClientRect();
    // Keep a 240px-wide tip inside the section so the page never scrolls sideways.
    const half = Math.min(120, box.width / 2);
    const left = Math.min(Math.max(cell.left - box.left + cell.width / 2, half), box.width - half);
    setTip({ text: describeCalendarDay(day), left, top: cell.top - box.top });
  };
  // Arrow keys walk the calendar as it is drawn: in columns up/down is a day
  // and left/right a week; in rows up/down is a week and left/right a day.
  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, day: CalendarDay) => {
    const step = (rows ? { ArrowUp: -7, ArrowDown: 7, ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 })[event.key];
    if (!step) return;
    event.preventDefault();
    for (let index = days.indexOf(day) + step; index >= 0 && index < days.length; index += step) {
      const next = (rows ? wrapRef : scrollRef).current?.querySelector<HTMLButtonElement>(`[data-day="${days[index].key}"]`);
      if (next) { next.focus(); return; }
    }
  };

  const dayButton = (day: CalendarDay, cell: string) => {
    if (day.state === 'future') return <div key={day.key} className={cell} aria-hidden="true" />;
    if (day.state === 'preopen') return <div key={day.key} className={cn(cell, PREOPEN_CLASS)} aria-hidden="true" title={describeCalendarDay(day)} />;
    const label = `${describeCalendarDay(day)}${day.isToday ? ' (today)' : ''}`;
    return <button
      key={day.key}
      type="button"
      data-day={day.key}
      data-level={day.level}
      aria-label={label}
      onClick={() => onDay(day)}
      onKeyDown={event => onKeyDown(event, day)}
      onMouseEnter={event => showTip(day, event.currentTarget)}
      onMouseLeave={() => setTip(null)}
      onFocus={event => showTip(day, event.currentTarget)}
      onBlur={() => setTip(null)}
      className={cn(cell, LEVEL_CLASS[day.level], 'block outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-1 focus-visible:ring-offset-background', day.isToday && 'outline outline-2 outline-offset-1 outline-foreground')}
    />;
  };
  const legend = <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-micro text-muted-foreground">
    <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className={cn('h-3 w-3 rounded-[3px]', PREOPEN_CLASS)} />Before the role opened · <span aria-hidden="true" className="h-3 w-3 rounded-[3px] bg-muted outline outline-2 outline-offset-1 outline-foreground" />Today</span>
    <span role="img" className="inline-flex items-center gap-1" aria-label={`Less to more: empty, then four steps up to ${calendar.max} on the busiest day`}>
      Less{LEVEL_CLASS.map((cls, index) => <span key={index} aria-hidden="true" className={cn('h-3 w-3 rounded-[3px]', cls)} />)}More
    </span>
  </div>;

  if (rows) {
    return <div ref={wrapRef} className="relative">
      {/* The grid takes the panel's padding, so seven days fit a 360px screen at 44px each. */}
      <div role="group" aria-label="Daily activity calendar" className="-mx-3 space-y-0.5">
        <div className="grid grid-cols-7 gap-0.5 text-center text-micro leading-4 text-muted-foreground" aria-hidden="true">{WEEKDAYS.map(label => <span key={label}>{label}</span>)}</div>
        {calendar.weeks.map((week, weekIndex) => {
          const month = calendar.months.find(item => item.weekIndex === weekIndex);
          return <React.Fragment key={week.key}>
            {month && <p className="px-1 pt-1 text-micro leading-4 text-muted-foreground" aria-hidden="true">{month.label}</p>}
            <div className={cn('grid grid-cols-7 gap-0.5 rounded-md', week.key === selectedWeek && 'bg-muted/60 ring-1 ring-border')} data-week={week.key}>
              {week.days.map(day => dayButton(day, ROW_CELL))}
            </div>
          </React.Fragment>;
        })}
      </div>
      {tip && <div role="tooltip" className="pointer-events-none absolute z-10 w-max max-w-[240px] -translate-x-1/2 -translate-y-full rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md" style={{ left: tip.left, top: tip.top - 6 }}>{tip.text}</div>}
      {legend}
    </div>;
  }

  return <div ref={wrapRef} className="relative w-fit max-w-full">
    <div ref={scrollRef} className="overflow-x-auto pb-1">
      <div role="group" aria-label="Daily activity calendar" className="inline-flex gap-1 pr-1">
        <div className="flex flex-col gap-1 pr-1" aria-hidden="true">
          <div className="h-4 text-micro leading-4" />
          {WEEKDAY_LABELS.map((label, index) => <div key={index} className={cn(CELL, 'w-auto sm:w-auto lg:w-auto text-micro leading-7 sm:leading-5 lg:leading-7 text-muted-foreground')}>{label}</div>)}
        </div>
        {calendar.weeks.map((week, weekIndex) => {
          const month = calendar.months.find(item => item.weekIndex === weekIndex);
          return <div key={week.key} className={cn('flex flex-col gap-1 rounded-md', week.key === selectedWeek && 'bg-muted/60 ring-1 ring-border')} data-week={week.key}>
            <div className="relative h-4 text-micro leading-4 text-muted-foreground" aria-hidden="true">{month && <span className="absolute left-0 whitespace-nowrap">{month.label}</span>}</div>
            {week.days.map(day => dayButton(day, CELL))}
          </div>;
        })}
      </div>
    </div>
    {tip && <div role="tooltip" className="pointer-events-none absolute z-10 w-max max-w-[240px] -translate-x-1/2 -translate-y-full rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md" style={{ left: tip.left, top: tip.top - 6 }}>{tip.text}</div>}
    {legend}
  </div>;
}
