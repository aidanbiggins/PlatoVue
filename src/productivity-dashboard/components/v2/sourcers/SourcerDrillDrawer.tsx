/**
 * The rows behind a sourcer tile, cell or line: one sourced application per
 * row with the Greenhouse link, the role, the recruiter, whether it was a
 * prospect, how far it got and how long the first screen took. The role and
 * the recruiter open their pages, and the drawer closes as they do.
 */
import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { GlassDrawer } from '../../common/GlassDrawer';
import { Chip, Input } from '../../common/controls';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { NA, formatDate } from '../format';
import { useTablePagination } from '../../../hooks/useTablePagination';
import { reachedScreen, type SourcedApplicationRow, type SourcedOutcome } from '../../../services/sourcerReportService';
import { CanonicalStage } from '../../../types';
import { candidateRowLabel } from '../../../services/atsLinks';
import { CandidateLabel, CandidateNamesScope } from '../common/CandidateLabel';
import { OverlayEntityLink } from '../OverlayEntityLink';
import { personLineProps, useReportingLinesOn } from '../common/personLine';

type Mask = (v: string, k: 'name') => string;

export interface SourcerDrill {
  title: string;
  description?: string;
  rows: SourcedApplicationRow[];
}

const STAGE_LABEL: Record<CanonicalStage, string> = {
  [CanonicalStage.LEAD]: 'Lead', [CanonicalStage.APPLIED]: 'Applied', [CanonicalStage.SCREEN]: 'Screen', [CanonicalStage.HM_SCREEN]: 'HM screen',
  [CanonicalStage.ONSITE]: 'Onsite', [CanonicalStage.FINAL]: 'Final', [CanonicalStage.OFFER]: 'Offer', [CanonicalStage.HIRED]: 'Hired',
  [CanonicalStage.REJECTED]: 'Rejected', [CanonicalStage.WITHDREW]: 'Withdrew',
};
const OUTCOME_LABEL: Record<SourcedOutcome, { text: string; tone: string }> = {
  active: { text: 'Active', tone: 'text-foreground' },
  hired: { text: 'Hired', tone: 'text-success' },
  rejected: { text: 'Rejected', tone: 'text-destructive' },
  withdrawn: { text: 'Withdrew', tone: 'text-warning' },
  transferred: { text: 'Moved', tone: 'text-muted-foreground' },
};
const STAGE_RANK: Record<CanonicalStage, number> = {
  [CanonicalStage.LEAD]: 0, [CanonicalStage.APPLIED]: 1, [CanonicalStage.SCREEN]: 2, [CanonicalStage.HM_SCREEN]: 3, [CanonicalStage.ONSITE]: 4,
  [CanonicalStage.FINAL]: 5, [CanonicalStage.OFFER]: 6, [CanonicalStage.HIRED]: 7, [CanonicalStage.REJECTED]: -1, [CanonicalStage.WITHDREW]: -1,
};

export function SourcerDrillDrawer({ drill, mask, onClose }: { drill: SourcerDrill | null; mask: Mask; onClose: () => void }) {
  return (
    <GlassDrawer open={drill !== null} title={drill?.title ?? ''} subtitle="Sourcers" description={drill?.description} onClose={onClose} size="lg">
      {drill && <LedgerTable key={drill.title} rows={drill.rows} mask={mask} onLeave={onClose} />}
    </GlassDrawer>
  );
}

/** A hire whose add date the ATS never recorded sorts as the oldest. */
const addedMs = (r: SourcedApplicationRow) => r.addedAt?.getTime() ?? -Infinity;

function LedgerTable({ rows: all, mask, onLeave }: { rows: SourcedApplicationRow[]; mask: Mask; /** Closes the drawer as a name opens its page. */ onLeave: () => void }) {
  const [query, setQuery] = useState('');
  const [prospectsOnly, setProspectsOnly] = useState(false);
  const [unscreenedOnly, setUnscreenedOnly] = useState(false);
  const [sortColumn, setSortColumn] = useState<string>('added');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const linesOn = useReportingLinesOn();

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const kept = all.filter(r => {
      if (prospectsOnly && r.prospect !== true) return false;
      if (unscreenedOnly && (r.outcome !== 'active' || reachedScreen(r))) return false;
      if (!q) return true;
      return [r.reqTitle, r.recruiterName ?? '', r.sourcerName, candidateRowLabel(null, r.candidateId), r.source ?? '', r.fn].join(' ').toLowerCase().includes(q);
    });
    const val = (r: SourcedApplicationRow): number => {
      switch (sortColumn) {
        case 'stage': return r.furthestStage ? STAGE_RANK[r.furthestStage] : -2;
        case 'screen': return r.daysToScreen ?? (r.outcome === 'active' ? 1e9 : -1);
        default: return addedMs(r);
      }
    };
    const dir = sortDirection === 'asc' ? 1 : -1;
    return kept.sort((a, b) => (val(a) - val(b)) * dir || addedMs(b) - addedMs(a));
  }, [all, query, prospectsOnly, unscreenedOnly, sortColumn, sortDirection]);
  const table = useTablePagination(rows);
  const visibleCandidateIds = table.pageRows.map(r => r.candidateId);
  const hired = rows.filter(r => r.outcome === 'hired').length;
  const screened = rows.filter(reachedScreen).length;

  // The drawer is ~700px wide: seven wrapping columns on percentage widths,
  // never a fixed-width strip that overflows the panel.
  const columns: DataTableColumn<SourcedApplicationRow>[] = [
    { key: 'added', header: 'Added', sortable: true, width: '12%', cellClass: 'tabular-nums align-top', render: r => <span className="text-sm text-foreground">{formatDate(r.addedAt)}</span> },
    {
      key: 'candidate', header: 'Candidate', width: '19%', cellClass: 'align-top [overflow-wrap:anywhere]',
      render: r => <CandidateLabel candidateId={r.candidateId} atsCandidateId={r.atsCandidateId} className="text-sm" from="Sourcers" onOpenPage={onLeave} />,
    },
    {
      key: 'role', header: 'Role', width: '27%', cellClass: 'align-top [overflow-wrap:anywhere]',
      render: r => (
        <div>
          <div className="text-sm text-foreground break-words"><OverlayEntityLink kind="role" id={r.reqId} from="Sourcers" onLeave={onLeave}>{r.reqTitle}</OverlayEntityLink></div>
          <div className="text-xs text-muted-foreground break-words">
            {r.recruiterName ? <>recruiter <OverlayEntityLink kind="recruiter" id={r.recruiterId} from="Sourcers" onLeave={onLeave}>{mask(r.recruiterName, 'name')}</OverlayEntityLink></> : 'no recruiter'}{r.source ? ` · ${r.source}` : ''}
          </div>
        </div>
      ),
    },
    { key: 'sourcer', header: 'Sourcer', width: '13%', cellClass: 'align-top [overflow-wrap:anywhere]', render: r => <span className="text-sm text-muted-foreground"><span {...personLineProps(r.sourcerId, linesOn)}>{mask(r.sourcerName, 'name')}</span>{r.prospect === true ? <span className="block text-xs">prospect</span> : null}</span> },
    { key: 'stage', header: 'Furthest', sortable: true, width: '11%', cellClass: 'align-top [overflow-wrap:anywhere]', title: 'Furthest pipeline stage reached', render: r => <span className="text-sm text-foreground">{r.furthestStage ? STAGE_LABEL[r.furthestStage] : NA}</span> },
    { key: 'screen', header: 'To screen', align: 'right', sortable: true, width: '9%', cellClass: 'tabular-nums align-top', title: 'Days from add to the first recruiter screen', render: r => r.daysToScreen !== null ? `${r.daysToScreen}d` : r.outcome === 'active' && !reachedScreen(r) ? <span className="text-warning">not yet</span> : NA },
    { key: 'outcome', header: 'Outcome', width: '9%', cellClass: 'align-top [overflow-wrap:anywhere]', render: r => { const o = OUTCOME_LABEL[r.outcome]; return <span className={`text-sm ${o.tone}`}>{o.text}{r.outcome === 'hired' && r.hiredAt ? <span className="block text-xs text-muted-foreground">{formatDate(r.hiredAt)}</span> : null}</span>; } },
  ];

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground tabular-nums">
        {rows.length} {rows.length === 1 ? 'candidate' : 'candidates'} · {screened} screened · {hired} hired
      </p>
      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <Input leadingIcon={Search} value={query} onChange={e => setQuery(e.target.value)} placeholder="Role, recruiter, sourcer, channel or candidate" aria-label="Filter sourced candidates" wrapperClassName="md:w-80" />
        <div className="flex flex-wrap gap-2">
          <Chip selected={prospectsOnly} onClick={() => setProspectsOnly(v => !v)}>Prospects only</Chip>
          <Chip selected={unscreenedOnly} onClick={() => setUnscreenedOnly(v => !v)}>Not screened yet</Chip>
        </div>
      </div>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">Nothing matches.</p> : (
        <div className="overflow-x-auto scroll-fade-x">
        <CandidateNamesScope candidateIds={visibleCandidateIds}>
        <DataTableV2<SourcedApplicationRow>
          columns={columns.map(c => ({ ...c, headerClass: '!whitespace-normal [&>span]:flex-wrap' }))}
          data={table.pageRows}
          pagination={table.pagination}
          keyExtractor={r => r.candidateId}
          noEvidence="This table is the evidence: one row per record, with the Greenhouse link on each."
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={(c, d) => { setSortColumn(c); setSortDirection(d); }}
          density="compact"
          caption="Sourced candidates"
          rowLabel={r => `${r.reqTitle}, added ${r.addedAt ? formatDate(r.addedAt) : 'on a date not recorded'}`}
          mobileCards={{ titleKey: 'role', primaryKeys: ['added', 'candidate', 'stage', 'outcome'], disclosureLabel: 'Details', mobilePageSize: 10 }}
          minWidth="640px"
        />
        </CandidateNamesScope>
        </div>
      )}
    </div>
  );
}
