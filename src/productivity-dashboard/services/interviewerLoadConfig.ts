/**
 * The interviewer load screen's settings, in a module of their own so the
 * Interview Calendar (which reads the stale-booking and kit thresholds) and
 * the load screen (which reads the calendar's scorecard pairings) can share
 * them without importing each other.
 */

import type { InterviewStepMap } from '../types/config';

export interface InterviewerLoadConfig {
  /** Weekly interviewing budget for an individual contributor, hours. Default until a roster sets one. */
  budgetHoursIc: number;
  /** Weekly budget for someone who owns an open requisition. */
  budgetHoursHm: number;
  /** Interviews of one kit inside kitWindowDays that make someone "active on" that kit. */
  kitActiveMinInterviews: number;
  kitWindowDays: number;
  /** Scorecard latency bands, hours. */
  latencyGoodHours: number;
  latencyBadHours: number;
  /** A scheduled interview whose end is this far past with no completion did not happen. */
  staleScheduledHours: number;
  /** A scorecard is chased after this many hours, escalated after the second. */
  chaseAfterHours: number;
  escalateAfterHours: number;
  /**
   * Whether a scorecard no booking could be answering stands as the interview
   * it records (Interview Calendar status 'recorded'). Mirrors
   * DashboardConfig.countScorecardOnlyInterviews; the page passes it in.
   */
  countScorecardOnlyInterviews: boolean;
  /** The org's IANA timezone (DashboardConfig.timezone): a recorded sitting is placed on the day its card names in that zone. */
  timezone?: string;
  /** The admin's step mapping (DashboardConfig.interviewSteps). */
  interviewSteps?: InterviewStepMap;
}

export const DEFAULT_INTERVIEWER_LOAD_CONFIG: InterviewerLoadConfig = {
  budgetHoursIc: 3,
  budgetHoursHm: 5,
  kitActiveMinInterviews: 3,
  kitWindowDays: 365,
  latencyGoodHours: 4,
  latencyBadHours: 48,
  staleScheduledHours: 48,
  chaseAfterHours: 24,
  escalateAfterHours: 72,
  countScorecardOnlyInterviews: true,
};
