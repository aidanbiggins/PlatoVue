/**
 * ImportSummaryCard — V2 summary card shown after successful CSV import.
 *
 * Displays record counts, warnings, field coverage, repair suggestions,
 * and unmapped columns from the ImportSummary returned by importCSVs.
 */

import React, { useState } from 'react';
import {
  X,
  FileSpreadsheet,
  Users,
  CalendarClock,
  UserCog,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Lightbulb,
  HelpCircle,
  CheckCircle2,
} from 'lucide-react';
import { LabelTitle, TinyLabel } from './HeadingsV2';
import { Badge, Button, IconButton } from '../common/controls';
import type { ControlTone } from '../common/controls';
import type { ImportSummary, CoverageMetrics, RepairSuggestion } from '../../types/resilientImportTypes';

interface ImportSummaryCardProps {
  summary: ImportSummary;
  onDismiss: () => void;
  /** @deprecated Synthesis is now blocking — event count is always final in summary */
  liveEventCount?: number;
  /** @deprecated Synthesis is now blocking — coverage is always final in summary */
  liveCoverageMetrics?: CoverageMetrics | null;
  /** @deprecated Synthesis is now blocking — suggestions are always final in summary */
  liveRepairSuggestions?: RepairSuggestion[];
}

// ─── Coverage bar color by value ────────────────────────────────
function coverageColor(value: number): string {
  if (value >= 0.8) return 'bg-success';
  if (value >= 0.5) return 'bg-warning';
  return 'bg-destructive';
}

function coverageTextColor(value: number): string {
  if (value >= 0.8) return 'text-success';
  if (value >= 0.5) return 'text-warning';
  return 'text-destructive';
}

// ─── Priority pill tone ─────────────────────────────────────────
function priorityTone(priority: string): ControlTone {
  switch (priority) {
    case 'high': return 'destructive';
    case 'medium': return 'warning';
    default: return 'neutral';
  }
}

// ─── Record count item ──────────────────────────────────────────
function CountItem({ icon: Icon, count, label }: { icon: React.ElementType; count: number; label: string }) {
  return (
    <div className="flex items-center gap-2.5 p-2.5 rounded-md bg-muted/30">
      <Icon className="w-4 h-4 text-muted-foreground flex-shrink-0" />
      <div>
        <div className=" text-lg tabular-nums text-foreground leading-tight">
          {count.toLocaleString()}
        </div>
        <TinyLabel>{label}</TinyLabel>
      </div>
    </div>
  );
}

// ─── Coverage row ───────────────────────────────────────────────
function CoverageRow({ label, value, isBoolean }: { label: string; value: number; isBoolean?: boolean }) {
  const pct = Math.round(value * 100);
  return (
    <div className="flex items-center gap-3">
      <div className="w-32 flex-shrink-0 text-xs text-muted-foreground truncate">{label}</div>
      <div className="flex-1 h-1.5 rounded-full bg-muted/50 overflow-hidden">
        <div
          className={`h-full rounded-full transition-[width] ${coverageColor(value)}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className={`w-20 text-right text-xs tabular-nums ${coverageTextColor(value)}`}>
        {isBoolean ? (value >= 1 ? 'Available' : 'Missing') : `${pct}%`}
      </div>
    </div>
  );
}

// ─── Main component ─────────────────────────────────────────────
export function ImportSummaryCard({ summary, onDismiss, liveEventCount, liveCoverageMetrics, liveRepairSuggestions }: ImportSummaryCardProps) {
  const [showWarningDetails, setShowWarningDetails] = useState(false);
  const { counts, warnings, unmappedColumns } = summary;

  // Use live overrides if provided (backward compat), but synthesis is now blocking
  // so summary values are always final.
  const effectiveEventCount = liveEventCount ?? counts.events;
  const effectiveCoverage = liveCoverageMetrics ?? summary.coverageMetrics;
  const effectiveRepairSuggestions = liveRepairSuggestions ?? summary.repairSuggestions;

  const totalRecords = counts.requisitions + counts.candidates + effectiveEventCount + counts.users;
  const topSuggestions = [...effectiveRepairSuggestions]
    .sort((a, b) => {
      const order = { high: 0, medium: 1, low: 2 };
      return (order[a.priority] ?? 3) - (order[b.priority] ?? 3);
    })
    .slice(0, 3);

  return (
    <div className="glass-panel p-4 mb-4" data-testid="import-summary-card">
      {/* Header */}
      <div className="flex items-center justify-between mb-3 pb-2 border-b border-border/50">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-success" />
          <LabelTitle>Import summary</LabelTitle>
          <span className="text-xs text-muted-foreground">
            {totalRecords.toLocaleString()} records loaded
          </span>
        </div>
        <IconButton onClick={onDismiss} aria-label="Dismiss import summary">
          <X className="w-4 h-4" />
        </IconButton>
      </div>

      {/* Record Counts */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <CountItem icon={FileSpreadsheet} count={counts.requisitions} label="Requisitions" />
        <CountItem icon={Users} count={counts.candidates} label="Candidates" />
        <CountItem icon={CalendarClock} count={effectiveEventCount} label="Events" />
        <CountItem icon={UserCog} count={counts.users} label="Users" />
      </div>

      {/* Partial persist failure */}
      {summary.persistPartialFailure && (
        <div className="border-t border-border/30 pt-3 mt-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-destructive flex-shrink-0" />
            <span className="text-sm text-destructive font-medium">
              Some events failed to save to the database
            </span>
          </div>
          <div className="text-xs text-muted-foreground mt-1">
            Events are loaded locally but may not persist across sessions. Re-import to retry.
          </div>
        </div>
      )}

      {/* Warnings */}
      {warnings.total > 0 && (
        <div className="border-t border-border/30 pt-3 mt-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-warning flex-shrink-0" />
            <span className="text-sm text-warning font-medium">
              {warnings.total} {warnings.total === 1 ? 'warning' : 'warnings'}
            </span>
            {warnings.samples.length > 0 && (
              <Button
                variant="ghost"
                icon={showWarningDetails ? ChevronUp : ChevronDown}
                onClick={() => setShowWarningDetails(prev => !prev)}
                className="px-2 text-xs"
                aria-label={showWarningDetails ? 'Hide warning details' : 'Show warning details'}
                aria-expanded={showWarningDetails}
              >
                {showWarningDetails ? 'Hide' : 'Details'}
              </Button>
            )}
          </div>

          {/* Candidate names: one line, above the warnings */}
          {summary.names && summary.names.found > 0 && (
            <p className="text-xs text-muted-foreground mb-1.5" data-testid="import-names-line">
              {summary.names.leftOut
                ? `Candidate names: ${summary.names.found.toLocaleString()} left out. They are not recoverable from this import.`
                : summary.names.failed > 0
                  ? `Candidate names: ${summary.names.stored.toLocaleString()} stored in the protected name store, ${summary.names.failed.toLocaleString()} could not be stored.`
                  : `Candidate names: ${summary.names.stored.toLocaleString()} stored in the protected name store${summary.names.skipped > 0 ? ` (${summary.names.skipped.toLocaleString()} unchanged or skipped)` : ''}.`}
            </p>
          )}

          {/* Warning entity breakdown */}
          <div className="flex gap-3 mt-1.5 text-xs text-muted-foreground">
            {warnings.byEntity.requisitions > 0 && <span>Reqs: {warnings.byEntity.requisitions}</span>}
            {warnings.byEntity.candidates > 0 && <span>Cands: {warnings.byEntity.candidates}</span>}
            {warnings.byEntity.events > 0 && <span>Events: {warnings.byEntity.events}</span>}
            {warnings.byEntity.users > 0 && <span>Users: {warnings.byEntity.users}</span>}
          </div>

          {/* Expandable samples */}
          {showWarningDetails && warnings.samples.length > 0 && (
            <div className="mt-2 space-y-1 text-xs">
              {warnings.samples.map((s, i) => (
                <div key={i} className="flex gap-2 text-muted-foreground">
                  <span className="tabular-nums text-foreground/60 flex-shrink-0">Row {s.row}</span>
                  <span className="text-xs font-medium text-foreground/70 flex-shrink-0">{s.field}</span>
                  <span className="truncate">{s.message}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Field Coverage */}
      {effectiveCoverage && (
        <div className="border-t border-border/30 pt-3 mt-3">
          <TinyLabel className="mb-2">Field coverage</TinyLabel>
          <div className="space-y-2">
            <CoverageRow label="Recruiter Assignment" value={effectiveCoverage.fieldCoverage['req.recruiter_id']} />
            <CoverageRow label="HM Assignment" value={effectiveCoverage.fieldCoverage['req.hiring_manager_id']} />
            <CoverageRow label="Stage Events" value={effectiveCoverage.flags.hasStageEvents ? 1 : 0} isBoolean />
            <CoverageRow label="Event Timestamps" value={effectiveCoverage.fieldCoverage['event.event_at']} />
            <CoverageRow label="Source Data" value={effectiveCoverage.fieldCoverage['cand.source']} />
            <CoverageRow label="Terminal Dates" value={effectiveCoverage.flags.hasTerminalTimestamps ? 1 : 0} isBoolean />
          </div>
        </div>
      )}

      {/* Repair Suggestions */}
      {topSuggestions.length > 0 && (
        <div className="border-t border-border/30 pt-3 mt-3">
          <div className="flex items-center gap-1.5 mb-2">
            <Lightbulb className="w-3.5 h-3.5 text-muted-foreground" />
            <TinyLabel>Suggestions</TinyLabel>
          </div>
          <div className="space-y-2">
            {topSuggestions.map(s => (
              <div key={s.id} className="flex items-start gap-2 text-xs">
                <Badge tone={priorityTone(s.priority)} className="font-semibold uppercase flex-shrink-0">
                  {s.priority}
                </Badge>
                <div>
                  <div className="text-xs text-foreground font-medium">{s.title}</div>
                  <div className="text-muted-foreground">{s.impact}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Unmapped Columns */}
      {unmappedColumns.length > 0 && (
        <div className="border-t border-border/30 pt-3 mt-3">
          <div className="flex items-start gap-2 text-xs">
            <HelpCircle className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0 mt-0.5" />
            <div>
              <span className="text-muted-foreground">Unmapped columns: </span>
              <span className="tabular-nums text-foreground/70">
                {unmappedColumns.join(', ')}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default ImportSummaryCard;
