/**
 * Hiring Blueprint for Ask PlatoVue and the connector's `ask` tool.
 *
 * The pack section holds what buildBlueprint MEASURED for each role (a 1-hire
 * plan, ids dropped); an answer places that over the hires and start date
 * asked about with `placePlan`, the function buildBlueprint itself calls, and
 * words it with `summarizeBlueprint`, the page's own summary. So an answer's
 * numbers are the page's numbers for the same role, hires and date, by
 * construction. A test holds them equal.
 */

import type { BlueprintPackMeasure, BlueprintPackRole, BlueprintPackSection } from '../../types/askTypes';
import type { CohortTier, RoleProfile } from '../../types/forecastingTypes';
import type { BlueprintSummary } from '../../../shared/blueprintSummary';
import { placePlan, FUNNEL_KEYS, type BlueprintConfidence, type BlueprintMeasured, type FunnelKey, type Measured } from './blueprintPlace';
import type { BlueprintPlan } from './blueprintPlan';
import { BLUEPRINT_STEPS, type BlueprintStep } from './hireIndex';
import { formatDay, parseDay, summarizeBlueprint } from './blueprintSummary';
import { writeBlueprintParams } from '../../components/v2/blueprint/blueprintParams';

const fromMeasure = (m: BlueprintPackMeasure | null | undefined): Measured | null =>
  m ? { value: m.value, measured: m.value, edited: false, n: m.n, from: m.from, borrowed: m.borrowed, ids: [] } : null;

const profileOf = (fn: string, level: string | null): RoleProfile => ({ function: fn, level: level ?? '', jobFamily: '', locationType: '' });
const cmp = (a: string, b: string) => a.localeCompare(b);

export interface RoleChoice {
  role: BlueprintPackRole;
  /** The level that was asked for but has fewer than 5 measured hires of its own; the plan is the whole function's. */
  thinLevel: string | null;
}

/** The section's entry for a function and level, or the function's own when the level is below the floor; null when the function is not in the section. */
export function chooseRole(section: BlueprintPackSection, fn: string, level: string | null): RoleChoice | null {
  const exact = level ? section.roles.find(r => r.function === fn && r.level === level) : undefined;
  if (exact) return { role: exact, thinLevel: null };
  const whole = section.roles.find(r => r.function === fn && r.level === null);
  return whole ? { role: whole, thinLevel: level } : null;
}

/** The plan buildBlueprint would give for this role, hires, start date and confidence, placed from the section. */
export function planFromRole(
  role: BlueprintPackRole,
  fillDays: number[],
  at: { hires: number; kickoff: Date; target: Date | null; confidence: BlueprintConfidence },
): BlueprintPlan {
  const measured: BlueprintMeasured = {
    cohort: { tier: role.cohort.tier as CohortTier, description: role.cohort.description, hires: role.cohort.hires, borrowedFrom: role.cohort.borrowed_from },
    p25: role.p25, p50: role.p50, p75: role.p75, p90: role.p90,
    fillDays,
    editDelta: 0,
    gaps: Object.fromEntries(BLUEPRINT_STEPS.map(step => [step, fromMeasure(role.gaps[step])])) as Record<BlueprintStep, Measured | null>,
    rates: Object.fromEntries(FUNNEL_KEYS.map(key => [key, fromMeasure(role.rates[key])])) as Record<FunnelKey, Measured | null>,
    sources: role.sources.map(s => ({ source: s.source, pastHires: s.past_hires, share: s.share, hireRate: s.hire_rate, candidates: s.candidates, hireIds: [] })),
  };
  const placed = placePlan(measured, at);
  return {
    cohort: { tier: measured.cohort.tier, description: measured.cohort.description, hires: measured.cohort.hires, hireIds: [], borrowedFrom: measured.cohort.borrowedFrom },
    timing: placed.timing,
    target: placed.target,
    planEnd: placed.planEnd,
    milestones: placed.milestones,
    funnel: placed.funnel,
    sources: placed.sources,
    outreach: null,
    comparables: [],
    manager: null,
    edited: false,
  };
}

/** The summary the page, a saved blueprint and the connector share, for a role placed from the section. */
export function summaryFromSection(
  section: BlueprintPackSection,
  choice: RoleChoice,
  at: { hires: number; target: Date | null; confidence: BlueprintConfidence },
): BlueprintSummary {
  const kickoff = parseDay(section.as_of)!;
  const plan = planFromRole(choice.role, section.fill_days[choice.role.fill_key] ?? [], { ...at, kickoff });
  return summarizeBlueprint(plan, { profile: profileOf(choice.role.function, choice.role.level), hires: at.hires, confidence: at.confidence, kickoff });
}

// ─────────────────────────────────────────────────────────────
// Words: one answer text for the in-app Ask and the connector
// ─────────────────────────────────────────────────────────────

const pct = (v: number) => `${Math.round(v * 100)}%`;
const dayText = (d: string | null) => (d ? formatDay(parseDay(d)!) : '–');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The roles an answer can name when the one asked about is not there: the first few functions with their levels. */
export function rolesLine(functions: Array<{ function: string; levels: string[] }>, max = 6): string {
  const shown = functions.slice(0, max).map(f => (f.levels.length ? `${f.function} (${f.levels.slice(0, 4).join(', ')}${f.levels.length > 4 ? ', ...' : ''})` : f.function));
  return `${shown.join('; ')}${functions.length > max ? `; and ${functions.length - max} more` : ''}`;
}

export function sectionRoles(section: BlueprintPackSection): Array<{ function: string; levels: string[] }> {
  return [...new Set(section.roles.map(r => r.function))].sort(cmp).map(fn => ({
    function: fn,
    levels: section.roles.filter(r => r.function === fn && r.level).map(r => r.level as string),
  }));
}

/** The answer in markdown, from the shared summary alone. */
export function blueprintAnswerMarkdown(
  summary: BlueprintSummary,
  { notes = [], refs = {}, lead = '' }: { notes?: string[]; refs?: { p50?: string; hires?: string }; lead?: string } = {},
): string {
  const role = [summary.role.function, summary.role.level].filter(Boolean).join(' ');
  let md = `## Hiring plan: ${plural(summary.hires, 'hire')} in ${role}\n\n${lead ? `${lead}\n\n` : ''}${summary.headline}\n\n`;
  md += `Past hires like this took a median of ${summary.timing.p50} days${refs.p50 ? ` ${refs.p50}` : ''}, and 3 in 4 took ${summary.timing.p75} days or less. `;
  md += `Counting from ${dayText(summary.asOf)}, P${summary.confidence} (${summary.timing.days} days) lands ${dayText(summary.timing.date)}.\n\n`;

  const rows = summary.funnel.filter(f => f.mustEnter !== null);
  if (rows.length) {
    md += `To get ${plural(summary.hires, 'hire')}, this many people need to reach each step:\n\n| Step | Must reach it | By | Per week | Share who go on |\n|---|---|---|---|---|\n`;
    for (const f of summary.funnel) {
      md += `| ${f.label} | ${f.mustEnter ?? '–'} | ${dayText(f.completeBy)} | ${f.perWeek ?? '–'} | ${f.rate === null ? '–' : pct(f.rate)} |\n`;
    }
    md += '\n';
  } else {
    md += `The pass rates for some steps are not measured for this role, so the number of people needed at each step is not shown.\n\n`;
  }

  const sources = summary.sources.slice(0, 3).filter(s => s.pastHires > 0);
  if (sources.length) {
    md += `Past hires came from: ${sources.map(s => `${s.source} ${pct(s.share)}${s.candidatesNeeded !== null ? ` (about ${s.candidatesNeeded} candidates needed)` : ''}`).join(', ')}.\n\n`;
  }
  md += `Based on ${plural(summary.cohort.hires, 'past hire')}${refs.hires ? ` ${refs.hires}` : ''} in ${summary.cohort.description}.`;
  for (const note of notes) md += ` ${note}`;
  md += `\n`;
  return md;
}

/** The page's address for a plan (fn, level, hires, target, conf), written by the page's own writer so the two cannot drift. */
export function blueprintLinkParams(profile: { function: string; level: string | null }, hires: number, target: string | null, confidence: BlueprintConfidence): Record<string, string> {
  return Object.fromEntries(writeBlueprintParams({
    profile: { function: profile.function, level: profile.level ?? '', jobFamily: '', locationType: '' },
    hires, target, confidence,
  }).entries());
}
