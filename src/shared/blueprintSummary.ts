/**
 * The Hiring Blueprint as it leaves the page: a saved blueprint's frozen
 * plan, the read-only link a hiring manager opens, and the connector's
 * get_blueprint answer all carry this one shape.
 *
 * Aggregates only (docs/blueprint-plan-2026-10-21.md §5): no candidate ids,
 * no req ids or titles, no person names. What-if edits stay labelled.
 *
 * Types only and no app imports, so the report-share Edge Function's policy
 * (reportSharePolicy.ts) can use them under Deno.
 */

export const BLUEPRINT_KIND = 'blueprint';
export const BLUEPRINT_SUMMARY_VERSION = 1;

export type BlueprintSummaryStatus = 'on-track' | 'at-risk' | 'unknown';

export interface BlueprintSummaryMilestone {
  step: string;
  label: string;
  /** YYYY-MM-DD, or null when a gap on the way back is not measured. */
  date: string | null;
  /** Days from this step to the next (to the hire for offers). */
  gapDays: number | null;
  gapN: number;
  gapFrom: string | null;
  edited: boolean;
}

export interface BlueprintSummaryStep {
  key: string;
  label: string;
  mustEnter: number | null;
  perWeek: number | null;
  completeBy: string | null;
  /** Share that goes on to the next step, 0–1. */
  rate: number | null;
  rateN: number;
  rateFrom: string | null;
  edited: boolean;
}

export interface BlueprintSummarySource {
  source: string;
  share: number;
  pastHires: number;
  hireRate: number | null;
  candidatesNeeded: number | null;
}

export interface BlueprintSummaryLoad {
  step: string;
  label: string;
  /** Interview hours for one candidate at this step (median), measured. */
  hoursPerCandidate: number | null;
  totalHours: number | null;
  hoursPerWeek: number | null;
  who: 'recruiter' | 'interviewers';
}

export interface BlueprintSummary {
  kind: typeof BLUEPRINT_KIND;
  version: typeof BLUEPRINT_SUMMARY_VERSION;
  /** The data date the plan counts from, YYYY-MM-DD. */
  asOf: string;
  role: { function: string; level: string | null; jobFamily: string | null; locationType: string | null; office?: string | null; title?: string | null };
  hires: number;
  confidence: 50 | 75 | 90;
  target: string | null;
  status: BlueprintSummaryStatus;
  headline: string;
  cohort: { tier: string; description: string; hires: number };
  timing: { p25: number; p50: number; p75: number; p90: number | null; days: number; date: string };
  likelihood: number | null;
  latestKickoff: string | null;
  daysLate: number | null;
  milestones: BlueprintSummaryMilestone[];
  funnel: BlueprintSummaryStep[];
  sources: BlueprintSummarySource[];
  outreach: { contactsNeeded: number; perWeek: number | null; addsPerContact: number; weeks: number } | null;
  load: BlueprintSummaryLoad[];
  manager: { hires: number; medianFillDays: number | null; feedbackHours: number | null; decisionHours: number | null } | null;
  /** The backtest line, when one has run: the P75 held on `held` of `n` past reqs. */
  accuracy: { held: number; n: number; rangeHeld: number } | null;
  edited: boolean;
}

// The allow-list sanitizer lives with the other share kinds (reportSharePolicy,
// which the Edge Function imports under Deno).
export { sanitizeBlueprintSummary } from './reportSharePolicy';
