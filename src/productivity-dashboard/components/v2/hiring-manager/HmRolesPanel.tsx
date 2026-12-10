/**
 * Their roles: one hiring manager's open roles, live, as Open Req Status
 * reads them. The rows are the scoped Open Req build (useEntityBrief's rows,
 * review queues left out); each role's pipeline health is Open Req Status's
 * role coverage (openReqPipelineHealth) and its next step the one Open Req
 * Status gives it (openReqNextAction). Days open are calendar days from the
 * open date (reportedRequisitionAge), the date beside them. On-hold
 * (paused) roles are listed but, as Open Req Status counts them, not in the
 * open count beside the title; "+N on hold" names them apart. Each count
 * opens its roles, the same drawers the page header's counts open.
 *
 * The role and recruiter names open their pages; any other click on a row
 * opens the role's candidates in play in the shared drawer.
 */
import React, { useId, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { useLocation, useNavigate } from 'react-router-dom';
import { useEvidence } from '../evidence';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { Badge } from '../../common/controls';
import { ReqNumberText } from '../../common/ReqNumberText';
import { NA } from '../format';
import { EntityLink } from '../common/EntityLink';
import { InAppLink } from '../common/InAppLink';
import { CountButton } from '../entity/CountButton';
import { HEALTH_BADGE } from '../OpenReqPipelineIntelligence';
import { openReqNextAction } from '../../../services/openReqScan';
import { reportedRequisitionAge } from '../../../services/openReqDiagnostics';
import { openReqPipelineHealth, type PipelineHealth } from '../../../services/openReqPipelineHealth';
import { requisitionEvidence } from '../../../services/outcomeEvidence';
import type { EvidenceLookup } from '../../../services/evidenceRows';
import type { OpenReqRow } from '../../../services/openReqStatusService';
import type { OpenReqStatusBuild } from '../../../services/openReqBuild';
import { rolePath } from '../../../routes/entityPaths';
import { HIRING_MANAGER_PANEL_HELP } from '../../../help/pageHelp/entities';
import type { EntityPageFrom } from '../entity/entityBack';
import { splitOnHold } from './hmPageScope';

const PAGE_SIZE = 25;
/** Worst first: the order health is read in. */
const HEALTH_RANK: Record<PipelineHealth['tone'], number> = { danger: 0, warning: 1, success: 2, neutral: 3 };

interface RoleLine {
  row: OpenReqRow;
  title: string;
  recruiterId: string | null;
  recruiter: string | null;
  age: number | null;
  openedAt: Date | null;
  health: PipelineHealth;
  next: ReturnType<typeof openReqNextAction>;
}

export interface HmRolesPanelProps {
  /** Their open hiring roles; null while the Open Req build runs. */
  rows: OpenReqRow[] | null;
  build: OpenReqStatusBuild | null;
  cutoff: Date;
  /** A user's name by id, masked; null when unknown. */
  userName: (id: string | null | undefined) => string | null;
  lookup: EvidenceLookup;
  /** This page's name, for the opened page's Back. */
  from: string;
  /** Opens the open roles the count beside the title counts. */
  onOpenRoles: () => void;
  /** Opens the on-hold roles named beside the count. */
  onOpenOnHold: () => void;
}

export function HmRolesPanel({ rows, build, cutoff, userName, lookup, from, onOpenRoles, onOpenOnHold }: HmRolesPanelProps) {
  const titleId = useId();
  const { openEvidence } = useEvidence();
  const navigate = useNavigate();
  const location = useLocation();
  const [sortColumn, setSortColumn] = useState('health');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [page, setPage] = useState(0);

  const lines = useMemo<RoleLine[] | null>(() => {
    if (!rows || !build) return null;
    return rows.map(row => {
      const evidence = build.pipelineEvidence(row);
      const recruiterId = row.req.recruiter_id || null;
      const age = reportedRequisitionAge(row.req, cutoff);
      return {
        row,
        title: row.req.req_title,
        recruiterId,
        recruiter: userName(recruiterId),
        age,
        openedAt: age === null ? null : row.req.opened_at ?? null,
        health: openReqPipelineHealth(evidence.projection, row.remaining, row.condition === 'Paused'),
        next: openReqNextAction(row),
      };
    });
  }, [rows, build, cutoff, userName]);

  const sorted = useMemo(() => {
    if (!lines) return [];
    const dir = sortDirection === 'asc' ? 1 : -1;
    const text = (a: string | null, b: string | null) => (a ?? '').localeCompare(b ?? '');
    return [...lines].sort((a, b) => {
      switch (sortColumn) {
        case 'role': return dir * text(a.title, b.title);
        case 'recruiter': return dir * text(a.recruiter, b.recruiter);
        case 'next': return dir * (Number(b.next.attention) - Number(a.next.attention) || text(a.next.label, b.next.label));
        case 'daysOpen':
          // Unknown ages sort last both ways.
          if (a.age === null || b.age === null) return a.age === b.age ? 0 : a.age === null ? 1 : -1;
          return dir * (a.age - b.age);
        default:
          return dir * (HEALTH_RANK[a.health.tone] - HEALTH_RANK[b.health.tone]) || (b.age ?? -1) - (a.age ?? -1);
      }
    });
  }, [lines, sortColumn, sortDirection]);
  const onHoldCount = rows ? splitOnHold(rows).onHold.length : 0;
  const openCount = (rows?.length ?? 0) - onHoldCount;
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const pageIndex = Math.min(page, pageCount - 1);
  const pageRows = sorted.slice(pageIndex * PAGE_SIZE, (pageIndex + 1) * PAGE_SIZE);

  const openRole = (line: RoleLine) => {
    const req = line.row.req;
    const back: EntityPageFrom = { from: `${location.pathname}${location.search}`, fromLabel: from };
    openEvidence({
      ...requisitionEvidence({
        title: req.req_title,
        subtitle: 'Hiring manager',
        description: `The candidates in play on this role, with the days it has been open. Next step: ${line.next.label.toLowerCase()} (${line.next.evidence}).`,
        label: 'Role',
        reqIds: [req.req_id],
        candidates: line.row.applications,
        lookup,
        measureHeader: 'Days open',
        measureOf: () => (line.age === null ? { value: null, text: 'No open date' } : { value: line.age, text: `${line.age.toLocaleString()} ${line.age === 1 ? 'day' : 'days'}` }),
      }),
      actions: [{ label: 'Open the role', onSelect: () => navigate(rolePath(req.req_id), { state: back }) }],
    });
  };

  const columns = useMemo<DataTableColumn<RoleLine>[]>(() => [
    {
      key: 'role', header: 'Role', sortable: true,
      render: line => (
        <div className="min-w-0 max-w-[20rem] space-y-0.5 whitespace-normal break-words">
          <div className="text-sm font-medium text-foreground"><EntityLink kind="role" id={line.row.req.req_id} from={from}>{line.title}</EntityLink></div>
          <div className="text-xs tabular-nums text-muted-foreground"><ReqNumberText req={line.row.req} /></div>
        </div>
      ),
    },
    {
      key: 'recruiter', header: 'Recruiter', sortable: true,
      // One line on desktop; a phone card has the room to wrap.
      render: line => (line.recruiter
        ? <EntityLink kind="recruiter" id={line.recruiterId} from={from} className="md:whitespace-nowrap">{line.recruiter}</EntityLink>
        : <span className="text-muted-foreground md:whitespace-nowrap" title="No recruiter recorded">{NA}</span>),
    },
    {
      key: 'daysOpen', header: 'Days open', sortable: true, align: 'right',
      render: line => (line.age === null
        ? <span className="text-muted-foreground" title="Open date not recorded">{NA}</span>
        : (
          <div className="whitespace-nowrap">
            <div className="tabular-nums text-foreground">{line.age.toLocaleString()} {line.age === 1 ? 'day' : 'days'}</div>
            {line.openedAt && <div className="text-xs text-muted-foreground">since {format(line.openedAt, 'MMM d, yyyy')}</div>}
          </div>
        )),
    },
    {
      key: 'health', header: 'Pipeline health', sortable: true,
      render: line => <Badge tone={line.health.tone === 'neutral' ? 'neutral' : HEALTH_BADGE[line.health.tone]} title={line.health.detail}>{line.health.label}</Badge>,
    },
    {
      key: 'next', header: 'Next step', sortable: true,
      render: line => (
        <div className="min-w-0 max-w-[22rem] space-y-0.5 whitespace-normal break-words">
          <div className={`text-sm ${line.next.attention ? 'font-medium text-foreground' : 'text-foreground'}`}>{line.next.label}</div>
          <div className="text-xs text-muted-foreground">{line.next.evidence}</div>
        </div>
      ),
    },
  ], [from]);

  return (
    <section aria-labelledby={titleId} className="glass-panel overflow-hidden">
      <div className="px-4 pt-4">
        <SectionHeaderV2
          title="Their roles"
          titleId={titleId}
          help={HIRING_MANAGER_PANEL_HELP.roles}
          // Open roles as Open req status counts them; on-hold roles are listed below, named beside the count.
          badge={lines && (openCount > 0 || onHoldCount > 0) ? (
            <span className="flex items-center gap-2">
              {openCount > 0 && <CountButton count={openCount} label={`Their roles: ${openCount.toLocaleString()} open. See them`} onClick={onOpenRoles} />}
              {onHoldCount > 0 && (
                <InAppLink onClick={onOpenOnHold} aria-label={`Their roles: ${onHoldCount.toLocaleString()} on hold, not counted. See them`} className="text-sm">
                  <span><span className="tabular-nums">{openCount > 0 ? '+' : ''}{onHoldCount.toLocaleString()}</span>&nbsp;on hold</span>
                </InAppLink>
              )}
            </span>
          ) : undefined}
        />
      </div>
      {!lines ? (
        <div className="p-4" aria-busy="true"><TableSkeletonV2 rows={4} /></div>
      ) : (
        <DataTableV2
          columns={columns}
          data={pageRows}
          keyExtractor={line => line.row.req.req_id}
          rowLabel={line => `${line.title}: open its candidates`}
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={(column, direction) => { setSortColumn(column); setSortDirection(direction); setPage(0); }}
          onRowClick={openRole}
          fixedLayout={false}
          mobileCards={{ titleKey: 'role', primaryKeys: ['health', 'daysOpen', 'recruiter', 'next'], wideKeys: ['next'] }}
          minWidth="900px"
          caption="Their open roles with recruiter, days open, pipeline health and next step"
          emptyState={<EmptyStateV2 size="sm" className="py-0" title="No open roles in these filters" />}
          pagination={sorted.length > PAGE_SIZE ? { page: pageIndex, pageSize: PAGE_SIZE, totalItems: sorted.length, onPageChange: setPage } : undefined}
        />
      )}
    </section>
  );
}
