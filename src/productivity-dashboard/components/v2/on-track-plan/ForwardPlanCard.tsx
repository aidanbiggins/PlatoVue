/**
 * ForwardPlanCard — the plan for a req with no target start date.
 *
 * A missing target is not a missing plan. The projection (today + the
 * benchmark days still to run) exists either way, so this card leads with the
 * date, names the constraint that sets it, and offers the one action that
 * turns the projection into a commitment.
 */

import React from 'react';
import { CalendarCheck } from 'lucide-react';
import { formatUTCDate, CONSTRAINT_LABELS } from '../../../types/onTrackPlanTypes';
import type { ConstraintAnalysis } from '../../../types/onTrackPlanTypes';
import { NA } from '../format';
import { Button } from '../../common/controls';
import { TinyLabel } from '../HeadingsV2';

interface ForwardPlanCardProps {
  etaP50: Date | null;
  etaP75: Date | null;
  /**
   * The target the button offers: the earliest target the stage plan can
   * meet, or with no sweep the 75% confidence date; null when none can be met.
   */
  suggestedTarget: Date | null;
  /** What that date is, named on the button ("the earliest achievable target"). */
  suggestedTargetName?: string;
  /** Largest measured gap, or null when no stage constraint is measurable. */
  constraint: ConstraintAnalysis | null;
  /** Benchmark stage days, keyed by canonical stage (from showYourWork). */
  stageDurations: Record<string, { p50: number; p75: number }>;
  /** Cohort the benchmark came from, named when no constraint is measurable. */
  cohortLabel: string;
  onUseTargetDate: (date: Date) => void;
}

/** One sentence naming the constraint and the numbers behind it. */
export function constraintSentence(
  constraint: ConstraintAnalysis | null,
  stageDurations: Record<string, { p50: number; p75: number }>,
  cohortLabel: string,
): string {
  if (!constraint) {
    return `No stage gap is measurable, so the projection is the ${cohortLabel || 'cohort'} benchmark pace.`;
  }
  const label = CONSTRAINT_LABELS[constraint.constraintType];
  const have = Math.round(constraint.available);
  const need = Math.round(constraint.required);
  const duration = stageDurations?.[constraint.stage];
  const pace = duration
    ? ` The cohort spends a median ${duration.p50} days there; one in four takes ${duration.p75} or more.`
    : '';
  return `${label} is the constraint: ${have} in stage against ${need} needed to yield one hire.${pace}`;
}

export function ForwardPlanCard({
  etaP50,
  etaP75,
  suggestedTarget,
  suggestedTargetName,
  constraint,
  stageDurations,
  cohortLabel,
  onUseTargetDate,
}: ForwardPlanCardProps) {
  return (
    <div className="glass-panel p-4 md:p-5" data-testid="forward-plan-card">
      <TinyLabel className="text-sm">Projected hire</TinyLabel>
      {/* The answer is the date: it leads, at the size of an answer. */}
      <p className="mt-1 text-3xl font-semibold tracking-tight tabular-nums text-foreground">
        {etaP50 ? formatUTCDate(etaP50) : NA}
      </p>
      <p className="mt-1 text-sm text-muted-foreground tabular-nums">
        75% confidence by {etaP75 ? formatUTCDate(etaP75) : NA} at the current pace
      </p>
      <p className="mt-3 text-sm text-muted-foreground">
        {constraintSentence(constraint, stageDurations, cohortLabel)}
      </p>
      {suggestedTarget && (
        <Button
          variant="primary"
          icon={CalendarCheck}
          className="mt-4 min-h-[44px]"
          fullWidthOnMobile
          onClick={() => onUseTargetDate(suggestedTarget)}
        >
          {suggestedTargetName
            ? <>Use {suggestedTargetName}, {formatUTCDate(suggestedTarget)}</>
            : <>Use {formatUTCDate(suggestedTarget)} as the target</>}
        </Button>
      )}
    </div>
  );
}
