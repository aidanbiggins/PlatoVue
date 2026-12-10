/**
 * The week as a table: one row per interview, sortable on every column. A
 * row opens the candidate's interviews that day. A row that needs a look
 * carries the same amber line as a block on the board, so the toolbar's
 * "Needs a look" counts can be found in the table; the Status sort puts
 * those rows first. A hosted sitting (a lunch, a walk-out) lists its people
 * and says "No scorecard expected" where an interview's scorecards would be.
 */
import React, { useMemo, useState } from 'react';
import { differenceInHours, format } from 'date-fns';
import { Button } from '../../common/controls';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { CandidateLabel, useCandidateNamesScope } from '../common/CandidateLabel';
import { GreenhouseReqLink } from '../../common/GreenhouseReqLink';
import { NA } from '../format';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useTablePagination } from '../../../hooks/useTablePagination';
import { candidateRowLabel } from '../../../services/atsLinks';
import {
  CALENDAR_STAGE_LABEL,
  HOSTED_SITTING_LABEL,
  hasFlags,
  interviewStatusLabel,
  isHeldStatus,
  visitFlags,
  type CalendarConfig,
  type CalendarInterview,
} from '../../../services/interviewCalendarService';
import { DEFAULT_INTERVIEWER_LOAD_CONFIG } from '../../../services/interviewerLoadConfig';
import { clock, flagLine, stageColor, visitVotes, voteSegments, zonedClock, zonedHour } from './calendarFormat';
import { interviewDay, interviewZone, useCalendarClock } from './calendarClock';
import { FlagLine } from './FlagLine';
import { useCalendarPersonLinks } from './calendarPersonLinks';
import { EntityLink, type EntityKind } from '../common/EntityLink';
import { personLineProps, useReportingLinesOn } from '../common/personLine';

const PAGE_SIZE = 25;

interface Props {
  interviews: CalendarInterview[];
  now: Date;
  onOpen: (iv: CalendarInterview) => void;
  /** The table's caption; the calendar's week is the default. */
  caption?: string;
  /** Which way the When column starts; soonest first by default. */
  defaultSortDirection?: SortDirection;
  /**
   * When an owed scorecard is overdue (chaseAfterHours), and the rest of the
   * calendar's config when the caller has it; the shared defaults fill in
   * what is not given, so a page that knows only the chase mark still works.
   */
  config?: Pick<CalendarConfig, 'chaseAfterHours'> & Partial<CalendarConfig>;
  /** Leave out the Role column (a page scoped to one role already names it). */
  hideRole?: boolean;
  /**
   * What the reader chose that picks these rows (week, filters, search). The
   * page goes back to 1 when it or the sort changes, not when a refresh brings
   * newer rows. Without it any new rows start on page 1.
   */
  pageKey?: readonly unknown[];
}

export function InterviewList({ interviews, now, onOpen, caption = 'Interviews this week', defaultSortDirection = 'asc', config, hideRole = false, pageKey }: Props) {
  const chaseAfterHours = config?.chaseAfterHours ?? DEFAULT_INTERVIEWER_LOAD_CONFIG.chaseAfterHours;
  // The flags a row carries are the calendar's own (visitFlags), so the
  // table's marks and the toolbar's "Needs a look" counts agree row for row.
  const flagConfig = useMemo<CalendarConfig>(() => ({
    kitActiveMinInterviews: config?.kitActiveMinInterviews ?? DEFAULT_INTERVIEWER_LOAD_CONFIG.kitActiveMinInterviews,
    kitWindowDays: config?.kitWindowDays ?? DEFAULT_INTERVIEWER_LOAD_CONFIG.kitWindowDays,
    staleScheduledHours: config?.staleScheduledHours ?? DEFAULT_INTERVIEWER_LOAD_CONFIG.staleScheduledHours,
    chaseAfterHours,
    countScorecardOnlyInterviews: config?.countScorecardOnlyInterviews ?? DEFAULT_INTERVIEWER_LOAD_CONFIG.countScorecardOnlyInterviews,
    timezone: config?.timezone,
  }), [config, chaseAfterHours]);
  const flagsOf = (iv: CalendarInterview, at: Date) => visitFlags({ interviews: [iv] }, at, flagConfig);
  const { mask } = useMask();
  const { names } = useCandidateNamesScope();
  const [sortColumn, setSortColumn] = useState('when');
  const [sortDirection, setSortDirection] = useState<SortDirection>(defaultSortDirection);
  const person = (name: string | null) => (name ? mask(name, 'name') : NA);
  // Each name opens its page (the row still opens the visit). A scheduler
  // opens a recruiter page only when they have one, as the visit drawer decides.
  const calendarLinks = useCalendarPersonLinks();
  const linesOn = useReportingLinesOn();
  const personLink = (kind: EntityKind, id: string | null, name: string | null) => (name
    ? <EntityLink kind={kind} id={id} from="Interview calendar">{mask(name, 'name')}</EntityLink>
    : NA);
  // The minute clock reorders rows only when the status is the sort, so the
  // page a reader is on survives the tick.
  const statusNow = sortColumn === 'status' ? now : null;
  const labelOf = (iv: CalendarInterview) => {
    const name = names.get(iv.candidateId) ?? null;
    return name ? mask(candidateRowLabel(name, iv.candidateId)) : candidateRowLabel(null, iv.candidateId);
  };
  // A sitting recorded only by its scorecard has a day and no clock.
  // On office time each row reads its office's clock and day, its zone named.
  const calendarClock = useCalendarClock();
  const timeOf = (iv: CalendarInterview) => {
    if (iv.status === 'recorded') return 'time not recorded';
    const zone = interviewZone(calendarClock, iv);
    return iv.endedAt ? `${clock(iv.startedAt, zone)}–${zonedClock(iv.endedAt, zone)}` : zonedClock(iv.startedAt, zone);
  };
  const dayOf = (iv: CalendarInterview) => format(interviewDay(calendarClock, iv), 'EEE MMM d');

  const sorted = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    const text = (iv: CalendarInterview): string => {
      switch (sortColumn) {
        case 'candidate': return labelOf(iv);
        case 'interview': return `${iv.kit ?? ''} ${CALENDAR_STAGE_LABEL[iv.stage]}`;
        case 'role': return iv.reqTitle ?? iv.reqId;
        // Sorted on what the cells show, so a masked column reads in order.
        case 'recruiter': return iv.recruiterName ? mask(iv.recruiterName, 'name') : '';
        case 'panel': return iv.interviewers.map(p => (p.name ? mask(p.name, 'name') : '')).join(', ');
        // "Needs a look" is the high value: a first click on Status sorts
        // descending (DataTableV2), so those rows come to the top; then the status word.
        case 'status': return statusNow ? `${hasFlags(flagsOf(iv, statusNow)) ? '1' : '0'} ${interviewStatusLabel(iv, statusNow)}` : '';
        default: return '';
      }
    };
    // On office time When sorts by the office day and clock the rows show, as the board and day view do.
    const whenOf = (iv: CalendarInterview) => (calendarClock.mode === 'office'
      ? interviewDay(calendarClock, iv).getTime() + zonedHour(iv.startedAt, interviewZone(calendarClock, iv)) * 3_600_000
      : iv.startedAt.getTime());
    return [...interviews].sort((a, b) => (sortColumn === 'when'
      ? dir * (whenOf(a) - whenOf(b))
      : dir * text(a).localeCompare(text(b))) || a.startedAt.getTime() - b.startedAt.getTime());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- labelOf reads names and mask
  }, [interviews, sortColumn, sortDirection, names, mask, statusNow, flagConfig, calendarClock]);
  const { pageRows, pagination } = useTablePagination(sorted, PAGE_SIZE, pageKey && [...pageKey, sortColumn, sortDirection, mask]);
  // On the week under way, sorted soonest first, the page with the first
  // interview still to come is a click away: the list opens on page one,
  // which late in the week is Monday's completed rows.
  const nextIndex = sortColumn === 'when' && sortDirection === 'asc' ? sorted.findIndex(iv => iv.startedAt >= now) : -1;
  const nextPage = nextIndex > 0 ? Math.floor(nextIndex / PAGE_SIZE) : -1;
  const jumpToNow = pagination && nextPage >= 0 && nextPage !== pagination.page ? () => pagination.onPageChange(nextPage) : null;

  const allColumns: DataTableColumn<CalendarInterview>[] = [
    {
      key: 'when', header: 'When', sortable: true, width: '12%',
      render: iv => (
        <div className="space-y-0.5">
          <p className="tabular-nums">{dayOf(iv)}</p>
          <p className="text-xs text-muted-foreground tabular-nums">{timeOf(iv)}</p>
        </div>
      ),
    },
    { key: 'candidate', header: 'Candidate', sortable: true, width: '16%', render: iv => <CandidateLabel candidateId={iv.candidateId} atsCandidateId={iv.atsCandidateId} /> },
    {
      key: 'interview', header: 'Interview', sortable: true, width: '16%',
      // The interview's name over its stage; with no name recorded, the stage once, not twice.
      render: iv => (
        <div className="space-y-0.5">
          {iv.kit && <p>{iv.kit}</p>}
          <p className={`flex items-center gap-1.5 ${iv.kit ? 'text-xs text-muted-foreground' : ''}`}>
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: stageColor(iv.stage) }} aria-hidden="true" />
            {CALENDAR_STAGE_LABEL[iv.stage]}
          </p>
        </div>
      ),
    },
    {
      key: 'role', header: 'Role & hiring manager', sortable: true, width: '20%',
      render: iv => (
        <div className="space-y-0.5">
          {/* The title opens the role page; the mark beside it opens the job in Greenhouse. */}
          <p className="flex min-w-0 items-center gap-1">
            <EntityLink kind="role" id={iv.reqId} from="Interview calendar"><span className="block min-w-0 truncate">{iv.reqTitle ?? iv.reqNumber ?? iv.reqId}</span></EntityLink>
            <GreenhouseReqLink reqId={iv.reqId} reqNumber={iv.reqNumber} label="" title={iv.reqTitle ?? iv.reqNumber ?? iv.reqId} className="shrink-0" />
          </p>
          <p className="text-xs text-muted-foreground">{personLink('hm', iv.hiringManagerId, iv.hiringManagerName)}</p>
        </div>
      ),
    },
    {
      key: 'recruiter', header: 'Recruiter', sortable: true, width: '11%',
      render: iv => (
        <div className="space-y-0.5">
          <p>{personLink('recruiter', iv.recruiterId, iv.recruiterName)}</p>
          {iv.scheduledByName && <p className="text-xs text-muted-foreground whitespace-nowrap">Scheduled by {iv.scheduledById && calendarLinks?.hasRecruiterPage(iv.scheduledById) ? personLink('recruiter', iv.scheduledById, iv.scheduledByName) : iv.scheduledById && linesOn ? <span {...personLineProps(iv.scheduledById, linesOn)}>{person(iv.scheduledByName)}</span> : person(iv.scheduledByName)}{/* caption-ok: state, who booked the interview */}</p>}
        </div>
      ),
    },
    {
      key: 'panel', header: 'Interviewers', sortable: true, width: '15%',
      // "None recorded" is amber where the calendar counts it (a booked or
      // held interview); on one that lapsed, closed or was cancelled it is a fact.
      render: iv => iv.interviewers.length === 0 ? <span className={flagsOf(iv, now).noInterviewers > 0 ? 'text-warning' : 'text-muted-foreground'}>None recorded</span> : (
        <ul className="space-y-0.5 text-xs">
          {iv.interviewers.map(p => (
            <li key={p.id}>
              {personLink('interviewer', p.id, p.name)}
              {iv.kit && !iv.hosted && (p.experienced
                ? <span className="text-muted-foreground"> · {p.kitCount}×</span>
                : p.partial
                  ? <span className="text-muted-foreground"> · {p.kitCount}×, history incomplete</span>
                  : <span className="text-warning"> · new</span>)}
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: 'status', header: 'Status', sortable: true, width: '10%',
      render: iv => {
        const label = interviewStatusLabel(iv, now);
        // A hosted sitting owes no card and holds no vote: its line says so instead.
        const held = isHeldStatus(iv.status) && !iv.hosted;
        const owed = held ? iv.interviewers.filter(p => !p.scorecard).length : 0;
        // Overdue as the calendar's "Scorecards overdue" counts it: owed past
        // the chase mark, on a candidate still in play.
        const overdue = owed > 0 && !iv.candidateClosed && differenceInHours(now, iv.endedAt ?? iv.startedAt) >= chaseAfterHours;
        const declined = !iv.hosted && iv.status === 'booked' && iv.interviewers.some(p => p.response === 'declined');
        const segments = held ? voteSegments(visitVotes([iv])) : [];
        // A lapsed row's status line already says "Did not happen" in amber;
        // the flag line keeps only the other reasons, so it is not said twice.
        const flags = flagsOf(iv, now);
        const warning = flagLine(iv.status === 'lapsed' ? { ...flags, lapsed: 0 } : flags);
        return (
          <div className="space-y-0.5 text-xs whitespace-nowrap">
            <p className={iv.status === 'lapsed' && !iv.hosted ? 'text-warning' : iv.status === 'closed' || iv.status === 'cancelled' ? 'text-muted-foreground' : 'text-foreground'}>
              {label}
              {declined && <span className="text-destructive"> · declined</span>}
            </p>
            {/* Why it needs a look, as the board's block says it: the toolbar's counts can be found here. */}
            {warning && <FlagLine text={warning} />}
            {iv.rescheduleCount > 0 && <p className="text-muted-foreground">Rescheduled {iv.rescheduleCount}×</p>}
            {iv.hosted && <p className="text-muted-foreground">{HOSTED_SITTING_LABEL}{/* caption-ok: state, the step expects no scorecard */}</p>}
            {held && iv.interviewers.length > 0 && (
              <p className={overdue ? 'text-warning' : 'text-muted-foreground'}>
                {owed === 0 ? (iv.status === 'recorded' ? 'Recorded by scorecard' : 'All scorecards in') : iv.candidateClosed ? `${owed} not filed · candidate closed` : `${owed} scorecard${owed === 1 ? '' : 's'} owed`}
                {segments.map((segment, index) => <React.Fragment key={index}> · <span className={segment.className}>{segment.text}</span></React.Fragment>)}
              </p>
            )}
          </div>
        );
      },
    },
  ];

  const columns = hideRole ? allColumns.filter(c => c.key !== 'role') : allColumns;

  return (
    <div className="space-y-2">
      {jumpToNow && (
        <p className="flex flex-wrap items-center justify-end gap-x-2 text-xs text-muted-foreground">
          {/* Started, not over: an interview under way has started and is not over yet. */}
          <span>{nextIndex} of {sorted.length} have started.</span>
          <Button variant="ghost" size="sm" onClick={jumpToNow}>Jump to now</Button>
        </p>
      )}
    <DataTableV2
      columns={columns.map(c => ({ ...c, cellClass: 'align-top [overflow-wrap:anywhere]' }))}
      data={pageRows}
      keyExtractor={iv => iv.eventId}
      sortColumn={sortColumn}
      sortDirection={sortDirection}
      onSort={(column, direction) => { setSortColumn(column); setSortDirection(direction); }}
      onRowClick={onOpen}
      rowLabel={iv => `${dayOf(iv)} ${timeOf(iv)}, ${iv.kit ?? CALENDAR_STAGE_LABEL[iv.stage]} with ${labelOf(iv)} for ${iv.reqTitle ?? iv.reqNumber ?? iv.reqId}`}
      pagination={pagination}
      density="compact"
      minWidth="64rem"
      mobileCards={{ titleKey: 'candidate', subtitleKey: hideRole ? undefined : 'role', primaryKeys: ['when', 'interview', 'status'], disclosureLabel: 'Interviewers and recruiter', mobilePageSize: 10 }}
      caption={caption}
    />
    </div>
  );
}
