'use client';

/**
 * BottleneckStagesPanelV2.tsx
 *
 * Displays top bottleneck stages ranked by impact with actionable details.
 */

import React, { useState } from 'react';
import { Clock, TrendingUp, ChevronRight, HelpCircle } from 'lucide-react';
import { StageBottleneck, DEFAULT_SLA_POLICIES, SlaOwnerType } from '../../../types/slaTypes';
import { HelpDrawer } from '../../common';
import { IconButton } from '../../common/controls';
import { TONE } from '../../common/controls/controlStyles';
import { BOTTLENECK_STAGES_HELP } from './bottlenecksHelpContent';
import { LabelTitle, TinyLabel } from '../HeadingsV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { formatHours } from '../format';
import { DWELL_NOTE, INLINE_EVIDENCE_BUTTON, stageName, useDwellEvidence } from './dwellEvidence';
import { useIsMobile } from '../../../hooks/useIsMobile';

interface BottleneckStagesPanelV2Props {
  stages: StageBottleneck[];
  onStageClick?: (stageKey: string) => void;
}

function getOwnerTypeColor(ownerType: SlaOwnerType): string {
  switch (ownerType) {
    case 'HM':
      // The shared accent tone: accent-foreground is the ink for a solid
      // accent fill and all but vanished on this tint, in both themes.
      return TONE.accent;
    case 'RECRUITER':
      return 'text-info bg-info/10 border-info/30';
    case 'OPS':
      return 'text-muted-foreground bg-muted/50 border-border';
    default:
      return 'text-muted-foreground bg-muted/50 border-border';
  }
}

function getOwnerTypeLabel(ownerType: SlaOwnerType): string {
  switch (ownerType) {
    case 'HM':
      return 'HM';
    case 'RECRUITER':
      return 'Recruiter';
    case 'OPS':
      return 'Ops';
    default:
      return '?';
  }
}

/**
 * Three tiers, three looks. The bottom tier used to return the warning
 * styling byte-for-byte, so a stage labelled "Elevated" was indistinguishable
 * from one labelled "Warning". The rate cuts (0.5 / 0.25) are unchanged.
 */
function getSeverityInfo(breachRate: number) {
  if (breachRate >= 0.5) {
    return {
      color: 'text-destructive',
      barClass: 'bg-destructive',
      borderColor: 'hsl(var(--destructive))',
    };
  }
  if (breachRate >= 0.25) {
    return {
      color: 'text-warning',
      barClass: 'bg-warning',
      borderColor: 'hsl(var(--warning))',
    };
  }
  return {
    color: 'text-info',
    barClass: 'bg-info',
    borderColor: 'hsl(var(--info))',
  };
}

export function BottleneckStagesPanelV2({ stages, onStageClick }: BottleneckStagesPanelV2Props) {
  const [showHelp, setShowHelp] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const { openEvidence, sectionForRecords } = useDwellEvidence();
  // On a phone the stage's name is the answer, so it gets a line of its own
  // (never cut to "Recr..."); the owner joins the median and the target.
  const isMobile = useIsMobile();

  /** The stays measured in a stage: the ones that passed the SLA, and the rest. */
  const openStage = (stage: StageBottleneck, slaHours: number) => {
    const records = stage.records ?? [];
    openEvidence({
      title: stageName(stage.display_name),
      subtitle: 'Top bottleneck stages',
      description: `Candidates measured in ${stageName(stage.display_name)} inside the selected window: the ${stage.breach_count} stays that passed the ${formatHours(slaHours)} SLA, and the ${stage.candidate_count - stage.breach_count} within it.`,
      sections: [
        sectionForRecords('breached', 'Breached', records.filter((r) => r.breached)),
        sectionForRecords('within', 'Within SLA', records.filter((r) => !r.breached)),
      ],
      note: DWELL_NOTE,
    });
  };

  if (stages.length === 0) {
    return (
      <div className="glass-panel p-4">
        <div className="flex items-center justify-between mb-3 pb-2 border-b border-border/50">
          <LabelTitle>Top bottleneck stages</LabelTitle>
          <IconButton aria-label="Help for bottleneck stages" onClick={() => setShowHelp(true)}>
            <HelpCircle className="w-5 h-5" />
          </IconButton>
        </div>
        <HelpDrawer
          isOpen={showHelp}
          onClose={() => setShowHelp(false)}
          title="Top Bottleneck Stages"
          content={BOTTLENECK_STAGES_HELP}
        />
        <EmptyStateV2
          tone="success"
          icon={TrendingUp}
          title="No significant bottlenecks"
          description="Every stage is inside its SLA for the current filters."
        />
      </div>
    );
  }

  return (
    <div className="glass-panel p-4">
      <div className="flex items-center justify-between mb-3 pb-2 border-b border-border/50">
        <LabelTitle>Top bottleneck stages</LabelTitle>
        <IconButton aria-label="Help for bottleneck stages" onClick={() => setShowHelp(true)}>
          <HelpCircle className="w-5 h-5" />
        </IconButton>
      </div>
      <HelpDrawer
        isOpen={showHelp}
        onClose={() => setShowHelp(false)}
        title="Top Bottleneck Stages"
        content={BOTTLENECK_STAGES_HELP}
      />

      {/* Stage Cards */}
      <div className="space-y-3 mt-4">
        {stages.slice(0, 5).map((stage, index) => {
          const policy = DEFAULT_SLA_POLICIES.find((p) => p.stage_key === stage.stage_key);
          const slaHours = policy?.sla_hours ?? 72;
          const breachRatePercent = (stage.breach_rate * 100).toFixed(0);
          const severity = getSeverityInfo(stage.breach_rate);
          const isExpanded = expanded === stage.stage_key;
          const ownerColorClass = getOwnerTypeColor(stage.owner_type);

          return (
            <div
              key={stage.stage_key}
              className="rounded-lg border border-border/50 bg-muted/30 overflow-hidden"
              style={{ borderLeftWidth: '4px', borderLeftColor: severity.borderColor }}
            >
              {/* Main Row — two buttons side by side: the row expands its
                  details, the breach figure opens the candidates it counts.
                  Both are real buttons: pointer cursor, keyboard-operable,
                  44px tall. */}
              <div className="flex items-stretch">
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-controls={`bottleneck-stage-${stage.stage_key}`}
                  onClick={() => {
                    setExpanded(isExpanded ? null : stage.stage_key);
                    if (onStageClick && !isExpanded) onStageClick(stage.stage_key);
                  }}
                  className="flex-1 min-w-0 min-h-[44px] text-left p-4 hover:bg-muted/50 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <div className="flex items-center justify-between gap-3">
                    {/* Left: Rank + Stage + Median / SLA */}
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-7 h-7 rounded-lg bg-muted/30 flex items-center justify-center text-sm font-bold text-muted-foreground shrink-0">
                        {index + 1}
                      </span>
                      {isMobile ? (
                        <div className="min-w-0">
                          <span className="block text-sm font-semibold text-foreground break-words">
                            {stageName(stage.display_name)}
                          </span>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-xs text-muted-foreground">
                            <span className={`px-1.5 py-0.5 rounded text-micro font-medium border ${ownerColorClass}`}>
                              {getOwnerTypeLabel(stage.owner_type)}
                            </span>
                            {/* Each figure stays with its label; the line
                                breaks only between the two. */}
                            <span className="tabular-nums">
                              <span className="whitespace-nowrap">Median {formatHours(stage.median_dwell_hours)} ·</span>{' '}
                              <span className="whitespace-nowrap">SLA {formatHours(slaHours)}</span>
                            </span>
                          </div>
                        </div>
                      ) : (
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-foreground truncate">
                            {stageName(stage.display_name)}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded text-micro font-medium border ${ownerColorClass}`}>
                            {getOwnerTypeLabel(stage.owner_type)}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            Median: {formatHours(stage.median_dwell_hours)}
                          </span>
                          <span className="opacity-50">|</span>
                          <span>SLA: {formatHours(slaHours)}</span>
                        </div>
                      </div>
                      )}
                    </div>

                    {/* Right: Score + disclosure */}
                    <div className="flex items-center gap-4 shrink-0">
                      <div className="text-right hidden sm:block">
                        <TinyLabel>Score</TinyLabel>
                        <div className="tabular-nums font-bold text-lg text-foreground">
                          {stage.bottleneck_score.toFixed(1)}
                        </div>
                      </div>
                      <ChevronRight
                        className={`w-5 h-5 text-muted-foreground transition-transform ${
                          isExpanded ? 'rotate-90' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                </button>

                {/* Breach rate: the number opens the stays it was counted from. */}
                <button
                  type="button"
                  onClick={() => openStage(stage, slaHours)}
                  aria-label={`Open the ${stage.breach_count} breached of ${stage.candidate_count} candidates measured in ${stageName(stage.display_name)}`}
                  className="shrink-0 min-h-[44px] px-4 border-l border-border/50 text-right hover:bg-muted/50 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <div className={`tabular-nums text-lg font-bold ${severity.color}`}>
                    {breachRatePercent}%
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {stage.breach_count}/{stage.candidate_count}
                  </div>
                </button>
              </div>

              {/* Expanded Details */}
              {isExpanded && (
                <div id={`bottleneck-stage-${stage.stage_key}`} className="px-4 pb-4 pt-2 border-t border-border/50">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                    <div>
                      <TinyLabel>P90 dwell</TinyLabel>
                      <p className="tabular-nums font-semibold text-foreground mt-1">
                        {formatHours(stage.p90_dwell_hours)}
                      </p>
                    </div>
                    <div>
                      <TinyLabel>Total over</TinyLabel>
                      <p className="tabular-nums font-semibold text-destructive mt-1">
                        +{formatHours(stage.total_breach_hours)}
                      </p>
                    </div>
                    <div>
                      <TinyLabel>Avg over</TinyLabel>
                      <p className="tabular-nums font-semibold text-warning mt-1">
                        +{formatHours(stage.breach_count > 0 ? stage.total_breach_hours / stage.breach_count : 0)}
                      </p>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="mt-3">
                    <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
                      <span>Breach Distribution</span>
                      <button
                        type="button"
                        onClick={() => openStage(stage, slaHours)}
                        aria-label={`Open the ${stage.breach_count} breached of ${stage.candidate_count} candidates measured in ${stageName(stage.display_name)}`}
                        className={INLINE_EVIDENCE_BUTTON}
                      >
                        {stage.breach_count} breached / {stage.candidate_count} total
                      </button>
                    </div>
                    <div className="h-2 bg-muted/30 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] ${severity.barClass}`}
                        style={{ width: `${Math.min(stage.breach_rate * 100, 100)}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {/* How the score is worked out, and the severity bands, are in the
          section's "?" (BOTTLENECK_STAGES_HELP). */}
    </div>
  );
}

export default BottleneckStagesPanelV2;
