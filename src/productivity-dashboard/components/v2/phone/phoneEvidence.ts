// The phone's drawers: what each list, row and number opens in the shared
// evidence drawer. Candidate rows carry their interview rounds (each
// interviewer's vote, by the calendar's panel rule), so "after a yes" is
// shown, not asserted.

import type { Event, Requisition, Candidate } from '../../../types/entities';
import type { EvidenceRequest, EvidenceRow, EvidenceSectionSpec } from '../../../types/evidence';
import { evidenceRowOf, evidenceSection, requisitionEvidenceSection, type EvidenceLookup } from '../../../services/evidenceRows';
import type { SittingRuleOptions } from '../../../services/interviewCalendarService';
import { CALENDAR_STAGE_LABEL } from '../../../services/interviewCalendarService';
import { saidYes, type PhoneCandidate, type PhonePerson, type PhoneRole } from '../../../services/phoneBriefService';
import type { ScorecardChaseRow } from '../../../types/recruiterProductivityTypes';
import { buildOutstandingOfferRows } from '../../../services/outstandingOffersService';
import type { StageMappingConfig } from '../../../types/config';
import { CanonicalStage } from '../../../types/entities';
import { applicationKey, interviewRoundsByApplication } from '../openReqInterviewRounds';
import { daysWord, oweLine, percent, usualWord, votesWord } from './phoneWords';

export interface PhoneEvidenceContext {
  events: readonly Event[];
  lookup: EvidenceLookup;
  rules: SittingRuleOptions;
  now: Date;
}

/** Each candidate's row, dated by when they entered the stage, with their interview rounds when asked for. */
export function candidateRows(items: PhoneCandidate[], context: PhoneEvidenceContext, withRounds: boolean): EvidenceRow[] {
  // One pass over the events for every row: rounds up to Offer cover every interview stage.
  const rounds = withRounds && items.length ? interviewRoundsByApplication(items.map(item => item.journey), CanonicalStage.OFFER, context.events, context.lookup, context.now, context.rules) : null;
  return items.map(item => ({
    ...evidenceRowOf(item.candidate, context.lookup, { at: item.journey.stageEnteredAt ?? null, stage: item.stageLabel }),
    ...(rounds ? { interviewRounds: rounds.get(applicationKey(item.candidate)) ?? [] } : {}),
  }));
}

const ROUNDS_NOTE = 'Scorecards: the interviews held, latest stage first, one dot per scorecard due (green yes, red no, grey no decision or none recorded, hollow not filed). Select a row\'s scorecards to see each interviewer.';

/** A whole list: every candidate it counted, one section. */
export function candidateListRequest(params: { title: string; description: string; items: PhoneCandidate[]; context: PhoneEvidenceContext; withRounds?: boolean; note?: string }): EvidenceRequest {
  const withRounds = params.withRounds ?? true;
  return {
    title: `${params.title} · ${params.items.length.toLocaleString()}`,
    description: params.description,
    sections: [evidenceSection('list', params.title, candidateRows(params.items, params.context, withRounds), 'In stage since', withRounds ? 'stageScorecards' : 'people')],
    note: [params.note, withRounds ? ROUNDS_NOTE : null].filter(Boolean).join(' ') || undefined,
  };
}

/** What a chance was matched on beyond the role and stage: the scorecards so far, the source, both, or neither. */
function chanceBasis(estimate: NonNullable<PhoneCandidate['offerChance']>): string {
  const matched = [estimate.feedback ? 'scorecards so far' : null, estimate.source ? 'source' : null].filter(Boolean);
  return matched.length ? `matched on role, stage, ${matched.join(' and ')}` : 'matched on role and stage only';
}

/** One candidate: how long they have waited, how the panel voted, the history's chance of an offer, and whose move it is. */
export function candidateRequest(item: PhoneCandidate, context: PhoneEvidenceContext, ownerName: string | null, onOpenRole: () => void): EvidenceRequest {
  const facts = [
    item.ageDays !== null ? `${daysWord(item.ageDays)} in ${item.stageLabel}${item.usualDays !== null ? `, where people usually spend ${usualWord(item.usualDays)}` : ''}` : `Time in ${item.stageLabel} is not recorded`,
    item.nextInterviewAt ? `next interview booked ${item.nextInterviewAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : null,
    `votes so far: ${votesWord(item.votes)}`,
    item.offerChance ? `about a ${percent(item.offerChance.rate)} chance of an offer, from ${item.offerChance.total.toLocaleString()} similar applications that left this stage (${chanceBasis(item.offerChance)})` : item.offerNotSent ? 'at the Offer stage, no offer sent yet' : null,
    ownerName ? `next step: ${ownerName} (${item.owner?.kind === 'HM' ? 'hiring manager' : 'recruiter'})` : null,
  ].filter(Boolean);
  return {
    title: `${item.stageLabel} · ${item.row.req.req_title || 'Role'}`,
    description: `${facts.join('; ')}.`,
    sections: [evidenceSection('candidate', 'Candidate', candidateRows([item], context, true), 'In stage since', 'stageScorecards')],
    note: `${ROUNDS_NOTE} The chance of an offer is an estimate from how often similar applications reached an offer before (the closest kind of role with 30 or more past applications from this stage); it is history, not a promise.`,
    actions: [{ label: 'Open the role', onSelect: onOpenRole }],
  };
}

/** Each owed scorecard's candidate, dated by the interview, with how long the card has been waited for. */
export function scorecardRows(cards: ScorecardChaseRow[], candidateById: Map<string, Candidate>, lookup: EvidenceLookup): EvidenceRow[] {
  const rows: EvidenceRow[] = [];
  for (const card of cards) {
    const candidate = candidateById.get(card.candidateId);
    if (!candidate) continue;
    rows.push({
      ...evidenceRowOf(candidate, lookup, { at: new Date(card.interviewAt), stage: card.interviewName ?? CALENDAR_STAGE_LABEL[card.stage] ?? null }),
      measure: { value: card.daysWaiting, text: daysWord(card.daysWaiting) },
    });
  }
  return rows;
}

/** One person: the waits on steps they own (after a yes first) and the scorecards they owe. */
export function personRequest(params: { person: PhonePerson; name: string; context: PhoneEvidenceContext; candidateById: Map<string, Candidate>; actions: EvidenceRequest['actions'] }): EvidenceRequest {
  const { person, context } = params;
  const afterYes = person.waiting.filter(item => saidYes(item.journey));
  const others = person.waiting.filter(item => !saidYes(item.journey));
  const sections: EvidenceSectionSpec[] = [
    ...(afterYes.length ? [evidenceSection('after-yes', 'Waiting after a yes', candidateRows(afterYes, context, true), 'In stage since', 'stageScorecards')] : []),
    ...(others.length ? [evidenceSection('waiting', 'Waiting past the usual time', candidateRows(others, context, true), 'In stage since', 'stageScorecards')] : []),
    ...(person.scorecards.length ? [{ ...evidenceSection('scorecards', 'Scorecards to file', scorecardRows(person.scorecards, params.candidateById, context.lookup), 'Interviewed on'), measureHeader: 'Waiting' }] : []),
  ];
  return {
    title: params.name,
    description: `${oweLine(person)}. A wait counts when the candidate has been in their stage past the usual time for it (the stage's history × the workspace's stale multiplier) with nothing booked, on a step this person owns: the hiring manager at HM screen, onsite and final, the role's recruiter at the recruiter screen. 30 days or more is parked and left out. A scorecard is owed once an interview in your date range is 48 hours past with no card from this interviewer.`,
    sections,
    note: ROUNDS_NOTE,
    actions: params.actions,
  };
}

/** The roles in a list, each with the openings it still has to fill and the active applications on it. */
export function rolesRequest(params: { title: string; description: string; roles: PhoneRole[]; lookup: EvidenceLookup; /** The number the title carries when it is not the role count (openings). */ count?: number }): EvidenceRequest {
  const reqIds = params.roles.map(role => role.row.req.req_id);
  const remaining = new Map(params.roles.map(role => [role.row.req.req_id, role.row.remaining]));
  const rows = params.roles.flatMap(role => role.row.applications.map(candidate => evidenceRowOf(candidate, params.lookup, { at: candidate.applied_at ?? null })));
  return {
    title: `${params.title} · ${(params.count ?? params.roles.length).toLocaleString()}`,
    description: params.description,
    sections: [{
      ...requisitionEvidenceSection('roles', params.title, reqIds, params.lookup, rows, {
        measureHeader: 'To fill',
        measureOf: (_req: Requisition | undefined, reqId: string) => {
          const value = remaining.get(reqId) ?? null;
          return { value, text: value === null ? 'Unknown' : value.toLocaleString() };
        },
      }),
      countHeader: 'Active applications',
    }],
    note: 'Openings are requisition records, not people; a role with no recorded application still counts.',
  };
}

/** Everyone on the People list at once: every wait and every late scorecard they were counted from. */
export function peopleRequest(params: { people: PhonePerson[]; context: PhoneEvidenceContext; candidateById: Map<string, Candidate> }): EvidenceRequest {
  const waits = params.people.flatMap(person => person.waiting);
  const afterYes = waits.filter(item => saidYes(item.journey));
  const others = waits.filter(item => !saidYes(item.journey));
  const cards = params.people.flatMap(person => person.scorecards);
  return {
    title: `Waiting on · ${params.people.length.toLocaleString()} people`,
    description: `${waits.length.toLocaleString()} candidates waiting past the usual time on a step one of them owns (${afterYes.length.toLocaleString()} after a yes), and ${cards.length.toLocaleString()} scorecards owed on interviews in your date range. Parked candidates (30+ days) are left out. The list puts whoever has the most waiting after a yes first.`,
    sections: [
      ...(afterYes.length ? [evidenceSection('after-yes', 'Waiting after a yes', candidateRows(afterYes, params.context, true), 'In stage since', 'stageScorecards')] : []),
      ...(others.length ? [evidenceSection('waiting', 'Waiting past the usual time', candidateRows(others, params.context, false), 'In stage since')] : []),
      ...(cards.length ? [{ ...evidenceSection('scorecards', 'Scorecards to file', scorecardRows(cards, params.candidateById, params.context.lookup), 'Interviewed on'), measureHeader: 'Waiting' }] : []),
    ],
    note: ROUNDS_NOTE,
  };
}

/** Offers out: Command Center's Outstanding offers drawer, with each role's openings from the Open Req build. */
export function offersRequest(params: { pending: Candidate[]; allCandidates: Candidate[]; requisitions: Requisition[]; lookup: EvidenceLookup; mapping: StageMappingConfig; openings: Map<string, number | null> }): EvidenceRequest {
  const rows = buildOutstandingOfferRows(params);
  return {
    title: 'Outstanding offers',
    description: `${rows.length.toLocaleString()} waiting on a candidate decision. Offers extended and not yet accepted or declined, soonest to lapse first. Start and expiry are the latest sent offer's; backups are other active candidates at Final and other offers out on the same role.`,
    sections: [evidenceSection('outstanding', 'Outstanding offers', rows, 'Offer out', 'outstandingOffer')],
    note: 'An expiry in the past means the offer lapsed without a recorded decision; chase it or close it in Greenhouse.',
  };
}

