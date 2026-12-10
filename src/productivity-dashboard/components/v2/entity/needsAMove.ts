// "Needs a move": the brief's what-to-do lists as one list of rows, for the
// shared panel (NeedsAMovePanel) and its drawers. Nothing is decided here;
// every row is one the brief (services/phoneBriefService) already listed, by
// its rules:
//   1. At Offer with nothing sent: the brief's close-to-offer entries at the
//      Offer stage (parked ones stay out, as the brief keeps them apart).
//   2. Stuck after a yes: the brief's stuckAfterYes.
//   3. Waiting past the usual time: the brief's waiting, less those already
//      listed as stuck after a yes (stuckAfterYes is a subset of waiting).
//   4. Scorecards owed: the cards on the brief's people (each card is on one
//      person, the interviewer who owes it), one row per interview: the cards
//      on one application's interview of one name on one day are one row,
//      whoever owes them. Greenhouse gives each interviewer on a panel their
//      own interview record, so the record id alone cannot say which cards
//      belong to one interview.
// Groups in that order; inside a group, the brief's own order.

import { format } from 'date-fns';
import type { PhoneBrief, PhoneCandidate } from '../../../services/phoneBriefService';
import type { ScorecardChaseRow } from '../../../types/recruiterProductivityTypes';
import type { ControlTone } from '../../common/controls';
import { stageWord } from '../stageWords';
import { daysWord, usualWord } from '../phone/phoneWords';

/** The shared panels' list sizes: ten rows a page (the app's short lists), and on a phone five at first, then 25 more at a time. */
export const ENTITY_LIST_PAGE_SIZE = 10;
export const ENTITY_PHONE_FIRST_ROWS = 5;
export const ENTITY_PHONE_STEP = 25;

export type NeedsAMoveGroup = 'offer-not-sent' | 'stuck-after-yes' | 'waiting' | 'scorecard';

export const NEEDS_A_MOVE_GROUP_ORDER: readonly NeedsAMoveGroup[] = ['offer-not-sent', 'stuck-after-yes', 'waiting', 'scorecard'];

/** Each group's section name in a drawer, and the short reason a row carries. */
export const NEEDS_A_MOVE_GROUPS: Record<NeedsAMoveGroup, { label: string; reason: string; tone: ControlTone }> = {
  'offer-not-sent': { label: 'At Offer, nothing sent', reason: 'Offer not sent', tone: 'warning' },
  'stuck-after-yes': { label: 'Stuck after a yes', reason: 'Stuck after a yes', tone: 'warning' },
  waiting: { label: 'Waiting past the usual time', reason: 'Past usual time', tone: 'neutral' },
  scorecard: { label: 'Scorecards to file', reason: 'Scorecard owed', tone: 'neutral' },
};

/** Whose move it is, as the page of that person names them. */
export type NeedsAMoveOwnerKind = 'hm' | 'recruiter' | 'interviewer';

export interface NeedsAMoveRow {
  key: string;
  group: NeedsAMoveGroup;
  /** Place in the whole list's default order (group, then the brief's order). */
  order: number;
  candidateId: string;
  atsCandidateId: string | null;
  reqId: string;
  roleTitle: string;
  /** The stage in words (stageWord): where the application waits, or the stage of a scorecard's interview. */
  stageLabel: string;
  /** For a scorecard row, the interview's name (its stage in words when the ATS gave none); null for a candidate row. */
  interviewName: string | null;
  /** Whole days in the stage, or since the interview for a scorecard (the oldest card's); null when not recorded. */
  days: number | null;
  /** The stage's usual (median) stay in days; null when unknown, and for a scorecard. */
  usualDays: number | null;
  /** The date the day count runs from: the move into the stage, or the interview. */
  since: Date | null;
  /** Whose move it is; for a scorecard row, the first interviewer who owes a card on it. */
  owner: NeedsAMoveOwner | null;
  /** Everyone whose move it is, once each: the one owner of a candidate row, every interviewer owing a card on a scorecard row. */
  owners: NeedsAMoveOwner[];
  /** The brief's entry, for a candidate row. */
  item: PhoneCandidate | null;
  /** For a scorecard row, the oldest owed card (it dates the row); null for a candidate row. */
  card: ScorecardChaseRow | null;
  /** For a scorecard row, every owed card on the interview, oldest first; empty for a candidate row. */
  cards: ScorecardChaseRow[];
}

export interface NeedsAMoveOwner { id: string; kind: NeedsAMoveOwnerKind }

/** Why a row is listed, as its badge says it: the group's reason, and for an interview owing several cards how many ("5 scorecards owed"). */
export function needsAMoveReason(row: Pick<NeedsAMoveRow, 'group' | 'cards'>): string {
  if (row.group === 'scorecard' && row.cards.length > 1) return `${row.cards.length.toLocaleString()} scorecards owed`;
  return NEEDS_A_MOVE_GROUPS[row.group].reason;
}

/**
 * A row's wait in words. `main` is the day count ("12 days"; "–" when not
 * recorded). `detail` is what it is held against and the date it runs from
 * ("usually 4 days · since Oct 27"), or for a scorecard the interview and its
 * date ("Presentation · Sep 25"); null when there is nothing to add. A
 * non-null `interviewName` makes it a scorecard's wait (NeedsAMoveRow sets
 * one on every scorecard row and null on every candidate row, so a row can
 * be passed as it is).
 */
export function waitWords({ days, usualDays, since, interviewName }: {
  days: number | null;
  usualDays: number | null;
  since: Date | null;
  interviewName?: string | null;
}): { main: string; detail: string | null } {
  const main = days === null ? '–' : daysWord(days);
  const date = since ? format(since, 'MMM d') : null;
  const parts = interviewName != null
    ? [interviewName, date]
    : [days === null ? 'not recorded' : null, usualDays !== null ? `usually ${usualWord(usualDays)}` : null, date ? `since ${date}` : null];
  const detail = parts.filter(Boolean).join(' · ');
  return { main, detail: detail || null };
}

const ownerOf = (item: PhoneCandidate): NeedsAMoveOwner | null => (item.owner ? { id: item.owner.id, kind: item.owner.kind === 'HM' ? 'hm' : 'recruiter' } : null);

const applicationOf = (item: PhoneCandidate) => `${item.candidate.candidate_id}\u0000${item.row.req.req_id}`;

/**
 * The rows, in the panel's default order. `titleOf` names a scorecard's role
 * when the brief's open roles do not hold it (a paused role still owes cards).
 */
export function needsAMoveRows(brief: PhoneBrief, titleOf?: (reqId: string) => string | null | undefined): NeedsAMoveRow[] {
  const rows: NeedsAMoveRow[] = [];
  const fromItem = (group: NeedsAMoveGroup, item: PhoneCandidate): NeedsAMoveRow => {
    const owner = ownerOf(item);
    return {
      key: `${group}:${applicationOf(item)}`,
      group,
      order: rows.length,
      candidateId: item.candidate.candidate_id,
      atsCandidateId: item.candidate.ats_candidate_id ?? null,
      reqId: item.row.req.req_id,
      roleTitle: item.row.req.req_title || item.row.req.req_id,
      stageLabel: stageWord(item.stage),
      interviewName: null,
      days: item.ageDays,
      usualDays: item.usualDays,
      since: item.journey.stageEnteredAt ?? null,
      owner,
      owners: owner ? [owner] : [],
      item,
      card: null,
      cards: [],
    };
  };

  for (const item of brief.closeToOffer) if (item.offerNotSent) rows.push(fromItem('offer-not-sent', item));
  const afterYes = new Set(brief.stuckAfterYes.map(applicationOf));
  for (const item of brief.stuckAfterYes) rows.push(fromItem('stuck-after-yes', item));
  for (const item of brief.waiting) if (!afterYes.has(applicationOf(item))) rows.push(fromItem('waiting', item));

  // One row per interview: the application, the interview's name (else its stage) and its day.
  const roleTitles = new Map(brief.roles.map(role => [role.row.req.req_id, role.row.req.req_title || role.row.req.req_id]));
  const interviews = new Map<string, NeedsAMoveRow>();
  const seenCards = new Set<string>();
  for (const person of brief.people) {
    for (const card of person.scorecards) {
      const cardKey = `${card.eventId}\u0000${card.interviewerId ?? ''}\u0000${card.candidateId}`;
      if (seenCards.has(cardKey)) continue;
      seenCards.add(cardKey);
      const name = card.interviewName ?? stageWord(card.stage);
      const day = Number.isFinite(card.interviewAt) ? format(new Date(card.interviewAt), 'yyyy-MM-dd') : '';
      const key = `scorecard:${card.candidateId}\u0000${card.reqId}\u0000${name}\u0000${day}`;
      let row = interviews.get(key);
      if (!row) {
        row = {
          key,
          group: 'scorecard',
          order: rows.length,
          candidateId: card.candidateId,
          atsCandidateId: null,
          reqId: card.reqId,
          roleTitle: roleTitles.get(card.reqId) || titleOf?.(card.reqId) || card.reqId,
          stageLabel: stageWord(card.stage),
          interviewName: name,
          days: null,
          usualDays: null,
          since: null,
          owner: null,
          owners: [],
          item: null,
          card: null,
          cards: [],
        };
        interviews.set(key, row);
        rows.push(row);
      }
      row.cards.push(card);
      const interviewerId = card.interviewerId;
      if (interviewerId && !row.owners.some(owner => owner.id === interviewerId)) row.owners.push({ id: interviewerId, kind: 'interviewer' });
    }
  }
  // The oldest card dates the row (Waiting is its wait); the first interviewer listed is its owner.
  for (const row of interviews.values()) {
    row.cards.sort((a, b) => b.daysWaiting - a.daysWaiting);
    const oldest = row.cards[0];
    row.card = oldest;
    row.days = oldest.daysWaiting;
    row.since = Number.isFinite(oldest.interviewAt) ? new Date(oldest.interviewAt) : null;
    row.owner = row.owners[0] ?? null;
  }
  return rows;
}

/**
 * One application's owed scorecards on two or more interviews, as one row
 * that opens to each interview (the role page's Needs a move). Its days are
 * the longest wait among them, dated by the oldest interview; its stage is
 * the latest interview's.
 */
export interface NeedsAMoveScorecardGroup {
  kind: 'group';
  key: string;
  group: 'scorecard';
  /** The first child's place in the whole list's default order. */
  order: number;
  candidateId: string;
  reqId: string;
  roleTitle: string;
  /** Each interview's row, oldest first. */
  children: NeedsAMoveRow[];
  /** Every owed card on them, oldest first. */
  cards: ScorecardChaseRow[];
  /** Everyone who owes a card, once each, in the order first seen. */
  owners: NeedsAMoveOwner[];
  days: number | null;
  since: Date | null;
  stageLabel: string;
  /** The interviews' names, once each, oldest first. */
  interviews: string[];
}

export type NeedsAMoveDisplayRow = NeedsAMoveScorecardGroup | { kind: 'row'; row: NeedsAMoveRow };

/**
 * The rows as the role page shows them: one application's scorecard rows,
 * when it has two or more, fold into one group row at the first one's place;
 * every other row passes through as it is. No row's group, days or owner
 * changes, so the count of moves stays `rows.length`.
 */
export function groupScorecardsByApplication(rows: NeedsAMoveRow[]): NeedsAMoveDisplayRow[] {
  const byApplication = new Map<string, NeedsAMoveRow[]>();
  for (const row of rows) {
    if (row.group !== 'scorecard') continue;
    const key = `${row.candidateId}\u0000${row.reqId}`;
    byApplication.set(key, [...(byApplication.get(key) ?? []), row]);
  }
  const placed = new Set<string>();
  const display: NeedsAMoveDisplayRow[] = [];
  for (const row of rows) {
    const appKey = `${row.candidateId}\u0000${row.reqId}`;
    const siblings = row.group === 'scorecard' ? byApplication.get(appKey) ?? [] : [];
    if (siblings.length < 2) { display.push({ kind: 'row', row }); continue; }
    if (placed.has(appKey)) continue;
    placed.add(appKey);
    // Oldest first: the longest wait first, then the earlier interview.
    const time = (child: NeedsAMoveRow) => child.since?.getTime() ?? Number.POSITIVE_INFINITY;
    const children = [...siblings].sort((a, b) => (b.days ?? -1) - (a.days ?? -1) || time(a) - time(b) || a.order - b.order);
    const cards = children.flatMap(child => child.cards).sort((a, b) => b.daysWaiting - a.daysWaiting);
    const owners: NeedsAMoveOwner[] = [];
    for (const child of children) for (const owner of child.owners) if (!owners.some(seen => seen.id === owner.id)) owners.push(owner);
    const days = children.reduce<number | null>((most, child) => (child.days === null ? most : most === null ? child.days : Math.max(most, child.days)), null);
    const dated = children.filter(child => child.since);
    const oldest = dated.length ? dated.reduce((a, b) => (time(b) < time(a) ? b : a)) : null;
    const latest = dated.length ? dated.reduce((a, b) => (time(b) > time(a) ? b : a)) : children[children.length - 1];
    display.push({
      kind: 'group',
      key: `scorecard-app:${appKey}`,
      group: 'scorecard',
      order: Math.min(...children.map(child => child.order)),
      candidateId: row.candidateId,
      reqId: row.reqId,
      roleTitle: row.roleTitle,
      children,
      cards,
      owners,
      days,
      since: oldest?.since ?? null,
      stageLabel: latest.stageLabel,
      interviews: [...new Set(children.map(child => child.interviewName ?? child.stageLabel))],
    });
  }
  return display;
}

/** The close-to-offer list as the phone shows it: the timed ones, then those it cannot time. */
export function closeToOfferItems(brief: PhoneBrief): PhoneCandidate[] {
  return [...brief.closeToOffer, ...brief.closeToOfferUntimed];
}

/**
 * What tells two rows apart when they look the same. One person can have
 * several live applications (Greenhouse keeps one per job), and two jobs can
 * share a title, so a list can show the same name on the same title twice:
 * both rows are real. The req number is shown when another listed role has the
 * same title, and each application names the same person's other ones in the
 * list (by title, or by req number when the titles match).
 */
export interface ApplicationNote {
  /** This role's req number, when another role in the list has the same title; null otherwise or when it has none. */
  reqNumber: string | null;
  /** The same person's other applications in this list. */
  alsoOn: { candidateId: string; label: string }[];
}

export interface ApplicationNoteInput {
  candidateId: string;
  atsCandidateId: string | null;
  reqId: string;
  title: string;
  reqNumber: string | null;
}

/** Notes by application id; an application with nothing to say has no entry. */
export function applicationNotes(entries: readonly ApplicationNoteInput[]): Map<string, ApplicationNote> {
  const byApplication = new Map<string, ApplicationNoteInput>();
  for (const entry of entries) if (!byApplication.has(entry.candidateId)) byApplication.set(entry.candidateId, entry);
  const reqsByTitle = new Map<string, Set<string>>();
  const byPerson = new Map<string, ApplicationNoteInput[]>();
  for (const entry of byApplication.values()) {
    reqsByTitle.set(entry.title, (reqsByTitle.get(entry.title) ?? new Set()).add(entry.reqId));
    if (entry.atsCandidateId) byPerson.set(entry.atsCandidateId, [...(byPerson.get(entry.atsCandidateId) ?? []), entry]);
  }
  const notes = new Map<string, ApplicationNote>();
  for (const entry of byApplication.values()) {
    const shared = (reqsByTitle.get(entry.title)?.size ?? 0) > 1;
    const others = entry.atsCandidateId ? (byPerson.get(entry.atsCandidateId) ?? []).filter(other => other.candidateId !== entry.candidateId) : [];
    const alsoOn = others.map(other => ({
      candidateId: other.candidateId,
      label: other.title !== entry.title ? other.title : other.reqNumber || 'another role with this title',
    }));
    const reqNumber = shared ? entry.reqNumber : null;
    if (reqNumber || alsoOn.length) notes.set(entry.candidateId, { reqNumber, alsoOn });
  }
  return notes;
}

/** The note as one line of text, for a phone row (a row is one button, so nothing in it links). */
export function applicationNoteText(note: ApplicationNote | undefined): string | null {
  if (!note) return null;
  const parts = [note.reqNumber, ...note.alsoOn.map(other => `also on ${other.label}`)].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** A brief entry as the notes read it. */
export function noteInputOf(item: PhoneCandidate): ApplicationNoteInput {
  return {
    candidateId: item.candidate.candidate_id,
    atsCandidateId: item.candidate.ats_candidate_id ?? null,
    reqId: item.row.req.req_id,
    title: item.row.req.req_title || item.row.req.req_id,
    reqNumber: item.row.req.req_number?.trim() || null,
  };
}
