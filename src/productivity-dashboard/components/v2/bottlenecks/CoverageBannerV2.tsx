'use client';

// CoverageBannerV2.tsx
// Displays snapshot coverage status for SLA tracking (V2 version)

import React from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Info } from 'lucide-react';
import { SnapshotCoverage } from '../../../types/slaTypes';
import { Button } from '../../common/controls';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { formatDate, formatDateRange } from '../format';
import { eventCoverageIds, useDwellEvidence } from './dwellEvidence';

/**
 * Which measurement the coverage numbers describe: snapshot diffs (repeated
 * CSV uploads) or the event stream (ATS integrations, which have no snapshots).
 */
export type CoverageSource = 'snapshots' | 'events';

interface CoverageBannerV2Props {
  coverage: SnapshotCoverage;
  source?: CoverageSource;
  onImportClick?: () => void;
  onGenerateDemoSnapshots?: () => void;
  isDemo?: boolean;
  hasCandidateData?: boolean;
  /**
   * A phone's compact forms while tracking works (the warning, cannot-track
   * and no-data states always show the full card): `line` is the one fact
   * that says how much of the pipeline the stage medians cover, still opening
   * its candidates, above the stages; `details` is the rest (how it was timed,
   * the event count and the date span) as a footnote under the page.
   */
  compact?: 'line' | 'details';
}

type CoverageStatus = 'sufficient' | 'warning' | 'insufficient' | 'no_data';

function getCoverageStatus(coverage: SnapshotCoverage, source: CoverageSource): CoverageStatus {
  if (source === 'events') {
    if (coverage.event_count === 0) return 'no_data';
    if (coverage.is_sufficient) return 'sufficient';
    // Some stage history exists but not enough of the open pipeline is covered.
    return coverage.coverage_percent > 0 ? 'warning' : 'insufficient';
  }
  if (coverage.snapshot_count === 0) {
    return 'no_data';
  }
  if (!coverage.is_sufficient) {
    // Check severity
    if (coverage.snapshot_count < 2) {
      return 'insufficient';
    }
    return 'warning';
  }
  return 'sufficient';
}

/**
 * Neutral surface, one 4px left border carrying the status — the same card
 * standard the KPI tiles and breach cards use, instead of a saturated fill.
 */
function getStatusStyles(status: CoverageStatus): {
  borderColor: string;
  textClass: string;
  Icon: typeof CheckCircle2;
} {
  switch (status) {
    case 'sufficient':
      return {
        borderColor: 'hsl(var(--success))',
        textClass: 'text-success',
        Icon: CheckCircle2,
      };
    case 'warning':
      return {
        borderColor: 'hsl(var(--warning))',
        textClass: 'text-warning',
        Icon: AlertTriangle,
      };
    case 'insufficient':
      return {
        borderColor: 'hsl(var(--destructive))',
        textClass: 'text-destructive',
        Icon: XCircle,
      };
    case 'no_data':
    default:
      return {
        borderColor: 'hsl(var(--muted-foreground))',
        textClass: 'text-muted-foreground',
        Icon: Info,
      };
  }
}

export function CoverageBannerV2({
  coverage,
  source = 'snapshots',
  onImportClick,
  onGenerateDemoSnapshots,
  isDemo,
  hasCandidateData,
  compact,
}: CoverageBannerV2Props) {
  const isEventSource = source === 'events';
  const status = getCoverageStatus(coverage, source);
  const styles = getStatusStyles(status);
  // `sm` is 36px tall — under the touch floor, so a phone gets the 44px size.
  const buttonSize = useIsMobile() ? 'md' : 'sm';
  const { openCoverage } = useDwellEvidence();

  // Event coverage carries the candidates it counted; snapshot coverage counts
  // uploads, not people, so it has no rows to open.
  const ids = eventCoverageIds(coverage);

  const getMessage = (): { title: string; details: string } => {
    switch (status) {
      case 'sufficient':
        return {
          title: 'SLA tracking enabled',
          details: isEventSource
            ? `${coverage.coverage_percent.toFixed(0)}% of active candidates have a stage-entry event for their current stage (${coverage.event_count.toLocaleString()} stage events over ${coverage.day_span} days)`
            : `${coverage.coverage_percent.toFixed(0)}% coverage (${coverage.snapshot_count} snapshots over ${coverage.day_span} days)`,
        };
      case 'warning':
        return {
          title: 'Limited SLA data',
          details: coverage.insufficiency_reasons.join('. '),
        };
      case 'insufficient':
        return {
          title: 'Cannot track SLAs',
          details: coverage.insufficiency_reasons.join('. '),
        };
      case 'no_data':
      default:
        return {
          title: isEventSource ? 'No stage history available' : 'No snapshot data available',
          details: isEventSource
            ? 'Stage-entry events are needed to measure how long candidates wait in each stage'
            : 'Import data snapshots to enable SLA tracking',
        };
    }
  };

  const { title, details } = getMessage();
  // While tracking works, the stage-entry count (a button that opens the
  // candidates) and the event count with its dates already say what the
  // details sentence says, so it is not printed beside them.
  const showDetails = !(status === 'sufficient' && ids);
  const hasSpan = isEventSource ? coverage.event_count > 0 : coverage.snapshot_count > 0;
  const span = coverage.oldest_snapshot && coverage.newest_snapshot
    ? formatDateRange(coverage.oldest_snapshot, coverage.newest_snapshot)
    : `${formatDate(coverage.oldest_snapshot)} – ${formatDate(coverage.newest_snapshot)}`;

  if (compact === 'line' && status === 'sufficient') {
    return ids ? (
      <button
        type="button"
        onClick={() => openCoverage(coverage)}
        aria-label={`Open the ${ids.withEntry.length} of ${ids.active.length} active candidates with a start date for their stage`}
        className="mb-2 inline-flex min-h-[44px] items-center rounded-md px-1 -mx-1 text-left text-xs text-muted-foreground underline-offset-2 hover:underline hover:text-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <span>
          <span className="tabular-nums text-foreground">{ids.withEntry.length.toLocaleString()}</span>
          {' of '}
          <span className="tabular-nums text-foreground">{ids.active.length.toLocaleString()}</span>
          {' active candidates have a start date for their stage'}
        </span>
      </button>
    ) : (
      // Snapshot coverage counts uploads, not people: no rows to open.
      <p className="mb-3 text-xs text-muted-foreground">{details}</p>
    );
  }
  if (compact === 'details' && status === 'sufficient') {
    return (
      <div className="mt-4 space-y-1 text-xs text-muted-foreground">
        <p><span className="text-xs font-medium text-foreground">{title}.</span>{showDetails && <> {details}</>}</p>
        {hasSpan && (
          <p className="tabular-nums">
            {!isEventSource && <>{coverage.snapshot_count} snapshots · </>}
            {coverage.event_count.toLocaleString()} {isEventSource ? 'stage events' : 'events'} · {span}
          </p>
        )}
      </div>
    );
  }
  if (compact === 'details') return null;

  return (
    <div
      className="coverage-banner flex flex-col md:flex-row md:items-center md:justify-between gap-3 p-3 mb-4 rounded-lg border border-border/50 bg-muted/30"
      style={{ borderLeftWidth: '4px', borderLeftColor: styles.borderColor }}
    >
      <div className="flex items-center gap-3">
        <styles.Icon className={`w-5 h-5 ${styles.textClass}`} />
        <div>
          <div className={`font-semibold text-sm ${styles.textClass}`}>
            {title}
          </div>
          {showDetails && (
            <div className="text-xs text-muted-foreground mt-0.5">
              {details}
            </div>
          )}
          {ids && (
            <button
              type="button"
              onClick={() => openCoverage(coverage)}
              aria-label={`Open the ${ids.withEntry.length} of ${ids.active.length} active candidates with a stage-entry event`}
              className="mt-1 inline-flex min-h-[44px] items-center rounded-md px-1 -mx-1 text-xs text-muted-foreground underline-offset-2 hover:underline hover:text-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <span className="tabular-nums text-foreground">{ids.withEntry.length.toLocaleString()}</span>
              <span className="mx-1">of</span>
              <span className="tabular-nums text-foreground">{ids.active.length.toLocaleString()}</span>
              <span className="ml-1">active candidates have a stage-entry event</span>
            </button>
          )}
        </div>
      </div>

      {/* Coverage details (right side) */}
      <div className="flex flex-col md:flex-row md:items-center gap-3 md:gap-4">
        {(isEventSource ? coverage.event_count > 0 : coverage.snapshot_count > 0) && (
          <div className="flex gap-4 text-xs text-muted-foreground">
            {!isEventSource && (
              <span>
                <strong>{coverage.snapshot_count}</strong> snapshots
              </span>
            )}
            <span>
              <strong>{coverage.event_count.toLocaleString()}</strong>{' '}
              {isEventSource ? 'stage events' : 'events'}
            </span>
            <span>
              {/* The filter bar's range style: en dash, the year said once. */}
              {coverage.oldest_snapshot && coverage.newest_snapshot
                ? formatDateRange(coverage.oldest_snapshot, coverage.newest_snapshot)
                : `${formatDate(coverage.oldest_snapshot)} – ${formatDate(coverage.newest_snapshot)}`}
            </span>
          </div>
        )}

        {(status === 'insufficient' || status === 'no_data') && (
          <div className="flex flex-col md:flex-row gap-2">
            {/* Snapshot generation is a demo affordance; a real org's stage
                history comes from its ATS, not from generated snapshots. */}
            {isDemo && hasCandidateData && onGenerateDemoSnapshots && (
              <Button variant="secondary" size={buttonSize} onClick={onGenerateDemoSnapshots} fullWidthOnMobile>
                Generate snapshots
              </Button>
            )}
            {onImportClick && (
              <Button
                variant={status === 'insufficient' ? 'danger' : 'secondary'}
                size={buttonSize}
                onClick={onImportClick}
                fullWidthOnMobile
              >
                Import data
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default CoverageBannerV2;
