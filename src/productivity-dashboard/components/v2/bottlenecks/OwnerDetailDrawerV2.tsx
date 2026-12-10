'use client';

/**
 * OwnerDetailDrawerV2
 *
 * Which SLA breaches belong to one owner (recruiter / HM / ops), broken down
 * by stage and by requisition. Shell, typography and footer actions come from
 * the overlay design system — see `components/common/overlay/README.md`.
 */

import React from 'react';
import { useRetainedOverlayValue } from '../../common/overlay/useRetainedOverlayValue';
import { FileText, ChevronRight } from 'lucide-react';
import { BUTTON, GlassDrawer, STAT_LABEL } from '../../common';
import { OwnerBreachSummary, SlaOwnerType, StageDwellMetric } from '../../../types/slaTypes';
import { Requisition } from '../../../types/entities';
import { EmptyStateTitle, LabelTitle } from '../HeadingsV2';
import { formatHours, NA } from '../format';
import { EntityLink } from '../common/EntityLink';
import { DWELL_NOTE, INLINE_EVIDENCE_BUTTON, medianHours, stageName, useDwellEvidence } from './dwellEvidence';

interface OwnerDetailDrawerV2Props {
  isOpen: boolean;
  onClose: () => void;
  owner: OwnerBreachSummary | null;
  dwellMetrics: StageDwellMetric[];
  requisitions: Map<string, Requisition>;
  onReqClick?: (reqId: string) => void;
  onViewProfile?: (ownerId: string, ownerType: SlaOwnerType) => void;
}

function getOwnerTypeLabel(ownerType: SlaOwnerType): string {
  switch (ownerType) {
    case 'HM':
      return 'Hiring manager';
    case 'RECRUITER':
      return 'Recruiter';
    case 'OPS':
      return 'TA ops';
    default:
      // SlaOwnerType is a closed union; this arm is unreachable in practice.
      return NA;
  }
}

/** Section header — one look for every block inside the overlay family. */
const SECTION_HEADER = 'mb-3 pb-2 border-b border-border/50';
/** `STAT_LABEL` is margin-free; this family sets its own spacing. */
const STAT_LABEL_ROW = `${STAT_LABEL} mb-1`;

export function OwnerDetailDrawerV2(props: OwnerDetailDrawerV2Props) {
  const retained = useRetainedOverlayValue(props.isOpen && props.owner ? props : null);
  return retained ? <OwnerDetailContent {...retained} isOpen={props.isOpen} onClose={props.onClose} /> : null;
}

function OwnerDetailContent({
  isOpen,
  onClose,
  owner,
  dwellMetrics,
  requisitions,
  onReqClick,
  onViewProfile,
}: OwnerDetailDrawerV2Props) {
  const { openEvidence, sectionForRecords } = useDwellEvidence();
  if (!owner) return null;

  // Get breach metrics for this owner
  const ownerMetrics = dwellMetrics.filter(
    (m) => m.breached && m.attribution_owner_id === owner.owner_id
  );

  /** The breaches this owner holds — all of them, or one stage's. */
  const openBreaches = (stage?: string) => {
    const records = stage ? ownerMetrics.filter((m) => m.stage_key === stage) : ownerMetrics;
    openEvidence({
      title: stage ? `${owner.owner_name} · ${stageName(stage)}` : `${owner.owner_name} · breaches`,
      subtitle: 'SLA breach summary',
      description: stage
        ? `Stage stays in ${stageName(stage)} attributed to ${owner.owner_name} that passed their SLA inside the selected window.`
        : `Stage stays attributed to ${owner.owner_name} that passed their SLA inside the selected window; the median and the worst over SLA are taken across these rows.`,
      sections: [sectionForRecords('breaches', stage ? stageName(stage) : 'Breaches', records)],
      note: DWELL_NOTE,
    });
  };

  const ownerMedianHours = medianHours(ownerMetrics.map((m) => m.breach_hours));
  const ownerWorstHours = ownerMetrics.reduce((max, m) => Math.max(max, m.breach_hours), 0);

  // Group breaches by requisition
  const breachesByReq = new Map<string, StageDwellMetric[]>();
  for (const metric of ownerMetrics) {
    const existing = breachesByReq.get(metric.req_id) || [];
    existing.push(metric);
    breachesByReq.set(metric.req_id, existing);
  }

  // Calculate stage breakdown
  const stageBreakdown = new Map<string, { count: number; totalHours: number }>();
  for (const metric of ownerMetrics) {
    const existing = stageBreakdown.get(metric.stage_key) || { count: 0, totalHours: 0 };
    existing.count += 1;
    existing.totalHours += metric.breach_hours;
    stageBreakdown.set(metric.stage_key, existing);
  }

  const sortedStages = Array.from(stageBreakdown.entries())
    .sort((a, b) => b[1].count - a[1].count);

  const ownerLabel = getOwnerTypeLabel(owner.owner_type);

  return (
    <GlassDrawer
      open={isOpen}
      title={owner.owner_name}
      subtitle={ownerLabel}
      description={`${owner.breach_count} SLA breach${owner.breach_count === 1 ? '' : 'es'} across ${breachesByReq.size} requisition${breachesByReq.size === 1 ? '' : 's'}.`}
      onClose={onClose}
      size="md"
      footer={
        onViewProfile ? (
          <button
            type="button"
            className={`${BUTTON.primary} w-full md:w-auto`}
            onClick={() => onViewProfile(owner.owner_id, owner.owner_type)}
          >
            View {ownerLabel.toLowerCase()} profile
          </button>
        ) : undefined
      }
    >
      {/* Summary stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
          <div className={STAT_LABEL_ROW}>Breaches</div>
          <button
            type="button"
            onClick={() => openBreaches()}
            aria-label={`Open the ${owner.breach_count} breaches attributed to this owner`}
            className={`${INLINE_EVIDENCE_BUTTON} tabular-nums text-2xl font-bold text-foreground`}
          >
            {owner.breach_count}
          </button>
        </div>
        {/* The typical and the worst breach, not their sum (as the req drawer reports). */}
        <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
          <div className={STAT_LABEL_ROW}>Median over SLA</div>
          <div className="tabular-nums text-2xl font-bold text-foreground">
            {ownerMedianHours === null ? NA : formatHours(ownerMedianHours)}
          </div>
          {ownerMetrics.length > 0 && (
            <div className="mt-1 text-xs text-muted-foreground tabular-nums">
              worst {formatHours(ownerWorstHours)}
            </div>
          )}
        </div>
        <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
          <div className={STAT_LABEL_ROW}>Avg over</div>
          <div className="tabular-nums text-2xl font-bold text-foreground">
            {formatHours(owner.avg_breach_hours)}
          </div>
        </div>
      </div>

      {/* Stage Breakdown */}
      <div>
        <LabelTitle className={SECTION_HEADER}>Breaches by stage</LabelTitle>
        {sortedStages.length === 0 ? (
          <div>
            <EmptyStateTitle className="text-sm mb-1">No breached stage</EmptyStateTitle>
            <p className="text-xs text-muted-foreground">Nothing this owner holds has passed its SLA.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {sortedStages.map(([stage, data]) => {
              const percent = (data.count / owner.breach_count) * 100;
              return (
                <div key={stage} className="p-3 rounded-lg bg-muted/30 border border-border/50">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-medium text-foreground">{stageName(stage)}</span>
                    <button
                      type="button"
                      onClick={() => openBreaches(stage)}
                      aria-label={`Open the ${data.count} breaches in ${stageName(stage)}`}
                      className={`${INLINE_EVIDENCE_BUTTON} tabular-nums text-sm text-destructive`}
                    >
                      {data.count} breaches
                    </button>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex-1 h-2 bg-muted/30 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-destructive rounded-full"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                    <span className="text-xs text-muted-foreground w-16 text-right tabular-nums">
                      +{formatHours(data.totalHours)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Affected Requisitions */}
      <div>
        <LabelTitle className={SECTION_HEADER}>
          Affected requisitions ({breachesByReq.size})
        </LabelTitle>
        {breachesByReq.size === 0 ? (
          <div>
            <EmptyStateTitle className="text-sm mb-1">No affected requisition</EmptyStateTitle>
            <p className="text-xs text-muted-foreground">No open requisition carries a breach for this owner.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {Array.from(breachesByReq.entries())
              .sort((a, b) => b[1].length - a[1].length)
              .map(([reqId, metrics]) => {
                const req = requisitions.get(reqId);
                const totalBreachHours = metrics.reduce((sum, m) => sum + m.breach_hours, 0);
                const stages = [...new Set(metrics.map((m) => m.stage_key))];

                // The row opens the req's breaches; its title opens the role
                // page. The row's button covers the row, the title sits above it.
                return (
                  <div
                    key={reqId}
                    className="relative w-full min-h-[44px] p-3 rounded-lg bg-muted/30 border border-border/50 hover:bg-muted/50 transition-colors text-left"
                  >
                    <button
                      type="button"
                      onClick={() => onReqClick?.(reqId)}
                      aria-label={`${req?.req_title || reqId}: open its breaches`}
                      className="absolute inset-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    />
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <FileText className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                          <span className="text-sm font-medium text-foreground truncate">
                            <span
                              className="pointer-events-none relative [&_button]:pointer-events-auto"
                              onClickCapture={(e) => { if (e.target instanceof Element && e.target.closest('button')) onClose(); }}
                            >
                              <EntityLink kind="role" id={req ? reqId : null} from="Bottlenecks"><span className="min-w-0 truncate">{req?.req_title || reqId}</span></EntityLink>
                            </span>
                          </span>
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {stages.map(stageName).join(' → ')} · {metrics.length} breach{metrics.length !== 1 ? 'es' : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <span className="tabular-nums text-sm text-destructive">
                          +{formatHours(totalBreachHours)}
                        </span>
                        <ChevronRight className="w-4 h-4 text-muted-foreground" />
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        )}
      </div>
    </GlassDrawer>
  );
}

export default OwnerDetailDrawerV2;
