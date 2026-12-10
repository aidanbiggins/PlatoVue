// characterSheetService
//
// Character sheets: each recruiter's strengths as RPG-style attributes, read
// from the per-recruiter summary the Recruiter page shows
// (calculateRecruiterSummaries, in the metrics worker). Every attribute is a
// number that page already counts, with the rows behind it.
//
//   STR  Volume      screens a week per open req (candidates reaching the screen)
//   DEX  Tempo       three speeds, averaged: application → HM screen, time to
//                    fill, and opening → the hire's application
//   CON  Endurance   share of their open reqs that are not stalled
//   INT  Slate       screen → HM screen pass rate
//   WIS  Judgment    onsite → offer rate
//   CHA  Closing     offer accept rate: accepted ÷ (accepted + declined)
//
// Compared like for like. Each case (a candidate, an offer, a req) is given
// the result other recruiters got on the same kind of req: the same
// function, then the same level, then the same hiring manager. Each step
// narrows the group and leans on the wider one in proportion to how little
// data it has (SHRINKAGE_K cases' worth), so a hiring manager seen twice
// barely moves the expectation. A recruiter's own cases never feed their own
// expectation. The attribute is how far they beat or trail that expectation,
// pulled toward zero when it rests on few cases.
//
// A score is the recruiter's place among the recruiters in view on a 1–20
// scale (a d20); a stat needs MIN_N_FOR_FIT_PAIR cases to be scored. The
// expectation is read from every recruiter on the board, not only those in
// view, so narrowing the view does not move it.

import { CAPACITY_CONSTANTS, calculateConfidence, type ConfidenceLevel } from '../types/capacityTypes';
import type { RecruiterSummary } from '../types/metrics';
import type { EvidenceRef } from '../types/evidence';
import type { Candidate, Requisition } from '../types/entities';
import { fillClockStart, timeToFillDays } from './fillClock';
import { calendarDays } from '../../shared/calendarDays';

export type StatKey = 'STR' | 'DEX' | 'CON' | 'INT' | 'WIS' | 'CHA';
export type TempoPart = 'pace' | 'fill' | 'find';

export const STAT_ORDER: StatKey[] = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];
export const TEMPO_PARTS: TempoPart[] = ['pace', 'fill', 'find'];

/** Why Volume has no figure when the data records no screens. */
export const SCREENS_NOT_RECORDED = 'Screens not recorded in this data';

export const STAT_INFO: Record<StatKey, { name: string; meaning: string }> = {
  STR: { name: 'Volume', meaning: 'Screens they held a week, the same count as Command Center' },
  DEX: { name: 'Tempo', meaning: 'How fast their candidates move, their reqs fill, and the hire shows up' },
  CON: { name: 'Endurance', meaning: 'Share of their open reqs that are not stalled' },
  INT: { name: 'Slate', meaning: 'Screened candidates who pass the hiring manager screen' },
  WIS: { name: 'Judgment', meaning: 'Onsite candidates who get an offer' },
  CHA: { name: 'Closing', meaning: 'Decided offers the candidate accepted' },
};

export const TEMPO_INFO: Record<TempoPart, { name: string; meaning: string }> = {
  pace: { name: 'Application to HM screen', meaning: 'Days from a candidate applying to reaching the hiring manager screen' },
  fill: { name: 'Time to fill', meaning: 'Days from the opening to the hire' },
  find: { name: 'Opening to the hire’s application', meaning: 'Days from the opening to the day the person later hired applied' },
};

const MIN_N = CAPACITY_CONSTANTS.MIN_N_FOR_FIT_PAIR;
const K = CAPACITY_CONSTANTS.SHRINKAGE_K;
const DAY = 86_400_000;
const WEEK = 7 * DAY;

/** One counted thing: a candidate, an offer or a req, with what happened and the kind of req it was on. */
export interface Case {
  /** The candidate or req id: one record counts once in the expectations, however many rows show it. */
  id: string;
  /** Rates: 1 or 0. Volume: screens a week. Speeds: days. */
  y: number;
  /** Comparison groups, widest first: function, function + level, function + level + hiring manager. */
  keys: [string, string, string];
  /** How much the case weighs in its group's mean (Volume: the weeks a req was open); 1 otherwise. */
  w?: number;
}

/** How a recruiter's cases compare with what other recruiters got on the same kinds of reqs. */
export interface Measure {
  /** Cases counted. */
  n: number;
  /** What they got: a 0–1 rate, screens a week, or typical days (the same statistic as `expected`). Null with no cases. */
  actual: number | null;
  /** Speeds: the plain median days, the figure the Recruiter page shows (time to fill). */
  median?: number | null;
  /** What other recruiters got on the same kinds of reqs, in the same units; null with no one to compare with. */
  expected: number | null;
  /** Beat (+) or trailed (−) the expectation, pulled toward 0 on few cases; higher is always better. Null without an expectation. */
  edge: number | null;
  confidence: ConfidenceLevel;
  score: number | null;
  /** How many recruiters the score ranks among. */
  rankedAmong: number;
  /** Why there is no score, when there is none. */
  unscored: string | null;
  /** The cases, by id, with their own figure (days, screens a week, or 1/0). */
  values: Map<string, number>;
}

export interface TempoMeasure extends Measure {
  part: TempoPart;
  /** Hires left out of this part because the dates run backwards (applied before the opening). */
  excludedIds: string[];
}

export interface StatValue extends Measure {
  key: StatKey;
  /** Rates: the cases that passed (shown as "8 of 10"). */
  passed: number | null;
  /** Tempo's three parts; DEX's score is the average of the parts that are scored. */
  parts?: TempoMeasure[];
  /** What the number opens. */
  evidence: StatEvidence;
}

export type StatEvidence =
  | { kind: 'stage'; enteredIds: string[]; convertedIds: string[]; at: Map<string, Date | null> }
  | { kind: 'offers'; acceptedIds: string[]; declinedIds: string[] }
  | { kind: 'reqs'; openReqIds: string[]; stalledReqIds: string[] }
  | { kind: 'volume'; reqIds: string[]; screens: EvidenceRef[]; undatedScreens: number }
  | { kind: 'tempo' };

export interface CharacterSheet {
  recruiterId: string;
  name: string;
  stats: Record<StatKey, StatValue>;
  openReqIds: string[];
  classes: Array<{ name: string; hires: number; hireIds: string[] }>;
  difficulty: { median: number | null; reqIds: string[] };
  luck: { level: 'low' | 'medium' | 'high'; scored: number; measurable: number };
}

// ---- Comparison groups and expectations ----------------------------------

const NONE = '—';
export function keysOf(req: Requisition | undefined): [string, string, string] {
  const fn = req?.function || NONE;
  const lvl = req?.level || NONE;
  const hm = req?.hiring_manager_id || NONE;
  return [`f:${fn}`, `fl:${fn}|${lvl}`, `flh:${fn}|${lvl}|${hm}`];
}

type Sums = Map<string, { y: number; n: number }>;
const ORG = '*';

function add(sums: Sums, key: string, y: number, w = 1) {
  const s = sums.get(key);
  if (s) { s.y += y * w; s.n += w; } else sums.set(key, { y: y * w, n: w });
}

/**
 * Expected value for each recruiter's cases, from everyone else's: the
 * whole board's mean, narrowed by function, level and hiring manager, each
 * step shrunk toward the one before by K cases. Durations are compared on a
 * log scale, so a 10-day and a 100-day req weigh alike.
 */
export function expectationsFor(casesByRecruiter: Map<string, Case[]>, transform: (y: number) => number = y => y, k: number = K): Map<string, number[] | null> {
  const total: Sums = new Map();
  const seen = new Set<string>();
  for (const cases of casesByRecruiter.values()) {
    for (const c of cases) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      const y = transform(c.y);
      add(total, ORG, y, c.w);
      for (const k of c.keys) add(total, k, y, c.w);
    }
  }
  const out = new Map<string, number[] | null>();
  for (const [rid, cases] of casesByRecruiter) {
    const own: Sums = new Map();
    const ownSeen = new Set<string>();
    for (const c of cases) {
      if (ownSeen.has(c.id)) continue;
      ownSeen.add(c.id);
      const y = transform(c.y);
      add(own, ORG, y, c.w);
      for (const k of c.keys) add(own, k, y, c.w);
    }
    const others = (key: string) => {
      const t = total.get(key) ?? { y: 0, n: 0 };
      const o = own.get(key) ?? { y: 0, n: 0 };
      return { y: t.y - o.y, n: t.n - o.n };
    };
    const org = others(ORG);
    if (org.n <= 0) { out.set(rid, null); continue; }
    const base = org.y / org.n;
    out.set(rid, cases.map(c => {
      let m = base;
      for (const key of c.keys) {
        const g = others(key);
        m = (g.y + k * m) / (g.n + k);
      }
      return m;
    }));
  }
  return out;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const log1p = (d: number) => Math.log1p(d);

type Kind = 'rate' | 'level' | 'days';

/** One recruiter's measure from their cases and the expectation for each. */
function measureOf(cases: Case[], expected: number[] | null, kind: Kind): Measure {
  const unique = new Map<string, Case>();
  const exp: number[] = [];
  cases.forEach((c, i) => { if (!unique.has(c.id)) { unique.set(c.id, c); if (expected) exp.push(expected[i]); } });
  const list = [...unique.values()];
  const n = list.length;
  const values = new Map(list.map(c => [c.id, c.y]));
  const base: Measure = {
    n, actual: null, expected: null, edge: null, confidence: calculateConfidence(n, MIN_N),
    score: null, rankedAmong: 0, unscored: null, values,
  };
  if (n === 0) return base;
  if (kind === 'days') {
    const o = list.reduce((s, c) => s + log1p(c.y), 0);
    const e = expected ? exp.reduce((s, v) => s + v, 0) : null;
    return {
      ...base,
      // Typical days (the mean on the log scale the score uses), beside the
      // same statistic for other recruiters on the same kinds of reqs.
      actual: Math.expm1(o / n),
      median: median(list.map(c => c.y)),
      expected: e === null ? null : Math.expm1(e / n),
      // Faster than expected is better.
      edge: e === null ? null : (e - o) / (n + K),
    };
  }
  const o = list.reduce((s, c) => s + c.y, 0);
  const e = expected ? exp.reduce((s, v) => s + v, 0) : null;
  return { ...base, actual: o / n, expected: e === null ? null : e / n, edge: e === null ? null : (o - e) / (n + K) };
}

/** Place each value among the others on 1–20; ties share the average place. Needs two or more that differ. */
export function d20Scores(values: number[]): number[] | null {
  if (values.length < 2 || values.every(v => v === values[0])) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return values.map(v => {
    const first = sorted.indexOf(v);
    const last = sorted.lastIndexOf(v);
    return 1 + Math.round(((first + last) / 2 / (values.length - 1)) * 19);
  });
}

/** Score a measure across the sheets: among those with enough cases and an expectation. */
function scoreAcross(measures: Measure[], minN: number, emptyReason = 'No cases in range') {
  const rated = measures.filter(m => m.edge !== null && m.n >= minN);
  const scores = d20Scores(rated.map(m => m.edge as number));
  rated.forEach((m, i) => { m.score = scores ? scores[i] : null; m.rankedAmong = rated.length; });
  for (const m of measures) {
    if (m.score !== null) continue;
    m.unscored = m.n === 0
      ? emptyReason
      : m.n < minN
        ? `Needs ${minN} cases to score`
        : m.edge === null
          ? 'No one else to compare with'
          : rated.length < 2
            ? 'No one in view to compare with'
            : 'Level with everyone in view';
  }
}

// ---- Cases from a summary ----------------------------------------------------

export interface CharacterSheetInput {
  /** The recruiters to show and rank. */
  summaries: RecruiterSummary[];
  /** Every recruiter on the board: whose results set the expectations. */
  board: RecruiterSummary[];
  requisitions: Requisition[];
  /** Every candidate the summaries name. */
  candidateById: Map<string, Candidate>;
  /** Req complexity score by req id, for the difficulty line. */
  complexityByReq: Map<string, number>;
  /** The master date range. */
  range: { start: Date; end: Date };
  /**
   * The reqs inside the master filters other than Recruiters: Volume's
   * comparison is built from a recruiter's own reqs within them. Absent: all.
   */
  inScopeReqIds?: Set<string>;
  asOf?: Date;
  /**
   * Whether the data records screens at all (the Productivity report's
   * recorded.screens). False: Volume is unknown, not zero, and is left out of
   * Luck. Absent: recorded.
   */
  screensRecorded?: boolean;
}

interface RecruiterCases {
  STR: Case[]; CON: Case[]; INT: Case[]; WIS: Case[]; CHA: Case[];
  pace: Case[]; fill: Case[]; find: Case[];
  findExcluded: string[];
  volumeReqIds: string[];
  screens: EvidenceRef[];
  undatedScreens: number;
  rangeWeeks: number;
  stage: { INT: { entered: string[]; converted: string[]; at: Map<string, Date | null> }; WIS: { entered: string[]; converted: string[]; at: Map<string, Date | null> } };
  offers: { accepted: string[]; declined: string[] };
  reqs: { open: string[]; stalled: string[] };
}

function casesOf(s: RecruiterSummary, input: CharacterSheetInput, reqById: Map<string, Requisition>): RecruiterCases {
  const { candidateById, range } = input;
  const asOf = input.asOf ?? new Date();
  const reqOf = (candidateId: string) => { const c = candidateById.get(candidateId); return c ? reqById.get(c.req_id) : undefined; };
  const caseFor = (id: string, y: number, req: Requisition | undefined): Case => ({ id, y, keys: keysOf(req) });

  // Stage pass rates: entered → converted, from the summary's own refs.
  const stage = (conv: RecruiterSummary['funnelConversion']['screenToHmScreen']) => {
    const entered = conv.destinationRecorded === false ? [] : (conv.enteredRefs ?? []);
    const enteredIds = new Set(entered.map(r => r.candidateId));
    const converted = new Set((conv.convertedRefs ?? []).map(r => r.candidateId).filter(id => enteredIds.has(id)));
    const at = new Map<string, Date | null>();
    for (const r of conv.enteredRefs ?? []) at.set(r.candidateId, r.at);
    return {
      cases: entered.map(r => caseFor(r.candidateId, converted.has(r.candidateId) ? 1 : 0, reqOf(r.candidateId))),
      entered: [...enteredIds],
      converted: [...converted],
      at,
    };
  };
  const slate = stage(s.funnelConversion.screenToHmScreen);
  const judgment = stage(s.funnelConversion.onsiteToOffer);

  const ids = s.outcomes.ids;
  const accepted = ids?.acceptedOfferIds ?? [];
  const declined = ids?.declinedOfferIds ?? [];
  const CHA = [...accepted.map(id => caseFor(id, 1, reqOf(id))), ...declined.map(id => caseFor(id, 0, reqOf(id)))];

  const open = s.aging.openReqIds ?? [];
  const stalledSet = new Set(s.aging.stalledReqs.reqIds);
  const stalled = open.filter(id => stalledSet.has(id));
  const CON = open.map(id => caseFor(id, stalledSet.has(id) ? 0 : 1, reqById.get(id)));

  // Volume: the screens they held (Command Center's rule: each held screen
  // loop once, credited to whoever sat it). The comparison is built from the
  // reqs they own inside the master filters, a case per req: their screens on
  // it a week over the weeks it was open in range. Screens on a colleague's
  // req count in their total as extra work and never raise their own
  // expectation (nor drag the colleague's group down).
  const yieldRefs = s.executionVolume?.screenYield;
  const seenScreen = new Set<string>();
  const screens: EvidenceRef[] = [];
  for (const r of [...(yieldRefs?.advancedScreens ?? []), ...(yieldRefs?.missedScreens ?? []), ...(yieldRefs?.pendingScreens ?? [])]) {
    const key = r.eventId ?? `${r.candidateId}|${r.at?.getTime() ?? ''}`;
    if (seenScreen.has(key)) continue;
    seenScreen.add(key);
    screens.push(r);
  }
  const screenedByReq = new Map<string, number>();
  for (const r of screens) {
    const req = reqOf(r.candidateId);
    if (req) screenedByReq.set(req.req_id, (screenedByReq.get(req.req_id) ?? 0) + 1);
  }
  const carried = new Set<string>();
  for (const r of input.requisitions) {
    if (r.recruiter_id === s.recruiterId && (!input.inScopeReqIds || input.inScopeReqIds.has(r.req_id))) carried.add(r.req_id);
  }
  const STR: Case[] = [];
  const volumeReqIds: string[] = [];
  const end = Math.min(range.end.getTime(), asOf.getTime());
  for (const id of carried) {
    const req = reqById.get(id);
    const opened = req ? (req.first_opening_opened_at ?? req.opened_at) : null;
    if (!req || !opened) continue;
    const from = Math.max(opened.getTime(), range.start.getTime());
    const to = Math.min(req.closed_at ? req.closed_at.getTime() : end, end);
    const weeks = (to - from) / WEEK;
    if (weeks < 1 / 7) continue; // open less than a day of the range
    STR.push({ ...caseFor(`${s.recruiterId}|${id}`, (screenedByReq.get(id) ?? 0) / weeks, req), w: weeks });
    volumeReqIds.push(id);
  }
  // Screens on reqs they do not own (or with no opening date) count in the total, not in the comparison.
  const placed = new Set(volumeReqIds);
  const undatedScreens = screens.filter(r => { const req = reqOf(r.candidateId); return !req || !placed.has(req.req_id); }).length;
  const rangeWeeks = Math.max(0, (end - range.start.getTime()) / WEEK);

  // Tempo, part 1: application → HM screen, for candidates who reached it in range.
  const pace: Case[] = [];
  for (const r of s.funnelConversion.screenToHmScreen.convertedRefs ?? []) {
    const c = candidateById.get(r.candidateId);
    if (!c?.applied_at || !r.at) continue;
    const days = calendarDays(r.at, c.applied_at);
    if (days >= 0) pace.push(caseFor(c.candidate_id, days, reqById.get(c.req_id)));
  }
  // Part 2: time to fill, the Recruiter page's own measured hires.
  const fill: Case[] = [];
  for (const id of ids?.timeToFillMeasuredIds ?? []) {
    const c = candidateById.get(id);
    const req = c ? reqById.get(c.req_id) : undefined;
    const days = c ? timeToFillDays(c, req) : null;
    if (c && days !== null) fill.push(caseFor(id, days, req));
  }
  // Part 3: the opening (the fill clock's start) → the hire's application.
  const find: Case[] = [];
  const findExcluded: string[] = [];
  for (const id of ids?.hireIds ?? []) {
    const c = candidateById.get(id);
    if (!c?.applied_at) continue;
    const req = reqById.get(c.req_id);
    const start = fillClockStart(c, req).at;
    if (!start) continue;
    const days = calendarDays(c.applied_at, start);
    if (days < 0) { findExcluded.push(id); continue; }
    find.push(caseFor(id, days, req));
  }

  return {
    STR, CON, INT: slate.cases, WIS: judgment.cases, CHA, pace, fill, find, findExcluded, volumeReqIds, screens, undatedScreens, rangeWeeks,
    stage: {
      INT: { entered: slate.entered, converted: slate.converted, at: slate.at },
      WIS: { entered: judgment.entered, converted: judgment.converted, at: judgment.at },
    },
    offers: { accepted, declined },
    reqs: { open, stalled },
  };
}

const RATE_STATS = ['CON', 'INT', 'WIS', 'CHA'] as const;

/**
 * Volume as a weekly total: every screen they held ÷ the weeks in range,
 * beside the screens other recruiters held on the same kinds of reqs, for the
 * weeks this recruiter's own reqs were open. The edge is that gap per
 * req-week, pulled toward 0 by K reqs' worth of weeks, so it ranks in the
 * same direction the totals read.
 */
function volumeOf(c: RecruiterCases, expected: number[] | null, kWeeks: number): StatValue {
  const weeks = c.STR.reduce((t, x) => t + (x.w ?? 1), 0);
  const expectedScreens = expected ? c.STR.reduce((t, x, i) => t + expected[i] * (x.w ?? 1), 0) : null;
  const n = c.STR.length;
  return {
    key: 'STR',
    n,
    actual: c.rangeWeeks > 0 ? c.screens.length / c.rangeWeeks : null,
    expected: expectedScreens !== null && c.rangeWeeks > 0 ? expectedScreens / c.rangeWeeks : null,
    // The same totals the card shows: every screen held against what their own
    // reqs would have drawn, pulled toward 0 by K reqs' worth of weeks.
    edge: expectedScreens === null || n === 0 ? null : (c.screens.length - expectedScreens) / (weeks + kWeeks),
    confidence: 'HIGH',
    score: null,
    rankedAmong: 0,
    unscored: null,
    values: new Map(c.STR.map(x => [x.id.slice(x.id.indexOf('|') + 1), x.y])),
    passed: c.screens.length,
    evidence: { kind: 'volume', reqIds: c.volumeReqIds, screens: c.screens, undatedScreens: c.undatedScreens },
  };
}

export function buildCharacterSheets(input: CharacterSheetInput): CharacterSheet[] {
  const reqById = new Map(input.requisitions.map(r => [r.req_id, r]));
  const shownIds = new Set(input.summaries.map(s => s.recruiterId));
  // The board sets the expectations; the recruiters in view are always on it.
  const board = [...input.board.filter(s => !shownIds.has(s.recruiterId)), ...input.summaries];
  const cases = new Map(board.map(s => [s.recruiterId, casesOf(s, input, reqById)]));
  const caseMap = (pick: (c: RecruiterCases) => Case[]) => new Map([...cases].map(([rid, c]) => [rid, pick(c)]));
  // Volume's cases weigh by open weeks, so K is K reqs' worth of weeks.
  const strWeights = [...cases.values()].flatMap(c => c.STR.map(x => x.w ?? 1));
  const kWeeks = K * (strWeights.length ? strWeights.reduce((t, w) => t + w, 0) / strWeights.length : 1);

  const expect = {
    STR: expectationsFor(caseMap(c => c.STR), y => y, kWeeks),
    CON: expectationsFor(caseMap(c => c.CON)),
    INT: expectationsFor(caseMap(c => c.INT)),
    WIS: expectationsFor(caseMap(c => c.WIS)),
    CHA: expectationsFor(caseMap(c => c.CHA)),
    pace: expectationsFor(caseMap(c => c.pace), log1p),
    fill: expectationsFor(caseMap(c => c.fill), log1p),
    find: expectationsFor(caseMap(c => c.find), log1p),
  };

  const screensRecorded = input.screensRecorded !== false;
  const sheets: CharacterSheet[] = input.summaries.map(s => {
    const c = cases.get(s.recruiterId) as RecruiterCases;
    const m = (key: keyof typeof expect, kind: Kind) => measureOf(c[key], expect[key].get(s.recruiterId) ?? null, kind);
    const rate = (key: typeof RATE_STATS[number], evidence: StatEvidence): StatValue => {
      const mm = m(key, 'rate');
      return { ...mm, key, passed: mm.actual === null ? null : Math.round(mm.actual * mm.n), evidence };
    };
    const parts: TempoMeasure[] = TEMPO_PARTS.map(part => ({ ...m(part, 'days'), part, excludedIds: part === 'find' ? c.findExcluded : [] }));
    const stats: Record<StatKey, StatValue> = {
      STR: screensRecorded
        ? volumeOf(c, expect.STR.get(s.recruiterId) ?? null, kWeeks)
        : { ...volumeOf(c, null, kWeeks), actual: null, expected: null, edge: null, passed: null, unscored: SCREENS_NOT_RECORDED },
      DEX: {
        n: parts.reduce((n, p) => n + p.n, 0), actual: null, expected: null, edge: null, confidence: 'INSUFFICIENT',
        score: null, rankedAmong: 0, unscored: null, values: new Map(), key: 'DEX', passed: null, parts, evidence: { kind: 'tempo' },
      },
      CON: rate('CON', { kind: 'reqs', openReqIds: c.reqs.open, stalledReqIds: c.reqs.stalled }),
      INT: rate('INT', { kind: 'stage', enteredIds: c.stage.INT.entered, convertedIds: c.stage.INT.converted, at: c.stage.INT.at }),
      WIS: rate('WIS', { kind: 'stage', enteredIds: c.stage.WIS.entered, convertedIds: c.stage.WIS.converted, at: c.stage.WIS.at }),
      CHA: rate('CHA', { kind: 'offers', acceptedIds: c.offers.accepted, declinedIds: c.offers.declined }),
    };

    const byFunction = new Map<string, string[]>();
    for (const id of s.outcomes.ids?.hireIds ?? []) {
      const cand = input.candidateById.get(id);
      const fn = cand ? reqById.get(cand.req_id)?.function : undefined;
      if (!fn) continue;
      const list = byFunction.get(fn) ?? [];
      list.push(id);
      byFunction.set(fn, list);
    }
    const classes = [...byFunction.entries()]
      .map(([name, hireIds]) => ({ name, hires: hireIds.length, hireIds }))
      .sort((a, b) => b.hires - a.hires || a.name.localeCompare(b.name));
    const scored = c.reqs.open.filter(id => input.complexityByReq.has(id));

    return {
      recruiterId: s.recruiterId,
      name: s.recruiterName,
      stats,
      openReqIds: c.reqs.open,
      classes,
      difficulty: { median: median(scored.map(id => input.complexityByReq.get(id) as number)), reqIds: scored },
      luck: { level: 'high', scored: 0, measurable: 0 },
    };
  });

  // Volume needs one req carried; every other measure MIN_N cases.
  if (screensRecorded) scoreAcross(sheets.map(sh => sh.stats.STR), 1);
  for (const key of RATE_STATS) scoreAcross(sheets.map(sh => sh.stats[key]), MIN_N, key === 'CON' ? 'No open reqs' : undefined);
  for (const part of TEMPO_PARTS) scoreAcross(sheets.map(sh => (sh.stats.DEX.parts as TempoMeasure[]).find(p => p.part === part) as TempoMeasure), MIN_N);

  // Tempo is ranked once, on the mean of each recruiter's usable part edges
  // (all on the same log scale), among everyone with at least one: averaging
  // part scores mixed parts ranked among different people.
  for (const sh of sheets) {
    const dex = sh.stats.DEX;
    const usable = (dex.parts ?? []).filter(p => p.n >= MIN_N && p.edge !== null);
    dex.n = usable.length;
    dex.edge = usable.length ? usable.reduce((t, p) => t + (p.edge as number), 0) / usable.length : null;
    dex.confidence = usable.length === 0 ? 'INSUFFICIENT' : usable.every(p => p.confidence === 'HIGH' || p.confidence === 'MED') ? 'HIGH' : 'LOW';
  }
  scoreAcross(sheets.map(sh => sh.stats.DEX), 1);

  for (const sh of sheets) {
    const dex = sh.stats.DEX;
    if (dex.score === null && dex.n === 0) {
      dex.unscored = (dex.parts ?? []).some(p => p.n > 0) ? 'No part has enough cases to score' : 'No cases in range';
    }
    // A stat the data cannot measure is not luck: it leaves both counts.
    const measurableKeys = screensRecorded ? STAT_ORDER : STAT_ORDER.filter(k => k !== 'STR');
    const enough = measurableKeys.filter(k => (k === 'DEX' ? dex.n > 0 && dex.edge !== null : sh.stats[k].n >= (k === 'STR' ? 1 : MIN_N) && sh.stats[k].edge !== null));
    const solid = enough.filter(k => k === 'STR' || sh.stats[k].confidence === 'HIGH' || sh.stats[k].confidence === 'MED');
    sh.luck = {
      scored: enough.length,
      measurable: measurableKeys.length,
      level: enough.length * 2 < measurableKeys.length ? 'high' : solid.length < enough.length ? 'medium' : 'low',
    };
  }
  return sheets;
}
