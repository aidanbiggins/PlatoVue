// phoneBrief
//
// What the phone shows at a glance, read from builds the app already runs:
// the Open Req build (each open role's applications, their feedback, how long
// they have waited against their stage's usual time) and the metrics worker's
// follow-ups (scorecards owed). Nothing here passes over the whole store; it
// walks the in-scope roles' current applications, which the build already
// holds.
//
// One yardstick per question, each an existing rule:
// - Waiting too long is the Open Req stale rule: time in the current stage
//   past the stage's historical median × the workspace's stale multiplier,
//   with nothing booked, on a role that is not paused. Only at the steps
//   where waiting costs hires (PACE_ALERT_STEPS), as the pace alerts are.
// - A yes: every scorecard filed on the application so far says yes (each
//   reviewer's latest card, any interview stage, yes or strong yes; no
//   decision is not a vote), counted in the Open Req build (journey.votes). A
//   card still owed is not a no, so the words are "every scorecard filed".
// - A scorecard is owed by the Productivity follow-ups rule: an interviewer
//   on a held interview with no card, past the grace.
// - Whose move it is comes from the SLA owner of the stage (attributeDelay),
//   as the pace actions on Command Center name it: the hiring manager at HM
//   screen, onsite and final, the role's recruiter at the recruiter screen.
// - Parked is the hiring runway's and ghost detection's rule: ABANDONED_STAGE_DAYS
//   (30) or more in the stage with nothing booked, at the alert steps and at
//   Offer with nothing sent. It is decided first: a parked application is not
//   in flight, so it is never "close to offer" or a nudge; it is listed apart,
//   as likely to need closing in the ATS. In practice most past-the-usual-time
//   applications are parked, and mixing them in buried the live ones.

import { CanonicalStage } from '../types/entities';
import type { Candidate, Requisition, User } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import type { OpenReqRow } from './openReqStatusService';
import type { ApplicationJourney, ReqPipelineEvidence } from './openReqPipelineEvidence';
import type { ProjectionEstimate } from './openReqProjection';
import { PIPELINE_STAGES, type PipelineStage } from './openReqStageVisibility';
import { openReqPipelineHealth, type PipelineHealth } from './openReqPipelineHealth';
import { isReviewQueue } from './requisitionPurpose';
import { PACE_ALERT_STEPS } from './paceService';
import { attributeDelay } from './slaAttributionService';
import { isInOfferStageNotSent } from './outstandingOffersService';
import { makeActionableHMFilter, makeActionableRecruiterFilter } from './enrichment/selectors';
import { interviewPersonKeyOf } from './interviewLength';
import { ABANDONED_STAGE_DAYS } from './reqHealthService';
import type { ScorecardChaseRow } from '../types/recruiterProductivityTypes';

/** Whose move it is, by the stage's SLA owner. */
export type PhoneOwnerKind = 'HM' | 'RECRUITER';

export interface PhoneCandidate {
  journey: ApplicationJourney;
  candidate: Candidate;
  row: OpenReqRow;
  stage: PipelineStage;
  stageLabel: string;
  /** Whole days in the current stage from its verified entry; null when unknown. */
  ageDays: number | null;
  /** The stage's historical median this wait is held against; null when no cohort has the stays it needs. */
  usualDays: number | null;
  /** The age past which the stale rule calls it waiting too long: usual × the stale multiplier. */
  lineDays: number | null;
  votes: { yes: number; no: number };
  offerChance: ProjectionEstimate | null;
  nextInterviewAt: Date | null;
  /** At the Offer stage with no offer sent yet. */
  offerNotSent: boolean;
  /** ABANDONED_STAGE_DAYS or more in the stage, with nothing booked. */
  parked: boolean;
  owner: { id: string; kind: PhoneOwnerKind } | null;
}

export type PhonePersonRole = 'HM' | 'RECRUITER' | 'INTERVIEWER';

export interface PhonePerson {
  /** One key per person, whichever Greenhouse record an id came from. */
  key: string;
  /** Every id this person appears under here, owner ids first. */
  ids: string[];
  roles: PhonePersonRole[];
  /** Candidates waiting past their stage's usual time on a step this person owns, not parked. */
  waiting: PhoneCandidate[];
  /** Of `waiting`, those whose every reviewer said yes. */
  waitingAfterYes: number;
  /** Scorecards this person owes, longest wait first. */
  scorecards: ScorecardChaseRow[];
  /** The longest wait among their items, in days; null when none is dated. */
  oldestDays: number | null;
}

export interface PhoneRole {
  row: OpenReqRow;
  health: PipelineHealth;
  /** Applications waiting past their stage's usual time (the stale rule) at the alert steps, not parked. */
  waiting: PhoneCandidate[];
  closeToOffer: PhoneCandidate[];
  parked: PhoneCandidate[];
}

export interface PhoneBrief {
  /** Late stage, every reviewer yes, inside the usual time or booked; plus Offer stage with nothing sent. Most likely first. */
  closeToOffer: PhoneCandidate[];
  /** Late stage, every filed scorecard yes, but with no entry date or no usual time for the stage. Never called on time or late. */
  closeToOfferUntimed: PhoneCandidate[];
  /** Waiting past the usual time with nothing booked, after every reviewer said yes, not parked. Latest stage first. */
  stuckAfterYes: PhoneCandidate[];
  /** Everyone waiting past the usual time at the alert steps, not parked (the People list's waits). */
  waiting: PhoneCandidate[];
  /** Parked at an alert step or at Offer with nothing sent: ABANDONED_STAGE_DAYS+ in the stage, nothing booked. */
  parked: PhoneCandidate[];
  people: PhonePerson[];
  /** Open roles in scope (not paused, not review queues), needing attention first. */
  roles: PhoneRole[];
  /** Current applications at the alert steps, and how many of them the stale rule could time. */
  timing: { current: number; assessed: number };
}

/** How many rows the top of each brief list shows (the phone's Today; Ask's roles needing attention). */
export const BRIEF_LIST_TOP = 3;

/**
 * The roles needing attention by the Open Req rules (condition 'Needs
 * attention': a no-movement or stage-aging finding), in the brief's order.
 * The one "needs attention" list: the phone's Today shows its first
 * BRIEF_LIST_TOP, and Ask leads with the same ones.
 */
export const attentionRoles = (roles: PhoneRole[]) => roles.filter(role => role.row.condition === 'Needs attention');

const LATE_STAGES = new Set<string>([CanonicalStage.ONSITE, CanonicalStage.FINAL]);

/** Every scorecard filed on the application so far says yes (and at least one is filed). */
export function saidYes(journey: Pick<ApplicationJourney, 'votes'>): boolean {
  return (journey.votes?.yes ?? 0) > 0 && (journey.votes?.no ?? 0) === 0;
}
const ALERT_STEPS = new Set<string>(PACE_ALERT_STEPS);
const STAGE_LABEL = new Map<string, string>(PIPELINE_STAGES.map(stage => [stage.key, stage.label]));

const byChance = (a: PhoneCandidate, b: PhoneCandidate) =>
  Number(b.offerNotSent) - Number(a.offerNotSent)
  || (b.offerChance?.rate ?? -1) - (a.offerChance?.rate ?? -1)
  || b.votes.yes - a.votes.yes
  || a.candidate.candidate_id.localeCompare(b.candidate.candidate_id);
const STAGE_RANK = new Map<string, number>(PIPELINE_STAGES.map((stage, index) => [stage.key, index]));
/** The latest stage first (closest to a hire), then how far past the line, then the longest wait. */
const byOverdue = (a: PhoneCandidate, b: PhoneCandidate) =>
  (STAGE_RANK.get(b.stage) ?? -1) - (STAGE_RANK.get(a.stage) ?? -1)
  || ((b.ageDays ?? 0) - (b.lineDays ?? 0)) - ((a.ageDays ?? 0) - (a.lineDays ?? 0))
  || (b.ageDays ?? 0) - (a.ageDays ?? 0)
  || a.candidate.candidate_id.localeCompare(b.candidate.candidate_id);

export interface PhoneBriefInput {
  /** Open Req rows already narrowed to the master filters. */
  rows: OpenReqRow[];
  evidenceFor: (row: OpenReqRow) => ReqPipelineEvidence;
  config: DashboardConfig;
  requisitions: Requisition[];
  users: User[];
  /** Every owed scorecard from the follow-ups (owedRows); null while the worker has not answered. */
  owedScorecards: ScorecardChaseRow[] | null;
}

export function buildPhoneBrief(input: PhoneBriefInput): PhoneBrief {
  const { rows, evidenceFor, config, requisitions, users } = input;
  const reqById = new Map(requisitions.map(req => [req.req_id, req]));
  const userById = new Map(users.map(user => [user.user_id, user]));
  const actionableHM = makeActionableHMFilter(users);
  const actionableRecruiter = makeActionableRecruiterFilter(users);
  const personKey = interviewPersonKeyOf(users);

  const closeToOffer: PhoneCandidate[] = [];
  const closeToOfferUntimed: PhoneCandidate[] = [];
  const stuckAfterYes: PhoneCandidate[] = [];
  const waiting: PhoneCandidate[] = [];
  const parked: PhoneCandidate[] = [];
  const roles: PhoneRole[] = [];
  const timing = { current: 0, assessed: 0 };
  const inScope = new Set<string>();

  for (const row of rows) {
    if (isReviewQueue(row.req.req_id, config)) continue;
    inScope.add(row.req.req_id);
    // A paused role is not an open role here, as on Open Req Status: no list, no count.
    if (row.condition === 'Paused') continue;
    const evidence = evidenceFor(row);
    const role: PhoneRole = { row, health: openReqPipelineHealth(evidence.projection, row.remaining, false), waiting: [], closeToOffer: [], parked: [] };
    roles.push(role);
    const ratio = evidence.staleRatio ?? null;
    for (const stage of evidence.stages) {
      if (stage.key === 'Other') continue;
      const stale = new Set(stage.stale);
      const alert = ALERT_STEPS.has(stage.key);
      if (alert) { timing.current += stage.current.length; timing.assessed += stage.assessed; }
      for (const journey of stage.current) {
        const usual = journey.stageBaseline?.medianDays ?? null;
        const item = (): PhoneCandidate => {
          const owner = attributeDelay(stage.key, row.req.req_id, reqById, userById);
          const ownerKind = owner.owner_type === 'HM' || owner.owner_type === 'RECRUITER' ? owner.owner_type : null;
          return {
            journey, candidate: journey.candidate, row, stage: stage.key, stageLabel: STAGE_LABEL.get(stage.key) ?? stage.label,
            ageDays: journey.ageDays, usualDays: usual, lineDays: usual !== null && ratio !== null ? usual * ratio : null,
            votes: journey.votes ?? { yes: 0, no: 0 }, offerChance: journey.offerChance ?? null,
            nextInterviewAt: journey.nextInterview?.at ?? null,
            offerNotSent: stage.key === CanonicalStage.OFFER && isInOfferStageNotSent(journey.candidate, config.stageMapping),
            parked: isParked,
            owner: owner.owner_id && ownerKind ? { id: owner.owner_id, kind: ownerKind } : null,
          };
        };
        const positive = saidYes(journey);
        const booked = journey.nextInterview !== null;
        const isParked = !booked && journey.ageDays !== null && journey.ageDays >= ABANDONED_STAGE_DAYS;
        if (stage.key === CanonicalStage.OFFER) {
          if (!isInOfferStageNotSent(journey.candidate, config.stageMapping)) continue;
          const entry = item();
          if (isParked) { parked.push(entry); role.parked.push(entry); continue; }
          closeToOffer.push(entry); role.closeToOffer.push(entry);
          continue;
        }
        if (!alert) continue;
        // Parked first: 30+ days with nothing booked is not in flight, whatever its stage's usual time.
        if (isParked) { const entry = item(); parked.push(entry); role.parked.push(entry); continue; }
        if (stale.has(journey)) {
          const entry = item();
          waiting.push(entry);
          role.waiting.push(entry);
          if (positive) stuckAfterYes.push(entry);
          continue;
        }
        if (!positive || !LATE_STAGES.has(stage.key)) continue;
        // Booked, or timed and inside the line (stale ones were taken above):
        // on its way. Not timed (no entry date, or no usual time for the
        // stage yet): listed apart, never called on time.
        const timed = booked || (journey.ageDays !== null && usual !== null && usual > 0);
        const entry = item();
        if (!timed) { closeToOfferUntimed.push(entry); continue; }
        closeToOffer.push(entry); role.closeToOffer.push(entry);
      }
    }
  }

  closeToOffer.sort(byChance);
  closeToOfferUntimed.sort(byChance);
  stuckAfterYes.sort(byOverdue);
  waiting.sort(byOverdue);
  parked.sort(byOverdue);

  // People: whose move each wait is, and who owes each scorecard.
  const people = new Map<string, PhonePerson>();
  const personFor = (id: string, role: PhonePersonRole): PhonePerson | null => {
    const key = personKey(id);
    if (!key) return null;
    let person = people.get(key);
    if (!person) { person = { key, ids: [], roles: [], waiting: [], waitingAfterYes: 0, scorecards: [], oldestDays: null }; people.set(key, person); }
    if (!person.ids.includes(id)) person.ids.push(id);
    if (!person.roles.includes(role)) person.roles.push(role);
    return person;
  };
  const older = (person: PhonePerson, days: number | null) => {
    if (days !== null && (person.oldestDays === null || days > person.oldestDays)) person.oldestDays = days;
  };
  for (const entry of waiting) {
    if (!entry.owner) continue;
    const actionable = entry.owner.kind === 'HM' ? actionableHM(entry.owner.id) : actionableRecruiter(entry.owner.id);
    if (!actionable) continue;
    const person = personFor(entry.owner.id, entry.owner.kind);
    if (!person) continue;
    person.waiting.push(entry);
    if (saidYes(entry.journey)) person.waitingAfterYes++;
    older(person, entry.ageDays);
  }
  for (const card of input.owedScorecards ?? []) {
    if (!card.interviewerId || !inScope.has(card.reqId) || !actionableHM(card.interviewerId)) continue;
    const person = personFor(card.interviewerId, 'INTERVIEWER');
    if (!person) continue;
    person.scorecards.push(card);
    older(person, card.daysWaiting);
  }
  const ranked = [...people.values()].sort((a, b) =>
    b.waitingAfterYes - a.waitingAfterYes
    || (b.waiting.length + b.scorecards.length) - (a.waiting.length + a.scorecards.length)
    || (b.oldestDays ?? -1) - (a.oldestDays ?? -1)
    || a.key.localeCompare(b.key));

  const conditionRank: Record<OpenReqRow['condition'], number> = { 'Needs attention': 0, 'Unable to assess': 1, 'No detected issues': 2, Paused: 3 };
  const toneRank: Record<PipelineHealth['tone'], number> = { danger: 0, warning: 1, neutral: 2, success: 3 };
  roles.sort((a, b) =>
    conditionRank[a.row.condition] - conditionRank[b.row.condition]
    || b.waiting.length - a.waiting.length
    || toneRank[a.health.tone] - toneRank[b.health.tone]
    || a.row.req.req_title.localeCompare(b.row.req.req_title, undefined, { numeric: true })
    || a.row.req.req_id.localeCompare(b.row.req.req_id));

  return { closeToOffer, closeToOfferUntimed, stuckAfterYes, waiting, parked, people: ranked, roles, timing };
}

/** A person's name from any of their ids, else null (the screen says "Unnamed"). */
export function phonePersonName(person: Pick<PhonePerson, 'ids'>, userById: ReadonlyMap<string, User>): string | null {
  for (const id of person.ids) {
    const name = userById.get(id)?.name;
    if (name) return name;
  }
  return null;
}
