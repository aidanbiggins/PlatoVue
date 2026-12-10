/**
 * interviewRecordingAnalytics — what the Interviewers page's Recordings view
 * and Data Health count from interview recordings (BrightHire; migration 132).
 * Pure: recordings and the interviewer load report's held interviews in,
 * figures out, each beside the recordings (or interview ids) it counted.
 *
 * Rules:
 *   - Verified tools only (VERIFIED_RECORDING_PROVIDERS): another tool's
 *     rows are dropped here whatever the caller passed.
 *   - The window is the page's date range (the report's period): a
 *     recording counts when it started in it.
 *   - The sync has read every call from the connection's syncedFrom on (it
 *     reads the recent days first and older history over later syncs) up to
 *     its last finished sync (lastSyncedAt), so the window starts no earlier
 *     than the one and ends no later than the other, for the recordings and
 *     the held interviews alike (a held interview by its start, when its
 *     call would have started): an interview held after the last sync is
 *     not counted as unrecorded. A range wholly before syncedFrom or wholly
 *     after the last sync is not known (notSynced), never "no recordings".
 *   - A recording with no length is counted as a call and left out of the
 *     hours; how many lacked a length is said beside the hours.
 *   - Recorded vs booked minutes are medians over the same calls: matched,
 *     with a known recording length and a booked end.
 *   - "Recording started after booked start" is signed: a notetaker can join
 *     a minute early (negative), and no capture is dropped as too short.
 *   - Coverage is counted from held interviews, never from recordings: of
 *     the held interviews in the window, how many a recording matched. Two
 *     recordings of one interview count it once.
 *   - Unknown is not zero: a person with no recordings in the window, or no
 *     held interviews on the page, has no coverage (null, with the reason).
 *   - Team coverage counts the held interviews of the people with at least
 *     one recording of their own in the window (in your filters): an
 *     interview sat only by people with none is left out, since the
 *     connected account may not see their calls, not counted as unrecorded.
 *   - A call with several interviewers counts for each of them; team totals
 *     count it once.
 *
 * Nothing here reads or returns a candidate's name.
 */
import { median } from './metricsFilterRules';
import { VERIFIED_RECORDING_PROVIDERS, type InterviewRecording } from '../types/interviewRecordings';

/** A held interview the page counts (the interviewer load ledger's completed row): its event id, panel and start. */
export interface HeldInterviewRef {
  eventId: string;
  interviewerIds: readonly string[];
  startedAt: Date;
}

export interface RecordingWindow {
  start: Date;
  end: Date;
}

/** Why a coverage share is not known. */
export type CoverageUnknownReason = 'no_recordings' | 'no_held' | 'not_synced';

export const COVERAGE_UNKNOWN_LABEL: Record<CoverageUnknownReason, string> = {
  no_recordings: 'No recordings of their calls in the date range that the connected account can see',
  no_held: 'No held interviews counted on this page in the date range (recruiter screens are not counted here)',
  not_synced: 'Recordings are not synced for this date range yet',
};

export interface RecordingCoverage {
  /** Held interviews in the window (event ids). */
  heldEventIds: string[];
  /** Of those, the ones a recording matched. */
  recordedEventIds: string[];
  /** recorded ÷ held; null when unknown (see reason). */
  share: number | null;
  unknownReason: CoverageUnknownReason | null;
}

export interface RecordingFigures {
  /** Every recording counted, oldest first. */
  recordings: InterviewRecording[];
  calls: number;
  /** Sum of the known lengths, in seconds; null when no recording has a length. */
  recordedSeconds: number | null;
  /** Recordings with no length: counted as calls, left out of the hours. */
  lengthUnknown: InterviewRecording[];
  /** Matched calls with a recording length and a booked slot: the recorded vs booked medians' calls. */
  compared: InterviewRecording[];
  medianRecordedMinutes: number | null;
  medianBookedMinutes: number | null;
  /** Matched calls with a booked start: the started-after median's calls. */
  timed: InterviewRecording[];
  /** Median minutes the recording started after the booked start (negative = before). */
  medianStartedAfterMinutes: number | null;
}

export interface InterviewerRecordingRow extends RecordingFigures {
  interviewerId: string;
  coverage: RecordingCoverage;
}

export interface StageRecordingRow extends RecordingFigures {
  /** The tool's stage name; null when it gave none. */
  stage: string | null;
}

export interface RecordingAnalytics {
  /** The window counted: the date range, starting no earlier than syncedFrom and ending no later than syncedThrough. */
  window: RecordingWindow;
  /** The date range asked for. */
  requestedWindow: RecordingWindow;
  /** The sync has read every call from here on; null when not known (no clipping). */
  syncedFrom: Date | null;
  /** The sync has read every call up to here (the last finished sync); null when not known (no clipping). */
  syncedThrough: Date | null;
  /** The date range starts before syncedFrom, so the window was cut to start there. */
  clipped: boolean;
  /** The date range ends after syncedThrough, so the window was cut to end there. */
  clippedEnd: boolean;
  /** The date range ends before syncedFrom or starts after syncedThrough: nothing in it is known. */
  notSynced: boolean;
  team: RecordingFigures & {
    coverage: RecordingCoverage;
    /** The people whose held interviews team coverage counts: a recording of their own in the window, and held interviews. */
    coveragePeople: string[];
    /** Held interviews in the window left out of team coverage: sat only by people with no coverage known. */
    heldLeftOutEventIds: string[];
  };
  /** Everyone with a recording in the window or a held interview in it, most calls first. */
  interviewers: InterviewerRecordingRow[];
  /** By the tool's stage name, most calls first. */
  byStage: StageRecordingRow[];
  /** Recordings in the window left out by the master filters (a role outside them, or no PlatoVue role while a filter is on). */
  outOfScope: InterviewRecording[];
  /** Recordings in the window with no PlatoVue interviewer: in the team totals, on no person's row. */
  noInterviewer: InterviewRecording[];
}

export interface RecordingAnalyticsInput {
  recordings: readonly InterviewRecording[];
  window: RecordingWindow;
  /** The held interviews the page counts in the window. */
  held: readonly HeldInterviewRef[];
  /** The roles the master filters allow; null when no filter narrows the roles. */
  inScopeReqIds?: ReadonlySet<string> | null;
  /** The connection's syncedFrom; null or absent: no clipping. */
  syncedFrom?: Date | null;
  /** The connection's lastSyncedAt; null or absent: no clipping. */
  syncedThrough?: Date | null;
}

const MINUTE_MS = 60_000;

/** A matched call's booked slot length in minutes; null without a booked start and end. */
export function bookedMinutesOf(recording: InterviewRecording): number | null {
  if (recording.matchStatus !== 'matched' || !recording.bookedStartedAt || !recording.bookedEndedAt) return null;
  return (recording.bookedEndedAt.getTime() - recording.bookedStartedAt.getTime()) / MINUTE_MS;
}

/** Minutes the recording started after the matched booking's start (negative = before); null when unmatched. */
export function startedAfterMinutesOf(recording: InterviewRecording): number | null {
  if (recording.matchStatus !== 'matched' || !recording.bookedStartedAt) return null;
  return (recording.startedAt.getTime() - recording.bookedStartedAt.getTime()) / MINUTE_MS;
}

/** The figures for one set of recordings. */
export function recordingFigures(recordings: readonly InterviewRecording[]): RecordingFigures {
  const sorted = [...recordings].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  const lengthUnknown = sorted.filter(r => r.durationSeconds === null);
  const known = sorted.filter(r => r.durationSeconds !== null);
  const compared = sorted.filter(r => r.durationSeconds !== null && bookedMinutesOf(r) !== null);
  const timed = sorted.filter(r => startedAfterMinutesOf(r) !== null);
  return {
    recordings: sorted,
    calls: sorted.length,
    recordedSeconds: known.length ? known.reduce((sum, r) => sum + (r.durationSeconds as number), 0) : null,
    lengthUnknown,
    compared,
    medianRecordedMinutes: median(compared.map(r => (r.durationSeconds as number) / 60)),
    medianBookedMinutes: median(compared.map(r => bookedMinutesOf(r) as number)),
    timed,
    medianStartedAfterMinutes: median(timed.map(r => startedAfterMinutesOf(r) as number)),
  };
}

function coverageOf(held: readonly HeldInterviewRef[], matchedEventIds: ReadonlySet<string>, hasRecordings: boolean): RecordingCoverage {
  const heldEventIds = [...new Set(held.map(h => h.eventId))];
  const recordedEventIds = heldEventIds.filter(id => matchedEventIds.has(id));
  // A held interview a colleague's recording matched still shows this person's coverage is known.
  if (!hasRecordings && recordedEventIds.length === 0) return { heldEventIds, recordedEventIds, share: null, unknownReason: 'no_recordings' };
  if (heldEventIds.length === 0) return { heldEventIds, recordedEventIds, share: null, unknownReason: 'no_held' };
  return { heldEventIds, recordedEventIds, share: recordedEventIds.length / heldEventIds.length, unknownReason: null };
}

const byCalls = <T extends RecordingFigures>(key: (row: T) => string) => (a: T, b: T) => b.calls - a.calls || key(a).localeCompare(key(b));

export function computeRecordingAnalytics(input: RecordingAnalyticsInput): RecordingAnalytics {
  const requestedWindow = input.window;
  const validDate = (d: Date | null | undefined) => (d && !Number.isNaN(d.getTime()) ? d : null);
  const syncedFrom = validDate(input.syncedFrom);
  const syncedThrough = validDate(input.syncedThrough);
  const clipped = !!syncedFrom && syncedFrom.getTime() > requestedWindow.start.getTime();
  const clippedEnd = !!syncedThrough && syncedThrough.getTime() < requestedWindow.end.getTime();
  const notSynced = (!!syncedFrom && requestedWindow.end.getTime() < syncedFrom.getTime())
    || (!!syncedThrough && requestedWindow.start.getTime() > syncedThrough.getTime());
  const window: RecordingWindow = notSynced ? requestedWindow : {
    start: clipped ? syncedFrom as Date : requestedWindow.start,
    end: clippedEnd ? syncedThrough as Date : requestedWindow.end,
  };
  const scope = input.inScopeReqIds ?? null;
  const within = (d: Date) => !notSynced && d.getTime() >= window.start.getTime() && d.getTime() <= window.end.getTime();
  const inWindow = input.recordings.filter(r => VERIFIED_RECORDING_PROVIDERS.has(r.provider) && within(r.startedAt));
  // Held interviews outside the sync's reach, before it or after the last sync, are not known either way.
  const held = clipped || clippedEnd || notSynced ? input.held.filter(h => within(h.startedAt)) : input.held;
  const counted: InterviewRecording[] = [];
  const outOfScope: InterviewRecording[] = [];
  for (const r of inWindow) {
    if (scope && !(r.reqId && scope.has(r.reqId))) outOfScope.push(r);
    else counted.push(r);
  }

  // Every matched recording counts toward coverage of the interview it
  // matched, whoever recorded it and whatever the filters: the held
  // interviews themselves already carry the filters and the window.
  const matchedEventIds = new Set(input.recordings
    .filter(r => VERIFIED_RECORDING_PROVIDERS.has(r.provider) && r.matchStatus === 'matched' && r.matchedEventId)
    .map(r => r.matchedEventId as string));

  const byPerson = new Map<string, InterviewRecording[]>();
  const noInterviewer: InterviewRecording[] = [];
  for (const r of counted) {
    const ids = [...new Set(r.interviewerUserIds)];
    if (ids.length === 0) noInterviewer.push(r);
    for (const id of ids) (byPerson.get(id) ?? byPerson.set(id, []).get(id)!).push(r);
  }
  const heldByPerson = new Map<string, HeldInterviewRef[]>();
  for (const h of held) {
    for (const id of new Set(h.interviewerIds)) (heldByPerson.get(id) ?? heldByPerson.set(id, []).get(id)!).push(h);
  }

  const people = new Set([...byPerson.keys(), ...heldByPerson.keys()]);
  const interviewers: InterviewerRecordingRow[] = [...people].map(id => {
    const own = byPerson.get(id) ?? [];
    return {
      interviewerId: id,
      ...recordingFigures(own),
      coverage: coverageOf(heldByPerson.get(id) ?? [], matchedEventIds, own.length > 0),
    };
  }).sort(byCalls(row => row.interviewerId));

  const byStageMap = new Map<string, InterviewRecording[]>();
  for (const r of counted) {
    const key = r.stageLabel?.trim() || '';
    (byStageMap.get(key) ?? byStageMap.set(key, []).get(key)!).push(r);
  }
  const byStage: StageRecordingRow[] = [...byStageMap].map(([key, rows]) => ({ stage: key || null, ...recordingFigures(rows) }))
    .sort(byCalls(row => row.stage ?? ''));

  // Team coverage: the held interviews of people with a recording of their own in the window.
  const coveragePeople = interviewers.filter(r => r.calls > 0 && r.coverage.heldEventIds.length > 0).map(r => r.interviewerId).sort();
  const known = new Set(coveragePeople);
  const teamHeld = held.filter(h => h.interviewerIds.some(id => known.has(id)));
  const teamHeldIds = new Set(teamHeld.map(h => h.eventId));
  const heldLeftOutEventIds = [...new Set(held.map(h => h.eventId))].filter(id => !teamHeldIds.has(id));
  const teamCoverage: RecordingCoverage = notSynced
    ? { heldEventIds: [], recordedEventIds: [], share: null, unknownReason: 'not_synced' }
    : teamHeld.length > 0
      ? coverageOf(teamHeld, matchedEventIds, true)
      : { heldEventIds: [], recordedEventIds: [], share: null, unknownReason: held.length === 0 && counted.length > 0 ? 'no_held' : 'no_recordings' };

  return {
    window,
    requestedWindow,
    syncedFrom,
    syncedThrough,
    clipped,
    clippedEnd,
    notSynced,
    team: { ...recordingFigures(counted), coverage: teamCoverage, coveragePeople, heldLeftOutEventIds },
    interviewers,
    byStage,
    outOfScope,
    noInterviewer,
  };
}

/**
 * Data Health's facts: every verified recording synced (no window, no
 * filters), split by how it matched a Greenhouse interview.
 */
export interface RecordingSyncFacts {
  all: InterviewRecording[];
  matched: InterviewRecording[];
  noBooking: InterviewRecording[];
  ambiguous: InterviewRecording[];
  noReq: InterviewRecording[];
  /** matched ÷ all; null with no recordings. */
  matchedShare: number | null;
}

export function recordingSyncFacts(recordings: readonly InterviewRecording[]): RecordingSyncFacts {
  const all = recordings.filter(r => VERIFIED_RECORDING_PROVIDERS.has(r.provider));
  const of = (status: InterviewRecording['matchStatus']) => all.filter(r => r.matchStatus === status);
  const matched = of('matched');
  return {
    all,
    matched,
    noBooking: of('no_booking'),
    ambiguous: of('ambiguous'),
    noReq: of('no_req'),
    matchedShare: all.length ? matched.length / all.length : null,
  };
}

/** The recording each Greenhouse interview matched (the longest, when two recordings matched one). */
export function recordingByEventId(recordings: readonly InterviewRecording[]): Map<string, InterviewRecording> {
  const out = new Map<string, InterviewRecording>();
  for (const r of recordings) {
    if (!VERIFIED_RECORDING_PROVIDERS.has(r.provider) || r.matchStatus !== 'matched' || !r.matchedEventId) continue;
    const prior = out.get(r.matchedEventId);
    if (!prior || (r.durationSeconds ?? -1) > (prior.durationSeconds ?? -1)) out.set(r.matchedEventId, r);
  }
  return out;
}
