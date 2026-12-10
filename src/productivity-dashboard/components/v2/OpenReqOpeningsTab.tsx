/**
 * OpenReqOpeningsTab — the role detail's "Openings & postings" section, shared
 * by the Open req status drawer and the role page.
 *
 *   Openings  one row per seat (Ashby's openings list): the seat's own number
 *             (the ATS opening id, e.g. JR900004), its state in the words the
 *             role outcome uses (Open / Filled / Closed), opened and closed
 *             dates, days open, who filled it (the candidate's page), the
 *             planned start from the accepted offer, and the close reason.
 *             Above it one figure line; the filled figure opens the
 *             applications behind it. Accepted offers no seat names get one
 *             line that opens them.
 *   Postings  the careers page and internal board from the ATS job posts
 *             (live since / not live; unknown only when the sync never
 *             checked the role), and LinkedIn and Indeed as Leader View infers
 *             them: applicants from that board in the last 30 days, each
 *             count opening those applicants.
 *
 * Openings are requisition records, so the seat table has no rows behind it;
 * the candidate on a seat is a link. How each column counts is behind the ?s.
 */
import React, { useMemo, useState } from 'react';
import type { Candidate } from '../../types/entities';
import type { OpenReqRow, OpeningEvidence } from '../../services/openReqStatusService';
import type { ReqPipelineEvidence } from '../../services/openReqPipelineEvidence';
import { evidenceRowOf, evidenceRowsForIds, evidenceSection, type EvidenceLookup } from '../../services/evidenceRows';
import { POSTING_TRAFFIC_DAYS, type PostingBoardApplicants } from '../../services/leaderViewService';
import { startDayOf } from '../../services/startDay';
import { calendarDaysOrNull } from '../../../shared/calendarDays';
import { HelpPopoverButton } from '../common/controls';
import { ROLE_PANEL_HELP } from '../../help/pageHelp';
import { PanelTitle } from './HeadingsV2';
import { DataTableV2, type DataTableColumn } from './table/DataTableV2';
import type { SortDirection } from './table/SortableHeaderV2';
import { CandidateLabel, CandidateNamesScope } from './common/CandidateLabel';
import { useEvidence } from './evidence';
import { formatDate, NA } from './format';

/** A seat's state, in the role outcome's words. */
export type SeatState = 'Open' | 'Filled' | 'Closed' | 'Unknown';
const SEAT_STATE: Record<OpeningEvidence['state'], SeatState> = { open: 'Open', assigned: 'Filled', closed: 'Closed', unknown: 'Unknown' };
const STATE_ORDER: Record<SeatState, number> = { Open: 0, Filled: 1, Closed: 2, Unknown: 3 };

export interface SeatRow {
  key: string;
  /** The seat's own number (the ATS opening id); null when the ATS gave none (the table shows –, never the internal record id). */
  number: string | null;
  state: SeatState;
  openedAt: Date | null;
  closedAt: Date | null;
  /** Calendar days from opened to closed, or to the assessment date while open; null when either end is unknown. */
  days: number | null;
  /** The application on the seat (`gh-app-<id>`), when the ATS tied one. */
  candidateId: string | null;
  /** The planned start day from the accepted offer on that application. */
  plannedStart: Date | null;
  reason: string | null;
}

/** One row per seat, from the opening records Open req status settles. */
export function seatRows(openings: readonly OpeningEvidence[], cutoff: Date, plannedStartOf: (candidateId: string) => Date | null): SeatRow[] {
  return openings.map(opening => {
    const state = SEAT_STATE[opening.state];
    const candidateId = opening.applicationId ? `gh-app-${opening.applicationId}` : null;
    const closedAt = opening.closedAt ?? null;
    const end = closedAt ?? (state === 'Open' ? cutoff : null);
    return {
      key: opening.id,
      number: opening.openingId ?? null,
      state,
      openedAt: opening.openedAt,
      closedAt,
      days: calendarDaysOrNull(end, opening.openedAt),
      candidateId,
      plannedStart: candidateId ? plannedStartOf(candidateId) : null,
      reason: opening.reason,
    };
  });
}

const time = (date: Date | null) => (date ? date.getTime() : null);
/** Known values in the asked order, unknown ones last either way. */
function compareKnown<V extends number | string>(first: V | null, second: V | null, direction: SortDirection): number {
  if (first === null || second === null) return first === null && second === null ? 0 : first === null ? 1 : -1;
  const order = first < second ? -1 : first > second ? 1 : 0;
  return direction === 'asc' ? order : -order;
}

const SEAT_SORT: Record<string, (row: SeatRow) => number | string | null> = {
  number: row => row.number,
  state: row => STATE_ORDER[row.state],
  opened: row => time(row.openedAt),
  closed: row => time(row.closedAt),
  days: row => row.days,
  start: row => time(row.plannedStart),
  reason: row => row.reason,
};

const plural = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`;
/** The empty mark, in the quiet colour the role's other tables give it. */
const none = <span className="text-muted-foreground">{NA}</span>;
/** A date, or the quiet empty mark. */
const dateOrNone = (date: Date | null) => (date ? formatDate(date) : none);
/** A figure that opens its rows: the family's inline link look, 44px tall on touch. */
/** Why a seat count opens no rows: the seats are requisition records, listed in the table itself. */
const SEAT_COUNTS_NO_ROWS = 'Openings are requisition records, not people: the table below lists each one, and Filled by opens the candidate on a seat.';
/** Why 0 filled opens nothing: no opening names an application yet. */
const NONE_FILLED = 'No opening on this role names an application yet, so there is no one to list.';
/** Why an imported role's counts open nothing: the file gave a number, not opening records. */
const IMPORTED_COUNTS_NO_ROWS = 'The imported jobs file gives a count of openings, not opening records, so there are no rows to list.';
/** Why a board with no applicants opens nothing. */
const noBoardApplicants = (board: string) => `No application on this role names ${board} as its source in the last ${POSTING_TRAFFIC_DAYS} days, so there are no rows to list.`;
const FIGURE_BUTTON = 'inline-flex min-h-11 items-center rounded-sm text-left text-sm font-medium text-foreground underline decoration-border underline-offset-4 outline-none hover:text-primary hover:decoration-primary focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0';
/** One posting fact: a label over its value, as the role's other fact boxes. */
const FACT = 'min-w-0 rounded-md bg-muted/30 p-3';

interface OpeningsTabProps {
  selected: OpenReqRow;
  /** Every application on the role (not only the active ones), for who filled a seat and the board counts. */
  roleCandidates: readonly Candidate[];
  /** The applicants each board sent this role in the last POSTING_TRAFFIC_DAYS days. */
  boards: PostingBoardApplicants;
  evidence?: ReqPipelineEvidence;
  lookup: EvidenceLookup;
  cutoff: Date;
}

export function OpenReqOpeningsTab({ selected, roleCandidates, boards, evidence, lookup, cutoff }: OpeningsTabProps) {
  const { openEvidence } = useEvidence();
  const { req } = selected;
  const title = (req.req_title ?? '').trim() || 'This role';
  const byId = useMemo(() => new Map(roleCandidates.map(candidate => [candidate.candidate_id, candidate])), [roleCandidates]);
  // The planned start the accepted-offer evidence carries (the offer's own
  // record first, then the application's), read as a calendar day.
  const plannedStarts = useMemo(() => new Map((evidence?.accepted ?? []).map(journey => [journey.candidate.candidate_id, startDayOf(journey.plannedStart)])), [evidence]);
  const plannedStartOf = (candidateId: string) => plannedStarts.has(candidateId)
    ? plannedStarts.get(candidateId) ?? null
    : (byId.get(candidateId)?.offer_accepted_at ? startDayOf(byId.get(candidateId)?.planned_start_at) : null);

  const seats = seatRows(selected.openings, cutoff, plannedStartOf);
  const [sortColumn, setSortColumn] = useState('state');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const sorted = [...seats].sort((first, second) => compareKnown(SEAT_SORT[sortColumn](first), SEAT_SORT[sortColumn](second), sortDirection)
    || compareKnown(time(first.openedAt), time(second.openedAt), 'asc')
    || first.key.localeCompare(second.key));
  const count = (state: SeatState) => seats.filter(seat => seat.state === state).length;
  const filledIds = seats.flatMap(seat => (seat.state === 'Filled' && seat.candidateId ? [seat.candidateId] : []));
  // Accepted offers on no seat: one line that opens them.
  const seated = new Set(filledIds);
  const unseated = (evidence?.accepted ?? []).filter(journey => !seated.has(journey.candidate.candidate_id));

  const openFilled = () => {
    const found = filledIds.filter(id => byId.has(id));
    const missing = filledIds.length - found.length;
    openEvidence({
      title: `${title} · Filled openings`,
      subtitle: 'Openings & postings',
      description: `${plural(filledIds.length, 'opening', 'openings')} the ATS tied to an application.`,
      sections: [evidenceSection('filled', 'Filled openings', evidenceRowsForIds(found, byId, lookup, candidate => candidate.hired_at ?? null), 'Marked hired', 'hire')],
      note: missing ? `${plural(missing, 'filled opening names an application', 'filled openings name applications')} not in the loaded data.` : undefined,
    });
  };
  const openUnseated = () => openEvidence({
    title: `${title} · Accepted offers on no opening`,
    subtitle: 'Openings & postings',
    description: 'Accepted offers on this role that no opening record names.',
    sections: [evidenceSection('accepted', 'Accepted offers', unseated.map(journey => evidenceRowOf(journey.candidate, lookup, { at: startDayOf(journey.plannedStart) })), 'Planned start', 'hire')],
  });
  const openBoard = (board: 'LinkedIn' | 'Indeed', applicants: Candidate[]) => openEvidence({
    title: `${board} applicants · ${title}`,
    subtitle: 'Openings & postings',
    description: `Applications whose recorded source names ${board}, applied in the ${POSTING_TRAFFIC_DAYS} days to ${formatDate(cutoff)}.`,
    sections: [evidenceSection(board.toLowerCase(), `${board} applicants`, applicants.map(candidate => evidenceRowOf(candidate, lookup, { at: candidate.applied_at ?? null })), 'Applied', 'source')],
    note: 'Applications, not unique people. The board is inferred from the recorded source.',
  });

  const columns: DataTableColumn<SeatRow>[] = [
    { key: 'number', header: 'Opening', sortable: true, width: '12%', cellClass: 'text-sm font-medium text-foreground [overflow-wrap:anywhere]', render: row => row.number ?? none },
    { key: 'state', header: 'State', sortable: true, width: '9%', render: row => <span className={row.state === 'Open' ? 'text-foreground' : row.state === 'Filled' ? 'text-success' : 'text-muted-foreground'}>{row.state}</span> },
    { key: 'opened', header: 'Opened', sortable: true, width: '11%', cellClass: 'tabular-nums', render: row => dateOrNone(row.openedAt) },
    { key: 'closed', header: 'Closed', sortable: true, width: '11%', cellClass: 'tabular-nums', render: row => dateOrNone(row.closedAt) },
    { key: 'days', header: 'Days open', sortable: true, align: 'right', width: '8%', cellClass: 'tabular-nums', render: row => (row.days === null ? none : row.days.toLocaleString()) },
    { key: 'filledBy', header: 'Filled by', width: '22%', cellClass: 'pl-6 break-words', headerClass: 'pl-6', render: row => (row.candidateId ? <CandidateLabel candidateId={row.candidateId} atsCandidateId={byId.get(row.candidateId)?.ats_candidate_id ?? null} /> : none) },
    { key: 'start', header: 'Planned start', sortable: true, width: '12%', cellClass: 'tabular-nums', render: row => dateOrNone(row.plannedStart) },
    { key: 'reason', header: 'Close reason', sortable: true, cellClass: 'text-muted-foreground [overflow-wrap:anywhere]', render: row => row.reason ?? none },
  ];

  // Imported roles have no opening records: the count the file gave, and why there are no rows.
  const noRecords = selected.openings.length === 0;
  const reported = req.openings_count ?? null;
  const figures = noRecords
    ? <span title={IMPORTED_COUNTS_NO_ROWS} data-no-evidence={IMPORTED_COUNTS_NO_ROWS}>{reported === null ? 'Openings reported: Unknown' : plural(reported, 'opening reported', 'openings reported')}{selected.remaining !== null && <> · {selected.remaining.toLocaleString()} to fill</>}</span>
    : <>
      {/* Seat counts are opening records, not people: the table below is their rows. Only Filled opens candidates. */}
      <span title={SEAT_COUNTS_NO_ROWS} data-no-evidence={SEAT_COUNTS_NO_ROWS}>{plural(seats.length, 'opening', 'openings')} · {count('Open').toLocaleString()} open</span> · {filledIds.length
        ? <button type="button" className={FIGURE_BUTTON} onClick={openFilled} aria-label={`${filledIds.length} filled. View the applications`}>{filledIds.length.toLocaleString()} filled</button>
        : <span title={NONE_FILLED} data-no-evidence={NONE_FILLED}>0 filled</span>}
      {count('Closed') > 0 && <> · <span title={SEAT_COUNTS_NO_ROWS} data-no-evidence={SEAT_COUNTS_NO_ROWS}>{count('Closed').toLocaleString()} closed</span></>}
      {count('Unknown') > 0 && <> · <span title={SEAT_COUNTS_NO_ROWS} data-no-evidence={SEAT_COUNTS_NO_ROWS}>{count('Unknown').toLocaleString()} unknown</span></>}
    </>;

  const postDate = (posted: Date | null | undefined) => (posted instanceof Date && Number.isFinite(posted.getTime()) ? posted : null);
  const postState = (posted: Date | null | undefined) => {
    if (!req.posting_checked_at) return 'Unknown';
    const date = postDate(posted);
    // The date keeps together, so a narrow box breaks the line before it.
    return date ? <>Live since <span className="whitespace-nowrap">{formatDate(date)}</span></> : 'Not live';
  };
  const boardFact = (board: 'LinkedIn' | 'Indeed', applicants: Candidate[]) => (
    <div className={FACT}>
      <dt className="text-xs text-muted-foreground">{board}</dt>
      <dd className="mt-1 text-sm">{applicants.length
        ? <button type="button" className={FIGURE_BUTTON} onClick={() => openBoard(board, applicants)} aria-label={`${board}: ${plural(applicants.length, 'applicant', 'applicants')} in ${POSTING_TRAFFIC_DAYS} days. View them`}>{plural(applicants.length, 'applicant', 'applicants')} in {POSTING_TRAFFIC_DAYS} days</button>
        : <span className="text-foreground" title={noBoardApplicants(board)} data-no-evidence={noBoardApplicants(board)}>None in {POSTING_TRAFFIC_DAYS} days</span>}</dd>
    </div>
  );

  return <>
    <section className="space-y-3" aria-label="Openings">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <PanelTitle>Openings</PanelTitle>
        <HelpPopoverButton help={ROLE_PANEL_HELP.openings} label="How openings are counted" />
      </div>
      <p className="text-sm tabular-nums text-foreground">{figures}</p>
      {noRecords
        ? <p className="text-sm text-muted-foreground">No opening records for this role.</p>/* caption-ok: empty state, one line */
        : <div>{/* Its own box, so the table can pull the gap below it up (a direct child of the section would have its bottom margin reset). */}<CandidateNamesScope candidateIds={filledIds}>
          <DataTableV2
            columns={columns}
            data={sorted}
            keyExtractor={row => row.key}
            sortColumn={sortColumn}
            sortDirection={sortDirection}
            onSort={(column, direction) => { setSortColumn(column); setSortDirection(direction); }}
            noEvidence={SEAT_COUNTS_NO_ROWS}
            caption="Openings on this role"
            density="compact"
            minWidth="600px"
            // A phone's seat cards carry their own padding below the last card and its More: the next section's gap is enough,
            // so the cards give back that padding (all of it when nothing follows them in this section).
            className={unseated.length ? '-mb-3 md:mb-0' : '-mb-9 md:mb-0'}
            mobileCards={{ titleKey: 'number', badgeKey: 'state', primaryKeys: ['opened', 'days', 'filledBy', 'start'], mobilePageSize: 0, ...(seats.length < 2 ? { sortControl: 'none' as const } : {}) }}
          />
        </CandidateNamesScope></div>}
      {unseated.length > 0 && <button type="button" className={FIGURE_BUTTON} onClick={openUnseated}>{plural(unseated.length, 'accepted offer on no opening', 'accepted offers on no opening')} →</button>}
    </section>
    <section className="space-y-3" aria-label="Postings">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <PanelTitle>Postings</PanelTitle>
        <HelpPopoverButton help={ROLE_PANEL_HELP.postings} label="How postings are read" />
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <div className={FACT}><dt className="text-xs text-muted-foreground">Careers page</dt><dd className="mt-1 text-sm text-foreground">{postState(req.posted_external_at)}</dd></div>
        <div className={FACT}><dt className="text-xs text-muted-foreground">Internal board</dt><dd className="mt-1 text-sm text-foreground">{postState(req.posted_internal_at)}</dd></div>
        {boardFact('LinkedIn', boards.linkedin)}
        {boardFact('Indeed', boards.indeed)}
      </dl>
    </section>
  </>;
}
