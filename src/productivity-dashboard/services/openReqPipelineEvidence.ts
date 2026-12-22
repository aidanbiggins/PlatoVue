import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus } from '../types/entities';
import type { Candidate, Event, Requisition } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import type { JourneyOutcome } from '../types/evidence';
import { PIPELINE_STAGES, openReqStageVisibility, pipelineStage } from './openReqStageVisibility';
import { hiringRequisitions, isReviewQueue } from './requisitionPurpose';
import type { PipelineStage } from './openReqStageVisibility';
import { currentOperationalStageEntry, validOperationalDate } from './openReqStatusService';
import type { OpenReqRow } from './openReqStatusService';
import { buildOperationalStageBaselines } from './openReqStageBaselines';
import { openReqThresholds } from './openReqThresholds';
import { createProjectionModel } from './openReqProjection';
import { openReqPipelineHealth, type PipelineHealth } from './openReqPipelineHealth';
import type { FeedbackSignal, PipelineProjection, ProjectionEstimate, StageYield } from './openReqProjection';
import { getNormalizedSource, hasLeftPipeline } from './enrichment/selectors';
import { calendarDays } from '../../shared/calendarDays';
import { isNoScorecardStepEvent } from './interviewCalendarService';
export { PIPELINE_STAGES } from './openReqStageVisibility';
export type { PipelineStage } from './openReqStageVisibility';

export type PipelineMetric = 'current' | 'stale' | 'recent' | 'ever' | 'conversion';
export const PIPELINE_METRICS: { value: PipelineMetric; label: string }[] = [
  { value: 'current', label: 'Current' }, { value: 'stale', label: 'Stale' },
  { value: 'recent', label: 'Added in 7 days' },
];
export const PIPELINE_DETAIL_METRICS: { value: PipelineMetric; label: string }[] = [...PIPELINE_METRICS, { value: 'ever', label: 'Ever reached' }];
function transitionValue(stage: StageEvidence): number | undefined {
  const transition = stage.transition;
  const rate = transition?.resolved ? transition.observed / transition.resolved : transition?.projection && stage.current.length > 0 ? transition.projection.expected === null ? undefined : transition.projection.expected / stage.current.length : transition?.expected?.rate;
  return rate !== undefined && Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate : undefined;
}
export function pipelineTransitionRate(stage: StageEvidence): { label: string; expected: boolean } {
  const transition = stage.transition;
  const rate = transitionValue(stage);
  return { label: rate === undefined ? '—' : rate > 0 && rate < 0.01 ? '<1%' : rate < 1 && rate > 0.99 ? '>99%' : `${Math.round(rate * 100)}%`, expected: !transition?.resolved && rate !== undefined };
}
// toLocaleString with options builds a number formatter on every call; the
// outlook runs for every stage of every role, so one formatter is reused.
// Same locale and options, so the same text.
let twoDecimals: Intl.NumberFormat | null = null;
const TWO_DECIMALS = () => (twoDecimals ??= new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }));
export function pipelineTransitionOutlook(stage: StageEvidence) {
  const rate = transitionValue(stage);
  const benchmark = stage.transition?.benchmark;
  const comparable = benchmark && [benchmark.target, benchmark.minimum].every(value => Number.isFinite(value) && value >= 0 && value <= 1) && benchmark.minimum <= benchmark.target;
  const tone = rate === undefined || !stage.transition?.resolved || !comparable ? 'neutral' : rate >= benchmark.target ? 'success' : rate >= benchmark.minimum ? 'warning' : 'danger';
  const comparison = comparable ? `${Math.round(benchmark.target * 100)}% SLA target · ${Math.round(benchmark.minimum * 100)}% minimum${stage.transition?.resolved ? ` · ${tone === 'success' ? 'At or above target' : tone === 'warning' ? 'Below target' : 'Below minimum'} (${stage.transition.observed}/${stage.transition.resolved} resolved)` : ' · Historical estimate, not an actual result'}` : 'No matching SLA target for this transition';
  const expected = stage.transition?.projection ? stage.transition.projection.expected : rate === undefined ? stage.current.length === 0 ? 0 : null : stage.current.length * rate;
  const label = expected === null ? '—' : expected > 0 && expected < 0.01 ? '<0.01' : TWO_DECIMALS().format(expected);
  return { tone, comparison, expected, label } as const;
}
/**
 * What colours one stage box on Current: the volume health of that stage
 * (owner decision 2026-10-05). A box answers one question: would the people
 * in this stage alone, carried through the rates after it, fill the role's
 * remaining openings? The role's whole pipeline keeps its own badge.
 *
 * - covered: a later stage is already green, so the pipeline is built; every
 *   stage before it shows a check ("covered, if rates hold"), whatever its own volume.
 * - success / warning / danger for a stage with people in it: the role
 *   coverage bands (openReqPipelineHealth) over just those people: at least
 *   80% modelled chance to fill and enough expected acceptances; at least
 *   50%; below 50%. Neutral when their chances are not all known.
 * - danger, the stage gap rule, for an empty stage: fewer than one person is
 *   expected to arrive from the stage before it, read from that stage's own
 *   "≈ expected at the next stage" figure (pipelineTransitionOutlook). Only
 *   the first such stage in a run of consecutive empty stages is a gap
 *   ("first gap only"); a new run starts only after a stage with someone in
 *   it. An unknown figure is not a shortfall. An empty FIRST stage is not a
 *   gap but the break itself: it is judged by volume (red: add volume here)
 *   and the empty stages after it stay neutral. Other empty stages are
 *   neutral.
 * - neutral for Unmapped, and for every stage of a role the coverage rule does
 *   not assess (paused, or nothing left to fill: pipelineNotAssessed); the
 *   caller says so with `assessGaps`.
 *
 * Stale applications are a chip under the box, never its colour. `stages` are
 * the stages on screen, in order.
 */
export interface StageSignal {
  tone: PipelineHealth['tone'];
  /** The later stage whose people alone are enough: this stage is covered. */
  covered?: StageEvidence;
  /** The volume verdict for a stage with people in it. */
  volume?: StageVolume;
  gap?: { from: StageEvidence; expected: number };
}
export function pipelineStageSignal(stages: StageEvidence[], index: number, assessGaps = true): StageSignal {
  const stage = stages[index];
  if (!stage || stage.key === 'Other' || !assessGaps) return { tone: 'neutral' };
  const covered = stages.slice(index + 1).find(later => later.key !== 'Other' && later.volume?.health.tone === 'success');
  if (covered) return { tone: 'success', covered };
  // An empty first stage is judged too: with no one in it, it is where volume
  // has to be added (owner decision 2026-10-05), so it is red, not a later gap.
  if (stage.current.length > 0 || (index === 0 && stage.volume)) return stage.volume ? { tone: stage.volume.health.tone, volume: stage.volume } : { tone: 'neutral' };
  const gap = shortfallFrom(stages, index);
  if (!gap) return { tone: 'neutral' };
  // First gap only: an earlier empty stage in the same run already marks the break.
  // An empty first stage is that break itself: the stages after it stay grey.
  for (let earlier = index - 1; earlier >= 0 && stages[earlier].current.length === 0 && stages[earlier].key !== 'Other'; earlier--) {
    if (earlier === 0 || shortfallFrom(stages, earlier)) return { tone: 'neutral' };
  }
  return { tone: 'danger', gap };
}
/** An empty stage with fewer than one person expected from the stage before it; null otherwise. */
function shortfallFrom(stages: StageEvidence[], index: number): { from: StageEvidence; expected: number } | null {
  const stage = stages[index];
  const from = index > 0 ? stages[index - 1] : undefined;
  if (!stage || stage.key === 'Other' || stage.current.length > 0 || !from || from.key === 'Other' || from.transition?.destination !== stage.label) return null;
  const expected = pipelineTransitionOutlook(from).expected;
  return expected !== null && expected < 1 ? { from, expected } : null;
}
/** One stage's volume verdict: its people alone against the role's remaining openings. */
export interface StageVolume {
  projection: PipelineProjection;
  health: PipelineHealth;
  /** Openings still to fill (the row's `remaining`); null when unknown. */
  needed: number | null;
  /** Each person's average chance of an accepted offer; null when not all are known. */
  perPerson: number | null;
  /** About how many people this stage needs for green at that average; null when it cannot get there. */
  greenAt: number | null;
}
/**
 * About how many people at an average chance `p` give at least an 80% chance
 * of `needed` acceptances and at least `needed` expected: the green band of
 * openReqPipelineHealth, read with a plain binomial. An estimate for the
 * explanation only; the colour is the model's own fill probability.
 */
export function peopleForGreen(p: number | null, needed: number | null): number | null {
  if (p === null || needed === null || !(p > 0) || p > 1 || !Number.isSafeInteger(needed) || needed <= 0) return null;
  for (let n = Math.max(needed, Math.ceil(needed / p)); n <= 100_000; n++) {
    // P(X < needed) for X ~ Binomial(n, p), in log space.
    let below = 0;
    let logTerm = n * Math.log1p(-p);
    for (let k = 0; k < needed; k++) {
      below += Math.exp(logTerm);
      logTerm += Math.log(n - k) - Math.log(k + 1) + Math.log(p) - Math.log1p(-p);
    }
    if (1 - below >= 0.8) return n;
  }
  return null;
}
export interface ApplicationJourney {
  candidate: Candidate;
  current: PipelineStage;
  active: boolean;
  reached: Map<PipelineStage, { first: Date | null; recent: boolean }>;
  ageDays: number | null;
  /** When the application entered its current stage (verified); null when unknown. */
  stageEnteredAt?: Date | null;
  observedAgeDays: number | null;
  offerAgeDays: number | null;
  /** The soonest recorded future interview; `eventId` is its INTERVIEW_SCHEDULED event. */
  nextInterview: { at: Date; stage: PipelineStage; eventId?: string } | null;
  acceptedAt: Date | null;
  /**
   * When the candidate declined an offer (offer_declined_at, else the
   * OFFER_DECLINED event). The ATS sync only records it for a sent offer the
   * company did not close (greenhouse-backfill offerWasDeclined). Null when none.
   */
  declinedAt?: Date | null;
  /** When the candidate withdrew (withdrawn_at, else CANDIDATE_WITHDREW); null when none or when it was an offer decline. */
  withdrewAt?: Date | null;
  plannedStart: Date | null;
  outcomes: Map<PipelineStage, boolean>;
  feedback?: FeedbackSignal;
  /**
   * Every scorecard filed on the application so far, counted: each
   * reviewer's latest yes or no at any interview stage (a card at a later
   * stage than the current one included, unlike `feedback`). no_decision is
   * not a vote. The phone home's "every scorecard says yes" reads this. Set
   * on every application.
   */
  votes?: { yes: number; no: number };
  /**
   * The history's chance this application reaches an offer from where it is
   * now, matched on its feedback and source as the stage boxes are; null when
   * no cohort has the 30 resolved stays an estimate needs. Set on current
   * applications of hiring roles before Offer.
   */
  offerChance?: ProjectionEstimate | null;
  /**
   * How each stage visit counted in its role's pass-through rate (the line
   * under a box), for the stages where it counted: it reached the next stage
   * on screen, it moved past without a recorded visit there, or it exited.
   * A stage it is still waiting in, or one with no dated entry or outcome, is
   * absent. Set on open and on-hold roles only.
   */
  transitionOutcomes?: Map<PipelineStage, TransitionOutcome>;
  /**
   * The historical median the stale rule compared this application's current
   * stage age with; null when no cohort has the 30 completed stays it needs.
   * Set on current applications of hiring roles.
   */
  stageBaseline?: { medianDays: number; sampleSize: number; cohort: string } | null;
}
/** How a stage visit counted toward the pass-through rate to the next stage on screen. */
export type TransitionOutcome = 'reached' | 'skipped' | 'exited';
export interface StageEvidence {
  key: PipelineStage;
  label: string;
  current: ApplicationJourney[];
  ever: ApplicationJourney[];
  recent: ApplicationJourney[];
  stale: ApplicationJourney[];
  assessed: number;
  scheduled: number;
  resolved: ApplicationJourney[];
  passed: number;
  expected: { rate: number; sample: number; cohort: string } | null;
  transition?: { destination: string; observed: number; resolved: number; expected: ProjectionEstimate | null; benchmark?: { target: number; minimum: number } | null; projection?: StageYield };
  /**
   * Volume health: the role coverage model over just the people in this stage
   * now (owner decision 2026-10-05). Absent on review queues, Unmapped and
   * empty stages.
   */
  volume?: StageVolume;
}
export interface ReqPipelineEvidence {
  stages: StageEvidence[];
  visibleStageKeys?: PipelineStage[];
  accepted: ApplicationJourney[];
  /** Applications whose candidate declined an offer, with a recorded date. */
  declined?: ApplicationJourney[];
  /** Applications whose candidate withdrew before an offer, with a recorded date. */
  withdrew?: ApplicationJourney[];
  upcomingStarts: ApplicationJourney[];
  projection?: PipelineProjection;
  /** The role these stages belong to. */
  reqId?: string;
  /** The workspace's stale multiplier: a stage age past median × this is stale. */
  staleRatio?: number;
}

const DAY = 86400000;
const STAGE_RANK = new Map<PipelineStage, number>(PIPELINE_STAGES.map((stage, index) => [stage.key, index]));
const rank = (stage: PipelineStage) => STAGE_RANK.get(stage) ?? -1;
/** For each stage, the workflow stages after it, in order. */
const LATER_STAGES = new Map<PipelineStage, typeof PIPELINE_STAGES[number][]>(PIPELINE_STAGES.map(stage => [stage.key, PIPELINE_STAGES.filter(other => rank(other.key) > rank(stage.key))]));
const TERMINAL_EVENTS = new Set<string>([EventType.REJECTION_SENT, EventType.CANDIDATE_WITHDREW, EventType.OFFER_DECLINED]);
const STAGE_ENTRY_EVENTS = new Set<string>([EventType.STAGE_CHANGE, EventType.SCREEN_COMPLETED, EventType.INTERVIEW_COMPLETED, EventType.OFFER_EXTENDED]);
// Greenhouse's overall_recommendation values: strong_yes / yes / no /
// definitely_not (plus no_decision, which is not a verdict). The older
// definitely_yes / definitely_no spellings are kept for imported files.
const POSITIVE_RECOMMENDATIONS = new Set(['yes', 'strong_yes', 'definitely_yes']);
const RECOMMENDATIONS = new Set([...POSITIVE_RECOMMENDATIONS, 'no', 'definitely_not', 'definitely_no']);
const metadata = (event: Event): Record<string, unknown> => {
  try { const parsed = JSON.parse(event.metadata_json || '{}'); return parsed && typeof parsed === 'object' ? parsed : {}; } catch { return {}; }
};
const parseDate = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null;
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
};
/** A scorecard with a usable recommendation, read once per event. */
interface Scorecard { stage: PipelineStage; stageRank: number; at: number; key: string; positive: boolean }

export function buildOpenReqPipelineEvidence(requisitions: Requisition[], candidates: Candidate[], events: Event[], config: DashboardConfig, cutoff: Date) {
  const visibleStages = openReqStageVisibility(requisitions, candidates, events, config, cutoff).filter(stage => stage.visible);
  const workflow = visibleStages.filter(stage => stage.key !== 'Other');
  const nextStage = (source: PipelineStage) => workflow.find(stage => rank(stage.key) > rank(source));
  const canonicalCache = new Map<string, PipelineStage>();
  const canonical = (raw: string | null | undefined): PipelineStage => {
    if (!raw) return 'Other';
    const cached = canonicalCache.get(raw);
    if (cached) return cached;
    const value = pipelineStage(raw, config);
    canonicalCache.set(raw, value);
    return value;
  };
  const cutoffTime = cutoff.getTime();
  // Steps an admin marked "Not an interview" (a lunch, a tour): their bookings
  // are not upcoming interviews and their scorecards are not votes, as on the
  // calendar. Stage entry still reads every record.
  const steps = config.interviewSteps;
  const reqById = new Map(requisitions.map(req => [req.req_id, req]));
  // Events per application, keyed requisition then candidate: one lookup
  // per candidate instead of a JSON key per event and per candidate.
  const byApplication = new Map<string, Map<string, Event[]>>();
  const eventIds = new Set<string>();
  for (const event of events) {
    if (eventIds.has(event.event_id) || !Number.isFinite(event.event_at?.getTime())) continue;
    eventIds.add(event.event_id);
    let byCandidate = byApplication.get(event.req_id);
    if (!byCandidate) { byCandidate = new Map(); byApplication.set(event.req_id, byCandidate); }
    const bucket = byCandidate.get(event.candidate_id);
    if (bucket) bucket.push(event); else byCandidate.set(event.candidate_id, [event]);
  }
  const byReq = new Map<string, ApplicationJourney[]>();
  const seenApplications = new Map<string, Set<string>>();
  const recentStart = cutoffTime - 7 * DAY;
  const totals = new Map<string, Map<PipelineStage, { passed: number; total: number }>>();
  const model = createProjectionModel(PIPELINE_STAGES.map(stage => stage.key));
  const transitions = new Map<string, Map<PipelineStage, { passed: number; total: number }>>();
  const addOutcome = (cohort: string, stage: PipelineStage, passed: boolean) => {
    const stages = totals.get(cohort) || new Map();
    const count = stages.get(stage) || { passed: 0, total: 0 };
    count.total++; if (passed) count.passed++;
    stages.set(stage, count); totals.set(cohort, stages);
  };
  // The history cohorts a requisition's outcomes count toward, named once per requisition.
  const outcomeCohorts = new Map<string, string[]>();
  const cohortsOf = (req: Requisition) => {
    let cohorts = outcomeCohorts.get(req.req_id);
    if (!cohorts) {
      const functionName = req.function;
      const level = req.level;
      cohorts = ['company', `req:${req.req_id}`, ...(functionName ? [`function:${functionName}`] : []), ...(functionName && level ? [`cohort:${JSON.stringify([functionName, level])}`] : [])];
      outcomeCohorts.set(req.req_id, cohorts);
    }
    return cohorts;
  };
  const sources = new Map<Candidate, string>();
  const sourceOf = (candidate: Candidate) => {
    let source = sources.get(candidate);
    if (source === undefined) { source = getNormalizedSource(candidate); sources.set(candidate, source); }
    return source;
  };
  const NO_EVENTS: Event[] = [];
  for (const candidate of candidates) {
    const req = reqById.get(candidate.req_id);
    if (!req) continue;
    let seen = seenApplications.get(candidate.req_id);
    if (!seen) { seen = new Set(); seenApplications.set(candidate.req_id, seen); }
    if (seen.has(candidate.candidate_id)) continue;
    seen.add(candidate.candidate_id);
    const reviewQueue = isReviewQueue(candidate.req_id, config);
    const source = sourceOf(candidate);
    const entries = byApplication.get(candidate.req_id)?.get(candidate.candidate_id) || NO_EVENTS;
    const reached: ApplicationJourney['reached'] = new Map();
    const recentEntries = new Set<PipelineStage>();
    const add = (stage: PipelineStage, date: Date | null) => {
      if (stage === 'Other') return;
      const previous = reached.get(stage);
      const first = previous?.first && (!date || previous.first < date) ? previous.first : date;
      reached.set(stage, { first, recent: !!first && first.getTime() > recentStart });
    };
    const offerAcceptedAt = validOperationalDate(candidate.offer_accepted_at, cutoff);
    if (offerAcceptedAt) add(CanonicalStage.OFFER, null);
    // The final disposition wins over a past acceptance: an application that
    // accepted and then withdrew, or that the company then rejected, is not a
    // hire (a CSV import keeps the acceptance date). It still reached Offer.
    const acceptanceUndone = candidate.disposition === CandidateDisposition.Withdrawn || candidate.disposition === CandidateDisposition.Rejected;
    const acceptedAt = acceptanceUndone ? null : offerAcceptedAt;
    const active = candidate.disposition === CandidateDisposition.Active && !acceptedAt;
    const current = canonical(candidate.current_stage);
    if (active) add(current, null);
    const dates: [PipelineStage, Date | null | undefined][] = [
      [CanonicalStage.APPLIED, candidate.applied_at], [CanonicalStage.SCREEN, candidate.stage_timestamps?.screen_at],
      [CanonicalStage.HM_SCREEN, candidate.stage_timestamps?.hm_screen_at], [CanonicalStage.ONSITE, candidate.stage_timestamps?.onsite_at],
      [CanonicalStage.FINAL, candidate.stage_timestamps?.final_at], [CanonicalStage.OFFER, candidate.offer_extended_at],
    ];
    for (const [stage, date] of dates) { const valid = validOperationalDate(date, cutoff); if (valid) add(stage, valid); }
    let nextInterview: ApplicationJourney['nextInterview'] = null;
    let plannedStart: Date | null = null;
    let terminalEventTime = -Infinity;
    let declinedEventTime = -Infinity;
    let withdrewEventTime = -Infinity;
    // Scorecards with a usable recommendation, in event order; every
    // feedback question below reads only these.
    const scorecards: Scorecard[] = [];
    for (const event of entries) {
      if (event.event_type === EventType.INTERVIEW_SCHEDULED) {
        if (isNoScorecardStepEvent(event, steps)) continue;
        const status = metadata(event).status;
        if (active && event.event_at > cutoff && rank(canonical(event.to_stage)) >= rank(current) && status !== 'cancelled' && status !== 'canceled' && !metadata(event).cancelled_at && (!nextInterview || event.event_at < nextInterview.at)) {
          nextInterview = { at: event.event_at, stage: canonical(event.to_stage), eventId: event.event_id };
        }
        continue;
      }
      if (event.event_type === EventType.FEEDBACK_SUBMITTED) {
        const value = metadata(event);
        const recommendation = value.overall_recommendation;
        if (RECOMMENDATIONS.has(String(recommendation)) && !isNoScorecardStepEvent(event, steps)) {
          const stage = canonical(event.to_stage);
          scorecards.push({ stage, stageRank: rank(stage), at: event.event_at.getTime(), key: `${stage}:${String(value.interviewer_id || event.actor_user_id || event.event_id)}`, positive: POSITIVE_RECOMMENDATIONS.has(String(recommendation)) });
        }
      }
      if (!validOperationalDate(event.event_at, cutoff)) continue;
      if (event.event_type === EventType.STAGE_CHANGE && event.from_stage && event.from_stage !== event.to_stage && event.event_at.getTime() > recentStart) recentEntries.add(canonical(event.to_stage));
      if (event.event_type === EventType.OFFER_DECLINED) declinedEventTime = Math.max(declinedEventTime, event.event_at.getTime());
      if (event.event_type === EventType.CANDIDATE_WITHDREW) withdrewEventTime = Math.max(withdrewEventTime, event.event_at.getTime());
      if (TERMINAL_EVENTS.has(event.event_type)) terminalEventTime = Math.max(terminalEventTime, event.event_at.getTime());
      if (STAGE_ENTRY_EVENTS.has(event.event_type)) add(canonical(event.to_stage), event.event_at);
      if (acceptedAt && event.event_type === EventType.OFFER_ACCEPTED && event.event_at.getTime() === acceptedAt.getTime()) plannedStart = parseDate(metadata(event).planned_start_at);
    }
    // The offer's start date also lives on the application (migration 079);
    // use it when the acceptance event does not carry one.
    if (acceptedAt && !plannedStart && candidate.planned_start_at && Number.isFinite(candidate.planned_start_at.getTime())) plannedStart = candidate.planned_start_at;
    const entry = currentOperationalStageEntry(candidate, entries, cutoff);
    if (active && entry) add(current, entry);
    if (active && entry && entry.getTime() > recentStart) recentEntries.add(current);
    for (const stage of recentEntries) { const visit = reached.get(stage); if (visit) visit.recent = true; }
    const observed = reached.get(current)?.first;
    const offerSent = validOperationalDate(candidate.offer_extended_at, cutoff);
    const journey: ApplicationJourney = { candidate, current, active, reached,
      ageDays: entry ? calendarDays(cutoff, entry) : null,
      stageEnteredAt: entry ?? null,
      observedAgeDays: observed ? calendarDays(cutoff, observed) : null,
      offerAgeDays: offerSent ? calendarDays(cutoff, offerSent) : null,
      nextInterview, acceptedAt, plannedStart, outcomes: new Map(),
    };
    // A decline is the candidate saying no to an offer; the sync already
    // applied the sent-and-not-company-closed rule. A decline row also carries
    // withdrawn_at in some sources, so a decline is never also a withdrawal.
    // Mirror of the sync rule for imports it never saw: a company rejection or a transfer closes the application, it is not the candidate's choice.
    const companyClosed = candidate.disposition === CandidateDisposition.Rejected || candidate.disposition === CandidateDisposition.Transferred;
    journey.declinedAt = companyClosed ? null : validOperationalDate(candidate.offer_declined_at, cutoff) || (Number.isFinite(declinedEventTime) ? new Date(declinedEventTime) : null);
    journey.withdrewAt = companyClosed || journey.declinedAt ? null : validOperationalDate(candidate.withdrawn_at, cutoff) || (Number.isFinite(withdrewEventTime) ? new Date(withdrewEventTime) : null);
    const terminal = validOperationalDate(candidate.rejected_at, cutoff) || validOperationalDate(candidate.withdrawn_at, cutoff) || validOperationalDate(candidate.offer_declined_at, cutoff) || (Number.isFinite(terminalEventTime) ? new Date(terminalEventTime) : null);
    // Each reviewer's latest recommendation at or before the stage, given
    // before the moment asked about; an earlier one at the same time stands.
    const reviewersBefore = (stage: PipelineStage, before: Date): { at: number; positive: boolean }[] => {
      if (!scorecards.length) return [];
      const beforeTime = before.getTime();
      const stageRank = rank(stage);
      const reviewers = new Map<string, { at: number; positive: boolean }>();
      for (const card of scorecards) {
        if (card.at >= beforeTime || card.at > cutoffTime || card.stageRank < 0 || card.stageRank > stageRank) continue;
        if ((reviewers.get(card.key)?.at || 0) < card.at) reviewers.set(card.key, { at: card.at, positive: card.positive });
      }
      return [...reviewers.values()];
    };
    const feedbackBefore = (stage: PipelineStage, before: Date): FeedbackSignal => {
      const values = reviewersBefore(stage, before);
      return !values.length ? 'none' : values.every(value => value.positive) ? 'positive' : values.every(value => !value.positive) ? 'negative' : 'mixed';
    };
    const reviewersNow = reviewersBefore(current, new Date(cutoffTime + 1));
    journey.feedback = !reviewersNow.length ? 'none' : reviewersNow.every(value => value.positive) ? 'positive' : reviewersNow.every(value => !value.positive) ? 'negative' : 'mixed';
    const reviewersAll = reviewersBefore(CanonicalStage.OFFER, new Date(cutoffTime + 1));
    journey.votes = { yes: reviewersAll.filter(value => value.positive).length, no: reviewersAll.filter(value => !value.positive).length };
    const outcomeAt = acceptedAt || (!active ? terminal : null);
    if (outcomeAt && !reviewQueue) for (const [stage, visit] of reached) {
      if (!visit.first || visit.first > outcomeAt) continue;
      const later = [...reached].filter(([destination, entry]) => rank(destination) > rank(stage) && entry.first && entry.first >= visit.first! && entry.first <= outcomeAt);
      const exit = later.reduce((earliest, [, entry]) => entry.first! < earliest ? entry.first! : earliest, outcomeAt);
      const feedback = feedbackBefore(stage, exit);
      model.add(req, stage, 'accepted', feedback, !!acceptedAt, source);
      // A stage skipped on the way to a later one counts as reached (owner
      // decision 2026-10-05): reaching it or anything after it, or accepting.
      for (const destination of LATER_STAGES.get(stage) || []) model.add(req, stage, destination.key, feedback, !!acceptedAt || later.some(([reachedStage]) => rank(reachedStage) >= rank(destination.key)), source);
    }
    const kept = req.status === RequisitionStatus.Open || req.status === RequisitionStatus.OnHold;
    for (const [stage, visit] of reached) {
      if (!visit.first) continue;
      const destination = nextStage(stage)?.key;
      const progressed = [...reached].some(([other, entry]) => rank(other) > rank(stage) && entry.first && entry.first >= visit.first!);
      const acceptedAfter = !!acceptedAt && acceptedAt >= visit.first;
      // A known exit counts even with no exit date (owner decision 2026-10-17):
      // rejected, withdrew or transferred with this as the furthest stage. No
      // date is invented; the candidate simply did not move on.
      const furthest = ![...reached].some(([other, entry]) => rank(other) > rank(stage) && entry.first);
      const knownExit = !progressed && !acceptedAfter && furthest && hasLeftPipeline(candidate);
      if (!progressed && !acceptedAfter && !knownExit && (!terminal || terminal < visit.first || active)) continue;
      // Moving past the next stage without a recorded visit there counts as
      // progress (owner decision 2026-10-05), so a skipped HM screen no longer
      // pulls the Recruiter screen → HM screen rate down.
      const reachedNext = !!destination && !!reached.get(destination)?.first && reached.get(destination)!.first! >= visit.first;
      const passed = destination ? reachedNext || progressed || acceptedAfter : !!acceptedAt;
      // Kept beside the count so the line's explanation can list its rows;
      // it changes nothing about what is counted.
      if (kept) (journey.transitionOutcomes ??= new Map()).set(stage, reachedNext || (!destination && passed) ? 'reached' : progressed || acceptedAfter ? 'skipped' : 'exited');
      const own = transitions.get(candidate.req_id) || new Map();
      const count = own.get(stage) || { passed: 0, total: 0 };
      count.total++; if (passed) count.passed++;
      own.set(stage, count); transitions.set(candidate.req_id, own);
    }
    for (const [stage, visit] of reached) {
      if (!visit.first) continue;
      const passed = (!!acceptedAt && acceptedAt >= visit.first) || [...reached].some(([other, destination]) => rank(other) > rank(stage) && !!destination.first && destination.first >= visit.first!);
      if (!passed && (!terminal || terminal < visit.first)) continue;
      journey.outcomes.set(stage, passed);
      if (reviewQueue) continue;
      for (const cohort of cohortsOf(req)) addOutcome(cohort, stage, passed);
    }
    if (req.status === RequisitionStatus.Open || req.status === RequisitionStatus.OnHold) {
      const bucket = byReq.get(candidate.req_id);
      if (bucket) bucket.push(journey); else byReq.set(candidate.req_id, [journey]);
    }
  }
  const baseline = buildOperationalStageBaselines(hiringRequisitions(requisitions, config), events, cutoff);
  const ratio = openReqThresholds(config.openReqThresholds).stageAgeRatio;
  const cache = new Map<string, ReqPipelineEvidence>();
  const evidenceFor = (row: OpenReqRow): ReqPipelineEvidence => {
    const reviewQueue = isReviewQueue(row.req.req_id, config);
    const cached = cache.get(row.req.req_id);
    if (cached) return cached;
    const journeys = [...(byReq.get(row.req.req_id) || [])].sort((first, second) => (second.ageDays ?? second.observedAgeDays ?? -1) - (first.ageDays ?? first.observedAgeDays ?? -1) || first.candidate.candidate_id.localeCompare(second.candidate.candidate_id));
    const stages: StageEvidence[] = [...PIPELINE_STAGES, { key: 'Other' as const, label: 'Unmapped' }].map(stage => {
      const current = journeys.filter(journey => journey.active && journey.current === stage.key);
      // The median each current application is compared with, kept on it so
      // the stale chip can say why; the rule below reads the same value.
      // The chance of an offer is read here, after the history is trained.
      if (!reviewQueue) for (const journey of current) {
        const found = baseline(row.req, journey.candidate.current_stage);
        journey.stageBaseline = found ? { medianDays: found.medianDays, sampleSize: found.sampleSize, cohort: found.cohort } : null;
        if (stage.key !== 'Other' && rank(stage.key) < rank(CanonicalStage.OFFER)) journey.offerChance = model.estimate(row.req, stage.key, CanonicalStage.OFFER, journey.feedback || 'none', sourceOf(journey.candidate));
      }
      const ever = journeys.filter(journey => journey.reached.has(stage.key));
      const assessed = reviewQueue ? [] : current.filter(journey => journey.ageDays !== null && (baseline(row.req, journey.candidate.current_stage)?.medianDays || 0) > 0);
      const resolved = journeys.filter(journey => journey.outcomes.has(stage.key));
      const own = totals.get(`req:${row.req.req_id}`)?.get(stage.key);
      const destination = nextStage(stage.key);
      const benchmark = stage.key === CanonicalStage.ONSITE || destination?.key !== PIPELINE_STAGES[rank(stage.key) + 1]?.key ? undefined : config.pipelineBenchmarks?.stages.find(item => item.stage === stage.key);
      let expected: StageEvidence['expected'] = null;
      const matchedCohort = row.req.function && row.req.level ? `cohort:${JSON.stringify([row.req.function, row.req.level])}` : null;
      for (const cohort of [...(matchedCohort ? [matchedCohort] : []), ...(row.req.function ? [`function:${row.req.function}`] : []), 'company']) {
        const count = totals.get(cohort)?.get(stage.key);
        const total = (count?.total || 0) - (own?.total || 0);
        if (total >= 30) { expected = { rate: ((count?.passed || 0) - (own?.passed || 0)) / total, sample: total, cohort: cohort === 'company' ? 'Company history' : cohort === matchedCohort ? `${row.req.function} · ${row.req.level} history` : `${row.req.function} history` }; break; }
      }
      // Volume health: would these people alone fill the remaining openings?
      let volume: StageVolume | undefined;
      // The first stage is judged even when empty: that is where volume is added.
      if (!reviewQueue && stage.key !== 'Other' && (current.length > 0 || stage.key === PIPELINE_STAGES[0].key)) {
        const projection = model.project(row.req, current.map(journey => ({ current: journey.current, feedback: journey.feedback || 'none', source: sourceOf(journey.candidate) })), row.remaining);
        // With no one here, the chance one new person would have, from the same history.
        const perPerson = current.length > 0
          ? projection.expectedAcceptances === null ? null : projection.expectedAcceptances / current.length
          : model.project(row.req, [{ current: stage.key, feedback: 'none' }], row.remaining).expectedAcceptances;
        volume = { projection, health: openReqPipelineHealth(projection, row.remaining, row.condition === 'Paused'), needed: row.remaining, perPerson, greenAt: peopleForGreen(perPerson, row.remaining) };
      }
      return { ...stage, volume, current, ever, recent: ever.filter(journey => journey.reached.get(stage.key)?.recent),
        assessed: assessed.length, stale: row.condition === 'Paused' ? [] : assessed.filter(journey => !journey.nextInterview && journey.ageDays! > baseline(row.req, journey.candidate.current_stage)!.medianDays * ratio),
        scheduled: current.filter(journey => journey.nextInterview).length,
        resolved, passed: resolved.filter(journey => journey.outcomes.get(stage.key)).length, expected: reviewQueue ? null : expected,
        transition: reviewQueue || stage.key === 'Other' ? undefined : {
          destination: destination?.label || 'Accepted',
          observed: transitions.get(row.req.req_id)?.get(stage.key)?.passed || 0,
          resolved: transitions.get(row.req.req_id)?.get(stage.key)?.total || 0,
          expected: model.estimate(row.req, stage.key, destination?.key || 'accepted'),
          benchmark: benchmark ? { target: benchmark.targetPassRate, minimum: benchmark.minPassRate } : null,
          projection: model.yieldTo(row.req, current.map(journey => ({ current: journey.current, feedback: journey.feedback || 'none', source: sourceOf(journey.candidate) })), destination?.key || 'accepted'),
        } };
    });
    const startPriority = (journey: ApplicationJourney) => journey.plannedStart ? journey.plannedStart > cutoff ? 0 : 2 : 1;
    const accepted = journeys.filter(journey => journey.acceptedAt).sort((first, second) => startPriority(first) - startPriority(second) || (first.plannedStart && second.plannedStart ? first.plannedStart.getTime() - second.plannedStart.getTime() : second.acceptedAt!.getTime() - first.acceptedAt!.getTime()));
    const result = { reqId: row.req.req_id, staleRatio: ratio, stages, visibleStageKeys: visibleStages.map(stage => stage.key), accepted, declined: journeys.filter(journey => journey.declinedAt), withdrew: journeys.filter(journey => journey.withdrewAt), upcomingStarts: accepted.filter(journey => journey.plannedStart && journey.plannedStart > cutoff),
      projection: reviewQueue ? undefined : model.project(row.req, journeys.filter(journey => journey.active).map(journey => ({ current: journey.current, feedback: journey.feedback || 'none', source: sourceOf(journey.candidate) })), row.remaining) };
    cache.set(row.req.req_id, result);
    return result;
  };
  return Object.assign(evidenceFor, { visibleStages });
}

/**
 * How much of a view's current pipeline has a verified stage-entry date behind
 * it. `assessed` is the subset of `current` whose current-stage entry date is
 * known and whose stage has a usable historical median, which is exactly what
 * the stale metric needs before it can call an application stale. A view whose
 * `assessed` is below its `current` therefore renders dashes, and the page can
 * say so with the real numbers instead of leaving a legend to explain it.
 * Only the stages a reader can actually see are counted.
 */
export function timingCoverage(evidence: ReqPipelineEvidence[]): { current: number; assessed: number } {
  let current = 0;
  let assessed = 0;
  for (const req of evidence) {
    for (const stage of req.stages) {
      if (req.visibleStageKeys && !req.visibleStageKeys.includes(stage.key)) continue;
      current += stage.current.length;
      assessed += stage.assessed;
    }
  }
  return { current, assessed };
}

export function stageMetricApplications(stage: StageEvidence, metric: PipelineMetric): ApplicationJourney[] {
  return metric === 'conversion' ? stage.resolved : stage[metric];
}

export function stageMetricValue(stage: StageEvidence, metric: PipelineMetric): string {
  if (stage.key === 'Other' && metric !== 'current' && metric !== 'stale') return '—';
  if (metric === 'conversion') {
    if (stage.resolved.length) return `${Math.round(stage.passed / stage.resolved.length * 100)}%`;
    return stage.expected ? `${Math.round(stage.expected.rate * 100)}%` : '—';
  }
  if (metric === 'stale' && stage.assessed < stage.current.length) return stage.stale.length ? `${stage.stale.length}+` : '—';
  return stageMetricApplications(stage, metric).length.toLocaleString();
}

/**
 * The count a stage or pending-start sort orders by: the number the stage box
 * shows for the selected view (current, stale, added in 7 days), or accepted
 * offers whose start date is still ahead.
 */
export function openReqSortCount(evidence: ReqPipelineEvidence, sort: string, metric: PipelineMetric = 'current'): number {
  if (sort === 'starts') return evidence.upcomingStarts.length;
  const key = sort.startsWith('stage:') ? sort.slice('stage:'.length) : '';
  const stage = evidence.stages.find(item => item.key === key);
  if (!stage) return 0;
  const list = metric === 'stale' ? stage.stale : metric === 'recent' ? stage.recent : metric === 'ever' ? stage.ever : stage.current;
  return list.length;
}

const STAGE_LABEL = new Map<PipelineStage, string>(PIPELINE_STAGES.map(stage => [stage.key, stage.label]));
/** The ATS's reason label, or null when it recorded none. */
const reasonOf = (candidate: Candidate) => candidate.rejection_reason?.trim() || null;

/**
 * What became of an application after it reached `stage`, from the facts the
 * ATS recorded, in this order: hired (the accepted offer, unless the
 * application later closed as withdrawn or rejected), the candidate
 * declined the offer, the candidate withdrew, the company rejected, moved to
 * another role, still in process (here now, or in another stage now), or
 * closed with no outcome recorded. Dates come only from recorded fields; a
 * missing one stays null. The reason is the ATS's own label, never inferred.
 */
export function journeyOutcome(journey: ApplicationJourney, stage: PipelineStage): JourneyOutcome {
  const { candidate } = journey;
  const placed = (key: PipelineStage) => STAGE_LABEL.get(key) ?? null;
  const closedAt = placed(journey.current);
  if (journey.acceptedAt || candidate.disposition === CandidateDisposition.Hired) {
    return { kind: 'hired', label: 'Hired', at: journey.acceptedAt ?? candidate.hired_at ?? null, reason: null, detail: null };
  }
  if (journey.declinedAt) return { kind: 'declined', label: 'Declined the offer', at: journey.declinedAt, reason: reasonOf(candidate), detail: null };
  if (journey.withdrewAt || candidate.disposition === CandidateDisposition.Withdrawn) {
    return { kind: 'withdrew', label: 'Withdrew', at: journey.withdrewAt ?? null, reason: reasonOf(candidate), detail: closedAt ? `at ${closedAt}` : null };
  }
  if (candidate.disposition === CandidateDisposition.Rejected) {
    return { kind: 'rejected', label: 'Rejected', at: candidate.rejected_at ?? null, reason: reasonOf(candidate), detail: closedAt ? `at ${closedAt}` : null };
  }
  if (candidate.disposition === CandidateDisposition.Transferred) {
    return { kind: 'transferred', label: 'Moved to another role', at: candidate.transferred_at ?? null, reason: null, detail: null };
  }
  if (journey.active) {
    if (journey.current === stage) return { kind: 'here', label: 'In this stage now', at: null, reason: null, detail: null };
    return { kind: 'moved', label: 'Still in process', at: null, reason: null, detail: closedAt ? `now in ${closedAt}` : null };
  }
  return { kind: 'closed', label: 'Closed, no outcome recorded', at: null, reason: null, detail: null };
}
