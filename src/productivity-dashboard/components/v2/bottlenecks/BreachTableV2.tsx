'use client';

/**
 * BreachTableV2.tsx
 *
 * Displays SLA breaches by requisition with actionable detail.
 * Card-based design for better readability and mobile support.
 */

import React, { useState } from 'react';
import { Download, ChevronRight, Clock, AlertTriangle, Users, Calendar, HelpCircle } from 'lucide-react';
import { ReqBreachSummary } from '../../../types/slaTypes';
import { HelpDrawer } from '../../common';
import { Button, IconButton, Select } from '../../common/controls';
import { BREACH_TABLE_HELP } from './bottlenecksHelpContent';
import { LabelTitle, PanelTitle } from '../HeadingsV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { NA, formatHours } from '../format';
import { reqDisplayId } from '../../../services/reqDisplay';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { EntityLink } from '../common/EntityLink';
import { DWELL_NOTE, medianHours, stageName, useDwellEvidence } from './dwellEvidence';

interface BreachTableV2Props {
  breaches: ReqBreachSummary[];
  onReqClick?: (reqId: string) => void;
  onExport?: () => void;
}

const PAGE_SIZE = 8;

/** A name over the card's own button: it takes clicks only where it is a link, so a name that is not one still opens the card. */
const ABOVE_CARD = 'pointer-events-none relative [&_button]:pointer-events-auto';

/**
 * Three tiers, three looks. "High" and "Medium" used to return identical
 * colours, so only the (unrendered) label told them apart. The hour cuts
 * (72 / 24) are unchanged.
 */
function getSeverityInfo(hours: number): { color: string; borderColor: string; label: string } {
  if (hours > 72) {
    return {
      color: 'text-destructive',
      borderColor: 'hsl(var(--destructive))',
      label: 'Critical',
    };
  }
  if (hours > 24) {
    return {
      color: 'text-warning',
      borderColor: 'hsl(var(--warning))',
      label: 'High',
    };
  }
  return {
    color: 'text-info',
    borderColor: 'hsl(var(--info))',
    label: 'Medium',
  };
}

export function BreachTableV2({ breaches, onReqClick, onExport }: BreachTableV2Props) {
  const { mask } = useMask();
  // `sm` buttons are 36px tall — under the touch floor, so a phone gets `md`.
  const isMobile = useIsMobile();
  const buttonSize = isMobile ? 'md' : 'sm';
  const [showAll, setShowAll] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [sortBy, setSortBy] = useState<'hours' | 'days' | 'count'>('hours');
  const { openEvidence, sectionForRecords } = useDwellEvidence();

  // Sort breaches
  const sortedBreaches = [...breaches].sort((a, b) => {
    if (sortBy === 'hours') return b.worst_breach_hours - a.worst_breach_hours;
    if (sortBy === 'days') return (b.days_open ?? -1) - (a.days_open ?? -1);
    return b.breach_count - a.breach_count;
  });

  const displayedBreaches = showAll ? sortedBreaches : sortedBreaches.slice(0, PAGE_SIZE);
  const totalBreaches = breaches.reduce((sum, b) => sum + b.breach_count, 0);
  // The typical and the worst breach, not their sum (as the req drawer reports).
  const medianBreachHours = medianHours(
    breaches.flatMap((b) => (b.breach_records ?? []).map((r) => r.breach_hours).filter((h): h is number => typeof h === 'number'))
  );
  const worstBreachHours = breaches.reduce((max, b) => Math.max(max, b.worst_breach_hours), 0);
  const medianText = medianBreachHours === null ? NA : formatHours(medianBreachHours);

  /** Every breach on the listed requisitions — the rows the two totals sum. */
  const openTotals = () => {
    openEvidence({
      title: 'Total breaches',
      subtitle: 'SLA breaches by requisition',
      description: `Every stage stay that passed its SLA on the ${breaches.length} requisitions over SLA inside the selected window; the median and the worst over SLA are taken across these rows.`,
      sections: [sectionForRecords('breaches', 'Breaches', breaches.flatMap((b) => b.breach_records ?? []))],
      note: DWELL_NOTE,
    });
  };

  if (breaches.length === 0) {
    return (
      <div className="glass-panel p-4">
        <div className="flex items-center justify-between mb-3 pb-2 border-b border-border/50">
          <LabelTitle>SLA breaches by requisition</LabelTitle>
          <IconButton aria-label="Help for breach table" onClick={() => setShowHelp(true)}>
            <HelpCircle className="w-5 h-5" />
          </IconButton>
        </div>
        <HelpDrawer
          isOpen={showHelp}
          onClose={() => setShowHelp(false)}
          title="SLA Breaches by Requisition"
          content={BREACH_TABLE_HELP}
        />
        <EmptyStateV2
          tone="success"
          icon={AlertTriangle}
          title="No SLA breaches"
          description="Every requisition is inside its SLA for the current filters."
        />
      </div>
    );
  }

  return (
    <div className="glass-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2 border-b border-border/50">
        {/* Below md the collapsible section around this panel prints the title. */}
        <div className="hidden md:flex items-center gap-3">
          <LabelTitle>SLA breaches by requisition</LabelTitle>
          <span className="text-xs font-medium text-muted-foreground">{breaches.length} reqs</span>
        </div>
        <div className={isMobile ? 'flex w-full flex-wrap items-center gap-3' : 'flex flex-wrap items-center gap-3'}>
          {/* Summary Stats — one button, since the median and worst are taken over the same rows. */}
          <button
            type="button"
            onClick={openTotals}
            aria-label={`Open the ${totalBreaches} breaches on these ${breaches.length} reqs, median ${medianText} over SLA, worst ${formatHours(worstBreachHours)}`}
            // The section's answer, so a phone shows it too (first, wrapping).
            className={isMobile
              ? 'flex w-full min-h-[44px] flex-wrap items-center gap-x-4 gap-y-0.5 rounded-md px-2 py-1 text-left text-xs hover:bg-muted/50 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50'
              : 'hidden sm:flex min-h-[44px] items-center gap-4 rounded-md px-2 text-xs hover:bg-muted/50 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50'}
          >
            <span className="text-muted-foreground">
              <span className="tabular-nums font-semibold text-destructive">{totalBreaches.toLocaleString()}</span> breaches on these {breaches.length} reqs
            </span>
            <span className="text-muted-foreground">
              median <span className="tabular-nums font-semibold text-warning">{medianText}</span> over SLA · worst <span className="tabular-nums font-semibold text-warning">{formatHours(worstBreachHours)}</span>
            </span>
          </button>

          <span id="breach-sort-label" className="sr-only">Sort breaches by</span>
          <Select
            id="breach-sort"
            labelledBy="breach-sort-label"
            value={sortBy}
            onChange={(value) => setSortBy(value as typeof sortBy)}
            className="w-44"
            options={[
              { value: 'hours', label: 'Sort: Worst breach' },
              { value: 'days', label: 'Sort: Days open' },
              { value: 'count', label: 'Sort: Breach count' },
            ]}
          />

          {onExport && (
            <Button variant="ghost" size={buttonSize} icon={Download} onClick={onExport}>
              Export CSV
            </Button>
          )}
          <IconButton aria-label="Help for breach table" onClick={() => setShowHelp(true)}>
            <HelpCircle className="w-5 h-5" />
          </IconButton>
        </div>
      </div>
      <HelpDrawer
        isOpen={showHelp}
        onClose={() => setShowHelp(false)}
        title="SLA Breaches by Requisition"
        content={BREACH_TABLE_HELP}
      />

      {/* Card Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4">
        {displayedBreaches.map((breach) => {
          const severity = getSeverityInfo(breach.worst_breach_hours);
          const recruiter = breach.recruiter_name ? mask(breach.recruiter_name, 'name') : breach.recruiter_name;
          const hm = breach.hiring_manager_name ? mask(breach.hiring_manager_name, 'name') : breach.hiring_manager_name;

          // The card opens the req's breaches; the role and the names on it
          // open their own pages. The card's button covers the card and the
          // names sit above it, side by side, never one button inside another.
          return (
            <div
              key={breach.req_id}
              className="relative w-full p-4 rounded-lg border border-border/50 bg-muted/30 hover:bg-muted/50 transition-colors text-left group"
              style={{ borderLeftWidth: '4px', borderLeftColor: severity.borderColor }}
            >
              <button
                type="button"
                onClick={() => onReqClick?.(breach.req_id)}
                aria-label={`${breach.req_title}: open its breaches`}
                className="absolute inset-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              />
              {/* Header */}
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className="flex-1 min-w-0">
                  <PanelTitle className="truncate" title={breach.req_title}>
                    <span className={ABOVE_CARD}>
                      <EntityLink kind="role" id={breach.req_id} from="Bottlenecks"><span className="min-w-0 truncate">{breach.req_title}</span></EntityLink>
                    </span>
                  </PanelTitle>
                  <p className="text-xs text-muted-foreground tabular-nums">{reqDisplayId(breach)}</p>
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0 mt-0.5" />
              </div>

              {/* Metrics Row */}
              <div className="flex items-center gap-3 mb-3">
                {/* Worst Breach */}
                <div className="flex items-center gap-1.5">
                  <Clock className={`w-3.5 h-3.5 ${severity.color}`} />
                  <span className={`tabular-nums font-bold text-sm ${severity.color}`}>
                    +{formatHours(breach.worst_breach_hours)}
                  </span>
                </div>

                {/* Stage Badge: one neutral tone for every stage. A stage is an
                    identity, not a status; a green badge on a breach read as good. */}
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-micro font-medium border bg-muted/50 text-muted-foreground border-border">
                  {stageName(breach.worst_stage)}
                </span>

                {/* Breach Count */}
                {breach.breach_count > 1 && (
                  <span className="text-xs text-muted-foreground">
                    ({breach.breach_count} breaches)
                  </span>
                )}
              </div>

              {/* Footer: Owner Info */}
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                {/* Names take the card's free width and truncate only when it runs out. */}
                <div className="flex min-w-0 items-center gap-3">
                  {recruiter && (
                    <span className="flex min-w-0 items-center gap-1">
                      <Users className="w-3 h-3 shrink-0 text-info" aria-hidden="true" />
                      <span className={`min-w-0 flex-1 truncate ${ABOVE_CARD}`} title={`Recruiter: ${recruiter}`}>
                        <EntityLink kind="recruiter" id={breach.recruiter_id} from="Bottlenecks" className="text-muted-foreground"><span className="min-w-0 truncate">{recruiter}</span></EntityLink>
                      </span>
                    </span>
                  )}
                  {hm && (
                    <span className="flex min-w-0 items-center gap-1">
                      <Users className="w-3 h-3 shrink-0 text-accent" aria-hidden="true" />
                      <span className={`min-w-0 flex-1 truncate ${ABOVE_CARD}`} title={`Hiring manager: ${hm}`}>
                        <EntityLink kind="hm" id={breach.hiring_manager_id} from="Bottlenecks" className="text-muted-foreground"><span className="min-w-0 truncate">{hm}</span></EntityLink>
                      </span>
                    </span>
                  )}
                </div>
                <span className="flex items-center gap-1">
                  <Calendar className="w-3 h-3" aria-hidden="true" />
                  {breach.days_open === null
                    ? <span title="Req open date not provided">{NA}</span>
                    : `${breach.days_open}d open`}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Show More / Less */}
      {breaches.length > PAGE_SIZE && (
        <div className="text-center mt-4">
          <Button variant="secondary" size={buttonSize} onClick={() => setShowAll(!showAll)}>
            {showAll
              ? 'Show less'
              : `Show all ${breaches.length.toLocaleString()} requisitions`}
          </Button>
        </div>
      )}
    </div>
  );
}

export default BreachTableV2;
