/**
 * One plan, one set of words: the verdict headline and the scrubbed summary
 * the page, a saved blueprint, the hiring manager's link, Ask PlatoVue and
 * the connector all read (src/shared/blueprintSummary.ts holds the shape).
 */

import type { RoleProfile } from '../../types/forecastingTypes';
import {
  BLUEPRINT_KIND, BLUEPRINT_SUMMARY_VERSION,
  type BlueprintSummary, type BlueprintSummaryLoad, type BlueprintSummaryStatus,
} from '../../../shared/blueprintSummary';
import type { BlueprintConfidence, BlueprintPlan } from './blueprintPlan';
import { blueprintSourceLabel } from '../../../shared/reportSharePolicy';

/** A UTC calendar date from YYYY-MM-DD. */
export function parseDay(day: string | null): Date | null {
  if (!day) return null;
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDay(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function formatShortDay(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export const isoDay = (date: Date): string => date.toISOString().slice(0, 10);

export function blueprintStatus(plan: BlueprintPlan): BlueprintSummaryStatus {
  return plan.target ? (plan.target.meets ? 'on-track' : 'at-risk') : 'unknown';
}

/** The verdict in one sentence: for a start date, whether it holds and what to do; without one, how long. */
export function blueprintHeadline(plan: BlueprintPlan, hires: number, confidence: BlueprintConfidence): string {
  const who = `${hires} ${hires === 1 ? 'hire' : 'hires'}`;
  const t = plan.target;
  if (!t) return `By the ${confidence}% date, ${formatDay(plan.timing.date)}: about ${plan.timing.days} days. Half of past hires like this filled within ${plan.timing.p50} days.`;
  const share = t.likelihood === null ? null : `${Math.round(t.likelihood * 100)}%`;
  if (t.meets) return `${who} by ${formatDay(t.date)} is on track${share ? `: ${share} of past hires like this filled that fast` : ''}. Kick off by ${formatDay(t.latestKickoff)} to keep it within the ${confidence}% date.`;
  return `${who} by ${formatDay(t.date)} is at risk${share ? `: only ${share} of past hires like this filled that fast` : ''}. ${t.daysLate > 0
    ? `By the ${confidence}% date it lands ${formatDay(plan.timing.date)}, ${t.daysLate} days after your start date.`
    : `Kick off by ${formatDay(t.latestKickoff)} to make it by the ${confidence}% date.`}`;
}

/**
 * The verdict short, for a card whose figures sit right under it (the page,
 * the hiring manager's link): the same plan fields as blueprintHeadline, so
 * the two can never disagree, without repeating the numbers set large below.
 * Ask, the connector and Copy summary keep the full sentence.
 */
/** "1 hire in GAMMA" for a function; "2 Controls Engineer hires" for a typed title. */
function forWhom(hires: number, role: string, isTitle = false): string {
  return isTitle ? `${hires} ${role} ${hires === 1 ? 'hire' : 'hires'}` : `${hires} ${hires === 1 ? 'hire' : 'hires'} in ${role}`;
}

export function blueprintShortHeadline(plan: BlueprintPlan, hires: number, role: string, isTitle = false): string {
  const who = `${hires} ${hires === 1 ? 'hire' : 'hires'}`;
  const t = plan.target;
  if (!t) return `Plan on ${formatDay(plan.timing.date)} for ${forWhom(hires, role, isTitle)}.`;
  if (t.meets) return `On track for ${formatShortDay(t.date)}: kick off by ${formatDay(t.latestKickoff)}.`;
  return `${formatShortDay(t.date)} is out of reach for ${who}: plan on ${formatDay(plan.timing.date)}.`;
}

/** The same short verdict from a stored summary (the hiring manager's link). */
export function summaryShortHeadline(s: BlueprintSummary): string {
  const who = `${s.hires} ${s.hires === 1 ? 'hire' : 'hires'}`;
  const role = s.role.title || [s.role.function, s.role.level].filter(Boolean).join(' · ');
  const date = parseDay(s.timing.date);
  const target = parseDay(s.target);
  const kickoff = parseDay(s.latestKickoff);
  if (!date) return s.headline;
  if (!target) return `Plan on ${formatDay(date)} for ${forWhom(s.hires, role, !!s.role.title)}.`;
  if (s.status === 'on-track' && kickoff) return `On track for ${formatShortDay(target)}: kick off by ${formatDay(kickoff)}.`;
  return `${formatShortDay(target)} is out of reach for ${who}: plan on ${formatDay(date)}.`;
}

export interface SummaryContext {
  profile: RoleProfile;
  /** The title the user typed, when there is one. */
  title?: string;
  hires: number;
  confidence: BlueprintConfidence;
  kickoff: Date;
  load?: BlueprintSummaryLoad[];
  accuracy?: BlueprintSummary['accuracy'];
}

/** The plan without a single id or name: what may be saved, shared or sent. */
export function summarizeBlueprint(plan: BlueprintPlan, ctx: SummaryContext): BlueprintSummary {
  const opt = (v: string | undefined) => (v ? v : null);
  return {
    kind: BLUEPRINT_KIND,
    version: BLUEPRINT_SUMMARY_VERSION,
    asOf: isoDay(ctx.kickoff),
    role: { function: ctx.profile.function, level: opt(ctx.profile.level), jobFamily: opt(ctx.profile.jobFamily), locationType: opt(ctx.profile.locationType), office: opt(ctx.profile.office), title: opt(ctx.title) },
    hires: ctx.hires,
    confidence: ctx.confidence,
    target: plan.target ? isoDay(plan.target.date) : null,
    status: blueprintStatus(plan),
    headline: blueprintHeadline(plan, ctx.hires, ctx.confidence),
    cohort: { tier: plan.cohort.tier, description: plan.cohort.description, hires: plan.cohort.hires },
    timing: { p25: plan.timing.p25, p50: plan.timing.p50, p75: plan.timing.p75, p90: plan.timing.p90, days: plan.timing.days, date: isoDay(plan.timing.date) },
    likelihood: plan.target?.likelihood ?? null,
    latestKickoff: plan.target ? isoDay(plan.target.latestKickoff) : null,
    daysLate: plan.target ? plan.target.daysLate : null,
    milestones: plan.milestones.map(m => ({
      step: m.step, label: m.label, date: m.date ? isoDay(m.date) : null,
      gapDays: m.gap?.value ?? null, gapN: m.gap?.n ?? 0, gapFrom: m.gap?.from ?? null, edited: m.gap?.edited ?? false,
    })),
    funnel: plan.funnel.map(f => ({
      key: f.key, label: f.label, mustEnter: f.mustEnter, perWeek: f.perWeek, completeBy: f.completeBy ? isoDay(f.completeBy) : null,
      rate: f.rate?.value ?? null, rateN: f.rate?.n ?? 0, rateFrom: f.rate?.from ?? null, edited: f.rate?.edited ?? false,
    })),
    sources: plan.sources.map(s => ({ source: blueprintSourceLabel(s.source), share: s.share, pastHires: s.pastHires, hireRate: s.hireRate, candidatesNeeded: s.candidatesNeeded })),
    outreach: plan.outreach ? { contactsNeeded: plan.outreach.contactsNeeded, perWeek: plan.outreach.perWeek, addsPerContact: plan.outreach.addsPerContact, weeks: plan.outreach.weeks } : null,
    load: ctx.load ?? [],
    manager: plan.manager ? { hires: plan.manager.hires, medianFillDays: plan.manager.medianFillDays, feedbackHours: plan.manager.feedbackHours, decisionHours: plan.manager.decisionHours } : null,
    accuracy: ctx.accuracy ?? null,
    edited: plan.edited,
  };
}
