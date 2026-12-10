import React from 'react';
import { ChevronRight } from 'lucide-react';
import { EmptyStateV2 } from './EmptyStateV2';
import { EntityLink } from './common/EntityLink';
import type { BottleneckItem, BottleneckUnit, RiskLevel } from './types';

interface BottleneckPanelV2Props {
  bottlenecks: BottleneckItem[];
  onRiskClick?: (riskId: string) => void;
  /**
   * The metrics pass has not settled yet (see `useMetricsReadiness`). An empty
   * `bottlenecks` array is then a gap, not a finding, so the panel pulses
   * instead of claiming "No bottlenecks detected".
   */
  computing?: boolean;
}

/** Rows are neutral. Severity rides the status stripe on the left edge and
 *  the value colour — never a tinted background. */
export const SEVERITY_BORDER: Record<RiskLevel, string> = {
  bad: 'hsl(var(--destructive))',
  warn: 'hsl(var(--warning))',
  good: 'hsl(var(--success))',
  neutral: 'hsl(var(--muted-foreground))',
};

const SEVERITY_TEXT: Record<RiskLevel, string> = {
  bad: 'text-destructive',
  warn: 'text-warning',
  good: 'text-success',
  neutral: 'text-muted-foreground',
};

// The compact units format.ts#formatLatency writes in cells and tiles
// ("7d", "36h"); producers hand over values already rounded, so only the
// unit's spelling is set here.
const UNIT_SUFFIX: Record<BottleneckUnit, string> = {
  days: 'd',
  hours: 'h',
  percent: '%',
  count: '',
};

/**
 * Legacy fallback for items built before `unit` existed: read the unit off the
 * metric label. Producers set `unit` explicitly; nothing new is inferred here.
 */
function inferUnitFromMetric(metric: string): BottleneckUnit {
  if (metric.includes('Rate') || metric.includes('Utilization')) return 'percent';
  if (metric.includes('Time') || metric.includes('Days')) return 'days';
  return 'count';
}

/**
 * A hiring manager's row ("Slow HM feedback · <name>", commandCenterHelpers
 * createBottlenecks) splits into its label and the person, so the name can
 * open their page. Any other row has no person in it.
 */
export function bottleneckPerson(bottleneck: BottleneckItem): { label: string; name: string; hmId: string } | null {
  const at = bottleneck.hmId ? bottleneck.name.lastIndexOf(' · ') : -1;
  if (!bottleneck.hmId || at < 0) return null;
  return { label: bottleneck.name.slice(0, at + 3), name: bottleneck.name.slice(at + 3), hmId: bottleneck.hmId };
}

export function BottleneckPanelV2({ bottlenecks, onRiskClick, computing = false }: BottleneckPanelV2Props) {
  const sortedBottlenecks = [...bottlenecks].sort((a, b) => {
    const severityOrder: Record<RiskLevel, number> = { bad: 0, warn: 1, neutral: 2, good: 3 };
    return severityOrder[a.severity] - severityOrder[b.severity];
  });

  if (computing && sortedBottlenecks.length === 0) {
    return (
      <div className="glass-panel">
        <div
          className="animate-pulse divide-y divide-border"
          role="status"
          aria-live="polite"
          aria-label="Loading bottlenecks"
        >
          {[0, 1, 2].map((i) => (
            <div key={i} className="px-4 py-3 space-y-2">
              <div className="h-4 w-1/2 rounded bg-muted" />
              <div className="h-3 w-3/4 rounded bg-muted" />
              <div className="h-3 w-2/3 rounded bg-muted" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (sortedBottlenecks.length === 0) {
    return (
      <EmptyStateV2
        className="glass-panel px-6"
        title="No bottlenecks detected"
        description="No stage, recruiter or requisition is holding the pipeline back in this period."
      />
    );
  }

  // Flat rows, the same list pattern as Actions beside it. The number leads
  // each row and one line says what it counts; what to do about it is in
  // the drawer the row opens.
  return (
    <div className="glass-panel overflow-hidden">
      <div className="divide-y divide-border">
        {sortedBottlenecks.map((bottleneck) => {
          const isClickable = !!onRiskClick;
          const rowClass = 'relative flex w-full items-start gap-3 px-4 py-3 text-left transition-colors';
          const unit = UNIT_SUFFIX[bottleneck.unit ?? inferUnitFromMetric(bottleneck.metric)];
          const person = bottleneckPerson(bottleneck);

          const body = (
            <>
              {/* Severity rides a slim stripe on the left edge, as on a KPI
                  tile, and the value's colour: never a tinted fill. */}
              <span
                aria-hidden="true"
                data-bottleneck-status={bottleneck.severity}
                className="pointer-events-none absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full"
                style={{ backgroundColor: SEVERITY_BORDER[bottleneck.severity] }}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate text-sm font-medium text-foreground">
                    {person ? <>{person.label}<span className="pointer-events-auto"><EntityLink kind="hm" id={person.hmId} from="Command Center">{person.name}</EntityLink></span></> : bottleneck.name}
                  </span>
                  <span className={`shrink-0 text-lg font-semibold leading-none tabular-nums tracking-tight ${SEVERITY_TEXT[bottleneck.severity]}`}>
                    {bottleneck.value}{unit}
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">{bottleneck.metric}</div>
                {bottleneck.impact && <p className="mt-1.5 text-xs text-foreground/80">{bottleneck.impact}</p>}
              </div>
              {isClickable && (
                <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              )}
            </>
          );

          // A row naming a hiring manager: the row's button lies under the
          // line, so the name over it opens their page (never a button inside a button).
          if (isClickable && person) {
            return (
              <div key={bottleneck.id} className="relative">
                <button
                  type="button"
                  onClick={() => onRiskClick?.(bottleneck.id)}
                  aria-label={`${bottleneck.name}: ${bottleneck.value}${unit}, ${bottleneck.metric}`}
                  className="absolute inset-0 w-full cursor-pointer transition-colors hover:bg-muted/30 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
                />
                <div className={`${rowClass} pointer-events-none`}>{body}</div>
              </div>
            );
          }

          // Only render a button when there is somewhere to go.
          return isClickable ? (
            <button
              key={bottleneck.id}
              type="button"
              onClick={() => onRiskClick?.(bottleneck.id)}
              className={`${rowClass} cursor-pointer hover:bg-muted/30 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50`}
            >
              {body}
            </button>
          ) : (
            <div key={bottleneck.id} className={rowClass}>
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}
