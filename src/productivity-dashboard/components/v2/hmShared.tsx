// HM Tab shared UI primitives
// Used by HMFrictionTabV2, HMOverviewV2, HMScorecardV2, HMActionQueueV2

import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge, ViewSwitch, type ControlTone } from '../common/controls';
import { useFoldedView, type FoldedViewContextValue } from './FoldedViews';
import { STAGE_TIME_LIMIT_HOURS } from '../../services/complexityScoring';
import type { HiringManagerFriction, HMWeightDefaultReason } from '../../types/metrics';

// Re-export canonical KPICardV2 for backward compatibility
export { KPICardV2, type KPIAccent } from './KPICardV2';

// ===== The page's one view picker on a phone =====

/** The Hiring managers page's three sub-views (`?tab=`). */
export type HMSubView = 'overview' | 'scorecard' | 'actions';

const HM_SUB_VIEWS: Array<{ value: HMSubView; label: string }> = [
  { value: 'overview', label: 'Overview' },
  { value: 'scorecard', label: 'Req scorecard' },
  { value: 'actions', label: 'Pending actions' },
];

const isSubView = (value: string | null): value is HMSubView => HM_SUB_VIEWS.some(v => v.value === value);

interface HMViewPickerProps {
  /** The sub-view on screen; left out where none is (HM friction, a loading page). */
  subView?: HMSubView;
  /** Each sub-view's count, where the view on screen has counted it. */
  counts?: Partial<Record<HMSubView, number>>;
  /** Switches the sub-view in place; left out where no sub-view is mounted. */
  onSubView?: (next: HMSubView) => void;
}

/**
 * On a phone, one picker under the header row for every view of the Hiring
 * managers page: its three sub-views and the views folded into it (HM
 * friction). Nothing from 768px up, where the fold's switch and the sub-view
 * switch stay as they were (FoldedViews `phonePicker`).
 */
export function HMViewPicker(props: HMViewPickerProps) {
  const folded = useFoldedView();
  return folded ? <HMViewPickerSwitch folded={folded} {...props} /> : null;
}

function HMViewPickerSwitch({ folded, subView, counts, onSubView }: HMViewPickerProps & { folded: FoldedViewContextValue }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const pageView = folded.views[0].value;
  const onPage = folded.view === pageView;
  const tabParam = searchParams.get('tab');
  const value = onPage ? subView ?? (isSubView(tabParam) ? tabParam : 'overview') : folded.view;
  const options = [
    ...HM_SUB_VIEWS.map(v => {
      const n = counts?.[v.value];
      return { value: v.value as string, label: n === undefined ? v.label : `${v.label} · ${n.toLocaleString()}` };
    }),
    ...folded.views.slice(1),
  ];

  const choose = (next: string) => {
    if (next === value) return;
    if (!isSubView(next)) {
      folded.setView(next);
      return;
    }
    if (onPage && onSubView) {
      onSubView(next);
      return;
    }
    // One write for both: the fold back to the page and the sub-view it
    // opens on (the page reads ?tab= when it mounts). A fold opened with no
    // ?view= is named back to the page, since removing nothing moves nothing.
    setSearchParams(prev => {
      const params = new URLSearchParams(prev);
      if (!onPage) {
        if (params.has('view')) params.delete('view'); else params.set('view', pageView);
      }
      params.set('tab', next);
      return params;
    }, { replace: true });
  };

  return <ViewSwitch ariaLabel={folded.ariaLabel} label="View" phoneAs="select" options={options} value={value} onChange={choose} />;
}

export type BadgeV2Variant = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

/** The HM tabs' variant names, mapped onto the controls kit's status tones. */
const VARIANT_TONE: Record<BadgeV2Variant, ControlTone> = {
  neutral: 'neutral',
  success: 'success',
  warning: 'warning',
  danger: 'destructive',
  info: 'info',
};

/**
 * Status badge. A thin alias over the kit `Badge` so the HM tabs and the
 * bottleneck panels render the same shape, radius and tone for one concept.
 */
export function BadgeV2({
  children,
  variant = 'neutral'
}: {
  children: React.ReactNode;
  variant?: BadgeV2Variant;
}) {
  return <Badge tone={VARIANT_TONE[variant]}>{children}</Badge>;
}

/**
 * HM weight bands. One table drives both the legend printed on the HM Friction
 * tab and the badge beside every weight, so a manager at 0.92x can never be
 * coloured against the legend directly above them.
 *
 * Visual mapping only — `hmWeight` itself, and the "fast HM" cut at 0.9 used
 * by the KPI, are computed upstream and unchanged.
 */
export const HM_WEIGHT_BANDS: {
  variant: BadgeV2Variant;
  label: string;
  description: string;
  /** Inclusive lower bound; the first band whose bound the weight clears wins. */
  min: number;
}[] = [
  { variant: 'danger', label: '1.2x and above', description: 'Very slow — increases complexity', min: 1.2 },
  { variant: 'warning', label: '1.05 - 1.2x', description: 'Slow', min: 1.05 },
  { variant: 'neutral', label: '0.95 - 1.05x', description: 'Average', min: 0.95 },
  { variant: 'success', label: 'Under 0.95x', description: 'Fast — reduces complexity', min: -Infinity },
];

/** The badge variant for an HM weight, per HM_WEIGHT_BANDS. */
export function hmWeightVariant(weight: number): BadgeV2Variant {
  return (HM_WEIGHT_BANDS.find(b => weight >= b.min) ?? HM_WEIGHT_BANDS[HM_WEIGHT_BANDS.length - 1]).variant;
}

/**
 * One band's mark, as the legend and every weight cell draw it: a tinted
 * badge for a band that says something (fast, slow, very slow), plain
 * figures for the average band. A chip on every 1.00x row made the few that
 * matter hard to find.
 */
export function HMWeightMark({ variant, children }: { variant: BadgeV2Variant; children: React.ReactNode }) {
  return variant === 'neutral'
    ? <span className="tabular-nums text-foreground">{children}</span>
    : <BadgeV2 variant={variant}>{children}</BadgeV2>;
}

/**
 * Why a weight is the default 1.00x, in words, keyed by the reason
 * complexityScoring records on the row (`hmWeightDefaultReason`). Wording
 * only: whether a weight defaulted is decided there, never here.
 */
const HM_WEIGHT_DEFAULT_NOTES: Record<HMWeightDefaultReason, (minLoops: number) => string> = {
  few_loops: minLoops => `fewer than ${minLoops} candidates interviewed`,
  no_decision_wait: () => 'no measured decision wait',
  zero_median: () => 'a median decision wait of zero across hiring managers, so nothing to compare against',
};

/** One reason a weight defaulted, in words (the same wording as the legend). */
export function hmWeightDefaultNote(reason: HMWeightDefaultReason, minLoops: number): string {
  return HM_WEIGHT_DEFAULT_NOTES[reason](minLoops);
}

/** Every reason a weight can default, in words, for the legend. */
export function hmWeightDefaultNotes(minLoops: number): string[] {
  return Object.values(HM_WEIGHT_DEFAULT_NOTES).map(note => note(minLoops));
}

/**
 * An HM weight in a table cell. A default weight (`defaultReason` set) reads
 * grey with a visible "default" after it, so it never passes for a reading on
 * colour alone; the reason is in a tooltip and read to screen readers.
 *
 * A measured weight read from fewer decisions than `minSample` reads grey too,
 * with the count after it: the same rule the page's latency cells use for
 * "not enough to call a pattern". The weight itself is unchanged — whether
 * such a weight should count is the owner's call, not this cell's.
 */
export function HMWeightValue({ weight, defaultReason, minLoops, decisions, minSample, stacked = false }: {
  weight: number;
  defaultReason: HMWeightDefaultReason | null;
  /** The configured minimum interviewed (`thresholds.minLoopsForHMWeight`), for the reason's wording. */
  minLoops: number;
  /** Resolved decisions the weight was read from (`decisionSampleSize`). */
  decisions?: number;
  /** The page's minimum sample for calling a pattern. */
  minSample?: number;
  /** From md up, the detail ("default", "1 decision") on a second muted line instead of after the weight; phone cards keep one line. */
  stacked?: boolean;
}) {
  const text = `${weight.toFixed(2)}x`;
  const detail = (d: string) => stacked
    ? <span aria-hidden="true" className="md:block md:text-xs"><span className="md:hidden"> · </span>{d}</span>
    : <span aria-hidden="true"> · {d}</span>;
  const wrap = stacked ? 'tabular-nums whitespace-nowrap md:whitespace-normal text-muted-foreground' : 'tabular-nums whitespace-nowrap text-muted-foreground';
  if (defaultReason) {
    const why = `Default weight: ${HM_WEIGHT_DEFAULT_NOTES[defaultReason](minLoops)}`;
    return (
      <span className={wrap} title={why}>
        {stacked ? <span className="whitespace-nowrap text-muted-foreground md:block">{text}</span> : text}{detail('default')}<span className="sr-only"> ({why})</span>
      </span>
    );
  }
  if (decisions !== undefined && minSample !== undefined && decisions < minSample) {
    const count = `${decisions} ${decisions === 1 ? 'decision' : 'decisions'}`;
    const why = `Based on ${count}; fewer than ${minSample} is not enough to call a pattern`;
    return (
      <span className={wrap} title={why}>
        {stacked ? <span className="whitespace-nowrap text-muted-foreground md:block">{text}</span> : text}{detail(count)}<span className="sr-only"> ({why})</span>
      </span>
    );
  }
  return <HMWeightMark variant={hmWeightVariant(weight)}>{text}</HMWeightMark>;
}

// ===== Why a time tax is missing =====

const STAGE_LIMIT_DAYS = STAGE_TIME_LIMIT_HOURS / 24;

// HMStageMoveCounts counts only moves out of the stages the cycle times: lead
// or applied, screen, HM screen, onsite and final, every stage before offer,
// each entered and left in the window. A move out of an offer (offer to
// hired) or a closed stage is not counted, so no reason below says "no stage
// moves" or "every stage move": each names the stages it counted.

/** Why a time tax is "—", as one kind per hiring manager, for counting across a page. */
export type TimeTaxGapKind =
  /** Computed before stage moves were counted: the reason cannot be told. */
  | 'no_stage_time'
  /** No candidate entered and then left a stage before offer in the window. */
  | 'no_stage_moves'
  /** Moves out of stages before offer exist, but none fell in the timed range (an hour to 30 days). */
  | 'untimed_stage_moves'
  /** A cycle was measured, but the feedback or decision wait was not. */
  | 'wait_unmeasured';

export function timeTaxGapKind(f: Pick<HiringManagerFriction, 'composition' | 'stageMoves'>): TimeTaxGapKind | null {
  if (f.composition.timeTaxPercent !== null) return null;
  if (f.composition.activeTimeHours === null) {
    if (!f.stageMoves) return 'no_stage_time';
    return f.stageMoves.overLimit + f.stageMoves.underHour === 0 ? 'no_stage_moves' : 'untimed_stage_moves';
  }
  return 'wait_unmeasured';
}

/**
 * Why an HM has no measured stage time, in words; null when it was measured.
 * It used to say "no stage timestamps" whenever the cycle was missing, even
 * when every move had its dates and was only left untimed by the 30-day limit.
 */
export function cycleGapNote(f: Pick<HiringManagerFriction, 'composition' | 'stageMoves'>): string | null {
  if (f.composition.activeTimeHours !== null) return null;
  const moves = f.stageMoves;
  if (!moves) return 'no stage time was measured';
  const untimed = moves.overLimit + moves.underHour;
  if (untimed === 0) return 'no candidate entered and then left a stage before offer (lead through final) in the window';
  const subject = untimed === 1 ? 'the only move out of a stage before offer' : `all ${untimed} moves out of stages before offer`;
  if (moves.underHour === 0) {
    return `${subject} came after ${STAGE_LIMIT_DAYS} days or more in the stage, and a stage that long is not timed`;
  }
  if (moves.overLimit === 0) {
    return `${subject} came within an hour of entering the stage, too soon to time`;
  }
  return `none of the ${untimed} moves out of stages before offer took between an hour and ${STAGE_LIMIT_DAYS} days, the range a stage is timed in`;
}

/** Every missing input behind a "—" time tax, in words; empty when the tax was measured. */
export function timeTaxGaps(f: Pick<HiringManagerFriction, 'composition' | 'stageMoves' | 'feedbackLatencyMedian' | 'decisionLatencyMedian'>): string[] {
  if (f.composition.timeTaxPercent !== null) return [];
  const gaps: string[] = [];
  const cycle = cycleGapNote(f);
  if (cycle) gaps.push(cycle);
  if (f.feedbackLatencyMedian === null) gaps.push('no measured feedback wait');
  if (f.decisionLatencyMedian === null) gaps.push('no measured decision wait');
  return gaps;
}

/**
 * The KPI subtitle when no hiring manager in scope has a time tax: the one
 * reason that holds for all of them.
 */
export function timeTaxGapSummary(friction: Pick<HiringManagerFriction, 'composition' | 'stageMoves'>[]): string {
  if (friction.some(f => f.composition.activeTimeHours !== null)) {
    return 'no manager has a timed cycle and both waits';
  }
  if (friction.some(f => !f.stageMoves)) return 'no stage time measured to build the cycle';
  const overLimit = friction.reduce((sum, f) => sum + (f.stageMoves?.overLimit ?? 0), 0);
  const underHour = friction.reduce((sum, f) => sum + (f.stageMoves?.underHour ?? 0), 0);
  if (overLimit + underHour === 0) return 'no candidate entered and left a stage before offer';
  if (underHour === 0) return `every move out of a stage before offer ran past the ${STAGE_LIMIT_DAYS}-day stage limit`;
  return `no move out of a stage before offer took between an hour and ${STAGE_LIMIT_DAYS} days`;
}
