/**
 * ReqTriageGrid — sortable req-selection table.
 *
 * Every dimension the triage decision uses (health status, pipeline count,
 * days open, idle days, target date) is a sortable column. Default order is
 * the urgency order the card grid used to hard-code: ZOMBIE > AT_RISK >
 * STALLED > ACTIVE, then thinner pipeline first.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { Search, Target } from 'lucide-react';
import type { Requisition, User } from '../../../types/entities';
import type { ReqHealthAssessment } from '../../../types/dataHygieneTypes';
import { ReqHealthStatus } from '../../../types/dataHygieneTypes';
import { formatUTCDate, toUTCDateOnly } from '../../../types/onTrackPlanTypes';
import { LabelTitle } from '../HeadingsV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { NA } from '../format';
import { Badge, Input, Segmented, Select } from '../../common/controls';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from '../common/ViewSheet';
import { ownReqNumber, reqDisplayId, reqHeading } from '../../../services/reqDisplay';
import { ReqNumberText } from '../../common/ReqNumberText';
import { EntityLink } from '../common/EntityLink';
import { DataTableV2, type DataTableColumn, type SortDirection } from '../table';
import { ReqHealthBadge } from './ReqSearchCombobox';
import { reqSubtitle } from '../../../services/reqSubtitle';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { lowerFirst } from '../openReqWords';
import { useEvidence } from '../evidence';
import { evidenceLookup, evidenceRowsForIds, evidenceSection } from '../../../services/evidenceRows';

const HEALTH_SORT_ORDER: Record<ReqHealthStatus, number> = {
  [ReqHealthStatus.ZOMBIE]: 0,
  [ReqHealthStatus.AT_RISK]: 1,
  [ReqHealthStatus.STALLED]: 2,
  [ReqHealthStatus.ACTIVE]: 3,
};

/** The role's title, opening its role page (the row itself opens its plan). */
const roleLink = (req: Requisition) => (
  <EntityLink kind="role" id={req.req_id} from="On-track plan"><span className="min-w-0 truncate">{req.req_title}</span></EntityLink>
);

interface TriageRow {
  req: Requisition;
  displayId: string;
  status: ReqHealthStatus;
  statusRank: number;
  hmName: string | null;
  candidateCount: number;
  /** The active candidates `candidateCount` counted, when the caller carried them. */
  candidateIds: string[] | undefined;
  /** Every candidate ever on the req, any disposition (the drawer's second section). */
  everIds: string[];
  daysOpen: number | null;
  idleDays: number | null;
  /** The committed target start date. Null when the req has none — never derived. */
  targetDate: Date | null;
  /** Benchmark projection (opened_at + target TTF). A reference, not a target. */
  benchmarkDate: Date | null;
  /** Position in the default urgency order — used as the tie-break on every sort. */
  urgencyOrder: number;
}

type SortValue = string | number | null | undefined;

const isMissing = (v: SortValue): boolean =>
  v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v));

/** Compare two sort values; missing values always sort last regardless of direction. */
function compareSortValues(a: SortValue, b: SortValue, direction: SortDirection): number {
  const aMissing = isMissing(a);
  const bMissing = isMissing(b);
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;
  const cmp =
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  return direction === 'asc' ? cmp : -cmp;
}

const rowSortValue = (r: TriageRow, column: string): SortValue => {
  switch (column) {
    case 'req':
      return `${r.displayId} ${r.req.req_title}`;
    case 'hm':
      return r.hmName;
    case 'candidates':
      return r.candidateCount;
    case 'daysOpen':
      return r.daysOpen;
    case 'idle':
      return r.idleDays;
    case 'target':
      // Sort by the date the cell shows: committed target, else the benchmark.
      return (r.targetDate ?? r.benchmarkDate)?.getTime() ?? null;
    case 'status':
    default:
      return r.statusRank;
  }
};

const PAGE_SIZE = 25;

/**
 * A phone's Sort by choices: the table's sortable columns, each with the
 * words its two directions read in and the direction it starts in. Status
 * ascending is the default order ("needing attention first").
 */
const PHONE_SORTS: Record<string, { label: string; asc: string; desc: string; start: SortDirection }> = {
  req: { label: 'Requisition', asc: 'A to Z', desc: 'Z to A', start: 'asc' },
  hm: { label: 'Hiring manager', asc: 'A to Z', desc: 'Z to A', start: 'asc' },
  candidates: { label: 'Active candidates', asc: 'Low to high', desc: 'High to low', start: 'desc' },
  daysOpen: { label: 'Days open', asc: 'Low to high', desc: 'High to low', start: 'desc' },
  idle: { label: 'No activity', asc: 'Low to high', desc: 'High to low', start: 'desc' },
  target: { label: 'Target', asc: 'Earliest first', desc: 'Latest first', start: 'asc' },
};
const DEFAULT_SORT = 'needing-attention';

/**
 * A target or benchmark date: committed dates read in the foreground, the
 * benchmark reference reads muted, and either one that is already behind us
 * reads destructive. "Passed" is a fact about the date, not a threshold.
 */
function TargetCell({ row, todayMs }: { row: TriageRow; todayMs: number }) {
  const date = row.targetDate ?? row.benchmarkDate;
  if (!date) {
    return (
      <span className="text-sm text-muted-foreground" title="No target start date set">
        {NA}
      </span>
    );
  }
  const isBenchmark = !row.targetDate;
  const passed = date.getTime() < todayMs;
  const tone = passed ? 'text-destructive' : isBenchmark ? 'text-muted-foreground' : 'text-foreground';
  return (
    <span
      className={`text-sm whitespace-nowrap tabular-nums ${tone}`}
      title={isBenchmark
        ? 'Benchmark reference only: opened date plus the target time-to-fill. Not a committed target start date.'
        : 'Committed target start date'}
    >
      {isBenchmark && <span className="sr-only">Benchmark: </span>}
      {formatUTCDate(date)}
      {isBenchmark && <span className="text-muted-foreground"> est.</span>}
      {passed && <span className="sr-only"> (passed)</span>}
    </span>
  );
}

/**
 * Columns. The Candidates cell is a button that opens the candidates the
 * count was made from (the row itself selects the requisition). On a phone the
 * card is already one button, so the cell stays plain text there.
 */
function buildColumns(
  openCandidates: ((row: TriageRow) => void) | null,
  todayMs: number
): DataTableColumn<TriageRow>[] {
  return [
  {
    key: 'req',
    header: 'Requisition',
    sortable: true,
    width: '28%',
    render: (r) => (
      <div className="min-w-0">
        {/* One line in the table; on a phone card the title may take two
            lines rather than cut mid-word ("Role 30 - Operatio…"). */}
        <div className="text-sm font-medium text-foreground line-clamp-2 md:line-clamp-none md:truncate" title={reqHeading(r.req)}>
          {/* Same rule as reqHeading(): the number leads only when the req
              has one; a list with no numbers read "No req number —" on
              every row, with the title pushed to a second line. */}
          {ownReqNumber(r.req) ? <><ReqNumberText req={r.req} /> — {roleLink(r.req)}</> : roleLink(r.req)}
        </div>
        {reqSubtitle(r.req) && (
          <div className="text-xs text-muted-foreground truncate" title={reqSubtitle(r.req) ?? undefined}>
            {reqSubtitle(r.req)}
          </div>
        )}
      </div>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    sortable: true,
    width: '11%',
    title: 'The label comes from Data health\u2019s activity rule: how long since anything happened on the req, and how old it is.',
    render: (r) => <ReqHealthBadge status={r.status} />,
  },
  {
    key: 'hm',
    header: 'Hiring manager',
    sortable: true,
    width: '16%',
    render: (r) => (
      <span className="text-sm text-muted-foreground truncate block" title={r.hmName ?? undefined}>
        {r.hmName ? <EntityLink kind="hm" id={r.req.hiring_manager_id} from="On-track plan" className="text-muted-foreground"><span className="min-w-0 truncate">{r.hmName}</span></EntityLink> : '—'}
      </span>
    ),
  },
  {
    key: 'candidates',
    header: 'Active candidates',
    title: 'Candidates still in the process on this req. Open the count to see them and everyone who was ever on it.',
    align: 'right',
    sortable: true,
    width: '11%',
    render: (r) =>
      openCandidates && r.candidateIds ? (
        <button
          type="button"
          aria-label={`${r.displayId}: ${r.candidateCount} active candidates, open the list`}
          className="tabular-nums text-sm text-foreground underline decoration-dotted underline-offset-4 hover:text-primary rounded-sm px-1 -mx-1 min-h-[44px] md:min-h-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={(e) => { e.stopPropagation(); openCandidates(r); }}
        >
          {r.candidateCount}
        </button>
      ) : (
        <span className="tabular-nums text-sm text-foreground">{r.candidateCount}</span>
      ),
  },
  {
    key: 'daysOpen',
    header: 'Days open',
    align: 'right',
    sortable: true,
    width: '11%',
    render: (r) => (
      <span className="tabular-nums text-sm text-foreground">{r.daysOpen == null ? '—' : `${r.daysOpen}d`}</span>
    ),
  },
  {
    key: 'idle',
    header: 'No activity',
    align: 'right',
    sortable: true,
    width: '10%',
    render: (r) => {
      // A negative count means the last activity is dated after today: that
      // is a data problem to name, not a number of days.
      if (r.idleDays != null && r.idleDays < 0) {
        return (
          <span className="tabular-nums text-sm text-muted-foreground" title="Last activity is dated after today">
            {NA}
          </span>
        );
      }
      return (
        <span className="tabular-nums text-sm text-muted-foreground">{r.idleDays == null ? NA : `${r.idleDays}d`}</span>
      );
    },
  },
  {
    key: 'target',
    header: 'Target',
    align: 'right',
    sortable: true,
    width: '13%',
    title: 'Committed target start date; when none is set, the benchmark date (opened + target time-to-fill) is shown muted. A date already passed reads red.',
    render: (r) => <TargetCell row={r} todayMs={todayMs} />,
  },
  ];
}

interface ReqTriageGridProps {
  reqs: Requisition[];
  healthMap: Map<string, ReqHealthAssessment>;
  candidateCountMap: Map<string, number>;
  /** The candidate ids behind `candidateCountMap`, same predicate; the Candidates cell opens them. */
  candidateIdsByReq?: Map<string, string[]>;
  /** Every candidate id ever on each req, any disposition. */
  everIdsByReq?: Map<string, string[]>;
  users: User[];
  targetTotalTTF: number;
  onSelect: (reqId: string) => void;
}

export function ReqTriageGrid({
  reqs,
  healthMap,
  candidateCountMap,
  candidateIdsByReq,
  everIdsByReq,
  users,
  targetTotalTTF,
  onSelect,
}: ReqTriageGridProps) {
  // Default: most urgent first (health rank, then thinner pipeline first).
  const [sortColumn, setSortColumn] = useState('status');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const onSort = useCallback((column: string, direction: SortDirection) => {
    setSortColumn(column);
    setSortDirection(direction);
  }, []);

  // Person names go through the masking provider before they are rendered.
  const { mask } = useMask();
  const userNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of users) m.set(u.user_id, mask(u.name, 'name'));
    return m;
  }, [users, mask]);

  // Evidence for the Candidates column: the ids the caller counted, mapped to
  // rows from the store. Nothing is re-filtered here.
  const { state } = useDashboard();
  const { candidates, requisitions } = state.dataStore;
  const { openEvidence } = useEvidence();
  const isMobile = useIsMobile();
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);
  const openCandidates = useCallback((row: TriageRow) => {
    openEvidence({
      title: `${ownReqNumber(row.req) ?? row.req.req_title} \u00b7 Active candidates`,
      subtitle: 'On-Track Plan',
      description: `Candidates still in the process on ${reqHeading(row.req)} (${row.candidateCount}), then everyone who was ever on it.`,
      sections: [
        evidenceSection('candidates', 'Active candidates', evidenceRowsForIds(row.candidateIds ?? [], candidateById, lookup, c => c.applied_at), 'Applied on'),
        evidenceSection('ever', `Ever on this req (${row.everIds.length})`, evidenceRowsForIds(row.everIds, candidateById, lookup, c => c.applied_at), 'Applied on'),
      ],
    });
  }, [openEvidence, candidateById, lookup]);
  const todayMs = toUTCDateOnly(new Date()).getTime();
  const columns = useMemo(() => buildColumns(isMobile ? null : openCandidates, todayMs), [isMobile, openCandidates, todayMs]);

  // Search: the same fields the req switcher searches, so a req found in one
  // is found in the other.
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);

  const rows = useMemo<TriageRow[]>(() => {
    const built = reqs.map((req) => {
      const health = healthMap.get(req.req_id);
      const status = health?.status ?? ReqHealthStatus.ACTIVE;
      const count = candidateCountMap.get(req.req_id) ?? 0;
      // Attach ids only when they agree with the count.
      const ids = candidateIdsByReq?.get(req.req_id) ?? (candidateIdsByReq ? [] : undefined);
      // Data truth: a req with no target start date has no target. The
      // opened_at + SLA projection is a benchmark reference, shown as such, and
      // never dressed up as a committed target the business agreed to.
      const targetDate = req.target_start_date ?? null;
      const benchmarkDate = req.opened_at
        ? toUTCDateOnly(new Date(req.opened_at.getTime() + targetTotalTTF * 86400000))
        : null;
      return {
        req,
        displayId: reqDisplayId(req),
        status,
        statusRank: HEALTH_SORT_ORDER[status],
        hmName: userNameMap.get(req.hiring_manager_id) ?? null,
        candidateCount: count,
        candidateIds: ids && ids.length === count ? ids : undefined,
        everIds: everIdsByReq?.get(req.req_id) ?? [],
        daysOpen: health?.daysOpen ?? null,
        idleDays: health?.daysSinceLastActivity ?? null,
        targetDate,
        benchmarkDate,
        urgencyOrder: 0,
      };
    });
    // Stamp the default urgency order so it stays the tie-break under any sort.
    built
      .slice()
      .sort((a, b) => a.statusRank - b.statusRank || a.candidateCount - b.candidateCount)
      .forEach((r, i) => { r.urgencyOrder = i; });
    return built;
  }, [reqs, healthMap, candidateCountMap, candidateIdsByReq, everIdsByReq, userNameMap, targetTotalTTF]);

  const matchingRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r => [
      r.req.req_id,
      r.displayId,
      r.req.req_title,
      userNameMap.get(r.req.recruiter_id) ?? '',
      r.hmName ?? '',
      r.req.job_family,
      r.req.function,
      r.req.level,
      r.req.location_region,
    ].join(' ').toLowerCase().includes(q));
  }, [rows, query, userNameMap]);

  const sortedRows = useMemo(() => {
    return [...matchingRows].sort((a, b) => {
      const cmp = compareSortValues(rowSortValue(a, sortColumn), rowSortValue(b, sortColumn), sortDirection);
      if (cmp !== 0) return cmp;
      // Same date: a committed target sits ahead of a benchmark estimate.
      if (sortColumn === 'target') {
        const committed = (a.targetDate ? 0 : 1) - (b.targetDate ? 0 : 1);
        if (committed !== 0) return committed;
      }
      return a.urgencyOrder - b.urgencyOrder;
    });
  }, [matchingRows, sortColumn, sortDirection]);

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pagedRows = sortedRows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const handleRowClick = useCallback((row: TriageRow) => onSelect(row.req.req_id), [onSelect]);

  // A phone: search beside one View button (the sort), then a line saying
  // what the list holds. The line keeps two lines' room, so a search or a
  // sort rewrites it in place and the cards never move.
  const [viewSheetOpen, setViewSheetOpen] = useState(false);
  const isDefaultSort = sortColumn === 'status' && sortDirection === 'asc';
  const phoneSort = PHONE_SORTS[sortColumn];
  const sortWords = isDefaultSort
    ? 'needing attention first'
    : `by ${lowerFirst(phoneSort?.label ?? 'Status')}${phoneSort ? `, ${lowerFirst(phoneSort[sortDirection])}` : ', least urgent first'}`;
  const typed = query.trim();
  const viewState = typed
    ? `${sortedRows.length} of ${reqs.length} match \u201c${typed}\u201d · ${sortWords}`
    : `${reqs.length} open ${reqs.length === 1 ? 'req' : 'reqs'} · ${sortWords}`;
  // Picking a column starts it in its natural order; picking the sort already
  // in force changes nothing (the Order switch is the way to reverse it).
  const chooseSort = (value: string) => {
    if (value === (isDefaultSort ? DEFAULT_SORT : sortColumn)) return;
    setPage(0);
    if (value === DEFAULT_SORT) { onSort('status', 'asc'); return; }
    onSort(value, PHONE_SORTS[value]?.start ?? 'desc');
  };
  const sortChoices = [
    { value: DEFAULT_SORT, label: 'Needing attention first' },
    // A Status sort reversed on a wider screen stays named until it is changed.
    ...(sortColumn === 'status' && !isDefaultSort ? [{ value: 'status', label: 'Status' }] : []),
    ...Object.entries(PHONE_SORTS).map(([value, sort]) => ({ value, label: sort.label })),
  ];

  if (reqs.length === 0) {
    return (
      <EmptyStateV2
        className="glass-panel px-6"
        icon={Target}
        title="No open reqs"
        description="No open reqs match your current filters. Try adjusting the filters above."
      />
    );
  }

  return (
    <div className="glass-panel overflow-hidden">
      {isMobile ? (
        <div className="space-y-2 border-b border-border p-3">
          <LabelTitle className="sr-only">Open requisitions</LabelTitle>
          <div className="flex items-center gap-2">
            <Input
              wrapperClassName="min-w-0 flex-1"
              leadingIcon={Search}
              aria-label="Search open requisitions"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(0); }}
              placeholder="Find a req or name…"
            />
            <ViewButton state={viewState} onClick={() => setViewSheetOpen(true)} />
          </div>
          <ViewStateLine>{viewState}</ViewStateLine>
        </div>
      ) : (
      // The default order (needing attention first) and how to read a
      // benchmark date are in the page's help.
      <div className="px-4 py-3 border-b border-border">
        <div className="flex flex-wrap items-center gap-2">
          <LabelTitle>Open requisitions</LabelTitle>
          <Badge tone="neutral" className="tabular-nums">{reqs.length}</Badge>
        </div>
      </div>
      )}
      <DataTableV2
        columns={columns}
        data={pagedRows}
        keyExtractor={(r) => r.req.req_id}
        sortColumn={sortColumn}
        sortDirection={sortDirection}
        onSort={(column, direction) => { onSort(column, direction); setPage(0); }}
        onRowClick={handleRowClick}
        toolbar={isMobile ? undefined : {
          search: {
            value: query,
            onChange: (value) => { setQuery(value); setPage(0); },
            placeholder: 'Search by title, ID, recruiter, HM…',
          },
        }}
        pagination={{ page: safePage, pageSize: PAGE_SIZE, totalItems: sortedRows.length, onPageChange: setPage }}
        emptyState={
          <EmptyStateV2
            size="sm"
            className="py-0"
            title="No reqs match"
            description={`Nothing matches \u201c${query.trim()}\u201d. Try a title, req ID or name.`}
          />
        }
        minWidth="880px"
        // The View sheet holds a phone's sort, so the cards have no Sort by row.
        mobileCards={{ titleKey: 'req', subtitleKey: 'hm', badgeKey: 'status', primaryKeys: ['candidates', 'daysOpen', 'target'], sortControl: 'none' }}
        caption="Open requisitions, most urgent first"
      />
      {isMobile && (
        <ViewSheet open={viewSheetOpen} onClose={() => setViewSheetOpen(false)} subtitle="On-track plan">
          <ViewSheetSection label="Sort by" labelId="on-track-sheet-sort">
            <Select id="on-track-sheet-sort-select" labelledBy="on-track-sheet-sort" value={isDefaultSort ? DEFAULT_SORT : sortColumn} onChange={chooseSort} options={sortChoices} />
          </ViewSheetSection>
          {!isDefaultSort && phoneSort && (
            <ViewSheetSection label="Order">
              <Segmented<SortDirection>
                fill
                ariaLabel="Order"
                value={sortDirection}
                onChange={direction => { onSort(sortColumn, direction); setPage(0); }}
                options={[{ value: 'asc', label: phoneSort.asc }, { value: 'desc', label: phoneSort.desc }]}
              />
            </ViewSheetSection>
          )}
        </ViewSheet>
      )}
    </div>
  );
}
