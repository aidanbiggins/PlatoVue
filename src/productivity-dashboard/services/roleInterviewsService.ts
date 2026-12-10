/**
 * roleInterviewsService — one role's interviews, one entry per candidate.
 *
 * The role page listed every interview as its own row, so a candidate with
 * four interviews read as four people. This groups the calendar's interviews
 * (the same build, the same live status) by application: how many, the
 * latest, the stages they covered, everyone who interviewed them (each person
 * once), the scorecards in and owed, and where the application stands now.
 * Each entry keeps its interviews, latest first, so nothing the per-interview
 * list showed is lost.
 *
 * Scorecards are counted as the calendar counts them: on a held interview
 * (completed, or a scorecard filed), one per interviewer; owed is one not
 * filed yet, overdue is owed past `chaseAfterHours` on a candidate still in
 * play.
 *
 * A hosted sitting (a lunch, a meet and greet, a walk-out: the step expects
 * no scorecard) stays in its candidate's interviews as the record of who
 * covered it, and counts toward nothing here: no scorecard owed or filed, no
 * vote, nothing booked ahead.
 *
 * Votes are the scorecards' overall recommendations as Greenhouse records
 * them (`strong_yes`, `yes`, `no`, `definitely_not`, `no_decision`, or none).
 * The tally folds strong yes with yes and definitely not with no; a filed
 * scorecard with no recommendation is counted as unrecorded, never as a vote.
 */

import { differenceInHours } from 'date-fns';
import { CandidateDisposition, type Candidate } from '../types/entities';
import { CALENDAR_STAGES, isHeldStatus, type CalendarConfig, type CalendarInterview, type CalendarInterviewer, type CalendarStage } from './interviewCalendarService';
import { isEffectiveHire } from './enrichment/selectors';
import { offerOutcomeOf } from './offerAnalysisService';
import { isOutstandingOffer } from './outstandingOffersService';

/** Where an application stands now, in recruiting terms (the company rejects; the candidate withdraws or declines). */
export type CandidateOutcomeKind = 'hired' | 'offerOut' | 'declined' | 'rejected' | 'withdrew' | 'transferred' | 'active' | 'unknown';

export interface CandidateOutcome {
  kind: CandidateOutcomeKind;
  /** The stage the application sits in now, as recorded; null when none was. */
  stage: string | null;
}

/** A recorded recommendation folded to its side: strong yes with yes, definitely not with no. */
export type ScorecardVote = 'yes' | 'no' | 'noDecision';

/** Greenhouse's overall_recommendation values, as the sync stores them on the scorecard event. */
const VOTE_OF: Record<string, ScorecardVote> = { strong_yes: 'yes', yes: 'yes', no: 'no', definitely_not: 'no', no_decision: 'noDecision' };

/** The side a recommendation falls on; null when none was recorded or the value is not one Greenhouse defines. */
export const voteOf = (recommendation: string | null | undefined): ScorecardVote | null => (recommendation ? VOTE_OF[recommendation] ?? null : null);

export interface VoteTally {
  yes: number;
  no: number;
  noDecision: number;
  /** Scorecards filed with no recommendation recorded. */
  unrecorded: number;
}

/** A filed scorecard: the interview it answers and the interviewer who filed it (`scorecard` is set). */
export interface FiledScorecard {
  iv: CalendarInterview;
  interviewer: CalendarInterviewer & { scorecard: NonNullable<CalendarInterviewer['scorecard']> };
}

/** Recorded votes across filed scorecards. A value Greenhouse does not define is shown on its row but counted on no side. */
export function tallyVotes(cards: readonly FiledScorecard[]): VoteTally {
  const tally: VoteTally = { yes: 0, no: 0, noDecision: 0, unrecorded: 0 };
  for (const { interviewer } of cards) {
    const vote = voteOf(interviewer.scorecard.recommendation);
    if (vote) tally[vote]++;
    else if (interviewer.scorecard.recommendation == null) tally.unrecorded++;
  }
  return tally;
}

export interface CandidateInterviewGroup {
  candidateId: string;
  atsCandidateId: string | null;
  /** Latest first. */
  interviews: CalendarInterview[];
  latestAt: Date;
  /** Interviews still ahead of now (booked, start in the future); hosted sittings are not interviews. */
  upcoming: number;
  /** The calendar stages covered, in pipeline order. */
  stages: CalendarStage[];
  /** The furthest of them. */
  furthestStage: CalendarStage;
  /** Everyone on any of the panels, once each, in the order they first interviewed. */
  interviewers: Array<{ id: string; name: string | null }>;
  scorecards: { filed: number; owed: number; overdue: number };
  /** The `filed` scorecards themselves, latest interview first, panel order within one; the rows behind the count. */
  filedScorecards: FiledScorecard[];
  /** The recorded votes across `filedScorecards`. */
  votes: VoteTally;
  /** Every interview's application is closed now: an owed scorecard is not chased. */
  candidateClosed: boolean;
  outcome: CandidateOutcome;
}

const STAGE_INDEX = new Map<CalendarStage, number>(CALENDAR_STAGES.map((stage, index) => [stage, index]));
export const stageRank = (stage: CalendarStage): number => STAGE_INDEX.get(stage) ?? -1;

/** Where the application stands now. Undefined (not in the loaded rows) is 'unknown', never a guess. */
export function candidateOutcomeOf(c: Candidate | undefined): CandidateOutcome {
  if (!c) return { kind: 'unknown', stage: null };
  const stage = c.current_stage || null;
  if (isEffectiveHire(c)) return { kind: 'hired', stage };
  if (offerOutcomeOf(c).outcome === 'declined') return { kind: 'declined', stage };
  if (c.disposition === CandidateDisposition.Rejected) return { kind: 'rejected', stage };
  if (c.disposition === CandidateDisposition.Withdrawn) return { kind: 'withdrew', stage };
  if (c.disposition === CandidateDisposition.Transferred) return { kind: 'transferred', stage };
  if (isOutstandingOffer(c)) return { kind: 'offerOut', stage };
  return { kind: 'active', stage };
}

/** One entry per application, latest interview first. */
export function groupInterviewsByCandidate(
  interviews: readonly CalendarInterview[],
  candidateById: ReadonlyMap<string, Candidate>,
  now: Date,
  config: Pick<CalendarConfig, 'chaseAfterHours'>,
): CandidateInterviewGroup[] {
  const byCandidate = new Map<string, CalendarInterview[]>();
  for (const iv of interviews) {
    const list = byCandidate.get(iv.candidateId);
    if (list) list.push(iv); else byCandidate.set(iv.candidateId, [iv]);
  }
  const groups: CandidateInterviewGroup[] = [];
  for (const [candidateId, list] of byCandidate) {
    const sorted = [...list].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
    // A lunch placed at Final does not carry the candidate there: hosted sittings name a stage only when nothing else does.
    const interviewed = sorted.some(iv => !iv.hosted) ? sorted.filter(iv => !iv.hosted) : sorted;
    const stages = [...new Set(interviewed.map(iv => iv.stage))].sort((a, b) => stageRank(a) - stageRank(b));
    // Each person once, in the order they first interviewed the candidate.
    const people = new Map<string, string | null>();
    for (const iv of [...sorted].reverse()) for (const p of iv.interviewers) if (!people.has(p.id)) people.set(p.id, p.name);
    const filedScorecards: FiledScorecard[] = [];
    let owed = 0;
    let overdue = 0;
    for (const iv of sorted) {
      if (!isHeldStatus(iv.status) || iv.hosted) continue;
      for (const p of iv.interviewers) {
        if (p.scorecard) { filedScorecards.push({ iv, interviewer: { ...p, scorecard: p.scorecard } }); continue; }
        owed++;
        if (!iv.candidateClosed && differenceInHours(now, iv.endedAt ?? iv.startedAt) >= config.chaseAfterHours) overdue++;
      }
    }
    groups.push({
      candidateId,
      atsCandidateId: sorted.find(iv => iv.atsCandidateId)?.atsCandidateId ?? null,
      interviews: sorted,
      latestAt: sorted[0].startedAt,
      upcoming: sorted.filter(iv => iv.status === 'booked' && iv.startedAt > now && !iv.hosted).length,
      stages,
      furthestStage: stages[stages.length - 1],
      interviewers: [...people].map(([id, name]) => ({ id, name })),
      scorecards: { filed: filedScorecards.length, owed, overdue },
      filedScorecards,
      votes: tallyVotes(filedScorecards),
      candidateClosed: sorted.every(iv => iv.candidateClosed),
      outcome: candidateOutcomeOf(candidateById.get(candidateId)),
    });
  }
  return groups.sort((a, b) => b.latestAt.getTime() - a.latestAt.getTime() || a.candidateId.localeCompare(b.candidateId));
}

/**
 * What one interviewer gave a candidate, interview by interview, earliest
 * first: their filed scorecard's recommendation; owed (overdue past
 * `chaseAfterHours` on a candidate still in play), or not filed once the
 * candidate is closed; or, when they have not sat with the candidate yet,
 * booked. An interview that was cancelled, closed or lapsed says nothing.
 * Someone who only hosted (a lunch, a walk-out) reads 'hosted' once: shown,
 * never owed, a vote or booked ahead.
 */
export type InterviewerMark =
  | { kind: 'vote'; recommendation: string | null; eventId: string }
  | { kind: 'owed'; overdue: boolean; eventId: string }
  | { kind: 'notFiled'; eventId: string }
  | { kind: 'booked'; at: Date; eventId: string }
  | { kind: 'hosted'; eventId: string };

export interface InterviewerResult {
  id: string;
  name: string | null;
  marks: InterviewerMark[];
}

/** Each interviewer once, in the order they first interviewed the candidate, with what they gave. */
export function interviewerResults(
  group: Pick<CandidateInterviewGroup, 'interviews' | 'interviewers'>,
  now: Date,
  config: Pick<CalendarConfig, 'chaseAfterHours'>,
): InterviewerResult[] {
  const marks = new Map<string, InterviewerMark[]>();
  const booked = new Map<string, InterviewerMark>();
  const hosted = new Map<string, InterviewerMark>();
  // Earliest first, so a person's marks read in the order they happened.
  for (const iv of [...group.interviews].reverse()) {
    if (iv.hosted) {
      for (const p of iv.interviewers) if (!hosted.has(p.id)) hosted.set(p.id, { kind: 'hosted', eventId: iv.eventId });
      continue;
    }
    const held = isHeldStatus(iv.status);
    for (const p of iv.interviewers) {
      if (held) {
        const mark: InterviewerMark = p.scorecard
          ? { kind: 'vote', recommendation: p.scorecard.recommendation, eventId: iv.eventId }
          : iv.candidateClosed
            ? { kind: 'notFiled', eventId: iv.eventId }
            : { kind: 'owed', overdue: differenceInHours(now, iv.endedAt ?? iv.startedAt) >= config.chaseAfterHours, eventId: iv.eventId };
        marks.set(p.id, [...(marks.get(p.id) ?? []), mark]);
      } else if (iv.status === 'booked' && iv.startedAt > now && !booked.has(p.id)) {
        booked.set(p.id, { kind: 'booked', at: iv.startedAt, eventId: iv.eventId });
      }
    }
  }
  return group.interviewers.map(p => {
    const sat = marks.get(p.id) ?? [];
    const next = booked.get(p.id) ?? hosted.get(p.id);
    return { id: p.id, name: p.name, marks: sat.length ? sat : next ? [next] : [] };
  });
}
