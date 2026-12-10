/**
 * RecruiterWorkloadTableV2
 *
 * One row per recruiter from the lifecycle workload model: utilization,
 * workload hours, observed screens, the split between filling pipelines and
 * moving candidates (the model's build / run phases) and the reqs behind
 * them. A row opens that recruiter's workload breakdown.
 */

import React, { useId, useState, useMemo } from 'react';
import { Zap } from 'lucide-react';
import { DataTableV2, type DataTableColumn, type SortDirection } from '../table';
import { Badge, Select } from '../../common/controls';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { LabelTitle, TinyLabel } from '../HeadingsV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { EntityLink } from '../common/EntityLink';
import { CONFIDENCE_DOT, CONFIDENCE_SHORT_LABEL, toConfidenceKey, type ConfidenceKey } from '../confidenceTone';
import { WORKLOAD_STATUS_DOT, WORKLOAD_STATUS_LABEL, WORKLOAD_STATUS_TEXT } from '../workloadStatusTone';
import { RecruiterWorkloadSummary, WorkloadStatus } from '../../../types/workloadTypes';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../../components/ui/tooltip';

interface RecruiterWorkloadTableV2Props {
  rows: RecruiterWorkloadSummary[];
  onRecruiterClick?: (recruiterId: string) => void;
  privacyMode?: 'normal' | 'anonymized';
}

type SortKey = 'recruiterName' | 'utilization' | 'totalHours' | 'buildHours' | 'runHours' | 'capacityHours' | 'reqCount' | 'confidence' | 'screenHours';

const PAGE_SIZE = 25;

/**
 * Hours to one decimal (8.0, 14.1) so a column of them lines up on the point.
 * The recruiter drawer this table opens prints its hours with it too.
 */
export const fmtHours = (hours: number) =>
  hours.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Sort value for a column; screen hours live on the nested screen-load record. */
function sortValue(row: RecruiterWorkloadSummary, key: SortKey): string | number {
  if (key === 'screenHours') return row.screenLoad?.hoursPerWeek ?? -1;
  return row[key];
}

// Convert ID like "emily_watson" to "Emily Watson"
function formatIdAsName(id: string): string {
  return id
    .split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

const CONFIDENCE_DESC: Record<ConfidenceKey, string> = {
  HIGH: 'Strong data for all factors',
  MED: '1 factor defaulted or guessed',
  LOW: '2 factors defaulted or guessed',
  INSUFFICIENT: '3+ factors defaulted',
};

const SORT_LABELS: { key: SortKey; label: string }[] = [
  { key: 'utilization', label: 'Utilization' },
  { key: 'recruiterName', label: 'Recruiter' },
  { key: 'totalHours', label: 'Workload' },
  { key: 'screenHours', label: 'Screens' },
  { key: 'reqCount', label: 'Reqs' },
];

/** The status dot beside a name, with its name for a screen reader. */
function StatusDot({ status }: { status: WorkloadStatus }) {
  return (
    <>
      <span className={`h-2 w-2 shrink-0 rounded-full ${WORKLOAD_STATUS_DOT[status] ?? 'bg-muted-foreground'}`} aria-hidden="true" />
      <span className="sr-only">{WORKLOAD_STATUS_LABEL[status] ?? status}</span>
    </>
  );
}

/** The utilization bar takes the status fill, so bar, dot and number agree. */
const barClass = (status: WorkloadStatus) => WORKLOAD_STATUS_DOT[status] ?? 'bg-muted-foreground';

export function RecruiterWorkloadTableV2({
  rows,
  onRecruiterClick,
  privacyMode = 'normal',
}: RecruiterWorkloadTableV2Props) {
  const isMobile = useIsMobile();
  const sortLabelId = useId();
  const [sortKey, setSortKey] = useState<SortKey>('utilization');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [page, setPage] = useState(0);

  // Anonymized names follow the default (utilization) order, so a recruiter
  // keeps their number whichever column the table is sorted by.
  const displayNameById = useMemo(() => {
    const byUtilization = [...rows].sort((a, b) => b.utilization - a.utilization);
    const map = new Map<string, string>();
    byUtilization.forEach((row, index) => {
      if (privacyMode === 'anonymized') {
        map.set(row.recruiterId, `Recruiter ${index + 1}`);
      } else {
        const name = row.recruiterName;
        map.set(row.recruiterId, name.includes('_') && !name.includes(' ') ? formatIdAsName(name) : name);
      }
    });
    return map;
  }, [rows, privacyMode]);
  const displayName = (row: RecruiterWorkloadSummary) => displayNameById.get(row.recruiterId) ?? row.recruiterName;

  const sortedData = useMemo(() => {
    return [...rows].sort((a, b) => {
      let aVal = sortValue(a, sortKey);
      let bVal = sortValue(b, sortKey);

      if (typeof aVal === 'string') {
        aVal = aVal.toLowerCase() as any;
        bVal = (bVal as string).toLowerCase() as any;
      }

      if (aVal < bVal) return sortDir === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });
  }, [rows, sortKey, sortDir]);

  const pageCount = Math.max(1, Math.ceil(sortedData.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pagedData = sortedData.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  // A capacity every row shares is said once, above the table, not 76 times.
  const uniformCapacity = rows.length > 0 && rows.every(r => r.capacityHours === rows[0].capacityHours)
    ? rows[0].capacityHours
    : null;

  // Every row that has a screen load is modelled, none measured: one caption
  // above the table instead of a marker on each row.
  const withScreenLoad = rows.filter(r => r.screenLoad);
  const allScreensModelled = withScreenLoad.length > 0 && withScreenLoad.every(r => r.screenLoad?.source !== 'observed');

  const handleMobileSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  // "12/wk · 9h" when the ATS recorded the screens ("9h, 3h estimated" when
  // some had no booked length), "9h est." when the model is still guessing
  // (marked per row only when other rows are measured; when every row is
  // modelled the table says so once), "—" for analyses cached before screen
  // load existed.
  const screenCell = (row: RecruiterWorkloadSummary) => {
    const load = row.screenLoad;
    if (!load) return <span className="text-muted-foreground">—</span>;
    const pct = row.capacityHours > 0 ? Math.round((load.hoursPerWeek / row.capacityHours) * 100) : null;
    if (load.source === 'observed') {
      const estimated = load.estimatedHoursPerWeek ?? 0;
      const notBooked = (load.estimatedLengthScreens ?? 0) + (load.unknownLengthScreens ?? 0);
      const held = (load.bookedScreens ?? 0) + notBooked;
      const estimatedNote = estimated > 0
        ? ` · ${notBooked} of ${held} screens had no booked length, so ${fmtHours(estimated)}h is estimated`
        : '';
      const title = `${fmtHours(load.hoursPerWeek)}h of ${row.capacityHours}h · median of ${load.windowWeeks} full weeks · ${load.screenMinutes} min a screen + ${load.overheadMinutes} min around each${estimatedNote}`;
      // No screens means no screen hours and no share of capacity: one muted figure says it.
      if (load.screensPerWeek === 0) {
        return <span className="text-sm tabular-nums text-muted-foreground whitespace-nowrap" title={title}>0/wk</span>;
      }
      return (
        <span className="tabular-nums whitespace-nowrap" title={title}>
          <span className="text-sm font-medium text-foreground">{load.screensPerWeek}</span>
          <span className="text-xs text-muted-foreground">/wk</span>
          <span className="text-xs text-muted-foreground ml-1.5">
            {fmtHours(load.hoursPerWeek)}h{estimated > 0 ? `, ${fmtHours(estimated)}h estimated` : ''}{pct !== null ? ` · ${pct}%` : ''}
          </span>
        </span>
      );
    }
    return (
      <span className="tabular-nums" title="No screens held in the window; modelled from pipeline gaps">
        <span className="text-sm text-muted-foreground">{fmtHours(load.hoursPerWeek)}h</span>
        {!allScreensModelled && <span className="text-xs text-muted-foreground ml-1.5">est.</span>}
      </span>
    );
  };

  const columns: DataTableColumn<RecruiterWorkloadSummary>[] = [
    {
      key: 'recruiterName',
      header: 'Recruiter',
      sortable: true,
      width: '22%',
      render: (row) => (
        <div className="flex min-w-0 items-center gap-3">
          <StatusDot status={row.status} />
          <span className="truncate text-sm font-medium text-foreground" title={displayName(row)}>
            <EntityLink kind="recruiter" id={row.recruiterId} from="Capacity"><span className="min-w-0 truncate">{displayName(row)}</span></EntityLink>
          </span>
        </div>
      ),
    },
    {
      key: 'utilization',
      header: 'Utilization',
      sortable: true,
      width: '20%',
      render: (row) => (
        <div className="flex items-center gap-3">
          <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
            <div
              className={`h-full rounded-full ${barClass(row.status)}`}
              style={{ width: `${Math.min(row.utilization * 100, 100)}%` }}
            />
          </div>
          <span className={`text-sm font-medium tabular-nums min-w-[3rem] text-right ${WORKLOAD_STATUS_TEXT[row.status] ?? 'text-foreground'}`}>
            {Math.round(row.utilization * 100)}%
          </span>
        </div>
      ),
    },
    {
      key: 'totalHours',
      header: 'Workload (h/wk)',
      sortable: true,
      align: 'right',
      title: 'Modelled hours per week across this recruiter\'s open reqs',
      render: (row) => (
        <span className="text-sm font-medium text-foreground tabular-nums">{fmtHours(row.totalHours)}</span>
      ),
    },
    {
      key: 'screenHours',
      header: 'Screens',
      sortable: true,
      align: 'right',
      title: 'Recruiter screens held per week, the hours they take and their share of capacity',
      render: screenCell,
    },
    {
      key: 'buildHours',
      header: 'Filling / moving',
      sortable: true,
      align: 'right',
      title: 'Hours building pipelines / hours moving candidates through stages',
      render: (row) => (
        <span className="text-sm text-muted-foreground tabular-nums whitespace-nowrap">
          {fmtHours(row.buildHours)} / {fmtHours(row.runHours)}
        </span>
      ),
    },
    {
      key: 'capacityHours',
      header: 'Capacity',
      sortable: true,
      align: 'right',
      hidden: uniformCapacity !== null,
      render: (row) => (
        <span className="text-sm text-muted-foreground tabular-nums">{row.capacityHours}</span>
      ),
    },
    {
      key: 'reqCount',
      header: 'Reqs',
      sortable: true,
      align: 'right',
      render: (row) => (
        <span className="text-sm font-medium text-foreground tabular-nums">{row.reqCount}</span>
      ),
    },
    {
      key: 'confidence',
      header: 'Confidence',
      sortable: true,
      align: 'center',
      render: (row) => {
        const key = toConfidenceKey(row.confidence);
        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="inline-flex items-center gap-1.5 cursor-default">
                <div className={`w-2 h-2 rounded-full ${CONFIDENCE_DOT[key]}`} />
                <span className="text-xs text-muted-foreground">{CONFIDENCE_SHORT_LABEL[key]}</span>
              </div>
            </TooltipTrigger>
            <TooltipContent side="left" className="max-w-[200px]">
              <p className="text-xs">{CONFIDENCE_DESC[key]}</p>
            </TooltipContent>
          </Tooltip>
        );
      },
    },
  ];

  return (
    <div className="glass-panel overflow-hidden">
      {rows.length > 0 && (
        // On a phone the section around the table already carries the title
        // and each card its own capacity, so the header shows there only when
        // the screen hours are all estimated.
        <div className={`px-4 py-3 border-b border-border ${allScreensModelled ? '' : 'max-md:hidden'}`}>
          <div className="hidden flex-wrap items-center gap-2 md:flex">
            <LabelTitle>Recruiter workload</LabelTitle>
            <Badge tone="neutral" className="tabular-nums">
              {rows.length} {rows.length === 1 ? 'recruiter' : 'recruiters'}
            </Badge>
          </div>
          {/* The capacity every row shares, in place of the hidden Capacity column. */}
          {uniformCapacity !== null && (
            <p className="hidden text-xs text-muted-foreground md:mt-0.5 md:block">{uniformCapacity} h/wk capacity each</p>
          )}
          {allScreensModelled && (
            <p className="text-xs text-muted-foreground" data-testid="screens-all-estimated">
              Screen hours are estimated: no screens were held in the window to measure.
            </p>
          )}
        </div>
      )}

      {/* Below md the table becomes one card per recruiter: the three numbers
          a phone needs, the rest is in the drawer. */}
      {isMobile && rows.length > 0 && (
        <div className="p-3">
          <div className="mb-3 flex items-center gap-2">
            <TinyLabel id={sortLabelId} className="shrink-0">Sort by</TinyLabel>
            <Select
              id={`${sortLabelId}-select`}
              labelledBy={sortLabelId}
              value={sortKey}
              onChange={(v) => handleMobileSort(v as SortKey)}
              options={SORT_LABELS.map(o => ({ value: o.key, label: o.label }))}
              className="min-w-0 flex-1"
            />
          </div>
          <ul className="space-y-2">
            {sortedData.map((row) => {
              const name = displayName(row);
              const card = (
                <>
                  <div className="flex items-center gap-2">
                    <StatusDot status={row.status} />
                    <span className="truncate text-sm font-medium text-foreground">
                      <span className="pointer-events-none relative [&_button]:pointer-events-auto">
                        <EntityLink kind="recruiter" id={row.recruiterId} from="Capacity"><span className="min-w-0 truncate">{name}</span></EntityLink>
                      </span>
                    </span>
                    <span className={`ml-auto text-sm font-medium tabular-nums ${WORKLOAD_STATUS_TEXT[row.status] ?? 'text-foreground'}`}>
                      {Math.round(row.utilization * 100)}%
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 rounded-full bg-muted overflow-hidden">
                    <div
                      className={`h-full rounded-full ${barClass(row.status)}`}
                      style={{ width: `${Math.min(row.utilization * 100, 100)}%` }}
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span className="tabular-nums">{fmtHours(row.totalHours)} / {row.capacityHours} h/wk</span>
                    <span className="tabular-nums">{row.reqCount} {row.reqCount === 1 ? 'req' : 'reqs'}</span>
                    {row.screenLoad && (
                      <span className="tabular-nums">
                        {row.screenLoad.source === 'observed'
                          ? row.screenLoad.screensPerWeek === 0
                            ? '0 screens/wk'
                            : `${row.screenLoad.screensPerWeek} screens/wk · ${row.screenLoad.hoursPerWeek}h${(row.screenLoad.estimatedHoursPerWeek ?? 0) > 0 ? `, ${fmtHours(row.screenLoad.estimatedHoursPerWeek ?? 0)}h estimated` : ''}`
                          : `${row.screenLoad.hoursPerWeek}h screens assumed`}
                      </span>
                    )}
                  </div>
                </>
              );
              return (
                <li key={row.recruiterId} className="relative rounded-lg border border-border/50 bg-muted/30 p-3 transition-colors active:bg-muted/50">
                  {/* The card opens the recruiter's workload; the name opens
                      their page. The card's button covers the card and the
                      name sits above it. */}
                  {onRecruiterClick && (
                    <button
                      type="button"
                      onClick={() => onRecruiterClick(row.recruiterId)}
                      aria-label={`${name}: open their workload`}
                      className="absolute inset-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    />
                  )}
                  <div className="min-h-[44px]">{card}</div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {!isMobile && rows.length > 0 && (
        <DataTableV2<RecruiterWorkloadSummary>
          columns={columns}
          data={pagedData}
          keyExtractor={(row) => row.recruiterId}
          sortColumn={sortKey}
          sortDirection={sortDir}
          onSort={(column, direction) => {
            setSortKey(column as SortKey);
            setSortDir(direction);
            setPage(0);
          }}
          onRowClick={onRecruiterClick ? (row) => onRecruiterClick(row.recruiterId) : undefined}
          noEvidence={onRecruiterClick ? undefined : 'Each row is one recruiter\'s modelled hours; the recruiter drawer is not wired on this surface.'}
          rowLabel={displayName}
          pagination={{ page: safePage, pageSize: PAGE_SIZE, totalItems: sortedData.length, onPageChange: setPage }}
          minWidth="820px"
          caption="Recruiter workload in hours per week, with utilization, screens, hours filling pipelines and moving candidates, reqs and confidence"
        />
      )}

      {rows.length === 0 && (
        <EmptyStateV2
          className="px-6"
          icon={Zap}
          title="No recruiter workload yet"
          description="Assign a recruiter to at least one open req to see workload here."
        />
      )}
    </div>
  );
}

export default RecruiterWorkloadTableV2;
