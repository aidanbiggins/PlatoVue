/**
 * The interview-recordings client: the function's status answer mapped to
 * the app's shape (unknown values read as null, never guessed), every stored
 * row read once by key (started_at, recording_id) with no OFFSET, a missing
 * table (migration 132 not applied) answered with null, any other failure
 * thrown, and the evidence rows built from ids only (no candidate name).
 */
import {
  RECORDINGS_PAGE_ROWS,
  loadInterviewRecordings,
  recordingEvidenceRows,
  recordingsErrorText,
  recordingsSyncNotes,
  toConnection,
  toRecording,
  type RecordingDbRow,
} from '../interviewRecordingsService';

type Row = Record<string, unknown>;
interface Call { method: string; args: unknown[] }

const mockTables: Record<string, Row[]> = {};
const mockCalls: Call[] = [];
let mockError: { code?: string; message: string } | null = null;

function mockFrom(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  const orders: string[] = [];
  let limit = Infinity;
  const record = (method: string, args: unknown[]) => mockCalls.push({ method, args });
  const builder = {
    select: (...args: unknown[]) => { record('select', args); return builder; },
    eq: (field: string, value: unknown) => { record('eq', [field, value]); filters.push(row => row[field] === value); return builder; },
    gt: (field: string, value: string) => { record('gt', [field, value]); filters.push(row => String(row[field]) > value); return builder; },
    order: (field: string) => { record('order', [field]); orders.push(field); return builder; },
    limit: (n: number) => { record('limit', [n]); limit = n; return builder; },
    range: (...args: unknown[]) => { record('range', args); return builder; },
    then: (resolve: (value: { data: Row[] | null; error: unknown }) => unknown) => {
      if (mockError) return Promise.resolve({ data: null, error: mockError }).then(resolve);
      const rows = (mockTables[table] ?? []).filter(row => filters.every(f => f(row)));
      rows.sort((a, b) => {
        for (const field of orders) {
          const cmp = String(a[field]).localeCompare(String(b[field]));
          if (cmp) return cmp;
        }
        return 0;
      });
      return Promise.resolve({ data: rows.slice(0, limit), error: null }).then(resolve);
    },
  };
  return builder;
}

jest.mock('../../../lib/supabase', () => ({ supabase: { from: (table: string) => mockFrom(table) } }));

const ORG = 'org-1';

const dbRow = (o: Partial<RecordingDbRow> & Row = {}): Row => ({
  organization_id: ORG,
  provider: 'brighthire',
  recording_id: 'call-1',
  started_at: '2026-11-03T15:00:00+00:00',
  duration_seconds: 2520,
  stage_label: 'Recruiter Phone Screen',
  req_number: 'JR900003',
  req_id: 'gh-job-1',
  call_type: 'TEAMS_NOTETAKER',
  interviewer_user_ids: ['gh-hm-1'],
  interviewer_count: 2,
  match_status: 'matched',
  matched_event_id: 'gh-evt-1-int-2',
  matched_candidate_id: 'gh-app-77',
  booked_started_at: '2026-11-03T15:00:00+00:00',
  booked_ended_at: '2026-11-03T15:45:00+00:00',
  recording_url: 'https://app.brighthire.ai/interviews/call-1',
  synced_at: '2026-11-04T00:00:00+00:00',
  ...o,
});

beforeEach(() => {
  for (const key of Object.keys(mockTables)) delete mockTables[key];
  mockCalls.length = 0;
  mockError = null;
});

describe('toConnection', () => {
  it('maps the snake_case status answer and reads unknown values as null', () => {
    expect(toConnection({
      connected: true, provider: 'brighthire', status: 'connected', status_detail: null, account_label: 'ta-admin@example.test',
      account_is_admin: true, connected_at: '2026-12-01T10:00:00Z', connected_by_email: 'admin@example.test',
      last_sync_started_at: null, last_synced_at: '2026-12-01T10:05:00Z', last_sync_error: null, synced_from: '2026-06-01T00:00:00Z',
    })).toEqual({
      connected: true, provider: 'brighthire', status: 'connected', statusDetail: null, accountLabel: 'ta-admin@example.test',
      accountIsAdmin: true, connectedAt: '2026-12-01T10:00:00Z', connectedByEmail: 'admin@example.test',
      lastSyncStartedAt: null, lastSyncedAt: '2026-12-01T10:05:00Z', lastSyncError: null, syncedFrom: '2026-06-01T00:00:00Z',
      revocationAvailable: null, previousGrantUnrevoked: false,
    });
    const odd = toConnection({ connected: 'yes', provider: 'gong', status: 'weird', account_is_admin: 'true' });
    expect(odd).toMatchObject({ connected: false, provider: null, status: null, accountIsAdmin: null, accountLabel: null });
    expect(toConnection({ connected: false })).toMatchObject({ connected: false, provider: null, lastSyncedAt: null });
  });

  it('reads whether the tool can be asked to revoke access, and nothing else as a yes or no', () => {
    expect(toConnection({ connected: true, revocation_available: false }).revocationAvailable).toBe(false);
    expect(toConnection({ connected: true, revocation_available: true }).revocationAvailable).toBe(true);
    expect(toConnection({ connected: true, revocation_available: 'no' }).revocationAvailable).toBeNull();
  });

  it('reads whether the earlier sign-in could not be revoked, only a true as a yes', () => {
    expect(toConnection({ connected: true, previous_grant_unrevoked: true }).previousGrantUnrevoked).toBe(true);
    expect(toConnection({ connected: true, previous_grant_unrevoked: false }).previousGrantUnrevoked).toBe(false);
    expect(toConnection({ connected: true, previous_grant_unrevoked: 'true' }).previousGrantUnrevoked).toBe(false);
    expect(toConnection({ connected: true }).previousGrantUnrevoked).toBe(false);
  });
});

describe('recordingsSyncNotes', () => {
  it('keeps a finished sync\'s sentences and drops a bare category token', () => {
    expect(recordingsSyncNotes('2 roles could not be matched to a requisition.')).toBe('2 roles could not be matched to a requisition.');
    expect(recordingsSyncNotes('revocation_unavailable')).toBeNull();
    expect(recordingsSyncNotes('  ')).toBeNull();
    expect(recordingsSyncNotes(null)).toBeNull();
  });
});

describe('recordingsErrorText', () => {
  it('says each failure category in plain words, never the raw token', () => {
    const cases: Array<[string, RegExp]> = [
      ['tool_error', /BrightHire returned an error/],
      ['unreadable_reply', /could not read/],
      ['http_503', /did not answer the sync \(HTTP 503\)/],
      ['rate_limited', /slow down/],
      ['timeout', /ran out of time/],
      ['connection_changed', /connection changed/],
      ['lookup_failed', /look up roles in BrightHire/],
    ];
    for (const [category, words] of cases) {
      const text = recordingsErrorText(category, 'BrightHire');
      expect(text).toMatch(words);
      expect(text).not.toContain(category);
    }
  });

  it('gives a category it does not know, or any other text, the generic line: a failure\'s text could echo the tool', () => {
    const generic = 'The last sync did not finish. The next sync tries again.';
    expect(recordingsErrorText('brand_new_category', 'BrightHire')).toBe(generic);
    expect(recordingsErrorText(null, 'BrightHire')).toBe(generic);
    expect(recordingsErrorText('recording tool error: Candidate Jane applied', 'BrightHire')).toBe(generic);
  });

  it('keeps the function\'s own sentences only when asked (the notes of a connection not in error)', () => {
    const note = '2 call(s) came back in a shape PlatoVue could not read.';
    expect(recordingsErrorText(note, 'BrightHire', { keepSentences: true })).toBe(note);
    expect(recordingsErrorText('tool_error', 'BrightHire', { keepSentences: true })).toMatch(/BrightHire returned an error/);
  });
});

describe('toRecording', () => {
  it('keeps a null length null (never 0) and turns times into dates', () => {
    const rec = toRecording(dbRow({ duration_seconds: null, booked_started_at: null, booked_ended_at: null, match_status: 'no_booking', matched_candidate_id: null }) as unknown as RecordingDbRow)!;
    expect(rec.durationSeconds).toBeNull();
    expect(rec.bookedStartedAt).toBeNull();
    expect(rec.startedAt.toISOString()).toBe('2026-11-03T15:00:00.000Z');
    expect(rec.matchStatus).toBe('no_booking');
    expect(rec.interviewerCount).toBe(2);
  });

  it('keeps only an https recording link', () => {
    expect(toRecording(dbRow({ recording_url: ['javascript', 'alert(1)'].join(':') }) as unknown as RecordingDbRow)!.recordingUrl).toBeNull();
    expect(toRecording(dbRow({ recording_url: 'http://app.brighthire.ai/x' }) as unknown as RecordingDbRow)!.recordingUrl).toBeNull();
    expect(toRecording(dbRow() as unknown as RecordingDbRow)!.recordingUrl).toBe('https://app.brighthire.ai/interviews/call-1');
  });

  it('drops a row from a tool or match status the app does not know', () => {
    expect(toRecording(dbRow({ provider: 'gong' }) as unknown as RecordingDbRow)).toBeNull();
    expect(toRecording(dbRow({ match_status: 'maybe' }) as unknown as RecordingDbRow)).toBeNull();
  });
});

describe('loadInterviewRecordings', () => {
  it('reads every row once by key, ties on the same start included, with no OFFSET', async () => {
    const rows: Row[] = [];
    // 2,500 calls; every 10 share a start, so page edges fall inside a tie.
    for (let i = 0; i < 2500; i++) {
      const minute = Math.floor(i / 10);
      rows.push(dbRow({
        recording_id: `call-${String(i).padStart(5, '0')}`,
        started_at: new Date(Date.UTC(2026, 6, 1, 0, minute)).toISOString(),
      }));
    }
    // A full page of ties at one start, straddling a page edge.
    for (let i = 0; i < RECORDINGS_PAGE_ROWS + 5; i++) {
      rows.push(dbRow({ recording_id: `tie-${String(i).padStart(5, '0')}`, started_at: '2026-08-01T00:00:00.000Z' }));
    }
    rows.push(dbRow({ organization_id: 'org-2', recording_id: 'other-org' }));
    mockTables.interview_recordings = rows;

    const read = (await loadInterviewRecordings(ORG))!;
    const ids = read.map(r => r.recordingId);
    expect(ids).toHaveLength(2500 + RECORDINGS_PAGE_ROWS + 5);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain('other-org');
    expect(mockCalls.some(c => c.method === 'range')).toBe(false);
    expect(mockCalls.filter(c => c.method === 'limit').every(c => c.args[0] === RECORDINGS_PAGE_ROWS)).toBe(true);
  });

  it('answers null when the table is missing (PGRST205 or 42P01)', async () => {
    mockError = { code: 'PGRST205', message: "Could not find the table 'public.interview_recordings'" };
    await expect(loadInterviewRecordings(ORG)).resolves.toBeNull();
    mockError = { code: '42P01', message: 'relation does not exist' };
    await expect(loadInterviewRecordings(ORG)).resolves.toBeNull();
  });

  it('throws any other failure rather than answering an empty list', async () => {
    mockError = { code: '57014', message: 'canceling statement due to statement timeout' };
    await expect(loadInterviewRecordings(ORG)).rejects.toThrow('statement timeout');
  });
});

describe('recordingEvidenceRows', () => {
  it('names PlatoVue interviewers, counts the rest, and carries a matched application by id only', () => {
    const matched = toRecording(dbRow() as unknown as RecordingDbRow)!;
    const unmatched = toRecording(dbRow({ recording_id: 'call-2', match_status: 'no_req', req_id: null, matched_candidate_id: 'gh-app-1', interviewer_user_ids: [], interviewer_count: 1, recording_url: null }) as unknown as RecordingDbRow)!;
    const [a, b] = recordingEvidenceRows([matched, unmatched], {
      users: [{ user_id: 'gh-hm-1', name: 'Pat Interviewer' }],
      requisitions: [{ req_id: 'gh-job-1', req_title: 'Account Executive' }],
    });
    expect(a).toMatchObject({
      id: 'brighthire:call-1', interviewers: ['Pat Interviewer'], unknownInterviewers: 1, match: 'Matched',
      candidateId: 'gh-app-77', reqTitle: 'Account Executive', url: 'https://app.brighthire.ai/interviews/call-1', tool: 'BrightHire', durationSeconds: 2520,
    });
    // An unmatched call never carries an application, even if the row had one.
    expect(b).toMatchObject({ candidateId: null, reqTitle: null, match: 'No requisition', interviewers: [], unknownInterviewers: 1, url: null });
    expect(JSON.stringify([a, b])).not.toMatch(/candidate_name|candidateName/);
  });
});
