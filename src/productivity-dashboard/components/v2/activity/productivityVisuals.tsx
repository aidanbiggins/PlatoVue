'use client';

/**
 * The goal visuals on the Productivity overview, drawn after the FB team
 * overview the page follows: a small ring for progress to a weekly goal, a
 * pace bar (done, then booked, against the goal) and the outreach donut (who
 * put people into outreach). Drawing only: every number beside them is its
 * own button that opens its rows, so these are hidden from assistive tech.
 */

import React from 'react';
import { useEvidenceJump } from '../evidence';
import { useIsMobile } from '../../../hooks/useIsMobile';

const TAU = 2 * Math.PI;

/** Share of a goal reached, 0–1; null without a goal to reach. */
export function goalShare(value: number, goal: number | null): number | null {
  if (goal === null || goal <= 0) return null;
  return Math.min(value / goal, 1);
}

/** Progress to a goal: a thin ring, green once the goal is met. */
export function GoalRing({ value, goal, size = 28 }: { value: number; goal: number; size?: number }) {
  const stroke = 3.5;
  const r = (size - stroke) / 2;
  const c = TAU * r;
  const share = goalShare(value, goal) ?? 0;
  const met = goal > 0 && value >= goal;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="shrink-0 -rotate-90" data-goal-ring>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="hsl(var(--border))" strokeWidth={stroke} />
      {share > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={met ? 'hsl(var(--success))' : 'hsl(var(--accent))'}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${share * c} ${c}`}
        />
      )}
    </svg>
  );
}

/**
 * Pace to a goal: what is done, then what is booked, on one track. The track
 * is the goal, or done + booked when that is more (a tick marks the goal
 * then). With no goal there is nothing to pace against, so nothing is drawn:
 * a bar scaled to its own count is always full, and a full bar reads as a
 * goal met.
 */
export function PaceBar({ done, ahead = 0, goal }: { done: number; ahead?: number; goal: number | null }) {
  if (goal === null) return null;
  const scale = Math.max(goal, done + ahead);
  const pct = (n: number) => `${scale > 0 ? (n / scale) * 100 : 0}%`;
  return (
    <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-border" aria-hidden="true" data-pace-bar>
      {done > 0 && <div className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: pct(done) }} />}
      {ahead > 0 && <div className="absolute inset-y-0 bg-accent/35" style={{ left: pct(done), width: pct(ahead) }} />}
      {goal > 0 && goal < scale && (
        <div className="absolute inset-y-0 w-0.5 bg-foreground/70" style={{ left: pct(goal) }} />
      )}
    </div>
  );
}

export interface DonutPart {
  key: string;
  value: number;
  color: string;
}

/** A ring split by share, with its centre left for the number it adds up to. */
export function Donut({ parts, size = 120, children }: { parts: DonutPart[]; size?: number; children?: React.ReactNode }) {
  const stroke = 11;
  const r = (size - stroke) / 2;
  const c = TAU * r;
  const total = parts.reduce((n, p) => n + Math.max(p.value, 0), 0);
  const shown = parts.filter(p => p.value > 0);
  const gap = shown.length > 1 ? 3 : 0;
  let offset = 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="hsl(var(--border))" strokeWidth={stroke} />
        {total > 0 && shown.map(p => {
          const length = (p.value / total) * c;
          const dash = Math.max(length - gap, 0.75);
          const segment = (
            <circle
              key={p.key}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={p.color}
              strokeWidth={stroke}
              strokeDasharray={`${dash} ${c - dash}`}
              strokeDashoffset={-offset}
            />
          );
          offset += length;
          return segment;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  );
}

/**
 * Load beside a count: a hairline track scaled to the largest count in view,
 * so who carries the most reads before the digits do. Neutral, not a status:
 * more open reqs is neither good nor bad.
 */
export function LoadBar({ value, max }: { value: number; max: number }) {
  const share = max > 0 ? Math.min(Math.max(value, 0) / max, 1) : 0;
  return (
    <span className="relative inline-block h-1.5 w-8 shrink-0 overflow-hidden rounded-full bg-border/70" aria-hidden="true" data-load-bar>
      {share > 0 && <span className="absolute inset-y-0 left-0 rounded-full bg-foreground/55" style={{ width: `${share * 100}%` }} />}
    </span>
  );
}

/**
 * How much of the most in view a week holds, in four steps (one hue, deeper
 * for more), for a week cell's tint: the weeks read as a pattern before they
 * read as digits. Zero, an unknown week and a scale of nothing get no tint.
 */
const HEAT_STEPS = ['bg-accent/10', 'bg-accent/20', 'bg-accent/30', 'bg-accent/45'] as const;
export function heatClass(value: number | null, max: number): string {
  if (value === null || value <= 0 || max <= 0) return '';
  return HEAT_STEPS[Math.min(HEAT_STEPS.length, Math.ceil((value / max) * HEAT_STEPS.length)) - 1];
}

/**
 * A row's weeks as bars, oldest on the left, so a phone shows the shape the
 * desktop grid shows. A week that is not whole (this week, still running, or
 * one the loaded data cuts short) is an outline: it is not compared with
 * whole weeks. A week with no counted days draws nothing. Both ends are
 * named, and the picture carries its numbers for a screen reader.
 */
export function WeekStrip({ bars, max, startLabel, endLabel, label }: {
  /** Oldest first; value null where the week has no count or no counted days. */
  bars: Array<{ value: number | null; partial: boolean }>;
  max: number;
  startLabel: string;
  endLabel: string;
  /** What a screen reader hears in place of the picture. */
  label: string;
}) {
  return (
    <div role="img" aria-label={label} data-week-strip>
      <div className="flex h-8 items-end gap-1" aria-hidden="true">
        {bars.map(({ value: v, partial }, i) => {
          const share = v !== null && max > 0 ? Math.min(v / max, 1) : 0;
          return (
            <div key={i} className="flex h-full flex-1 items-end">
              {v === null ? null : v <= 0 ? (
                <div className="h-0.5 w-full rounded-full bg-border" />
              ) : (
                <div
                  className={`w-full rounded-sm ${partial ? 'border border-dashed border-accent/80' : 'bg-accent/60'}`}
                  style={{ height: `${Math.max(share * 100, 12)}%` }}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-micro text-muted-foreground" aria-hidden="true">
        <span>{startLabel}</span>
        <span>{endLabel}</span>
      </div>
    </div>
  );
}

/** One week of a person's series, for WeekBars. */
export interface WeekBar {
  /** "Sep 7". */
  label: string;
  /** The count; null where the week was not counted. */
  value: number | null;
  /** This week, still under way: an outline, not compared with whole weeks. */
  running: boolean;
  /** The drawer section holding the week's rows; null when there are none to list. */
  sectionKey: string | null;
}

/**
 * A person's weeks in the evidence drawer, in place of a tile per week: the
 * shape first, and each bar opens its week's rows below (the drawer scrolls
 * to that section). Columns over time on a desktop, oldest on the left; on
 * a phone one full-width row per week, this week first as the sections run,
 * so every bar is a 44px target. A week with nothing in it opens nothing.
 */
export function WeekBars({ bars, measureLabel }: {
  /** Oldest first. */
  bars: WeekBar[];
  /** "HM screens". */
  measureLabel: string;
}) {
  const jump = useEvidenceJump();
  const phone = useIsMobile();
  const max = bars.reduce((m, b) => Math.max(m, b.value ?? 0), 0);
  const share = (v: number | null) => (v !== null && max > 0 ? v / max : 0);
  const name = (b: WeekBar) => (b.running ? `${b.label} so far` : b.label);
  const said = (b: WeekBar) => (b.value === null ? 'not counted' : `${b.value.toLocaleString()} ${measureLabel}`);
  const fill = (b: WeekBar) => (b.running ? 'border border-dashed border-accent/80' : 'bg-accent/60 group-hover:bg-accent/80');

  if (phone) {
    return (
      <ul className="-my-1 divide-y divide-border/40" data-week-bars>
        {[...bars].reverse().map(b => {
          const row = (
            <>
              <span className="w-24 shrink-0 text-xs text-muted-foreground">{name(b)}</span>
              <span className="relative h-2 flex-1 rounded-full bg-border/50" aria-hidden="true">
                {share(b.value) > 0 && <span className={`absolute inset-y-0 left-0 rounded-full ${fill(b)}`} style={{ width: `${Math.max(share(b.value) * 100, 4)}%` }} />}
              </span>
              <span className={`w-10 shrink-0 text-right text-sm tabular-nums ${b.value ? 'text-foreground' : 'text-muted-foreground'}`}>{b.value === null ? '—' : b.value.toLocaleString()}</span>
            </>
          );
          return (
            <li key={b.label}>
              {b.sectionKey ? (
                <button type="button" onClick={() => jump(b.sectionKey!)} aria-label={`${name(b)}: ${said(b)}. Show these rows`}
                  className="group flex min-h-[44px] w-full items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
                  {row}
                </button>
              ) : (
                <div className="flex min-h-[44px] items-center gap-3" data-no-evidence={`Nothing counted in the week of ${b.label}`}>{row}</div>
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="flex h-44 items-stretch gap-2" data-week-bars>
      {bars.map(b => {
        const column = (
          <>
            <span className={`text-sm tabular-nums ${b.value ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>{b.value === null ? '—' : b.value.toLocaleString()}</span>
            <span className="flex w-full flex-1 items-end justify-center" aria-hidden="true">
              {b.value !== null && (b.value > 0
                ? <span className={`w-full max-w-[64px] rounded-t-md ${fill(b)}`} style={{ height: `${Math.max(share(b.value) * 100, 4)}%` }} />
                : <span className="h-0.5 w-full max-w-[64px] rounded-full bg-border" />)}
            </span>
            <span className="whitespace-nowrap text-xs text-muted-foreground">{name(b)}</span>
          </>
        );
        return b.sectionKey ? (
          <button key={b.label} type="button" onClick={() => jump(b.sectionKey!)} aria-label={`${name(b)}: ${said(b)}. Show these rows`}
            className="group flex min-w-[44px] flex-1 flex-col items-center gap-1.5 rounded-md px-1 pt-1 pb-1 outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50">
            {column}
          </button>
        ) : (
          <div key={b.label} className="flex min-w-[44px] flex-1 flex-col items-center gap-1.5 px-1 pt-1 pb-1" data-no-evidence={`Nothing counted in the week of ${b.label}`}>{column}</div>
        );
      })}
    </div>
  );
}
