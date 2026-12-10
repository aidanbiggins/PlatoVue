// HM Action Queue Sub-component
// Extracted from HiringManagersTabV2.tsx

import React, { useState, useMemo } from 'react';
import { HIRING_MANAGERS_TILE_HELP } from './kpiTileHelp';
import { CheckCircle, Activity, Search } from 'lucide-react';
import { LabelTitle } from './HeadingsV2';
import { EmptyStateV2 } from './EmptyStateV2';
import { DataTableV2, type DataTableColumn } from './table';
import { AnimatedEntry } from './AnimatedEntry';
import { BadgeV2, KPICardV2 } from './hmShared';
import { MobileKpiGrid } from './MobileKpiGrid';
import { NA } from './format';
import { Button, Input } from '../common/controls';
import type { HMPendingAction } from '../../types/hmTypes';
import { HMActionType } from '../../types/hmTypes';
import { PENDING_ACTION_SUGGESTIONS } from '../../config/hmRules';
import { useMask } from '../../contexts/DataMaskingContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useTablePagination } from '../../hooks/useTablePagination';
import { useEvidence } from './evidence';
import { evidenceRowsForRefs, evidenceSection, type EvidenceLookup } from '../../services/evidenceRows';
import type { EvidenceSectionSpec } from '../../types/evidence';
import type { Candidate } from '../../types/entities';
import type { HMEvidenceContext } from './HiringManagersTabV2';
import { EntityLink } from './common/EntityLink';
import { candidateRowLabel } from '../../services/atsLinks';
import { CandidateLabel, CandidateNamesNotice, CandidateNamesScope, useCandidateNamesScope } from './common/CandidateLabel';
import { NO_INTERVIEW_RECORDS } from '../../services/interviewCalendarService';

interface QueueAction extends HMPendingAction {
  rowKey: string;
  /** Id-derived, for sorting and search; the cell resolves any name at render. */
  candidateLabel: string;
}

/**
 * How each action type reads in the evidence drawer: the section label as it
 * reads on the screen, and what the trigger date is (the interview a
 * scorecard is owed for, or the stage entry the candidate has waited in).
 */
export const PENDING_ACTION_EVIDENCE: Record<HMActionType, { label: string; dateHeader: string }> = {
  [HMActionType.FEEDBACK_DUE]: { label: 'Feedback due', dateHeader: 'Interviewed on' },
  [HMActionType.REVIEW_DUE]: { label: 'Resume review', dateHeader: 'In review since' },
  [HMActionType.DECISION_DUE]: { label: 'Decision needed', dateHeader: 'Awaiting decision since' },
};

/**
 * Pending actions as drawer sections, one per kind in the queue's order, each
 * row dated by when its wait started. The Hiring managers page and one
 * hiring manager's page open the same drawer for the same actions.
 */
export function pendingActionSections(actions: HMPendingAction[], candidateById: Map<string, Candidate>, lookup: EvidenceLookup): EvidenceSectionSpec[] {
  const sections: EvidenceSectionSpec[] = [];
  for (const type of Object.values(HMActionType)) {
    const ofType = actions.filter(a => a.actionType === type);
    if (ofType.length === 0) continue;
    const meta = PENDING_ACTION_EVIDENCE[type];
    sections.push(evidenceSection(
      type, meta.label,
      evidenceRowsForRefs(ofType.map(a => ({ candidateId: a.candidateId, at: a.triggerDate })), candidateById, lookup),
      meta.dateHeader,
    ));
  }
  return sections.length > 0 ? sections : [evidenceSection('none', 'Pending actions', [], 'Waiting since')];
}

/**
 * The three kinds of action. A kind is a category, not a verdict, so it
 * carries no status colour: the tiles have no stripe and the queue's badge is
 * neutral. How late an action is (the Overdue column) is the status.
 */
const ACTION_TILE_HELP: Record<HMActionType, string> = {
  [HMActionType.FEEDBACK_DUE]: HIRING_MANAGERS_TILE_HELP.feedbackDue,
  [HMActionType.REVIEW_DUE]: HIRING_MANAGERS_TILE_HELP.reviewDue,
  [HMActionType.DECISION_DUE]: HIRING_MANAGERS_TILE_HELP.decisionDue,
};

const ACTION_TYPE_META: Record<HMActionType, { label: string }> = {
  [HMActionType.FEEDBACK_DUE]: { label: 'Feedback due' },
  [HMActionType.REVIEW_DUE]: { label: 'Resume review' },
  [HMActionType.DECISION_DUE]: { label: 'Decision needed' },
};

/** A decision after the HM screen is not the final decision: the engine marks it by its suggested action. */
const typeLabel = (a: HMPendingAction) =>
  a.actionType === HMActionType.DECISION_DUE && a.suggestedAction === PENDING_ACTION_SUGGESTIONS.SCREEN_DECISION_DUE
    ? 'Screen decision'
    : ACTION_TYPE_META[a.actionType].label;

/** The queue's one notice line, placed in the panel header rather than flush above the table. */
function QueueNamesNotice() {
  const { status } = useCandidateNamesScope();
  return <CandidateNamesNotice status={status} />;
}

interface HMActionQueueV2Props {
  actions: HMPendingAction[];
  selectedHmUserIds: Set<string>;
  /** Lets each row open the candidate it is about. Built by HiringManagersTabV2. */
  evidence?: HMEvidenceContext;
  /** The data records activity but no interview: an empty queue is "cannot see", not "caught up". */
  noInterviewRecords?: boolean;
}

export const HMActionQueueV2 = React.memo(function HMActionQueueV2({
  actions,
  evidence,
  noInterviewRecords = false,
}: HMActionQueueV2Props) {
  const { mask } = useMask();
  const { openEvidence } = useEvidence();
  const [filterType, setFilterType] = useState<HMActionType | 'ALL'>('ALL');
  const [sortField, setSortField] = useState<string>('daysOverdue');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [searchTerm, setSearchTerm] = useState('');
  // On a phone the pressed tile is the filter (tap it again for all), the
  // page's picker names the view, and the how-to-read text sits under the queue.
  const isMobile = useIsMobile();
  const displayActions = useMemo<QueueAction[]>(() => actions.map((action, index) => ({
    ...action,
    rowKey: JSON.stringify([action.reqId, action.candidateId, action.actionType, action.sourceEventId ?? index]),
    candidateLabel: candidateRowLabel(null, action.candidateId),
    atsCandidateId: action.atsCandidateId ?? evidence?.candidateById.get(action.candidateId)?.ats_candidate_id ?? null,
  })), [actions, evidence]);

  // Count by type
  const countByType = useMemo(() => {
    const counts: Record<string, number> = {};
    Object.values(HMActionType).forEach(t => counts[t] = 0);
    actions.forEach(a => {
      counts[a.actionType] = (counts[a.actionType] || 0) + 1;
    });
    return counts;
  }, [actions]);

  // Filter
  const filteredActions = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return displayActions.filter(action =>
      (filterType === 'ALL' || action.actionType === filterType) &&
      (!term || [action.candidateLabel, action.candidateId, action.reqTitle, action.reqNumber, mask(action.hmName, 'name')]
        .some(value => value?.toLowerCase().includes(term)))
    );
  }, [displayActions, filterType, searchTerm, mask]);

  // Sort
  const sortedActions = useMemo(() => {
    return [...filteredActions].sort((a, b) => {
      let aVal: string | number | null = 0;
      let bVal: string | number | null = 0;

      switch (sortField) {
        case 'actionType':
          aVal = a.actionType;
          bVal = b.actionType;
          break;
        case 'reqTitle':
          aVal = a.reqTitle;
          bVal = b.reqTitle;
          break;
        case 'hmName':
          aVal = a.hmName;
          bVal = b.hmName;
          break;
        case 'daysWaiting':
          aVal = a.daysWaiting;
          bVal = b.daysWaiting;
          break;
        case 'candidate':
          aVal = a.candidateLabel;
          bVal = b.candidateLabel;
          break;
        case 'triggerDate':
          aVal = a.triggerDate ? a.triggerDate.getTime() : null;
          bVal = b.triggerDate ? b.triggerDate.getTime() : null;
          break;
        case 'suggestedAction':
          aVal = a.suggestedAction;
          bVal = b.suggestedAction;
          break;
        case 'daysOverdue':
        default:
          aVal = a.daysOverdue;
          bVal = b.daysOverdue;
          break;
      }

      // Unknown values (no median, no date) sort last in both directions.
      const aNull = aVal === null;
      const bNull = bVal === null;
      if (aNull !== bNull) return aNull ? 1 : -1;
      if (aNull && bNull) return 0;
      if (typeof aVal === 'string' && typeof bVal === 'string') {
        return sortDirection === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
      }
      return sortDirection === 'asc' ? (aVal as number) - (bVal as number) : (bVal as number) - (aVal as number);
    });
  }, [filteredActions, sortField, sortDirection]);
  const table = useTablePagination(sortedActions, 25, [filterType, searchTerm, mask, sortField, sortDirection]);
  const visibleCandidateIds = table.pageRows.map(a => a.candidateId);

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortDirection(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  // A row is one action on one candidate; opening it shows that candidate
  // with the date the wait started. No names in the description — the
  // drawer masks its own rows.
  const openAction = (a: HMPendingAction) => {
    if (!evidence) return;
    const meta = PENDING_ACTION_EVIDENCE[a.actionType];
    openEvidence({
      title: `${meta.label} · ${a.reqTitle}`,
      description: `The candidate this action is about on ${a.reqNumber || a.reqId}, waiting ${a.daysWaiting}d on ${mask(a.hmName, 'name')} as of ${evidence.asOfLabel}.`,
      // The next step, in full: the phone card shows only its badge.
      note: a.suggestedAction,
      sections: [evidenceSection(
        a.actionType,
        meta.label,
        evidenceRowsForRefs([{ candidateId: a.candidateId, at: a.triggerDate }], evidence.candidateById, evidence.lookup),
        meta.dateHeader,
      )],
    });
  };

  // The Greenhouse link inside the candidate cell opens Greenhouse only; the
  // rest of the cell, like the rest of the row, opens the row's evidence.
  const columns = useMemo<DataTableColumn<QueueAction>[]>(() => [
    {
      key: 'candidate', header: 'Candidate', sortable: true, width: '15rem',
      headerClass: 'sticky left-0 z-20 bg-card border-r border-border',
      cellClass: 'sticky left-0 z-10 bg-card border-r border-border',
      render: action => (
        <div
          className="min-w-0 md:min-w-[11rem] max-w-[18rem] whitespace-normal break-words font-semibold text-foreground"
          onClick={event => { if ((event.target as HTMLElement).closest('a')) event.stopPropagation(); }}
        >
          <CandidateLabel candidateId={action.candidateId} atsCandidateId={action.atsCandidateId} />
        </div>
      ),
    },
    {
      key: 'reqTitle', header: 'Requisition & owner', sortable: true, width: '18rem',
      render: a => (
        <div className="min-w-0 md:min-w-[12rem] max-w-[20rem] space-y-1 whitespace-normal break-words">
          <div className="text-sm font-medium text-foreground"><EntityLink kind="role" id={a.reqId} from="Hiring managers">{a.reqTitle}</EntityLink></div>
          <div className="text-xs text-muted-foreground">{a.reqNumber || a.reqId}</div>
          <div className="text-xs text-muted-foreground">Hiring manager: <EntityLink kind="hm" id={a.hmUserId} from="Hiring managers">{mask(a.hmName, 'name')}</EntityLink></div>
        </div>
      ),
    },
    {
      // The badge alone: the same sentence under every row said nothing new
      // after the first. What to do is in the row's drawer (openAction).
      key: 'actionType', header: 'Next step', sortable: true, width: '11rem',
      render: action => <BadgeV2 variant="neutral">{typeLabel(action)}</BadgeV2>,
    },
    {
      key: 'daysWaiting', header: 'Waiting', sortable: true, width: '10rem',
      title: 'Time since the interview needing feedback, entry into review, or entry into the final-decision stage.',
      render: action => (
        <div className="space-y-1 whitespace-nowrap">
          <div className="font-medium tabular-nums">{action.daysWaiting} {action.daysWaiting === 1 ? 'day' : 'days'}</div>
          <div className="text-xs text-muted-foreground">Since {action.triggerDate
            ? action.triggerDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
            : NA}</div>
        </div>
      ),
    },
    {
      key: 'daysOverdue', header: 'Overdue', sortable: true, align: 'right', width: '10rem',
      title: 'Days beyond the configured response target for this action.',
      render: a => a.daysOverdue > 0
        ? <span className="whitespace-nowrap"><BadgeV2 variant={a.daysOverdue > 5 ? 'danger' : 'warning'}>{a.daysOverdue} {a.daysOverdue === 1 ? 'day' : 'days'} overdue</BadgeV2></span>
        : <BadgeV2 variant="success">On track</BadgeV2>,
    },
  ], [mask]);

  return (
    <div className="space-y-4">
      {/* Summary Cards */}
      <AnimatedEntry delay={0}>
        <MobileKpiGrid mobileVisible={3} desktopCols="md:grid-cols-3 md:gap-3">
          {Object.entries(ACTION_TYPE_META).map(([type, meta]) => {
            const count = countByType[type as HMActionType] || 0;
            return (
              <KPICardV2
                key={type}
                label={meta.label}
                helpText={ACTION_TILE_HELP[type as HMActionType]}
                value={count.toLocaleString()}
                // A tile filters the queue (the page's help says so); the
                // pressed tile is the state.
                isActive={filterType === type}
                onClick={() => setFilterType(filterType === type as HMActionType ? 'ALL' : type as HMActionType)}
              />
            );
          })}
        </MobileKpiGrid>
      </AnimatedEntry>

      {/* Filter indicator. A phone has the pressed tile: a banner dropping in
          here pushed the queue down on every tap. */}
      {!isMobile && filterType !== 'ALL' && (
        <AnimatedEntry animation="fade-in">
          <div className="glass-panel p-3 flex flex-wrap justify-between items-center gap-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-muted-foreground" />
              <span className="text-sm">
                Showing: <span className="font-semibold text-foreground">{ACTION_TYPE_META[filterType].label}</span>
                {' '}<BadgeV2 variant="neutral">{countByType[filterType].toLocaleString()} items</BadgeV2>
              </span>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setFilterType('ALL')}>
              Clear filter
            </Button>
          </div>
        </AnimatedEntry>
      )}

      {/* Actions Table */}
      <AnimatedEntry delay={80}>
      <div className="glass-panel overflow-hidden">
        <CandidateNamesScope candidateIds={visibleCandidateIds} notice={false}>
        <div className="p-4 border-b border-border space-y-3">
          {isMobile ? (
            // The count stays beside the search it follows.
            <div className="flex items-center gap-3">
              <Input type="search" leadingIcon={Search} wrapperClassName="min-w-0 flex-1"
                aria-label="Search pending actions" placeholder="Search roles, hiring managers or IDs…"
                value={searchTerm} onChange={event => setSearchTerm(event.target.value)} />
              <BadgeV2 variant="neutral">{sortedActions.length.toLocaleString()} actions</BadgeV2>
            </div>
          ) : (
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <LabelTitle>Pending actions queue</LabelTitle>
              <BadgeV2 variant="neutral">{sortedActions.length.toLocaleString()} actions</BadgeV2>
            </div>
            <Input type="search" leadingIcon={Search} wrapperClassName="w-full md:w-64"
              aria-label="Search pending actions" placeholder="Search roles, hiring managers or IDs…"
              value={searchTerm} onChange={event => setSearchTerm(event.target.value)} />
          </div>
          )}
          <QueueNamesNotice />
        </div>
        <DataTableV2
          columns={columns}
          data={table.pageRows}
          pagination={table.pagination}
          keyExtractor={action => action.rowKey}
          rowLabel={a => `${a.candidateLabel}: ${typeLabel(a)} on ${a.reqTitle}`}
          sortColumn={sortField}
          sortDirection={sortDirection}
          onSort={handleSort}
          onRowClick={openAction}
          fixedLayout={false}
          mobileCards={{
            titleKey: 'candidate',
            subtitleKey: 'reqTitle',
            badgeKey: 'daysOverdue',
            primaryKeys: ['actionType', 'daysWaiting'],
          }}
          minWidth="1050px"
          caption="Pending hiring manager actions: candidate, owner, next step, waiting time and overdue days"
          emptyState={
            actions.length === 0 && noInterviewRecords ? (
              // An empty queue over data with no interviews is not "caught up":
              // feedback that is due cannot be seen at all.
              <EmptyStateV2
                size="sm"
                className="py-0"
                icon={Activity}
                title="No feedback due that this data can show"
                description={NO_INTERVIEW_RECORDS.description}
              />
            ) : actions.length === 0 ? (
              <EmptyStateV2
                size="sm"
                className="py-0"
                tone="success"
                icon={CheckCircle}
                title="All caught up"
                description="No hiring manager action is waiting right now."
              />
            ) : (
              <EmptyStateV2
                size="sm"
                className="py-0"
                title="No actions match this filter"
                description="Clear the search or action filter to see the rest of the queue."
              />
            )
          }
        />
        </CandidateNamesScope>
      </div>
      </AnimatedEntry>
    </div>
  );
});
