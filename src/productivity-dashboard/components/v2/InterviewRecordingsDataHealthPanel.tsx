/**
 * InterviewRecordingsDataHealthPanel — Data Health's word on interview
 * recordings (BrightHire; migration 132), for everyone, members included:
 * the tool, when it last synced, how many calls PlatoVue holds and how they
 * matched Greenhouse interviews. Each count opens its calls in the shared
 * evidence drawer. Every synced call from a verified tool, whatever the date
 * range and filters (services/interviewRecordingAnalytics#recordingSyncFacts).
 * Never feeds the hygiene score. Shows nothing where recordings are not
 * available, or to a member while no tool is connected. Before any sync has
 * finished, or when the connection could not be checked, it shows the state
 * and no counts.
 */
import React, { useMemo } from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { Badge, Button, Notice, type ControlTone } from '../common/controls';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { KPICardV2 } from './KPICardV2';
import { EmptyStateV2 } from './EmptyStateV2';
import { NA } from './format';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useInterviewRecordingsReload, useInterviewRecordingsSnapshot } from '../../hooks/useInterviewRecordings';
import { recordingSyncFacts } from '../../services/interviewRecordingAnalytics';
import { recordingsErrorText } from '../../services/interviewRecordingsService';
import { INTERVIEW_RECORDINGS_DATA_HEALTH_HELP, RECORDING_MATCH_HELP } from '../../help/pageHelp/recordings';
import { recordingsEvidenceRequest, RECORDINGS_SETTINGS_PATH } from './interviewers/RecordingsView';
import { useEvidence } from './evidence';
import {
  RECORDING_PROVIDER_LABEL,
  VERIFIED_RECORDING_PROVIDERS,
  type InterviewRecording,
  type InterviewRecordingConnection,
  type InterviewRecordingsStatusKind,
} from '../../types/interviewRecordings';
import type { Requisition, User } from '../../types/entities';

const NO_USERS: User[] = [];
const NO_REQS: Requisition[] = [];

function statusBadge(status: InterviewRecordingsStatusKind, connStatus: InterviewRecordingConnection['status'] | undefined): { tone: ControlTone; label: string } {
  // Before the first sync finishes, the connection's own problem is the word.
  if (status === 'first_sync' && connStatus === 'reauth_required') return { tone: 'warning', label: 'Sign-in needed' };
  if (status === 'first_sync' && connStatus === 'error') return { tone: 'warning', label: 'Needs attention' };
  switch (status) {
    case 'loading': return { tone: 'neutral', label: 'Checking' };
    case 'check_failed': return { tone: 'warning', label: 'Not checked' };
    case 'not_connected': return { tone: 'neutral', label: 'Not connected' };
    case 'first_sync': return { tone: 'info', label: 'First sync running' };
    case 'reauth_required': return { tone: 'warning', label: 'Sign-in needed' };
    case 'error': return { tone: 'warning', label: 'Needs attention' };
    default: return { tone: 'success', label: 'Connected' };
  }
}

/** Opens Settings › Interview recordings; only inside a router (a page rendered outside one has no way there). */
function SettingsButton() {
  const navigate = useNavigate();
  return <Button variant="ghost" onClick={() => navigate(RECORDINGS_SETTINGS_PATH)}>Settings</Button>;
}

export function InterviewRecordingsDataHealthPanel({ isAdmin }: { isAdmin: boolean }) {
  const snapshot = useInterviewRecordingsSnapshot();
  const reload = useInterviewRecordingsReload();
  const { rawDataStore } = useDashboard();
  const { openEvidence } = useEvidence();
  const inRouter = useInRouterContext();
  const facts = useMemo(() => recordingSyncFacts(snapshot.rows), [snapshot.rows]);

  const status = snapshot.status;
  // A connection that could not be checked shows to members too: it is not "nothing connected".
  if (status === 'unavailable' || (status === 'not_connected' && !isAdmin)) return null;

  const conn = snapshot.connection;
  const tool = conn?.provider ? RECORDING_PROVIDER_LABEL[conn.provider] : null;
  const verified = !conn?.provider || VERIFIED_RECORDING_PROVIDERS.has(conn.provider);
  const badge = statusBadge(status, conn?.status);
  const data = { users: rawDataStore?.users ?? NO_USERS, requisitions: rawDataStore?.requisitions ?? NO_REQS };
  const open = (title: string, description: string, rows: InterviewRecording[]) => openEvidence(recordingsEvidenceRequest(title, description, rows, data));
  // Rows never read: nothing is known, so no counts (never zeros).
  const neverRead = snapshot.loadedAt === null;
  const showFacts = status !== 'loading' && status !== 'check_failed' && status !== 'not_connected' && status !== 'first_sync' && verified && !neverRead;
  const neverSynced = status === 'first_sync';
  const synced = conn?.lastSyncedAt ? format(new Date(conn.lastSyncedAt), 'MMM d, h:mm a') : null;
  const tryAgain = <Button size="sm" variant="secondary" onClick={() => { void reload(); }}>Try again</Button>;
  /** A count tile that opens its calls, or says there are none. */
  const countTile = (label: string, help: string, rows: InterviewRecording[], description: string, none: string) => (rows.length > 0
    ? <KPICardV2 label={label} helpText={help} value={rows.length.toLocaleString()} onClick={() => open(label, description, rows)} />
    : <KPICardV2 label={label} helpText={help} value={0} noEvidence={none} />);

  return (
    <section className="glass-panel p-4 space-y-4" aria-label="Interview recordings data">
      <SectionHeaderV2
        title="Interview recordings"
        badge={<Badge tone={badge.tone}>{badge.label}</Badge>}
        help={INTERVIEW_RECORDINGS_DATA_HEALTH_HELP}
        actions={isAdmin && inRouter ? <SettingsButton /> : undefined}
      />

      {status === 'not_connected' && (
        <EmptyStateV2 size="sm" title="No recording tool connected" description="Connect BrightHire in Settings › Interview recordings." />
      )}
      {status === 'check_failed' && (
        <Notice tone="warning" compact action={tryAgain}>Could not check the recording connection. Nothing is counted until it can be checked.</Notice>
      )}
      {(status === 'reauth_required' || (neverSynced && conn?.status === 'reauth_required')) && (
        <Notice tone="warning" compact>{tool ?? 'The recording tool'} needs signing in again.{neverSynced ? '' : ' Numbers are from the last sync.'}</Notice>
      )}
      {status === 'error' && neverRead && (
        <Notice tone="warning" compact action={tryAgain}>Could not read the recordings. Nothing is counted until they can be read.</Notice>
      )}
      {((status === 'error' && !neverRead) || (neverSynced && conn?.status === 'error')) && (
        <Notice tone="warning" compact>{recordingsErrorText(conn?.statusDetail ?? conn?.lastSyncError, tool ?? 'The recording tool')}</Notice>
      )}
      {status !== 'error' && snapshot.rowsError && !neverRead && (
        <Notice tone="warning" compact action={tryAgain}>Could not refresh the recordings. Numbers are from the last read.</Notice>
      )}
      {!verified && tool && (
        <Notice tone="neutral" compact>{tool} numbers appear here once a sync is checked against your account.</Notice>
      )}

      {status !== 'not_connected' && status !== 'loading' && status !== 'check_failed' && (
        <dl className="grid grid-cols-1 sm:grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Tool</dt>
          <dd>{tool ?? NA}{conn?.accountLabel ? ` · ${conn.accountLabel}` : ''}</dd>
          <dt className="text-muted-foreground">Last synced</dt>
          <dd>{synced ?? (neverSynced && conn?.status === 'connected' ? 'First sync running…' : 'Not yet')}</dd>
        </dl>
      )}

      {showFacts && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {countTile('Recordings', RECORDING_MATCH_HELP.all, facts.all, `Every call ${tool ?? 'the tool'} synced.`, 'The last sync stored no calls.')}
          {facts.matchedShare !== null ? (
            <KPICardV2
              label="Matched to Greenhouse"
              helpText={RECORDING_MATCH_HELP.matched}
              value={`${Math.round(facts.matchedShare * 100)}%`}
              subtitle={`${facts.matched.length.toLocaleString()} of ${facts.all.length.toLocaleString()}`} // caption-ok: figure, the share's count
              onClick={() => open('Matched to Greenhouse', 'Calls matched to a Greenhouse interview booking on their requisition at that time.', facts.matched)}
            />
          ) : (
            <KPICardV2 label="Matched to Greenhouse" helpText={RECORDING_MATCH_HELP.matched} value={NA} noEvidence="No calls synced, so no share to show." />
          )}
          {countTile('No booking', RECORDING_MATCH_HELP.noBooking, facts.noBooking, 'Calls on a known requisition with no Greenhouse interview booking that fits their time and interviewers.', 'No synced call is on a known requisition without a booking.')}
          {countTile('Ambiguous', RECORDING_MATCH_HELP.ambiguous, facts.ambiguous, 'Calls PlatoVue could not tie to one candidate\'s Greenhouse interview, so none is picked.', 'No synced call fits bookings PlatoVue cannot tell apart.')}
          {countTile('No requisition', RECORDING_MATCH_HELP.noReq, facts.noReq, 'Calls with no requisition number, or one that matches no requisition in PlatoVue.', 'Every synced call names a requisition PlatoVue knows.')}
        </div>
      )}
    </section>
  );
}

export default InterviewRecordingsDataHealthPanel;
