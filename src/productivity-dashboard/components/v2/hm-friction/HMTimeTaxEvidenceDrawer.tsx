'use client';

/**
 * HMTimeTaxEvidenceDrawer
 *
 * Answers "why is this hiring manager showing a 23% time tax?" with the rows
 * the number was computed from: the formula with its real inputs, every
 * measured wait behind the two medians, and the candidates still waiting right
 * now.
 *
 * Everything here comes from `HiringManagerFriction.evidence`, which is
 * populated in the same loops that compute the medians — so the rows shown ARE
 * the medians' inputs, not a re-derivation that could drift.
 */

import React, { useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';

import { GlassDrawer, STAT_LABEL } from '../../common';
import { EmptyStateTitle, LabelTitle } from '../HeadingsV2';
import { DataTableV2, DataTableColumn, SortDirection } from '../table';
import { NA } from '../format';
import { CandidateLabel, CandidateNamesScope } from '../common/CandidateLabel';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMask } from '../../../contexts/DataMaskingContext';
import { candidateRowLabel } from '../../../services/atsLinks';
import { cycleHoursFromComposition } from '../../../services/complexityScoring';
import type { HiringManagerFriction, HMWaitObservation } from '../../../types/metrics';
import { cycleGapNote } from '../hmShared';
import { EntityLink } from '../common/EntityLink';
import { personLineProps, useReportingLinesOn } from '../common/personLine';
import { calendarDays } from '../../../../shared/calendarDays';

interface HMTimeTaxEvidenceDrawerProps {
  open?: boolean;
  hm: HiringManagerFriction;
  onClose: () => void;
}

/** Section header — one look for every block inside the overlay family. */
const SECTION_HEADER = 'mb-3 pb-2 border-b border-border/50';
/** Hours rendered as days with one decimal, matching the tab's day readings. */
function formatDays(hours: number | null): string {
  if (hours === null) return NA;
  return `${(hours / 24).toFixed(1)}d`;
}

function formatMoment(date: Date | null): string {
  if (!date) return NA;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

interface WaitRow {
  key: string;
  candidateId: string;
  atsCandidateId: string | null;
  /** Id-derived label ("Application 10000001") for sorting; a name is a display overlay. */
  candidateLabel: string;
  reqId: string;
  reqLabel: string;
  kindLabel: string;
  hours: number;
  startedAt: Date;
  endedAt: Date | null;
  stage: string;
  open: boolean;
  /** For a missing scorecard: which interview, and whose card ("Final Panel Interview · Jane Doe"). */
  sitting: Sitting | null;
}

/** The interview and the interviewers (masked names) whose card it is. */
interface Sitting {
  interview: string | null;
  people: Array<{ id: string; name: string }>;
}

export function HMTimeTaxEvidenceDrawer({ open, hm, onClose }: HMTimeTaxEvidenceDrawerProps) {
  const { state } = useDashboard();
  const { mask } = useMask();
  const linesOn = useReportingLinesOn();
  const [sortColumn, setSortColumn] = useState<string>('hours');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  const candidates = state.dataStore.candidates;
  const requisitions = state.dataStore.requisitions;

  // The Greenhouse person id needed for a deep link lives on the candidate
  // record, so index it once rather than scanning per row.
  const atsIdByCandidate = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const c of candidates) map.set(c.candidate_id, c.ats_candidate_id ?? null);
    return map;
  }, [candidates]);

  const userNameById = useMemo(() => new Map(state.dataStore.users.map(u => [u.user_id, u.name])), [state.dataStore.users]);
  /**
   * A panel is several interviews of one candidate, each owing its own card,
   * so a missing-scorecard row says which interview and whose card it is.
   */
  const sittingOf = useMemo(() => (o: HMWaitObservation): Sitting | null => {
    if (o.kind !== 'feedback') return null;
    const people = (o.interviewerIds ?? []).flatMap(id => { const n = userNameById.get(id); return n ? [{ id, name: mask(n, 'name') }] : []; });
    if (o.interviewName && people.length > 0) return { interview: o.interviewName, people };
    if (o.interviewName != null) return o.interviewName ? { interview: o.interviewName, people: [] } : null;
    return people.length > 0 ? { interview: null, people } : null;
  }, [userNameById, mask]);

  const reqLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of requisitions) {
      const number = r.req_number || r.req_id;
      map.set(r.req_id, r.req_title ? `${number} · ${r.req_title}` : number);
    }
    return map;
  }, [requisitions]);

  const toRow = useMemo(() => {
    return (o: HMWaitObservation, index: number): WaitRow => {
      return {
        key: `${o.kind}-${o.candidateId}-${o.startedAt.getTime()}-${index}`,
        candidateId: o.candidateId,
        atsCandidateId: atsIdByCandidate.get(o.candidateId) ?? null,
        candidateLabel: candidateRowLabel(null, o.candidateId),
        reqId: o.reqId,
        reqLabel: reqLabelById.get(o.reqId) || o.reqId || NA,
        kindLabel: o.kind === 'feedback' ? 'Feedback' : 'Decision',
        hours: o.hours,
        startedAt: o.startedAt,
        endedAt: o.endedAt,
        stage: o.stage ? o.stage.replace(/_/g, ' ') : NA,
        open: o.endedAt === null,
        sitting: o.endedAt === null ? sittingOf(o) : null,
      };
    };
  }, [atsIdByCandidate, reqLabelById, sittingOf]);

  const measuredRows = useMemo(() => {
    const all = [...hm.evidence.feedbackWaits, ...hm.evidence.decisionWaits];
    return all.map(toRow);
  }, [hm.evidence.feedbackWaits, hm.evidence.decisionWaits, toRow]);

  const openRows = useMemo(() => {
    const all = [...hm.evidence.openDecisions, ...hm.evidence.missingFeedback];
    return all.map(toRow).sort((a, b) => b.hours - a.hours);
  }, [hm.evidence.openDecisions, hm.evidence.missingFeedback, toRow]);

  const sortedRows = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    return [...measuredRows].sort((a, b) => {
      switch (sortColumn) {
        case 'candidate': return dir * a.candidateLabel.localeCompare(b.candidateLabel);
        case 'req': return dir * a.reqLabel.localeCompare(b.reqLabel);
        case 'kind': return dir * a.kindLabel.localeCompare(b.kindLabel);
        case 'from': return dir * (a.startedAt.getTime() - b.startedAt.getTime());
        case 'to': return dir * ((a.endedAt?.getTime() ?? 0) - (b.endedAt?.getTime() ?? 0));
        case 'stage': return dir * a.stage.localeCompare(b.stage);
        case 'hours':
        default: return dir * (a.hours - b.hours);
      }
    });
  }, [measuredRows, sortColumn, sortDirection]);

  // Each list resolves names for exactly the rows it shows.
  const sortedRowIds = useMemo(() => sortedRows.map((r) => r.candidateId), [sortedRows]);
  const openRowIds = useMemo(() => openRows.map((r) => r.candidateId), [openRows]);

  const handleSort = (column: string, direction: SortDirection) => {
    setSortColumn(column);
    setSortDirection(direction);
  };

  const columns: DataTableColumn<WaitRow>[] = [
    {
      key: 'candidate',
      header: 'Candidate',
      sortable: true,
      width: '20%',
      render: (row) => <CandidateLabel candidateId={row.candidateId} atsCandidateId={row.atsCandidateId} from="HM friction" onOpenPage={onClose} />,
    },
    {
      key: 'req',
      header: 'Req',
      sortable: true,
      width: '18%',
      render: (row) => <span className="block break-words text-muted-foreground" title={row.reqLabel}><EntityLink kind="role" id={row.reqId} from="HM friction">{row.reqLabel}</EntityLink></span>,
    },
    { key: 'kind', header: 'Wait type', sortable: true, width: '12%', render: (row) => row.kindLabel },
    {
      key: 'hours',
      header: 'Waited',
      sortable: true,
      align: 'right',
      width: '8%',
      render: (row) => <span className="tabular-nums">{formatDays(row.hours)}</span>,
    },
    { key: 'from', header: 'From', sortable: true, width: '14%', render: (row) => formatMoment(row.startedAt) },
    {
      key: 'to',
      header: 'To',
      sortable: true,
      width: '14%',
      render: (row) => (row.endedAt ? formatMoment(row.endedAt) : <span className="text-warning">still waiting</span>),
    },
    { key: 'stage', header: 'Stage', sortable: true, width: '14%', render: (row) => row.stage },
  ];

  // ---- The formula, with this HM's real numbers ----
  const feedbackHours = hm.feedbackLatencyMedian;
  const decisionHours = hm.decisionLatencyMedian;
  const cycleHours = cycleHoursFromComposition(hm.composition);
  const tax = hm.composition.timeTaxPercent;

  // Every input the time tax needs and does not have. An unmeasured wait is
  // missing, never 0: the tax needs both waits and a timed stage.
  const missing: string[] = [];
  if (feedbackHours === null) missing.push('no scorecard was submitted after any completed interview');
  if (decisionHours === null) missing.push('no interviewed candidate reached an offer or a rejection');
  const cycleGap = cycleGapNote(hm);
  if (cycleGap) missing.push(`${cycleGap}, so there is no cycle to divide by`);

  return (
    <GlassDrawer
      open={open}
      title={mask(hm.hmName)}
      subtitle="Hiring manager"
      description="How waiting for feedback and decisions affects this hiring manager’s recruiting cycle."
      onClose={onClose}
      size="lg"
    >
      {/* 1. The formula, with real numbers */}
      <div>
        <LabelTitle className={SECTION_HEADER}>How the number is built</LabelTitle>
        <div className="rounded-lg bg-muted/30 border border-border/50 p-3 space-y-2 text-sm">
          <div className="flex flex-col md:flex-row md:justify-between gap-1">
            <span className={STAT_LABEL}>Feedback wait</span>
            <span className="tabular-nums text-foreground">
              {feedbackHours === null
                ? NA
                : `median ${formatDays(feedbackHours)} over ${hm.feedbackSampleSize} scorecard${hm.feedbackSampleSize === 1 ? '' : 's'}`}
            </span>
          </div>
          <div className="flex flex-col md:flex-row md:justify-between gap-1">
            <span className={STAT_LABEL}>Decision wait</span>
            <span className="tabular-nums text-foreground">
              {decisionHours === null
                ? NA
                : `median ${formatDays(decisionHours)} over ${hm.decisionSampleSize} decision${hm.decisionSampleSize === 1 ? '' : 's'}`}
            </span>
          </div>
          <div className="flex flex-col md:flex-row md:justify-between gap-1">
            <span className={STAT_LABEL}>Cycle</span>
            <span className="tabular-nums text-foreground">
              {cycleHours === null ? NA : `${formatDays(cycleHours)} (sum of stage medians)`}
            </span>
          </div>
          <div className="flex flex-col md:flex-row md:justify-between gap-1 border-t border-border/50 pt-2">
            <span className={`${STAT_LABEL} text-foreground`}>Time tax</span>
            <span className="tabular-nums font-bold text-foreground">
              {tax === null
                ? NA
                : `(${formatDays(hm.feedbackLatencyMedian)} + ${formatDays(hm.decisionLatencyMedian)}) / ${formatDays(cycleHours)} = ${tax}%`}
            </span>
          </div>
          {missing.length > 0 && (
            <div className="text-xs text-muted-foreground">
              Missing input: {missing.join('; ')}.
            </div>
          )}
        </div>
      </div>

      {/* 2. The waits behind the medians */}
      <div>
        <LabelTitle className={SECTION_HEADER}>
          Waits behind the medians ({measuredRows.length})
        </LabelTitle>
        {measuredRows.length === 0 ? (
          <div>
            <EmptyStateTitle className="text-sm mb-1">No measured wait</EmptyStateTitle>
            <p className="text-xs text-muted-foreground">
              No completed wait was measured for this hiring manager in this window.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto scroll-fade-x">
            <CandidateNamesScope candidateIds={sortedRowIds}>
            <DataTableV2
              columns={columns.map(column => ({
                ...column, cellClass: 'align-top [overflow-wrap:anywhere]',
                headerClass: '!whitespace-normal [&>span]:flex-wrap',
              }))}
              data={sortedRows}
              keyExtractor={(row) => row.key}
              sortColumn={sortColumn}
              sortDirection={sortDirection}
              onSort={handleSort}
              noEvidence="These rows are the evidence: every measured wait behind this hiring manager's two medians, one row per wait, with the candidate's ATS record linked."
              density="compact"
              mobileCards={{ titleKey: 'candidate', subtitleKey: 'req', primaryKeys: ['kind', 'hours', 'from', 'to'], disclosureLabel: 'Stage details', mobilePageSize: 5 }}
              caption="Every measured wait that feeds this hiring manager's latency medians"
            />
            </CandidateNamesScope>
          </div>
        )}
      </div>

      {/* 3. Still waiting right now */}
      <div>
        <LabelTitle className={SECTION_HEADER}>
          Waiting right now ({openRows.length})
        </LabelTitle>
        {openRows.length === 0 ? (
          <div>
            <EmptyStateTitle className="text-sm mb-1">Nobody waiting</EmptyStateTitle>
            <p className="text-xs text-muted-foreground">
              Nobody is currently waiting on this hiring manager.
            </p>
          </div>
        ) : (
          <CandidateNamesScope candidateIds={openRowIds} notice={false}>
          <div className="space-y-2">
            {openRows.map((row) => (
              <div key={row.key} className="space-y-2 p-4 rounded-2xl bg-warning/5 border border-warning/25">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-warning flex-shrink-0" />
                  <CandidateLabel candidateId={row.candidateId} atsCandidateId={row.atsCandidateId} className="text-sm font-medium text-foreground min-w-0" from="HM friction" onOpenPage={onClose} />
                </div>
                <p className="text-xs text-muted-foreground break-words"><EntityLink kind="role" id={row.reqId} from="HM friction">{row.reqLabel}</EntityLink></p>
                {row.sitting && (
                  <p className="text-xs text-foreground break-words">
                    {row.sitting.interview}{row.sitting.interview && row.sitting.people.length > 0 ? ' · ' : ''}
                    {row.sitting.people.map((person, index) => (
                      <React.Fragment key={`${person.id}-${index}`}>{index > 0 ? ', ' : ''}<span {...personLineProps(person.id, linesOn)}>{person.name}</span></React.Fragment>
                    ))}
                  </p>
                )}
                <div className="text-sm text-foreground tabular-nums">
                  {/* Calendar days, as the tile's longest and median wait count them. */}
                  {Math.max(0, calendarDays(new Date(), row.startedAt))}d{' '}
                  <span className="text-xs text-muted-foreground font-sans">
                    {row.kindLabel === 'Feedback' ? 'since the interview, no scorecard' : 'since the last interview, no decision'}
                  </span>
                </div>
              </div>
            ))}
          </div>
          </CandidateNamesScope>
        )}
      </div>

      {/* 4. What is not counted */}
      <p className="text-xs text-muted-foreground">
        Not counted as decisions: candidates who withdrew, declined the offer, or accepted it after their last
        interview. A missing scorecard is listed only while the candidate is still in process: once they are
        rejected, withdraw or are hired, nobody chases it. Open waits above are not in the medians either — there
        is nothing to measure until the scorecard or the decision lands.
      </p>
    </GlassDrawer>
  );
}

export default HMTimeTaxEvidenceDrawer;
