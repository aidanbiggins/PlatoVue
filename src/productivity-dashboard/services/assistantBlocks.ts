/**
 * Assistant block resolver — "the model points, the app plots".
 *
 * The model returns key paths, never numbers. This file turns an
 * `AssistantModelOutput` into `ResolvedBlock`s by reading the pack itself. A
 * path that does not resolve drops its block and says why in plain words, so
 * the answer can never show a number the pack does not contain.
 *
 * Nothing here throws. The input is model output: it can be any shape at all.
 */

import type {
  ActionItem,
  ActionsBlock,
  AnswerBlock,
  AssistantScope,
  CalloutBlock,
  ChartBlock,
  ChartSeries,
  CitationRef,
  LinkItem,
  LinksBlock,
  MarkdownBlock,
  MetricItem,
  MetricsBlock,
  ResolvedBlock,
  TableColumn,
} from '../types/assistantTypes';
import { compareValues } from './askValidationService';

// ─────────────────────────────────────────────────────────────
// Path walking
// ─────────────────────────────────────────────────────────────

/**
 * Walk a fact-pack key path ("velocity.funnel[0].stage") with key-presence
 * semantics: a present key whose value is undefined still counts as found; a
 * missing key, or an array index past the end, does not.
 *
 * This mirrors `walkPath` in askAiService.ts, which is module-private there.
 * Same semantics, same indexed-segment grammar — the two must stay in step so
 * a path the Ask validator accepts also resolves here.
 */
export function walkPath(obj: unknown, path: string): { found: boolean; value: unknown } {
  if (typeof path !== 'string' || path.length === 0) return { found: false, value: undefined };
  // A path is a few dotted segments. Anything longer is not a fact-pack path.
  if (path.length > MAX_PATH_CHARS) return { found: false, value: undefined };
  // AVAILABLE KEY PATHS lists a list as `path[]`; a model that copies that
  // spelling means the list itself, so a trailing `[]` is simply dropped.
  const parts = path.replace(/\[\]$/, '').split('.');
  if (parts.length > MAX_PATH_SEGMENTS) return { found: false, value: undefined };

  let current: unknown = obj;
  for (const part of parts) {
    const arrayMatch = part.match(/^(\w+)\[(\d+)\]$/);
    const key = arrayMatch ? arrayMatch[1] : part;
    if (!current || typeof current !== 'object' || !(key in (current as Record<string, unknown>))) {
      return { found: false, value: undefined };
    }
    current = (current as Record<string, unknown>)[key];
    if (arrayMatch) {
      const idx = Number(arrayMatch[2]);
      if (!Array.isArray(current) || idx >= current.length) return { found: false, value: undefined };
      current = current[idx];
    }
  }
  return { found: true, value: current };
}

/** A path longer than this is not a fact-pack path; it is noise. */
const MAX_PATH_CHARS = 240;
const MAX_PATH_SEGMENTS = 12;

/** Rows the app will render, per block type. */
const DEFAULT_TABLE_LIMIT = 10;
const MAX_TABLE_LIMIT = 25;
const MAX_CHART_ROWS = 24;
/** A model can ask for any number of tiles; six is the tile row's width. */
const MAX_METRIC_ITEMS = 6;

/**
 * The object key paths are resolved against: a page pack's `data`, or the
 * workspace Ask pack itself.
 */
export function resolveScopeRoot(scope: AssistantScope | null | undefined): unknown {
  if (!scope || typeof scope !== 'object') return undefined;
  if (scope.kind === 'page') return (scope.pack as { data?: unknown } | undefined)?.data;
  return scope.pack;
}

type Scalar = string | number | null;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Read a scalar at a path. A fact pack wraps many numbers in a KPI object
 * (`{ value, n, status }`), so an object carrying a scalar `.value` reads as
 * that value — the same unwrapping `compareValues` does.
 */
function readScalar(root: unknown, path: string): { ok: boolean; value: Scalar; reason?: string } {
  const hit = walkPath(root, path);
  if (!hit.found) return { ok: false, value: null, reason: 'is not in the data' };
  let v = hit.value;
  if (isPlainObject(v) && 'value' in v) v = v.value;
  if (v === undefined || v === null) return { ok: true, value: null };
  if (typeof v === 'number') return Number.isFinite(v) ? { ok: true, value: v } : { ok: true, value: null };
  if (typeof v === 'string') return { ok: true, value: v };
  if (typeof v === 'boolean') return { ok: true, value: String(v) };
  if (Array.isArray(v)) return { ok: false, value: null, reason: 'is a list, not a single number' };
  return { ok: false, value: null, reason: 'is a group of values, not a single number' };
}

/** Read an array of row objects at a path. */
function readRows(root: unknown, path: string): { ok: boolean; rows: Record<string, unknown>[]; reason?: string } {
  const hit = walkPath(root, path);
  if (!hit.found) return { ok: false, rows: [], reason: 'is not in the data' };
  const v = hit.value;
  if (!Array.isArray(v)) return { ok: false, rows: [], reason: 'is not a list' };
  if (v.length === 0) return { ok: false, rows: [], reason: 'is an empty list' };
  const rows = v.filter(isPlainObject);
  if (rows.length === 0) return { ok: false, rows: [], reason: 'is a list of plain values, not rows' };
  return { ok: true, rows };
}

/** Fields the model named that at least one row actually carries. */
function fieldsPresent(rows: Record<string, unknown>[], fields: string[]): string[] {
  return fields.filter(f => rows.some(r => f in r));
}

function toSortable(v: unknown): number | string {
  if (typeof v === 'number') return Number.isFinite(v) ? v : Number.NEGATIVE_INFINITY;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || v === undefined) return Number.NEGATIVE_INFINITY;
  if (typeof v === 'string') {
    const n = Number(v.replace(/[,$%]/g, '').trim());
    return Number.isFinite(n) && v.trim() !== '' ? n : v.toLowerCase();
  }
  return Number.NEGATIVE_INFINITY;
}

function sortRowsDesc(rows: Record<string, unknown>[], field: string): Record<string, unknown>[] {
  return [...rows].sort((a, b) => {
    const av = toSortable(a[field]);
    const bv = toSortable(b[field]);
    if (typeof av === 'number' && typeof bv === 'number') return bv - av;
    return String(bv).localeCompare(String(av));
  });
}

// ─────────────────────────────────────────────────────────────
// Citation markers
// ─────────────────────────────────────────────────────────────

/** "[1]", "1", 1 → "1". Anything else → null. */
function refNumber(ref: unknown): string | null {
  if (typeof ref === 'number' && Number.isFinite(ref)) return String(Math.trunc(ref));
  if (typeof ref !== 'string') return null;
  const m = ref.match(/(\d+)/);
  return m ? m[1] : null;
}

/**
 * Fail closed on a claim whose evidence failed. A sentence that carries a
 * marker no surviving citation backs — the path was wrong, or the number the
 * model wrote is not the number in the data — is removed whole, not just its
 * marker: "We made 999 hires." with the [1] gone is a false fact wearing no
 * warning sign. So is a sentence that repeats a number the validator already
 * caught, marker or not, and so is the schema placeholder copied literally
 * ("[N]", "[N: kpis.hires]"): an uncited number claim.
 */
export function stripUnresolvedMarkers(text: string, keep: Set<string>, rejectedValues: string[] = []): string {
  if (typeof text !== 'string' || text.length === 0) return '';
  const rejected = rejectedValues.map(v => new RegExp(`(?<![\\d.,])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\d.,]?\\d)`));
  const unbacked = (sentence: string): boolean => {
    if (/\[N(?:\s*:[^\]]*)?\]/.test(sentence)) return true;
    for (const m of sentence.matchAll(/\[(\d+)\]/g)) if (!keep.has(m[1])) return true;
    return rejected.some(re => re.test(sentence));
  };
  // Split into sentences and lines, keeping the separators so the shape of a
  // paragraph (bullets, line breaks) survives what stays.
  const parts = text.split(/(\n+|(?<=[.!?])\s+(?=\S))/);
  const kept: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const sentence = parts[i];
    const separator = parts[i + 1] ?? '';
    if (!sentence.trim()) continue;
    if (unbacked(sentence)) {
      // A removed sentence takes its separator with it, but a line break
      // before it stays with the previous sentence.
      continue;
    }
    kept.push(sentence + separator);
  }
  const cleaned = kept.join('');
  return cleaned
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/\(\s*\)/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/**
 * A model sometimes writes the marker where the number should be — "You
 * made [1] offers" — which reads as a sentence with a hole in it. When a
 * marker has no digit within the dozen characters before it and its
 * citation holds a number, the number is put back in front of the marker:
 * "You made 173 [1] offers". The value is the pack's, not the model's.
 */
const NUMBER_WORDS: Record<number, string> = {
  0: 'zero', 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten', 11: 'eleven', 12: 'twelve',
};

export function fillPlaceholderMarkers(text: string, citations: CitationRef[]): string {
  if (typeof text !== 'string' || !text.length || citations.length === 0) return text;
  const byRef = new Map(citations.map(c => [c.ref, c.value]));
  return text.replace(/\[(\d+)\]/g, (marker, n: string, offset: number) => {
    const value = byRef.get(`[${n}]`);
    if (typeof value !== 'number' || !Number.isFinite(value)) return marker;
    const before = text.slice(Math.max(0, offset - 12), offset);
    if (/\d/.test(before)) return marker;
    const shown = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value);
    // The number may sit earlier in the same sentence ("a 61-day target [2]"),
    // or be spelled out ("Four requisitions are stalled [4]").
    const sentence = text.slice(0, offset).split(/(?<=[.!?\n])\s+/).pop() ?? '';
    if (new RegExp(`(^|[^\\d.,])${shown.replace(/[.,]/g, '\\$&')}(?![\\d])`).test(sentence)) return marker;
    const word = NUMBER_WORDS[value];
    if (word && new RegExp(`\\b${word}\\b`, 'i').test(sentence)) return marker;
    return `${shown} ${marker}`;
  });
}

// ─────────────────────────────────────────────────────────────
// Per-block resolution
// ─────────────────────────────────────────────────────────────

export interface DroppedBlock {
  type: AnswerBlock['type'];
  reason: string;
}

export interface ResolveResult {
  blocks: ResolvedBlock[];
  citations: CitationRef[];
  dropped: DroppedBlock[];
  citationErrors: string[];
  /** Numbers the model cited that the data did not back, as the model wrote them. */
  rejectedValues: string[];
  /** The headline with any sentence stating one of those numbers removed. Use this, never the model's. */
  headline: string;
  /** Nothing of the headline survived: the answer must not stand. */
  headlineRejected: boolean;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function quoted(title: unknown, fallback: string): string {
  const t = str(title).trim();
  return t ? `'${t}'` : fallback;
}

function resolveMetrics(block: Record<string, unknown>, root: unknown): { block?: ResolvedBlock; reason?: string } {
  const raw = Array.isArray(block.items) ? (block.items as unknown[]) : [];
  if (raw.length === 0) return { reason: `metrics block ${quoted(block.title, '(untitled)')} listed no tiles` };

  const items: (MetricItem & { value: Scalar; compare_value?: Scalar })[] = [];
  const misses: string[] = [];

  for (const entry of raw.slice(0, MAX_METRIC_ITEMS)) {
    if (!isPlainObject(entry)) continue;
    const keyPath = str(entry.key_path);
    if (!keyPath) continue;
    const read = readScalar(root, keyPath);
    if (!read.ok) {
      misses.push(`${keyPath}, which ${read.reason}`);
      continue;
    }
    const item: MetricItem & { value: Scalar; compare_value?: Scalar } = {
      label: str(entry.label, keyPath),
      key_path: keyPath,
      value: read.value,
    };
    if (typeof entry.format === 'string') item.format = entry.format as MetricItem['format'];
    if (typeof entry.tone === 'string') item.tone = entry.tone as MetricItem['tone'];
    const comparePath = str(entry.compare_key_path);
    // A delta is shown only for a comparison the paths themselves vouch for:
    // the same measure at another time, or its target or benchmark. The label
    // comes from the path, never from the model — "prior period" written over
    // one recruiter's hires is exactly the fabrication this guards against.
    const relation = comparePath ? comparisonRelation(keyPath, comparePath) : null;
    if (relation) {
      const cmp = readScalar(root, comparePath);
      if (cmp.ok) {
        item.compare_key_path = comparePath;
        item.compare_value = cmp.value;
        item.compare_label = relation;
      }
    }
    items.push(item);
  }

  if (items.length === 0) {
    const why = misses.length ? misses[0] : 'named no usable key path';
    return { reason: `metrics block ${quoted(block.title, '(untitled)')} pointed at ${why}` };
  }

  const out: MetricsBlock & { items: typeof items } = { type: 'metrics', items };
  if (typeof block.title === 'string') out.title = block.title;
  return { block: out as unknown as ResolvedBlock };
}

function resolveTable(block: Record<string, unknown>, root: unknown): { block?: ResolvedBlock; reason?: string } {
  const title = quoted(block.title, '(untitled)');
  const rowsPath = str(block.rows_key_path);
  if (!rowsPath) return { reason: `table ${title} named no list of rows` };

  const read = readRows(root, rowsPath);
  if (!read.ok) return { reason: `table ${title} pointed at ${rowsPath}, which ${read.reason}` };

  const rawColumns = Array.isArray(block.columns) ? (block.columns as unknown[]) : [];
  const columns: TableColumn[] = rawColumns
    .filter(isPlainObject)
    .map(c => ({
      field: str(c.field),
      label: str(c.label, str(c.field)),
      format: typeof c.format === 'string' ? (c.format as TableColumn['format']) : undefined,
      align: c.align === 'right' || c.align === 'left' ? (c.align as 'left' | 'right') : undefined,
    }))
    .filter(c => c.field.length > 0);

  if (columns.length === 0) return { reason: `table ${title} listed no columns` };

  const present = new Set(fieldsPresent(read.rows, columns.map(c => c.field)));
  const kept = columns.filter(c => present.has(c.field));
  if (kept.length === 0) {
    return {
      reason: `table ${title} asked for ${columns.map(c => c.field).join(', ')}, and the rows at ${rowsPath} carry none of those`,
    };
  }

  const sortField = str(block.sort_field);
  let rows = read.rows;
  if (sortField && present.has(sortField)) rows = sortRowsDesc(rows, sortField);

  const rawLimit = typeof block.limit === 'number' && Number.isFinite(block.limit) ? Math.trunc(block.limit) : DEFAULT_TABLE_LIMIT;
  const limit = Math.max(1, Math.min(MAX_TABLE_LIMIT, rawLimit));

  const out = {
    type: 'table' as const,
    title: str(block.title, 'Table'),
    rows_key_path: rowsPath,
    columns: kept,
    ...(sortField && present.has(sortField) ? { sort_field: sortField } : {}),
    limit,
    rows: rows.slice(0, limit),
  };
  return { block: out as unknown as ResolvedBlock };
}

function resolveChart(block: Record<string, unknown>, root: unknown): { block?: ResolvedBlock; reason?: string } {
  const title = quoted(block.title, '(untitled)');
  const rowsPath = str(block.rows_key_path);
  if (!rowsPath) return { reason: `chart ${title} named no list of points` };

  const read = readRows(root, rowsPath);
  if (!read.ok) return { reason: `chart ${title} pointed at ${rowsPath}, which ${read.reason}` };

  const xField = str(block.x_field);
  if (!xField) return { reason: `chart ${title} named no x axis field` };
  if (fieldsPresent(read.rows, [xField]).length === 0) {
    return { reason: `chart ${title} used ${xField} for the x axis, and the rows at ${rowsPath} do not carry it` };
  }

  const rawSeries = Array.isArray(block.series) ? (block.series as unknown[]) : [];
  const series: ChartSeries[] = rawSeries
    .filter(isPlainObject)
    .map(s => ({ label: str(s.label, str(s.field)), field: str(s.field) }))
    .filter(s => s.field.length > 0);
  if (series.length === 0) return { reason: `chart ${title} listed no series` };

  const present = new Set(fieldsPresent(read.rows, series.map(s => s.field)));
  const kept = series.filter(s => present.has(s.field)).slice(0, 4);
  if (kept.length === 0) {
    return {
      reason: `chart ${title} asked for ${series.map(s => s.field).join(', ')}, and the rows at ${rowsPath} carry none of those`,
    };
  }

  const kind = block.kind === 'line' || block.kind === 'funnel' ? block.kind : 'bar';
  const out = {
    type: 'chart' as const,
    kind: kind as ChartBlock['kind'],
    title: str(block.title, 'Chart'),
    rows_key_path: rowsPath,
    x_field: xField,
    series: kind === 'funnel' ? kept.slice(0, 1) : kept,
    ...(typeof block.y_format === 'string' ? { y_format: block.y_format as ChartBlock['y_format'] } : {}),
    rows: read.rows.slice(0, MAX_CHART_ROWS),
  };
  return { block: out as unknown as ResolvedBlock };
}

function resolveActions(block: Record<string, unknown>): { block?: ResolvedBlock; reason?: string } {
  const raw = Array.isArray(block.items) ? (block.items as unknown[]) : [];
  const items: ActionItem[] = raw
    .filter(isPlainObject)
    .map(i => ({
      title: str(i.title).trim(),
      owner: str(i.owner, 'Recruiting team'),
      when: str(i.when, 'Near (<30d)'),
      why: str(i.why),
    }))
    .filter(i => i.title.length > 0);
  if (items.length === 0) return { reason: 'actions block listed nothing to do' };
  const out: ActionsBlock = { type: 'actions', items };
  if (typeof block.title === 'string') out.title = block.title;
  return { block: out };
}

function resolveLinks(block: Record<string, unknown>): { block?: ResolvedBlock; reason?: string } {
  const raw = Array.isArray(block.items) ? (block.items as unknown[]) : [];
  const items: LinkItem[] = raw
    .filter(isPlainObject)
    .map(i => ({
      label: str(i.label).trim(),
      tab: str(i.tab).trim(),
      params: isPlainObject(i.params)
        ? Object.fromEntries(Object.entries(i.params).filter(([, v]) => typeof v === 'string')) as Record<string, string>
        : undefined,
    }))
    .filter(i => i.label.length > 0 && i.tab.length > 0);
  if (items.length === 0) return { reason: 'links block listed no destination' };
  const out: LinksBlock = { type: 'links', items };
  return { block: out };
}

// ─────────────────────────────────────────────────────────────
// Citations
// ─────────────────────────────────────────────────────────────

function validateCitations(
  raw: unknown,
  root: unknown
): { citations: CitationRef[]; errors: string[]; keep: Set<string>; rejectedValues: string[] } {
  const citations: CitationRef[] = [];
  const errors: string[] = [];
  const keep = new Set<string>();
  const rejectedValues: string[] = [];
  if (!Array.isArray(raw)) return { citations, errors, keep, rejectedValues };

  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    const n = refNumber(entry.ref);
    const keyPath = str(entry.key_path);
    const label = str(entry.label, keyPath);
    const cited = (typeof entry.value === 'string' || typeof entry.value === 'number' ? entry.value : null) as Scalar;
    // Whatever the reason a citation fails, the number it vouched for is a
    // claim the data does not back, and every sentence that repeats it goes.
    const rejectNumber = () => {
      if (cited !== null && (typeof cited === 'number' || /^-?[\d.,]+%?$/.test(String(cited).trim()))) rejectedValues.push(String(cited).trim());
    };
    if (!n || !keyPath) {
      errors.push(`A citation was dropped: it named no key path.`);
      rejectNumber();
      continue;
    }
    const hit = walkPath(root, keyPath);
    if (!hit.found) {
      errors.push(`Citation [${n}] points at ${keyPath}, which is not in the data.`);
      rejectNumber();
      continue;
    }
    // Fail closed on a container. A number cited against a list or a group of
    // values is the exact shape a made-up total takes.
    let actual = hit.value;
    if (isPlainObject(actual) && 'value' in actual) actual = actual.value;
    if (actual !== null && actual !== undefined && typeof actual === 'object') {
      errors.push(`Citation [${n}] points at ${keyPath}, which is a group of values, not a single number.`);
      rejectNumber();
      continue;
    }
    if (cited !== null && !compareValues(cited, actual)) {
      // The diagnostic names the right number, never a text value: a text
      // field may be the very thing the pack was scrubbed of, and this line
      // travels back to the model in the repair request.
      const shown = actual === null || actual === undefined ? 'N/A' : typeof actual === 'number' ? String(actual) : 'a different value';
      errors.push(`Citation [${n}] says ${String(cited)} but ${keyPath} is ${shown}.`);
      rejectNumber();
      continue;
    }
    const resolvedValue: Scalar =
      actual === null || actual === undefined
        ? null
        : typeof actual === 'number' || typeof actual === 'string'
          ? actual
          : String(actual);
    citations.push({ ref: `[${n}]`, key_path: keyPath, label, value: resolvedValue });
    keep.add(n);
  }

  return { citations, errors, keep, rejectedValues };
}

// ─────────────────────────────────────────────────────────────
// Comparisons
// ─────────────────────────────────────────────────────────────

/** Words that name a baseline in a path: `kpis.median_ttf.prior`, `pipeline_health.target_ttf`. */
const BASELINE_WORDS: { word: RegExp; label: string }[] = [
  { word: /^(prior|previous|last|before)$/, label: 'prior period' },
  { word: /^(target|goal)s?$/, label: 'target' },
  { word: /^(benchmark|baseline|expected)s?$/, label: 'benchmark' },
  { word: /^(median|avg|average|mean|typical)$/, label: 'median' },
];
const isBaselineWord = (w: string) => BASELINE_WORDS.some(b => b.word.test(w));
/**
 * Words that describe a reading of the same measure and carry no identity of
 * their own: neither a population (recruiters[0], hiring_managers[2]) nor a
 * different measure. The KPI containers count as filler; entity lists and
 * their indices do not.
 */
const FILLER_WORDS = new Set(['value', 'actual', 'current', 'now', 'this', 'period', 'org', 'team', 'overall', 'kpis', 'kpi', 'metrics', 'summary', 'control', 'tower', 'benchmarks', 'targets']);

function pathWords(path: string): string[] {
  return path
    .replace(/\[(\d*)\]/g, '.$1')
    .split('.')
    .flatMap(segment => segment.split('_'))
    .map(w => w.toLowerCase())
    .filter(Boolean);
}

/**
 * The measure a path reads: the words of its last segment, stripped of
 * baseline and filler words, falling back to the segment before when the
 * last one said nothing (`value`, `prior`). Both `kpis.median_ttf.value` and
 * `pipeline_health.target_ttf` are "ttf"; `kpis.accept_rate.value` and
 * `benchmarks.org_median_accept_rate` are "accept rate".
 */
function measureWords(path: string): string[] {
  // Every word of the path except baseline and filler words. Array indices
  // stay: `recruiters[0]` and `recruiters[1]` are two populations, and the
  // organisation's total is a third.
  return pathWords(path).filter(w => !FILLER_WORDS.has(w) && !isBaselineWord(w));
}

/**
 * What a comparison is, when the two paths say it is one, else null.
 * Allowed: the same measure of the same population where the comparator's
 * path names a baseline (prior, target, benchmark, median) — the two paths
 * must be identical once baseline and filler words are removed, indices
 * included. Rejected: a different measure, the same measure of a different
 * population (`kpis.hires` against `top_recruiters[0].prior_hires`,
 * `recruiters[0].hires` against `prior.recruiters[1].hires`), or a path
 * compared with itself. The word "prior" alone is not authorisation.
 */
export function comparisonRelation(keyPath: string, comparePath: string): string | null {
  if (!keyPath || !comparePath || keyPath === comparePath) return null;
  // The baseline is a word the comparator's path has and the measure's path
  // does not: `kpis.median_ttf.prior` against `kpis.median_ttf.value` is a
  // prior-period comparison, not a median one.
  const own = new Set(pathWords(keyPath));
  const baseline = pathWords(comparePath).filter(w => !own.has(w)).map(w => BASELINE_WORDS.find(b => b.word.test(w))).find(Boolean);
  if (!baseline) return null;
  const a = measureWords(keyPath);
  const b = measureWords(comparePath);
  if (a.length === 0 || a.join(' ') !== b.join(' ')) return null;
  const scope = pathWords(comparePath).some(w => w === 'team') ? 'team ' : pathWords(comparePath).some(w => w === 'org') ? 'org ' : '';
  return baseline.label === 'median' ? `${scope}median` : baseline.label;
}

// ─────────────────────────────────────────────────────────────
// Entry point
// ─────────────────────────────────────────────────────────────

/**
 * Resolve a model's answer against the pack in scope.
 *
 * Never throws: every block is resolved inside its own guard, and a block the
 * data does not back is dropped with a reason the reader can act on.
 */
export function resolveAnswer(output: unknown, scope: AssistantScope): ResolveResult {
  const blocks: ResolvedBlock[] = [];
  const dropped: DroppedBlock[] = [];
  let citations: CitationRef[] = [];
  let citationErrors: string[] = [];
  let rejectedValues: string[] = [];
  let headline = '';
  let headlineRejected = false;

  let root: unknown;
  try {
    root = resolveScopeRoot(scope);
  } catch {
    root = undefined;
  }

  const out = isPlainObject(output) ? output : {};

  try {
    const checked = validateCitations(out.citations, root);
    citations = checked.citations;
    citationErrors = checked.errors;
    rejectedValues = checked.rejectedValues;
    const rawHeadline = str(out.headline).trim();
    headline = stripUnresolvedMarkers(rawHeadline, checked.keep, rejectedValues);
    headlineRejected = rawHeadline.length > 0 && headline.length === 0;

    const keep = checked.keep;
    const rawBlocks = Array.isArray(out.blocks) ? (out.blocks as unknown[]) : [];

    for (const entry of rawBlocks) {
      if (!isPlainObject(entry)) continue;
      const type = str(entry.type) as AnswerBlock['type'];
      try {
        switch (type) {
          case 'markdown': {
            const text = fillPlaceholderMarkers(stripUnresolvedMarkers(str(entry.text), keep, rejectedValues), citations);
            if (!text) {
              dropped.push({ type, reason: 'a paragraph was empty once its unbacked citations came out' });
              break;
            }
            const md: MarkdownBlock = { type: 'markdown', text };
            blocks.push(md);
            break;
          }
          case 'callout': {
            const text = fillPlaceholderMarkers(stripUnresolvedMarkers(str(entry.text), keep, rejectedValues), citations);
            if (!text) {
              dropped.push({ type, reason: 'a callout was empty once its unbacked citations came out' });
              break;
            }
            const tone = entry.tone === 'success' || entry.tone === 'warning' || entry.tone === 'danger' ? entry.tone : 'neutral';
            const co: CalloutBlock = { type: 'callout', tone, text };
            if (typeof entry.title === 'string') co.title = entry.title;
            blocks.push(co);
            break;
          }
          case 'metrics': {
            const r = resolveMetrics(entry, root);
            if (r.block) blocks.push(r.block);
            else dropped.push({ type, reason: r.reason ?? 'metrics block could not be resolved' });
            break;
          }
          case 'table': {
            const r = resolveTable(entry, root);
            if (r.block) blocks.push(r.block);
            else dropped.push({ type, reason: r.reason ?? 'table could not be resolved' });
            break;
          }
          case 'chart': {
            const r = resolveChart(entry, root);
            if (r.block) blocks.push(r.block);
            else dropped.push({ type, reason: r.reason ?? 'chart could not be resolved' });
            break;
          }
          case 'actions': {
            const r = resolveActions(entry);
            if (r.block) {
              const b = r.block as ActionsBlock;
              // An action whose whole reason was an unbacked claim has no
              // reason left to stand on: it goes with the claim.
              b.items = b.items
                .map(i => ({ ...i, why: fillPlaceholderMarkers(stripUnresolvedMarkers(i.why, keep, rejectedValues), citations) }))
                .filter((i, index) => i.why.length > 0 || (r.block as ActionsBlock).items[index].why.trim().length === 0);
              if (b.items.length === 0) {
                dropped.push({ type, reason: 'every action rested on a claim the data did not back' });
                break;
              }
              blocks.push(b);
            } else {
              dropped.push({ type, reason: r.reason ?? 'actions block could not be resolved' });
            }
            break;
          }
          case 'links': {
            const r = resolveLinks(entry);
            if (r.block) blocks.push(r.block);
            else dropped.push({ type, reason: r.reason ?? 'links block could not be resolved' });
            break;
          }
          default:
            // An unknown block type is not renderable; say so rather than guess.
            dropped.push({
              type: (type || 'markdown') as AnswerBlock['type'],
              reason: `the answer used a block type the app does not render (${str(entry.type, 'unnamed')})`,
            });
        }
      } catch {
        dropped.push({
          type: (type || 'markdown') as AnswerBlock['type'],
          reason: `a ${type || 'block'} could not be read from the data`,
        });
      }
    }
  } catch {
    // A shape this hostile produces no blocks, not an exception.
  }

  return { blocks, citations, dropped, citationErrors, rejectedValues, headline, headlineRejected };
}
