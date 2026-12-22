// Ask Fact Pack Service
// Builds the deterministic Fact Pack for Ask PlatoVue from dashboard state

import {
  AskFactPack,
  ExplainSummary,
  ExplainDriver,
  ActionSummary,
  RiskSummary,
  RiskType,
  FunnelStage,
  SourceSummary,
  GlossaryEntry,
  AnonymizationMaps,
  RecruiterPerformanceSummary,
  HiringManagerOwnershipSummary,
  HMOwnershipEntry,
  BottleneckFactPack,
  BlueprintPackSection,
} from '../types/askTypes';
import {
  resolveSlaPolicies,
  type SlaPolicy,
} from '../types/slaTypes';
import { DataSnapshot, SnapshotEvent } from '../types/snapshotTypes';
import { measureBottleneckDwell } from './bottleneckDwell';
import { reqOpenDuringWindow } from './slaAttributionService';
import {
  DashboardState,
  Requisition,
  Candidate,
  Event,
  User,
  CandidateDisposition,
  CanonicalStage,
  HiringManagerFriction,
  MetricFilters,
} from '../types';
import { DEFAULT_CONFIG, StageMappingConfig } from '../types/config';
import type { OutcomeIds } from '../types/metrics';
import { DEFAULT_HYGIENE_SETTINGS, ReqHealthStatus } from '../types/dataHygieneTypes';
import { ActionItem } from '../types/actionTypes';
import { Explanation, ExplainProviderId } from '../types/explainTypes';
import { PreMortemResult } from '../types/preMortemTypes';
import { format } from 'date-fns';
import { calendarDays } from '../../shared/calendarDays';
import {
  getCandidateRecruiterId,
  getNormalizedSource,
  isEffectiveHire,
  isRecruitedHire,
  isOpenReq,
  makeActionableHMFilter,
  makeActionableRecruiterFilter,
  makeRecruiterRowFilter,
} from './enrichment/selectors';
import {
  groupStageEntries,
  stageDurationsFromEntries,
} from './enrichment/stageEntry';
import { summariseFillClock, timeToFillDays, timeToHireDays } from './fillClock';
import { normalizeStage } from './stageNormalization';
import {
  candidateMatchesMetricFilters,
  reqMatchesMetricFilters,
} from './metricsEngine';
import { offerOutcomeOf } from './offerAnalysisService';
import { assessAllReqHealth } from './reqHealthService';
import { reqDisplayId } from './reqDisplay';
import { buildOutreachPackSection } from './askOutreachPack';
import type { OutreachSummary } from '../types/outreach';

// ─────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────

const MAX_TOP_ACTIONS = 5;
const MAX_TOP_RISKS = 10;
const MAX_TOP_SOURCES = 5;
const MAX_DRIVERS = 3;

// ─────────────────────────────────────────────────────────────
// Glossary - Static definitions
// ─────────────────────────────────────────────────────────────

const GLOSSARY: GlossaryEntry[] = [
  {
    term: 'TTF',
    definition: 'Time to Fill - days from req open to candidate hired',
    formula: 'hired_at - opened_at',
    example: 'A TTF of 45 days means it takes 45 days on average to fill a role',
  },
  {
    term: 'TTO',
    definition: 'Time to Offer - days from application to offer extended',
    formula: 'offer_extended_at - applied_at',
    example: null,
  },
  {
    term: 'Stalled Req',
    definition: 'Requisition with no candidate activity for 14-30 days',
    formula: 'days_since_last_activity >= 14 AND < 30',
    example: null,
  },
  {
    term: 'Zombie Req',
    definition: 'Requisition with no candidate activity for 30+ days',
    formula: 'days_since_last_activity >= 30',
    example: null,
  },
  {
    term: 'HM Latency',
    definition: 'Average days for hiring manager to provide feedback',
    formula: 'avg(feedback_received_at - feedback_requested_at)',
    example: null,
  },
  {
    term: 'Accept Rate',
    definition: 'Percentage of offers that are accepted',
    formula: 'offers_accepted / offers_extended',
    example: 'An 85% accept rate means 85 of 100 offers were accepted',
  },
  {
    term: 'Source Conversion',
    definition: 'Share of a source\'s candidates who were hired, among the candidates who entered the pipeline inside the pack\'s date range (meta.data_window)',
    formula: 'hired / candidates entered in range; entry = earliest of applied, first contact, stage and interview dates',
    example: null,
  },
  {
    term: 'Pipeline Gap',
    definition: 'Difference between open reqs and expected hires',
    formula: 'open_reqs - probability_weighted_pipeline',
    example: 'A gap of 5 means you may fall 5 hires short of goal',
  },
];

// ─────────────────────────────────────────────────────────────
// Anonymization
// ─────────────────────────────────────────────────────────────

/**
 * Build maps for anonymizing recruiter and HM names
 */
export function buildAnonymizationMaps(
  users: User[],
  requisitions: Requisition[]
): AnonymizationMaps {
  const recruiters = new Map<string, string>();
  const hms = new Map<string, string>();
  const reverse = new Map<string, string>();

  // Sort for deterministic ordering
  const sortedUsers = [...users].sort((a, b) => a.user_id.localeCompare(b.user_id));

  let recruiterCounter = 1;
  let hmCounter = 1;

  sortedUsers.forEach((u) => {
    const anonRecruiter = `Recruiter ${recruiterCounter++}`;
    recruiters.set(u.user_id, anonRecruiter);
    reverse.set(anonRecruiter, u.user_id);
  });

  // Get unique HMs from requisitions
  const hmIds = new Set<string>();
  requisitions.forEach(r => {
    if (r.hiring_manager_id) {
      hmIds.add(r.hiring_manager_id);
    }
  });

  const sortedHmIds = [...hmIds].sort();
  sortedHmIds.forEach(hmId => {
    const anonHm = `Manager ${hmCounter++}`;
    hms.set(hmId, anonHm);
    reverse.set(anonHm, hmId);
  });

  return { recruiters, hms, reverse };
}

/**
 * A person's name attached to a req title: "Engineer (Backfill - Jane Doe)",
 * "Backfill for Jane Doe", "Replacement: Jane Doe". The marker word is what
 * identifies the trailing words as a person rather than a team or a location,
 * so "Engineer - Platform Team" is left alone.
 *
 * The name half is CASE SENSITIVE on purpose. With the /i flag `[A-Z][a-z]+`
 * matched lowercase words too, so "Engineer for cloud infrastructure" was
 * redacted down to "Engineer for" - a real job title lost to a rule that
 * exists to remove people's names. The marker half stays case-insensitive by
 * spelling out its casings.
 */
const PERSON_MARKER_WORDS = [
  'backfill', 'backfilling', 'replacement', 'replacing', 'covering', 'cover', 'rehire', 'for',
];
const PERSON_MARKER_ALTERNATION = PERSON_MARKER_WORDS
  .map(w => `${w}|${w[0].toUpperCase()}${w.slice(1)}|${w.toUpperCase()}`)
  .join('|');
/** A capitalised multi-word name: "Jane Doe", "Mary Anne Smith". */
const CAPITALISED_NAME = '[A-Z][a-z]+(?:\\s+[A-Z][a-z]+)+';
const MARKER_SEPARATOR = '[\\s:;,.–—-]*';
// Markers chain: "Backfill for Jane Doe" is one marker phrase, and only the
// first word of it survives the redaction.
const PERSON_AFTER_MARKER = new RegExp(
  `\\b(${PERSON_MARKER_ALTERNATION})\\b` +
  `(?:${MARKER_SEPARATOR}(?:${PERSON_MARKER_ALTERNATION})\\b)*` +
  `${MARKER_SEPARATOR}(${CAPITALISED_NAME})`,
  'g'
);

/** A parenthetical holding nothing but a two-word capitalised name: "(Jane Doe)". */
const PARENTHESISED_NAME = /\(\s*[A-Z][a-z]+\s+[A-Z][a-z]+\s*\)/g;

/** True when a string still carries a person's name after redaction. */
export function containsLikelyPersonName(text: string): boolean {
  if (!text) return false;
  PERSON_AFTER_MARKER.lastIndex = 0;
  return PERSON_AFTER_MARKER.test(text);
}

/**
 * Redact PII from req title
 */
export function redactReqTitle(title: string): string {
  if (!title) return '';

  return title
    // Remove possessive patterns: "John's", "Sarah's"
    .replace(/\b[A-Z][a-z]+['']s\b/g, '')
    // Drop the person named after a backfill / replacement / "for" marker,
    // keeping the marker itself: "(Backfill - Jane Doe)" -> "(Backfill)".
    // Runs before the single-name "for" rule below, which would otherwise
    // strip only the first name and leave the surname behind.
    .replace(PERSON_AFTER_MARKER, (_m, marker: string) => marker)
    // Remove "for [Name]" patterns (PII first: a generic word after "for" may
    // be lost). Case sensitive on the name: "for cloud" is a job title, not a
    // person.
    .replace(/\b[Ff]or\s+[A-Z][a-z]+\b/g, '')
    // A parenthetical that is only a two-word name: "Engineer (Jane Doe)"
    .replace(PARENTHESISED_NAME, '')
    // Remove team names that look like "[Name]'s Team"
    .replace(/\b[A-Z][a-z]+['']s\s+[Tt]eam\b/g, 'Team')
    // Drop parentheses left empty by the redactions above
    .replace(/\(\s*[:;,.–—-]*\s*\)/g, '')
    // Clean up multiple spaces
    .replace(/\s{2,}/g, ' ')
    // Remove leading/trailing spaces and dashes
    .replace(/^\s*[-–—]\s*|\s*[-–—]\s*$/g, '')
    .trim();
}

/**
 * Anonymize owner label based on owner type
 */
export function anonymizeOwnerLabel(
  ownerType: 'RECRUITER' | 'HIRING_MANAGER' | 'TA_OPS',
  ownerId: string,
  maps: AnonymizationMaps
): string {
  if (ownerType === 'RECRUITER') {
    return maps.recruiters.get(ownerId) || 'Recruiter';
  }
  if (ownerType === 'HIRING_MANAGER') {
    return maps.hms.get(ownerId) || 'Manager';
  }
  return 'TA Ops';
}

// ─────────────────────────────────────────────────────────────
// KPI Helpers
// ─────────────────────────────────────────────────────────────

function calculateKPIStatus(value: number | null, threshold: { green: number; yellow: number; red: number }, higherIsBetter: boolean): 'green' | 'yellow' | 'red' {
  if (value === null) return 'yellow';

  if (higherIsBetter) {
    if (value >= threshold.green) return 'green';
    if (value >= threshold.yellow) return 'yellow';
    return 'red';
  } else {
    if (value <= threshold.green) return 'green';
    if (value <= threshold.yellow) return 'yellow';
    return 'red';
  }
}

/** Inclusive window test - the same interval rule metricsEngine applies. */
function isInWindow(date: Date | null | undefined, filter: MetricFilters): boolean {
  if (!date) return false;
  return date >= filter.dateRange.startDate && date <= filter.dateRange.endDate;
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Median time to fill over the SAME cohort and the SAME clock the dashboard
 * uses (metricsEngine.calculateOutcomeMetrics): effective hires whose hire
 * date falls in the window, measured by services/fillClock from the opening
 * the hire filled — not from the job-level open date, which ratchets forward
 * as a job's opening set changes. Ask quoted 40 days where the Command
 * Center quoted 49 for one org over one window precisely because it measured
 * from that job date and kept every hire the date happened to precede.
 *
 * A hire the ATS gives no usable start for is NOT measured and NOT counted
 * as a fast fill: it lands in notMeasurable, and the pack reports the count.
 *
 * Time to hire (application → hire) is computed over the same hires. It is
 * always computable from the candidate alone, so it survives every
 * requisition-date fault above — and it is a different metric, never a
 * stand-in for time to fill.
 */
function calculateMedianTTF(
  relevantCandidates: Candidate[],
  reqById: Map<string, Requisition>,
  filter: MetricFilters
): {
  value: number | null;
  n: number;
  notMeasurable: number;
  startedAfterApplied: number;
  timeToHire: { value: number | null; unit: 'days'; n: number };
  /** The ids the numbers above were counted from (evidence ledger only; never in the pack). */
  ids: { hireIds: string[]; measuredIds: string[]; notMeasurableIds: string[]; timeToHireIds: string[] };
} {
  const hires = relevantCandidates
    .filter(c => isEffectiveHire(c) && c.hired_at && isInWindow(c.hired_at, filter))
    .map(c => ({ candidate: c, req: reqById.get(c.req_id) }));

  const fill = summariseFillClock(hires);
  const median = medianOf(fill.days);

  const tthIds: string[] = [];
  const tthValues = hires
    .map(h => ({ id: h.candidate.candidate_id, days: timeToHireDays(h.candidate) }))
    .filter((v): v is { id: string; days: number } => v.days !== null)
    .map(v => { tthIds.push(v.id); return v.days; });
  const tthMedian = medianOf(tthValues);

  return {
    value: median === null ? null : Math.round(median),
    n: fill.measured,
    notMeasurable: fill.notMeasurable,
    startedAfterApplied: fill.startedAfterApplied,
    timeToHire: {
      value: tthMedian === null ? null : Math.round(tthMedian),
      unit: 'days',
      n: tthValues.length,
    },
    ids: {
      hireIds: hires.map(h => h.candidate.candidate_id),
      measuredIds: fill.measuredIds,
      notMeasurableIds: fill.notMeasurableIds,
      timeToHireIds: tthIds,
    },
  };
}

/** Offers EXTENDED in the window. A current_stage snapshot is not an offer count. */
function countOffersExtended(relevantCandidates: Candidate[], filter: MetricFilters): number {
  return relevantCandidates.filter(c => isInWindow(c.offer_extended_at, filter)).length;
}

/**
 * Offer accept rate = accepted / (accepted + declined) among offers EXTENDED
 * in the window. Pending offers are not decisions, so they are excluded from
 * the rate and reported alongside it. offerOutcomeOf is the app-wide
 * definition of what happened to an offer, shared with metricsEngine and the
 * offers tab, so Ask and the dashboard cannot disagree.
 */
function calculateAcceptRate(
  relevantCandidates: Candidate[],
  filter: MetricFilters
): { value: number | null; n: number; accepted: number; declined: number; pending: number; ids: { offerIds: string[]; acceptedIds: string[]; declinedIds: string[] } } {
  let accepted = 0;
  let declined = 0;
  let pending = 0;
  const ids = { offerIds: [] as string[], acceptedIds: [] as string[], declinedIds: [] as string[] };

  for (const c of relevantCandidates) {
    if (!isInWindow(c.offer_extended_at, filter)) continue;
    ids.offerIds.push(c.candidate_id);
    const { outcome } = offerOutcomeOf(c);
    if (outcome === 'accepted') { accepted++; ids.acceptedIds.push(c.candidate_id); }
    else if (outcome === 'declined') { declined++; ids.declinedIds.push(c.candidate_id); }
    else pending++;
  }

  const resolved = accepted + declined;
  return {
    value: resolved === 0 ? null : Math.round((accepted / resolved) * 100),
    n: resolved,
    accepted,
    declined,
    pending,
    ids,
  };
}

/**
 * The window the pack is computed over. When the caller supplies the
 * dashboard's date filter we use it verbatim so Ask answers about exactly
 * what the dashboard shows. With no filter we fall back to the span the data
 * itself covers - and meta.data_window reports whichever one was applied, so
 * the window is never described as something it is not.
 */
function deriveDataSpan(
  requisitions: Requisition[],
  candidates: Candidate[],
  now: Date
): { startDate: Date; endDate: Date } {
  let min = Number.POSITIVE_INFINITY;
  let max = now.getTime();
  const seen = (d: Date | null | undefined) => {
    if (!d) return;
    const t = d.getTime();
    if (!Number.isFinite(t)) return;
    if (t < min) min = t;
    if (t > max) max = t;
  };
  for (const r of requisitions) seen(r.opened_at);
  for (const c of candidates) {
    seen(c.applied_at);
    seen(c.hired_at);
    seen(c.offer_extended_at);
  }
  return {
    startDate: Number.isFinite(min) ? new Date(min) : now,
    endDate: new Date(max),
  };
}

/** Dashboard filter input -> the MetricFilters the metrics engine understands. */
function resolveMetricFilters(
  input: Partial<MetricFilters> | undefined,
  requisitions: Requisition[],
  candidates: Candidate[],
  now: Date
): MetricFilters {
  return {
    ...input,
    dateRange: input?.dateRange ?? deriveDataSpan(requisitions, candidates, now),
    useWeighted: input?.useWeighted ?? false,
    normalizeByLoad: input?.normalizeByLoad ?? false,
  };
}

/**
 * Every section of the pack computes over the same filtered cohort: reqs that
 * pass the dashboard filters, candidates attributed to a matching req (and to
 * the filtered recruiters by credited recruiter), and the events belonging to
 * them inside the window.
 */
interface FactPackCohort {
  filters: MetricFilters;
  requisitions: Requisition[];
  /**
   * Every req in the dataset, unfiltered. Only for deciding WHO is recruiting
   * staff (makeRecruiterRowFilter) — owning a req makes someone a recruiter
   * whether or not that req is in the current window. Never a metric cohort.
   */
  allRequisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  /** Reqs in the cohort by OWNER - what "this recruiter's reqs" means. */
  reqById: Map<string, Requisition>;
  /**
   * Reqs that pass every filter EXCEPT the recruiter one - the reqs the
   * cohort's candidates can live on. Use this to look up a candidate's req.
   */
  candidateReqById: Map<string, Requisition>;
}

function resolveCohort(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  filters: MetricFilters
): FactPackCohort {
  const filteredReqs = requisitions.filter(r => reqMatchesMetricFilters(r, filters));
  const reqById = new Map(filteredReqs.map(r => [r.req_id, r]));

  // The recruiter filter is applied ONCE per entity, by the rule that entity
  // is credited under: reqs by owner, candidates by credited recruiter
  // (getCandidateRecruiterId, inside candidateMatchesMetricFilters). Gating
  // candidates on the owner-filtered req map as well dropped every hire a
  // recruiter is credited on but does not own the req for - the same
  // double-filter metricsEngine.calculateOutcomeMetrics strips for TTF.
  const candidateReqById = new Map(
    requisitions
      .filter(r => reqMatchesMetricFilters(r, { ...filters, recruiterIds: undefined }))
      .map(r => [r.req_id, r])
  );

  const filteredCandidates = candidates.filter(c =>
    candidateReqById.has(c.req_id) &&
    candidateMatchesMetricFilters(c, candidateReqById.get(c.req_id), filters)
  );
  const candidateIds = new Set(filteredCandidates.map(c => c.candidate_id));

  // Candidate events follow the candidate cohort; req-level events (no
  // candidate) follow the req cohort.
  const filteredEvents = (events || []).filter((e: Event) =>
    isInWindow(e.event_at, filters) &&
    (e.candidate_id ? candidateIds.has(e.candidate_id) : reqById.has(e.req_id))
  );

  return {
    filters,
    requisitions: filteredReqs,
    allRequisitions: requisitions,
    candidates: filteredCandidates,
    events: filteredEvents,
    reqById,
    candidateReqById,
  };
}

/**
 * Req health from the one service that defines it (reqHealthService), so a
 * zombie means the same thing in Ask, on the Command Center and on Data
 * Diagnostics. Previously the KPI and the risk list used two different
 * hand-rolled definitions and disagreed with each other.
 */
function computeReqHealth(cohort: FactPackCohort, now: Date) {
  const assessments = assessAllReqHealth(
    cohort.requisitions,
    cohort.candidates,
    cohort.events,
    DEFAULT_HYGIENE_SETTINGS,
    now
  );
  const zombies = assessments.filter(a => a.status === ReqHealthStatus.ZOMBIE);
  const stalled = assessments.filter(a => a.status === ReqHealthStatus.STALLED);
  const atRisk = assessments.filter(a => a.status === ReqHealthStatus.AT_RISK);
  return { assessments, zombies, stalled, atRisk };
}

/** Zombie reqs as risk rows. The caller counts the full set and slices only the list. */
function buildZombieRisks(
  zombies: Array<{ reqId: string; daysOpen: number | null; daysSinceLastActivity: number | null }>,
  cohort: FactPackCohort,
  anonMaps: AnonymizationMaps
): RiskSummary[] {
  const candidateCounts = new Map<string, number>();
  for (const c of cohort.candidates) {
    candidateCounts.set(c.req_id, (candidateCounts.get(c.req_id) || 0) + 1);
  }

  return zombies
    .map(z => {
      const req = cohort.reqById.get(z.reqId);
      const recruiterId = req?.recruiter_id || '';
      return {
        risk_id: `zombie-${z.reqId}`,
        req_id: z.reqId,
        req_title: redactReqTitle(req?.req_title || 'Untitled'),
        risk_type: 'zombie' as RiskType,
        failure_mode: z.daysSinceLastActivity !== null
          ? `No activity for ${z.daysSinceLastActivity} days`
          : 'No candidate activity recorded',
        days_open: z.daysOpen,
        candidate_count: candidateCounts.get(z.reqId) || 0,
        owner_label: recruiterId ? (anonMaps.recruiters.get(recruiterId) || 'Recruiter') : 'Unassigned',
        top_driver: 'Stale pipeline',
      };
    })
    .sort((a, b) => (b.days_open ?? -1) - (a.days_open ?? -1));
}

// ─────────────────────────────────────────────────────────────
// Main Builder
// ─────────────────────────────────────────────────────────────

export interface FactPackBuilderContext {
  state: DashboardState;
  actions: ActionItem[];
  explanations: Map<ExplainProviderId, Explanation>;
  preMortemResults: PreMortemResult[];
  aiEnabled: boolean;
  orgId?: string;
  orgName?: string;
  // Optional snapshot data for SLA/bottleneck analysis
  snapshots?: DataSnapshot[];
  snapshotEvents?: SnapshotEvent[];
}

/**
 * Build the complete Fact Pack from dashboard state and computed data
 */
export function buildFactPack(context: FactPackBuilderContext): AskFactPack {
  const {
    state,
    actions,
    explanations,
    preMortemResults,
    aiEnabled,
    orgId = 'unknown',
    orgName = 'Organization',
    snapshots = [],
    snapshotEvents = [],
  } = context;

  const { requisitions, candidates, events, users } = state.dataStore;
  const now = new Date();

  // Build anonymization maps
  const anonMaps = buildAnonymizationMaps(users, requisitions);

  // Every section computes over the same filtered cohort and the same window.
  const metricFilters = resolveMetricFilters(state.filters, requisitions, candidates, now);
  const cohort = resolveCohort(requisitions, candidates, events, metricFilters);
  const startDate = metricFilters.dateRange.startDate;
  const endDate = metricFilters.dateRange.endDate;
  const days = Math.max(calendarDays(endDate, startDate), 1);

  // Calculate KPIs over that cohort
  const ttfResult = calculateMedianTTF(cohort.candidates, cohort.candidateReqById, metricFilters);
  const acceptResult = calculateAcceptRate(cohort.candidates, metricFilters);
  const offerCount = countOffersExtended(cohort.candidates, metricFilters);
  const hireCount = cohort.candidates.filter(c => isEffectiveHire(c) && isInWindow(c.hired_at, metricFilters)).length;
  const health = computeReqHealth(cohort, now);
  const stalledCount = health.stalled.length;
  const zombieCount = health.zombies.length;

  // Get HM latency from explanations
  const hmLatencyExplain = explanations.get('hm_latency');
  const hmLatencyValue = typeof hmLatencyExplain?.value === 'number' ? hmLatencyExplain.value : null;

  // Build Control Tower KPIs
  const kpis: AskFactPack['control_tower']['kpis'] = {
    median_ttf: {
      value: ttfResult.value,
      unit: 'days',
      threshold: { green: 45, yellow: 60, red: 90 },
      status: calculateKPIStatus(ttfResult.value, { green: 45, yellow: 60, red: 90 }, false),
      n: ttfResult.n,
      trend: null,
      not_measurable: ttfResult.notMeasurable,
      started_after_applied: ttfResult.startedAfterApplied,
    },
    offer_count: {
      value: offerCount,
      unit: 'count',
      threshold: { green: 10, yellow: 5, red: 0 },
      status: calculateKPIStatus(offerCount, { green: 10, yellow: 5, red: 0 }, true),
      n: offerCount,
      trend: null,
    },
    accept_rate: {
      value: acceptResult.value,
      unit: '%',
      threshold: { green: 80, yellow: 60, red: 40 },
      status: calculateKPIStatus(acceptResult.value, { green: 80, yellow: 60, red: 40 }, true),
      n: acceptResult.n,
      trend: null,
      pending: acceptResult.pending,
    },
    stalled_reqs: {
      value: stalledCount,
      unit: 'count',
      threshold: { green: 0, yellow: 5, red: 10 },
      status: calculateKPIStatus(stalledCount, { green: 0, yellow: 5, red: 10 }, false),
      n: cohort.requisitions.filter(isOpenReq).length,
      trend: null,
    },
    hm_latency: {
      value: hmLatencyValue,
      unit: 'days',
      threshold: { green: 2, yellow: 3, red: 5 },
      status: calculateKPIStatus(hmLatencyValue, { green: 2, yellow: 3, red: 5 }, false),
      n: hmLatencyExplain?.includedCount ?? 0,
      trend: null,
    },
  };

  // Build risk summary
  const riskByType: Partial<Record<RiskType, number>> = {
    zombie: zombieCount,
    stalled: stalledCount,
  };

  // Count risks from preMortemResults. One cohort: the pre-mortem list is
  // computed over the whole dataset, so it is clipped to the filtered reqs
  // before it is counted. Otherwise "3 at-risk reqs" came from the cohort
  // and "9 pipeline gaps" came from the org, and the risk summary added
  // two different populations together.
  const cohortPreMortem = preMortemResults.filter(pm => cohort.reqById.has(pm.req_id));

  let pipelineGapCount = 0;
  let hmDelayCount = 0;
  let offerRiskCount = 0;
  let atRiskCount = 0;

  cohortPreMortem.forEach(pm => {
    if (pm.risk_band === 'HIGH' || pm.risk_band === 'MED') {
      switch (pm.failure_mode) {
        case 'EMPTY_PIPELINE':
        case 'STALLED_PIPELINE':
          pipelineGapCount++;
          break;
        case 'HM_DELAY':
          hmDelayCount++;
          break;
        case 'OFFER_RISK':
          offerRiskCount++;
          break;
        default:
          atRiskCount++;
      }
    }
  });

  riskByType.pipeline_gap = pipelineGapCount;
  riskByType.hm_delay = hmDelayCount;
  riskByType.offer_risk = offerRiskCount;
  riskByType.at_risk = atRiskCount;

  const totalAtRisk = Object.values(riskByType).reduce((sum, v) => sum + (v || 0), 0);

  // Build action rows and counts (anonymized, titles redacted)
  const actionSections = buildActionSections(actions, anonMaps);

  // Build top risks from preMortemResults (same cohort as the counts above)
  const highRisks = cohortPreMortem
    .filter(pm => pm.risk_band === 'HIGH')
    .sort((a, b) => b.risk_score - a.risk_score)
    .slice(0, MAX_TOP_RISKS);

  const topRisks: RiskSummary[] = highRisks.map(pm => {
    const req = cohort.reqById.get(pm.req_id);
    const recruiterId = req?.recruiter_id || '';

    return {
      risk_id: `risk_${pm.req_id}`,
      req_id: pm.req_id,
      req_title: redactReqTitle(pm.req_title),
      risk_type: mapFailureModeToRiskType(pm.failure_mode),
      failure_mode: pm.failure_mode,
      days_open: pm.days_open,
      candidate_count: pm.active_candidate_count,
      owner_label: anonMaps.recruiters.get(recruiterId) || 'Recruiter',
      top_driver: pm.top_drivers[0]?.description || 'Unknown',
    };
  });

  // Build risks by failure mode
  const risksByFailureMode: Partial<Record<RiskType, RiskSummary[]>> = {};
  topRisks.forEach(r => {
    if (!risksByFailureMode[r.risk_type]) {
      risksByFailureMode[r.risk_type] = [];
    }
    risksByFailureMode[r.risk_type]!.push(r);
  });

  // Build explain summaries
  const explainSummaries = buildExplainSummaries(explanations);

  // Build velocity data
  const velocity = buildVelocityData(cohort, state.dataStore.config?.stageMapping ?? DEFAULT_CONFIG.stageMapping);

  // Build source data
  const sources = buildSourceData(cohort.candidates, metricFilters);

  // Build capacity data
  const capacity = buildCapacityData(users, cohort.requisitions);

  // Build recruiter performance data
  const recruiterPerformance = buildRecruiterPerformanceData(users, cohort, anonMaps);

  // Build hiring manager ownership data
  // Convert HM friction data to the expected format if available
  // feedbackLatencyMedian is in hours, convert to days
  const hmFrictionData = state.hmFriction?.map(hm => ({
    hm_id: hm.hmId,
    avg_latency_days: hm.feedbackLatencyMedian !== null ? hm.feedbackLatencyMedian / 24 : null,
  }));
  const hiringManagerOwnership = buildHiringManagerOwnershipData(cohort.requisitions, users, anonMaps, hmFrictionData);

  // Build forecast data
  const forecast = buildForecastData(cohort.requisitions, cohort.candidates, cohortPreMortem);

  // Detect capability flags over the cohort the pack describes
  const capabilityFlags = {
    has_stage_timing: cohort.events.some(e => e.from_stage || e.to_stage),
    has_source_data: cohort.candidates.some(c => c.source),
    has_hm_data: hmLatencyExplain !== undefined,
    has_forecast_data: true,
    has_quality_data: false, // Quality scoring not yet implemented in Candidate model
    ai_enabled: aiEnabled,
  };

  // Build bottleneck data (SLA analysis): the whole store's candidates and
  // events, scoped inside to the cohort's reqs as the Bottlenecks page scopes them.
  const bottlenecks = buildBottleneckData({
    snapshots,
    snapshotEvents,
    events: events || [],
    candidates,
    requisitions: cohort.requisitions,
    users,
    stageMapping: state.dataStore.config?.stageMapping ?? DEFAULT_CONFIG.stageMapping,
    slaPolicies: resolveSlaPolicies(state.dataStore.config?.slaPolicies),
    dateRange: { start: startDate, end: endDate },
    now,
  });

  return {
    meta: {
      generated_at: now.toISOString(),
      org_id: orgId,
      org_name: orgName,
      data_window: {
        // Local calendar days, as the filter bar shows them: toISOString read
        // UTC and moved an evening end date to the next day.
        start_date: format(startDate, 'yyyy-MM-dd'),
        end_date: format(endDate, 'yyyy-MM-dd'),
        days,
      },
      sample_sizes: {
        total_reqs: cohort.requisitions.length,
        total_candidates: cohort.candidates.length,
        total_hires: hireCount,
        total_offers: offerCount,
        total_events: cohort.events.length,
      },
      filter_context: {
        recruiter_ids: state.filters?.recruiterIds || [],
        date_range_start: state.filters?.dateRange?.startDate?.toISOString().split('T')[0] || null,
        date_range_end: state.filters?.dateRange?.endDate?.toISOString().split('T')[0] || null,
        date_range_preset: null,
        functions: state.filters?.functions || [],
        business_units: state.filters?.businessUnits || [],
        cost_centers: state.filters?.costCenters || [],
        regions: state.filters?.regions || [],
      },
      capability_flags: capabilityFlags,
      data_health_score: state.dataStore.dataHealth.overallHealthScore,
    },
    control_tower: {
      kpis,
      median_time_to_hire: ttfResult.timeToHire,
      risk_summary: {
        total_at_risk: totalAtRisk,
        by_type: riskByType,
      },
      action_summary: actionSections.summary,
    },
    explain: explainSummaries,
    actions: actionSections.actions,
    risks: {
      top_risks: topRisks,
      by_failure_mode: risksByFailureMode,
    },
    forecast,
    velocity,
    sources,
    capacity,
    recruiter_performance: recruiterPerformance,
    hiring_manager_ownership: hiringManagerOwnership,
    bottlenecks,
    glossary: GLOSSARY,
  };
}

// ─────────────────────────────────────────────────────────────
// Helper Functions
// ─────────────────────────────────────────────────────────────

function mapFailureModeToRiskType(failureMode: string): RiskType {
  switch (failureMode) {
    case 'EMPTY_PIPELINE':
    case 'STALLED_PIPELINE':
      return 'pipeline_gap';
    case 'HM_DELAY':
      return 'hm_delay';
    case 'OFFER_RISK':
      return 'offer_risk';
    case 'AGING_DECAY':
      return 'zombie';
    default:
      return 'at_risk';
  }
}

const EXPLAIN_NOT_COMPUTED =
  'Explain engine results were not supplied to this Fact Pack. Open the metric on its tab to compute the drivers.';

/** An explain slot that was never computed - not a metric that came back empty. */
function unavailableExplain(metricName: string): ExplainSummary {
  return {
    available: false,
    unavailable_reason: EXPLAIN_NOT_COMPUTED,
    metric_name: metricName,
    value: null,
    unit: '',
    top_drivers: [],
    exclusions: [],
    confidence: 'low',
    n: 0,
  };
}

function buildExplainSummaries(
  explanations: Map<ExplainProviderId, Explanation>
): AskFactPack['explain'] {
  const convertExplanation = (exp: Explanation | undefined, metricName: string): ExplainSummary => {
    if (!exp) return unavailableExplain(metricName);

    const drivers: ExplainDriver[] = (exp.breakdown || []).slice(0, MAX_DRIVERS).map((b, i) => ({
      factor: b.label,
      impact: b.value === null || b.value === undefined ? '—' : `${b.value} ${b.unit}`,
      evidence_key: `explain.${exp.metricId}.breakdown[${i}]`,
    }));

    return {
      available: true,
      metric_name: exp.metricLabel,
      value: typeof exp.value === 'number' ? exp.value : null,
      unit: exp.unit,
      top_drivers: drivers,
      exclusions: exp.exclusionReasons.map(r => `${r.reason}: ${r.count}`),
      confidence: exp.confidenceGrade || 'medium',
      n: exp.includedCount,
    };
  };

  return {
    time_to_offer: convertExplanation(explanations.get('time_to_offer'), 'Time to Offer'),
    hm_latency: convertExplanation(explanations.get('hm_latency'), 'HM Latency'),
    accept_rate: convertExplanation(explanations.get('offer_accept_rate'), 'Accept Rate'),
    pipeline_health: convertExplanation(explanations.get('stalled_reqs'), 'Pipeline Health'),
    source_effectiveness: convertExplanation(explanations.get('median_ttf'), 'Source Effectiveness'),
  };
}

const ACTIONS_NOT_LOADED =
  'The action queue was not supplied to this Fact Pack, so no action counts are available.';
const ACTIONS_NONE_OPEN = 'There are no open actions in this scope.';

/** Anonymized action rows + counts, shared by both builders. */
function buildActionSections(
  actions: ActionItem[] | undefined,
  anonMaps: AnonymizationMaps
): { actions: AskFactPack['actions']; summary: AskFactPack['control_tower']['action_summary'] } {
  if (!actions) {
    // Not loaded is not the same as none open. Zeroes here would have Ask
    // report "0 open actions" for a queue it never received.
    return {
      actions: {
        available: false,
        unavailable_reason: ACTIONS_NOT_LOADED,
        top_p0: [],
        top_p1: [],
        by_owner_type: { recruiter: 0, hiring_manager: 0, ta_ops: 0 },
      },
      summary: {
        available: false,
        unavailable_reason: ACTIONS_NOT_LOADED,
        total_open: 0,
        p0_count: 0,
        p1_count: 0,
        p2_count: 0,
      },
    };
  }

  const openActions = actions.filter(a => a.status === 'OPEN');
  // Urgent means live, as on the Command Center: stale actions are counted apart.
  const stale = (a: ActionItem) => a.due_in_days <= -DEFAULT_HYGIENE_SETTINGS.zombieThresholdDays;
  const p0Actions = openActions.filter(a => a.priority === 'P0' && !stale(a));
  const p1Actions = openActions.filter(a => a.priority === 'P1' && !stale(a));
  const p2Actions = openActions.filter(a => a.priority === 'P2');

  const toSummary = (a: ActionItem): ActionSummary => ({
    action_id: a.action_id,
    title: redactReqTitle(a.title),
    owner_type: a.owner_type,
    owner_label: anonymizeOwnerLabel(a.owner_type, a.owner_id, anonMaps),
    priority: a.priority,
    action_type: a.action_type,
    due_in_days: a.due_in_days,
    req_id: a.req_id === 'general' ? null : a.req_id,
    req_title: a.req_title ? redactReqTitle(a.req_title) : null,
  });

  return {
    actions: {
      available: true,
      // Loaded and empty is an answer of its own, not "not loaded".
      ...(openActions.length === 0 ? { note: ACTIONS_NONE_OPEN } : {}),
      top_p0: p0Actions.slice(0, MAX_TOP_ACTIONS).map(toSummary),
      top_p1: p1Actions.slice(0, MAX_TOP_ACTIONS).map(toSummary),
      by_owner_type: {
        recruiter: openActions.filter(a => a.owner_type === 'RECRUITER').length,
        hiring_manager: openActions.filter(a => a.owner_type === 'HIRING_MANAGER').length,
        ta_ops: openActions.filter(a => a.owner_type === 'TA_OPS').length,
      },
    },
    summary: {
      available: true,
      total_open: openActions.length,
      p0_count: p0Actions.length,
      p1_count: p1Actions.length,
      p2_count: p2Actions.length,
      stale_count: openActions.filter(stale).length,
    },
  };
}

/** Ids the velocity numbers were counted from; filled in the same loops, only when asked. */
interface VelocitySink {
  reached: Map<string, string[]>;
  hiresByMonth: Map<string, string[]>;
}

function buildVelocityData(
  cohort: FactPackCohort,
  stageMapping: StageMappingConfig,
  sink?: VelocitySink,
  /** The pack's clock: the months run back from it, so a server pack's months follow its `as_of`. */
  now: Date = new Date()
): AskFactPack['velocity'] {
  const { candidates, events, filters } = cohort;

  const stageOrder = [
    CanonicalStage.APPLIED,
    CanonicalStage.SCREEN,
    CanonicalStage.HM_SCREEN,
    CanonicalStage.ONSITE,
    CanonicalStage.OFFER,
    CanonicalStage.HIRED,
  ];

  // Stage entry comes from ANY event carrying a to_stage (ATS pulls record
  // interviews, offers and hires as their own event types), plus the
  // candidate's own current stage and offer / hire markers. Dividing
  // adjacent current_stage snapshots - the old approach - is not a funnel:
  // it compares "who is sitting here now" against "who is sitting there now".
  //
  // Every input carries the SAME window. cohort.events are already clipped to
  // it; the candidate-level markers (stagesReachedFromEntries adds current
  // stage, offer and hire unconditionally) are clipped here by the
  // candidate's own timestamps. Mixing a windowed numerator with unwindowed
  // markers reported conversion rates above 100%: a candidate whose offer
  // predates the window counted at OFFER while their APPLIED entry did not.
  const entries = groupStageEntries(events, stageMapping);
  const durations = stageDurationsFromEntries(entries);

  const reachedCounts = new Map<string, number>();
  let currentId = '';
  const countStage = (stage: CanonicalStage | null, seen: Set<CanonicalStage>) => {
    if (!stage || seen.has(stage)) return;
    seen.add(stage);
    reachedCounts.set(stage, (reachedCounts.get(stage) || 0) + 1);
    if (sink) {
      const list = sink.reached.get(stage);
      if (list) list.push(currentId); else sink.reached.set(stage, [currentId]);
    }
  };

  for (const c of candidates) {
    currentId = c.candidate_id;
    const seen = new Set<CanonicalStage>();
    for (const entry of entries.get(c.candidate_id) || []) countStage(entry.stage, seen);
    // The candidate's current stage is a snapshot with no timestamp of its
    // own, so it counts only when the candidate is in the window: they moved
    // inside it, or they applied inside it.
    if (seen.size > 0 || isInWindow(c.applied_at, filters)) {
      countStage(c.current_stage ? normalizeStage(c.current_stage, stageMapping) : null, seen);
    }
    if (isInWindow(c.offer_extended_at, filters)) countStage(CanonicalStage.OFFER, seen);
    if (isEffectiveHire(c) && isInWindow(c.hired_at, filters)) countStage(CanonicalStage.HIRED, seen);
  }

  const funnel: FunnelStage[] = stageOrder.map((stage, i) => {
    const count = reachedCounts.get(stage) || 0;
    const nextStage = stageOrder[i + 1];
    const nextCount = nextStage ? reachedCounts.get(nextStage) || 0 : 0;
    const stageDays = durations.get(stage) || [];
    const medianDays = medianOf(stageDays);

    // A pass-through above 100% is not a rate: more candidates reached the next
    // stage than this one because they skipped it (agency submittals straight
    // to the hiring manager, for example). Data cannot lie, so it is null with
    // the reason rather than "250%".
    const skipped = Boolean(nextStage) && count > 0 && nextCount > count;
    return {
      stage,
      candidate_count: count,
      conversion_rate: nextStage && count > 0 && !skipped ? nextCount / count : null,
      ...(skipped ? { conversion_note: `${nextCount} candidates reached ${nextStage} but only ${count} were recorded at ${stage}: candidates skipped this stage, so there is no pass-through rate.` } : {}),
      avg_days: stageDays.length > 0
        ? Math.round(stageDays.reduce((a, b) => a + b, 0) / stageDays.length)
        : null,
      median_days: medianDays === null ? null : Math.round(medianDays),
      is_bottleneck: false,
    };
  });

  // Bottleneck = the stage that loses the most of the candidates who reach it.
  let bottleneckStage: string | null = null;
  let lowestConversion = Number.POSITIVE_INFINITY;
  funnel.forEach(f => {
    if (f.conversion_rate !== null && f.conversion_rate < lowestConversion) {
      lowestConversion = f.conversion_rate;
      bottleneckStage = f.stage;
    }
  });
  funnel.forEach(f => {
    if (f.stage === bottleneckStage) f.is_bottleneck = true;
  });

  // Days to hire / offer: real hires and real offers in the window, measured
  // from application. Out-of-order pairs are excluded, nothing is capped.
  const daysToHire: number[] = [];
  const daysToOffer: number[] = [];
  for (const c of candidates) {
    if (c.applied_at && c.hired_at && isEffectiveHire(c) && isInWindow(c.hired_at, filters)) {
      const d = calendarDays(c.hired_at, c.applied_at);
      if (d >= 0) daysToHire.push(d);
    }
    if (c.applied_at && isInWindow(c.offer_extended_at, filters)) {
      const d = calendarDays(c.offer_extended_at!, c.applied_at);
      if (d >= 0) daysToOffer.push(d);
    }
  }

  const avgDaysToHire = daysToHire.length > 0
    ? Math.round(daysToHire.reduce((a, b) => a + b, 0) / daysToHire.length)
    : null;
  const avgDaysToOffer = daysToOffer.length > 0
    ? Math.round(daysToOffer.reduce((a, b) => a + b, 0) / daysToOffer.length)
    : null;

  // Hires per month for the last 12 months, so "how many hires in August"
  // is answerable from the pack. Real hire dates only (isEffectiveHire).
  const byMonth = new Map<string, number>();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    byMonth.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, 0);
  }
  for (const c of candidates) {
    if (!c.hired_at || !isEffectiveHire(c)) continue;
    const key = `${c.hired_at.getFullYear()}-${String(c.hired_at.getMonth() + 1).padStart(2, '0')}`;
    if (byMonth.has(key)) {
      byMonth.set(key, (byMonth.get(key) ?? 0) + 1);
      if (sink) {
        const list = sink.hiresByMonth.get(key);
        if (list) list.push(c.candidate_id); else sink.hiresByMonth.set(key, [c.candidate_id]);
      }
    }
  }
  const hires_by_month = Array.from(byMonth.entries()).map(([month, hires]) => ({ month, hires }));

  // Precomputed window totals so the AI cites one number instead of adding months.
  const monthKey = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}`;
  const sumMonths = (keys: string[]) => keys.reduce((a, k) => a + (byMonth.get(k) ?? 0), 0);
  const qStart = Math.floor(now.getMonth() / 3) * 3;
  const thisQuarterKeys: string[] = [];
  for (let m = qStart; m <= now.getMonth(); m++) thisQuarterKeys.push(monthKey(now.getFullYear(), m));
  const lastQ = new Date(now.getFullYear(), qStart - 3, 1);
  const lastQuarterKeys = [0, 1, 2].map(i => monthKey(lastQ.getFullYear(), lastQ.getMonth() + i));
  const ytdKeys: string[] = [];
  for (let m = 0; m <= now.getMonth(); m++) ytdKeys.push(monthKey(now.getFullYear(), m));
  const hires_windows = {
    this_quarter_to_date: { label: `Q${qStart / 3 + 1} ${now.getFullYear()} to date`, months: thisQuarterKeys, hires: sumMonths(thisQuarterKeys) },
    last_quarter: { label: `Q${lastQ.getMonth() / 3 + 1} ${lastQ.getFullYear()}`, months: lastQuarterKeys, hires: sumMonths(lastQuarterKeys) },
    year_to_date: { label: `${now.getFullYear()} to date`, months: ytdKeys, hires: sumMonths(ytdKeys) },
    last_12_months: { label: 'last 12 months', months: Array.from(byMonth.keys()), hires: sumMonths(Array.from(byMonth.keys())) },
  };

  return {
    funnel,
    bottleneck_stage: bottleneckStage,
    avg_days_to_offer: avgDaysToOffer,
    avg_days_to_hire: avgDaysToHire,
    hires_by_month,
    hires_windows,
  };
}

/**
 * When a candidate entered the pipeline: the earliest of application, first
 * contact and every recorded stage and interview date, else when they entered
 * their current stage; null when none was recorded. The Source Effectiveness
 * tab's rule (metricsEngine.calculateSourceEffectiveness), so the pack's
 * source numbers are the tab's for the same range.
 */
function pipelineEntryDate(c: Candidate): Date | null {
  let earliest: Date | null = c.applied_at || c.first_contacted_at;
  const st = c.stage_timestamps;
  if (st) {
    const dates: Date[] = [];
    if (st.screen_at) dates.push(st.screen_at);
    if (st.hm_screen_at) dates.push(st.hm_screen_at);
    if (st.onsite_at) dates.push(st.onsite_at);
    if (st.final_at) dates.push(st.final_at);
    if (st.offer_at) dates.push(st.offer_at);
    if (st.interviews) st.interviews.forEach(i => dates.push(i.date));
    for (const d of dates) {
      if (!earliest || d < earliest) earliest = d;
    }
  }
  return earliest ?? c.current_stage_entered_at ?? null;
}

/** Ids the source numbers were counted from, by normalized channel. */
interface SourceSink {
  candidates: Map<string, string[]>;
  hires: Map<string, string[]>;
}

function buildSourceData(candidates: Candidate[], filters: MetricFilters, sink?: SourceSink): AskFactPack['sources'] {
  const sourceStats = new Map<string, { candidates: number; hires: number }>();

  // Candidates who entered the pipeline inside the pack's window. Counting
  // every loaded candidate described whatever the admin data window happened
  // to keep, not the period the rest of the pack reports on.
  candidates.filter(c => isInWindow(pipelineEntryDate(c), filters)).forEach(c => {
    // Normalized channel (LinkedIn, Referral, ...), not the raw ATS label,
    // so the pack matches the Source Mix tab and does not bucket most
    // candidates under "Unknown".
    const source = getNormalizedSource(c);
    const stats = sourceStats.get(source) || { candidates: 0, hires: 0 };
    stats.candidates++;
    if (sink) {
      const list = sink.candidates.get(source);
      if (list) list.push(c.candidate_id); else sink.candidates.set(source, [c.candidate_id]);
    }
    if (isRecruitedHire(c)) {
      stats.hires++;
      if (sink) {
        const list = sink.hires.get(source);
        if (list) list.push(c.candidate_id); else sink.hires.set(source, [c.candidate_id]);
      }
    }
    sourceStats.set(source, stats);
  });

  const sourceArray: SourceSummary[] = Array.from(sourceStats.entries()).map(([name, stats]) => ({
    source_name: name,
    candidate_count: stats.candidates,
    hire_count: stats.hires,
    conversion_rate: stats.candidates > 0 ? stats.hires / stats.candidates : null,
    quality_score: null,
  }));

  // Sort by volume
  const byVolume = [...sourceArray]
    .sort((a, b) => b.candidate_count - a.candidate_count)
    .slice(0, MAX_TOP_SOURCES);

  // Sort by conversion
  const byConversion = [...sourceArray]
    .filter(s => s.conversion_rate !== null && s.candidate_count >= 5)
    .sort((a, b) => (b.conversion_rate || 0) - (a.conversion_rate || 0))
    .slice(0, MAX_TOP_SOURCES);

  return {
    top_by_volume: byVolume,
    top_by_conversion: byConversion,
    total_sources: sourceStats.size,
  };
}

function buildCapacityData(users: User[], requisitions: Requisition[]): AskFactPack['capacity'] {
  // "Recruiters" here means people actually carrying open reqs, not every row
  // in the users table (which holds hiring managers, interviewers and ATS
  // placeholders too). Departed and placeholder ids are excluded by the same
  // filter the rest of the app uses.
  const isActionable = makeActionableRecruiterFilter(users);
  const recruiterReqs = new Map<string, number>();

  requisitions.forEach(r => {
    if (!isOpenReq(r)) return;
    if (!r.recruiter_id || !isActionable(r.recruiter_id)) return;
    recruiterReqs.set(r.recruiter_id, (recruiterReqs.get(r.recruiter_id) || 0) + 1);
  });

  const loads = Array.from(recruiterReqs.values());
  const avgLoad = loads.length > 0 ? loads.reduce((a, b) => a + b, 0) / loads.length : 0;

  return {
    total_recruiters: recruiterReqs.size,
    avg_req_load: Math.round(avgLoad * 10) / 10,
    overloaded_count: loads.filter(l => l > 15).length,
    underloaded_count: loads.filter(l => l < 5).length,
  };
}

/**
 * Generate a stable anonymized ID for deep links
 * Uses a simple hash to ensure the same user always gets the same ID
 */
function generateAnonymizedId(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    const char = userId.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  return `anon_${Math.abs(hash).toString(36)}`;
}

function buildRecruiterPerformanceData(
  users: User[],
  cohort: FactPackCohort,
  anonMaps: AnonymizationMaps
): AskFactPack['recruiter_performance'] {
  const { requisitions, allRequisitions, candidates, filters, candidateReqById } = cohort;

  // Check if we have recruiter data at all
  const hasRecruiterIds = requisitions.some(r => r.recruiter_id);

  if (users.length === 0 && !hasRecruiterIds) {
    return {
      available: false,
      unavailable_reason: 'No recruiter data in dataset. Ensure requisitions have recruiter_id field populated.',
      top_by_hires: [],
      top_by_productivity: [],
      bottom_by_productivity: [],
      team_avg_productivity: null,
      total_recruiters: 0,
      n: 0,
      confidence: 'low',
    };
  }

  // Build performance stats for each recruiter
  const recruiterStats = new Map<string, {
    userId: string;
    openReqs: number;
    hires: number;
    offers: number;
    ttfs: number[];
    activeCandidates: number;
  }>();

  // The people list: recruiters who own a req somewhere in the dataset — the
  // only evidence an ATS gives that someone recruits (makeRecruiterRowFilter).
  // Departed users and ATS placeholders are out, and so is anyone the ATS
  // merely credited: a referral is credited to the referring employee, and
  // hiring managers and the thousands of interviewer rows in `users` were
  // never recruiters.
  const isRecruiterRow = makeRecruiterRowFilter(users, allRequisitions);
  const allRecruiterIds = new Set<string>();
  requisitions.forEach(r => {
    if (r.recruiter_id && isRecruiterRow(r.recruiter_id)) allRecruiterIds.add(r.recruiter_id);
  });
  candidates.forEach(c => {
    const rid = getCandidateRecruiterId(c, candidateReqById.get(c.req_id));
    if (rid && isRecruiterRow(rid)) allRecruiterIds.add(rid);
  });

  // Initialize stats for all recruiters
  allRecruiterIds.forEach(recruiterId => {
    recruiterStats.set(recruiterId, {
      userId: recruiterId,
      openReqs: 0,
      hires: 0,
      offers: 0,
      ttfs: [],
      activeCandidates: 0,
    });
  });

  // Count open reqs per recruiter
  requisitions.forEach(r => {
    if (r.recruiter_id && recruiterStats.has(r.recruiter_id) && isOpenReq(r)) {
      recruiterStats.get(r.recruiter_id)!.openReqs++;
    }
  });

  // Count hires, offers, and active candidates per recruiter.
  // Outcomes are credited to getCandidateRecruiterId, and only outcomes that
  // happened inside the window count toward "in period".
  candidates.forEach(c => {
    const req = candidateReqById.get(c.req_id);
    const recruiterId = getCandidateRecruiterId(c, req);
    if (!recruiterId || !recruiterStats.has(recruiterId)) return;

    const stats = recruiterStats.get(recruiterId)!;

    if (isEffectiveHire(c) && isInWindow(c.hired_at, filters)) {
      stats.hires++;
      // Same clock as the KPI above: the opening this hire filled. A hire
      // with no ATS-supplied start is left out of the average rather than
      // measured from a job date that may postdate the application.
      const ttf = timeToFillDays(c, req);
      if (ttf !== null) stats.ttfs.push(ttf);
    }

    if (isInWindow(c.offer_extended_at, filters)) {
      stats.offers++;
    }

    if (!c.disposition || c.disposition === CandidateDisposition.Active) {
      stats.activeCandidates++;
    }
  });

  // Convert to performance summaries with anonymized labels
  const performanceList: RecruiterPerformanceSummary[] = [];
  let recruiterIndex = 1;

  // Sort by userId for deterministic ordering
  const sortedRecruiterIds = Array.from(recruiterStats.keys()).sort();

  sortedRecruiterIds.forEach(userId => {
    const stats = recruiterStats.get(userId)!;
    const avgTtf = stats.ttfs.length > 0
      ? Math.round(stats.ttfs.reduce((a, b) => a + b, 0) / stats.ttfs.length)
      : null;

    // Output volume, uncapped: hires weighted above offers. The old score was
    // capped at 100, which tied every recruiter with 10+ hires and handed
    // "most productive" to whoever sorted first alphabetically.
    const rawScore = (stats.hires * 10) + (stats.offers * 5);

    performanceList.push({
      anonymized_id: generateAnonymizedId(userId),
      anonymized_label: anonMaps.recruiters.get(userId) || `Recruiter ${recruiterIndex}`,
      open_reqs: stats.openReqs,
      hires_in_period: stats.hires,
      offers_in_period: stats.offers,
      avg_ttf: avgTtf,
      active_candidates: stats.activeCandidates,
      productivity_score: rawScore > 0 ? rawScore : null,
    });
    recruiterIndex++;
  });

  // Ranking: hires in the window first, offers as the tie-break, label last
  // so the order is stable.
  const byOutput = (a: RecruiterPerformanceSummary, b: RecruiterPerformanceSummary) =>
    b.hires_in_period - a.hires_in_period ||
    b.offers_in_period - a.offers_in_period ||
    a.anonymized_label.localeCompare(b.anonymized_label);

  const byHires = [...performanceList]
    .filter(r => r.hires_in_period > 0)
    .sort(byOutput)
    .slice(0, 5);

  const withActivity = performanceList.filter(r =>
    r.hires_in_period > 0 || r.offers_in_period > 0 || r.open_reqs > 0
  );

  const byProductivity = [...withActivity].sort(byOutput).slice(0, 5);

  const bottomByProductivity = [...withActivity]
    .sort((a, b) => -byOutput(a, b))
    .slice(0, 3);

  // Calculate team average
  const scoresWithValues = performanceList
    .map(r => r.productivity_score)
    .filter((s): s is number => s !== null);
  const teamAvg = scoresWithValues.length > 0
    ? Math.round(scoresWithValues.reduce((a, b) => a + b, 0) / scoresWithValues.length)
    : null;

  // Determine confidence based on sample size
  const recruitersWithActivity = withActivity.length;

  let confidence: 'high' | 'medium' | 'low' = 'low';
  if (recruitersWithActivity >= 5) confidence = 'high';
  else if (recruitersWithActivity >= 2) confidence = 'medium';

  // If no recruiters have any activity, mark as unavailable
  if (recruitersWithActivity === 0) {
    return {
      available: false,
      unavailable_reason: 'No recruiter activity found in the current data window.',
      top_by_hires: [],
      top_by_productivity: [],
      bottom_by_productivity: [],
      team_avg_productivity: null,
      total_recruiters: allRecruiterIds.size,
      n: 0,
      confidence: 'low',
    };
  }

  return {
    available: true,
    top_by_hires: byHires,
    top_by_productivity: byProductivity,
    bottom_by_productivity: bottomByProductivity,
    team_avg_productivity: teamAvg,
    total_recruiters: allRecruiterIds.size,
    n: recruitersWithActivity,
    confidence,
  };
}

/**
 * Build hiring manager ownership data
 * Shows which HMs have the most open reqs
 */
function buildHiringManagerOwnershipData(
  requisitions: Requisition[],
  users: User[],
  anonMaps: AnonymizationMaps,
  hmFriction?: Array<{ hm_id: string; avg_latency_days: number | null }>
): HiringManagerOwnershipSummary {
  // Departed managers and ATS placeholders own reqs in the data but are not
  // people to chase; the same filter every other HM surface uses keeps them
  // off this list. Quiet managers stay.
  const isActionableHM = makeActionableHMFilter(users);
  const hasHmIds = requisitions.some(r => isActionableHM(r.hiring_manager_id));

  if (!hasHmIds) {
    return {
      available: false,
      unavailable_reason: 'No hiring manager data in dataset. Ensure requisitions have hiring_manager_id field populated.',
      total_hiring_managers: 0,
      open_reqs_by_hm: [],
      n: 0,
      confidence: 'low',
    };
  }

  // Group open reqs by hiring manager. "Open" is isOpenReq (enrichment-aware),
  // the same definition the KPIs and the rest of the pack use - a raw
  // status === 'Open' test reported a different open-req count in the same
  // Fact Pack.
  const hmReqMap = new Map<string, string[]>();
  requisitions.forEach(r => {
    if (isActionableHM(r.hiring_manager_id) && isOpenReq(r)) {
      const existing = hmReqMap.get(r.hiring_manager_id) || [];
      existing.push(r.req_id);
      hmReqMap.set(r.hiring_manager_id, existing);
    }
  });

  const reqById = new Map(requisitions.map(r => [r.req_id, r]));

  // Get all unique HM IDs (including those without open reqs for total count)
  const allHmIds = new Set<string>();
  requisitions.forEach(r => {
    if (r.hiring_manager_id && isActionableHM(r.hiring_manager_id)) {
      allHmIds.add(r.hiring_manager_id);
    }
  });

  if (hmReqMap.size === 0) {
    return {
      available: false,
      unavailable_reason: 'No open requisitions with hiring manager assignments found.',
      total_hiring_managers: allHmIds.size,
      open_reqs_by_hm: [],
      n: 0,
      confidence: 'low',
    };
  }

  // Build HM latency lookup if available
  const hmLatencyMap = new Map<string, number>();
  if (hmFriction) {
    hmFriction.forEach(hm => {
      if (hm.avg_latency_days !== null) {
        hmLatencyMap.set(hm.hm_id, hm.avg_latency_days);
      }
    });
  }

  // Convert to ownership entries sorted by open req count (descending)
  const entries: HMOwnershipEntry[] = Array.from(hmReqMap.entries())
    .map(([hmId, reqIds]) => ({
      anonymized_id: generateAnonymizedId(hmId),
      hm_label: anonMaps.hms.get(hmId) || 'Manager',
      open_req_count: reqIds.length,
      // Company-facing req numbers (JR1234) when the ATS provides them.
      req_ids: reqIds.slice(0, 10).map(id => { const r = reqById.get(id); return r ? reqDisplayId(r) : id; }),
      avg_hm_latency: hmLatencyMap.get(hmId) ?? null,
    }))
    .sort((a, b) => b.open_req_count - a.open_req_count)
    .slice(0, 10); // Top 10 HMs

  // Determine confidence
  const hmsWithOpenReqs = hmReqMap.size;
  let confidence: 'high' | 'medium' | 'low' = 'low';
  if (hmsWithOpenReqs >= 5) confidence = 'high';
  else if (hmsWithOpenReqs >= 2) confidence = 'medium';

  return {
    available: true,
    total_hiring_managers: allHmIds.size,
    open_reqs_by_hm: entries,
    n: hmsWithOpenReqs,
    confidence,
  };
}

/** Candidates the forecast counts as in play: no disposition, or Active. */
function forecastActiveCandidates(candidates: Candidate[]): Candidate[] {
  return candidates.filter(c =>
    !c.disposition ||
    c.disposition === CandidateDisposition.Active
  );
}

function buildForecastData(
  requisitions: Requisition[],
  candidates: Candidate[],
  preMortemResults: PreMortemResult[]
): AskFactPack['forecast'] {
  // isOpenReq, not a raw status test: one open-req definition per pack.
  const openReqs = requisitions.filter(isOpenReq);
  const activeCandidates = forecastActiveCandidates(candidates);

  // Simple probability-weighted pipeline
  const stageProbabilities: Record<string, number> = {
    [CanonicalStage.APPLIED]: 0.05,
    [CanonicalStage.SCREEN]: 0.1,
    [CanonicalStage.HM_SCREEN]: 0.2,
    [CanonicalStage.ONSITE]: 0.4,
    [CanonicalStage.OFFER]: 0.8,
  };

  let probabilityWeighted = 0;
  activeCandidates.forEach(c => {
    if (c.current_stage && stageProbabilities[c.current_stage]) {
      probabilityWeighted += stageProbabilities[c.current_stage];
    }
  });

  const expectedHires = Math.round(probabilityWeighted);
  const pipelineGap = openReqs.length - expectedHires;

  // Confidence based on risk distribution
  const highRiskCount = preMortemResults.filter(r => r.risk_band === 'HIGH').length;
  const totalAssessed = preMortemResults.length;
  const highRiskRatio = totalAssessed > 0 ? highRiskCount / totalAssessed : 0;

  let confidence: 'high' | 'medium' | 'low' = 'medium';
  if (highRiskRatio < 0.2) confidence = 'high';
  else if (highRiskRatio > 0.4) confidence = 'low';

  return {
    expected_hires: expectedHires,
    pipeline_gap: Math.max(0, pipelineGap),
    confidence,
    open_reqs: openReqs.length,
    active_candidates: activeCandidates.length,
    probability_weighted_pipeline: Math.round(probabilityWeighted * 10) / 10,
  };
}

/**
 * Build bottleneck/SLA analysis data for Fact Pack: the Bottlenecks page's own
 * rule (measureBottleneckDwell), so an ATS-integrated org with no snapshots
 * gets the event-stream numbers the page shows, not "unavailable".
 *
 * The scope is the page's too (BottlenecksTabV2): the cohort's reqs that were
 * open at some point in the window, every candidate on them whoever is
 * credited, and their events with no window clip. The pack's cohort clips
 * events to the window and keeps candidates by credited recruiter, which is
 * right for every other section but not here: a stay that began before the
 * window lost its entry event (dropped, or timed from a later interview), and
 * under a recruiter filter only the candidates also credited to that
 * recruiter were timed, so Ask read shorter waits, or none, where the page
 * showed them.
 */
function buildBottleneckData(input: {
  snapshots: DataSnapshot[];
  snapshotEvents: SnapshotEvent[];
  /** The whole store's events; the rule keeps those on the scoped reqs and clips stays to the window itself. */
  events: Event[];
  /** The whole store's candidates; narrowed here to the scoped reqs. */
  candidates: Candidate[];
  /** The cohort's reqs (every filter, recruiter by req owner). */
  requisitions: Requisition[];
  users: User[];
  stageMapping: StageMappingConfig;
  slaPolicies: SlaPolicy[];
  dateRange: { start: Date; end: Date };
  now: Date;
}): BottleneckFactPack {
  const { snapshots, snapshotEvents, events, candidates, requisitions, users, stageMapping, slaPolicies, dateRange, now } = input;
  const requisitionMap = new Map<string, Requisition>();
  requisitions.forEach(r => { if (reqOpenDuringWindow(r, dateRange)) requisitionMap.set(r.req_id, r); });
  const userMap = new Map<string, User>();
  users.forEach(u => userMap.set(u.user_id, u));
  const reqIds = new Set(requisitionMap.keys());
  const measured = measureBottleneckDwell({
    snapshots,
    snapshotEvents: snapshotEvents.filter(e => e.req_id && reqIds.has(e.req_id)),
    events,
    candidates: candidates.filter(c => reqIds.has(c.req_id)),
    reqIds, stageMapping, requisitionMap, userMap, slaPolicies, asOfDate: now, dateRange,
  });
  const { coverage, summary: bottleneckSummary } = measured;
  const coverageOut = {
    is_sufficient: coverage.is_sufficient,
    snapshot_count: coverage.snapshot_count,
    day_span: coverage.day_span,
    coverage_percent: coverage.coverage_percent,
  };

  if (!bottleneckSummary) {
    return {
      available: false,
      unavailable_reason: !coverage.is_sufficient
        ? `Not enough stage history to time stays: ${coverage.insufficiency_reasons.join(', ')}`
        : 'No stay in this date range could be timed.',
      top_stages: [],
      summary: {
        total_breaches: 0,
        total_breach_hours: 0,
        breaches_by_owner_type: {},
        worst_stage: null,
        worst_owner_type: null,
      },
      coverage: coverageOut,
      deep_link: '/diagnose/bottlenecks',
    };
  }

  // Find worst owner type
  let worstOwnerType: string | null = null;
  let maxOwnerBreaches = 0;
  Object.entries(bottleneckSummary.breach_by_owner_type).forEach(([ownerType, count]) => {
    if (count > maxOwnerBreaches) {
      maxOwnerBreaches = count;
      worstOwnerType = ownerType;
    }
  });

  // The stage with the most waits past SLA, over every stage the page counts
  // (breach_counts): a stage outside the five ranked below, or one with too
  // few stays to be ranked, can still have the most. A tie goes to the stage
  // the page ranks higher.
  const pageRank = (key: string) => {
    const i = bottleneckSummary.top_stages.findIndex(s => s.stage_key === key);
    return i < 0 ? Number.POSITIVE_INFINITY : i;
  };
  let mostBreached: { stage: string; display_name: string; breach_count: number; sla_hours: number } | null = null;
  for (const [stageKey, count] of Object.entries(bottleneckSummary.breach_counts)) {
    const policy = slaPolicies.find(p => p.stage_key === stageKey);
    if (!policy || count <= 0) continue;
    if (!mostBreached || count > mostBreached.breach_count
      || (count === mostBreached.breach_count && pageRank(stageKey) < pageRank(mostBreached.stage))) {
      mostBreached = { stage: stageKey, display_name: policy.display_name, breach_count: count, sla_hours: policy.sla_hours };
    }
  }

  return {
    available: true,
    // A stage is ranked only against a policy it has, so every top stage has its SLA.
    top_stages: bottleneckSummary.top_stages.slice(0, 5).flatMap(stage => {
      const policy = slaPolicies.find(p => p.stage_key === stage.stage_key);
      return policy ? [{
        stage: stage.stage_key,
        display_name: stage.display_name,
        median_hours: stage.median_dwell_hours,
        sla_hours: policy.sla_hours,
        breach_rate: stage.breach_rate,
        bottleneck_score: stage.bottleneck_score,
      }] : [];
    }),
    summary: {
      total_breaches: Object.values(bottleneckSummary.breach_counts).reduce((a, b) => a + b, 0),
      total_breach_hours: bottleneckSummary.top_reqs.reduce((sum, r) => sum + r.worst_breach_hours, 0),
      breaches_by_owner_type: bottleneckSummary.breach_by_owner_type,
      worst_stage: bottleneckSummary.top_stages[0]?.stage_key ?? null,
      worst_owner_type: worstOwnerType,
      most_breached_stage: mostBreached,
    },
    coverage: coverageOut,
    deep_link: '/diagnose/bottlenecks',
  };
}

// ─────────────────────────────────────────────────────────────
// Validation Helpers
// ─────────────────────────────────────────────────────────────

/**
 * Resolve a dot-notation key path to a value in the Fact Pack
 */
export function resolveKeyPath(obj: any, path: string): any {
  const parts = path.split('.');
  let current = obj;

  for (const part of parts) {
    // Handle array indexing: "top_p0[0]"
    const arrayMatch = part.match(/^(\w+)\[(\d+)\]$/);
    if (arrayMatch) {
      current = current?.[arrayMatch[1]]?.[parseInt(arrayMatch[2])];
    } else {
      current = current?.[part];
    }
    if (current === undefined) return undefined;
  }

  return current;
}

/**
 * Check if the Fact Pack contains any PII
 * Returns list of violations if found
 */
export function checkFactPackForPII(factPack: AskFactPack): string[] {
  const violations: string[] = [];
  const json = JSON.stringify(factPack);

  // Check for email patterns
  const emailPattern = /[\w.-]+@[\w.-]+\.\w+/g;
  const emails = json.match(emailPattern);
  if (emails) {
    violations.push(`Found email addresses: ${emails.join(', ')}`);
  }

  // Check for phone patterns
  // Formatted numbers only: bare 10-digit runs are ids, timestamps, and decimal tails.
  const phonePattern = /(?<![\d.])(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}(?!\d)/g;
  const phones = json.match(phonePattern);
  if (phones) {
    violations.push(`Found phone numbers: ${phones.join(', ')}`);
  }

  // Check for non-anonymized names in owner_label
  const nonAnonPattern = /"owner_label":\s*"(?!Recruiter|Manager|TA Ops|Unassigned)[^"]+"/g;
  const nonAnon = json.match(nonAnonPattern);
  if (nonAnon) {
    violations.push(`Found non-anonymized owner labels: ${nonAnon.join(', ')}`);
  }

  // Recruiter and hiring-manager labels appear outside owner_label too:
  // recruiter_performance and hiring_manager_ownership carry their own.
  const nonAnonRecruiter = json.match(/"anonymized_label":\s*"(?!Recruiter|Manager)[^"]+"/g);
  if (nonAnonRecruiter) {
    violations.push(`Found non-anonymized recruiter labels: ${nonAnonRecruiter.join(', ')}`);
  }

  const nonAnonHm = json.match(/"hm_label":\s*"(?!Manager)[^"]+"/g);
  if (nonAnonHm) {
    violations.push(`Found non-anonymized hiring manager labels: ${nonAnonHm.join(', ')}`);
  }

  // Req titles are free ATS text and routinely name the person being
  // backfilled ("Engineer (Backfill - Jane Doe)"). redactReqTitle strips
  // those; anything that survives is a leak, not a title.
  const titles = json.match(/"req_title":\s*"[^"]*"/g);
  if (titles) {
    const leaking = titles.filter(t => containsLikelyPersonName(t));
    if (leaking.length > 0) {
      violations.push(`Found person names in req titles: ${leaking.join(', ')}`);
    }
  }

  return violations;
}

// ─────────────────────────────────────────────────────────────
// Simple Builder (from raw data, no computed values)
// ─────────────────────────────────────────────────────────────

export interface SimpleFactPackContext {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  aiEnabled: boolean;
  dataHealthScore: number;
  orgId?: string;
  orgName?: string;
  /** HM friction from the dashboard, so hiring-manager latency is answerable. */
  hmFriction?: HiringManagerFriction[] | null;
  /** Stage mapping in force, so stage entry resolves the same way it does on every tab. */
  stageMapping?: StageMappingConfig;
  /** The org's SLA times (config.slaPolicies), by resolveSlaPolicies: a saved empty list means none; the defaults when none are saved. */
  slaPolicies?: SlaPolicy[];
  /** The unified action queue. Omit it and the actions section reports itself
   *  unavailable rather than claiming there are zero open actions. */
  actionQueue?: ActionItem[];
  /** Explain-engine results, when the caller has them. Omit and the explain
   *  section reports itself unavailable rather than reporting null as a value. */
  explanations?: Map<ExplainProviderId, Explanation>;
  // Filter context for deep link preservation
  filters?: {
    recruiterIds?: string[];
    /** Hiring manager ids (gh-hm-*); reqs match through openReqManagerIds, as every other screen's HM filter does. */
    hiringManagerIds?: string[];
    dateRange?: { startDate: Date; endDate: Date } | null;
    dateRangePreset?: string;
    functions?: string[];
    businessUnits?: string[];
    costCenters?: string[];
    regions?: string[];
  };
  // Optional snapshot data for SLA/bottleneck analysis (used in demo mode)
  snapshots?: DataSnapshot[];
  snapshotEvents?: SnapshotEvent[];
  /** Juicebox outreach over the same date range (hooks/useOutreach). Omit and the pack has no outreach section. */
  outreach?: OutreachSummary | null;
  /** The clock the pack is built with. A server-built pack stores it as `as_of`; the browser leaves it unset. */
  now?: Date;
  /**
   * Leave the bottleneck section pending (the browser's /ask): timing every
   * stay is the pack's heaviest pass, so the page opens on the rest and adds
   * it after first paint (buildSimpleBottlenecks + withBottleneckSection).
   */
  deferBottlenecks?: boolean;
}

/** The bottleneck section while it is still being worked out (deferBottlenecks). */
const PENDING_BOTTLENECKS: BottleneckFactPack = {
  available: false,
  unavailable_reason: 'Stage times are still being measured. Ask again in a moment.',
  top_stages: [],
  summary: { total_breaches: 0, total_breach_hours: 0, breaches_by_owner_type: {}, worst_stage: null, worst_owner_type: null },
  coverage: { is_sufficient: false, snapshot_count: 0, day_span: 0, coverage_percent: 0 },
  deep_link: '/diagnose/bottlenecks',
  pending: true,
};

/** The filters and the one cohort a simple pack (and its evidence ledger) is computed over. */
function simpleFactPackCohort(
  context: Pick<SimpleFactPackContext, 'requisitions' | 'candidates' | 'events' | 'filters'>,
  now: Date
): { metricFilters: MetricFilters; cohort: FactPackCohort } {
  const { requisitions, candidates, events, filters } = context;
  const metricFilters = resolveMetricFilters(
    filters?.dateRange
      ? { ...filters, dateRange: filters.dateRange }
      : { recruiterIds: filters?.recruiterIds, hiringManagerIds: filters?.hiringManagerIds, functions: filters?.functions, businessUnits: filters?.businessUnits, costCenters: filters?.costCenters, regions: filters?.regions },
    requisitions,
    candidates,
    now
  );
  return { metricFilters, cohort: resolveCohort(requisitions, candidates, events, metricFilters) };
}

/**
 * Build a Fact Pack from raw data without requiring pre-computed metrics
 * Used when full DashboardState context is not available
 */
export function buildSimpleFactPack(context: SimpleFactPackContext): AskFactPack {
  const {
    requisitions,
    users,
    aiEnabled,
    dataHealthScore,
    orgId = 'unknown',
    orgName = 'Organization',
    filters,
    stageMapping = DEFAULT_CONFIG.stageMapping,
    actionQueue,
    explanations,
    snapshots = [],
    snapshotEvents = [],
    outreach,
  } = context;

  const now = context.now ?? new Date();
  const anonMaps = buildAnonymizationMaps(users, requisitions);

  // The dashboard's filters and date range decide what the pack describes.
  // Before this they were copied into meta and then ignored, so Ask answered
  // about the whole dataset while the screen showed a filtered window.
  const { metricFilters, cohort } = simpleFactPackCohort(context, now);
  const startDate = metricFilters.dateRange.startDate;
  const endDate = metricFilters.dateRange.endDate;
  const days = Math.max(calendarDays(endDate, startDate), 1);

  // KPIs - same cohort, same window, same definitions as the dashboard
  const ttfResult = calculateMedianTTF(cohort.candidates, cohort.candidateReqById, metricFilters);
  const acceptResult = calculateAcceptRate(cohort.candidates, metricFilters);
  const offerCount = countOffersExtended(cohort.candidates, metricFilters);
  const hireCount = cohort.candidates.filter(c => isEffectiveHire(c) && isInWindow(c.hired_at, metricFilters)).length;

  // Req health: one definition, from reqHealthService
  const health = computeReqHealth(cohort, now);
  const stalledCount = health.stalled.length;
  const zombieCount = health.zombies.length;
  const atRiskCount = health.atRisk.length;

  // HM feedback latency across managers with enough decisions to quote one
  // (the same floor the HM tab uses). feedbackLatencyMedian is in hours.
  const hmLatencySamples = (context.hmFriction || [])
    .filter(hm => (hm.feedbackSampleSize ?? 0) >= 5 && hm.feedbackLatencyMedian !== null)
    .map(hm => hm.feedbackLatencyMedian! / 24);
  const hmLatencyMedian = medianOf(hmLatencySamples);
  const hmLatencyValue = hmLatencyMedian === null ? null : Math.round(hmLatencyMedian * 10) / 10;

  // Build Control Tower KPIs
  const kpis: AskFactPack['control_tower']['kpis'] = {
    median_ttf: {
      value: ttfResult.value,
      unit: 'days',
      threshold: { green: 45, yellow: 60, red: 90 },
      status: calculateKPIStatus(ttfResult.value, { green: 45, yellow: 60, red: 90 }, false),
      n: ttfResult.n,
      trend: null,
      not_measurable: ttfResult.notMeasurable,
      started_after_applied: ttfResult.startedAfterApplied,
    },
    offer_count: {
      value: offerCount,
      unit: 'count',
      threshold: { green: 10, yellow: 5, red: 0 },
      status: calculateKPIStatus(offerCount, { green: 10, yellow: 5, red: 0 }, true),
      n: offerCount,
      trend: null,
    },
    accept_rate: {
      value: acceptResult.value,
      unit: '%',
      threshold: { green: 80, yellow: 60, red: 40 },
      status: calculateKPIStatus(acceptResult.value, { green: 80, yellow: 60, red: 40 }, true),
      n: acceptResult.n,
      trend: null,
      pending: acceptResult.pending,
    },
    stalled_reqs: {
      value: stalledCount,
      unit: 'count',
      threshold: { green: 0, yellow: 5, red: 10 },
      status: calculateKPIStatus(stalledCount, { green: 0, yellow: 5, red: 10 }, false),
      n: cohort.requisitions.filter(isOpenReq).length,
      trend: null,
    },
    hm_latency: {
      value: hmLatencyValue,
      unit: 'days',
      threshold: { green: 2, yellow: 3, red: 5 },
      status: calculateKPIStatus(hmLatencyValue, { green: 2, yellow: 3, red: 5 }, false),
      n: hmLatencySamples.length,
      trend: null,
    },
  };

  // Risk summary. Counts are over the full set; only the list is capped.
  const openReqsWithNoCandidates = (() => {
    const withCandidates = new Set(cohort.candidates.map(c => c.req_id));
    return cohort.requisitions.filter(r => isOpenReq(r) && !withCandidates.has(r.req_id)).length;
  })();

  const riskByType: Partial<Record<RiskType, number>> = {
    zombie: zombieCount,
    stalled: stalledCount,
    at_risk: atRiskCount,
    pipeline_gap: openReqsWithNoCandidates,
  };

  const allZombieRisks = buildZombieRisks(health.zombies, cohort, anonMaps);
  const limitedRisks = allZombieRisks.slice(0, MAX_TOP_RISKS);

  const actionSections = buildActionSections(actionQueue, anonMaps);

  const explainSummaries: AskFactPack['explain'] = explanations
    ? buildExplainSummaries(explanations)
    : {
        time_to_offer: unavailableExplain('Time to Offer'),
        hm_latency: unavailableExplain('HM Latency'),
        accept_rate: unavailableExplain('Accept Rate'),
        pipeline_health: unavailableExplain('Pipeline Health'),
        source_effectiveness: unavailableExplain('Source Effectiveness'),
      };

  const pack: AskFactPack = {
    meta: {
      generated_at: now.toISOString(),
      org_id: orgId,
      org_name: orgName,
      data_window: {
        // Local calendar days, as the filter bar shows them: toISOString read
        // UTC and moved an evening end date to the next day.
        start_date: format(startDate, 'yyyy-MM-dd'),
        end_date: format(endDate, 'yyyy-MM-dd'),
        days,
      },
      sample_sizes: {
        total_reqs: cohort.requisitions.length,
        total_candidates: cohort.candidates.length,
        total_hires: hireCount,
        total_offers: offerCount,
        total_events: cohort.events.length,
      },
      filter_context: {
        recruiter_ids: filters?.recruiterIds || [],
        date_range_start: startDate.toISOString().split('T')[0],
        date_range_end: endDate.toISOString().split('T')[0],
        date_range_preset: filters?.dateRangePreset || null,
        functions: filters?.functions || [],
        business_units: filters?.businessUnits || [],
        cost_centers: filters?.costCenters || [],
        regions: filters?.regions || [],
      },
      capability_flags: {
        has_stage_timing: cohort.events.some((e: Event) => e.from_stage || e.to_stage),
        has_source_data: cohort.candidates.some(c => c.source),
        has_hm_data: hmLatencySamples.length > 0,
        has_forecast_data: true,
        has_quality_data: false,
        ai_enabled: aiEnabled,
        has_outreach_data: false,
      },
      data_health_score: dataHealthScore,
    },
    control_tower: {
      kpis,
      median_time_to_hire: ttfResult.timeToHire,
      risk_summary: {
        total_at_risk: allZombieRisks.length,
        by_type: riskByType,
      },
      action_summary: actionSections.summary,
    },
    explain: explainSummaries,
    actions: actionSections.actions,
    risks: {
      top_risks: limitedRisks,
      by_failure_mode: {
        zombie: limitedRisks.filter(r => r.risk_type === 'zombie'),
        stalled: limitedRisks.filter(r => r.risk_type === 'stalled'),
      },
    },
    forecast: buildForecastData(cohort.requisitions, cohort.candidates, []),
    velocity: buildVelocityData(cohort, stageMapping, undefined, now),
    sources: buildSourceData(cohort.candidates, metricFilters),
    capacity: buildCapacityData(users, cohort.requisitions),
    recruiter_performance: buildRecruiterPerformanceData(users, cohort, anonMaps),
    hiring_manager_ownership: buildHiringManagerOwnershipData(
      cohort.requisitions,
      users,
      anonMaps,
      // Only HMs with enough decisions to quote a latency (same floor as the HM tab).
      context.hmFriction?.filter(hm => (hm.feedbackSampleSize ?? 0) >= 5).map(hm => ({
        hm_id: hm.hmId,
        avg_latency_days: hm.feedbackLatencyMedian !== null ? hm.feedbackLatencyMedian / 24 : null,
      }))
    ),
    bottlenecks: context.deferBottlenecks ? PENDING_BOTTLENECKS : buildBottleneckData({
      snapshots, snapshotEvents, events: context.events || [], candidates: context.candidates, requisitions: cohort.requisitions, users,
      stageMapping, slaPolicies: resolveSlaPolicies(context.slaPolicies),
      dateRange: { start: startDate, end: endDate }, now,
    }),
    glossary: GLOSSARY,
  };
  return withOutreachSection(pack, outreach, anonMaps);
}

/**
 * The pack with its outreach section: Juicebox outreach over the same date
 * range, and capability_flags.has_outreach_data. Cheap, so /ask builds the
 * whole-dataset pack once and merges outreach on every outreach publish.
 * `anonMaps` must be the pack's own (buildAnonymizationMaps over the same
 * users and requisitions), so "Recruiter 3" is one person across the pack.
 * No summary: the pack as it was.
 */
export function withOutreachSection(
  pack: AskFactPack,
  outreach: OutreachSummary | null | undefined,
  anonMaps: AnonymizationMaps
): AskFactPack {
  if (!outreach) return pack;
  const section = buildOutreachPackSection(outreach, anonMaps);
  return {
    ...pack,
    meta: { ...pack.meta, capability_flags: { ...pack.meta.capability_flags, has_outreach_data: section.available } },
    outreach: section,
  };
}

/**
 * The pack with its Hiring Blueprint section (services/blueprint/blueprintSection):
 * what the page measured per role, so a hiring-plan question is answered with
 * the page's numbers. Merged on its own because it waits for the forecasting
 * benchmarks, which finish after the pack. No section: the pack as it was.
 */
export function withBlueprintSection(pack: AskFactPack, section: BlueprintPackSection | null | undefined): AskFactPack {
  if (!section) return pack;
  return { ...pack, blueprint: section };
}

/**
 * The bottleneck section buildSimpleFactPack would build for this context,
 * on its own: the same reqs (every master filter, recruiter by req owner),
 * window, SLA targets and clock. The browser's /ask builds the pack with
 * `deferBottlenecks` and adds this after first paint.
 */
export function buildSimpleBottlenecks(context: SimpleFactPackContext): BottleneckFactPack {
  const now = context.now ?? new Date();
  const metricFilters = resolveMetricFilters(
    context.filters?.dateRange
      ? { ...context.filters, dateRange: context.filters.dateRange }
      : { recruiterIds: context.filters?.recruiterIds, hiringManagerIds: context.filters?.hiringManagerIds, functions: context.filters?.functions, businessUnits: context.filters?.businessUnits, costCenters: context.filters?.costCenters, regions: context.filters?.regions },
    context.requisitions,
    context.candidates,
    now
  );
  return buildBottleneckData({
    snapshots: context.snapshots ?? [],
    snapshotEvents: context.snapshotEvents ?? [],
    events: context.events || [],
    candidates: context.candidates,
    requisitions: context.requisitions.filter(r => reqMatchesMetricFilters(r, metricFilters)),
    users: context.users,
    stageMapping: context.stageMapping ?? DEFAULT_CONFIG.stageMapping,
    slaPolicies: resolveSlaPolicies(context.slaPolicies),
    dateRange: { start: metricFilters.dateRange.startDate, end: metricFilters.dateRange.endDate },
    now,
  });
}

/** The pack with its bottleneck section (deferBottlenecks); unchanged while the section is not ready. */
export function withBottleneckSection(pack: AskFactPack, section: BottleneckFactPack | null | undefined): AskFactPack {
  if (!section) return pack;
  return { ...pack, bottlenecks: section };
}

// ─────────────────────────────────────────────────────────────
// Evidence ledger (client-side only; never part of the pack)
// ─────────────────────────────────────────────────────────────

/**
 * The ids each pack number was counted from, collected by the same
 * predicates and loops that produced the numbers. The pack goes to the model
 * and into exports, so it carries counts only; this ledger stays in the app,
 * and the assistant uses it to open the rows behind a number in the shared
 * evidence drawer (services/assistantEvidence.ts).
 */
export interface AskEvidenceLedger {
  /** Hires, offers, decisions and fill-time samples for control_tower.kpis. */
  outcomeIds: OutcomeIds;
  timeToHireIds: string[];
  /** Offers extended in the window that are neither accepted nor declined. */
  pendingOfferIds: string[];
  stalledReqIds: string[];
  zombieReqIds: string[];
  atRiskReqIds: string[];
  /** Open reqs in the cohort with no candidate record. */
  noCandidateReqIds: string[];
  openReqIds: string[];
  /** Days since the last candidate activity, per req, from the same assessment. */
  daysQuietByReq: Map<string, number | null>;
  activeCandidateIds: string[];
  /** Candidate ids per canonical stage (velocity.funnel[].stage). */
  funnelReached: Map<string, string[]>;
  /** Hire ids per YYYY-MM (velocity.hires_by_month[].month). */
  hiresByMonth: Map<string, string[]>;
  /** Candidate and hire ids per normalized channel (sources.*[].source_name). */
  sourceCandidates: Map<string, string[]>;
  sourceHires: Map<string, string[]>;
  /** Cohort candidate ids per req (risks.top_risks[].candidate_count counts these). */
  candidateIdsByReq: Map<string, string[]>;
  /** The window the counts were taken in. */
  window: { start: Date; end: Date };
}

/** Build the ledger over the same cohort buildSimpleFactPack uses. */
export function buildAskEvidenceLedger(context: SimpleFactPackContext): AskEvidenceLedger {
  const now = context.now ?? new Date();
  const { metricFilters, cohort } = simpleFactPackCohort(context, now);
  const ttf = calculateMedianTTF(cohort.candidates, cohort.candidateReqById, metricFilters);
  const accept = calculateAcceptRate(cohort.candidates, metricFilters);
  const health = computeReqHealth(cohort, now);
  const velocitySink: VelocitySink = { reached: new Map(), hiresByMonth: new Map() };
  buildVelocityData(cohort, context.stageMapping ?? DEFAULT_CONFIG.stageMapping, velocitySink, now);
  const sourceSink: SourceSink = { candidates: new Map(), hires: new Map() };
  buildSourceData(cohort.candidates, metricFilters, sourceSink);

  const withCandidates = new Set(cohort.candidates.map(c => c.req_id));
  const openReqs = cohort.requisitions.filter(isOpenReq);
  const candidateIdsByReq = new Map<string, string[]>();
  for (const c of cohort.candidates) {
    const list = candidateIdsByReq.get(c.req_id);
    if (list) list.push(c.candidate_id); else candidateIdsByReq.set(c.req_id, [c.candidate_id]);
  }
  const decided = new Set([...accept.ids.acceptedIds, ...accept.ids.declinedIds]);

  return {
    outcomeIds: {
      hireIds: ttf.ids.hireIds,
      offerIds: accept.ids.offerIds,
      acceptedOfferIds: accept.ids.acceptedIds,
      declinedOfferIds: accept.ids.declinedIds,
      timeToFillMeasuredIds: ttf.ids.measuredIds,
      timeToFillExcludedIds: ttf.ids.notMeasurableIds,
    },
    timeToHireIds: ttf.ids.timeToHireIds,
    pendingOfferIds: accept.ids.offerIds.filter(id => !decided.has(id)),
    stalledReqIds: health.stalled.map(a => a.reqId),
    zombieReqIds: health.zombies.map(a => a.reqId),
    atRiskReqIds: health.atRisk.map(a => a.reqId),
    noCandidateReqIds: openReqs.filter(r => !withCandidates.has(r.req_id)).map(r => r.req_id),
    openReqIds: openReqs.map(r => r.req_id),
    daysQuietByReq: new Map(health.assessments.map(a => [a.reqId, a.daysSinceLastActivity ?? null])),
    activeCandidateIds: forecastActiveCandidates(cohort.candidates).map(c => c.candidate_id),
    funnelReached: velocitySink.reached,
    hiresByMonth: velocitySink.hiresByMonth,
    sourceCandidates: sourceSink.candidates,
    sourceHires: sourceSink.hires,
    candidateIdsByReq,
    window: { start: metricFilters.dateRange.startDate, end: metricFilters.dateRange.endDate },
  };
}
