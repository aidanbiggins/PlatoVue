/**
 * The Weekly funnel activity chart's tooltip: the week's counts for the
 * visible series and the same-week pass-through ratios between them.
 */
import { TinyLabel } from '../HeadingsV2';
import { NA } from '../format';
import { calcStepPTRs, calcOverallPTR } from '../../../services/funnelPtrCalc';
import { FUNNEL_METRICS, dottedKeyOf, plottedKeyOf, plottedLabelOf, type FunnelMetricKey, type InterviewMode } from './funnelMetrics';

interface FunnelTooltipProps {
  /** Recharts hands these to the tooltip it clones. */
  active?: any;
  payload?: any;
  label?: any;
  selectedFunnelMetrics: Set<FunnelMetricKey>;
  interviewMode: InterviewMode;
  isMobile: boolean;
}

// Custom tooltip for funnel chart with PTR calculations
export const FunnelTooltip = ({ active, payload, label, selectedFunnelMetrics, interviewMode, isMobile }: FunnelTooltipProps) => {
  if (!active || !payload || payload.length === 0) return null;
  const data = payload[0]?.payload || {};

  // Get active metrics in funnel order (important for PTR calculation)
  const activeMetrics = FUNNEL_METRICS.filter(m => selectedFunnelMetrics.has(m.key));

  // Calculate PTRs via extracted helpers. Exits (withdrawals, offer
  // declines) are shown as counts but never as a pass-through step, and the
  // fitted `*Trend` keys never enter this list at all — the rates stay
  // ratios of real weekly counts.
  // Rates run on the solid series: held, or entered when only entered is
  // shown. Never between an entered and a held count.
  const activeStages = activeMetrics.filter(m => m.inFunnel)
    .map(m => ({ key: m.key, label: plottedLabelOf(m, interviewMode), dataKey: plottedKeyOf(m, interviewMode), color: m.color }));
  const ptrs = calcStepPTRs(activeStages, data);
  const overallPTR = calcOverallPTR(activeStages, data);
  const count = (raw: unknown) => (raw === null ? NA : (raw as number) || 0);

  return (
    <div className="recharts-default-tooltip p-3 min-w-[220px]">
      <div className="font-semibold text-foreground mb-3">{label}</div>

      {/* Raw counts section */}
      <div className="space-y-1 mb-3">
        {activeMetrics.map(metric => {
          const both = !!dottedKeyOf(metric, interviewMode);
          return (
            <div key={metric.key} className="flex justify-between items-center gap-6 text-sm">
              <span style={{ color: metric.color }}>{both ? metric.entered!.stageLabel : plottedLabelOf(metric, interviewMode)}</span>
              <span className="tabular-nums text-foreground">
                {both
                  ? `${count(data[metric.entered!.key])} entered · ${count(data[metric.dataKey])} held`
                  : count(data[plottedKeyOf(metric, interviewMode)])}
              </span>
            </div>
          );
        })}
      </div>

      {/* PTR section - always show if 2+ stages selected */}
      {ptrs.length > 0 && (
        <div className="border-t border-border pt-2 space-y-1">
          {/* This week's counts divided, not a cohort followed through: named so
              it is not read beside Pipeline health's decided-offer rate or the
              Recruiter page's offer-to-hire rate as the same number. */}
          <TinyLabel className="mb-1">Same-week ratios, not a cohort</TinyLabel>
          {ptrs.map((ptr, i) => (
            <div key={i} className="flex justify-between items-center gap-4 text-xs">
              <span className="text-muted-foreground">
                {ptr.from} → {ptr.to}
              </span>
              <span className="tabular-nums" style={{ color: ptr.rate !== null ? ptr.toColor : undefined }}>
                {ptr.rate !== null ? `${ptr.rate.toFixed(1)}%` : NA}
              </span>
            </div>
          ))}
          {overallPTR && (
            <div className="flex justify-between items-center gap-4 text-xs pt-1 border-t border-border/50 mt-1">
              <span className="text-muted-foreground font-medium">
                Overall ({overallPTR.from} → {overallPTR.to})
              </span>
              <span className="tabular-nums text-sm text-foreground font-medium">
                {overallPTR.rate !== null ? `${overallPTR.rate.toFixed(1)}%` : NA}
              </span>
            </div>
          )}
        </div>
      )}
      <p className="mt-2 text-xs text-muted-foreground">{isMobile ? 'Tap' : 'Click'} to open this week's people</p>
    </div>
  );
};
