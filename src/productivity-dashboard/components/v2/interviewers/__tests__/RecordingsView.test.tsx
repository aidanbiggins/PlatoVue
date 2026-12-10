/**
 * The Interviewers page's Recordings view: the states before there is
 * anything to count (no tool, a member, a tool not yet checked), and a
 * counted view whose numbers open their calls in the shared evidence drawer,
 * with a dash (not 0%) for a person whose coverage is unknown.
 */
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { RecordingsView, sortRecordingRows } from '../RecordingsView';
import { computeInterviewerLoad } from '../../../../services/interviewerLoadService';
import { EventType, RequisitionStatus, type Event, type Requisition, type User } from '../../../../types';
import type { EvidenceRequest } from '../../../../types/evidence';
import type { InterviewRecording, InterviewRecordingsSnapshot } from '../../../../types/interviewRecordings';

const mockOpened: EvidenceRequest[] = [];
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: (r: EvidenceRequest) => mockOpened.push(r) }) }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false, default: () => false }));

let mockRole = 'admin';
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ userRole: mockRole, currentOrg: { id: 'org-1' } }) }));
jest.mock('../../../../hooks/dashboardContextObject', () => ({ useMemberAccess: () => null }));

let mockSnapshot: InterviewRecordingsSnapshot;
const mockReload = jest.fn();
jest.mock('../../../../hooks/useInterviewRecordings', () => ({
  useInterviewRecordingsSnapshot: () => mockSnapshot,
  useInterviewRecordingsReload: () => mockReload,
  recordingsBlind: () => false,
}));

const NOW = new Date(2026, 11, 9, 12);
const mockRange = { startDate: new Date(2026, 10, 1), endDate: NOW };
const mockReqs = [{ req_id: 'REQ-1', req_title: 'Platform Engineer', function: 'Engineering', status: RequisitionStatus.Open, hiring_manager_id: 'gh-hm-9', recruiter_id: 'gh-recruiter-7', opened_at: new Date('2026-01-01') } as unknown as Requisition];
const mockUsers = [
  { user_id: 'gh-hm-1', name: 'Interviewer One' },
  { user_id: 'gh-hm-2', name: 'Interviewer Two' },
] as unknown as User[];

jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { users: mockUsers, requisitions: mockReqs }, filters: { dateRange: mockRange } } }),
}));

const start = (day: number) => new Date(2026, 11, day, 10);
const heldEvent = (id: string, day: number, interviewer: string): Event => ({
  event_id: id, candidate_id: `gh-app-${id}`, req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED,
  from_stage: null, to_stage: 'ONSITE', actor_user_id: 'gh-recruiter-7', event_at: start(day),
  metadata_json: JSON.stringify({
    interview_name: 'Onsite Panel', gh_interview_id: 602, interviewer_ids: [interviewer], started_at: start(day).toISOString(),
    ended_at: new Date(start(day).getTime() + 45 * 60000).toISOString(), duration_min: 45,
  }),
} as Event);

const report = () => computeInterviewerLoad({
  requisitions: mockReqs, candidates: [], users: mockUsers, now: NOW,
  events: [heldEvent('e1', 2, 'gh-hm-1'), heldEvent('e2', 3, 'gh-hm-1'), heldEvent('e3', 4, 'gh-hm-2')],
  filters: { dateRange: mockRange } as never,
});

const recording = (over: Partial<InterviewRecording>): InterviewRecording => ({
  provider: 'brighthire', recordingId: 'r1', startedAt: new Date(start(2).getTime() + 3 * 60000), durationSeconds: 42 * 60,
  stageLabel: 'Onsite', reqNumber: 'JR1', reqId: 'REQ-1', callType: null, interviewerUserIds: ['gh-hm-1'], interviewerCount: 1,
  matchStatus: 'matched', matchedEventId: 'e1', matchedCandidateId: 'gh-app-e1',
  bookedStartedAt: start(2), bookedEndedAt: new Date(start(2).getTime() + 45 * 60000),
  recordingUrl: 'https://app.brighthire.ai/calls/r1', syncedAt: NOW, ...over,
});

const connection = (provider: 'brighthire' | 'metaview') => ({
  connected: true, provider, status: 'connected' as const, statusDetail: null, accountLabel: null, accountIsAdmin: null,
  connectedAt: null, connectedByEmail: null, lastSyncStartedAt: null, lastSyncedAt: NOW.toISOString(), lastSyncError: null, syncedFrom: null, revocationAvailable: null, previousGrantUnrevoked: false,
});

const view = () => render(<MemoryRouter><RecordingsView report={report()} mask={v => v} /></MemoryRouter>);

beforeAll(() => {
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
});
beforeEach(() => {
  mockOpened.length = 0;
  mockRole = 'admin';
  mockReload.mockReset();
});

it('points an admin to Settings when no tool is connected', () => {
  mockSnapshot = { status: 'not_connected', connection: { ...connection('brighthire'), connected: false, provider: null, status: null }, rows: [], allRows: [], loadedAt: 1, rowsError: null };
  view();
  expect(screen.getByText('No recording tool connected')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Open Interview recordings' })).toBeTruthy();
});

it('tells a member to ask an admin', () => {
  mockRole = 'member';
  mockSnapshot = { status: 'not_connected', connection: null, rows: [], allRows: [], loadedAt: 1, rowsError: null };
  view();
  expect(screen.getByText(/Ask an admin to connect BrightHire/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Open Interview recordings' })).toBeNull();
});

it('says Metaview numbers appear once checked', () => {
  const rows = [recording({ provider: 'metaview' })];
  mockSnapshot = { status: 'ready', connection: connection('metaview'), rows: [], allRows: rows, loadedAt: 1, rowsError: null };
  view();
  expect(screen.getByText(/Numbers from Metaview appear here once a sync is checked/)).toBeTruthy();
});

it('counts calls and coverage, and every number opens its calls', () => {
  const rows = [
    recording({}),
    recording({ recordingId: 'r2', interviewerUserIds: ['gh-hm-1'], startedAt: start(5), durationSeconds: null, matchStatus: 'no_booking', matchedEventId: null, matchedCandidateId: null, bookedStartedAt: null, bookedEndedAt: null }),
  ];
  mockSnapshot = { status: 'ready', connection: connection('brighthire'), rows, allRows: rows, loadedAt: 1, rowsError: null };
  view();

  fireEvent.click(screen.getByRole('button', { name: /^Recorded calls:/ }));
  const calls = mockOpened.pop()!;
  expect(calls.sections.flatMap(s => s.recordings ?? []).map(r => r.id).sort()).toEqual(['brighthire:r1', 'brighthire:r2']);
  // A matched call carries its application id, never a name.
  expect(calls.sections[0].recordings![0].candidateId).toBe('gh-app-e1');

  // Interviewer One: 1 of 2 held interviews recorded. Interviewer Two: no recordings, so a dash, not 0%,
  // and their held interview is left out of the team share (the account may not see their calls).
  const coverage = screen.getByRole('button', { name: 'Held interviews recorded: 50%' });
  expect(document.body.textContent).toContain('1 of 2 held by 1 person with recordings');
  fireEvent.click(coverage);
  const opened = mockOpened.pop()!;
  // The denominator opens its rows: held interviews recorded and not, adding up to "of 2".
  const recorded = opened.sections.find(sec => sec.key === 'held-recorded')!;
  const notRecorded = opened.sections.find(sec => sec.key === 'held-not-recorded')!;
  expect(recorded.shape).toBe('interview');
  expect(recorded.rows.map(r => r.candidateId)).toEqual(['gh-app-e1']);
  expect(notRecorded.rows.map(r => r.candidateId)).toEqual(['gh-app-e2']);
  expect(recorded.rows.length + notRecorded.rows.length).toBe(2);
  expect(opened.sections.find(sec => sec.key === 'calls')!.recordings!.map(r => r.id)).toEqual(['brighthire:r1']);
  expect(opened.description).toMatch(/1 held interview sat only by people with no recordings is left out/);

  const one = screen.getByRole('row', { name: /Interviewer One: 2 recorded calls/ });
  expect(within(one).getByText('50%')).toBeTruthy();
  const two = screen.getByRole('row', { name: /Interviewer Two: no recordings in the date range/ });
  expect(within(two).queryByText('0%')).toBeNull();
  fireEvent.click(one);
  const personDrawer = mockOpened.pop()!;
  expect(personDrawer.title).toBe('Interviewer One · recordings');
  // Their "1 of 2" opens too: the held interviews behind it.
  expect(personDrawer.sections.filter(sec => sec.shape === 'interview').flatMap(sec => sec.rows).map(r => r.candidateId).sort()).toEqual(['gh-app-e1', 'gh-app-e2']);

  // "By stage" carries its ?.
  expect(screen.getByRole('button', { name: 'About recordings by stage' })).toBeTruthy();

  // The no-length call is counted, and left out of the hours.
  expect(screen.getByRole('button', { name: 'Recorded hours: 0.7h' })).toBeTruthy();
  expect(screen.getByText('1 call with no length')).toBeTruthy();
});

it('says when there are no recorded calls in the range', () => {
  const rows = [recording({ startedAt: new Date(2026, 8, 1) })];
  mockSnapshot = { status: 'ready', connection: connection('brighthire'), rows, allRows: rows, loadedAt: 1, rowsError: null };
  view();
  expect(screen.getByText(/^No recorded calls in/)).toBeTruthy();
});

it('shows no counts, never zeros, when the recordings could not be read', () => {
  mockSnapshot = { status: 'error', connection: connection('brighthire'), rows: [], allRows: [], loadedAt: null, rowsError: null };
  view();
  expect(screen.getByText('Could not read the recordings')).toBeTruthy();
  expect(screen.queryByText(/^No recorded calls in/)).toBeNull();
  expect(screen.queryByRole('button', { name: /^Recorded calls:/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(mockReload).toHaveBeenCalledTimes(1);
});

it('says when a refresh failed, keeps the last numbers, and offers Try again', () => {
  const rows = [recording({})];
  mockSnapshot = { status: 'ready', connection: connection('brighthire'), rows, allRows: rows, loadedAt: 1, rowsError: 'timeout' };
  view();
  expect(screen.getByText('Could not refresh the recordings. Numbers are from the last read.')).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Recorded calls:/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(mockReload).toHaveBeenCalledTimes(1);
});

it('says a failed sync in plain words, not its category', () => {
  const rows = [recording({})];
  mockSnapshot = { status: 'error', connection: { ...connection('brighthire'), status: 'error', statusDetail: 'rate_limited' }, rows, allRows: rows, loadedAt: 1, rowsError: null };
  view();
  expect(screen.getByText(/BrightHire asked PlatoVue to slow down/)).toBeTruthy();
  expect(screen.queryByText(/rate_limited/)).toBeNull();
});

it('counts from the day the synced calls start, and says so', () => {
  // Synced from Dec 3: e1 (Dec 2) and e2 (Dec 3, 10:00) — e1 is before the sync's reach, e2 and e3 count.
  const rows = [recording({ recordingId: 'r3', interviewerUserIds: ['gh-hm-2'], startedAt: start(4), matchedEventId: 'e3', matchedCandidateId: 'gh-app-e3', bookedStartedAt: start(4), bookedEndedAt: new Date(start(4).getTime() + 45 * 60000) })];
  mockSnapshot = { status: 'ready', connection: { ...connection('brighthire'), syncedFrom: new Date(2026, 11, 3).toISOString() }, rows, allRows: rows, loadedAt: 1, rowsError: null };
  view();
  expect(screen.getByText('Recordings synced for Dec 3 – Dec 9, 2026')).toBeTruthy();
  // Interviewer Two: e3 recorded, 1 of 1. Interviewer One's interviews before Dec 3 (e1) are not in the share.
  expect(screen.getByRole('button', { name: 'Held interviews recorded: 100%' })).toBeTruthy();
});

it('says a date range wholly before the sync is not known, not that nothing was recorded', () => {
  const rows = [recording({})];
  mockSnapshot = { status: 'ready', connection: { ...connection('brighthire'), syncedFrom: new Date(2026, 11, 10).toISOString() }, rows, allRows: rows, loadedAt: 1, rowsError: null };
  view();
  expect(screen.getByText(/^Recordings not synced for/)).toBeTruthy();
  expect(screen.queryByText(/^No recorded calls in/)).toBeNull();
  expect(screen.queryByRole('button', { name: /^Held interviews recorded/ })).toBeNull();
});

it('counts up to the last finished sync, so an interview held since is not unrecorded, and says the dates', () => {
  // Last sync Dec 3 at 9:00: e1 (Dec 2) is in; e2 (Dec 3, 10:00) and e3 (Dec 4) were held after it.
  const rows = [recording({})];
  mockSnapshot = { status: 'ready', connection: { ...connection('brighthire'), lastSyncedAt: new Date(2026, 11, 3, 9).toISOString() }, rows, allRows: rows, loadedAt: 1, rowsError: null };
  view();
  expect(screen.getByText('Recordings synced for Nov 1 – Dec 3, 2026')).toBeTruthy();
  // Interviewer One: e1 recorded, 1 of 1 (e2 after the sync is left out, not counted as unrecorded).
  expect(screen.getByRole('button', { name: 'Held interviews recorded: 100%' })).toBeTruthy();
});

it('says no covered-dates notice when the last sync is on the range\'s last day', () => {
  const rows = [recording({})];
  mockSnapshot = { status: 'ready', connection: { ...connection('brighthire'), lastSyncedAt: new Date(2026, 11, 9, 8).toISOString() }, rows, allRows: rows, loadedAt: 1, rowsError: null };
  view();
  expect(screen.queryByText(/^Recordings synced for/)).toBeNull();
});

it('says a date range wholly after the last sync is not known', () => {
  const rows = [recording({})];
  mockSnapshot = { status: 'ready', connection: { ...connection('brighthire'), lastSyncedAt: new Date(2026, 9, 20).toISOString() }, rows, allRows: rows, loadedAt: 1, rowsError: null };
  view();
  expect(screen.getByText(/^Recordings not synced for/)).toBeTruthy();
  expect(screen.getByText(/synced through Oct 20, 2026/)).toBeTruthy();
});

it('shows the first sync as a state, never counts, even when a cut-short first sync stored rows', () => {
  const rows = [recording({})];
  mockSnapshot = { status: 'first_sync', connection: { ...connection('brighthire'), lastSyncedAt: null }, rows, allRows: rows, loadedAt: 1, rowsError: null };
  view();
  expect(screen.getByText('First sync running')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Recorded calls:/ })).toBeNull();
  expect(screen.queryByText(/^No recorded calls in/)).toBeNull();
});

it('says a first sync that failed by its problem, never "numbers are from the last good sync"', () => {
  mockSnapshot = { status: 'first_sync', connection: { ...connection('brighthire'), lastSyncedAt: null, status: 'error', statusDetail: 'http_502' }, rows: [], allRows: [], loadedAt: 1, rowsError: null };
  view();
  expect(screen.getByText('First sync not finished')).toBeTruthy();
  expect(screen.getByText(/BrightHire did not answer the sync \(HTTP 502\)/)).toBeTruthy();
  expect(screen.queryByText(/last good sync/)).toBeNull();
  expect(screen.queryByText(/^No recorded calls in/)).toBeNull();
});

it('says the connection could not be checked, with Try again and no counts, for a member too', () => {
  mockRole = 'member';
  const rows = [recording({})];
  mockSnapshot = { status: 'check_failed', connection: null, rows, allRows: rows, loadedAt: 1, rowsError: null };
  view();
  expect(screen.getByText('Could not check the recording connection')).toBeTruthy();
  expect(screen.queryByText(/The last sync did not finish/)).toBeNull();
  expect(screen.queryByRole('button', { name: /^Recorded calls:/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(mockReload).toHaveBeenCalledTimes(1);
});

describe('sortRecordingRows', () => {
  const row = (id: string, share: number | null, calls = 1) => ({ interviewerId: id, calls, coverage: { share } } as never);
  it('puts unknown figures last in both directions, never as 0', () => {
    const rows = [row('none', null), row('low', 0.2), row('high', 0.9)];
    expect(sortRecordingRows(rows, 'coverage', 'asc').map((r: { interviewerId: string }) => r.interviewerId)).toEqual(['low', 'high', 'none']);
    expect(sortRecordingRows(rows, 'coverage', 'desc').map((r: { interviewerId: string }) => r.interviewerId)).toEqual(['high', 'low', 'none']);
  });
});
