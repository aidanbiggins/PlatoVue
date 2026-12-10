/**
 * From where: the channels past hires for roles like this came through, each
 * channel's hires per 100 candidates, and the candidates each must supply for
 * its share of this plan. A description of history, not an optimized mix.
 * Plus the reqs the estimate is based on, every one opening its hires.
 */

import React, { useMemo, useState } from 'react';
import type { BlueprintComparable, BlueprintPlan, BlueprintSourceRow } from '../../../services/blueprint/blueprintPlan';
import { PanelTitle } from '../HeadingsV2';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { formatShortDay } from './blueprintParams';
import { EntityLink } from '../common/EntityLink';
import { NA } from '../format';
import { useMounted } from './motion';
import { CHART_COLORS, getSourceColor } from '../../../chartColors';


/**
 * Each shown channel's colour: the app's colour for that channel (getSourceColor),
 * so a channel looks the same here as on Source mix. Two channels that share one
 * (the two Applied channels, University and Unknown) would read as one segment,
 * so a later one takes the first chart colour no channel shown here uses yet.
 */
export function channelColors(sources: string[]): Array<{ className?: string; style?: React.CSSProperties }> {
  const own = sources.map(getSourceColor);
  const taken = new Set<string>();
  return own.map(color => {
    const pick = taken.has(color) ? CHART_COLORS.find(c => !taken.has(c) && !own.includes(c)) ?? CHART_COLORS.find(c => !taken.has(c)) ?? color : color;
    taken.add(pick);
    return { style: { backgroundColor: pick } };
  });
}

export function BlueprintSources({ plan, onOpenSource }: { plan: BlueprintPlan; onOpenSource: (row: BlueprintSourceRow) => void }) {
  const shown = plan.sources.slice(0, 5);
  const rest = plan.sources.slice(5);
  const restHires = rest.reduce((n, s) => n + s.pastHires, 0);
  const total = Math.max(1, plan.sources.reduce((n, s) => n + s.pastHires, 0));
  const mounted = useMounted();
  const colors = channelColors(shown.map(s => s.source));
  return (
    <section aria-label="From where" className="glass-panel p-5 md:p-6">
      <PanelTitle>From where</PanelTitle>
      {plan.sources.length === 0 ? (
        <p className="mt-5 text-sm text-muted-foreground">No past hire in this cohort has a channel on record.</p>
      ) : (
        <>
          <div className="mt-5 flex h-3 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            {shown.map((s, i) => <div key={s.source} className={`bp-fill ${colors[i].className ?? ''}`} style={{ ...colors[i].style, width: mounted ? `${(s.pastHires / total) * 100}%` : '0%' }} />)}
            {restHires > 0 && <div className="bp-fill bg-muted-foreground/40" style={{ width: mounted ? `${(restHires / total) * 100}%` : '0%' }} />}
          </div>
          <div className="mt-4 flex justify-between text-xs text-muted-foreground"><span>Channel</span><span>Candidates needed</span></div>
          <ul className="mt-1 divide-y divide-border/60">
            {shown.map((s, i) => (
              <li key={s.source} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-2.5">
                <span className={`h-2.5 w-2.5 rounded-full ${colors[i].className ?? ''}`} style={colors[i].style} aria-hidden="true" />
                <button type="button" onClick={() => onOpenSource(s)} className="min-h-[44px] min-w-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0">
                  <span className="block truncate text-sm font-medium text-foreground underline decoration-dotted underline-offset-4">{s.source}</span>
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {s.pastHires} of {total} hires ({Math.round(s.share * 100)}%){s.hireRate !== null ? ` · ${(s.hireRate * 100).toFixed(s.hireRate < 0.1 ? 1 : 0)} hires per 100 candidates` : ' · too few candidates for a rate'}
                  </span>
                </button>
                <span className="text-right text-sm tabular-nums text-foreground">
                  {s.candidatesNeeded !== null ? <span className="font-semibold">{s.candidatesNeeded.toLocaleString()}</span> : <span className="text-xs text-muted-foreground" title="Fewer candidates on record than a rate needs">too few to size</span>}
                </span>
              </li>
            ))}
          </ul>
          {rest.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{rest.length === 1 ? `1 more channel: ${restHires} ${restHires === 1 ? 'hire' : 'hires'}.` : `${rest.length} more channels: ${restHires} hires between them.`}</p>}
        </>
      )}
    </section>
  );
}

type Row = BlueprintComparable & { title: string; manager: string; openingAfterApplied?: boolean };

export function BlueprintComparables({ rows, onOpen }: { rows: Row[]; onOpen: (row: Row) => void }) {
  const [sortColumn, setSortColumn] = useState('lastHire');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => {
    const value = (r: Row): number | string => sortColumn === 'title' ? r.title : sortColumn === 'hires' ? r.hires : sortColumn === 'days' ? r.medianFillDays : sortColumn === 'manager' ? r.manager : r.lastHireMs;
    return [...rows].sort((a, b) => {
      const x = value(a), y = value(b);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return sortDirection === 'asc' ? c : -c;
    });
  }, [rows, sortColumn, sortDirection]);
  const pageSize = 10;
  const paged = sorted.slice(page * pageSize, page * pageSize + pageSize);
  const columns: DataTableColumn<Row>[] = [
    { key: 'title', header: 'Role', sortable: true, width: '34%', render: r => (
      <span className="block">
        <span className="line-clamp-2 text-sm text-foreground" title={r.title}><EntityLink kind="role" id={r.reqId} from="Hiring blueprint">{r.title}</EntityLink></span>
        {r.openingAfterApplied && <span className="block text-xs text-muted-foreground">Counted from the application: the opening came later</span>}
      </span>
    ) },
    { key: 'hires', header: 'Hires', sortable: true, align: 'right', width: '7%', render: r => <span className="tabular-nums">{r.hires}</span> },
    { key: 'days', header: 'Days to fill', sortable: true, align: 'right', width: '10%', render: r => <span className="tabular-nums">{r.medianFillDays}</span> },
    { key: 'sources', header: 'Channels', render: r => <span className="text-xs text-muted-foreground">{r.sources.join(', ')}</span> },
    { key: 'manager', header: 'Hiring manager', sortable: true, render: r => <span className="text-sm">{r.manager === NA ? r.manager : <EntityLink kind="hm" id={r.hiringManagerId} from="Hiring blueprint">{r.manager}</EntityLink>}</span> },
    { key: 'lastHire', header: 'Last hire', sortable: true, align: 'right', render: r => <span className="tabular-nums text-muted-foreground">{formatShortDay(new Date(r.lastHireMs))}</span> },
  ];
  return (
    <section aria-label="Reqs this is based on" className="glass-panel p-5 md:p-6">
      <PanelTitle className="mb-4">The reqs this is based on</PanelTitle>
      <DataTableV2<Row>
        columns={columns}
        data={paged}
        keyExtractor={r => r.reqId}
        sortColumn={sortColumn}
        sortDirection={sortDirection}
        onSort={(c, d) => { setSortColumn(c); setSortDirection(d); setPage(0); }}
        onRowClick={onOpen}
        density="compact"
        caption="Past roles in the cohort, with their hires and days to fill"
        rowLabel={r => r.title}
        pagination={{ page, pageSize, totalItems: rows.length, onPageChange: setPage }}
        mobileCards={{ titleKey: 'title', primaryKeys: ['hires', 'days', 'lastHire'], mobilePageSize: 0 }}
        minWidth="640px"
      />
    </section>
  );
}
