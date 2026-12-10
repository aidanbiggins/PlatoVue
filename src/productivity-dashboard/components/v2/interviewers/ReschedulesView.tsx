/**
 * ReschedulesView — how often booked interviews move, and who books them.
 * The Interviewers page's fifth view, over the same master filters and date
 * range. Every number opens its interviews in the shared evidence drawer.
 * Read from rescheduleReportService (built in the interviewer load worker).
 */
import React, { useMemo, useState } from 'react';
import { RESCHEDULES_TILE_HELP } from '../kpiTileHelp';
import { format } from 'date-fns';
import { CalendarClock } from 'lucide-react';
import { KPICardV2 } from '../KPICardV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { EmptyStateV2 } from '../EmptyStateV2';
import { LabelTitle } from '../HeadingsV2';
import { Notice, ViewSwitch } from '../../common/controls';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { NA, formatDate, formatDateRange } from '../format';
import { useEvidence } from '../evidence';
import { useTablePagination } from '../../../hooks/useTablePagination';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { rescheduleEvidenceRow } from '../../../services/evidenceRows';
import { CALENDAR_STAGE_LABEL, interviewStatusLabel } from '../../../services/interviewCalendarService';
import type { InterviewerLoadReport } from '../../../services/interviewerLoadService';
import { NAME_NOT_RECORDED, type RescheduleBucket, type RescheduleDimension, type RescheduleItem, type RescheduleWeek } from '../../../services/rescheduleReportService';
import type { EvidenceRequest } from '../../../types/evidence';
import { EntityLink, type EntityKind } from '../common/EntityLink';
import { personLineProps, useReportingLinesOn } from '../common/personLine';

type Mask = (v: string, k: 'name') => string;

const pct = (n: number | null | undefined) => (n == null ? NA : `${Math.round(n * 100)}%`);
const longDate = (d: Date) => format(d, 'MMM d, yyyy');

const DIMENSIONS: Array<{ value: RescheduleDimension; label: string; header: string; people: boolean }> = [
  { value: 'scheduler', label: 'Scheduled by', header: 'Scheduled by', people: true },
  { value: 'interviewer', label: 'Interviewer', header: 'Interviewer', people: true },
  { value: 'recruiter', label: 'Recruiter', header: 'Recruiter', people: true },
  { value: 'step', label: 'Interview', header: 'Interview', people: false },
  { value: 'role', label: 'Role', header: 'Role', people: false },
];

/** The page a group's name opens: a person's or a role's. A scheduler opens a recruiter page only when they have one; an interview step has none. */
function groupLink(dimension: RescheduleDimension, key: string, recruiterPageIds?: ReadonlySet<string>): { kind: EntityKind; id: string } | null {
  if (!key) return null;
  if (dimension === 'interviewer') return { kind: 'interviewer', id: key };
  if (dimension === 'recruiter') return { kind: 'recruiter', id: key };
  if (dimension === 'scheduler') return recruiterPageIds?.has(key) ? { kind: 'recruiter', id: key } : null;
  if (dimension === 'role') return { kind: 'role', id: key };
  return null;
}

export function ReschedulesView({ report, mask, recruiterPageIds }: { report: InterviewerLoadReport; mask: Mask; /** Users with a recruiter page; a scheduler's name links only for them. */ recruiterPageIds?: ReadonlySet<string> }) {
  const r = report.reschedules;
  const { openEvidence } = useEvidence();
  const linesOn = useReportingLinesOn();
  // On a phone the tiles lead and what the counts can see is one line under
  // them (the full note rides in every drawer they open).
  const isMobile = useIsMobile();
  const [dimension, setDimension] = useState<RescheduleDimension>('scheduler');
  const [weekSort, setWeekSort] = useState<{ column: string; direction: SortDirection }>({ column: 'week', direction: 'desc' });
  const [groupSort, setGroupSort] = useState<{ column: string; direction: SortDirection }>({ column: 'rescheduled', direction: 'desc' });

  const itemById = useMemo(() => new Map(r.items.map(i => [i.eventId, i])), [r.items]);
  const dim = DIMENSIONS.find(d => d.value === dimension)!;
  const range = formatDateRange(r.period.start, r.period.end);
  const tracked = useMemo(() => r.weeks.filter(w => w.tracked), [r.weeks]);

  const open = (title: string, description: string, items: RescheduleItem[]) => openEvidence(rescheduleEvidenceRequest(report, title, description, items));
  const itemsOf = (ids: string[]) => ids.map(id => itemById.get(id)).filter((i): i is RescheduleItem => !!i);
  const labelOf = (b: RescheduleBucket) => (dim.people && b.key && b.label !== NAME_NOT_RECORDED ? mask(b.label, 'name') : b.label);

  const weeks = useMemo(() => {
    const dir = weekSort.direction === 'asc' ? 1 : -1;
    const val = (w: RescheduleWeek): number => {
      switch (weekSort.column) {
        case 'booked': return w.booked;
        case 'rescheduled': return w.rescheduled ?? -1;
        case 'rate': return w.rate ?? -1;
        case 'moves': return w.moves ?? -1;
        case 'rebooked': return w.rebooked ?? -1;
        default: return w.weekStart.getTime();
      }
    };
    return [...tracked].sort((a, b) => (val(a) - val(b)) * dir || b.weekStart.getTime() - a.weekStart.getTime());
  }, [tracked, weekSort]);
  const weekTable = useTablePagination(weeks, 25, [weekSort]);

  const groups = useMemo(() => {
    const dir = groupSort.direction === 'asc' ? 1 : -1;
    const rows = r.by[dimension];
    if (groupSort.column === 'name') return [...rows].sort((a, b) => labelOf(a).localeCompare(labelOf(b), undefined, { numeric: true }) * dir);
    const val = (b: RescheduleBucket): number => {
      switch (groupSort.column) {
        case 'booked': return b.booked;
        case 'rate': return b.rate ?? -1;
        case 'moves': return b.moves;
        case 'rebooked': return b.rebooked;
        case 'decline': return b.afterDecline ?? -1;
        default: return b.rescheduled;
      }
    };
    return [...rows].sort((a, b) => (val(a) - val(b)) * dir || b.booked - a.booked);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- labelOf reads dim and mask
  }, [r.by, dimension, groupSort, mask]);
  const groupTable = useTablePagination(groups, 25, [dimension, groupSort, mask]);

  if (tracked.length === 0) {
    return (
      <div className="glass-panel px-6">
        <EmptyStateV2
          icon={CalendarClock}
          title={`Reschedules are tracked from ${longDate(r.movesTrackedSince)}`}
          description="The date range ends before then, so there are no reschedule counts to show. Move the date range later."
        />
      </div>
    );
  }

  const t = r.totals;
  const rebooksKnown = r.rebooksTrackedSince !== null;
  const weekColumns: DataTableColumn<RescheduleWeek>[] = [
    { key: 'week', header: 'Week of', sortable: true, render: w => <span className="tabular-nums">{formatDate(w.weekStart)}</span> },
    { key: 'booked', header: 'Booked', align: 'right', sortable: true, cellClass: 'tabular-nums', title: 'Interviews whose start falls in the week, whatever happened to them', render: w => w.booked.toLocaleString() },
    { key: 'rescheduled', header: 'Moved or rebooked', align: 'right', sortable: true, cellClass: 'tabular-nums', render: w => (w.rescheduled ?? NA).toLocaleString() },
    { key: 'rate', header: 'Rate', align: 'right', sortable: true, cellClass: 'tabular-nums', title: 'Moved or rebooked ÷ booked', render: w => pct(w.rate) },
    { key: 'moves', header: 'Moves', align: 'right', sortable: true, cellClass: 'tabular-nums text-muted-foreground', title: 'An interview moved twice counts twice', render: w => (w.moves ?? NA).toLocaleString() },
    { key: 'rebooked', header: 'Rebooked', align: 'right', sortable: true, cellClass: 'tabular-nums text-muted-foreground', title: 'Booked again after Greenhouse cancelled the earlier booking', render: w => (rebooksKnown ? (w.rebooked ?? NA).toLocaleString() : NA) },
  ];
  const groupColumns: DataTableColumn<RescheduleBucket>[] = [
    {
      key: 'name', header: dim.header, sortable: true,
      // A person's or a role's name opens its page; the rest of the row opens its interviews.
      render: b => {
        const link = groupLink(dimension, b.key, recruiterPageIds);
        return link
          ? <EntityLink kind={link.kind} id={link.id} from="Interviewers" className="max-w-full text-sm text-foreground"><span className="block min-w-0 truncate" title={labelOf(b)}>{labelOf(b)}</span></EntityLink>
          : <span className="block min-w-0 truncate text-sm text-foreground" title={labelOf(b)} {...personLineProps(dim.people ? b.key : null, linesOn)}>{labelOf(b)}</span>;
      },
    },
    { key: 'booked', header: 'Booked', align: 'right', sortable: true, width: '84px', cellClass: 'tabular-nums', render: b => b.booked.toLocaleString() },
    { key: 'rescheduled', header: 'Moved or rebooked', align: 'right', sortable: true, width: '96px', cellClass: 'tabular-nums', render: b => b.rescheduled.toLocaleString() },
    { key: 'rate', header: 'Rate', align: 'right', sortable: true, width: '72px', cellClass: 'tabular-nums', render: b => pct(b.rate) },
    { key: 'moves', header: 'Moves', align: 'right', sortable: true, width: '72px', cellClass: 'tabular-nums text-muted-foreground', render: b => b.moves.toLocaleString() },
    { key: 'rebooked', header: 'Rebooked', align: 'right', sortable: true, width: '84px', cellClass: 'tabular-nums text-muted-foreground', render: b => (rebooksKnown ? b.rebooked.toLocaleString() : NA) },
    { key: 'decline', header: 'After a decline', align: 'right', sortable: true, width: '96px', cellClass: 'tabular-nums text-muted-foreground', title: 'Moved after an interviewer on the booking had declined. A recorded fact; Greenhouse does not say who asked for the move. Blank when a move here was counted before declines were recorded with each move.', render: b => (b.afterDecline == null ? NA : b.afterDecline.toLocaleString()) },
  ];
  const dimensionNoun = dim.value === 'step' ? 'interview' : dim.value === 'role' ? 'role' : 'person';

  const dimensionSwitch = <ViewSwitch ariaLabel="Group reschedules by" options={DIMENSIONS.map(d => ({ value: d.value, label: d.label }))} value={dimension} onChange={setDimension} className="mb-3" />;

  return (
    <>
      {/* The scope in one line; what it means for the counts is in the page's
          help and in the note of every drawer these numbers open. */}
      {!isMobile && (
      <Notice tone="neutral" compact>
        {shortTrackingNote(r.movesTrackedSince, r.rebooksTrackedSince)}
        {r.untracked > 0 ? ` · ${r.untracked.toLocaleString()} interview${r.untracked === 1 ? '' : 's'} before ${formatDate(r.firstTrackedWeek)} not counted` : ''}
      </Notice>
      )}

      <MobileKpiGrid mobileVisible={4} desktopCols="sm:grid-cols-2 lg:grid-cols-4">
        <KPICardV2
          label="Reschedule rate"
          value={pct(t.rate)}
          subtitle={`${t.rescheduled.toLocaleString()} of ${t.booked.toLocaleString()} interviews moved or rebooked`}
          helpText="Interviews moved or rebooked ÷ interviews booked, by when each interview starts, over the date range's tracked weeks. A rebooking and the cancelled booking it replaced count as one interview."
          onClick={() => open('Reschedule rate', `Interviews booked to start in ${range}, moved or rebooked first.`, r.items)}
        />
        <KPICardV2
          label="Moved or rebooked"
          helpText={RESCHEDULES_TILE_HELP.movedOrRebooked}
          value={t.rescheduled.toLocaleString()}
          subtitle={`${t.moves.toLocaleString()} moves in all`}
          onClick={() => open('Moved or rebooked', `Interviews in ${range} whose time moved, or that were booked again after a cancellation.`, r.items.filter(i => i.moves > 0))}
        />
        {rebooksKnown ? (
          <KPICardV2
            label="Rebooked"
            helpText={RESCHEDULES_TILE_HELP.rebooked}
            value={t.rebooked.toLocaleString()}
            onClick={() => open('Rebooked', `Interviews in ${range} booked again after Greenhouse cancelled the earlier booking.`, r.items.filter(i => i.rebooked))}
          />
        ) : (
          <KPICardV2 label="Rebooked" helpText={RESCHEDULES_TILE_HELP.rebooked} value={NA} subtitle="Not tracked yet" noEvidence="Rebookings are counted once the sync has checked Greenhouse for cancelled bookings; it has not yet." />
        )}
        {t.afterDecline === null ? (
          <KPICardV2
            label="After an interviewer declined"
            value={NA}
            subtitle={`Not recorded for ${t.afterDeclineUnknown.toLocaleString()} moved interview${t.afterDeclineUnknown === 1 ? '' : 's'}`}
            helpText="Moves that came after an interviewer on the booking had declined the invite. The sync records this with each move only since it began to; a move counted before then has no answer, so the count is unknown until those interviews leave the date range."
            noEvidence={`${t.afterDeclineUnknown.toLocaleString()} of the moved interviews in ${range} were moved before the sync recorded declines with each move, so this count is unknown.`}
          />
        ) : (
          <KPICardV2
            label="After an interviewer declined"
            value={t.afterDecline.toLocaleString()}
            subtitle="Cause not recorded"
            helpText="Moves that came after an interviewer on the booking had declined the invite. Greenhouse does not record who asked for a move, so this is a fact, not a cause."
            onClick={() => open('Moved after an interviewer declined', `Interviews in ${range} moved after an interviewer on the booking had declined. Greenhouse does not record who asked for the move.`, r.items.filter(i => i.moves > 0 && i.afterDecline === true))}
          />
        )}
      </MobileKpiGrid>
      {isMobile && (
        <p className="text-xs text-muted-foreground">
          {shortTrackingNote(r.movesTrackedSince, r.rebooksTrackedSince)}
          {r.untracked > 0 ? ` · ${r.untracked.toLocaleString()} interview${r.untracked === 1 ? '' : 's'} before ${formatDate(r.firstTrackedWeek)} not counted` : ''}
        </p>
      )}

      <section className="space-y-4 md:space-y-6">
        <div className="min-w-0">
          <LabelTitle className="mb-3 pb-2 border-b border-border/50">Reschedule rate by week</LabelTitle>
          <DataTableV2<RescheduleWeek>
            columns={weekColumns}
            data={weekTable.pageRows}
            pagination={weekTable.pagination}
            keyExtractor={w => String(w.weekStart.getTime())}
            onRowClick={w => open(`Week of ${formatDate(w.weekStart)}`, `Interviews booked to start that week: ${(w.rescheduled ?? 0).toLocaleString()} of ${w.booked.toLocaleString()} moved or rebooked.`, itemsOf(w.eventIds))}
            rowLabel={w => `Week of ${formatDate(w.weekStart)}: ${pct(w.rate)} rescheduled`}
            sortColumn={weekSort.column}
            sortDirection={weekSort.direction}
            onSort={(column, direction) => setWeekSort({ column, direction })}
            density="compact"
            caption="Interviews booked, moved or rebooked, and the reschedule rate, by the week each interview starts"
            minWidth="460px"
            mobileCards={{ titleKey: 'week', primaryKeys: ['rate', 'rescheduled', 'booked'], disclosureLabel: 'Moves and rebookings', mobilePageSize: 8 }}
          />
        </div>
        <div className="min-w-0">
          <LabelTitle className="mb-3 pb-2 border-b border-border/50">Who and what moves</LabelTitle>
          {/* Five groupings do not fit a phone's width: there it is one picker. */}
          {isMobile ? <div className="mb-3">{dimensionSwitch}</div> : dimensionSwitch}
          {groups.length === 0 ? <EmptyStateV2 size="sm" title="No interviews in the tracked weeks" description="Widen the date range, or clear a filter." /> : (
            <DataTableV2<RescheduleBucket>
              columns={groupColumns}
              data={groupTable.pageRows}
              pagination={groupTable.pagination}
              keyExtractor={b => `${dimension}:${b.key}`}
              onRowClick={b => open(labelOf(b), `Interviews in ${range} for this ${dimensionNoun}${dimension === 'interviewer' ? ' (an interview counts once for each person on its panel)' : ''}.`, itemsOf(b.eventIds))}
              rowLabel={b => `${labelOf(b)}: ${b.rescheduled} of ${b.booked} moved or rebooked`}
              sortColumn={groupSort.column}
              sortDirection={groupSort.direction}
              onSort={(column, direction) => setGroupSort({ column, direction })}
              density="compact"
              caption={`Interviews booked, moved or rebooked, by ${dim.label.toLowerCase()}`}
              minWidth="620px"
              mobileCards={{ titleKey: 'name', primaryKeys: ['rescheduled', 'rate', 'booked'], disclosureLabel: 'Moves, rebookings and declines', mobilePageSize: 8 }}
            />
          )}
        </div>
      </section>
    </>
  );
}

/**
 * The drawer for a set of reschedule items: the moved or rebooked ones first,
 * then the rest. One builder for every reschedule number on the Interviewers
 * page (the Reschedules view and the Every interviewer table's column).
 */
export function rescheduleEvidenceRequest(report: InterviewerLoadReport, title: string, description: string, items: RescheduleItem[]): EvidenceRequest {
  const r = report.reschedules;
  const asOf = report.asOf;
  const rowOf = (i: RescheduleItem) => rescheduleEvidenceRow({
    ...i,
    stageLabel: CALENDAR_STAGE_LABEL[i.stage],
    statusLabel: interviewStatusLabel(i, asOf),
  });
  const moved = items.filter(i => i.moves > 0);
  const kept = items.filter(i => i.moves === 0);
  const sections = [
    { key: 'moved', label: 'Moved or rebooked', dateHeader: 'Now booked for', shape: 'interview' as const, rows: moved.map(rowOf) },
    { key: 'kept', label: 'Not moved', dateHeader: 'Booked for', shape: 'interview' as const, rows: kept.map(rowOf) },
  ].filter((s, index) => s.rows.length > 0 || index === 0);
  return { title, description, sections, note: trackingNote(r.movesTrackedSince, r.rebooksTrackedSince) };
}

/** The tracking note in one line: above the tiles from md up, under them on a phone. */
function shortTrackingNote(movesSince: Date, rebooksSince: Date | null): string {
  return `Moves tracked since ${longDate(movesSince)}; ${rebooksSince ? `rebookings since ${longDate(rebooksSince)}` : 'rebookings not tracked yet'}`;
}

/** What the counts can and cannot see, by when each kind of reschedule began to be recorded. */
export function trackingNote(movesSince: Date, rebooksSince: Date | null): string {
  const moves = `Moves are tracked since ${longDate(movesSince)}; earlier weeks are not shown, since their moves were never recorded. A move made before then is not counted even when the interview is later, so the first weeks shown may undercount.`;
  const rebooks = rebooksSince
    ? ` Rebookings (an interview booked again after Greenhouse cancelled it) are tracked since ${longDate(rebooksSince)}.`
    : ' Rebookings (an interview booked again after Greenhouse cancelled it) are not tracked yet: until the sync checks Greenhouse for cancelled bookings, a cancel-and-rebook reads as a new interview.';
  return moves + rebooks;
}
