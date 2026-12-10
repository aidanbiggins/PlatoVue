/**
 * Goals: weekly targets an admin enters per person, one per measure, stored
 * as revisions (`public.team_goal_versions` holds each revision's weeks and
 * label, `public.person_goal_targets` each person's targets; migrations 094,
 * 095). The team's goal is the sum of its people's: everyone's, or under the
 * Recruiters filter the selected people's.
 *
 * The goal in force on a day, for a measure, is the highest revision whose
 * span covers that day. A blank target means "No goal set", never 0. Goals are
 * entered, not counted, so a goal figure opens no rows (`noEvidence`).
 *
 * The page reads goals only through `useTeamGoalFigures`.
 */

import type { ProductivityMode } from './recruiterProductivityTypes';

/** Full loops = ONSITE + FINAL, as on the Productivity page. */
export type GoalMeasure = 'outreach' | 'screens' | 'hm_screens' | 'full_loops' | 'offers' | 'hires';

/** Funnel order; also the CHECK set in migration 094. */
export const GOAL_MEASURES: readonly GoalMeasure[] = ['outreach', 'screens', 'hm_screens', 'full_loops', 'offers', 'hires'];

/** One measure of one revision, as `team_goal_versions` stores it. */
export interface TeamGoalRevisionRow {
  organization_id: string;
  revision: number;
  measure: GoalMeasure;
  /** Per week; null = no goal set. */
  weekly_target: number | null;
  /** Per week, in weighted units; always null for outreach (it has no role, so no weight). */
  weekly_weighted_target: number | null;
  /** YYYY-MM-DD, a Monday. */
  effective_from: string;
  /** YYYY-MM-DD, a Sunday; null = open-ended. */
  effective_to: string | null;
  /** "Q4 2026"; at most 40 characters. */
  label: string | null;
  updated_by: string;
  /** ISO timestamp. */
  updated_at: string;
}

/** One person's target for one measure under a revision, as `person_goal_targets` stores it (095). */
export interface PersonGoalTargetRow {
  organization_id: string;
  revision: number;
  /** public.users.user_id. */
  user_id: string;
  measure: GoalMeasure;
  weekly_target: number | null;
  /** Always null for outreach. */
  weekly_weighted_target: number | null;
}

export type TeamGoalsStatus = 'loading' | 'ready' | 'error' | 'unavailable';

/**
 * Whether a goal figure has a target to compare:
 * - 'set': `target` holds the goal;
 * - 'no_goal': no goal is set for any day compared (`target` null); the only state that reads "No goal set";
 * - 'waiting': the counts it compares with are not in yet (the report, or Juicebox outreach), so no target is worked out;
 * - 'nothing_to_compare': a goal is set, but the span holds nothing counted to put it against
 *   (the range has not started, or no complete, synced Juicebox week).
 */
export type GoalFigureState = 'set' | 'no_goal' | 'waiting' | 'nothing_to_compare';

/** A run of calendar days (local) a goal covers. */
export interface GoalSpan { from: Date; to: Date }

/** One local Monday week's goal, for the By-week view ("24 / 88"). */
export interface GoalWeek {
  /** The local Monday, YYYY-MM-DD: the By-week row's key (`localDayKey(week.start)`). */
  weekStart: string;
  /** The goal for the week's compared days: Σ weekly target ÷ 7 over them. Null = no goal set that week. */
  target: number | null;
  /** The weekly goal in force that week, not prorated; null = none set. */
  weekly: number | null;
  /** Days of the week compared: inside the range and through the clock (ATS); 7 for outreach, whose Juicebox weeks are whole. */
  days: number;
  /** "3 days × 88/7 = 37.7" when the goal is prorated to part of the week; null for a whole week or no goal. */
  breakdown: string | null;
}

/** One measure's goal, over the span the page compares. */
export interface GoalFigure {
  /** For the compared span (ATS: Σ weekly target ÷ 7 over covered days; outreach: weekly target × counted weeks). Null unless `state` is 'set'. */
  target: number | null;
  /** Why `target` is or is not there; only 'no_goal' means no goal is set. */
  state: GoalFigureState;
  /** The sentence for 'waiting' and 'nothing_to_compare'; null otherwise. */
  stateReason: string | null;
  /** First to last covered day (the hull: gaps inside it are in `spans`); null when no goal covers any of it. */
  span: GoalSpan | null;
  /** The covered runs, oldest first; a day (outreach: a counted week) with no goal splits them. Empty when none is covered. */
  spans: GoalSpan[];
  /** True when goals cover only part of the span. */
  partial: boolean;
  /** "Since Aug 4", "Through Sep 6", "Jul 6 – Sep 27, 4 weeks without a goal"; null when the goal covers the whole span. */
  partialLabel: string | null;
  /** "2 weeks × 80 + 2 weeks × 90 = 340", for the InfoTip; a gap with no goal splits a run ("4 weeks × 70 + 4 weeks × 70"). */
  breakdown: string | null;
  /** "Sum of 12 people's goals" for the revision in force at the end of the span; null when none is set. */
  people: string | null;
  /** Per local Monday week of the range through the clock, oldest first (the By-week rows); empty while 'waiting'. */
  weeks: GoalWeek[];
  /** Why the goal line is hidden (a filter the team goal does not cover); null when shown. */
  hiddenReason: string | null;
  /** The weekly goal in force for the clock's week and the week after; null when not shown or not set. */
  thisWeek: number | null;
  nextWeek: number | null;
  /** "Entered by an admin (revision 4, Sep 22), not counted from records". */
  noEvidence: string;
}

/** A person's goal over the compared span, with the days it covers: a count is compared with it only over those days. */
export interface PersonGoal {
  target: number;
  /** The covered runs (outreach: the counted weeks covered). */
  spans: GoalSpan[];
  /** The goal covers only part of the span: compare only what is dated under it. */
  partial: boolean;
  /** "Since Sep 7", "Through Sep 6"…; null when the goal covers the whole span. */
  partialLabel: string | null;
}

/** A person's goal (or the view's, with null) in the page's units, for table cells; null = no goal set or not shown. */
export interface GoalLookup {
  /** Over the compared span, as the tiles' range goal is (outreach: the counted weeks). */
  range: (userId: string | readonly string[] | null, measure: GoalMeasure) => PersonGoal | null;
  /** For one week: the weekly goal in force on its Monday when `whole`, else prorated by day over from–to. */
  week: (userId: string | readonly string[] | null, measure: GoalMeasure, from: Date, to: Date, whole: boolean) => number | null;
}

export interface TeamGoalFigures {
  status: TeamGoalsStatus;
  /** A load error or an unavailable reason, for a Notice. */
  message: string | null;
  /** "Q4 2026", or null. */
  periodLabel: string | null;
  /** "Goals: Q4 2026 (revision 4, Sep 22)" or "No team goals set"; null while loading or unavailable. */
  revisionLine: string | null;
  /**
   * True when the revision the header names sets at least one target, so a
   * tile with none of its own says "No goal set" rather than nothing (the
   * header reads "No team goals ..." otherwise, and says it once).
   */
  goalsInForce?: boolean;
  /** Set when every goal line is hidden (the Recruiters filter), with the Notice sentence. */
  hiddenAll: string | null;
  figures: Partial<Record<GoalMeasure, GoalFigure>>;
  /** Demo goals, saved in this browser only. */
  local: boolean;
  /** Per-person goals; absent while goals are not ready. */
  goalFor?: GoalLookup;
}

export interface UseTeamGoalFiguresInput {
  /** The master range; null until the report is in. */
  range: { start: Date; end: Date } | null;
  /** The range capped at the clock; null until the report is in. */
  countedThrough: Date | null;
  mode: ProductivityMode;
  /** The Recruiters filter's people: the goal is their sum. Null = everyone's. */
  selectedPeople: readonly string[] | null;
  /** Master filters that narrow the ATS counts (not outreach): they hide ATS goal lines, named. */
  atsNarrowedBy: string[];
  /** YYYY-MM-DD UTC Mondays of the complete outreach weeks counted. */
  outreachWeeks: string[];
  /** Local Monday of the clock's week and of the next; null when the range excludes the clock. */
  thisWeekStart: Date | null;
  nextWeekStart: Date | null;
  /** Juicebox outreach is still being read: the outreach goal waits. Absent = false. */
  outreachLoading?: boolean;
  /** Why no outreach week is counted (OutreachFacts.unknownReason), named when a goal is set but has nothing to compare. */
  outreachUnknownReason?: string | null;
}
