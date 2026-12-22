// candidateStoryService — one application's story, for the candidate page.
//
// Everything here is read from rows the app already holds, by rules other
// services own; nothing is decided here:
// - Its events: one bounded filter of the loaded events for this application
//   (its id on its role). The store keeps no per-application index.
// - The timeline: every stage it entered, from any event with a destination
//   stage (enrichment/stageEntry groupStageEntries), one step per run of the
//   same stage with the run's first entry as its date, and the days to the
//   next move by stageStaysFromEntries' rule. A record into a stage behind
//   the furthest one already reached is not a move unless it is a recorded
//   stage change (a scorecard filed late carries the stage it was for), so
//   it starts no step and ends no stay. Stages the application reached
//   with no such event (collectStagesReached: its current stage, an offer, a
//   hire, a rejection, a withdrawal; and Applied, when it records an
//   application date) take the date the application's own column records,
//   or none. A move dated after the clock has not happened and is left out.
// - Dates that cannot both be true (diagnosticsService
//   detectDateSequenceIssues, the Data health rules): a stage whose column
//   date breaks a rule is left off undated with the rule named, whether the
//   date comes from the column or from a record of it (Greenhouse writes a
//   record at each column date), and no day count runs to or from it.
//   Nothing is reordered or corrected.
// - Its current stage entry: the Open Req build's rule
//   (currentOperationalStageEntry), so the days in stage agree with every
//   Open Req surface.
// - Where it ended: roleInterviewsService candidateOutcomeOf, dated by the
//   outcome's own column (a decline by offerOutcomeOf).
// - Its offer: offerOutcomeOf and outstandingOffersService (days out, days to
//   expiry, "at Offer, nothing sent").
// - On a role's brief: the entry services/phoneBriefService listed it under;
//   an application on no list is described with the same fields, by the same
//   rules, from its journey in the Open Req build.
// - The same person's other applications: the same ATS person id.

import { CandidateDisposition, CanonicalStage, EventType } from '../types/entities';
import type { Candidate, Event, Requisition, User } from '../types/entities';
import type { DashboardConfig, StageMappingConfig } from '../types/config';
import type { DateSequenceRuleId } from '../types/dataHygieneTypes';
import { collectStagesReached, groupStageEntries, stageStaysFromEntries, type StageEntry } from './enrichment/stageEntry';
import { isEffectiveHire, isRecruitedHire } from './enrichment/selectors';
import { detectDateSequenceIssues } from './diagnosticsService';
import { currentOperationalStageEntry, validOperationalDate, type OpenReqRow } from './openReqStatusService';
import { candidateOutcomeOf, type CandidateOutcomeKind } from './roleInterviewsService';
import { offerOutcomeOf } from './offerAnalysisService';
import { daysOut, daysToExpiry, isInOfferStageNotSent } from './outstandingOffersService';
import { isUndoneOffer, withUndoneOffersShown } from './undoneOffers';
import { isRemovedInAts } from './removedInAts';
import { normalizeStage } from './stageNormalization';
import { attributeDelay } from './slaAttributionService';
import { ABANDONED_STAGE_DAYS } from './reqHealthService';
import { PIPELINE_STAGES, type PipelineStage } from './openReqStageVisibility';
import type { ApplicationJourney, ReqPipelineEvidence } from './openReqPipelineEvidence';
import type { PhoneBrief, PhoneCandidate } from './phoneBriefService';
import { calendarDays } from '../../shared/calendarDays';

type ApplicationRef = Pick<Candidate, 'candidate_id' | 'req_id'>;

/** This application's events: its id on its own role. One pass over the loaded events. */
export function applicationEvents(events: readonly Event[], application: ApplicationRef): Event[] {
  return events.filter(event => event.candidate_id === application.candidate_id && event.req_id === application.req_id);
}

// ── Timeline ────────────────────────────────────────────────────────────────

export interface StoryStep {
  stage: CanonicalStage;
  /** When it entered the stage; null when no date is recorded or the date was left out. */
  at: Date | null;
  /** Where the date comes from: a recorded move, or the application's own column. */
  dateFrom: 'event' | 'application' | null;
  /** Calendar days to the next move into a different stage; null for the last step and an undated one. */
  days: number | null;
  /** The date-order rules this step's date broke (it was left out); empty when none. */
  leftOut: string[];
  /** A move into Offer that was moved back with no offer sent (services/undoneOffers): shown here, counted nowhere. */
  undone?: true;
}

export interface StoryFlag {
  ruleId: DateSequenceRuleId;
  label: string;
}

export interface CandidateTimeline {
  steps: StoryStep[];
  /** The application's dates that cannot both be true, by the Data health rules. */
  flags: StoryFlag[];
}

const STAGE_ORDER: CanonicalStage[] = [
  CanonicalStage.LEAD, CanonicalStage.APPLIED, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE,
  CanonicalStage.FINAL, CanonicalStage.OFFER, CanonicalStage.HIRED, CanonicalStage.REJECTED, CanonicalStage.WITHDREW,
];
const STAGE_RANK = new Map(STAGE_ORDER.map((stage, index) => [stage, index]));

/** The application column that dates each stage, and the date-order rules that column can break. */
const COLUMN_OF: Partial<Record<CanonicalStage, { date: (c: Candidate) => Date | null | undefined; rules: DateSequenceRuleId[] }>> = {
  [CanonicalStage.APPLIED]: { date: c => c.applied_at, rules: ['OFFER_BEFORE_APPLIED', 'HIRE_BEFORE_APPLIED', 'EXIT_BEFORE_APPLIED'] },
  [CanonicalStage.OFFER]: { date: c => c.offer_extended_at, rules: ['OFFER_BEFORE_APPLIED', 'OFFER_ACCEPTED_BEFORE_EXTENDED'] },
  // The hire stage is reached only by a recruited hire (visitCandidateStages).
  // The hire is the accepted offer: Greenhouse dates hired_at by the
  // acceptance and writes the acceptance as the record that enters Hired.
  [CanonicalStage.HIRED]: { date: c => (isRecruitedHire(c) ? c.hired_at : null), rules: ['HIRE_BEFORE_APPLIED', 'HIRE_BEFORE_REQ_OPENED', 'OFFER_ACCEPTED_BEFORE_EXTENDED'] },
  [CanonicalStage.REJECTED]: { date: c => c.rejected_at, rules: ['EXIT_BEFORE_APPLIED'] },
  [CanonicalStage.WITHDREW]: { date: c => c.withdrawn_at, rules: ['EXIT_BEFORE_APPLIED'] },
};

/** The req-level rule is the role's, not this application's. */
const ROLE_RULES = new Set<DateSequenceRuleId>(['REQ_CLOSED_BEFORE_OPENED']);

export function buildCandidateTimeline(params: {
  candidate: Candidate;
  req: Requisition | null;
  /** This application's events (applicationEvents). */
  events: readonly Event[];
  mapping: StageMappingConfig;
  cutoff: Date;
}): CandidateTimeline {
  const { candidate, req, mapping, cutoff } = params;
  const events = params.events as Event[];
  const id = candidate.candidate_id;

  const flags: StoryFlag[] = detectDateSequenceIssues(req ? [req] : [], [candidate])
    .filter(issue => !ROLE_RULES.has(issue.ruleId) && issue.count !== null && issue.count > 0)
    .map(issue => ({ ruleId: issue.ruleId, label: issue.label }));
  const broken = new Map(flags.map(flag => [flag.ruleId, flag.label]));

  // Stages whose column date broke a rule: left off below, whatever records them.
  const leftOffStages = new Set(STAGE_ORDER.filter(stage => {
    const column = COLUMN_OF[stage];
    return !!column && column.rules.some(rule => broken.has(rule));
  }));

  // Recorded moves up to the clock, in time order. A record into a stage
  // behind the furthest one reached is not a move unless it is a stage
  // change (a late scorecard names the stage it was for); a left-off date
  // decides nothing.
  const past = events.filter(event => validOperationalDate(event.event_at, cutoff) !== null);
  const recordedEntries: StageEntry[] = groupStageEntries(withUndoneOffersShown(past), mapping, { reqIds: new Set([candidate.req_id]) }).get(id) || [];
  const entries: StageEntry[] = [];
  let furthest = STAGE_RANK.get(CanonicalStage.LEAD) as number;
  for (const entry of recordedEntries) {
    const rank = STAGE_RANK.get(entry.stage) as number;
    if (rank < furthest && entry.event.event_type !== EventType.STAGE_CHANGE) continue;
    entries.push(entry);
    if (!leftOffStages.has(entry.stage)) furthest = Math.max(furthest, rank);
  }
  const stays = stageStaysFromEntries(new Map([[id, entries]]), Number.POSITIVE_INFINITY);
  const daysByEntry = new Map<string, number>();
  for (const [stage, list] of stays) for (const stay of list) daysByEntry.set(`${stage}@${stay.enteredAt.getTime()}`, stay.days);

  // A run of the same stage is one step. A left-off stage starts none, and
  // the stay before it has no day count: it would end on a left-off date.
  const steps: StoryStep[] = [];
  entries.forEach((entry, index) => {
    if (index > 0 && entries[index - 1].stage === entry.stage) return;
    if (leftOffStages.has(entry.stage)) return;
    const next = entries.slice(index + 1).find(later => later.stage !== entry.stage);
    const days = next && leftOffStages.has(next.stage) ? undefined : daysByEntry.get(`${entry.stage}@${entry.at.getTime()}`);
    steps.push({ stage: entry.stage, at: entry.at, dateFrom: 'event', days: days === undefined ? null : days, leftOut: [], ...(isUndoneOffer(entry.event) ? { undone: true as const } : {}) });
  });

  // Stages the application reached with no recorded move: its own column's
  // date, when it holds a usable one; a current stage, the Open Req build's
  // entry for it.
  const recorded = new Set(steps.map(step => step.stage));
  const reached = new Set(collectStagesReached([candidate], past, mapping).get(id) || []);
  // Every application was applied for: its application date leads when it records one.
  if (candidate.applied_at) reached.add(CanonicalStage.APPLIED);
  const current = candidate.current_stage ? normalizeStage(candidate.current_stage, mapping) : null;
  const extra: StoryStep[] = [];
  for (const stage of STAGE_ORDER) {
    if (!reached.has(stage) || recorded.has(stage)) continue;
    const column = COLUMN_OF[stage];
    const leftOut = (column ? column.rules : []).filter(rule => broken.has(rule)).map(rule => broken.get(rule) as string);
    const date = leftOut.length ? null
      : column ? validOperationalDate(column.date(candidate), cutoff)
      : stage === current ? currentStageEntry(candidate, events, cutoff).at
      : null;
    extra.push({ stage, at: date, dateFrom: date ? 'application' : null, days: null, leftOut });
  }

  // Dated steps in time order, then the undated ones in the pipeline's order.
  const ordered = [...steps, ...extra].sort((a, b) => {
    if (a.at && b.at) return a.at.getTime() - b.at.getTime() || (STAGE_RANK.get(a.stage) as number) - (STAGE_RANK.get(b.stage) as number);
    if (a.at || b.at) return a.at ? -1 : 1;
    return (STAGE_RANK.get(a.stage) as number) - (STAGE_RANK.get(b.stage) as number);
  });
  return { steps: ordered, flags };
}

// ── Now ─────────────────────────────────────────────────────────────────────

/** A current application's move into its current stage and the calendar days since; both null when not recorded or not current. */
export function currentStageEntry(candidate: Candidate, events: readonly Event[], cutoff: Date): { at: Date | null; days: number | null } {
  if (candidate.disposition !== CandidateDisposition.Active || isEffectiveHire(candidate)) return { at: null, days: null };
  const at = currentOperationalStageEntry(candidate, events as Event[], cutoff);
  return { at, days: at ? calendarDays(cutoff, at) : null };
}

export interface ApplicationOutcome {
  kind: CandidateOutcomeKind;
  /** The date its own column records for the outcome; null when none, and for an application still open. */
  at: Date | null;
}

const CLOSED_KINDS = new Set<CandidateOutcomeKind>(['hired', 'declined', 'rejected', 'withdrew', 'transferred']);

/** Where the application stands: hired, an offer declined, rejected, withdrew, moved to another role, or still open. */
export function applicationOutcome(candidate: Candidate): ApplicationOutcome {
  const { kind } = candidateOutcomeOf(candidate);
  const at = kind === 'hired' ? candidate.hired_at
    : kind === 'declined' ? offerOutcomeOf(candidate).resolvedAt
    : kind === 'rejected' ? candidate.rejected_at
    : kind === 'withdrew' ? candidate.withdrawn_at
    : kind === 'transferred' ? candidate.transferred_at
    : null;
  return { kind, at: at ?? null };
}

/** The application is closed: nothing is left to do on it. */
export const isClosedOutcome = (kind: CandidateOutcomeKind): boolean => CLOSED_KINDS.has(kind);

// ── Offer ───────────────────────────────────────────────────────────────────

/** out = sent and waiting on the candidate; closed = the application closed with the offer out and no decision; notSent = at Offer, nothing sent. */
export type OfferStatus = 'out' | 'accepted' | 'declined' | 'closed' | 'notSent';

export interface OfferFacts {
  status: OfferStatus;
  sentAt: Date | null;
  /** Calendar days since it was sent, while it is out; negative when dated ahead of today. */
  daysOut: number | null;
  expiresAt: Date | null;
  /** Calendar days until it lapses, while it is out; negative once it has. */
  daysToExpiry: number | null;
  /** When the candidate accepted or declined, or the application closed; null when not recorded. */
  resolvedAt: Date | null;
  /** The start date the ATS recorded on the offer. */
  plannedStart: Date | null;
}

/** The application's offer, by the Offers rules; null when it has none and is not at Offer. */
export function offerFacts(candidate: Candidate, mapping: StageMappingConfig, today: Date): OfferFacts | null {
  const sentAt = candidate.offer_extended_at ?? null;
  const decided = offerOutcomeOf(candidate);
  const hasOffer = !!sentAt || !!candidate.offer_accepted_at || !!candidate.offer_declined_at;
  if (!hasOffer) {
    if (!isInOfferStageNotSent(candidate, mapping)) return null;
    return { status: 'notSent', sentAt: null, daysOut: null, expiresAt: null, daysToExpiry: null, resolvedAt: null, plannedStart: null };
  }
  const status: OfferStatus = decided.outcome === 'pending' ? 'out' : decided.outcome;
  const out = status === 'out';
  const expiresAt = candidate.offer_expires_at ?? null;
  return {
    status,
    sentAt,
    daysOut: out ? daysOut(sentAt, today) : null,
    expiresAt,
    daysToExpiry: out ? daysToExpiry(expiresAt, today) : null,
    resolvedAt: decided.resolvedAt,
    plannedStart: candidate.planned_start_at ?? null,
  };
}

// ── On the role's brief ─────────────────────────────────────────────────────

/** The brief list an application is on, in the order a page names them. */
export type BriefListKey = 'offerNotSent' | 'closeToOffer' | 'closeToOfferUntimed' | 'stuckAfterYes' | 'waiting' | 'parked';

export interface BriefPlace {
  item: PhoneCandidate;
  /** Every list it is on (stuck after a yes is also waiting). */
  lists: BriefListKey[];
}

/** Where the brief lists this application; null when it is on no list. */
export function briefPlaceOf(brief: PhoneBrief, application: ApplicationRef): BriefPlace | null {
  const same = (item: PhoneCandidate) => item.candidate.candidate_id === application.candidate_id && item.row.req.req_id === application.req_id;
  const any = () => true;
  const places: Array<[BriefListKey, PhoneCandidate[], (item: PhoneCandidate) => boolean]> = [
    ['offerNotSent', brief.closeToOffer, item => item.offerNotSent],
    ['closeToOffer', brief.closeToOffer, item => !item.offerNotSent],
    ['closeToOfferUntimed', brief.closeToOfferUntimed, any],
    ['stuckAfterYes', brief.stuckAfterYes, any],
    ['waiting', brief.waiting, any],
    ['parked', brief.parked, any],
  ];
  const lists: BriefListKey[] = [];
  const found: PhoneCandidate[] = [];
  for (const [key, items, when] of places) {
    const item = items.find(entry => same(entry) && when(entry));
    if (!item) continue;
    lists.push(key);
    found.push(item);
  }
  return found.length ? { item: found[0], lists } : null;
}

/** The application's journey on its role's evidence, with the stage it is current in; null when it is not current there. */
export function journeyOf(evidence: ReqPipelineEvidence, candidateId: string): { journey: ApplicationJourney; stage: PipelineStage; stageLabel: string } | null {
  for (const stage of evidence.stages) {
    const journey = stage.current.find(item => item.candidate.candidate_id === candidateId);
    if (journey) return { journey, stage: stage.key, stageLabel: STAGE_LABEL.get(stage.key) || stage.label };
  }
  return null;
}

const STAGE_LABEL = new Map<string, string>(PIPELINE_STAGES.map(stage => [stage.key, stage.label]));

/**
 * An application the brief lists nowhere, in the brief's own shape, by the
 * brief's own rules (services/phoneBriefService): the wait against the
 * stage's usual time, the votes, the chance, the next interview, whose move
 * it is by the stage's SLA owner, and parked at ABANDONED_STAGE_DAYS with
 * nothing booked. It is on no list, so it is never called late here.
 */
export function phoneItemOf(params: {
  journey: ApplicationJourney;
  stage: PipelineStage;
  stageLabel: string;
  row: OpenReqRow;
  staleRatio: number | null;
  config: DashboardConfig;
  reqById: Map<string, Requisition>;
  userById: Map<string, User>;
}): PhoneCandidate {
  const { journey, stage, row, staleRatio, config } = params;
  const usual = journey.stageBaseline ? journey.stageBaseline.medianDays : null;
  const owner = attributeDelay(stage, row.req.req_id, params.reqById, params.userById);
  const ownerKind = owner.owner_type === 'HM' || owner.owner_type === 'RECRUITER' ? owner.owner_type : null;
  const booked = journey.nextInterview !== null;
  return {
    journey,
    candidate: journey.candidate,
    row,
    stage,
    stageLabel: params.stageLabel,
    ageDays: journey.ageDays,
    usualDays: usual,
    lineDays: usual !== null && staleRatio !== null ? usual * staleRatio : null,
    votes: journey.votes || { yes: 0, no: 0 },
    offerChance: journey.offerChance || null,
    nextInterviewAt: journey.nextInterview ? journey.nextInterview.at : null,
    offerNotSent: stage === CanonicalStage.OFFER && isInOfferStageNotSent(journey.candidate, config.stageMapping),
    parked: !booked && journey.ageDays !== null && journey.ageDays >= ABANDONED_STAGE_DAYS,
    owner: owner.owner_id && ownerKind ? { id: owner.owner_id, kind: ownerKind } : null,
  };
}

// ── The same person ─────────────────────────────────────────────────────────

/** The same person's other applications in the loaded rows (the same ATS person id), latest application first. */
export function otherApplications(candidates: readonly Candidate[], candidate: Candidate): Candidate[] {
  const person = (candidate.ats_candidate_id || '').trim();
  if (!person) return [];
  return candidates
    .filter(other => other.candidate_id !== candidate.candidate_id && (other.ats_candidate_id || '').trim() === person && !isRemovedInAts(other))
    .sort((a, b) => {
      const at = a.applied_at ? a.applied_at.getTime() : null;
      const bt = b.applied_at ? b.applied_at.getTime() : null;
      if (at === null || bt === null) return at === bt ? a.candidate_id.localeCompare(b.candidate_id) : at === null ? 1 : -1;
      return bt - at || a.candidate_id.localeCompare(b.candidate_id);
    });
}
