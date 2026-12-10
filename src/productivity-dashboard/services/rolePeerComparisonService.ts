/**
 * rolePeerComparisonService — one role against similar roles.
 *
 * The peers are the role's comparison cohort (roleCohortService: the stage
 * baselines' function × level roles over the same year). Six measures, each
 * per role, each from an existing definition:
 *
 *   Time to fill            fillClock.timeToFillDays per hire (the opening
 *                           the hire filled; never a guessed start), the
 *                           role's median over its hires. Zombie roles are
 *                           left out, as calculateTTFComparison leaves them
 *                           out. A role with no hire yet has no time to fill;
 *                           this role's days open so far are shown beside the
 *                           filled peers, labelled as a floor, not a fill.
 *   Applications per week   applications / calendar weeks from the week it
 *                           opened to the week it closed (or this week), the
 *                           role history's week count.
 *   Screen rate             applications that reached the screen / applications.
 *   Onsite to offer         reached Offer / reached Onsite.
 *   Offer accept rate       accepted / (accepted + declined), offerOutcomeOf:
 *                           the Command Center's decided-only rate.
 *   Days to first screen    first recorded screen entry − the role's open date.
 *
 * Unknown is never zero: a role without the inputs has no value and is
 * counted as not measured ("n of m peers measured"). A first screen dated
 * before the open date is an invalid sequence: excluded and counted.
 *
 * Each measure also carries the peers' typical range, their middle half
 * (25th to 75th percentile, the band Google Analytics and Shopify benchmarks
 * draw), once at least MIN_SAMPLE peers are measured, and which side is
 * better where that is not arguable. peerMeasureVerdict reads the role
 * against that range.
 */

import { startOfWeek } from 'date-fns';
import { calendarDays as hostCalendarDays } from '../../shared/calendarDays';
import { ReqHealthStatus } from '../types/dataHygieneTypes';
import type { Candidate, Requisition } from '../types/entities';
import { RequisitionStatus } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import type { EvidenceRef } from '../types/evidence';
import { assessReqHealth } from './reqHealthService';
import { reqHealthSettingsFor } from './metricsEngine';
import { timeToFillDays } from './fillClock';
import { isEffectiveHire } from './enrichment/selectors';
import { offerOutcomeOf } from './offerAnalysisService';
import { MIN_SAMPLE } from './expectedHiresService';
import { FUNNEL_OFFER, FUNNEL_ONSITE, FUNNEL_SCREEN, reachFor, type ReqRows } from './roleCohortService';

export type PeerMeasureKey = 'timeToFill' | 'applicationsPerWeek' | 'screenRate' | 'onsiteToOffer' | 'offerAcceptRate' | 'daysToFirstScreen';

export interface PeerValue {
  reqId: string;
  /** The value, or null when the role lacks the inputs. */
  value: number | null;
  /** "5 of 40" for a rate; "3 hires" for a fill; the reader's view of the inputs. */
  detail: string;
  /** The rows behind the value. */
  refs: EvidenceRef[];
  /** Why there is no value, when there is none. */
  missing?: string;
  /** A rate's denominator (applications, onsites, decided offers): a reading from fewer than MIN_SAMPLE is too small to colour. */
  sample?: number;
}

export interface PeerMeasure {
  key: PeerMeasureKey;
  label: string;
  unit: 'days' | 'percent' | 'perWeek';
  /** What the drawer's rows are. */
  rowsLabel: string;
  role: PeerValue;
  /**
   * Time to fill only: the role has no hire yet, so `role.value` is null and
   * this is its days open so far, a floor on its time to fill.
   */
  roleOpenSoFar: number | null;
  peers: PeerValue[];
  /** Peers with a value. */
  measured: number;
  /** Median over measured peers; null with none. */
  peerMedian: number | null;
  /** The peers' middle half: 25th and 75th percentile; null with fewer than MIN_SAMPLE measured. */
  peerLow: number | null;
  peerHigh: number | null;
  /** The better side, where it is not arguable; null when more is not plainly better or worse (volume, screen rate). */
  better: 'lower' | 'higher' | null;
  /** Peers left out for an invalid sequence (dates out of order) or as zombie roles. */
  excluded: { reqId: string; why: string }[];
}

export interface RolePeerComparison {
  measures: PeerMeasure[];
  peerCount: number;
}

const DAY_MS = 86400000;
const ZOMBIE_MISSING = 'Zombie roles are left out of time to fill';
const WEEK_MS = 7 * DAY_MS;
const validDate = (date: Date | null | undefined): date is Date => !!date && Number.isFinite(date.getTime());

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The value `p` (0 to 1) of the way through the sorted values, interpolated between neighbours; 0.5 is the median. */
export function quantile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((first, second) => first - second);
  const at = (sorted.length - 1) * p;
  const below = Math.floor(at);
  return below + 1 < sorted.length ? sorted[below] + (sorted[below + 1] - sorted[below]) * (at - below) : sorted[below];
}

const isOpenish = (req: Requisition) => req.status === RequisitionStatus.Open || req.status === RequisitionStatus.OnHold;

/** Where the role's clock stops: its close date, else the assessment clock. */
function endOf(req: Requisition, asOf: Date): Date {
  return !isOpenish(req) && validDate(req.closed_at) && req.closed_at < asOf ? req.closed_at : asOf;
}

/** Calendar weeks from the week the role opened to the week its clock stops, at least one: the role history's count. */
export function weeksOpen(req: Requisition, asOf: Date): number | null {
  if (!validDate(req.opened_at)) return null;
  const end = endOf(req, asOf);
  if (end < req.opened_at) return null;
  return Math.max(1, Math.round((startOfWeek(end).getTime() - startOfWeek(req.opened_at).getTime()) / WEEK_MS) + 1);
}

export interface Inputs { req: Requisition; rows: ReqRows }

function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

function timeToFill({ req, rows }: Inputs, isZombie: () => boolean): PeerValue {
  const hires = rows.candidates.filter(candidate => isEffectiveHire(candidate) && validDate(candidate.hired_at));
  const refs = hires.map(candidate => ({ candidateId: candidate.candidate_id, at: candidate.hired_at }));
  if (!hires.length) return { reqId: req.req_id, value: null, detail: 'No hire yet', refs, missing: 'No hire yet' };
  if (isZombie()) return { reqId: req.req_id, value: null, detail: 'Zombie role', refs, missing: ZOMBIE_MISSING };
  const days = hires.map(candidate => timeToFillDays(candidate, req)).filter((value): value is number => value !== null);
  if (!days.length) return { reqId: req.req_id, value: null, detail: `${plural(hires.length, 'hire')}, no recorded opening date before the hire`, refs, missing: 'No opening date on or before the hire' };
  return { reqId: req.req_id, value: median(days), detail: days.length === hires.length ? plural(hires.length, 'hire') : `${days.length} of ${plural(hires.length, 'hire')} measurable`, refs };
}

function applicationsPerWeek({ req, rows }: Inputs, asOf: Date): PeerValue {
  const refs = rows.candidates.map(candidate => ({ candidateId: candidate.candidate_id, at: candidate.applied_at ?? null }));
  const weeks = weeksOpen(req, asOf);
  if (weeks === null) return { reqId: req.req_id, value: null, detail: 'Open date not recorded', refs, missing: 'Open date not recorded' };
  return { reqId: req.req_id, value: rows.candidates.length / weeks, detail: `${plural(rows.candidates.length, 'application')} in ${plural(weeks, 'week')}`, refs };
}

function reachRate({ req, rows }: Inputs, config: DashboardConfig, from: number | 'applications', to: number): PeerValue {
  const reach = reachFor(rows, config.stageMapping);
  let denominator = 0;
  const refs: EvidenceRef[] = [];
  for (const candidate of rows.candidates) {
    const own = reach.get(candidate.candidate_id);
    const furthest = own?.furthest ?? -1;
    if (from !== 'applications' && furthest < from) continue;
    denominator += 1;
    if (furthest >= to) refs.push({ candidateId: candidate.candidate_id, at: own?.firstAt[to] ?? null });
  }
  const value = rate(refs.length, denominator);
  const base = from === 'applications' ? 'applications' : 'reached onsite';
  return value === null
    ? { reqId: req.req_id, value: null, detail: `No ${base}`, refs, missing: from === 'applications' ? 'No applications' : 'No one reached onsite' }
    : { reqId: req.req_id, value, detail: `${refs.length.toLocaleString()} of ${denominator.toLocaleString()}`, refs, sample: denominator };
}

function offerAcceptRate({ req, rows }: Inputs): PeerValue {
  let accepted = 0;
  let decided = 0;
  const refs: EvidenceRef[] = [];
  for (const candidate of rows.candidates) {
    if (!candidate.offer_extended_at) continue;
    const { outcome, resolvedAt } = offerOutcomeOf(candidate);
    if (outcome !== 'accepted' && outcome !== 'declined') continue;
    decided += 1;
    if (outcome === 'accepted') accepted += 1;
    refs.push({ candidateId: candidate.candidate_id, at: resolvedAt, reason: outcome === 'accepted' ? 'Accepted' : 'Declined' });
  }
  const value = rate(accepted, decided);
  return value === null
    ? { reqId: req.req_id, value: null, detail: 'No decided offers', refs, missing: 'No offer decided by a candidate' }
    : { reqId: req.req_id, value, detail: `${accepted} of ${decided} decided`, refs, sample: decided };
}

/**
 * `calendarDays` counts the calendar days between two instants on the host's
 * dates (shared/calendarDays). The app counts in the user's own calendar; the
 * server jobs run under `withTimezone` (the organization's timezone) and pass
 * the same function.
 */
export function daysToFirstScreen(
  { req, rows }: Inputs,
  config: DashboardConfig,
  calendarDays: (later: Date, earlier: Date) => number = hostCalendarDays
): PeerValue & { invalid?: boolean } {
  const reach = reachFor(rows, config.stageMapping);
  let first: { candidate: Candidate; at: Date } | null = null;
  for (const candidate of rows.candidates) {
    const at = reach.get(candidate.candidate_id)?.firstAt[FUNNEL_SCREEN];
    if (at && (!first || at < first.at)) first = { candidate, at };
  }
  const refs = first ? [{ candidateId: first.candidate.candidate_id, at: first.at }] : [];
  if (!validDate(req.opened_at)) return { reqId: req.req_id, value: null, detail: 'Open date not recorded', refs, missing: 'Open date not recorded' };
  if (!first) return { reqId: req.req_id, value: null, detail: 'No dated screen', refs, missing: 'No dated screen' };
  const days = calendarDays(first.at, req.opened_at);
  if (days < 0) return { reqId: req.req_id, value: null, detail: 'First screen dated before the open date', refs, missing: 'First screen dated before the open date', invalid: true };
  return { reqId: req.req_id, value: days, detail: `First screen ${days === 0 ? 'on the open day' : `${plural(days, 'day')} after opening`}`, refs };
}

/** Days the role has been open so far, from its recorded open date. */
export function daysOpenSoFar(req: Requisition, asOf: Date): number | null {
  if (!validDate(req.opened_at) || req.opened_at > asOf) return null;
  return hostCalendarDays(asOf, req.opened_at);
}

export function buildRolePeerComparison(
  role: Inputs,
  peers: Inputs[],
  config: DashboardConfig,
  asOf: Date,
): RolePeerComparison {
  const settings = reqHealthSettingsFor(config.thresholds.stalledReqDays);
  const isZombie = ({ req, rows }: Inputs) => {
    const assessment = assessReqHealth(req, rows.candidates, rows.events, settings, asOf);
    return assessment.status === ReqHealthStatus.ZOMBIE || settings.excludedReqIds.has(req.req_id);
  };

  type Spec = Omit<PeerMeasure, 'role' | 'peers' | 'measured' | 'peerMedian' | 'peerLow' | 'peerHigh' | 'excluded' | 'roleOpenSoFar'> & { of: (inputs: Inputs) => PeerValue & { invalid?: boolean } };
  const specs: Spec[] = [
    { key: 'timeToFill', label: 'Time to fill', unit: 'days', better: 'lower', rowsLabel: 'Hires', of: inputs => timeToFill(inputs, () => isZombie(inputs)) },
    { key: 'applicationsPerWeek', label: 'Applications per week', unit: 'perWeek', better: null, rowsLabel: 'Applications', of: inputs => applicationsPerWeek(inputs, asOf) },
    { key: 'screenRate', label: 'Screen rate', unit: 'percent', better: null, rowsLabel: 'Reached the screen', of: inputs => reachRate(inputs, config, 'applications', FUNNEL_SCREEN) },
    { key: 'onsiteToOffer', label: 'Onsite to offer', unit: 'percent', better: 'higher', rowsLabel: 'Reached an offer', of: inputs => reachRate(inputs, config, FUNNEL_ONSITE, FUNNEL_OFFER) },
    { key: 'offerAcceptRate', label: 'Offer accept rate', unit: 'percent', better: 'higher', rowsLabel: 'Decided offers', of: inputs => offerAcceptRate(inputs) },
    { key: 'daysToFirstScreen', label: 'Days to first screen', unit: 'days', better: 'lower', rowsLabel: 'First screen', of: inputs => daysToFirstScreen(inputs, config) },
  ];

  const measures = specs.map(({ of, ...spec }): PeerMeasure => {
    const roleValue = of(role);
    const excluded: PeerMeasure['excluded'] = [];
    const peerValues = peers.map(peer => {
      const value = of(peer);
      if (value.invalid || value.missing === ZOMBIE_MISSING) excluded.push({ reqId: peer.req.req_id, why: value.missing ?? '' });
      return value;
    });
    const measuredValues = peerValues.map(value => value.value).filter((value): value is number => value !== null);
    const banded = measuredValues.length >= MIN_SAMPLE;
    return {
      ...spec,
      role: roleValue,
      roleOpenSoFar: spec.key === 'timeToFill' && roleValue.value === null && isOpenish(role.req) && roleValue.missing === 'No hire yet' ? daysOpenSoFar(role.req, asOf) : null,
      peers: peerValues,
      measured: measuredValues.length,
      peerMedian: median(measuredValues),
      peerLow: banded ? quantile(measuredValues, 0.25) : null,
      peerHigh: banded ? quantile(measuredValues, 0.75) : null,
      excluded,
    };
  });
  return { measures, peerCount: peers.length };
}

// ── Words ────────────────────────────────────────────────────────────────────

export function formatPeerValue(value: number | null, unit: PeerMeasure['unit']): string {
  if (value === null) return '—';
  if (unit === 'percent') {
    const points = value * 100;
    return points === 0 ? '0%' : points < 1 ? `${points.toFixed(1)}%` : `${Math.round(points)}%`;
  }
  if (unit === 'perWeek') return value === 0 ? '0' : value < 10 ? value.toFixed(1) : Math.round(value).toLocaleString();
  const days = Math.round(value);
  return `${days.toLocaleString()} ${days === 1 ? 'day' : 'days'}`;
}

/** A range of two values in one unit: "12–30 days", "8%–25%", "1.2–4.0". */
export function formatPeerRange(low: number, high: number, unit: PeerMeasure['unit']): string {
  if (formatPeerValue(low, unit) === formatPeerValue(high, unit)) return formatPeerValue(low, unit);
  if (unit === 'days') return `${Math.round(low).toLocaleString()}–${formatPeerValue(high, unit)}`;
  return `${formatPeerValue(low, unit)}–${formatPeerValue(high, unit)}`;
}

export interface PeerVerdict {
  text: string;
  /** good / bad only on a measure with a better side; neutral otherwise. */
  tone: 'good' | 'bad' | 'neutral';
}

/**
 * Where the role sits against its peers' middle half: inside it is
 * typical; outside it is beyond three quarters of the peers ("most"). A role
 * still open with no hire has only a floor on its time to fill, so it can
 * read as already slower than most, never as faster. A rate from fewer
 * than MIN_SAMPLE (1 of 1 onsites) keeps its words but not its colour. Null
 * with nothing to compare; "Too few peers" when the peers measured are too
 * few for a range.
 */
export function peerMeasureVerdict(measure: PeerMeasure): PeerVerdict | null {
  const { peerMedian, peerLow, peerHigh, better, unit } = measure;
  const soFar = measure.role.value === null ? measure.roleOpenSoFar : null;
  const value = measure.role.value ?? soFar;
  if (value === null || peerMedian === null) return null;
  if (peerLow === null || peerHigh === null) return { text: 'Too few peers', tone: 'neutral' };
  // Read as shown: a value that rounds to the range's edge is inside the range it sits beside.
  const shown = (other: number) => formatPeerValue(other, unit) === formatPeerValue(value, unit);
  const side = value < peerLow && !shown(peerLow) ? 'lower' : value > peerHigh && !shown(peerHigh) ? 'higher' : null;
  const small = measure.role.sample !== undefined && measure.role.sample < MIN_SAMPLE;
  const tone: PeerVerdict['tone'] = !side || !better || small ? 'neutral' : side === better ? 'good' : 'bad';
  if (soFar !== null) {
    if (side === 'higher') return { text: 'Already slower than most', tone };
    return { text: side === 'lower' ? 'No hire yet' : 'Typical so far', tone: 'neutral' };
  }
  if (!side) return { text: 'Typical', tone };
  const word = unit === 'days' ? (side === 'lower' ? 'Faster' : 'Slower') : side === 'lower' ? 'Lower' : 'Higher';
  return { text: `${word} than most`, tone };
}
