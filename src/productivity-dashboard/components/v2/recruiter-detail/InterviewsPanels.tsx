/**
 * How one recruiter's candidates do in interviews: Scorecards, the yes and
 * no cards on candidates still in play on the roles they own, by the stage
 * each candidate is in now (scorecardVotes), beside the same over every open
 * role in the filters other than Recruiters. It is today's pipeline; their
 * pass-through rates (a period's outcomes) are the page's Stage conversion
 * chart, shown there once.
 */
import React, { useMemo, useState } from 'react';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { InAppLink } from '../common/InAppLink';
import { NA } from '../format';
import { RECRUITER_PANEL_HELP } from '../../../help/pageHelp';
import { yesShare, type StageVotes } from './scorecardVotes';

const pct = (rate: number) => `${Math.round(rate * 100)}%`;
/** A figure's button inside a clickable row: opens its own rows, not the row's. */
const CELL_LINK = '-my-3 min-w-[44px] tabular-nums md:my-0 md:min-w-0';

function sortRows<T>(rows: T[], sort: { column: string | null; direction: SortDirection }, value: (row: T, column: string) => number | null): T[] {
  if (!sort.column) return rows;
  const column = sort.column;
  const dir = sort.direction === 'asc' ? 1 : -1;
  // Unknown values last whichever way the column sorts.
  return rows.map((row, order) => ({ row, order })).sort((a, b) => {
    const x = value(a.row, column);
    const y = value(b.row, column);
    if (x === null || y === null) return x === y ? a.order - b.order : x === null ? 1 : -1;
    return (x - y) * dir || a.order - b.order;
  }).map(({ row }) => row);
}

// ─── Scorecards ─────────────────────────────────────────────────────

interface ScorecardRow {
  key: string;
  order: number;
  label: string;
  own: StageVotes;
  team: StageVotes | null;
}

const NO_CARDS = 'No yes or no scorecard filed on candidates at this stage';

/** "72%" and "18 of 25 yes", or a dash with its reason. */
function VotesFigure({ v }: { v: StageVotes }) {
  const share = yesShare(v);
  if (share === null) return <span className="text-muted-foreground" title={NO_CARDS}>{NA}</span>;
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="text-sm font-medium text-foreground">{pct(share)}</span>
      <span className="text-xs text-muted-foreground">{v.yes.toLocaleString()} of {(v.yes + v.no).toLocaleString()} yes</span>
    </span>
  );
}

export interface ScorecardsPanelProps {
  /** Null while the Open Req build is on its way. */
  own: StageVotes[] | null;
  team: StageVotes[] | null;
  onOpen: (votes: StageVotes, scope: 'own' | 'team') => void;
}

export function ScorecardsPanel({ own, team, onOpen }: ScorecardsPanelProps) {
  const [sort, setSort] = useState<{ column: string | null; direction: SortDirection }>({ column: null, direction: 'asc' });
  const rows = useMemo<ScorecardRow[]>(() => (own ?? []).map((votes, order) => ({
    key: String(votes.stage), order, label: votes.label, own: votes, team: team?.find(t => t.stage === votes.stage) ?? null,
  })), [own, team]);
  const sorted = sortRows(rows, sort, (row, column) => (column === 'stage' ? row.order : column === 'own' ? yesShare(row.own) : row.team ? yesShare(row.team) : null));
  const anyCards = rows.some(row => row.own.yes + row.own.no > 0);

  const columns: DataTableColumn<ScorecardRow>[] = [
    { key: 'stage', header: 'Stage now', sortable: true, width: '34%', render: row => <span className="text-sm font-medium text-foreground">{row.label}</span> },
    // Their own figure opens its scorecards as the team's does (the row click opens the same).
    {
      key: 'own', header: 'Their roles', sortable: true, render: row => (row.own.yes + row.own.no > 0 ? (
        <InAppLink className={CELL_LINK} aria-label={`${row.label}, their roles: ${row.own.yes} of ${row.own.yes + row.own.no} scorecards say yes. Show them.`} onClick={(event) => { event.stopPropagation(); onOpen(row.own, 'own'); }}>
          <VotesFigure v={row.own} />
        </InAppLink>
      ) : <VotesFigure v={row.own} />),
    },
    {
      key: 'team', header: 'All open roles', sortable: true, render: row => (row.team && row.team.yes + row.team.no > 0 ? (
        <InAppLink className={CELL_LINK} aria-label={`${row.label}, all open roles: ${row.team.yes} of ${row.team.yes + row.team.no} scorecards say yes. Show them.`} onClick={(event) => { event.stopPropagation(); onOpen(row.team!, 'team'); }}>
          <VotesFigure v={row.team} />
        </InAppLink>
      ) : <span className="text-muted-foreground" title={NO_CARDS}>{NA}</span>),
    },
  ];

  return (
    <section className="glass-panel p-4" aria-label="Scorecards">
      <SectionHeaderV2 title="Scorecards" help={RECRUITER_PANEL_HELP.scorecards} />
      {!own ? <TableSkeletonV2 rows={4} /> : !anyCards ? (
        <p className="py-2 text-sm text-muted-foreground">No yes or no scorecard filed on candidates in play on their roles.{/* caption-ok: empty state */}</p>
      ) : (
        <DataTableV2
          columns={columns}
          data={sorted}
          keyExtractor={row => row.key}
          sortColumn={sort.column ?? undefined}
          sortDirection={sort.direction}
          onSort={(column, direction) => setSort({ column, direction })}
          onRowClick={row => onOpen(row.own, 'own')}
          rowLabel={row => `${row.label}, their roles: ${row.own.yes} of ${row.own.yes + row.own.no} scorecards say yes`}
          density="compact"
          caption="Scorecards by the stage candidates are in now"
          mobileCards={{ titleKey: 'stage', primaryKeys: ['own', 'team'] }}
        />
      )}
    </section>
  );
}
