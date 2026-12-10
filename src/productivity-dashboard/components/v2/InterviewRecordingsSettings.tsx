/**
 * Settings › Interview recordings: connect the organization's BrightHire or
 * Metaview account with the tool's own sign-in, see the connection, and see
 * how the synced recordings matched Greenhouse interviews.
 *
 * PlatoVue stores each call's facts only (when, how long, stage,
 * requisition, interviewers, which Greenhouse interview it matched), never a
 * candidate's name or anything said on the call. What syncs is what the
 * connecting account can see in the tool, so the coverage is that account's.
 * Admins only: the page is not among a member's settings (MEMBER_SETTINGS_IDS),
 * so there is no member view here.
 *
 * The numbers come from the shared recordings store
 * (hooks/useInterviewRecordings.ts); every action refreshes it so other
 * pages update at once. Each coverage number opens its calls in the shared
 * evidence drawer.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import { useAuth } from '../../../contexts/AuthContext';
import { Badge, Button, Notice, Segmented } from '../common/controls';
import { ConfirmDialog } from '../common/overlay';
import { SettingsRow, SettingsSection } from './SettingsSection';
import { KPICardV2 } from './KPICardV2';
import { useEvidence } from './evidence';
import { useDashboard } from '../../hooks/useDashboardContext';
import { recordingsStatusOf, useInterviewRecordingsSource } from '../../hooks/useInterviewRecordings';
import { recordingsSyncLive, refreshInterviewRecordings } from '../../services/interviewRecordingsStore';
import { RECORDING_MATCH_HELP } from '../../help/pageHelp/recordings';
import {
  RECORDINGS_RETURN_MESSAGE,
  disconnectInterviewRecordings,
  finishInterviewRecordingsConnect,
  recordingEvidenceRows,
  recordingsErrorText,
  recordingsSyncNotes,
  startInterviewRecordingsConnect,
  syncInterviewRecordingsNow,
  type RecordingsSyncResult,
} from '../../services/interviewRecordingsService';
import { RECORDING_PROVIDER_LABEL, type InterviewRecording, type InterviewRecordingProvider, type RecordingMatchStatus } from '../../types/interviewRecordings';
import type { Requisition, User } from '../../types/entities';

const NO_USERS: User[] = [];
const NO_REQS: Requisition[] = [];
const NO_ROWS: InterviewRecording[] = [];

/** Said beside Metaview: its call length, stage and requisition fields are not yet checked against a real account, so its rows stay on this page. */
export const METAVIEW_BETA_LABEL = 'Beta: numbers stay here until a sync is checked';

const PROVIDER_OPTIONS: { value: InterviewRecordingProvider; label: string }[] = [
  { value: 'brighthire', label: RECORDING_PROVIDER_LABEL.brighthire },
  { value: 'metaview', label: `${RECORDING_PROVIDER_LABEL.metaview} (beta)` },
];

/** The coverage tiles, in order: every recording, then each way it matched. */
const COVERAGE: { key: 'all' | RecordingMatchStatus; label: string; help: string }[] = [
  { key: 'all', label: 'Recordings', help: RECORDING_MATCH_HELP.all },
  { key: 'matched', label: 'Matched to a Greenhouse interview', help: RECORDING_MATCH_HELP.matched },
  { key: 'no_booking', label: 'No booking', help: RECORDING_MATCH_HELP.noBooking },
  { key: 'ambiguous', label: 'Ambiguous', help: RECORDING_MATCH_HELP.ambiguous },
  { key: 'no_req', label: 'No requisition', help: RECORDING_MATCH_HELP.noReq },
];

/** What a Sync now answer says, in words; the rows are read again when the sync wrote any window. */
export function syncResultNote(result: RecordingsSyncResult, tool: string): { tone: 'neutral' | 'danger'; text: string } {
  if (result.skipped === 'in_progress') return { tone: 'neutral', text: 'A sync is already running. Check back in a minute.' };
  if (result.status === 'reauth_required' || result.skipped === 'reauth_required') return { tone: 'neutral', text: `${tool} needs a fresh sign-in before it can sync.` };
  if (result.skipped === 'connection_changed') return { tone: 'danger', text: recordingsErrorText('connection_changed', tool) };
  if (!result.ok || result.status === 'error') return { tone: 'danger', text: recordingsErrorText(result.status_detail ?? result.error, tool) };
  const parts = ['Synced.'];
  if (result.recent_complete === false) parts.push('Some recent calls are not in yet; the next sync reads them.');
  if (result.windows_left) parts.push('Older recordings are still loading; the next syncs read them.');
  return { tone: 'neutral', text: parts.join(' ') };
}

const day = (iso: string | null | undefined) => (iso ? format(new Date(iso), 'MMM d, yyyy') : null);

export function InterviewRecordingsSettings() {
  const { currentOrg, userRole, signOut } = useAuth();
  const { openEvidence } = useEvidence();
  const { rawDataStore } = useDashboard();
  const orgId = currentOrg?.id ?? null;
  const isAdmin = userRole === 'admin' || userRole === 'super_admin';
  const [params, setParams] = useSearchParams();
  const [returned, setReturned] = useState(() => (params.get('recordings') === 'finish' ? null : params.get('recordings')));
  // Back from the tool's sign-in: the one-time secret rides in the fragment.
  const [finishSecret] = useState(() => (params.get('recordings') === 'finish' ? new URLSearchParams(window.location.hash.slice(1)).get('irf') : null));
  const [finishing, setFinishing] = useState(!!finishSecret);
  const finishStarted = useRef(false);
  const source = useInterviewRecordingsSource();
  const conn = source.connection;
  const status = recordingsStatusOf(source);
  const [provider, setProvider] = useState<InterviewRecordingProvider>('brighthire');
  const [actionError, setActionError] = useState<string | null>(null);
  const [revokeWarning, setRevokeWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState<'connect' | 'sync' | 'disconnect' | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  // The redirect back carries ?recordings=<outcome> (and, to finish, a
  // secret in the fragment): say it once, then drop both.
  useEffect(() => {
    if (!params.has('recordings')) return;
    const next = new URLSearchParams(params);
    next.delete('recordings');
    setParams(next, { replace: true });
  }, [params, setParams]);
  useEffect(() => {
    if (window.location.hash.includes('irf=')) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  }, []);

  // Finish the sign-in with this admin's session, once.
  useEffect(() => {
    if (!finishSecret || !orgId || finishStarted.current) return;
    finishStarted.current = true;
    finishInterviewRecordingsConnect(orgId, finishSecret)
      .then(outcome => setReturned(RECORDINGS_RETURN_MESSAGE[outcome] ? outcome : 'failed'))
      .catch(() => setReturned('failed'))
      .finally(() => { setFinishing(false); void refreshInterviewRecordings(orgId, { force: true }); });
  }, [finishSecret, orgId]);

  const connect = async (chosen: InterviewRecordingProvider) => {
    if (!orgId) return;
    setBusy('connect');
    setActionError(null);
    try {
      window.location.assign(await startInterviewRecordingsConnect(orgId, chosen));
    } catch (err) {
      setActionError(actionErrorText(err));
      setBusy(null);
    }
  };

  const syncNow = async () => {
    if (!orgId) return;
    setBusy('sync');
    setActionError(null);
    setSyncNote(null);
    try {
      const result = await syncInterviewRecordingsNow(orgId);
      const note = syncResultNote(result, toolName);
      if (note.tone === 'danger') setActionError(note.text);
      else setSyncNote(note.text);
      // A sync that wrote windows changed the stored rows even when last_synced_at did not move (recent windows unfinished): read them again.
      await refreshInterviewRecordings(orgId, { force: typeof result.windows === 'number' && result.windows > 0 });
    } catch (err) {
      setActionError(actionErrorText(err));
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    if (!orgId) return;
    setBusy('disconnect');
    setActionError(null);
    setRevokeWarning(null);
    // Named now: once disconnected, the page no longer knows which tool it was.
    const disconnected = toolName;
    const earlierGrantLive = conn?.previousGrantUnrevoked === true;
    try {
      const result = await disconnectInterviewRecordings(orgId);
      setConfirmDisconnect(false);
      // Say plainly when the tool did not confirm it revoked access (it failed, timed out, or cannot be asked).
      if (result.revoked === false || earlierGrantLive) {
        setRevokeWarning(`Disconnected. ${disconnected} did not confirm it revoked PlatoVue's access${earlierGrantLive ? ', and an earlier sign-in was never revoked' : ''}: remove PlatoVue's access in ${disconnected}.`);
      }
      await refreshInterviewRecordings(orgId, { force: true });
    } catch (err) {
      setConfirmDisconnect(false);
      setActionError(actionErrorText(err));
    } finally {
      setBusy(null);
    }
  };

  const rows = source.rows ?? NO_ROWS;
  const users = rawDataStore?.users ?? NO_USERS;
  const requisitions = rawDataStore?.requisitions ?? NO_REQS;
  const counts = useMemo(() => {
    const out: Record<'all' | RecordingMatchStatus, InterviewRecording[]> = { all: rows, matched: [], no_booking: [], ambiguous: [], no_req: [] };
    for (const row of rows) out[row.matchStatus].push(row);
    return out;
  }, [rows]);

  const toolName = conn?.provider ? RECORDING_PROVIDER_LABEL[conn.provider] : 'the recording tool';
  // A failed request says why in the app's or the function's own sentence, or (a 502) a category: in words, never the token.
  const actionErrorText = (err: unknown) => recordingsErrorText(err instanceof Error ? err.message : String(err), toolName, { keepSentences: true });
  const account = conn?.accountLabel ?? null;
  const openCoverage = (key: 'all' | RecordingMatchStatus, label: string) => () => openEvidence({
    title: label,
    description: `Calls recorded in ${toolName} that ${account ?? 'the connected account'} can see, as the last sync stored them.`,
    note: `Only calls ${toolName} recorded and the connected account can see are listed. An interview with no recording may still have happened.`,
    sections: [{
      key: `recordings-${key}`,
      label,
      dateHeader: 'Recorded',
      shape: 'recording',
      rows: [],
      recordings: recordingEvidenceRows(counts[key], { users, requisitions }),
    }],
  });

  const running = recordingsSyncLive(conn);
  const returnMessage = returned ? RECORDINGS_RETURN_MESSAGE[returned] : null;
  const loadError = source.connectionError;
  // A failed sync can be tried again at once; only a sign-in the tool asks for stops Sync now.
  const syncButton = conn?.connected && isAdmin
    ? <Button variant="secondary" onClick={syncNow} disabled={busy !== null || conn.status === 'reauth_required'}>{busy === 'sync' ? 'Syncing…' : 'Sync now'}</Button>
    : null;
  // What the last finished sync noted (calls it could not place), on a connection that is fine.
  const syncNotes = conn?.status === 'connected' ? recordingsSyncNotes(conn.statusDetail) : null;
  const statusBadge = conn?.connected ? (
    <Badge tone={conn.status === 'connected' ? 'success' : 'warning'} className="self-start whitespace-nowrap">
      {conn.status === 'connected' ? 'Connected' : conn.status === 'reauth_required' ? 'Sign-in needed' : 'Needs attention'}
    </Badge>
  ) : null;
  const connectionActions = conn?.connected ? (
    <>
      {statusBadge}
      {isAdmin && (
        <>
          {syncButton}
          <Button variant="ghost" onClick={() => setConfirmDisconnect(true)} disabled={busy !== null}>Disconnect</Button>
        </>
      )}
    </>
  ) : undefined;
  const connectionMore = conn?.connected && isAdmin
    ? [{ label: 'Disconnect…', onSelect: () => setConfirmDisconnect(true), disabled: busy !== null }]
    : undefined;

  return (
    <div className="space-y-6">
      {finishing && <p className="text-sm text-muted-foreground" role="status">Finishing the sign-in…</p>}
      {returnMessage && <Notice tone={returnMessage.tone}>{returnMessage.text}</Notice>}
      {source.tableMissing && <Notice tone="warning">Interview recordings are not set up on this workspace's database yet.</Notice>}
      {loadError && (
        <Notice
          tone="danger"
          title="Could not read the interview recordings connection"
          action={/sign in again/i.test(loadError)
            ? <Button size="sm" variant="secondary" onClick={() => { void signOut(); }}>Sign out and sign in again</Button>
            : <Button size="sm" variant="secondary" onClick={() => { void refreshInterviewRecordings(orgId, { force: true }); }}>Try again</Button>}
        >
          {loadError}
        </Notice>
      )}
      {actionError && <Notice tone="danger">{actionError}</Notice>}
      {revokeWarning && <Notice tone="warning">{revokeWarning}</Notice>}
      {syncNote && <Notice tone="neutral">{syncNote}</Notice>}

      <SettingsSection
        title="Connection"
        actions={connectionActions}
        phoneActions={conn?.connected ? <>{statusBadge}{syncButton}</> : undefined}
        moreItems={connectionMore}
      >
        {!conn ? (
          !loadError && <p className="text-sm text-muted-foreground" role="status">Checking the connection…</p>
        ) : !conn.connected ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">PlatoVue stores each call's time, length, stage, role and interviewers, never candidate names or what was said.{/* caption-ok: scope of what connecting shares, said where it is granted (as on the Juicebox card) */}</p>
            {isAdmin && (
              <div className="flex flex-col gap-3 md:flex-row md:items-center">
                <Segmented<InterviewRecordingProvider>
                  options={PROVIDER_OPTIONS}
                  value={provider}
                  onChange={setProvider}
                  ariaLabel="Recording tool"
                />
                <Button onClick={() => { void connect(provider); }} disabled={busy !== null} fullWidthOnMobile>
                  {busy === 'connect' ? `Opening ${RECORDING_PROVIDER_LABEL[provider]}…` : `Connect ${RECORDING_PROVIDER_LABEL[provider]}`}
                </Button>
              </div>
            )}
            {/* The Beta line keeps its place for BrightHire too, so switching the tool never moves the card. */}
            {isAdmin && (
              <p data-testid="metaview-beta" className={`text-xs text-warning ${provider === 'metaview' ? '' : 'invisible'}`} aria-hidden={provider === 'metaview' ? undefined : true}>
                {METAVIEW_BETA_LABEL}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {conn.status === 'reauth_required' && (
              <Notice tone="warning" action={isAdmin && conn.provider ? <Button size="sm" variant="secondary" onClick={() => { void connect(conn.provider!); }} disabled={busy !== null}>Sign in again</Button> : undefined}>
                {toolName} needs a fresh sign-in. Recordings stay as last synced until then.
              </Notice>
            )}
            {conn.status === 'error' && <Notice tone="danger">{recordingsErrorText(conn.statusDetail, toolName)}</Notice>}
            {conn.previousGrantUnrevoked && (
              <Notice tone="warning">The earlier sign-in could not be revoked. Remove PlatoVue's access in the tool you signed in to before.</Notice>
            )}
            {conn.provider === 'metaview' && <Notice tone="warning">{METAVIEW_BETA_LABEL}</Notice>}
            <div className="divide-y divide-border/60">
              <SettingsRow label="Tool">
                <p className="text-sm text-foreground">{conn.provider ? RECORDING_PROVIDER_LABEL[conn.provider] : '–'}</p>
              </SettingsRow>
              <SettingsRow label="Account">
                <p className="text-sm text-foreground">{account ?? '–'}{conn.accountIsAdmin ? <span className="text-muted-foreground"> · admin account</span> : null}</p>
              </SettingsRow>
              <SettingsRow label="Connected">
                <p className="text-sm text-foreground">{day(conn.connectedAt) ?? '–'}{conn.connectedByEmail ? <span className="text-muted-foreground"> by {conn.connectedByEmail}</span> : null}</p>
              </SettingsRow>
              <SettingsRow label="Last synced">
                <p className="text-sm text-foreground">
                  {conn.lastSyncedAt ? format(new Date(conn.lastSyncedAt), 'MMM d, h:mm a') : running ? 'First sync running…' : 'Not yet'}
                  {running && conn.lastSyncedAt ? <span className="text-muted-foreground"> · syncing now</span> : null}
                  {!running && conn.lastSyncError && conn.status !== 'error' ? <span className="block text-xs text-warning">{recordingsErrorText(conn.lastSyncError, toolName, { keepSentences: true })}</span> : null}
                  {!running && syncNotes ? <span className="block text-xs text-warning">{syncNotes}</span> : null}
                </p>
              </SettingsRow>
            </div>
          </div>
        )}
      </SettingsSection>

      {conn?.connected && (source.rows || source.rowsError) && (
        <SettingsSection title="Coverage">
          {source.rowsError && (
            <Notice tone={source.rows ? 'warning' : 'danger'} action={<Button size="sm" variant="secondary" onClick={() => { void refreshInterviewRecordings(orgId, { force: true }); }}>Try again</Button>}>
              Could not read the recordings: {source.rowsError}
            </Notice>
          )}
          {/* Before the first sync lands there is nothing to count: the state, never five zeros. */}
          {source.rows && status === 'first_sync' && (
            <p className="text-sm text-muted-foreground" role="status">The first sync has not finished yet. Coverage shows here when it does.{/* caption-ok: state notice */}</p>
          )}
          {source.rows && status !== 'first_sync' && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">Visible to {account ?? 'the connected account'}{/* caption-ok: scope: coverage is only what the connecting account can see */}</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                {COVERAGE.map(tile => (
                  <KPICardV2
                    key={tile.key}
                    label={tile.label}
                    value={counts[tile.key].length.toLocaleString()}
                    helpText={tile.help}
                    onClick={openCoverage(tile.key, tile.label)}
                  />
                ))}
              </div>
            </div>
          )}
        </SettingsSection>
      )}

      <ConfirmDialog
        open={confirmDisconnect}
        title={`Disconnect ${toolName}?`}
        confirmLabel="Disconnect"
        tone="danger"
        busy={busy === 'disconnect'}
        onConfirm={disconnect}
        onCancel={() => setConfirmDisconnect(false)}
      >
        {conn?.revocationAvailable === false
          ? <>PlatoVue stops syncing and removes the recordings synced from it. It cannot ask {toolName} to revoke its access, so remove PlatoVue's access in {toolName} too. You can connect again any time.</>
          : <>PlatoVue stops syncing, asks {toolName} to revoke its access, and removes the recordings synced from it. You can connect again any time.</>}
      </ConfirmDialog>
    </div>
  );
}

export default InterviewRecordingsSettings;
