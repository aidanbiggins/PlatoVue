/**
 * NeedsAMovePanel — what to do, for any page of one thing.
 *
 *   const brief = useEntityBrief({ kind: 'hm', id });
 *   <NeedsAMovePanel brief={brief} from="Hiring manager" self={id} />
 *
 * One row per thing waiting on someone's move, in the order the rules rank
 * them (entity/needsAMove): at Offer with nothing sent, stuck after a yes,
 * waiting past the usual time, scorecards owed (one row per interview). Each
 * row names the candidate, the role, the stage, the wait with what it is held
 * against and the date it runs from, whose move it is and why it is listed.
 * Names link to their pages; any other click on a row opens it in the
 * evidence drawer, and the count in the header opens every row. Ten rows a
 * page. Below 768px the rows stack, one 44px-plus button each, five at first.
 *
 * On the role's own page two more things (opt-in):
 *   - `groupScorecards`: one application's scorecard rows, when it has two or
 *     more, fold into one row ("6 scorecards owed") whose chevron opens each
 *     interview under it, as the role's interviews table opens a candidate.
 *     The rows sort and page as folded rows; the header still counts moves.
 *     The folded row opens every card on it in the drawer.
 *   - `showParked`: a line under the list opens the parked (30+ days in their
 *     stage, nothing booked), the phone home's own list, less anyone at Offer
 *     with nothing sent (the role page's outcome callout names them).
 */
import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useEvidence } from '../evidence';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { DataTableV2, TablePagination, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { Badge, IconButton } from '../../common/controls';
import { NA } from '../format';
import { CandidateLabel, CandidateNamesScope, useCandidateLabel } from '../common/CandidateLabel';
import { EntityLink } from '../common/EntityLink';
import { personLineProps, useReportingLinesOn } from '../common/personLine';
import { PHONE_ROW, PhoneList, PhoneListNote, PhoneRowSkeleton, ShowMore } from '../phone/phoneParts';
import { briefTimingNote } from '../phone/phoneWords';
import { NEEDS_A_MOVE_HELP } from '../../../help/pageHelp/entities';
import { candidatePath, rolePath } from '../../../routes/entityPaths';
import {
  ENTITY_LIST_PAGE_SIZE, ENTITY_PHONE_FIRST_ROWS, ENTITY_PHONE_STEP, NEEDS_A_MOVE_GROUPS, NEEDS_A_MOVE_GROUP_ORDER,
  applicationNoteText, applicationNotes, groupScorecardsByApplication, needsAMoveReason, needsAMoveRows, noteInputOf, waitWords,
  type NeedsAMoveDisplayRow, type NeedsAMoveOwner, type NeedsAMoveRow, type NeedsAMoveScorecardGroup,
} from './needsAMove';
import { AlsoOn, ReqNumber } from './ApplicationNote';
import { CountButton } from './CountButton';
import { needsAMoveRequest, needsAMoveRowRequest, parkedRequest } from './entityEvidence';
import { useBriefEvidence, type BriefEvidence } from './useBriefEvidence';
import { readBriefInput, type BriefInput } from './briefInput';

const GROUP_RANK = new Map(NEEDS_A_MOVE_GROUP_ORDER.map((group, index) => [group, index]));
/** Whose move shows this many names, then "+N". */
const OWNERS_SHOWN = 2;
/** A folded row names this many interviews, then "+N". */
const INTERVIEWS_SHOWN = 2;

/** A table row: a row as it is, a folded application, or one of its interviews opened under it. */
type TableRow = NeedsAMoveDisplayRow | { kind: 'child'; row: NeedsAMoveRow; parent: NeedsAMoveScorecardGroup; step: number };

/** What a display row sorts and names by: the row, or the folded application. */
const facts = (item: NeedsAMoveDisplayRow) => (item.kind === 'row' ? item.row : item);

/** "6 scorecards owed": a folded row's reason. */
const groupReason = (group: NeedsAMoveScorecardGroup) => `${group.cards.length.toLocaleString()} scorecards owed`;

/** "Presentation, Final panel +2": the interviews a folded row holds. */
function interviewWords(group: NeedsAMoveScorecardGroup): string {
  const shown = group.interviews.slice(0, INTERVIEWS_SHOWN).join(', ');
  const more = group.interviews.length - INTERVIEWS_SHOWN;
  return more > 0 ? `${shown} +${more.toLocaleString()}` : shown;
}

/** A folded row's wait: the longest, dated by the oldest interview. */
const groupWait = (group: NeedsAMoveScorecardGroup) => waitWords({ days: group.days, usualDays: null, since: group.since });

export interface NeedsAMovePanelProps {
  /** The brief, or the whole useEntityBrief result. Null while it is being built. */
  brief: BriefInput;
  title?: string;
  /** This page's name, for "Back to <from>" on the pages its links open. */
  from?: string;
  /** The clock the brief was built at, when only the brief is passed (the drawers date rows by it). */
  cutoff?: Date;
  /** False on the role's own page: no Role column, no role line on a phone row. */
  showRole?: boolean;
  /** The person this page is about (a user id): their name is plain text in every row, never a link to the page they are on. */
  self?: string;
  /** Fold one application's scorecard rows into one row that opens to each interview (the role's own page). */
  groupScorecards?: boolean;
  /** A line under the list that opens the parked: 30+ days in their stage, nothing booked (the role's own page). */
  showParked?: boolean;
}

/** What one row opens, and the pages its drawer leads to; on the role's own page (`showRole` false) no "Open the role". */
function openRow(row: NeedsAMoveRow, evidence: BriefEvidence, openEvidence: ReturnType<typeof useEvidence>['openEvidence'], showRole: boolean) {
  const page = candidatePath(row.candidateId);
  openEvidence(needsAMoveRowRequest({
    row,
    context: evidence.context(),
    ownerName: row.owner ? evidence.userName(row.owner.id) : null,
    nameOf: evidence.userName,
    candidateById: evidence.candidateById,
    onOpenRole: showRole ? () => evidence.open(rolePath(row.reqId)) : undefined,
    actions: page ? [{ label: 'Open the candidate', onSelect: () => evidence.open(page) }] : [],
  }));
}

/** The row's owners with a name, the first OWNERS_SHOWN of them, and how many more owe a move. */
function ownersOf(row: { owners: NeedsAMoveOwner[] }, userName: (id: string) => string | null): { shown: Array<{ owner: NeedsAMoveOwner; name: string }>; more: number } {
  const named = row.owners.flatMap(owner => {
    const name = userName(owner.id);
    return name ? [{ owner, name }] : [];
  });
  const shown = named.slice(0, OWNERS_SHOWN);
  return { shown, more: row.owners.length - shown.length };
}

export function NeedsAMovePanel({ brief: input, title = 'Needs a move', from, cutoff: cutoffProp, showRole = true, self, groupScorecards = false, showParked = false }: NeedsAMovePanelProps) {
  const { brief, cutoff, scorecardsReady } = readBriefInput(input);
  const [fallbackNow] = useState(() => new Date());
  const now = cutoff ?? cutoffProp ?? fallbackNow;
  const evidence = useBriefEvidence(now, from);
  const { openEvidence } = useEvidence();
  const phone = useIsMobile();
  const linesOn = useReportingLinesOn();
  const { lookup, userName } = evidence;
  const rows = useMemo(() => (brief ? needsAMoveRows(brief, reqId => lookup.reqById.get(reqId)?.req_title) : []), [brief, lookup]);
  const notes = useMemo(() => applicationNotes(rows.flatMap(row => (row.item ? [noteInputOf(row.item)] : []))), [rows]);
  // What the list shows: the rows, or with groupScorecards each application's scorecard rows folded into one.
  const display = useMemo<NeedsAMoveDisplayRow[]>(() => (groupScorecards ? groupScorecardsByApplication(rows) : rows.map(row => ({ kind: 'row' as const, row }))), [rows, groupScorecards]);

  const [sort, setSort] = useState<{ column: string | null; direction: SortDirection }>({ column: null, direction: 'desc' });
  const [page, setPage] = useState(0);
  const [shown, setShown] = useState(ENTITY_PHONE_FIRST_ROWS);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const sorted = useMemo(() => {
    if (!sort.column) return display;
    const value = (item: NeedsAMoveDisplayRow): number | string | null => {
      const row = facts(item);
      switch (sort.column) {
        case 'reason': return (GROUP_RANK.get(row.group) ?? 0) * 1e6 + row.order;
        case 'role': return row.roleTitle.toLowerCase();
        case 'stage': return row.stageLabel.toLowerCase();
        case 'waiting': return row.days;
        case 'owner': return ownersOf(row, userName).shown[0]?.name.toLowerCase() || null;
        default: return row.order;
      }
    };
    const direction = sort.direction === 'asc' ? 1 : -1;
    const orderOf = (item: NeedsAMoveDisplayRow) => facts(item).order;
    return [...display].sort((a, b) => {
      const first = value(a);
      const second = value(b);
      if (first === null || second === null) return first === second ? orderOf(a) - orderOf(b) : first === null ? 1 : -1;
      const order = typeof first === 'number' && typeof second === 'number' ? first - second : String(first).localeCompare(String(second));
      return order * direction || orderOf(a) - orderOf(b);
    });
  }, [display, sort, userName]);

  // Rows that shrink under a later page (a filter, another person) land on the last page left.
  const pageIndex = Math.min(page, Math.max(1, Math.ceil(sorted.length / ENTITY_LIST_PAGE_SIZE)) - 1);
  const pageRows = phone ? sorted.slice(0, shown) : sorted.slice(pageIndex * ENTITY_LIST_PAGE_SIZE, (pageIndex + 1) * ENTITY_LIST_PAGE_SIZE);
  // An opened application's interviews follow its row; they take no place on the page.
  const tableRows = useMemo(() => pageRows.flatMap<TableRow>(item => [
    item,
    ...(item.kind === 'group' && expanded.has(item.key) ? item.children.map((row, step) => ({ kind: 'child' as const, row, parent: item, step })) : []),
  ]), [pageRows, expanded]);
  const toggle = (key: string) => setExpanded(previous => {
    const next = new Set(previous);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  // Names for the rows on screen only: one request per page of rows.
  const nameKey = [...new Set(pageRows.map(item => facts(item).candidateId))].join('\u0001');
  const nameIds = useMemo(() => (nameKey ? nameKey.split('\u0001') : []), [nameKey]);
  const openAll = () => {
    if (!brief) return;
    openEvidence(needsAMoveRequest({ title, rows, context: evidence.context(), candidateById: evidence.candidateById(), nameOf: evidence.userName }));
  };
  // A folded row opens every card owed on its interviews, its title counting cards as the row does.
  const openGroup = (group: NeedsAMoveScorecardGroup) => {
    const page = candidatePath(group.candidateId);
    openEvidence(needsAMoveRequest({
      title: 'Scorecards owed',
      titleCount: group.cards.length,
      rows: group.children,
      context: evidence.context(),
      candidateById: evidence.candidateById(),
      nameOf: evidence.userName,
      description: `${groupReason(group)} on ${group.children.length.toLocaleString()} interviews.`,
      actions: page ? [{ label: 'Open the candidate', onSelect: () => evidence.open(page) }] : [],
    }));
  };
  const openTableRow = (item: TableRow) => {
    if (item.kind === 'group') openGroup(item);
    else openRow(item.row, evidence, openEvidence, showRole);
  };
  // Parked at Offer with nothing sent is left out here: the role page's outcome callout names each of them.
  const parked = useMemo(() => (showParked && brief ? brief.parked.filter(item => !item.offerNotSent) : []), [showParked, brief]);
  const openParked = () => openEvidence(parkedRequest({ items: parked, context: evidence.context() }));
  const parkedWords = `${parked.length.toLocaleString()} parked 30+ days, nothing booked`;
  const note = briefTimingNote(brief);
  const empty = note ?? (scorecardsReady ? 'Nothing is waiting on a move right now.' : 'Nothing is waiting on a move; owed scorecards are still being checked.');
  const countLabel = `${title}: ${rows.length.toLocaleString()}. See every row`;
  const canOpenAll = !!brief && rows.length > 0;

  if (phone) {
    return (
      <CandidateNamesScope candidateIds={nameIds}>
        <PhoneList title={title} count={brief ? rows.length : null} countLabel={countLabel} onCount={canOpenAll ? openAll : undefined}
          help={NEEDS_A_MOVE_HELP}
          footer={(
            <>
              {parked.length > 0 && (
                <button type="button" onClick={openParked} className="flex min-h-[44px] w-full items-center justify-between gap-3 border-t border-border px-4 text-left text-sm text-foreground hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50">
                  <span>{parkedWords}{/* caption-ok: figure and scope, the parked count */}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              )}
              <ShowMore shown={shown} total={display.length} step={ENTITY_PHONE_STEP} onMore={() => setShown(value => value + ENTITY_PHONE_STEP)} />
            </>
          )}>
          {!brief ? <PhoneRowSkeleton /> : rows.length === 0 ? <PhoneListNote>{empty}</PhoneListNote>
            : pageRows.map(item => (item.kind === 'group'
              ? <ScorecardGroupPhoneRow key={item.key} group={item} owners={ownersOf(item, userName)} onOpen={() => openGroup(item)} />
              : (
                <NeedsAMovePhoneRow key={item.row.key} row={item.row} showRole={showRole} note={item.row.item ? applicationNoteText(notes.get(item.row.candidateId)) : null}
                  owners={ownersOf(item.row, userName)} onOpen={() => openRow(item.row, evidence, openEvidence, showRole)} />
              )))}
        </PhoneList>
      </CandidateNamesScope>
    );
  }

  const ownerCell = (item: { owners: NeedsAMoveOwner[] }) => {
    const { shown: names, more } = ownersOf(item, userName);
    if (names.length === 0) return <span className="text-muted-foreground">{NA}</span>;
    return (
      <span className="inline-flex max-w-full flex-wrap items-center gap-x-1">
        {names.map(({ owner, name }, index) => (
          <span key={owner.id} className="inline-flex max-w-full items-center">
            {owner.id === self ? <span className="text-foreground" {...personLineProps(owner.id, linesOn)}>{name}</span> : <EntityLink kind={owner.kind} id={owner.id} from={from}>{name}</EntityLink>}
            {index < names.length - 1 && <span className="text-muted-foreground" aria-hidden="true">,</span>}
          </span>
        ))}
        {more > 0 && <span className="tabular-nums text-muted-foreground">+{more.toLocaleString()}</span>}
      </span>
    );
  };
  const waitCell = (words: { main: string; detail: string | null }) => (
    <>
      <span className="block whitespace-nowrap tabular-nums text-foreground">{words.main}</span>
      {words.detail && <span className="block text-xs tabular-nums text-muted-foreground"><WaitDetail detail={words.detail} /></span>}
    </>
  );

  const columns: DataTableColumn<TableRow>[] = [
    {
      key: 'reason', header: 'Reason', sortable: true, width: showRole ? '13%' : groupScorecards ? '20%' : '14%',
      render: item => {
        if (item.kind === 'child') return <div className="pl-6"><Reason row={item.row} /></div>;
        if (item.kind === 'row') return <Reason row={item.row} />;
        const open = expanded.has(item.key);
        const Icon = open ? ChevronDown : ChevronRight;
        return (
          <span className="flex items-start gap-1">
            <IconButton
              aria-label="Show each interview"
              aria-expanded={open}
              onClick={event => { event.stopPropagation(); toggle(item.key); }}
              className="-my-2 -ml-3 shrink-0"
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </IconButton>
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">{groupReason(item)}</span>
              <span className="block text-xs text-muted-foreground">{interviewWords(item)}{/* caption-ok: scope, which interviews */}</span>
            </span>
          </span>
        );
      },
    },
    {
      key: 'candidate', header: 'Candidate', width: showRole ? '19%' : '23%',
      render: item => {
        // An opened interview is the same application as the row above it.
        if (item.kind === 'child') return null;
        const row = facts(item);
        const note = item.kind === 'row' && item.row.item ? notes.get(row.candidateId) : undefined;
        return (
          <>
            <EntityLink kind="candidate" id={row.candidateId} from={from}><CandidateLabel candidateId={row.candidateId} link={false} /></EntityLink>
            <AlsoOn note={note} from={from} />
          </>
        );
      },
    },
    ...(showRole ? [{
      key: 'role', header: 'Role', sortable: true, width: '21%',
      render: (item: TableRow) => {
        if (item.kind === 'child') return null;
        const row = facts(item);
        return (
          <>
            <EntityLink kind="role" id={row.reqId} from={from}>{row.roleTitle}</EntityLink>
            <ReqNumber note={item.kind === 'row' && item.row.item ? notes.get(row.candidateId) : undefined} />
          </>
        );
      },
    }] : []),
    { key: 'stage', header: 'Stage', sortable: true, width: showRole ? '13%' : '14%', cellClass: 'whitespace-nowrap', render: item => (item.kind === 'child' ? item.row : facts(item)).stageLabel },
    {
      key: 'waiting', header: 'Waiting', sortable: true, width: showRole ? '17%' : '20%',
      render: item => waitCell(item.kind === 'group' ? groupWait(item) : waitWords(item.row)),
    },
    {
      key: 'owner', header: 'Whose move', sortable: true, width: showRole ? '17%' : groupScorecards ? '23%' : '24%',
      render: item => ownerCell(item.kind === 'child' ? item.row : facts(item)),
    },
  ];
  const rowLabel = (item: TableRow) => {
    if (item.kind === 'group') {
      return `${groupReason(item)} on ${item.children.length.toLocaleString()} interviews: ${showRole ? `${item.roleTitle}, ` : ''}${item.stageLabel}. Open every card`;
    }
    const { row } = item;
    return item.kind === 'child'
      ? `${needsAMoveReason(row)}: ${row.interviewName ?? row.stageLabel}, ${waitWords(row).main}`
      : `${needsAMoveReason(row)}: ${showRole ? `${row.roleTitle}, ` : ''}${row.stageLabel}`;
  };
  const pager = display.length > ENTITY_LIST_PAGE_SIZE
    ? { page: pageIndex, pageSize: ENTITY_LIST_PAGE_SIZE, totalItems: display.length, onPageChange: setPage }
    : undefined;
  // Folded to fewer rows than the header's moves, one page still says how many rows it shows, in the pager's words.
  const rowCount = groupScorecards && !pager && display.length < rows.length
    ? `1–${display.length.toLocaleString()} of ${display.length.toLocaleString()} rows`
    : null;

  return (
    <section className="glass-panel space-y-4 p-4" aria-label={title}>
      <SectionHeaderV2
        title={title}
        help={NEEDS_A_MOVE_HELP}
        badge={canOpenAll ? <CountButton count={rows.length} label={countLabel} onClick={openAll} /> : undefined}
      />
      {!brief ? <TableSkeletonV2 rows={4} /> : rows.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <CandidateNamesScope candidateIds={nameIds}>
          <div>
            <DataTableV2
              columns={columns}
              data={tableRows}
              keyExtractor={item => (item.kind === 'row' ? item.row.key : item.kind === 'group' ? item.key : `child:${item.row.key}`)}
              sortColumn={sort.column ?? undefined}
              sortDirection={sort.direction}
              onSort={(column, direction) => { setSort({ column, direction }); setPage(0); }}
              onRowClick={openTableRow}
              // An application's interviews fold out of its row, top to bottom.
              unfoldRow={item => (item.kind === 'child' ? { step: item.step } : null)}
              rowLabel={rowLabel}
              // Folded, the pager counts the rows shown (an application's interviews are one); unfolded a row is a move.
              pagination={groupScorecards ? undefined : pager}
              caption={title}
            />
            {groupScorecards && pager && <TablePagination pagination={pager} itemLabel="rows" />}
            {rowCount && (
              <div className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
                <span className="tabular-nums">{rowCount}{/* caption-ok: figure, the rows shown beside the header's count of moves */}</span>
              </div>
            )}
          </div>
        </CandidateNamesScope>
      )}
      {parked.length > 0 && (
        <button type="button" onClick={openParked} className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-md px-3 text-left text-sm text-foreground hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
          <span>{parkedWords}{/* caption-ok: figure and scope, the parked count */}</span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

/**
 * Why a row is listed: the two reasons to act first (an offer not sent, stuck
 * after a yes) in their warning badge; the rest as plain text, readable in
 * both themes.
 */
function Reason({ row }: { row: NeedsAMoveRow }) {
  const { tone } = NEEDS_A_MOVE_GROUPS[row.group];
  if (tone === 'neutral') return <span className="text-sm font-medium text-foreground">{needsAMoveReason(row)}</span>;
  return <Badge tone={tone}>{needsAMoveReason(row)}</Badge>;
}

/** The wait's detail, broken only between its parts, so "since Oct 6" never splits. */
function WaitDetail({ detail }: { detail: string }) {
  const parts = detail.split(' · ');
  return (
    <>
      {parts.map((part, index) => (
        <React.Fragment key={index}>
          {index > 0 && ' · '}
          <span className="whitespace-nowrap">{part}{/* caption-ok: the date beside the day count, and what the wait is held against */}</span>
        </React.Fragment>
      ))}
    </>
  );
}

/** Whose move, the names joined by commas; inside the reporting-line layer each name is its own marked span. */
function ownerNames(owners: ReturnType<typeof ownersOf>, linesOn: boolean): React.ReactNode {
  if (!owners.shown.length) return null;
  if (!linesOn) return owners.shown.map(owner => owner.name).join(', ');
  return owners.shown.map(({ owner, name }, index) => (
    <React.Fragment key={owner.id}>{index > 0 && ', '}<span {...personLineProps(owner.id, linesOn)}>{name}</span></React.Fragment>
  ));
}

/**
 * One row on a phone: who, which role, why, the stage and how long, then
 * whose move; the whole row opens it, so nothing inside it links.
 */
function NeedsAMovePhoneRow({ row, showRole, note, owners, onOpen }: {
  row: NeedsAMoveRow;
  showRole: boolean;
  note: string | null;
  owners: ReturnType<typeof ownersOf>;
  onOpen: () => void;
}) {
  const { label, pending } = useCandidateLabel(row.candidateId);
  const words = waitWords(row);
  const linesOn = useReportingLinesOn();
  const waitingOn = ownerNames(owners, linesOn);
  return (
    <li>
      <button type="button" onClick={onOpen} className={PHONE_ROW}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">
            {pending ? <span className="inline-block h-3.5 w-28 max-w-full rounded bg-muted/70 align-middle motion-safe:animate-pulse" aria-label="Loading name" /> : label}
          </span>
          {showRole && <span className="block truncate text-xs text-muted-foreground">{row.roleTitle}</span>}
          {note && <span className="block truncate text-xs text-muted-foreground">{note}</span>}
          <span className="mt-1 flex min-w-0 items-center gap-2 text-xs">
            {NEEDS_A_MOVE_GROUPS[row.group].tone === 'neutral'
              ? <span className="shrink-0 whitespace-nowrap text-xs font-medium text-foreground">{needsAMoveReason(row)}</span>
              : <Badge tone={NEEDS_A_MOVE_GROUPS[row.group].tone} className="shrink-0">{needsAMoveReason(row)}</Badge>}
            <span className="shrink-0 whitespace-nowrap text-foreground">{row.stageLabel}</span>
            <span className="min-w-0 truncate tabular-nums text-foreground">{words.main}</span>
          </span>
          {words.detail && <span className="mt-0.5 block truncate text-xs tabular-nums text-muted-foreground">{words.detail}{/* caption-ok: the date beside the day count, and what the wait is held against */}</span>}
          {/* The names cut off before the count of the rest does. */}
          {waitingOn && (
            <span className="flex min-w-0 gap-1 text-xs text-muted-foreground">
              <span className="min-w-0 truncate">waiting on {waitingOn}{/* caption-ok: whose move it is */}</span>
              {owners.more > 0 && <span className="shrink-0 tabular-nums">+{owners.more.toLocaleString()}</span>}
            </span>
          )}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>
  );
}

/**
 * One application's owed scorecards on a phone, folded: who, how many cards,
 * the latest interview's stage and the longest wait, then since when and
 * whose move. The row opens every card.
 */
function ScorecardGroupPhoneRow({ group, owners, onOpen }: { group: NeedsAMoveScorecardGroup; owners: ReturnType<typeof ownersOf>; onOpen: () => void }) {
  const { label, pending } = useCandidateLabel(group.candidateId);
  const { main } = groupWait(group);
  const linesOn = useReportingLinesOn();
  const sinceDate = group.since ? `since ${format(group.since, 'MMM d')}` : null;
  const waitingOn = ownerNames(owners, linesOn);
  const since = sinceDate || waitingOn ? <>{sinceDate}{sinceDate && waitingOn && ' · '}{waitingOn && <>waiting on {waitingOn}</>}</> : null;
  return (
    <li>
      <button type="button" onClick={onOpen} className={PHONE_ROW}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">
            {pending ? <span className="inline-block h-3.5 w-28 max-w-full rounded bg-muted/70 align-middle motion-safe:animate-pulse" aria-label="Loading name" /> : label}
          </span>
          <span className="mt-1 block truncate text-xs tabular-nums text-foreground">
            <span className="font-medium">Scorecards owed ×{group.cards.length.toLocaleString()}</span> · {group.stageLabel} · {main}
          </span>
          {since && (
            <span className="mt-0.5 flex min-w-0 gap-1 text-xs text-muted-foreground">
              <span className="min-w-0 truncate tabular-nums">{since}{/* caption-ok: the date beside the day count, and whose move it is */}</span>
              {owners.more > 0 && <span className="shrink-0 tabular-nums">+{owners.more.toLocaleString()}</span>}
            </span>
          )}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>
  );
}

export default NeedsAMovePanel;
