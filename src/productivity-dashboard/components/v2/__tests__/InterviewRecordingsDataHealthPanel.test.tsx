/**
 * Data Health's Interview recordings panel: hidden where recordings are not
 * available and from a member while nothing is connected; otherwise the
 * tool, the last sync, and counts that open their calls.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { InterviewRecordingsDataHealthPanel } from '../InterviewRecordingsDataHealthPanel';
import type { EvidenceRequest } from '../../../types/evidence';
import type { InterviewRecording, InterviewRecordingsSnapshot } from '../../../types/interviewRecordings';

const mockOpened: EvidenceRequest[] = [];
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: (r: EvidenceRequest) => mockOpened.push(r) }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ rawDataStore: { users: [], requisitions: [] } }) }));
let mockSnapshot: InterviewRecordingsSnapshot;
const mockReload = jest.fn();
jest.mock('../../../hooks/useInterviewRecordings', () => ({ useInterviewRecordingsSnapshot: () => mockSnapshot, useInterviewRecordingsReload: () => mockReload }));

const NOW = new Date('2026-12-09T12:00:00Z');
const rec = (id: string, matchStatus: InterviewRecording['matchStatus']): InterviewRecording => ({
  provider: 'brighthire', recordingId: id, startedAt: NOW, durationSeconds: 600, stageLabel: null, reqNumber: null, reqId: null,
  callType: null, interviewerUserIds: [], interviewerCount: 0, matchStatus,
  matchedEventId: matchStatus === 'matched' ? `evt-${id}` : null, matchedCandidateId: null, bookedStartedAt: null, bookedEndedAt: null,
  recordingUrl: null, syncedAt: NOW,
});
const connection = {
  connected: true, provider: 'brighthire' as const, status: 'connected' as const, statusDetail: null, accountLabel: null, accountIsAdmin: null,
  connectedAt: null, connectedByEmail: null, lastSyncStartedAt: null, lastSyncedAt: NOW.toISOString(), lastSyncError: null, syncedFrom: null, revocationAvailable: null, previousGrantUnrevoked: false,
};

beforeEach(() => { mockOpened.length = 0; mockReload.mockReset(); });

it('shows nothing to a member while no tool is connected', () => {
  mockSnapshot = { status: 'not_connected', connection: null, rows: [], allRows: [], loadedAt: 1, rowsError: null };
  const { container } = render(<InterviewRecordingsDataHealthPanel isAdmin={false} />);
  expect(container.innerHTML).toBe('');
});

it('opens the calls behind each count', () => {
  const rows = [rec('a', 'matched'), rec('b', 'no_booking'), rec('c', 'no_req')];
  mockSnapshot = { status: 'ready', connection, rows, allRows: rows, loadedAt: 1, rowsError: null };
  render(<InterviewRecordingsDataHealthPanel isAdmin={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Recordings: 3' }));
  expect(mockOpened.pop()!.sections.flatMap(s => s.recordings ?? [])).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: 'Matched to Greenhouse: 33%' }));
  expect(mockOpened.pop()!.sections.flatMap(s => s.recordings ?? []).map(r => r.id)).toEqual(['brighthire:a']);
  fireEvent.click(screen.getByRole('button', { name: 'No booking: 1' }));
  expect(mockOpened.pop()!.sections.flatMap(s => s.recordings ?? []).map(r => r.id)).toEqual(['brighthire:b']);
  // No requisition and Ambiguous open their calls too (no longer a line under No booking).
  fireEvent.click(screen.getByRole('button', { name: 'No requisition: 1' }));
  expect(mockOpened.pop()!.sections.flatMap(s => s.recordings ?? []).map(r => r.id)).toEqual(['brighthire:c']);
  expect(screen.queryByRole('button', { name: /^Ambiguous/ })).toBeNull();
  expect(screen.getByText('Ambiguous')).toBeTruthy();
});

it('opens the ambiguous calls', () => {
  const rows = [rec('a', 'ambiguous'), rec('b', 'ambiguous')];
  mockSnapshot = { status: 'ready', connection, rows, allRows: rows, loadedAt: 1, rowsError: null };
  render(<InterviewRecordingsDataHealthPanel isAdmin={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ambiguous: 2' }));
  expect(mockOpened.pop()!.sections.flatMap(s => s.recordings ?? []).map(r => r.id)).toEqual(['brighthire:a', 'brighthire:b']);
});

it('says a failed sync in plain words', () => {
  const rows = [rec('a', 'matched')];
  mockSnapshot = { status: 'error', connection: { ...connection, status: 'error', statusDetail: 'http_502' }, rows, allRows: rows, loadedAt: 1, rowsError: null };
  render(<InterviewRecordingsDataHealthPanel isAdmin={false} />);
  expect(screen.getByText(/BrightHire did not answer the sync \(HTTP 502\)/)).toBeTruthy();
});

it('shows no counts, never zeros, when the recordings could not be read', () => {
  mockSnapshot = { status: 'error', connection, rows: [], allRows: [], loadedAt: null, rowsError: null };
  render(<InterviewRecordingsDataHealthPanel isAdmin={false} />);
  expect(screen.getByText(/Could not read the recordings/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Recordings: 0' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(mockReload).toHaveBeenCalledTimes(1);
});

it('says the connection could not be checked, with Try again and no counts, to a member too', () => {
  const rows = [rec('a', 'matched')];
  mockSnapshot = { status: 'check_failed', connection: null, rows, allRows: rows, loadedAt: 1, rowsError: null };
  render(<InterviewRecordingsDataHealthPanel isAdmin={false} />);
  expect(screen.getByText(/Could not check the recording connection/)).toBeTruthy();
  expect(screen.getByText('Not checked')).toBeTruthy();
  expect(screen.queryByText('Connected')).toBeNull();
  expect(screen.queryByText(/The last sync did not finish/)).toBeNull();
  expect(screen.queryByRole('button', { name: /^Recordings/ })).toBeNull();
  expect(screen.queryByText('Recordings')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(mockReload).toHaveBeenCalledTimes(1);
});

it('shows no counts before any sync has finished, and says a failed first sync by its problem', () => {
  const rows = [rec('a', 'matched')];
  mockSnapshot = {
    status: 'first_sync', connection: { ...connection, lastSyncedAt: null, status: 'error', statusDetail: 'http_502' },
    rows, allRows: rows, loadedAt: 1, rowsError: null,
  };
  render(<InterviewRecordingsDataHealthPanel isAdmin />);
  expect(screen.getByText(/BrightHire did not answer the sync \(HTTP 502\)/)).toBeTruthy();
  expect(screen.getByText('Needs attention')).toBeTruthy();
  expect(screen.getByText('Not yet')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Recordings/ })).toBeNull();
  expect(screen.queryByText('The last sync stored no calls.')).toBeNull();
});

it('says a first sync still running as such, with no counts', () => {
  mockSnapshot = { status: 'first_sync', connection: { ...connection, lastSyncedAt: null }, rows: [rec('a', 'matched')], allRows: [], loadedAt: 1, rowsError: null };
  render(<InterviewRecordingsDataHealthPanel isAdmin={false} />);
  expect(screen.getByText('First sync running…')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Recordings/ })).toBeNull();
});
