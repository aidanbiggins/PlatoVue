/**
 * Reading a hiring-plan question ("what would it take to hire 3 senior
 * engineers by March?") into the Blueprint's inputs. Pure and deterministic:
 * the Ask intent and the connector's `ask` tool both use it, so a question
 * means the same thing in both places.
 *
 * Nothing is guessed. A role the data does not hold is returned as "not
 * found", a quarter is refused (a quarter depends on the fiscal year), and
 * a number of hires over the page's limit is capped and says so.
 */

import type { BlueprintConfidence } from './blueprintPlan';

/** The page's own limit (blueprintParams MAX_HIRES). */
export const QUESTION_MAX_HIRES = 50;

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const NUMBER = '\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten';

/**
 * What makes a question a hiring-plan question. Tight on purpose: "how long
 * to hire" alone is the time-to-fill question and stays with it.
 */
export const BLUEPRINT_QUESTION_PATTERNS: RegExp[] = [
  /\bhiring blueprint\b/i,
  /\bblueprint\b[\s\S]*\b(hire|hiring|role|roles)\b/i,
  /\bwhat (would|does|will) it take to (hire|fill|land)\b/i,
  /\bhiring plan (for|to)\b/i,
  // Not "did we / have we hire(d) 3 ... by March": that asks about hires already made.
  new RegExp(`(?<!\\b(?:did|have|had)\\s+(?:we|you|they|i)\\s+)\\bhire\\s+(?:${NUMBER}|an?)\\b[^?.]*\\bby\\b`, 'i'),
  new RegExp(`\\b(can|could|should) we (hire|fill|land)\\s+(?:${NUMBER}|an?)\\b[^?.]*\\bby\\b`, 'i'),
  // "a role", "a position", "a person" is the generic time-to-fill question, not a plan for a named role.
  new RegExp(`\\bhow long\\b[^?.]*\\bto (hire|fill|land)\\s+(?:(?:${NUMBER})\\s+\\w+|an?\\s+(?!(?:role|position|person|candidate|people|req|requisition|job|opening)\\b)\\w+)`, 'i'),
  new RegExp(`\\bwhen (can|could|would|will) we (hire|fill|land)\\s+(?:${NUMBER}|an?\\s+(?!(?:role|position|person|candidate|req|requisition|job|opening)\\b))`, 'i'),
];

export function isBlueprintQuestion(question: string): boolean {
  return BLUEPRINT_QUESTION_PATTERNS.some(p => p.test(question));
}

const MONTH_WORD = '(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)';
const HIRING_PLAN_PHRASE = new RegExp(`\\bblueprint\\b|\\bhiring plan\\b|\\bwhat would it take\\b|\\bhow long (would it take )?to (hire|fill)\\b|\\bhire\\b[^?.]*\\bby (the end of )?${MONTH_WORD}\\b`, 'i');

/**
 * A question that is about a hiring plan, said loosely: the intent's own
 * patterns, plus "hiring plan", "what would it take", "how long to hire /
 * fill" and "hire ... by <month>". Decides which questions carry the
 * Blueprint section to the model; the intent itself stays tight.
 */
export function mentionsHiringPlan(question: string): boolean {
  return isBlueprintQuestion(question) || HIRING_PLAN_PHRASE.test(question);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAMES = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec';
const monthIndex = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase());
const utcDay = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

export interface ParsedBlueprintQuestion {
  hires: number;
  /** True when the number asked for was over the limit and was capped. */
  hiresCapped: boolean;
  confidence: BlueprintConfidence;
  /** The start date, a UTC day; null when none was given. */
  target: Date | null;
  /** The words of a time the question used that this does not read (a quarter); then `target` is null and the answer must say so. */
  unreadTime: string | null;
  /** A role the data holds: function and optional level, spelled as the data spells them. */
  function: string | null;
  level: string | null;
}

/**
 * The start date in the question, relative to the data date `kickoff`.
 *
 * Rules (stated once, here):
 *  - "by 2027-01-15" or any ISO date: that day.
 *  - "by March 15" / "by Mar 15, 2027": that day; with no year, the next
 *    time it comes round on or after the data date.
 *  - "by March": the LAST day of that month ("by the end of March" says the
 *    same); with no year, the next such month end on or after the data date.
 *  - A quarter ("in Q1", "by Q3"): not read. Quarters depend on the fiscal
 *    year, which the data does not hold.
 */
export function parseTarget(text: string, kickoff: Date): { target: Date | null; unreadTime: string | null; rest: string } {
  const day0 = utcDay(kickoff.getUTCFullYear(), kickoff.getUTCMonth(), kickoff.getUTCDate());
  const onOrAfter = (m: number, d: number | 'end'): Date => {
    for (const year of [day0.getUTCFullYear(), day0.getUTCFullYear() + 1]) {
      const date = utcDay(year, m, d === 'end' ? daysInMonth(year, m) : d);
      if (date.getTime() >= day0.getTime()) return date;
    }
    return utcDay(day0.getUTCFullYear() + 1, m, d === 'end' ? daysInMonth(day0.getUTCFullYear() + 1, m) : d);
  };

  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const y = Number(iso[1]); const m = Number(iso[2]) - 1; const d = Number(iso[3]);
    const date = utcDay(y, m, d);
    const valid = m >= 0 && m < 12 && date.getUTCMonth() === m && date.getUTCDate() === d;
    return { target: valid ? date : null, unreadTime: valid ? null : iso[0], rest: text.replace(iso[0], ' ') };
  }

  const quarter = text.match(/\b(?:by|in|before|during|for)\s+(?:the\s+(?:end\s+of\s+)?)?(q[1-4])\b/i);
  if (quarter) return { target: null, unreadTime: quarter[1].toUpperCase(), rest: text.replace(quarter[0], ' ') };

  const monthDay = text.match(new RegExp(`\\bby\\s+(?:the\\s+)?(${MONTH_NAMES})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i'));
  if (monthDay) {
    const m = monthIndex(monthDay[1]); const d = Number(monthDay[2]);
    const year = monthDay[3] ? Number(monthDay[3]) : null;
    const ok = d >= 1 && d <= (year ? daysInMonth(year, m) : 31);
    if (!ok) return { target: null, unreadTime: monthDay[0].trim(), rest: text.replace(monthDay[0], ' ') };
    if (year) return { target: utcDay(year, m, d), unreadTime: null, rest: text.replace(monthDay[0], ' ') };
    const next = onOrAfter(m, d);
    // Feb 29 and the like: onOrAfter can land on the next month; refuse that instead of moving the day.
    if (next.getUTCMonth() !== m) return { target: null, unreadTime: monthDay[0].trim(), rest: text.replace(monthDay[0], ' ') };
    return { target: next, unreadTime: null, rest: text.replace(monthDay[0], ' ') };
  }

  const monthOnly = text.match(new RegExp(`\\bby\\s+(?:the\\s+end\\s+of\\s+|end\\s+of\\s+)?(${MONTH_NAMES})\\.?(?:\\s+(\\d{4}))?\\b`, 'i'));
  if (monthOnly) {
    const m = monthIndex(monthOnly[1]);
    const target = monthOnly[2] ? utcDay(Number(monthOnly[2]), m, daysInMonth(Number(monthOnly[2]), m)) : onOrAfter(m, 'end');
    return { target, unreadTime: null, rest: text.replace(monthOnly[0], ' ') };
  }
  return { target: null, unreadTime: null, rest: text };
}

const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
/** "engineers" and "engineering" meet at "engineer": strip a plural s, then compare a shared start. */
const singular = (w: string) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
function sameWord(a: string, b: string): boolean {
  const x = singular(a); const y = singular(b);
  if (x === y) return true;
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  return i >= 6;
}

/** The function the words name, spelled as the data spells it: the one whose every word is in the question, the most words first. */
export function matchFunction(text: string, functions: string[]): string | null {
  const q = words(text);
  let best: { name: string; score: number } | null = null;
  for (const name of functions) {
    const parts = words(name).filter(w => w.length > 1);
    if (parts.length === 0 || !parts.every(p => q.some(w => sameWord(w, p)))) continue;
    const score = parts.length * 100 + name.length;
    if (!best || score > best.score) best = { name, score };
  }
  return best?.name ?? null;
}

/** The level the words name: a whole word or phrase of the question, the longest first. */
export function matchLevel(text: string, levels: string[]): string | null {
  const q = ` ${words(text).join(' ')} `;
  const found = levels
    .map(level => ({ level, key: words(level).join(' ') }))
    .filter(l => l.key.length > 0 && q.includes(` ${l.key} `))
    .sort((a, b) => b.key.length - a.key.length);
  return found[0]?.level ?? null;
}

/** The number of hires: digits or one to ten; "a" and "an" are one; none is one. */
function parseHires(text: string): { hires: number; capped: boolean } {
  const lower = text.toLowerCase();
  // Not a count: a level ("level 5", "L5"), a percent or a span of time.
  const re = new RegExp(`\\b(${NUMBER})\\b(?!\\s*(?:%|percent|st\\b|nd\\b|rd\\b|th\\b|days?|weeks?|months?|years?))`, 'g');
  for (const match of lower.matchAll(re)) {
    const before = lower.slice(0, match.index ?? 0);
    if (/\b(?:level|lvl|grade|band|ic|l|p)\s?$/.test(before)) continue;
    const token = match[1];
    const n = /^\d+$/.test(token) ? Number(token) : NUMBER_WORDS[token];
    if (!Number.isFinite(n) || n < 1) continue;
    return n > QUESTION_MAX_HIRES ? { hires: QUESTION_MAX_HIRES, capped: true } : { hires: n, capped: false };
  }
  return { hires: 1, capped: false };
}

/**
 * Read a question. `functions` and `levels` are the values the data holds
 * (levels of every function; the caller narrows them to the matched
 * function with `levelsOf`). The data date `kickoff` anchors a date with no
 * year.
 */
export function parseBlueprintQuestion(
  question: string,
  known: { functions: string[]; levelsOf: (fn: string) => string[]; kickoff: Date },
): ParsedBlueprintQuestion {
  let rest = question;

  let confidence: BlueprintConfidence = 75;
  const conf = rest.match(/\bp(50|75|90)\b/i) ?? rest.match(/\b(50|75|90)\s*(?:%|percent)\s*(?:confidence|likely|likelihood|sure|certain)/i);
  if (conf) {
    confidence = Number(conf[1]) as BlueprintConfidence;
    rest = rest.replace(conf[0], ' ');
  }

  const when = parseTarget(rest, known.kickoff);
  rest = when.rest;

  const fn = matchFunction(rest, known.functions);
  const level = fn ? matchLevel(rest, known.levelsOf(fn)) : null;
  const { hires, capped } = parseHires(rest);
  return { hires, hiresCapped: capped, confidence, target: when.target, unreadTime: when.unreadTime, function: fn, level };
}
