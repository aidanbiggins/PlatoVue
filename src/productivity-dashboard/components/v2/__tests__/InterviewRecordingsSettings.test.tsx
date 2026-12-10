/**
 * Settings → Interview recordings (admins only: members cannot open the
 * page, settingsNav.test): an admin chooses BrightHire or Metaview and
 * connects; the redirect back finishes
 * the sign-in once and leaves no secret in the address; a connected account
 * shows coverage, and each number opens its calls in the shared drawer
 * (interviewers by PlatoVue name, a link into the tool, never a candidate name).
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { InterviewRecordingsSettings } from '../InterviewRecordingsSettings';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { EvidenceProvider } from '../evidence';
import * as service from '../../../services/interviewRecordingsService';
import { resetInterviewRecordings } from '../../../services/interviewRecordingsStore';
import type { InterviewRecording, InterviewRecordingConnection } from '../../../types/interviewRecordings';

let mockRole = 'admin';
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, userRole: mockRole, signOut: jest.fn() }) }));
jest.mock('../../../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: { filters: {} },
    rawDataStore: {
      users: [{ user_id: 'gh-hm-1', name: 'Pat Interviewer' }],
      requisitions: [{ req_id: 'gh-job-1', req_title: 'Account Executive', req_number: 'JR1' }],
      candidates: [],
    },
  }),
}));
jest.mock('../../../services/interviewRecordingsService', () => ({
  ...jest.requireActual('../../../services/interviewRecordingsService'),
  getInterviewRecordingsConnection: jest.fn(),
  loadInterviewRecordings: jest.fn(),
  startInterviewRecordingsConnect: jest.fn(),
  finishInterviewRecordingsConnect: jest.fn(),
  syncInterviewRecordingsNow: jest.fn(),
  disconnectInterviewRecordings: jest.fn(),
}));
const mocked = service as jest.Mocked<typeof service>;

const CONNECTED: InterviewRecordingConnection = {
  connected: true, provider: 'brighthire', status: 'connected', statusDetail: null, accountLabel: 'ta-admin@example.test', accountIsAdmin: true,
  connectedAt: '2026-12-01T10:00:00Z', connectedByEmail: 'admin@example.test', lastSyncStartedAt: null, lastSyncedAt: '2026-12-01T10:05:00Z',
  lastSyncError: null, syncedFrom: null, revocationAvailable: null, previousGrantUnrevoked: false,
};
const NOT_CONNECTED: InterviewRecordingConnection = { ...CONNECTED, connected: false, provider: null, status: null, accountLabel: null, accountIsAdmin: null, connectedAt: null, connectedByEmail: null, lastSyncedAt: null };

const rec = (id: string, o: Partial<InterviewRecording> = {}): InterviewRecording => ({
  provider: 'brighthire', recordingId: id, startedAt: new Date('2026-11-03T15:00:00Z'), durationSeconds: 2520, stageLabel: 'Recruiter Phone Screen',
  reqNumber: 'JR1', reqId: 'gh-job-1', callType: 'TEAMS_NOTETAKER', interviewerUserIds: ['gh-hm-1'], interviewerCount: 1, matchStatus: 'matched',
  matchedEventId: 'gh-evt-1', matchedCandidateId: 'gh-app-10000001', bookedStartedAt: new Date('2026-11-03T15:00:00Z'), bookedEndedAt: new Date('2026-11-03T15:45:00Z'),
  recordingUrl: `https://app.brighthire.ai/interviews/${id}`, syncedAt: new Date(), ...o,
});

let lastLocation = '';
function LocationProbe() {
  const location = useLocation();
  lastLocation = `${location.pathname}${location.search}`;
  return null;
}

const renderPage = (path = '/settings/integrations/interview-recordings') => render(
  <MemoryRouter initialEntries={[path]}>
    <DataMaskingProvider><EvidenceProvider><InterviewRecordingsSettings /><LocationProbe /></EvidenceProvider></DataMaskingProvider>
  </MemoryRouter>
);

const realLocation = window.location;
beforeEach(() => {
  mockRole = 'admin';
  localStorage.setItem('dataMaskingEnabled', 'false');
  mocked.loadInterviewRecordings.mockResolvedValue([]);
});
afterEach(() => {
  Object.defineProperty(window, 'location', { value: realLocation, writable: true });
  window.history.replaceState(null, '', '/');
  resetInterviewRecordings();
});

it('lets an admin choose BrightHire or Metaview and connect', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(NOT_CONNECTED);
  mocked.startInterviewRecordingsConnect.mockResolvedValue('https://app.metaview.ai/authorize?x=1');
  renderPage();
  expect(await screen.findByRole('button', { name: 'Connect BrightHire' })).toBeTruthy();
  expect(document.body.textContent).toContain('never candidate names');
  // The Beta line holds its place while BrightHire is chosen, so switching never moves the card.
  const beta = screen.getByTestId('metaview-beta');
  expect(beta.className).toContain('invisible');
  expect(beta.getAttribute('aria-hidden')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: /Metaview/ }));
  expect(screen.getByTestId('metaview-beta')).toBe(beta);
  expect(beta.className).not.toContain('invisible');
  expect(beta.getAttribute('aria-hidden')).toBeNull();
  expect(document.body.textContent).toContain('Beta: numbers stay here until a sync is checked');
  const assign = jest.fn();
  Object.defineProperty(window, 'location', { value: { ...realLocation, assign, origin: 'https://www.platovue.com', hash: '' }, writable: true });
  fireEvent.click(screen.getByRole('button', { name: 'Connect Metaview' }));
  await waitFor(() => expect(assign).toHaveBeenCalledWith('https://app.metaview.ai/authorize?x=1'));
  expect(mocked.startInterviewRecordingsConnect).toHaveBeenCalledWith('org-1', 'metaview');
});

it('finishes the sign-in once with the secret from the fragment, then strips it from the address', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(CONNECTED);
  mocked.finishInterviewRecordingsConnect.mockResolvedValue('connected');
  window.history.replaceState(null, '', '/settings/integrations/interview-recordings?recordings=finish#irf=secret-123');
  const view = renderPage('/settings/integrations/interview-recordings?recordings=finish');
  expect(await screen.findByText('Connected. The first sync is running now.')).toBeTruthy();
  expect(mocked.finishInterviewRecordingsConnect).toHaveBeenCalledTimes(1);
  expect(mocked.finishInterviewRecordingsConnect).toHaveBeenCalledWith('org-1', 'secret-123');
  expect(window.location.hash).toBe('');
  await waitFor(() => expect(lastLocation).toBe('/settings/integrations/interview-recordings'));
  view.rerender(
    <MemoryRouter initialEntries={['/settings/integrations/interview-recordings']}>
      <DataMaskingProvider><EvidenceProvider><InterviewRecordingsSettings /></EvidenceProvider></DataMaskingProvider>
    </MemoryRouter>
  );
  expect(mocked.finishInterviewRecordingsConnect).toHaveBeenCalledTimes(1);
});

it('shows the connected account and opens each coverage number as its calls', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(CONNECTED);
  mocked.loadInterviewRecordings.mockResolvedValue([
    rec('call-1'),
    rec('call-2', { matchStatus: 'no_booking', matchedCandidateId: null, matchedEventId: null, bookedStartedAt: null, bookedEndedAt: null }),
    rec('call-3', { matchStatus: 'no_req', reqId: null, reqNumber: null, matchedCandidateId: null, interviewerUserIds: [], interviewerCount: 2, durationSeconds: null }),
  ]);
  renderPage();
  expect(await screen.findByText('Visible to ta-admin@example.test')).toBeTruthy();
  expect(document.body.textContent).toContain('ta-admin@example.test · admin account');

  for (const name of ['Recordings: 3', 'Matched to a Greenhouse interview: 1', 'No booking: 1', 'Ambiguous: 0', 'No requisition: 1']) {
    expect(screen.getByRole('button', { name })).toBeTruthy();
  }

  fireEvent.click(screen.getByRole('button', { name: 'Matched to a Greenhouse interview: 1' }));
  const drawer = await screen.findByRole('dialog');
  const table = within(drawer).getByRole('table');
  const rows = within(table).getAllByRole('row');
  expect(rows).toHaveLength(2);
  expect(within(drawer).getByText('Pat Interviewer')).toBeTruthy();
  expect(within(drawer).getByText('42 min')).toBeTruthy();
  expect(within(drawer).getByText('booked 45 min')).toBeTruthy();
  expect(within(drawer).getByText('Application 10000001')).toBeTruthy();
  const link = within(drawer).getByRole('link', { name: /Open in BrightHire/ });
  expect(link.getAttribute('href')).toBe('https://app.brighthire.ai/interviews/call-1');
  expect(link.getAttribute('target')).toBe('_blank');
});

it('asks before disconnecting and says the synced recordings are removed', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(CONNECTED);
  mocked.disconnectInterviewRecordings.mockResolvedValue({ ok: true, revoked: true, revocation_available: true });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain('removes the recordings synced from it');
  mocked.getInterviewRecordingsConnection.mockResolvedValue(NOT_CONNECTED);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
  await waitFor(() => expect(mocked.disconnectInterviewRecordings).toHaveBeenCalledWith('org-1'));
  expect(await screen.findByRole('button', { name: 'Connect BrightHire' })).toBeTruthy();
  expect(screen.queryByText(/did not confirm it revoked/)).toBeNull();
});

it('says plainly when the tool did not confirm it revoked access on disconnect', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(CONNECTED);
  mocked.disconnectInterviewRecordings.mockResolvedValue({ ok: true, revoked: false, revocation_available: true });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
  const dialog = await screen.findByRole('dialog');
  mocked.getInterviewRecordingsConnection.mockResolvedValue(NOT_CONNECTED);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
  expect(await screen.findByText(/Disconnected\. BrightHire did not confirm it revoked PlatoVue's access: remove PlatoVue's access in BrightHire\./)).toBeTruthy();
});

it('shows the first sync as a state, never five zero tiles', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue({ ...CONNECTED, lastSyncedAt: null });
  mocked.loadInterviewRecordings.mockResolvedValue([]);
  renderPage();
  expect(await screen.findByText(/The first sync has not finished yet/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Recordings:/ })).toBeNull();
  expect(screen.queryByText('Visible to ta-admin@example.test')).toBeNull();
});

it('reads the rows again after a sync that wrote windows, and says when recent calls are not all in', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(CONNECTED);
  mocked.loadInterviewRecordings.mockResolvedValue([rec('call-1')]);
  renderPage();
  expect(await screen.findByRole('button', { name: 'Recordings: 1' })).toBeTruthy();
  expect(mocked.loadInterviewRecordings).toHaveBeenCalledTimes(1);
  // The recent windows ran out of time, so last_synced_at does not move: only the windows count says the rows changed.
  mocked.syncInterviewRecordingsNow.mockResolvedValue({ ok: true, windows: 2, recent_complete: false, windows_left: 0 });
  mocked.loadInterviewRecordings.mockResolvedValue([rec('call-1'), rec('call-2')]);
  fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
  expect(await screen.findByRole('button', { name: 'Recordings: 2' })).toBeTruthy();
  expect(mocked.loadInterviewRecordings).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Synced. Some recent calls are not in yet; the next sync reads them.')).toBeTruthy();
});

it('does not read the rows again after a sync that wrote nothing', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(CONNECTED);
  mocked.loadInterviewRecordings.mockResolvedValue([rec('call-1')]);
  renderPage();
  expect(await screen.findByRole('button', { name: 'Recordings: 1' })).toBeTruthy();
  mocked.syncInterviewRecordingsNow.mockResolvedValue({ ok: true, windows: 0, recent_complete: true });
  fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
  expect(await screen.findByText('Synced.')).toBeTruthy();
  expect(mocked.loadInterviewRecordings).toHaveBeenCalledTimes(1);
});

it('says a failed sync by its category in plain words', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(CONNECTED);
  renderPage();
  mocked.syncInterviewRecordingsNow.mockResolvedValue({ ok: false, status: 'error', status_detail: 'unreadable_reply' });
  fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
  expect(await screen.findByText('BrightHire sent a reply PlatoVue could not read. The next sync tries again.')).toBeTruthy();
  expect(screen.queryByText(/unreadable_reply/)).toBeNull();
});

it('says a connection in error by its category, and an unknown one generically', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue({ ...CONNECTED, status: 'error', statusDetail: 'something_new' });
  renderPage();
  expect(await screen.findByText('The last sync did not finish. The next sync tries again.')).toBeTruthy();
  expect(screen.queryByText(/something_new/)).toBeNull();
});

it('says when the tool cannot be asked to revoke access', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue({ ...CONNECTED, revocationAvailable: false });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain('It cannot ask BrightHire to revoke its access, so remove PlatoVue\'s access in BrightHire too.');
  expect(dialog.textContent).not.toContain('asks BrightHire to revoke');
});

it('says a failed request\'s category in words, never the token', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue(CONNECTED);
  renderPage();
  mocked.syncInterviewRecordingsNow.mockRejectedValue(new Error('tool_error'));
  fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
  expect(await screen.findByText('BrightHire returned an error to the sync. The next sync tries again.')).toBeTruthy();
  expect(screen.queryByText('tool_error')).toBeNull();
});

it('keeps Sync now open after a failed sync, and closes it only when the tool asks for a fresh sign-in', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue({ ...CONNECTED, status: 'error', statusDetail: 'http_502' });
  const { unmount } = renderPage();
  expect(await screen.findByText(/BrightHire did not answer the sync \(HTTP 502\)/)).toBeTruthy();
  const button = screen.getByRole('button', { name: 'Sync now' }) as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  mocked.syncInterviewRecordingsNow.mockResolvedValue({ ok: true, windows: 0, recent_complete: true });
  fireEvent.click(button);
  await waitFor(() => expect(mocked.syncInterviewRecordingsNow).toHaveBeenCalledWith('org-1'));
  unmount();
  resetInterviewRecordings();

  mocked.getInterviewRecordingsConnection.mockResolvedValue({ ...CONNECTED, status: 'reauth_required' });
  renderPage();
  expect(await screen.findByText(/needs a fresh sign-in/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Sync now' }) as HTMLButtonElement).disabled).toBe(true);
});

it('shows no coverage tiles while no sync has finished, even with rows a cut-short or failed first sync stored', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue({ ...CONNECTED, lastSyncedAt: null, status: 'error', statusDetail: 'timeout' });
  mocked.loadInterviewRecordings.mockResolvedValue([rec('call-1')]);
  renderPage();
  expect(await screen.findByText(/The first sync has not finished yet/)).toBeTruthy();
  expect(screen.getByText('The sync ran out of time. The next sync tries again.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Recordings:/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /^No booking:/ })).toBeNull();
});

it('shows a finished sync\'s notes on a connected connection, never a bare category token', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue({ ...CONNECTED, statusDetail: '2 roles could not be matched to a requisition.' });
  const { unmount } = renderPage();
  expect(await screen.findByText('2 roles could not be matched to a requisition.')).toBeTruthy();
  unmount();
  resetInterviewRecordings();

  mocked.getInterviewRecordingsConnection.mockResolvedValue({ ...CONNECTED, statusDetail: 'revocation_unavailable' });
  renderPage();
  expect(await screen.findByRole('button', { name: 'Sync now' })).toBeTruthy();
  expect(screen.queryByText(/revocation_unavailable/)).toBeNull();
  expect(screen.queryByText(/The last sync did not finish/)).toBeNull();
});

it('says when the earlier sign-in could not be revoked', async () => {
  mocked.getInterviewRecordingsConnection.mockResolvedValue({ ...CONNECTED, previousGrantUnrevoked: true });
  renderPage();
  expect(await screen.findByText('The earlier sign-in could not be revoked. Remove PlatoVue\'s access in the tool you signed in to before.')).toBeTruthy();
});
