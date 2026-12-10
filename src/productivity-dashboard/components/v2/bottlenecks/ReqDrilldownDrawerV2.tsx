'use client';

/**
 * ReqDrilldownDrawerV2.tsx
 *
 * Stage performance, the worst breach and the candidates needing action for
 * one requisition. Shell, typography and footer actions come from the overlay
 * design system — see `components/common/overlay/README.md`.
 */

import React from 'react';
import { useRetainedOverlayValue } from '../../common/overlay/useRetainedOverlayValue';
import { AlertTriangle, User, ChevronRight } from 'lucide-react';
import { Badge, BUTTON, GlassDrawer, GreenhouseReqLink, STAT_LABEL } from '../../common';
import { StageDwellMetric, DEFAULT_SLA_POLICIES } from '../../../types/slaTypes';
import { EmptyStateTitle, LabelTitle } from '../HeadingsV2';
import { CandidateLabel, CandidateNamesScope } from '../common/CandidateLabel';
import { EntityLink } from '../common/EntityLink';
import { personLineProps, useReportingLinesOn } from '../common/personLine';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { formatHours, NA } from '../format';
import { DWELL_NOTE, INLINE_EVIDENCE_BUTTON, stageName, useDwellEvidence } from './dwellEvidence';

interface ReqDrilldownDrawerV2Props {
  isOpen: boolean;
  onClose: () => void;
  reqId: string;
  /** Company-facing req number (JR1234) when available. */
  reqNumber?: string | null;
  reqTitle: string;
  recruiterName: string | null;
  hiringManagerName: string | null;
  /** The ids the two names were looked up from, so each name opens its page. */
  recruiterId?: string | null;
  hiringManagerId?: string | null;
  daysOpen: number | null;
  dwellMetrics: StageDwellMetric[];
  onViewHMScorecard?: (hmId: string) => void;
  onCreateAction?: (reqId: string) => void;
}

/** A name in the drawer that opens its page: the drawer closes first. A name that is not a link leaves the drawer open. */
function LeaveWith({ onLeave, children }: { onLeave: () => void; children: React.ReactNode }) {
  return <span onClickCapture={(e) => { if (e.target instanceof Element && e.target.closest('button')) onLeave(); }}>{children}</span>;
}

/** Section header — one look for every block inside the overlay family. */
const SECTION_HEADER = 'mb-3 pb-2 border-b border-border/50';
/** `STAT_LABEL` is margin-free; this family sets its own spacing. */
const STAT_LABEL_ROW = `${STAT_LABEL} mb-1`;

function formatDate(date: Date | null): string {
  if (!date) return NA;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Median of a list of hour values. Returns null for an empty list — a req
 * with no breaches has no typical overage, and 0 would claim it was on time.
 *
 * The drawer used to sum breach_hours across every breached candidate, so a
 * 723-candidate req reported "4453.0d over SLA": a number no recruiter can
 * act on. The typical case (median) and the worst case are actionable.
 */
function medianHours(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function getStageStatus(dwellHours: number, slaHours: number, breached: boolean) {
  if (breached) {
    return {
      color: 'text-destructive',
      bg: 'bg-destructive-subtle',
      border: 'border-destructive/30',
      label: 'Breached',
    };
  }
  if (dwellHours > slaHours * 0.8) {
    return {
      color: 'text-warning',
      bg: 'bg-warning-subtle',
      border: 'border-warning/30',
      label: 'At Risk',
    };
  }
  return {
    color: 'text-success',
    bg: 'bg-success-subtle',
    border: 'border-success/30',
    label: 'On Track',
  };
}

export function ReqDrilldownDrawerV2(props: ReqDrilldownDrawerV2Props) {
  const retained = useRetainedOverlayValue(props.isOpen ? props : null);
  return retained ? <ReqDrilldownContent {...retained} isOpen={props.isOpen} onClose={props.onClose} /> : null;
}

function ReqDrilldownContent({
  isOpen,
  onClose,
  reqId,
  reqNumber,
  reqTitle,
  recruiterName,
  hiringManagerName,
  recruiterId,
  hiringManagerId,
  daysOpen,
  dwellMetrics,
  onViewHMScorecard,
  onCreateAction,
}: ReqDrilldownDrawerV2Props) {
  const { mask } = useMask();
  const { state } = useDashboard();
  const { openEvidence, sectionFor, sectionForRecords } = useDwellEvidence();
  const linesOn = useReportingLinesOn();
  const reqLabel = reqNumber || reqId;

  // The dwell metric carries only candidate_id. The ATS person id needed for
  // a Greenhouse deep link lives on the candidate record, so index it once
  // rather than scanning per row.
  const candidates = state.dataStore.candidates;
  const atsIdByCandidate = React.useMemo(() => {
    const map = new Map<string, string | null>();
    candidates.forEach((c) => map.set(c.candidate_id, c.ats_candidate_id ?? null));
    return map;
  }, [candidates]);

  // Sort metrics by entered_at
  const sortedMetrics = [...dwellMetrics].sort(
    (a, b) => a.entered_at.getTime() - b.entered_at.getTime()
  );

  // Calculate totals
  const totalBreaches = sortedMetrics.filter((m) => m.breached).length;
  // The typical overage on a breached candidate, not the sum of all of them.
  const medianBreachHours = medianHours(
    sortedMetrics.filter((m) => m.breached).map((m) => m.breach_hours)
  );
  const uniqueCandidates = new Set(sortedMetrics.map((m) => m.candidate_id)).size;

  // The candidate list: breached first, then by breach hours descending, ten
  // rows at most. Their ids are the page the name scope resolves.
  const shownMetrics = [...sortedMetrics]
    .sort((a, b) => {
      if (a.breached !== b.breached) return a.breached ? -1 : 1;
      return b.breach_hours - a.breach_hours;
    })
    .slice(0, 10);
  const shownCandidateIds = shownMetrics.map((m) => m.candidate_id);

  // Find the worst breach
  const worstBreach = sortedMetrics
    .filter((m) => m.breached)
    .sort((a, b) => b.breach_hours - a.breach_hours)[0];

  // Aggregate by stage for timeline
  const stageOrder = ['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL', 'OFFER'];
  const stageAggregates = sortedMetrics.reduce((acc, metric) => {
    const key = metric.stage_key;
    if (!acc[key]) {
      acc[key] = {
        stage_key: key,
        total_dwell_hours: 0,
        count: 0,
        breach_count: 0,
        // Every breached candidate's overage, kept as a list so the row can
        // report the typical and the worst case instead of a meaningless sum.
        breach_hours: [],
        owner_type: metric.attribution_owner_type,
      };
    }
    acc[key].total_dwell_hours += metric.dwell_hours;
    acc[key].count += 1;
    if (metric.breached) {
      acc[key].breach_count += 1;
      acc[key].breach_hours.push(metric.breach_hours);
    }
    return acc;
  }, {} as Record<string, { stage_key: string; total_dwell_hours: number; count: number; breach_count: number; breach_hours: number[]; owner_type: string }>);

  const sortedStages = Object.values(stageAggregates).sort((a, b) => {
    const aIndex = stageOrder.indexOf(a.stage_key);
    const bIndex = stageOrder.indexOf(b.stage_key);
    if (aIndex === -1 && bIndex === -1) return a.stage_key.localeCompare(b.stage_key);
    if (aIndex === -1) return 1;
    if (bIndex === -1) return -1;
    return aIndex - bIndex;
  });

  const breachedCount = sortedMetrics.filter((m) => m.breached).length;

  /** Every breached stay on the req, or one stage's stays (all, and the breached). */
  const openStays = (stageKey?: string) => {
    if (stageKey) {
      const stays = sortedMetrics.filter((m) => m.stage_key === stageKey);
      const stageLabel = stageName(stageKey);
      openEvidence({
        title: `${reqLabel} · ${stageLabel}`,
        subtitle: 'Requisition',
        description: `Stage stays in ${stageLabel} on ${reqLabel} inside the selected window: those that passed the SLA, and all of them.`,
        sections: [
          sectionForRecords('breached', 'Breached', stays.filter((m) => m.breached)),
          sectionForRecords('all', 'Candidates', stays),
        ],
        note: DWELL_NOTE,
      });
      return;
    }
    openEvidence({
      title: `${reqLabel} · breaches`,
      subtitle: 'Requisition',
      description: `Stage stays on ${reqLabel} that passed their SLA inside the selected window; the median over SLA is taken across these rows.`,
      sections: [sectionForRecords('breaches', 'Breaches', sortedMetrics.filter((m) => m.breached))],
      note: DWELL_NOTE,
    });
  };

  /** The distinct candidates measured on the req, dated by their first measured stage entry. */
  const openCandidates = () => {
    const firstEntry = new Map<string, Date>();
    for (const m of sortedMetrics) {
      if (!firstEntry.has(m.candidate_id)) firstEntry.set(m.candidate_id, m.entered_at);
    }
    openEvidence({
      title: `${reqLabel} · candidates`,
      subtitle: 'Requisition',
      description: `Every candidate with a measured stage stay on ${reqLabel} inside the selected window, dated by their first measured stage entry.`,
      sections: [
        sectionFor(
          'candidates',
          'Candidates',
          [...firstEntry.entries()].map(([candidateId, at]) => ({ candidateId, at })),
          'First entered'
        ),
      ],
    });
  };

  const showHMScorecard = Boolean(
    worstBreach?.attribution_owner_id &&
      worstBreach.attribution_owner_type === 'HM' &&
      onViewHMScorecard
  );

  return (
    <GlassDrawer
      open={isOpen}
      title={reqTitle}
      subtitle="Requisition"
      description={<><GreenhouseReqLink reqId={reqId} reqNumber={reqNumber} /> · {daysOpen === null ? NA : `${daysOpen}d`} open · <LeaveWith onLeave={onClose}><EntityLink kind="role" id={reqId} from="Bottlenecks">Role page</EntityLink></LeaveWith></>}
      onClose={onClose}
      size="md"
      footer={
        showHMScorecard || onCreateAction ? (
          <>
            {showHMScorecard && (
              <button
                type="button"
                className={`${BUTTON.secondary} w-full md:w-auto`}
                onClick={() => onViewHMScorecard!(worstBreach.attribution_owner_id!)}
              >
                Open hiring manager
              </button>
            )}
            {onCreateAction && (
              <button
                type="button"
                className={`${BUTTON.primary} w-full md:w-auto`}
                onClick={() => onCreateAction(reqId)}
              >
                Create action
              </button>
            )}
          </>
        ) : undefined
      }
    >
      {/* Owners */}
      <div className="flex flex-wrap gap-2 text-sm">
        {recruiterName && (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-muted/30 border border-border/50">
            <User className="w-4 h-4 text-muted-foreground" />
            <span className="text-foreground"><LeaveWith onLeave={onClose}><EntityLink kind="recruiter" id={recruiterId} from="Bottlenecks">{mask(recruiterName)}</EntityLink></LeaveWith></span>
            <span className="text-xs text-muted-foreground">Recruiter</span>
          </div>
        )}
        {hiringManagerName && (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-muted/30 border border-border/50">
            <User className="w-4 h-4 text-muted-foreground" />
            <span className="text-foreground"><LeaveWith onLeave={onClose}><EntityLink kind="hm" id={hiringManagerId} from="Bottlenecks">{mask(hiringManagerName)}</EntityLink></LeaveWith></span>
            <span className="text-xs text-muted-foreground">Hiring manager</span>
          </div>
        )}
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
          <div className={STAT_LABEL_ROW}>Breaches</div>
          <button
            type="button"
            onClick={() => openStays()}
            aria-label={`Open the ${totalBreaches} breaches on this requisition`}
            className={`${INLINE_EVIDENCE_BUTTON} tabular-nums text-xl font-bold text-foreground`}
          >
            {totalBreaches}
          </button>
        </div>
        <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
          <div className={STAT_LABEL_ROW}>Median over SLA</div>
          <div className="tabular-nums text-xl font-bold text-foreground">
            {medianBreachHours === null ? NA : formatHours(medianBreachHours)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
          <div className={STAT_LABEL_ROW}>Candidates</div>
          <button
            type="button"
            onClick={openCandidates}
            aria-label={`Open the ${uniqueCandidates} candidates measured on this requisition`}
            className={`${INLINE_EVIDENCE_BUTTON} tabular-nums text-xl font-bold text-foreground`}
          >
            {uniqueCandidates}
          </button>
        </div>
      </div>

      {/* Stage Timeline */}
      <div>
        <LabelTitle className={SECTION_HEADER}>Stage performance</LabelTitle>
        {sortedStages.length === 0 ? (
          <div>
            <EmptyStateTitle className="text-sm mb-1">No measured stage</EmptyStateTitle>
            <p className="text-xs text-muted-foreground">
              No candidate on this requisition carries a stage timestamp.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {sortedStages.map((stage) => {
              const policy = DEFAULT_SLA_POLICIES.find((p) => p.stage_key === stage.stage_key);
              const slaHours = policy?.sla_hours ?? 72;
              const avgDwellHours = stage.total_dwell_hours / stage.count;
              const hasBreaches = stage.breach_count > 0;
              const stageMedianBreach = medianHours(stage.breach_hours);
              const status = getStageStatus(avgDwellHours, slaHours, hasBreaches);
              const percent = Math.min((avgDwellHours / slaHours) * 100, 150);

              return (
                <div
                  key={stage.stage_key}
                  className={`p-3 rounded-lg ${status.bg} border ${status.border}`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-foreground">
                        {stageName(stage.stage_key)}
                      </span>
                      {hasBreaches && (
                        <button
                          type="button"
                          onClick={() => openStays(stage.stage_key)}
                          aria-label={`Open the ${stage.breach_count} breached stays in ${stageName(stage.stage_key)}`}
                          className={INLINE_EVIDENCE_BUTTON}
                        >
                          <Badge tone="destructive">{stage.breach_count} breached</Badge>
                        </button>
                      )}
                    </div>
                    <span className={`tabular-nums font-semibold ${status.color}`}>
                      {formatHours(avgDwellHours)}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex-1 h-2 bg-muted/30 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          hasBreaches ? 'bg-destructive' : percent > 80 ? 'bg-warning' : 'bg-success'
                        }`}
                        style={{ width: `${Math.min(percent, 100)}%` }}
                      />
                    </div>
                    <span className="text-xs text-muted-foreground w-20 text-right tabular-nums">
                      SLA: {formatHours(slaHours)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between mt-2 text-xs text-muted-foreground">
                    <button
                      type="button"
                      onClick={() => openStays(stage.stage_key)}
                      aria-label={`Open the ${stage.count} stays in ${stageName(stage.stage_key)}`}
                      className={INLINE_EVIDENCE_BUTTON}
                    >
                      {stage.count} candidate{stage.count !== 1 ? 's' : ''}
                    </button>
                    {hasBreaches && stageMedianBreach !== null && (
                      <span className="text-destructive">
                        +{formatHours(stageMedianBreach)} median over · worst +
                        {formatHours(stage.breach_hours.reduce((maximum, hours) => Math.max(maximum, hours), -Infinity))}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Worst Breach Details */}
      {worstBreach && (
        <div>
          <LabelTitle className={SECTION_HEADER}>Worst breach</LabelTitle>
          <div className="p-3 rounded-lg bg-destructive-subtle border border-destructive/30">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <div className="text-sm font-semibold text-foreground">
                  {stageName(worstBreach.stage_key)}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  SLA: {worstBreach.sla_policy?.sla_hours ?? 72}h
                </p>
              </div>
              <div className="text-right">
                <div className="tabular-nums text-xl font-bold text-destructive">
                  +{formatHours(worstBreach.breach_hours)}
                </div>
                <p className="text-xs text-muted-foreground">over SLA</p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className={STAT_LABEL_ROW}>Entered</div>
                <p className="text-sm tabular-nums text-foreground">{formatDate(worstBreach.entered_at)}</p>
              </div>
              <div>
                <div className={STAT_LABEL_ROW}>Exited</div>
                <p className="text-sm tabular-nums text-foreground">
                  {worstBreach.exited_at ? formatDate(worstBreach.exited_at) : 'Still in stage'}
                </p>
              </div>
              <div>
                <div className={STAT_LABEL_ROW}>Duration</div>
                <p className="text-sm tabular-nums text-foreground">{formatHours(worstBreach.dwell_hours)}</p>
              </div>
              <div>
                <div className={STAT_LABEL_ROW}>Owner</div>
                <p className="text-sm text-foreground" {...personLineProps(worstBreach.attribution_owner_name ? worstBreach.attribution_owner_id : null, linesOn)}>
                  {worstBreach.attribution_owner_name ? mask(worstBreach.attribution_owner_name) : worstBreach.attribution_owner_type}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Candidates Needing Action */}
      {sortedMetrics.length > 0 && (
        <div>
          <LabelTitle className={SECTION_HEADER}>
            Candidates needing action ({breachedCount} of {sortedMetrics.length})
          </LabelTitle>
          <p className="text-xs text-muted-foreground mb-3">
            {breachedCount > 0
              ? `${breachedCount} candidate${breachedCount > 1 ? 's have' : ' has'} exceeded SLA. Review and take action to move them forward.`
              : 'All candidates are within SLA targets.'}
          </p>
          <CandidateNamesScope candidateIds={shownCandidateIds}>
          <div className="space-y-2 max-h-[300px] overflow-y-auto">
            {/* Breached candidates first, then others */}
            {shownMetrics
              .map((metric, index) => {
                const policy = DEFAULT_SLA_POLICIES.find((p) => p.stage_key === metric.stage_key);
                const slaHours = policy?.sla_hours ?? 72;
                const status = getStageStatus(metric.dwell_hours, slaHours, metric.breached);

                // Determine action needed based on stage and owner
                const actionNeeded = metric.breached
                  ? metric.attribution_owner_type === 'HM'
                    ? 'Follow up with HM for feedback'
                    : metric.attribution_owner_type === 'RECRUITER'
                      ? 'Schedule next step'
                      : 'Review and advance'
                  : 'On track';

                return (
                  <div
                    key={`${metric.candidate_id}-${metric.stage_key}-${index}`}
                    className={`p-3 rounded-lg ${metric.breached ? 'bg-destructive-subtle border border-destructive/20' : 'bg-muted/30 border border-border/50'}`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <User className={`w-4 h-4 flex-shrink-0 ${metric.breached ? 'text-destructive' : 'text-muted-foreground'}`} />
                        <CandidateLabel
                          candidateId={metric.candidate_id}
                          atsCandidateId={atsIdByCandidate.get(metric.candidate_id) ?? null}
                          className="text-sm font-medium text-foreground min-w-0"
                          from="Bottlenecks"
                          onOpenPage={onClose}
                        />
                        {metric.breached && (
                          <AlertTriangle className="w-4 h-4 text-destructive flex-shrink-0" />
                        )}
                      </div>
                      <span className={`tabular-nums text-sm font-semibold flex-shrink-0 ${status.color}`}>
                        {metric.breached ? `+${formatHours(metric.breach_hours)}` : formatHours(metric.dwell_hours)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded text-micro font-medium ${status.bg} ${status.color} border ${status.border}`}>
                          {stageName(metric.stage_key)}
                        </span>
                        {metric.is_reentry && (
                          <span className="text-micro text-warning">Re-entry #{metric.visit_number}</span>
                        )}
                      </div>
                      <span className="text-xs text-muted-foreground truncate" {...personLineProps(metric.attribution_owner_name ? metric.attribution_owner_id : null, linesOn)}>
                        {metric.attribution_owner_name ? mask(metric.attribution_owner_name) : metric.attribution_owner_type}
                      </span>
                    </div>
                    {metric.breached && (
                      <div className="mt-2 pt-2 border-t border-border/50">
                        <span className="text-xs text-warning flex items-center gap-1">
                          <ChevronRight className="w-4 h-4" />
                          {actionNeeded}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
          </CandidateNamesScope>
        </div>
      )}
    </GlassDrawer>
  );
}

export default ReqDrilldownDrawerV2;
