// Pure helper for funnel Pass-Through Rate (PTR) calculations.
// Extracted from OverviewTabV2 FunnelTooltip for testability.

export interface FunnelMetricDef {
  key: string;
  label: string;
  dataKey: string;
  color: string;
}

export interface StepPTR {
  from: string;
  to: string;
  rate: number | null;
  toColor: string;
}

export interface OverallPTR {
  from: string;
  to: string;
  rate: number | null;
}

/**
 * Calculate step-by-step PTRs between consecutive selected funnel stages.
 *
 * Per-week buckets do NOT share a cohort across stages — an offer extended
 * in week N becomes a hire in week N+k. When toValue exceeds fromValue in
 * the same bucket, the ratio is structurally meaningless (the to-stage is
 * drawing from upstream weeks, not the same-week from-stage). We return
 * null in that case so the UI renders "—" instead of a misleading >100%.
 * This is most visible at the Offers → Hires step, where lag is intrinsic.
 *
 * A null count is unknown (held interviews at a stage the data records no
 * interview at), so any rate touching it is unknown too — never 0.
 */
export function calcStepPTRs(
  activeMetrics: FunnelMetricDef[],
  data: Record<string, number | null>
): StepPTR[] {
  const ptrs: StepPTR[] = [];
  for (let i = 1; i < activeMetrics.length; i++) {
    const fromMetric = activeMetrics[i - 1];
    const toMetric = activeMetrics[i];
    const fromValue = data[fromMetric.dataKey] || 0;
    const toValue = data[toMetric.dataKey] || 0;

    let rate: number | null;
    if (data[fromMetric.dataKey] === null || data[toMetric.dataKey] === null) {
      rate = null;
    } else if (fromValue === 0) {
      rate = toValue === 0 ? 0 : null;
    } else if (toValue > fromValue) {
      // Cohort-mismatch: hires this week came from offers in earlier weeks.
      // Reporting (toValue/fromValue)*100 here yields >100% noise.
      rate = null;
    } else {
      rate = (toValue / fromValue) * 100;
    }

    ptrs.push({
      from: fromMetric.label,
      to: toMetric.label,
      rate,
      toColor: toMetric.color,
    });
  }
  return ptrs;
}

/**
 * Calculate the overall end-to-end PTR across the selected funnel stages.
 *
 * Always labels the result as first-selected → last-selected (the true
 * end-to-end range). Returns null when fewer than 3 stages are selected.
 */
export function calcOverallPTR(
  activeMetrics: FunnelMetricDef[],
  data: Record<string, number | null>
): OverallPTR | null {
  if (activeMetrics.length < 3) return null;

  const firstMetric = activeMetrics[0];
  const lastMetric = activeMetrics[activeMetrics.length - 1];
  const firstValue = data[firstMetric.dataKey] || 0;
  const lastValue = data[lastMetric.dataKey] || 0;

  let rate: number | null;
  if (data[firstMetric.dataKey] === null || data[lastMetric.dataKey] === null) {
    rate = null;
  } else if (firstValue === 0) {
    rate = lastValue === 0 ? 0 : null;
  } else if (lastValue > firstValue) {
    // Same cohort-mismatch protection as calcStepPTRs.
    rate = null;
  } else {
    rate = (lastValue / firstValue) * 100;
  }

  return {
    from: firstMetric.label,
    to: lastMetric.label,
    rate,
  };
}
