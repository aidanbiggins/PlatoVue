/**
 * The recordings snapshot pages read: one status word for where the store
 * stands, `rows` holding verified tools only (Metaview's stay on the
 * settings page), and a member with fixed filters reading nothing.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { recordingsSnapshotOf, recordingsStatusOf, useInterviewRecordingsReload, useInterviewRecordingsSnapshot } from '../useInterviewRecordings';
import { resetInterviewRecordings, type InterviewRecordingsSource } from '../../services/interviewRecordingsStore';
import * as service from '../../services/interviewRecordingsService';
import type { InterviewRecording, InterviewRecordingConnection } from '../../types/interviewRecordings';

let mockLock: Record<string, string[]> | null = null;
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' } }) }));
jest.mock('../../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../dashboardContextObject', () => ({ useMemberAccess: () => (mockLock ? { lockedFilters: mockLock } : null) }));
jest.mock('../../services/interviewRecordingsService', () => ({
  getInterviewRecordingsConnection: jest.fn(),
  loadInterviewRecordings: jest.fn(),
}));
const mocked = service as jest.Mocked<typeof service>;

const conn = (o: Partial<InterviewRecordingConnection> = {}): InterviewRecordingConnection => ({
  connected: true, provider: 'brighthire', status: 'connected', statusDetail: null, accountLabel: null, accountIsAdmin: null,
  connectedAt: null, connectedByEmail: null, lastSyncStartedAt: null, lastSyncedAt: '2026-12-01T10:05:00Z', lastSyncError: null, syncedFrom: null, revocationAvailable: null, previousGrantUnrevoked: false, ...o,
});
const rec = (id: string, provider: InterviewRecording['provider'] = 'brighthire'): InterviewRecording => ({
  provider, recordingId: id, startedAt: new Date('2026-11-03T15:00:00Z'), durationSeconds: 600, stageLabel: null, reqNumber: null, reqId: null,
  callType: null, interviewerUserIds: [], interviewerCount: 0, matchStatus: 'no_req', matchedEventId: null, matchedCandidateId: null,
  bookedStartedAt: null, bookedEndedAt: null, recordingUrl: null, syncedAt: new Date(),
});
const source = (o: Partial<InterviewRecordingsSource> = {}): InterviewRecordingsSource => ({
  orgId: 'org-1', available: true, connection: null, connectionError: null, rows: null, tableMissing: false, rowsError: null,
  checkedAt: null, loadedAt: null, ...o,
});

afterEach(() => { mockLock = null; resetInterviewRecordings(); });

describe('recordingsStatusOf', () => {
  it('names each state', () => {
    expect(recordingsStatusOf(source({ available: false }))).toBe('unavailable');
    expect(recordingsStatusOf(source({ tableMissing: true, connection: conn() }))).toBe('unavailable');
    expect(recordingsStatusOf(source())).toBe('loading');
    expect(recordingsStatusOf(source({ connectionError: 'boom' }))).toBe('check_failed');
    expect(recordingsStatusOf(source({ connection: conn({ connected: false }), rows: [] }))).toBe('not_connected');
    expect(recordingsStatusOf(source({ connection: conn({ status: 'reauth_required' }), rows: [] }))).toBe('reauth_required');
    expect(recordingsStatusOf(source({ connection: conn({ status: 'error' }), rows: [] }))).toBe('error');
    expect(recordingsStatusOf(source({ connection: conn() }))).toBe('loading');
    expect(recordingsStatusOf(source({ connection: conn({ lastSyncedAt: null }), rows: [] }))).toBe('first_sync');
    expect(recordingsStatusOf(source({ connection: conn(), rows: [] }))).toBe('ready');
  });

  it('reads a status call that failed with no connection known as not checked, never a failed sync', () => {
    expect(recordingsStatusOf(source({ connectionError: 'Failed to fetch', rows: [rec('a')], loadedAt: 1 }))).toBe('check_failed');
    // A failed re-check keeps the last connection's word.
    expect(recordingsStatusOf(source({ connection: conn(), connectionError: 'Failed to fetch', rows: [rec('a')] }))).toBe('ready');
  });

  it('treats a connection no sync has finished on as first sync, whatever rows and status say', () => {
    // A first sync that ran out of time after writing recent windows.
    expect(recordingsStatusOf(source({ connection: conn({ lastSyncedAt: null }), rows: [rec('a'), rec('b')] }))).toBe('first_sync');
    // A first sync that failed, or needs sign-in, before it finished.
    expect(recordingsStatusOf(source({ connection: conn({ lastSyncedAt: null, status: 'error' }), rows: [rec('a')] }))).toBe('first_sync');
    expect(recordingsStatusOf(source({ connection: conn({ lastSyncedAt: null, status: 'reauth_required' }), rows: [] }))).toBe('first_sync');
    // Rows still unread, or unreadable, come first.
    expect(recordingsStatusOf(source({ connection: conn({ lastSyncedAt: null }), rowsError: 'timeout' }))).toBe('error');
  });

  it('puts rows not yet read before what the connection says', () => {
    // The last sync failed, but the first read of the rows is still running: nothing failed to read yet.
    expect(recordingsStatusOf(source({ connection: conn({ status: 'error' }) }))).toBe('loading');
    // Sign-in needed and the row read failed: the read error, not an endless "loading".
    expect(recordingsStatusOf(source({ connection: conn({ status: 'reauth_required' }), rowsError: 'permission denied' }))).toBe('error');
    // Rows read once: the connection's word again.
    expect(recordingsStatusOf(source({ connection: conn({ status: 'reauth_required' }), rows: [], rowsError: 'permission denied' }))).toBe('reauth_required');
  });
});

it('carries the row read error, so a page can say why its numbers are old', () => {
  const snap = recordingsSnapshotOf(source({ connection: conn(), rows: [rec('a')], rowsError: 'timeout', loadedAt: 5 }));
  expect(snap.rowsError).toBe('timeout');
  expect(snap.status).toBe('ready');
});

it('keeps verified tools in rows and every synced row in allRows', () => {
  const snap = recordingsSnapshotOf(source({ connection: conn({ provider: 'metaview' }), rows: [rec('a'), rec('b', 'metaview')], loadedAt: 5 }));
  expect(snap.rows.map(r => r.recordingId)).toEqual(['a']);
  expect(snap.allRows.map(r => r.recordingId)).toEqual(['a', 'b']);
  expect(snap.loadedAt).toBe(5);
});

it('serves the store for the current organization', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(conn());
  mocked.loadInterviewRecordings.mockResolvedValue([rec('a')]);
  const { result } = renderHook(() => useInterviewRecordingsSnapshot());
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(result.current.rows).toHaveLength(1);
});

it('gives a member with fixed filters an empty unavailable snapshot and reads nothing', () => {
  mockLock = { businessUnits: ['Sales'] };
  const { result } = renderHook(() => useInterviewRecordingsSnapshot());
  expect(result.current).toMatchObject({ status: 'unavailable', connection: null, rows: [], allRows: [] });
  expect(mocked.getInterviewRecordingsConnection).not.toHaveBeenCalled();
});

it('keeps a member with only recruiters fixed blind too: recordings are never narrowed to them', () => {
  mockLock = { recruiterIds: ['gh-recruiter-1'] };
  const { result } = renderHook(() => useInterviewRecordingsSnapshot());
  expect(result.current.status).toBe('unavailable');
  expect(mocked.getInterviewRecordingsConnection).not.toHaveBeenCalled();
});

it('reloads nothing for a member who reads no recordings', async () => {
  mockLock = { recruiterIds: ['gh-recruiter-1'] };
  const { result } = renderHook(() => useInterviewRecordingsReload());
  await result.current();
  expect(mocked.getInterviewRecordingsConnection).not.toHaveBeenCalled();
});

it('reads nothing when not enabled (the landing\'s example screens)', () => {
  const { result } = renderHook(() => useInterviewRecordingsSnapshot(false));
  expect(result.current.status).toBe('unavailable');
  expect(mocked.getInterviewRecordingsConnection).not.toHaveBeenCalled();
});
