/**
 * panelScorecards — where each interviewer's scorecard stands on one
 * interview, and what the panel's votes say together.
 *
 * The Interview Calendar drawer, a role's stage drawer and the held cells of
 * a role's history all read a panel the same way (panelScorecards): each
 * interviewer's latest card on the interview's held sittings, owed until the
 * application closes and not filed after. A hosted sitting (a lunch, a meet
 * and greet) owes nothing and casts no vote.
 *
 * A held sitting carries its cards as plain data (HeldScorecards: arrays, no
 * Map), so it survives JSON and a worker's postMessage. heldVerdictOf reads a
 * panel's votes by the calendar card's agreement rule (cardVoteSegments): all
 * on one side is that side, a split is mixed, none in is waiting. No pass
 * threshold is applied.
 */
import { CALENDAR_STAGE_LABEL, isHeldStatus, type CalendarInterview, type CalendarInterviewer, type CalendarStage, type InterviewScorecard } from './interviewCalendarService';
import { voteOf } from './roleInterviewsService';
import type { InterviewRoundFacts, InterviewSeatFacts } from '../types/evidence';

/** Where one interviewer's scorecard stands on a visit: their vote, or owed, or never coming. */
export interface PanelScorecard {
  id: string;
  name: string | null;
  /** 'vote': a recommendation is in. 'no-vote': a card with no recommendation. 'owed': not filed yet. 'closed': not filed, candidate closed. */
  state: 'vote' | 'no-vote' | 'owed' | 'closed';
  recommendation: string | null;
  /** Hours since the interview ended, for an owed card. */
  owedHours: number | null;
}

export interface PanelScorecardSummary {
  people: PanelScorecard[];
  /** Interviewers with a card in. */
  filed: number;
  /** Interviewers on a held sitting: who a card is due from. */
  due: number;
  yes: number;
  no: number;
  noDecision: number;
  /** Cards filed with no recommendation recorded. */
  unrecorded: number;
  owed: number;
}

/** What `panelScorecards` reads of a sitting: a calendar interview, or a sitting another screen holds (a role's stage drawer). */
export type PanelSitting = Pick<CalendarInterview, 'status' | 'startedAt' | 'endedAt' | 'candidateClosed' | 'hosted'> & {
  interviewers: ReadonlyArray<Pick<CalendarInterviewer, 'id' | 'name' | 'scorecard'>>;
};

/**
 * The panel's scorecards at a glance: one entry per interviewer on the
 * visit's held sittings (completed, held or recorded), in panel order. A card
 * in on any of their sittings counts, the latest one's recommendation; with
 * none, it is owed since their last sitting ended, or not coming once the
 * candidate is closed. Nothing is due before a sitting is held, and nothing
 * on a hosted sitting (a lunch): its host is neither owed nor a vote.
 */
export function panelScorecards(visit: { interviews: readonly PanelSitting[] }, now: Date): PanelScorecardSummary {
  const byId = new Map<string, PanelScorecard & { at: number; ended: number }>();
  for (const iv of visit.interviews) {
    if (!isHeldStatus(iv.status) || iv.hosted) continue;
    const ended = (iv.endedAt ?? iv.startedAt).getTime();
    for (const p of iv.interviewers) {
      const prior = byId.get(p.id);
      const card = p.scorecard;
      if (card) {
        const at = card.submittedAt.getTime();
        if (!prior || prior.state === 'owed' || prior.state === 'closed' || prior.at < at) {
          byId.set(p.id, { id: p.id, name: p.name, state: card.recommendation ? 'vote' : 'no-vote', recommendation: card.recommendation, owedHours: null, at, ended });
        }
      } else if (!prior) {
        byId.set(p.id, { id: p.id, name: p.name, state: iv.candidateClosed ? 'closed' : 'owed', recommendation: null, owedHours: null, at: -Infinity, ended });
      } else if ((prior.state === 'owed' || prior.state === 'closed') && ended > prior.ended) {
        prior.ended = ended;
      }
    }
  }
  const people = [...byId.values()].map(({ at, ended, ...p }) => (
    p.state === 'owed' ? { ...p, owedHours: Math.max(0, Math.floor((now.getTime() - ended) / 3_600_000)) } : p
  ));
  const summary: PanelScorecardSummary = { people, filed: 0, due: people.length, yes: 0, no: 0, noDecision: 0, unrecorded: 0, owed: 0 };
  for (const p of people) {
    if (p.state === 'vote' || p.state === 'no-vote') summary.filed++;
    if (p.state === 'owed') summary.owed++;
    if (p.state === 'no-vote') summary.unrecorded++;
    const vote = p.state === 'vote' ? voteOf(p.recommendation) : null;
    if (vote === 'yes') summary.yes++;
    else if (vote === 'no') summary.no++;
    else if (vote === 'noDecision') summary.noDecision++;
  }
  return summary;
}

// ── A held sitting's cards, as plain data ─────────────────────────────────

/** One scorecard filed on a held sitting. */
export interface HeldScorecard {
  interviewerId: string;
  /** Greenhouse's overall_recommendation (strong_yes, yes, no, definitely_not, no_decision); null when none was recorded. */
  recommendation: string | null;
  submittedAt: Date;
}

/**
 * A held sitting's scorecards as the classifier left them (ClassifiedSitting
 * .scorecards), in plain arrays: the cards filed, and the interviewers whose
 * card it marks owed. A hosted sitting owes none, so it never lists one.
 */
export interface HeldScorecards {
  filedScorecards: HeldScorecard[];
  owedInterviewerIds: string[];
}

/** The classifier's Map (null = owed) as plain arrays, in the map's (panel) order. */
export function heldScorecardsOf(scorecards: ReadonlyMap<string, InterviewScorecard | null> | null): HeldScorecards {
  const filedScorecards: HeldScorecard[] = [];
  const owedInterviewerIds: string[] = [];
  if (scorecards) {
    scorecards.forEach((card, interviewerId) => {
      if (card) filedScorecards.push({ interviewerId, recommendation: card.recommendation, submittedAt: card.submittedAt });
      else owedInterviewerIds.push(interviewerId);
    });
  }
  return { filedScorecards, owedInterviewerIds };
}

/** What the held-loop readers take of a held sitting. */
export type HeldPanelSitting = HeldScorecards & Pick<PanelSitting, 'status' | 'startedAt' | 'endedAt'> & { interviewerIds: readonly string[] };

/**
 * A held sitting as panelScorecards reads it. The seats are the ones the
 * classifier settled, a card filed or a card owed, in panel order.
 */
function panelSittingOf(s: HeldPanelSitting, candidateClosed: boolean, nameOf: (id: string) => string | null): PanelSitting {
  const filed = new Map(s.filedScorecards.map(card => [card.interviewerId, card]));
  const owed = new Set(s.owedInterviewerIds);
  const ids = [...new Set([...s.interviewerIds, ...filed.keys(), ...owed])].filter(id => filed.has(id) || owed.has(id));
  return {
    status: s.status,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    candidateClosed,
    interviewers: ids.map(id => {
      const card = filed.get(id);
      return { id, name: nameOf(id), scorecard: card ? { submittedAt: card.submittedAt, recommendation: card.recommendation } : null };
    }),
  };
}

const noName = () => null;

/**
 * One held loop's panel (one interview, however many sittings it took), by
 * the calendar drawer's rule. `candidateClosed` is the calendar's test for a
 * closed application (disposition not Active, or hired): an unfiled card on
 * it reads 'closed', not owed.
 */
export function heldLoopPanel(sittings: readonly HeldPanelSitting[], candidateClosed: boolean, now: Date, nameOf: (id: string) => string | null = noName): PanelScorecardSummary {
  return panelScorecards({ interviews: sittings.map(s => panelSittingOf(s, candidateClosed, nameOf)) }, now);
}

/** A panel's seats in the evidence row's shape (InterviewSeatFacts). */
export const seatFactsOf = (summary: PanelScorecardSummary): InterviewSeatFacts[] =>
  summary.people.map(person => ({ interviewer: person.name, state: person.state, recommendation: person.recommendation, owedHours: person.owedHours }));

/**
 * One held loop as an interview round with one interview: the shape the
 * evidence drawer's ScorecardRounds reads (EvidenceRow.interviewRounds), as a
 * role's stage drawer builds each loop (openReqInterviewRounds).
 */
export function heldLoopRound(stage: CalendarStage, sittings: readonly HeldPanelSitting[], candidateClosed: boolean, now: Date, nameOf: (id: string) => string | null = noName): InterviewRoundFacts {
  const panel = seatFactsOf(heldLoopPanel(sittings, candidateClosed, now, nameOf));
  const starts = sittings.map(s => s.startedAt.getTime());
  const heldAt = new Date(Math.max(...starts));
  const first = Math.min(...starts);
  return {
    stage: CALENDAR_STAGE_LABEL[stage],
    heldAt,
    panel,
    loops: [{ heldAt, ...(first !== heldAt.getTime() ? { firstHeldAt: new Date(first) } : {}), panel }],
  };
}

// ── What the votes say together ────────────────────────────────────────────

/**
 * A held interview's votes read together, by the calendar card's agreement
 * rule (cardVoteSegments). No pass threshold.
 * - 'yes' / 'no': every vote in is on that side (strong yes counts as yes, definitely not as no).
 * - 'noDecision': every vote in is no decision (or one value Greenhouse does not define).
 * - 'mixed': the votes split. Never read as a pass.
 * - 'waiting': no vote in yet, and a card is still owed.
 * - 'none': no vote in and none coming: cards filed with no recommendation,
 *   cards not filed on a closed application, or no interviewer recorded.
 * `complete` is true when no card is owed (a card on a closed application is
 * not owed; it is counted in `closed`).
 */
export type HeldVerdictKind = 'yes' | 'no' | 'noDecision' | 'mixed' | 'waiting' | 'none';

export interface HeldVerdict {
  kind: HeldVerdictKind;
  complete: boolean;
  /** Interviewers a card is due from on the interview. */
  seats: number;
  yes: number;
  no: number;
  noDecision: number;
  /** Cards filed with no recommendation recorded. */
  unrecorded: number;
  owed: number;
  /** Cards not filed on an application that has closed. */
  closed: number;
}

/**
 * The verdict of one interview's seats: the panel of a held loop
 * (heldLoopPanel(...).people), or an evidence row's round
 * (row.interviewRounds[0].panel).
 */
export function heldVerdictOf(seats: ReadonlyArray<Pick<InterviewSeatFacts, 'state' | 'recommendation'>>): HeldVerdict {
  const verdict: HeldVerdict = { kind: 'none', complete: true, seats: seats.length, yes: 0, no: 0, noDecision: 0, unrecorded: 0, owed: 0, closed: 0 };
  const kinds = new Set<string>();
  for (const seat of seats) {
    if (seat.state === 'owed') verdict.owed++;
    else if (seat.state === 'closed') verdict.closed++;
    else if (seat.state === 'no-vote' || !seat.recommendation) verdict.unrecorded++;
    else {
      const vote = voteOf(seat.recommendation);
      kinds.add(vote ?? seat.recommendation);
      if (vote === 'yes') verdict.yes++;
      else if (vote === 'no') verdict.no++;
      else if (vote === 'noDecision') verdict.noDecision++;
    }
  }
  verdict.complete = verdict.owed === 0;
  if (kinds.size > 1) verdict.kind = 'mixed';
  else if (kinds.size === 1) {
    const [kind] = [...kinds];
    verdict.kind = kind === 'yes' ? 'yes' : kind === 'no' ? 'no' : 'noDecision';
  } else verdict.kind = verdict.owed > 0 ? 'waiting' : 'none';
  return verdict;
}
