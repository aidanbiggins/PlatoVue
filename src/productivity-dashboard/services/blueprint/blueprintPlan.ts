/**
 * blueprintPlan — the Hiring Blueprint for a role that does not exist yet:
 * when it lands, what each step needs, where the hires come from, and what
 * the plan rests on. Pure; the page passes in the benchmarks pass (with its
 * hire index) and gets back everything it draws.
 *
 * Owner decisions D1–D11, docs/blueprint-plan-2026-10-21.md:
 * - Time to fill is predictTimeToFill's, so Blueprint, Scenarios and On-track
 *   say the same number for the same role.
 * - Milestones come from past hires' own paths. Each gap between two steps is
 *   measured on the hires that took both, in order, and the steps are placed
 *   back from the plan's end, so they are in order by construction and end
 *   on the headline number.
 * - Nothing is made up: a value a cohort did not measure comes from the next
 *   wider cohort and says so, or is null.
 * - What-if edits are applied to copies, carried beside the measured value,
 *   and never written back.
 */

import { CanonicalStage } from '../../types/entities';
import type { DashboardConfig } from '../../types/config';
import type { HiringManagerFriction } from '../../types/metrics';
import type { CohortTier, ForecastingBenchmarks, RoleProfile } from '../../types/forecastingTypes';
import { getCohortBenchmark, predictTimeToFill, median, percentile, currentCohortLadder, rungApplies, describeRung, inCohortRung, type CohortBenchmarkWithStageSamples } from '../forecastingService';
import { MIN_SOURCE_RATE_SAMPLE } from '../metricsEngine';
import { BLUEPRINT_STEPS, type BlueprintStep, type HireRecord } from './hireIndex';
import {
  FUNNEL_KEYS, weeksBetween, milestoneDate, placePlan,
  type BlueprintConfidence, type BlueprintFunnelRow, type BlueprintMilestone, type BlueprintSourceRow, type BlueprintTargetBlock, type BlueprintTiming,
  type FunnelKey, type Measured, type MeasuredSource,
} from './blueprintPlace';

export { FUNNEL_KEYS, STEP_LABEL, milestoneDate, placePlan } from './blueprintPlace';
export type {
  BlueprintConfidence, BlueprintFunnelRow, BlueprintMeasured, BlueprintMilestone, BlueprintPlacement, BlueprintSourceRow, BlueprintTargetBlock, BlueprintTiming,
  FunnelKey, Measured, MeasuredSource, PlacedPlan,
} from './blueprintPlace';


export interface BlueprintEdits {
  /** Pass rate out of a stage, 0–1. */
  rates?: Partial<Record<FunnelKey, number>>;
  /** Days from entering a step to entering the next one (OFFER: to the hire). */
  gaps?: Partial<Record<BlueprintStep, number>>;
}

export interface BlueprintInput {
  profile: RoleProfile;
  /** Hires wanted, 1 or more. */
  hires: number;
  /** Day 0: the data date. */
  kickoff: Date;
  /** The start date wanted, or null. */
  target: Date | null;
  confidence: BlueprintConfidence;
  benchmarks: ForecastingBenchmarks;
  hmFriction: HiringManagerFriction[];
  config: DashboardConfig;
  edits?: BlueprintEdits;
  /** Juicebox weeks and the sourced adds in them (D11); null when not connected. */
  outreach?: { contacted: number; sourcedAdds: number; weeks: number } | null;
}

export interface BlueprintComparable {
  reqId: string;
  hires: number;
  medianFillDays: number;
  sources: string[];
  hiringManagerId: string | null;
  firstStartMs: number;
  lastHireMs: number;
  hireIds: string[];
}

export interface BlueprintPlan {
  cohort: { tier: CohortTier; description: string; hires: number; hireIds: string[]; borrowedFrom: Record<string, string> };
  timing: BlueprintTiming;
  target: BlueprintTargetBlock | null;
  /** The day the plan is built back from: the target when there is one, else the date at the chosen confidence. */
  planEnd: Date;
  milestones: BlueprintMilestone[];
  funnel: BlueprintFunnelRow[];
  sources: BlueprintSourceRow[];
  outreach: null | { sourcedCandidatesNeeded: number; addsPerContact: number; contactsNeeded: number; weeks: number; perWeek: number | null };
  comparables: BlueprintComparable[];
  manager: null | { hiringManagerId: string; hires: number; medianFillDays: number | null; hireIds: string[]; feedbackHours: number | null; decisionHours: number | null };
  edited: boolean;
}

/** The rungs from the chosen one outward, each with its hire records: the engine's own ladder and matching rule (rungs whose fields are empty are skipped). */
function widerRungs(records: HireRecord[], profile: RoleProfile, chosen: CohortTier) {
  const ladder = currentCohortLadder();
  return ladder.slice(ladder.indexOf(chosen))
    .filter(tier => tier === 'global' || rungApplies(tier, profile))
    .map(tier => ({ tier, description: describeRung(tier, profile), records: records.filter(r => inCohortRung(tier, profile, r)) }));
}

/** Days from entering `step` to entering the next step (the hire, for OFFER), per hire that took both in order. */
function gapSamples(records: HireRecord[], step: BlueprintStep): { days: number[]; ids: string[] } {
  const index = BLUEPRINT_STEPS.indexOf(step);
  const next = BLUEPRINT_STEPS[index + 1];
  const days: number[] = [];
  const ids: string[] = [];
  for (const r of records) {
    const from = r.stepDays[step];
    const to = next ? r.stepDays[next] : r.fillDays;
    if (from === null || to === null || to < from) continue;
    days.push(to - from);
    ids.push(r.candidateId);
  }
  return { days, ids };
}


export function buildBlueprint(input: BlueprintInput): BlueprintPlan {
  const { profile, kickoff, target, confidence, benchmarks, hmFriction, config, edits = {} } = input;
  const hires = Math.max(1, Math.floor(input.hires));
  const { benchmark, cohortDescription, tier } = getCohortBenchmark(profile, benchmarks);
  const ttf = predictTimeToFill(profile, benchmarks, hmFriction, config);
  const allRecords = benchmarks.hires ?? [];
  const rungs = widerRungs(allRecords, profile, tier);
  const cohortRecords = rungs[0]?.records ?? [];
  const fillDays = cohortRecords.map(r => r.fillDays).sort((a, b) => a - b);

  // ── Gaps between steps, measured; a gap the cohort never saw comes from a wider rung.
  const gaps: Record<BlueprintStep, Measured | null> = {} as Record<BlueprintStep, Measured | null>;
  for (const step of BLUEPRINT_STEPS) {
    let found: Measured | null = null;
    for (const rung of rungs) {
      const sample = gapSamples(rung.records, step);
      const m = median(sample.days);
      if (m === undefined) continue;
      found = { value: Math.round(m), measured: Math.round(m), edited: false, n: sample.days.length, from: rung.description, borrowed: rung.tier !== tier, ids: sample.ids };
      break;
    }
    const edit = edits.gaps?.[step];
    if (edit !== undefined && Number.isFinite(edit) && edit >= 0) {
      found = found
        ? { ...found, value: Math.round(edit), edited: true }
        : { value: Math.round(edit), measured: null, edited: true, n: 0, from: 'your edit', borrowed: false, ids: [] };
    }
    gaps[step] = found;
  }
  const editDelta = BLUEPRINT_STEPS.reduce((sum, step) => {
    const g = gaps[step];
    return g && g.edited && g.measured !== null ? sum + (g.value - g.measured) : sum;
  }, 0);

  // ── Timing inputs. P25/P50/P75 are the shared engine's.
  const p90raw = percentile(fillDays, 90);
  const p90 = p90raw === undefined ? null : Math.round(p90raw);

  // ── Pass rates, from the hires up. One source per step: OFFER's rate is offer → hire.
  const sampled = benchmark as Partial<CohortBenchmarkWithStageSamples>;
  const borrowed = benchmark.borrowedFrom ?? {};
  const rateOf = (key: FunnelKey): Measured | null => {
    let measured: Measured | null = null;
    if (key === 'APPLIED') {
      const applied = benchmark.appliedToScreen ?? benchmarks.global.appliedToScreen;
      if (applied) measured = { value: applied.passRate, measured: applied.passRate, edited: false, n: applied.sampleSize, from: benchmark.appliedToScreen ? cohortDescription : 'all roles (global average)', borrowed: !benchmark.appliedToScreen, ids: applied.sampleIds };
    } else {
      const rate = benchmark.stageConversionRates[key];
      if (rate !== undefined) {
        measured = { value: rate, measured: rate, edited: false, n: sampled.stageConversionSampleSizes?.[key] ?? 0, from: borrowed[`${key}_rate`] ?? cohortDescription, borrowed: !!borrowed[`${key}_rate`], ids: sampled.stageConversionSampleIds?.[key] ?? [] };
      }
    }
    const edit = edits.rates?.[key];
    if (edit !== undefined && Number.isFinite(edit) && edit > 0 && edit <= 1) {
      return measured ? { ...measured, value: edit, edited: true } : { value: edit, measured: null, edited: true, n: 0, from: 'your edit', borrowed: false, ids: [] };
    }
    return measured;
  };
  const rates = {} as Record<FunnelKey, Measured | null>;
  for (const key of FUNNEL_KEYS) rates[key] = rateOf(key);

  // ── Where the cohort's hires came from, and how well each source converts.
  const bySource = new Map<string, HireRecord[]>();
  for (const r of cohortRecords) bySource.set(r.source, [...(bySource.get(r.source) ?? []), r]);
  const measuredSources: MeasuredSource[] = [...bySource.entries()]
    .map(([source, list]) => {
      const size = benchmark.sourceSampleSizes?.[source] ?? 0;
      return {
        source,
        pastHires: list.length,
        share: list.length / Math.max(1, cohortRecords.length),
        hireRate: size >= MIN_SOURCE_RATE_SAMPLE && benchmark.sourceHireRates[source] > 0 ? benchmark.sourceHireRates[source] : null,
        candidates: size,
        hireIds: list.map(r => r.candidateId),
      };
    })
    .sort((a, b) => b.pastHires - a.pastHires || a.source.localeCompare(b.source));

  const placed = placePlan(
    { cohort: { tier, description: cohortDescription, hires: ttf.sampleSize, borrowedFrom: borrowed }, p25: ttf.p25Days, p50: ttf.medianDays, p75: ttf.p75Days, p90, fillDays, editDelta, gaps, rates, sources: measuredSources },
    { hires, kickoff, target, confidence },
  );
  const { milestones, sources } = placed;

  // ── Outreach (D11): sourced candidates needed, and contacts at the team's measured adds per contact.
  let outreach: BlueprintPlan['outreach'] = null;
  const sourced = sources.find(s => s.source === 'Sourced');
  const o = input.outreach;
  if (sourced && sourced.candidatesNeeded !== null && o && o.contacted > 0 && o.sourcedAdds > 0) {
    const addsPerContact = o.sourcedAdds / o.contacted;
    const contactsNeeded = Math.ceil(sourced.candidatesNeeded / addsPerContact);
    const by = milestoneDate(milestones, CanonicalStage.SCREEN);
    const weeks = by ? weeksBetween(kickoff, by) : null;
    outreach = { sourcedCandidatesNeeded: sourced.candidatesNeeded, addsPerContact, contactsNeeded, weeks: o.weeks, perWeek: weeks === null ? null : Math.ceil(contactsNeeded / Math.max(1, weeks)) };
  }

  // ── The reqs the estimate is based on.
  const byReq = new Map<string, HireRecord[]>();
  for (const r of cohortRecords) byReq.set(r.reqId, [...(byReq.get(r.reqId) ?? []), r]);
  const comparables: BlueprintComparable[] = [...byReq.entries()]
    .map(([reqId, list]) => ({
      reqId,
      hires: list.length,
      medianFillDays: Math.round(median(list.map(r => r.fillDays))!),
      sources: [...new Set(list.map(r => r.source))],
      hiringManagerId: list[0].hiringManagerId,
      firstStartMs: Math.min(...list.map(r => r.startMs)),
      lastHireMs: Math.max(...list.map(r => r.hiredAtMs)),
      hireIds: list.map(r => r.candidateId),
    }))
    .sort((a, b) => b.lastHireMs - a.lastHireMs);

  // ── The hiring manager's own record, beside the estimate (D5), never multiplied in.
  let manager: BlueprintPlan['manager'] = null;
  if (profile.hiringManagerId) {
    const own = allRecords.filter(r => r.hiringManagerId === profile.hiringManagerId);
    const m = median(own.map(r => r.fillDays));
    const friction = hmFriction.find(h => h.hmId === profile.hiringManagerId);
    manager = {
      hiringManagerId: profile.hiringManagerId,
      hires: own.length,
      medianFillDays: m === undefined ? null : Math.round(m),
      hireIds: own.map(r => r.candidateId),
      feedbackHours: friction?.feedbackLatencyMedian ?? null,
      decisionHours: friction?.decisionLatencyMedian ?? null,
    };
  }

  return {
    cohort: { tier, description: cohortDescription, hires: ttf.sampleSize, hireIds: cohortRecords.map(r => r.candidateId), borrowedFrom: borrowed },
    timing: placed.timing,
    target: placed.target,
    planEnd: placed.planEnd,
    milestones,
    funnel: placed.funnel,
    sources,
    outreach,
    comparables,
    manager,
    edited: editDelta !== 0 || Object.keys(edits.rates ?? {}).length > 0 || Object.keys(edits.gaps ?? {}).length > 0,
  };
}
