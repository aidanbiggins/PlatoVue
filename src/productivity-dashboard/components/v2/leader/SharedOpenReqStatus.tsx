/**
 * SharedOpenReqStatus — the Open Req Status view on a shared Leader link.
 *
 * The same portfolio table the app shows (OpenReqPortfolio), fed with the
 * scrubbed rows a link carries: a snapshot stores them, a live link
 * computes them from today's rows. A row opens the role-level detail the
 * shared page already has; the app's own detail drawer reads the workspace
 * and lists applications, neither of which a login-free page may do.
 */

import React, { useMemo, useState } from 'react';
import { OpenReqPortfolio } from '../OpenReqPortfolio';
import { selectOpenReqRows, type OpenReqSort } from '../../../services/openReqPresentation';
import type { OpenReqRow } from '../../../services/openReqStatusService';
import type { LeaderViewPack } from '../../../services/leaderViewService';
import { Button, Segmented } from '../../common/controls';
import { EmptyStateV2 } from '../EmptyStateV2';
import { useLeaderSnapshotDetail } from './LeaderSnapshotDetail';
import { SharedPipelineCells } from './SharedPipelineCells';

export interface SharedOpenReqStatusProps {
  pack: LeaderViewPack;
  rows: OpenReqRow[];
  /** Names for recruiter and hiring-manager ids, as the sender saw them. */
  people: Record<string, string>;
  /** Roles per page; a printed report passes enough to show every role. */
  pageSize?: number;
}

const SORTS: Array<{ value: OpenReqSort; label: string }> = [
  { value: 'priority', label: 'Needs attention first' },
  { value: 'title', label: 'Title' },
  { value: 'openings', label: 'To fill' },
  { value: 'activity', label: 'Activity' },
];

const PAGE = 25;
const STAT = ' text-2xl font-semibold tabular-nums text-foreground';

export function SharedOpenReqStatus({ pack, rows, people, pageSize = PAGE }: SharedOpenReqStatusProps) {
  const [sort, setSort] = useState<OpenReqSort>('priority');
  const [page, setPage] = useState(0);
  const detail = useLeaderSnapshotDetail(pack);
  const users = useMemo(() => new Map(Object.entries(people)), [people]);
  const visible = useMemo(() => selectOpenReqRows(rows, 'all', true, sort), [rows, sort]);
  const totalPages = Math.max(1, Math.ceil(visible.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = visible.slice(safePage * pageSize, safePage * pageSize + pageSize);
  const roleById = useMemo(() => new Map(pack.roles.map(role => [role.reqId, role])), [pack.roles]);
  const active = rows.filter(row => row.condition !== 'Paused');
  const known = active.filter(row => row.remaining !== null);
  const attention = active.filter(row => row.condition === 'Needs attention' && !roleById.get(row.req.req_id)?.feederOf).length;
  const feeders = rows.filter(row => roleById.get(row.req.req_id)?.feederOf).length;

  return (
    <div className="space-y-4">
      <section className="glass-panel p-4">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div><p className="text-xs text-muted-foreground">Open roles</p><p className={STAT}>{active.length.toLocaleString()}</p>{feeders > 0 && <p className="text-xs text-muted-foreground">{feeders} feeder {feeders === 1 ? 'req' : 'reqs'}</p>}</div>
          <div><p className="text-xs text-muted-foreground">Openings to fill</p><p className={STAT}>{known.length ? known.reduce((sum, row) => sum + (row.remaining ?? 0), 0).toLocaleString() : '—'}</p>{known.length < active.length && <p className="text-xs text-muted-foreground">{active.length - known.length} not settled in the ATS</p>}</div>
          <div><p className="text-xs text-muted-foreground">Need attention</p><p className={STAT}>{attention.toLocaleString()}</p></div>
          <div><p className="text-xs text-muted-foreground">On hold</p><p className={STAT}>{(rows.length - active.length).toLocaleString()}</p></div>
        </div>
      </section>

      <section className="glass-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Open Req Status · all roles, on hold included</h2>
            <p className="text-xs text-muted-foreground">{pack.scope.label} · as of {pack.asOf.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</p>
          </div>
          <Segmented className="print:hidden" ariaLabel="Sort roles" value={sort} onChange={value => { setSort(value as OpenReqSort); setPage(0); }} options={SORTS} />
        </div>
        {pageRows.length > 0 ? (
          <OpenReqPortfolio
            rows={pageRows}
            cutoff={pack.asOf}
            users={users}
            mask={name => name}
            onSelect={id => { const role = roleById.get(id); if (role) detail.open.role(role); }}
            sort={sort}
            onSort={value => { setSort(value); setPage(0); }}
            visibleStages={pack.pipelineStages.length ? pack.pipelineStages : undefined}
            renderPipeline={row => {
              const cells = pack.pipelineView[row.req.req_id];
              if (!cells) return null;
              const role = roleById.get(row.req.req_id);
              return <SharedPipelineCells cells={cells} roleLabel={row.req.req_title} onSelect={role ? () => detail.open.role(role) : undefined} />;
            }}
          />
        ) : (
          <EmptyStateV2 className="px-5" title="No open roles in this scope" />
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2">
          <p className="text-xs text-muted-foreground">{visible.length.toLocaleString()} {visible.length === 1 ? 'role' : 'roles'}{totalPages > 1 ? ` · Page ${safePage + 1} of ${totalPages}` : ''}</p>
          {totalPages > 1 && <div className="flex gap-2"><Button variant="ghost" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous</Button><Button variant="ghost" disabled={safePage + 1 >= totalPages} onClick={() => setPage(safePage + 1)}>Next</Button></div>}
        </div>
      </section>
      <p className="text-xs text-muted-foreground">Boxes are tinted by their own stage: amber where applications are stale, red for a gap (the first empty stage with fewer than 1 expected from the stage before). Role coverage is written under the row. The line under each box is the pass-through rate to the next stage, with &ldquo;Exp&rdquo; where it is a historical estimate rather than a settled result, and ≈ the candidates expected to get there. Feeder reqs are marked in the Leader view; a role opens its detail, never its candidates.</p>
      {detail.element}
    </div>
  );
}

export default SharedOpenReqStatus;
