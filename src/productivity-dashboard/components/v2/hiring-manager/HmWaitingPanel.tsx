/**
 * Waiting on them: what is pending on one hiring manager today, and how long
 * their answers take. Live, never outcomes.
 *
 * The three counts and the review wait are the Hiring managers page's rollup
 * for this person (useHmWaiting); the feedback and decision waits are their
 * HM friction row. Each number opens the rows it was taken over, in the same
 * drawer sections those pages open: pending actions by kind
 * (pendingActionSections), friction waits (waitRow), review stays (the
 * rollup's latency samples).
 */
import React, { useId } from 'react';
import { useEvidence } from '../evidence';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { KPICardV2 } from '../KPICardV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { NA, formatWaitDays, formatWaitHours } from '../format';
import { pendingActionSections } from '../HMActionQueueV2';
import { waitRow } from './hmWaitRows';
import { evidenceRowsForRefs, evidenceSection, type EvidenceLookup } from '../../../services/evidenceRows';
import { HMActionType, type HMPendingAction } from '../../../types/hmTypes';
import type { HMWaitObservation } from '../../../types/metrics';
import type { EvidenceRow } from '../../../types/evidence';
import { HIRING_MANAGER_PANEL_HELP, HIRING_MANAGER_TILE_HELP } from '../../../help/pageHelp/entities';
import type { HmWaiting } from './useHmWaiting';

const SUBTITLE = 'Hiring manager';
const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

export interface HmWaitingPanelProps {
  waiting: HmWaiting;
  /** Their name as the page shows it (masked). */
  name: string;
  lookup: EvidenceLookup;
  /** "Aug 3 – Nov 1, 2026" */
  rangeLabel: string;
  /** "Nov 1, 2026": the clock pending actions are counted at. */
  asOfLabel: string;
}

export function HmWaitingPanel({ waiting, name, lookup, rangeLabel, asOfLabel }: HmWaitingPanelProps) {
  const { openEvidence } = useEvidence();
  const titleId = useId();
  const { rollup, ready, friction, frictionHidden, frictionMeasuring, candidateById, scopeRoleCount } = waiting;

  // Why a number is unknown, said on the tile.
  const rollupGap = rollup ? null : scopeRoleCount === 0 ? 'Not the listed hiring manager on a role in range' : 'Not tracked: marked as left in the ATS';
  const frictionGap = frictionHidden ? 'Covers roles outside your access'
    : friction ? null
    : frictionMeasuring ? 'Measuring'
    : 'Not the listed hiring manager on a role in range';

  const openActions = (type: HMActionType, title: string, description: string) => {
    const actions: HMPendingAction[] = (rollup?.pendingActions ?? []).filter(a => a.actionType === type);
    openEvidence({ title, subtitle: SUBTITLE, description, sections: pendingActionSections(actions, candidateById, lookup) });
  };
  const waitRows = (waits: HMWaitObservation[]): EvidenceRow[] => waits.flatMap(w => {
    const row = waitRow(w, candidateById, lookup);
    return row ? [row] : [];
  });
  const openFriction = (kind: 'feedback' | 'decision') => {
    if (!friction) return;
    const feedback = kind === 'feedback';
    const waits = feedback ? friction.evidence.feedbackWaits : friction.evidence.decisionWaits;
    openEvidence({
      title: feedback ? 'Feedback wait' : 'Decision wait',
      subtitle: SUBTITLE,
      description: feedback
        ? `Every wait from an interview to its scorecard measured for ${name} in ${rangeLabel}, on roles where they are the listed hiring manager. The number is the median of these waits.`
        : `Every wait from a last interview to an offer or a rejection measured for ${name} in ${rangeLabel}, on roles where they are the listed hiring manager. The number is the median of these waits.`,
      sections: [{ ...evidenceSection(kind, feedback ? 'Feedback waits' : 'Decision waits', waitRows(waits), feedback ? 'Scorecard on' : 'Decided on'), measureHeader: 'Wait' }],
      note: feedback
        ? 'Interviews still waiting for a scorecard are not in the median; see Feedback due.'
        : 'Candidates still waiting on a decision are not in the median, nor is a decision after a last interview with no recorded time.',
    });
  };
  const openReview = () => {
    const samples = rollup?.latencyMetrics.reviewLatency.samples ?? [];
    openEvidence({
      title: 'Review wait',
      subtitle: SUBTITLE,
      description: `Every stay in HM review that ended for ${name} in ${rangeLabel}, dated by the move that ended it. The number is the median of these waits.`,
      sections: [evidenceSection('review', 'Review waits', evidenceRowsForRefs(samples, candidateById, lookup), 'Moved on')],
      note: 'Candidates still in review are not in the median; see Reviews due.',
    });
  };

  const feedbackMedian = friction?.feedbackLatencyMedian ?? null;
  const decisionMedian = friction?.decisionLatencyMedian ?? null;
  const reviewLatency = rollup?.latencyMetrics.reviewLatency ?? null;

  return (
    <section aria-labelledby={titleId} className="min-w-0">
      <SectionHeaderV2 title="Waiting on them" titleId={titleId} help={HIRING_MANAGER_PANEL_HELP.waiting} />
      {!ready ? (
        <div className="glass-panel p-4" aria-busy="true"><TableSkeletonV2 rows={2} /></div>
      ) : (
        <MobileKpiGrid mobileVisible={6} desktopCols="md:grid-cols-3 md:gap-3">
          <KPICardV2
            label="Feedback due"
            helpText={HIRING_MANAGER_TILE_HELP.feedbackDue}
            value={rollup ? rollup.feedbackDueCount.toLocaleString() : NA}
            subtitle={rollupGap ?? undefined} // caption-ok: the reason for –
            onClick={rollup ? () => openActions(HMActionType.FEEDBACK_DUE, 'Feedback due', `Interviews on ${name}'s open roles with no scorecard yet, as of ${asOfLabel}.`) : undefined}
            noEvidence={rollup ? undefined : rollupGap ?? undefined}
          />
          <KPICardV2
            label="Reviews due"
            helpText={HIRING_MANAGER_TILE_HELP.reviewDue}
            value={rollup ? rollup.reviewDueCount.toLocaleString() : NA}
            subtitle={rollupGap ?? undefined} // caption-ok: the reason for –
            onClick={rollup ? () => openActions(HMActionType.REVIEW_DUE, 'Reviews due', `Candidates waiting on ${name}'s resume review, as of ${asOfLabel}.`) : undefined}
            noEvidence={rollup ? undefined : rollupGap ?? undefined}
          />
          <KPICardV2
            label="Decisions due"
            helpText={HIRING_MANAGER_TILE_HELP.decisionDue}
            value={rollup ? rollup.decisionDueCount.toLocaleString() : NA}
            subtitle={rollupGap ?? undefined} // caption-ok: the reason for –
            onClick={rollup ? () => openActions(HMActionType.DECISION_DUE, 'Decisions due', `Candidates waiting on ${name}'s decision, as of ${asOfLabel}.`) : undefined}
            noEvidence={rollup ? undefined : rollupGap ?? undefined}
          />
          <KPICardV2
            label="Feedback wait"
            helpText={HIRING_MANAGER_TILE_HELP.feedbackWait}
            value={feedbackMedian === null ? NA : formatWaitHours(feedbackMedian)}
            subtitle={frictionGap ?? (friction ? plural(friction.feedbackSampleSize, 'wait') : undefined)} // caption-ok: the waits measured, or the reason for –
            onClick={friction ? () => openFriction('feedback') : undefined}
            noEvidence={friction ? undefined : frictionGap ?? undefined}
          />
          <KPICardV2
            label="Review wait"
            helpText={HIRING_MANAGER_TILE_HELP.reviewWait}
            value={reviewLatency?.median == null ? NA : formatWaitDays(reviewLatency.median)}
            subtitle={rollupGap ?? (reviewLatency ? plural(reviewLatency.sampleSize, 'wait') : undefined)} // caption-ok: the waits measured, or the reason for –
            onClick={rollup ? openReview : undefined}
            noEvidence={rollup ? undefined : rollupGap ?? undefined}
          />
          <KPICardV2
            label="Decision wait"
            helpText={HIRING_MANAGER_TILE_HELP.decisionWait}
            value={decisionMedian === null ? NA : formatWaitHours(decisionMedian)}
            subtitle={frictionGap ?? (friction ? plural(friction.decisionSampleSize, 'wait') : undefined)} // caption-ok: the waits measured, or the reason for –
            onClick={friction ? () => openFriction('decision') : undefined}
            noEvidence={friction ? undefined : frictionGap ?? undefined}
          />
        </MobileKpiGrid>
      )}
    </section>
  );
}
