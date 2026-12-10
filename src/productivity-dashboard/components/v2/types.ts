// V2 Component Types - Maps V0 types to existing dashboard data

export type RiskLevel = 'good' | 'warn' | 'bad' | 'neutral';

export interface KPIMetric {
  id?: string;
  label: string;
  value: number | string;
  subtitle?: string;
  change?: number;
  trend?: 'up' | 'down' | 'flat';
  status: RiskLevel;
  helpText?: string;
  /**
   * Metric ID tracked by services/enrichment/confidenceScorer.ts. When set,
   * consumers look up state.confidenceSummary.metrics[this id] and render a
   * low-confidence indicator on the KPI. Optional — leave undefined for KPIs
   * the scorer does not track (e.g. Stalled Reqs is a hygiene signal, not a
   * field-completeness metric).
   *
   * Valid IDs: ttf, offer_acceptance_rate, source_mix, pipeline_velocity,
   * hire_count, funnel, recruiter_capacity, hm_feedback_latency.
   */
  confidenceMetricId?: string;
}

export interface PipelineStage {
  name: string;
  count: number;          // forward-filled
  /** The candidates behind `count` (reached this stage or later). Absent where a producer kept none. */
  candidateIds?: string[];
  explicitCount: number;  // explicit STAGE_CHANGE events only
  /** Median days a candidate stayed in this stage; null where no stay was measured (never 0). */
  avgDays: number | null;
  conversionRate: number;
  /** Offer stage only: offers in this count still waiting on a candidate's answer (named beside the rate; not in it). */
  pendingCount?: number;
  /** Offer stage only: the rate is accepted / decided (accepted + declined). */
  acceptedCount?: number;
  declinedCount?: number;
  decidedCount?: number;
  /** Offer stage only: closed with no candidate decision (company rejected, moved, undated withdrawal); in neither half of the rate. */
  closedCount?: number;
}

/** Unit of a BottleneckItem's `value`, declared by whoever computed it. */
export type BottleneckUnit = 'days' | 'percent' | 'count' | 'hours';

export interface BottleneckItem {
  id: string;
  /** For a hiring manager's row: whose waits the value is the median of. */
  hmId?: string;
  type: 'stage' | 'recruiter' | 'department' | 'requisition';
  name: string;
  severity: RiskLevel;
  metric: string;
  value: number;
  /**
   * The unit `value` is in. Set by the producer, which already knows what it
   * computed. Optional only so an item built before this field existed still
   * renders; the panel falls back to reading the metric label in that case.
   */
  unit?: BottleneckUnit;
  impact: string;
  recommendation: string;
}

export interface TeamCapacity {
  team: string;
  totalCapacity: number;
  usedCapacity: number;
  utilization: number;
  headcount: number;
  openReqs: number;
}

export interface DateRange {
  start: Date;
  end: Date;
}

export interface FilterState {
  dateRange: DateRange;
  recruiters: string[];
  departments: string[];
  regions: string[];
  priorities: string[];
  statuses: string[];
}

export interface RequisitionV2 {
  id: string;
  title: string;
  department: string;
  level: string;
  priority: 'critical' | 'high' | 'medium' | 'low';
  status: 'open' | 'sourcing' | 'screening' | 'interviewing' | 'offer' | 'closed' | 'on-hold';
  openDate: string;
  targetCloseDate: string;
  assignedRecruiter: string | null;
  hiringManager: string;
  location: string;
  candidates: number;
  interviews: number;
  offers: number;
  daysOpen: number;
  healthScore: number | null;
}
