/**
 * The calendar drawer's recording line: the call's length beside the booked
 * slot, the signed start offset, a link into the tool, and a flag when
 * Greenhouse never marked the interview held. It never changes the status.
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { InterviewDetailDrawer, RecordingLine, recordingLineText } from '../InterviewDetailDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { CompactPresentationContext } from '../../../../contexts/CompactPresentationContext';
import type { CalendarConfig, CalendarInterview, CalendarVisit } from '../../../../services/interviewCalendarService';
import type { InterviewRecording, InterviewRecordingsSnapshot } from '../../../../types/interviewRecordings';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));
const mockSnapshotCalls: boolean[] = [];
let mockRows: InterviewRecording[] = [];
jest.mock('../../../../hooks/useInterviewRecordings', () => ({
  useInterviewRecordingsSnapshot: (enabled = true): Partial<InterviewRecordingsSnapshot> => {
    mockSnapshotCalls.push(enabled);
    return { rows: enabled ? mockRows : [] };
  },
}));

const BOOKED = new Date('2026-12-01T15:00:00Z');
const recording = (over: Partial<InterviewRecording> = {}): InterviewRecording => ({
  provider: 'brighthire', recordingId: 'r1', startedAt: new Date(BOOKED.getTime() + 3 * 60000), durationSeconds: 42 * 60,
  stageLabel: 'Onsite', reqNumber: 'JR1', reqId: 'REQ-1', callType: null, interviewerUserIds: ['gh-hm-1'], interviewerCount: 1,
  matchStatus: 'matched', matchedEventId: 'e1', matchedCandidateId: 'gh-app-1',
  bookedStartedAt: BOOKED, bookedEndedAt: new Date(BOOKED.getTime() + 45 * 60000),
  recordingUrl: 'https://app.brighthire.ai/calls/r1', syncedAt: BOOKED, ...over,
});

describe('recordingLineText', () => {
  it('reads the length, the booked slot and the start offset', () => {
    expect(recordingLineText(recording())).toBe('Recorded · 42 min (booked 45) · recording started 3 min after booked start');
  });
  it('says before when the recording began early, and keeps a seconds-long capture', () => {
    expect(recordingLineText(recording({ startedAt: new Date(BOOKED.getTime() - 60000), durationSeconds: 20 })))
      .toBe('Recorded · 20 s (booked 45) · recording started 1 min before booked start');
  });
  it('says a length is not known rather than 0', () => {
    expect(recordingLineText(recording({ durationSeconds: null }))).toMatch(/^Recorded · length not known/);
  });
});

describe('RecordingLine', () => {
  const iv = (status: CalendarInterview['status']) => ({ status } as CalendarInterview);

  it('flags a recorded interview Greenhouse never marked held', () => {
    render(<RecordingLine iv={iv('lapsed')} recording={recording()} />);
    expect(screen.getByText('Recorded, not marked held in Greenhouse')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open in BrightHire/ }).getAttribute('href')).toBe('https://app.brighthire.ai/calls/r1');
  });

  it('carries no flag on a held interview', () => {
    render(<RecordingLine iv={iv('held')} recording={recording()} />);
    expect(screen.queryByText('Recorded, not marked held in Greenhouse')).toBeNull();
    expect(screen.getByText(/^Recorded · 42 min/)).toBeTruthy();
  });
});

describe('the drawer', () => {
  const MONDAY = new Date(2026, 9, 5);
  const at = (hour: number) => { const d = new Date(MONDAY); d.setHours(hour, 0, 0, 0); return d; };
  const config = { chaseAfterHours: 48, kitActiveMinInterviews: 3, kitWindowDays: 365, staleScheduledHours: 48 } as unknown as CalendarConfig;
  const iv = (eventId: string, hour: number) => ({
    eventId, status: 'completed', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: `Panel ${eventId}`,
    startedAt: at(hour), endedAt: at(hour + 1), durationMin: 60, rescheduleCount: 0,
    candidateId: 'gh-app-1', atsCandidateId: null, reqId: 'gh-job-1', reqTitle: 'Platform Engineer', reqNumber: 'JR1',
    recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null, scheduledByName: null, scheduledById: null,
    interviewers: [],
  } as unknown as CalendarInterview);
  const visit = (): CalendarVisit => {
    const a = iv('e1', 10);
    const b = iv('e2', 13);
    return { key: 'v', day: MONDAY, stage: a.stage, startedAt: a.startedAt, endedAt: b.endedAt, interviews: [a, b], first: a };
  };
  const show = (compact = false) => {
    localStorage.setItem('dataMaskingEnabled', 'false');
    render(
      <CompactPresentationContext.Provider value={compact}>
        <DataMaskingProvider>
          <InterviewDetailDrawer visit={visit()} now={new Date(2026, 9, 8)} config={config} historyNote={null} onClose={() => {}} />
        </DataMaskingProvider>
      </CompactPresentationContext.Provider>,
    );
  };
  beforeEach(() => { mockSnapshotCalls.length = 0; mockRows = []; });

  it('puts a recording under the interview it matched, by event id', () => {
    mockRows = [recording({ matchedEventId: 'e2', startedAt: at(13), bookedStartedAt: at(13), bookedEndedAt: at(14) })];
    show();
    const lines = screen.getAllByTestId('interview-recording');
    expect(lines).toHaveLength(1);
    const slots = within(screen.getByTestId('visit-interviews')).getAllByRole('listitem');
    expect(within(slots[1]).getByTestId('interview-recording')).toBe(lines[0]);
    expect(within(slots[0]).queryByTestId('interview-recording')).toBeNull();
  });

  it('asks for no recordings on the landing\'s example (compact presentation)', () => {
    mockRows = [recording({ matchedEventId: 'e1' })];
    show(true);
    expect(mockSnapshotCalls.length).toBeGreaterThan(0);
    expect(mockSnapshotCalls.every(enabled => enabled === false)).toBe(true);
    expect(screen.queryByTestId('interview-recording')).toBeNull();
  });
});
