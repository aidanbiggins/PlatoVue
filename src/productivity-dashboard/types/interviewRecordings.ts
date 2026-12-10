/**
 * Interview recordings (BrightHire or Metaview, migration 132): the shapes
 * the app reads. A recording is a call's facts only (start, length, stage,
 * requisition, interviewers, which Greenhouse interview it matched), never a
 * candidate's name or anything said on the call.
 */
import type { RecordingMatchStatus } from '../../shared/interviewRecordingMatch';

export type { RecordingMatchStatus };

export type InterviewRecordingProvider = 'brighthire' | 'metaview';

export const RECORDING_PROVIDER_LABEL: Record<InterviewRecordingProvider, string> = {
  brighthire: 'BrightHire',
  metaview: 'Metaview',
};

/**
 * Providers whose numbers the app shows on its pages. Metaview connects and
 * syncs, but its call length, stage and requisition fields are not yet
 * confirmed against a real account, so its rows stay on the settings page
 * until they are.
 */
export const VERIFIED_RECORDING_PROVIDERS: ReadonlySet<InterviewRecordingProvider> = new Set(['brighthire']);

/** What the integration function reports (never tokens). */
export interface InterviewRecordingConnection {
  connected: boolean;
  provider: InterviewRecordingProvider | null;
  status: 'connected' | 'reauth_required' | 'error' | null;
  statusDetail: string | null;
  accountLabel: string | null;
  accountIsAdmin: boolean | null;
  connectedAt: string | null;
  connectedByEmail: string | null;
  lastSyncStartedAt: string | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  /** The sync has read every call from this instant on (older history loads over later syncs); null while unknown. */
  syncedFrom: string | null;
  /** Whether PlatoVue can ask the tool to revoke its access on disconnect; null while the function does not say. */
  revocationAvailable: boolean | null;
  /** A new sign-in could not revoke the grant from the sign-in before it, which may still work in that tool. */
  previousGrantUnrevoked: boolean;
}

/** One row of interview_recordings, as the app uses it. */
export interface InterviewRecording {
  provider: InterviewRecordingProvider;
  recordingId: string;
  startedAt: Date;
  durationSeconds: number | null;
  stageLabel: string | null;
  reqNumber: string | null;
  reqId: string | null;
  callType: string | null;
  interviewerUserIds: string[];
  interviewerCount: number;
  matchStatus: RecordingMatchStatus;
  matchedEventId: string | null;
  matchedCandidateId: string | null;
  bookedStartedAt: Date | null;
  bookedEndedAt: Date | null;
  recordingUrl: string | null;
  syncedAt: Date;
}

export type InterviewRecordingsStatusKind =
  | 'unavailable'      // not loaded yet / table missing
  | 'loading'
  | 'check_failed'     // the connection could not be checked, and was never read
  | 'not_connected'
  | 'first_sync'       // connected, no sync has finished yet (whatever rows are stored)
  | 'reauth_required'
  | 'error'
  | 'ready';

export interface InterviewRecordingsSnapshot {
  status: InterviewRecordingsStatusKind;
  connection: InterviewRecordingConnection | null;
  /** Rows from verified providers only for page analytics; `allRows` keeps every synced row for the settings page. */
  rows: InterviewRecording[];
  allRows: InterviewRecording[];
  loadedAt: number | null;
  /** Why the last read of the rows failed (the rows above, if any, are from the read before). */
  rowsError: string | null;
}
