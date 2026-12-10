// Command Center Types
// Types for the leader-first Command Center view
// See docs/plans/COMMAND_CENTER_V1.md

import { ActionType } from './actionTypes';
import { CapabilityStatus, ConfidenceLevel } from './capabilityTypes';
import { DEFAULT_HYGIENE_SETTINGS } from './dataHygieneTypes';
import { TabType } from '../routes';

// ============================================
// CONFIDENCE & ACCOUNTABILITY
// ============================================

export type ConfidenceType = 'data' | 'risk' | 'forecast';

export interface Accountability {
  owner: string;   // Role: "Recruiter", "HM", "TA Ops", "Exec"
  due: string;     // Relative: "24h", "48h", "This week", "Today"
}

// ============================================
// SECTION STATUSES
// ============================================

export type SectionId =
  | 'cc_attention'
  | 'cc_on_track'
  | 'cc_risk'
  | 'cc_changes'
  | 'cc_whatif'
  | 'cc_bottleneck';

export interface SectionGateResult {
  sectionId: SectionId;
  status: CapabilityStatus;
  confidence: ConfidenceLevel;
  blockedReason?: string;
  limitedReason?: string;
  repairCTA?: {
    label: string;
    action: 'import' | 'map_columns' | 'import_snapshot';
  };
}

// ============================================
// SECTION 1: ATTENTION
// ============================================

/**
 * Days of inactivity after which a pending action is treated as stale.
 * Same 30-day "no activity" line the data-hygiene rules draw for ABANDONED
 * ghost candidates and zombie reqs — reused, not re-invented.
 */
export const STALE_ACTION_DAYS = DEFAULT_HYGIENE_SETTINGS.zombieThresholdDays;

/**
 * One row of the Attention / "Actions Needed" list.
 *
 * A row is a GROUP of open actions that share (action_type, req_id, owner_id),
 * so it can always be tied back to a job: the req it sits on, the person who
 * owns it, and how many candidates are behind it. Candidate names are never
 * carried here — the brief must not print PII.
 */
export interface AttentionItem {
  action_id: string;
  priority: 'P0' | 'P1' | 'P2';
  title: string;
  /** Action type behind the row (part of the grouping key) */
  action_type: ActionType;
  owner_name: string;
  owner_type: 'RECRUITER' | 'HIRING_MANAGER' | 'TA_OPS';
  /** Most overdue value in the group. Negative = overdue by that many days. */
  due_in_days: number;
  recommended_action: string;
  confidence: ConfidenceLevel;
  req_id?: string;
  /** Company-facing requisition number when the ATS supplied one, else null */
  req_number: string | null;
  req_title: string | null;
  /** Candidates behind this row (>= 1) */
  candidate_count: number;
  /** Every candidate behind the row has been waiting >= STALE_ACTION_DAYS */
  stale: boolean;
  explain_kpi?: string;
}

export interface AttentionSection {
  /** Live P0 actions: stale ones (STALE_ACTION_DAYS overdue) are not urgent (owner decision 2026-10-22). */
  p0_count: number;
  p1_count: number;
  /** Underlying open actions that sit on candidates idle STALE_ACTION_DAYS+ */
  stale_count: number;
  items: AttentionItem[];  // max 5
}

// ============================================
// SECTION 2: ON TRACK
// ============================================

/**
 * 'neutral' is the absence of a status, not a middle grade: a KPI with no
 * value (null) or no benchmark to compare against (target 0) cannot be
 * passing or failing. It renders as '—', never as a green check or a red
 * cross, and never drives the verdict.
 */
export type KPIStatus = 'green' | 'amber' | 'red' | 'neutral';
export type Verdict = 'ON_TRACK' | 'AT_RISK' | 'OFF_TRACK';

export interface KPIRow {
  id: string;
  label: string;
  value: number | null;
  target: number;
  status: KPIStatus;
  unit: string;
  explain_provider?: string;
  /** Sample size behind this KPI (e.g. number of hires for TTF) */
  n?: number;
  /** Numerator for rate KPIs (e.g. offers accepted) */
  numerator?: number;
  /** Denominator for rate KPIs (e.g. total offers) */
  denominator?: number;
}

export interface OnTrackSection {
  kpis: KPIRow[];
  verdict: Verdict | null;  // null if insufficient KPIs
  verdict_reason: string;
}

/**
 * A KPI can be on or off target only when it has BOTH a value and a benchmark
 * to compare it against. A row with no sample (value null) or no target
 * (tracking rows such as Offers and Open Reqs) is unscored: it renders '—',
 * never a check or a cross, and never drives the verdict.
 */
export function isScoredKPI(kpi: Pick<KPIRow, 'value' | 'target'>): boolean {
  return kpi.value !== null && kpi.value !== undefined && kpi.target > 0;
}

// ============================================
// SECTION 3: RISK
// ============================================

export interface RiskItem {
  req_id: string;
  req_title: string;
  days_open: number | null;
  failure_mode: string;
  failure_mode_label: string;
  severity: 'critical' | 'high' | 'medium';
  why: string;
  so_what: string;
  next_move: string;
  action_type: ActionType;
  accountability?: Accountability;
}

export interface RiskSection {
  total_at_risk: number;
  by_failure_mode: Record<string, number>;
  items: RiskItem[];  // max 5
}

// ============================================
// SECTION 4: CHANGES
// ============================================

export type DeltaDirection = 'up' | 'down' | 'flat';

export interface DeltaItem {
  direction: DeltaDirection;
  label: string;
  magnitude: string;
  material: boolean;
  action_type?: ActionType;
}

export interface ChangesSection {
  available: boolean;
  deltas: DeltaItem[];  // max 5
}

// ============================================
// SECTION 5: WHAT-IF
// ============================================

export type ScenarioId = 'recruiter_leaves' | 'hiring_freeze' | 'spin_up_team';

export interface ScenarioDelta {
  label: string;           // e.g., "+8 days TTF", "-12% probability"
  direction: 'up' | 'down' | 'neutral';
  sentiment: 'good' | 'bad' | 'neutral';  // up TTF is bad, up hires is good
}

export interface ScenarioPreview {
  scenario_id: ScenarioId;
  title: string;
  impact_summary: string;
  relevance_reason: string;
  decision_ask: string;
  deltas?: ScenarioDelta[];  // 0-3 outcome deltas
}

export interface WhatIfSection {
  available: boolean;
  scenario_previews: ScenarioPreview[];  // max 2
}

// ============================================
// SECTION 6: BOTTLENECK
// ============================================

export type BottleneckDiagnosis = 'PIPELINE_BOUND' | 'CAPACITY_BOUND' | 'BOTH' | 'HEALTHY';

export interface BottleneckSection {
  diagnosis: BottleneckDiagnosis;
  evidence: string[];
  recommendation: string;
  primary_action: {
    label: string;
    navigation_target: string;  // tab ID to navigate to
  };
  accountability?: Accountability;
}

// ============================================
// PRIORITY ARBITRATION
// ============================================

export type PriorityCategory =
  | 'BLOCKING_ATTENTION'
  | 'OFF_TRACK'
  | 'CRITICAL_RISK'
  | 'AT_RISK_ATTENTION'
  | 'CAPACITY_BOUND'
  | 'NONE';

export type PrioritySeverity = 'critical' | 'high' | 'info';

export interface TopPriority {
  category: PriorityCategory;
  severity: PrioritySeverity;
  headline: string;
  cta_label: string;
  cta_target: TabType | 'drilldown';
  source_section: SectionId;
  accountability?: Accountability;  // Present when severity is critical or high
}

export interface ChangesSummary {
  sentence: string;        // e.g. "3 material changes: TTF up, pipeline down, 2 new hires"
  material_count: number;
}

// ============================================
// COMBINED FACT PACK
// ============================================

/**
 * The cohort every section of the pack was computed over — the dashboard
 * filters that were active when it was built, plus the size of the data
 * behind them. Without it a filtered brief prints org-wide totals in its
 * header and reads as if it covered the whole company.
 */
export interface ScopeMeta {
  /** True when any dimensional filter (recruiter, HM, function, BU, …) is active. */
  filtered: boolean;
  /** One line describing the scope, e.g. "HM Tilda Pham · 90d". '' when nothing is filtered. */
  label: string;
  /** Person names inside `label`, so privacy mode can mask them. */
  person_names: string[];
  /** Requisitions in scope (all statuses). */
  req_count: number;
  /** Candidates in scope. */
  candidate_count: number;
  /** Effective hires on the in-scope cohort (all time, not the date window). */
  hire_count: number;
  /** In-scope candidates with an offer extended (all time). */
  offer_count: number;
}

export interface CommandCenterFactPack {
  attention: AttentionSection;
  on_track: OnTrackSection;
  risk: RiskSection;
  changes: ChangesSection;
  whatif: WhatIfSection;
  bottleneck: BottleneckSection;
  meta: {
    computed_at: Date;
    confidence: ConfidenceLevel;
    blocked_sections: SectionId[];
    /** Optional so hand-built packs (tests, AI fixtures) stay valid. */
    scope?: ScopeMeta;
  };
}

// ============================================
// SECTION BLOCKED COPY
// ============================================

export interface SectionBlockedCopy {
  title: string;
  whats_needed: string;
  cta_label: string;
  cta_action: 'import' | 'map_columns' | 'import_snapshot';
}

export const SECTION_BLOCKED_COPY: Record<SectionId, SectionBlockedCopy> = {
  cc_attention: {
    title: 'No data to surface actions',
    whats_needed: 'Import a CSV with requisition and candidate data to see what needs your attention.',
    cta_label: 'Import Data',
    cta_action: 'import',
  },
  cc_on_track: {
    title: "Can't assess progress",
    whats_needed: "Needs application dates and hire outcomes. Map the 'Applied Date' and 'Hire Date' columns.",
    cta_label: 'Map Columns',
    cta_action: 'map_columns',
  },
  cc_risk: {
    title: 'No requisitions to assess',
    whats_needed: 'Import requisition data to see which roles are at risk.',
    cta_label: 'Import Data',
    cta_action: 'import',
  },
  cc_changes: {
    // Reached only when the data carries no activity dates: with hire, offer
    // or stage-change dates PlatoVue compares this week against last week
    // without a second import.
    title: 'No activity dates to compare weeks',
    whats_needed: "Map the hire, offer or stage-change date columns so this week can be compared against last week.",
    cta_label: 'Map Columns',
    cta_action: 'map_columns',
  },
  cc_whatif: {
    title: "Can't model scenarios",
    whats_needed: "Needs recruiter assignment data. Map the 'Recruiter' column to see what-if analysis.",
    cta_label: 'Map Columns',
    cta_action: 'map_columns',
  },
  cc_bottleneck: {
    title: "Can't diagnose constraints",
    whats_needed: 'Needs recruiter assignment data to distinguish pipeline vs capacity bottlenecks.',
    cta_label: 'Map Columns',
    cta_action: 'map_columns',
  },
};
