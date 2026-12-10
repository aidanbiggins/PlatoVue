/**
 * The first load, staged. A large org pulls hundreds of thousands of rows
 * before the Command Center can draw, so the wait is shown as the work it is:
 * a rolling counter of rows actually received, the rate and elapsed time, a
 * lane per table with rows streaming through it, and captions that say what
 * is happening with real counts. Every number is a count received or, where
 * labelled "about", the database's own estimate; nothing is invented.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { LoadingProgress } from '../../../types';
import './loading.css';

const TABLES: Array<{ key: string; label: string; noun: string }> = [
  { key: 'requisitions', label: 'Requisitions', noun: 'requisitions' },
  { key: 'users', label: 'Recruiters and managers', noun: 'people' },
  { key: 'candidates', label: 'Candidates', noun: 'candidates' },
  { key: 'events', label: 'Pipeline events', noun: 'pipeline events' },
];

const PHASE_LABEL: Record<LoadingProgress['phase'], string> = {
  connecting: 'Connecting to your workspace',
  cache: 'Opening the copy saved in this browser',
  delta: 'Checking Greenhouse for changes',
  fetching: 'Pulling your hiring history',
  processing: 'Assembling your Command Center',
};

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

/** The count-up for rows read from this browser's saved copy (useDataLifecycle holds the screen for it). */
const SAVED_COUNT_MS = 300;

/**
 * The database's size estimate, while it still describes the table. Planner
 * estimates on a filtered table can be far off; once the real count passes
 * one, it stops implying the table is nearly done.
 */
function liveEstimate(row: { rows: number; estimate: number | null; done: boolean } | undefined): number | null {
  if (!row || row.done || !row.estimate) return null;
  return row.rows <= row.estimate * 1.05 ? row.estimate : null;
}

export function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * Counts toward `target` with an easing that closes most of the gap in about
 * a third of a second, never overshooting. With `durationMs`, it lands on the
 * target in exactly that long instead (an ease-out from where it stands): a
 * saved copy arrives all at once, and the open-ended easing would still be
 * creeping up its last digits seconds later. Reduced motion shows the target.
 */
export function useTweenedNumber(target: number, durationMs?: number): number {
  const [value, setValue] = useState(target);
  const valueRef = useRef(target);
  const reduced = useMemo(prefersReducedMotion, []);
  useEffect(() => {
    if (reduced || typeof requestAnimationFrame === 'undefined') {
      valueRef.current = target;
      setValue(target);
      return;
    }
    let frame = 0;
    if (durationMs) {
      const from = valueRef.current;
      const begin = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - begin) / durationMs);
        valueRef.current = from + (target - from) * (1 - Math.pow(1 - t, 3));
        setValue(t >= 1 ? target : valueRef.current);
        if (t < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    }
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const gap = target - valueRef.current;
      if (Math.abs(gap) < 1) {
        valueRef.current = target;
        setValue(target);
        return;
      }
      valueRef.current += gap * Math.min(1, dt * 7);
      if (gap > 0 && valueRef.current > target) valueRef.current = target;
      setValue(valueRef.current);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, reduced, durationMs]);
  return value;
}

const DIGITS = '0123456789'.split('');
/** Three turns of 0 to 9: room to roll forward past 9 before snapping back unseen. */
const STRIP = [...DIGITS, ...DIGITS, ...DIGITS];

/**
 * One odometer wheel. It only ever rolls forward while the count climbs:
 * 9 to 0 moves on to the next turn's 0 (down the strip, like 9 to 10), and
 * once the roll settles the wheel jumps back to the first turn with no
 * transition, where the same digit sits, so the jump is invisible. A wheel
 * never rolls back up: a count that starts over rolls forward to its digit.
 */
function OdometerDigit({ digit }: { digit: number }) {
  const [pos, setPos] = useState(digit);
  const [instant, setInstant] = useState(false);
  const shown = useRef(digit);
  const posRef = useRef(digit);
  // Where to roll once an unseen snap back to the first turn has painted.
  const queued = useRef<number | null>(null);
  const move = (next: number, snap: boolean) => {
    posRef.current = next;
    setInstant(snap);
    setPos(next);
  };
  useEffect(() => {
    const prev = shown.current;
    if (digit === prev) return;
    shown.current = digit;
    // A smaller digit after a larger one is the wheel passing 9: one turn on.
    const step = digit < prev ? 10 : 0;
    const at = posRef.current;
    const next = Math.floor(at / 10) * 10 + digit + step;
    if (next < STRIP.length) { move(next, false); return; }
    // A fast count wrapped again before a roll settled: jump unseen to the
    // same digit on the first turn, then roll on from there next frame.
    queued.current = digit + step;
    move(at % 10, true);
  }, [digit]);
  useEffect(() => {
    if (!instant) return;
    const frame = requestAnimationFrame(() => {
      const next = queued.current;
      queued.current = null;
      if (next === null) setInstant(false);
      else move(next, false);
    });
    return () => cancelAnimationFrame(frame);
  }, [instant]);
  // A roll has settled on a later turn: back to the first turn, unseen.
  const settle = () => {
    if (posRef.current >= 10 && queued.current === null) move(posRef.current % 10, true);
  };
  return (
    <span className="pv-odo-digit">
      <span
        className="pv-odo-strip"
        style={{ transform: `translateY(-${pos}em)`, ...(instant ? { transition: 'none' } : null) }}
        onTransitionEnd={settle}
      >
        {STRIP.map((n, i) => <span key={i}>{n}</span>)}
      </span>
    </span>
  );
}

/** A rolling odometer: each digit is a wheel of 0 to 9 that rolls forward into place. */
export function Odometer({ value, className }: { value: number; className?: string }) {
  const text = fmt(value);
  return (
    <span className={`pv-odo ${className ?? ''}`} aria-hidden="true">
      {text.split('').map((ch, i) => {
        const key = text.length - i; // keyed from the right so digits keep their place as the number grows
        if (!/[0-9]/.test(ch)) return <span key={`s${key}`} className="pv-odo-sep">{ch}</span>;
        return <OdometerDigit key={`d${key}`} digit={Number(ch)} />;
      })}
    </span>
  );
}

function useElapsed(startedAt: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  return Math.max(0, (now - startedAt) / 1000);
}

function clock(seconds: number): string {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function Lane({ label, rows, estimate: rawEstimate, done, active }: { label: string; rows: number; estimate: number | null; done: boolean; active: boolean }) {
  const shown = useTweenedNumber(rows);
  const estimate = liveEstimate({ rows, estimate: rawEstimate, done });
  const share = done ? 1 : estimate && estimate > 0 ? Math.min(0.97, rows / estimate) : 0;
  return (
    <div className={`pv-lane rounded-xl border border-border/60 bg-card/60 p-3 ${done ? 'pv-lane--done' : active ? 'pv-lane--active' : ''}`} data-testid="load-lane">
      <div className="flex items-center justify-between gap-3 mb-2">
        <span className="text-xs font-medium text-muted-foreground truncate">{label}</span>
        <span className="flex items-center gap-2 shrink-0">
          <span className="text-sm tabular-nums text-foreground">{rows > 0 || done ? fmt(shown) : '–'}</span>
          {done ? (
            <span className="pv-check inline-flex w-5 h-5 items-center justify-center rounded-full bg-success/15 text-success" aria-label="loaded">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          ) : active ? (
            <span className="pv-dot" aria-hidden="true" />
          ) : (
            <span className="w-2 h-2 rounded-full bg-muted-foreground/30" aria-hidden="true" />
          )}
        </span>
      </div>
      <div className="pv-track" aria-hidden="true">
        <div className="pv-track-fill" style={{ transform: `scaleX(${share})` }} />
        {!done && active && (estimate ? <div className="pv-track-stream" /> : <div className="pv-track-sweep" />)}
      </div>
      {!done && estimate != null && estimate > rows && (
        <p className="mt-1.5 text-micro text-muted-foreground tabular-nums">of about {fmt(estimate)}</p>
      )}
    </div>
  );
}

function captionsFor(progress: LoadingProgress): string[] {
  const t = progress.tables;
  if (progress.phase === 'processing') {
    const cands = t.candidates?.rows ?? 0;
    const events = t.events?.rows ?? 0;
    return [
      events > 0 ? `Stitching ${fmt(events)} pipeline events to their applications` : 'Stitching pipeline events to their applications',
      cands > 0 ? `Mapping ${fmt(cands)} candidates onto your funnel stages` : 'Mapping candidates onto your funnel stages',
      'Working out hires, offers and time to fill',
      'Building the Command Center',
    ];
  }
  if (progress.phase === 'connecting') return ['Checking your access', 'Finding your organization'];
  if (progress.phase === 'cache') return ['Reading the copy saved in this browser'];
  if (progress.phase === 'delta') return ['Asking Greenhouse what changed since your last visit'];
  const lines: string[] = [];
  for (const { key, noun } of TABLES) {
    const row = t[key];
    if (!row) continue;
    if (row.done) lines.push(`${fmt(row.rows)} ${noun} in`);
    else if (row.rows > 0) {
      const about = liveEstimate(row);
      lines.push(`Pulling ${noun}: ${fmt(row.rows)} so far${about ? ` of about ${fmt(about)}` : ''}`);
    }
  }
  return lines.length ? lines : ['Opening the pipes to Greenhouse'];
}

export function DataLoadingScreen({ progress, statusText, header }: { progress: LoadingProgress | null; statusText: string | null; header?: React.ReactNode }) {
  const startedAtRef = useRef(progress?.startedAt ?? Date.now());
  if (progress?.startedAt) startedAtRef.current = progress.startedAt;
  const elapsed = useElapsed(startedAtRef.current);
  const phase = progress?.phase ?? 'connecting';
  const tables = progress?.tables ?? {};

  const total = TABLES.reduce((n, { key }) => n + (tables[key]?.rows ?? 0), 0);
  // A saved copy arrives at once: count it up in a fixed 300 ms.
  const fromSaved = !!progress?.fromSaved;
  const shownTotal = useTweenedNumber(total, fromSaved ? SAVED_COUNT_MS : undefined);
  // "About" total: estimates where a table has one, exact counts where it is done.
  const knownTables = TABLES.filter(({ key }) => tables[key]?.done || liveEstimate(tables[key]) !== null);
  const estimateTotal = knownTables.length === TABLES.length
    ? TABLES.reduce((n, { key }) => n + (tables[key]?.done ? tables[key].rows : (liveEstimate(tables[key]) ?? 0)), 0)
    : null;
  const share = phase === 'processing' ? 1 : estimateTotal && estimateTotal > 0 ? Math.min(0.97, total / estimateTotal) : 0;

  // Rate over the time rows have been flowing (the connect step is not counted).
  const firstRowAt = useRef<number | null>(null);
  if (total > 0 && firstRowAt.current === null) firstRowAt.current = Date.now();
  const flowing = firstRowAt.current ? (Date.now() - firstRowAt.current) / 1000 : 0;
  const rate = flowing > 1 ? total / flowing : 0;

  const captions = captionsFor(progress ?? { phase, startedAt: startedAtRef.current, tables });
  const [captionIndex, setCaptionIndex] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setCaptionIndex((i) => i + 1), 2600);
    return () => clearInterval(id);
  }, []);
  const caption = captions[captionIndex % captions.length];
  const activeKey = TABLES.find(({ key }) => tables[key] && !tables[key].done)?.key;

  return (
    <div className="pv-stage min-h-screen bg-background flex flex-col overflow-hidden">
      {header}
      <main className="relative flex-1 grid place-items-center px-4 py-8 md:py-12 overflow-hidden">
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          <div className="pv-grid" />
          <div className="pv-glow" />
          <div className="pv-scan" />
        </div>

        <section className="relative w-full max-w-3xl flex flex-col items-center" aria-labelledby="load-title">
          <p id="load-title" className="flex items-center gap-2 text-micro font-semibold uppercase tracking-[0.18em] text-muted-foreground mb-4">
            <span className="pv-dot" aria-hidden="true" />
            {PHASE_LABEL[phase]}
          </p>

          <div className="pv-core mb-4">
            <div className="pv-ring pv-ring--a" aria-hidden="true" />
            <div className="pv-ring pv-ring--b" aria-hidden="true" />
            <div className="pv-ring pv-ring--c" aria-hidden="true" />
            <div className="pv-ring pv-ring--pulse" aria-hidden="true" />
            <div className="relative text-center px-6">
              <Odometer value={shownTotal} className="pv-odo--hero tabular-nums font-bold text-5xl sm:text-6xl md:text-7xl" />
              <span className="sr-only">{fmt(total)} rows received</span>
              <p className="mt-3 text-xs uppercase tracking-[0.2em] text-muted-foreground">{fromSaved ? 'rows from last visit' : 'rows pulled'}</p>
            </div>
          </div>

          <div className="w-full max-w-xl">
            <div className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground tabular-nums mb-2">
              <span>{fromSaved ? 'Opened from this browser' : rate > 0 ? `${fmt(rate)} rows a second` : phase === 'processing' ? 'All rows in' : 'Warming up'}</span>
              <span>{estimateTotal && phase !== 'processing' ? `of about ${fmt(estimateTotal)} · ` : ''}{clock(elapsed)}</span>
            </div>
            <div className="pv-bar" aria-hidden="true">
              {share > 0 ? <div className="pv-bar-fill" style={{ transform: `scaleX(${share})` }} /> : <div className="pv-bar-sweep" />}
            </div>
            <p key={caption} className="pv-caption mt-3 min-h-[1.5rem] text-center text-sm text-foreground/90">{caption}</p>
          </div>

          <div className="mt-6 w-full grid grid-cols-1 sm:grid-cols-2 gap-3">
            {TABLES.map(({ key, label }) => {
              const row = tables[key];
              return (
                <Lane
                  key={key}
                  label={label}
                  rows={row?.rows ?? 0}
                  estimate={row?.estimate ?? null}
                  done={row?.done ?? false}
                  active={phase === 'fetching' && (key === activeKey || (!!row && !row.done))}
                />
              );
            })}
          </div>

          <p className="sr-only" role="status" aria-live="polite">{statusText ?? PHASE_LABEL[phase]}</p>
        </section>
      </main>
    </div>
  );
}

export default DataLoadingScreen;
