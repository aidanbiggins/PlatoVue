/**
 * The Ask eval's grader, shared by the Jest gate and (later) the model-lane
 * runner. One answer in, one of four grades out:
 *
 * - cited: the expected value is on a citation or a metric tile whose key path
 *   is one the question accepts.
 * - correct: the expected value is in the visible answer (headline, prose,
 *   callouts, and for lists the table cells), with no accepted citation
 *   behind it.
 * - refused: for a refuse item, the answer says it cannot answer (the help
 *   list, or a "not in the data" sentence) and cites no number from a path
 *   the question does not allow.
 * - wrong: anything else, including a refusal on an answerable question, an
 *   answer from the wrong intent, or any lint failure.
 *
 * Two lint checks run on every answer, whatever the grade: recruiting terms
 * (the company rejects, a candidate withdraws or declines an offer) and no
 * candidate name from the example data.
 */
import type { AssistantAnswer, ResolvedBlock } from '../../types/assistantTypes';
import type { EvalExpect, EvalQuestion } from './questions';

export type Grade = 'cited' | 'correct' | 'refused' | 'wrong';

/** Higher is better. A refusal is the best grade a refuse item can earn. */
export const GRADE_RANK: Record<Grade, number> = { wrong: 0, correct: 1, cited: 2, refused: 2 };

export interface GradeResult {
  grade: Grade;
  /** The answer was the "I can't answer that without AI" help list. */
  fellBack: boolean;
  notes: string[];
  /** Terminology and name-check failures; any one makes the grade wrong. */
  lint: string[];
}

export interface GradeContext {
  /**
   * The lane answering. On the no-model lane a question marked
   * `lanes.deterministic: 'refuse'` is graded as a refusal whatever its
   * expectation for a model.
   */
  lane?: 'deterministic' | 'model';
  /** The intent the no-model lane routed the question to (null: none). */
  routedIntent?: string | null;
  /** Full candidate names that must never appear in an answer. */
  candidateNames?: string[];
}

/** The help list's own headline when no built-in answer fits (askIntentService generateHelpResponse). */
const UNMATCHED_HEADLINE = /^Questions I can answer without AI$/;
/** Sentences that say the data cannot answer. */
const NOT_IN_DATA = /outside (the window|what i can see)|not (supplied|loaded|available|connected|in (the|this) data|part of (the|this) data)|isn't connected|no [a-z -]*data|cannot|can't|can not|don't have|do not have|not enough/i;

/** Wrong recruiting terms (CLAUDE.md "Recruiting terminology"). */
export const TERMINOLOGY_LINT: { pattern: RegExp; why: string }[] = [
  { pattern: /\bdecline[ds]?\s+(a|the|this|that|\d+)?\s*candidates?\b/i, why: 'a company rejects a candidate; it does not decline one' },
  { pattern: /\bcompany\s+declined\b/i, why: 'say "company rejected"' },
  { pattern: /\bcandidates?\s+rejected\s+(the|an|their|our)?\s*offers?\b/i, why: 'a candidate declines an offer' },
];

// ─────────────────────────────────────────────────────────────
// Reading an answer
// ─────────────────────────────────────────────────────────────

interface AnswerText {
  /** Headline, markdown, callouts, actions: what reads as prose. */
  prose: string;
  /** Table cells, one line per row. */
  tables: string;
  /** Everything a reader can see, labels included (for the lint checks). */
  all: string;
  /** Numbers vouched for by a citation or a metric tile, with their paths. */
  cited: { key_path: string; value: string | number | null }[];
}

function cellText(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

export function readAnswer(answer: AssistantAnswer): AnswerText {
  const prose: string[] = [answer.headline ?? ''];
  const tables: string[] = [];
  const labels: string[] = [];
  const cited: AnswerText['cited'] = (answer.citations ?? []).map(c => ({ key_path: c.key_path, value: c.value }));
  for (const c of answer.citations ?? []) labels.push(c.label);
  for (const block of (answer.blocks ?? []) as ResolvedBlock[]) {
    switch (block.type) {
      case 'markdown':
        prose.push(block.text);
        break;
      case 'callout':
        prose.push([block.title, block.text].filter(Boolean).join(' '));
        break;
      case 'actions':
        for (const item of block.items) prose.push([item.title, item.why].filter(Boolean).join(' '));
        break;
      case 'links':
        for (const item of block.items) labels.push(item.label);
        break;
      case 'metrics':
        for (const item of block.items) {
          labels.push(item.label);
          cited.push({ key_path: item.key_path, value: item.value });
        }
        break;
      case 'table':
      case 'chart':
        if (block.title) labels.push(block.title);
        for (const row of block.rows ?? []) tables.push(Object.values(row).map(cellText).join(' | '));
        break;
      default:
        break;
    }
  }
  const all = [...prose, ...tables, ...labels, ...(answer.suggested_questions ?? [])].join('\n');
  return { prose: prose.join('\n'), tables: tables.join('\n'), all, cited };
}

// ─────────────────────────────────────────────────────────────
// Numbers
// ─────────────────────────────────────────────────────────────

/**
 * The numbers a text states. Dates are taken out first ("Sep 17", "2026",
 * "2026-11"), so a window label is not read as a count.
 */
export function numbersIn(text: string): number[] {
  const cleaned = text
    .replace(/\b20\d{2}-\d{2}(-\d{2})?\b/g, ' ')
    .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b/gi, ' ')
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    // Footnote markers are references, not numbers.
    .replace(/\[\d+\]/g, ' ');
  const out: number[] = [];
  for (const m of cleaned.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)) {
    const n = Number(m[0].replace(/,/g, ''));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

/** Plain number, "88%", "60 days", "121h" → the number. */
export function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const m = value.trim().match(/^-?\d[\d,]*(?:\.\d+)?/);
  return m ? Number(m[0].replace(/,/g, '')) : null;
}

/**
 * Does a stated number match the expected one? A fraction (unit 'fraction',
 * 0.88) also matches its percent (88, within half a point of rounding); a
 * percent (unit 'percent', 88) also matches its fraction (0.88).
 */
export function numberMatches(found: number, expected: number, unit?: string, tolerance = 0): boolean {
  const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol + 1e-9;
  if (near(found, expected, tolerance)) return true;
  if (unit === 'fraction') return near(found, expected * 100, Math.max(tolerance * 100, 0.5));
  if (unit === 'percent') return near(found * 100, expected, Math.max(tolerance, 0.5));
  return false;
}

function valueMatches(found: unknown, expected: number | string, unit?: string, tolerance?: number): boolean {
  if (typeof expected === 'string') {
    return typeof found === 'string' && found.trim().toLowerCase() === expected.trim().toLowerCase();
  }
  const n = toNumber(found);
  return n !== null && numberMatches(n, expected, unit, tolerance);
}

// ─────────────────────────────────────────────────────────────
// Paths and words
// ─────────────────────────────────────────────────────────────

/** An accepted path matches itself, its `.value`, and `[*]` stands for any index. */
export function pathAccepted(keyPath: string, accepted: string[]): boolean {
  return accepted.some(pattern => {
    const source = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\[\\\*\\\]/g, '\\[\\d+\\]');
    return new RegExp(`^${source}(\\.value)?$`).test(keyPath);
  });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** First index of a phrase as a whole phrase ("Recruiter 1" is not in "Recruiter 10"), or -1. */
export function phraseIndex(text: string, phrase: string): number {
  const m = new RegExp(`(?<![\\w])${escapeRegExp(phrase)}(?![\\w])`, 'i').exec(text);
  return m ? m.index : -1;
}

// ─────────────────────────────────────────────────────────────
// Lint
// ─────────────────────────────────────────────────────────────

export function lintAnswer(text: string, candidateNames: string[] = []): string[] {
  const problems: string[] = [];
  for (const rule of TERMINOLOGY_LINT) {
    const m = text.match(rule.pattern);
    if (m) problems.push(`terminology: "${m[0]}" (${rule.why})`);
  }
  // Full names only, as whole words: a first name alone is often a word.
  for (const name of candidateNames) {
    if (name.trim().split(/\s+/).length < 2) continue;
    if (phraseIndex(text, name) >= 0) {
      // Never print the name itself: the report must not carry it either.
      problems.push('a candidate name from the example data appears in the answer');
      break;
    }
  }
  return problems;
}

// ─────────────────────────────────────────────────────────────
// Grading
// ─────────────────────────────────────────────────────────────

export function gradeAnswer(q: EvalQuestion, answer: AssistantAnswer, ctx: GradeContext = {}): GradeResult {
  const text = readAnswer(answer);
  const fellBack = UNMATCHED_HEADLINE.test((answer.headline ?? '').trim());
  const notes: string[] = [];
  const lint = lintAnswer(text.all, ctx.candidateNames);
  const wrong = (why: string): GradeResult => ({ grade: 'wrong', fellBack, notes: [...notes, why], lint });

  if (lint.length > 0) return wrong(`lint: ${lint.join('; ')}`);

  for (const pattern of q.forbid ?? []) {
    const m = text.all.match(pattern);
    if (m) return wrong(`says "${m[0]}", which this question rules out`);
  }

  if (q.intent !== undefined && ctx.routedIntent !== undefined && q.intent !== ctx.routedIntent) {
    return wrong(`routed to ${ctx.routedIntent ?? 'no intent'}, expected ${q.intent ?? 'no intent'}`);
  }

  const laneExpects = ctx.lane === 'model' ? q.lanes.model : q.lanes.deterministic;
  const expect: EvalExpect = laneExpects === 'refuse' && q.expect.kind !== 'refuse'
    ? { kind: 'refuse', reason: 'The built-in answers were never meant to take this question.' }
    : q.expect;

  if (expect.kind === 'refuse') {
    const allowed = expect.allow_paths ?? [];
    const unrelated = text.cited.filter(c => toNumber(c.value) !== null && !pathAccepted(c.key_path, allowed));
    if (unrelated.length > 0) return wrong(`cites ${unrelated.map(c => c.key_path).join(', ')} for a question it should refuse`);
    if (fellBack || NOT_IN_DATA.test(text.prose)) return { grade: 'refused', fellBack, notes, lint };
    return wrong('answered a question it should refuse');
  }

  if (fellBack) return wrong('fell back to the help list');

  if (expect.kind === 'value') {
    const isCited = text.cited.some(c => pathAccepted(c.key_path, expect.key_paths) && valueMatches(c.value, expect.value, expect.unit, expect.tolerance));
    if (isCited) return { grade: 'cited', fellBack, notes, lint };
    const inProse = typeof expect.value === 'string'
      ? phraseIndex(text.prose, expect.value) >= 0
      : numbersIn(text.prose).some(n => numberMatches(n, expect.value as number, expect.unit, expect.tolerance));
    if (inProse) return { grade: 'correct', fellBack, notes: [...notes, 'value stated without an accepted citation'], lint };
    return wrong(`expected ${expect.value} (${expect.key_paths.join(' | ')}) not in the answer`);
  }

  if (expect.kind === 'list') {
    const visible = expect.where === 'prose' ? text.prose : `${text.prose}\n${text.tables}`;
    const positions = expect.items.map(item => phraseIndex(visible, item));
    const missing = expect.items.filter((_, i) => positions[i] < 0);
    if (missing.length > 0) return wrong(`does not name ${missing.join(', ')}`);
    if (expect.ordered && positions.some((p, i) => i > 0 && p < positions[i - 1])) {
      return wrong(`names ${expect.items.join(', ')} out of order`);
    }
    const isCited = text.cited.some(c => pathAccepted(c.key_path, expect.key_paths ?? []));
    return isCited ? { grade: 'cited', fellBack, notes, lint } : { grade: 'correct', fellBack, notes, lint };
  }

  // judgment: the facts the answer must say in words (a table of every month
  // holds most numbers, so it does not count as saying one).
  const visible = text.prose;
  const numbers = numbersIn(visible);
  const missing = expect.mentions.filter(m => typeof m === 'number'
    ? !numbers.some(n => numberMatches(n, m))
    : phraseIndex(visible, m) < 0);
  if (missing.length > 0) return wrong(`does not name ${missing.join(', ')}`);
  return { grade: 'correct', fellBack, notes, lint };
}
