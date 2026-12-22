/**
 * OrganizationsInternalV2 — the super-admin list of every organization in
 * PlatoVue and what each has connected: members, Greenhouse and its last sync,
 * data size, window and timezone, the benchmark and people-names settings,
 * connector (Claude) activity and when its snapshot was last built.
 *
 * Aggregates only: no requisition title, no candidate row, no person's name.
 * Every load of this page is logged server-side (admin_audit), as the
 * Benchmarks staff page is.
 *
 * A switch under the header moves between this list and the editor for the
 * onboarding emails' wording (OnboardingEmailsAdminV2), on a phone too: a
 * switch between whole views is never a ⋯ item.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Building2, Search } from 'lucide-react';
import { useAuth } from '../../../../contexts/AuthContext';
import { useAdminOrganizations } from '../../../hooks/useAdminOrganizations';
import { useIsMobile } from '../../../hooks/useIsMobile';
import type { OrganizationOverviewRow } from '../../../services/adminOrganizationsService';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { SubViewHeader } from '../SubViewHeader';
import { EmptyStateV2 } from '../EmptyStateV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import type { HelpContent } from '../../common/HelpDrawer';
import { Badge, Input, Notice, Select, Toggle, ViewSwitch } from '../../common/controls';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from '../common/ViewSheet';
import { OnboardingEmailsAdminV2 } from './OnboardingEmailsAdminV2';
import { FirstVisitFunnelV2 } from './FirstVisitFunnelV2';
import { NO_VALUE, relativeComputed } from '../benchmarks/benchmarkFormat';
import { FIRST_VISIT_FUNNEL_HELP } from '../../../help/pageHelp';
import { helpText } from '../../../help/panelHelp';

const ORGANIZATIONS_HELP: HelpContent = {
  whatYouSee:
    `Every organization in PlatoVue, one row each: members and admins, whether Greenhouse is connected and when it last synced, how much data it holds, its data window and timezone, its benchmark and people-names settings, and its Claude connector activity. First visit: ${helpText(FIRST_VISIT_FUNNEL_HELP)} Onboarding emails holds the wording of the emails a new workspace's creator gets, and of the one the admin who connects Greenhouse gets when the first sync is in; Send me a test mails the saved wording to your own email only, and nothing is recorded as sent to a workspace.`,
  howItWorks:
    'The server counts each organization and returns totals only. No requisition title, candidate row or person name is read or shown. Every view of this page is logged.',
  whatToLookFor: [
    'A Greenhouse connection with an old last sync',
    'Organizations with data but no connector calls',
    'A snapshot that has not been built lately',
  ],
  watchOutFor: [
    'Counts are totals the server computed; there are no rows behind them to open',
    'Deleted organizations are hidden until you turn on Show deleted',
  ],
};

const NO_EVIDENCE = 'Other companies’ rows are never shown. Each number is an aggregate the server computed; it has no requisition or candidate rows to open.';

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const formatCount = (n: number): string => (n === 0 ? '0' : compact.format(n));
const formatDate = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const time = (iso: string | null): number | null => (iso ? new Date(iso).getTime() : null);

type SortKey = 'name' | 'created' | 'members' | 'greenhouse' | 'data' | 'window' | 'timezone' | 'benchmarks' | 'names' | 'connector' | 'snapshot';

function sortValue(row: OrganizationOverviewRow, key: SortKey): string | number | null {
  switch (key) {
    case 'name': return row.name;
    case 'created': return time(row.created_at);
    case 'members': return row.members;
    case 'greenhouse': return row.has_greenhouse ? (time(row.greenhouse_last_sync) ?? 0) : null;
    case 'data': return row.requisitions + row.candidates + row.events;
    case 'window': return row.data_window_days;
    case 'timezone': return row.timezone;
    case 'benchmarks': return row.benchmarks_opt_in ? 1 : 0;
    case 'names': return row.mcp_show_people_names ? 1 : 0;
    case 'connector': return time(row.mcp_last_call);
    case 'snapshot': return time(row.mcp_snapshot_built_at);
    default: return null;
  }
}

/** A phone's orders, in words: the default, then each column both ways. */
const DEFAULT_ORDER_LABEL = 'Most recent connector call first';
const PHONE_SORTS: Array<{ value: string; label: string }> = [
  { value: 'default', label: DEFAULT_ORDER_LABEL },
  { value: 'name:asc', label: 'Name, A to Z' },
  { value: 'name:desc', label: 'Name, Z to A' },
  { value: 'created:desc', label: 'Newest organization first' },
  { value: 'created:asc', label: 'Oldest organization first' },
  { value: 'members:desc', label: 'Most members first' },
  { value: 'members:asc', label: 'Fewest members first' },
  { value: 'greenhouse:desc', label: 'Latest Greenhouse sync first' },
  { value: 'greenhouse:asc', label: 'Oldest Greenhouse sync first' },
  { value: 'data:desc', label: 'Most data first' },
  { value: 'data:asc', label: 'Least data first' },
  { value: 'window:desc', label: 'Longest data window first' },
  { value: 'window:asc', label: 'Shortest data window first' },
  { value: 'timezone:asc', label: 'Timezone, A to Z' },
  { value: 'timezone:desc', label: 'Timezone, Z to A' },
  { value: 'benchmarks:desc', label: 'Benchmark sharing on first' },
  { value: 'benchmarks:asc', label: 'Benchmark sharing off first' },
  { value: 'names:desc', label: 'People names on first' },
  { value: 'names:asc', label: 'People names off first' },
  { value: 'connector:desc', label: 'Latest connector call first' },
  { value: 'connector:asc', label: 'Oldest connector call first' },
  { value: 'snapshot:desc', label: 'Latest snapshot first' },
  { value: 'snapshot:asc', label: 'Oldest snapshot first' },
];

/** A label joined into the state line: only its first word lowercased ("Name, A to Z" → "name, A to Z"). */
const lowerFirst = (text: string) => (/^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text);

/** Default order: most recent connector call first, then newest organization. */
function defaultOrder(a: OrganizationOverviewRow, b: OrganizationOverviewRow): number {
  const call = (time(b.mcp_last_call) ?? -Infinity) - (time(a.mcp_last_call) ?? -Infinity);
  if (call !== 0) return call;
  return (time(b.created_at) ?? 0) - (time(a.created_at) ?? 0);
}

function OrganizationsList({ isSuperAdmin, switcher }: { isSuperAdmin: boolean; switcher: React.ReactNode }) {
  const load = useAdminOrganizations(isSuperAdmin);
  const phone = useIsMobile();
  const [showDeleted, setShowDeleted] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ column: SortKey; direction: SortDirection } | null>(null);
  // A phone: Show deleted and the sort live in one View sheet beside the
  // search, and one line under it says how the list is set.
  const [sheetOpen, setSheetOpen] = useState(false);
  useEffect(() => { if (!phone) setSheetOpen(false); }, [phone]);

  const all = useMemo(() => (load.status === 'ready' ? load.data : []), [load]);
  const live = useMemo(() => all.filter(r => !r.deleted_at), [all]);
  const deleted = useMemo(() => all.filter(r => !!r.deleted_at), [all]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const base = (showDeleted ? all : live).filter(r => !needle || r.name.toLowerCase().includes(needle));
    if (!sort) return [...base].sort(defaultOrder);
    const dir = sort.direction === 'asc' ? 1 : -1;
    return [...base].sort((x, y) => {
      const a = sortValue(x, sort.column); const b = sortValue(y, sort.column);
      if (a === null && b === null) return defaultOrder(x, y);
      if (a === null) return 1;
      if (b === null) return -1;
      const cmp = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
      return (cmp || defaultOrder(x, y)) * dir;
    });
  }, [all, live, showDeleted, query, sort]);

  const columns = useMemo<DataTableColumn<OrganizationOverviewRow>[]>(() => [
    {
      key: 'name', header: 'Organization', sortable: true,
      render: row => (
        <span className="inline-flex items-center gap-2">
          <span className="text-sm font-medium text-foreground">{row.name}</span>
          {row.deleted_at && <Badge tone="neutral">deleted</Badge>}
        </span>
      ),
    },
    { key: 'created', header: 'Created', sortable: true, render: row => <span className="text-muted-foreground tabular-nums">{formatDate(row.created_at)}</span> },
    {
      key: 'members', header: 'Members', align: 'right', sortable: true,
      render: row => (
        <span className="tabular-nums">
          <span className="text-foreground">{row.members}</span>
          <span className="text-muted-foreground"> · {row.admins} admin{row.admins === 1 ? '' : 's'}</span>
        </span>
      ),
    },
    {
      key: 'greenhouse', header: 'Greenhouse', sortable: true,
      render: row => row.has_greenhouse
        ? <span><span className="text-foreground">Connected</span><span className="text-muted-foreground"> · last sync {relativeComputed(row.greenhouse_last_sync)}</span></span>
        : <span className="text-muted-foreground">Not connected</span>,
    },
    {
      key: 'data', header: 'Data', align: 'right', sortable: true,
      render: row => (
        <span className="tabular-nums text-foreground">
          {formatCount(row.requisitions)} <span className="text-muted-foreground">reqs ·</span> {formatCount(row.candidates)} <span className="text-muted-foreground">candidates ·</span> {formatCount(row.events)} <span className="text-muted-foreground">events</span>
        </span>
      ),
    },
    { key: 'window', header: 'Window', align: 'right', sortable: true, render: row => <span className="tabular-nums text-foreground">{row.data_window_days === null ? 'all' : `${row.data_window_days} d`}</span> },
    { key: 'timezone', header: 'Timezone', sortable: true, render: row => <span className={row.timezone ? 'text-foreground' : 'text-muted-foreground'}>{row.timezone ?? 'UTC (unset)'}</span> },
    { key: 'benchmarks', header: 'Benchmarks', sortable: true, render: row => <span className={row.benchmarks_opt_in ? 'text-foreground' : 'text-muted-foreground'}>{row.benchmarks_opt_in ? 'Opted in' : 'Off'}</span> },
    { key: 'names', header: 'People names', sortable: true, render: row => <span className={row.mcp_show_people_names ? 'text-foreground' : 'text-muted-foreground'}>{row.mcp_show_people_names ? 'On' : 'Off'}</span> },
    {
      key: 'connector', header: 'Connector', align: 'right', sortable: true,
      render: row => row.mcp_last_call
        ? <span className="tabular-nums"><span className="text-foreground">{row.mcp_calls_30d} in 30 d</span><span className="text-muted-foreground"> · {relativeComputed(row.mcp_last_call)}</span></span>
        : <span className="text-muted-foreground">Never</span>,
    },
    { key: 'snapshot', header: 'Snapshot', align: 'right', sortable: true, render: row => <span className="text-muted-foreground">{row.mcp_snapshot_built_at ? relativeComputed(row.mcp_snapshot_built_at) : NO_VALUE}</span> },
  ], []);

  if (!isSuperAdmin) {
    return <EmptyStateV2 className="glass-panel px-6" icon={Building2} title="Not available" description="This page is for PlatoVue staff." />;
  }
  // The header and the audit note sit above every state; the audit row is
  // written on every call, as on the Benchmarks page. A phone says it once,
  // quietly, under the list, so the organizations come first.
  const auditNote = phone ? null : <Notice tone="neutral" role="none" compact>Every view of this page is logged.</Notice>;
  const auditLine = phone ? <p className="px-1 text-xs text-muted-foreground">Every view of this page is logged.</p> : null;
  if (load.status === 'loading') {
    return (
      <div className="space-y-4">
        <SubViewHeader title="Organizations" navId="tab:organizations" helpContent={ORGANIZATIONS_HELP} />
        {switcher}
        {auditNote}
        <div role="status" aria-label="Loading organizations"><TableSkeletonV2 rows={6} /></div>
        {auditLine}
      </div>
    );
  }
  if (load.status === 'error') {
    return (
      <div className="space-y-4">
        <SubViewHeader title="Organizations" navId="tab:organizations" helpContent={ORGANIZATIONS_HELP} />
        {switcher}
        {auditNote}
        <Notice tone="warning" role="alert">We couldn&rsquo;t load organizations. Try again in a moment.</Notice>
        {auditLine}
      </div>
    );
  }

  const sortChoice = sort ? `${sort.column}:${sort.direction}` : 'default';
  const sortWords = PHONE_SORTS.find(o => o.value === sortChoice)?.label ?? DEFAULT_ORDER_LABEL;
  const viewState = `${live.length} live · ${deleted.length} deleted, ${showDeleted ? 'shown' : 'hidden'} · ${lowerFirst(sortWords)}`;
  const search = (
    <Input
      type="search"
      leadingIcon={Search}
      wrapperClassName={phone ? 'min-w-0 flex-1' : 'w-full md:w-72'}
      aria-label="Search organizations"
      placeholder="Search by name"
      value={query}
      onChange={e => setQuery(e.target.value)}
    />
  );

  return (
    <div className="space-y-4">
      <SubViewHeader
        title="Organizations"
        navId="tab:organizations"
        // The counts; that every view is logged is the audit notice's to say, once.
        notice={<p className="text-xs text-muted-foreground">{live.length} live organization{live.length === 1 ? '' : 's'} · {deleted.length} deleted</p>}
        // A phone says the counts once, in the line under the search.
        phoneNotice={null}
        helpContent={ORGANIZATIONS_HELP}
      />
      {switcher}
      {auditNote}
      {phone ? (
        // One control row (search and View), then the line saying how the
        // list is set; it keeps two lines' room, so a choice never moves the list.
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            {search}
            <ViewButton state={viewState} onClick={() => setSheetOpen(true)} />
          </div>
          <ViewStateLine>{viewState}</ViewStateLine>
        </div>
      ) : (
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        {search}
        <label className="inline-flex min-h-[44px] items-center gap-3 text-sm text-foreground">
          <Toggle checked={showDeleted} onChange={setShowDeleted} aria-label="Show deleted organizations" />
          <span>Show deleted</span>
        </label>
      </div>
      )}
      {visible.length === 0 ? (
        query.trim() ? (
          <EmptyStateV2 className="glass-panel px-6" icon={Building2} title="No organizations match" description="Try another name." />
        ) : live.length === 0 && !showDeleted ? (
          <EmptyStateV2 className="glass-panel px-6" icon={Building2} title="No organizations yet" description="Organizations appear here when someone signs up or is invited." />
        ) : (
          <EmptyStateV2 className="glass-panel px-6" icon={Building2} title="No organizations match" description="Nothing to show." />
        )
      ) : (
        <DataTableV2
          columns={columns}
          data={visible}
          keyExtractor={row => row.organization_id}
          sortColumn={sort?.column ?? ''}
          sortDirection={sort?.direction ?? 'desc'}
          onSort={(column, direction) => setSort({ column: column as SortKey, direction })}
          noEvidence={NO_EVIDENCE}
          minWidth="1120px"
          caption="Organizations and what each has connected"
          mobileCards={{ titleKey: 'name', primaryKeys: ['members', 'greenhouse', 'connector'], defaultSortLabel: DEFAULT_ORDER_LABEL, sortControl: phone ? 'none' : 'inline' }}
        />
      )}
      {auditLine}
      {phone && (
        <ViewSheet open={sheetOpen} onClose={() => setSheetOpen(false)} subtitle="Organizations">
          <ViewSheetSection label="Show">
            {/* The whole row takes the tap. */}
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm text-foreground">
              <span id="organizations-sheet-deleted">Show deleted organizations</span>
              <Toggle checked={showDeleted} onChange={setShowDeleted} aria-labelledby="organizations-sheet-deleted" />
            </label>
          </ViewSheetSection>
          <ViewSheetSection label="Sort by" labelId="organizations-sheet-sort">
            <Select
              id="organizations-sheet-sort-select"
              labelledBy="organizations-sheet-sort"
              value={sortChoice}
              onChange={value => {
                if (value === 'default') { setSort(null); return; }
                const [column, direction] = value.split(':');
                setSort({ column: column as SortKey, direction: direction as SortDirection });
              }}
              options={PHONE_SORTS}
            />
          </ViewSheetSection>
        </ViewSheet>
      )}
    </div>
  );
}

type View = 'organizations' | 'first-visit' | 'emails';
const VIEW_OPTIONS: { value: View; label: string }[] = [
  { value: 'organizations', label: 'Organizations' },
  { value: 'first-visit', label: 'First visit' },
  { value: 'emails', label: 'Onboarding emails' },
];

export function OrganizationsInternalV2() {
  const { userRole } = useAuth();
  const isSuperAdmin = userRole === 'super_admin';
  const [view, setView] = useState<View>('organizations');
  // One visible switch under the question, on a phone too; three names do
  // not fit one row at 360px, so a phone picks them from a list. From 768px
  // it is the same Segmented as before.
  const switcher = <ViewSwitch ariaLabel="Organizations page view" label="View" options={VIEW_OPTIONS} value={view} onChange={setView} />;
  if (isSuperAdmin && view === 'first-visit') {
    // Loaded only while this view is open, so the list's loads write no extra audit row.
    return (
      <div className="space-y-4">
        <SubViewHeader title="Organizations" navId="tab:organizations" helpContent={ORGANIZATIONS_HELP} />
        {switcher}
        <Notice tone="neutral" role="none" compact>Every view of this page is logged.</Notice>
        <FirstVisitFunnelV2 />
      </div>
    );
  }
  if (isSuperAdmin && view === 'emails') {
    return (
      <div className="space-y-4">
        <SubViewHeader title="Organizations" navId="tab:organizations" helpContent={ORGANIZATIONS_HELP} />
        {switcher}
        <OnboardingEmailsAdminV2 />
      </div>
    );
  }
  return <OrganizationsList isSuperAdmin={isSuperAdmin} switcher={switcher} />;
}

export default OrganizationsInternalV2;
