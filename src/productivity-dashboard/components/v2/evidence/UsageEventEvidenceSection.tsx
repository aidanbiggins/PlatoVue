/**
 * An organization's product events in the evidence drawer (shape
 * 'usageEvent'): one row per event a staff readout counted, with when it was
 * recorded, which event it was and its fixed codes (an error class, a source,
 * a viewport). The server passes codes only, never free text, so nothing here
 * can carry a person's or a candidate's name.
 */
import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { DataTableV2, type DataTableColumn, type SortDirection } from '../table';
import { LabelTitle } from '../HeadingsV2';
import { useIsMobile } from '../../../hooks/useIsMobile';
import type { EvidenceSectionSpec, UsageEventEvidenceRow } from '../../../types/evidence';

const PAGE_SIZE = 25;
const NO_EVENTS: UsageEventEvidenceRow[] = [];

const codesText = (row: UsageEventEvidenceRow): string => row.codes.map(code => `${code.key}: ${code.value}`).join(' · ');

export function UsageEventEvidenceSection({ spec, sectionId, headerInTitle = false }: {
  spec: EvidenceSectionSpec;
  sectionId: string;
  /** On a phone a lone section's name and count are the drawer title, so its header is for screen readers only (as EvidenceSection). */
  headerInTitle?: boolean;
}) {
  const isMobile = useIsMobile();
  const source = spec.usageEvents ?? NO_EVENTS;
  const [sortColumn, setSortColumn] = useState('at');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [page, setPage] = useState(0);

  const sorted = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    return [...source].sort((a, b) => {
      if (sortColumn === 'at') return dir * (a.at.getTime() - b.at.getTime());
      const text = sortColumn === 'event' ? a.label.localeCompare(b.label) : codesText(a).localeCompare(codesText(b));
      return dir * text || a.at.getTime() - b.at.getTime();
    });
  }, [source, sortColumn, sortDirection]);

  const lastPage = Math.max(0, Math.ceil(sorted.length / PAGE_SIZE) - 1);
  const shownPage = Math.min(page, lastPage);
  const pagination = !isMobile && sorted.length > PAGE_SIZE ? {
    page: shownPage, pageSize: PAGE_SIZE, totalItems: sorted.length, onPageChange: setPage,
  } : undefined;

  const columns: DataTableColumn<UsageEventEvidenceRow>[] = [
    {
      key: 'at', header: spec.dateHeader, sortable: true, width: '28%',
      render: row => (
        <div className="space-y-0.5">
          <p className="tabular-nums">{format(row.at, 'MMM d, yyyy')}</p>
          <p className="text-xs text-muted-foreground tabular-nums">{format(row.at, 'h:mm a')}</p>
        </div>
      ),
    },
    { key: 'event', header: 'Event', sortable: true, width: '30%', render: row => row.label },
    {
      key: 'codes', header: 'Codes', sortable: true, width: '42%',
      render: row => (row.codes.length
        ? <span className="text-xs">{codesText(row)}</span>
        : <span className="text-xs text-muted-foreground">–</span>),
    },
  ];

  return (
    <section id={sectionId} data-evidence-section={spec.key} aria-labelledby={`${sectionId}-title`} className="scroll-mt-4">
      <LabelTitle id={`${sectionId}-title`} className={headerInTitle ? 'sr-only' : 'mb-3 pb-2 border-b border-border/50'}>
        {spec.label} ({source.length.toLocaleString()})
      </LabelTitle>
      {source.length === 0 ? (
        <p className="text-xs text-muted-foreground">No events behind this number.</p>
      ) : (
        <div className="overflow-x-auto scroll-fade-x">
          <DataTableV2
            columns={columns.map(column => ({ ...column, cellClass: 'align-top [overflow-wrap:anywhere]' }))}
            data={isMobile ? sorted : sorted.slice(shownPage * PAGE_SIZE, (shownPage + 1) * PAGE_SIZE)}
            pagination={pagination}
            keyExtractor={row => row.id}
            sortColumn={sortColumn}
            sortDirection={sortDirection}
            onSort={(column, direction) => { setSortColumn(column); setSortDirection(direction); setPage(0); }}
            density="compact"
            noEvidence="Each row is one recorded event: the rows behind the number."
            mobileCards={{ titleKey: 'at', primaryKeys: ['event', 'codes'], mobilePageSize: 10 }}
            caption={`${spec.label}: recorded events, one per row`}
          />
        </div>
      )}
    </section>
  );
}
