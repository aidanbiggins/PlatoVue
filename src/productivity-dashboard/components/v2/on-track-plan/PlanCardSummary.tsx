import React, { useMemo } from 'react';
import { ON_TRACK_TILE_HELP } from '../kpiTileHelp';
import { formatUTCDate } from '../../../types/onTrackPlanTypes';
import type { Commitment, HiringWaterfall, InfeasibleError } from '../../../types/waterfallTypes';
import type { ReqHealthStatus } from '../../../types/dataHygieneTypes';
import { NA } from '../format';
import { Badge, type ControlTone } from '../../common/controls';
import { LabelTitle, SectionTitle } from '../HeadingsV2';
import { KPICardV2 } from '../KPICardV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { CONFIDENCE_LABEL, CONFIDENCE_TONE, toConfidenceKey } from '../confidenceTone';
import { ReqHealthBadge } from './ReqSearchCombobox';
import { EntityLink } from '../common/EntityLink';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useEvidence } from '../evidence';
import { evidenceLookup, evidenceRowsForIds, evidenceSection } from '../../../services/evidenceRows';

interface PlanCardSummaryProps {
  waterfall: HiringWaterfall | null;
  infeasibleError: InfeasibleError | null;
  targetStartDate: Date | null;
  /** The req's one title on the page ("REQ-30 — Operations IC4"). */
  reqTitle: string;
  /** The req's id: the title opens its role page. */
  reqId?: string;
  /** The req's health, shown beside the title. */
  healthStatus?: ReqHealthStatus;
  computedAt: Date;
  /**
   * One line under the req title. A req with a target carries its verdict in
   * the badge; a req without one states the projection instead, so the header
   * is never silent about where the hire lands.
   */
  statusLine?: string;
  /** A phone names the req in its switcher row: the title here is for screen readers only. */
  hideName?: boolean;
}

/**
 * The stage plan's capacity read. The waterfall grades stage utilization
 * (ok / tight / over), not the hire date, so its badge is labelled as capacity
 * in the stage table's own words. The page's verdict (P75 ETA vs target) is
 * the answer card above; an "On track" word here could contradict it.
 */
const STATUS_CONFIG: Record<string, { label: string; tone: ControlTone }> = {
  on_track: { label: 'Capacity: OK', tone: 'success' },
  at_risk: { label: 'Capacity: tight', tone: 'warning' },
  off_track: { label: 'Capacity: over', tone: 'destructive' },
  infeasible: { label: 'Stage plan: infeasible', tone: 'destructive' },
};

export function PlanCardSummary({
  waterfall,
  infeasibleError,
  reqTitle,
  reqId,
  healthStatus,
  statusLine,
  hideName = false,
}: PlanCardSummaryProps) {
  // Derive display values — stable regardless of feasibility.
  // A null overallStatus on a computed waterfall means at least one stage has
  // no measurable capacity: the plan is ungraded, not green.
  const overallStatus = waterfall
    ? waterfall.overallStatus ?? undefined
    : infeasibleError ? 'infeasible' : undefined;

  const unknownStages = waterfall?.stages.filter(s => s.stageStatus === 'unknown') ?? [];
  const isUngraded = waterfall != null && waterfall.overallStatus == null;
  const ungradedReason = unknownStages.length > 0
    ? `No status: weekly capacity is unknown for ${unknownStages.map(s => s.label).join(', ')}.`
    : 'No status: a required input is unknown.';

  const totalEffort = waterfall
    ? waterfall.stages.reduce((sum, s) => sum + s.effortTotalHours, 0)
    : 0;

  const recruitingActions = waterfall?.commitments.filter(c => !c.isBusinessAsk) ?? [];
  const businessAsks = waterfall?.commitments.filter(c => c.isBusinessAsk) ?? [];

  // The bottleneck tile opens the candidates in the stage that sets the pace:
  // the ids the waterfall engine carried beside that stage's count.
  const { state } = useDashboard();
  const { candidates, requisitions, users } = state.dataStore;
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);
  const bottleneckStage = waterfall?.bottleneck
    ? waterfall.stages.find(s => s.stage === waterfall.bottleneck?.stage) ?? null
    : null;
  const openBottleneck = bottleneckStage
    ? () => {
        const ids = bottleneckStage.currentCandidateIds;
        openEvidence({
          title: `Bottleneck · ${bottleneckStage.label}`,
          subtitle: 'On-Track Plan',
          description: `Active candidates on this requisition now in ${bottleneckStage.label}, the tightest stage for its owner's time (${bottleneckStage.volumeCurrent}), as of today.`,
          sections: [evidenceSection('have', 'In stage', evidenceRowsForIds(ids ?? [], candidateById, lookup, c => c.current_stage_entered_at), 'In stage since')],
          note: ids === undefined ? 'The plan was computed without the candidate ids behind this count, so its rows cannot be shown.' : undefined,
        });
      }
    : undefined;

  const confidenceKey = waterfall ? toConfidenceKey(waterfall.confidence.toUpperCase()) : null;

  // Layout is always the same structure — content varies.
  // InfeasibleCard is rendered BELOW the slider in index.tsx to prevent layout shift.
  return (
    <div className="space-y-4">
      {/* Header — always present: the page's one req title, its health and the capacity read */}
      <PlanReqTitle reqTitle={reqTitle} reqId={reqId} healthStatus={healthStatus} statusLine={statusLine} hideName={hideName}>
        {overallStatus && STATUS_CONFIG[overallStatus] ? (
          <Badge tone={STATUS_CONFIG[overallStatus].tone} className="shrink-0">
            {STATUS_CONFIG[overallStatus].label}
          </Badge>
        ) : isUngraded ? (
          <Badge tone="neutral" className="shrink-0" title={ungradedReason}>
            Capacity: {NA}
          </Badge>
        ) : null}
        {confidenceKey && (
          <Badge tone={CONFIDENCE_TONE[confidenceKey]} className="shrink-0">
            {CONFIDENCE_LABEL[confidenceKey]}
          </Badge>
        )}
      </PlanReqTitle>

      {isUngraded && (
        <p className="text-xs text-muted-foreground">{ungradedReason}</p>
      )}

      {/* KPI Grid + Action cards — only when we have a waterfall */}
      {waterfall && (
        <>
          <MobileKpiGrid desktopCols="md:grid-cols-3">
            {waterfall.bottleneck ? (
              <KPICardV2
                label="Bottleneck"
                helpText={ON_TRACK_TILE_HELP.bottleneck}
                value={waterfall.bottleneck.label}
                subtitle={`${Math.round(waterfall.bottleneck.utilizationPercent)}% of the owner's capacity`}
                accent="warning"
                onClick={openBottleneck}
                noEvidence={openBottleneck ? undefined : 'The bottleneck stage is not in this plan\'s stage list, so its candidates cannot be listed.'}
              />
            ) : (
              <KPICardV2
                label="Bottleneck"
                helpText={ON_TRACK_TILE_HELP.bottleneck}
                value={isUngraded ? NA : 'None'}
                subtitle={isUngraded ? 'Capacity unknown for a stage' : 'No stage is near capacity'}
                accent={isUngraded ? 'muted' : 'success'}
                noEvidence={isUngraded
                  ? 'No bottleneck can be named while a stage\'s weekly capacity is unknown.'
                  : 'No stage runs near its owner\'s capacity, so there is no bottleneck stage to list.'}
              />
            )}
            <KPICardV2
              label="Effort left"
              helpText={ON_TRACK_TILE_HELP.effortLeft}
              value={totalEffort < 1 ? `${Math.round(totalEffort * 60)}m` : `${totalEffort.toFixed(0)}h`}
              subtitle="Across the stage plan"
              accent="muted"
              noEvidence="Modelled hours summed over the stages in the plan below, not a count of records."
            />
            <KPICardV2
              label="Open actions"
              helpText={ON_TRACK_TILE_HELP.openActions}
              value={String(waterfall.commitments.length)}
              subtitle={`${recruitingActions.length} recruiting · ${businessAsks.length} business`}
              accent="muted"
              noEvidence="The actions are listed in full just below this row."
            />
          </MobileKpiGrid>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <ActionCard commitments={recruitingActions} label="Recruiting actions" />
            <ActionCard commitments={businessAsks} label="Business asks" />
          </div>
        </>
      )}
    </div>
  );
}

// ===== SUB-COMPONENTS =====

/**
 * The selected req's title row: the one place the page names the req. Shared
 * with the "building the plan" skeleton so the title does not jump when the
 * plan lands.
 */
export function PlanReqTitle({ reqTitle, reqId, healthStatus, statusLine, hideName = false, children }: {
  reqTitle: string;
  /** The req's id: the title opens its role page (not when the title is for screen readers only). */
  reqId?: string;
  healthStatus?: ReqHealthStatus;
  statusLine?: string;
  /** The name is shown elsewhere (a phone's switcher): keep it for screen readers only, with its badges. */
  hideName?: boolean;
  /** Verdict and confidence badges, after the health badge. */
  children?: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <SectionTitle className={hideName ? 'sr-only' : 'min-w-0'} title={reqTitle}>
          {hideName ? reqTitle : <EntityLink kind="role" id={reqId} from="On-track plan">{reqTitle}</EntityLink>}
        </SectionTitle>
        <div className="flex flex-wrap items-center gap-2">
          <ReqHealthBadge status={healthStatus} hideActive />
          {children}
        </div>
      </div>
      {statusLine && (
        <p className="text-sm text-muted-foreground mt-1" data-testid="plan-status-line">{statusLine}</p>
      )}
    </div>
  );
}

const URGENCY_TONES: Record<string, ControlTone> = {
  immediate: 'destructive',
  near: 'warning',
  strategic: 'info',
};

const URGENCY_LABELS: Record<string, string> = {
  immediate: 'Now',
  near: 'Soon',
  strategic: 'Plan',
};

function ActionCard({
  commitments,
  label,
}: {
  commitments: Commitment[];
  label: string;
}) {
  return (
    <div className="bg-muted/30 border border-border/50 rounded-lg p-4">
      <LabelTitle className="mb-3">{label}</LabelTitle>
      {commitments.length > 0 ? (
        <div className="space-y-2">
          {commitments.map((c, i) => (
            <div key={c.id} className="flex items-start gap-2">
              <span className="text-muted-foreground text-xs tabular-nums min-w-[16px] pt-0.5">
                {i + 1}.
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-foreground">{c.action}</span>
                  {c.isOverdue ? (
                    <Badge tone="destructive">Overdue</Badge>
                  ) : (
                    <Badge tone={URGENCY_TONES[c.urgency] ?? 'neutral'}>
                      {URGENCY_LABELS[c.urgency] ?? ''}
                    </Badge>
                  )}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  {c.owner.type === 'recruiter' || c.owner.type === 'hm'
                    ? <EntityLink kind={c.owner.type} id={c.owner.id} from="On-track plan" className="text-muted-foreground">{c.owner.displayName}</EntityLink>
                    : c.owner.displayName} &middot; by {formatUTCDate(c.byDate)} &middot; {c.effortDescription}
                </div>
                {c.stageStatus === 'breaks' && (
                  <div className="text-destructive text-xs mt-1 font-medium">
                    Over capacity
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-sm text-muted-foreground">None needed</div>
      )}
    </div>
  );
}
