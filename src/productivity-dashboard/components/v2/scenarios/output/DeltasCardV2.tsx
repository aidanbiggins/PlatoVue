/**
 * DeltasCardV2
 *
 * Displays the quantified impact deltas from a scenario.
 * V2 version using Tailwind tokens and V2 primitives.
 */

import React from 'react';
import { ScenarioDeltas } from '../../../../types/scenarioTypes';

interface DeltasCardV2Props {
  deltas: ScenarioDeltas;
  className?: string;
}

interface DeltaMetric {
  key: keyof ScenarioDeltas;
  label: string;
  positiveIsGood: boolean;
  suffix?: string;
}

const DELTA_METRICS: DeltaMetric[] = [
  { key: 'expected_hires_delta', label: 'Expected hires', positiveIsGood: true },
  { key: 'offers_delta', label: 'Offers', positiveIsGood: true },
  { key: 'pipeline_gap_delta', label: 'Pipeline gap', positiveIsGood: false },
  { key: 'time_to_offer_delta', label: 'Time to offer', positiveIsGood: false, suffix: 'd' },
];

export function DeltasCardV2({ deltas, className = '' }: DeltasCardV2Props) {
  const displayedMetrics = DELTA_METRICS.filter((m) => deltas[m.key] !== null);

  if (displayedMetrics.length === 0) {
    return null;
  }

  return (
    <div className={className}>
      <p className="mb-2 text-xs text-muted-foreground">Change vs today</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {displayedMetrics.map((metric) => {
          const value = deltas[metric.key];
          if (value === null) return null;

          // No change is neither good nor bad, whichever way the metric points.
          const isPositive = value > 0;
          const tone = value === 0
            ? 'text-foreground'
            : (metric.positiveIsGood ? isPositive : !isPositive) ? 'text-success' : 'text-destructive';

          return (
            <div key={metric.key}>
              <span className="block text-xs font-medium text-muted-foreground">{metric.label}</span>
              <span className={`block tabular-nums text-xl font-semibold tracking-tight ${tone}`}>
                {isPositive ? '+' : ''}
                {value.toLocaleString()}
                {metric.suffix || ''}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default DeltasCardV2;
