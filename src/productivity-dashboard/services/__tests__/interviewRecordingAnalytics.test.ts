import {
  bookedMinutesOf,
  computeRecordingAnalytics,
  recordingByEventId,
  recordingFigures,
  recordingSyncFacts,
  startedAfterMinutesOf,
} from '../interviewRecordingAnalytics';
import type { InterviewRecording } from '../../types/interviewRecordings';

const at = (iso: string) => new Date(iso);

function rec(over: Partial<InterviewRecording> & { recordingId: string }): InterviewRecording {
  return {
    provider: 'brighthire',
    startedAt: at('2026-12-01T15:03:00Z'),
    durationSeconds: 42 * 60,
    stageLabel: 'Onsite',
    reqNumber: 'JR1',
    reqId: 'req-1',
    callType: null,
    interviewerUserIds: ['gh-hm-1'],
    interviewerCount: 1,
    matchStatus: 'matched',
    matchedEventId: 'evt-1',
    matchedCandidateId: 'gh-app-1',
    bookedStartedAt: at('2026-12-01T15:00:00Z'),
    bookedEndedAt: at('2026-12-01T15:45:00Z'),
    recordingUrl: 'https://app.brighthire.ai/calls/1',
    syncedAt: at('2026-12-02T00:00:00Z'),
    ...over,
  };
}

const unmatched = { matchStatus: 'no_booking' as const, matchedEventId: null, matchedCandidateId: null, bookedStartedAt: null, bookedEndedAt: null };
const window = { start: at('2026-11-01T00:00:00Z'), end: at('2026-12-09T23:59:59Z') };
const held = (eventId: string, interviewerIds: string[], startedAt = at('2026-12-01T15:00:00Z')) => ({ eventId, interviewerIds, startedAt });

describe('recordingFigures', () => {
  it('medians recorded vs booked over the same matched calls with a length', () => {
    const f = recordingFigures([
      rec({ recordingId: 'a', durationSeconds: 40 * 60 }),
      rec({ recordingId: 'b', durationSeconds: 50 * 60, bookedEndedAt: at('2026-12-01T16:00:00Z') }), // booked 60
      rec({ recordingId: 'c', durationSeconds: 30 * 60, ...unmatched }), // not compared
      rec({ recordingId: 'd', durationSeconds: null }), // no length: not compared, not summed
    ]);
    expect(f.calls).toBe(4);
    expect(f.compared.map(r => r.recordingId)).toEqual(['a', 'b']);
    expect(f.medianRecordedMinutes).toBe(45);
    expect(f.medianBookedMinutes).toBe(52.5);
    expect(f.recordedSeconds).toBe((40 + 50 + 30) * 60);
    expect(f.lengthUnknown.map(r => r.recordingId)).toEqual(['d']);
  });

  it('leaves hours unknown, never 0, when no recording has a length', () => {
    const f = recordingFigures([rec({ recordingId: 'a', durationSeconds: null })]);
    expect(f.recordedSeconds).toBeNull();
    expect(f.medianRecordedMinutes).toBeNull();
    expect(f.lengthUnknown).toHaveLength(1);
  });

  it('keeps the start offset signed and keeps short captures', () => {
    const f = recordingFigures([
      rec({ recordingId: 'early', startedAt: at('2026-12-01T14:59:00Z'), durationSeconds: 5 }),
      rec({ recordingId: 'late', startedAt: at('2026-12-01T15:05:00Z') }),
      rec({ recordingId: 'later', startedAt: at('2026-12-01T15:07:00Z') }),
    ]);
    expect(f.timed).toHaveLength(3);
    expect(f.medianStartedAfterMinutes).toBe(5);
    expect(startedAfterMinutesOf(f.recordings[0])).toBe(-1);
    expect(f.compared).toHaveLength(3);
  });

  it('has no booked minutes or offset for an unmatched call', () => {
    const r = rec({ recordingId: 'u', ...unmatched });
    expect(bookedMinutesOf(r)).toBeNull();
    expect(startedAfterMinutesOf(r)).toBeNull();
  });
});

describe('computeRecordingAnalytics', () => {
  it('counts verified tools only', () => {
    const a = computeRecordingAnalytics({
      recordings: [rec({ recordingId: 'bh' }), rec({ recordingId: 'mv', provider: 'metaview' })],
      window,
      held: [],
    });
    expect(a.team.calls).toBe(1);
    expect(a.team.recordings[0].recordingId).toBe('bh');
  });

  it('counts only recordings that started in the window', () => {
    const a = computeRecordingAnalytics({
      recordings: [
        rec({ recordingId: 'in' }),
        rec({ recordingId: 'before', startedAt: at('2026-10-31T23:59:00Z') }),
        rec({ recordingId: 'after', startedAt: at('2026-12-10T00:00:00Z') }),
      ],
      window,
      held: [],
    });
    expect(a.team.recordings.map(r => r.recordingId)).toEqual(['in']);
  });

  it('counts coverage from held interviews, once per interview however many recordings matched it', () => {
    const a = computeRecordingAnalytics({
      recordings: [
        rec({ recordingId: 'a', matchedEventId: 'evt-1' }),
        rec({ recordingId: 'a-retry', matchedEventId: 'evt-1', durationSeconds: 4 }),
      ],
      window,
      held: [
        held('evt-1', ['gh-hm-1']),
        held('evt-2', ['gh-hm-1']),
      ],
    });
    const person = a.interviewers.find(r => r.interviewerId === 'gh-hm-1')!;
    expect(person.calls).toBe(2);
    expect(person.coverage.share).toBe(0.5);
    expect(person.coverage.recordedEventIds).toEqual(['evt-1']);
    expect(a.team.coverage.share).toBe(0.5);
  });

  it('says unknown, not 0%, for a person with no recordings, and a real 0% when they have some', () => {
    const a = computeRecordingAnalytics({
      recordings: [rec({ recordingId: 'x', interviewerUserIds: ['gh-hm-2'], ...unmatched })],
      window,
      held: [
        held('evt-9', ['gh-hm-1']),
        held('evt-8', ['gh-hm-2']),
      ],
    });
    const none = a.interviewers.find(r => r.interviewerId === 'gh-hm-1')!;
    expect(none.calls).toBe(0);
    expect(none.recordedSeconds).toBeNull();
    expect(none.coverage.share).toBeNull();
    expect(none.coverage.unknownReason).toBe('no_recordings');
    const some = a.interviewers.find(r => r.interviewerId === 'gh-hm-2')!;
    expect(some.coverage.share).toBe(0);
    expect(some.coverage.unknownReason).toBeNull();
  });

  it('says unknown when a person has recordings but no held interviews on the page (a recruiter screen)', () => {
    const a = computeRecordingAnalytics({
      recordings: [rec({ recordingId: 'screen', interviewerUserIds: ['gh-hm-5'], matchedEventId: 'screen-evt' })],
      window,
      held: [],
    });
    expect(a.interviewers[0].coverage.share).toBeNull();
    expect(a.interviewers[0].coverage.unknownReason).toBe('no_held');
    expect(a.team.coverage.share).toBeNull();
  });

  it('team coverage is unknown with no recordings at all', () => {
    const a = computeRecordingAnalytics({ recordings: [], window, held: [held('evt-1', ['gh-hm-1'])] });
    expect(a.team.coverage.share).toBeNull();
    expect(a.team.coverage.unknownReason).toBe('no_recordings');
  });

  it('credits a call to each interviewer and counts it once for the team', () => {
    const a = computeRecordingAnalytics({
      recordings: [rec({ recordingId: 'panel', interviewerUserIds: ['gh-hm-1', 'gh-hm-2'] }), rec({ recordingId: 'nobody', interviewerUserIds: [] })],
      window,
      held: [],
    });
    expect(a.team.calls).toBe(2);
    expect(a.interviewers.map(r => [r.interviewerId, r.calls])).toEqual([['gh-hm-1', 1], ['gh-hm-2', 1]]);
    expect(a.noInterviewer.map(r => r.recordingId)).toEqual(['nobody']);
  });

  it('groups by the tool stage', () => {
    const a = computeRecordingAnalytics({
      recordings: [
        rec({ recordingId: '1', stageLabel: 'Recruiter Phone Screen' }),
        rec({ recordingId: '2', stageLabel: 'Recruiter Phone Screen' }),
        rec({ recordingId: '3', stageLabel: null }),
      ],
      window,
      held: [],
    });
    expect(a.byStage.map(s => [s.stage, s.calls])).toEqual([['Recruiter Phone Screen', 2], [null, 1]]);
  });

  it('leaves out recordings on roles outside the filters, and with no role while a filter is on', () => {
    const a = computeRecordingAnalytics({
      recordings: [rec({ recordingId: 'in' }), rec({ recordingId: 'other', reqId: 'req-2' }), rec({ recordingId: 'none', reqId: null, matchStatus: 'no_req' })],
      window,
      held: [],
      inScopeReqIds: new Set(['req-1']),
    });
    expect(a.team.recordings.map(r => r.recordingId)).toEqual(['in']);
    expect(a.outOfScope.map(r => r.recordingId).sort()).toEqual(['none', 'other']);
  });
});

describe('computeRecordingAnalytics: the sync\'s reach (syncedFrom)', () => {
  const syncedFrom = at('2026-11-20T00:00:00Z');

  it('counts recordings and held interviews only from syncedFrom on, and says the window was cut', () => {
    const a = computeRecordingAnalytics({
      recordings: [
        rec({ recordingId: 'new', matchedEventId: 'evt-new' }),
        rec({ recordingId: 'old', startedAt: at('2026-11-05T15:03:00Z'), matchedEventId: 'evt-old' }),
      ],
      window,
      held: [
        held('evt-new', ['gh-hm-1']),
        held('evt-old', ['gh-hm-1'], at('2026-11-05T15:00:00Z')),
        // Before the sync's reach: not known either way, so not in the denominator.
        held('evt-before', ['gh-hm-1'], at('2026-11-10T15:00:00Z')),
      ],
      syncedFrom,
    });
    expect(a.clipped).toBe(true);
    expect(a.notSynced).toBe(false);
    expect(a.window.start).toEqual(syncedFrom);
    expect(a.requestedWindow.start).toEqual(window.start);
    expect(a.team.recordings.map(r => r.recordingId)).toEqual(['new']);
    expect(a.team.coverage.heldEventIds).toEqual(['evt-new']);
    expect(a.team.coverage.share).toBe(1);
  });

  it('does not cut a range that starts after syncedFrom', () => {
    const a = computeRecordingAnalytics({ recordings: [rec({ recordingId: 'r' })], window, held: [], syncedFrom: at('2026-10-01T00:00:00Z') });
    expect(a.clipped).toBe(false);
    expect(a.window).toEqual(window);
  });

  it('says a range that ends before syncedFrom is not known, never no recordings', () => {
    const a = computeRecordingAnalytics({
      recordings: [rec({ recordingId: 'r', startedAt: at('2026-11-05T15:03:00Z') })],
      window: { start: at('2026-11-01T00:00:00Z'), end: at('2026-11-15T00:00:00Z') },
      held: [held('evt-1', ['gh-hm-1'], at('2026-11-05T15:00:00Z'))],
      syncedFrom,
    });
    expect(a.notSynced).toBe(true);
    expect(a.team.calls).toBe(0);
    expect(a.interviewers).toEqual([]);
    expect(a.team.coverage).toMatchObject({ share: null, unknownReason: 'not_synced' });
  });
});

describe('computeRecordingAnalytics: the last finished sync (syncedThrough)', () => {
  const syncedThrough = at('2026-12-03T00:00:00Z');

  it('counts recordings and held interviews only up to the last sync, so a later interview is not unrecorded', () => {
    const a = computeRecordingAnalytics({
      recordings: [rec({ recordingId: 'synced', matchedEventId: 'evt-1' })],
      window,
      held: [
        held('evt-1', ['gh-hm-1']),
        // Held after the last sync: its recording, if any, is not read yet.
        held('evt-after', ['gh-hm-1'], at('2026-12-05T15:00:00Z')),
      ],
      syncedFrom: at('2026-10-01T00:00:00Z'),
      syncedThrough,
    });
    expect(a.clippedEnd).toBe(true);
    expect(a.clipped).toBe(false);
    expect(a.notSynced).toBe(false);
    expect(a.window).toEqual({ start: window.start, end: syncedThrough });
    expect(a.team.coverage.heldEventIds).toEqual(['evt-1']);
    expect(a.team.coverage.share).toBe(1);
  });

  it('cuts both ends at once', () => {
    const a = computeRecordingAnalytics({ recordings: [], window, held: [], syncedFrom: at('2026-11-20T00:00:00Z'), syncedThrough });
    expect(a.window).toEqual({ start: at('2026-11-20T00:00:00Z'), end: syncedThrough });
    expect(a.clipped && a.clippedEnd).toBe(true);
  });

  it('does not cut a range that ends before the last sync', () => {
    const a = computeRecordingAnalytics({ recordings: [], window, held: [], syncedThrough: at('2026-12-10T00:00:00Z') });
    expect(a.clippedEnd).toBe(false);
    expect(a.window).toEqual(window);
  });

  it('says a range that starts after the last sync is not known, never no recordings', () => {
    const a = computeRecordingAnalytics({
      recordings: [],
      window: { start: at('2026-12-05T00:00:00Z'), end: at('2026-12-09T23:59:59Z') },
      held: [held('evt-after', ['gh-hm-1'], at('2026-12-05T15:00:00Z'))],
      syncedThrough,
    });
    expect(a.notSynced).toBe(true);
    expect(a.team.coverage).toMatchObject({ share: null, unknownReason: 'not_synced' });
    expect(a.interviewers).toEqual([]);
  });
});

describe('computeRecordingAnalytics: team coverage counts people with recordings', () => {
  it('leaves out held interviews sat only by people with no recordings, and names whose it counts', () => {
    const a = computeRecordingAnalytics({
      recordings: [rec({ recordingId: 'a', interviewerUserIds: ['gh-hm-1'], matchedEventId: 'evt-1' })],
      window,
      held: [
        held('evt-1', ['gh-hm-1']),
        held('evt-2', ['gh-hm-1']),
        held('evt-3', ['gh-hm-2']), // gh-hm-2: no recordings, so the account may not see their calls
        held('evt-4', ['gh-hm-2', 'gh-hm-1']), // a panel with someone who has recordings counts
      ],
    });
    expect(a.team.coveragePeople).toEqual(['gh-hm-1']);
    expect(a.team.coverage.heldEventIds).toEqual(['evt-1', 'evt-2', 'evt-4']);
    expect(a.team.coverage.recordedEventIds).toEqual(['evt-1']);
    expect(a.team.coverage.share).toBeCloseTo(1 / 3);
    expect(a.team.heldLeftOutEventIds).toEqual(['evt-3']);
  });

  it('does not count a person with no recording of their own, even when a colleague\'s recording matched their interview', () => {
    const a = computeRecordingAnalytics({
      recordings: [rec({ recordingId: 'a', interviewerUserIds: ['gh-hm-1'], matchedEventId: 'evt-2' })],
      window,
      held: [held('evt-2', ['gh-hm-2']), held('evt-3', ['gh-hm-2'])],
    });
    // gh-hm-1 has the recording but no held interview here; gh-hm-2 has held interviews but no recording of their own.
    expect(a.team.coveragePeople).toEqual([]);
    expect(a.team.coverage).toMatchObject({ share: null, unknownReason: 'no_recordings' });
    expect(a.team.heldLeftOutEventIds).toEqual(['evt-2', 'evt-3']);
    // Their own row still shows their share: the colleague's recording proves the account sees that panel.
    expect(a.interviewers.find(r => r.interviewerId === 'gh-hm-2')!.coverage.share).toBe(0.5);
  });
});

describe('recordingSyncFacts', () => {
  it('splits verified recordings by match and gives the matched share', () => {
    const f = recordingSyncFacts([
      rec({ recordingId: 'm' }),
      rec({ recordingId: 'n', ...unmatched }),
      rec({ recordingId: 'q', matchStatus: 'no_req', matchedEventId: null }),
      rec({ recordingId: 'mv', provider: 'metaview' }),
    ]);
    expect(f.all).toHaveLength(3);
    expect(f.matched).toHaveLength(1);
    expect(f.noBooking).toHaveLength(1);
    expect(f.noReq).toHaveLength(1);
    expect(f.matchedShare).toBeCloseTo(1 / 3);
  });

  it('has no matched share with no recordings', () => {
    expect(recordingSyncFacts([]).matchedShare).toBeNull();
  });
});

describe('recordingByEventId', () => {
  it('keeps the longest recording of an interview, verified and matched only', () => {
    const map = recordingByEventId([
      rec({ recordingId: 'short', durationSeconds: 20 }),
      rec({ recordingId: 'long', durationSeconds: 2400 }),
      rec({ recordingId: 'mv', provider: 'metaview', matchedEventId: 'evt-2' }),
      rec({ recordingId: 'u', ...unmatched }),
    ]);
    expect(map.get('evt-1')?.recordingId).toBe('long');
    expect(map.has('evt-2')).toBe(false);
    expect(map.size).toBe(1);
  });
});
