import React, { useState } from 'react';
import { Users, ChevronDown, AlertTriangle, CheckCircle, TrendingDown } from 'lucide-react';
import type { TeamCapacity } from './types';
import { CommandCenterSectionHeader } from './CommandCenterSectionHeader';
import { useMask } from '../../contexts/DataMaskingContext';
import { personLineProps, useReportingLinesOn } from './common/personLine';

interface RecruiterDetail {
  recruiterId: string;
  recruiterName: string;
  team: string;
  openReqs: number;
  demandWU?: number;
  capacityWU?: number;
  utilization: number; // ratio (e.g. 0.34 = 34%, 1.75 = 175%)
}

interface TeamCapacityPanelV2Props {
  teams: TeamCapacity[];
  recruiters?: RecruiterDetail[];
  onViewAll?: () => void;
  isComplexityWeighted?: boolean;
  /** Open reqs still assigned to recruiters who have left (ATS-disabled). */
  departedOpenReqs?: number;
  /** Opens the candidates one recruiter's modelled workload is priced from. Only with workload data. */
  onOpenRecruiter?: (recruiterId: string) => void;
  /** Opens the candidates the whole team's modelled workload is priced from. Only with workload data. */
  onOpenAll?: () => void;
}

/** A value that opens its rows: 44px tall, with the extra height taken back out of the layout by the caller's negative margin. */
const VALUE_BUTTON =
  'inline-flex min-h-[44px] items-center rounded-md px-1 -mx-1 hover:bg-muted/30 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

const NO_WORKLOAD_EVIDENCE = 'No workload model: capacity analysis is unavailable, so no rows sit behind this figure';

/** Recruiter lines shown before "Show all": the panel sits beside the funnel, not under it. */
const RECRUITERS_SHOWN = 10;

type CapacityStatus ='overloaded' | 'stretched' | 'balanced' | 'available' | 'underutilized';

function getCapacityStatus(utilization: number): CapacityStatus {
  if (utilization > 100) return 'overloaded';
  if (utilization > 85) return 'stretched';
  if (utilization > 60) return 'balanced';
  if (utilization > 30) return 'available';
  return 'underutilized';
}

function getStatusConfig(status: CapacityStatus): {
  label: string;
  color: string;
  bgColor: string;
  icon: React.ReactNode;
  description: string;
} {
  switch (status) {
    case 'overloaded':
      return {
        label: 'Overloaded',
        color: 'text-destructive',
        bgColor: 'bg-destructive/20',
        icon: <AlertTriangle className="w-4 h-4" />,
        description: 'Team is over capacity. Consider reassigning work or adding headcount.'
      };
    case 'stretched':
      return {
        label: 'Stretched',
        color: 'text-warning',
        bgColor: 'bg-warning/20',
        icon: <AlertTriangle className="w-4 h-4" />,
        description: 'Team is near capacity. Monitor for burnout risk.'
      };
    case 'balanced':
      return {
        label: 'Balanced',
        color: 'text-info',
        bgColor: 'bg-info/20',
        icon: <CheckCircle className="w-4 h-4" />,
        description: 'Healthy utilization with room for unexpected work.'
      };
    case 'available':
      return {
        label: 'Available',
        color: 'text-success',
        bgColor: 'bg-success/20',
        icon: <CheckCircle className="w-4 h-4" />,
        description: 'Team has capacity for more work.'
      };
    case 'underutilized':
      return {
        label: 'Underutilized',
        color: 'text-muted-foreground',
        bgColor: 'bg-muted/50',
        icon: <TrendingDown className="w-4 h-4" />,
        description: 'Team has significant spare capacity.'
      };
  }
}

function getBarColor(utilization: number): string {
  if (utilization > 100) return 'bg-destructive';
  if (utilization > 85) return 'bg-warning';
  if (utilization > 60) return 'bg-info';
  if (utilization > 30) return 'bg-success';
  return 'bg-muted-foreground';
}

export function TeamCapacityPanelV2({
  teams,
  recruiters = [],
  onViewAll,
  isComplexityWeighted = false,
  departedOpenReqs = 0,
  onOpenRecruiter,
  onOpenAll,
}: TeamCapacityPanelV2Props) {
  const { mask } = useMask();
  const linesOn = useReportingLinesOn();
  const [showAllRecruiters, setShowAllRecruiters] = useState(false);

  // Aggregate stats
  const totalRecruiters = teams.reduce((sum, t) => sum + t.headcount, 0);
  const totalOpenReqs = teams.reduce((sum, t) => sum + t.openReqs, 0);
  const totalDemandWU = teams.reduce((sum, t) => sum + (t.usedCapacity || 0), 0);
  const totalCapacityWU = teams.reduce((sum, t) => sum + (t.totalCapacity || 0), 0);

  const hasWorkloadData = totalCapacityWU > 0;
  const overallUtilization = hasWorkloadData
    ? Math.round((totalDemandWU / totalCapacityWU) * 100)
    : 0;

  const status = getCapacityStatus(overallUtilization);
  const statusConfig = getStatusConfig(status);

  // Convert utilization ratio (0-N) to percentage
  const recruitersWithUtilization = recruiters.map(r => ({
    ...r,
    recruiterName: mask(r.recruiterName, 'name'),
    utilizationPct: Math.round(r.utilization * 100)
  }));

  return (
    <div className="h-full flex flex-col">
      {/* The same header as the sections beside it; the page behind the
          panel is named by its sidebar name. */}
      <CommandCenterSectionHeader
        icon={Users}
        title="Team capacity"
        helpLabel="Capacity info"
        help={hasWorkloadData ? (
          <div className="space-y-1">
            <p className="font-medium">Weekly workload estimate</p>
            <p>
              Estimated <strong>hours per week</strong> based on pipeline activity,
              req complexity (level, market, niche), and hiring manager responsiveness.
            </p>
          </div>
        ) : (
          <p>Capacity analysis unavailable. Navigate to Plan → Capacity for setup.</p>
        )}
        link={onViewAll ? { label: 'Capacity', onClick: onViewAll } : undefined}
      />
    <div className="glass-panel flex flex-1 flex-col">
      {/* Main Status */}
      <div className="p-4 flex-1">
        {/* Status Badge */}
        <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full ${statusConfig.bgColor} ${statusConfig.color} text-xs font-medium mb-3`}>
          {statusConfig.icon}
          {statusConfig.label}
        </div>

        {/* Utilization Bar */}
        <div className="mb-2">
          <div className="flex items-baseline justify-between mb-1">
            {hasWorkloadData && onOpenAll ? (
              // text-2xl is 32px tall; -my-1.5 keeps the 44px hit area out of the layout.
              <button
                type="button"
                onClick={onOpenAll}
                className={`${VALUE_BUTTON} -my-1.5 text-2xl tabular-nums font-semibold text-foreground`}
                aria-label={`Team ${overallUtilization}% utilized. Open the candidates the workload is priced from`}
              >
                {overallUtilization}%
              </button>
            ) : (
              <span
                className="text-2xl tabular-nums font-semibold text-foreground"
                {...(!hasWorkloadData ? { 'data-no-evidence': NO_WORKLOAD_EVIDENCE } : {})}
              >
                {overallUtilization}%
              </span>
            )}
            <span className="text-xs text-muted-foreground">utilized</span>
          </div>
          <div className="h-2 rounded-full bg-muted overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width] duration-500 ${getBarColor(overallUtilization)}`}
              style={{ width: `${Math.min(overallUtilization, 100)}%` }}
            />
          </div>
        </div>

        {/* Key Stats. A whole phrase wraps at a time: on a phone a large
            team's hours would otherwise break inside "5,200 of 6,000 h/wk". */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground mb-4">
          {/* The gap separates the phrases, so a wrapped line never ends on
              an orphan bullet. */}
          {/* Who the count is: recruiters with an active status (getActiveRecruiters)
              and a workload row, as useCommandCenterData builds the teams. */}
          <span className="whitespace-nowrap">{totalRecruiters} active recruiters</span>
          <span className="whitespace-nowrap">{totalOpenReqs.toLocaleString()} open reqs between them</span>
          {hasWorkloadData && (
            <>
              {onOpenAll ? (
                // text-xs is 16px tall; -my-3.5 keeps the 44px hit area out of the layout.
                <button
                  type="button"
                  onClick={onOpenAll}
                  className={`${VALUE_BUTTON} -my-3.5 tabular-nums whitespace-nowrap`}
                  aria-label={`${Math.round(totalDemandWU).toLocaleString()} of ${Math.round(totalCapacityWU).toLocaleString()} hours a week. Open the candidates the workload is priced from`}
                >
                  {Math.round(totalDemandWU).toLocaleString()} of {Math.round(totalCapacityWU).toLocaleString()} h/wk
                </button>
              ) : (
                <span className="tabular-nums whitespace-nowrap">{Math.round(totalDemandWU).toLocaleString()} of {Math.round(totalCapacityWU).toLocaleString()} h/wk</span>
              )}
            </>
          )}
        </div>


        {/* Recruiter list: the busiest first, the rest one press away, so a
            76-person team is not three screens of the home page. */}
        {recruitersWithUtilization.length > 0 && (
          <div className="space-y-2.5">
            {recruitersWithUtilization
              .sort((a, b) => b.utilizationPct - a.utilizationPct)
              .slice(0, showAllRecruiters ? undefined : RECRUITERS_SHOWN)
              .map((r) => {
                const barColor = getBarColor(r.utilizationPct);
                const line = (
                  <>
                    <span className="text-sm text-foreground truncate w-36 shrink-0" title={r.recruiterName} {...personLineProps(r.recruiterId, linesOn)}>{r.recruiterName}</span>
                    <div className="flex-1 h-2 rounded-full bg-muted/50 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] duration-500 ${barColor}`}
                        style={{ width: `${Math.min(r.utilizationPct, 100)}%` }}
                      />
                    </div>
                    <span className={`tabular-nums text-sm w-12 text-right shrink-0 ${
                      r.utilizationPct > 100 ? 'text-destructive' :
                      r.utilizationPct > 85 ? 'text-warning' :
                      r.utilizationPct < 30 ? 'text-muted-foreground' : 'text-foreground'
                    }`}>
                      {Math.round(r.utilizationPct)}%
                    </span>
                  </>
                );
                if (hasWorkloadData && onOpenRecruiter) {
                  // The line is 20px tall; -my-3 keeps the button's 44px hit
                  // area out of the layout (the flex wrapper stops the
                  // negative margins collapsing into the list spacing), and
                  // -mx-2 px-2 with flex-1 keeps the text where it sat.
                  return (
                    <div key={r.recruiterId} className="flex">
                      <button
                        type="button"
                        onClick={() => onOpenRecruiter(r.recruiterId)}
                        className="-my-3 -mx-2 px-2 flex flex-1 min-w-0 min-h-[44px] items-center gap-3 rounded-md text-left hover:bg-muted/30 transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 outline-none"
                        aria-label={`${r.recruiterName}: ${Math.round(r.utilizationPct)}% utilized. Open the candidates their workload is priced from`}
                      >
                        {line}
                      </button>
                    </div>
                  );
                }
                return (
                  <div key={r.recruiterId} className="flex items-center gap-3">
                    {line}
                  </div>
                );
              })}
            {recruitersWithUtilization.length > RECRUITERS_SHOWN && (
              <button
                type="button"
                onClick={() => setShowAllRecruiters(v => !v)}
                aria-expanded={showAllRecruiters}
                className="flex min-h-[44px] items-center gap-1 rounded-md text-xs font-medium text-muted-foreground transition-colors hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {showAllRecruiters ? 'Show fewer' : `Show all ${recruitersWithUtilization.length} recruiters`}
                <ChevronDown className={`h-4 w-4 transition-transform ${showAllRecruiters ? 'rotate-180' : ''}`} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Footer: a warning the panel cannot act on itself. */}
      {(departedOpenReqs ?? 0) > 0 && (
        <div className="px-4 py-3 border-t border-border">
          <p className="text-xs text-warning">
            {departedOpenReqs} open {departedOpenReqs === 1 ? 'req is' : 'reqs are'} assigned to recruiters who have left. Reassign in Greenhouse.
          </p>
        </div>
      )}
    </div>
    </div>
  );
}
