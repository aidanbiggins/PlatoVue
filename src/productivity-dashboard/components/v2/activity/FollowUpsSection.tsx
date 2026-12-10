'use client';

/**
 * Follow-ups, as of today: scorecards owed for sittings held in the range,
 * candidates untouched for 14 days or more, and applications waiting more
 * than 7 days. Each headline opens its rows. Under the three tiles, one
 * full-width list at a time (chase, nudge, by role), picked with a segmented
 * switch: each list is itself the evidence (one row per thing owed), and a
 * third of the page was too narrow for any of them.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { ViewSwitch } from '../../common/controls';
import { KPICardV2 } from '../KPICardV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { DataTableV2, type DataTableColumn } from '../table';
import { CandidateNamesScope } from '../common/CandidateLabel';
import { NA } from '../format';
import type { Requisition, User } from '../../../types/entities';
import {
  ACTIVITY_BANDS,
  ACTIVITY_LIST_LIMIT,
  scorecardsOwedKnown,
  type ActivityFollowUps,
  type BacklogReqRow,
  type NudgeRow,
  type ScorecardChaseRow,
} from '../../../types/recruiterProductivityTypes';
import { CALENDAR_STAGE_LABEL } from '../../../services/interviewCalendarService';
import { CandidateCell, ReqCell, SectionShell, daysCell, useUserLabel } from './activityShared';
import { useActivityEvidence, type EvidenceIndexes } from './activityEvidence';
import { toEvidenceRefs } from './productivityEvidence';
import { PRODUCTIVITY_COPY } from './productivityHelp';

const SUBTITLE = 'Follow-ups';

export interface FollowUpsSectionProps {
  followUps: ActivityFollowUps;
  requisitions: Requisition[];
  /** The page's evidence indexes (its ProductivityEvidenceContext): the candidate index and lookup are not rebuilt here. */
  indexes: EvidenceIndexes;
  users: User[];
}

type Sort = { column: string; direction: 'asc' | 'desc' };
type FollowUpList = 'chase' | 'nudge' | 'backlog';

/** Rows per page of a follow-up list. */
const LIST_PAGE_SIZE = 10;

/** One page of a list, clamped so a shorter list never strands the reader past its end. */
function pageOf<T>(rows: T[], page: number): { rows: T[]; page: number } {
  const last = Math.max(0, Math.ceil(rows.length / LIST_PAGE_SIZE) - 1);
  const at = Math.min(page, last);
  return { rows: rows.slice(at * LIST_PAGE_SIZE, (at + 1) * LIST_PAGE_SIZE), page: at };
}

function sortBy<T>(rows: T[], sort: Sort, value: (row: T, column: string) => number | null): T[] {
  const dir = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = value(a, sort.column);
    const bv = value(b, sort.column);
    if (av === null && bv !== null) return 1;
    if (bv === null && av !== null) return -1;
    if (av === null || bv === null) return 0;
    return dir * (av - bv);
  });
}

export function FollowUpsSection({ followUps, requisitions, indexes, users }: FollowUpsSectionProps) {
  const { openEvidence, sectionFor } = useActivityEvidence(indexes);
  const phone = useIsMobile();
  const userLabel = useUserLabel(users);
  const reqById = useMemo(() => new Map(requisitions.map(r => [r.req_id, r])), [requisitions]);
  const candidateById = indexes.candidateById;
  const atsIdOf = useCallback((id: string) => candidateById.get(id)?.ats_candidate_id ?? null, [candidateById]);
  const [chaseSort, setChaseSort] = useState<Sort>({ column: 'daysWaiting', direction: 'desc' });
  const [nudgeSort, setNudgeSort] = useState<Sort>({ column: 'daysSinceActivity', direction: 'desc' });
  const [backlogSort, setBacklogSort] = useState<Sort>({ column: 'backlog', direction: 'desc' });
  const [pickedList, setPickedList] = useState<FollowUpList | null>(null);
  const [listPage, setListPage] = useState(0);

  const { scorecards, untouched, backlog } = followUps;
  const asOf = format(new Date(followUps.asOf), 'MMM d');
  // Owed is a count only when a held sitting was checked against named interviewers.
  const owedKnown = scorecardsOwedKnown(scorecards);

  // ── Scorecards owed ──────────────────────────────────────
  const openScorecards = () => openEvidence({
    title: 'Scorecards owed',
    subtitle: SUBTITLE,
    description: `Scorecards for ${scorecards.sittingsHeld.toLocaleString()} interview sittings held in the range, as of ${asOf}: owed, in late, not due yet, and sittings that cannot be checked.`,
    sections: [
      sectionFor('owed', 'Owed', toEvidenceRefs(scorecards.owedRefs), 'Interviewed on'),
      sectionFor('late', 'Came in late', toEvidenceRefs(scorecards.lateRefs), 'Submitted on'),
      sectionFor('notDue', 'Not due yet', toEvidenceRefs(scorecards.notDueRefs), 'Interviewed on'),
      sectionFor('unchecked', 'Cannot be checked', toEvidenceRefs(scorecards.uncheckedRefs), 'Interviewed on'),
    ],
    note: PRODUCTIVITY_COPY.scorecardsNote,
  });
  const scorecardSubtitle = scorecards.sittingsHeld === 0
    ? 'No interview sittings in the range to check'
    : !owedKnown
      ? `${scorecards.unchecked.toLocaleString()} sittings name no interviewer, so nothing can be matched`
      : [
        scorecards.oldestOwedDays !== null ? `oldest ${scorecards.oldestOwedDays}d` : null,
        scorecards.late > 0 ? `${scorecards.late.toLocaleString()} late` : null,
        scorecards.notDue > 0 ? `${scorecards.notDue.toLocaleString()} not due` : null,
        scorecards.unchecked > 0 ? `${scorecards.unchecked.toLocaleString()} unchecked` : null,
      ].filter(Boolean).join(' · ') || 'Every card is in';

  const chaseColumns = useMemo<DataTableColumn<ScorecardChaseRow>[]>(() => [
    { key: 'candidate', header: 'Candidate', width: '22%', render: (r) => <CandidateCell candidateId={r.candidateId} atsCandidateId={atsIdOf(r.candidateId)} /> },
    { key: 'req', header: 'Requisition', width: '22%', render: (r) => <ReqCell number={reqById.get(r.reqId)?.req_number ?? null} title={reqById.get(r.reqId)?.req_title ?? null} id={r.reqId} /> },
    { key: 'stage', header: 'Interview', render: (r) => <span className="text-xs">{r.interviewName ?? CALENDAR_STAGE_LABEL[r.stage] ?? NA}</span> },
    { key: 'interviewAt', header: 'Held', sortable: true, render: (r) => <span className="tabular-nums text-xs">{format(new Date(r.interviewAt), 'MMM d')}</span> },
    { key: 'interviewerId', header: 'Interviewer', render: (r) => <span className="block min-w-0 truncate" title={userLabel(r.interviewerId)}>{userLabel(r.interviewerId)}</span> },
    { key: 'chaserId', header: 'Recruiter', render: (r) => <span className="block min-w-0 truncate" title={userLabel(r.chaserId)}>{userLabel(r.chaserId)}</span> },
    { key: 'daysWaiting', header: 'Waiting', align: 'right', sortable: true, render: (r) => daysCell(r.daysWaiting) },
  ], [atsIdOf, reqById, userLabel]);
  const chaseRows = useMemo(
    () => sortBy(scorecards.chase, chaseSort, (r, c) => (c === 'interviewAt' ? r.interviewAt : r.daysWaiting)),
    [scorecards.chase, chaseSort]
  );

  // ── Untouched ────────────────────────────────────────────
  const openUntouched = () => openEvidence({
    title: `Untouched ${ACTIVITY_BANDS.nudgeDays}d+`,
    subtitle: SUBTITLE,
    description: `Active candidates with no logged action for ${ACTIVITY_BANDS.nudgeDays} days or more, as of ${asOf}, by how long; the shorter silences are listed after them for the shape.`,
    sections: [
      sectionFor('d14to30', '14–30 days', toEvidenceRefs(untouched.buckets.d14to30), 'Last activity', 'reason'),
      sectionFor('d30plus', '30 days or more', toEvidenceRefs(untouched.buckets.d30plus), 'Last activity', 'reason'),
      sectionFor('d7to14', '7–14 days', toEvidenceRefs(untouched.buckets.d7to14), 'Last activity', 'reason'),
      sectionFor('lt7', 'Under 7 days', toEvidenceRefs(untouched.buckets.lt7), 'Last activity', 'reason'),
    ],
    note: PRODUCTIVITY_COPY.untouchedNote,
  });
  const nudgeColumns = useMemo<DataTableColumn<NudgeRow>[]>(() => [
    { key: 'candidate', header: 'Candidate', width: '24%', render: (r) => <CandidateCell candidateId={r.candidateId} atsCandidateId={atsIdOf(r.candidateId)} /> },
    { key: 'req', header: 'Requisition', width: '24%', render: (r) => <ReqCell number={reqById.get(r.reqId)?.req_number ?? null} title={reqById.get(r.reqId)?.req_title ?? null} id={r.reqId} /> },
    { key: 'daysSinceActivity', header: 'Silent', align: 'right', sortable: true, render: (r) => daysCell(r.daysSinceActivity) },
    {
      key: 'lastEventType',
      header: 'Last action',
      render: (r) => (
        <span className="text-xs text-muted-foreground">
          {r.lastEventType ? r.lastEventType.toLowerCase().replace(/_/g, ' ') : NA}
          {r.scheduledFor !== null && <span className="block">interview scheduled for {format(new Date(r.scheduledFor), 'MMM d')}</span>}
        </span>
      ),
    },
  ], [atsIdOf, reqById]);
  const nudgeRows = useMemo(
    () => sortBy(untouched.nudges, nudgeSort, (r) => r.daysSinceActivity),
    [untouched.nudges, nudgeSort]
  );

  // ── Applications waiting ─────────────────────────────────
  const openBacklog = () => openEvidence({
    title: `Applications waiting ${ACTIVITY_BANDS.backlogDays}d+`,
    subtitle: SUBTITLE,
    description: `Applications in the applied stage for more than ${ACTIVITY_BANDS.backlogDays} days, as of ${asOf}.`,
    sections: [sectionFor('backlog', 'Waiting', toEvidenceRefs(backlog.refs), 'Applied on')],
    note: PRODUCTIVITY_COPY.backlogNote,
  });
  const openBacklogReq = (r: BacklogReqRow) => {
    const req = reqById.get(r.reqId);
    openEvidence({
      title: req?.req_number ?? r.reqId,
      subtitle: SUBTITLE,
      description: `${r.backlog.toLocaleString()} of ${r.appliedNow.toLocaleString()} applications in the applied stage on ${req?.req_title ?? 'this role'} have waited more than ${ACTIVITY_BANDS.backlogDays} days, as of ${asOf}.`,
      sections: [
        sectionFor('backlog', `Waiting ${ACTIVITY_BANDS.backlogDays}d+`, toEvidenceRefs(r.backlogRefs), 'Applied on'),
        sectionFor('applied', 'In the applied stage', toEvidenceRefs(r.appliedNowRefs), 'Applied on'),
      ],
    });
  };
  const backlogColumns = useMemo<DataTableColumn<BacklogReqRow>[]>(() => [
    { key: 'req', header: 'Requisition', width: '40%', render: (r) => <ReqCell number={reqById.get(r.reqId)?.req_number ?? null} title={reqById.get(r.reqId)?.req_title ?? null} id={r.reqId} /> },
    { key: 'backlog', header: `Waiting ${ACTIVITY_BANDS.backlogDays}d+`, align: 'right', sortable: true, render: (r) => <span className="tabular-nums">{r.backlog.toLocaleString()}</span> },
    { key: 'appliedNow', header: 'In applied', align: 'right', sortable: true, render: (r) => <span className="tabular-nums">{r.appliedNow.toLocaleString()}</span> },
    { key: 'oldestWaitingDays', header: 'Oldest', align: 'right', sortable: true, render: (r) => daysCell(r.oldestWaitingDays) },
  ], [reqById]);
  const backlogRows = useMemo(
    () => sortBy(backlog.reqs, backlogSort, (r, c) => (c === 'appliedNow' ? r.appliedNow : c === 'oldestWaitingDays' ? r.oldestWaitingDays : r.backlog)),
    [backlog.reqs, backlogSort]
  );

  const capNote = (shown: number, total: number) => (total > shown ? `Showing the ${shown} longest waits of ${total.toLocaleString()}.` : null);

  // The lists that have rows, in the order of the tiles above them.
  const byRoleRows = backlogRows.slice(0, ACTIVITY_LIST_LIMIT);
  const lists: { value: FollowUpList; label: string }[] = [
    ...(scorecards.chase.length > 0 ? [{ value: 'chase' as const, label: `Chase list (${scorecards.chase.length.toLocaleString()})` }] : []),
    ...(untouched.nudges.length > 0 ? [{ value: 'nudge' as const, label: `Nudge list (${untouched.nudges.length.toLocaleString()})` }] : []),
    ...(backlog.reqs.length > 0 ? [{ value: 'backlog' as const, label: `By role (${backlog.reqs.length.toLocaleString()})` }] : []),
  ];
  const list = lists.some(l => l.value === pickedList) ? pickedList! : lists[0]?.value ?? null;
  const pickList = (next: FollowUpList) => { setPickedList(next); setListPage(0); };
  const chasePage = pageOf(chaseRows, listPage);
  const nudgePage = pageOf(nudgeRows, listPage);
  const backlogPage = pageOf(byRoleRows, listPage);
  const listNote = list === 'chase' ? capNote(scorecards.chase.length, scorecards.owed)
    : list === 'nudge' ? capNote(untouched.nudges.length, untouched.count)
    : list === 'backlog' && backlog.reqs.length > byRoleRows.length ? `Showing ${byRoleRows.length} of ${backlog.reqs.length.toLocaleString()} roles.`
    : null;

  const tiles = [
        <KPICardV2
          key="scorecards"
          label="Scorecards owed"
          value={owedKnown ? scorecards.owed.toLocaleString() : NA}
          subtitle={scorecardSubtitle}
          accent={scorecards.overdue > 0 ? 'warning' : undefined}
          helpText={PRODUCTIVITY_COPY.scorecardsNote}
          onClick={openScorecards}
        />,
        <KPICardV2
          key="untouched"
          label={`Untouched ${ACTIVITY_BANDS.nudgeDays}d+`}
          value={untouched.count.toLocaleString()}
          subtitle={`${untouched.buckets.d30plus.length.toLocaleString()} for 30 days or more`}
          helpText={PRODUCTIVITY_COPY.untouchedNote}
          onClick={openUntouched}
        />,
        <KPICardV2
          key="backlog"
          label={`Applications waiting ${ACTIVITY_BANDS.backlogDays}d+`}
          value={backlog.count.toLocaleString()}
          subtitle={backlog.oldestWaitingDays !== null ? `Oldest ${backlog.oldestWaitingDays}d` : 'None waiting'}
          helpText={PRODUCTIVITY_COPY.backlogNote}
          onClick={openBacklog}
        />,
  ];

  return (
    <SectionShell id="productivity-follow-ups" title={`Follow-ups · as of ${asOf}`}>
      {/* On a phone the three tiles sit two-up, each still opening its rows. */}
      {phone ? (
        <MobileKpiGrid mobileVisible={3} desktopCols="md:grid-cols-3">{tiles}</MobileKpiGrid>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">{tiles}</div>
      )}

      {list && (
        <div className="mt-5" data-testid="productivity-follow-up-lists">
          <div className="mb-3 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            {/* A phone picks the list from one Show picker (no strip that
                scrolls sideways), with what it holds under it. */}
            <ViewSwitch ariaLabel="Follow-up list" label="Show" options={lists} value={list} onChange={pickList} className="max-w-full self-start overflow-x-auto" />
            {listNote && <p className="text-xs text-muted-foreground">{listNote}</p>}
          </div>
          {list === 'chase' && (
            <CandidateNamesScope candidateIds={chasePage.rows.map(r => r.candidateId)}>
              <DataTableV2
                columns={chaseColumns}
                data={chasePage.rows}
                keyExtractor={(r) => `${r.eventId}-${r.interviewerId ?? 'unknown'}`}
                rowLabel={(r) => `${reqById.get(r.reqId)?.req_number ?? r.reqId} · ${r.daysWaiting} days waiting`}
                sortColumn={chaseSort.column}
                sortDirection={chaseSort.direction}
                onSort={(column, direction) => { setListPage(0); setChaseSort({ column, direction }); }}
                noEvidence="This list is the evidence: one row per scorecard owed, with the candidate, the interview and who owes it."
                minWidth="760px"
                caption="Scorecards owed, longest wait first"
                mobileCards={{ titleKey: 'candidate', subtitleKey: 'req', primaryKeys: ['daysWaiting', 'interviewAt', 'interviewerId'] }}
                pagination={{ page: chasePage.page, pageSize: LIST_PAGE_SIZE, totalItems: chaseRows.length, onPageChange: setListPage }}
              />
            </CandidateNamesScope>
          )}
          {list === 'nudge' && (
            <CandidateNamesScope candidateIds={nudgePage.rows.map(r => r.candidateId)}>
              <DataTableV2
                columns={nudgeColumns}
                data={nudgePage.rows}
                keyExtractor={(r) => r.candidateId}
                rowLabel={(r) => `${reqById.get(r.reqId)?.req_number ?? r.reqId} · silent ${r.daysSinceActivity ?? 0} days`}
                sortColumn={nudgeSort.column}
                sortDirection={nudgeSort.direction}
                onSort={(column, direction) => { setListPage(0); setNudgeSort({ column, direction }); }}
                noEvidence="This list is the evidence: one row per candidate waiting on a nudge, with the requisition and the last action logged."
                minWidth="640px"
                caption="Candidates untouched longest, first"
                mobileCards={{ titleKey: 'candidate', subtitleKey: 'req', primaryKeys: ['daysSinceActivity', 'lastEventType'] }}
                pagination={{ page: nudgePage.page, pageSize: LIST_PAGE_SIZE, totalItems: nudgeRows.length, onPageChange: setListPage }}
              />
            </CandidateNamesScope>
          )}
          {list === 'backlog' && (
            <DataTableV2
              columns={backlogColumns}
              data={backlogPage.rows}
              keyExtractor={(r) => r.reqId}
              rowLabel={(r) => `${reqById.get(r.reqId)?.req_number ?? r.reqId} · ${r.backlog} waiting`}
              sortColumn={backlogSort.column}
              sortDirection={backlogSort.direction}
              onSort={(column, direction) => { setListPage(0); setBacklogSort({ column, direction }); }}
              onRowClick={openBacklogReq}
              minWidth="520px"
              caption="Roles with applications waiting"
              mobileCards={{ titleKey: 'req', primaryKeys: ['backlog', 'appliedNow', 'oldestWaitingDays'] }}
              pagination={{ page: backlogPage.page, pageSize: LIST_PAGE_SIZE, totalItems: byRoleRows.length, onPageChange: setListPage }}
            />
          )}
        </div>
      )}
    </SectionShell>
  );
}
