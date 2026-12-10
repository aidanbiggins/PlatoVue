// Health KPIs Section — extracted from CommandCenterV2.tsx

import React from 'react';
import { Activity } from 'lucide-react';
import { KPICardV2 } from './KPICardV2';
import { MobileKpiGrid } from './MobileKpiGrid';
import { CommandCenterSectionHeader } from './CommandCenterSectionHeader';
import { AnimatedEntry } from './AnimatedEntry';
import { useMetricConfidence, useMetricConfidenceCaveats } from '../../hooks/useMetricConfidence';
import { useIsMobile } from '../../hooks/useIsMobile';
import type { HealthKPIMetric } from './commandCenterHelpers';

interface HealthKPIsSectionProps {
  kpiMetrics: HealthKPIMetric[];
  onKpiClick: (id: string) => void;
  onViewDetails: () => void;
  /** Metrics are still being computed — show placeholders, not an empty grid. */
  isLoading?: boolean;
}

/** Graded problems first: the order the phone grid leads with. */
const STATUS_RANK: Record<HealthKPIMetric['status'], number> = { bad: 0, warn: 1, neutral: 2, good: 2 };

/** Six tiles, so the skeleton is six tiles. */
function KpiSkeleton() {
  return (
    <div className="glass-panel p-4 h-full" style={{ borderLeftWidth: '4px', borderLeftColor: 'hsl(var(--muted-foreground))' }}>
      <div className="animate-pulse space-y-2">
        <div className="h-3 w-2/3 rounded bg-muted" />
        <div className="h-7 w-1/2 rounded bg-muted" />
        <div className="h-3 w-3/4 rounded bg-muted" />
      </div>
    </div>
  );
}

export function HealthKPIsSection({
  kpiMetrics,
  onKpiClick,
  onViewDetails,
  isLoading = false,
}: HealthKPIsSectionProps) {
  const confidenceByMetric = useMetricConfidence();
  const caveatsByMetric = useMetricConfidenceCaveats();
  // On a phone only the first tiles show before "Show all", so a graded
  // problem (bad, then warn) leads, never hiding behind the toggle. Stable,
  // so the rest keep the order the desktop row reads in. The desktop grid
  // keeps its own order.
  const isMobile = useIsMobile();
  const tiles = isMobile
    ? kpiMetrics.map((metric, index) => ({ metric, index })).sort((a, b) => STATUS_RANK[a.metric.status] - STATUS_RANK[b.metric.status] || a.index - b.index).map(t => t.metric)
    : kpiMetrics;

  return (
    <AnimatedEntry><section id="cc-section-health" className="mb-8">
      {/* Named for where it goes: the Overview page, by its sidebar name. */}
      <CommandCenterSectionHeader
        icon={Activity}
        title="Health"
        help={<p>The tiles that grade hiring against its targets: time to fill, days open, offers, accept rate, stalled reqs and hiring manager latency.</p>}
        link={{ label: 'Overview', onClick: onViewDetails }}
      />

      {/* Two rows of three on a laptop; one row of six only once each tile
          has room for its label on one line and its subtitle on two (at
          1440px, six across wrapped "Median time to fill (TTF)" and set its
          subtitle in three lines). On a phone the grid is two-up and the rest
          sit behind the "Show all" toggle MobileKpiGrid renders. */}
      <MobileKpiGrid mobileVisible={4} desktopCols="md:grid-cols-3 min-[1840px]:grid-cols-6 md:gap-4">
        {isLoading && kpiMetrics.length === 0
          ? Array.from({ length: 6 }, (_, i) => <KpiSkeleton key={i} />)
          : tiles.map((metric) => {
              const lowConfidence =
                metric.confidenceMetricId !== undefined &&
                confidenceByMetric.get(metric.confidenceMetricId) === 'low';
              const lowConfidenceReason = metric.confidenceMetricId
                ? caveatsByMetric.get(metric.confidenceMetricId)
                : undefined;
              return (
                <KPICardV2
                  key={metric.id || metric.label}
                  label={metric.label}
                  value={metric.value}
                  subtitle={metric.subtitle}
                  change={metric.change}
                  trend={metric.trend}
                  priorValue={metric.priorValue}
                  priorLabel={metric.priorLabel}
                  lowerIsBetter={metric.lowerIsBetter}
                  status={metric.status}
                  helpText={metric.helpText}
                  lowConfidence={lowConfidence}
                  lowConfidenceReason={lowConfidenceReason}
                  onClick={() => metric.id && onKpiClick(metric.id)}
                />
              );
            })}
      </MobileKpiGrid>
    </section></AnimatedEntry>
  );
}
