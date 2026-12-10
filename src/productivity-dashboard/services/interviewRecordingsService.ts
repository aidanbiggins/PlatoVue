/**
 * The interview-recordings connector (BrightHire or Metaview, migration 132)
 * from the app's side: start the tool's sign-in, finish it, read the
 * connection's status, sync now, disconnect, and read the recorded calls the
 * interview-recordings-integration function stores. Tokens never reach the
 * browser; every call goes through the function with the signed-in user's
 * session, and the function checks their role.
 *
 * A recording row is a call's facts only (start, length, stage, requisition,
 * interviewers as PlatoVue user ids, which Greenhouse interview it matched).
 * Nothing here asks for or holds a candidate's name.
 *
 * Screens do not call these reads themselves: services/interviewRecordingsStore.ts
 * holds one copy per organization and hooks/useInterviewRecordings.ts serves it.
 */
import { supabase } from '../../lib/supabase';
import type { Requisition, User } from '../types/entities';
import type { RecordingEvidenceRow } from '../types/evidence';
import {
  RECORDING_PROVIDER_LABEL,
  type InterviewRecording,
  type InterviewRecordingConnection,
  type InterviewRecordingProvider,
  type RecordingMatchStatus,
} from '../types/interviewRecordings';

const FUNCTION_NAME = 'interview-recordings-integration';
/** Rows per page of interview_recordings. */
export const RECORDINGS_PAGE_ROWS = 1000;
const RECORDING_COLUMNS = 'provider, recording_id, started_at, duration_seconds, stage_label, req_number, req_id, call_type, interviewer_user_ids, interviewer_count, match_status, matched_event_id, matched_candidate_id, booked_started_at, booked_ended_at, recording_url, synced_at';
/** Postgres 42P01 / PostgREST PGRST205: the table is not there (migration 132 not applied). */
const MISSING_TABLE = new Set(['42P01', 'PGRST205']);

const PROVIDERS: ReadonlySet<string> = new Set<InterviewRecordingProvider>(['brighthire', 'metaview']);
const MATCH_STATUSES: ReadonlySet<string> = new Set<RecordingMatchStatus>(['matched', 'ambiguous', 'no_booking', 'no_req']);
const CONNECTION_STATUSES: ReadonlySet<string> = new Set(['connected', 'reauth_required', 'error']);

function functionUrl(): string {
  const url = process.env.REACT_APP_SUPABASE_URL;
  if (!url) throw new Error('REACT_APP_SUPABASE_URL is not configured');
  return `${url}/functions/v1/${FUNCTION_NAME}`;
}

async function call<T>(action: string, organizationId: string, extra: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Sign in again to manage interview recordings.');
  const res = await fetch(functionUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ action, organization_id: organizationId, ...extra }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Interview recordings request failed (HTTP ${res.status})`);
  return body as T;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);

/**
 * The function's status answer, in the app's shape. The function answers in
 * snake_case, as juicebox-integration does; an unknown provider or status
 * reads as null rather than a guess.
 */
export function toConnection(raw: Record<string, unknown> | null | undefined): InterviewRecordingConnection {
  const r = raw ?? {};
  const provider = text(r.provider);
  const status = text(r.status);
  return {
    connected: r.connected === true,
    provider: provider && PROVIDERS.has(provider) ? provider as InterviewRecordingProvider : null,
    status: status && CONNECTION_STATUSES.has(status) ? status as InterviewRecordingConnection['status'] : null,
    statusDetail: text(r.status_detail),
    accountLabel: text(r.account_label),
    accountIsAdmin: typeof r.account_is_admin === 'boolean' ? r.account_is_admin : null,
    connectedAt: text(r.connected_at),
    connectedByEmail: text(r.connected_by_email),
    lastSyncStartedAt: text(r.last_sync_started_at),
    lastSyncedAt: text(r.last_synced_at),
    lastSyncError: text(r.last_sync_error),
    syncedFrom: text(r.synced_from),
    revocationAvailable: typeof r.revocation_available === 'boolean' ? r.revocation_available : null,
    previousGrantUnrevoked: r.previous_grant_unrevoked === true,
  };
}

export async function getInterviewRecordingsConnection(organizationId: string): Promise<InterviewRecordingConnection> {
  return toConnection(await call<Record<string, unknown>>('status', organizationId));
}

/** The tool's sign-in page for this organization; the browser goes there next. */
export async function startInterviewRecordingsConnect(organizationId: string, provider: InterviewRecordingProvider): Promise<string> {
  const { authorize_url } = await call<{ authorize_url: string }>('start', organizationId, { provider, return_origin: window.location.origin });
  return authorize_url;
}

/**
 * The last step of the sign-in: Settings hands back the one-time secret the
 * browser brought from the tool, with the admin's own session. Returns the
 * outcome, a key of RECORDINGS_RETURN_MESSAGE.
 */
export async function finishInterviewRecordingsConnect(organizationId: string, finish: string): Promise<string> {
  const { outcome } = await call<{ outcome: string }>('finish', organizationId, { finish });
  return outcome;
}

/** The function's sync answer (supabase/functions/interview-recordings-integration). */
export interface RecordingsSyncResult {
  ok: boolean;
  /** Why nothing ran ('in_progress', 'not_connected', a connection status); on a finished sync, the calls it could not read. */
  skipped?: string | number;
  status?: string;
  /** With status 'error': why, as a category (recordingsErrorText). */
  status_detail?: string;
  error?: string;
  /** Date windows this sync wrote: more than none means the stored rows changed. */
  windows?: number;
  /** False when the recent windows did not all finish: the newest calls are not all in yet. */
  recent_complete?: boolean;
  /** Older windows of history still to read on later syncs. */
  windows_left?: number;
}

/**
 * Why a sync failed, as the function reports it: a fixed category, never the
 * tool's own text. Each category in plain words; a category the app does not
 * know, or any other text, reads as the generic line, since a failure's text
 * could echo what the tool sent. `keepSentences` shows the function's own
 * sentences as written (the counts a finished sync notes), for a connection
 * that is not in error.
 */
export function recordingsErrorText(detail: string | null | undefined, tool: string, opts: { keepSentences?: boolean } = {}): string {
  const generic = 'The last sync did not finish. The next sync tries again.';
  const value = detail?.trim();
  if (!value) return generic;
  if (!/^[a-z][a-z0-9_]*$/.test(value)) return opts.keepSentences ? value : generic;
  const http = /^http_(\d{3})$/.exec(value);
  if (http) return `${tool} did not answer the sync (HTTP ${http[1]}). The next sync tries again.`;
  switch (value) {
    case 'tool_error': return `${tool} returned an error to the sync. The next sync tries again.`;
    case 'unreadable_reply': return `${tool} sent a reply PlatoVue could not read. The next sync tries again.`;
    case 'rate_limited': return `${tool} asked PlatoVue to slow down. The next sync tries again.`;
    case 'timeout': return 'The sync ran out of time. The next sync tries again.';
    case 'connection_changed': return 'The connection changed while the sync ran, so it stopped.';
    case 'lookup_failed': return `PlatoVue could not look up roles in ${tool}. The next sync tries again.`;
    default: return generic;
  }
}

/**
 * The notes a finished sync left on a connected connection (status_detail:
 * the counts it could not place), as written; null for none, or for a bare
 * category token such as 'revocation_unavailable', which is no note.
 */
export function recordingsSyncNotes(detail: string | null | undefined): string | null {
  const value = detail?.trim();
  return value && !/^[a-z][a-z0-9_]*$/.test(value) ? value : null;
}

export function syncInterviewRecordingsNow(organizationId: string): Promise<RecordingsSyncResult> {
  return call('sync', organizationId);
}

/** Stops syncing, asks the tool to revoke access (when it can: connection.revocationAvailable), and removes the recordings synced from it. */
/** `revoked` is true only when the tool confirmed it revoked PlatoVue's access (missing from an older function). */
export function disconnectInterviewRecordings(organizationId: string): Promise<{ ok: boolean; revoked?: boolean; revocation_available?: boolean }> {
  return call('disconnect', organizationId);
}

/** A stored row as PostgREST returns it. */
export interface RecordingDbRow {
  provider: string;
  recording_id: string;
  started_at: string;
  duration_seconds: number | null;
  stage_label: string | null;
  req_number: string | null;
  req_id: string | null;
  call_type: string | null;
  interviewer_user_ids: string[] | null;
  interviewer_count: number;
  match_status: string;
  matched_event_id: string | null;
  matched_candidate_id: string | null;
  booked_started_at: string | null;
  booked_ended_at: string | null;
  recording_url: string | null;
  synced_at: string;
}

const dateOrNull = (iso: string | null): Date | null => (iso ? new Date(iso) : null);

/** One stored row in the app's shape; a row whose provider or match status the app does not know is dropped (null). */
export function toRecording(row: RecordingDbRow): InterviewRecording | null {
  if (!PROVIDERS.has(row.provider) || !MATCH_STATUSES.has(row.match_status)) return null;
  return {
    provider: row.provider as InterviewRecordingProvider,
    recordingId: row.recording_id,
    startedAt: new Date(row.started_at),
    durationSeconds: row.duration_seconds,
    stageLabel: row.stage_label,
    reqNumber: row.req_number,
    reqId: row.req_id,
    callType: row.call_type,
    interviewerUserIds: row.interviewer_user_ids ?? [],
    interviewerCount: row.interviewer_count,
    matchStatus: row.match_status as RecordingMatchStatus,
    matchedEventId: row.matched_event_id,
    matchedCandidateId: row.matched_candidate_id,
    bookedStartedAt: dateOrNull(row.booked_started_at),
    bookedEndedAt: dateOrNull(row.booked_ended_at),
    // The sync builds or checks these links; only an https link is ever rendered.
    recordingUrl: row.recording_url && /^https:\/\//i.test(row.recording_url) ? row.recording_url : null,
    syncedAt: new Date(row.synced_at),
  };
}

/**
 * Every stored recording for the organization, oldest first. Paged by key
 * (started_at, recording_id), never by OFFSET: after a full page, the rows
 * that share its last start and sort after its last id are read first, then
 * the rows that start later. Null while migration 132 is not applied; any
 * other failure throws (an empty list would read as no recordings).
 */
export async function loadInterviewRecordings(organizationId: string): Promise<InterviewRecording[] | null> {
  if (!supabase) throw new Error('Supabase is not configured');
  const client = supabase;
  type Narrow = (query: any) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const readPage = async (narrow: Narrow, idOnly: boolean): Promise<RecordingDbRow[] | null> => {
    let query = narrow(client.from('interview_recordings').select(RECORDING_COLUMNS).eq('organization_id', organizationId));
    if (!idOnly) query = query.order('started_at', { ascending: true });
    const { data, error } = await query.order('recording_id', { ascending: true }).limit(RECORDINGS_PAGE_ROWS);
    if (error) {
      if (error.code && MISSING_TABLE.has(error.code)) return null;
      throw new Error(error.message);
    }
    return (data ?? []) as RecordingDbRow[];
  };

  const raw: RecordingDbRow[] = [];
  let after: { at: string; id: string } | null = null;
  for (;;) {
    if (after) {
      // The rest of the rows that share the last start.
      const at: string = after.at;
      let lastId: string = after.id;
      for (;;) {
        const fromId = lastId;
        const ties = await readPage(q => q.eq('started_at', at).gt('recording_id', fromId), true);
        if (ties === null) return null;
        raw.push(...ties);
        if (ties.length < RECORDINGS_PAGE_ROWS) break;
        lastId = ties[ties.length - 1].recording_id;
      }
    }
    const fromAt = after?.at ?? null;
    const page = await readPage(q => (fromAt ? q.gt('started_at', fromAt) : q), false);
    if (page === null) return null;
    raw.push(...page);
    if (page.length < RECORDINGS_PAGE_ROWS) break;
    const last = page[page.length - 1];
    after = { at: last.started_at, id: last.recording_id };
  }
  return raw.map(toRecording).filter((r): r is InterviewRecording => r !== null);
}

/** What the redirect back from the tool's sign-in says, in words. */
export const RECORDINGS_RETURN_MESSAGE: Record<string, { tone: 'success' | 'warning' | 'danger'; text: string }> = {
  connected: { tone: 'success', text: 'Connected. The first sync is running now.' },
  denied: { tone: 'warning', text: 'The sign-in was cancelled. Nothing was connected.' },
  expired: { tone: 'warning', text: 'That sign-in link expired. Start again from Connect.' },
  failed: { tone: 'danger', text: 'The sign-in did not complete. Nothing was connected. Try again.' },
  wrong_user: { tone: 'danger', text: 'This sign-in was started by someone else in PlatoVue, so nothing was connected. If you did not expect it, tell your PlatoVue admin.' },
};

/** How a call matched a Greenhouse interview, in words (the evidence drawer's column). */
export const RECORDING_MATCH_LABEL: Record<RecordingMatchStatus, string> = {
  matched: 'Matched',
  no_booking: 'No booking at that time',
  ambiguous: 'More than one booking',
  no_req: 'No requisition',
};

/**
 * The evidence drawer's rows for these recordings: interviewer ids resolved
 * to PlatoVue names (masked on screen), the requisition's title from the
 * loaded roles. A matched call carries its application id, never a name.
 */
export function recordingEvidenceRows(
  recordings: readonly InterviewRecording[],
  data: { users: readonly Pick<User, 'user_id' | 'name'>[]; requisitions: readonly Pick<Requisition, 'req_id' | 'req_title'>[] },
): RecordingEvidenceRow[] {
  const nameOf = new Map(data.users.map(user => [user.user_id, user.name]));
  const titleOf = new Map(data.requisitions.map(req => [req.req_id, req.req_title]));
  return recordings.map(recording => {
    const interviewers = recording.interviewerUserIds.map(id => nameOf.get(id)).filter((name): name is string => !!name);
    return {
      id: `${recording.provider}:${recording.recordingId}`,
      startedAt: recording.startedAt,
      durationSeconds: recording.durationSeconds,
      bookedStartedAt: recording.bookedStartedAt,
      bookedEndedAt: recording.bookedEndedAt,
      stage: recording.stageLabel,
      reqId: recording.reqId,
      reqNumber: recording.reqNumber,
      reqTitle: recording.reqId ? titleOf.get(recording.reqId) ?? null : null,
      interviewers,
      unknownInterviewers: Math.max(0, recording.interviewerCount - interviewers.length),
      match: RECORDING_MATCH_LABEL[recording.matchStatus],
      candidateId: recording.matchStatus === 'matched' ? recording.matchedCandidateId : null,
      url: recording.recordingUrl,
      tool: RECORDING_PROVIDER_LABEL[recording.provider],
    };
  });
}
