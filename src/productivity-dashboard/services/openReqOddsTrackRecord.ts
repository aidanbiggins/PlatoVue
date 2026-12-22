/**
 * The Open Req fill odds' track record (owner decision 2026-10-22: every
 * forecast shows how often it came true). Measure only: nothing here changes
 * an odds figure, a badge or a colour.
 *
 * Each past as-of day replays the Open Req build on the rows as they stood
 * that day (asOfRows, strict), exactly as the page builds it (buildOpenReqStatus
 * with that day as the cutoff). For every open role the page assessed that day
 * (openReqPipelineHealth gave it a colour, so its remaining openings were known
 * and every active person was modelled) it records the odds shown, the expected
 * acceptances, the openings needed and the applications active that day. Each
 * stage box's own volume odds are recorded the same way, over that stage's
 * people. Where today's requisition row would speak for a past day, the day
 * is told what was known then (requisitionsForDay).
 *
 * A record is scored against today's rows. "Filled" means filled from the
 * pipeline the role had that day (owner decision 2026-12-21):
 * - filled (1): accepted offers from those same applications, after the day
 *   and not later undone, reach the openings needed;
 * - not filled (0): otherwise, once the role has closed, or once every one of
 *   those applications has an outcome;
 * - unresolved: anything else. Left out of every score and counted.
 *
 * The earliest recorded day of each role is its one independent sample for
 * the Brier score and the reliability table; every resolved day feeds the
 * ranking measure (AUC). Replays stop at the time budget, oldest days first,
 * so a large organization gets fewer days rather than a slow page; the
 * skipped days are counted.
 *
 * Application ids stay in the records for scoring and the rows behind each
 * count. Anything printed from this (the operator scorecard) is aggregates only.
 */

import { startOfWeek, subWeeks } from 'date-fns';
import type { Candidate, Requisition } from '../types/entities';
import { CandidateDisposition, RequisitionStatus } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import { makeRowsAsOf, type Rows } from './asOfRows';
import { buildOpenReqStatus } from './openReqBuild';
import { openReqPipelineHealth, pipelineNotAssessed, type PipelineHealth } from './openReqPipelineHealth';
import type { PipelineStage } from './openReqStageVisibility';
import { isEffectiveHire } from './enrichment/selectors';
import { dataWindowStart } from './dataWindowService';
import { TRACK_RECORD_BUDGET_MS } from './runwayTrackRecord';

/** Which odds a record is: the role's own badge, or one stage box's volume odds. */
export type OddsBox = 'role' | PipelineStage;

export interface OddsRecord {
  reqId: string;
  asOf: Date;
  box: OddsBox;
  /** The modelled chance of filling the openings needed, as shown that day. */
  odds: number;
  /** The expected acceptances shown beside it. */
  expected: number;
  /** Openings still to fill that day. */
  needed: number;
  /** The colour the app gave it that day (the role badge, or the stage box's volume colour). */
  tone: PipelineHealth['tone'];
  /** The applications (candidate ids on this role) active that day: "those people". */
  people: string[];
}

export interface OddsOutcome {
  result: 'filled' | 'not_filled' | 'unresolved';
  /** Accepted offers from those people after the day, not later undone. */
  accepted: number;
  /** Every one of those people has an outcome, or the role has closed: `accepted` is final. */
  settled: boolean;
}

export interface ScoredOdds extends OddsRecord {
  outcome: 0 | 1;
  accepted: number;
  settled: boolean;
}

/** The colour bands the app already uses for the odds, named by colour. */
export type OddsBand = 'red' | 'amber' | 'green';
export const ODDS_BANDS: OddsBand[] = ['red', 'amber', 'green'];

export interface ReliabilityRow {
  band: OddsBand;
  n: number;
  /** Mean odds given in the band; null when the band is empty. */
  said: number | null;
  /** Share of the band that filled; null when the band is empty. */
  happened: number | null;
  filled: number;
}

export interface ToneRow {
  tone: PipelineHealth['tone'];
  n: number;
  said: number | null;
  happened: number | null;
}

export interface OddsScore {
  n: number;
  filled: number;
  /** How often the sample filled. */
  base: number | null;
  /** Brier score of the odds given (lower is better). */
  brier: number | null;
  /** Brier score of guessing the sample's own base rate every time. */
  brierBase: number | null;
  auc: number | null;
  /** Reliability over the app's odds bands. */
  bands: ReliabilityRow[];
  /** The same, by the colour actually shown (the badge also needs enough expected acceptances for green). */
  tones: ToneRow[];
  /** Expected acceptances against accepted offers, over the settled records. */
  acceptances: { n: number; expected: number; actual: number };
}

export interface OddsBoxRecord {
  /** The independent sample: each role's (or role and stage's) earliest recorded day, when resolved. */
  pairs: ScoredOdds[];
  /** Every resolved recorded day, for the ranking measure. */
  everyDay: ScoredOdds[];
  score: OddsScore;
  /** AUC over every resolved day. */
  aucEveryDay: number | null;
  /** Roles whose earliest recorded day is still unresolved: left out, counted. */
  unresolved: number;
  /** Recorded days still unresolved. */
  unresolvedDays: number;
  /** Every recorded day, resolved or not. */
  recordedDays: number;
}

export interface OddsExclusions {
  /** Open, unpaused roles whose remaining openings were unknown that day. */
  unknownOpenings: { roleDays: number; roles: number };
  /** Assessable roles the model could not cover (someone unmodelled, no history). */
  notModeled: { roleDays: number; roles: number };
  /** Roles with openings and nobody active: shown 0%, trivially right, left out of the scores. */
  emptyPipeline: { roleDays: number };
  /** Paused, or nothing left to fill: the page does not assess them. */
  notAssessed: { roleDays: number };
  /** The active people did not add up to the projection's count; left out. */
  peopleMismatch: { roleDays: number };
}

export interface OddsTrackRecord {
  records: OddsRecord[];
  role: OddsBoxRecord;
  stage: OddsBoxRecord;
  excluded: OddsExclusions;
  days: {
    /** The days replayed, oldest first. */
    asOf: Date[];
    /** Days dropped because the time budget ran out. */
    skipped: number;
    /** Milliseconds each replayed day took (as-of rows, build and records). */
    msPerDay: number[];
  };
}

export interface OddsTrackRecordOptions {
  /** Weeks between replay days. */
  everyWeeks?: number;
  /** Replay days at most. */
  maxDays?: number;
  /** Stop replaying after this long; the replayed days stand. */
  budgetMs?: number;
  /** Replay exactly these days instead of the weekly series. */
  days?: Date[];
  clock?: () => number;
}

interface DayReplay {
  records: OddsRecord[];
  unknownOpenings: string[];
  notModeled: string[];
  emptyPipeline: number;
  notAssessed: number;
  peopleMismatch: number;
}

/** One day's records from the rows as they stood that day, built as the page builds them. */
function replayDay(rows: Pick<Rows, 'requisitions' | 'candidates' | 'events'>, config: DashboardConfig, day: Date): DayReplay {
  const build = buildOpenReqStatus(rows, config, day);
  const out: DayReplay = { records: [], unknownOpenings: [], notModeled: [], emptyPipeline: 0, notAssessed: 0, peopleMismatch: 0 };
  for (const row of build.inventory) {
    const reqId = row.req.req_id;
    const paused = row.condition === 'Paused';
    if (pipelineNotAssessed(row.remaining, paused)) { out.notAssessed++; continue; }
    if (row.remaining === null) { out.unknownOpenings.push(reqId); continue; }
    const evidence = build.pipelineEvidence(row);
    const projection = evidence.projection;
    const health = openReqPipelineHealth(projection, row.remaining, paused);
    if (!projection || health.tone === 'neutral' || projection.fillProbability === null || projection.expectedAcceptances === null) { out.notModeled.push(reqId); continue; }
    if (projection.active === 0) { out.emptyPipeline++; continue; }
    const people = evidence.stages.flatMap(stage => stage.current.map(journey => journey.candidate.candidate_id));
    if (new Set(people).size !== projection.active) { out.peopleMismatch++; continue; }
    out.records.push({ reqId, asOf: day, box: 'role', odds: projection.fillProbability, expected: projection.expectedAcceptances, needed: row.remaining, tone: health.tone, people });
    for (const stage of evidence.stages) {
      const volume = stage.volume;
      // An empty box's odds are 0 with nobody to score; only boxes with people count.
      if (!volume || stage.current.length === 0 || volume.health.tone === 'neutral' || volume.needed === null) continue;
      const { fillProbability, expectedAcceptances } = volume.projection;
      if (fillProbability === null || expectedAcceptances === null) continue;
      out.records.push({ reqId, asOf: day, box: stage.key, odds: fillProbability, expected: expectedAcceptances, needed: volume.needed, tone: volume.health.tone, people: stage.current.map(journey => journey.candidate.candidate_id) });
    }
  }
  return out;
}

/**
 * The requisitions as of a day, where today's row would otherwise speak for
 * that day:
 * - a role on hold today stays on hold, as the page shows it: the rows keep
 *   no pause history, so a role paused after the day is left out of that day
 *   too (counted as not assessed) rather than scored on a pipeline it stopped;
 * - an imported req's "openings still open" count is the file's count today;
 *   on any earlier day it is unknown (the page reads it whenever the opening
 *   records do not settle the count);
 * - a Greenhouse req's opening count is today's, while its opening records
 *   are those opened by the day; when today's count agrees with today's
 *   records, the day's count is the day's records (a disagreement today is
 *   kept, so it still reads as unknown).
 */
function requisitionsForDay(asOf: Requisition[], today: Map<string, Requisition>, day: Date, now: Date): Requisition[] {
  const past = day.getTime() < now.getTime();
  return asOf.map(req => {
    const todayReq = today.get(req.req_id);
    if (todayReq?.status === RequisitionStatus.OnHold && req.status === RequisitionStatus.Open) req = { ...req, status: RequisitionStatus.OnHold };
    const raw = req.raw_data as Record<string, unknown> | null | undefined;
    if (!past || !raw) return req;
    if (typeof raw.open_openings === 'number') {
      const { open_openings: _today, ...rest } = raw;
      return { ...req, raw_data: rest } as Requisition;
    }
    if (!Array.isArray(raw.openings)) return req;
    const todayOpenings = (todayReq?.raw_data as Record<string, unknown> | null | undefined)?.openings;
    if (Array.isArray(todayOpenings) && req.openings_count === todayOpenings.length && req.openings_count !== raw.openings.length) return { ...req, openings_count: raw.openings.length };
    return req;
  });
}

const UNDONE = new Set<string>([CandidateDisposition.Withdrawn, CandidateDisposition.Rejected, CandidateDisposition.Transferred]);
const validTime = (date: Date | null | undefined): number | null => (date && Number.isFinite(date.getTime()) ? date.getTime() : null);

/**
 * An accepted offer after `day` that still stands today. The final disposition
 * wins over a past acceptance (the Open Req pipeline's undone-acceptance rule):
 * an application that accepted and then withdrew, or that the company then
 * rejected, is not a fill, and a transfer to another role is not one either.
 * An acceptance is the recorded offer_accepted_at, or a hire the app counts
 * (isEffectiveHire) at its hired_at. A hire with no recorded date counts: the
 * application was active on `day`, so its outcome came after it; no date is
 * invented.
 */
export function acceptedAfter(candidate: Candidate, day: Date): boolean {
  if (UNDONE.has(candidate.disposition)) return false;
  const t = day.getTime();
  const offerAccepted = validTime(candidate.offer_accepted_at);
  if (offerAccepted !== null) return offerAccepted > t;
  if (!isEffectiveHire(candidate)) return false;
  const hired = validTime(candidate.hired_at);
  return hired === null || hired > t;
}

/** Scores records against today's rows. */
export function makeOddsOutcome(today: Pick<Rows, 'requisitions' | 'candidates'>): (record: OddsRecord) => OddsOutcome {
  const reqs = new Map<string, Requisition>(today.requisitions.map(req => [req.req_id, req]));
  const applications = new Map<string, Candidate>();
  for (const candidate of today.candidates) applications.set(`${candidate.req_id}|${candidate.candidate_id}`, candidate);
  return record => {
    let accepted = 0;
    let resolved = 0;
    for (const id of record.people) {
      const candidate = applications.get(`${record.reqId}|${id}`);
      if (!candidate) continue;
      const fill = acceptedAfter(candidate, record.asOf);
      if (fill) accepted++;
      if (fill || candidate.disposition !== CandidateDisposition.Active) resolved++;
    }
    const req = reqs.get(record.reqId);
    const closed = !!req && req.status !== RequisitionStatus.Open && req.status !== RequisitionStatus.OnHold;
    const settled = closed || resolved === record.people.length;
    // Filled first: a role closes when it fills.
    if (accepted >= record.needed) return { result: 'filled', accepted, settled };
    if (settled) return { result: 'not_filled', accepted, settled };
    return { result: 'unresolved', accepted, settled };
  };
}

/** Mean squared gap between the odds and what happened; null with no pairs. */
export function brierScore(pairs: { odds: number; outcome: 0 | 1 }[]): number | null {
  if (!pairs.length) return null;
  return pairs.reduce((sum, pair) => sum + (pair.odds - pair.outcome) ** 2, 0) / pairs.length;
}

/**
 * The chance a filled pair was given higher odds than an unfilled one (ties
 * count half): how well the odds rank roles. Null without both outcomes.
 */
export function areaUnderCurve(pairs: { odds: number; outcome: 0 | 1 }[]): number | null {
  const sorted = [...pairs].sort((a, b) => a.odds - b.odds);
  const positives = sorted.filter(pair => pair.outcome === 1).length;
  const negatives = sorted.length - positives;
  if (!positives || !negatives) return null;
  // Rank-sum (Mann-Whitney), ties given their average rank.
  let rankSum = 0;
  for (let start = 0; start < sorted.length;) {
    let end = start;
    while (end + 1 < sorted.length && sorted[end + 1].odds === sorted[start].odds) end++;
    const averageRank = (start + end) / 2 + 1;
    for (let i = start; i <= end; i++) if (sorted[i].outcome === 1) rankSum += averageRank;
    start = end + 1;
  }
  return (rankSum - positives * (positives + 1) / 2) / (positives * negatives);
}

const TONE_BAND: Record<PipelineHealth['tone'], OddsBand | null> = { danger: 'red', warning: 'amber', success: 'green', neutral: null };

/**
 * The band the app's own coverage rule puts these odds in. Asked of
 * openReqPipelineHealth with the expected acceptances equal to the openings,
 * so its colour depends on the odds alone: no cut point is restated here.
 */
export function oddsBand(odds: number): OddsBand {
  const band = TONE_BAND[openReqPipelineHealth({ active: 1, modeled: 1, feedbackModeled: 0, expectedAcceptances: 1, fillProbability: odds, arrivals: [] }, 1).tone];
  if (!band) throw new Error(`oddsBand: odds out of range (${odds})`);
  return band;
}

const meanOf = (values: number[]): number | null => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

export function reliabilityTable(pairs: { odds: number; outcome: 0 | 1 }[]): ReliabilityRow[] {
  return ODDS_BANDS.map(band => {
    const mine = pairs.filter(pair => oddsBand(pair.odds) === band);
    const filled = mine.filter(pair => pair.outcome === 1).length;
    return { band, n: mine.length, said: meanOf(mine.map(pair => pair.odds)), happened: mine.length ? filled / mine.length : null, filled };
  });
}

export function scoreOddsPairs(pairs: ScoredOdds[]): OddsScore {
  const filled = pairs.filter(pair => pair.outcome === 1).length;
  const base = pairs.length ? filled / pairs.length : null;
  const settled = pairs.filter(pair => pair.settled);
  const tones: ToneRow[] = (['danger', 'warning', 'success'] as const).map(tone => {
    const mine = pairs.filter(pair => pair.tone === tone);
    return { tone, n: mine.length, said: meanOf(mine.map(pair => pair.odds)), happened: mine.length ? mine.filter(pair => pair.outcome === 1).length / mine.length : null };
  });
  return {
    n: pairs.length,
    filled,
    base,
    brier: brierScore(pairs),
    brierBase: base === null ? null : brierScore(pairs.map(pair => ({ odds: base, outcome: pair.outcome }))),
    auc: areaUnderCurve(pairs),
    bands: reliabilityTable(pairs),
    tones,
    acceptances: { n: settled.length, expected: settled.reduce((sum, pair) => sum + pair.expected, 0), actual: settled.reduce((sum, pair) => sum + pair.accepted, 0) },
  };
}

function boxRecord(records: OddsRecord[], outcomeOf: (record: OddsRecord) => OddsOutcome): OddsBoxRecord {
  const scored = records.map(record => ({ record, outcome: outcomeOf(record) }));
  const toPair = ({ record, outcome }: typeof scored[number]): ScoredOdds => ({ ...record, outcome: outcome.result === 'filled' ? 1 : 0, accepted: outcome.accepted, settled: outcome.settled });
  const everyDay = scored.filter(item => item.outcome.result !== 'unresolved').map(toPair);
  const earliest = new Map<string, typeof scored[number]>();
  for (const item of scored) {
    const key = `${item.record.reqId}|${item.record.box}`;
    const seen = earliest.get(key);
    if (!seen || item.record.asOf < seen.record.asOf) earliest.set(key, item);
  }
  const first = [...earliest.values()];
  const pairs = first.filter(item => item.outcome.result !== 'unresolved').map(toPair);
  return {
    pairs,
    everyDay,
    score: scoreOddsPairs(pairs),
    aucEveryDay: areaUnderCurve(everyDay),
    unresolved: first.length - pairs.length,
    unresolvedDays: scored.length - everyDay.length,
    recordedDays: scored.length,
  };
}

/** The weekly replay days, oldest first, none before the loaded data window. */
function replayDays(config: DashboardConfig, now: Date, everyWeeks: number, maxDays: number): Date[] {
  const latest = startOfWeek(subWeeks(now, everyWeeks));
  const windowStart = dataWindowStart(config.dataWindowDays, now);
  const days: Date[] = [];
  for (let i = 0; i < maxDays; i++) {
    const day = subWeeks(latest, i * everyWeeks);
    if (windowStart && day.getTime() < windowStart.getTime()) break;
    days.push(day);
  }
  // Oldest first: their outcomes have had the longest to land, so a budget
  // that runs out drops the days least likely to be resolved.
  return days.reverse();
}

export function openReqOddsTrackRecord(rows: Rows, config: DashboardConfig, now: Date, options: OddsTrackRecordOptions = {}): OddsTrackRecord {
  const { everyWeeks = 3, maxDays = 9, budgetMs = TRACK_RECORD_BUDGET_MS, clock = () => Date.now() } = options;
  const started = clock();
  const days = (options.days ?? replayDays(config, now, everyWeeks, maxDays)).filter(day => day.getTime() <= now.getTime()).sort((a, b) => a.getTime() - b.getTime());
  const rowsAsOf = makeRowsAsOf(rows);
  const todayReqs = new Map(rows.requisitions.map(req => [req.req_id, req]));
  const records: OddsRecord[] = [];
  const replayed: Date[] = [];
  const msPerDay: number[] = [];
  let skipped = 0;
  const unknownOpenings = new Set<string>();
  const notModeled = new Set<string>();
  const counts = { unknownOpenings: 0, notModeled: 0, emptyPipeline: 0, notAssessed: 0, peopleMismatch: 0 };
  for (const day of days) {
    if (clock() - started > budgetMs) { skipped++; continue; }
    const dayStarted = clock();
    const dayRows = rowsAsOf(day, { strict: true });
    const replay = replayDay({ ...dayRows, requisitions: requisitionsForDay(dayRows.requisitions, todayReqs, day, now) }, config, day);
    records.push(...replay.records);
    replay.unknownOpenings.forEach(id => unknownOpenings.add(id));
    replay.notModeled.forEach(id => notModeled.add(id));
    counts.unknownOpenings += replay.unknownOpenings.length;
    counts.notModeled += replay.notModeled.length;
    counts.emptyPipeline += replay.emptyPipeline;
    counts.notAssessed += replay.notAssessed;
    counts.peopleMismatch += replay.peopleMismatch;
    replayed.push(day);
    msPerDay.push(clock() - dayStarted);
  }
  const outcomeOf = makeOddsOutcome(rows);
  const recorded = new Set(records.filter(record => record.box === 'role').map(record => record.reqId));
  // A role counts once as never recorded for a reason, only if no other day recorded it.
  const neverRecorded = (ids: Set<string>) => [...ids].filter(id => !recorded.has(id)).length;
  return {
    records,
    role: boxRecord(records.filter(record => record.box === 'role'), outcomeOf),
    stage: boxRecord(records.filter(record => record.box !== 'role'), outcomeOf),
    excluded: {
      unknownOpenings: { roleDays: counts.unknownOpenings, roles: neverRecorded(unknownOpenings) },
      notModeled: { roleDays: counts.notModeled, roles: neverRecorded(notModeled) },
      emptyPipeline: { roleDays: counts.emptyPipeline },
      notAssessed: { roleDays: counts.notAssessed },
      peopleMismatch: { roleDays: counts.peopleMismatch },
    },
    days: { asOf: replayed, skipped, msPerDay },
  };
}
