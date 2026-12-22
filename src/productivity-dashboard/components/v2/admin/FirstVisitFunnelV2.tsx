/**
 * FirstVisitFunnelV2 — the super-admin Organizations page's First visit view:
 * one row per organization created in the last 90 days and what its people
 * did on their first visits (migration 135, admin_first_visit_funnel).
 *
 * Counts, never rates: small counts make rates misleading. Every count opens
 * the events it was counted from in the shared evidence drawer, and a row
 * opens all of that organization's counted events. The server sends fixed
 * codes only, never an event's free text. Every load is audited server-side.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { Building2 } from 'lucide-react';
import { useAdminFirstVisit } from '../../../hooks/useAdminOrganizations';
import type { FirstVisitEventType, FirstVisitRow } from '../../../services/adminOrganizationsService';
import { usageEventSection } from '../../../services/evidenceRows';
import type { EvidenceSectionSpec } from '../../../types/evidence';
import { FIRST_VISIT_FUNNEL_HELP } from '../../../help/pageHelp';
import { useEvidence } from '../evidence';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { Badge, Notice } from '../../common/controls';

/** Each counted event as the page names it. */
const EVENT_LABELS: Record<FirstVisitEventType, string> = {
  first_run_shown: 'First run',
  sample_data_loaded: 'Example data loaded',
  sample_data_failed: 'Example data failed',
  gh_connect_succeeded: 'Greenhouse connected',
  gh_first_sync_ready: 'First sync ready',
  csv_import_succeeded: 'CSV imported',
  first_value_shown: 'Roles panel shown',
  first_value_opened: 'Roles panel opened',
  session_started: 'Came back',
};
const labelOf = (type: string): string => EVENT_LABELS[type as FirstVisitEventType] ?? type;
const EVENT_ORDER = Object.keys(EVENT_LABELS) as FirstVisitEventType[];

const NOTE = 'Only fixed codes are shown with each event, never free text. Events PlatoVue staff recorded are left out.';
const NA = '–';

const DATE_PARTS = { year: 'numeric', month: 'short', day: 'numeric' } as const;
/** The day in the organization's timezone, the one its return days are read in; UTC when the browser does not know the zone, as the server reads it. */
const formatDateIn = (iso: string, timeZone: string): string => {
  try { return new Date(iso).toLocaleDateString(undefined, { ...DATE_PARTS, timeZone }); } catch { return new Date(iso).toLocaleDateString(undefined, { ...DATE_PARTS, timeZone: 'UTC' }); }
};
const time = (iso: string): number | null => { const t = new Date(iso).getTime(); return Number.isFinite(t) ? t : null; };

type SortKey = 'name' | 'created' | 'confirmed' | 'firstRun' | 'loaded' | 'failed' | 'ghConnected' | 'syncReady' | 'csv' | 'shown' | 'opened' | 'returned';

function sortValue(row: FirstVisitRow, key: SortKey): string | number | null {
  switch (key) {
    case 'name': return row.name;
    case 'created': return time(row.created_at);
    case 'confirmed': return row.creator_email_confirmed === null ? null : row.creator_email_confirmed ? 1 : 0;
    case 'firstRun': return row.first_run_shown;
    case 'loaded': return row.sample_data_loaded;
    case 'failed': return row.sample_data_failed;
    case 'ghConnected': return row.gh_connect_succeeded;
    case 'syncReady': return row.gh_first_sync_minutes;
    case 'csv': return row.csv_import_succeeded;
    case 'shown': return row.first_value_shown;
    case 'opened': return row.first_value_opened;
    case 'returned': return row.return_days;
    default: return null;
  }
}

/** Newest organization first, as the server sends them. */
const defaultOrder = (a: FirstVisitRow, b: FirstVisitRow): number => (time(b.created_at) ?? 0) - (time(a.created_at) ?? 0);

/** A count that opens its rows; a 0 has none and stays plain. */
function CountCell({ count, label, onOpen, children }: { count: number; label: string; onOpen: () => void; children?: React.ReactNode }) {
  if (count === 0) return <span className="tabular-nums text-muted-foreground">0</span>;
  return (
    <button
      type="button"
      aria-label={label}
      onClick={event => { event.stopPropagation(); onOpen(); }}
      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-end rounded-md px-1 tabular-nums text-foreground underline-offset-4 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      {children ?? count.toLocaleString()}
    </button>
  );
}

export function FirstVisitFunnelV2() {
  const load = useAdminFirstVisit(true);
  const { openEvidence } = useEvidence();
  const [sort, setSort] = useState<{ column: SortKey; direction: SortDirection } | null>(null);

  const rows = useMemo(() => (load.status === 'ready' ? load.data : []), [load]);
  const visible = useMemo(() => {
    if (!sort) return [...rows].sort(defaultOrder);
    const dir = sort.direction === 'asc' ? 1 : -1;
    return [...rows].sort((x, y) => {
      const a = sortValue(x, sort.column); const b = sortValue(y, sort.column);
      if (a === null && b === null) return defaultOrder(x, y);
      if (a === null) return 1;
      if (b === null) return -1;
      const cmp = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
      return (cmp || defaultOrder(x, y)) * dir;
    });
  }, [rows, sort]);

  /** A type's counted events; `firstOnly` keeps the earliest, the one a minutes figure is measured from. */
  const sectionOf = useCallback((row: FirstVisitRow, type: FirstVisitEventType, firstOnly: boolean): EvidenceSectionSpec => {
    const events = row.events.filter(event => event.type === type);
    const first = events.reduce<typeof events>((kept, event) => (kept.length && kept[0].at <= event.at ? kept : [event]), []);
    return usageEventSection(type, EVENT_LABELS[type], firstOnly ? first : events, labelOf);
  }, []);

  const openTypes = useCallback((row: FirstVisitRow, title: string, types: FirstVisitEventType[], firstOnly = false) => {
    const returns = types.length === 1 && types[0] === 'session_started';
    const created = formatDateIn(row.created_at, row.timezone);
    openEvidence({
      title: `${row.name} · ${title}`,
      description: returns
        ? `First session of each later calendar day within 7 days of ${created}, in ${row.timezone}.`
        : firstOnly
          ? 'The first Greenhouse connect and the first sync ready the minutes are measured between.'
          : `Events recorded since the organization was created on ${created}.`,
      sections: types.map(type => sectionOf(row, type, firstOnly)),
      note: NOTE,
    });
  }, [openEvidence, sectionOf]);

  const openRow = useCallback((row: FirstVisitRow) => {
    const types = EVENT_ORDER.filter(type => row.events.some(event => event.type === type));
    openTypes(row, 'First visit', types);
  }, [openTypes]);

  const columns = useMemo<DataTableColumn<FirstVisitRow>[]>(() => {
    const count = (key: SortKey, header: string, type: FirstVisitEventType, value: (row: FirstVisitRow) => number): DataTableColumn<FirstVisitRow> => ({
      key, header, align: 'right', sortable: true,
      render: row => <CountCell count={value(row)} label={`${row.name}: ${EVENT_LABELS[type]}, ${value(row)}`} onOpen={() => openTypes(row, EVENT_LABELS[type], [type])} />,
    });
    return [
      {
        key: 'name', header: 'Organization', sortable: true,
        render: row => (
          <span className="inline-flex items-center gap-2">
            <span className="text-sm font-medium text-foreground">{row.name}</span>
            {row.deleted_at && <Badge tone="neutral">deleted</Badge>}
          </span>
        ),
      },
      { key: 'created', header: 'Created', sortable: true, render: row => <span className="tabular-nums text-muted-foreground">{formatDateIn(row.created_at, row.timezone)}</span> },
      {
        key: 'confirmed', header: 'Email confirmed', sortable: true,
        render: row => (row.creator_email_confirmed === null
          ? <span className="text-muted-foreground" title="No creator recorded">{NA}<span className="sr-only">No creator recorded</span></span>
          : <span className={row.creator_email_confirmed ? 'text-foreground' : 'text-muted-foreground'}>{row.creator_email_confirmed ? 'Yes' : 'No'}</span>),
      },
      {
        key: 'firstRun', header: 'First run', align: 'right', sortable: true,
        render: row => (row.first_run_shown === null
          ? <span className="text-muted-foreground" title="Not counted with Greenhouse connected">{NA}<span className="sr-only">Not counted with Greenhouse connected</span></span>
          : <CountCell count={row.first_run_shown} label={`${row.name}: ${EVENT_LABELS.first_run_shown}, ${row.first_run_shown}`} onOpen={() => openTypes(row, EVENT_LABELS.first_run_shown, ['first_run_shown'])} />),
      },
      count('loaded', 'Example loaded', 'sample_data_loaded', row => row.sample_data_loaded),
      {
        key: 'failed', header: 'Example failed', align: 'right', sortable: true,
        render: row => (
          <span className="inline-flex flex-col items-end">
            <CountCell count={row.sample_data_failed} label={`${row.name}: ${EVENT_LABELS.sample_data_failed}, ${row.sample_data_failed}`} onOpen={() => openTypes(row, EVENT_LABELS.sample_data_failed, ['sample_data_failed'])} />
            {row.sample_data_failed_classes.length > 0 && <span className="text-xs text-muted-foreground">{row.sample_data_failed_classes.join(', ')}</span>}
          </span>
        ),
      },
      count('ghConnected', 'Greenhouse', 'gh_connect_succeeded', row => row.gh_connect_succeeded),
      {
        key: 'syncReady', header: 'Sync ready', align: 'right', sortable: true,
        render: row => (row.gh_first_sync_minutes === null
          ? <span className="text-muted-foreground">{NA}</span>
          : (
            <CountCell count={1} label={`${row.name}: first sync ready ${row.gh_first_sync_minutes} minutes after connecting`} onOpen={() => openTypes(row, 'Sync ready', ['gh_connect_succeeded', 'gh_first_sync_ready'], true)}>
              {row.gh_first_sync_minutes.toLocaleString()} min
            </CountCell>
          )),
      },
      count('csv', 'CSV', 'csv_import_succeeded', row => row.csv_import_succeeded),
      count('shown', 'Roles shown', 'first_value_shown', row => row.first_value_shown),
      count('opened', 'Roles opened', 'first_value_opened', row => row.first_value_opened),
      {
        key: 'returned', header: 'Came back', align: 'right', sortable: true,
        render: row => (
          <CountCell count={row.return_days} label={`${row.name}: came back on ${row.return_days} later day${row.return_days === 1 ? '' : 's'}`} onOpen={() => openTypes(row, EVENT_LABELS.session_started, ['session_started'])}>
            {row.return_days.toLocaleString()} d
          </CountCell>
        ),
      },
    ];
  }, [openTypes]);

  return (
    <section className="glass-panel p-4 md:p-5" aria-labelledby="first-visit-title">
      <SectionHeaderV2 title="First visit" titleId="first-visit-title" help={FIRST_VISIT_FUNNEL_HELP} />
      {load.status === 'loading' ? (
        <div role="status" aria-label="Loading first visits"><TableSkeletonV2 rows={4} /></div>
      ) : load.status === 'error' ? (
        <Notice tone="warning" role="alert">We couldn&rsquo;t load first visits. Try again in a moment.</Notice>
      ) : visible.length === 0 ? (
        <EmptyStateV2 icon={Building2} title="No new organizations" description="None were created in the last 90 days." />
      ) : (
        <DataTableV2
          columns={columns}
          data={visible}
          keyExtractor={row => row.organization_id}
          sortColumn={sort?.column ?? ''}
          sortDirection={sort?.direction ?? 'desc'}
          onSort={(column, direction) => setSort({ column: column as SortKey, direction })}
          onRowClick={openRow}
          rowLabel={row => `${row.name}: open its first-visit events`}
          minWidth="1180px"
          caption="Organizations created in the last 90 days and their first visits"
          mobileCards={{ titleKey: 'name', subtitleKey: 'created', primaryKeys: ['loaded', 'shown', 'returned'], defaultSortLabel: 'Newest organization first' }}
        />
      )}
    </section>
  );
}

export default FirstVisitFunnelV2;
