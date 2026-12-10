/**
 * Search over the help articles, in the browser, with no index to build or
 * ship. Each word of the query is matched against an article's title,
 * headings, keywords, summary and body, as a whole word or a word start
 * ("interv" finds "interviews"), with a plural folded away. Title beats
 * headings beats keywords beats the summary beats the body; an article must
 * match every word to be listed. The best-matching section is returned so a
 * result can show the line that matched.
 */
import type { HelpArticle, HelpSection } from './types';

export interface HelpSearchHit {
  article: HelpArticle;
  score: number;
  /** The section the best body match came from, when one did. */
  section: HelpSection | null;
  /** A short piece of text around the first match, for the result line. */
  snippet: string;
}

const WEIGHT = { title: 12, heading: 6, keyword: 6, summary: 4, body: 1 } as const;

const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'do', 'does', 'how', 'i', 'my', 'what', 'where', 'why', 'when', 'can', 'it', 'this', 'that', 'with', 'be']);

/** Lower case, accents dropped, letters and digits kept. */
function fold(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9⌘]+/g, ' ').trim();
}

/** A word without a trailing plural "s" ("screens" and "screen" meet). */
const stem = (word: string) => (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);

export function queryTerms(query: string): string[] {
  const words = fold(query).split(' ').filter(Boolean);
  const kept = words.filter(w => !STOP.has(w));
  return (kept.length > 0 ? kept : words).map(stem);
}

function wordsOf(text: string): string[] {
  return fold(text).split(' ').filter(Boolean).map(stem);
}

/** Does any word in `words` equal or start with `term`? */
const hasTerm = (words: string[], term: string) => words.some(w => w === term || w.startsWith(term));

function sectionText(s: HelpSection): string {
  return [...(s.paragraphs ?? []), ...(s.bullets ?? [])].join(' ');
}

function snippetOf(text: string, terms: string[], length = 160): string {
  const lower = text.toLowerCase();
  let at = -1;
  for (const t of terms) {
    const i = lower.search(new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return text.length > length ? `${text.slice(0, length).trimEnd()}…` : text;
  const start = Math.max(0, at - 40);
  const piece = text.slice(start, start + length).trim();
  return `${start > 0 ? '…' : ''}${piece}${start + length < text.length ? '…' : ''}`;
}

interface Indexed {
  article: HelpArticle;
  title: string[];
  headings: string[];
  keywords: string[];
  summary: string[];
  sections: { section: HelpSection; words: string[]; text: string }[];
}

const INDEX_CACHE = new WeakMap<readonly HelpArticle[], Indexed[]>();

function indexOf(articles: readonly HelpArticle[]): Indexed[] {
  const kept = INDEX_CACHE.get(articles);
  if (kept) return kept;
  const built = articles.map(article => ({
    article,
    title: wordsOf(article.title),
    headings: wordsOf(article.sections.map(s => s.heading ?? '').join(' ')),
    keywords: wordsOf((article.keywords ?? []).join(' ')),
    summary: wordsOf(article.summary),
    sections: article.sections.map(section => {
      const text = sectionText(section);
      return { section, words: wordsOf(`${section.heading ?? ''} ${text}`), text };
    }),
  }));
  INDEX_CACHE.set(articles, built);
  return built;
}

/**
 * Articles matching every word of `query`, best first. When none matches
 * every word ("how do I find the zombies": no article says "find"), the
 * articles matching the most words, best first. An empty query matches nothing.
 */
export function searchHelp(articles: readonly HelpArticle[], query: string, limit = 20): HelpSearchHit[] {
  const terms = queryTerms(query);
  if (terms.length === 0) return [];
  const hits: HelpSearchHit[] = [];
  const partial: Array<HelpSearchHit & { matched: number }> = [];
  for (const ix of indexOf(articles)) {
    let score = 0;
    let matched = 0;
    let bestSection: { section: HelpSection; text: string; n: number } | null = null;
    for (const term of terms) {
      let s = 0;
      if (hasTerm(ix.title, term)) s += WEIGHT.title;
      if (hasTerm(ix.headings, term)) s += WEIGHT.heading;
      if (hasTerm(ix.keywords, term)) s += WEIGHT.keyword;
      if (hasTerm(ix.summary, term)) s += WEIGHT.summary;
      let bodyHits = 0;
      for (const sec of ix.sections) {
        const n = sec.words.filter(w => w === term || w.startsWith(term)).length;
        if (n > 0) {
          bodyHits += n;
          if (!bestSection || n > bestSection.n) bestSection = { section: sec.section, text: sec.text, n };
        }
      }
      // Many mentions help, with diminishing returns.
      s += WEIGHT.body * Math.min(bodyHits, 5);
      if (s > 0) matched++;
      score += s;
    }
    if (matched === 0) continue;
    const snippetSource = bestSection?.text || ix.article.summary;
    const hit = { article: ix.article, score, section: bestSection?.section ?? null, snippet: snippetOf(snippetSource, terms) };
    if (matched === terms.length) hits.push(hit); else partial.push({ ...hit, matched });
  }
  if (hits.length > 0) return hits.sort((a, b) => b.score - a.score || a.article.title.localeCompare(b.article.title)).slice(0, limit);
  return partial
    .sort((a, b) => b.matched - a.matched || b.score - a.score || a.article.title.localeCompare(b.article.title))
    .slice(0, limit)
    .map(({ matched: _m, ...hit }) => hit);
}
