// What the shared panels open in the evidence drawer, from the phone's own
// requests (phone/phoneEvidence) so the phone and a desktop page say the same
// thing about the same rows. A list's count opens every row it counted, one
// section per group; a row opens its candidate as the phone's row does.

import type { Candidate } from '../../../types/entities';
import type { EvidenceAction, EvidenceRequest, EvidenceRow, EvidenceSectionSpec } from '../../../types/evidence';
import { evidenceRowOf, evidenceSection } from '../../../services/evidenceRows';
import type { PhoneCandidate } from '../../../services/phoneBriefService';
import type { ScorecardChaseRow } from '../../../types/recruiterProductivityTypes';
import { candidateListRequest, candidateRequest, candidateRows, type PhoneEvidenceContext } from '../phone/phoneEvidence';
import { LIST_COPY } from '../phone/PhoneScreens';
import { daysWord } from '../phone/phoneWords';
import { NEEDS_A_MOVE_HELP } from '../../../help/pageHelp/entities';
import { NEEDS_A_MOVE_GROUPS, NEEDS_A_MOVE_GROUP_ORDER, type NeedsAMoveRow } from './needsAMove';

/** The parked: 30 days or more in their stage with nothing booked, as the phone home opens them. */
export function parkedRequest(params: { items: PhoneCandidate[]; context: PhoneEvidenceContext }): EvidenceRequest {
  return candidateListRequest({ title: LIST_COPY.parked.title, description: LIST_COPY.parked.description, items: params.items, context: params.context, withRounds: false });
}

/** Close to offer's drawer when the offers not sent are left to Needs a move (the phone's words, less that list). */
const CLOSE_TO_OFFER_WITHOUT_OFFERS = 'Onsite or final, every scorecard filed so far says yes, inside the usual time or booked. Likeliest first. At Offer with nothing sent is listed under Needs a move.';

/** "A", "A and B", "A, B and C". */
const listWords = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

const ROUNDS_GROUPS = new Set(['stuck-after-yes', 'waiting']);

/**
 * Scorecards' section name: the drawer prints its count after it, and that
 * count is cards (one line per card), while the panel counts interviews.
 */
export const SCORECARD_CARDS_LABEL = `${NEEDS_A_MOVE_GROUPS.scorecard.label}, every card`;

/** The all-rows drawer's description: the help's first sentence (the rest points at its list). */
const NEEDS_A_MOVE_DRAWER_LEAD = (({ lead }) => (lead.includes('. ') ? lead.slice(0, lead.indexOf('. ') + 1) : lead))(NEEDS_A_MOVE_HELP);

/**
 * One line per owed card, each naming who owes it ("Owed by …", or the plain
 * reason when the interviewer has no name), dated by its interview, with the
 * wait as the measure.
 */
function owedCardRows(owed: Array<{ card: ScorecardChaseRow; stage: string | null }>, candidateById: Map<string, Candidate>, lookup: PhoneEvidenceContext['lookup'], nameOf: (id: string | null) => string | null): EvidenceRow[] {
  const rows: EvidenceRow[] = [];
  for (const { card, stage } of owed) {
    const candidate = candidateById.get(card.candidateId);
    if (!candidate) continue;
    const name = nameOf(card.interviewerId);
    rows.push({
      ...evidenceRowOf(candidate, lookup, { at: new Date(card.interviewAt), stage, reason: name ? `Owed by ${name}` : NEEDS_A_MOVE_GROUPS.scorecard.reason }),
      measure: { value: card.daysWaiting, text: daysWord(card.daysWaiting) },
    });
  }
  return rows;
}

/**
 * Every row of Needs a move, one section per group, in the panel's order. The
 * title counts the rows (moves, as the panel's count does), or `titleCount`
 * when the caller counts something else (a folded row counts its cards); the
 * scorecard section lists every card owed on them, each naming who owes it
 * (`nameOf`). `description` replaces the help's first sentence (a folded row's
 * drawer says what it holds).
 */
export function needsAMoveRequest(params: {
  title: string;
  rows: NeedsAMoveRow[];
  context: PhoneEvidenceContext;
  candidateById: Map<string, Candidate>;
  nameOf: (id: string | null) => string | null;
  description?: string;
  titleCount?: number;
  actions?: EvidenceAction[];
}): EvidenceRequest {
  const { rows, context } = params;
  const sections: EvidenceSectionSpec[] = [];
  for (const group of NEEDS_A_MOVE_GROUP_ORDER) {
    const inGroup = rows.filter(row => row.group === group);
    if (!inGroup.length) continue;
    const { label } = NEEDS_A_MOVE_GROUPS[group];
    if (group === 'scorecard') {
      const owed = inGroup.flatMap(row => row.cards.map(card => ({ card, stage: card.interviewName ?? row.stageLabel })));
      sections.push({ ...evidenceSection(group, SCORECARD_CARDS_LABEL, owedCardRows(owed, params.candidateById, context.lookup, params.nameOf), 'Interviewed on'), measureHeader: 'Waiting' });
      continue;
    }
    const items = inGroup.map(row => row.item).filter((item): item is PhoneCandidate => !!item);
    const withRounds = ROUNDS_GROUPS.has(group);
    sections.push(evidenceSection(group, label, candidateRows(items, context, withRounds), 'In stage since', withRounds ? 'stageScorecards' : 'people'));
  }
  return {
    title: `${params.title} · ${(params.titleCount ?? rows.length).toLocaleString()}`,
    description: params.description ?? NEEDS_A_MOVE_DRAWER_LEAD,
    sections,
    ...(params.actions?.length ? { actions: params.actions } : {}),
  };
}

/**
 * Close to offer, every row: the phone's own list request. `omitsOfferNotSent`
 * when the list leaves the offers not sent to Needs a move, so the drawer
 * says so.
 */
export function closeToOfferRequest(params: { title: string; items: PhoneCandidate[]; context: PhoneEvidenceContext; omitsOfferNotSent?: boolean }): EvidenceRequest {
  const description = params.omitsOfferNotSent ? CLOSE_TO_OFFER_WITHOUT_OFFERS : LIST_COPY.offer.description;
  return candidateListRequest({ title: params.title, description, items: params.items, context: params.context });
}

/**
 * One row: a candidate opens the phone's candidate drawer (how long, the
 * votes, the chance, whose move); a scorecard row every card owed on its
 * interview, one line each naming who owes it. `nameOf` names each card's
 * interviewer (masked); without it only the row's owner is named, by
 * `ownerName`. `actions` go after the phone's own "Open the role" (the
 * drawer shows two at most); without `onOpenRole` (the role's own page)
 * there is no "Open the role", so the page's actions lead.
 */
export function needsAMoveRowRequest(params: {
  row: NeedsAMoveRow;
  context: PhoneEvidenceContext;
  ownerName: string | null;
  nameOf?: (id: string | null) => string | null;
  candidateById: () => Map<string, Candidate>;
  onOpenRole?: () => void;
  actions?: EvidenceAction[];
}): EvidenceRequest {
  const { row } = params;
  if (row.item) return candidateItemRequest({ item: row.item, context: params.context, ownerName: params.ownerName, onOpenRole: params.onOpenRole, actions: params.actions });
  const card = row.card!;
  const cards = row.cards.length ? row.cards : [card];
  const nameOf = params.nameOf ?? ((id: string | null) => (id && id === row.owner?.id ? params.ownerName : null));
  const rows = owedCardRows(cards.map(owed => ({ card: owed, stage: row.stageLabel })), params.candidateById(), params.context.lookup, nameOf);
  // "by …" only when every card's interviewer is named, so one name never reads as owing them all.
  const names = cards.map(owed => nameOf(owed.interviewerId));
  const by = names.every(Boolean) ? ` by ${listWords([...new Set(names as string[])])}` : '';
  const what = cards.length === 1 ? `A scorecard owed${by}` : `${cards.length.toLocaleString()} scorecards owed on this interview${by}`;
  return {
    title: `${row.interviewName ?? row.stageLabel} · ${row.roleTitle}`,
    description: `${what}: ${daysWord(card.daysWaiting)} since the interview, with no card filed. A card is owed once the interview is 48 hours past.`,
    sections: [{ ...evidenceSection('scorecard', NEEDS_A_MOVE_GROUPS.scorecard.label, rows, 'Interviewed on', 'rule'), measureHeader: 'Waiting' }],
    actions: [...(params.onOpenRole ? [{ label: 'Open the role', onSelect: params.onOpenRole }] : []), ...(params.actions ?? [])].slice(0, 2),
  };
}

/** One candidate on a brief's list, as the phone opens it, with the page's own actions after "Open the role" (left out without `onOpenRole`, on the role's own page). */
export function candidateItemRequest(params: { item: PhoneCandidate; context: PhoneEvidenceContext; ownerName: string | null; onOpenRole?: () => void; actions?: EvidenceAction[] }): EvidenceRequest {
  const { onOpenRole } = params;
  const request = candidateRequest(params.item, params.context, params.ownerName, onOpenRole ?? (() => {}));
  // The phone's request carries only "Open the role".
  const own = onOpenRole ? request.actions ?? [] : [];
  return { ...request, actions: [...own, ...(params.actions ?? [])].slice(0, 2) };
}
