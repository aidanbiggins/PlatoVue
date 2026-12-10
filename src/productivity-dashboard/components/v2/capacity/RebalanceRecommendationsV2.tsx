/**
 * RebalanceRecommendationsV2
 *
 * Decision loop for rebalance recommendations: Accept / Reject / Defer
 * with required reasons, pilot metrics strip, and meeting-ready export.
 */

import type { CapacityVerdictKind } from '../../../services/capacityRebalancerService';
import React, { useState, useCallback, useId } from 'react';
import { REBALANCE_METRICS_TILE_HELP } from '../kpiTileHelp';
import {
  CheckCircle,
  MoveRight,
  XCircle,
  Clock,
  Download,
  Clipboard,
  Check,
  ChevronDown,
  ChevronUp,
  User,
  CalendarDays,
  CircleDot,
  StickyNote,
  FileText,
} from 'lucide-react';
import { RebalanceRecommendation } from '../../../types/capacityTypes';
import { getWorkloadStatus } from '../../../types/workloadTypes';
import { WORKLOAD_STATUS_TEXT } from '../workloadStatusTone';
import { NA } from '../format';
import { EntityLink } from '../common/EntityLink';
import { TinyLabel } from '../HeadingsV2';
import { KPICardV2 } from '../KPICardV2';
import { Badge, Button, Field, Input, Notice, Segmented, Textarea } from '../../common/controls';
import type { ControlTone } from '../../common/controls';
import type {
  RebalanceDecision,
  RebalanceDecisionStatus,
  RebalanceDecisionMetrics,
  FollowThroughSummary,
  FollowThroughStatus,
  FollowThroughBucket,
} from '../../../types/rebalanceDecisionTypes';

// ===== PROPS =====

interface RebalanceRecommendationsV2Props {
  recommendations: RebalanceRecommendation[];
  decisions: Record<string, RebalanceDecision>;
  onDecide: (rec: RebalanceRecommendation, status: RebalanceDecisionStatus, reason: string | null) => void;
  onExportCSV: () => void;
  onCopyAgenda: () => Promise<boolean>;
  metrics: RebalanceDecisionMetrics | null;
  privacyMode?: 'normal' | 'anonymized';
  /** The hours verdict (the same one the Rebalancer page reads); picks the empty-state wording. */
  verdictKind?: CapacityVerdictKind;
  /** Too few reqs name a recruiter for the ranker to say anything; the empty state says so. */
  insufficientRecruiterData?: boolean;
  /** Map of recommendation reqId -> decision_id for lookup */
  recToDecisionId: Record<string, string>;
  onUpdateFollowThrough?: (decisionId: string, update: Partial<Pick<RebalanceDecision, 'owner' | 'due_date' | 'follow_through_status' | 'follow_through_note'>>) => void;
  followThroughSummary?: FollowThroughSummary | null;
  /** A follow-through count opens the accepted moves it counted. */
  onOpenFollowThrough?: (bucket: FollowThroughBucket) => void;
  onOpenMeetingPack?: () => void;
  /**
   * A phone: Meeting pack, Export CSV and Copy agenda live in the page
   * header's ⋯ menu, not above the moves; the moves come first and run with
   * the page (no box scrolling inside it), with the decision stats under them.
   */
  toolsInMenu?: boolean;
}

// ===== HELPERS =====

const formatUtilization = (util: number) => `${Math.round(util * 100)}%`;

/** A recruiter's utilization in the capacity model's own status colour. */
function getUtilColor(util: number) {
  return WORKLOAD_STATUS_TEXT[getWorkloadStatus(util)];
}

const STATUS_STYLES: Record<RebalanceDecisionStatus, { border: string; tone: ControlTone; label: string }> = {
  ACCEPTED: { border: 'border-l-4', tone: 'success', label: 'Accepted' },
  REJECTED: { border: 'border-l-4', tone: 'destructive', label: 'Rejected' },
  DEFERRED: { border: 'border-l-4', tone: 'warning', label: 'Deferred' },
  PENDING: { border: '', tone: 'neutral', label: '' },
};

function getStatusBorderColor(status: RebalanceDecisionStatus): string {
  switch (status) {
    case 'ACCEPTED': return 'hsl(var(--success))';
    case 'REJECTED': return 'hsl(var(--destructive))';
    case 'DEFERRED': return 'hsl(var(--warning))';
    default: return 'transparent';
  }
}

// ===== DECISION METRICS STRIP =====

function DecisionMetricsStrip({ metrics }: { metrics: RebalanceDecisionMetrics }) {
  const items = [
    {
      label: 'Decided',
      value: metrics.percent_decided !== null ? `${metrics.percent_decided}%` : NA,
      detail: `${metrics.sample_sizes.total_decided}/${metrics.sample_sizes.total_shown}`,
    },
    {
      label: 'Accepted',
      value: metrics.percent_accepted !== null ? `${metrics.percent_accepted}%` : NA,
      detail: `${metrics.sample_sizes.total_accepted} of decided`,
    },
    {
      label: 'Time to decide',
      value: metrics.median_time_to_decision_hours !== null
        ? metrics.median_time_to_decision_hours < 1
          ? `${Math.round(metrics.median_time_to_decision_hours * 60)}m`
          : `${metrics.median_time_to_decision_hours}h`
        : NA,
      detail: 'median',
    },
    {
      label: 'Load accuracy',
      value: metrics.median_predicted_vs_realized_delta !== null
        ? `${Math.round(metrics.median_predicted_vs_realized_delta * 100)}pp`
        : NA,
      detail: metrics.sample_sizes.realized_pairs > 0
        ? `${metrics.sample_sizes.realized_pairs} pairs`
        : 'no data yet',
    },
  ];

  // Add balance improvement card when spread data is available
  if (metrics.spread_baseline_stddev !== null && metrics.spread_projected_stddev !== null) {
    const improvementPct = metrics.spread_baseline_stddev > 0
      ? Math.round((1 - metrics.spread_projected_stddev / metrics.spread_baseline_stddev) * 1000) / 10
      : 0;
    items.push({
      label: 'Balance improv.',
      value: improvementPct > 0 ? `${improvementPct}%` : improvementPct === 0 ? '0%' : `${improvementPct}%`,
      detail: `stddev ${(metrics.spread_baseline_stddev * 100).toFixed(0)}→${(metrics.spread_projected_stddev * 100).toFixed(0)}pp`,
    });
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
      {items.map(item => (
        <KPICardV2
          key={item.label}
          label={item.label}
          helpText={REBALANCE_METRICS_TILE_HELP}
          value={item.value}
          subtitle={item.detail}
          accent="muted"
          noEvidence="Pilot metrics count the decisions logged on this screen — accepted, rejected, deferred, and how fast — not candidates. There are no candidate rows behind them."
        />
      ))}
    </div>
  );
}

// ===== REASON INPUT PANEL =====

function ReasonInputPanel({
  pendingAction,
  onConfirm,
  onCancel,
}: {
  pendingAction: 'REJECTED' | 'DEFERRED';
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  const reasonId = useId();
  const isValid = reason.trim().length >= 10;
  const label = pendingAction === 'REJECTED' ? 'rejection' : 'deferral';

  return (
    <div className="px-4 pb-4 pt-2 border-t border-border/30 bg-muted/20">
      <Field label={<>Reason for {label}</>} htmlFor={reasonId} required>
        <Textarea
          id={reasonId}
          value={reason}
          onChange={e => setReason(e.target.value)}
          placeholder={`Why are you ${pendingAction === 'REJECTED' ? 'rejecting' : 'deferring'} this recommendation?`}
          rows={2}
          autoFocus
        />
      </Field>
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 mt-2">
        <span className={`text-micro tabular-nums ${isValid ? 'text-muted-foreground' : 'text-destructive'}`}>
          {reason.trim().length}/10 chars min
        </span>
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => onConfirm(reason.trim())} disabled={!isValid}>
            Confirm
          </Button>
        </div>
      </div>
    </div>
  );
}

// ===== DECISION BUTTON GROUP =====

function DecisionButtonGroup({
  onAccept,
  onReject,
  onDefer,
  oneRow = false,
}: {
  onAccept: () => void;
  onReject: () => void;
  onDefer: () => void;
  /** A phone: the three side by side, so a move card is not three rows of buttons. */
  oneRow?: boolean;
}) {
  return (
    <div className={oneRow ? 'flex gap-2 px-4 pb-4' : 'flex flex-col sm:flex-row gap-2 px-4 pb-4'}>
      <button
        type="button"
        onClick={onAccept}
        className="flex-1 min-h-[44px] rounded-lg text-xs font-medium bg-success/10 text-success hover:bg-success/20 border border-success/20 transition-colors flex items-center justify-center gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" />
        Accept
      </button>
      <button
        type="button"
        onClick={onReject}
        className="flex-1 min-h-[44px] rounded-lg text-xs font-medium bg-destructive/10 text-destructive hover:bg-destructive/20 border border-destructive/20 transition-colors flex items-center justify-center gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
        Reject
      </button>
      <button
        type="button"
        onClick={onDefer}
        className="flex-1 min-h-[44px] rounded-lg text-xs font-medium bg-warning/10 text-warning hover:bg-warning/20 border border-warning/20 transition-colors flex items-center justify-center gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
        Defer
      </button>
    </div>
  );
}

// ===== STATUS BADGE =====

function DecisionBadge({ status }: { status: RebalanceDecisionStatus }) {
  if (status === 'PENDING') return null;
  const style = STATUS_STYLES[status];
  return <Badge tone={style.tone}>{style.label}</Badge>;
}

// ===== FOLLOW-THROUGH PANEL =====

const FT_STATUS_OPTIONS: { value: FollowThroughStatus; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'done', label: 'Done' },
];

function FollowThroughPanel({
  decision,
  onUpdate,
}: {
  decision: RebalanceDecision;
  onUpdate: (update: Partial<Pick<RebalanceDecision, 'owner' | 'due_date' | 'follow_through_status' | 'follow_through_note'>>) => void;
}) {
  const [localOwner, setLocalOwner] = useState(decision.owner || '');
  const [localNote, setLocalNote] = useState(decision.follow_through_note || '');

  const currentStatus = decision.follow_through_status || 'open';

  return (
    <div className="px-4 pb-4 pt-2 border-t border-border/30 bg-muted/20 space-y-3">
      <TinyLabel>Follow-through</TinyLabel>

      {/* Owner + Due Date row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Field
          label={<span className="inline-flex items-center gap-1"><User className="w-3 h-3" aria-hidden="true" /> Owner</span>}
          htmlFor={`ft-owner-${decision.decision_id}`}
        >
          <Input
            id={`ft-owner-${decision.decision_id}`}
            type="text"
            value={localOwner}
            onChange={e => setLocalOwner(e.target.value)}
            onBlur={() => onUpdate({ owner: localOwner.trim() || null })}
            placeholder="Who owns this?"
          />
        </Field>
        <Field
          label={<span className="inline-flex items-center gap-1"><CalendarDays className="w-3 h-3" aria-hidden="true" /> Due date</span>}
          htmlFor={`ft-due-${decision.decision_id}`}
        >
          <Input
            id={`ft-due-${decision.decision_id}`}
            type="date"
            value={decision.due_date || ''}
            onChange={e => onUpdate({ due_date: e.target.value || null })}
          />
        </Field>
      </div>

      {/* Status toggle */}
      <div>
        <span className="text-xs font-medium text-muted-foreground flex items-center gap-1 mb-1">
          <CircleDot className="w-3 h-3" aria-hidden="true" /> Status
        </span>
        <Segmented
          ariaLabel="Follow-through status"
          fill
          options={FT_STATUS_OPTIONS}
          value={currentStatus}
          onChange={(next) => onUpdate({ follow_through_status: next })}
        />
      </div>

      {/* Note */}
      <div>
        <Field
          label={<span className="inline-flex items-center gap-1"><StickyNote className="w-3 h-3" aria-hidden="true" /> Note</span>}
          htmlFor={`ft-note-${decision.decision_id}`}
        >
          <Textarea
            id={`ft-note-${decision.decision_id}`}
            value={localNote}
            onChange={e => setLocalNote(e.target.value)}
            onBlur={() => onUpdate({ follow_through_note: localNote.trim() || null })}
            placeholder="Brief note on progress"
            rows={2}
          />
        </Field>
      </div>
    </div>
  );
}

// ===== FOLLOW-THROUGH SUMMARY STRIP =====

const FOLLOW_THROUGH_COUNTS: Array<{ bucket: FollowThroughBucket; words: string; tone: string }> = [
  { bucket: 'open', words: 'open', tone: 'text-muted-foreground' },
  { bucket: 'in_progress', words: 'in progress', tone: 'text-info' },
  { bucket: 'done', words: 'done', tone: 'text-success' },
  { bucket: 'overdue', words: 'overdue', tone: 'text-destructive font-medium' },
];

function FollowThroughSummaryStrip({ summary, onOpen }: { summary: FollowThroughSummary; onOpen?: (bucket: FollowThroughBucket) => void }) {
  const total = summary.open + summary.in_progress + summary.done;
  if (total === 0) return null;

  return (
    // On a phone each count is a 44px box, and the counts wrap in 44px rows
    // rather than run off the card.
    <div className="flex flex-wrap items-center gap-x-3 px-3 py-2 max-md:py-0 rounded-lg bg-muted/30 border border-border/50 text-xs mb-3">
      <span className="text-muted-foreground font-medium">Follow-through:</span>
      {FOLLOW_THROUGH_COUNTS.map(({ bucket, words, tone }) => {
        const count = summary[bucket];
        if (count <= 0) return null;
        // Each count opens the moves it counted.
        return onOpen ? (
          <button
            key={bucket}
            type="button"
            onClick={() => onOpen(bucket)}
            aria-label={`Follow-through: ${count} ${words}. Open the moves`}
            className={`rounded-sm text-left tabular-nums ${tone} underline decoration-border decoration-dotted underline-offset-4 outline-none transition-colors hover:decoration-current focus-visible:ring-2 focus-visible:ring-ring/50 max-md:inline-flex max-md:min-h-[44px] max-md:min-w-[44px] max-md:items-center`}
          >
            {count} {words}
          </button>
        ) : (
          <span key={bucket} className={`tabular-nums ${tone}`}>{count} {words}</span>
        );
      })}
    </div>
  );
}

// ===== MAIN COMPONENT =====

export function RebalanceRecommendationsV2({
  recommendations,
  decisions,
  onDecide,
  onExportCSV,
  onCopyAgenda,
  metrics,
  privacyMode = 'normal',
  verdictKind = 'balanced',
  insufficientRecruiterData = false,
  recToDecisionId,
  onUpdateFollowThrough,
  followThroughSummary,
  onOpenFollowThrough,
  onOpenMeetingPack,
  toolsInMenu = false,
}: RebalanceRecommendationsV2Props) {
  // Track which card has an open reason panel
  const [openReasonCardId, setOpenReasonCardId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<'REJECTED' | 'DEFERRED' | null>(null);
  const [copiedAgenda, setCopiedAgenda] = useState(false);
  const [openFollowThroughId, setOpenFollowThroughId] = useState<string | null>(null);

  const getDisplayName = useCallback((name: string, type: 'from' | 'to') => {
    if (privacyMode === 'anonymized') {
      return type === 'from' ? 'Recruiter A' : 'Recruiter B';
    }
    return name;
  }, [privacyMode]);

  const handleAccept = useCallback((rec: RebalanceRecommendation) => {
    onDecide(rec, 'ACCEPTED', null);
    setOpenReasonCardId(null);
    setPendingAction(null);
  }, [onDecide]);

  const handleRejectClick = useCallback((reqId: string) => {
    setOpenReasonCardId(reqId);
    setPendingAction('REJECTED');
  }, []);

  const handleDeferClick = useCallback((reqId: string) => {
    setOpenReasonCardId(reqId);
    setPendingAction('DEFERRED');
  }, []);

  const handleReasonConfirm = useCallback((rec: RebalanceRecommendation, reason: string) => {
    if (pendingAction) {
      onDecide(rec, pendingAction, reason);
    }
    setOpenReasonCardId(null);
    setPendingAction(null);
  }, [onDecide, pendingAction]);

  const handleReasonCancel = useCallback(() => {
    setOpenReasonCardId(null);
    setPendingAction(null);
  }, []);

  const handleCopyAgenda = useCallback(async () => {
    const success = await onCopyAgenda();
    if (success) {
      setCopiedAgenda(true);
      setTimeout(() => setCopiedAgenda(false), 2000);
    }
  }, [onCopyAgenda]);

  // Check if any decisions exist (for showing metrics)
  const hasDecisions = Object.keys(decisions).length > 0;

  // No suggestion: one compact line, so the page does not hold a column open
  // for a card that has nothing to decide. "No moves needed" says what the
  // rebalancer found without claiming a team state the status badge owns.
  if (recommendations.length === 0) {
    if (insufficientRecruiterData) {
      return (
        <Notice compact tone="neutral" role="none" title="Not enough recruiter data">
          Too few requisitions name a recruiter to suggest moves.
        </Notice>
      );
    }
    if (verdictKind === 'moves') {
      return (
        <Notice compact tone="neutral" role="none" title="No move worth making">
          Some recruiters are over capacity and others have room, but no single req move beats its hand-over cost.
        </Notice>
      );
    }
    return (
      <Notice compact tone="success" role="none" title="No moves needed">
        No req is worth moving at the current workload spread.
      </Notice>
    );
  }

  // The decision stats: before the moves on a wider screen, after them on a
  // phone, where they are about past decisions and would push the moves down.
  const decisionStats = (
    <>
      {/* Pilot Metrics Strip */}
      {hasDecisions && metrics && (
        <DecisionMetricsStrip metrics={metrics} />
      )}

      {/* Follow-Through Summary Strip */}
      {followThroughSummary && (
        <FollowThroughSummaryStrip summary={followThroughSummary} onOpen={onOpenFollowThrough} />
      )}
    </>
  );

  return (
    <div className="space-y-3">
      {!toolsInMenu && decisionStats}

      {/* Export Controls (a phone has them in the header's ⋯ menu) */}
      {hasDecisions && !toolsInMenu && (
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          {onOpenMeetingPack && (
            <Button variant="secondary" icon={FileText} onClick={onOpenMeetingPack}>
              Meeting pack
            </Button>
          )}
          <Button variant="secondary" icon={Download} onClick={onExportCSV}>
            Export CSV
          </Button>
          <Button
            variant="secondary"
            icon={copiedAgenda ? Check : Clipboard}
            onClick={handleCopyAgenda}
          >
            {copiedAgenda ? 'Copied' : 'Copy Agenda'}
          </Button>
        </div>
      )}

      {/* Recommendation Cards */}
      <div className={toolsInMenu ? 'space-y-3' : 'space-y-3 max-h-[600px] overflow-y-auto pr-1 scrollbar-thin'}>
        {recommendations.map(rec => {
          const decisionId = recToDecisionId[rec.reqId];
          const decision = decisionId ? decisions[decisionId] : undefined;
          const status = decision?.status || 'PENDING';
          const isDecided = status !== 'PENDING';
          const isReasonOpen = openReasonCardId === rec.reqId;
          const borderColor = getStatusBorderColor(status);

          return (
            <div
              key={rec.reqId}
              className={`rounded-xl border border-border bg-card overflow-hidden transition-[opacity,border-color] duration-300 ${
                isDecided ? 'opacity-75' : ''
              } ${STATUS_STYLES[status].border}`}
              style={isDecided ? { borderLeftColor: borderColor } : undefined}
            >
              {/* Header */}
              <div className="px-4 py-3 border-b border-border/50">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <Badge tone="info" className="font-semibold tabular-nums">#{rec.rank}</Badge>
                      <span className="text-sm font-medium text-foreground truncate" title={rec.reqTitle}>
                        <EntityLink kind="role" id={rec.reqId} from="Capacity"><span className="min-w-0 truncate">{rec.reqTitle}</span></EntityLink>
                      </span>
                      {isDecided && (
                        <DecisionBadge status={status} />
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground line-clamp-2">
                      {rec.rationale}
                    </p>
                  </div>
                </div>
              </div>

              {/* Transfer Visualization */}
              <div className="px-4 py-3">
                <div className="flex items-center gap-2">
                  {/* From */}
                  <div className="flex-1 min-w-0">
                    <span className="block mb-1 text-xs font-medium text-muted-foreground">From</span>
                    <div className="text-sm font-medium text-foreground line-clamp-2" title={rec.fromRecruiterName}>
                      <EntityLink kind="recruiter" id={rec.fromRecruiterId} from="Capacity">{getDisplayName(rec.fromRecruiterName, 'from')}</EntityLink>
                    </div>
                    <span className={`text-xs font-semibold tabular-nums ${getUtilColor(rec.fromUtilization)}`}>
                      {formatUtilization(rec.fromUtilization)}
                    </span>
                  </div>

                  {/* Arrow */}
                  <div className="flex flex-col items-center gap-0.5 px-2 shrink-0">
                    <MoveRight className="w-4 h-4 text-muted-foreground/50" />
                    <span className="text-micro text-muted-foreground tabular-nums">{rec.demandImpact}h</span>
                  </div>

                  {/* To */}
                  <div className="flex-1 min-w-0 text-right">
                    <span className="block mb-1 text-xs font-medium text-muted-foreground">To</span>
                    <div className="text-sm font-medium text-foreground line-clamp-2" title={rec.toRecruiterName}>
                      <EntityLink kind="recruiter" id={rec.toRecruiterId} from="Capacity">{getDisplayName(rec.toRecruiterName, 'to')}</EntityLink>
                    </div>
                    <span className={`text-xs font-semibold tabular-nums ${getUtilColor(rec.toUtilization)}`}>
                      {formatUtilization(rec.toUtilization)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Decision Buttons (only shown when PENDING) */}
              {!isDecided && !isReasonOpen && (
                <DecisionButtonGroup
                  onAccept={() => handleAccept(rec)}
                  onReject={() => handleRejectClick(rec.reqId)}
                  onDefer={() => handleDeferClick(rec.reqId)}
                  oneRow={toolsInMenu}
                />
              )}

              {/* Reason Input Panel (shown when Reject/Defer clicked) */}
              {isReasonOpen && pendingAction && (
                <ReasonInputPanel
                  pendingAction={pendingAction}
                  onConfirm={(reason) => handleReasonConfirm(rec, reason)}
                  onCancel={handleReasonCancel}
                />
              )}

              {/* Decided reason display */}
              {isDecided && decision?.reason && (
                <div className="px-4 pb-3">
                  <p className="text-xs text-muted-foreground italic">
                    &ldquo;{decision.reason}&rdquo;
                  </p>
                </div>
              )}

              {/* Follow-through expand toggle (accepted only) */}
              {status === 'ACCEPTED' && decision && onUpdateFollowThrough && (
                <>
                  <button
                    type="button"
                    onClick={() => setOpenFollowThroughId(
                      openFollowThroughId === decision.decision_id ? null : decision.decision_id
                    )}
                    className="w-full min-h-[44px] flex items-center justify-between px-4 py-2 text-micro font-medium text-muted-foreground hover:text-foreground hover:bg-muted/30 transition-colors border-t border-border/30 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <span>
                      Follow-through
                      {decision.follow_through_status && decision.follow_through_status !== 'open' && (
                        <span className={`ml-1.5 ${decision.follow_through_status === 'done' ? 'text-success' : 'text-info'}`}>
                          ({decision.follow_through_status === 'in_progress' ? 'in progress' : decision.follow_through_status})
                        </span>
                      )}
                    </span>
                    {openFollowThroughId === decision.decision_id
                      ? <ChevronUp className="w-3.5 h-3.5" />
                      : <ChevronDown className="w-3.5 h-3.5" />
                    }
                  </button>
                  {openFollowThroughId === decision.decision_id && (
                    <FollowThroughPanel
                      decision={decision}
                      onUpdate={(update) => onUpdateFollowThrough(decision.decision_id, update)}
                    />
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      {toolsInMenu && decisionStats}
    </div>
  );
}

export default RebalanceRecommendationsV2;
