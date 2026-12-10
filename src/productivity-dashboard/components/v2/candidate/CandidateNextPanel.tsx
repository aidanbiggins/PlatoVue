/**
 * What to do about one application, first on its page.
 *
 * A closed application (hired, an offer declined, rejected, withdrew, moved
 * to another role) says only that nothing is left to do: the header already
 * says how and when it closed. A current one on an open role reads its role's
 * brief (useEntityBrief, the phone's and Open Req Status's lists): what is
 * waiting on whom (an offer not sent, a wait past the usual time, a scorecard
 * owed, parked 30+ days), in Needs a move's words (the reason, then the wait,
 * then whose move), then where it stands now: the time in its stage against
 * the usual time, the panel's votes, the offer chance where the phone shows
 * one, the next interview and whose move it is. A tile that a candidate row
 * above already says (the same wait, the same owner) is left out. Every
 * figure opens the phone's candidate drawer; a to-do row opens its own.
 */
import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { useEvidence } from '../evidence';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { Badge, Notice, type ControlTone } from '../../common/controls';
import { NA } from '../format';
import { EntityLink } from '../common/EntityLink';
import { VoteDots } from '../phone/phoneParts';
import { LIST_COPY } from '../phone/PhoneScreens';
import { ROLE_WORD, percent, usualWord, votesWord } from '../phone/phoneWords';
import { NEEDS_A_MOVE_GROUPS, needsAMoveReason, waitWords, type NeedsAMoveOwner, type NeedsAMoveOwnerKind, type NeedsAMoveRow } from '../entity/needsAMove';
import { candidateItemRequest, needsAMoveRowRequest } from '../entity/entityEvidence';
import { useBriefEvidence } from '../entity/useBriefEvidence';
import { CANDIDATE_PANEL_HELP } from '../../../help/pageHelp/entities';
import { rolePath } from '../../../routes/entityPaths';
import type { PhoneCandidate } from '../../../services/phoneBriefService';
import { CanonicalStage } from '../../../types/entities';
import type { ApplicationOutcome, BriefListKey } from '../../../services/candidateStoryService';
import { CANDIDATE_PAGE_FROM, dayCount } from './candidateWords';

/** Why a current application has no live facts. */
export type NotLiveReason = 'paused' | 'reviewQueue' | 'roleNotOpen' | 'outsideSource' | 'outsideLock' | 'notCurrent';

export type CandidateLive =
  | { kind: 'closed'; outcome: ApplicationOutcome }
  | { kind: 'loading' }
  | { kind: 'notLive'; reason: NotLiveReason }
  | { kind: 'live'; item: PhoneCandidate | null; lists: BriefListKey[]; rows: NeedsAMoveRow[]; scorecardsReady: boolean };

const NOT_LIVE: Record<NotLiveReason, string> = {
  paused: 'This role is paused, so nothing on it is assessed.',
  reviewQueue: 'This role is a review queue, so nothing on it is assessed.',
  roleNotOpen: 'This role is not open, so nothing on it is assessed.',
  outsideSource: 'This application is outside your Source filter, so its live facts are not shown.',
  outsideLock: 'This role is outside the filters an admin in your organization set for you, so its live facts are not shown.',
  notCurrent: 'Open req status does not count this application as current on the role, so nothing on it is assessed.',
};

interface ToDo {
  key: string;
  order: number;
  reason: string;
  tone: ControlTone;
  /** Whose move it is: the one owner of a candidate row, every interviewer owing a card on a scorecard row. */
  owners: NeedsAMoveOwner[];
  days: number | null;
  since: Date | null;
  usual: number | null;
  /** A scorecard's interview: the days run from it, not the move into the stage. Null for a candidate row. */
  interviewName: string | null;
  /** What the row opens: a needs-a-move row's own drawer, or the candidate's. */
  row: NeedsAMoveRow | null;
  item: PhoneCandidate | null;
}

const OWNER_WORD: Record<NeedsAMoveOwnerKind, string> = { hm: 'Hiring manager', recruiter: 'Recruiter', interviewer: 'Interviewer' };
const OWNERS_WORD: Record<NeedsAMoveOwnerKind, string> = { hm: 'Hiring managers', recruiter: 'Recruiters', interviewer: 'Interviewers' };
/** Whose move shows this many names, then "+N", as Needs a move does; the row's drawer names everyone. */
const OWNERS_SHOWN = 2;
/** The tiles' columns from lg up, by how many tiles show (literal classes, so Tailwind keeps them). */
const TILE_COLUMNS: Record<number, string> = { 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5' };

export function CandidateNextPanel({ reqId, live, cutoff }: { reqId: string; live: CandidateLive; cutoff: Date }) {
  const evidence = useBriefEvidence(cutoff, CANDIDATE_PAGE_FROM);
  const { userName } = evidence;
  const { openEvidence } = useEvidence();
  const [sort, setSort] = useState<{ column: string | null; direction: SortDirection }>({ column: null, direction: 'desc' });
  const openRole = () => evidence.open(rolePath(reqId));
  const openItem = (item: PhoneCandidate) => openEvidence(candidateItemRequest({
    item, context: evidence.context(), ownerName: item.owner ? evidence.userName(item.owner.id) : null, onOpenRole: openRole,
  }));
  const openRow = (row: NeedsAMoveRow) => openEvidence(needsAMoveRowRequest({
    row, context: evidence.context(), ownerName: row.owner ? evidence.userName(row.owner.id) : null, nameOf: evidence.userName, candidateById: evidence.candidateById, onOpenRole: openRole,
  }));

  const todos = useMemo<ToDo[]>(() => {
    if (live.kind !== 'live') return [];
    const list: ToDo[] = live.rows.map(row => ({
      key: row.key, order: row.order, reason: needsAMoveReason(row), tone: NEEDS_A_MOVE_GROUPS[row.group].tone,
      owners: row.owners, days: row.days, since: row.since, usual: row.usualDays, interviewName: row.interviewName, row, item: null,
    }));
    // Parked is the brief's own list, apart from the moves: likely to need closing in the ATS.
    const item = live.item;
    if (item && live.lists.includes('parked')) {
      list.push({
        key: 'parked', order: list.length, reason: LIST_COPY.parked.title, tone: 'warning',
        owners: item.owner ? [{ id: item.owner.id, kind: item.owner.kind === 'HM' ? 'hm' : 'recruiter' }] : [],
        days: item.ageDays, since: item.journey.stageEnteredAt ?? null, usual: item.usualDays, interviewName: null, row: null, item,
      });
    }
    return list;
  }, [live]);
  const openToDo = (todo: ToDo) => {
    if (todo.row) openRow(todo.row);
    else if (todo.item) openItem(todo.item);
  };

  const sorted = useMemo(() => {
    if (!sort.column) return todos;
    const value = (todo: ToDo): number | string | null => (
      sort.column === 'waiting' ? todo.days
        : sort.column === 'owner' ? (todo.owners.length ? (userName(todo.owners[0].id) || '').toLowerCase() || null : null)
        : todo.order
    );
    const direction = sort.direction === 'asc' ? 1 : -1;
    return [...todos].sort((a, b) => {
      const first = value(a);
      const second = value(b);
      if (first === null || second === null) return first === second ? a.order - b.order : first === null ? 1 : -1;
      const order = typeof first === 'number' && typeof second === 'number' ? first - second : String(first).localeCompare(String(second));
      return order * direction || a.order - b.order;
    });
  }, [todos, sort, userName]);

  // The first names, then how many more owe a move, then what they are on the application.
  const ownerCell = (owners: NeedsAMoveOwner[]) => {
    if (owners.length === 0) return <span className="text-muted-foreground">{NA}</span>;
    const shown = owners.slice(0, OWNERS_SHOWN);
    const more = owners.length - shown.length;
    return (
      <span className="inline-flex max-w-full flex-wrap items-center gap-x-1.5">
        {shown.map((owner, index) => (
          <span key={owner.id} className="inline-flex max-w-full items-center">
            <EntityLink kind={owner.kind} id={owner.id} from={CANDIDATE_PAGE_FROM}>{userName(owner.id) || 'Unnamed'}</EntityLink>
            {index < shown.length - 1 && <span className="text-muted-foreground" aria-hidden="true">,</span>}
          </span>
        ))}
        {more > 0 && <span className="tabular-nums text-muted-foreground">+{more.toLocaleString()}</span>}
        <span className="text-xs text-muted-foreground">{owners.length > 1 ? OWNERS_WORD[owners[0].kind] : OWNER_WORD[owners[0].kind]}</span>
      </span>
    );
  };

  // Needs a move's order and words: why, then how long (and against what), then whose move.
  const columns: DataTableColumn<ToDo>[] = [
    { key: 'reason', header: 'Reason', sortable: true, width: '24%', render: todo => <Badge tone={todo.tone}>{todo.reason}</Badge> },
    {
      key: 'waiting', header: 'Waiting', sortable: true, width: '38%',
      render: todo => {
        const words = waitWords({ days: todo.days, usualDays: todo.usual, since: todo.since, interviewName: todo.interviewName });
        return (
          <>
            <span className="block whitespace-nowrap tabular-nums text-foreground">{words.main}</span>
            {words.detail && <span className="block text-xs tabular-nums text-muted-foreground"><WaitDetail detail={words.detail} /></span>}
          </>
        );
      },
    },
    { key: 'owner', header: 'Whose move', sortable: true, width: '38%', render: todo => ownerCell(todo.owners) },
  ];

  const onLists = live.kind === 'live' && (live.lists.includes('closeToOffer') || live.lists.includes('closeToOfferUntimed'));
  return (
    <section className="glass-panel p-4" aria-label="What to do">
      <SectionHeaderV2
        title="What to do"
        help={CANDIDATE_PANEL_HELP.whatToDo}
        badge={onLists ? <Badge tone="success">{LIST_COPY.offer.title}</Badge> : undefined}
      />
      {live.kind === 'closed' ? (
        // How and when it closed is the header's Stage fact: here, only that nothing is left to do.
        <EmptyStateV2 size="sm" title="Closed: nothing to do" />
      ) : live.kind === 'loading' ? (
        <TableSkeletonV2 rows={3} />
      ) : live.kind === 'notLive' ? (
        <Notice compact role="none">{NOT_LIVE[live.reason]}</Notice>
      ) : (
        <div className="space-y-4">
          {sorted.length === 0 ? (
            <EmptyStateV2 size="sm" title={live.scorecardsReady ? 'Nobody is holding this candidate up' : 'Nobody is holding this candidate up. Checking scorecards…'} />
          ) : (
            <DataTableV2
              columns={columns}
              data={sorted}
              keyExtractor={todo => todo.key}
              sortColumn={sort.column ?? undefined}
              sortDirection={sort.direction}
              onSort={(column, direction) => setSort({ column, direction })}
              onRowClick={openToDo}
              rowLabel={todo => `${todo.reason}${todo.days !== null ? `, ${dayCount(todo.days)}` : ''}. Open it`}
              // A single row has no order to pick, so a phone shows no sort picker for it.
              mobileCards={{ titleKey: 'reason', primaryKeys: ['waiting', 'owner'], mobilePageSize: 10, sortControl: sorted.length > 1 ? 'inline' : 'none' }}
              caption="What to do"
            />
          )}
          {live.item && <NowFacts item={live.item} todos={todos} ownerName={live.item.owner ? userName(live.item.owner.id) : null} onOpen={() => openItem(live.item as PhoneCandidate)} />}
        </div>
      )}
    </section>
  );
}

/** The wait's detail, broken only between its parts, so "since Oct 6" never splits (as Needs a move breaks it). */
function WaitDetail({ detail }: { detail: string }) {
  return (
    <>
      {detail.split(' · ').map((part, index) => (
        <React.Fragment key={index}>
          {index > 0 && ' · '}
          <span className="whitespace-nowrap">{part}{/* caption-ok: the date beside the day count, and what the wait is held against */}</span>
        </React.Fragment>
      ))}
    </>
  );
}

/**
 * Where the application stands now, in the phone's words; each figure opens
 * the phone's candidate drawer. When a candidate row above already gives the
 * same time in the stage, or names the same person whose move it is, that
 * tile is left out, so the fact reads once. A scorecard row counts from the
 * interview and names interviewers, so it hides neither tile.
 */
function NowFacts({ item, todos, ownerName, onOpen }: { item: PhoneCandidate; todos: ToDo[]; ownerName: string | null; onOpen: () => void }) {
  const since = item.journey.stageEnteredAt ?? null;
  const usual = usualWord(item.usualDays);
  const chance = item.offerNotSent ? 'Offer not sent' : item.offerChance ? percent(item.offerChance.rate) : NA;
  const candidateRows = todos.filter(todo => todo.interviewName === null);
  const showStage = !candidateRows.some(todo => todo.days === item.ageDays);
  const ownerId = item.owner ? item.owner.id : null;
  const showOwner = !ownerId || !candidateRows.some(todo => todo.owners.some(owner => owner.id === ownerId));
  // An offer already sent has no chance of an offer: the Offer panel covers it.
  const showChance = !(item.stage === CanonicalStage.OFFER && !item.offerNotSent);
  const tiles = 2 + (showStage ? 1 : 0) + (showChance ? 1 : 0) + (showOwner ? 1 : 0);
  const figure = (label: string, value: React.ReactNode, line: React.ReactNode, aria: string) => (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>
        <button
          type="button"
          onClick={onOpen}
          aria-label={aria}
          className="-mx-1 inline-flex min-h-[44px] max-w-full flex-col items-start justify-center rounded-md px-1 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="text-base font-semibold tabular-nums text-foreground">{value}</span>
          {line && <span className="text-xs text-muted-foreground">{line}</span>}
        </button>
      </dd>
    </div>
  );
  return (
    // Two to a row on a phone: the values are short, so they need not stack one per line.
    <dl className={`grid grid-cols-2 gap-x-6 gap-y-2 border-t border-border/50 pt-3 ${TILE_COLUMNS[tiles]}`}>
      {showStage && figure(
        `In ${item.stageLabel}`,
        item.ageDays === null ? NA : dayCount(item.ageDays),
        item.ageDays === null ? 'move into the stage not recorded' : [since ? `since ${format(since, 'MMM d, yyyy')}` : null, usual ? `usually ${usual}` : null].filter(Boolean).join(' · '),
        `Time in ${item.stageLabel}: ${item.ageDays === null ? 'not recorded' : dayCount(item.ageDays)}. Open the candidate`,
      )}
      {figure(
        'Votes so far',
        <span className="inline-flex items-center gap-2">{(item.votes.yes > 0 || item.votes.no > 0) && <VoteDots yes={item.votes.yes} no={item.votes.no} />}{votesWord(item.votes)}</span>,
        null,
        `Votes so far: ${votesWord(item.votes)}. Open the candidate`,
      )}
      {showChance && figure('Offer chance', chance, item.offerChance && !item.offerNotSent ? `${item.offerChance.total.toLocaleString()} similar applications` : item.offerNotSent ? null : 'no history', `Offer chance: ${chance}. Open the candidate`)}
      {figure('Next interview', item.nextInterviewAt ? format(item.nextInterviewAt, 'MMM d, yyyy') : 'None booked', null, `Next interview: ${item.nextInterviewAt ? format(item.nextInterviewAt, 'MMM d') : 'none booked'}. Open the candidate`)}
      {showOwner && (
        <div className="min-w-0">
          <dt className="text-xs text-muted-foreground">Whose move</dt>
          <dd className="flex min-h-[44px] flex-col justify-center">
            {item.owner ? (
              <>
                <EntityLink kind={item.owner.kind === 'HM' ? 'hm' : 'recruiter'} id={item.owner.id} from={CANDIDATE_PAGE_FROM} className="text-base font-semibold">{ownerName || 'Unnamed'}</EntityLink>
                <span className="text-xs text-muted-foreground">{ROLE_WORD[item.owner.kind]}</span>
              </>
            ) : <span className="text-base text-muted-foreground">{NA}</span>}
          </dd>
        </div>
      )}
    </dl>
  );
}

export default CandidateNextPanel;
