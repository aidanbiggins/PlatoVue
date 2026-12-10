/**
 * ExecBriefModal.tsx
 * Modal for generating and exporting Executive Briefs
 * See docs/plans/EXEC_REPORT_COMMAND_CENTER_BRIEF.md
 */

import React, { useState, useMemo, useCallback } from 'react';
import { useMask } from '../../../contexts/DataMaskingContext';
import {
  Download,
  Copy,
  FileText,
  Printer,
  Check,
  AlertCircle,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Info,
  ArrowUp,
  ArrowDown,
  Minus,
} from 'lucide-react';
import {
  ExecBriefOutreach,
  ExecReportFactPack,
  ExportFormat,
  SECTION_TITLES,
  BLOCKED_SECTION_COPY,
} from '../../../types/execReportTypes';
import type { ConfidenceSummary } from '../../../types/enrichmentTypes';
import {
  generateExecBriefMarkdown,
  generateExecBriefClipboard,
  generateDeterministicSummary,
  targetsFootnote,
  selectTopChanges,
  formatKPIValue,
  dedupeAndCapActions,
  formatDueText,
  getKpiConfidence,
  attentionReqLabel,
  attentionCandidateText,
  attentionGuidance,
  staleAttentionNote,
  scopeLine,
  maskScopeMeta,
  STALE_ATTENTION_LABEL,
} from '../../../services/execReportService';
import type { CapacityBriefSummary } from '../../../services/execReportService';
import type { WeeklyOutreachReport } from '../../../services/weeklyOutreachLine';
import { isScoredKPI } from '../../../types/commandCenterTypes';
import type { KPIStatus, SectionId } from '../../../types/commandCenterTypes';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../../components/ui/tooltip';
import { GlassModal, BUTTON } from '../../common';
import { Button, IconButton, Segmented } from '../../common/controls';
import { LabelTitle, TinyLabel, PanelTitle } from '../HeadingsV2';
import { NA } from '../format';
import { WeeklyHiringUpdate } from './WeeklyHiringUpdate';
import { OverlayEntityLink } from '../OverlayEntityLink';
import { PersonNameText } from '../common/personLine';
import type { WeeklyReportPackSources } from './WeeklyHiringUpdate';
import type { WeeklyHiringUpdatePack } from '../../../services/weeklyHiringUpdateService';

// ============================================
// RICH BRIEF PREVIEW — Section Renderers
// ============================================

const VERDICT_STYLES: Record<string, string> = {
  ON_TRACK: 'bg-success/10 text-success',
  AT_RISK: 'bg-warning/10 text-warning',
  OFF_TRACK: 'bg-destructive/10 text-destructive',
};

const VERDICT_LABELS: Record<string, string> = {
  ON_TRACK: 'On Track',
  AT_RISK: 'At Risk',
  OFF_TRACK: 'Off Track',
};

const KPI_BORDER: Record<KPIStatus, string> = {
  green: 'border-l-success',
  amber: 'border-l-warning',
  red: 'border-l-destructive',
  // No value or no benchmark: the row is uncoloured, not a failure.
  neutral: 'border-l-border',
};

const SEVERITY_BORDER: Record<string, string> = {
  critical: 'border-l-destructive',
  high: 'border-l-warning',
  medium: 'border-l-border',
};

const PRIORITY_STYLES: Record<string, string> = {
  P0: 'bg-destructive/10 text-destructive',
  P1: 'bg-warning/10 text-warning',
  P2: 'bg-muted text-muted-foreground',
};

function SectionLabel({ title }: { title: string }) {
  return (
    <TinyLabel className="mb-2.5">
      {title}
    </TinyLabel>
  );
}

function BlockedPlaceholder({ sectionId }: { sectionId: SectionId }) {
  const copy = BLOCKED_SECTION_COPY[sectionId];
  return (
    <div className="rounded-lg border border-dashed border-border bg-muted/20 px-4 py-3">
      <p className="text-sm text-muted-foreground italic">
        {copy.title} — {copy.reason}
      </p>
    </div>
  );
}

function KpiStatusDot({ status, scored }: { status: KPIStatus; scored: boolean }) {
  // A KPI with no value or no benchmark carries no status.
  if (!scored || status === 'neutral') return <span className="text-muted-foreground">&mdash;</span>;
  if (status === 'green') return <span className="text-success font-bold">&#10003;</span>;
  if (status === 'amber') return <span className="text-warning font-bold">&#9888;</span>;
  return <span className="text-destructive font-bold">&#10007;</span>;
}

/**
 * Last week's Juicebox outreach under What Changed: the brief's own sentence,
 * with the arrow its change carries. With `onOpen` it opens the week's
 * Juicebox rows in the shared drawer.
 */
function OutreachChangeLine({ outreach, onOpen }: { outreach: ExecBriefOutreach; onOpen?: () => void }) {
  const Arrow = outreach.change_direction === 'up' ? ArrowUp : outreach.change_direction === 'down' ? ArrowDown : Minus;
  const content = (
    <>
      <Arrow className="h-3.5 w-3.5 shrink-0 mt-1 text-muted-foreground" aria-hidden="true" />
      <span>{outreach.line}</span>
    </>
  );
  if (!onOpen) {
    return <p className="flex items-start gap-1.5 text-sm text-foreground" data-testid="brief-outreach-line">{content}</p>;
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="brief-outreach-line"
      className="flex w-full min-h-[44px] items-start gap-1.5 rounded-md px-1 py-1.5 text-left text-sm text-foreground outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      {content}
    </button>
  );
}

function RichBriefPreview({ factPack, capacitySummary, onOpenCapacity, confidenceSummary, onOutreachEvidence, onLeave }: {
  factPack: ExecReportFactPack;
  capacitySummary?: CapacityBriefSummary | null;
  onOpenCapacity?: () => void;
  confidenceSummary?: ConfidenceSummary | null;
  onOutreachEvidence?: (report: WeeklyOutreachReport) => void;
  /** Closes the dialog as a role's title opens the role page (on screen only; the exports are text). */
  onLeave?: () => void;
}) {
  const { on_track, attention, risk, changes } = factPack;
  const blockedIds = useMemo(
    () => new Set(factPack.export_meta.blocked_sections.map(b => b.section_id)),
    [factPack.export_meta.blocked_sections],
  );
  const isBlocked = (id: SectionId) => blockedIds.has(id);

  const summary = useMemo(() => generateDeterministicSummary(factPack), [factPack]);
  const topChanges = useMemo(() => selectTopChanges(changes.deltas, 3), [changes.deltas]);
  const { items: actionItems, overflow: actionOverflow } = useMemo(
    () => dedupeAndCapActions(attention.items, 5),
    [attention.items],
  );
  const staleNote = useMemo(
    () => staleAttentionNote(attention.stale_count ?? 0),
    [attention.stale_count],
  );
  const lowConfidenceKpiIds = useMemo(() => {
    const ids = new Set<string>();
    for (const kpi of on_track.kpis) {
      if (getKpiConfidence(kpi.id, confidenceSummary) === 'low') ids.add(kpi.id);
    }
    return ids;
  }, [on_track.kpis, confidenceSummary]);

  return (
    <div className="space-y-6">
      {/* ── 1. Top Line ── */}
      <div className="rounded-lg border border-border bg-card p-5">
        <div className="flex items-start gap-4">
          <span
            className={`shrink-0 px-3 py-1.5 rounded-md text-xs font-bold uppercase tracking-wide ${
              VERDICT_STYLES[on_track.verdict ?? ''] ?? 'bg-muted text-muted-foreground'
            }`}
          >
            {VERDICT_LABELS[on_track.verdict ?? ''] ?? NA}
          </span>
          <div className="flex-1 min-w-0">
            <PanelTitle className="text-base leading-snug">
              {summary.headline}
            </PanelTitle>
            <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
              {summary.summary}
            </p>
          </div>
        </div>
      </div>

      {/* ── 2. Scoreboard ── */}
      {isBlocked('cc_on_track') ? (
        <BlockedPlaceholder sectionId="cc_on_track" />
      ) : (
        <div>
          <SectionLabel title="Scoreboard" />
          <div className="overflow-x-auto scroll-fade-x rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/30">
                  <th scope="col" className="text-left py-2 pr-4 pl-4 text-xs text-muted-foreground font-medium">KPI</th>
                  <th scope="col" className="text-right py-2 px-3 text-xs text-muted-foreground font-medium">Value</th>
                  <th scope="col" className="text-right py-2 px-3 text-xs text-muted-foreground font-medium">Target</th>
                  <th scope="col" className="text-right py-2 px-3 text-xs text-muted-foreground font-medium">n</th>
                  <th scope="col" className="text-center py-2 pl-3 pr-4 text-xs text-muted-foreground font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {on_track.kpis.map((kpi) => {
                  const isLowConfidence = lowConfidenceKpiIds.has(kpi.id);
                  return (
                    <tr
                      key={kpi.id}
                      className={`border-l-[3px] ${KPI_BORDER[kpi.status]} border-b border-border last:border-b-0`}
                    >
                      <td className="py-2.5 pr-4 pl-3 text-sm text-foreground font-medium">
                        {kpi.label}
                        {isLowConfidence && (
                          <span
                            className="ml-1 text-warning font-bold"
                            title="Low confidence — underlying fields <50% complete in source data"
                            aria-label="Low confidence indicator"
                          >
                            *
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-foreground">
                        {formatKPIValue(kpi)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-muted-foreground">
                        {/* target === 0 means "no benchmark for this KPI", not
                            "the target is zero" — the markdown export already
                            renders it as an em dash, the preview showed "0 days". */}
                        {kpi.target > 0
                          ? formatKPIValue({ ...kpi, value: kpi.target, numerator: undefined, denominator: undefined })
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-muted-foreground">
                        {kpi.n ?? '—'}
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-center">
                        <KpiStatusDot status={kpi.status} scored={isScoredKPI(kpi)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Same caveat the markdown/PDF export carries, so a reader of the
              screen is not left thinking the targets are this org's own goals. */}
          <p className="mt-2 text-xs text-muted-foreground italic">
            {targetsFootnote(factPack)}
          </p>
          {lowConfidenceKpiIds.size > 0 && (
            <p className="mt-1 text-xs text-muted-foreground italic">
              <span className="text-warning font-bold">*</span>{' '}
              Low confidence — the underlying fields are &lt;50% complete in the source data. See Data Trust above.
            </p>
          )}
          {on_track.verdict_reason && (
            <p className="text-xs text-muted-foreground mt-2 italic">{on_track.verdict_reason}</p>
          )}
        </div>
      )}

      {/* ── 3. What Changed ── (Juicebox outreach is not an ATS date, so its
          line stands even when the week-over-week deltas cannot be computed) */}
      <div className="space-y-2">
      {isBlocked('cc_changes') ? (
        <BlockedPlaceholder sectionId="cc_changes" />
      ) : (
        <div>
          <SectionLabel title="What Changed" />
          {topChanges.length === 0 ? (
            <p className="text-sm text-muted-foreground italic">
              {/* Beside the outreach line, "no changes" would read as covering outreach too. */}
              {factPack.outreach ? 'No material pipeline changes this week.' : 'No material changes this week'}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {topChanges.map((delta, i) => (
                <span
                  key={i}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm ${
                    delta.material
                      ? 'border border-border bg-card text-foreground'
                      : 'bg-muted/50 text-muted-foreground'
                  }`}
                >
                  {delta.direction === 'up' ? (
                    <ArrowUp className="h-3.5 w-3.5 shrink-0" />
                  ) : delta.direction === 'down' ? (
                    <ArrowDown className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Minus className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{delta.label}</span>
                  <span className="tabular-nums font-semibold">{delta.magnitude}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      {factPack.outreach && <OutreachChangeLine outreach={factPack.outreach} onOpen={onOutreachEvidence ? () => onOutreachEvidence('brief') : undefined} />}
      </div>

      {/* ── 4. Risks ── */}
      {isBlocked('cc_risk') ? (
        <BlockedPlaceholder sectionId="cc_risk" />
      ) : risk.items.length > 0 ? (
        <div>
          <SectionLabel title={`At Risk (${risk.total_at_risk})`} />
          <div className="space-y-2">
            {risk.items.slice(0, 5).map((item) => (
              <div
                key={item.req_id}
                className={`border-l-[3px] ${SEVERITY_BORDER[item.severity] ?? 'border-l-border'} rounded-r-lg bg-card border border-border border-l-0 px-4 py-3`}
              >
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-foreground"><OverlayEntityLink kind="role" id={item.req_id} from="Command Center" onLeave={onLeave}>{item.req_title}</OverlayEntityLink></span>
                  <span className="text-xs text-muted-foreground">
                    {item.days_open === null ? 'open date unknown' : `${item.days_open}d open`} &middot; {item.failure_mode_label}
                  </span>
                </div>
                <p className="text-xs text-accent mt-1">{item.next_move}</p>
              </div>
            ))}
            {risk.total_at_risk > 5 && (
              <p className="text-xs text-muted-foreground italic">
                +{risk.total_at_risk - 5} more in app
              </p>
            )}
          </div>
        </div>
      ) : null}

      {/* ── 5. Actions Needed ── */}
      {isBlocked('cc_attention') ? (
        <BlockedPlaceholder sectionId="cc_attention" />
      ) : actionItems.length > 0 ? (
        <div>
          <SectionLabel title="Actions Needed" />
          <div className="space-y-1">
            {actionItems.map((item) => {
              const roleLabel =
                item.owner_type === 'HIRING_MANAGER' ? 'HM' :
                item.owner_type === 'RECRUITER' ? 'Recruiter' : 'TA Ops';
              const reqLabel = attentionReqLabel(item);
              const guidance = attentionGuidance(item);
              return (
                <div
                  key={item.action_id}
                  className={`flex flex-col gap-0.5 py-1.5 text-sm ${item.stale ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-1">
                    <span
                      className={`shrink-0 px-1.5 py-0.5 rounded text-micro font-bold uppercase tracking-wide ${
                        PRIORITY_STYLES[item.priority] ?? ''
                      }`}
                    >
                      {item.priority}
                    </span>
                    <span className="text-foreground">{item.title}</span>
                    {reqLabel && (
                      <span className="text-xs text-muted-foreground">· <OverlayEntityLink kind="role" id={item.req_id && item.req_id !== 'general' ? item.req_id : null} from="Command Center" onLeave={onLeave}>{reqLabel}</OverlayEntityLink></span>
                    )}
                    <span className="text-xs text-muted-foreground">· <PersonNameText name={item.owner_name}>{item.owner_name}</PersonNameText></span>
                    <span className="text-xs text-muted-foreground">· {attentionCandidateText(item)}</span>
                    <span className="text-xs text-muted-foreground">· {formatDueText(item.due_in_days)}</span>
                    <span className="shrink-0 ml-auto px-1.5 py-0.5 rounded bg-muted text-micro text-muted-foreground font-medium">
                      {roleLabel}
                    </span>
                  </div>
                  {item.stale && (
                    <span className="text-micro text-muted-foreground italic">
                      {STALE_ATTENTION_LABEL}
                    </span>
                  )}
                  {guidance && (
                    <span className="text-xs text-muted-foreground">{guidance}</span>
                  )}
                </div>
              );
            })}
            {actionOverflow > 0 && (
              <p className="text-xs text-muted-foreground italic mt-1">
                +{actionOverflow} more in app
              </p>
            )}
            {staleNote && (
              <p className="text-xs text-muted-foreground italic mt-1">{staleNote}</p>
            )}
          </div>
        </div>
      ) : null}

      {/* ── 5.5. Capacity Planning ── */}
      {capacitySummary?.hasData && (
        <div>
          <SectionLabel title="Capacity Planning" />
          <div className="rounded-lg border border-border bg-card p-4 space-y-3">
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <div>
                <span className="text-muted-foreground">Decided: </span>
                <span className="tabular-nums font-semibold text-foreground">{capacitySummary.decidedPct}%</span>
                <span className="text-xs text-muted-foreground ml-1">({capacitySummary.decidedCount}/{capacitySummary.totalDecisions})</span>
              </div>
              <div>
                <span className="text-muted-foreground">Accepted: </span>
                <span className="tabular-nums font-semibold text-foreground">{capacitySummary.acceptedPct}%</span>
                <span className="text-xs text-muted-foreground ml-1">({capacitySummary.acceptedCount}/{capacitySummary.totalDecisions})</span>
              </div>
              <div>
                <span className="text-muted-foreground">Relief: </span>
                <span className="tabular-nums font-semibold text-foreground">{capacitySummary.projectedReliefHrs}</span>
                <span className="text-xs text-muted-foreground ml-1">hrs/wk</span>
              </div>
              {capacitySummary.overdueFollowThrough > 0 && (
                <div>
                  <span className="text-warning">Overdue: </span>
                  <span className="tabular-nums font-semibold text-warning">{capacitySummary.overdueFollowThrough}</span>
                </div>
              )}
            </div>
            {capacitySummary.topAccepted.length > 0 && (
              <div className="space-y-1 text-sm">
                {capacitySummary.topAccepted.map((move, i) => (
                  <div key={i} className="text-foreground">
                    <span className="text-muted-foreground">{i + 1}.</span>{' '}
                    <span className="font-medium">{move.reqTitle}</span>
                    <span className="text-muted-foreground">: {move.fromName} → {move.toName}</span>
                  </div>
                ))}
              </div>
            )}
            {onOpenCapacity && (
              <button
                type="button"
                onClick={onOpenCapacity}
                className="min-h-[44px] text-xs text-accent hover:text-accent/80 transition-colors font-medium focus-visible:ring-2 focus-visible:ring-ring/50 outline-none rounded-lg"
              >
                Open in Capacity Planning →
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── 6. AI Insights (conditional) ── */}
      {factPack.ai_narration?.validated && (
        <div className="rounded-lg border border-accent/20 bg-accent/5 p-4">
          <div className="flex items-center gap-2 mb-2">
            <Sparkles className="h-4 w-4 text-accent" />
            <span className="text-sm font-semibold text-foreground">AI Insights</span>
          </div>
          {factPack.ai_narration.headline && (
            <LabelTitle className="mb-1">
              {factPack.ai_narration.headline}
            </LabelTitle>
          )}
          {factPack.ai_narration.executive_summary && (
            <p className="text-sm text-muted-foreground leading-relaxed">
              {factPack.ai_narration.executive_summary}
            </p>
          )}
          {factPack.ai_narration.key_asks && factPack.ai_narration.key_asks.length > 0 && (
            <div className="mt-3">
              <span className="text-xs text-muted-foreground font-medium">
                Key decisions:
              </span>
              <ol className="list-decimal list-inside mt-1 space-y-0.5">
                {factPack.ai_narration.key_asks.map((ask, i) => (
                  <li key={i} className="text-sm text-foreground">{ask}</li>
                ))}
              </ol>
            </div>
          )}
          {factPack.ai_narration.caveats && factPack.ai_narration.caveats.length > 0 && (
            <div className="mt-2 space-y-0.5">
              {factPack.ai_narration.caveats.map((caveat, i) => (
                <p key={i} className="text-xs text-muted-foreground italic">{caveat}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── 7. Footer ── */}
      <div className="border-t border-border pt-3 flex items-center justify-between text-xs text-muted-foreground">
        {/* The modal footer carries this line from md up; here it shows only
            on a phone, so the brief states its date once at every width. */}
        <span className="md:hidden">Generated by PlatoVue &middot; {formatDate(factPack.export_meta.generated_at)}</span>
        <span
          className={`md:ml-auto px-2 py-0.5 rounded-md font-semibold ${
            factPack.meta.confidence === 'HIGH' ? 'bg-success/10 text-success' :
            factPack.meta.confidence === 'MED' ? 'bg-warning/10 text-warning' :
            'bg-destructive/10 text-destructive'
          }`}
        >
          Confidence: {factPack.meta.confidence}
        </span>
      </div>
    </div>
  );
}

// ============================================
// EXEC BRIEF MODAL
// ============================================

interface ExecBriefModalProps {
  isOpen: boolean;
  onClose: () => void;
  factPack: ExecReportFactPack;
  aiEnabled?: boolean;
  onRequestAINarration?: () => Promise<void>;
  aiLoading?: boolean;
  /** Set when BYOK is enabled but AI validation failed */
  aiFallbackReason?: string;
  /** Capacity planning decision summary for the current week */
  capacitySummary?: CapacityBriefSummary | null;
  /** Navigate to capacity planning tab */
  onOpenCapacity?: () => void;
  /** Per-metric confidence summary from the enrichment pipeline. When
   *  provided, LOW-confidence scoreboard KPIs are annotated with a caveat. */
  confidenceSummary?: ConfidenceSummary | null;
  /** Second report mode. Omit it and the modal shows the TA Brief alone. */
  hiringUpdate?: WeeklyHiringUpdatePack | null;
  /** Source data for the hiring update's three-sheet .xlsx report pack. */
  hiringUpdateReportSources?: WeeklyReportPackSources | null;
  /** Opens last week's Juicebox rows behind a report's outreach line, one section per number it says. */
  onOutreachEvidence?: (report: WeeklyOutreachReport) => void;
}

/** Which report the modal is showing. The TA Brief stays the default. */
type ReportMode = 'ta-brief' | 'hiring-update';

export function ExecBriefModal({
  isOpen,
  onClose,
  factPack,
  aiEnabled = false,
  onRequestAINarration,
  aiLoading = false,
  aiFallbackReason,
  capacitySummary,
  onOpenCapacity,
  confidenceSummary,
  hiringUpdate,
  hiringUpdateReportSources,
  onOutreachEvidence,
}: ExecBriefModalProps) {
  const [mode, setMode] = useState<ReportMode>('ta-brief');
  const [selectedFormat, setSelectedFormat] = useState<ExportFormat>('markdown');
  const [copied, setCopied] = useState(false);
  const [showBlockedDetails, setShowBlockedDetails] = useState(false);
  const { mask, isMasked } = useMask();

  // Capacity Planning is the only brief section that carries person names.
  // buildCapacitySummary reads them straight off the recommendation, so with
  // privacy mode on the Capacity tab showed "Person_04213" while the brief —
  // and every markdown/PDF/clipboard export of it — still named the recruiter.
  const maskedCapacitySummary = useMemo(() => {
    if (!capacitySummary || !isMasked) return capacitySummary;
    return {
      ...capacitySummary,
      topAccepted: capacitySummary.topAccepted.map(move => ({
        ...move,
        fromName: mask(move.fromName, 'name'),
        toName: mask(move.toName, 'name'),
      })),
    };
  }, [capacitySummary, isMasked, mask]);

  // Actions Needed now names the owner of every row, so privacy mode has to
  // mask those names everywhere the brief is rendered — preview, markdown,
  // PDF and clipboard all read from this pack.
  const maskedFactPack = useMemo(() => {
    if (!isMasked) return factPack;
    return {
      ...factPack,
      attention: {
        ...factPack.attention,
        items: factPack.attention.items.map(item => ({
          ...item,
          owner_name: mask(item.owner_name, 'name'),
        })),
      },
      // The scope line names the filtered HM / recruiter, so it masks too.
      meta: { ...factPack.meta, scope: maskScopeMeta(factPack.meta.scope, n => mask(n, 'name')) },
    };
  }, [factPack, isMasked, mask]);

  // Generate markdown content
  const markdownContent = useMemo(() => {
    return generateExecBriefMarkdown(maskedFactPack, maskedCapacitySummary, confidenceSummary);
  }, [maskedFactPack, maskedCapacitySummary, confidenceSummary]);

  // Generate clipboard content
  const clipboardContent = useMemo(() => {
    return generateExecBriefClipboard(maskedFactPack);
  }, [maskedFactPack]);

  // One confidence for the whole brief: the pack's own (the floor of its
  // section gates), which the in-document footer and the Markdown export
  // already print. The header badge used to grade the brief a second way
  // (blocked sections + sample sizes) and could say HIGH over a footer
  // saying MED.
  const confidence = factPack.meta.confidence;

  // Handle copy to clipboard
  const handleCopy = useCallback(async () => {
    try {
      const content = selectedFormat === 'clipboard' ? clipboardContent : markdownContent;
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  }, [selectedFormat, clipboardContent, markdownContent]);

  // Handle download
  const handleDownload = useCallback(() => {
    const content = markdownContent;
    const filename = `ta-brief-${factPack.export_meta.org_name.toLowerCase().replace(/\s+/g, '-')}-${new Date().toISOString().split('T')[0]}.md`;

    const blob = new Blob([content], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [markdownContent, factPack.export_meta.org_name]);

  // Handle print (PDF via browser print)
  const handlePrint = useCallback(() => {
    // Create a print-friendly window with the markdown content
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;

    const htmlContent = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>TA Brief - ${escapeHTML(factPack.export_meta.org_name)}</title>
  <style>
    @page { margin: 0.6in; size: letter; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      line-height: 1.35;
      max-width: 100%;
      margin: 0;
      padding: 0;
      color: #1a1a1a;
      font-size: 11px;
    }
    h1 { font-size: 16px; border-bottom: 2px solid #d4a373; padding-bottom: 4px; margin: 0 0 6px 0; }
    h2 { font-size: 13px; color: #d4a373; margin: 10px 0 4px 0; }
    h3 { font-size: 12px; margin: 8px 0 3px 0; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; color: #555; }
    p { margin: 2px 0; }
    table { border-collapse: collapse; width: 100%; margin: 4px 0; font-size: 10px; }
    th, td { border: 1px solid #ddd; padding: 3px 6px; text-align: left; }
    th { background: #f5f5f5; font-weight: 600; }
    em { color: #888; font-size: 10px; }
    ul, ol { padding-left: 16px; margin: 2px 0; }
    li { margin: 1px 0; }
    hr { border: none; border-top: 1px solid #ddd; margin: 8px 0; }
    strong { font-weight: 600; }
    /* Collapse empty sections */
    h3:empty, p:empty { display: none; }
  </style>
</head>
<body>
  ${markdownToBasicHTML(markdownContent)}
</body>
</html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
    printWindow.onload = () => {
      printWindow.print();
    };
  }, [factPack.export_meta.org_name, markdownContent]);

  const blockedCount = factPack.export_meta.blocked_sections.length;
  const limitedCount = factPack.export_meta.limited_sections.length;
  // The hiring update carries its own windows, its own copy affordances and
  // no blocked/limited sections, so the brief's chrome is hidden for it.
  const showingHiringUpdate = mode === 'hiring-update' && !!hiringUpdate;

  return (
    <GlassModal
      open={isOpen}
      title={showingHiringUpdate ? 'Weekly hiring update' : 'Weekly TA Brief'}
      size="lg"
      align="top"
      onClose={onClose}
      icon={<FileText className="h-5 w-5 text-accent" />}
      description={
        <>
          <div>
            {factPack.export_meta.org_name} — {formatDate(factPack.export_meta.generated_at)}
          </div>
          {scopeLine(maskedFactPack) && (
            <div className="text-xs mt-0.5">{scopeLine(maskedFactPack)}</div>
          )}
        </>
      }
      // The report switch stays pinned under the title; on a phone the org
      // and scope lines scroll with the brief.
      toolbar={hiringUpdate ? (
        <Segmented
          ariaLabel="Report"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'ta-brief', label: 'TA Brief' },
            { value: 'hiring-update', label: 'Hiring update' },
          ]}
        />
      ) : undefined}
      footer={
        <>
          {/* The brief's own last line says the same; a phone keeps the row for the buttons. */}
          <p className="hidden text-xs text-muted-foreground md:block md:mr-auto md:self-center">
            Generated by PlatoVue • {formatDate(factPack.export_meta.generated_at)}
          </p>
          {!showingHiringUpdate && (
            <>
              <button type="button" onClick={handleCopy} className={BUTTON.secondary}>
                {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              {selectedFormat === 'pdf' ? (
                <button type="button" onClick={handlePrint} className={BUTTON.primary}>
                  <Printer className="h-4 w-4" />
                  Print / Save PDF
                </button>
              ) : (
                <button type="button" onClick={handleDownload} className={BUTTON.primary}>
                  <Download className="h-4 w-4" />
                  Download
                </button>
              )}
            </>
          )}
        </>
      }
    >
        {/* Single live region for AI narration status (always mounted so changes are announced) */}
        <div role="status" aria-live="polite" className="sr-only" data-testid="exec-brief-status">
          {aiLoading
            ? 'Generating AI narration'
            : aiFallbackReason
              ? `AI fallback used. ${aiFallbackReason}`
              : factPack.ai_narration?.validated
                ? 'AI narration ready'
                : ''}
        </div>

        {/* Status Bar */}
        {!showingHiringUpdate && (
        <div className="rounded-lg border border-border bg-muted/30 px-4 py-3 flex flex-wrap items-center justify-between gap-2 md:gap-4">
          {/* Confidence Badge */}
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground">Confidence</span>
            <span className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
              confidence === 'HIGH' ? 'bg-success/20 text-success' :
              confidence === 'MED' ? 'bg-warning/20 text-warning' :
              'bg-destructive/20 text-destructive'
            }`}>
              {confidence}
            </span>
          </div>

          {/* Data Window */}
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>Data window:</span>
            <span className="text-foreground tabular-nums">
              {formatDayRange(factPack.export_meta.data_window.start_date, factPack.export_meta.data_window.end_date)}
            </span>
            <span>({factPack.export_meta.data_window.days}d)</span>
          </div>

          {/* Sample Sizes */}
          {/* Cohort, not org totals: reqs the filters selected, hires inside
              the data window. */}
          <div className="flex items-center gap-3 text-xs">
            <span className="text-muted-foreground">
              <span className="text-foreground tabular-nums">{factPack.export_meta.sample_sizes.total_reqs}</span> reqs in scope
            </span>
            <span className="text-muted-foreground">
              <span className="text-foreground tabular-nums">{factPack.export_meta.sample_sizes.total_hires}</span> hires in window
            </span>
          </div>
        </div>
        )}

        {/* Blocked/Limited Sections Warning */}
        {!showingHiringUpdate && (blockedCount > 0 || limitedCount > 0) && (
          <div className="rounded-lg border border-border bg-warning/5 px-4 py-2">
            <button
              type="button"
              onClick={() => setShowBlockedDetails(!showBlockedDetails)}
              className="w-full min-h-[44px] flex items-center justify-between text-sm focus-visible:ring-2 focus-visible:ring-ring/50 outline-none rounded-lg"
            >
              <div className="flex items-center gap-2 text-warning">
                <AlertCircle className="h-4 w-4" />
                <span>
                  {blockedCount > 0 && `${blockedCount} section${blockedCount > 1 ? 's' : ''} blocked`}
                  {blockedCount > 0 && limitedCount > 0 && ', '}
                  {limitedCount > 0 && `${limitedCount} limited`}
                </span>
              </div>
              {showBlockedDetails ? (
                <ChevronUp className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              )}
            </button>
            {showBlockedDetails && (
              <div className="mt-2 space-y-1 text-xs">
                {factPack.export_meta.blocked_sections.map((blocked) => (
                  <div key={blocked.section_id} className="flex items-start gap-2 text-muted-foreground">
                    <span className="text-destructive">•</span>
                    <span>
                      <span className="text-sm text-foreground font-medium">{SECTION_TITLES[blocked.section_id]}</span>
                      {' — '}{blocked.reason}
                      <span className="text-warning ml-1">{blocked.repair_cta}</span>
                    </span>
                  </div>
                ))}
                {factPack.export_meta.limited_sections.map((limited) => (
                  <div key={limited.section_id} className="flex items-start gap-2 text-muted-foreground">
                    <span className="text-warning">•</span>
                    <span>
                      <span className="text-sm text-foreground font-medium">{SECTION_TITLES[limited.section_id]}</span>
                      {' — '}{limited.limitation}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* AI Enhancement Toggle (if BYOK enabled) */}
        {!showingHiringUpdate && aiEnabled && (
          <div className="rounded-lg border border-accent/20 bg-accent/5 px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-accent" />
              <span className="text-sm text-foreground">AI Enhancement</span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <IconButton aria-label="About AI narration">
                    <Info className="h-4 w-4" />
                  </IconButton>
                </TooltipTrigger>
                <TooltipContent side="right" className="max-w-xs">
                  AI rewrites the wording only. Every number is checked against the source data; a draft with an unverified number is discarded.
                </TooltipContent>
              </Tooltip>
            </div>
            {factPack.ai_narration?.validated ? (
              <span className="flex items-center gap-1.5 text-xs text-success">
                <Check className="h-3.5 w-3.5" />
                AI: On
              </span>
            ) : aiFallbackReason ? (
              <span className="flex items-center gap-1.5 text-xs text-warning">
                <AlertCircle className="h-3.5 w-3.5" />
                AI fallback used — {aiFallbackReason}
              </span>
            ) : (
              <Button
                size="sm"
                onClick={onRequestAINarration}
                loading={aiLoading}
                className="bg-accent/20 text-accent hover:bg-accent/30 border-0"
              >
                {aiLoading ? 'Generating…' : 'Enhance with AI'}
              </Button>
            )}
          </div>
        )}

        {/* Format Selection */}
        {!showingHiringUpdate && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">Format</span>
            <Segmented
              ariaLabel="Format"
              value={selectedFormat}
              onChange={setSelectedFormat}
              options={[
                { value: 'markdown', label: 'Markdown' },
                { value: 'pdf', label: 'PDF' },
                { value: 'clipboard', label: 'Summary' },
              ]}
            />
          </div>
        )}

        {/* Preview Panel */}
        <div>
          {showingHiringUpdate ? (
            <WeeklyHiringUpdate
              pack={hiringUpdate!}
              orgName={factPack.export_meta.org_name}
              reportSources={hiringUpdateReportSources}
              onOutreachEvidence={onOutreachEvidence ? () => onOutreachEvidence('update') : undefined}
              onLeave={onClose}
            />
          ) : selectedFormat === 'clipboard' ? (
            <div className="bg-card border border-border rounded-lg p-6">
              <pre className="whitespace-pre-wrap text-sm text-foreground font-mono leading-relaxed overflow-x-auto scroll-fade-x">
                {clipboardContent}
              </pre>
            </div>
          ) : (
            <RichBriefPreview
              onLeave={onClose}
              factPack={maskedFactPack}
              capacitySummary={maskedCapacitySummary}
              onOpenCapacity={onOpenCapacity}
              confidenceSummary={confidenceSummary}
              onOutreachEvidence={onOutreachEvidence}
            />
          )}
        </div>
    </GlassModal>
  );
}

/**
 * A YYYY-MM-DD range as the page writes it ("Jul 2 – Sep 30, 2026"). The keys
 * are calendar days, so they are read as local dates, never through UTC.
 */
function formatDayRange(start: string, end: string): string {
  const day = (key: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
  };
  const from = day(start);
  const to = day(end);
  if (!from || !to) return `${start} – ${end}`;
  const sameYear = from.getFullYear() === to.getFullYear();
  const fromText = from.toLocaleDateString('en-US', sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  const toText = to.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return `${fromText} – ${toText}`;
}

// Helper to format ISO date string
function formatDate(isoString: string): string {
  const date = new Date(isoString);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Escape the four characters that change meaning inside HTML. The print window
 * is built by string concatenation, so a req titled "Engineer <Contract>" or an
 * org named "Smith & Co" previously either vanished from the printed brief or
 * broke the surrounding markup.
 */
function escapeHTML(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Basic markdown to HTML converter for print
function markdownToBasicHTML(markdown: string): string {
  // Escape first: none of the markdown syntax this converter understands uses
  // &, < or >, so escaping up front cannot disturb the patterns below.
  return escapeHTML(markdown)
    // Headers
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    // Bold
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    // Italic/emphasis
    .replace(/_(.+?)_/g, '<em>$1</em>')
    // Tables (basic)
    .replace(/^\|(.+)\|$/gm, (match, content) => {
      const cells = content.split('|').map((c: string) => c.trim());
      const isHeader = cells.some((c: string) => /^-+$/.test(c));
      if (isHeader) return '';
      const tag = 'td';
      return `<tr>${cells.map((c: string) => `<${tag}>${c}</${tag}>`).join('')}</tr>`;
    })
    // Wrap table rows
    .replace(/(<tr>.*<\/tr>\n?)+/g, '<table>$&</table>')
    // Lists
    .replace(/^- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>')
    // Line breaks
    .replace(/\n\n/g, '</p><p>')
    .replace(/^(.+)$/gm, (match) => {
      if (match.startsWith('<')) return match;
      return match;
    })
    // Horizontal rule
    .replace(/^---$/gm, '<hr>')
    // Paragraphs
    .replace(/^(?!<[a-z])(.*\S.*)$/gm, '<p>$1</p>')
    // Clean up empty paragraphs
    .replace(/<p><\/p>/g, '')
    .replace(/<p>(<[hul])/g, '$1')
    .replace(/(<\/[hul][^>]*>)<\/p>/g, '$1');
}

export default ExecBriefModal;
