/**
 * recruiterProductivity — the counts behind the Productivity page (the
 * rebuilt Activity page): per recruiter and sourcer, per week and for the
 * team, over the master date range. The metrics worker builds it once per run
 * (Phase 9g); the page counts nothing itself.
 *
 * Measures (one rule each, shared with the surfaces they must agree with):
 *
 *   sourced      applications with a source credit (getSourceCreditId) whose
 *                channel shows sourcing (isSourcedCredit: Greenhouse source
 *                type Prospecting, a source named for sourcing, or a
 *                prospect), on in-scope reqs, dated by applied_at: the
 *                Sourcers report's adds. A credit on a job-board, career-site,
 *                agency, internal or referral application is whoever loaded
 *                or moved it, not sourcing (owner's rule, 2026-10-10). An add
 *                with no applied_at is in no period.
 *   screens      HELD loops at SCREEN: one interview counted once
 *                (loopKeysOf: one application's sittings at a stage that
 *                share a Greenhouse interview step or a local day) of the
 *                interviews classifyInterviewSittings calls completed or
 *                held, dated by the loop's first held sitting. A panel split
 *                over two days is one. The Overview's weekly held series
 *                count the same loops.
 *   hm_screens   held loops at HM_SCREEN.
 *   full_loops   held loops at ONSITE or FINAL, together.
 *   offers       offer_extended_at in the range (calculateOutcomeMetrics).
 *   hires        isEffectiveHire, hired_at in the range (buildHiringOutcomes).
 *
 * Credit:
 *   - A screen goes to whoever sat it (screenCreditOf over the visit's
 *     interviews, unioned): every recorded interviewer, else the organizer.
 *     A visit two people sat is on both rows and in the team total once.
 *   - HM screens, full loops, offers and hires go to a RECRUITER row by the
 *     application's credited recruiter (getCandidateRecruiterId), and to a
 *     SOURCER row by its source credit. Credited to someone without a
 *     recruiter row, or to no one, they land on Unattributed, so recruiter
 *     rows + Unattributed = the team total. A sourced candidate counts for
 *     both their sourcer and their recruiter; the team counts it once.
 *   - Sourced adds go to the row of the person the source credit names.
 *
 * Rows:
 *   - Recruiter: makeRecruiterRowFilter (actionable, owns any req), with a
 *     count in the period or an open in-scope req they own.
 *   - Sourcer: not a recruiter row, actionable, and one of:
 *       a. a sourced add (isSourcedCredit) on an in-scope req in the range:
 *          adds are the person's own work in the window;
 *       b. one of `sourcerIds`: the people Juicebox matched with outreach in
 *          the range, which the main thread holds and passes in;
 *       c. source-credited on a held HM screen or full loop, or on an offer
 *          or hire, counted in the range, and someone who sources: the
 *          store holds an application that shows sourcing credited to
 *          them, at any date (`establishedSourcerIds`, rule a's signal), or
 *          Juicebox matched them in this window (operator decision,
 *          2026-09-30). A quiet sourcing week must not take a hire earned
 *          from earlier sourcing off the board. A person whose credits are
 *          all referrals, or other channels (Other, job boards, Unknown),
 *          is a referrer or a helper, not a sourcer, and gets no row: their
 *          credited outcomes stay with the credited recruiter or on
 *          Unattributed. Who sources is asked of the store before the
 *          Sources filter, so picking a channel never changes who has a row.
 *     The recent weeks apply the same rules over their own window, with
 *     `recentSourcerIds` (outreach in those weeks) in place of `sourcerIds`,
 *     so who is credited for last week never moves with the master range.
 *   - Unattributed: the residual, only when no Recruiters filter is set.
 *   Under the master Recruiters filter the rows narrow to the selected
 *   people (a selected recruiter always keeps a row) and the team numbers
 *   are the distinct items credited to any of them. A selected person
 *   without a recruiter row who is source-credited on anything counted in
 *   the window (an add of any channel, a held HM screen or full loop, an
 *   offer, a hire) gets a sourcer row, so a selected person's credited
 *   outcomes never vanish (owner decision, 2026-09-30). The footnote counts
 *   (`notes`) narrow the same way, and carry the rows behind them.
 *   - One person, one row: PlatoVue records sharing an email are one person
 *     (samePersonIdsOf), keyed by their primary record (an active one, the
 *     recruiter record first); every rule above is asked of the person, and
 *     selecting any record selects them all. A person with a recruiter
 *     record and a sourcer record has a recruiter row, and the outcomes their
 *     sourcer record would have had a sourcer row for ride on it, so merging
 *     the records loses nothing either record showed on its own.
 *
 * Screen pass-through: a screen advanced when the candidate later entered HM
 * screen or a stage past it. A booking (INTERVIEW_SCHEDULED) names a stage
 * but reaches it only when the calendar calls the sitting held; a lapsed or
 * closed booking is not an advance.
 *
 * Time: the period is the master range, never before the data window, and
 * nothing dated after the clock (`asOf`, the run's heldAsOf) is held or an
 * add. Offers and hires count as the Overview counts them (operator
 * decision, 2026-09-29): every offer_extended_at and hired_at inside the
 * range, even after the clock, so weighted hires match the Overview's. The
 * weeks run through the counted-through day, so one dated after it is in the
 * team total and in no week (notes.afterCountedThrough holds them). A booking after the clock is "booked ahead": it
 * is shown only in this week's and next week's lines, when the range
 * includes the clock, and never counts as activity.
 *
 * Unknown is not 0: a held measure whose stage the loaded data records no
 * interview at is `recorded: false` (the page shows "—"). Stage-recorded is
 * asked of the full store (interviewStages and finalInterviewsRecorded,
 * passed by the main thread; for full loops FINAL counts too). Sourced is
 * unknown when no application in the store carries a source credit
 * (`notes.sourceCreditRecorded`).
 *
 * Whole-dataset work is cached per events array (the classification, the
 * screen maturity window, the per-candidate event index), so a filter-only
 * re-run in the worker (retained rows) only re-tallies.
 */

import { addDays, addWeeks, endOfDay, endOfWeek, startOfDay, startOfWeek } from 'date-fns';
import { EventType, type Candidate, type Event, type Requisition, type User } from '../types/entities';
import type { MetricFilters } from '../types/metrics';
import type { DashboardConfig } from '../types/config';
import {
  ATS_MEASURES,
  HELD_MEASURES,
  HELD_MEASURE_OF_STAGE,
  QUALITY_WEEKS,
  RECENT_WEEKS,
  UNATTRIBUTED_ROW_KEY,
  type AtsMeasure,
  type DownstreamMeasure,
  type HeldMeasure,
  type ItemList,
  type PassThrough,
  type ProductivityCadence,
  type ProductivityCell,
  type ProductivityItem,
  type ProductivityNoteRefs,
  type ProductivityQualityWeek,
  type ProductivityRecentWeek,
  type ProductivityRef,
  type ProductivityRow,
  type ProductivityRowKind,
  type ProductivityVisit,
  type ProductivityWeek,
  type RecruiterProductivityNotes,
  type RecruiterProductivityReport,
} from '../types/recruiterProductivityTypes';
import {
  heldCountsAt,
  bookedKitsOf,
  classifyInterviewSittings,
  groupLoops,
  heldUnknownReason,
  interviewStagesRecorded,
  isHeldStatus,
  loopKeysOf,
  sameKitSet,
  type CalendarVisit,
  type ClassifiedSitting,
  type InterviewStagesRecorded,
  type SittingRuleOptions,
} from './interviewCalendarService';
import { screenCreditOf, type ScreenCreditBasis, recruiterFormOf } from './enrichment/screenCredit';
import { isSourcedCredit, showsSourcing } from './enrichment/sourcedCredit';
import {
  getCandidateRecruiterId,
  getSourceCreditId,
  isEffectiveHire,
  isOpenReq,
  makeActionableRecruiterFilter,
  makeRecruiterRowFilter,
} from './enrichment/selectors';
import { matchesFilters as reqMatchesMetricFilters, screenAdvancedAfter, screenJudgedFrom, screenMaturityHoursFor } from './metricsFilterRules';
import { candidateMatchesSources } from './sourceFilter';
import { DEFAULT_ENRICHMENT_CONFIG, type SourceCategoryMapping } from '../types/enrichmentTypes';
import { isInOfferStageNotSent, isOutstandingOffer } from './outstandingOffersService';
import { buildActivityFollowUps, unplacedInterviewEvents, type InterviewClassification } from './activityFollowUps';
import { OUTREACH_NOT_NARROWED_FILTERS, outreachFilterScope, samePersonIdsOf } from './outreachService';
import { sameInterviewSteps, sittingRuleOptionsOf } from './interviewSteps';

// Re-exported: the rule moved to enrichment/sourcedCredit.ts (2026-10-10); callers that import it from here keep working.
export { showsSourcing } from './enrichment/sourcedCredit';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * What the main thread passes for the report beside the rows (the metrics
 * worker message's `productivity`): facts about the store before the source
 * filter, the people Juicebox matched with outreach in the range, and those
 * with outreach in the recent weeks (independent of the range).
 */
export interface ProductivityRunInputs {
  finalInterviewsRecorded?: boolean;
  sourceCreditRecorded?: boolean;
  /** establishedSourcerIdsOf over the store before the source filter (rule c). */
  establishedSourcerIds?: string[];
  /**
   * In place of `establishedSourcerIds`, so the main thread never walks the
   * store for them: the store's key (one per candidates array before the
   * source filter) and whether the rows sent are that store. The metrics
   * Worker works the ids out of rows that are the store and keeps them under
   * the key, then reads them back for a run on a source-filtered slice.
   * Ignored when `establishedSourcerIds` is given.
   */
  establishedSourcersOf?: { storeKey: number; rowsAreStore: boolean };
  sourcerIds?: string[];
  recentSourcerIds?: string[];
}

export interface RecruiterProductivityInput {
  /** Every requisition; the dimension filters scope them here. */
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
  filters: MetricFilters;
  /** complexityScores from the same metrics run (calculateAllComplexityScores), so weighted hires match Overview. */
  complexityScores: Map<string, number>;
  /** The run's clock (heldAsOf): the same clock the Overview's held series read. */
  asOf: Date;
  /** interviewStagesRecorded over the FULL store, before the source filter; omitted, the rows given are asked. */
  interviewStages?: InterviewStagesRecorded;
  /** bookedKitsOf over the FULL store, before the source filter (the never-booked rule); omitted, the rows given are asked. */
  bookedKits?: ReadonlySet<string>;
  /** finalInterviewsRecorded over the FULL store, before the source filter; omitted, the rows given are asked. */
  finalInterviewsRecorded?: boolean;
  /** Does any application in the FULL store carry a source credit? Omitted, the candidates given are asked. */
  sourceCreditRecorded?: boolean;
  /**
   * The people the FULL store, before the source filter, shows sourcing
   * (establishedSourcerIdsOf): rule c gives a sourcer row only to them and
   * to Juicebox people. Omitted, the candidates given are asked.
   */
  establishedSourcerIds?: readonly string[];
  /**
   * PlatoVue user ids Juicebox matched, with outreach in the range (the main
   * thread holds the outreach). Each actionable one without a recruiter row
   * gets a sourcer row.
   */
  sourcerIds?: readonly string[];
  /**
   * PlatoVue user ids Juicebox matched, with outreach in the recent weeks
   * (the RECENT_WEEKS weeks ending the clock's week), whatever the range.
   * Only the recent weeks' rows read them; omitted, no one is added there.
   */
  recentSourcerIds?: readonly string[];
  /** The admin data window's first whole day; the period never starts before it. */
  dataWindowStart?: Date | number | null;
  /** Events per candidate (the run's event index); omitted, grouped once per events array. */
  eventsByCandidate?: Map<string, Event[]>;
}

// ─────────────────────────────────────────────────────────────
// Per-dataset caches (keyed by array identity)
// ─────────────────────────────────────────────────────────────

export interface ClassificationEntry extends InterviewClassification {
  candidates: readonly Candidate[];
  /** The clock it was worked out at, and the first clock that could hold a different set (heldUntil). */
  at: number;
  until: number;
  /** Whether scorecard-only interviews stood as recorded sittings (config.countScorecardOnlyInterviews). */
  countScorecardOnly: boolean;
  /** The org zone recorded sittings were placed in (config.timezone). */
  timezone: string | undefined;
  /** The booked kits the never-booked rule read (undefined while scorecard-only interviews are off). */
  bookedKits: ReadonlySet<string> | undefined;
  /** The admin's step mapping the sittings were placed by (config.interviewSteps). */
  interviewSteps: SittingRuleOptions['interviewSteps'];
  /** The hours after its end a booked slot lapses (staleScheduledHours; undefined = the default). */
  staleScheduledHours: number | undefined;
  /** Some interview record is placed at FINAL. */
  finalRecorded: boolean;
  /** The bookings (INTERVIEW_SCHEDULED) the calendar calls held: the only bookings that reached their stage. */
  heldBookings: Set<Event>;
}

const CLASSIFICATION_CACHE = new WeakMap<readonly Event[], ClassificationEntry>();
const CANDIDATE_INDEX_CACHE = new WeakMap<readonly Candidate[], Map<string, Candidate>>();
const EVENTS_BY_CANDIDATE_CACHE = new WeakMap<readonly Event[], Map<string, Event[]>>();
/**
 * The screen maturity window per events array. It depends on the stage
 * mapping, compared by value (the worker receives a fresh, cloned config on
 * every run, so the mapping's identity never repeats); on the held bookings,
 * the classification's set (one object while that classification stands);
 * and on the clock, so it is reused for a later clock only until the next
 * stage entry is dated, the first moment a later clock could read another
 * set of entries. A clock set back works it out again. Only the latest entry
 * is kept.
 */
interface MaturityEntry {
  mappingKey: string;
  heldBookings: ReadonlySet<Event>;
  at: number;
  until: number;
  hours: number | null;
}
const MATURITY_CACHE = new WeakMap<readonly Event[], MaturityEntry>();

function candidateIndexOf(candidates: readonly Candidate[]): Map<string, Candidate> {
  let index = CANDIDATE_INDEX_CACHE.get(candidates);
  if (!index) {
    index = new Map(candidates.map(c => [c.candidate_id, c]));
    CANDIDATE_INDEX_CACHE.set(candidates, index);
  }
  return index;
}

/** Per candidates array, per mapping set (by value): who it shows sourcing. */
const ESTABLISHED_SOURCERS_CACHE = new WeakMap<readonly Candidate[], Map<string, ReadonlySet<string>>>();

/**
 * Who the data shows sourcing: every id credited on an application that
 * shows sourcing (showsSourcing), at any date and on any req. A referral, a
 * job-board applicant or an "Other" source someone is credited for is not
 * sourcing, so referrers and the hiring managers and coordinators Greenhouse
 * credits through generic sources stay out. Asked of the whole array, never
 * the range, so it is the same for every window; the main thread asks it of
 * the store before the source filter. `customMappings` as showsSourcing.
 */
export function establishedSourcerIdsOf(
  candidates: readonly Candidate[],
  customMappings: SourceCategoryMapping[] = DEFAULT_ENRICHMENT_CONFIG.sourceCategoryMappings,
): ReadonlySet<string> {
  let byMapping = ESTABLISHED_SOURCERS_CACHE.get(candidates);
  if (!byMapping) {
    byMapping = new Map();
    ESTABLISHED_SOURCERS_CACHE.set(candidates, byMapping);
  }
  const mappingKey = JSON.stringify(customMappings);
  let ids = byMapping.get(mappingKey);
  if (!ids) {
    const found = new Set<string>();
    for (const c of candidates) {
      const src = getSourceCreditId(c);
      if (src && !found.has(src) && showsSourcing(c, customMappings)) found.add(src);
    }
    ids = found;
    byMapping.set(mappingKey, ids);
  }
  return ids;
}

function eventsByCandidateOf(events: readonly Event[]): Map<string, Event[]> {
  let index = EVENTS_BY_CANDIDATE_CACHE.get(events);
  if (!index) {
    index = new Map();
    for (const e of events) {
      const list = index.get(e.candidate_id);
      if (list) list.push(e); else index.set(e.candidate_id, [e]);
    }
    EVENTS_BY_CANDIDATE_CACHE.set(events, index);
  }
  return index;
}

function maturityHoursOf(events: Event[], config: DashboardConfig, asOf: Date, heldBookings: ReadonlySet<Event>): number | null {
  const mappingKey = JSON.stringify(config.stageMapping ?? null);
  const at = asOf.getTime();
  const kept = MATURITY_CACHE.get(events);
  if (kept && kept.mappingKey === mappingKey && kept.heldBookings === heldBookings && at >= kept.at && at < kept.until) return kept.hours;
  const hours = screenMaturityHoursFor(events, config, asOf, heldBookings);
  let until = Infinity;
  for (const e of events) {
    const t = e.event_at.getTime();
    if (e.to_stage && t > at && t < until) until = t;
  }
  MATURITY_CACHE.set(events, { mappingKey, heldBookings, at, until, hours });
  return hours;
}

/**
 * The interview sittings of one event set at the clock, kept per events
 * array: reused while the candidates are the same array, the scorecard-only
 * switch is the same and the clock is before the first moment a later one
 * could hold a different set (classifyInterviewSittings' heldUntil), the rule
 * the weekly held series use. A clock set back works it out again, and so
 * do another set of booked kits (compared by content: the worker rebuilds
 * the set every run) or another stale window.
 */
export function productivityClassificationOf(events: Event[], candidates: Candidate[], asOf: Date, options: SittingRuleOptions = {}, staleScheduledHours?: number): ClassificationEntry {
  const at = asOf.getTime();
  const countScorecardOnly = options.countScorecardOnly ?? true;
  const timezone = options.timezone;
  // The never-booked rule is asked only while scorecard-only interviews count.
  const bookedKits = countScorecardOnly ? options.bookedKits ?? bookedKitsOf(events) : undefined;
  const interviewSteps = options.interviewSteps;
  const kept = CLASSIFICATION_CACHE.get(events);
  if (
    kept && kept.candidates === candidates && kept.countScorecardOnly === countScorecardOnly && kept.timezone === timezone
    && sameKitSet(kept.bookedKits, bookedKits) && sameInterviewSteps(kept.interviewSteps, interviewSteps)
    && kept.staleScheduledHours === staleScheduledHours && at >= kept.at && at < kept.until
  ) return kept;
  const byId = candidateIndexOf(candidates);
  const { sittings, heldUntil, heldBookings, ignoredEvents } = classifyInterviewSittings(events, id => byId.get(id), asOf, staleScheduledHours, { countScorecardOnly, timezone, bookedKits, interviewSteps });
  const entry: ClassificationEntry = {
    candidates,
    at,
    until: heldUntil,
    countScorecardOnly,
    timezone,
    bookedKits,
    interviewSteps,
    staleScheduledHours,
    sittings,
    unplacedEvents: unplacedInterviewEvents(events, sittings, ignoredEvents),
    finalRecorded: sittings.some(s => s.stage === 'FINAL'),
    // Bookings only: a recorded sitting (scorecard, no booking) is held too,
    // but it is no INTERVIEW_SCHEDULED event that reached its stage.
    heldBookings,
  };
  CLASSIFICATION_CACHE.set(events, entry);
  return entry;
}

// ─────────────────────────────────────────────────────────────
// Tallies
// ─────────────────────────────────────────────────────────────

const newCell = (): ProductivityCell => ({ count: 0, weighted: 0, ids: [] });
const newCells = (): Record<AtsMeasure, ProductivityCell> =>
  Object.fromEntries(ATS_MEASURES.map(m => [m, newCell()])) as Record<AtsMeasure, ProductivityCell>;
const newHeldCells = (): Record<HeldMeasure, ProductivityCell> =>
  Object.fromEntries(HELD_MEASURES.map(m => [m, newCell()])) as Record<HeldMeasure, ProductivityCell>;
const newPassThrough = (): PassThrough => ({ matured: 0, advanced: 0, pending: 0, advancedIds: [], missedIds: [], pendingIds: [] });

function addTo(cell: ProductivityCell, id: number, weight: number): void {
  cell.count += 1;
  cell.weighted += weight;
  cell.ids.push(id);
}

type PassOutcome = 'advanced' | 'missed' | 'pending';
function addPass(pt: PassThrough, id: number, outcome: PassOutcome): void {
  if (outcome === 'pending') { pt.pending += 1; pt.pendingIds.push(id); return; }
  pt.matured += 1;
  if (outcome === 'advanced') { pt.advanced += 1; pt.advancedIds.push(id); } else pt.missedIds.push(id);
}

const BASIS_RANK: Record<ScreenCreditBasis, number> = { none: 0, organizer: 1, interviewer: 2 };

interface VisitDraft {
  visit: ProductivityVisit;
  measure: HeldMeasure;
  keys: string[];
  /** The rows it is on in the recent weeks, credited by who is eligible there (not the range's rows). */
  recentKeys: string[];
}

interface ItemDraft {
  list: ItemList;
  item: ProductivityItem;
  keys: string[];
  /** The rows it is on in the recent weeks. */
  recentKeys: string[];
}

// ─────────────────────────────────────────────────────────────
// Main entry
// ─────────────────────────────────────────────────────────────

export function measureRecruiterProductivity(input: RecruiterProductivityInput): RecruiterProductivityReport {
  const { requisitions, candidates, events, users, config, filters, complexityScores, asOf } = input;
  const mapping = config.stageMapping;
  const asOfMs = asOf.getTime();

  // ── Period ───────────────────────────────────────────────
  const windowStartMs = input.dataWindowStart == null ? null : +input.dataWindowStart;
  const rangeStart = Math.max(filters.dateRange.startDate.getTime(), windowStartMs ?? -Infinity);
  const rangeEnd = filters.dateRange.endDate.getTime();
  const countedThrough = Math.min(rangeEnd, endOfDay(asOf).getTime());
  /** The last instant anything is counted at: nothing after the clock is. */
  const bound = Math.min(rangeEnd, asOfMs);
  const inPeriod = (ms: number | null): ms is number => ms !== null && ms >= rangeStart && ms <= bound;
  /** Offers and hires: anywhere in the range, after the clock too, as the Overview counts them. */
  const inRange = (ms: number | null): ms is number => ms !== null && ms >= rangeStart && ms <= rangeEnd;

  // "This week" and "next week" only when the range includes the clock.
  const cadenceOn = rangeStart <= asOfMs && asOfMs <= rangeEnd;
  const thisWeekStart = startOfWeek(asOf).getTime();
  const thisWeekEnd = endOfWeek(asOf).getTime();
  const nextWeekStartDate = addWeeks(startOfWeek(asOf), 1);
  const nextWeekStart = nextWeekStartDate.getTime();
  const nextWeekEnd = endOfWeek(nextWeekStartDate).getTime();
  const inThisWeekSoFar = (ms: number | null): ms is number => cadenceOn && ms !== null && ms >= thisWeekStart && ms <= asOfMs;
  // The week-to-week view: the RECENT_WEEKS weeks ending this week, to the
  // clock, whatever the range (the data window can cut the oldest short).
  const recentFirstWeek = addWeeks(startOfWeek(asOf), -(RECENT_WEEKS - 1)).getTime();
  const recentStart = Math.max(recentFirstWeek, windowStartMs ?? -Infinity);
  const inRecent = (ms: number | null): ms is number => ms !== null && ms >= recentStart && ms <= asOfMs;
  // The quality section's window: the QUALITY_WEEKS weeks ending this week,
  // whatever the range, so its rates have weeks old enough to judge.
  const qualityFirstWeek = addWeeks(startOfWeek(asOf), -(QUALITY_WEEKS - 1)).getTime();
  const qualityStart = Math.max(qualityFirstWeek, windowStartMs ?? -Infinity);
  const inQuality = (ms: number | null): ms is number => ms !== null && ms >= qualityStart && ms <= asOfMs;

  // ── Scope ────────────────────────────────────────────────
  // The Recruiters filter picks rows, not whose req a sitting or an add sat on.
  const scopeFilter: MetricFilters = { ...filters, recruiterIds: undefined };
  const reqById = new Map<string, Requisition>();
  for (const r of requisitions) if (reqMatchesMetricFilters(r, scopeFilter)) reqById.set(r.req_id, r);
  const weightOf = (reqId: string): number => complexityScores.get(reqId) || 1;
  // One person, one row. PlatoVue records that share an email are one person
  // (samePersonIdsOf, the rule Juicebox outreach is matched by), and every
  // row is keyed by the person's primary record. Items and visits keep the
  // id the ATS credited; only the row they land on is the person's, so a hire
  // credited to either record sits on one row, the team counts it once, and
  // selecting either record selects the person.
  const samePerson = samePersonIdsOf(users);
  const personOf = (id: string | null | undefined): string | null => (id ? samePerson.personOf(id) : null);
  const selection = filters.recruiterIds?.length ? new Set(filters.recruiterIds.map(id => samePerson.personOf(id))) : null;
  /** Req-level footnotes narrow to the selected people's own reqs, as the follow-ups do. */
  const ownedBySelection = (reqId: string): boolean => !selection || selection.has(personOf(reqById.get(reqId)?.recruiter_id) as string);
  /** The reqs whose weight falls back to 1: no complexity score (weightOf's `|| 1`). */
  const unscoredReqIds: string[] = [];
  for (const r of reqById.values()) {
    if (ownedBySelection(r.req_id) && !complexityScores.get(r.req_id)) unscoredReqIds.push(r.req_id);
  }

  const isRecruiterRow = makeRecruiterRowFilter(users, requisitions);
  const isActionable = makeActionableRecruiterFilter(users);
  // Asked of the person: any record that qualifies qualifies them, so a
  // departed old record does not take the row from the active one, and a
  // person whose every record is departed or a placeholder still gets none.
  const isRecruiterRowPerson = (person: string) => samePerson.idsOf(person).some(isRecruiterRow);
  const isActionablePerson = (person: string) => samePerson.idsOf(person).some(isActionable);
  const candidateById = candidateIndexOf(candidates);
  const eventsByCandidate = input.eventsByCandidate ?? eventsByCandidateOf(events);

  // ── Stages the data records interviews at ────────────────
  // The saved org config is not merged with defaults key by key, so unset means on.
  const sittingOptions: SittingRuleOptions = sittingRuleOptionsOf(config, input.bookedKits);
  const classification = productivityClassificationOf(events, candidates, asOf, sittingOptions);
  const stages = input.interviewStages ?? interviewStagesRecorded(events, sittingOptions);
  const recorded: Record<HeldMeasure, boolean> = {
    screens: stages.SCREEN,
    hm_screens: stages.HM_SCREEN,
    full_loops: stages.ONSITE || (input.finalInterviewsRecorded ?? classification.finalRecorded),
  };
  const unknownNote = heldUnknownReason(
    { SCREEN: recorded.screens, HM_SCREEN: recorded.hm_screens, ONSITE: recorded.full_loops },
    { SCREEN: 'Screens', HM_SCREEN: 'HM screens', ONSITE: 'Full loops' },
  );

  // ── Loops: held (period and this week so far), booked ahead (this and next week) ──
  // One interview counts once (loopKeysOf): its sittings share a Greenhouse
  // interview step or a day, and it is dated by its first sitting. Every held
  // sitting up to the clock is grouped, not only those in the windows, so a
  // loop begun before a window belongs to the period of its first sitting and
  // is in no later one.
  const heldFrom = Math.min(cadenceOn ? Math.min(rangeStart, thisWeekStart) : rangeStart, recentStart, qualityStart);
  const heldUntil = asOfMs;
  const heldSittings: ClassifiedSitting[] = [];
  const bookedSittings: ClassifiedSitting[] = [];
  for (const s of classification.sittings) {
    if (!reqById.has(s.reqId)) continue;
    const start = s.startedAt.getTime();
    if (isHeldStatus(s.status)) {
      if (heldCountsAt(s, heldUntil) <= heldUntil) heldSittings.push(s);
    } else if (cadenceOn && s.status === 'booked' && start > asOfMs && start <= nextWeekEnd) {
      bookedSittings.push(s);
    }
  }
  // Held loops are keyed from held sittings only: a future booking that
  // shares a day with two held steps must not merge loops already counted.
  const allHeldLoops = groupLoops(heldSittings);
  const heldVisits = allHeldLoops.filter(v => v.startedAt.getTime() >= heldFrom);
  // A booked sitting of an interview already held (a later slot of its step,
  // or the rest of its day) is part of that held loop, not a booking of its
  // own: keyed together, any booked group that reaches a held sitting drops.
  const withBookings = loopKeysOf([...heldSittings, ...bookedSittings]);
  const heldRoots = new Set(heldSittings.map(s => withBookings.get(s)));
  const bookedVisits = groupLoops(bookedSittings.filter(s => !heldRoots.has(withBookings.get(s))), withBookings);

  const visitOf = (v: CalendarVisit<ClassifiedSitting>, state: 'held' | 'booked'): ProductivityVisit => {
    const req = reqById.get(v.first.reqId) as Requisition;
    const c = candidateById.get(v.first.candidateId);
    let creditIds: string[];
    let creditBasis: ProductivityVisit['creditBasis'];
    if (v.stage === 'SCREEN') {
      const ids = new Set<string>();
      let basis: ScreenCreditBasis = 'none';
      for (const iv of v.interviews) {
        // A screen recorded by scorecard only: the card names its interviewer
        // (HM form); the card's event has no panel for screenCreditOf to read.
        const credit = iv.status === 'recorded'
          ? { performerIds: iv.interviewerIds.map(recruiterFormOf), basis: 'interviewer' as ScreenCreditBasis }
          : screenCreditOf(iv.event);
        for (const id of credit.performerIds) ids.add(id);
        if (BASIS_RANK[credit.basis] > BASIS_RANK[basis]) basis = credit.basis;
      }
      creditIds = [...ids];
      creditBasis = basis;
    } else {
      const rid = getCandidateRecruiterId(c ?? {}, req);
      creditIds = rid ? [rid] : [];
      creditBasis = 'credited_recruiter';
    }
    return {
      key: v.key,
      candidateId: v.first.candidateId,
      reqId: v.first.reqId,
      stage: v.stage,
      startedAt: v.startedAt.getTime(),
      state,
      interviews: v.interviews.map(iv => ({
        eventId: iv.event.event_id,
        startedAt: iv.startedAt.getTime(),
        endedAt: iv.endedAt ? iv.endedAt.getTime() : null,
        kit: iv.kit,
        status: iv.status,
        interviewerIds: iv.interviewerIds,
      })),
      creditIds,
      creditBasis,
      sourceCreditId: c ? getSourceCreditId(c) : null,
      weight: weightOf(v.first.reqId),
    };
  };
  const visits: ProductivityVisit[] = [
    ...heldVisits.map(v => visitOf(v, 'held')),
    ...bookedVisits.map(v => visitOf(v, 'booked')),
  ];

  // ── Items: one pass over the candidates ──────────────────
  const itemDrafts: Array<{ list: ItemList; item: ProductivityItem }> = [];
  /** Footnote items, kept with their credit until the rows are known (a selection narrows them). */
  type NoteList = 'offersWithoutDate' | 'sourcedWithoutAddDate' | 'sourcedUncreditedChannelSourced';
  const noteDrafts: Array<{ list: NoteList; item: ProductivityItem }> = [];
  /** Source credits on Sourced-channel adds, with when they were added: who may have a sourcer row in a window (rule a). */
  const sourcedChannelCredit: Array<{ id: string; at: number }> = [];
  const ms = (d: Date | null | undefined): number | null => (d ? d.getTime() : null);
  // Asked of every candidate given, not only those in scope: a data set with
  // no source credit anywhere cannot say who sourced whom (Sourced is unknown).
  let sourceCreditSeen = input.sourceCreditRecorded ?? false;

  for (const c of candidates) {
    if (!sourceCreditSeen && getSourceCreditId(c)) sourceCreditSeen = true;
    const req = reqById.get(c.req_id);
    if (!req || !candidateMatchesSources(c, filters.sources)) continue;
    const src = getSourceCreditId(c);
    const credited = getCandidateRecruiterId(c, req);
    const weight = weightOf(c.req_id);
    const item = (at: number | null, creditId: string | null): ProductivityItem =>
      ({ candidateId: c.candidate_id, reqId: c.req_id, at, creditId, sourceCreditId: src, weight });

    const applied = ms(c.applied_at);
    // A sourced add is credited to someone AND on a channel that shows
    // sourcing (enrichment/sourcedCredit.ts, shared with the Sourcers page).
    // Greenhouse also credits whoever loaded or moved a job-board, career-site,
    // agency or internal application, and the referrer on a referral: those
    // credits are not sourcing. Their outcomes still carry the credit: a hire
    // is theirs when they are selected.
    if (isSourcedCredit(c)) {
      if (applied === null) noteDrafts.push({ list: 'sourcedWithoutAddDate', item: item(null, src) });
      else if (inPeriod(applied) || inRecent(applied)) {
        itemDrafts.push({ list: 'sourced', item: item(applied, src) });
        sourcedChannelCredit.push({ id: src as string, at: applied });
      }
    } else if (!src && inPeriod(applied) && showsSourcing(c)) {
      noteDrafts.push({ list: 'sourcedUncreditedChannelSourced', item: item(applied, credited) });
    }

    const extended = ms(c.offer_extended_at);
    if (extended !== null) {
      if (inRange(extended) || inThisWeekSoFar(extended) || inRecent(extended)) itemDrafts.push({ list: 'offers', item: item(extended, credited) });
    } else {
      // An offer decided in the range with no extended date: in no period, named.
      const accepted = ms(c.offer_accepted_at);
      const declined = ms(c.offer_declined_at);
      const decided = inRange(accepted) ? accepted : inRange(declined) ? declined : null;
      if (decided !== null) noteDrafts.push({ list: 'offersWithoutDate', item: item(decided, credited) });
    }

    const hired = ms(c.hired_at);
    if (hired !== null && isEffectiveHire(c) && (inRange(hired) || inThisWeekSoFar(hired) || inRecent(hired))) {
      itemDrafts.push({ list: 'hires', item: item(hired, credited) });
    }

    // As of the clock.
    if (extended !== null && extended <= asOfMs && isOutstandingOffer(c)) {
      itemDrafts.push({ list: 'waiting', item: item(extended, credited) });
    } else if (isInOfferStageNotSent(c, mapping)) {
      itemDrafts.push({ list: 'notSent', item: item(ms(c.current_stage_entered_at), credited) });
    }
  }

  const unplacedRefs: ProductivityRef[] = [];
  for (const e of classification.unplacedEvents) {
    const at = e.event_at.getTime();
    if (reqById.has(e.req_id) && inPeriod(at) && ownedBySelection(e.req_id)) {
      unplacedRefs.push({ candidateId: e.candidate_id, at, eventId: e.event_id });
    }
  }

  // ── Who gets a row ───────────────────────────────────────
  // The range's rows and the recent weeks' rows follow the same rules, each
  // over its own window: the recent weeks are fixed to the clock, so who is
  // credited for them must not move when only the master range does.
  const openOwned = new Map<string, string[]>();
  for (const r of reqById.values()) {
    const owner = personOf(r.recruiter_id);
    if (!isOpenReq(r) || !owner) continue;
    const owned = openOwned.get(owner);
    if (owned) owned.push(r.req_id);
    else openOwned.set(owner, [r.req_id]);
  }
  // Rule c's "someone who sources", asked of the store before the source
  // filter when the main thread passes it (else of every candidate given),
  // at any date, so the same people qualify in the range and in the recent
  // weeks, whatever channel is picked.
  const established = new Set(
    [...(input.establishedSourcerIds ?? establishedSourcerIdsOf(candidates))].map(id => samePerson.personOf(id)),
  );
  type RowKinds = Map<string, Exclude<ProductivityRowKind, 'unattributed'>>;
  /**
   * Records whose source credits ride on their person's recruiter row: the
   * sourcer record of someone who also has a recruiter record. On its own it
   * would have had a sourcer row (the rules below); merged into the person,
   * whose row is a recruiter row, its outcomes would otherwise be on no row
   * of theirs, since a recruiter row takes downstream outcomes only as the
   * credited recruiter. A recruiter record's own source credits on another
   * recruiter's req stay where they were, on that recruiter's row.
   */
  type CarriedSourcing = Set<string>;
  const rowKindsFor = (
    inAdds: (ms: number | null) => boolean,
    inOutcomes: (ms: number | null) => boolean,
    juiceboxIds: readonly string[],
    carried: CarriedSourcing,
    withNotes: boolean,
  ): RowKinds => {
    const kinds: RowKinds = new Map();
    // Each takes the id the ATS credited and gives the row to its person.
    const touch = (id: string | null | undefined) => {
      const person = personOf(id);
      if (person && !kinds.has(person) && isRecruiterRowPerson(person)) kinds.set(person, 'recruiter');
    };
    const sourcer = (id: string | null | undefined) => {
      const person = personOf(id);
      if (!id || !person || !isActionablePerson(person)) return;
      if (!isRecruiterRowPerson(person)) {
        if (!kinds.has(person)) kinds.set(person, 'sourcer');
      } else if (!isRecruiterRow(id)) {
        // Their sourcer record earned a sourcer row; it rides on the
        // recruiter row, which they get even with no recruiter work here.
        carried.add(id);
        kinds.set(person, 'recruiter');
      }
    };
    // Juicebox people need no check here: rule b gave them their row already.
    const creditedSourcer = (id: string | null | undefined) => {
      const person = personOf(id);
      if (person && established.has(person)) sourcer(id);
    };
    for (const id of openOwned.keys()) touch(id);
    for (const v of visits) {
      if (v.state !== 'held' || !inAdds(v.startedAt)) continue;
      if (v.stage === 'SCREEN') v.creditIds.forEach(touch); else touch(v.creditIds[0]);
    }
    for (const d of itemDrafts) {
      if ((d.list === 'sourced' && inAdds(d.item.at)) || ((d.list === 'offers' || d.list === 'hires') && inOutcomes(d.item.at))) touch(d.item.creditId);
    }
    for (const { id, at } of sourcedChannelCredit) if (inAdds(at)) sourcer(id);
    // People Juicebox matched with outreach in this window (rule b).
    for (const id of juiceboxIds) sourcer(id);
    // Source-credited outcomes counted in this window (rule c). A req owner
    // credited as source keeps their recruiter row (sourcer() skips them).
    for (const v of visits) {
      if (v.state === 'held' && v.stage !== 'SCREEN' && inAdds(v.startedAt)) creditedSourcer(v.sourceCreditId);
    }
    for (const d of itemDrafts) {
      if ((d.list === 'offers' || d.list === 'hires') && inOutcomes(d.item.at)) creditedSourcer(d.item.sourceCreditId);
    }
    if (selection) {
      // A selection is the explicit ask (owner decision, 2026-09-30): a
      // selected person's credited outcomes never vanish. So a selected
      // person without a recruiter row who is source-credited on anything
      // counted in this window (a sourced add, a held HM screen or full
      // loop, an offer, a hire) gets a sourcer row, whatever the channel of
      // the outcome and whether or not the data shows them sourcing. The
      // board without a selection keeps rules a to c, so referrers stay off it.
      const selectedSourcer = (id: string | null | undefined) => {
        const person = personOf(id);
        if (person && selection.has(person)) sourcer(id);
      };
      for (const d of itemDrafts) {
        if (d.list === 'sourced' && inAdds(d.item.at)) selectedSourcer(d.item.creditId);
        else if ((d.list === 'offers' || d.list === 'hires') && inOutcomes(d.item.at)) selectedSourcer(d.item.sourceCreditId);
      }
      for (const v of visits) {
        if (v.state === 'held' && v.stage !== 'SCREEN' && inAdds(v.startedAt)) selectedSourcer(v.sourceCreditId);
      }
      // The range's footnotes count only what a row holds: an add with no
      // add date, or an offer decided in the range with no extended date,
      // credited to a selected person stays in their footnote.
      if (withNotes) {
        for (const d of noteDrafts) {
          if (d.list === 'sourcedWithoutAddDate') selectedSourcer(d.item.creditId);
          else if (d.list === 'offersWithoutDate') selectedSourcer(d.item.sourceCreditId);
        }
      }
      for (const id of [...kinds.keys()]) if (!selection.has(id)) kinds.delete(id);
      // A selected recruiter keeps a row, quiet or not: single-recruiter mode.
      for (const id of selection) if (!kinds.has(id) && isRecruiterRowPerson(id)) kinds.set(id, 'recruiter');
    }
    return kinds;
  };
  const rowCarried: CarriedSourcing = new Set();
  const recentCarried: CarriedSourcing = new Set();
  const rowKind = rowKindsFor(inPeriod, inRange, input.sourcerIds ?? [], rowCarried, true);
  // The recent weeks take their own Juicebox people: the range's would make
  // last week's credit depend on the range picked.
  const recentKind = rowKindsFor(inRecent, inRecent, input.recentSourcerIds ?? [], recentCarried, false);
  // Under a selection the quality window credits screens by its own window,
  // as the recent weeks do; without one every screen is the team's.
  const qualityKind = selection ? rowKindsFor(inQuality, inQuality, input.recentSourcerIds ?? [], new Set(), false) : null;
  const residual = selection ? null : UNATTRIBUTED_ROW_KEY;

  /** The row an item or visit is on by its source credit: a sourcer row, or a recruiter row that carries that record. */
  const sourceRowIn = (kinds: RowKinds, carried: CarriedSourcing) => (sourceCreditId: string | null): string | null => {
    const person = personOf(sourceCreditId);
    if (!person) return null;
    const kind = kinds.get(person);
    return kind === 'sourcer' || (kind === 'recruiter' && carried.has(sourceCreditId as string)) ? person : null;
  };
  const rowBySource = sourceRowIn(rowKind, rowCarried);
  /** Rows a downstream item or visit is on: its credited recruiter's (else the residual) and its sourcer's. */
  const downstreamKeysIn = (kinds: RowKinds, carried: CarriedSourcing) => {
    const bySource = sourceRowIn(kinds, carried);
    return (creditId: string | null, sourceCreditId: string | null): string[] => {
      const keys: string[] = [];
      const recruiter = personOf(creditId);
      if (recruiter && kinds.get(recruiter) === 'recruiter') keys.push(recruiter);
      else if (residual) keys.push(residual);
      const sourcer = bySource(sourceCreditId);
      if (sourcer && !keys.includes(sourcer)) keys.push(sourcer);
      return keys;
    };
  };
  /** The downstream note: an item a source credit puts on a row besides its recruiter's. */
  const onSourcingRow = (creditId: string | null, sourceCreditId: string | null): boolean => {
    const sourcer = rowBySource(sourceCreditId);
    if (!sourcer) return false;
    const recruiter = personOf(creditId);
    return !(recruiter === sourcer && rowKind.get(recruiter) === 'recruiter');
  };
  const screenKeysIn = (kinds: RowKinds) => (creditIds: string[]): string[] => {
    // Two records of one person who both sat it: one row.
    const keys = [...new Set(creditIds.map(id => samePerson.personOf(id)))].filter(person => kinds.has(person));
    if (keys.length === 0 && residual) keys.push(residual);
    return keys;
  };
  /** Rows a sourced add is on: its source credit's row, else the residual. */
  const sourcedKeysIn = (kinds: RowKinds) => (creditId: string | null): string[] => {
    const person = personOf(creditId);
    return person && kinds.has(person) ? [person] : residual ? [residual] : [];
  };
  const downstreamKeys = downstreamKeysIn(rowKind, rowCarried);
  const screenKeys = screenKeysIn(rowKind);
  const sourcedKeys = sourcedKeysIn(rowKind);
  const recentDownstreamKeys = downstreamKeysIn(recentKind, recentCarried);
  const recentScreenKeys = screenKeysIn(recentKind);
  const recentSourcedKeys = sourcedKeysIn(recentKind);
  const qualityScreenKeys = qualityKind ? screenKeysIn(qualityKind) : null;

  // ── Footnotes: the items in view, as the counts they explain ─
  const refs: ProductivityNoteRefs = {
    offersWithoutDate: [],
    sourcedWithoutAddDate: [],
    sourcedUncreditedChannelSourced: [],
    unplacedInterviews: unplacedRefs,
    screensWithoutRowCredit: [],
    screensMultiCredited: [],
    unscoredReqIds,
  };
  for (const { list, item } of noteDrafts) {
    // Under the Recruiters filter an item credited to nobody selected is outside the view.
    const keys = list === 'sourcedWithoutAddDate' ? sourcedKeys(item.creditId) : downstreamKeys(item.creditId, item.sourceCreditId);
    if (keys.length > 0) refs[list].push({ candidateId: item.candidateId, at: item.at });
  }
  const afterCountedThrough = { offers: newCell(), hires: newCell() };
  const notes: RecruiterProductivityNotes = {
    offersWithoutDate: refs.offersWithoutDate.length,
    sourcedWithoutAddDate: refs.sourcedWithoutAddDate.length,
    unplacedInterviews: refs.unplacedInterviews.length,
    screensWithoutRowCredit: 0,
    screensMultiCredited: 0,
    sourcedUncreditedChannelSourced: refs.sourcedUncreditedChannelSourced.length,
    downstreamOnSourcerRows: { hm_screens: 0, full_loops: 0, offers: 0, hires: 0 },
    afterCountedThrough,
    refs,
    sourceCreditRecorded: sourceCreditSeen,
  };

  // ── Rows, team, weeks ────────────────────────────────────
  const rowAcc = new Map<string, ProductivityRow>();
  const rowOf = (key: string): ProductivityRow => {
    let row = rowAcc.get(key);
    if (!row) {
      const kind: ProductivityRowKind = key === UNATTRIBUTED_ROW_KEY ? 'unattributed' : (rowKind.get(key) as ProductivityRowKind);
      row = { key, kind, openReqsOwned: 0, openReqIds: [], cells: newCells(), screenPassThrough: newPassThrough() };
      const records = samePerson.idsOf(key);
      if (records.length > 1) row.userIds = [...records];
      rowAcc.set(key, row);
    }
    return row;
  };
  for (const id of rowKind.keys()) rowOf(id);

  const team = newCells();
  const teamPass = newPassThrough();

  const weeks: ProductivityWeek[] = [];
  const weekIndex = new Map<number, number>();
  if (rangeStart <= countedThrough) {
    const firstDay = startOfDay(new Date(rangeStart)).getTime();
    for (let w = startOfWeek(new Date(rangeStart)); w.getTime() <= countedThrough; w = addWeeks(w, 1)) {
      let daysInRange = 0;
      for (let i = 0; i < 7; i++) {
        const day = addDays(w, i).getTime();
        if (day >= firstDay && day <= countedThrough) daysInRange += 1;
      }
      weekIndex.set(w.getTime(), weeks.length);
      weeks.push({ start: w.getTime(), end: endOfWeek(w).getTime(), daysInRange, cells: newCells(), screenPassThrough: newPassThrough() });
    }
  }
  const weekOf = (at: number): ProductivityWeek | undefined => {
    const i = weekIndex.get(startOfWeek(new Date(at)).getTime());
    return i === undefined ? undefined : weeks[i];
  };

  const recentWeeks: ProductivityRecentWeek[] = [];
  const recentIndex = new Map<number, number>();
  {
    const lastDay = endOfDay(asOf).getTime();
    for (let w = new Date(recentFirstWeek); w.getTime() <= asOfMs; w = addWeeks(w, 1)) {
      let daysCounted = 0;
      for (let i = 0; i < 7; i++) {
        const day = addDays(w, i).getTime();
        if (day + DAY_MS - 1 >= recentStart && day <= lastDay) daysCounted += 1;
      }
      recentIndex.set(w.getTime(), recentWeeks.length);
      recentWeeks.push({ start: w.getTime(), end: endOfWeek(w).getTime(), daysCounted, cells: newCells(), toDate: newCells(), rows: {} });
    }
  }
  const qualityWeeks: ProductivityQualityWeek[] = [];
  const qualityIndex = new Map<number, number>();
  {
    const lastDay = endOfDay(asOf).getTime();
    for (let w = new Date(qualityFirstWeek); w.getTime() <= asOfMs; w = addWeeks(w, 1)) {
      let daysCounted = 0;
      for (let i = 0; i < 7; i++) {
        const day = addDays(w, i).getTime();
        if (day + DAY_MS - 1 >= qualityStart && day <= lastDay) daysCounted += 1;
      }
      qualityIndex.set(w.getTime(), qualityWeeks.length);
      qualityWeeks.push({ start: w.getTime(), end: endOfWeek(w).getTime(), daysCounted, screenPassThrough: newPassThrough() });
    }
  }

  /** Adds one counted thing to its recent week, for the team and for each row it is on. */
  const addRecent = (at: number, measure: AtsMeasure, keys: string[], id: number, weight: number): void => {
    const i = recentIndex.get(startOfWeek(new Date(at)).getTime());
    if (i === undefined) return;
    const week = recentWeeks[i];
    addTo(week.cells[measure], id, weight);
    // As far into its week as the clock is into this one, so a week under
    // way is compared with the same days of an earlier week.
    if (at - week.start <= asOfMs - thisWeekStart) addTo(week.toDate[measure], id, weight);
    for (const key of keys) addTo((week.rows[key] ??= newCells())[measure], id, weight);
  };

  const cadence: ProductivityCadence | null = cadenceOn
    ? {
        thisWeek: { start: thisWeekStart, end: thisWeekEnd, held: newHeldCells(), bookedAhead: newHeldCells(), offers: newCell(), hires: newCell() },
        nextWeek: { start: nextWeekStart, end: nextWeekEnd, booked: newHeldCells() },
      }
    : null;

  // Calibrated by the same rule it judges with: entries up to the clock, and
  // a booking only once held.
  const maturityHours = maturityHoursOf(events, config, asOf, classification.heldBookings);
  /** A booking reached its stage only when the calendar calls it held; a lapsed or closed one did not. */
  const reachedStage = (e: Event): boolean => e.event_type !== EventType.INTERVIEW_SCHEDULED || classification.heldBookings.has(e);
  const passOf = (v: ProductivityVisit): PassOutcome => {
    if (maturityHours === null || v.startedAt + maturityHours * HOUR_MS > asOfMs) return 'pending';
    // A screen recorded by scorecard only is judged from the start of its day (screenJudgedFrom).
    const firstRecorded = v.interviews.find(iv => iv.startedAt === v.startedAt)?.status === 'recorded';
    return screenAdvancedAfter(eventsByCandidate.get(v.candidateId) ?? [], screenJudgedFrom(new Date(v.startedAt), firstRecorded), mapping, asOf, reachedStage) ? 'advanced' : 'missed';
  };

  // Visits: the report carries only those a count points at.
  const reportVisits: ProductivityVisit[] = [];
  const visitDrafts: VisitDraft[] = visits.map(visit => {
    const measure = HELD_MEASURE_OF_STAGE[visit.stage];
    const keys = measure === 'screens' ? screenKeys(visit.creditIds) : downstreamKeys(visit.creditIds[0] ?? null, visit.sourceCreditId);
    const recentKeys = measure === 'screens' ? recentScreenKeys(visit.creditIds) : recentDownstreamKeys(visit.creditIds[0] ?? null, visit.sourceCreditId);
    return { visit, measure, keys, recentKeys };
  });
  for (const { visit, measure, keys, recentKeys } of visitDrafts) {
    // Under the Recruiters filter a visit credited to nobody selected is outside the view.
    const inView = keys.length > 0;
    // When a held visit counts: its start, or the clock for an interview
    // recorded by a card naming today, held from midnight while its
    // placeholder noon is still ahead (heldCountsAt, the gate above).
    const at = visit.state === 'held' ? Math.min(visit.startedAt, asOfMs) : visit.startedAt;
    const period = inView && visit.state === 'held' && inPeriod(at);
    const soFar = inView && visit.state === 'held' && inThisWeekSoFar(at);
    const aheadThisWeek = inView && cadence && visit.state === 'booked' && visit.startedAt <= thisWeekEnd;
    const nextWeek = inView && cadence && visit.state === 'booked' && visit.startedAt >= nextWeekStart;
    const recent = recentKeys.length > 0 && visit.state === 'held' && inRecent(at);
    const quality = measure === 'screens' && visit.state === 'held' && inQuality(at)
      && (!qualityScreenKeys || qualityScreenKeys(visit.creditIds).length > 0);
    if (!period && !soFar && !aheadThisWeek && !nextWeek && !recent && !quality) continue;
    const id = reportVisits.length;
    reportVisits.push(visit);
    const w = visit.weight;
    if (recent) addRecent(at, measure, recentKeys, id, w);
    if (quality) {
      const index = qualityIndex.get(startOfWeek(new Date(at)).getTime());
      if (index !== undefined) addPass(qualityWeeks[index].screenPassThrough, id, passOf(visit));
    }
    if (period) {
      addTo(team[measure], id, w);
      const week = weekOf(at);
      if (week) addTo(week.cells[measure], id, w);
      for (const key of keys) addTo(rowOf(key).cells[measure], id, w);
      if (measure === 'screens') {
        if (keys.length === 1 && keys[0] === UNATTRIBUTED_ROW_KEY) refs.screensWithoutRowCredit.push(id);
        if (keys.filter(k => k !== UNATTRIBUTED_ROW_KEY).length >= 2) refs.screensMultiCredited.push(id);
        const outcome = passOf(visit);
        addPass(teamPass, id, outcome);
        if (week) addPass(week.screenPassThrough, id, outcome);
        for (const key of keys) addPass(rowOf(key).screenPassThrough, id, outcome);
      } else if (onSourcingRow(visit.creditIds[0] ?? null, visit.sourceCreditId)) {
        notes.downstreamOnSourcerRows[measure as DownstreamMeasure] += 1;
      }
    }
    if (cadence) {
      if (soFar) addTo(cadence.thisWeek.held[measure], id, w);
      if (aheadThisWeek) addTo(cadence.thisWeek.bookedAhead[measure], id, w);
      if (nextWeek) addTo(cadence.nextWeek.booked[measure], id, w);
    }
  }

  // Items.
  const items: Record<ItemList, ProductivityItem[]> = { sourced: [], offers: [], hires: [], waiting: [], notSent: [] };
  const offersNow = { waiting: newCell(), notSent: newCell() };
  const drafts: ItemDraft[] = itemDrafts.map(({ list, item }) => {
    const keys = list === 'sourced' ? sourcedKeys(item.creditId) : downstreamKeys(item.creditId, item.sourceCreditId);
    const recentKeys = list === 'sourced' ? recentSourcedKeys(item.creditId) : recentDownstreamKeys(item.creditId, item.sourceCreditId);
    return { list, item, keys, recentKeys };
  });
  for (const { list, item, keys, recentKeys } of drafts) {
    const recent = list !== 'waiting' && list !== 'notSent' && recentKeys.length > 0 && inRecent(item.at);
    if (keys.length === 0 && !recent) continue;
    const id = items[list].length;
    items[list].push(item);
    const w = item.weight;
    if (list === 'waiting' || list === 'notSent') {
      addTo(offersNow[list], id, w);
      continue;
    }
    const measure: AtsMeasure = list;
    const at = item.at;
    if (recent) addRecent(at as number, measure, recentKeys, id, w);
    // Under the Recruiters filter an item credited to nobody selected in the range is outside it.
    if (keys.length === 0) continue;
    if (at !== null && (measure === 'sourced' ? inPeriod(at) : inRange(at))) {
      addTo(team[measure], id, w);
      // The weeks run through the counted-through day: an offer or a hire
      // dated after it is in the totals and in the footnote, not in a week row.
      const week = at <= countedThrough ? weekOf(at) : undefined;
      if (week) addTo(week.cells[measure], id, w);
      else if (measure !== 'sourced') addTo(afterCountedThrough[measure], id, w);
      for (const key of keys) addTo(rowOf(key).cells[measure], id, w);
      if (measure !== 'sourced' && onSourcingRow(item.creditId, item.sourceCreditId)) notes.downstreamOnSourcerRows[measure] += 1;
    }
    if (cadence && (list === 'offers' || list === 'hires') && inThisWeekSoFar(item.at)) addTo(cadence.thisWeek[list], id, w);
  }

  // Open reqs per row; the residual holds those whose owner has no row.
  for (const [owner, reqIds] of openOwned) {
    const row = rowKind.has(owner) ? rowOf(owner) : residual && rowAcc.has(residual) ? rowOf(residual) : null;
    if (!row) continue;
    row.openReqsOwned += reqIds.length;
    row.openReqIds = [...(row.openReqIds ?? []), ...reqIds];
  }

  // People by name, the residual last.
  const nameById = new Map(users.map(u => [u.user_id, u.name]));
  const nameOf = (key: string) => (nameById.get(key) || key).toLowerCase();
  const rows = [...rowAcc.values()].sort((a, b) => {
    if (a.kind === 'unattributed') return 1;
    if (b.kind === 'unattributed') return -1;
    return nameOf(a.key).localeCompare(nameOf(b.key)) || a.key.localeCompare(b.key);
  });

  // Every record of the selected people: picking any one record of a person
  // gives the same follow-ups as the rows, which already speak for the person.
  const selectionUserIds = selection ? [...selection].flatMap(id => samePerson.idsOf(id)).sort() : null;
  const followUps = buildActivityFollowUps({
    requisitions,
    candidates,
    events,
    filters: selectionUserIds ? { ...filters, recruiterIds: selectionUserIds } : filters,
    asOf,
    range: { start: rangeStart, end: bound },
    stageMapping: mapping,
    classification,
    eventsByCandidate,
  });

  return {
    version: 1,
    asOf: asOfMs,
    range: { start: rangeStart, end: rangeEnd, countedThrough },
    recorded,
    unknownNote,
    selection: selection ? [...selection] : null,
    selectionUserIds,
    atsNarrowedBy: outreachFilterScope(filters, { kind: 'range', dateRange: filters.dateRange }).notNarrowedBy,
    atsNarrowedValues: Object.fromEntries(OUTREACH_NOT_NARROWED_FILTERS
      .map(([key]) => [key, filters[key] as string[] | undefined] as const)
      .filter(([, values]) => (values?.length ?? 0) > 0)
      .map(([key, values]) => [key, [...(values as string[])]])),
    rows,
    team,
    weeks,
    cadence,
    recentWeeks,
    recentRowKinds: Object.fromEntries(recentKind),
    openReqIdsByOwner: Object.fromEntries(openOwned),
    qualityWeeks,
    offersNow,
    visits: reportVisits,
    items,
    maturityDays: maturityHours === null ? null : Math.round((maturityHours / 24) * 10) / 10,
    unscoredReqsInScope: unscoredReqIds.length,
    notes: { ...notes, screensWithoutRowCredit: refs.screensWithoutRowCredit.length, screensMultiCredited: refs.screensMultiCredited.length },
    followUps,
    ...(input.sourcerIds ? { sourcerIds: [...input.sourcerIds] } : {}),
    ...(input.recentSourcerIds ? { recentSourcerIds: [...input.recentSourcerIds] } : {}),
  };
}
