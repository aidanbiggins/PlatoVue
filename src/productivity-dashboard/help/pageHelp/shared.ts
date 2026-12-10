// Rules and sentences that more than one page's help drawer states. Light on
// purpose: no React, no page files (the help center bundles this).

import { DEFAULT_HYGIENE_SETTINGS, type DataHygieneExclusions } from '../../types/dataHygieneTypes';

/**
 * The stalled-req rule in words, from the settings the count uses:
 * "14–29 days; 30+ is a zombie". One string for Overview and the Command
 * Center, so the two pages never state the band two ways.
 */
export function stalledRule(
  settings: Pick<DataHygieneExclusions, 'stalledThresholdDays' | 'zombieThresholdDays'> = DEFAULT_HYGIENE_SETTINGS
): string {
  return `${settings.stalledThresholdDays}–${settings.zombieThresholdDays - 1} days; ${settings.zombieThresholdDays}+ is a zombie`;
}

/** The stalled band in words, for the help drawer. */
export const STALLED_SEVERITY_RULE = 'More than 5 stalled reqs is critical, more than 2 is a warning';

/** The hiring-manager bottleneck rule in words (createBottlenecks), for the help drawer. */
export const HM_BOTTLENECK_RULE = 'a hiring manager whose median feedback wait is over 3 days is listed, over 5 days is critical; at most two are shown';

/** Who an agent's Juicebox lead counts for: the Outreach panels' "?" and the Sourcers and Recruiter help drawers. */
export const AGENT_CREDIT_NOTE = 'An agent\'s lead counts for the person who approved it or, when no one did, for the owner of the agent\'s project.';

/** How the Put into outreach by week chart counts (OutreachWeeksChart): its panel's "?" and the Sourcers help drawer. */
export const OUTREACH_WEEKS_HELP = 'People a Juicebox sequence started for, by week (Monday to Sunday, UTC), stacked by who put them in: a person, an agent a person approved, or an agent with no one approving. This week counts so far. A week never synced has no bar and is unknown, not zero. A week past Juicebox\'s 100-row limit is marked and may be incomplete.';

/** The action priority scale in one line, for the help drawer and hover text. */
export const PRIORITY_SCALE = 'P0 blocks execution, P1 slows it, P2 is informational';

/**
 * The section that holds the hiring runway and the top of the funnel (the
 * offers out sit above it, under Hires): one name for the desktop header, the
 * phone fold and the help.
 */
export const OUTLOOK_TITLE = 'Outlook';

// What each KPI tile counts, in one sentence. The tile's help and the fact
// pack the assistant reads are the same string, so the two never disagree.
export const KPI_DEFINITIONS = {
  hires: 'Hires credited to the current filters, by hire date, in the selected period.',
  offers: 'Offers extended in the selected period, credited to the current filters.',
  accept_rate: 'Offers accepted divided by offers decided (accepted plus declined) in the window. Pending offers, and offers closed with no candidate decision, are not counted.',
  median_ttf: 'Median days from requisition open to hire, for hires in the window. Shown to the whole day.',
  weighted_hires: 'Hires weighted by requisition complexity; the basis of weighted output per req.',
} as const;

/** How the score is worked out (pipelineBenchmarkService), in a sentence. */
export const HEALTH_SCORE_HELP = 'Out of 100. Time to fill against its target carries 30 points; each stage’s median days and pass rate against their targets share the other 70. A stage with no data costs nothing.';

/**
 * The targets the Quality page grades against. The page reads them from here
 * and the help drawer states them from here, so the two can never disagree
 * (a static reference card on the page once called onsite rejection a red
 * flag at 40% while the card above it turned red at 45%).
 */
export const QUALITY_TARGETS = {
  /** Late-stage fallout targets, in points: at or under is on target. */
  onsiteRejectPct: 30,
  offerDeclinePct: 20,
  offerWithdrawPct: 10,
  /** A fallout rate past its target by this multiple is red, not amber. */
  falloutCriticalMultiple: 1.5,
  /** Candidate waits, in hours: at or under the first is on target, over the second is red. */
  waitTargetHours: 48,
  waitCriticalHours: 72,
  /** Offer acceptance: at or above the first is healthy, under the second is red. */
  acceptHealthy: 0.8,
  acceptCritical: 0.6,
} as const;

/**
 * How the hours model works, in one paragraph, so no help drawer quotes stage
 * weights or 90–110% bands the page never used. The bands are getWorkloadStatus (types/workloadTypes.ts); the model
 * is docs/CAPACITY_MODEL.md.
 */
export const CAPACITY_HOURS_MODEL_HOW_IT_WORKS =
  'We estimate the hours each open req needs each week: filling its pipeline (sourcing, resume review, screens) and moving candidates through it (scheduling, interviews, debriefs, offers). Harder roles and slower hiring managers add hours. Each recruiter\'s total is compared with their weekly capacity (40 hours by default). Utilization is hours of work divided by hours of capacity. Over 120% is Critical, over 100% Overloaded, 80–100% Balanced, 50–80% Available, and under 50% Has room.';
