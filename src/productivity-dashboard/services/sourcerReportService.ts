/**
 * sourcerReport — where a sourcer's time went, and whether it paid off.
 *
 * Greenhouse keeps one footprint of a sourcer: the applications credited to
 * them (`sourced_by_id`), with the date each person was added, the req, the
 * channel, whether it was a prospect (found and attached before applying)
 * and what happened next. It records no hours and no outreach. So this
 * report answers, from that footprint alone:
 *
 *   where the time went   candidates added per week per req
 *   whether it paid off   the funnel of what they added, beside the funnel
 *                         of inbound applicants on the same reqs, same period
 *   what they are not on  open reqs with no sourced add in the range
 *   how fast it moved     days from add to the recruiter's first screen
 *
 * Every application added in the range falls in one of four groups, and
 * the four add up to the whole (enrichment/sourcedCredit.ts, shared with
 * the Productivity page; owner's rule, 2026-10-10):
 *
 *   sourced                      credited to someone (`sourced_by_id`) AND on
 *                                a channel that shows sourcing: Greenhouse
 *                                source type Prospecting, a source named for
 *                                sourcing, or a prospect with no other
 *                                channel named
 *   sourced, no sourcer credit   a sourcing channel, but no one credited (an
 *                                agent's lead, a credit never set)
 *   referrals                    channel Referral, whoever is credited: a
 *                                referral a recruiter loaded is still a
 *                                referral, not sourced; one the referrer
 *                                submitted is not inbound either
 *   inbound                      everything else, credited or not: job-board,
 *                                career-site, agency and internal applications
 *
 * Greenhouse credits every application to someone: the sourcer, but also
 * whoever loaded or moved a job-board applicant, and the referring employee
 * on a referral. A credit alone is not sourcing: of one org's credited
 * non-referral hires in 90 days, 23 were Indeed or LinkedIn applicants and
 * 4 came from a Prospecting source. So the channel must show sourcing too.
 *
 * The measurement window is the master date range (capped at today; 90 days
 * without one). "Added" is applied_at — the day the application came to be.
 * Everything drills to the rows it was counted from.
 *
 * Two cohorts, each with its own rows: the applications added in the range
 * (`ledger`, what every add, funnel and screen number is counted from) and
 * the sourced applications hired in the range, whenever they were added
 * (`hires`, what every hires-in-range number is counted from). A sourcer
 * with a hire in the range and no add in it still has a row.
 *
 * Progress is measured on the report clock (`now`): an event dated after it
 * (an interview booked for next week) is an appointment, not a stage
 * reached, a first screen or a day count. A booking whose slot has passed
 * counts only when the Interview Calendar calls that sitting held
 * (`classifyInterviewSittings`: marked complete, or a scorecard filed for
 * it); a lapsed booking did not happen. A real stage change, or any other
 * entry event, counts as it always has.
 *
 * Screens sat count every interview held in the range with the person on
 * the panel, by the same rule: marked complete, a scorecard filed against
 * the booking, or a scorecard that is the only record of an interview never
 * scheduled in Greenhouse (while config.countScorecardOnlyInterviews is on).
 */

import { startOfDay, startOfWeek, addWeeks, subDays, format } from 'date-fns';
import type { Candidate, Event, Requisition, User, MetricFilters } from '../types';
import { CanonicalStage, CandidateDisposition, EventType } from '../types';
import type { InterviewStepMap, StageMappingConfig } from '../types/config';
import { reqMatchesFilters } from './filterUtils';
import { groupStageEntries, stagesReachedFromEntries } from './enrichment/stageEntry';
import { isOpenReq, isEffectiveHire, isPlaceholderRecruiterId } from './enrichment/selectors';
import { compareStages } from './stageNormalization';
import { recordedInterviewerIds, recruiterFormOf } from './enrichment/screenCredit';
import { isInboundApplication, isReferralApplication, isSourcedCredit, isUncreditedSourced } from './enrichment/sourcedCredit';
import { bookedKitsOf, classifyInterviewSittings, isHeldStatus, type ClassifiedSitting } from './interviewCalendarService';
import { calendarDays } from '../../shared/calendarDays';

export const DEFAULT_SOURCER_PERIOD_DAYS = 90;

/** What a row names in place of a sourcer when the application is Sourced but credits no one. */
export const NO_SOURCER_CREDITED = 'No sourcer credited';

export interface SourcerFunnel {
  added: number;
  screened: number;
  submitted: number;
  onsite: number;
  offered: number;
  hired: number;
}

export type SourcedOutcome = 'active' | 'hired' | 'rejected' | 'withdrawn' | 'transferred';

/** One sourced application: the row every tile and cell resolves to. */
export interface SourcedCandidateRow {
  candidateId: string;
  /** ATS person id when the row has one; the screen resolves the name and the Greenhouse link from the ids. */
  atsCandidateId: string | null;
  reqId: string;
  reqTitle: string;
  fn: string;
  recruiterId: string | null;
  recruiterName: string | null;
  /** Null for an application whose channel is Sourced but that names no sourcer. */
  sourcerId: string | null;
  /** NO_SOURCER_CREDITED when sourcerId is null. */
  sourcerName: string;
  addedAt: Date;
  /** Null when the ATS has not said. */
  prospect: boolean | null;
  source: string | null;
  /** Furthest pipeline stage reached (LEAD…OFFER, or HIRED). Null when nothing beyond applied is recorded. */
  furthestStage: CanonicalStage | null;
  outcome: SourcedOutcome;
  hiredAt: Date | null;
  firstScreenAt: Date | null;
  daysToScreen: number | null;
}

/**
 * A sourced application in either cohort, as a drill shows it. The add date
 * is null only on a hire whose application date the ATS never recorded;
 * every add in the range has one.
 */
export type SourcedApplicationRow = Omit<SourcedCandidateRow, 'addedAt'> & { addedAt: Date | null };

export interface SourcerReqRow {
  reqId: string;
  reqTitle: string;
  fn: string;
  recruiterName: string | null;
  open: boolean;
  added: number;
  screened: number;
  hired: number;
  lastAddedAt: Date;
  /** Adds per week, aligned to report.weeks. */
  weeks: number[];
}

export interface SourcerRow {
  sourcerId: string;
  name: string;
  added: number;
  prospects: number;
  /** Adds where the ATS did not say whether it was a prospect. */
  prospectUnknown: number;
  reqs: number;
  functions: number;
  /** Their adds in the range, and how far those got. */
  funnel: SourcerFunnel;
  /** Inbound applicants (not sourced, not a sourcing channel with no credit, not a referral; credited or not) on the same reqs, added in the same range. */
  inbound: SourcerFunnel;
  /** Applications on a sourcing channel naming no one, on the same reqs, added in the same range. Absent from reports built before the group existed. */
  uncredited?: SourcerFunnel;
  /** Referrals on the same reqs, added in the same range, whoever is credited. Absent from reports built before the group existed. */
  referrals?: SourcerFunnel;
  /** Their sourced candidates hired in the range, whenever they were added: their rows in report.hires. */
  hiresInRange: number;
  /** Recruiter screens and interviews they sat in the range. */
  screensSat: number;
  medianDaysToScreen: number | null;
  /** Adds still active that have not reached a screen (or anything past it). */
  unscreened: number;
  /** Share of every sourced add in the range. */
  share: number | null;
  byWeek: number[];
  byReq: SourcerReqRow[];
}

export interface CoverageRow {
  reqId: string;
  reqTitle: string;
  fn: string;
  recruiterName: string | null;
  openedAt: Date | null;
  sourcedInRange: number;
  inboundInRange: number;
  /** Applications on a sourcing channel naming no one, added in the range. Absent from reports built before the group existed. */
  uncreditedInRange?: number;
  lastSourcedAt: Date | null;
  lastSourcedBy: string | null;
}

/**
 * Applications on a sourcing channel that name no one in Greenhouse, added
 * in the range on the reqs in scope. Their own group: credited to no one,
 * and not inbound.
 */
export interface UncreditedSourced {
  count: number;
  /** Of those, how many reached a recruiter screen or further. */
  screened: number;
  /** One row per application, newest first; sourcerName is NO_SOURCER_CREDITED. */
  rows: SourcedCandidateRow[];
  /** Per owner of the req (its recruiter), most first. */
  byReqOwner: Array<{ recruiterId: string | null; recruiterName: string | null; count: number }>;
  /** Those on the reqs the sourced cohort touched: the third row beside sourcedFunnel and inboundFunnel. */
  sameReqsFunnel: SourcerFunnel;
}

/**
 * Referrals added in the range on the reqs in scope, whoever is credited:
 * their own group, neither sourced nor inbound.
 */
export interface ReferralGroup {
  count: number;
  /** One row per application, newest first; sourcerName is whoever Greenhouse credited, or NO_SOURCER_CREDITED. */
  rows: SourcedCandidateRow[];
  /** Those on the reqs the sourced cohort touched: the row beside sourcedFunnel and inboundFunnel. */
  sameReqsFunnel: SourcerFunnel;
}

export interface SourcerReport {
  asOf: Date;
  period: { start: Date; end: Date; days: number };
  /** Week starts covering the period, oldest first. */
  weeks: Date[];
  org: {
    added: number;
    prospects: number;
    /** Sourcers with an add or a hire in the range: the rows of report.sourcers. */
    sourcers: number;
    /** report.hires.length. */
    sourcedHiresInRange: number;
    /** Hires per add, cohort of the range, sourced vs inbound on the reqs the sourcers touched. */
    sourcedFunnel: SourcerFunnel;
    inboundFunnel: SourcerFunnel;
    /** Absent from reports built before the group existed. */
    uncreditedSourced?: UncreditedSourced;
    /** Referrals, their own group beside sourced and inbound. Absent from reports built before it existed. */
    referrals?: ReferralGroup;
    medianDaysToScreen: number | null;
    openReqs: number;
    uncoveredOpenReqs: number;
  };
  sourcers: SourcerRow[];
  coverage: CoverageRow[];
  /** The add cohort: sourced applications (credited, on a sourcing channel), added in the range, newest first. */
  ledger: SourcedCandidateRow[];
  /** The hire cohort: sourced applications hired in the range whenever they were added, latest hire first. */
  hires: SourcedApplicationRow[];
  caveats: string[];
}

export interface SourcerReportInput {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  stageMapping: StageMappingConfig;
  /** Dimension filters scope the reqs; the date range is the measurement window. */
  filters?: MetricFilters;
  now?: Date;
  /** The tenant's Greenhouse host for deep links (config.greenhouseAppHost); the report runs in a worker with no access to config. */
  greenhouseAppHost?: string | null;
  /** config.countScorecardOnlyInterviews, the held rule's switch; unset means on (the saved org config is not merged with defaults key by key). */
  countScorecardOnlyInterviews?: boolean;
  /** config.timezone, the org's IANA zone: a recorded sitting is placed on the day its card names in that zone. */
  timezone?: string;
  /** config.interviewSteps, the admin's step mapping: a plain object, so it crosses into the worker. */
  interviewSteps?: InterviewStepMap;
  /**
   * The interview kits ever booked (bookedKitsOf over the whole loaded store),
   * sorted: a plain list so it crosses into the worker (carried for the
   * interview-steps mapping; it no longer drops any card). Unset, it is asked of
   * `events`, which is right only when they are the whole store;
   * slimSourcerInput fills it in before it drops anything.
   */
  bookedKits?: readonly string[];
}

/** Titles and names in reading order: "Role 2" before "Role 10". */
const NUMERIC: Intl.CollatorOptions = { numeric: true };

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m];
}

const emptyFunnel = (): SourcerFunnel => ({ added: 0, screened: 0, submitted: 0, onsite: 0, offered: 0, hired: 0 });

const PIPELINE_STAGES = new Set<CanonicalStage>([
  CanonicalStage.LEAD, CanonicalStage.APPLIED, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN,
  CanonicalStage.ONSITE, CanonicalStage.FINAL, CanonicalStage.OFFER, CanonicalStage.HIRED,
]);

function furthestOf(reached: Set<CanonicalStage> | undefined): CanonicalStage | null {
  if (!reached) return null;
  let best: CanonicalStage | null = null;
  for (const s of reached) {
    if (!PIPELINE_STAGES.has(s)) continue;
    if (best === null || compareStages(s, best) > 0) best = s;
  }
  return best;
}

function tally(f: SourcerFunnel, furthest: CanonicalStage | null, hired: boolean) {
  f.added++;
  if (hired) { f.screened++; f.submitted++; f.onsite++; f.offered++; f.hired++; return; }
  if (!furthest) return;
  if (compareStages(furthest, CanonicalStage.SCREEN) >= 0) f.screened++;
  if (compareStages(furthest, CanonicalStage.HM_SCREEN) >= 0) f.submitted++;
  if (compareStages(furthest, CanonicalStage.ONSITE) >= 0) f.onsite++;
  if (compareStages(furthest, CanonicalStage.OFFER) >= 0) f.offered++;
}

/** Reached a recruiter screen or anything past it. A stage entry past SCREEN counts even when no screen event was logged. */
export function reachedScreen(r: Pick<SourcedCandidateRow, 'furthestStage' | 'outcome'>): boolean {
  if (r.outcome === 'hired') return true;
  return r.furthestStage !== null && compareStages(r.furthestStage, CanonicalStage.SCREEN) >= 0;
}

function outcomeOf(c: Candidate): SourcedOutcome {
  if (isEffectiveHire(c)) return 'hired';
  switch (c.disposition) {
    case CandidateDisposition.Rejected: return 'rejected';
    case CandidateDisposition.Withdrawn: return 'withdrawn';
    case CandidateDisposition.Transferred: return 'transferred';
    default: return 'active';
  }
}

/** The window the report measures over, from the filters. Exported so the slimmer agrees with it. */
/** How every surface describes the referral rule and the inbound group. */
export const SOURCED_RULE = 'An application is sourced when it is credited to someone in Greenhouse and its channel is a sourcing one: Greenhouse source type Prospecting, a source named for sourcing, or a prospect with no other channel named. A credit on a job-board, career-site, agency or internal application is the person who loaded or moved it, not sourcing; those count as inbound.';
export const REFERRAL_RULE = 'Referrals are their own group, whoever Greenhouse credits: a referral a recruiter loaded is still a referral, not sourced, and one the referrer submitted themselves is not inbound. Sourced, Sourced with no sourcer credit, Referrals and Inbound add up to every application added.';
export const INBOUND_DEFINITION = 'Applicants on the same reqs, added in the same range, that are not sourced, not on a sourcing channel with no credit, and not referrals, whether or not someone is credited: job-board, career-site, agency and internal applications.';

export function sourcerPeriod(filters: MetricFilters | undefined, now: Date): { start: Date; end: Date; days: number } {
  const end = filters?.dateRange?.endDate && filters.dateRange.endDate < now ? filters.dateRange.endDate : now;
  const start = filters?.dateRange?.startDate ?? subDays(end, DEFAULT_SOURCER_PERIOD_DAYS);
  return { start, end, days: Math.max(1, calendarDays(end, start)) };
}

/** Interview records Greenhouse marked done. */
const COMPLETED_EVENT_TYPES = new Set<string>([EventType.SCREEN_COMPLETED, EventType.INTERVIEW_COMPLETED]);
/** The records the held-sitting rule reads: interviews and the scorecards filed against them. */
const SITTING_EVENT_TYPES = new Set<string>([...COMPLETED_EVENT_TYPES, EventType.INTERVIEW_SCHEDULED, EventType.FEEDBACK_SUBMITTED]);
const DAY_MS = 86400000;

/** In the stage-entry cohorts: sourced (any date, for hires in range) or added in the period. */
const isStaged = (c: Candidate, period: { start: Date; end: Date }) =>
  !!c.sourced_by_id || (!!c.applied_at && c.applied_at >= period.start && c.applied_at <= period.end);

/** The interview day a scorecard names, read by pattern (not a parse): this walks every card loaded. */
const INTERVIEWED_AT_RE = /"interviewed_at"\s*:\s*"([^"]+)"/;

/**
 * Applications with an interview or scorecard record dated from a day
 * before the period to the clock: every one that can hold a sitting the
 * period counts. A booking's record sits on its slot; the day covers a slot
 * whose record is dated at its end. A scorecard is dated by its filing,
 * which is usually on or after the interview, but the interview day typed in
 * Greenhouse can be later than the filing, so a card filed earlier still
 * counts when the day it names falls in the same window.
 */
function interviewedCandidateIds(events: readonly Event[], period: { start: Date }, now: Date): Set<string> {
  const from = period.start.getTime() - DAY_MS;
  const to = now.getTime();
  const ids = new Set<string>();
  for (const e of events) {
    if (!SITTING_EVENT_TYPES.has(e.event_type)) continue;
    const at = e.event_at.getTime();
    if (at >= from && at <= to) { ids.add(e.candidate_id); continue; }
    if (at >= from || e.event_type !== EventType.FEEDBACK_SUBMITTED || !e.metadata_json) continue;
    const day = INTERVIEWED_AT_RE.exec(e.metadata_json);
    const dayAt = day ? Date.parse(day[1]) : NaN;
    if (dayAt >= from && dayAt <= to + DAY_MS) ids.add(e.candidate_id);
  }
  return ids;
}

/**
 * Who sat an interview, each once, in the recruiter form (`gh-hm-<n>` read
 * as `gh-recruiter-<n>`), placeholders out: the shared screen-credit reading
 * of an interviewer. A sitting recorded by scorecard only names the card's
 * interviewer.
 */
function satByIds(s: ClassifiedSitting): string[] {
  const ids: string[] = [];
  for (const raw of s.interviewerIds) {
    const id = recruiterFormOf(raw.trim());
    if (!id || isPlaceholderRecruiterId(id) || ids.includes(id)) continue;
    ids.push(id);
  }
  return ids;
}

/**
 * What the report needs from the store: sourced candidates (any date, for
 * hires-in-range and last-sourced), candidates added in the period (the
 * inbound comparison), their stage-entry events and the interviews and
 * scorecards that say whether a booking was held, and every application
 * interviewed in the period with all its interview and scorecard records
 * (for screens sat: the held rule reads one candidate's records together).
 * The kits ever booked are read from the whole store first. A worker gets
 * this, never the whole store.
 */
export function slimSourcerInput(input: SourcerReportInput): SourcerReportInput {
  const now = input.now ?? new Date();
  const period = sourcerPeriod(input.filters, now);
  const interviewed = interviewedCandidateIds(input.events, period, now);
  const staged = new Set<string>();
  const candidates = input.candidates.filter(c => {
    if (isStaged(c, period)) { staged.add(c.candidate_id); return true; }
    return interviewed.has(c.candidate_id);
  });
  const events = input.events.filter(e => SITTING_EVENT_TYPES.has(e.event_type)
    ? staged.has(e.candidate_id) || interviewed.has(e.candidate_id)
    : staged.has(e.candidate_id) && !!e.to_stage);
  const bookedKits = input.bookedKits ?? [...bookedKitsOf(input.events)].sort();
  return { ...input, candidates, events, bookedKits };
}

export function computeSourcerReport(input: SourcerReportInput): SourcerReport {
  const now = input.now ?? new Date();
  const period = sourcerPeriod(input.filters, now);
  const inPeriod = (d: Date | null | undefined): d is Date => !!d && d >= period.start && d <= period.end;
  const caveats: string[] = [];

  // ── Scope: reqs the master dimension filters allow ────────────────────
  const filters = input.filters;
  const reqById = new Map<string, Requisition>();
  for (const r of input.requisitions) {
    if (filters && !reqMatchesFilters(r, { ...filters, dateRange: { startDate: new Date(0), endDate: new Date(8.64e15) } })) continue;
    reqById.set(r.req_id, r);
  }
  const userById = new Map(input.users.map(u => [u.user_id, u]));
  const nameOf = (id: string | null | undefined) => (id ? userById.get(id)?.name ?? id : null);

  // ── Weeks ─────────────────────────────────────────────────────────────
  const weeks: Date[] = [];
  for (let w = startOfWeek(period.start); w <= period.end; w = addWeeks(w, 1)) weeks.push(w);
  const weekIndex = (d: Date) => Math.floor(calendarDays(startOfWeek(d), weeks[0]) / 7);

  // ── Candidates in scope ───────────────────────────────────────────────
  // Four groups that add up to every application added in the range
  // (enrichment/sourcedCredit.ts): credited on a sourcing channel; a sourcing
  // channel with no one credited; referrals; inbound (everything else,
  // credited or not).
  const inScope = input.candidates.filter(c => reqById.has(c.req_id));
  const credited = (c: Candidate) => isSourcedCredit(c);
  const sourcedAdds = inScope.filter(c => credited(c) && inPeriod(c.applied_at));
  const uncreditedAdds = inScope.filter(c => isUncreditedSourced(c) && inPeriod(c.applied_at));
  const referralAdds = inScope.filter(c => isReferralApplication(c) && inPeriod(c.applied_at));
  const inboundAdds = inScope.filter(c => isInboundApplication(c) && inPeriod(c.applied_at));
  const cohortIds = new Set<string>();
  for (const c of sourcedAdds) cohortIds.add(c.candidate_id);
  for (const c of uncreditedAdds) cohortIds.add(c.candidate_id);
  for (const c of referralAdds) cohortIds.add(c.candidate_id);
  for (const c of inboundAdds) cohortIds.add(c.candidate_id);
  const cohort = [...sourcedAdds, ...uncreditedAdds, ...referralAdds, ...inboundAdds];
  // The hire cohort: sourced (credited, on a sourcing channel) and hired in
  // the range, whenever added, so an application added before the range is
  // still in it.
  const sourcedHires = inScope.filter(c => credited(c) && isEffectiveHire(c) && inPeriod(c.hired_at));
  const staged = [...cohort, ...sourcedHires.filter(c => !cohortIds.has(c.candidate_id))];
  const stagedIds = new Set(staged.map(c => c.candidate_id));

  // Stage entries only for the two cohorts — never every candidate in the
  // tenant — and only up to the clock: a booking dated after it is an
  // appointment, not a stage reached or a first screen. A booking whose slot
  // has passed is a stage entry only when the calendar calls it held; a
  // lapsed one (no completion, no scorecard) did not happen.
  //
  // One classification serves the funnel and screens sat: every interview
  // and scorecard record, at any date, of the two cohorts and of every
  // application interviewed in the period. The rule reads one candidate's
  // records together, so classifying more candidates changes no one's.
  const nowMs = now.getTime();
  const stagedEvents = input.events.filter(e => stagedIds.has(e.candidate_id) && e.event_at.getTime() <= nowMs);
  const interviewed = interviewedCandidateIds(input.events, period, now);
  // Not cut at the clock: the classifier sits later slots out itself, and a
  // booking later today may be the interview a card already filed records.
  const sittingEvents = input.events.filter(e =>
    SITTING_EVENT_TYPES.has(e.event_type) && (stagedIds.has(e.candidate_id) || interviewed.has(e.candidate_id)));
  const candidateById = new Map(input.candidates.map(c => [c.candidate_id, c]));
  const { sittings, heldBookings: held } = classifyInterviewSittings(sittingEvents, id => candidateById.get(id), now, undefined, {
    countScorecardOnly: input.countScorecardOnlyInterviews ?? true,
    timezone: input.timezone,
    interviewSteps: input.interviewSteps,
    bookedKits: input.bookedKits ? new Set(input.bookedKits) : bookedKitsOf(input.events),
  });
  // The bookings the calendar calls held (a scorecard was filed for the
  // slot) are stage entries. A recorded sitting is held too, but it is no
  // booking that reached its stage; its card is its own entry. The step
  // mapping never moves a stage entry: an ignored step's booking is one.
  const cohortEvents = stagedEvents.filter(e => !!e.to_stage && (e.event_type !== EventType.INTERVIEW_SCHEDULED || held.has(e)));
  const entries = groupStageEntries(cohortEvents, input.stageMapping);
  const reached = stagesReachedFromEntries(entries, staged, input.stageMapping);
  const firstScreenAt = new Map<string, Date>();
  for (const [id, list] of entries) {
    const first = list.find(e => e.stage === CanonicalStage.SCREEN);
    if (first) firstScreenAt.set(id, first.at);
  }

  // ── Ledgers ───────────────────────────────────────────────────────────
  const rowOf = (c: Candidate): SourcedApplicationRow => {
    const req = reqById.get(c.req_id);
    const screen = firstScreenAt.get(c.candidate_id) ?? null;
    return {
      candidateId: c.candidate_id,
      atsCandidateId: c.ats_candidate_id ?? null,
      reqId: c.req_id,
      reqTitle: req?.req_title ?? c.req_id,
      fn: req?.function ?? 'Unknown',
      recruiterId: req?.recruiter_id ?? null,
      recruiterName: nameOf(req?.recruiter_id),
      sourcerId: c.sourced_by_id ?? null,
      sourcerName: c.sourced_by_id ? (nameOf(c.sourced_by_id) ?? c.sourced_by_id) : NO_SOURCER_CREDITED,
      addedAt: c.applied_at ?? null,
      prospect: c.is_prospect ?? null,
      source: c.source ?? null,
      furthestStage: isEffectiveHire(c) ? CanonicalStage.HIRED : furthestOf(reached.get(c.candidate_id)),
      outcome: outcomeOf(c),
      hiredAt: c.hired_at ?? null,
      firstScreenAt: screen,
      daysToScreen: screen && c.applied_at ? Math.max(0, calendarDays(screen, c.applied_at)) : null,
    };
  };
  // Every add in the range has its applied_at (inPeriod), so an add row always has an add date.
  const addRowOf = (c: Candidate) => rowOf(c) as SourcedCandidateRow;
  const ledger = sourcedAdds.map(addRowOf).sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime());
  const ledgerById = new Map(ledger.map(r => [r.candidateId, r]));
  const uncreditedRows = uncreditedAdds.map(addRowOf).sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime());
  const hires = sourcedHires.map(rowOf).sort((a, b) => (b.hiredAt as Date).getTime() - (a.hiredAt as Date).getTime());

  // ── Screens and interviews sat, per person, in the period ─────────────
  // Every interview held in the range (any stage), by the calendar's rule:
  // marked complete, a scorecard filed for the booking, or a scorecard that
  // is the only record (while that switch is on). Each person on the panel
  // is credited once per sitting, read by the shared screen-credit rule, so
  // Greenhouse's gh-hm-<n> is the sourcer's gh-recruiter-<n>.
  const screensSatBy = new Map<string, number>();
  const creditSat = (ids: string[]) => { for (const id of ids) screensSatBy.set(id, (screensSatBy.get(id) ?? 0) + 1); };
  const placed = new Set<Event>();
  for (const s of sittings) {
    placed.add(s.event);
    // A sitting dated by the day its card names sits at that day's placeholder
    // noon; the calendar holds it from midnight, so this morning it is now.
    const at = s.datedBy === 'interview_day' && s.startedAt > now && startOfDay(s.startedAt) <= now ? now : s.startedAt;
    if (isHeldStatus(s.status) && inPeriod(at) && reqById.has(s.reqId)) creditSat(satByIds(s));
  }
  // A completed record the calendar cannot place at a stage (a file import's
  // own stage names, or no stage) still counts on its date, as it always has.
  for (const e of sittingEvents) {
    if (COMPLETED_EVENT_TYPES.has(e.event_type) && !placed.has(e) && inPeriod(e.event_at) && reqById.has(e.req_id)) creditSat(recordedInterviewerIds(e));
  }

  // ── Per sourcer ───────────────────────────────────────────────────────
  // Everyone with an add or a hire in the range; the hire count is their rows in `hires`.
  const bySourcer = new Map<string, SourcedCandidateRow[]>();
  for (const r of ledger) {
    if (!r.sourcerId) continue;
    const list = bySourcer.get(r.sourcerId); if (list) list.push(r); else bySourcer.set(r.sourcerId, [r]);
  }
  const hiresBySourcer = new Map<string, number>();
  for (const r of hires) {
    if (!r.sourcerId) continue;
    hiresBySourcer.set(r.sourcerId, (hiresBySourcer.get(r.sourcerId) ?? 0) + 1);
    if (!bySourcer.has(r.sourcerId)) bySourcer.set(r.sourcerId, []);
  }
  const byReqOf = (adds: Candidate[]) => {
    const byReq = new Map<string, Candidate[]>();
    for (const c of adds) {
      const list = byReq.get(c.req_id); if (list) list.push(c); else byReq.set(c.req_id, [c]);
    }
    return byReq;
  };
  const inboundByReq = byReqOf(inboundAdds);
  const uncreditedByReq = byReqOf(uncreditedAdds);
  const referralByReq = byReqOf(referralAdds);
  const funnelOn = (byReq: Map<string, Candidate[]>, reqIds: Iterable<string>): SourcerFunnel => {
    const f = emptyFunnel();
    for (const reqId of reqIds) for (const c of byReq.get(reqId) ?? []) tally(f, furthestOf(reached.get(c.candidate_id)), isEffectiveHire(c));
    return f;
  };
  const funnelOfInbound = (reqIds: Iterable<string>) => funnelOn(inboundByReq, reqIds);
  const funnelOfUncredited = (reqIds: Iterable<string>) => funnelOn(uncreditedByReq, reqIds);
  const funnelOfReferrals = (reqIds: Iterable<string>) => funnelOn(referralByReq, reqIds);

  const sourcers: SourcerRow[] = [];
  for (const [sourcerId, rows] of bySourcer) {
    const funnel = emptyFunnel();
    const byReq = new Map<string, SourcerReqRow>();
    const byWeek = weeks.map(() => 0);
    const days: number[] = [];
    let prospects = 0;
    let prospectUnknown = 0;
    let unscreened = 0;
    for (const r of rows) {
      tally(funnel, r.furthestStage, r.outcome === 'hired');
      if (r.prospect === true) prospects++; else if (r.prospect === null) prospectUnknown++;
      if (r.daysToScreen !== null) days.push(r.daysToScreen);
      if (r.outcome === 'active' && !reachedScreen(r)) unscreened++;
      const wi = weekIndex(r.addedAt);
      if (wi >= 0 && wi < byWeek.length) byWeek[wi]++;
      let req = byReq.get(r.reqId);
      if (!req) {
        const q = reqById.get(r.reqId);
        req = { reqId: r.reqId, reqTitle: r.reqTitle, fn: r.fn, recruiterName: r.recruiterName, open: q ? isOpenReq(q) : false, added: 0, screened: 0, hired: 0, lastAddedAt: r.addedAt, weeks: weeks.map(() => 0) };
        byReq.set(r.reqId, req);
      }
      req.added++;
      if (reachedScreen(r)) req.screened++;
      if (r.outcome === 'hired') req.hired++;
      if (r.addedAt > req.lastAddedAt) req.lastAddedAt = r.addedAt;
      if (wi >= 0 && wi < req.weeks.length) req.weeks[wi]++;
    }
    sourcers.push({
      sourcerId,
      name: nameOf(sourcerId) ?? sourcerId,
      added: rows.length,
      prospects,
      prospectUnknown,
      reqs: byReq.size,
      functions: new Set(rows.map(r => r.fn)).size,
      funnel,
      inbound: funnelOfInbound(byReq.keys()),
      uncredited: funnelOfUncredited(byReq.keys()),
      referrals: funnelOfReferrals(byReq.keys()),
      hiresInRange: hiresBySourcer.get(sourcerId) ?? 0,
      screensSat: screensSatBy.get(sourcerId) ?? 0,
      medianDaysToScreen: median(days),
      unscreened,
      share: ledger.length > 0 ? rows.length / ledger.length : null,
      byWeek,
      byReq: [...byReq.values()].sort((a, b) => b.added - a.added || a.reqTitle.localeCompare(b.reqTitle, undefined, NUMERIC)),
    });
  }
  sourcers.sort((a, b) => b.added - a.added || b.hiresInRange - a.hiresInRange || a.name.localeCompare(b.name, undefined, NUMERIC));

  // ── Coverage: open reqs and what sourcing they got ────────────────────
  const openReqs = [...reqById.values()].filter(isOpenReq);
  const lastSourced = new Map<string, Candidate>();
  for (const c of inScope) {
    if (!credited(c) || !c.applied_at) continue;
    const prev = lastSourced.get(c.req_id);
    if (!prev || (prev.applied_at as Date) < c.applied_at) lastSourced.set(c.req_id, c);
  }
  const sourcedInRangeByReq = new Map<string, number>();
  for (const r of ledger) sourcedInRangeByReq.set(r.reqId, (sourcedInRangeByReq.get(r.reqId) ?? 0) + 1);
  const coverage: CoverageRow[] = openReqs.map(r => {
    const last = lastSourced.get(r.req_id);
    return {
      reqId: r.req_id,
      reqTitle: r.req_title ?? r.req_id,
      fn: r.function ?? 'Unknown',
      recruiterName: nameOf(r.recruiter_id),
      openedAt: r.opened_at ?? null,
      sourcedInRange: sourcedInRangeByReq.get(r.req_id) ?? 0,
      inboundInRange: (inboundByReq.get(r.req_id) ?? []).length,
      uncreditedInRange: (uncreditedByReq.get(r.req_id) ?? []).length,
      lastSourcedAt: last?.applied_at ?? null,
      lastSourcedBy: last ? nameOf(last.sourced_by_id) : null,
    };
  }).sort((a, b) => a.sourcedInRange - b.sourcedInRange || (a.lastSourcedAt?.getTime() ?? 0) - (b.lastSourcedAt?.getTime() ?? 0) || a.reqTitle.localeCompare(b.reqTitle, undefined, NUMERIC));

  // ── Org ───────────────────────────────────────────────────────────────
  const sourcedFunnel = emptyFunnel();
  for (const r of ledger) tally(sourcedFunnel, r.furthestStage, r.outcome === 'hired');
  const touchedReqs = new Set(ledger.map(r => r.reqId));
  const inboundFunnel = funnelOfInbound(touchedReqs);
  const byOwner = new Map<string, UncreditedSourced['byReqOwner'][number]>();
  for (const r of uncreditedRows) {
    const key = r.recruiterId ?? '';
    const owner = byOwner.get(key) ?? { recruiterId: r.recruiterId, recruiterName: r.recruiterName, count: 0 };
    owner.count++;
    byOwner.set(key, owner);
  }
  const uncreditedSourced: UncreditedSourced = {
    count: uncreditedRows.length,
    screened: uncreditedRows.filter(reachedScreen).length,
    rows: uncreditedRows,
    byReqOwner: [...byOwner.values()].sort((a, b) => b.count - a.count || (a.recruiterName ?? '').localeCompare(b.recruiterName ?? '', undefined, NUMERIC)),
    sameReqsFunnel: funnelOfUncredited(touchedReqs),
  };
  const referralRows = referralAdds.map(addRowOf).sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime());
  const referrals: ReferralGroup = {
    count: referralRows.length,
    rows: referralRows,
    sameReqsFunnel: funnelOfReferrals(touchedReqs),
  };
  const allDays = ledger.map(r => r.daysToScreen).filter((d): d is number => d !== null);
  const prospectsTotal = ledger.filter(r => r.prospect === true).length;
  const unknownTotal = ledger.filter(r => r.prospect === null).length;

  caveats.push(`Greenhouse records one credit per application, the date it was added, the req, the channel and whether it was a prospect. It records no hours and no outreach, so this report never claims either.`);
  caveats.push(`"Added" is the application date (${format(period.start, 'MMM d, yyyy')} – ${format(period.end, 'MMM d, yyyy')}). A candidate who applied on their own and was later worked by a sourcer shows as inbound, not sourced.`);
  caveats.push(SOURCED_RULE);
  if (unknownTotal > 0) caveats.push(`${unknownTotal} of ${ledger.length} sourced adds have no prospect flag yet; it arrives with the next applications sync.`);
  caveats.push(`Inbound = ${INBOUND_DEFINITION} Funnel stages are the furthest stage each person reached; a hire counts at every stage.`);
  caveats.push(REFERRAL_RULE);
  caveats.push(`Applications on a sourcing channel that name no one in Greenhouse are their own group, "Sourced, no sourcer credit": neither sourced nor inbound, and credited to no one.`);
  caveats.push(`Sourced hires in range are the sourced applications hired in the range, whenever they were added: a different group of people from the adds, whose hires are the funnel's last step. A sourcer with a hire and no add in the range is listed with 0 added.`);
  caveats.push(`Stages, first screens and days to screen count what happened by ${format(now, 'MMM d, yyyy')}; an interview booked for a later date is not a screen yet, and a booked interview counts only once it was held (marked complete, or a scorecard filed for it).`);
  caveats.push((input.countScorecardOnlyInterviews ?? true)
    ? 'Screens sat count every screen and interview held in the range with the person on the panel: marked complete, a scorecard filed for the booking, or a scorecard for an interview never scheduled in Greenhouse. A scorecard for a review step (a kit no one ever booked, like Application Review) is not an interview.'
    : 'Screens sat count every screen and interview held in the range with the person on the panel: marked complete, or a scorecard filed for the booking. Interviews never scheduled in Greenhouse are left out (Settings).');
  if (ledgerById.size === 0) caveats.push('No sourced applications in the date range on the reqs the filters allow.');

  return {
    asOf: now,
    period,
    weeks,
    org: {
      added: ledger.length,
      prospects: prospectsTotal,
      sourcers: sourcers.length,
      sourcedHiresInRange: hires.length,
      sourcedFunnel,
      inboundFunnel,
      uncreditedSourced,
      referrals,
      medianDaysToScreen: median(allDays),
      openReqs: openReqs.length,
      uncoveredOpenReqs: coverage.filter(c => c.sourcedInRange === 0).length,
    },
    sourcers,
    coverage,
    ledger,
    hires,
    caveats,
  };
}
