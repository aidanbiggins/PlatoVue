/**
 * Executive Report Types
 * Types for the one-page Command Center Executive Brief
 * See docs/plans/EXEC_REPORT_COMMAND_CENTER_BRIEF.md
 */

import {
  CommandCenterFactPack,
  SectionId,
} from './commandCenterTypes';
// ConfidenceLevel import removed — was unused

// ============================================
// EXEC REPORT FACT PACK
// ============================================

/**
 * Extended fact pack for executive brief export
 * Includes all CommandCenterFactPack sections plus export-specific metadata
 */
export interface ExecReportFactPack extends CommandCenterFactPack {
  /** Hires inside the data window (overview.totalHires), when known. */
  hires_in_window?: number | null;
  /**
   * Last week's Juicebox outreach, for one line under "What changed".
   * Present only when Juicebox is connected and healthy, last week was
   * synced, and no role or Source filter is on.
   */
  outreach?: ExecBriefOutreach | null;
  // Inherited from CommandCenterFactPack:
  // attention, on_track, risk, changes, whatif, bottleneck, meta

  // Export-specific metadata
  export_meta: ExportMetadata;

  // AI enhancement (optional)
  ai_narration?: AINarration;
}

/**
 * Last week's outreach as the brief carries it: team totals from Juicebox,
 * never a person. The numbers are counts of people put into outreach; they
 * are not linked to hires, requisitions or candidates.
 */
export interface ExecBriefOutreach {
  /** YYYY-MM-DD, the Monday (UTC) of the last complete week. */
  week_of: string;
  put_into_outreach: number;
  /** Synced earlier weeks in the average; 0 when there is no comparison. */
  prior_weeks_compared: number;
  /** Their average, rounded; null with no comparison. */
  prior_average: number | null;
  /** Against that average; null with no comparison or an average of 0. */
  change_direction: 'up' | 'down' | 'level' | null;
  /** Whole percent, never negative; null with no comparison or an average of 0. */
  change_pct: number | null;
  agents_no_one_approving: number;
  /** Their share of the week's outreach, whole percent; null when no one was put into outreach. */
  agents_no_one_approving_pct: number | null;
  /** The week shown (week_of) passed Juicebox's 100-row limit; a capped week before it leaves no comparison instead. */
  may_be_incomplete: boolean;
  /** The sentence the brief prints under What changed. */
  line: string;
  /** What these numbers are not. */
  note: string;
}

/**
 * Export metadata for the brief
 */
export interface ExportMetadata {
  org_name: string;
  org_id: string;
  data_window: {
    start_date: string;    // ISO date (YYYY-MM-DD)
    end_date: string;      // ISO date (YYYY-MM-DD)
    days: number;
  };
  sample_sizes: {
    total_reqs: number;
    total_candidates: number;
    total_hires: number;
    total_offers: number;
  };
  blocked_sections: BlockedSectionInfo[];
  limited_sections: LimitedSectionInfo[];
  generated_at: string;    // ISO timestamp
  format_version: '1.0';
}

/**
 * Information about a blocked section
 */
export interface BlockedSectionInfo {
  section_id: SectionId;
  reason: string;
  repair_cta: string;
}

/**
 * Information about a limited section
 */
export interface LimitedSectionInfo {
  section_id: SectionId;
  limitation: string;
}

// ============================================
// AI NARRATION
// ============================================

/**
 * AI-generated narration for the brief
 * Optional - only present when BYOK is enabled and validated
 */
export interface AINarration {
  headline?: string;           // AI-generated summary headline (10 words max)
  executive_summary?: string;  // 2-3 sentence summary
  key_asks?: string[];         // Decision questions for exec (max 3)
  caveats?: string[];          // Honest limitations (max 2)
  generated_by?: string;       // Provider name (e.g., 'openai', 'anthropic')
  validated: boolean;          // Whether citation validation passed
}

/**
 * Input contract for AI narration generation
 */
export interface ExecBriefAIInput {
  fact_pack: ExecReportFactPack;
  valid_citation_keys: string[];
  constraints: {
    reading_level: '5th_grade';
    max_headline_words: 10;
    max_summary_sentences: 3;
    max_asks: 3;
    max_caveats: 2;
  };
}

/**
 * Output contract for AI narration generation
 */
export interface ExecBriefAIOutput {
  headline: string;
  executive_summary: string;
  asks: string[];
  caveats: string[];
  refinements?: Array<{
    section_id: SectionId;
    original: string;
    refined: string;
    citation: string;
  }>;
}

/**
 * Result of AI output validation
 */
export interface AIValidationResult {
  valid: boolean;
  errors: string[];
  /** Numbers the draft used that the fact pack does not contain. The reason the reader sees names them. */
  unverifiedNumbers?: number[];
}

// ============================================
// EXPORT OPTIONS
// ============================================

/**
 * Export format options
 */
export type ExportFormat = 'markdown' | 'pdf' | 'clipboard';

/**
 * Export options for generating the brief
 */
export interface ExportOptions {
  format: ExportFormat;
  includeAINarration: boolean;
  orgName?: string;
}

// ============================================
// SECTION TITLES (for display)
// ============================================

export const SECTION_TITLES: Record<SectionId, string> = {
  cc_attention: 'Attention Now',
  cc_on_track: 'Are We On Track?',
  cc_risk: "What's At Risk",
  cc_changes: 'What Changed This Week',
  cc_whatif: 'What If...',
  cc_bottleneck: 'Binding Constraint',
};

// ============================================
// BLOCKED SECTION COPY
// ============================================

export const BLOCKED_SECTION_COPY: Record<SectionId, { title: string; reason: string; repair: string }> = {
  cc_attention: {
    title: 'Unavailable',
    reason: 'No actions to surface',
    repair: 'Import requisition and candidate data to see what needs attention.',
  },
  cc_on_track: {
    title: 'Unavailable',
    reason: 'Insufficient KPI data',
    repair: 'Map Applied Date and Hire Date columns to assess progress.',
  },
  cc_risk: {
    title: 'Unavailable',
    reason: 'No requisitions to assess',
    repair: 'Import requisition data to see which roles are at risk.',
  },
  cc_changes: {
    // Week-over-week is computed from timestamps, so this is only ever
    // reached when the data carries no activity dates at all. Telling an
    // ATS-synced org to "import a second data file" named a repair step it
    // would never take.
    title: 'Unavailable',
    reason: 'No activity dates to compare weeks',
    repair: 'Map hire, offer or stage-change dates to see week-over-week changes.',
  },
  cc_whatif: {
    title: 'Unavailable',
    reason: 'Missing recruiter data',
    repair: "Map the Recruiter column to enable what-if analysis.",
  },
  cc_bottleneck: {
    title: 'Unavailable',
    reason: 'Missing capacity data',
    repair: 'Map Recruiter column to diagnose pipeline vs capacity constraints.',
  },
};
