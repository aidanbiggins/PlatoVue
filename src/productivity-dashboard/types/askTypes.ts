// Ask PlatoVue Types
// Types for the Ask PlatoVue conversational interface

import type { OutreachStatusKind } from './outreach';
import type { BlueprintSummary } from '../../shared/blueprintSummary';

// ─────────────────────────────────────────────────────────────
// Risk Types
// ─────────────────────────────────────────────────────────────

export type RiskType = 'zombie' | 'stalled' | 'pipeline_gap' | 'hm_delay' | 'offer_risk' | 'at_risk';

// ─────────────────────────────────────────────────────────────
// KPI Metric
// ─────────────────────────────────────────────────────────────

export interface KPIMetric {
  value: number | null;
  unit: string;                              // 'days', '%', 'count'
  threshold: {
    green: number;
    yellow: number;
    red: number;
  };
  status: 'green' | 'yellow' | 'red';
  n: number;                                 // Sample size
  trend: 'up' | 'down' | 'flat' | null;
  /** Offers extended in the window that have neither been accepted nor declined yet.
   *  Only set on accept_rate: pending offers are not decisions, so they are excluded
   *  from the rate and carried here instead of being hidden. */
  pending?: number;
  /** Hires this metric could not measure because the ATS supplies no usable
   *  start for them — no opening date, or dates that run backwards. Surfaced
   *  so the exclusion is never silent and never read as a fast result. */
  not_measurable?: number;
  /** Measured hires whose clock started after the candidate had already
   *  applied. Real elapsed time, but it measures how fast the headcount was
   *  opened rather than how long the search took. */
  started_after_applied?: number;
}

// ─────────────────────────────────────────────────────────────
// Explain Types
// ─────────────────────────────────────────────────────────────

export interface ExplainDriver {
  factor: string;                            // "HM Screen stage"
  impact: string;                            // "adds 4.2 days on average"
  evidence_key: string;                      // Fact Pack key path
}

export interface ExplainSummary {
  /** False when the explain engine has not run for this view. Callers must say
   *  "not loaded" rather than reading the null value as a computed result. */
  available?: boolean;
  unavailable_reason?: string;
  metric_name: string;
  value: number | null;
  unit: string;
  top_drivers: ExplainDriver[];              // Max 3
  exclusions: string[];                      // What was excluded from calc
  confidence: 'high' | 'medium' | 'low';
  n: number;
}

// ─────────────────────────────────────────────────────────────
// Action Types
// ─────────────────────────────────────────────────────────────

export interface ActionSummary {
  action_id: string;
  title: string;
  owner_type: 'RECRUITER' | 'HIRING_MANAGER' | 'TA_OPS';
  owner_label: string;                       // "Recruiter 3" (anonymized)
  priority: 'P0' | 'P1' | 'P2';
  action_type: string;
  due_in_days: number;
  req_id: string | null;
  req_title: string | null;                  // Redacted
}

// ─────────────────────────────────────────────────────────────
// Risk Types
// ─────────────────────────────────────────────────────────────

export interface RiskSummary {
  risk_id: string;
  req_id: string;
  req_title: string;                         // Redacted
  risk_type: RiskType;
  failure_mode: string;                      // Human-readable
  days_open: number | null;
  candidate_count: number;
  owner_label: string;                       // "Recruiter 2" (anonymized)
  top_driver: string;                        // Main cause
}

// ─────────────────────────────────────────────────────────────
// Velocity Types
// ─────────────────────────────────────────────────────────────

export interface FunnelStage {
  stage: string;                             // Canonical stage name
  /** Candidates that REACHED this stage (any event carrying it as to_stage,
   *  plus the candidate's own current stage / offer / hire markers) — not a
   *  current_stage snapshot. */
  candidate_count: number;
  conversion_rate: number | null;            // Reached next stage / reached this stage, 0-1; null when it is not a rate
  /** Why conversion_rate is null when the counts exist: more candidates reached
   *  the next stage than this one (they skipped it), so the ratio is not a pass-through. */
  conversion_note?: string;
  avg_days: number | null;                   // Mean days spent in this stage
  median_days: number | null;                // Median days spent in this stage
  is_bottleneck: boolean;
}

// ─────────────────────────────────────────────────────────────
// Source Types
// ─────────────────────────────────────────────────────────────

export interface SourceSummary {
  source_name: string;
  candidate_count: number;
  hire_count: number;
  conversion_rate: number | null;            // 0-1
  quality_score: number | null;              // 0-100
}

// ─────────────────────────────────────────────────────────────
// Recruiter Performance Types
// ─────────────────────────────────────────────────────────────

export interface RecruiterPerformanceSummary {
  anonymized_id: string;               // Stable ID for deep links (hash of user_id)
  anonymized_label: string;            // "Recruiter 1", "Recruiter 2", etc.
  open_reqs: number;                   // Current open requisitions
  hires_in_period: number;             // Hires during data window
  offers_in_period: number;            // Offers during data window
  avg_ttf: number | null;              // Average time to fill (days)
  active_candidates: number;           // Active candidates across all reqs
  productivity_score: number | null;   // Composite score 0-100 (hires + offers weighted)
}

// ─────────────────────────────────────────────────────────────
// Hiring Manager Ownership Types
// ─────────────────────────────────────────────────────────────

export interface HMOwnershipEntry {
  anonymized_id: string;               // Stable hash of hm_id for deep links
  hm_label: string;                    // "Manager 1", "Manager 2", etc.
  open_req_count: number;              // Number of open reqs owned
  req_ids: string[];                   // Up to 10 company-facing req numbers (falls back to req_id)
  avg_hm_latency?: number | null;      // Optional: average HM latency in days
}

export interface HiringManagerOwnershipSummary {
  available: boolean;                  // Whether HM ownership data is available
  unavailable_reason?: string;         // Reason if not available
  total_hiring_managers: number;       // Total unique HMs
  open_reqs_by_hm: HMOwnershipEntry[]; // Top 10 HMs by open req count
  n: number;                           // Sample size (HMs with open reqs)
  confidence: 'high' | 'medium' | 'low';
}

// ─────────────────────────────────────────────────────────────
// Glossary Types
// ─────────────────────────────────────────────────────────────

export interface GlossaryEntry {
  term: string;
  definition: string;
  formula: string | null;
  example: string | null;
}

// ─────────────────────────────────────────────────────────────
// Bottleneck/SLA Types
// ─────────────────────────────────────────────────────────────

export interface BottleneckStageSummary {
  stage: string;                             // Canonical stage key
  display_name: string;                      // Human-readable name
  median_hours: number;                      // Median dwell time
  sla_hours: number;                         // SLA threshold
  breach_rate: number;                       // 0-1, percentage breaching
  bottleneck_score: number;                  // Composite score for ranking
}

export interface BottleneckFactPack {
  available: boolean;                        // Whether bottleneck data is available
  unavailable_reason?: string;               // Reason if not available

  /** Top 5 bottleneck stages ranked by score */
  top_stages: BottleneckStageSummary[];

  /** Summary statistics */
  summary: {
    total_breaches: number;
    total_breach_hours: number;
    breaches_by_owner_type: Record<string, number>;
    worst_stage: string | null;
    worst_owner_type: string | null;
    /**
     * The stage with the most waits past its SLA, counted over every stage
     * the Bottlenecks page counts (its breach_counts), not only the five in
     * top_stages. Null with no breach; absent on packs built before it was added.
     */
    most_breached_stage?: { stage: string; display_name: string; breach_count: number; sla_hours: number } | null;
  };

  /** Coverage status for gating */
  coverage: {
    is_sufficient: boolean;
    snapshot_count: number;
    day_span: number;
    coverage_percent: number;
  };

  /** Deep link to bottleneck page */
  deep_link: '/diagnose/bottlenecks';

  /** Still being measured (the browser's /ask adds it after first paint): its zeros are not counts yet. */
  pending?: boolean;
}

// ─────────────────────────────────────────────────────────────
// Outreach (Juicebox) Types
// ─────────────────────────────────────────────────────────────

/**
 * One week of Juicebox outreach. Weeks run Monday to Sunday in UTC. A week
 * that was never synced carries null counts: unknown, never 0.
 */
export interface OutreachPackWeek {
  week_start: string;                        // The Monday, YYYY-MM-DD (UTC)
  synced: boolean;
  contacted: number | null;                  // Put into outreach
  replied_so_far: number | null;
  positive_so_far: number | null;
  scheduling_so_far: number | null;
  by_agents_no_one_approving: number | null;
  still_in_sequences: number | null;
  may_be_incomplete: boolean;                // A read of the week hit Juicebox's 100-row limit
}

/** One PlatoVue person's outreach, labelled as recruiter_performance labels them. */
export interface OutreachPackPerson {
  anonymized_label: string;                  // "Recruiter 3": the same person everywhere in the pack
  contacted: number;
  /** Leads an agent put into outreach with no one approving, counted for the owner of the agent's project. */
  by_agents_no_one_approving: number;
  replied_so_far: number;
  positive_so_far: number;
  scheduling_so_far: number;
  still_in_sequences: number;
  no_longer_active: boolean;
}

/**
 * Juicebox outreach over the dashboard's date range. `available: false`
 * means there is nothing to report (not connected, not loaded, no week
 * synced), and every count is absent rather than 0.
 */
export interface OutreachPackSection {
  available: boolean;
  unavailable_reason?: string;
  /** 'ok' when the connection is healthy; otherwise the state it is in. */
  status: 'ok' | Exclude<OutreachStatusKind, 'ready'>;
  /** Why the numbers may be behind (a sign-in needed, a sync that stopped). */
  status_note: string | null;
  last_synced_at: string | null;
  /** The shown week read longest ago, when the last sync did not read it: its replies are as of read_at, not last_synced_at. */
  oldest_week_read: { week_start: string; read_at: string } | null;
  window: {
    first_week: string | null;
    last_week: string | null;
    complete_weeks: number;
    note: string;
  };
  coverage: {
    history_starts: string | null;
    synced_through: string | null;
    weeks_not_synced: number;
    weeks_not_synced_before_history: number;
    weeks_may_be_incomplete: number;
    note: string | null;
  };
  filters_applied: string[];
  filters_not_applied: string[];
  filter_note: string | null;
  totals: {
    contacted: number;
    replied_so_far: number;
    replied_so_far_pct: number | null;
    positive_so_far: number;
    scheduling_so_far: number;
    still_in_sequences: number;
    by_enrolled_by: {
      by_a_person: number;
      by_an_agent_approved: number;
      by_an_agent_no_one_approving: number;
    };
    agent_auto_share_pct: number | null;
    /** The same number of complete weeks just before; null unless every week on both sides is complete (synced, under the 100-row limit, read after it ended). */
    prior_contacted: number | null;
    change_vs_prior_pct: number | null;
    /** Why there is no comparison, when a week on either side is not complete; null otherwise. */
    change_vs_prior_note: string | null;
  } | null;
  last_complete_week: OutreachPackWeek | null;
  this_week_so_far: (OutreachPackWeek & { week_in_progress: true }) | null;
  /** Complete weeks of the range, oldest first, at most 13. */
  weekly: OutreachPackWeek[];
  /** The top people by people put into outreach, at most 8. */
  people: OutreachPackPerson[];
  people_total: number;
  not_matched: {
    people: number;
    contacted: number;
    by_agents_no_one_approving: number;
    /** The most any one of these users put into outreach: a number only, so "the most" is said only when a PlatoVue person tops it. */
    most_by_one_user: number;
  } | null;
  no_owner: { contacted: number; by_agents_no_one_approving: number } | null;
  /** Outreach by the company on each person's Juicebox shortlist profile (migration 124); absent before it is read. */
  by_company?: OutreachCompanyPackSection;
  definitions: Array<{ term: string; definition: string }>;
  caveats: string[];
}

/** One company's (or the asked companies' combined) outreach in the pack. */
export interface OutreachCompanyPackRow {
  company: string;
  contacted: number;
  /** Of everyone put into outreach in the same weeks and scope, percent with one decimal. */
  share_pct: number | null;
  replied_so_far: number;
  replied_so_far_pct: number | null;
  positive_so_far: number;
  scheduling_so_far: number;
  questions_so_far: number;
  not_interested_so_far: number;
  no_reply: number;
  still_in_sequences: number;
  bounced: number;
  cancelled: number;
}

export interface OutreachCompanyPackSection {
  available: boolean;
  unavailable_reason?: string;
  first_week: string | null;
  last_week: string | null;
  weeks_read: number;
  weeks_not_read: number;
  weeks_may_be_incomplete: number;
  as_of: string | null;
  /** Everyone put into outreach over the weeks read (the share's whole). */
  total_contacted: number;
  companies_total: number;
  /** The companies with the most put into outreach, at most 10. */
  top: OutreachCompanyPackRow[];
  /**
   * The companies the question names (every company name containing a
   * term the question uses), added together and one by one; null when the
   * question names none.
   */
  asked: {
    terms: string[];
    names_added: string[];
    unmatched_terms: string[];
    combined: OutreachCompanyPackRow;
    companies: OutreachCompanyPackRow[];
  } | null;
  note: string;
}

// ─────────────────────────────────────────────────────────────
// Complete Fact Pack Structure
// ─────────────────────────────────────────────────────────────

// Active filter context for deep link preservation
export interface FilterContext {
  recruiter_ids: string[];
  date_range_start: string | null;
  date_range_end: string | null;
  date_range_preset: string | null;        // '30', '60', '90', etc.
  functions: string[];
  /** Requisition business units (Greenhouse job custom field), e.g. "ALPHA", "BETA". */
  business_units: string[];
  cost_centers?: string[];
  regions: string[];
}

export interface AskFactPack {
  // META: Dataset metadata and capability flags
  meta: {
    /** Member access (services/askAccess.ts): the sections and guided topics this member's pages close. Absent for full access. */
    access?: { closed_sections: string[]; closed_intents: string[] };
    generated_at: string;                    // ISO timestamp
    org_id: string;
    org_name: string;                        // Redacted if needed
    data_window: {
      start_date: string;                    // ISO date
      end_date: string;                      // ISO date
      days: number;                          // Window size
    };
    sample_sizes: {
      total_reqs: number;
      total_candidates: number;
      total_hires: number;
      total_offers: number;
      total_events: number;
    };
    // Active filter context for deep link preservation
    filter_context: FilterContext;
    capability_flags: {
      has_stage_timing: boolean;             // Can show stage durations
      has_source_data: boolean;              // Source effectiveness available
      has_hm_data: boolean;                  // HM latency data available
      has_forecast_data: boolean;            // Forecast model available
      has_quality_data: boolean;             // Quality metrics available
      ai_enabled: boolean;                   // BYOK key configured & unlocked
      has_outreach_data?: boolean;           // Juicebox outreach has synced weeks in the range
    };
    data_health_score: number;               // 0-100
  };

  // CONTROL_TOWER: KPIs with thresholds and sample sizes
  control_tower: {
    kpis: {
      median_ttf: KPIMetric;
      offer_count: KPIMetric;
      accept_rate: KPIMetric;
      stalled_reqs: KPIMetric;
      hm_latency: KPIMetric;
    };
    /** Median days from application to hire over the same hires as median_ttf.
     *  Always computable from the candidate alone, so it is reported whenever
     *  there are hires — including when time to fill is not measurable. It
     *  carries no threshold: PlatoVue has no benchmark for it, and inventing
     *  one would be a made-up number. It is NOT time to fill. */
    median_time_to_hire?: {
      value: number | null;
      unit: 'days';
      n: number;
    };
    risk_summary: {
      total_at_risk: number;
      by_type: Partial<Record<RiskType, number>>;
    };
    action_summary: {
      /** False when the action queue was not supplied to the builder. Counts are
       *  then meaningless and must be reported as "not loaded", never as zero. */
      available?: boolean;
      unavailable_reason?: string;
      total_open: number;
      /** Live P0/P1 only: stale actions (a month overdue) are counted apart. */
      p0_count: number;
      p1_count: number;
      p2_count: number;
      stale_count?: number;
    };
  };

  // EXPLAIN: Pre-computed explanations for core KPIs
  explain: {
    time_to_offer: ExplainSummary;
    hm_latency: ExplainSummary;
    accept_rate: ExplainSummary;
    pipeline_health: ExplainSummary;
    source_effectiveness: ExplainSummary;
  };

  // ACTIONS: Top actions from Unified Action Queue
  actions: {
    /** False when the action queue was not supplied to the builder. */
    available?: boolean;
    unavailable_reason?: string;
    /** Set when the queue was loaded and nothing is open in this scope. */
    note?: string;
    top_p0: ActionSummary[];                 // Max 5
    top_p1: ActionSummary[];                 // Max 5
    by_owner_type: {
      recruiter: number;
      hiring_manager: number;
      ta_ops: number;
    };
  };

  // RISKS: Top risks from Control Tower (pre-mortem view)
  risks: {
    top_risks: RiskSummary[];                // Max 10
    by_failure_mode: Partial<Record<RiskType, RiskSummary[]>>;
  };

  // FORECAST: Pipeline-based predictions
  forecast: {
    expected_hires: number;
    pipeline_gap: number;                    // open_reqs - expected_hires
    confidence: 'high' | 'medium' | 'low';
    open_reqs: number;
    active_candidates: number;
    probability_weighted_pipeline: number;
  };

  // VELOCITY: Stage timing and funnel metrics
  velocity: {
    funnel: FunnelStage[];
    bottleneck_stage: string | null;
    avg_days_to_offer: number | null;
    avg_days_to_hire: number | null;
    /** Hires per calendar month for the last 12 months (real hire dates only), oldest first. */
    hires_by_month?: Array<{ month: string; hires: number }>;
    /** Precomputed totals over common windows (months listed as YYYY-MM keys of hires_by_month). */
    hires_windows?: Record<'this_quarter_to_date' | 'last_quarter' | 'year_to_date' | 'last_12_months', { label: string; months: string[]; hires: number }>;
  };

  // SOURCES: Source effectiveness summary
  sources: {
    top_by_volume: SourceSummary[];          // Max 5
    top_by_conversion: SourceSummary[];      // Max 5
    total_sources: number;
  };

  // CAPACITY: Team capacity summary
  capacity: {
    total_recruiters: number;
    avg_req_load: number;
    overloaded_count: number;                // > 15 reqs
    underloaded_count: number;               // < 5 reqs
  };

  // RECRUITER_PERFORMANCE: Per-recruiter metrics (anonymized)
  recruiter_performance: {
    available: boolean;                                // Whether recruiter data is available
    unavailable_reason?: string;                       // Reason if not available
    top_by_hires: RecruiterPerformanceSummary[];      // Top 5 by hires
    top_by_productivity: RecruiterPerformanceSummary[]; // Top 5 by score
    bottom_by_productivity: RecruiterPerformanceSummary[]; // Bottom 3 (for coaching)
    team_avg_productivity: number | null;              // Average productivity score
    total_recruiters: number;                          // Total number of recruiters
    n: number;                                         // Sample size (recruiters with activity)
    confidence: 'high' | 'medium' | 'low';            // Confidence in the data
  };

  // HIRING_MANAGER_OWNERSHIP: HM req ownership metrics (anonymized)
  hiring_manager_ownership: HiringManagerOwnershipSummary;

  // BOTTLENECKS: SLA & bottleneck analysis from snapshot diffs
  bottlenecks: BottleneckFactPack;

  // GLOSSARY: Metric definitions for AI context
  glossary: GlossaryEntry[];

  // OUTREACH: Juicebox outreach over the same date range (absent where no summary was supplied)
  outreach?: OutreachPackSection;

  // BLUEPRINT: what Hiring Blueprint measured per role, enough to place a plan for any number of hires and any start date (absent until the benchmarks pass is ready)
  blueprint?: BlueprintPackSection;

  // ATTENTION_ROLES: the open roles needing attention by the Open Req rules, the list the phone's Today shows (absent where the builder had no Open Req build)
  attention_roles?: AttentionRolesPackSection;
}

/** One role needing attention, name-free: the role, why it is on the list, and its counts. */
export interface AttentionRoleFact {
  req_id: string;
  /** Redacted as every req title in the pack is (redactReqTitle). */
  req_title: string;
  /**
   * The Open Req findings that put the role on the list (no recorded stage
   * movement, a stage longer than the historical comparison). The first is
   * the role's top signal, the one its next step on Open Req Status leads
   * with (openReqLeadSignal); the rest follow in the row's order.
   */
  signals: Array<{ id: string; title: string; count: number | null }>;
  /** Weekday business days since the last recorded stage movement; null when unknown. */
  business_days_without_movement: number | null;
  /** Applications waiting past their stage's usual time with nothing booked (the list's second sort key). */
  waiting: number;
}

/**
 * The open roles needing attention (services/phoneBriefService attentionRoles):
 * the exact list, order and cut of the phone's Today "Roles needing attention".
 */
export interface AttentionRolesPackSection {
  available: boolean;
  /** True while the browser's Open Req build has not answered: not counted yet, which is not none. */
  pending?: boolean;
  unavailable_reason?: string;
  /** Open roles in scope: not paused, not review queues (the phone's "of N open roles"). */
  open_roles: number;
  /** Roles needing attention. */
  count: number;
  /** The first BRIEF_LIST_TOP of them, in the phone's order. */
  top: AttentionRoleFact[];
}

/** One measured figure of a Blueprint role (a pass rate or the days between two steps). No row ids. */
export interface BlueprintPackMeasure {
  value: number;
  n: number;
  /** The cohort the measurement came from (a wider one when the role's own had none). */
  from: string;
  borrowed: boolean;
}

/** One role Hiring Blueprint can plan: the 1-hire plan's measurements, as buildBlueprint measured them. */
export interface BlueprintPackRole {
  function: string;
  /** Null for the whole function. */
  level: string | null;
  /** Which entry of `fill_days` holds this role's cohort. */
  fill_key: string;
  cohort: { tier: string; description: string; hires: number; borrowed_from: Record<string, string> };
  p25: number;
  p50: number;
  p75: number;
  p90: number | null;
  /** Days from entering a step to entering the next (offers: to the hire). */
  gaps: Record<string, BlueprintPackMeasure | null>;
  /** Pass rates, 0-1, keyed APPLIED, SCREEN, HM_SCREEN, ONSITE, OFFER. */
  rates: Record<string, BlueprintPackMeasure | null>;
  sources: Array<{ source: string; past_hires: number; share: number; hire_rate: number | null; candidates: number }>;
}

export interface BlueprintPackSection {
  available: boolean;
  unavailable_reason?: string;
  /** The data date the plan counts from (YYYY-MM-DD, UTC). */
  as_of: string;
  /** Roles with at least 5 measured hires in their own function, or function and level. */
  roles: BlueprintPackRole[];
  /** Each cohort's sorted fill days (numbers only). */
  fill_days: Record<string, number[]>;
  /** Every level a function's measured hires carry, so a level below the 5-hire floor can be named. */
  levels: Record<string, string[]>;
  /**
   * Only in the pack a model sees (withBlueprintQuestion): `roles`, `fill_days`
   * and `levels` are emptied, the roles that can be planned are listed here,
   * and the plan for the question asked, already placed, is in `asked`.
   */
  roles_available?: Array<{ function: string; levels: string[] }>;
  asked?: {
    note: string;
    summary: BlueprintSummary;
    /** A level named in the question that has fewer than 5 measured hires; the plan is the whole function's. */
    thin_level: string | null;
    hires_capped: boolean;
    /** A time in the question that is not read as a date (a quarter). */
    unread_time: string | null;
  };
}

// ─────────────────────────────────────────────────────────────
// Anonymization Maps
// ─────────────────────────────────────────────────────────────

export interface AnonymizationMaps {
  recruiters: Map<string, string>;    // original_id -> "Recruiter 1"
  hms: Map<string, string>;           // original_id -> "Manager 1"
  reverse: Map<string, string>;       // "Recruiter 1" -> original_id (for deep links)
}

// ─────────────────────────────────────────────────────────────
// Intent Handler Types
// ─────────────────────────────────────────────────────────────

export interface FactCitation {
  ref: string;                    // "[1]", "[2]", etc.
  key_path: string;               // "control_tower.kpis.median_ttf"
  label: string;                  // "Median TTF: 42 days"
  value: string | number | null;  // The actual value being cited
}

export interface DeepLinkSpec {
  label: string;
  tab: string;
  params: Record<string, string>;
  highlight?: string;
}

export interface IntentResponse {
  answer_markdown: string;
  citations: FactCitation[];
  deep_links: DeepLinkSpec[];
  suggested_questions: string[];
  /**
   * Confidence in the data backing this answer. Handlers that have a clear
   * section-level confidence signal (e.g. explain.confidence, forecast.confidence)
   * should set this so the UI can render a structured badge instead of relying
   * on the user to parse the markdown prose. Omitted when confidence isn't
   * meaningful for the intent.
   */
  confidence?: 'high' | 'medium' | 'low';
}

export interface IntentHandler {
  intent_id: string;
  patterns: RegExp[];
  keywords: string[];
  /** `now` is the clock the pack was built with; a cached pack answers "last month" by its own calendar, not the server's. */
  handler: (factPack: AskFactPack, query?: string, now?: Date) => IntentResponse;
  fact_keys_used: string[];  // Documentation of which keys this handler reads
}

// ─────────────────────────────────────────────────────────────
// AI Response Types
// ─────────────────────────────────────────────────────────────

export interface AICitation {
  ref: string;                       // "[1]", "[2]", etc.
  key_path: string;                  // Exact Fact Pack path
  label: string;                     // Human description
  value: string | number | null;     // The cited value
}

export interface AIDeepLink {
  label: string;
  tab: string;
  params: Record<string, string>;
}

export interface AskAIResponse {
  answer_markdown: string;           // Markdown with [N] citation refs
  citations: AICitation[];           // REQUIRED - at least 1
  suggested_questions: string[];     // Max 3
  deep_links: AIDeepLink[];          // Navigation suggestions
}

// ─────────────────────────────────────────────────────────────
// Validation Types
// ─────────────────────────────────────────────────────────────

export type AskValidationErrorType =
  | 'MISSING_CITATIONS'
  | 'INVALID_KEY_PATH'
  | 'VALUE_MISMATCH'
  | 'HALLUCINATED_NUMBER'
  | 'UNRESOLVABLE_DEEP_LINK';

export interface AskValidationError {
  type: AskValidationErrorType;
  message: string;
  citation_ref?: string;
  key_path?: string;
  cited_value?: string | number | null;
  actual_value?: unknown;
}

export interface AskValidationResult {
  valid: boolean;
  errors: AskValidationError[];
  fallback_triggered: boolean;
}

// ─────────────────────────────────────────────────────────────
// Deep Link Types
// ─────────────────────────────────────────────────────────────

export interface DeepLinkResult {
  url: string;
  tab: string;
  params: Record<string, string>;
  highlightSelector?: string;
}
