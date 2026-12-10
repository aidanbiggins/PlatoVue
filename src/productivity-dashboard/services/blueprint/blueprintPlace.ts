/**
 * blueprintPlace — where a measured Blueprint plan lands for a number of
 * hires, a start date and a confidence. Pure arithmetic over a role's
 * measurements; no benchmarks, no hire index. buildBlueprint (the page and
 * the connector) and Ask PlatoVue's `blueprint` section both place plans
 * here, so they cannot disagree.
 *
 * Kept apart from blueprintPlan so Ask's intent handlers can use it without
 * loading the forecasting engine.
 */

import { CanonicalStage } from '../../types/entities';
import type { CohortTier } from '../../types/forecastingTypes';
import { BLUEPRINT_STEPS, type BlueprintStep } from './hireIndex';
import { calendarDays } from '../../../shared/calendarDays';

export const DAY_MS = 86_400_000;

/** The confidence a date is read at: P75 is the Plan rule. */
export type BlueprintConfidence = 50 | 75 | 90;

/** A funnel stage's pass rate is the share who go on from it. APPLIED is applications → screen. */
export type FunnelKey = 'APPLIED' | BlueprintStep;
export const FUNNEL_KEYS: FunnelKey[] = ['APPLIED', CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER];

export const STEP_LABEL: Record<FunnelKey | 'HIRED', string> = {
  APPLIED: 'Applications',
  [CanonicalStage.SCREEN]: 'Recruiter screens',
  [CanonicalStage.HM_SCREEN]: 'Hiring manager interviews',
  [CanonicalStage.ONSITE]: 'Final interviews',
  [CanonicalStage.OFFER]: 'Offers',
  HIRED: 'Hired',
};

export interface BlueprintTiming {
  p25: number; p50: number; p75: number; p90: number | null;
  /** The days at the chosen confidence, after any stage-length edits. */
  days: number;
  /** Days the edits add (negative: remove). */
  editDelta: number;
  /** The cohort's fill days, sorted, for the distribution. */
  fillDays: number[];
  date: Date;
}

export interface BlueprintTargetBlock {
  date: Date;
  daysAvailable: number;
  /** Share of past hires in the cohort that filled within the days available (edits applied); null with no hire on record. */
  likelihood: number | null;
  /** Latest kickoff that still meets the date at the chosen confidence. */
  latestKickoff: Date;
  /** Days past that kickoff already (0 when there is still time). */
  daysLate: number;
  meets: boolean;
}

/** A measured figure: its value, the sample it came from, and whether a what-if replaced it. */
export interface Measured {
  /** What the plan uses: the edit when there is one, else the measurement. */
  value: number;
  /** The measurement itself; null when only an edit exists. */
  measured: number | null;
  edited: boolean;
  n: number;
  /** The cohort the measurement came from (a wider one when this cohort had none). */
  from: string;
  borrowed: boolean;
  /** The rows behind the measurement. */
  ids: string[];
}

export interface BlueprintMilestone {
  step: BlueprintStep | 'HIRED';
  label: string;
  /** Days from kickoff; null when a gap on the way back is not measured. */
  day: number | null;
  date: Date | null;
  /** True when the measured gaps run back past kickoff, so this step sits at day 0. */
  atKickoff: boolean;
  /** Days from this step to the next (to the hire for Offers). */
  gap: Measured | null;
}

export interface BlueprintFunnelRow {
  key: FunnelKey;
  label: string;
  /** Entries this stage needs; null when a rate on the way up is not measured or is 0. */
  mustEnter: number | null;
  /** The share that goes on to the next step. */
  rate: Measured | null;
  /** Entries must be in by this date: the date the hire typically reaches this step. */
  completeBy: Date | null;
  perWeek: number | null;
}

export interface BlueprintSourceRow {
  source: string;
  pastHires: number;
  share: number;
  /** Hires per candidate from this source in the cohort; null below the source sample floor. */
  hireRate: number | null;
  candidates: number;
  expectedHires: number;
  /** Candidates this source must supply for its share; null without a rate. */
  candidatesNeeded: number | null;
  hireIds: string[];
}

export const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);
export const weeksBetween = (from: Date, to: Date) => (to.getTime() - from.getTime()) / (7 * DAY_MS);

/** A source's measured record in the cohort, before any hires wanted are laid over it. */
export interface MeasuredSource {
  source: string;
  pastHires: number;
  share: number;
  /** Hires per candidate from this source; null below the source sample floor. */
  hireRate: number | null;
  candidates: number;
  hireIds: string[];
}

/**
 * Everything a plan is placed from: measured once per role, the same for any
 * number of hires and any start date. Ask PlatoVue's `blueprint` section
 * carries this (ids dropped), so its answers go through `placePlan` exactly
 * as the page does.
 */
export interface BlueprintMeasured {
  cohort: { tier: CohortTier; description: string; hires: number; borrowedFrom: Record<string, string> };
  p25: number;
  p50: number;
  p75: number;
  p90: number | null;
  /** The cohort's fill days, sorted. */
  fillDays: number[];
  /** Days the stage-length edits add (negative: remove). */
  editDelta: number;
  gaps: Record<BlueprintStep, Measured | null>;
  rates: Record<FunnelKey, Measured | null>;
  sources: MeasuredSource[];
}

export interface BlueprintPlacement {
  hires: number;
  kickoff: Date;
  target: Date | null;
  confidence: BlueprintConfidence;
}

export interface PlacedPlan {
  timing: BlueprintTiming;
  target: BlueprintTargetBlock | null;
  planEnd: Date;
  milestones: BlueprintMilestone[];
  funnel: BlueprintFunnelRow[];
  sources: BlueprintSourceRow[];
}

/** The date a funnel step's milestone falls on. APPLIED shares the recruiter screen's. */
export function milestoneDate(milestones: BlueprintMilestone[], step: FunnelKey): Date | null {
  return milestones.find(m => m.step === (step === 'APPLIED' ? CanonicalStage.SCREEN : step))?.date ?? null;
}

/**
 * Lay the measured plan over a number of hires, a kickoff, a start date and a
 * confidence: the timing at that confidence, the share of past hires that met
 * the date, the milestones back from the plan's end, the entries each funnel
 * step needs, and what each source must supply. The one place these are
 * worked out; buildBlueprint and Ask PlatoVue both call it.
 */
export function placePlan(m: BlueprintMeasured, at: BlueprintPlacement): PlacedPlan {
  const { kickoff, target, confidence } = at;
  const hires = Math.max(1, Math.floor(at.hires));
  const { fillDays, editDelta, gaps, rates } = m;

  // ── Timing at the chosen confidence.
  const atConfidence = confidence === 50 ? m.p50 : confidence === 75 ? m.p75 : (m.p90 ?? m.p75);
  const days = Math.max(0, atConfidence + editDelta);
  const likelyDate = addDays(kickoff, days);

  let targetBlock: BlueprintTargetBlock | null = null;
  if (target) {
    const daysAvailable = calendarDays(target, kickoff);
    const within = fillDays.filter(d => d + editDelta <= daysAvailable).length;
    targetBlock = {
      date: target,
      daysAvailable,
      likelihood: fillDays.length > 0 ? within / fillDays.length : null,
      latestKickoff: addDays(target, -days),
      daysLate: Math.max(0, days - daysAvailable),
      meets: days <= daysAvailable,
    };
  }
  // A start date that holds is planned back from; one out of reach is not:
  // packing the steps into too few days would ask for an impossible pace.
  // The plan then runs to the date it lands, and the start date stays marked.
  const planEnd = target && targetBlock?.meets ? target : likelyDate;
  const planEndDay = calendarDays(planEnd, kickoff);

  // ── Milestones, back from the plan's end.
  const milestones: BlueprintMilestone[] = [{ step: 'HIRED', label: STEP_LABEL.HIRED, day: planEndDay, date: planEnd, atKickoff: false, gap: null }];
  let cursor: number | null = planEndDay;
  for (let i = BLUEPRINT_STEPS.length - 1; i >= 0; i--) {
    const step = BLUEPRINT_STEPS[i];
    const gap = gaps[step];
    cursor = cursor === null || gap === null ? null : cursor - gap.value;
    const atKickoff = cursor !== null && cursor < 0;
    const day = cursor === null ? null : Math.max(0, cursor);
    milestones.unshift({ step, label: STEP_LABEL[step], day, date: day === null ? null : addDays(kickoff, day), atKickoff, gap });
  }

  // ── Funnel, from the hires up.
  const funnel: BlueprintFunnelRow[] = [];
  let needed: number | null = hires;
  for (let i = FUNNEL_KEYS.length - 1; i >= 0; i--) {
    const key = FUNNEL_KEYS[i];
    const rate = rates[key];
    needed = needed === null || rate === null || rate.value <= 0 ? null : Math.ceil(needed / rate.value);
    const completeBy = milestoneDate(milestones, key);
    const weeks = completeBy ? weeksBetween(kickoff, completeBy) : null;
    funnel.unshift({
      key, label: STEP_LABEL[key], mustEnter: needed, rate, completeBy,
      perWeek: needed === null || weeks === null ? null : Math.ceil(needed / Math.max(1, weeks)),
    });
  }

  // ── What each source must supply.
  const sources: BlueprintSourceRow[] = m.sources.map(s => {
    const expectedHires = hires * s.share;
    return {
      source: s.source, pastHires: s.pastHires, share: s.share, hireRate: s.hireRate, candidates: s.candidates, expectedHires,
      candidatesNeeded: s.hireRate === null ? null : Math.ceil(expectedHires / s.hireRate),
      hireIds: s.hireIds,
    };
  });

  return {
    timing: { p25: m.p25, p50: m.p50, p75: m.p75, p90: m.p90, days, editDelta, fillDays, date: likelyDate },
    target: targetBlock,
    planEnd,
    milestones,
    funnel,
    sources,
  };
}
