// "So What?" Copilot Types
// Types for the global copilot button/panel system

// ============================================
// COPILOT MODES
// ============================================

export type CopilotMode = 'quick-take' | 'what-next' | 'deep-dive';

export const COPILOT_MODE_LABELS: Record<CopilotMode, string> = {
  'quick-take': 'Quick Take',
  'what-next': 'What To Do Next',
  'deep-dive': 'Deep Dive',
};

export const COPILOT_MODE_PROMPTS: Record<CopilotMode, string> = {
  'quick-take': `QUICK TAKE — Write like a 2-sentence text to a busy executive.
Return EXACTLY 1-2 insights. Each insight gets ONE sentence for detail. No suggested_action field.
The summary is the entire point — make it the single sentence a VP would forward.
Omit anything that is "fine." Only surface what is surprising, broken, or notably strong.`,

  'what-next': `WHAT TO DO NEXT — Write like a Monday morning action list.
Return 2-4 insights. Every insight MUST have a suggested_action with a specific owner role and a timeframe.
The summary should be: "Here are N things to act on this week."
Focus ONLY on what someone can change. Skip observations that don't have a clear next step.
The detail field should explain WHY this action matters, not WHAT the metric is.`,

  'deep-dive': `DEEP DIVE — Write like a weekly analyst briefing.
Return 3-5 insights covering risks, wins, trends, and root causes.
The detail field should be 2-3 sentences with full context and comparisons.
Include suggested_action where relevant but it is not required for every insight.
Cover the full picture: what is broken, what is working, and what is changing.`,
};

// ============================================
// PAGE FACT PACK
// ============================================

export interface PageFactPack<T = unknown> {
  /** Route-level page identifier */
  page_id: string;
  /** Human-readable page label */
  page_label: string;
  /** ISO timestamp when fact pack was built */
  generated_at: string;
  /** Page-specific structured data */
  data: T;
  /** Valid citation key paths for this page's data */
  valid_key_paths: string[];
  /** Active filters when the fact pack was built */
  filter_context: {
    date_range?: { start: string; end: string };
    recruiters?: string[];
    functions?: string[];
    business_units?: string[];
    cost_centers?: string[];
    job_families?: string[];
    levels?: string[];
    regions?: string[];
    location_types?: string[];
    hiring_managers?: string[];
    sources?: string[];
    /** Active master filters a connected tool's counts cannot be narrowed by (Juicebox outreach has no role). */
    outreach_not_narrowed_by?: string[];
  };
  /** Data quality indicator */
  data_quality: 'HIGH' | 'MEDIUM' | 'LOW' | 'INSUFFICIENT';
  /** Sample sizes for transparency */
  sample_sizes: Record<string, number>;
}

// ============================================
// EVIDENCE REFERENCES
// ============================================

export interface EvidenceRef {
  /** Citation marker in text: "[1]", "[2]" */
  ref: string;
  /** Dot-notation path into PageFactPack.data */
  key_path: string;
  /** Human-readable label */
  label: string;
  /** The actual value from the fact pack */
  value: string | number | null;
  /** Optional: tab to navigate to for drill-down */
  deep_link_tab?: string;
}

// ============================================
// COPILOT RESPONSE (AI output contract)
// ============================================

export interface SoWhatInsight {
  /** One-line takeaway */
  headline: string;
  /** 1-3 sentence explanation */
  detail: string;
  /** Severity/urgency */
  severity: 'critical' | 'notable' | 'positive';
  /** Evidence citations using [N] markers */
  evidence: EvidenceRef[];
  /** Optional suggested action */
  suggested_action?: string;
  /** Optional pages where the finding is worked on (tab ids the app knows) */
  links?: Array<{ label: string; tab: string }>;
}

export interface CopilotResponse {
  /** 1-sentence executive summary */
  summary: string;
  /** 2-5 insights ordered by importance */
  insights: SoWhatInsight[];
  /** Model that produced this */
  model_used: string;
  /** ISO timestamp */
  generated_at: string;
  /** Token usage */
  tokens_used?: number;
  /** Latency in ms */
  latency_ms?: number;
}

export interface CopilotResult {
  success: boolean;
  response?: CopilotResponse;
  error?: string;
  /** Was the result built deterministically (no AI call)? */
  used_fallback: boolean;
  /** Dev-only debug trace (no secrets) */
  debug_trace?: string;
}

// ============================================
// PANEL UI STATE
// ============================================

export type SoWhatPanelState = 'closed' | 'loading' | 'result' | 'error' | 'no-key';

// ============================================
// ASSISTANT PANEL (the merged surface)
// ============================================

/**
 * The assistant drawer has two states, not five. A turn carries its own
 * pending / error state inside the thread, so the drawer no longer has to be
 * "loading" or "no-key" as a whole.
 */
export type AssistantPanelState = 'closed' | 'open';

/** The three page modes. A typed question is a fourth mode, not a button. */
export type AssistantPageMode = 'quick-take' | 'what-next' | 'deep-dive';

export const ASSISTANT_PAGE_MODES: AssistantPageMode[] = ['quick-take', 'what-next', 'deep-dive'];

/** Sentence case, because they are buttons the user reads, not headings. */
export const ASSISTANT_MODE_LABELS: Record<AssistantPageMode, string> = {
  'quick-take': 'Quick take',
  'what-next': 'What to do next',
  'deep-dive': 'Deep dive',
};

// ============================================
// CONTEXT REGISTRY
// ============================================

export type CopilotProviderFn = () => PageFactPack | null;

export interface CopilotRegistryEntry {
  page_id: string;
  page_label: string;
  provider: CopilotProviderFn;
}

// ============================================
// PAYLOAD LIMITS
// ============================================

export const PAYLOAD_LIMITS = {
  /** Max chars for serialized fact pack data */
  MAX_PAYLOAD_CHARS: 12_000,
  /** Max table rows to include */
  MAX_TABLE_ROWS: 10,
  /** Max series data points */
  MAX_SERIES_POINTS: 12,
  /** Max array items in any section */
  MAX_ARRAY_ITEMS: 5,
} as const;
