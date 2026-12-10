/**
 * The interview-recordings store: the first subscriber loads the status and
 * then the rows; the rows are read again only when a sync lands; a
 * disconnect empties them; a failed read keeps the last good rows; a sync
 * holding the lease is checked every 15 s; sign-out forgets everything and
 * drops answers still in flight.
 */
import {
  RECORDINGS_POLL_MS,
  getInterviewRecordingsSource,
  refreshInterviewRecordings,
  resetInterviewRecordings,
  subscribeInterviewRecordings,
  syncEnded,
} from '../interviewRecordingsStore';
import * as service from '../interviewRecordingsService';
import type { InterviewRecording, InterviewRecordingConnection } from '../../types/interviewRecordings';

jest.mock('../../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../interviewRecordingsService', () => ({
  getInterviewRecordingsConnection: jest.fn(),
  loadInterviewRecordings: jest.fn(),
}));

const mocked = service as jest.Mocked<typeof service>;
const ORG = 'org-1';

const conn = (o: Partial<InterviewRecordingConnection> = {}): InterviewRecordingConnection => ({
  connected: true, provider: 'brighthire', status: 'connected', statusDetail: null, accountLabel: 'ta@example.test', accountIsAdmin: true,
  connectedAt: '2026-12-01T10:00:00Z', connectedByEmail: 'admin@example.test', lastSyncStartedAt: null, lastSyncedAt: '2026-12-01T10:05:00Z',
  lastSyncError: null, syncedFrom: null, revocationAvailable: null, previousGrantUnrevoked: false, ...o,
});
const rec = (id: string): InterviewRecording => ({
  provider: 'brighthire', recordingId: id, startedAt: new Date('2026-11-03T15:00:00Z'), durationSeconds: 600, stageLabel: 'Screen',
  reqNumber: 'JR1', reqId: 'gh-job-1', callType: null, interviewerUserIds: [], interviewerCount: 0, matchStatus: 'matched',
  matchedEventId: 'e1', matchedCandidateId: 'gh-app-1', bookedStartedAt: null, bookedEndedAt: null, recordingUrl: null, syncedAt: new Date(),
});

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
let unsubscribe: (() => void) | null = null;
const subscribe = () => { unsubscribe = subscribeInterviewRecordings(ORG, () => undefined); };

afterEach(() => {
  unsubscribe?.();
  unsubscribe = null;
  resetInterviewRecordings();
  jest.useRealTimers();
});

it('loads the status, then the rows, on the first subscriber', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(conn());
  mocked.loadInterviewRecordings.mockResolvedValue([rec('a'), rec('b')]);
  expect(getInterviewRecordingsSource(ORG).connection).toBeNull();
  subscribe();
  await flush();
  const source = getInterviewRecordingsSource(ORG);
  expect(source.connection?.connected).toBe(true);
  expect(source.rows?.map(r => r.recordingId)).toEqual(['a', 'b']);
  expect(mocked.getInterviewRecordingsConnection.mock.invocationCallOrder[0]).toBeLessThan(mocked.loadInterviewRecordings.mock.invocationCallOrder[0]);
});

it('reads the rows again only when last_synced_at moves', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(conn());
  mocked.loadInterviewRecordings.mockResolvedValue([rec('a')]);
  subscribe();
  await flush();
  expect(mocked.loadInterviewRecordings).toHaveBeenCalledTimes(1);

  await refreshInterviewRecordings(ORG);
  expect(mocked.loadInterviewRecordings).toHaveBeenCalledTimes(1);

  mocked.getInterviewRecordingsConnection.mockResolvedValue(conn({ lastSyncedAt: '2026-12-01T13:05:00Z' }));
  mocked.loadInterviewRecordings.mockResolvedValue([rec('a'), rec('c')]);
  await refreshInterviewRecordings(ORG);
  expect(mocked.loadInterviewRecordings).toHaveBeenCalledTimes(2);
  expect(getInterviewRecordingsSource(ORG).rows?.map(r => r.recordingId)).toEqual(['a', 'c']);
});

it('empties the rows when the connection is no longer connected (disconnect removed them)', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(conn());
  mocked.loadInterviewRecordings.mockResolvedValue([rec('a')]);
  subscribe();
  await flush();
  expect(getInterviewRecordingsSource(ORG).rows).toHaveLength(1);

  mocked.getInterviewRecordingsConnection.mockResolvedValue(conn({ connected: false, provider: null, status: null, lastSyncedAt: null }));
  await refreshInterviewRecordings(ORG);
  expect(getInterviewRecordingsSource(ORG).rows).toEqual([]);
  expect(mocked.loadInterviewRecordings).toHaveBeenCalledTimes(1);
});

it('keeps the last good rows when a read fails, and says why', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(conn());
  mocked.loadInterviewRecordings.mockResolvedValue([rec('a')]);
  subscribe();
  await flush();
  mocked.loadInterviewRecordings.mockRejectedValue(new Error('statement timeout'));
  await refreshInterviewRecordings(ORG, { force: true });
  const source = getInterviewRecordingsSource(ORG);
  expect(source.rows?.map(r => r.recordingId)).toEqual(['a']);
  expect(source.rowsError).toBe('statement timeout');
});

it('says the table is missing when migration 132 is not applied', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(conn());
  mocked.loadInterviewRecordings.mockResolvedValue(null);
  subscribe();
  await flush();
  expect(getInterviewRecordingsSource(ORG)).toMatchObject({ tableMissing: true, rows: null, rowsError: null });
});

it('checks every 15 s while a sync holds the lease, and reads the rows once it lands', async () => {
  jest.useFakeTimers();
  const started = new Date().toISOString();
  mocked.getInterviewRecordingsConnection.mockResolvedValue(conn({ lastSyncedAt: null, lastSyncStartedAt: started }));
  mocked.loadInterviewRecordings.mockResolvedValue([]);
  subscribe();
  await flush();
  expect(mocked.getInterviewRecordingsConnection).toHaveBeenCalledTimes(1);

  mocked.getInterviewRecordingsConnection.mockResolvedValue(conn({ lastSyncedAt: new Date().toISOString(), lastSyncStartedAt: null }));
  mocked.loadInterviewRecordings.mockResolvedValue([rec('a')]);
  jest.advanceTimersByTime(RECORDINGS_POLL_MS);
  await flush();
  expect(mocked.getInterviewRecordingsConnection).toHaveBeenCalledTimes(2);
  expect(getInterviewRecordingsSource(ORG).rows?.map(r => r.recordingId)).toEqual(['a']);

  // No lease now: the next check waits for the 10-minute cadence, not 15 s.
  jest.advanceTimersByTime(RECORDINGS_POLL_MS);
  await flush();
  expect(mocked.getInterviewRecordingsConnection).toHaveBeenCalledTimes(2);
});

it('reads the rows again when a sync it saw running ends without moving last_synced_at', async () => {
  jest.useFakeTimers();
  const synced = '2026-12-01T10:05:00Z';
  mocked.getInterviewRecordingsConnection.mockResolvedValue(conn({ lastSyncedAt: synced, lastSyncStartedAt: new Date().toISOString() }));
  mocked.loadInterviewRecordings.mockResolvedValue([rec('a')]);
  subscribe();
  await flush();
  expect(mocked.loadInterviewRecordings).toHaveBeenCalledTimes(1);

  // The cron sync wrote windows but ran out of time on the recent days: its lease ends, last_synced_at stays.
  mocked.getInterviewRecordingsConnection.mockResolvedValue(conn({ lastSyncedAt: synced, lastSyncStartedAt: null }));
  mocked.loadInterviewRecordings.mockResolvedValue([rec('a'), rec('b')]);
  jest.advanceTimersByTime(RECORDINGS_POLL_MS);
  await flush();
  expect(mocked.loadInterviewRecordings).toHaveBeenCalledTimes(2);
  expect(getInterviewRecordingsSource(ORG).rows?.map(r => r.recordingId)).toEqual(['a', 'b']);

  // Nothing changed since: no further read.
  await refreshInterviewRecordings(ORG);
  expect(mocked.loadInterviewRecordings).toHaveBeenCalledTimes(2);
});

describe('syncEnded', () => {
  it('is true only when a sync seen holding the connection let go of it', () => {
    expect(syncEnded(conn({ lastSyncStartedAt: 'a' }), conn({ lastSyncStartedAt: null }))).toBe(true);
    expect(syncEnded(conn({ lastSyncStartedAt: 'a' }), conn({ lastSyncStartedAt: 'b' }))).toBe(true);
    expect(syncEnded(conn({ lastSyncStartedAt: 'a' }), conn({ lastSyncStartedAt: 'a' }))).toBe(false);
    expect(syncEnded(conn(), conn({ lastSyncStartedAt: 'b' }))).toBe(false);
    expect(syncEnded(null, conn())).toBe(false);
  });
});

it('forgets everything on sign-out and drops an answer still in flight', async () => {
  let resolveConn: (value: InterviewRecordingConnection) => void = () => undefined;
  mocked.getInterviewRecordingsConnection.mockReturnValue(new Promise(resolve => { resolveConn = resolve; }));
  mocked.loadInterviewRecordings.mockResolvedValue([rec('a')]);
  subscribe();
  await flush();
  resetInterviewRecordings();
  resolveConn(conn());
  await flush();
  const source = getInterviewRecordingsSource(ORG);
  expect(source.connection).toBeNull();
  expect(source.rows).toBeNull();
  expect(mocked.loadInterviewRecordings).not.toHaveBeenCalled();
});
