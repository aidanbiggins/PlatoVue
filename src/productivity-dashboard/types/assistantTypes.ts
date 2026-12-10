/**
 * PlatoVue Assistant — the one AI surface.
 *
 * "So what?" and "Ask PlatoVue" were two doors onto the same thing: a fact
 * pack about what the user is looking at, a model, and a validated answer.
 * This is the shared contract behind the merged surface.
 *
 * The rule that keeps it honest: THE MODEL POINTS, THE APP PLOTS. A block
 * names fact-pack key paths; the app resolves those paths into the numbers
 * it renders. A number the pack does not contain cannot appear in a tile, a
 * table or a chart, because the model never supplies numbers for those —
 * only paths. Prose keeps the existing citation rule ([N] markers backed by
 * key paths whose values are checked).
 */

import type { PageFactPack } from './soWhatTypes';
import type { AskFactPack } from './askTypes';

/** Which model does the work. `quick` is cheap and fast; `deep` researches. */
export type AssistantLane = 'quick' | 'deep';

/**
 * What the user asked for. The three page modes map to lanes: quick take and
 * what-next run on the quick lane; deep dive runs on the deep lane. A typed
 * question runs on the quick lane unless the user asks for a deep dive.
 */
export type AssistantMode = 'quick-take' | 'what-next' | 'deep-dive' | 'question';

/** The fact pack in scope: a page's pack, or the workspace-wide Ask pack. */
export type AssistantScope =
  | { kind: 'page'; pack: PageFactPack }
  | { kind: 'workspace'; pack: AskFactPack };

// ── Blocks (what the model returns; every number is a key path) ───────

export interface CitationRef {
  /** "[1]" */
  ref: string;
  /** Dot path into the scope pack ("kpis.median_ttf.value", "velocity.funnel[2].count"). */
  key_path: string;
  label: string;
  /** The value the model believes is there; the validator checks it. */
  value: string | number | null;
}

export interface MarkdownBlock {
  type: 'markdown';
  /** Prose with [N] citation markers. */
  text: string;
}

export interface MetricItem {
  label: string;
  /** Path to a scalar (number or string). The app reads the value. */
  key_path: string;
  /** Optional path to the prior/benchmark scalar for a delta. */
  compare_key_path?: string;
  /** What the comparison is, for the caption: "prior quarter", "target", "org median". */
  compare_label?: string;
  /** Display hint only. */
  format?: 'number' | 'percent' | 'days' | 'hours' | 'currency' | 'text';
  tone?: 'neutral' | 'good' | 'warning' | 'critical';
}

export interface MetricsBlock {
  type: 'metrics';
  title?: string;
  /** Two to six tiles. */
  items: MetricItem[];
}

export interface TableColumn {
  /** Field name inside each row object at `rows_key_path`. */
  field: string;
  label: string;
  format?: MetricItem['format'];
  align?: 'left' | 'right';
}

export interface TableBlock {
  type: 'table';
  title: string;
  /** Path to an array of objects in the pack. The app reads the rows. */
  rows_key_path: string;
  columns: TableColumn[];
  /** Optional field to sort by (descending) and a row cap (default 10). */
  sort_field?: string;
  limit?: number;
}

export interface ChartSeries {
  label: string;
  /** Field inside each row holding the y value. */
  field: string;
}

export interface ChartBlock {
  type: 'chart';
  kind: 'bar' | 'line' | 'funnel';
  title: string;
  /** Path to an array of objects in the pack (one row per point/stage). */
  rows_key_path: string;
  /** Field inside each row used for the x axis / stage label. */
  x_field: string;
  /** One to four series read from each row. Funnel uses the first. */
  series: ChartSeries[];
  y_format?: MetricItem['format'];
}

export interface CalloutBlock {
  type: 'callout';
  tone: 'neutral' | 'success' | 'warning' | 'danger';
  title?: string;
  /** Prose with [N] markers allowed. */
  text: string;
}

export interface ActionItem {
  title: string;
  /** Role, not a person's name. */
  owner: string;
  /** Immediate (<7d) / Near (<30d) / Strategic (>30d), or a plain phrase. */
  when: string;
  /** Why now, with [N] markers. */
  why: string;
}

export interface ActionsBlock {
  type: 'actions';
  title?: string;
  items: ActionItem[];
}

export interface LinkItem {
  label: string;
  /** A tab id the app knows (see routes.tsx TabType). */
  tab: string;
  params?: Record<string, string>;
}

export interface LinksBlock {
  type: 'links';
  items: LinkItem[];
}

export type AnswerBlock =
  | MarkdownBlock
  | MetricsBlock
  | TableBlock
  | ChartBlock
  | CalloutBlock
  | ActionsBlock
  | LinksBlock;

/** Exactly what the model must return (strict JSON). */
export interface AssistantModelOutput {
  headline: string;
  blocks: AnswerBlock[];
  citations: CitationRef[];
  suggested_questions?: string[];
}

// ── Resolved answer (what the app renders) ─────────────────────────────

/** A block after the validator resolved its paths into real values. */
export type ResolvedBlock =
  | MarkdownBlock
  | CalloutBlock
  | ActionsBlock
  | LinksBlock
  | (Omit<MetricsBlock, 'items'> & { items: (MetricItem & { value: string | number | null; compare_value?: string | number | null })[] })
  | (Omit<TableBlock, 'rows_key_path'> & { rows_key_path: string; rows: Record<string, unknown>[] })
  | (Omit<ChartBlock, 'rows_key_path'> & { rows_key_path: string; rows: Record<string, unknown>[] });

/**
 * Where the lane's model came from. `setting` is the user's own pick for that
 * lane, `suggested` is the provider's cheap/flagship default the app chose
 * because the lane had none, `default` is the single configured model.
 */
export type LaneModelSource = 'setting' | 'suggested' | 'default';

export interface AssistantUsage {
  lane: AssistantLane;
  model: string;
  /** Optional so a usage object written before this existed still type-checks. */
  model_source?: LaneModelSource;
  provider: string;
  /** Sum over every call the lane made. */
  calls: number;
  input_tokens: number;
  output_tokens: number;
  /** Input tokens the provider served from its prompt cache, when reported. */
  cached_input_tokens: number;
  /** Estimated USD from the price table; null when the model is not in it. */
  estimated_cost_usd: number | null;
  /**
   * Where the price came from: this model's own entry, its family's (a dated
   * snapshot or a newer sibling billed like its kin), or nothing.
   */
  price_source?: 'exact' | 'family' | null;
  latency_ms: number;
}

export interface AssistantAnswer {
  headline: string;
  blocks: ResolvedBlock[];
  citations: CitationRef[];
  suggested_questions: string[];
  usage: AssistantUsage | null;
  /** True when no model answered and the deterministic path produced this. */
  used_fallback: boolean;
  /** Why the model's answer was not used, when it was not. */
  fallback_reason?: string;
  /** Blocks the validator dropped, with the reason, so the UI can say so. */
  dropped: { type: AnswerBlock['type']; reason: string }[];
  generated_at: string;
}

export interface AssistantTurn {
  id: string;
  mode: AssistantMode;
  lane: AssistantLane;
  /** The question as asked; for the page modes, the mode label. */
  question: string;
  answer: AssistantAnswer | null;
  /** Pending while the model works. */
  status: 'pending' | 'done' | 'error';
  error?: string;
  /** Which pack the turn was answered from (page id or 'workspace'). */
  scope_id: string;
  asked_at: string;
  /**
   * The pack it was answered from has since been rebuilt (new data, new
   * filters): the answer still reads, but its numbers may have moved.
   */
  stale?: boolean;
}

/** Approximate list prices, USD per million tokens. Editable; shown as "≈". */
export interface ModelPrice {
  input: number;
  output: number;
  /** Cached-input price when the provider discounts it. */
  cached_input?: number;
}
