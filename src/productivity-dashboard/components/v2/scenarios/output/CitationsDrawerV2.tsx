/**
 * CitationsDrawerV2
 *
 * Slide-out panel showing all citations for the scenario output.
 * V2 version using GlassDrawer component.
 */

import React from 'react';
import { GlassDrawer } from '../../../common';
import { EmptyStateTitle, LabelTitle } from '../../HeadingsV2';
import { Citation } from '../../../../types/scenarioTypes';

interface CitationsDrawerV2Props {
  citations: Citation[];
  show: boolean;
  onClose: () => void;
  /** Runs once the drawer has finished closing (focus back to a menu button). */
  onAfterClose?: () => void;
}

export function CitationsDrawerV2({ citations, show, onClose, onAfterClose }: CitationsDrawerV2Props) {
  // Group citations by source service
  const groupedCitations = citations.reduce(
    (acc, citation) => {
      const source = citation.source_service || 'unknown';
      if (!acc[source]) acc[source] = [];
      acc[source].push(citation);
      return acc;
    },
    {} as Record<string, Citation[]>
  );

  return (
    <GlassDrawer
      open={show}
      title="Citations"
      subtitle="Data sources"
      description="Every computed value in this scenario is backed by data from your recruiting system."
      onClose={onClose}
      onAfterClose={onAfterClose}
      size="md"
    >
      {Object.entries(groupedCitations).map(([source, sourceCitations]) => (
        <div key={source}>
          <LabelTitle className="mb-3 pb-2 border-b border-border/50">
            {formatSourceName(source)}
          </LabelTitle>
          <div className="space-y-2">
            {sourceCitations.map((citation, idx) => (
              <div
                key={idx}
                className="flex justify-between items-center gap-2 p-3 rounded-lg bg-muted/30 border border-border/50"
              >
                <span className="text-sm text-foreground">{citation.label}</span>
                <span className="tabular-nums font-semibold text-foreground flex-shrink-0">
                  {formatValue(citation.value)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}

      {citations.length === 0 && (
        <div>
          <EmptyStateTitle className="text-sm mb-1">No citation</EmptyStateTitle>
          <p className="text-xs text-muted-foreground">
            This scenario produced no cited value.
          </p>
        </div>
      )}
    </GlassDrawer>
  );
}

/**
 * Format source service name for display
 */
function formatSourceName(source: string): string {
  const nameMap: Record<string, string> = {
    capacity_fit_engine: 'Capacity Analysis',
    forecasting_service: 'Forecasting',
    velocity_analysis: 'Velocity Metrics',
    scenario_library: 'Scenario Library',
    hm_metrics_engine: 'HM Metrics',
  };
  return nameMap[source] || source.replace(/_/g, ' ');
}

/**
 * Format citation value for display
 */
function formatValue(value: string | number): string {
  if (typeof value === 'number') {
    return value.toLocaleString();
  }
  return value;
}

export default CitationsDrawerV2;
