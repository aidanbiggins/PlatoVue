import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatUTCDate, toUTCDateOnly } from '../../../types/onTrackPlanTypes';
import { getStageColor } from '../../../chartColors';
import type { PrecomputedRange, WaterfallStatus } from '../../../types/waterfallTypes';
import { Badge, type ControlTone } from '../../common/controls';
import { TinyLabel } from '../HeadingsV2';
import { calendarDays } from '../../../../shared/calendarDays';

interface TargetDateSliderProps {
  precomputed: PrecomputedRange;
  committedDate: Date | null;
  /** Where the committed target comes from ('from ATS', 'time-to-fill goal', 'set by your team'). */
  committedSource?: string | null;
  currentDate: Date | null;
  onChange: (date: Date) => void;
  etaDate: Date | null;
  /**
   * What `etaDate` is: the sweep's earliest achievable target, or the 75%
   * confidence date standing in when the sweep found none. The marker names it.
   */
  etaSource?: EtaSource;
  /** The plan's projected hire date (its P50), marked under the track. */
  projectedDate?: Date | null;
}

type EtaSource = 'earliest-target' | 'p75';

/** The marker's name on the track, and in full for the tooltip and screen readers. */
const ETA_NAMES: Record<EtaSource, { short: string; long: string }> = {
  'earliest-target': { short: 'Earliest target', long: 'Earliest achievable target' },
  p75: { short: '75% confidence', long: '75% confidence date' },
};

const STATUS_TONES: Record<WaterfallStatus, ControlTone> = {
  on_track: 'success',
  at_risk: 'warning',
  off_track: 'destructive',
  infeasible: 'destructive',
};

/**
 * A hypothetical date is graded on the stage plan's capacity, not on the
 * on-track rule (75% confidence date vs the target). Capacity words only, so
 * "On track" / "At risk" mean one thing on this page: the verdict above.
 */
const STATUS_LABELS: Record<WaterfallStatus, string> = {
  on_track: 'Capacity OK',
  at_risk: 'Capacity tight',
  off_track: 'Over capacity',
  infeasible: 'Not feasible',
};

const DAY_MS = 86400000;

/**
 * Every dated layer (the handle, the marker, the zones, the axis) sits on a
 * rail inset 12px from the pill's ends. The pill clips to its rounded shape,
 * so a handle resting at "Today" at the very edge was cut into a half-moon;
 * 12px in, the whole 8x36 touch handle sits inside the 44px pill's curve.
 */
const RAIL_INSET = 'mx-3';
const RAIL_INSET_POS = 'left-3 right-3';

/** "Oct 24": a date on the track, where the year is the axis's business. */
const shortDate = (d: Date) =>
  d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Axis labels stay clear of the "Today" and "+6mo" ends. */
const AXIS_EDGE_PCT = 7;

/**
 * The same clearance in pixels, for a narrow track: 7% of a 256px phone track
 * is 18px, so "Nov" printed into "Today". "Today" is about 34px wide at 12px
 * and a month name about 22px, so a month's centre needs 52px from either end
 * to sit clear of the end label with a small gap.
 */
const AXIS_EDGE_PX = 52;

/**
 * Inside this far from either end the marker's name is pinned to the marker
 * instead of centred on it. The name is ~150px; on a 360px phone the track is
 * ~296px, so a centred name nearer the end than this runs past the track's
 * inset into the page margin.
 */
const ETA_LABEL_EDGE_PCT = 25;

export function TargetDateSlider({
  precomputed,
  committedDate,
  committedSource,
  currentDate,
  onChange,
  etaDate,
  etaSource = 'earliest-target',
  projectedDate = null,
}: TargetDateSliderProps) {
  const etaName = ETA_NAMES[etaSource];
  const sweepStartMs = precomputed.sweepStartDate.getTime();
  const sweepEndMs = precomputed.sweepEndDate.getTime();
  const totalDays = Math.round((sweepEndMs - sweepStartMs) / DAY_MS);

  // Current slider value in days from sweep start
  const currentMs = currentDate ? toUTCDateOnly(currentDate).getTime() : sweepStartMs;
  const currentDayIndex = Math.max(0, Math.min(totalDays, Math.round((currentMs - sweepStartMs) / DAY_MS)));
  // A target before the sweep's start (today) clamps to day 0, where the thumb
  // read as "Today" while the caption said Oct 3. Name it instead: a pinned
  // "(passed)" label at the track's start, the thumb hidden as with no target.
  const targetPassed = currentDate !== null && currentMs < sweepStartMs;

  // Current position as percentage
  const currentPct = totalDays > 0 ? (currentDayIndex / totalDays) * 100 : 0;

  // Current waterfall result (stages for colored segments)
  const currentWaterfall = useMemo(() => {
    if (!currentDate) return null;
    const dateStr = toUTCDateOnly(currentDate).toISOString().slice(0, 10);
    return precomputed.results.get(dateStr) ?? null;
  }, [currentDate, precomputed]);

  // Current status
  const currentStatus = useMemo(() => {
    if (!currentDate) return null;
    const dateStr = toUTCDateOnly(currentDate).toISOString().slice(0, 10);
    const wf = precomputed.results.get(dateStr);
    if (wf === undefined) return null;
    if (wf === null) return 'infeasible' as WaterfallStatus;
    return wf.overallStatus;
  }, [currentDate, precomputed]);

  // Stage segments: colored proportional blocks for the current waterfall
  const stageSegments = useMemo(() => {
    if (!currentWaterfall || !currentWaterfall.stages.length) return null;
    const stages = currentWaterfall.stages;
    const totalBizDays = stages.reduce((sum, s) => sum + s.calendarWindow.durationBusinessDays, 0);
    if (totalBizDays === 0) return null;
    return stages.map((s) => ({
      stage: s.stage,
      label: s.label,
      pct: (s.calendarWindow.durationBusinessDays / totalBizDays) * 100,
      color: getStageColor(s.stage),
      status: s.stageStatus,
    }));
  }, [currentWaterfall]);

  // Hatching mask for infeasible zones (only used when no stage segments)
  const hatchingMask = useMemo(() => {
    if (totalDays === 0 || precomputed.infeasibleDates.size === 0) return null;

    const segments: string[] = [];
    let prevInfeasible = precomputed.infeasibleDates.has(
      precomputed.sweepStartDate.toISOString().slice(0, 10),
    );
    let segStart = 0;

    for (let d = 1; d <= totalDays; d++) {
      const dateStr = new Date(sweepStartMs + d * DAY_MS).toISOString().slice(0, 10);
      const isInfeasible = precomputed.infeasibleDates.has(dateStr);

      if (isInfeasible !== prevInfeasible) {
        const pctStart = ((segStart / totalDays) * 100).toFixed(1);
        const pctEnd = ((d / totalDays) * 100).toFixed(1);
        const opacity = prevInfeasible ? '1' : '0';
        segments.push(`rgba(0,0,0,${opacity}) ${pctStart}% ${pctEnd}%`);
        segStart = d;
        prevInfeasible = isInfeasible;
      }
    }

    const pctStart = ((segStart / totalDays) * 100).toFixed(1);
    const opacity = prevInfeasible ? '1' : '0';
    segments.push(`rgba(0,0,0,${opacity}) ${pctStart}% 100%`);

    return `linear-gradient(to right, ${segments.join(', ')})`;
  }, [precomputed, totalDays, sweepStartMs]);

  // ETA marker position
  const etaPct = useMemo(() => {
    if (!etaDate) return null;
    const ms = toUTCDateOnly(etaDate).getTime();
    if (ms < sweepStartMs || ms > sweepEndMs) return null;
    const pct = ((ms - sweepStartMs) / (sweepEndMs - sweepStartMs)) * 100;
    return Math.max(0, Math.min(100, pct));
  }, [etaDate, sweepStartMs, sweepEndMs]);

  // Projected hire date (P50) position, when it falls on the track
  const projectedPct = useMemo(() => {
    if (!projectedDate) return null;
    const ms = toUTCDateOnly(projectedDate).getTime();
    if (ms < sweepStartMs || ms > sweepEndMs || sweepEndMs === sweepStartMs) return null;
    return ((ms - sweepStartMs) / (sweepEndMs - sweepStartMs)) * 100;
  }, [projectedDate, sweepStartMs, sweepEndMs]);
  const projectedLabelAlign = projectedPct === null
    ? null
    : projectedPct < ETA_LABEL_EDGE_PCT ? 'start' : projectedPct > 100 - ETA_LABEL_EDGE_PCT ? 'end' : 'center';

  // Delta days: positive = behind (ETA after target), negative = ahead
  const deltaDays = useMemo(() => {
    if (!etaDate || !currentDate) return null;
    return calendarDays(toUTCDateOnly(etaDate), toUTCDateOnly(currentDate));
  }, [etaDate, currentDate]);

  const isOnTrack = deltaDays !== null ? deltaDays <= 0 : null;

  // Month ticks: the first of each month inside the sweep, so the track reads
  // as a calendar and not as two words at its ends.
  const monthTicks = useMemo(() => {
    if (totalDays <= 0) return [];
    const ticks: Array<{ key: string; pct: number; label: string }> = [];
    const start = new Date(sweepStartMs);
    let cursor = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
    while (cursor <= sweepEndMs) {
      const d = new Date(cursor);
      ticks.push({
        key: d.toISOString().slice(0, 7),
        pct: ((cursor - sweepStartMs) / (sweepEndMs - sweepStartMs)) * 100,
        label: d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }),
      });
      cursor = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    }
    return ticks;
  }, [sweepStartMs, sweepEndMs, totalDays]);

  // With no target the marker is the page's one date on the track: name it
  // there, clear of the track's ends.
  const etaLabelAlign = etaPct === null
    ? null
    : etaPct < ETA_LABEL_EDGE_PCT ? 'start' : etaPct > 100 - ETA_LABEL_EDGE_PCT ? 'end' : 'center';

  // With no target there is nothing to grade the projection against, so the
  // marker carries no verdict colour.
  const markerTone = deltaDays === null ? 'neutral' : isOnTrack ? 'on-track' : 'at-risk';

  // "Exploring" state: slider is away from committed target
  const isExploring = useMemo(() => {
    if (!committedDate || !currentDate) return false;
    const committedStr = toUTCDateOnly(committedDate).toISOString().slice(0, 10);
    const currentStr = toUTCDateOnly(currentDate).toISOString().slice(0, 10);
    return committedStr !== currentStr;
  }, [committedDate, currentDate]);

  // The axis width, for the pixel clearance above. Null until measured (and
  // in a test DOM with no layout), when the percentage rule alone applies.
  const axisRef = useRef<HTMLDivElement>(null);
  const [axisWidth, setAxisWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const axis = axisRef.current;
    if (!axis) return undefined;
    const measure = () => {
      const width = axis.getBoundingClientRect().width;
      setAxisWidth(width > 0 ? width : null);
    };
    measure();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    ro?.observe(axis);
    return () => ro?.disconnect();
  }, []);
  const tickLabelFits = (pct: number) =>
    pct > AXIS_EDGE_PCT && pct < 100 - AXIS_EDGE_PCT &&
    (axisWidth === null || ((pct / 100) * axisWidth >= AXIS_EDGE_PX && ((100 - pct) / 100) * axisWidth >= AXIS_EDGE_PX));

  const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const dayIndex = parseInt(e.target.value, 10);
    const newDate = new Date(sweepStartMs + dayIndex * DAY_MS);
    onChange(newDate);
  }, [sweepStartMs, onChange]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Home') {
      e.preventDefault();
      onChange(new Date(sweepStartMs));
    } else if (e.key === 'End') {
      e.preventDefault();
      onChange(new Date(sweepStartMs + totalDays * DAY_MS));
    } else if (e.shiftKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const delta = e.key === 'ArrowRight' ? 7 : -7;
      const newIndex = Math.max(0, Math.min(totalDays, currentDayIndex + delta));
      const newDate = new Date(sweepStartMs + newIndex * DAY_MS);
      onChange(newDate);
    }
  }, [currentDayIndex, totalDays, sweepStartMs, onChange]);

  return (
    <div className="space-y-2">
      {/* Section header */}
      <TinyLabel>Target date</TinyLabel>

      {/* Thick pill track — matches landing page design.
          On a phone the track is 44px tall and inset 16px on each side: the
          drag target is thumb-sized, and a drag started at the left edge does
          not race Safari's back-swipe. */}
      <div className="px-4 md:px-0">
      {/* A passed target, named at the track's start where its thumb would otherwise pass for "Today" */}
      {targetPassed && currentDate && (
        <div className={`relative h-5 mb-1 ${RAIL_INSET}`} data-testid="target-passed-label">
          <span
            className="absolute left-0 top-0 whitespace-nowrap text-xs font-medium text-foreground"
            title={`Target start date ${formatUTCDate(currentDate)} has passed; the track starts today`}
          >
            Target · {shortDate(currentDate)} (passed)
            <span className="sr-only">. Target start date {formatUTCDate(currentDate)} has passed</span>
          </span>
        </div>
      )}
      {/* The projection's name, above its marker, when there is no target to grade it against */}
      {!currentDate && etaDate && etaPct !== null && (
        <div className={`relative h-5 mb-1 ${RAIL_INSET}`} data-testid="eta-marker-label">
          <span
            className="absolute top-0 whitespace-nowrap text-xs font-medium text-foreground"
            style={{
              left: `${etaPct}%`,
              transform: etaLabelAlign === 'start' ? 'none' : etaLabelAlign === 'end' ? 'translateX(-100%)' : 'translateX(-50%)',
            }}
            title={`${etaName.long}: ${formatUTCDate(etaDate)}`}
          >
            {etaName.short} · {shortDate(etaDate)}
            <span className="sr-only">. {etaName.long}: {formatUTCDate(etaDate)}</span>
          </span>
        </div>
      )}
      <div className="relative h-11 md:h-8 rounded-full overflow-hidden has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/50">
        {/* 1. Stage-colored segments (when feasible) or muted background (when infeasible) */}
        {stageSegments ? (
          <div
            data-testid="stage-segments"
            className="absolute inset-0 flex"
          >
            {stageSegments.map((seg) => (
              <div
                key={seg.stage}
                data-testid={`stage-${seg.stage.toLowerCase()}`}
                className="h-full relative"
                style={{
                  width: `${seg.pct}%`,
                  backgroundColor: `${seg.color}33`, // ~20% opacity
                }}
                title={`${seg.label}: ${seg.pct.toFixed(0)}%`}
              >
                {/* Stage separator — thin vertical line between segments */}
                <div
                  className="absolute right-0 top-0 bottom-0 w-px"
                  style={{ backgroundColor: 'hsl(var(--border) / 0.5)' }}
                />
                {/* Stage status tint: tight = warning, breaks = red */}
                {seg.status === 'breaks' && (
                  <div
                    className="absolute inset-0"
                    style={{
                      background: 'repeating-linear-gradient(45deg, transparent, transparent 3px, hsl(var(--destructive) / 0.12) 3px, hsl(var(--destructive) / 0.12) 6px)',
                    }}
                  />
                )}
              </div>
            ))}
          </div>
        ) : (
          <div
            className="absolute inset-y-0 left-0 right-0"
            style={{ backgroundColor: 'hsl(var(--muted-foreground) / 0.08)' }}
          />
        )}

        {/* Dated layers sit on the rail, inset from the pill's rounded ends. */}
        <div className={`absolute inset-y-0 ${RAIL_INSET_POS} pointer-events-none`}>
        {/* 2. Hatching overlay — infeasible zones.
            Only when a target is being graded. With no target nothing is
            infeasible yet, and a fully hatched track read as a verdict the
            plan never made. */}
        {hatchingMask && currentDate && (
          <div
            data-testid="infeasible-hatching"
            className="absolute inset-y-0 left-0 right-0 pointer-events-none"
            style={{
              background: 'repeating-linear-gradient(45deg, transparent, transparent 4px, hsl(var(--destructive) / 0.15) 4px, hsl(var(--destructive) / 0.15) 8px)',
              WebkitMaskImage: hatchingMask,
              maskImage: hatchingMask,
            }}
          />
        )}

        {/* 3. Verdict zones — full track height */}
        {etaPct !== null && deltaDays !== null && deltaDays < 0 && (
          <div
            data-testid="verdict-zone-on-track"
            className="absolute inset-y-0 pointer-events-none"
            style={{
              left: `${etaPct}%`,
              width: `${currentPct - etaPct}%`,
              backgroundColor: 'hsl(var(--success) / 0.2)',
            }}
          />
        )}
        {etaPct !== null && deltaDays !== null && deltaDays > 0 && (
          <div
            data-testid="verdict-zone-at-risk"
            className="absolute inset-y-0 pointer-events-none"
            style={{
              left: `${currentPct}%`,
              width: `${etaPct - currentPct}%`,
              background: 'repeating-linear-gradient(45deg, hsl(var(--destructive) / 0.15) 0px, hsl(var(--destructive) / 0.15) 4px, transparent 4px, transparent 8px)',
            }}
          />
        )}

        </div>

        {/* 4. Track border overlay */}
        <div className="absolute inset-0 rounded-full border border-border/50" />

        <div className={`absolute inset-y-0 ${RAIL_INSET_POS}`} data-testid="slider-rail">
        {/* 5. ETA marker line — colored, full track height */}
        {etaPct !== null && (
          <div
            data-testid={`eta-marker-${markerTone}`}
            className="absolute top-0 bottom-0 w-0.5 pointer-events-none z-[5]"
            style={{
              left: `${etaPct}%`,
              backgroundColor: markerTone === 'neutral'
                ? 'hsl(var(--info))'
                : markerTone === 'on-track'
                  ? 'hsl(var(--success))'
                  : 'hsl(var(--destructive))',
            }}
          />
        )}

        {/* 6. Interactive range input — thumb IS the target marker (white line via CSS) */}
        <input
          type="range"
          min={0}
          max={totalDays}
          value={currentDayIndex}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          // `target-date-range` (index.css) draws the thumb as the target
          // marker. With no target (`data-unset`) a mouse sees it only on
          // hover or focus, since parked at "today" it read as a stray mark;
          // a finger never hovers, so on a touch screen it always shows.
          // The pill draws the focus ring (has-[:focus-visible]); the global
          // focus outline on the inset input showed as two bars at the rail ends.
          className="target-date-range absolute inset-0 w-full h-full z-10 appearance-none bg-transparent cursor-pointer outline-none focus-visible:outline-none"
          data-unset={currentDate && !targetPassed ? undefined : ''}
          style={{ WebkitAppearance: 'none' }}
          aria-label={
            `Target start date. Current: ${currentDate ? formatUTCDate(currentDate) : 'none'}` +
            (committedDate ? `. Target: ${formatUTCDate(committedDate)}${committedSource ? `, ${committedSource}` : ''}` : '') +
            (etaDate ? `. ${etaName.long}: ${formatUTCDate(etaDate)}` : '')
          }
          aria-valuetext={
            currentDate
              ? targetPassed
                ? `${formatUTCDate(currentDate)}, target has passed; the track starts today`
                : `${formatUTCDate(currentDate)}, ${currentStatus ? STATUS_LABELS[currentStatus] : 'computing'}`
              : 'No date selected'
          }
        />
        </div>
      </div>

      {/* Axis: today, the first of each month, six months out. On the rail's
          inset, so a tick sits under the date the handle picks there. */}
      <div ref={axisRef} className={`relative h-5 mt-1 text-xs text-muted-foreground ${RAIL_INSET}`} data-testid="slider-axis">
        {monthTicks.map(t => (
          <span key={t.key} aria-hidden="true">
            <span className="absolute top-0 h-1.5 w-px bg-border" style={{ left: `${t.pct}%` }} />
            {tickLabelFits(t.pct) && (
              <span className="absolute top-1.5 -translate-x-1/2 whitespace-nowrap" style={{ left: `${t.pct}%` }}>
                {t.label}
              </span>
            )}
          </span>
        ))}
        <span className="absolute left-0 top-1.5">Today</span>
        <span className="absolute right-0 top-1.5">+6mo</span>
        {projectedPct !== null && (
          <span aria-hidden="true" className="absolute top-0 h-full w-px bg-muted-foreground/60" style={{ left: `${projectedPct}%` }} />
        )}
      </div>
      {/* The projected hire date (P50), named under its tick. A label only:
          the thumb stays the target's alone. */}
      {projectedDate && projectedPct !== null && (
        <div className={`relative h-5 ${RAIL_INSET}`} data-testid="projected-tick">
          <span
            className="absolute top-0.5 whitespace-nowrap text-xs text-muted-foreground"
            style={{
              left: `${projectedPct}%`,
              transform: projectedLabelAlign === 'start' ? 'none' : projectedLabelAlign === 'end' ? 'translateX(-100%)' : 'translateX(-50%)',
            }}
            title={`Projected hire date: ${formatUTCDate(projectedDate)}`}
          >
            Projected · {shortDate(projectedDate)}
            <span className="sr-only">. Projected hire date: {formatUTCDate(projectedDate)}</span>
          </span>
        </div>
      )}
      </div>

      {/* Stage legend (when stages visible) */}
      {stageSegments && (
        <div className="flex flex-wrap gap-x-3 gap-y-1" data-testid="stage-legend">
          {stageSegments.map((seg) => (
            <span key={seg.stage} className="flex items-center gap-1 text-xs text-muted-foreground">
              <span
                className="inline-block w-2 h-2 rounded-sm"
                style={{ backgroundColor: seg.color }}
              />
              {seg.label}
            </span>
          ))}
        </div>
      )}

      {/* The reading: the target against the ETA, or one line saying there
          is no target. The forward plan above already offers to set one. */}
      {currentDate ? (
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className="text-sm text-foreground font-medium">
            Target: {formatUTCDate(currentDate)}{targetPassed ? ' (passed)' : ''}
            {committedSource && committedDate && !isExploring ? ` \u00b7 ${committedSource}` : ''}
          </span>
          {etaDate && deltaDays !== null && (
            <span className={`text-sm font-medium ${isOnTrack ? 'text-success' : 'text-destructive'}`}>
              {etaName.short}: {formatUTCDate(etaDate)} ({deltaDays > 0 ? '+' : ''}{deltaDays}d)
            </span>
          )}
        </div>
      ) : (
        // How to try a date on the track is in the page's help.
        <p className="text-sm text-muted-foreground">
          <span>No target set</span>
        </p>
      )}

      {/* Status badge + exploring indicator */}
      <div className="flex items-center gap-2 flex-wrap">
        {currentStatus && (
          <Badge tone={STATUS_TONES[currentStatus]}>
            {STATUS_LABELS[currentStatus]}
          </Badge>
        )}
        {isExploring && (
          <Badge tone="info">Exploring</Badge>
        )}
      </div>
    </div>
  );
}
