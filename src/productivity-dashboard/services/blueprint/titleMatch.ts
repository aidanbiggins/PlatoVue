/**
 * Type a title, get the job info: the typed title is matched to the titles
 * of past hiring reqs, and each field (function, level, job family, office)
 * is read from what the closest reqs actually recorded, by weighted
 * plurality. Nothing is inferred from the words themselves: "Senior" does not
 * become a level, because a company's levels ("P3 - Band C") are its own.
 *
 * Matching is TF-IDF cosine over normalized tokens (case, punctuation,
 * trailing spaces and common abbreviations: Sr, Mgr, Eng). It runs in the
 * browser on the req titles the page already holds; nothing is sent anywhere.
 */

import type { Requisition } from '../../types/entities';
import { officeOf } from '../enrichment/selectors';

const ABBREVIATIONS: Record<string, string> = {
  sr: 'senior', snr: 'senior', jr: 'junior', mgr: 'manager', mngr: 'manager', eng: 'engineer', engr: 'engineer',
  mech: 'mechanical', elec: 'electrical', assoc: 'associate', dir: 'director', ops: 'operations', tech: 'technician',
  spec: 'specialist', coord: 'coordinator', rep: 'representative', acct: 'accountant', admin: 'administrator',
  supv: 'supervisor', sup: 'supervisor', mfg: 'manufacturing', qa: 'quality', qc: 'quality',
};
const STOP = new Set(['of', 'the', 'and', 'for', 'a', 'an', 'to', 'in', 'at', 'with', 'or']);

export function titleTokens(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map(t => ABBREVIATIONS[t] ?? t)
    .filter(t => !STOP.has(t));
}

export interface TitleMatch {
  reqId: string;
  title: string;
  score: number;
  /** The past title is the typed one, once normalized. */
  exact: boolean;
  function: string | null;
  level: string | null;
  jobFamily: string | null;
  office: string | null;
}

export interface TitleIndex {
  docs: Array<{ req: Requisition; tokens: string[]; weights: Map<string, number>; norm: number }>;
  idf: Map<string, number>;
}

export function buildTitleIndex(requisitions: Requisition[]): TitleIndex {
  const withTitle = requisitions.filter(r => r.req_title && r.req_title.trim());
  const df = new Map<string, number>();
  const tokenized = withTitle.map(req => ({ req, tokens: titleTokens(req.req_title) }));
  for (const d of tokenized) for (const t of new Set(d.tokens)) df.set(t, (df.get(t) ?? 0) + 1);
  const n = Math.max(1, tokenized.length);
  const idf = new Map([...df.entries()].map(([t, c]) => [t, Math.log(1 + n / c)]));
  const docs = tokenized.map(({ req, tokens }) => {
    const weights = new Map<string, number>();
    for (const t of tokens) weights.set(t, (weights.get(t) ?? 0) + (idf.get(t) ?? 0));
    const norm = Math.sqrt([...weights.values()].reduce((s, w) => s + w * w, 0)) || 1;
    return { req, tokens, weights, norm };
  });
  return { docs, idf };
}

/** Past reqs whose titles are closest to the typed one, best first. The last word may be half typed. */
export function matchTitle(index: TitleIndex, typed: string, limit = 10): TitleMatch[] {
  const tokens = titleTokens(typed);
  if (tokens.length === 0) return [];
  const rare = Math.log(1 + index.docs.length);
  const qWeight = (t: string) => index.idf.get(t) ?? rare;
  const qnorm = Math.sqrt(tokens.reduce((sum, t) => sum + qWeight(t) ** 2, 0)) || 1;
  const last = tokens.length - 1;
  const typedKey = tokens.join(' ');
  const scored: TitleMatch[] = [];
  for (const d of index.docs) {
    let dot = 0;
    tokens.forEach((t, i) => {
      const exact = d.weights.get(t);
      if (exact !== undefined) { dot += exact * qWeight(t); return; }
      // The last word may still be half typed: count the doc word it begins.
      if (i === last) {
        const word = d.tokens.find(k => k.startsWith(t));
        if (word) dot += (d.weights.get(word) ?? 0) * qWeight(word);
      }
    });
    if (dot <= 0) continue;
    const score = dot / (d.norm * qnorm);
    scored.push({
      reqId: d.req.req_id, title: d.req.req_title.trim(), score, exact: d.tokens.join(' ') === typedKey,
      function: d.req.function ?? null, level: d.req.level ?? null, jobFamily: d.req.job_family ?? null, office: officeOf(d.req),
    });
  }
  // The typed title itself comes first, then by score.
  return scored.sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
}

export interface InferredField {
  value: string;
  /** Matches that recorded this value, and matches that recorded any value. */
  agree: number;
  of: number;
}

export interface InferredRole {
  function: InferredField | null;
  level: InferredField | null;
  jobFamily: InferredField | null;
  office: InferredField | null;
  /** The matches the fields were read from. */
  matches: TitleMatch[];
  /** True when the typed title exists as is, and only those reqs were read. */
  exact: boolean;
}

/**
 * Each field from the matches' own records: the score-weighted plurality,
 * with how many agree. When the typed title exists as is, those reqs alone
 * decide: a "Controls Engineer" is not a "Controls Engineering Manager".
 */
export function inferRole(all: TitleMatch[]): InferredRole {
  const exact = all.filter(m => m.exact);
  const matches = exact.length > 0 ? exact : all;
  const pick = (field: 'function' | 'level' | 'jobFamily' | 'office'): InferredField | null => {
    const weight = new Map<string, number>();
    const count = new Map<string, number>();
    let of = 0;
    for (const m of matches) {
      const v = m[field];
      if (!v) continue;
      of++;
      weight.set(v, (weight.get(v) ?? 0) + m.score);
      count.set(v, (count.get(v) ?? 0) + 1);
    }
    const best = [...weight.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    return best ? { value: best[0], agree: count.get(best[0]) ?? 0, of } : null;
  };
  return { function: pick('function'), level: pick('level'), jobFamily: pick('jobFamily'), office: pick('office'), matches, exact: exact.length > 0 };
}

/** Distinct past titles among the matches, best first, with how many reqs carried each. */
export function distinctTitles(matches: TitleMatch[]): Array<{ title: string; reqIds: string[]; best: TitleMatch }> {
  const byTitle = new Map<string, { title: string; reqIds: string[]; best: TitleMatch }>();
  for (const m of matches) {
    const key = m.title.toLowerCase();
    const seen = byTitle.get(key);
    if (seen) seen.reqIds.push(m.reqId);
    else byTitle.set(key, { title: m.title, reqIds: [m.reqId], best: m });
  }
  return [...byTitle.values()];
}
