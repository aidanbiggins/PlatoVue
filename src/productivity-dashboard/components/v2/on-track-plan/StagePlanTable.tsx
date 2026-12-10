/**
 * StagePlanTable — the one stage table on the On-track page.
 *
 * Rows are the plan kernel's milestones (the backward pass from one hire).
 *
 * Need basis: the 75% plan. `Need` is `requiredP75`, the same basis as the
 * Need-by date (`milestoneDateP75`), and `Gap` is Now minus that Need,
 * computed here. The kernel's own `gap` is against the 50% need; it is not
 * shown, so the table has exactly one basis. A stage with no achievable
 * target (a measured 0% pass rate) has a null Need, and Need, Gap and Status
 * all show the dash. Nothing is turned into a zero.
 *
 * Status is read off the Gap: "Short by N" when Gap < 0, "Covered" when
 * Gap >= 0. No threshold is added. The capacity read (the waterfall's stage
 * utilization) is a separate chip, labelled as capacity.
 */

import React, { useCallback, useMemo, useState } from 'react';
import type { BackwardPlanMilestone } from '../../../types/onTrackPlanTypes';
import { formatUTCDate } from '../../../types/onTrackPlanTypes';
import type { HiringWaterfall, StageOwnerType, StageStatus } from '../../../types/waterfallTypes';
import { NA } from '../format';
import { EntityLink } from '../common/EntityLink';
import { DataTableV2, type DataTableColumn, type SortDirection } from '../table';
import { LabelTitle } from '../HeadingsV2';
import { Badge } from '../../common/controls';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useEvidence } from '../evidence';
import { evidenceLookup, evidenceRowsForIds, evidenceSection } from '../../../services/evidenceRows';
import { makeActionableHMFilter, makeActionableRecruiterFilter } from '../../../services/enrichment/selectors';

/**
 * Kernel stage name -> who owns the stage. Same owners as the waterfall's
 * stage defaults (waterfallEngine STAGE_EFFORT_DEFAULTS): sourcing, screen and
 * offer sit with the recruiter, the HM screen with the hiring manager, the
 * onsite with the interview panel.
 */
export const STAGE_OWNER_TYPE: Record<string, StageOwnerType> = {
  Applicants: 'recruiter',
  Screen: 'recruiter',
  'HM Screen': 'hm',
  Onsite: 'panel',
  Offer: 'recruiter',
};

/** Kernel stage name -> the waterfall's stage key, to read its capacity status. */
export const STAGE_WATERFALL_KEY: Record<string, string> = {
  Applicants: 'SOURCING',
  Screen: 'SCREEN',
  'HM Screen': 'HM_SCREEN',
  Onsite: 'ONSITE',
  Offer: 'OFFER',
};

const OWNER_ROLE_LABEL: Record<string, string> = {
  recruiter: 'Recruiter',
  hm: 'Hiring manager',
  panel: 'Interview panel',
};

/** A constraint's canonical stage key -> the kernel stage name it binds. */
const CONSTRAINT_STAGE_TO_MILESTONE: Record<string, string> = {
  APPLIED: 'Applicants',
  LEAD: 'Applicants',
  SCREEN: 'Screen',
  HM_SCREEN: 'HM Screen',
  ONSITE: 'Onsite',
  OFFER: 'Offer',
};

export function bindingMilestoneStage(constraintStage: string | null | undefined): string | null {
  if (!constraintStage) return null;
  return CONSTRAINT_STAGE_TO_MILESTONE[constraintStage] ?? null;
}

/** Need at the 75% plan: the table's one basis. */
export function needOf(m: BackwardPlanMilestone): number | null {
  return m.requiredP75;
}

/** Now minus Need (75% plan). Null when the stage has no achievable target. */
export function gapOf(m: BackwardPlanMilestone): number | null {
  const need = needOf(m);
  return need === null ? null : m.current - need;
}

const CAPACITY_CHIP: Partial<Record<StageStatus, { label: string; tone: 'warning' | 'destructive' }>> = {
  tight: { label: 'Capacity tight', tone: 'warning' },
  breaks: { label: 'Over capacity', tone: 'destructive' },
};

interface StagePlanTableProps {
  milestones: BackwardPlanMilestone[];
  /** Every candidate ever on this req. */
  totalCandidates: number;
  /** Candidates still in play (disposition Active). */
  activeCandidates: number;
  recruiterId: string | null | undefined;
  hmId: string | null | undefined;
  /** The primary constraint's stage key (plan.constraints[0].stage): that row is marked Binding. */
  bindingStageKey?: string | null;
  /** The stage plan at the page's target date, for the capacity chip and the provenance note. */
  waterfall?: HiringWaterfall | null;
  /** Active candidates in Final: the plan counts them in its Onsite row. */
  finalIdsInOnsite?: string[];
  /** A closing line under the table. */
  footer?: React.ReactNode;
}

type SortValue = string | number | null;

/** Missing values sort last regardless of direction. */
function compareSortValues(a: SortValue, b: SortValue, direction: SortDirection): number {
  const aMissing = a === null;
  const bMissing = b === null;
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;
  const cmp =
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  return direction === 'asc' ? cmp : -cmp;
}

interface Row {
  m: BackwardPlanMilestone;
  need: number | null;
  gap: number | null;
  ownerType: StageOwnerType | undefined;
  ownerName: string | null;
  /** The id `ownerName` was looked up from, so the name opens its page. */
  ownerId: string | null;
  binding: boolean;
  capacity: StageStatus | undefined;
}

export function StagePlanTable({
  milestones,
  totalCandidates,
  activeCandidates,
  recruiterId,
  hmId,
  bindingStageKey,
  waterfall,
  finalIdsInOnsite,
  footer,
}: StagePlanTableProps) {
  // Default order is the funnel order: a pipeline reads top to bottom.
  const [sortColumn, setSortColumn] = useState('stage');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const onSort = useCallback((column: string, direction: SortDirection) => {
    setSortColumn(column);
    setSortDirection(direction);
  }, []);

  const { state } = useDashboard();
  const { candidates, requisitions, users } = state.dataStore;
  const { mask } = useMask();
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);

  const rows = useMemo<Row[]>(() => {
    const recruiterOk = makeActionableRecruiterFilter(users)(recruiterId);
    const hmOk = makeActionableHMFilter(users)(hmId);
    const nameOf = (id: string | null | undefined, ok: boolean): string | null => {
      if (!ok || !id) return null;
      const u = users.find(usr => usr.user_id === id);
      return u?.name ? mask(u.name, 'name') : null;
    };
    const recruiterName = nameOf(recruiterId, recruiterOk);
    const hmName = nameOf(hmId, hmOk);
    const binding = bindingMilestoneStage(bindingStageKey);
    const capacityByKey = new Map((waterfall?.stages ?? []).map(s => [s.stage, s.stageStatus]));
    return milestones.map((m) => {
      const ownerType = STAGE_OWNER_TYPE[m.stage];
      return {
        m,
        need: needOf(m),
        gap: gapOf(m),
        ownerType,
        ownerName: ownerType === 'recruiter' ? recruiterName : ownerType === 'hm' ? hmName : null,
        ownerId: ownerType === 'recruiter' ? (recruiterId ?? null) : ownerType === 'hm' ? (hmId ?? null) : null,
        binding: binding === m.stage,
        capacity: capacityByKey.get(STAGE_WATERFALL_KEY[m.stage] ?? ''),
      };
    });
  }, [milestones, users, recruiterId, hmId, bindingStageKey, waterfall, mask]);

  // Evidence: a row opens the candidates its Now column counted (the ids the
  // plan kernel carried beside the count, never a re-filter here). The same
  // rows stand behind Need and Gap, which are measured against them.
  const openRow = useCallback((row: Row) => {
    const { m } = row;
    const where = m.stage === 'Applicants'
      ? 'at Applied or Lead'
      : m.stage === 'Onsite' && (finalIdsInOnsite?.length ?? 0) > 0 ? 'in Onsite or Final' : `in ${m.stage}`;
    const ids = m.currentCandidateIds;
    const needText = row.need === null
      ? 'This stage has no achievable target at the observed pass rate, so Need and Gap are not stated.'
      : `Need is ${row.need}, the candidates this stage must hold at the 75% plan to yield one hire. Gap is Now minus Need: ${row.gap}.`;
    openEvidence({
      title: `Stage plan · ${m.stage}`,
      subtitle: 'On-Track Plan',
      description: `Active candidates on this requisition now ${where}, the Now column (${m.current}), as of today. ${needText}`,
      sections: [evidenceSection('now', 'Now', evidenceRowsForIds(ids ?? [], candidateById, lookup, c => c.current_stage_entered_at), 'In stage since')],
      note: ids === undefined ? 'The plan was computed without the candidate ids behind this count, so its rows cannot be shown.' : undefined,
    });
  }, [openEvidence, candidateById, lookup, finalIdsInOnsite]);

  // The plan has no Final step: active candidates in Final are counted in the
  // Onsite row. Say so, and open them.
  const finalCount = finalIdsInOnsite?.length ?? 0;
  const openFinal = useCallback(() => {
    const ids = finalIdsInOnsite ?? [];
    openEvidence({
      title: 'Stage plan · Final',
      subtitle: 'On-Track Plan',
      description: `Active candidates on this requisition now in Final (${ids.length}), as of today. The plan counts them in its Onsite row.`,
      sections: [evidenceSection('now', 'Now', evidenceRowsForIds(ids, candidateById, lookup, c => c.current_stage_entered_at), 'In stage since')],
    });
  }, [openEvidence, finalIdsInOnsite, candidateById, lookup]);

  const columns = useMemo<DataTableColumn<Row>[]>(() => [
    {
      key: 'stage',
      header: 'Stage',
      sortable: true,
      render: (r) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-foreground">{r.m.stage}</span>
          {r.binding && (
            <Badge tone="warning" title="The stage that sets the pace of this plan (its primary constraint)">Binding</Badge>
          )}
        </span>
      ),
    },
    {
      key: 'now',
      header: 'Now',
      align: 'right',
      sortable: true,
      title: 'Active candidates in this stage today',
      render: (r) => <span className="tabular-nums text-sm text-foreground">{r.m.current}</span>,
    },
    {
      key: 'need',
      header: 'Need (75% plan)',
      align: 'right',
      sortable: true,
      title: 'Candidates this stage must hold to yield one hire at the 75% plan, the same plan the Need-by date uses',
      render: (r) => (
        <span className="tabular-nums text-sm text-foreground">{r.need === null ? NA : r.need}</span>
      ),
    },
    {
      key: 'gap',
      header: 'Gap',
      align: 'right',
      sortable: true,
      title: 'Now minus Need (75% plan). Negative is a shortfall.',
      render: (r) => {
        if (r.gap === null) return <span className="tabular-nums text-sm text-muted-foreground">{NA}</span>;
        return (
          <span className={`tabular-nums text-sm ${r.gap < 0 ? 'text-destructive' : 'text-success'}`}>
            {r.gap > 0 ? `+${r.gap}` : r.gap}
          </span>
        );
      },
    },
    {
      key: 'needBy',
      header: 'Need-by',
      sortable: true,
      title: 'The date by which this stage needs its candidates to hold the 75% confidence date',
      render: (r) => (
        <span className="text-sm text-muted-foreground whitespace-nowrap">
          {r.m.milestoneDateP75 ? formatUTCDate(r.m.milestoneDateP75) : NA}
        </span>
      ),
    },
    {
      key: 'owner',
      header: 'Owner',
      sortable: true,
      render: (r) => {
        const role = r.ownerType ? OWNER_ROLE_LABEL[r.ownerType] : null;
        if (!role) return <span className="text-sm text-muted-foreground">{NA}</span>;
        if (r.ownerType === 'panel') return <span className="text-sm text-foreground">{role}</span>;
        return (
          <span className="flex flex-col">
            <span className="text-sm text-foreground">
              {r.ownerName ? <EntityLink kind={r.ownerType === 'hm' ? 'hm' : 'recruiter'} id={r.ownerId} from="On-track plan">{r.ownerName}</EntityLink> : role}
            </span>
            {r.ownerName && <span className="text-xs text-muted-foreground">{role}</span>}
          </span>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (r) => {
        const chip = r.capacity ? CAPACITY_CHIP[r.capacity] : undefined;
        return (
          <span className="flex flex-wrap items-center gap-1.5">
            {r.gap === null ? (
              <span className="text-sm text-muted-foreground">{NA}</span>
            ) : r.gap < 0 ? (
              <Badge tone="destructive">Short by {Math.abs(r.gap)}</Badge>
            ) : (
              <Badge tone="success">Covered</Badge>
            )}
            {chip && (
              <Badge tone={chip.tone} title="Weekly capacity of this stage's owner at the target date, from the stage plan">
                {chip.label}
              </Badge>
            )}
          </span>
        );
      },
    },
  ], []);

  const sorted = useMemo(() => {
    if (sortColumn === 'stage') {
      return sortDirection === 'asc' ? rows : [...rows].reverse();
    }
    const value = (r: Row): SortValue => {
      switch (sortColumn) {
        case 'now': return r.m.current;
        case 'need': return r.need;
        case 'gap':
        case 'status': return r.gap;
        case 'needBy': return r.m.milestoneDateP75 ? r.m.milestoneDateP75.getTime() : null;
        case 'owner': return r.ownerType ? (r.ownerName ?? OWNER_ROLE_LABEL[r.ownerType]) : null;
        default: return null;
      }
    };
    return [...rows].sort((a, b) => {
      const cmp = compareSortValues(value(a), value(b), sortDirection);
      if (cmp !== 0) return cmp;
      return rows.indexOf(a) - rows.indexOf(b);
    });
  }, [rows, sortColumn, sortDirection]);

  const provenance = waterfall?.provenance;

  return (
    <div className="space-y-2" data-testid="stage-plan-table">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <LabelTitle>Stage plan</LabelTitle>
        <span className="text-xs text-muted-foreground tabular-nums">
          {totalCandidates} {totalCandidates === 1 ? 'candidate' : 'candidates'} &middot; {activeCandidates} active
        </span>
      </div>
      <DataTableV2
        columns={columns}
        data={sorted}
        keyExtractor={(r) => r.m.stage}
        sortColumn={sortColumn}
        sortDirection={sortDirection}
        onSort={onSort}
        onRowClick={openRow}
        density="compact"
        minWidth="720px"
        mobileCards={{ titleKey: 'stage', badgeKey: 'status', primaryKeys: ['now', 'need', 'gap', 'needBy', 'owner'] }}
        caption="Current pipeline against the pipeline one hire needs, stage by stage"
        rowLabel={(r) => r.m.stage}
        emptyState={
          <p className="text-sm text-muted-foreground">
            No stage targets: the cohort benchmark carries no pass rates for this role.
          </p>
        }
      />
      {finalCount > 0 && (
        <button
          type="button"
          onClick={openFinal}
          data-testid="final-in-onsite"
          className="min-h-[44px] text-left text-xs text-muted-foreground tabular-nums underline-offset-2 hover:underline hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded-md"
        >
          Onsite includes {finalCount} active {finalCount === 1 ? 'candidate' : 'candidates'} in Final
        </button>
      )}
      {provenance && (
        <p className="text-xs text-muted-foreground" data-testid="stage-plan-provenance">
          Cohort {provenance.cohortKey} &middot; Sample size {provenance.sampleSize}
          {provenance.notes.length > 0 ? ` · ${provenance.notes.join('; ')}` : ''}
        </p>
      )}
      {footer && (
        <div className="border-t border-border/50 pt-3">{footer}</div>
      )}
    </div>
  );
}
