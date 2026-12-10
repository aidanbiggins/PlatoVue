/**
 * PipelineReviewFunnelTable — every group side by side, one row per week.
 *
 * The shape leaders sketch in a spreadsheet: weeks down the left, and for
 * each group a band of stage columns (recruiter screens, HM screens and
 * onsites held, offers, hires…). Total and average rows sit under the weeks,
 * and each group's roles are listed beneath its band. In the app a count
 * opens the people behind it; on a shared link it is a number.
 */

import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  PIPELINE_REVIEW_COLUMNS,
  heldColumnStage,
  pipelineReviewAverages,
  pipelineReviewColumnLabel,
  pipelineReviewTotals,
  type PipelineReviewColumn,
  type PipelineReviewInterviewMeasure,
  type PipelineReviewRole,
  type PipelineReviewWeek,
} from '../../../services/pipelineReviewService';
import { heldUnknownReason, type HeldSeriesStage } from '../../../services/interviewCalendarService';
import { DataTableV2, type DataTableColumn, type SortDirection } from '../table';
import { NA } from '../format';
import { PersonNameText } from '../common/personLine';
import { Button, Disclosure } from '../../common/controls';
import { useIsMobile } from '../../../hooks/useIsMobile';

/** The table's anchor, for the builder's "Jump to report". */
export const FUNNEL_TABLE_ID = 'funnel-report-table';

export interface FunnelTableGroup {
  label: string;
  weeks: PipelineReviewWeek[];
  roles: PipelineReviewRole[];
}

export interface PipelineReviewFunnelTableProps {
  groups: FunnelTableGroup[];
  columns: PipelineReviewColumn[];
  /** What the screen columns count; an older shared link counted stage entries. */
  interviews?: PipelineReviewInterviewMeasure;
  onCell?: (groupIndex: number, week: PipelineReviewWeek, column: PipelineReviewColumn) => void;
  /** Leave out the Roles included footer (a page scoped to one role already names it). */
  hideRolesIncluded?: boolean;
  /** The order the weeks open in (default oldest first); the headers still sort. */
  initialSort?: { column: string; direction: SortDirection };
  /**
   * Show this many weeks, then a "Show all N weeks" button (the role page on a
   * phone opens on its latest weeks). The total and average rows always count every week.
   */
  rowLimit?: number;
}

/**
 * Group bands are position, not status, so they stay neutral: one header
 * tint, and every other group's cells a shade darker. The rule and the group
 * name above each band do the separating; green, blue and amber would read
 * as good, informational and at risk.
 */
/**
 * One width for every count column, so the bands read as a grid: a header
 * that names more words wraps instead of widening its column ("Offers" and
 * "Entered recruiter screen" take the same room). The week column is just
 * wide enough for "Oct 19 (so far)"; the footer labels wrap.
 */
const WEEK_WIDTH_PX = 136;
const COUNT_WIDTH_PX = 100;

const BANDS = [
  { head: 'bg-muted/50', cell: '' },
  { head: 'bg-muted/50', cell: 'bg-muted/20' },
];

type Row = { key: string; weekStart: Date | null; label: string; partial: boolean; kind: 'week' | 'total' | 'average'; values: Array<Record<PipelineReviewColumn, number | null>> };

// Null is unknown (no interview record at that column's stage), never 0.
const fmt = (value: number | null, kind: Row['kind']) =>
  value === null ? NA
    : kind === 'average' ? value.toLocaleString(undefined, { maximumFractionDigits: 1, minimumFractionDigits: 1 }) : value.toLocaleString();

export function PipelineReviewFunnelTable({ groups, columns, interviews = 'held', onCell, hideRolesIncluded = false, initialSort, rowLimit }: PipelineReviewFunnelTableProps) {
  const [sort, setSort] = useState<{ column: string; direction: SortDirection }>(initialSort ?? { column: 'week', direction: 'asc' });
  const [showAll, setShowAll] = useState(false);
  const specs = PIPELINE_REVIEW_COLUMNS.filter(spec => columns.includes(spec.key));
  const weekCount = groups[0]?.weeks.length ?? 0;
  // A held column is unknown (null in every week) when the data records no
  // interview at its stage; the note names only those columns.
  const heldUnknown = useMemo(() => {
    const labels: Partial<Record<HeldSeriesStage, string>> = {};
    const recorded = { SCREEN: true, HM_SCREEN: true, ONSITE: true };
    for (const column of columns) {
      const stage = heldColumnStage(column);
      if (!stage) continue;
      labels[stage] = pipelineReviewColumnLabel(column, interviews);
      if (groups.some(group => group.weeks.some(week => week[column] === null))) recorded[stage] = false;
    }
    return heldUnknownReason(recorded, labels);
  }, [groups, columns, interviews]);

  // The app's short date; the year only on weeks outside the latest week's year.
  const latestYear = groups[0]?.weeks[weekCount - 1]?.weekStart.getFullYear();
  const rows = useMemo<Row[]>(() => Array.from({ length: weekCount }, (_, index) => {
    const week = groups[0].weeks[index];
    return {
      key: week.weekStart.toISOString(),
      weekStart: week.weekStart,
      label: format(week.weekStart, week.weekStart.getFullYear() === latestYear ? 'MMM d' : 'MMM d, yyyy'),
      partial: week.partial,
      kind: 'week' as const,
      values: groups.map(group => group.weeks[index] ?? week),
    };
  }), [groups, weekCount, latestYear]);

  const sorted = useMemo(() => {
    const dir = sort.direction === 'asc' ? 1 : -1;
    if (sort.column === 'week') return [...rows].sort((a, b) => ((a.weekStart?.getTime() ?? 0) - (b.weekStart?.getTime() ?? 0)) * dir);
    const [groupIndex, key] = sort.column.split('|');
    const valueOf = (row: Row) => row.values[Number(groupIndex)][key as PipelineReviewColumn] ?? -1;
    return [...rows].sort((a, b) => (valueOf(a) - valueOf(b)) * dir);
  }, [rows, sort]);

  const fullWeeks = rows.filter(row => !row.partial).length;
  const limited = rowLimit !== undefined && !showAll && sorted.length > rowLimit;
  const footer: Row[] = [
    // While only some weeks show, the total says it still counts them all.
    { key: 'total', weekStart: null, label: limited ? `Total · all ${weekCount} weeks` : 'Total', partial: false, kind: 'total', values: groups.map(group => pipelineReviewTotals(group.weeks)) },
    ...(fullWeeks
      ? [{ key: 'average', weekStart: null, label: `Avg / week (${fullWeeks} full)`, partial: false, kind: 'average' as const, values: groups.map(group => pipelineReviewAverages(group.weeks)!) }]
      : []),
  ];

  const tableColumns: DataTableColumn<Row>[] = [
    {
      key: 'week',
      header: 'Week of',
      sortable: true,
      width: `${WEEK_WIDTH_PX}px`,
      cellClass: 'sticky left-0 z-10 bg-card',
      headerClass: 'sticky left-0 z-10 bg-card',
      render: row => (
        <span className={`block text-sm ${row.kind === 'week' ? 'text-foreground sm:inline sm:whitespace-nowrap' : 'font-semibold text-foreground'}`}>
          <span className={row.kind === 'week' ? 'whitespace-nowrap' : undefined}>{row.label}</span>
          {row.partial && <span className="block text-xs font-normal text-muted-foreground sm:ml-1 sm:inline">(so far)</span>}
        </span>
      ),
    },
    ...groups.flatMap((group, groupIndex) => specs.map((spec, specIndex): DataTableColumn<Row> => {
      const band = BANDS[groupIndex % BANDS.length];
      const edge = specIndex === 0 ? 'border-l border-border' : '';
      const label = pipelineReviewColumnLabel(spec.key, interviews);
      return {
        key: `${groupIndex}|${spec.key}`,
        header: label,
        sortable: true,
        align: 'right',
        width: `${COUNT_WIDTH_PX}px`,
        headerClass: `${band.head} ${edge} !whitespace-normal`,
        cellClass: `${band.cell} ${edge}`,
        render: row => {
          const value = row.values[groupIndex][spec.key];
          // A week with none shows a faint dot, so the counts stand out; "–" stays unknown.
          const text = value === 0 && row.kind === 'week' ? (
            <span className="px-2 text-sm text-muted-foreground"><span aria-hidden="true">·</span><span className="sr-only">0</span></span>
          ) : (
            <span className={`px-2 tabular-nums text-sm ${value === null && row.kind === 'week' ? 'text-muted-foreground' : 'text-foreground'}`}>
              {fmt(value, row.kind)}
            </span>
          );
          if (!onCell || row.kind !== 'week' || !value || !row.weekStart) return <span className="-mr-2">{text}</span>;
          const weekStart = row.weekStart;
          return (
            <button
              type="button"
              className="-my-2 -mr-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-end rounded-md hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              aria-label={`${group.label}, ${label}, week of ${format(weekStart, 'MMM d')}: ${value}`}
              onClick={event => { event.stopPropagation(); onCell(groupIndex, group.weeks.find(week => week.weekStart.getTime() === weekStart.getTime())!, spec.key); }}
            >
              {text}
            </button>
          );
        },
      };
    })),
  ];

  return (
    <div id={FUNNEL_TABLE_ID} className="space-y-5" style={{ scrollMarginTop: 'var(--filter-bar-h, 0px)' }}>
      {heldUnknown && (
        <p className="text-xs text-muted-foreground">{heldUnknown}</p>
      )}
      <DataTableV2
        columns={tableColumns}
        data={limited ? sorted.slice(0, rowLimit) : sorted}
        footerRows={footer}
        keyExtractor={row => row.key}
        sortColumn={sort.column}
        sortDirection={sort.direction}
        onSort={(column, direction) => setSort({ column, direction })}
        columnGroups={[
          { key: 'week', label: '', span: 1, className: 'sticky left-0 z-10 bg-card' },
          ...groups.map((group, groupIndex) => ({
            key: `group-${groupIndex}`,
            label: <span className="text-sm">{group.label}</span>,
            span: specs.length,
            className: `${BANDS[groupIndex % BANDS.length].head} border-l border-border`,
          })),
        ]}
        density="compact"
        minWidth={`${WEEK_WIDTH_PX + groups.length * specs.length * COUNT_WIDTH_PX}px`}
        caption="Funnel activity per week, by group"
        rowLabel={row => row.label}
        noEvidence={onCell
          ? 'Each count opens the people behind it; a week row has no rows of its own.'
          : interviews === 'entered'
            ? 'Counts of people entering each stage that week. A shared page carries numbers only, never candidates.'
            : 'Counts of candidates entering each interview stage, of interviews held there, and of applications, offers and hires that week. A shared page carries numbers only, never candidates.'}
      />
      {limited && <Button variant="secondary" className="w-full" onClick={() => setShowAll(true)}>Show all {weekCount.toLocaleString()} weeks</Button>}

      {!hideRolesIncluded && (
        <div className="space-y-6">
          {groups.map((group, groupIndex) => <RolesIncluded key={group.label + groupIndex} group={group} />)}
        </div>
      )}
    </div>
  );
}

const NO_HIRING_MANAGER = 'No hiring manager recorded';

/**
 * A group's roles by hiring manager: who owns what is the question a leader
 * asks of the list. Managers with the most roles first, flowing into columns
 * so a long list stays a page wide rather than a page long. An older link
 * carries no manager and lists the titles alone.
 */
function RolesIncluded({ group }: { group: FunnelTableGroup }) {
  // A phone (below 768) folds each list under its heading; a printed report keeps it open.
  const phone = useIsMobile();
  const byManager = useMemo(() => {
    const managers = new Map<string, PipelineReviewRole[]>();
    for (const role of group.roles) {
      const key = role.hiringManager?.trim() || NO_HIRING_MANAGER;
      managers.set(key, [...(managers.get(key) ?? []), role]);
    }
    const total = (roles: PipelineReviewRole[]) => roles.reduce((sum, role) => sum + role.count, 0);
    return [...managers.entries()]
      .map(([name, roles]) => ({ name, roles: [...roles].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true })), count: total(roles) }))
      .sort((a, b) => (a.name === NO_HIRING_MANAGER ? 1 : 0) - (b.name === NO_HIRING_MANAGER ? 1 : 0) || b.count - a.count || a.name.localeCompare(b.name));
  }, [group.roles]);
  const roleCount = group.roles.reduce((sum, role) => sum + role.count, 0);
  const named = byManager.filter(manager => manager.name !== NO_HIRING_MANAGER).length;
  const withManagers = group.roles.some(role => role.hiringManager);
  const title = (role: PipelineReviewRole) => (
    <>
      {role.title}
      {role.count > 1 && <span className="text-muted-foreground"> ×{role.count}</span>}
    </>
  );

  const heading = (
    <>
      <span className="font-semibold text-foreground">Roles included · {group.label}</span>
      {roleCount > 0 && (
        <span className="text-muted-foreground">
          {' '}· {roleCount.toLocaleString()} {roleCount === 1 ? 'role' : 'roles'}
          {withManagers && <> · {named.toLocaleString()} hiring {named === 1 ? 'manager' : 'managers'}</>}
        </span>
      )}
    </>
  );
  const list = !group.roles.length ? (
    <p className="text-sm text-muted-foreground">No roles open or closed in this window.</p>
  ) : withManagers ? (
    <div className="columns-1 gap-8 sm:columns-2 xl:columns-3 print:columns-2">
      {byManager.map(manager => (
        <div key={manager.name} className="mb-4 break-inside-avoid">
          <p className="text-sm font-medium text-foreground">
            <PersonNameText name={manager.name === NO_HIRING_MANAGER ? null : manager.name}>{manager.name}</PersonNameText>
            <span className="font-normal text-muted-foreground"> · {manager.count} {manager.count === 1 ? 'role' : 'roles'}</span>
          </p>
          <ul className="mt-1 space-y-0.5 border-l border-border pl-3 text-sm text-foreground">
            {manager.roles.map(role => <li key={role.title} className="break-words">{title(role)}</li>)}
          </ul>
        </div>
      ))}
    </div>
  ) : (
    <ul className="columns-1 gap-8 space-y-0.5 text-sm text-foreground sm:columns-2 xl:columns-3 print:columns-2">
      {group.roles.map(role => <li key={role.title} className="break-inside-avoid break-words">{title(role)}</li>)}
    </ul>
  );

  if (phone) {
    return (
      <section aria-label={`Roles included in ${group.label}`} className="border-t border-border/60 pt-4">
        <Disclosure variant="inline" summary={heading} className="print:hidden">{list}</Disclosure>
        <div className="hidden print:block">
          <p className="mb-3 text-sm">{heading}</p>
          {list}
        </div>
      </section>
    );
  }
  return (
    <section aria-label={`Roles included in ${group.label}`} className="border-t border-border/60 pt-4">
      <p className="mb-3 text-sm">{heading}</p>
      {list}
    </section>
  );
}

export default PipelineReviewFunnelTable;
