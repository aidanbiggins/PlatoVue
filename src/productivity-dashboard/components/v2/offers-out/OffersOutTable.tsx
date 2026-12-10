/**
 * The offers still out, one row each: who, the role and its owners, how long
 * it has been out, the start date and when it lapses, the chance it is
 * accepted, and who is behind it on the role. Soonest to lapse first, so the
 * top of the list is the one to chase today. A row opens that offer in the
 * Outstanding offers drawer, with the role's openings and its links.
 *
 * Command Center shows the first few and links to the rest; the Offers page
 * shows them all. Both sort the whole list, then cut.
 */

import React, { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { Button } from '../../common/controls';
import { CandidateLabel, CandidateNamesScope } from '../common/CandidateLabel';
import { EntityLink } from '../common/EntityLink';
import { NA } from '../format';
import { useMask } from '../../../contexts/DataMaskingContext';
import { backupsNote, daysOut, daysToExpiry } from '../../../services/outstandingOffersService';
import type { PerOfferPrediction, RateDimension } from '../../../services/expectedHiresService';
import { candidateRowLabel } from '../../../services/atsLinks';
import type { EvidenceRow } from '../../../types/evidence';
import type { OfferOwners } from './useOffersOut';

const shortDate = (date: Date | null | undefined) => (date ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null);
/** Whose decided offers set the chance, short enough for one line under it (the Expected from offers drawer says it in full). */
const BASIS: Record<RateDimension, string> = {
  hm_level: 'HM at this level', hm: 'this HM', function_level: 'role at this level', function: 'this role',
  recruiter: 'this recruiter', region: 'this region', overall: 'whole org', none: 'no history',
};
const days = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'day' : 'days'}`;

interface OfferLine {
  key: string;
  row: EvidenceRow;
  daysOut: number | null;
  daysLeft: number | null;
  odds: PerOfferPrediction | null;
  backups: number;
}

/** Nulls last whichever way the column runs: an offer with no expiry is never the most urgent, nor the least. */
function compareNullable(a: number | null, b: number | null, dir: number): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return dir * (a - b);
}

interface OffersOutTableProps {
  rows: EvidenceRow[];
  odds: Map<string, PerOfferPrediction>;
  /** Opens one offer in the Outstanding offers drawer. */
  onOpenOffer: (candidateId: string) => void;
  /** Show only the first this-many in the chosen order; the rest are one click away. */
  limit?: number;
  /** Opens every offer in the drawer; shown when `limit` cuts the list. */
  onSeeAll?: () => void;
  loading?: boolean;
  /** Each offer's recruiter and hiring manager ids (useOffersOut's owners), so their names open their pages. */
  owners?: Map<string, OfferOwners>;
  /** This page's name, for the Back on a page a name opens. */
  from?: string;
}

export function OffersOutTable({ rows, odds, onOpenOffer, limit, onSeeAll, loading, owners, from }: OffersOutTableProps) {
  const { mask } = useMask();
  const [sort, setSort] = useState<{ column: string; direction: SortDirection }>({ column: 'expires', direction: 'asc' });

  const lines = useMemo<OfferLine[]>(() => {
    const today = new Date();
    return rows.map((row, index) => ({
      key: `${row.candidateId}-${row.reqId}-${index}`,
      row,
      daysOut: daysOut(row.at, today),
      daysLeft: daysToExpiry(row.outstanding?.expiresAt ?? null, today),
      odds: odds.get(row.candidateId) ?? null,
      backups: (row.outstanding?.finalBackups ?? 0) + (row.outstanding?.otherOffers ?? 0),
    }));
  }, [rows, odds]);

  const sorted = useMemo(() => {
    const dir = sort.direction === 'asc' ? 1 : -1;
    const rate = (line: OfferLine) => (line.odds && line.odds.dimension !== 'none' ? line.odds.rate : null);
    const role = (line: OfferLine) => line.row.reqTitle ?? line.row.reqNumber ?? line.row.reqId;
    // Ties keep the list's own order: soonest to lapse, then the longest out.
    return lines.map((line, index) => ({ line, index })).sort((a, b) => {
      const x = a.line;
      const y = b.line;
      let c = 0;
      switch (sort.column) {
        case 'candidate': c = dir * x.row.candidateId.localeCompare(y.row.candidateId); break;
        case 'role': c = dir * role(x).localeCompare(role(y)); break;
        case 'out': c = compareNullable(x.daysOut, y.daysOut, dir); break;
        case 'expires': c = compareNullable(x.daysLeft, y.daysLeft, dir); break;
        case 'odds': c = compareNullable(rate(x), rate(y), dir); break;
        case 'backups': c = dir * (x.backups - y.backups); break;
      }
      return c || a.index - b.index;
    }).map(entry => entry.line);
  }, [lines, sort]);

  const shown = limit !== undefined ? sorted.slice(0, limit) : sorted;
  const cut = shown.length < sorted.length;
  const nameIds = useMemo(() => shown.map(line => line.row.candidateId), [shown]);

  const columns: DataTableColumn<OfferLine>[] = [
    {
      key: 'candidate', header: 'Candidate', sortable: true, width: '20%',
      render: line => <span className="text-sm font-medium text-foreground"><CandidateLabel candidateId={line.row.candidateId} atsCandidateId={line.row.atsCandidateId} /></span>,
    },
    {
      key: 'role', header: 'Role', sortable: true, width: '24%',
      render: line => {
        const who = owners?.get(line.row.candidateId);
        const title = line.row.reqTitle ?? line.row.reqNumber;
        return (
          <div className="min-w-0 space-y-0.5">
            <p className="truncate text-sm text-foreground" title={line.row.reqTitle ?? undefined}>
              {title == null ? NA : <EntityLink kind="role" id={line.row.reqId} from={from}><span className="min-w-0 truncate">{title}</span></EntityLink>}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              HM {line.row.hiringManagerName ? <EntityLink kind="hm" id={who?.hmId} from={from} className="text-muted-foreground">{mask(line.row.hiringManagerName)}</EntityLink> : NA} · Recruiter {line.row.recruiterName ? <EntityLink kind="recruiter" id={who?.recruiterId} from={from} className="text-muted-foreground">{mask(line.row.recruiterName)}</EntityLink> : NA}
            </p>
          </div>
        );
      },
    },
    {
      key: 'out', header: 'Out for', sortable: true, width: '12%',
      render: line => (
        <div className="space-y-0.5">
          {line.daysOut === null ? <p>{NA}</p> : line.daysOut < 0
            // Dated ahead of today: not waiting yet, and worth a look.
            ? <p className="text-sm text-warning">Dated in {days(-line.daysOut)}</p>
            : <p className="text-sm tabular-nums text-foreground">{line.daysOut === 0 ? 'Sent today' : days(line.daysOut)}</p>}
          <p className="text-xs tabular-nums text-muted-foreground">{shortDate(line.row.at) ?? NA}</p>
        </div>
      ),
    },
    {
      key: 'expires', header: 'Expires', sortable: true, width: '16%',
      title: 'When the latest sent offer lapses, and the start date it proposes',
      render: line => {
        const facts = line.row.outstanding;
        const left = line.daysLeft;
        const tone = left === null ? 'text-muted-foreground' : left < 0 ? 'text-destructive' : left <= 3 ? 'text-warning' : 'text-foreground';
        return (
          <div className="space-y-0.5">
            <p className={`text-sm tabular-nums ${tone}`}>
              {left === null ? 'Not recorded' : left < 0 ? `Lapsed ${days(-left)} ago` : left === 0 ? 'Today' : `In ${days(left)}`}
            </p>
            <p className="text-xs tabular-nums text-muted-foreground">
              {facts?.proposedStart ? `Start ${shortDate(facts.proposedStart)}` : 'No start date'}
            </p>
          </div>
        );
      },
    },
    {
      key: 'odds', header: 'Likely to accept', sortable: true, width: '15%',
      title: 'The accept rate of the most specific history with at least five decided offers. These add up to Expected from offers.',
      render: line => {
        const p = line.odds;
        if (!p || p.dimension === 'none') return <span className="text-sm text-muted-foreground">Unestimated</span>;
        return (
          <div className="space-y-0.5">
            <p className="text-sm tabular-nums text-foreground">{Math.round(p.rate * 100)}%</p>
            <p className="text-xs text-muted-foreground">{BASIS[p.dimension]} · {p.sampleSize.toLocaleString()} decided</p>
          </div>
        );
      },
    },
    {
      key: 'backups', header: 'On the role', sortable: true, width: '13%',
      render: line => (
        <span className={`text-xs ${line.backups ? 'text-foreground' : 'text-muted-foreground'}`}>{line.row.outstanding ? backupsNote(line.row.outstanding) : NA}</span>
      ),
    },
  ];

  return (
    <CandidateNamesScope candidateIds={nameIds}>
      <DataTableV2<OfferLine>
        columns={columns}
        data={shown}
        keyExtractor={line => line.key}
        sortColumn={sort.column}
        sortDirection={sort.direction}
        onSort={(column, direction) => setSort({ column, direction })}
        onRowClick={line => onOpenOffer(line.row.candidateId)}
        loading={loading}
        caption="Offers waiting on the candidate, soonest to lapse first; select a row to open the offer"
        rowLabel={line => `Offer to ${candidateRowLabel(null, line.row.candidateId)} for ${line.row.reqTitle ?? line.row.reqNumber ?? line.row.reqId}`}
        minWidth="760px"
        emptyState={<EmptyStateV2 size="sm" title="No offers out" description="No offer is waiting on a candidate decision." />}
        mobileCards={{ titleKey: 'candidate', subtitleKey: 'role', primaryKeys: ['out', 'expires', 'odds'], disclosureLabel: 'On the role', mobilePageSize: limit }}
      />
      {cut && onSeeAll && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 pt-2">
          <p className="text-xs text-muted-foreground">Showing {shown.length.toLocaleString()} of {sorted.length.toLocaleString()}</p>
          <Button variant="link" size="md" className="px-0" onClick={onSeeAll}>
            See all {sorted.length.toLocaleString()} offers out<ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      )}
    </CandidateNamesScope>
  );
}
