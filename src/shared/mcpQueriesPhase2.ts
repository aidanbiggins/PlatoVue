/**
 * The MCP server's Phase 2 computations (docs/mcp-filters-plan-2026-10-09.md
 * §8): offers, dispositions, source performance and stage conversion over
 * one organization's snapshot, scoped the same way mcpQueries.ts scopes the
 * funnel and the requisition table. Every number comes from the service the
 * dashboard uses for the same figure, so a count here equals the count on
 * screen for the same filters.
 *
 * Pure: no React, no network, no clock of its own. People are ids here; the
 * server overlays names when the organization allows it. Candidate
 * identifiers never leave: no row below carries a candidate id, name, email
 * or ATS id. Offers are plain records of a role and dates; dispositions and
 * sources are aggregates.
 */

import { isWithinInterval } from 'date-fns';
import { CandidateDisposition, CanonicalStage, EventType } from '../productivity-dashboard/types/entities';
import type { Candidate, Event, Requisition } from '../productivity-dashboard/types/entities';
import type { MetricFilters, StageConversion } from '../productivity-dashboard/types/metrics';
import {
  calculateFunnelConversionMetrics,
  calculateSourceEffectiveness,
  candidateMatchesMetricFilters,
  funnelStagesRecorded,
  reqMatchesMetricFilters,
  MIN_SOURCE_RATE_SAMPLE,
} from '../productivity-dashboard/services/metricsEngine';
import { normalizeEventStages, normalizeStage } from '../productivity-dashboard/services/stageNormalization';
import { offerOutcomeOf } from '../productivity-dashboard/services/offerAnalysisService';
import type { OfferPay, PayLookup } from './payRows';
import { calendarDays } from './calendarDays';
import { startDayOf } from '../productivity-dashboard/services/startDay';
import { openReqManagerIds } from '../productivity-dashboard/services/openReqStatusService';
import { PIPELINE_STAGES } from '../productivity-dashboard/services/openReqStageVisibility';
import { collectStagesReached } from '../productivity-dashboard/services/enrichment/stageEntry';
import { getCandidateRecruiterId, getNormalizedSource } from '../productivity-dashboard/services/enrichment/selectors';
import { scopeRows, type QueryRows, type ScopeLike } from './mcpQueries';

// ---------------------------------------------------------------------------
// Shared helpers

function filtersOf(scope: ScopeLike): MetricFilters {
  return { ...scope.filters, useWeighted: false, normalizeByLoad: false };
}

function inRange(date: Date | null | undefined, filter: MetricFilters): boolean {
  if (!date) return false;
  const t = date.getTime();
  if (!Number.isFinite(t)) return false;
  return isWithinInterval(date, { start: filter.dateRange.startDate, end: filter.dateRange.endDate });
}

const dateOnly = (d: Date | null | undefined): string | null => {
  if (!d) return null;
  const t = d.getTime();
  return Number.isFinite(t) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null;
};

function ghJobId(req: Requisition): string | null {
  const raw = req.raw_data && typeof req.raw_data.gh_job_id !== 'undefined' && req.raw_data.gh_job_id !== null ? String(req.raw_data.gh_job_id) : null;
  if (raw) return raw;
  const match = /^gh-job-(\d+)$/.exec(req.req_id);
  return match ? match[1] : null;
}

/** The requisitions the scope allows, and the candidates on them that pass the candidate-level filter. */
function scopedCohort(rows: QueryRows, scope: ScopeLike) {
  const scoped = scopeRows(rows, scope);
  const filter = filtersOf(scope);
  const requisitions = scoped.requisitions.filter(req => reqMatchesMetricFilters(req, filter));
  const reqById = new Map(requisitions.map(req => [req.req_id, req]));
  const candidates = scoped.candidates.filter(c => {
    const req = reqById.get(c.req_id);
    return req !== undefined && candidateMatchesMetricFilters(c, req, filter);
  });
  return { scoped, filter, requisitions, reqById, candidates };
}

const STAGE_LABEL = new Map<string, string>(PIPELINE_STAGES.map(stage => [stage.key, stage.label]));
function stageLabel(stage: CanonicalStage | null): string {
  if (!stage) return 'Unmapped';
  return STAGE_LABEL.get(stage) ?? stage;
}

// ---------------------------------------------------------------------------
// Offers

export type OfferStatus = 'pending' | 'accepted' | 'declined' | 'closed';
export type OfferStatusFilter = OfferStatus | 'all';

export interface OfferRow {
  req_id: string;
  gh_job_id: string | null;
  req_number: string | null;
  title: string;
  hiring_manager_ids: string[];
  /** The credited recruiter (source credit, else the req owner). */
  recruiter_id: string | null;
  department: string | null;
  /** The day the offer went out. */
  offer_date: string;
  status: OfferStatus;
  /** The day the candidate decided, or the application closed; null while pending. */
  decision_date: string | null;
  /** The planned start, a calendar day; null when none is recorded. */
  start_date: string | null;
  /** The Greenhouse rejection-reason picklist name, only when the candidate declined. */
  decline_reason: string | null;
  days_to_decision: number | null;
  /** The offer's pay, present only when the caller may see pay and pay was asked for; null = no pay recorded on the offer. */
  pay?: OfferPay | null;
}

export interface OffersOptions {
  status?: OfferStatusFilter;
  now: Date;
  /** Pay, for a caller who may see it (server/mcpAccess.mjs maySeePay). Left out, rows carry no pay field at all. */
  pay?: PayLookup;
}

/**
 * One row per offer extended inside the range, the Offers page rule. Status
 * and decision date come from offerOutcomeOf, the one definition every Hires
 * and Offers surface reads. No candidate identifier of any kind.
 */
export function offersTable(rows: QueryRows, scope: ScopeLike, options: OffersOptions): OfferRow[] {
  const wanted = options.status ?? 'all';
  const { filter, reqById, candidates } = scopedCohort(rows, scope);
  const out: OfferRow[] = [];
  for (const c of candidates) {
    if (!c.offer_extended_at || !inRange(c.offer_extended_at, filter)) continue;
    const req = reqById.get(c.req_id);
    if (!req) continue;
    const { outcome, resolvedAt } = offerOutcomeOf(c);
    if (wanted !== 'all' && outcome !== wanted) continue;
    const decision = outcome === 'pending' ? null : resolvedAt ?? null;
    out.push({
      req_id: req.req_id,
      gh_job_id: ghJobId(req),
      req_number: req.req_number ?? null,
      title: req.req_title,
      hiring_manager_ids: openReqManagerIds(req).ids,
      recruiter_id: getCandidateRecruiterId(c, req),
      department: req.function ? String(req.function) : null,
      offer_date: dateOnly(c.offer_extended_at) as string,
      status: outcome,
      decision_date: dateOnly(decision),
      start_date: dateOnly(startDayOf(c.planned_start_at)),
      decline_reason: outcome === 'declined' && c.rejection_reason ? String(c.rejection_reason).trim() || null : null,
      days_to_decision: decision ? calendarDays(decision, c.offer_extended_at) : null,
      // Joined by the application's id, which never leaves in a row.
      ...(options.pay ? { pay: options.pay.offers.get(c.candidate_id) ?? null } : {}),
    });
  }
  out.sort((a, b) => b.offer_date.localeCompare(a.offer_date) || a.req_id.localeCompare(b.req_id));
  return out;
}

export const offerDefinitions = {
  window: 'Offers whose extended date falls in the range, as the Offers page counts them. The decision may fall outside the range.',
  accepted: 'The ATS recorded an acceptance, or recorded the person as hired (a hire is a decided offer).',
  declined: 'The candidate said no, or withdrew after the offer went out and the ATS never resolved the offer itself.',
  closed: 'The application closed with the offer still out and no dated decision: the company rejected the person or moved them to another role, or the candidate withdrew with no date after the offer. Not a candidate decision, so it sits in neither half of an accept rate.',
  pending: 'Still awaiting the candidate\'s decision.',
  rescinded: 'Not recorded. Greenhouse offers the company withdrew arrive as deprecated versions and are not synced, so a rescinded offer is not a state here.',
  decline_reason: 'The Greenhouse rejection-reason picklist name attached to the application, shown only when the candidate declined. Never free text.',
  start_date: 'The planned start recorded on acceptance (or the proposed start while the offer is out), as a calendar day.',
  pay: 'Base salary and its currency, sign-on bonus (whether there was one, the amount and its currency) and equity (amount in the unit the ATS holds, and the election label) on the latest offer, as the ATS records them. A null field means not recorded. Present only when you may see pay in PlatoVue; when an admin hid pay for you the field is left out and `pay` says so.',
  people: 'Hiring manager and recruiter are ids (names when the organization turned that on). No candidate identifier appears: offers are records of a role and dates.',
};

// ---------------------------------------------------------------------------
// Dispositions

export type Disposition = 'Rejected' | 'Withdrew' | 'Declined';
export const NO_REASON = 'No reason recorded';

export interface DispositionsResult {
  total: number;
  /** Share of dispositions with no reason recorded, 0–1; null when there are none. */
  no_reason_share: number | null;
  by_disposition: Array<{ disposition: Disposition; count: number }>;
  by_stage: Array<{ disposition: Disposition; stage: string; count: number }>;
  by_source: Array<{ disposition: Disposition; source_category: string; count: number }>;
  by_reason: Array<{ disposition: Disposition; reason: string; count: number }>;
  definitions: typeof dispositionDefinitions;
}

interface DispositionFact {
  disposition: Disposition;
  stage: string;
  source: string;
  reason: string;
}

function exitStageOf(c: Candidate, events: Event[] | undefined, mapping: QueryRows['config']['stageMapping']): string {
  // The terminal event names the stage the candidate was in when the
  // application closed; without one, the stage the ATS kept on the closed
  // application.
  let fromTerminal: CanonicalStage | null = null;
  if (events) {
    for (const e of events) {
      if (e.event_type !== EventType.REJECTION_SENT && e.event_type !== EventType.CANDIDATE_WITHDREW) continue;
      const stage = normalizeStage(e.from_stage, mapping);
      if (stage) fromTerminal = stage;
    }
  }
  return stageLabel(fromTerminal ?? normalizeStage(c.current_stage, mapping));
}

/**
 * Who said no, where, from which source, and why, for closures dated inside
 * the range. Terminology as the product uses it: the company rejects, the
 * candidate withdraws before an offer, the candidate declines an offer.
 */
export function dispositions(rows: QueryRows, scope: ScopeLike, _options: { now: Date }): DispositionsResult {
  const { scoped, filter, candidates } = scopedCohort(rows, scope);
  const mapping = scoped.config.stageMapping;
  const eventsByCandidate = new Map<string, Event[]>();
  for (const e of scoped.events) {
    if (e.event_type !== EventType.REJECTION_SENT && e.event_type !== EventType.CANDIDATE_WITHDREW) continue;
    const list = eventsByCandidate.get(e.candidate_id);
    if (list) list.push(e); else eventsByCandidate.set(e.candidate_id, [e]);
  }

  const facts: DispositionFact[] = [];
  for (const c of candidates) {
    const reason = c.rejection_reason ? String(c.rejection_reason).trim() || NO_REASON : NO_REASON;
    const source = getNormalizedSource(c);
    const offer = offerOutcomeOf(c);
    if (offer.outcome === 'declined') {
      if (inRange(offer.resolvedAt, filter)) facts.push({ disposition: 'Declined', stage: stageLabel(CanonicalStage.OFFER), source, reason });
      continue;
    }
    if (c.disposition === CandidateDisposition.Rejected && inRange(c.rejected_at, filter)) {
      facts.push({ disposition: 'Rejected', stage: exitStageOf(c, eventsByCandidate.get(c.candidate_id), mapping), source, reason });
      continue;
    }
    if (c.disposition === CandidateDisposition.Withdrawn && inRange(c.withdrawn_at, filter)) {
      // A withdrawal after an offer went out is a decline above; this is the
      // pre-offer exit.
      if (c.offer_extended_at && c.withdrawn_at && c.withdrawn_at >= c.offer_extended_at) continue;
      facts.push({ disposition: 'Withdrew', stage: exitStageOf(c, eventsByCandidate.get(c.candidate_id), mapping), source, reason });
    }
  }

  const count = <K extends string>(key: (f: DispositionFact) => K) => {
    const map = new Map<string, { parts: K; count: number }>();
    for (const f of facts) {
      const k = key(f);
      const cur = map.get(k);
      if (cur) cur.count += 1; else map.set(k, { parts: k, count: 1 });
    }
    return map;
  };
  const split = (k: string) => k.split('\u0000');
  const order: Disposition[] = ['Rejected', 'Withdrew', 'Declined'];
  const sortRows = <T extends { disposition: Disposition; count: number }>(list: T[], tie: (a: T, b: T) => number) =>
    list.sort((a, b) => order.indexOf(a.disposition) - order.indexOf(b.disposition) || b.count - a.count || tie(a, b));

  const byDisposition = sortRows([...count(f => f.disposition).values()].map(v => ({ disposition: v.parts as Disposition, count: v.count })), () => 0);
  const byStage = sortRows([...count(f => `${f.disposition}\u0000${f.stage}`).values()].map(v => {
    const [disposition, stage] = split(v.parts);
    return { disposition: disposition as Disposition, stage, count: v.count };
  }), (a, b) => a.stage.localeCompare(b.stage));
  const bySource = sortRows([...count(f => `${f.disposition}\u0000${f.source}`).values()].map(v => {
    const [disposition, source_category] = split(v.parts);
    return { disposition: disposition as Disposition, source_category, count: v.count };
  }), (a, b) => a.source_category.localeCompare(b.source_category));
  const byReason = sortRows([...count(f => `${f.disposition}\u0000${f.reason}`).values()].map(v => {
    const [disposition, reason] = split(v.parts);
    return { disposition: disposition as Disposition, reason, count: v.count };
  }), (a, b) => a.reason.localeCompare(b.reason));

  const total = facts.length;
  const noReason = facts.filter(f => f.reason === NO_REASON).length;
  return {
    total,
    no_reason_share: total > 0 ? noReason / total : null,
    by_disposition: byDisposition,
    by_stage: byStage,
    by_source: bySource,
    by_reason: byReason,
    definitions: dispositionDefinitions,
  };
}

export const dispositionDefinitions = {
  Rejected: 'The company said no. Dated by the rejection date.',
  Withdrew: 'The candidate left before an offer. Dated by the withdrawal date. A withdrawal after an offer went out counts as a declined offer instead.',
  Declined: 'The candidate turned down an offer (offerOutcomeOf: a recorded decline, or a withdrawal dated on or after the offer). Dated by the decision.',
  stage: 'The stage the candidate was in when the application closed: the stage named on the rejection or withdrawal event, else the stage the ATS kept on the closed application. Declines are counted at Offer.',
  reason: 'The Greenhouse rejection-reason picklist name on the application; "No reason recorded" when empty. Reasons are categories, never free text.',
  no_reason_share: 'The share of these dispositions with no reason recorded.',
  window: 'Closures dated inside the range. Applications still open are not dispositions.',
};

// ---------------------------------------------------------------------------
// Source performance

export type SourceGroupBy = 'category' | 'source' | 'req';

export interface SourceConversion {
  to_screen: number | null;
  screen_to_hm: number | null;
  hm_to_onsite: number | null;
  onsite_to_offer: number | null;
  offer_to_hire: number | null;
}

export interface SourceGroupRow {
  key: string;
  label: string;
  /** Present when grouping by raw source: the normalized category, so agencies are marked. */
  category?: string;
  /** True when the category is Agency and the label is the agency's name. */
  is_agency?: boolean;
  /** Present when grouping by requisition. */
  req_id?: string;
  req_number?: string | null;
  gh_job_id?: string | null;
  candidates: number;
  screens: number;
  hm_screens: number;
  onsites: number;
  offers: number;
  hires: number;
  conversion: SourceConversion;
}

export interface SourcePerformanceResult {
  group_by: SourceGroupBy;
  groups: SourceGroupRow[];
  totals: { candidates: number; hires: number };
  definitions: typeof sourceDefinitions;
}

const FUNNEL_INDEX: Record<string, number> = { Screen: 0, 'HM Screen': 1, Onsite: 2, Offer: 3, Hired: 4 };

function rate(numerator: number, denominator: number): number | null {
  if (denominator < MIN_SOURCE_RATE_SAMPLE) return null;
  return numerator / denominator;
}

function conversionOf(candidates: number, reached: number[]): SourceConversion {
  const [screens, hm, onsites, offers, hires] = reached;
  return {
    to_screen: rate(screens, candidates),
    screen_to_hm: rate(hm, screens),
    hm_to_onsite: rate(onsites, hm),
    onsite_to_offer: rate(offers, onsites),
    offer_to_hire: rate(hires, offers),
  };
}

/**
 * The per-source funnel the Source Mix page computes
 * (calculateSourceEffectiveness: cohort = pipeline-entry date in range,
 * reached = the furthest stage from events and offer / hire fields), grouped
 * by normalized category, by the raw source (agency names), or by
 * requisition with the same reached rule. Rates are null below
 * MIN_SOURCE_RATE_SAMPLE in the denominator, the page's own threshold.
 */
export function sourcePerformance(rows: QueryRows, scope: ScopeLike, options: { groupBy?: SourceGroupBy; now: Date }): SourcePerformanceResult {
  const groupBy = options.groupBy ?? 'category';
  const scoped = scopeRows(rows, scope);
  const filter = filtersOf(scope);
  const events = normalizeEventStages(scoped.events, scoped.config.stageMapping);

  if (groupBy !== 'req') {
    const metrics = calculateSourceEffectiveness(scoped.candidates, scoped.requisitions, events, filter, groupBy);
    const categoryByRaw = new Map<string, string>();
    if (groupBy === 'source') {
      for (const c of scoped.candidates) {
        const raw = (c.raw_source ?? (typeof c.source === 'string' ? c.source : '')).trim() || 'Unknown';
        if (!categoryByRaw.has(raw)) categoryByRaw.set(raw, getNormalizedSource(c));
      }
    }
    const groups: SourceGroupRow[] = metrics.bySource.map(s => {
      const reached = [0, 0, 0, 0, 0];
      for (const stage of s.funnel) {
        const index = FUNNEL_INDEX[stage.stage];
        if (index !== undefined) reached[index] = stage.entered;
      }
      const row: SourceGroupRow = {
        key: s.source,
        label: s.source,
        candidates: s.totalCandidates,
        screens: reached[0],
        hm_screens: reached[1],
        onsites: reached[2],
        offers: s.offers,
        hires: s.hires,
        conversion: conversionOf(s.totalCandidates, [reached[0], reached[1], reached[2], s.offers, s.hires]),
      };
      if (groupBy === 'source') {
        const category = categoryByRaw.get(s.source) ?? 'Unknown';
        row.category = category;
        row.is_agency = category === 'Agency';
      }
      return row;
    });
    groups.sort((a, b) => b.candidates - a.candidates || a.label.localeCompare(b.label));
    return { group_by: groupBy, groups, totals: { candidates: metrics.totalCandidates, hires: metrics.totalHires }, definitions: sourceDefinitions };
  }

  // Per requisition: the same cohort rule, reached rule and counts, one row per role.
  const { requisitions, candidates } = scopedCohort(rows, scope);
  const perReq = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const list = perReq.get(c.req_id);
    if (list) list.push(c); else perReq.set(c.req_id, [c]);
  }
  const groups: SourceGroupRow[] = [];
  let totalCandidates = 0;
  let totalHires = 0;
  for (const req of requisitions) {
    const list = perReq.get(req.req_id) ?? [];
    // One organization-wide call per role would re-scan every event; the
    // service's own cohort and reached rules are applied through it on the
    // role's rows only.
    const metrics = calculateSourceEffectiveness(list, [req], events.filter(e => e.req_id === req.req_id), filter, 'category');
    const reached = [0, 0, 0, 0, 0];
    let offers = 0;
    for (const s of metrics.bySource) {
      offers += s.offers;
      for (const stage of s.funnel) {
        const index = FUNNEL_INDEX[stage.stage];
        if (index !== undefined) reached[index] += stage.entered;
      }
    }
    if (metrics.totalCandidates === 0) continue;
    totalCandidates += metrics.totalCandidates;
    totalHires += metrics.totalHires;
    groups.push({
      key: req.req_id,
      label: req.req_title,
      req_id: req.req_id,
      req_number: req.req_number ?? null,
      gh_job_id: ghJobId(req),
      candidates: metrics.totalCandidates,
      screens: reached[0],
      hm_screens: reached[1],
      onsites: reached[2],
      offers,
      hires: metrics.totalHires,
      conversion: conversionOf(metrics.totalCandidates, [reached[0], reached[1], reached[2], offers, metrics.totalHires]),
    });
  }
  groups.sort((a, b) => b.candidates - a.candidates || a.label.localeCompare(b.label));
  return { group_by: 'req', groups, totals: { candidates: totalCandidates, hires: totalHires }, definitions: sourceDefinitions };
}

export const sourceDefinitions = {
  cohort: 'Candidates whose earliest known date (applied, first contacted, or an earlier stage timestamp) falls in the range, as the Source Mix page counts them. Their later screens, offers and hires count whenever they happened.',
  reached: 'A candidate reached a stage when any event carried that stage as its destination, or the offer or hire fields say so; the counts are "reached this stage or a later one". FINAL is not a step.',
  hires: 'Recruited hires only. Acquisitions and internal transfers are not credited to a source.',
  conversion: `Reached the next step over reached this step. A rate is null when the denominator has fewer than ${MIN_SOURCE_RATE_SAMPLE} candidates, the page's own threshold, so small samples are not read as findings.`,
  category: 'The normalized source category (Sourced, Applied (Job Board), Applied (Career Site), Referral, Internal, Agency, University, Unknown).',
  source: 'The ATS\'s own source name. For the Agency category this is the agency\'s name.',
  req: 'One row per requisition in scope, same rules.',
};

// ---------------------------------------------------------------------------
// Conversion by stage

export interface ConversionStep {
  from: string;
  to: string;
  entered: number;
  converted: number;
  rate: number | null;
  /** False when nothing in the data ever records the destination stage, so a pass cannot be seen (the rate is unknown, not 0%). */
  destination_recorded: boolean | null;
}

export interface ConversionResult {
  steps: ConversionStep[];
  onsite_to_hire: { entered: number; converted: number; rate: number | null };
  /** Always null: the Greenhouse sync records no interview location or attendance. */
  in_person: null;
  definitions: typeof conversionDefinitions;
}

function step(from: string, to: string, s: StageConversion): ConversionStep {
  return {
    from,
    to,
    entered: s.entered,
    converted: s.converted,
    rate: s.rate,
    destination_recorded: s.destinationRecorded ?? null,
  };
}

/**
 * Stage-to-stage pass-through for the filtered set
 * (calculateFunnelConversionMetrics: cohort = first entry into the from-stage
 * in range; a pass is reaching the next stage at any time), plus
 * onsite-to-hire over the same cohort rule.
 */
export function conversion(rows: QueryRows, scope: ScopeLike, _options: { now: Date }): ConversionResult {
  const scoped = scopeRows(rows, scope);
  const filter = filtersOf(scope);
  const mapping = scoped.config.stageMapping;
  const events = normalizeEventStages(scoped.events, mapping);
  const context = {
    candidates: scoped.candidates,
    stageMapping: mapping,
    recordedStages: funnelStagesRecorded(scoped.candidates, scoped.events, mapping),
  };
  const funnel = calculateFunnelConversionMetrics(events, scoped.requisitions, null, filter, context);

  // Onsite → hire: the same cohort (first ONSITE entry in range, on an
  // allowed requisition) and the same reached rule (stageEntry.ts).
  const allowed = new Set(scoped.requisitions.filter(req => reqMatchesMetricFilters(req, filter)).map(req => req.req_id));
  const firstOnsite = new Map<string, Date>();
  for (const e of events) {
    if (!allowed.has(e.req_id) || e.canonicalToStage !== CanonicalStage.ONSITE || !e.candidate_id) continue;
    if (!inRange(e.event_at, filter)) continue;
    const prev = firstOnsite.get(e.candidate_id);
    if (!prev || e.event_at < prev) firstOnsite.set(e.candidate_id, e.event_at);
  }
  const reached = collectStagesReached(scoped.candidates.filter(c => allowed.has(c.req_id)), scoped.events.filter(e => allowed.has(e.req_id)), mapping);
  const byId = new Map(scoped.candidates.map(c => [c.candidate_id, c]));
  let converted = 0;
  for (const id of firstOnsite.keys()) {
    const c = byId.get(id);
    if (reached.get(id)?.has(CanonicalStage.HIRED) || !!c?.offer_accepted_at) converted += 1;
  }
  const hiredRecorded = context.recordedStages.has(CanonicalStage.HIRED);

  return {
    steps: [
      step('Recruiter screen', 'HM screen', funnel.screenToHmScreen),
      step('HM screen', 'Onsite', funnel.hmScreenToOnsite),
      step('Onsite', 'Offer', funnel.onsiteToOffer),
      step('Offer', 'Hired', funnel.offerToHired),
    ],
    onsite_to_hire: {
      entered: firstOnsite.size,
      converted,
      rate: firstOnsite.size > 0 && hiredRecorded ? converted / firstOnsite.size : null,
    },
    in_person: null,
    definitions: conversionDefinitions,
  };
}

export const conversionDefinitions = {
  cohort: 'Candidates whose first entry into the from-stage falls in the range, on requisitions the filters allow.',
  pass: 'Reaching the next stage at any time: an event into it, the candidate\'s current stage, an offer or hire date, or an accepted offer for Hired. A next stage with no record for the candidate is not a pass.',
  rate: 'Converted over entered. Null when nobody entered, or when nothing in the data ever records the destination stage (then a pass cannot be seen, and the rate is unknown rather than 0%).',
  onsite_to_hire: 'Candidates whose first onsite entry falls in the range who later reached Hired (or accepted an offer). ONSITE only; FINAL is a separate stage.',
  in_person: 'Greenhouse does not record interview location or attendance in the data PlatoVue syncs, so in-person onsites cannot be separated. Always null.',
};
