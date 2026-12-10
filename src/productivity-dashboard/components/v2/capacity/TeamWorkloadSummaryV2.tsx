/**
 * TeamWorkloadSummaryV2
 *
 * The team's week in one block: the spare (or missing) hours as the headline,
 * one bar whose track is capacity and whose fill is workload split into
 * filling pipelines and moving candidates (the model's build and run phases),
 * and one caption with the totals behind it. Every number opens the rows it
 * was priced from; capacity is a budget and says so.
 */

import React from 'react';
import { Users, AlertTriangle, CheckCircle, ChevronRight, MinusCircle } from 'lucide-react';
import { TeamWorkloadSummary, WorkloadConfig, WorkloadBottleneck, WorkloadStatus } from '../../../types/workloadTypes';
import type { CapacityWeekSnapshot } from '../../../types/rebalanceDecisionTypes';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../../components/ui/tooltip';
import { LabelTitle } from '../HeadingsV2';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { Badge, type ControlTone } from '../../common/controls';
import { CONFIDENCE_DOT, CONFIDENCE_LABEL, toConfidenceKey } from '../confidenceTone';
import {
  WORKLOAD_STATUS_LABEL,
  WORKLOAD_STATUS_ORDER,
  WORKLOAD_STATUS_TONE,
} from '../workloadStatusTone';
import { CAPACITY_NO_EVIDENCE, type WorkloadEvidenceMetric } from './workloadEvidence';
import { NA } from '../format';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { PersonNameText } from '../common/personLine';

interface TeamWorkloadSummaryV2Props {
  summary: TeamWorkloadSummary;
  config: WorkloadConfig;
  previousSnapshot?: CapacityWeekSnapshot | null;
  /** Opens the rows behind a team total in the shared evidence drawer. */
  onOpenEvidence?: (metric: WorkloadEvidenceMetric, title: string) => void;
  /** Opens the recruiter a bottleneck belongs to. */
  onBottleneckClick?: (bottleneck: WorkloadBottleneck) => void;
  /**
   * `wide` when the panel spans the whole row: the bottlenecks sit beside the
   * totals instead of under them.
   */
  layout?: 'stacked' | 'wide';
  /** A line under the team's totals that qualifies them (a phone's unassigned-reqs note). */
  footnote?: React.ReactNode;
}

/** Inline delta annotation — only renders when delta is non-zero */
function DeltaAnnotation({
  current,
  previous,
  unit,
  invertColor = false,
}: {
  current: number;
  previous: number;
  unit: 'pp' | 'hrs';
  /** When true, decrease = green (useful for "lower is better" metrics like overloaded utilization) */
  invertColor?: boolean;
}) {
  const delta = current - previous;
  if (Math.abs(delta) < 0.5 && unit === 'hrs') return null;
  if (Math.abs(delta) < 0.005 && unit === 'pp') return null;

  const isIncrease = delta > 0;
  const arrow = isIncrease ? '↑' : '↓';
  const formatted = unit === 'pp'
    ? `${Math.abs(Math.round(delta * 100))}pp`
    : `${Math.abs(Math.round(delta))}h`;

  // Green = improvement, red = degradation
  // invertColor=true: decrease is good (e.g., overloaded utilization going down)
  // invertColor=false: increase is good (e.g., capacity growing)
  const isGood = invertColor ? !isIncrease : isIncrease;
  const colorClass = isGood ? 'text-success' : 'text-destructive';

  return (
    <span className={`text-xs font-medium tabular-nums ${colorClass} ml-1.5`}>
      {arrow}{formatted}
      <span className="sr-only"> vs previous week</span>
    </span>
  );
}

const STATUS_ICON: Record<WorkloadStatus, React.ComponentType<{ className?: string }>> = {
  critical: AlertTriangle,
  overloaded: AlertTriangle,
  balanced: CheckCircle,
  available: CheckCircle,
  underutilized: CheckCircle,
};

/** A number carrying the team status takes the status colour; neutral stays foreground. */
const TONE_TEXT: Record<ControlTone, string> = {
  neutral: 'text-foreground',
  accent: 'text-foreground',
  info: 'text-foreground',
  success: 'text-success',
  warning: 'text-warning',
  destructive: 'text-destructive',
};

const fmtHours = (h: number) => Number(h).toLocaleString(undefined, { maximumFractionDigits: 1 });

/** A number in running text that opens its rows. */
function EvidenceNumber({
  onClick,
  label,
  short = false,
  children,
}: {
  onClick?: () => void;
  label: string;
  /** A number a few characters wide: on a phone the button itself is at least 44px wide, its text left where it was. */
  short?: boolean;
  children: React.ReactNode;
}) {
  if (!onClick) return <span className="text-sm font-medium text-foreground tabular-nums">{children}</span>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      // On a phone the button is 44px tall outside the line's layout (padding
      // taken back by a negative margin), as the Recruiter links do; a short
      // one also takes 6px each side back the same way and is never under 44px
      // wide, positioned so its padding stays on top of the words beside it.
      className={`rounded-sm text-sm font-medium text-foreground tabular-nums underline decoration-border decoration-dotted underline-offset-4 outline-none transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring/50 max-md:-my-3 max-md:py-3${short ? ' relative max-md:-mx-1.5 max-md:min-w-[44px] max-md:px-1.5 max-md:text-left' : ''}`}
    >
      {children}
    </button>
  );
}

export function TeamWorkloadSummaryV2({
  summary,
  previousSnapshot,
  onOpenEvidence,
  onBottleneckClick,
  layout = 'stacked',
  footnote,
}: TeamWorkloadSummaryV2Props) {
  // How the hours are counted, and what they leave out, is in the panel's ?;
  // a phone, where the confidence badge has no hover tip, finds that there too.
  const phone = useIsMobile();
  const {
    totalReqs,
    totalCandidates,
    totalBuildHours,
    totalRunHours,
    totalWorkloadHours,
    totalCapacityHours,
    utilization,
    status,
    buildPercentage,
    runPercentage,
    recruiterCounts,
    topBottlenecks,
  } = summary;

  const confidenceKey = toConfidenceKey(summary.confidence);
  const statusTone = WORKLOAD_STATUS_TONE[status] ?? 'neutral';
  const StatusIcon = STATUS_ICON[status] ?? MinusCircle;
  // An unknown status reads N/A, never a label the model did not return.
  const statusLabel = WORKLOAD_STATUS_LABEL[status] ?? NA;

  // Screen hours inside the total priced at a length nobody booked (R4).
  const estimatedScreenHours = summary.estimatedScreenHours ?? 0;
  const gap = totalWorkloadHours - totalCapacityHours;
  const gapLabel = gap > 5 ? 'Over capacity' : gap < -5 ? 'Spare capacity' : 'At capacity';
  const gapHours = Math.abs(Math.round(gap));
  const totalRecruiters = Object.values(recruiterCounts).reduce((a, b) => a + b, 0);
  const utilizationPct = Math.round(utilization * 100);
  // The model's weekly hours per recruiter (WorkloadConfig.weeklyCapacityHours,
  // 40 by default), said as a number from the team totals.
  const perRecruiterCapacity = totalRecruiters > 0 ? totalCapacityHours / totalRecruiters : null;
  const capacityBasis = perRecruiterCapacity !== null && Number.isFinite(perRecruiterCapacity)
    ? `${fmtHours(perRecruiterCapacity)} h a week`
    : 'their weekly hours';

  // One bar. The track is whichever is larger, capacity or workload, so an
  // over-capacity week still fits; the capacity line marks where the budget ends.
  const scaleMax = Math.max(totalCapacityHours, totalWorkloadHours, 1);
  const fillPct = (totalWorkloadHours / scaleMax) * 100;
  const capacityPct = (totalCapacityHours / scaleMax) * 100;
  const buildShare = totalWorkloadHours > 0 ? (totalBuildHours / totalWorkloadHours) * 100 : 0;

  const open = (metric: WorkloadEvidenceMetric, title: string) =>
    onOpenEvidence ? () => onOpenEvidence(metric, title) : undefined;

  const statusPills = WORKLOAD_STATUS_ORDER.filter(s => (recruiterCounts[s] ?? 0) > 0);
  const wide = layout === 'wide';

  // The week-over-week change sits outside the button: a button's
  // aria-label replaces its content, so inside it the change went unheard.
  const gapDelta = previousSnapshot ? (
    <DeltaAnnotation
      current={gap}
      previous={previousSnapshot.totalWorkloadHours - previousSnapshot.totalCapacityHours}
      unit="hrs"
      invertColor
    />
  ) : null;

  // Spans, not blocks: the headline sits inside a button when it opens rows.
  const headline = (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span className={`text-4xl font-semibold tracking-tight tabular-nums ${TONE_TEXT[statusTone]}`}>
        {gapHours.toLocaleString()}
      </span>
      <span className="text-base text-muted-foreground">h/wk</span>
    </span>
  );

  // The totals caption's three figures, each with the number that opens its rows.
  const workloadFigure = (
    <>
      <EvidenceNumber
        short
        onClick={open('workload', 'Total workload')}
        label={`Total workload: ${fmtHours(totalWorkloadHours)} hours a week. Open the rows behind it`}
      >
        {fmtHours(totalWorkloadHours)}
      </EvidenceNumber>
      {previousSnapshot && (
        <DeltaAnnotation
          current={totalWorkloadHours}
          previous={previousSnapshot.totalWorkloadHours}
          unit="hrs"
          invertColor={utilization > 1.0}
        />
      )}
      {estimatedScreenHours > 0 && (
        <span data-testid="team-estimated-screen-hours">{` (${fmtHours(estimatedScreenHours)}h of screen time estimated)`}</span>
      )}
      {' of '}
      <span className="text-sm font-medium text-foreground tabular-nums cursor-help" title={CAPACITY_NO_EVIDENCE}>
        {fmtHours(totalCapacityHours)}
      </span>
      {' h/wk'}
    </>
  );
  const utilizationFigure = (
    <>
      <EvidenceNumber
        short
        onClick={open('utilization', 'Utilization')}
        label={`Utilization: ${utilizationPct}%. Open the rows behind it`}
      >
        {utilizationPct}%
      </EvidenceNumber>
      {previousSnapshot && (
        <DeltaAnnotation
          current={utilization}
          previous={previousSnapshot.utilization}
          unit="pp"
          invertColor={utilization > 1.0}
        />
      )}
      {' utilization'}
    </>
  );
  const countsFigure = (
    <>
      <EvidenceNumber
        onClick={open('workload', 'Active candidates on modelled reqs')}
        label={`${totalReqs} reqs and ${Number(totalCandidates).toLocaleString()} active candidates. Open the rows`}
      >
        {totalReqs} reqs · {Number(totalCandidates).toLocaleString()} candidates
      </EvidenceNumber>
      {' · '}
      <span className="text-sm font-medium text-foreground tabular-nums" title="Each recruiter is a row in the recruiter workload table.">
        {totalRecruiters}
      </span>
      {totalRecruiters === 1 ? ' recruiter' : ' recruiters'}
    </>
  );

  const totals = (
    <div className="space-y-5 min-w-0">
      {/* Headline: the number with its label directly beneath it */}
      <div className="flex flex-wrap items-baseline gap-x-2">
        {onOpenEvidence ? (
          <button
            type="button"
            onClick={() => onOpenEvidence('gap', gapLabel)}
            aria-label={`${gapLabel}: ${gapHours.toLocaleString()} hours a week. Open the rows behind it`}
            className="-m-1 rounded-lg p-1 text-left outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {headline}
            <span className="mt-0.5 block text-sm text-muted-foreground">{gapLabel}</span>
          </button>
        ) : (
          <div>
            {headline}
            <p className="mt-0.5 text-sm text-muted-foreground">{gapLabel}</p>
          </div>
        )}
        {gapDelta}
      </div>

      {/* Workload against capacity, split by phase */}
      <div>
        <div
          role="img"
          aria-label={`Workload ${fmtHours(totalWorkloadHours)} of ${fmtHours(totalCapacityHours)} hours a week of capacity: filling pipelines ${fmtHours(totalBuildHours)}, moving candidates ${fmtHours(totalRunHours)}`}
          className="relative h-3 rounded-full bg-muted overflow-hidden"
        >
          <div className="absolute inset-y-0 left-0 flex transition-[width] duration-500" style={{ width: `${fillPct}%` }}>
            <div className="h-full bg-info" style={{ width: `${buildShare}%` }} />
            <div className="h-full flex-1 bg-info/40" />
          </div>
          {capacityPct < 100 && (
            <div className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: `${capacityPct}%` }} />
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="h-2 w-2 rounded-sm bg-info" aria-hidden="true" />
            Filling pipelines <span className="text-foreground tabular-nums">{fmtHours(totalBuildHours)}h</span>
            <span className="tabular-nums">({buildPercentage}% of workload)</span>
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="h-2 w-2 rounded-sm bg-info/40" aria-hidden="true" />
            Moving candidates <span className="text-foreground tabular-nums">{fmtHours(totalRunHours)}h</span>
            <span className="tabular-nums">({runPercentage}% of workload)</span>
          </span>
          {capacityPct < 100 && (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="h-3 w-0.5 bg-foreground" aria-hidden="true" />
              Capacity
            </span>
          )}
        </div>
      </div>

      {/* One caption for the totals. A phone gives each of its three figures
          a line of its own, 12px above and below a 20px line: each line's one
          number button opens first on it and fills exactly that 44px band, so
          no two buttons' tap areas meet however the words wrap. Same words. */}
      {phone ? (
        <p className="text-sm leading-5 text-muted-foreground">
          <span className="block py-3">{workloadFigure}</span>
          <span className="block py-3">{utilizationFigure}</span>
          <span className="block py-3">{countsFigure}</span>
        </p>
      ) : (
        <p className="text-sm leading-relaxed text-muted-foreground">
          {workloadFigure}{' · '}{utilizationFigure}{' · '}{countsFigure}
        </p>
      )}
      {footnote}

      {/* Recruiters by status, on the model's own scale */}
      {statusPills.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {statusPills.map(s => (
            <Badge key={s} tone={WORKLOAD_STATUS_TONE[s]} className="tabular-nums">
              {recruiterCounts[s]} {WORKLOAD_STATUS_LABEL[s].toLowerCase()}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );

  const bottlenecks = topBottlenecks.length > 0 && (
    <div className={`border-t border-border pt-4 ${wide ? 'lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6' : ''}`}>
      <LabelTitle className="mb-3">Biggest workload drivers</LabelTitle>
      <ul className="space-y-2">
        {topBottlenecks.map((bottleneck, idx) => {
          const body = (
            <>
              <span className="min-w-0 text-foreground/80">
                {bottleneck.recruiterName && <span className="text-xs font-medium text-foreground"><PersonNameText name={bottleneck.recruiterName}>{bottleneck.recruiterName}</PersonNameText> · </span>}
                {bottleneck.description}
              </span>
              {/* Hours a factor adds, not a status: it stays neutral, so a
                  driver on a team with room to spare does not read as a warning. */}
              <span className="ml-auto shrink-0 pl-3 text-xs font-medium text-foreground tabular-nums">+{Math.round(bottleneck.impactHours)}h</span>
              {onBottleneckClick && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
            </>
          );
          return (
            <li key={idx}>
              {onBottleneckClick ? (
                <button
                  type="button"
                  onClick={() => onBottleneckClick(bottleneck)}
                  className="flex w-full min-h-[44px] items-center gap-2 rounded-lg border border-border/50 bg-muted/30 px-4 py-3 text-left text-xs outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  {body}
                </button>
              ) : (
                <div className="flex items-center gap-2 rounded-lg border border-border/50 bg-muted/30 px-4 py-3 text-xs">
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );

  return (
    <div className="glass-panel overflow-hidden">
      {/* Header: the shared panel header, the icon without a tile of its own. */}
      <div className="px-4 md:px-5 pt-4">
      <SectionHeaderV2
        title="Team workload"
        icon={<Users className="w-4 h-4 text-muted-foreground" aria-hidden="true" />}
        helpLabel="About team workload"
        help={(
          <div className="space-y-1">
            <p className="font-medium">How the hours are counted</p>
            <p>
              The hours open reqs create (sourcing, screens, scheduling, feedback, offers) against {capacityBasis} per recruiter. Meetings and admin are not counted.
            </p>
            <p>
              <strong>Filling pipelines:</strong> sourcing, resume review, recruiter screens, first scheduling
            </p>
            <p>
              <strong>Moving candidates:</strong> interview coordination, debriefs, feedback chasing, offers
            </p>
            <p className="text-muted-foreground">
              Hours scale with pipeline gaps, active candidates, interview stages and how complex each role is.
            </p>
            {/* The confidence badge's hover tip, where a touch can reach it. */}
            {phone && (
              <p className="text-muted-foreground">
                {CONFIDENCE_LABEL[confidenceKey]}: based on how many complexity factors were inferred vs defaulted across all reqs.
              </p>
            )}
          </div>
        )}
        actions={(
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={statusTone} className="gap-1.5">
            <StatusIcon className="w-3.5 h-3.5" />
            {statusLabel}
          </Badge>
          <Tooltip>
            <TooltipTrigger asChild>
              <Badge tone="neutral" className="gap-1.5 cursor-default">
                <span className={`w-2 h-2 rounded-full ${CONFIDENCE_DOT[confidenceKey]}`} />
                {CONFIDENCE_LABEL[confidenceKey]}
              </Badge>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-[240px]">
              <p className="text-xs">
                Based on how many complexity factors were inferred vs defaulted across all reqs.
              </p>
            </TooltipContent>
          </Tooltip>
        </div>
        )}
      />
      </div>

      {/* Two columns only when there are bottlenecks to fill the second. */}
      <div className={`px-4 pb-4 md:px-5 md:pb-5 ${wide && topBottlenecks.length > 0 ? 'grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-6' : 'space-y-5'}`}>
        {totals}
        {bottlenecks}
      </div>
    </div>
  );
}

export default TeamWorkloadSummaryV2;
