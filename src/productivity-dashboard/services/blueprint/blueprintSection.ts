/**
 * The `blueprint` section of the Ask fact pack: what buildBlueprint measured
 * for each role it can plan, as numbers (no row ids). blueprintAsk.ts places
 * answers from it. Needs the forecasting engine, so it stays out of the
 * intent service.
 */

import type { DashboardConfig } from '../../types/config';
import { blueprintSourceLabel } from '../../../shared/reportSharePolicy';
import type { BlueprintPackMeasure, BlueprintPackRole, BlueprintPackSection } from '../../types/askTypes';
import type { CohortTier, ForecastingBenchmarks, RoleProfile } from '../../types/forecastingTypes';
import { getCohortBenchmark } from '../forecastingService';
import { FUNNEL_KEYS, type Measured } from './blueprintPlace';
import { buildBlueprint, type BlueprintPlan } from './blueprintPlan';
import { BLUEPRINT_STEPS } from './hireIndex';
import { isoDay } from './blueprintSummary';

const measureOf = (m: Measured | null | undefined): BlueprintPackMeasure | null =>
  m ? { value: m.value, n: m.n, from: m.from, borrowed: m.borrowed } : null;

const profileOf = (fn: string, level: string | null): RoleProfile => ({ function: fn, level: level ?? '', jobFamily: '', locationType: '' });
const fillKey = (fn: string, level: string | null, tier: CohortTier) => (tier === 'functionLevel' && level ? `${fn}|${level}` : fn);
const cmp = (a: string, b: string) => a.localeCompare(b);

/**
 * The section: one entry per function with at least 5 measured hires, and
 * one per function and level with at least 5 of their own. Each entry is
 * buildBlueprint's 1-hire plan for that exact profile (what the page shows
 * for it), reduced to numbers. A role below those floors is not in the
 * section; the page would widen it to a wider group, and Ask says which
 * roles it can plan instead of guessing.
 */
export function buildBlueprintSection(benchmarks: ForecastingBenchmarks, config: DashboardConfig, kickoff: Date): BlueprintPackSection {
  const records = benchmarks.hires ?? [];
  const asOf = isoDay(kickoff);
  if (records.length === 0) {
    return { available: false, unavailable_reason: 'No hire has a measured fill time yet, so there is nothing to plan from.', as_of: asOf, roles: [], fill_days: {}, levels: {} };
  }
  const functions = [...new Set(records.map(r => r.function).filter((v): v is string => !!v))].sort(cmp);
  const levels: Record<string, string[]> = {};
  const pairs: Array<[string, string]> = [];
  for (const fn of functions) {
    const seen = [...new Set(records.filter(r => r.function === fn).map(r => r.level).filter((v): v is string => !!v))].sort(cmp);
    levels[fn] = seen;
    for (const level of seen) pairs.push([fn, level]);
  }

  const roles: BlueprintPackRole[] = [];
  const fillDays: Record<string, number[]> = {};
  const add = (fn: string, level: string | null) => {
    const profile = profileOf(fn, level);
    if (getCohortBenchmark(profile, benchmarks).tier !== (level ? 'functionLevel' : 'function')) return;
    let plan: BlueprintPlan;
    try {
      plan = buildBlueprint({ profile, hires: 1, kickoff, target: null, confidence: 75, benchmarks, hmFriction: [], config, outreach: null });
    } catch {
      return; // no measured fill time: no plan, and no stand-in numbers
    }
    const key = fillKey(fn, level, plan.cohort.tier);
    fillDays[key] = plan.timing.fillDays;
    roles.push({
      function: fn,
      level,
      fill_key: key,
      cohort: { tier: plan.cohort.tier, description: plan.cohort.description, hires: plan.cohort.hires, borrowed_from: plan.cohort.borrowedFrom },
      p25: plan.timing.p25, p50: plan.timing.p50, p75: plan.timing.p75, p90: plan.timing.p90,
      gaps: Object.fromEntries(BLUEPRINT_STEPS.map(step => [step, measureOf(plan.milestones.find(m => m.step === step)?.gap)])),
      rates: Object.fromEntries(FUNNEL_KEYS.map(key2 => [key2, measureOf(plan.funnel.find(f => f.key === key2)?.rate)])),
      sources: plan.sources.map(s => ({ source: blueprintSourceLabel(s.source), past_hires: s.pastHires, share: s.share, hire_rate: s.hireRate, candidates: s.candidates })),
    });
  };
  for (const fn of functions) add(fn, null);
  for (const [fn, level] of pairs) add(fn, level);
  return {
    available: roles.length > 0,
    ...(roles.length === 0 ? { unavailable_reason: 'No function has 5 measured hires yet, so there is no plan to give.' } : {}),
    as_of: asOf,
    roles,
    fill_days: fillDays,
    levels,
  };
}

