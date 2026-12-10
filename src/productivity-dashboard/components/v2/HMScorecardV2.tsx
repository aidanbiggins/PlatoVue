// HM Scorecard Sub-component
// Extracted from HiringManagersTabV2.tsx

import React, { useState, useMemo } from 'react';
import { Search } from 'lucide-react';
import { LabelTitle } from './HeadingsV2';
import { EmptyStateV2 } from './EmptyStateV2';
import { DataTableV2, type DataTableColumn } from './table';
import { AnimatedEntry } from './AnimatedEntry';
import { BadgeV2 } from './hmShared';
import { NA } from './format';
import { Input, Segmented } from '../common/controls';
import { useMask } from '../../contexts/DataMaskingContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useTablePagination } from '../../hooks/useTablePagination';
import type { HMReqRollup } from '../../types/hmTypes';
import { HMDecisionBucket } from '../../types/hmTypes';
import type { Candidate } from '../../types/entities';
import type { EvidenceSectionSpec } from '../../types/evidence';
import { useEvidence } from './evidence';
import { evidenceRowsForRefs, evidenceSection } from '../../services/evidenceRows';
import type { HMEvidenceContext } from './HiringManagersTabV2';
import { EntityLink } from './common/EntityLink';

/**
 * Badge thresholds for this table only. They flag a req for the HM's
 * attention and are deliberately not the req-health ZOMBIE/STALLED cuts
 * (30d / 14-30d), which are measured from candidate activity rather than
 * from the req's own age and last stage movement. Values unchanged.
 */
const AGE_BADGE_DAYS = 60;
const STALL_BADGE_DAYS = 7;

const BUCKET_COLUMNS = [
  { bucket: HMDecisionBucket.HM_REVIEW, header: 'Resume review', title: 'Active candidates in the hiring-manager review stage: some waiting for a first look, some already screened with the advance-or-reject call still to make. Anyone whose scorecard is still owed is counted under Feedback due instead.', cls: 'bg-info-subtle text-info' },
  { bucket: HMDecisionBucket.HM_INTERVIEW_DECISION, header: 'Interview decision', title: 'Active candidates in the interview stage whose scorecards are all in. Anyone whose scorecard is still owed is counted under Feedback due instead.', cls: 'bg-info-subtle text-info' },
  { bucket: HMDecisionBucket.HM_FEEDBACK, header: 'Feedback due', title: 'Active candidates whose interview in their current stage has been held and whose scorecard has not been submitted. The one state where the wait is the hiring manager’s.', cls: 'bg-warning-subtle text-warning' },
  { bucket: HMDecisionBucket.HM_FINAL_DECISION, header: 'Final decision', title: 'Active candidates in the final stage whose scorecards are all in, awaiting a hiring decision.', cls: 'bg-warning-subtle text-warning' },
  { bucket: HMDecisionBucket.OFFER_DECISION, header: 'Offer decision', title: 'Active candidates in the offer-decision stage, not the number of offers made or accepted.', cls: 'bg-success-subtle text-success' },
  { bucket: HMDecisionBucket.OTHER, header: 'Other stages', title: 'Active candidates outside the named decision stages, including earlier pipeline stages.', cls: 'bg-muted text-muted-foreground' },
] as const;

/** Every bucket pipelineDepth counts (all but DONE), in the order a row's drawer lists them. */
const PIPELINE_BUCKETS: { bucket: HMDecisionBucket; label: string }[] = [
  { bucket: HMDecisionBucket.HM_REVIEW, label: 'HM review' },
  { bucket: HMDecisionBucket.HM_INTERVIEW_DECISION, label: 'Interview decision' },
  { bucket: HMDecisionBucket.HM_FEEDBACK, label: 'Feedback due' },
  { bucket: HMDecisionBucket.HM_FINAL_DECISION, label: 'Final decision' },
  { bucket: HMDecisionBucket.OFFER_DECISION, label: 'Offer decision' },
  { bucket: HMDecisionBucket.OTHER, label: 'Other' },
];

const inStageSince = (c: Candidate) => c.current_stage_entered_at ?? null;

interface HMScorecardV2Props {
  reqRollups: HMReqRollup[];
  selectedHmUserIds: Set<string>;
  onSelectReq?: (reqId: string) => void;
  /** Lets every row and bucket cell open the candidates it counted. Built by HiringManagersTabV2. */
  evidence?: HMEvidenceContext;
}

export const HMScorecardV2 = React.memo(function HMScorecardV2({
  reqRollups,
  onSelectReq,
  evidence
}: HMScorecardV2Props) {
  const { mask } = useMask();
  const { openEvidence } = useEvidence();
  const [sortField, setSortField] = useState<string>('daysSinceLastMovement');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [searchTerm, setSearchTerm] = useState('');
  const [view, setView] = useState<'health' | 'decisions'>('health');
  // On a phone the page's picker already names this view, so the card leads
  // with its search; the how-to-read text sits under the list it explains.
  const isMobile = useIsMobile();

  // Filter by search term
  const filteredRollups = useMemo(() => {
    if (!searchTerm) return reqRollups;
    const term = searchTerm.toLowerCase();
    return reqRollups.filter(r =>
      r.reqTitle.toLowerCase().includes(term) ||
      r.hmName.toLowerCase().includes(term) ||
      r.reqId.toLowerCase().includes(term) ||
      (r.reqNumber ?? '').toLowerCase().includes(term)
    );
  }, [reqRollups, searchTerm]);

  // Sort
  const sortedRollups = useMemo(() => {
    return [...filteredRollups].sort((a, b) => {
      let aVal: string | number | null = null;
      let bVal: string | number | null = null;

      switch (sortField) {
        case 'reqTitle':
          aVal = a.reqTitle.toLowerCase();
          bVal = b.reqTitle.toLowerCase();
          break;
        case 'reqAgeDays':
          aVal = a.reqAgeDays;
          bVal = b.reqAgeDays;
          break;
        case 'daysSinceLastMovement':
          aVal = a.daysSinceLastMovement ?? null;
          bVal = b.daysSinceLastMovement ?? null;
          break;
        case 'pipelineDepth':
          aVal = a.pipelineDepth;
          bVal = b.pipelineDepth;
          break;
        case 'hmName':
          aVal = a.hmName.toLowerCase();
          bVal = b.hmName.toLowerCase();
          break;
        case 'function':
          aVal = String(a.function ?? '').toLowerCase();
          bVal = String(b.function ?? '').toLowerCase();
          break;
        case 'level':
          aVal = String(a.level ?? '').toLowerCase();
          bVal = String(b.level ?? '').toLowerCase();
          break;
        case 'forecast':
          aVal = a.forecast?.likelyDate ? new Date(a.forecast.likelyDate).getTime() : null;
          bVal = b.forecast?.likelyDate ? new Date(b.forecast.likelyDate).getTime() : null;
          break;
        case 'risk':
          aVal = (a.riskFlags ?? []).reduce((n, f) => n + (f.severity === 'danger' ? 2 : 1), 0);
          bVal = (b.riskFlags ?? []).reduce((n, f) => n + (f.severity === 'danger' ? 2 : 1), 0);
          break;
        default:
          if (sortField.startsWith('bucket:')) {
            const bucket = sortField.slice(7) as keyof typeof a.candidatesByBucket;
            aVal = a.candidatesByBucket[bucket] ?? 0;
            bVal = b.candidatesByBucket[bucket] ?? 0;
          }
      }

      // Unknown values (e.g. a req with no opened_at) sort last in both directions.
      if (aVal === null && bVal === null) return 0;
      if (aVal === null) return 1;
      if (bVal === null) return -1;
      if (typeof aVal === 'string' && typeof bVal === 'string') {
        return sortDirection === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
      }
      return sortDirection === 'asc' ? (aVal as number) - (bVal as number) : (bVal as number) - (aVal as number);
    });
  }, [filteredRollups, sortField, sortDirection]);
  const table = useTablePagination(sortedRollups, 25, [searchTerm, sortField, sortDirection]);

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortDirection(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  // ---- Evidence: a row opens the candidates its Pipe counted, one section
  // per decision bucket; a bucket cell opens just that bucket. The ids come
  // from the rollup (candidateIdsByBucket), the same grouping that produced
  // the counts.
  // Each row carries where the hiring manager's decision stands, so a reader
  // sees "Scorecard in Sep 15 · no" rather than inferring a wait from the
  // bucket name. That is the 'reason' shape: candidate, date, req, stage, note.
  const bucketSection = (r: HMReqRollup, bucket: HMDecisionBucket, label: string): EvidenceSectionSpec | null => {
    if (!evidence) return null;
    const refs = (r.candidateIdsByBucket[bucket] ?? []).map(candidateId => {
      const c = evidence.candidateById.get(candidateId);
      return { candidateId, at: c ? inStageSince(c) : null, reason: r.hmDecisionNoteById[candidateId] ?? null };
    });
    return evidenceSection(bucket, label,
      evidenceRowsForRefs(refs, evidence.candidateById, evidence.lookup),
      'In stage since', 'reason');
  };
  const openReq = (r: HMReqRollup) => {
    if (!evidence) return;
    const sections = PIPELINE_BUCKETS
      .filter(({ bucket }) => (r.candidatesByBucket[bucket] ?? 0) > 0)
      .map(({ bucket, label }) => bucketSection(r, bucket, label))
      .filter((s): s is EvidenceSectionSpec => s !== null);
    openEvidence({
      title: r.reqTitle,
      description: `The ${r.pipelineDepth.toLocaleString()} active candidate${r.pipelineDepth === 1 ? '' : 's'} on ${r.reqNumber?.trim() || r.reqId}, by hiring manager decision bucket, as of ${evidence.asOfLabel}.`,
      sections: sections.length > 0 ? sections : [evidenceSection('pipe', 'Active candidates', [], 'In stage since')],
    });
  };
  const openBucket = (r: HMReqRollup, bucket: HMDecisionBucket, header: string) => {
    const section = bucketSection(r, bucket, PIPELINE_BUCKETS.find(b => b.bucket === bucket)?.label ?? header);
    if (!section || !evidence) return;
    openEvidence({
      title: `${header} · ${r.reqTitle}`,
      description: `Active candidates in the ${section.label.toLowerCase()} bucket on ${r.reqNumber?.trim() || r.reqId}, as of ${evidence.asOfLabel}.`,
      sections: [section],
    });
  };

  const columns = useMemo<DataTableColumn<HMReqRollup>[]>(() => [
    {
      key: 'reqTitle', header: 'Requisition', sortable: true, width: '17rem',
      headerClass: 'sticky left-0 z-20 bg-card border-r border-border',
      cellClass: 'sticky left-0 z-10 bg-card border-r border-border',
      render: r => (
        <div className="min-w-0 md:min-w-[13rem] max-w-[19rem] space-y-1 whitespace-normal">
          <div className="text-sm font-semibold text-foreground break-words"><EntityLink kind="role" id={r.reqId} from="Hiring managers">{r.reqTitle}</EntityLink></div>
          <div className="text-xs text-muted-foreground tabular-nums">{r.reqNumber?.trim() || r.reqId}</div>
          <div className="text-xs text-muted-foreground">Hiring manager: <EntityLink kind="hm" id={r.hmUserId} from="Hiring managers">{mask(r.hmName, 'name')}</EntityLink></div>
          <div className="text-xs text-muted-foreground">{[r.function, r.level].filter(Boolean).join(' · ')}</div>
        </div>
      ),
    },
    {
      key: 'reqAgeDays', header: 'Days open', sortable: true, align: 'right', width: '7rem', hidden: view !== 'health',
      title: 'Days since the requisition opened',
      render: r => r.reqAgeDays === null
        ? <span className="text-muted-foreground" title="Req open date not provided">{NA}</span>
        : r.reqAgeDays > AGE_BADGE_DAYS
          ? <BadgeV2 variant="danger">{r.reqAgeDays}d</BadgeV2>
          : <span className="text-muted-foreground">{r.reqAgeDays}d</span>,
    },
    {
      key: 'daysSinceLastMovement', header: 'No movement', sortable: true, align: 'right', width: '9rem', hidden: view !== 'health',
      title: 'Days since a candidate on this req last changed stage',
      render: r => r.daysSinceLastMovement === null
        ? <span className="text-muted-foreground">{NA}</span>
        : r.daysSinceLastMovement > STALL_BADGE_DAYS
          ? <BadgeV2 variant="warning">{r.daysSinceLastMovement}d</BadgeV2>
          : <span className="text-muted-foreground">{r.daysSinceLastMovement}d</span>,
    },
    {
      key: 'pipelineDepth', header: 'Active candidates', sortable: true, align: 'right', width: '10rem',
      title: 'Candidates still in the pipeline, across all decision stages. Select a count to see the people behind it.',
      render: r => (
        <button
          type="button"
          aria-label={`Pipeline on ${r.reqTitle}: ${r.pipelineDepth}`}
          onClick={e => { e.stopPropagation(); openReq(r); }}
          className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] -my-2 px-1 rounded-md hover:bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {r.pipelineDepth < 3
            ? <BadgeV2 variant="danger">{r.pipelineDepth}</BadgeV2>
            : <span className="font-semibold">{r.pipelineDepth}</span>}
        </button>
      ),
    },
    ...BUCKET_COLUMNS.map(({ bucket, header, title, cls }, idx) => ({
      key: `bucket:${bucket}`,
      header,
      title,
      hidden: view !== 'decisions',
      sortable: true,
      align: 'center' as const,
      width: '10rem',
      headerClass: idx === 0 ? 'border-l border-border' : undefined,
      cellClass: idx === 0 ? 'border-l border-border' : undefined,
      render: (r: HMReqRollup) => (
        <button
          type="button"
          aria-label={`${header} on ${r.reqTitle}: ${r.candidatesByBucket[bucket] ?? 0}`}
          onClick={e => { e.stopPropagation(); openBucket(r, bucket, header); }}
          className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] -my-2 px-1 rounded-md hover:bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {r.candidatesByBucket[bucket] > 0 ? (
            <span className={`inline-flex items-center justify-center px-2 py-0.5 rounded-md text-micro font-medium ${cls}`}>
              {r.candidatesByBucket[bucket]}
            </span>
          ) : (
            <span className="text-muted-foreground">0</span>
          )}
        </button>
      ),
    })),
    {
      key: 'forecast', header: 'Estimated fill', sortable: true, width: '10rem', hidden: view !== 'health',
      title: 'Rough estimate based on the furthest active stage, fixed stage-duration assumptions and pipeline size. Not the Monte Carlo forecast or a committed start date.',
      headerClass: 'border-l border-border', cellClass: 'border-l border-border',
      render: r => r.forecast?.likelyDate
        ? <span className="font-medium whitespace-nowrap">{new Date(r.forecast.likelyDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
        : <span className="text-muted-foreground">{NA}</span>,
    },
    {
      key: 'risk', header: 'Needs attention', sortable: true, width: '12rem', hidden: view !== 'health',
      title: 'Rule-based flags such as a thin pipeline or overdue feedback. Select the row to inspect its candidates.',
      render: r => r.riskFlags && r.riskFlags.length > 0 ? (
        <div className="flex flex-wrap gap-1 whitespace-normal">
          {r.riskFlags.map((flag, index) => (
            <BadgeV2 key={index} variant={flag.severity === 'danger' ? 'danger' : 'warning'}>{flag.label}</BadgeV2>
          ))}
        </div>
      ) : (
        <span className="text-sm text-muted-foreground">No flags</span>
      ),
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- openReq/openBucket close over `evidence`, the one dependency that changes
  ], [view, mask, evidence]);

  // How to read each view is in the page's help (HIRING_MANAGERS_PAGE_HELP).
  const search = (
    <Input
      type="search"
      leadingIcon={Search}
      wrapperClassName={isMobile ? 'min-w-0 flex-1' : 'w-full md:w-56'}
      placeholder="Search roles or HMs"
      value={searchTerm}
      onChange={e => setSearchTerm(e.target.value)}
      aria-label="Search requisitions"
    />
  );

  return (
    <AnimatedEntry>
    <div className="glass-panel overflow-hidden">
      {isMobile ? (
        // The count and its date stay beside the search they follow.
        <div className="p-4 border-b border-border flex items-center gap-3">
          {search}
          <div className="shrink-0 flex flex-col items-end gap-0.5">
            <BadgeV2 variant="neutral">{sortedRollups.length.toLocaleString()} reqs</BadgeV2>
            {evidence && <span className="whitespace-nowrap text-xs text-muted-foreground">As of {evidence.asOfLabel}</span>}
          </div>
        </div>
      ) : (
      <div className="p-4 border-b border-border flex flex-col md:flex-row md:justify-between md:items-center gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <LabelTitle>Open requisitions scorecard</LabelTitle>
          <BadgeV2 variant="neutral">{sortedRollups.length.toLocaleString()} reqs</BadgeV2>
          {evidence && <span className="whitespace-nowrap text-xs text-muted-foreground">As of {evidence.asOfLabel}</span>}
        </div>
        {search}
      </div>
      )}
      <div className="px-4 py-3 border-b border-border">
        <Segmented
          ariaLabel="Scorecard detail"
          value={view}
          onChange={next => {
            setView(next);
            setSortField(next === 'health' ? 'daysSinceLastMovement' : 'pipelineDepth');
            setSortDirection('desc');
          }}
          options={[{ value: 'health', label: 'Role health' }, { value: 'decisions', label: 'Decision stages' }]}
        />
      </div>
      <DataTableV2
        key={view}
        columns={columns}
        data={table.pageRows}
        pagination={table.pagination}
        keyExtractor={r => r.reqId}
        rowLabel={r => r.reqTitle}
        sortColumn={sortField}
        sortDirection={sortDirection}
        onSort={handleSort}
        onRowClick={r => { onSelectReq?.(r.reqId); openReq(r); }}
        fixedLayout={false}
        mobileCards={{
          titleKey: 'reqTitle',
          badgeKey: view === 'health' ? 'risk' : undefined,
          primaryKeys: view === 'health'
            ? ['reqAgeDays', 'daysSinceLastMovement', 'pipelineDepth']
            : ['pipelineDepth', `bucket:${HMDecisionBucket.HM_REVIEW}`, `bucket:${HMDecisionBucket.HM_FEEDBACK}`],
        }}
        minWidth={view === 'health' ? '1000px' : '1320px'}
        caption={view === 'health' ? 'Open requisition health and planning estimates' : 'Active candidates by hiring-manager decision stage'}
        emptyState={
          <EmptyStateV2
            size="sm"
            className="py-0"
            title="No open requisitions"
            description="Clear the search or a filter to see requisitions here."
          />
        }
      />
    </div>
    </AnimatedEntry>
  );
});
