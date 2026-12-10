// Metric formula definitions.
//
// This file used to also export a `MetricDrillDown` modal. Nothing rendered it,
// so the component was deleted and only the formula table it carried is left,
// for the legacy V1 tabs' `DataDrillDownModal`. V2 opens every number's rows
// in the shared evidence drawer and imports nothing from here.

export const METRIC_FORMULAS: Record<string, { formula: string; description: string }> = {
  hires: {
    formula: 'COUNT(candidates WHERE disposition = "Hired" AND hired_at IN date_range)',
    description: 'Number of candidates hired within the selected date range'
  },
  weightedHires: {
    formula: 'SUM(complexity_score FOR EACH hire)',
    description: 'Sum of complexity scores for all hires in the date range'
  },
  offersExtended: {
    formula: 'COUNT(candidates WHERE offer_extended_at IN date_range)',
    description: 'Number of offers extended within the selected date range'
  },
  offerAcceptanceRate: {
    formula: 'offers_accepted / offers_extended',
    description: 'Percentage of extended offers that were accepted'
  },
  openReqs: {
    formula: 'COUNT(owned reqs open in the ATS and not stale)',
    description: 'Requisitions this recruiter owns that are open. A req the ATS calls open with no activity past the stale-req threshold (120 days unless changed in Settings) counts as stale, not open.'
  },
  timeToFill: {
    formula: 'MEDIAN(closed_at - opened_at FOR reqs closed IN date_range)',
    description: 'Median number of days from req open to close'
  },
  productivityIndex: {
    formula: '(weighted_hires + weighted_offers * 0.5) / (active_req_load + 1)',
    description: 'Normalized productivity score accounting for complexity and workload'
  },
  hmWeight: {
    formula: 'CLAMP(hm_decision_latency / p50_all_hm_latency, 0.8, 1.3)',
    description: 'Hiring manager friction multiplier based on relative decision speed'
  },
  complexityScore: {
    formula: 'level_weight × market_weight × niche_weight × hm_weight',
    description: 'Overall complexity multiplier for a requisition'
  },
  screenToHmConversion: {
    formula: 'COUNT(entered HM_SCREEN) / COUNT(entered SCREEN) for candidates entering SCREEN in range',
    description: 'Percentage of screened candidates submitted to hiring manager'
  }
};
