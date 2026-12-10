/**
 * RecordingsView — the Interviewers page's Recordings view: what the
 * connected recording tool (BrightHire) recorded, by interviewer and by the
 * tool's stage, beside the Greenhouse interviews the calls matched. Over the
 * page's date range and role filters. Every number opens its calls in the
 * shared evidence drawer. The counting rules are
 * services/interviewRecordingAnalytics.ts; the words are help/pageHelp/recordings.ts.
 *
 * Recordings confirm, never decide: held stays Greenhouse's rule, and a
 * person with no recordings shows a dash, never 0%. The counts cover only
 * what the sync has read: from the day its calls start
 * (connection.syncedFrom) up to the last finished sync
 * (connection.lastSyncedAt). A date range wholly outside that is not known,
 * never "no recorded calls", and before any sync has finished nothing is
 * counted at all.
 */
import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Mic } from 'lucide-react';
import { KPICardV2 } from '../KPICardV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { EmptyStateV2 } from '../EmptyStateV2';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { Button, Notice } from '../../common/controls';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { NA, formatDate, formatDateRange } from '../format';
import { useEvidence } from '../evidence';
import { EntityLink } from '../common/EntityLink';
import { useAuth } from '../../../../contexts/AuthContext';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMemberAccess } from '../../../hooks/dashboardContextObject';
import { useTablePagination } from '../../../hooks/useTablePagination';
import { recordingsBlind, useInterviewRecordingsReload, useInterviewRecordingsSnapshot } from '../../../hooks/useInterviewRecordings';
import { reqMatchesFilters } from '../../../services/filterUtils';
import { periodRows, owedRows } from './drill';
import { recordingEvidenceRows, recordingsErrorText } from '../../../services/interviewRecordingsService';
import {
  COVERAGE_UNKNOWN_LABEL,
  computeRecordingAnalytics,
  type InterviewerRecordingRow,
  type RecordingCoverage,
  type RecordingFigures,
  type StageRecordingRow,
} from '../../../services/interviewRecordingAnalytics';
import { INTERVIEW_RECORDINGS_BY_STAGE_HELP, INTERVIEW_RECORDINGS_HELP, INTERVIEW_RECORDINGS_TILE_HELP, RECORDINGS_SYNCED_FROM_HELP } from '../../../help/pageHelp/recordings';
import type { InterviewLedgerRow, InterviewerLoadReport } from '../../../services/interviewerLoadService';
import { RECORDING_PROVIDER_LABEL, VERIFIED_RECORDING_PROVIDERS, type InterviewRecording } from '../../../types/interviewRecordings';
import type { EvidenceRequest, EvidenceRow, EvidenceSectionSpec } from '../../../types/evidence';
import type { Requisition, User } from '../../../types/entities';

type Mask = (v: string, k: 'name') => string;
type RecordingData = { users: readonly Pick<User, 'user_id' | 'name'>[]; requisitions: readonly Pick<Requisition, 'req_id' | 'req_title' | 'req_number'>[] };

/** Where an admin connects a recording tool. */
export const RECORDINGS_SETTINGS_PATH = '/settings/integrations/interview-recordings';

const minutes = (n: number | null) => (n === null ? NA : `${Math.round(n)} min`);
const hours = (seconds: number | null) => (seconds === null ? NA : `${(Math.round(seconds / 360) / 10).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}h`);
const pct = (n: number | null) => (n === null ? NA : `${Math.round(n * 100)}%`);
/** "42 / 45 min": median recorded beside median booked. */
const recordedVsBooked = (f: RecordingFigures) => (f.medianRecordedMinutes === null || f.medianBookedMinutes === null
  ? NA : `${Math.round(f.medianRecordedMinutes)} / ${Math.round(f.medianBookedMinutes)} min`);

/** The drawer for a set of calls: matched to a Greenhouse interview first, then the rest. */
export function recordingsEvidenceRequest(
  title: string,
  description: string,
  recordings: readonly InterviewRecording[],
  data: RecordingData,
): EvidenceRequest {
  const matched = recordings.filter(r => r.matchStatus === 'matched');
  const rest = recordings.filter(r => r.matchStatus !== 'matched');
  const sections = [
    { key: 'matched', label: 'Matched to a Greenhouse interview', rows: matched },
    { key: 'unmatched', label: 'Not matched', rows: rest },
  ].filter((s, index) => s.rows.length > 0 || index === 0).map(s => ({
    key: s.key,
    label: s.label,
    dateHeader: 'Recorded',
    shape: 'recording' as const,
    rows: [],
    recordings: recordingEvidenceRows(s.rows, data),
  }));
  return {
    title,
    description,
    sections,
    note: 'Only calls the connected account can see in the recording tool are listed. An interview with no recording may still have happened.',
  };
}

/** A held interview (the interviewer load ledger's row) as the shared drawer lists interviews. */
function heldInterviewRow(r: InterviewLedgerRow, reqNumberOf: ReadonlyMap<string, string | null>): EvidenceRow {
  const step = r.kit ?? 'Interview';
  return {
    candidateId: r.candidateId,
    atsCandidateId: r.atsCandidateId,
    reqId: r.reqId,
    reqNumber: reqNumberOf.get(r.reqId) ?? null,
    reqTitle: r.reqTitle,
    currentStage: step,
    reason: null,
    at: r.startedAt,
    recruiterName: r.recruiterName,
    hiringManagerName: null,
    interview: {
      stage: step,
      kits: r.kit ? [r.kit] : [],
      interviewers: r.interviewerNames,
      endsAt: r.endedAt,
      days: [{ startedAt: r.startedAt, endedAt: r.endedAt }],
      status: 'Held',
    },
  };
}

/**
 * The held interviews behind a coverage share, recorded and not recorded:
 * the two sections add up to the share's "of N held". Then the calls that
 * recorded them.
 */
export function coverageEvidenceRequest(
  title: string,
  description: string,
  coverage: RecordingCoverage,
  heldRows: readonly InterviewLedgerRow[],
  recordings: readonly InterviewRecording[],
  data: RecordingData,
): EvidenceRequest {
  const reqNumberOf = new Map(data.requisitions.map(req => [req.req_id, req.req_number ?? null]));
  const rowOf = new Map<string, InterviewLedgerRow>();
  for (const row of heldRows) if (!rowOf.has(row.eventId)) rowOf.set(row.eventId, row);
  const recorded = new Set(coverage.recordedEventIds);
  const rowsFor = (ids: readonly string[]) => ids.map(id => rowOf.get(id)).filter((row): row is InterviewLedgerRow => !!row).map(row => heldInterviewRow(row, reqNumberOf));
  const recordedIds = new Set(coverage.recordedEventIds);
  const calls = recordings.filter(r => r.matchStatus === 'matched' && r.matchedEventId && recordedIds.has(r.matchedEventId));
  const sections: EvidenceSectionSpec[] = [
    { key: 'held-recorded', label: 'Held, recorded', dateHeader: 'Held', shape: 'interview', rows: rowsFor(coverage.heldEventIds.filter(id => recorded.has(id))) },
    { key: 'held-not-recorded', label: 'Held, no recording', dateHeader: 'Held', shape: 'interview', rows: rowsFor(coverage.heldEventIds.filter(id => !recorded.has(id))) },
    { key: 'calls', label: 'Calls that recorded them', dateHeader: 'Recorded', shape: 'recording', rows: [], recordings: recordingEvidenceRows(calls, data) },
  ];
  return {
    title,
    description,
    sections,
    sectionsNote: 'The held interviews, recorded and not, add up to the share\'s total; the calls are the recordings that matched them.',
    note: 'Only calls the connected account can see in the recording tool are listed. An interview with no recording may still have happened.',
  };
}

function CoverageCell({ c }: { c: RecordingCoverage }) {
  if (c.share === null) {
    const reason = c.unknownReason ? COVERAGE_UNKNOWN_LABEL[c.unknownReason] : undefined;
    return <span title={reason} aria-label={reason ? `Not known: ${reason}` : undefined}>{NA}</span>;
  }
  return (
    <span className="tabular-nums">
      {pct(c.share)}
      <span className="text-muted-foreground"> · {c.recordedEventIds.length} of {c.heldEventIds.length}</span>
    </span>
  );
}

/** Sort value; null when not known. */
const sortValue = (row: InterviewerRecordingRow | StageRecordingRow, column: string): number | null => {
  switch (column) {
    case 'hours': return row.recordedSeconds;
    case 'recorded': return row.medianRecordedMinutes;
    case 'after': return row.medianStartedAfterMinutes;
    case 'coverage': return 'coverage' in row ? row.coverage.share : null;
    default: return row.calls;
  }
};

/** Rows by a figure column: unknown sorts last in either direction, never as 0; ties by calls. */
export function sortRecordingRows<T extends InterviewerRecordingRow | StageRecordingRow>(rows: readonly T[], column: string, direction: SortDirection): T[] {
  const dir = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = sortValue(a, column);
    const y = sortValue(b, column);
    if (x === null || y === null) return (x === null ? 1 : 0) - (y === null ? 1 : 0) || b.calls - a.calls;
    return (x > y ? 1 : x < y ? -1 : 0) * dir || b.calls - a.calls;
  });
}

export function RecordingsView({ report, mask }: { report: InterviewerLoadReport; mask: Mask }) {
  const { state } = useDashboard();
  const { userRole } = useAuth();
  const blind = recordingsBlind(useMemberAccess()?.lockedFilters);
  const navigate = useNavigate();
  const { openEvidence } = useEvidence();
  const snapshot = useInterviewRecordingsSnapshot();
  const reload = useInterviewRecordingsReload();
  const isAdmin = userRole === 'admin' || userRole === 'super_admin';
  const { users, requisitions } = state.dataStore;
  const filters = state.filters;

  const [personSort, setPersonSort] = useState<{ column: string; direction: SortDirection }>({ column: 'calls', direction: 'desc' });
  const [stageSort, setStageSort] = useState<{ column: string; direction: SortDirection }>({ column: 'calls', direction: 'desc' });

  // The roles the master filters allow, by the interviewer load report's own rule; null when none is narrowed.
  const inScopeReqIds = useMemo(() => {
    if (!filters) return null;
    const wide = { ...filters, dateRange: { startDate: new Date(0), endDate: new Date(8.64e15) } };
    const ids = requisitions.filter(r => reqMatchesFilters(r, wide)).map(r => r.req_id);
    return ids.length === requisitions.length ? null : new Set(ids);
  }, [filters, requisitions]);

  const held = useMemo(() => owedRows(periodRows(report.ledger, report.period)), [report.ledger, report.period]);
  const syncedFromIso = snapshot.connection?.syncedFrom ?? null;
  const syncedThroughIso = snapshot.connection?.lastSyncedAt ?? null;
  const analytics = useMemo(() => computeRecordingAnalytics({
    recordings: snapshot.rows,
    window: report.period,
    held,
    inScopeReqIds,
    syncedFrom: syncedFromIso ? new Date(syncedFromIso) : null,
    syncedThrough: syncedThroughIso ? new Date(syncedThroughIso) : null,
  }), [snapshot.rows, report.period, held, inScopeReqIds, syncedFromIso, syncedThroughIso]);

  const nameOf = useMemo(() => new Map(users.map(u => [u.user_id, u.name])), [users]);
  const personName = (id: string) => mask(nameOf.get(id) ?? id, 'name');
  // The window counted: the date range, from the day the synced calls start.
  const range = formatDateRange(analytics.window.start, analytics.window.end);
  const data = { users, requisitions };
  const open = (title: string, description: string, recordings: readonly InterviewRecording[]) => openEvidence(recordingsEvidenceRequest(title, description, recordings, data));
  const openCoverage = (title: string, description: string, coverage: RecordingCoverage) => openEvidence(coverageEvidenceRequest(title, description, coverage, held, snapshot.rows, data));

  const people = useMemo(() => {
    const dir = personSort.direction === 'asc' ? 1 : -1;
    const rows = analytics.interviewers;
    if (personSort.column === 'name') return [...rows].sort((a, b) => personName(a.interviewerId).localeCompare(personName(b.interviewerId), undefined, { numeric: true }) * dir);
    return sortRecordingRows(rows, personSort.column, personSort.direction);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- personName reads nameOf and mask
  }, [analytics.interviewers, personSort, nameOf, mask]);
  const personTable = useTablePagination(people, 25, [personSort, mask]);

  const stages = useMemo(() => {
    const dir = stageSort.direction === 'asc' ? 1 : -1;
    const rows = analytics.byStage;
    if (stageSort.column === 'name') return [...rows].sort((a, b) => (a.stage ?? '').localeCompare(b.stage ?? '', undefined, { numeric: true }) * dir);
    return sortRecordingRows(rows, stageSort.column, stageSort.direction);
  }, [analytics.byStage, stageSort]);

  const status = snapshot.status;
  const conn = snapshot.connection;
  const tool = conn?.provider ? RECORDING_PROVIDER_LABEL[conn.provider] : 'the recording tool';

  if (status === 'unavailable') {
    return (
      <div className="glass-panel px-6">
        <EmptyStateV2
          icon={Mic}
          title="Interview recordings are not available here"
          description={blind ? 'Recordings cover the whole organization, so they are not shown with fixed filters.' : 'Recordings could not be read for this workspace.'}
        />
      </div>
    );
  }
  const tryAgain = <Button variant="secondary" onClick={() => { void reload(); }}>Try again</Button>;
  // The status call failed and never answered: whether a tool is connected is not known.
  if (status === 'check_failed') {
    return (
      <div className="glass-panel px-6">
        <EmptyStateV2
          icon={Mic}
          tone="warning"
          title="Could not check the recording connection"
          description="Nothing is counted until it can be checked."
          actions={tryAgain}
        />
      </div>
    );
  }
  // Rows never read (the first read failed, or is still running): nothing
  // is known, so no counts at all, never zeros.
  const neverRead = snapshot.loadedAt === null && status !== 'not_connected';
  if (neverRead && status === 'error') {
    return (
      <div className="glass-panel px-6">
        <EmptyStateV2
          icon={Mic}
          tone="warning"
          title="Could not read the recordings"
          description="Nothing is counted until they can be read."
          actions={tryAgain}
        />
      </div>
    );
  }
  if (status === 'loading' || neverRead) {
    return <div className="glass-panel p-6 text-sm text-muted-foreground" aria-busy="true"><span role="status">Loading recordings…</span></div>;
  }
  if (status === 'not_connected') {
    return (
      <div className="glass-panel px-6">
        <EmptyStateV2
          icon={Mic}
          title="No recording tool connected"
          description={isAdmin
            ? 'Connect BrightHire in Settings › Interview recordings to see recorded calls beside Greenhouse interviews.'
            : 'Ask an admin to connect BrightHire in Settings › Interview recordings.'}
          actions={isAdmin ? <Button onClick={() => navigate(RECORDINGS_SETTINGS_PATH)}>Open Interview recordings</Button> : undefined}
        />
      </div>
    );
  }
  if (conn?.provider && !VERIFIED_RECORDING_PROVIDERS.has(conn.provider)) {
    return (
      <div className="glass-panel px-6">
        <EmptyStateV2
          icon={Mic}
          title={`${tool} is connected`}
          description={`Numbers from ${tool} appear here once a sync is checked against your account. Until then, see Settings › Interview recordings.`}
          actions={isAdmin ? <Button variant="secondary" onClick={() => navigate(RECORDINGS_SETTINGS_PATH)}>Open Interview recordings</Button> : undefined}
        />
      </div>
    );
  }
  // The connection's problem, by its own status: also said before the first sync has finished.
  const neverSynced = status === 'first_sync';
  const statusNotice = conn?.status === 'reauth_required'
    ? <Notice tone="warning" compact>{tool} needs signing in again{isAdmin ? ' in Settings › Interview recordings' : '; ask an admin'}.{neverSynced ? '' : ' Numbers are from the last sync.'}</Notice>
    : conn?.status === 'error'
      ? <Notice tone="warning" compact>{recordingsErrorText(conn.statusDetail ?? conn.lastSyncError, tool)}{neverSynced ? '' : ' Numbers are from the last good sync.'}</Notice>
      : null;
  if (neverSynced) {
    // No sync has finished: whatever a cut-short first sync stored, nothing is counted yet.
    return (
      <>
        {statusNotice}
        <div className="glass-panel px-6">
          <EmptyStateV2
            icon={Mic}
            title={conn?.status === 'connected' ? 'First sync running' : 'First sync not finished'}
            description={`Recorded calls from ${tool} appear here when the first sync finishes.`}
          />
        </div>
      </>
    );
  }

  const t = analytics.team;
  // The rows were read before, but the last read failed: the numbers are from that earlier read.
  const readNotice = snapshot.rowsError
    ? <Notice tone="warning" compact action={<Button size="sm" variant="secondary" onClick={() => { void reload(); }}>Try again</Button>}>Could not refresh the recordings. Numbers are from the last read.</Notice>
    : null;
  // The dates counted, when the sync's reach cut the date range to other days than asked.
  const cutDates = !analytics.notSynced && (analytics.clipped || analytics.clippedEnd)
    && range !== formatDateRange(analytics.requestedWindow.start, analytics.requestedWindow.end);
  const syncedFromNotice = cutDates ? (
    <Notice tone="neutral" compact>
      <span title={RECORDINGS_SYNCED_FROM_HELP}>Recordings synced for {range}</span>{/* caption-ok: scope, the counts cover only the days the sync has read */}
    </Notice>
  ) : null;
  // The days the sync has read, in words: "from Dec 3", "through Dec 8", or both.
  const syncedSpan = [
    analytics.syncedFrom ? `from ${formatDate(analytics.syncedFrom)}` : null,
    analytics.syncedThrough ? `through ${formatDate(analytics.syncedThrough)}` : null,
  ].filter(Boolean).join(' ');
  const scopeNotice = analytics.outOfScope.length > 0 ? (
    <Notice tone="neutral" compact>
      {analytics.outOfScope.length.toLocaleString()} recorded call{analytics.outOfScope.length === 1 ? '' : 's'} in the date range on roles outside your filters not counted
    </Notice>
  ) : null;

  if (analytics.notSynced) {
    return (
      <>
        {statusNotice}
        {readNotice}
        <div className="glass-panel px-6">
          <EmptyStateV2
            icon={Mic}
            title={`Recordings not synced for ${formatDateRange(report.period.start, report.period.end)}`}
            description={`${tool} calls are synced ${syncedSpan || NA}, so this date range is not known. It is not a sign that nothing was recorded.`}
          />
        </div>
      </>
    );
  }

  if (t.calls === 0) {
    return (
      <>
        {statusNotice}
        {readNotice}
        {syncedFromNotice}
        {scopeNotice}
        <div className="glass-panel px-6">
          <EmptyStateV2
            icon={Mic}
            title={`No recorded calls in ${range}`}
            description={`${tool} has no calls the connected account can see in the date range. Interviews may still have happened.`}
          />
        </div>
      </>
    );
  }

  // A person's drawer: their calls, then (when their coverage is known) the held interviews behind "N of M".
  const personEvidenceRequest = (r: InterviewerRecordingRow): EvidenceRequest => {
    const title = `${personName(r.interviewerId)} · recordings`;
    const calls = recordingsEvidenceRequest(title, `Calls in ${range} with this person on the panel, as ${tool} lists them.`, r.recordings, data);
    if (r.coverage.share === null) return calls;
    const heldSections = coverageEvidenceRequest(title, '', r.coverage, held, snapshot.rows, data).sections.filter(section => section.shape === 'interview');
    return {
      ...calls,
      description: `Calls in ${range} with this person on the panel, as ${tool} lists them, and the ${r.coverage.heldEventIds.length.toLocaleString()} interviews they sat that were held in ${range}.`,
      sections: [...calls.sections, ...heldSections],
      sectionsNote: 'The held interviews, recorded and not, add up to the person\'s held interviews; the calls are every recording with them on the panel.',
    };
  };

  const personColumns: DataTableColumn<InterviewerRecordingRow>[] = [
    {
      key: 'name', header: 'Interviewer', sortable: true,
      render: r => <EntityLink kind="interviewer" id={r.interviewerId} from="Interviewers" className="max-w-full text-sm text-foreground"><span className="block min-w-0 truncate">{personName(r.interviewerId)}</span></EntityLink>,
    },
    { key: 'calls', header: 'Recorded calls', align: 'right', sortable: true, cellClass: 'tabular-nums', render: r => (r.calls === 0 ? <span title={COVERAGE_UNKNOWN_LABEL.no_recordings}>{NA}</span> : r.calls.toLocaleString()) },
    {
      key: 'hours', header: 'Recorded hours', align: 'right', sortable: true, cellClass: 'tabular-nums', title: INTERVIEW_RECORDINGS_TILE_HELP.hours,
      render: r => (
        <span>
          {hours(r.recordedSeconds)}
          {r.lengthUnknown.length > 0 && <span className="text-muted-foreground"> · {r.lengthUnknown.length} no length</span>}
        </span>
      ),
    },
    { key: 'recorded', header: 'Recorded / booked', align: 'right', sortable: true, cellClass: 'tabular-nums', title: INTERVIEW_RECORDINGS_TILE_HELP.recordedVsBooked, render: r => recordedVsBooked(r) },
    { key: 'after', header: 'Recording started after booked start', align: 'right', sortable: true, cellClass: 'tabular-nums', title: INTERVIEW_RECORDINGS_TILE_HELP.startedAfter, render: r => minutes(r.medianStartedAfterMinutes) },
    { key: 'coverage', header: 'Held interviews recorded', align: 'right', sortable: true, title: INTERVIEW_RECORDINGS_TILE_HELP.coverage, render: r => <CoverageCell c={r.coverage} /> },
  ];
  const stageColumns: DataTableColumn<StageRecordingRow>[] = [
    { key: 'name', header: 'Stage in the tool', sortable: true, render: s => <span className="text-foreground">{s.stage ?? 'No stage given'}</span> },
    { key: 'calls', header: 'Recorded calls', align: 'right', sortable: true, cellClass: 'tabular-nums', render: s => s.calls.toLocaleString() },
    {
      key: 'hours', header: 'Recorded hours', align: 'right', sortable: true, cellClass: 'tabular-nums', title: INTERVIEW_RECORDINGS_TILE_HELP.hours,
      render: s => (
        <span>
          {hours(s.recordedSeconds)}
          {s.lengthUnknown.length > 0 && <span className="text-muted-foreground"> · {s.lengthUnknown.length} no length</span>}
        </span>
      ),
    },
    { key: 'recorded', header: 'Recorded / booked', align: 'right', sortable: true, cellClass: 'tabular-nums', title: INTERVIEW_RECORDINGS_TILE_HELP.recordedVsBooked, render: s => recordedVsBooked(s) },
    { key: 'after', header: 'Recording started after booked start', align: 'right', sortable: true, cellClass: 'tabular-nums', title: INTERVIEW_RECORDINGS_TILE_HELP.startedAfter, render: s => minutes(s.medianStartedAfterMinutes) },
  ];

  const coveragePeople = t.coveragePeople.length;
  const leftOut = t.heldLeftOutEventIds.length;
  const coverageTile = t.coverage.share === null ? (
    <KPICardV2
      label="Held interviews recorded"
      helpText={INTERVIEW_RECORDINGS_TILE_HELP.coverage}
      value={NA}
      subtitle={t.coverage.unknownReason === 'no_held' ? 'No held interviews' : 'Not known'} // caption-ok: state, why the share is unknown
      noEvidence={t.coverage.unknownReason ? COVERAGE_UNKNOWN_LABEL[t.coverage.unknownReason] : 'Not known.'}
    />
  ) : (
    <KPICardV2
      label="Held interviews recorded"
      helpText={INTERVIEW_RECORDINGS_TILE_HELP.coverage}
      value={pct(t.coverage.share)}
      subtitle={`${t.coverage.recordedEventIds.length.toLocaleString()} of ${t.coverage.heldEventIds.length.toLocaleString()} held by ${coveragePeople.toLocaleString()} ${coveragePeople === 1 ? 'person' : 'people'} with recordings`} // caption-ok: figure, the share's count and whose interviews it counts
      onClick={() => openCoverage(
        'Held interviews recorded',
        `${t.coverage.recordedEventIds.length.toLocaleString()} of the ${t.coverage.heldEventIds.length.toLocaleString()} interviews held in ${range} by ${coveragePeople.toLocaleString()} ${coveragePeople === 1 ? 'person' : 'people'} with recordings had a recording.${leftOut > 0 ? ` ${leftOut.toLocaleString()} held interview${leftOut === 1 ? '' : 's'} sat only by people with no recordings ${leftOut === 1 ? 'is' : 'are'} left out.` : ''}`,
        t.coverage,
      )}
    />
  );

  return (
    <>
      {statusNotice}
      {readNotice}
      {syncedFromNotice}
      {scopeNotice}
      <MobileKpiGrid mobileVisible={4} desktopCols="sm:grid-cols-2 lg:grid-cols-5">
        <KPICardV2
          label="Recorded calls"
          helpText={INTERVIEW_RECORDINGS_TILE_HELP.calls}
          value={t.calls.toLocaleString()}
          onClick={() => open('Recorded calls', `Calls ${tool} recorded that started in ${range}.`, t.recordings)}
        />
        <KPICardV2
          label="Recorded hours"
          helpText={INTERVIEW_RECORDINGS_TILE_HELP.hours}
          value={hours(t.recordedSeconds)}
          subtitle={t.lengthUnknown.length > 0 ? `${t.lengthUnknown.length.toLocaleString()} call${t.lengthUnknown.length === 1 ? '' : 's'} with no length` : undefined} // caption-ok: figure, calls left out of the hours
          onClick={() => open('Recorded hours', `Calls ${tool} recorded in ${range}; a call with no length is left out of the hours.`, t.recordings)}
        />
        {t.compared.length > 0 ? (
          <KPICardV2
            label="Recorded / booked"
            helpText={INTERVIEW_RECORDINGS_TILE_HELP.recordedVsBooked}
            value={recordedVsBooked(t)}
            subtitle={`median of ${t.compared.length.toLocaleString()} matched`} // caption-ok: figure, the calls behind the medians
            onClick={() => open('Recorded / booked minutes', `Calls in ${range} matched to a Greenhouse interview, with a recorded length and a booked end.`, t.compared)}
          />
        ) : (
          <KPICardV2 label="Recorded / booked" helpText={INTERVIEW_RECORDINGS_TILE_HELP.recordedVsBooked} value={NA} noEvidence="No call in the date range matched a Greenhouse interview with a recorded length and a booked end." />
        )}
        {t.timed.length > 0 ? (
          <KPICardV2
            label="Recording started after booked start"
            helpText={INTERVIEW_RECORDINGS_TILE_HELP.startedAfter}
            value={minutes(t.medianStartedAfterMinutes)}
            subtitle={`median of ${t.timed.length.toLocaleString()} matched`} // caption-ok: figure, the calls behind the median
            onClick={() => open('Recording started after booked start', `Calls in ${range} matched to a Greenhouse interview.`, t.timed)}
          />
        ) : (
          <KPICardV2 label="Recording started after booked start" helpText={INTERVIEW_RECORDINGS_TILE_HELP.startedAfter} value={NA} noEvidence="No call in the date range matched a Greenhouse interview." />
        )}
        {coverageTile}
      </MobileKpiGrid>

      <section className="min-w-0">
        <SectionHeaderV2 title="By interviewer" help={INTERVIEW_RECORDINGS_HELP} helpLabel="About interview recordings" />
        <DataTableV2<InterviewerRecordingRow>
          columns={personColumns}
          data={personTable.pageRows}
          pagination={personTable.pagination}
          keyExtractor={r => r.interviewerId}
          onRowClick={r => openEvidence(personEvidenceRequest(r))}
          rowLabel={r => `${personName(r.interviewerId)}: ${r.calls ? `${r.calls} recorded calls` : 'no recordings in the date range'}`}
          sortColumn={personSort.column}
          sortDirection={personSort.direction}
          onSort={(column, direction) => setPersonSort({ column, direction })}
          density="compact"
          caption="Recorded calls, hours, recorded and booked minutes, start offset and held interviews recorded, by interviewer"
          minWidth="860px"
          mobileCards={{ titleKey: 'name', primaryKeys: ['calls', 'hours', 'coverage'], disclosureLabel: 'Minutes and start', mobilePageSize: 8 }}
        />
      </section>

      <section className="min-w-0">
        <SectionHeaderV2 title="By stage" help={INTERVIEW_RECORDINGS_BY_STAGE_HELP} helpLabel="About recordings by stage" />
        <DataTableV2<StageRecordingRow>
          columns={stageColumns}
          data={stages}
          keyExtractor={s => s.stage ?? '(none)'}
          onRowClick={s => open(s.stage ?? 'No stage given', `Calls in ${range} at this stage, by ${tool}'s stage name.`, s.recordings)}
          rowLabel={s => `${s.stage ?? 'No stage given'}: ${s.calls} recorded calls`}
          sortColumn={stageSort.column}
          sortDirection={stageSort.direction}
          onSort={(column, direction) => setStageSort({ column, direction })}
          density="compact"
          caption="Recorded calls, hours, recorded and booked minutes and start offset, by the recording tool's stage"
          minWidth="720px"
          mobileCards={{ titleKey: 'name', primaryKeys: ['calls', 'hours', 'recorded'], disclosureLabel: 'Start', mobilePageSize: 8 }}
        />
      </section>
    </>
  );
}

export default RecordingsView;
