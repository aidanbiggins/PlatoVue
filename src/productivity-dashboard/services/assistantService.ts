/**
 * The assistant's orchestrator.
 *
 * Quick lane: one call. System prompt (cacheable) + up to four prior turns +
 * the mode or the question. 30 seconds.
 *
 * Deep lane: up to three calls, in this order —
 *   1. plan   — no data leaves; the model names the sections it needs
 *   2. answer — the trimmed pack for those sections, plus the plan
 *   3. repair — ONLY if the resolver dropped a block or a citation
 * Token and cost totals sum across every call. 90 seconds for all of them.
 *
 * Any provider error, any output the resolver cannot use, and the answer comes
 * from the deterministic path instead, saying so.
 */

import type { AiMessage, AiProviderConfig, AiResponse } from '../types/aiTypes';
import type {
  AssistantAnswer,
  AssistantLane,
  AssistantMode,
  AssistantScope,
  AssistantTurn,
  AssistantUsage,
  AnswerBlock,
  CitationRef,
  LaneModelSource,
  MetricItem,
} from '../types/assistantTypes';
import type { PageFactPack } from '../types/soWhatTypes';
import type { AskFactPack } from '../types/askTypes';
import { sendAiRequest } from './aiService';
import { resolveAnswer } from './assistantBlocks';
import { selectPackSections } from './assistantPackSections';
import { isQuickModelId, mergeLiveModels, readCachedModels, suggestLaneDefaults } from './modelCatalog';
import {
  buildAssistantSystemPrompt,
  buildDeepPlanPrompt,
  buildHistoryMessages,
  buildRepairPrompt,
  buildUserMessage,
  parseDeepPlan,
  parseModelOutput,
  type DeepPlan,
} from './assistantPrompts';
import { estimateCost, priceSourceForModel } from './assistantPricing';
import { PAGE_KPI_INSIGHT_HEADLINE, PAGE_NO_FINDINGS_HEADLINE, buildDeterministicFallback } from './soWhatValidation';
import { ALL_HANDLERS, handleDeterministicQuery, matchIntent } from './askIntentService';
import { withCompanyQuestion } from './askOutreachPack';
import { withBlueprintQuestion } from './blueprint/blueprintPack';
import { packForModel } from './askAccess';
import { scrubPII } from './soWhatScrubber';

/**
 * The config this service needs. `quickModel` / `deepModel` now live on
 * `AiProviderConfig` (added by the settings work); the intersection stays so a
 * caller that predates them still type-checks.
 */
export type AssistantAiConfig = AiProviderConfig & { quickModel?: string; deepModel?: string };

/** `cache: true` asks the proxy for provider prompt caching. */
type SendOptions = Parameters<typeof sendAiRequest>[2] & { cache?: boolean };

export interface RunAssistantOptions {
  mode: AssistantMode;
  lane: AssistantLane;
  question?: string;
  scope: AssistantScope;
  history?: AssistantTurn[];
  aiConfig?: AssistantAiConfig | null;
  /** Whole-lane budget. Defaults: 30 s quick, 90 s deep. */
  timeoutMs?: number;
}

const QUICK_TIMEOUT_MS = 30_000;
const DEEP_TIMEOUT_MS = 90_000;
const MAX_HISTORY_TURNS = 4;

/** Output tokens per lane. A quick take is short; a deep dive carries charts. */
// OpenAI's reasoning models count their hidden thinking against this budget:
// at low effort o3-mini still burned ~1,000 tokens before writing, and a 2k
// quick budget cut its JSON off mid-block. The room costs nothing unless used.
const LANE_MAX_TOKENS: Record<AssistantLane, number> = { quick: 4_000, deep: 10_000 };
// The plan itself is a few lines, but the same thinking comes first: 500 could
// end with no plan, and the sections were then picked by keyword.
const PLAN_MAX_TOKENS = 4_000;

// ─────────────────────────────────────────────────────────────
// Usage
// ─────────────────────────────────────────────────────────────

interface UsageTally {
  calls: number;
  input: number;
  output: number;
  cached: number;
  latency: number;
}

function emptyTally(): UsageTally {
  return { calls: 0, input: 0, output: 0, cached: 0, latency: 0 };
}

function count(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Cached-input tokens as the proxy normalises them (`cached_input_tokens`,
 * from Anthropic's `cache_read_input_tokens` or OpenAI's
 * `prompt_tokens_details.cached_tokens`). The raw provider fields are read
 * too, for a response that did not pass through the proxy.
 */
function cachedInputTokens(usage: unknown): number {
  if (!usage || typeof usage !== 'object') return 0;
  const u = usage as Record<string, unknown>;
  if (count(u.cached_input_tokens)) return count(u.cached_input_tokens);
  if (count(u.cache_read_input_tokens)) return count(u.cache_read_input_tokens);
  const details = u.prompt_tokens_details;
  if (details && typeof details === 'object') return count((details as Record<string, unknown>).cached_tokens);
  return 0;
}

/**
 * Sum one call into the lane's tally. Input is everything the provider read:
 * Anthropic reports cache reads and cache writes beside `input_tokens`, so
 * both are added back (a write is billed above the fresh rate; the estimate
 * counts it at the fresh rate and stays an estimate). OpenAI counts a cache
 * hit inside `prompt_tokens` already.
 */
function tally(into: UsageTally, response: AiResponse | null): void {
  if (!response) return;
  into.calls += 1;
  const u = response.usage as (AiResponse['usage'] & { cache_read_input_tokens?: number }) | undefined;
  const cached = cachedInputTokens(u);
  const creation = count(u?.cache_creation_input_tokens);
  // Anthropic's `input_tokens` excludes cache reads; OpenAI's `prompt_tokens` includes them.
  const anthropicShaped = response.provider === 'anthropic' || count(u?.cache_read_input_tokens) > 0 || creation > 0;
  const prompt = count(u?.prompt_tokens);
  into.input += anthropicShaped ? prompt + cached + creation : prompt;
  into.output += count(u?.completion_tokens);
  into.cached += cached;
  into.latency += count(response.latency_ms);
}

/** Which model answered, and why it was that one. */
interface LaneIdentity {
  lane: AssistantLane;
  model: string;
  provider: string;
  model_source: LaneModelSource;
}

function toUsage(t: UsageTally, id: LaneIdentity): AssistantUsage {
  const { lane, model, provider, model_source } = id;
  return {
    lane,
    model,
    model_source,
    provider,
    calls: t.calls,
    input_tokens: t.input,
    output_tokens: t.output,
    cached_input_tokens: t.cached,
    estimated_cost_usd: estimateCost(model, {
      input_tokens: t.input,
      output_tokens: t.output,
      cached_input_tokens: t.cached,
    }),
    price_source: priceSourceForModel(model),
    latency_ms: t.latency,
  };
}

// ─────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────

/** The model a lane will run on, and where that choice came from. */
export interface LaneModel {
  model: string;
  source: LaneModelSource;
}

/**
 * The model for a lane.
 *
 * The lane's own pick wins. With none, the app suggests one from THIS
 * provider's catalogue — the cheap tier for `quick`, the flagship for `deep` —
 * rather than running a two-line quick take on the flagship because the org
 * only ever set one model. A provider whose catalogue names neither keeps the
 * single configured model. A model from another provider is never picked: the
 * key in hand only works on its own provider.
 */
export function modelForLane(config: AssistantAiConfig, lane: AssistantLane): LaneModel {
  const chosen = (lane === 'quick' ? config.quickModel : config.deepModel)?.trim();
  if (chosen) return { model: chosen, source: 'setting' };

  const main = (config.model ?? '').trim();
  // The model the org picked before the lanes existed is what they trust for
  // analysis, and it may be newer than anything in the built-in catalogue
  // (gpt-6-astra arrived before the catalogue knew it). Deep keeps it unless
  // it is plainly the small tier; quick prefers the cheap tier.
  if (lane === 'deep' && main && !isQuickModelId(main)) return { model: main, source: 'default' };

  // Suggest from the provider's live list when Settings has fetched one (24 h
  // cache), else from the built-in catalogue: a static suggestion can name a
  // model the provider has since retired.
  const suggested = suggestLaneDefaults(config.provider, mergeLiveModels(config.provider, readCachedModels(config.provider)))[lane];
  if (suggested && suggested.trim()) return { model: suggested.trim(), source: 'suggested' };

  return { model: main, source: 'default' };
}

class TimeoutError extends Error {}

function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(`${label} took longer than ${Math.round(ms / 1000)} seconds`)), ms);
  });
  return Promise.race([work, guard]).finally(() => clearTimeout(timer)) as Promise<T>;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return 'Unknown error';
}

/** A provider message can echo back prompt text; scrub it before it reaches the UI. */
function safeReason(message: string): string {
  return scrubPII(message.slice(0, 300));
}

function scopeLabel(scope: AssistantScope): string {
  if (scope?.kind === 'page') return (scope.pack as PageFactPack)?.page_id ?? 'page';
  return 'workspace';
}

// ─────────────────────────────────────────────────────────────
// Deterministic fallback
// ─────────────────────────────────────────────────────────────

const SEVERITY_TONE: Record<string, 'neutral' | 'success' | 'warning' | 'danger'> = {
  critical: 'danger',
  notable: 'warning',
  positive: 'success',
};

/** The headline when all the page has to offer is its KPI row. */
export const PAGE_NUMBERS_HEADLINE = 'Key numbers on this page';

/** Said once, under the numbers, instead of pretending the page was read. */
export const NO_KEY_NOTICE = "Add a provider key in AI Settings to get the model's read on these numbers.";

/**
 * Why a turn was answered without a model when no key is set. The surfaces
 * say "AI is off" once for the whole conversation, so a turn carrying this
 * reason does not repeat it.
 */
export const NO_KEY_REASON = 'No AI key is set, so this answer comes from the built-in fact pack.';

/** Overview's page pack id (OverviewTabV2): its quick take keeps the KPI tiles. */
const OVERVIEW_PAGE_ID = 'diagnose-overview';

/** The same slot when a key exists but the model gave nothing usable. */
export const MODEL_FAILED_NOTICE = 'The model gave no usable answer this time, so these are the page numbers as they stand. Ask again, or switch the quick model in AI Settings.';

/** What to say when a reasoning model burned the whole reply budget thinking. */
export const OUT_OF_ROOM_REASON = 'The model spent its whole reply budget thinking and wrote nothing. Pick a lighter quick model in AI Settings, or ask again.';

/**
 * A typed question in page scope has nowhere to go without a key: the guided
 * intents answer from the workspace Ask pack, and a page pack is not one.
 */
export const GUIDED_SCOPE_NOTICE =
  'Guided mode answers the page you are on, not free-form questions. Open the full canvas for guided answers across the workspace, or add a provider key.';

/** A page whose built-in read found nothing it can back with a number. */
export const NO_PAGE_FINDINGS_HEADLINE = 'Nothing to flag from the built-in read';
export const NO_PAGE_FINDINGS_TEXT =
  "The built-in read has no finding it can back with this page's numbers. Open the full canvas to ask across the whole workspace.";

/** What to do next, when nothing the built-in read found on the page calls for a step. */
export const NO_PAGE_STEP_HEADLINE = 'No next step from the built-in read';
export const NO_PAGE_STEP_TEXT = 'Nothing the built-in read found on this page calls for a step. Quick take shows what it found.';

/** Up to six tiles — more than that and nothing stands out. */
const MAX_FALLBACK_TILES = 6;

/** Words a KPI key spells in capitals. */
const KEY_ACRONYMS = new Set(['ttf', 'tth', 'tta', 'hm', 'hms', 'sla', 'kpi', 'ats', 'roi', 'p0', 'p1', 'p2']);

/** `median_ttf` → "Median TTF"; `accept_rate` → "Accept rate". */
export function humanizeKey(key: string): string {
  const words = String(key).split(/[_\-.\s]+/).filter(Boolean);
  if (words.length === 0) return String(key);
  return words
    .map((word, i) => {
      if (KEY_ACRONYMS.has(word.toLowerCase())) return word.toUpperCase();
      const lower = word.toLowerCase();
      return i === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(' ');
}

/**
 * The unit a KPI key implies. A display hint only — nothing here changes a
 * number. `hours` is read before the day words so `feedback_latency_hours`
 * reads in hours rather than in days.
 */
export function inferMetricFormat(key: string): MetricItem['format'] {
  const k = String(key).toLowerCase();
  if (/rate|pct|percent|share/.test(k)) return 'percent';
  if (/hours/.test(k)) return 'hours';
  if (/ttf|days|latency/.test(k)) return 'days';
  return 'number';
}

/**
 * The page's own KPI row as tiles. Paths only — `resolveAnswer` reads the
 * values out of the pack, the same way it does for a model's answer.
 */
export function pageKpiTiles(pack: PageFactPack | null | undefined): MetricItem[] {
  const kpis = (pack?.data as Record<string, unknown> | undefined)?.kpis;
  if (!kpis || typeof kpis !== 'object' || Array.isArray(kpis)) return [];
  const tiles: MetricItem[] = [];
  for (const [key, raw] of Object.entries(kpis as Record<string, unknown>)) {
    if (tiles.length >= MAX_FALLBACK_TILES) break;
    // A pack wraps some numbers in `{ value, n }`; the resolver unwraps those.
    const scalar = raw && typeof raw === 'object' && !Array.isArray(raw) && 'value' in (raw as Record<string, unknown>)
      ? (raw as Record<string, unknown>).value
      : raw;
    if (typeof scalar !== 'number' || !Number.isFinite(scalar)) continue;
    tiles.push({ label: humanizeKey(key), key_path: `kpis.${key}`, format: inferMetricFormat(key) });
  }
  return tiles;
}

/**
 * Drop a leading `#`/`##` line that only repeats the headline the UI already
 * prints above the blocks. The intent handlers open with their own title; the
 * assistant shows it as the headline, so printing it twice is noise.
 */
export function stripRepeatedHeading(markdown: string, headline: string): string {
  if (typeof markdown !== 'string') return '';
  const wanted = typeof headline === 'string' ? headline.trim().toLowerCase() : '';
  if (!wanted) return markdown;
  const lines = markdown.split('\n');
  let i = 0;
  while (i < lines.length && lines[i].trim() === '') i += 1;
  if (i >= lines.length) return markdown;
  const heading = lines[i].trim().match(/^#{1,2}\s+(.*)$/);
  if (!heading) return markdown;
  if (heading[1].replace(/\*\*/g, '').trim().toLowerCase() !== wanted) return markdown;
  return lines.slice(i + 1).join('\n').replace(/^\n+/, '');
}

/** One piece of an intent's markdown: prose, or a pipe table pulled out of it. */
export type MarkdownSegment =
  | { kind: 'text'; text: string }
  | { kind: 'table'; title: string; header: string[]; rows: string[][] };

const PIPE_ROW = /^\s*\|.*\|\s*$/;
const PIPE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function pipeRowCells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
}

/**
 * Split an intent's markdown into prose and tables. A table is a header row,
 * a `|---|` rule and its rows; the `###` heading right above it becomes its
 * title (and leaves the prose, so it is not said twice). A run of pipe lines
 * without a rule is left in the prose for the renderer to read out as lines.
 */
export function splitMarkdownTables(markdown: string): MarkdownSegment[] {
  if (typeof markdown !== 'string' || !markdown) return [];
  const lines = markdown.split('\n');
  const segments: MarkdownSegment[] = [];
  let prose: string[] = [];
  const flushProse = () => {
    const text = prose.join('\n').replace(/^\n+|\n+$/g, '');
    if (text.trim()) segments.push({ kind: 'text', text });
    prose = [];
  };
  let i = 0;
  while (i < lines.length) {
    if (PIPE_ROW.test(lines[i]) && i + 1 < lines.length && PIPE_RULE.test(lines[i + 1])) {
      const header = pipeRowCells(lines[i]);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && PIPE_ROW.test(lines[i])) {
        rows.push(pipeRowCells(lines[i]));
        i += 1;
      }
      // The heading that introduced the table, if nothing else came between.
      let headingAt = prose.length - 1;
      while (headingAt >= 0 && !prose[headingAt].trim()) headingAt -= 1;
      const heading = headingAt >= 0 ? prose[headingAt].match(/^#{2,4}\s+(.*)$/) : null;
      let title = `By ${(header[0] || 'row').toLowerCase()}`;
      if (heading) {
        title = heading[1].replace(/\*\*/g, '').trim();
        prose = prose.slice(0, headingAt);
      }
      flushProse();
      segments.push({ kind: 'table', title, header, rows });
      continue;
    }
    prose.push(lines[i]);
    i += 1;
  }
  flushProse();
  return segments;
}

type TableColumnFormat = NonNullable<MetricItem['format']>;

/** A plain count: digits with optional thousands commas and decimals. */
const PLAIN_NUMBER = /^-?\d{1,3}(,\d{3})*(\.\d+)?$|^-?\d+(\.\d+)?$/;
/** A number with the unit the intent wrote beside it: "100%", "12h", "3d". */
const NUMBER_WITH_UNIT = /^-?[\d,]+(\.\d+)?\s?(%|h|d|days|hours)?$/;

/**
 * A pipe table the intent wrote, as a table block. The cells are the intent's
 * own: the handler already read them out of the pack, so nothing is computed
 * here. Markers and bold come off the cells (the Sources list still carries
 * every citation), and a "-" the intent wrote for an unknown stays unknown.
 * A leading Rank column that only counts 1, 2, 3 is dropped: the row order
 * already says it.
 */
export function pipeTableBlock(segment: Extract<MarkdownSegment, { kind: 'table' }>): Extract<AssistantAnswer['blocks'][number], { type: 'table' }> {
  const clean = (cell: string | undefined): string | null => {
    const text = (cell ?? '').replace(/\*\*/g, '').replace(/\s*\[\d+\]/g, '').trim();
    return text === '' || text === '-' || text === '–' || text === '—' ? null : text;
  };
  let header = segment.header.map(cell => cell.replace(/\*\*/g, '').trim());
  let rows = segment.rows.map(row => header.map((_, index) => clean(row[index])));
  const isRankColumn = /^(rank|#)$/i.test(header[0] ?? '')
    && rows.every((row, index) => row[0] === String(index + 1));
  if (isRankColumn && header.length > 1) {
    header = header.slice(1);
    rows = rows.map(row => row.slice(1));
  }
  const columns = header.map((label, index) => {
    const present = rows.map(row => row[index]).filter((cell): cell is string => cell !== null);
    const all = (pattern: RegExp) => present.length > 0 && present.every(cell => pattern.test(cell));
    // A column of "60%" or "30h" stays as written (the string is shown, never
    // re-read as a number), but its unit makes it a number column: right-
    // aligned, and on a phone's card face beside the count.
    let format: TableColumnFormat = 'text';
    if (all(PLAIN_NUMBER)) format = 'number';
    else if (all(/%$/) && all(NUMBER_WITH_UNIT)) format = 'percent';
    else if (all(/h(ours)?$/) && all(NUMBER_WITH_UNIT)) format = 'hours';
    else if (all(/d(ays)?$/) && all(NUMBER_WITH_UNIT)) format = 'days';
    return {
      field: `c${index}`,
      label: label || ' ',
      format,
      ...(format === 'text' && all(NUMBER_WITH_UNIT) ? { align: 'right' as const } : {}),
    };
  });
  return {
    type: 'table',
    title: segment.title,
    // These rows are the intent's own cells, not a path into the pack.
    rows_key_path: '',
    columns,
    limit: rows.length,
    rows: rows.map(row => Object.fromEntries(row.map((cell, index) => [
      `c${index}`,
      cell !== null && columns[index].format === 'number' ? Number(cell.replace(/,/g, '')) : cell,
    ]))),
  };
}

/** Stands in for a table while the prose around it is resolved. Letters only. */
function tablePlaceholder(index: number): string {
  return `@@pipe-table-${String.fromCharCode(97 + (index % 26))}${index >= 26 ? String.fromCharCode(97 + Math.floor(index / 26)) : ''}@@`;
}

/**
 * The no-model answer. Page scope reuses the "So what?" deterministic insights;
 * workspace scope reuses the Ask intent handlers. Both come back as blocks so
 * the UI renders one thing, not two.
 */
export function buildFallbackAnswer(
  scope: AssistantScope,
  question: string | undefined,
  reason: string,
  options: { hasKey?: boolean; mode?: AssistantMode } = {}
): AssistantAnswer {
  const generatedAt = new Date().toISOString();
  const numbersNotice = options.hasKey ? MODEL_FAILED_NOTICE : NO_KEY_NOTICE;
  const base = {
    usage: null,
    used_fallback: true,
    fallback_reason: reason,
    generated_at: generatedAt,
  };

  try {
    if (scope?.kind === 'page') {
      const pack = scope.pack as PageFactPack;
      const tiles = pageKpiTiles(pack);
      const metricsBlock: AnswerBlock | null = tiles.length ? { type: 'metrics', items: tiles } : null;
      const asked = typeof question === 'string' ? question.trim() : '';

      // A question the guided intents would answer, asked where they cannot
      // reach: they read the workspace Ask pack, and page scope has none. Say
      // that once, and show the page's numbers rather than a canned page read.
      if (asked && matchIntent(asked, ALL_HANDLERS)) {
        const blocks: AnswerBlock[] = [{ type: 'callout', tone: 'neutral', text: GUIDED_SCOPE_NOTICE }];
        if (metricsBlock) blocks.push(metricsBlock);
        return { ...base, ...renderPageBlocks(scope, PAGE_NUMBERS_HEADLINE, blocks, []) };
      }

      const deterministic = buildDeterministicFallback(pack);
      // The generic "here are the KPIs" insight becomes tiles below, and the
      // last-resort "data loaded" one says nothing: neither is a finding, so
      // neither is read out as one.
      const findings = (deterministic.insights ?? []).filter(
        i => i.headline !== PAGE_KPI_INSIGHT_HEADLINE && i.headline !== PAGE_NO_FINDINGS_HEADLINE
      );
      // With no key the surface says "AI is off" once; only a model that
      // failed is news on this answer.
      const notice: AnswerBlock[] = options.hasKey ? [{ type: 'callout', tone: 'neutral', text: numbersNotice }] : [];

      const noStep = (): AssistantAnswer => ({
        ...base,
        ...renderPageBlocks(scope, NO_PAGE_STEP_HEADLINE, [{ type: 'callout', tone: 'neutral', text: NO_PAGE_STEP_TEXT }, ...notice], []),
      });

      if (findings.length === 0) {
        // Numbers alone are not a step: what to do next says so rather than
        // showing the same tiles as the other two takes.
        if (options.mode === 'what-next') return noStep();
        if (metricsBlock) return { ...base, ...renderPageBlocks(scope, PAGE_NUMBERS_HEADLINE, [metricsBlock, ...notice], []) };
        const blocks: AnswerBlock[] = [{ type: 'callout', tone: 'neutral', text: NO_PAGE_FINDINGS_TEXT }, ...notice];
        return { ...base, ...renderPageBlocks(scope, NO_PAGE_FINDINGS_HEADLINE, blocks, []) };
      }

      // The three takes read the same findings, so with no model they must
      // still differ in what they pick, not in what they say: a quick take is
      // the top finding; what to do next is the findings that need someone to
      // act, the critical ones first, with their steps; a deep dive (and a
      // typed question) is all of it.
      let insights = findings;
      if (options.mode === 'quick-take') {
        insights = findings.slice(0, 1);
      } else if (options.mode === 'what-next') {
        insights = findings
          .filter(i => i.severity !== 'positive' || i.suggested_action)
          .sort((x, y) => Number(y.severity === 'critical') - Number(x.severity === 'critical'));
        if (insights.length === 0) return noStep();
      }

      const headline = insights[0]?.headline || deterministic.summary || 'Here is what the data shows.';
      const blocks: AnswerBlock[] = [];
      const citations: CitationRef[] = [];
      let next = 1;

      insights.forEach((insight, index) => {
        // Renumber: the deterministic builder numbers each insight's evidence
        // from [1], so two insights would both claim [1] in one answer.
        const refs: string[] = [];
        for (const ev of insight.evidence ?? []) {
          const ref = `[${next++}]`;
          refs.push(ref);
          citations.push({ ref, key_path: ev.key_path, label: ev.label, value: ev.value });
        }
        const detail = insight.detail ? `${insight.detail} ${refs.join('')}`.trim() : refs.join('');
        // The first insight IS the headline. Printing it again as a callout
        // title said the same sentence twice.
        const repeatsHeadline = index === 0 && insight.headline === headline;
        const text = detail || (repeatsHeadline ? '' : insight.headline);
        if (text) {
          blocks.push({
            type: 'callout',
            tone: SEVERITY_TONE[insight.severity] ?? 'neutral',
            ...(repeatsHeadline ? {} : { title: insight.headline }),
            text,
          });
        }
        if (insight.suggested_action && options.mode !== 'quick-take') {
          blocks.push({
            type: 'actions',
            items: [{
              title: insight.suggested_action,
              owner: 'Recruiting team',
              when: insight.severity === 'critical' ? 'Immediate (<7d)' : 'Near (<30d)',
              why: insight.headline,
            }],
          });
        }
        // The pages the finding is worked on.
        if (insight.links?.length && options.mode !== 'quick-take') {
          blocks.push({ type: 'links', items: insight.links.map(l => ({ label: l.label, tab: l.tab })) });
        }
      });

      // On Overview a quick take keeps the page's KPI tiles beside its
      // finding. Every other page's quick take is the finding alone.
      if (options.mode === 'quick-take' && metricsBlock && pack.page_id === OVERVIEW_PAGE_ID) blocks.push(metricsBlock);

      // Every evidence ref also becomes a tile, so the numbers are on screen and
      // not only inside prose.
      if (citations.length) {
        blocks.push({
          type: 'metrics',
          title: 'The numbers behind this',
          items: citations.slice(0, MAX_FALLBACK_TILES).map(c => ({ label: c.label, key_path: c.key_path })),
        });
      }
      blocks.push(...notice);

      return { ...base, ...renderPageBlocks(scope, headline, blocks, citations) };
    }

    const pack = scope.pack as AskFactPack;
    const deterministic = handleDeterministicQuery(question && question.trim() ? question : 'help', pack);
    const headline = firstLine(deterministic.answer_markdown) || 'Here is what the data shows.';
    // The intent handlers open with their own "## Title"; the assistant already
    // shows that as the headline.
    const body = stripRepeatedHeading(deterministic.answer_markdown, headline);
    const blocks: AnswerBlock[] = [];
    // Tables become table blocks; the prose around each is resolved as usual,
    // with a placeholder holding the table's place in the order.
    const tables = new Map<string, ReturnType<typeof pipeTableBlock>>();
    for (const segment of splitMarkdownTables(body)) {
      if (segment.kind === 'text') {
        blocks.push({ type: 'markdown', text: segment.text });
      } else {
        const placeholder = tablePlaceholder(tables.size);
        tables.set(placeholder, pipeTableBlock(segment));
        blocks.push({ type: 'markdown', text: placeholder });
      }
    }
    if (deterministic.deep_links?.length) {
      blocks.push({
        type: 'links',
        items: deterministic.deep_links.map(d => ({ label: d.label, tab: d.tab, params: d.params })),
      });
    }
    const citations: CitationRef[] = (deterministic.citations ?? []).map(c => ({
      ref: c.ref,
      key_path: c.key_path,
      label: c.label,
      value: c.value,
    }));
    const resolved = resolveAnswer({ headline, blocks, citations }, scope);
    return {
      ...base,
      headline,
      blocks: resolved.blocks.map(block => (block.type === 'markdown' && tables.get(block.text.trim())) || block),
      citations: resolved.citations,
      suggested_questions: deterministic.suggested_questions ?? [],
      dropped: resolved.dropped,
    };
  } catch (err) {
    // The fallback itself failing must still return an answer.
    return {
      ...base,
      headline: 'I could not answer that from this data.',
      blocks: [],
      citations: [],
      suggested_questions: [],
      dropped: [],
      fallback_reason: `${reason} (${safeReason(errorMessage(err))})`,
    };
  }
}

/**
 * Resolve a fallback's blocks against the scope pack, so a deterministic
 * answer's tiles carry the same checked values a model's answer would.
 */
function renderPageBlocks(
  scope: AssistantScope,
  headline: string,
  blocks: AnswerBlock[],
  citations: CitationRef[]
): Pick<AssistantAnswer, 'headline' | 'blocks' | 'citations' | 'suggested_questions' | 'dropped'> {
  const resolved = resolveAnswer({ headline, blocks, citations }, scope);
  return {
    headline,
    blocks: resolved.blocks,
    citations: resolved.citations,
    suggested_questions: [],
    dropped: resolved.dropped,
  };
}

function firstLine(markdown: string): string {
  if (typeof markdown !== 'string') return '';
  for (const raw of markdown.split('\n')) {
    const line = raw.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim();
    if (line) return line;
  }
  return '';
}

// ─────────────────────────────────────────────────────────────
// Entry point
// ─────────────────────────────────────────────────────────────

/**
 * Run one assistant turn. Always returns an answer: a model answer when the
 * model produced usable blocks, the deterministic answer otherwise.
 */
export async function runAssistant(options: RunAssistantOptions): Promise<AssistantAnswer> {
  const { mode, lane, question, history, aiConfig } = options;
  // A workspace question that names companies carries their outreach numbers (askOutreachPack).
  // The no-AI answer reads the whole pack, topic by topic, closing the topics
  // on pages the member cannot open; the model and its numbers see only the
  // open sections (askAccess).
  const fallbackScope: AssistantScope = options.scope?.kind === 'workspace'
    ? { kind: 'workspace', pack: withCompanyQuestion(options.scope.pack, question) }
    : options.scope;
  const scope: AssistantScope = fallbackScope?.kind === 'workspace'
    // The model gets the Hiring Blueprint plan for the question, already placed, never the raw rates to combine.
    ? { kind: 'workspace', pack: withBlueprintQuestion(packForModel(fallbackScope.pack), question) }
    : fallbackScope;
  const budget = options.timeoutMs ?? (lane === 'deep' ? DEEP_TIMEOUT_MS : QUICK_TIMEOUT_MS);

  if (!aiConfig || !aiConfig.apiKey || aiConfig.aiEnabled === false) {
    return buildFallbackAnswer(fallbackScope, question, NO_KEY_REASON, { mode });
  }

  const { model, source: modelSource } = modelForLane(aiConfig, lane);
  const identity: LaneIdentity = { lane, model, provider: aiConfig.provider, model_source: modelSource };
  const deadline = Date.now() + budget;
  const remaining = () => Math.max(1, deadline - Date.now());
  const usage = emptyTally();

  const callConfig = { ...aiConfig, model, maxTokens: LANE_MAX_TOKENS[lane], temperature: 0.3 };
  // The redaction setting covers everything that leaves: the pack is scrubbed
  // where it is trimmed, and the question and the earlier turns (questions and
  // headlines) are scrubbed here, for the plan, the answer and the repair.
  const redact = aiConfig.redactPii !== false;
  // The one place a request leaves: every message and the system prompt are
  // scrubbed here, whatever assembled them — the plan, the answer, the repair
  // (which quotes the model's own output and the validator's diagnostics).
  const send: typeof sendAiRequest = (cfg, msgs, opts) => sendAiRequest(
    cfg,
    redact ? msgs.map(m => ({ ...m, content: scrubPII(m.content) })) : msgs,
    redact && opts?.systemPrompt ? { ...opts, systemPrompt: scrubPII(opts.systemPrompt) } : opts
  );
  const outboundQuestion = question && redact ? scrubPII(question) : question;
  const outboundHistory: AssistantTurn[] = redact
    ? (history ?? []).map(t => ({
        ...t,
        question: scrubPII(t.question),
        answer: t.answer ? { ...t.answer, headline: scrubPII(t.answer.headline) } : t.answer,
      }))
    : (history ?? []);
  // The quick lane wants a fast plain answer: a reasoning model at its default
  // effort can spend the whole 2k budget thinking and return nothing.
  const sendOptions = (extra: { systemPrompt: string; reasoningEffort?: 'low' }): SendOptions =>
    ({ ...extra, taskType: 'assistant', cache: true, ...(lane === 'quick' ? { reasoningEffort: 'low' } : {}) } as SendOptions);
  const keyed = { hasKey: true, mode };

  try {
    let plan: DeepPlan | null = null;

    // ── Deep lane, call 1: plan. No data leaves in this call.
    if (lane === 'deep') {
      const planPrompt = buildDeepPlanPrompt(
        outboundQuestion ?? `What should I pay attention to on ${scopeLabel(scope)}?`,
        scope,
        allSectionNames(scope)
      );
      try {
        const planResponse = await withTimeout(
          send(
            { ...aiConfig, model, maxTokens: PLAN_MAX_TOKENS, temperature: 0 },
            [{ role: 'user', content: planPrompt.userMessage }],
            // Naming sections is a light task, so it thinks at low effort.
            sendOptions({ systemPrompt: planPrompt.systemPrompt, reasoningEffort: 'low' })
          ),
          remaining(),
          'The planning step'
        );
        tally(usage, planResponse);
        if (!planResponse.error) plan = parseDeepPlan(planResponse.content);
      } catch (err) {
        // A failed plan is not a failed answer: fall through to keyword
        // trimming and let call 2 do the work.
        if (err instanceof TimeoutError) {
          return withUsage(
            buildFallbackAnswer(fallbackScope, question, safeReason(errorMessage(err)), keyed),
            usage, identity
          );
        }
      }
    }

    // ── Trim the pack. The plan's sections win when there is a plan.
    const selected = selectPackSections(question ?? '', scope, plan?.sections);
    if (selected.pii_violations.length) {
      return buildFallbackAnswer(fallbackScope, question, 'Personal data was found in the payload, so nothing was sent to the model.', keyed);
    }

    const systemPrompt = buildAssistantSystemPrompt({
      scope,
      pack: selected.pack,
      sections: selected.sections,
    });

    const messages: AiMessage[] = [
      ...buildHistoryMessages(outboundHistory, MAX_HISTORY_TURNS),
      { role: 'user', content: buildUserMessage(mode, outboundQuestion, plan) },
    ];

    // ── The answer call.
    const answerResponse = await withTimeout(
      send(callConfig, messages, sendOptions({ systemPrompt })),
      remaining(),
      'The assistant'
    );
    tally(usage, answerResponse);

    if (answerResponse.error || !answerResponse.content) {
      const detail = answerResponse.error?.message
        ? safeReason(answerResponse.error.message)
        : answerResponse.finish_reason === 'max_tokens'
          ? OUT_OF_ROOM_REASON
          : 'The AI provider did not answer.';
      return withUsage(buildFallbackAnswer(fallbackScope, question, detail, keyed), usage, identity);
    }

    const parsed = parseModelOutput(answerResponse.content);
    if (!parsed) {
      const detail = answerResponse.finish_reason === 'max_tokens'
        ? 'The model ran out of room before it finished the answer. Ask something narrower, or ask again.'
        : 'The model did not return the expected JSON.';
      return withUsage(buildFallbackAnswer(fallbackScope, question, detail, keyed), usage, identity);
    }

    let resolved = resolveAnswer(parsed, scope);
    let output = parsed;

    // ── Deep lane, call 3: repair, only when something did not hold up.
    if (lane === 'deep' && (resolved.dropped.length > 0 || resolved.citationErrors.length > 0) && remaining() > 2_000) {
      try {
        const repairMessages: AiMessage[] = [
          ...messages,
          { role: 'assistant', content: answerResponse.content },
          { role: 'user', content: buildRepairPrompt(resolved.citationErrors, resolved.dropped) },
        ];
        const repairResponse = await withTimeout(
          send(callConfig, repairMessages, sendOptions({ systemPrompt })),
          remaining(),
          'The repair step'
        );
        tally(usage, repairResponse);
        if (!repairResponse.error && repairResponse.content) {
          const repaired = parseModelOutput(repairResponse.content);
          if (repaired) {
            const reResolved = resolveAnswer(repaired, scope);
            // Keep the repair only if it is actually better. A repair that
            // drops more than the original is a regression, not a fix.
            const before = resolved.dropped.length + resolved.citationErrors.length;
            const after = reResolved.dropped.length + reResolved.citationErrors.length;
            if (reResolved.blocks.length > 0 && after < before) {
              resolved = reResolved;
              output = repaired;
            }
          }
        }
      } catch {
        // The unrepaired answer still stands; keep it.
      }
    }

    // The headline stated a number the data contradicted. A headline has no
    // marker to strip, so the answer as a whole does not stand.
    if (resolved.headlineRejected) {
      return withUsage(
        buildFallbackAnswer(fallbackScope, question, 'The model\'s headline stated a number that is not in this data.', keyed),
        usage, identity
      );
    }

    // Nothing survived the resolver: the model pointed at data that is not
    // there, so answer deterministically rather than show an empty card.
    if (resolved.blocks.length === 0) {
      const why = resolved.dropped[0]?.reason ?? 'the model pointed at data that is not in this pack';
      return withUsage(
        buildFallbackAnswer(fallbackScope, question, `The model's answer did not hold up: ${why}.`, keyed),
        usage, identity
      );
    }

    return {
      // The resolver's headline: the model's with any unbacked sentence removed.
      headline: resolved.headline || firstHeadline(resolved.blocks),
      blocks: resolved.blocks,
      citations: resolved.citations,
      suggested_questions: Array.isArray(output.suggested_questions)
        ? output.suggested_questions.filter((q): q is string => typeof q === 'string').slice(0, 3)
        : [],
      usage: toUsage(usage, identity),
      used_fallback: false,
      dropped: resolved.dropped,
      generated_at: new Date().toISOString(),
    };
  } catch (err) {
    return withUsage(
      buildFallbackAnswer(fallbackScope, question, safeReason(errorMessage(err)), keyed),
      usage, identity
    );
  }
}

/** A fallback answer still reports the tokens the failed calls burned. */
function withUsage(answer: AssistantAnswer, t: UsageTally, identity: LaneIdentity): AssistantAnswer {
  if (t.calls === 0) return answer;
  return { ...answer, usage: toUsage(t, identity) };
}

function firstHeadline(blocks: AssistantAnswer['blocks']): string {
  for (const block of blocks) {
    if (block.type === 'callout' && block.title) return block.title;
    if (block.type === 'markdown') return firstLine(block.text);
  }
  return 'Here is what the data shows.';
}

/** Top-level section names, for the plan call's menu. */
function allSectionNames(scope: AssistantScope): string[] {
  try {
    const root = scope?.kind === 'page' ? (scope.pack as PageFactPack)?.data : scope?.pack;
    if (!root || typeof root !== 'object' || Array.isArray(root)) return [];
    return Object.keys(root as Record<string, unknown>);
  } catch {
    return [];
  }
}

// ─────────────────────────────────────────────────────────────
// Help questions: how to use PlatoVue, answered from the help articles
// ─────────────────────────────────────────────────────────────

/** One help article as the model reads it: an id to cite, a title, the text. */
export interface HelpExcerpt {
  id: string;
  title: string;
  text: string;
}

export const HELP_NO_KEY_REASON = 'No AI key is set, so these are the help articles that match your words. Add a key in Settings › AI assistance to ask in your own words.';
const HELP_NOT_COVERED = 'NOT_COVERED';
/** Article text the model reads, at most: the best matches, trimmed. */
const HELP_EXCERPT_CHARS = 14_000;

const HELP_SYSTEM_PROMPT = [
  'You answer questions about how to use PlatoVue, a recruiting analytics app, for the person using it.',
  'Use ONLY the help articles given below. Do not add features, steps, screens or rules they do not state.',
  'Cite the article each statement comes from with its number in square brackets, like [1] or [2].',
  "Never state numbers about the person's own organization (hires, candidates, rates); you cannot see their data. If they ask about their own numbers, say Ask PlatoVue on a page answers that, and explain where to look.",
  `If the articles do not answer the question, reply with exactly ${HELP_NOT_COVERED} and nothing else.`,
  'Write short, plain sentences at a 5th-grade reading level. Start with a one-line direct answer, then numbered steps or short bullets when there are steps. Use markdown lists only; no tables, no headings above level 3.',
  'Recruiting terms: a company rejects a candidate; a candidate withdraws before an offer; a candidate declines an offer.',
].join('\n');

function helpLinksBlock(articles: readonly HelpExcerpt[]): AssistantAnswer['blocks'][number] {
  return { type: 'links', items: articles.map(a => ({ label: a.title, tab: 'help', params: { article: a.id } })) } as AssistantAnswer['blocks'][number];
}

/** The answer when no model answers: the matching articles, and why. */
export function buildHelpFallback(excerpts: readonly HelpExcerpt[], reason: string): AssistantAnswer {
  const blocks: AssistantAnswer['blocks'] = [
    { type: 'callout', tone: 'neutral', text: reason } as AssistantAnswer['blocks'][number],
  ];
  if (excerpts.length > 0) blocks.push(helpLinksBlock(excerpts.slice(0, 5)));
  return {
    headline: excerpts.length > 0 ? 'Help articles that match' : 'No help article matches',
    blocks,
    citations: [],
    suggested_questions: [],
    usage: null,
    used_fallback: true,
    fallback_reason: reason,
    dropped: [],
    generated_at: new Date().toISOString(),
  };
}

/**
 * Answer a how-to question from the help articles given (the caller finds
 * them with searchHelp). Only article text and the question leave, the
 * question scrubbed when redaction is on: no fact pack, no candidate data.
 * The model cites articles as [N]; a marker that names no given article is
 * removed, and the cited articles become the sources and links. With no key,
 * or when the model fails or says the articles do not cover it, the answer is
 * the matching articles and the reason.
 */
export async function runHelpAssistant(options: {
  question: string;
  excerpts: readonly HelpExcerpt[];
  aiConfig: AssistantAiConfig | null | undefined;
  timeoutMs?: number;
}): Promise<AssistantAnswer> {
  const { question, aiConfig } = options;
  const excerpts = options.excerpts.slice(0, 5);
  if (!aiConfig || !aiConfig.apiKey || aiConfig.aiEnabled === false) return buildHelpFallback(excerpts, HELP_NO_KEY_REASON);
  if (excerpts.length === 0) return buildHelpFallback(excerpts, 'No help article matches those words, so there is nothing to answer from. Try other words, or browse Help.');

  const { model, source: modelSource } = modelForLane(aiConfig, 'quick');
  const identity: LaneIdentity = { lane: 'quick', model, provider: aiConfig.provider, model_source: modelSource };
  const usage = emptyTally();
  const redact = aiConfig.redactPii !== false;
  let budget = HELP_EXCERPT_CHARS;
  const articleText = excerpts.map((a, i) => {
    const text = a.text.slice(0, Math.max(0, budget));
    budget -= text.length;
    return `[${i + 1}] ${a.title}\n${text}`;
  }).join('\n\n');
  const outboundQuestion = redact ? scrubPII(question) : question;

  try {
    const response = await withTimeout(
      sendAiRequest(
        { ...aiConfig, model, maxTokens: LANE_MAX_TOKENS.quick, temperature: 0.2 },
        [{ role: 'user', content: `Help articles:\n\n${articleText}\n\nQuestion: ${outboundQuestion}` }],
        { systemPrompt: HELP_SYSTEM_PROMPT, taskType: 'assistant', cache: true, reasoningEffort: 'low' } as SendOptions,
      ),
      options.timeoutMs ?? QUICK_TIMEOUT_MS,
      'The assistant',
    );
    tally(usage, response);
    const content = (response.content ?? '').trim();
    if (response.error || !content) {
      const detail = response.error?.message ? safeReason(response.error.message) : response.finish_reason === 'max_tokens' ? OUT_OF_ROOM_REASON : 'The AI provider did not answer.';
      return withUsage(buildHelpFallback(excerpts, detail), usage, identity);
    }
    if (content.startsWith(HELP_NOT_COVERED)) {
      return withUsage(buildHelpFallback(excerpts, "Help does not answer that yet. These are the closest articles."), usage, identity);
    }
    // Keep markers that name a given article; drop any other.
    const cited = new Set<number>();
    const text = content.replace(/\[(\d+)\]/g, (whole, n: string) => {
      const i = Number(n);
      if (i >= 1 && i <= excerpts.length) { cited.add(i); return whole; }
      return '';
    });
    const citedArticles = [...cited].sort((a, b) => a - b).map(i => ({ i, article: excerpts[i - 1] }));
    const lines = text.split('\n');
    const headline = firstLine(text).replace(/\s*\[\d+\]/g, '').trim() || 'From Help';
    const rest = lines.slice(lines.findIndex(l => l.trim()) + 1).join('\n').trim();
    const blocks: AssistantAnswer['blocks'] = [];
    if (rest) blocks.push({ type: 'markdown', text: rest } as AssistantAnswer['blocks'][number]);
    const linked = citedArticles.length > 0 ? citedArticles.map(c => c.article) : excerpts.slice(0, 3);
    blocks.push(helpLinksBlock(linked));
    return {
      headline,
      blocks,
      citations: citedArticles.map(c => ({ ref: `[${c.i}]`, key_path: `help:${c.article.id}`, label: c.article.title, value: null })),
      suggested_questions: [],
      usage: toUsage(usage, identity),
      used_fallback: false,
      dropped: [],
      generated_at: new Date().toISOString(),
    };
  } catch (err) {
    return withUsage(buildHelpFallback(excerpts, safeReason(errorMessage(err))), usage, identity);
  }
}
