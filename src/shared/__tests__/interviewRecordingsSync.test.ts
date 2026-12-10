/**
 * @jest-environment node
 *
 * The interview-recordings connector's pure parts: the tool allow-list,
 * what PlatoVue asks BrightHire and Metaview for (never a candidate's name),
 * how replies become recorded calls, OAuth discovery with its fallback, the
 * windows a sync reads, the throttle, and that a window not read whole is
 * never written.
 */
import { webcrypto } from 'crypto';
import {
  BRIGHTHIRE_FIELDS,
  ConnectionChanged,
  HISTORY_DAYS,
  LOOKUP_LIMIT,
  MAX_LABEL_CHARS,
  METAVIEW_FORBIDDEN_FIELDS,
  McpRateLimited,
  PROVIDERS,
  ROUTINE_DAYS,
  ReauthRequired,
  SyncTimeUp,
  ToolNotAllowed,
  ToolReplyError,
  WINDOW_DAYS,
  errorCategory,
  searchTotal,
  syncFailure,
  parseMcpResponse,
  readMetaviewConversation,
  reqIdByNumberOf,
  syncEndFields,
  syncNotes,
  accountLabelFromTokens,
  authMetadataUrls,
  authorizeUrl,
  brightHireReader,
  brightHireSearchArgs,
  buildMatchContext,
  discoverAuth,
  discoverMetaviewFields,
  endpointTrusted,
  guardMcp,
  lookupBrightHirePosition,
  metaviewReader,
  metaviewSearchArgs,
  namesOf,
  planSync,
  readBrightHireCall,
  readMetaviewAccount,
  resolveBrightHirePosition,
  runRecordingSync,
  throttleMcp,
  toolPayload,
  toolRateLimit,
  windowsNewestFirst,
  type Clock,
  type FetchLike,
  type McpCaller,
  type RecordingReader,
  type SyncWindow,
} from '../interviewRecordingsSync';
import { bookingOf, matchRecording, type RecordingRow } from '../interviewRecordingMatch';

(globalThis as { crypto?: unknown }).crypto ??= webcrypto;

const DAY = 86400000;
const CANDIDATE_NAMES = ['Avery Candidate', 'Jordan Applicant', 'Riley Prospect'];
const text = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

// ---- A fake BrightHire ---------------------------------------------------------

interface FakeCall { call_id: string; at: string; position_id: string; position_title: string; duration?: number | null; interviewers?: string[] | string; status?: string }

/**
 * Answers `search` and `lookup` like BrightHire, over a list of calls, and
 * throws on any other tool name. It returns candidate names whether asked or
 * not, so the tests prove PlatoVue drops them.
 */
function fakeBrightHire(calls: FakeCall[], positions: Array<{ id: string; title: string; requisition_id: string | null }>, opts: { fullPagesOver?: number } = {}) {
  const requests: Array<{ name: string; args: Record<string, unknown> }> = [];
  const mcp: McpCaller = {
    async call(name, args) {
      requests.push({ name, args });
      if (name === 'search') {
        const from = Date.parse(String(args.min_date));
        const to = Date.parse(String(args.max_date));
        const limit = Number(args.limit);
        const page = Number(args.page);
        if (opts.fullPagesOver !== undefined && to - from > opts.fullPagesOver) {
          // A crowded range: every page comes back full.
          return text({ results: Array.from({ length: limit }, (_, i) => ({ call_id: `crowd-${page}-${i}`, call_timestamp_seconds: from / 1000, candidate_name: CANDIDATE_NAMES[0] })) });
        }
        const hits = calls.filter(c => Date.parse(c.at) >= from && Date.parse(c.at) < to)
          .sort((a, b) => a.at.localeCompare(b.at))
          .slice(page * limit, (page + 1) * limit);
        return text({
          results: hits.map((c, i) => ({
            call_id: c.call_id,
            position_id: c.position_id,
            position_title: c.position_title,
            call_timestamp_seconds: Date.parse(c.at) / 1000,
            call_duration_seconds: c.duration === undefined ? 1800 : c.duration,
            stage: 'Recruiter Phone Screen',
            type: 'TEAMS_NOTETAKER',
            interviewer_names: c.interviewers ?? ['Dana Reyes'],
            status: c.status ?? 'COMPLETED',
            // Sent anyway: PlatoVue must never keep it.
            candidate_name: CANDIDATE_NAMES[i % CANDIDATE_NAMES.length],
            candidate_id: `bh-cand-${i}`,
          })),
        });
      }
      if (name === 'lookup') {
        const query = String(args.query).toLowerCase();
        return text({
          positions: positions.filter(p => p.title.toLowerCase().includes(query)).map(p => ({ ...p, department: 'Eng', recent_interview_count: 3 })),
          candidates: CANDIDATE_NAMES.map((n, i) => ({ id: `bh-cand-${i}`, name: n, recent_interview_count: 1 })),
        });
      }
      throw new Error(`fake BrightHire: unexpected tool ${name}`);
    },
  };
  return { mcp: guardMcp(PROVIDERS.brighthire, mcp), requests };
}

const window14 = (to: string): SyncWindow => ({ from: new Date(Date.parse(to) - 14 * DAY), to: new Date(to) });

describe('tool allow-list', () => {
  it('refuses any tool off the provider\'s list before the inner caller is touched', async () => {
    const inner = { call: jest.fn(async () => ({})) };
    const bh = guardMcp(PROVIDERS.brighthire, inner);
    await expect(bh.call('get_transcripts', { call_id: 'x' })).rejects.toBeInstanceOf(ToolNotAllowed);
    await expect(bh.call('get_scorecards', {})).rejects.toBeInstanceOf(ToolNotAllowed);
    await expect(bh.call('get_call_ai_notes', {})).rejects.toBeInstanceOf(ToolNotAllowed);
    const mv = guardMcp(PROVIDERS.metaview, inner);
    await expect(mv.call('search', { rationale: 'x' })).rejects.toBeInstanceOf(ToolNotAllowed);
    await expect(mv.call('get_conversation_transcript', { rationale: 'x' })).rejects.toBeInstanceOf(ToolNotAllowed);
    expect(inner.call).not.toHaveBeenCalled();
  });

  it('lets the allowed tools through, and Metaview only with a rationale', async () => {
    const inner = { call: jest.fn(async () => ({})) };
    await guardMcp(PROVIDERS.brighthire, inner).call('search', { fields: ['call_id'] });
    await guardMcp(PROVIDERS.brighthire, inner).call('lookup', { query: 'x' });
    await expect(guardMcp(PROVIDERS.metaview, inner).call('list_fields', {})).rejects.toBeInstanceOf(ToolNotAllowed);
    await expect(guardMcp(PROVIDERS.metaview, inner).call('list_fields', { rationale: '  ' })).rejects.toBeInstanceOf(ToolNotAllowed);
    await guardMcp(PROVIDERS.metaview, inner).call('list_fields', { rationale: 'why' });
    expect(inner.call).toHaveBeenCalledTimes(3);
    expect(PROVIDERS.brighthire.allowedTools).toEqual(['search', 'lookup']);
    expect(PROVIDERS.metaview.allowedTools).toEqual(['get_user_context', 'list_fields', 'search_conversations']);
  });

  it('refuses a BrightHire search for a field off the list, or with no field list, before the inner caller is touched (Security #8)', async () => {
    const inner = { call: jest.fn(async () => ({})) };
    const bh = guardMcp(PROVIDERS.brighthire, inner);
    await expect(bh.call('search', { fields: [...BRIGHTHIRE_FIELDS, 'candidate_name'] })).rejects.toBeInstanceOf(ToolNotAllowed);
    await expect(bh.call('search', { fields: ['call_id', 'transcript'] })).rejects.toBeInstanceOf(ToolNotAllowed);
    // No list: the tool would answer its defaults, candidate name among them.
    await expect(bh.call('search', { query: 'x' })).rejects.toBeInstanceOf(ToolNotAllowed);
    await expect(bh.call('search', { fields: 'call_id' })).rejects.toBeInstanceOf(ToolNotAllowed);
    expect(inner.call).not.toHaveBeenCalled();
    await bh.call('search', { fields: [...BRIGHTHIRE_FIELDS] });
    expect(inner.call).toHaveBeenCalledTimes(1);
  });

  it('refuses a Metaview request for a candidate, transcript, summary or AI field (Security #8)', async () => {
    const inner = { call: jest.fn(async () => ({})) };
    const mv = guardMcp(PROVIDERS.metaview, inner);
    for (const field of [...METAVIEW_FORBIDDEN_FIELDS, 'AI:interview_summary', 'ai:anything']) {
      await expect(mv.call('search_conversations', { rationale: 'why', fields: ['default:start_time', field] })).rejects.toBeInstanceOf(ToolNotAllowed);
    }
    await expect(mv.call('search_conversations', { rationale: 'why', fields: 'default:start_time' })).rejects.toBeInstanceOf(ToolNotAllowed);
    expect(inner.call).not.toHaveBeenCalled();
    await mv.call('search_conversations', { rationale: 'why', fields: ['default:start_time', 'default:interviewer', 'OSPT:aaa'] });
    expect(inner.call).toHaveBeenCalledTimes(1);
  });

  it('refuses a Metaview search with no field list, an empty one, or a field off the list (review N4)', async () => {
    const inner = { call: jest.fn(async () => ({})) };
    const mv = guardMcp(PROVIDERS.metaview, inner);
    // No list: the tool would answer its default fields, which can carry candidate data.
    await expect(mv.call('search_conversations', { rationale: 'why' })).rejects.toBeInstanceOf(ToolNotAllowed);
    await expect(mv.call('search_conversations', { rationale: 'why', fields: [] })).rejects.toBeInstanceOf(ToolNotAllowed);
    for (const field of ['default:notes', 'default:candidate_email', 'custom:x', 'ospt:aaa', 42]) {
      await expect(mv.call('search_conversations', { rationale: 'why', fields: ['default:start_time', field] })).rejects.toBeInstanceOf(ToolNotAllowed);
    }
    expect(inner.call).not.toHaveBeenCalled();
    // What the reader sends passes.
    const args = metaviewSearchArgs({ from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-11-15T00:00:00Z') }, { stage: 'OSPT:aaa', reqNumber: 'OSPT:ccc', jobTitle: 'OSPT:bbb' }, 0);
    await mv.call('search_conversations', args);
    expect(inner.call).toHaveBeenCalledTimes(1);
  });
});

describe('BrightHire', () => {
  const positions = [
    // Same title, another role: listed first, never taken.
    { id: 'pos-other', title: 'Software Engineer', requisition_id: 'JR200000' },
    { id: 'pos-1', title: 'Software Engineer', requisition_id: 'JR900003' },
    { id: 'pos-2', title: 'Test Role', requisition_id: null },
  ];

  it('asks only for call facts, never candidate_name, with every transcript status and full UTC instants', () => {
    const args = brightHireSearchArgs({ from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-11-15T00:00:00Z') }, 3);
    expect(args).toEqual({
      fields: [...BRIGHTHIRE_FIELDS], allowed_transcript_status: [], my: false,
      min_date: '2026-11-01T00:00:00.000Z', max_date: '2026-11-15T00:00:00.000Z', limit: 100, page: 3,
    });
    expect(args.fields).not.toContain('candidate_name');
    expect(args.fields).not.toContain('candidate_id');
    expect(JSON.stringify(args)).not.toMatch(/candidate/);
  });

  it('reads a window into recorded calls with no candidate name anywhere, in requests or results', async () => {
    const calls: FakeCall[] = [
      { call_id: 'c1', at: '2026-11-10T15:03:00Z', position_id: 'pos-1', position_title: 'Software Engineer', duration: 2520.4 },
      { call_id: 'c2', at: '2026-11-11T16:00:00Z', position_id: 'pos-1', position_title: 'Software Engineer', duration: null, interviewers: 'Dana Reyes, Sam Lee' },
      { call_id: 'c3', at: '2026-11-12T09:00:00Z', position_id: 'pos-2', position_title: 'Test Role' },
    ];
    const fake = fakeBrightHire(calls, positions);
    const reader = brightHireReader(fake.mcp);
    const res = await reader.readWindow(window14('2026-11-15T00:00:00Z'));
    expect(res).toMatchObject({ skipped: 0, truncated: false });
    expect(res.calls).toEqual([
      expect.objectContaining({ recordingId: 'c1', reqNumber: 'JR900003', durationSeconds: 2520, stageLabel: 'Recruiter Phone Screen', callType: 'TEAMS_NOTETAKER', interviewerNames: ['Dana Reyes'], interviewerEmails: [], recordingUrl: 'https://app.brighthire.ai/interview/c1' }),
      expect.objectContaining({ recordingId: 'c2', reqNumber: 'JR900003', durationSeconds: null, interviewerNames: ['Dana Reyes', 'Sam Lee'] }),
      expect.objectContaining({ recordingId: 'c3', reqNumber: null }),
    ]);
    const searches = fake.requests.filter(r => r.name === 'search');
    expect(searches.length).toBeGreaterThan(0);
    for (const s of searches) {
      expect(s.args.allowed_transcript_status).toEqual([]);
      expect(s.args.fields).not.toContain('candidate_name');
      expect('candidate_name' in s.args).toBe(false);
    }
    const everything = JSON.stringify({ requests: fake.requests, calls: res.calls });
    for (const name of CANDIDATE_NAMES) expect(everything).not.toContain(name);
    expect(everything).not.toContain('bh-cand-');
  });

  it('resolves a position by its id only, once per position per sync, and ignores the lookup\'s candidates', async () => {
    const calls: FakeCall[] = [
      { call_id: 'c1', at: '2026-11-10T15:00:00Z', position_id: 'pos-1', position_title: 'Software Engineer' },
      { call_id: 'c2', at: '2026-11-10T16:00:00Z', position_id: 'pos-1', position_title: 'Software Engineer' },
      { call_id: 'c3', at: '2026-11-10T17:00:00Z', position_id: 'pos-gone', position_title: 'Software Engineer' },
    ];
    const fake = fakeBrightHire(calls, positions);
    const reader = brightHireReader(fake.mcp);
    const res = await reader.readWindow(window14('2026-11-15T00:00:00Z'));
    expect(res.calls.map(c => c.reqNumber)).toEqual(['JR900003', 'JR900003', null]);
    const lookups = fake.requests.filter(r => r.name === 'lookup');
    expect(lookups).toHaveLength(2);
    expect(lookups[0].args).toEqual({ query: 'Software Engineer', limit: 15 });
    expect(reader.positions.get('pos-1')).toBe('JR900003');
    expect(reader.positions.get('pos-gone')).toBeNull();
    await expect(resolveBrightHirePosition(fake.mcp, 'pos-2', 'Test Role')).resolves.toBeNull();
    await expect(resolveBrightHirePosition(fake.mcp, 'pos-1', null)).resolves.toBeNull();
    expect(reader.misses).toEqual({ notFound: 1, capped: 0, noList: 0, failed: 0 });
  });

  it('never reads the lookup\'s candidates: BrightHire\'s lookup has no filter for them (Security #7)', async () => {
    let touched = 0;
    const reply: Record<string, unknown> = { positions: [{ id: 'pos-1', title: 'Software Engineer', requisition_id: 'JR900003' }] };
    Object.defineProperty(reply, 'candidates', { enumerable: true, get() { touched++; return CANDIDATE_NAMES.map(name => ({ name })); } });
    const inner: McpCaller = { async call(name, args) { expect(Object.keys(args).sort()).toEqual(['limit', 'query']); return { structuredContent: reply }; } };
    await expect(lookupBrightHirePosition(guardMcp(PROVIDERS.brighthire, inner), 'pos-1', 'Software Engineer')).resolves.toEqual({ outcome: 'found', reqNumber: 'JR900003' });
    expect(touched).toBe(0);
  });

  it('counts a lookup whose reply never arrived whole as that position\'s miss and holds the window back (Data #1)', async () => {
    const calls: FakeCall[] = [
      { call_id: 'c1', at: '2026-11-10T15:00:00Z', position_id: 'pos-bad', position_title: 'Broken Title' },
      { call_id: 'c2', at: '2026-11-10T16:00:00Z', position_id: 'pos-bad', position_title: 'Broken Title' },
      { call_id: 'c3', at: '2026-11-10T17:00:00Z', position_id: 'pos-1', position_title: 'Software Engineer' },
    ];
    const fake = fakeBrightHire(calls, positions);
    let lookups = 0;
    const inner: McpCaller = {
      async call(name, args) {
        if (name === 'lookup' && args.query === 'Broken Title') { lookups++; throw new ToolReplyError('http_502'); }
        return fake.mcp.call(name, args);
      },
    };
    const reader = brightHireReader(guardMcp(PROVIDERS.brighthire, inner));
    const res = await reader.readWindow(window14('2026-11-15T00:00:00Z'));
    expect(res.calls.map(c => [c.recordingId, c.reqNumber])).toEqual([['c1', null], ['c2', null], ['c3', 'JR900003']]);
    // Asked once in the window; both calls on the position count, so the window is held back (review N1).
    expect(lookups).toBe(1);
    expect(res.lookupFailed).toBe(2);
    expect(reader.misses).toEqual({ notFound: 0, capped: 0, noList: 0, failed: 1 });
    // Not cached: the next window asks again, and an answer resolves it.
    const recovered = brightHireReader(guardMcp(PROVIDERS.brighthire, {
      async call(name, args) {
        if (name === 'lookup' && args.query === 'Broken Title' && ++lookups === 2) throw new ToolReplyError('unreadable_reply');
        if (name === 'lookup' && args.query === 'Broken Title') return text({ positions: [{ id: 'pos-bad', title: 'Broken Title', requisition_id: 'JR777' }] });
        return fake.mcp.call(name, args);
      },
    }));
    const first = await recovered.readWindow(window14('2026-11-15T00:00:00Z'));
    expect(first.lookupFailed).toBe(2);
    const again = await recovered.readWindow(window14('2026-11-15T00:00:00Z'));
    expect(again.lookupFailed).toBe(0);
    expect(again.calls.map(c => [c.recordingId, c.reqNumber])).toEqual([['c1', 'JR777'], ['c2', 'JR777'], ['c3', 'JR900003']]);
    expect(lookups).toBe(3);
    // Anything but a tool's failed reply still stops the read.
    const limited: McpCaller = { async call(name, args) { if (name === 'lookup') throw new McpRateLimited('429', null); return fake.mcp.call(name, args); } };
    await expect(brightHireReader(guardMcp(PROVIDERS.brighthire, limited)).readWindow(window14('2026-11-15T00:00:00Z'))).rejects.toBeInstanceOf(McpRateLimited);
  });

  it('takes a lookup the tool refuses (an error reply) as a miss: cached, the calls read no requisition, the window is written, so the sync never stalls on it', async () => {
    const calls: FakeCall[] = [
      { call_id: 'c1', at: '2026-11-10T15:00:00Z', position_id: 'pos-bad', position_title: 'Broken Title' },
      { call_id: 'c3', at: '2026-11-10T17:00:00Z', position_id: 'pos-1', position_title: 'Software Engineer' },
    ];
    const fake = fakeBrightHire(calls, positions);
    let lookups = 0;
    const reader = brightHireReader(guardMcp(PROVIDERS.brighthire, {
      async call(name, args) {
        if (name === 'lookup' && args.query === 'Broken Title') { lookups++; return { isError: true, content: [{ type: 'text', text: `no such position for ${CANDIDATE_NAMES[0]}` }] }; }
        return fake.mcp.call(name, args);
      },
    }));
    const first = await reader.readWindow(window14('2026-11-15T00:00:00Z'));
    expect(first.lookupFailed).toBe(0);
    expect(first.calls.map(c => [c.recordingId, c.reqNumber])).toEqual([['c1', null], ['c3', 'JR900003']]);
    const again = await reader.readWindow(window14('2026-11-15T00:00:00Z'));
    expect(again.lookupFailed).toBe(0);
    expect(lookups).toBe(1);
    expect(reader.misses).toEqual({ notFound: 0, capped: 0, noList: 0, failed: 1 });
  });

  it('counts a position missing from a full lookup answer as capped, apart from not found (Data #5)', async () => {
    expect(LOOKUP_LIMIT).toBe(15);
    const many = Array.from({ length: LOOKUP_LIMIT }, (_, i) => ({ id: `pos-${100 + i}`, title: 'Engineer', requisition_id: `JR${i}` }));
    const fake = fakeBrightHire([], many);
    await expect(lookupBrightHirePosition(fake.mcp, 'pos-1', 'Engineer')).resolves.toEqual({ outcome: 'capped', reqNumber: null });
    const few = fakeBrightHire([], many.slice(0, LOOKUP_LIMIT - 1));
    await expect(lookupBrightHirePosition(few.mcp, 'pos-1', 'Engineer')).resolves.toEqual({ outcome: 'not_found', reqNumber: null });
  });

  it('leaves out a call that failed to record and counts it; a 0 s length before COMPLETED is unknown', async () => {
    const calls: FakeCall[] = [
      { call_id: 'ok', at: '2026-11-10T15:00:00Z', position_id: 'pos-1', position_title: 'Software Engineer' },
      { call_id: 'failed', at: '2026-11-10T16:00:00Z', position_id: 'pos-1', position_title: 'Software Engineer', status: 'failed' },
      { call_id: 'processing', at: '2026-11-10T17:00:00Z', position_id: 'pos-1', position_title: 'Software Engineer', status: 'PROCESSING', duration: 0 },
    ];
    const res = await brightHireReader(fakeBrightHire(calls, positions).mcp).readWindow(window14('2026-11-15T00:00:00Z'));
    expect(res.failed).toBe(1);
    expect(res.calls.map(c => [c.recordingId, c.durationSeconds])).toEqual([['ok', 1800], ['processing', null]]);
    // No status at all: unknown, never skipped; a 0 s length on a COMPLETED call is a known 0.
    expect(readBrightHireCall({ call_id: 'x', call_timestamp_seconds: 1763000000, call_duration_seconds: 0 })).toMatchObject({ status: null, durationSeconds: null });
    expect(readBrightHireCall({ call_id: 'x', call_timestamp_seconds: 1763000000, call_duration_seconds: 0, status: 'COMPLETED' })).toMatchObject({ durationSeconds: 0 });
    expect(readBrightHireCall({ call_id: 'x', call_timestamp_seconds: 1763000000, stage: 's'.repeat(500) })?.stage).toHaveLength(MAX_LABEL_CHARS);
  });

  it('throws a fixed category, never the tool\'s text, on a search reply it cannot read', async () => {
    const inner: McpCaller = { async call() { return text({ message: `results for ${CANDIDATE_NAMES[1]}` }); } };
    const err = await brightHireReader(guardMcp(PROVIDERS.brighthire, inner)).readWindow(window14('2026-11-15T00:00:00Z')).catch(e => e);
    expect(err).toBeInstanceOf(ToolReplyError);
    expect(err.message).toBe('unreadable_reply');
  });

  it('tells a position with no requisition from one the lookup missed and a reply of an unknown shape', async () => {
    const fake = fakeBrightHire([], positions);
    await expect(lookupBrightHirePosition(fake.mcp, 'pos-1', 'Software Engineer')).resolves.toEqual({ outcome: 'found', reqNumber: 'JR900003' });
    await expect(lookupBrightHirePosition(fake.mcp, 'pos-2', 'Test Role')).resolves.toEqual({ outcome: 'no_requisition', reqNumber: null });
    await expect(lookupBrightHirePosition(fake.mcp, 'pos-x', 'Software Engineer')).resolves.toEqual({ outcome: 'not_found', reqNumber: null });
    const odd: McpCaller = { async call() { return text({ roles: [{ id: 'pos-1', requisition_id: 'JR900003' }] }); } };
    await expect(lookupBrightHirePosition(guardMcp(PROVIDERS.brighthire, odd), 'pos-1', 'Software Engineer')).resolves.toEqual({ outcome: 'no_list', reqNumber: null });
  });

  it('pages until a short page, and keeps each call in the window that holds its own start', async () => {
    const to = Date.parse('2026-11-15T00:00:00Z');
    const from = to - 14 * DAY;
    const calls: FakeCall[] = Array.from({ length: 230 }, (_, i) => ({
      call_id: `c${i}`, at: new Date(from + 1000 + i * 3600_000).toISOString(), position_id: 'pos-1', position_title: 'Software Engineer',
    }));
    calls.push({ call_id: 'at-from', at: new Date(from).toISOString(), position_id: 'pos-1', position_title: 'Software Engineer' });
    calls.push({ call_id: 'at-to', at: new Date(to).toISOString(), position_id: 'pos-1', position_title: 'Software Engineer' });
    const fake = fakeBrightHire(calls, positions);
    const res = await brightHireReader(fake.mcp).readWindow({ from: new Date(from), to: new Date(to) });
    expect(res.calls).toHaveLength(231);
    expect(res.calls.some(c => c.recordingId === 'at-from')).toBe(true);
    expect(res.calls.some(c => c.recordingId === 'at-to')).toBe(false);
    expect(fake.requests.filter(r => r.name === 'search').map(r => r.args.page)).toEqual([0, 1, 2]);
  });

  it('with a reported total, reads until the rows add up to it and marks a window short of it truncated (review: paging completeness)', async () => {
    const to = Date.parse('2026-11-15T00:00:00Z');
    const from = to - 14 * DAY;
    const all = Array.from({ length: 130 }, (_, i) => ({ call_id: `c${i}`, call_timestamp_seconds: (from + 1000 + i * 3600_000) / 1000, call_duration_seconds: 60, status: 'COMPLETED' }));
    // pageSize: what the tool really returns per page; total: what it says the query matches.
    const tool = (pageSize: number, total: number | undefined, wrap: 'top' | 'data' = 'top') => {
      const pages: number[] = [];
      const mcp = guardMcp(PROVIDERS.brighthire, {
        async call(name, args) {
          if (name !== 'search') throw new Error(name);
          const page = Number(args.page);
          pages.push(page);
          const results = all.slice(page * pageSize, (page + 1) * pageSize);
          const body = total === undefined ? { results } : wrap === 'top' ? { results, total } : { data: { results, total } };
          return text(body);
        },
      });
      return { reader: brightHireReader(mcp), pages };
    };
    const w = { from: new Date(from), to: new Date(to) };
    // The total matches what the pages hold: whole.
    const whole = tool(100, 130);
    expect(await whole.reader.readWindow(w)).toMatchObject({ truncated: false });
    expect(whole.pages).toEqual([0, 1]);
    // The tool quietly caps pages at 50 (below the limit asked): a short page is not the end while the total is not reached.
    const capped = tool(50, 130);
    const read = await capped.reader.readWindow(w);
    expect(read.truncated).toBe(false);
    expect(read.calls).toHaveLength(130);
    expect(capped.pages).toEqual([0, 1, 2]);
    // The total sits one level in.
    expect((await tool(100, 130, 'data').reader.readWindow(w)).truncated).toBe(false);
    // The tool says more than it returns: not whole, so the window must not be written.
    const short = tool(100, 140);
    expect((await short.reader.readWindow(w)).truncated).toBe(true);
    expect(short.pages).toEqual([0, 1, 2]);
    // No total: a short page is the end, as before.
    const untold = tool(100, undefined);
    expect((await untold.reader.readWindow(w)).truncated).toBe(false);
    expect(untold.pages).toEqual([0, 1]);
    // Only a whole non-negative number counts as a total.
    expect(searchTotal({ total: '130' })).toBeNull();
    expect(searchTotal({ total: -1 })).toBeNull();
    expect(searchTotal({ result: { total: 7 } })).toBe(7);
    expect(searchTotal([1, 2])).toBeNull();
  });

  it('splits a window whose pages stay full, and marks it truncated when an hour still is', async () => {
    const to = Date.parse('2026-11-15T04:00:00Z');
    const calls: FakeCall[] = Array.from({ length: 150 }, (_, i) => ({
      call_id: `c${i}`, at: new Date(to - 4 * 3600_000 + i * 60_000).toISOString(), position_id: 'pos-1', position_title: 'Software Engineer',
    }));
    // Over two hours, every page is full; two-hour halves read normally.
    const split = fakeBrightHire(calls, positions, { fullPagesOver: 2 * 3600_000 });
    const res = await brightHireReader(split.mcp).readWindow({ from: new Date(to - 4 * 3600_000), to: new Date(to) });
    expect(res.truncated).toBe(false);
    expect(res.calls.filter(c => c.recordingId.startsWith('c'))).toHaveLength(150);
    // Every range full, down to an hour: truncated.
    const crowded = fakeBrightHire([], positions, { fullPagesOver: 0 });
    const capped = await brightHireReader(crowded.mcp).readWindow({ from: new Date(to - 2 * 3600_000), to: new Date(to) });
    expect(capped.truncated).toBe(true);
    expect(Math.max(...crowded.requests.map(r => Number(r.args.page ?? 0)))).toBe(100);
  });

  it('skips and counts a result with no call id or no valid start, never a whole page', () => {
    expect(readBrightHireCall({ call_id: 'x' })).toBeNull();
    expect(readBrightHireCall({ call_timestamp_seconds: 1 })).toBeNull();
    expect(readBrightHireCall({ call_id: 'x', call_timestamp_seconds: 'soon' })).toBeNull();
    expect(readBrightHireCall('nope')).toBeNull();
    expect(readBrightHireCall({ call_id: 'x', call_timestamp_seconds: '1763000000', call_duration_seconds: -5 })).toMatchObject({ callId: 'x', durationSeconds: null });
    expect(readBrightHireCall({ fields: { call_timestamp_seconds: 1763000000, stage: 'Onsite' }, call_id: 'y' })).toMatchObject({ callId: 'y', stage: 'Onsite' });
    expect(namesOf(['A', { name: 'B' }, 3, ' '])).toEqual(['A', 'B']);
  });
});

describe('Metaview (defensive)', () => {
  function fakeMetaview(pages: unknown[][], fields: unknown) {
    const requests: Array<{ name: string; args: Record<string, unknown> }> = [];
    const inner: McpCaller = {
      async call(name, args) {
        requests.push({ name, args });
        if (name === 'get_user_context') return text({ user: { email: 'ta-admin@example.test', is_admin: true } });
        if (name === 'list_fields') return text(fields);
        if (name === 'search_conversations') return text({ conversations: pages[Number(args.offset) / 50] ?? [] });
        throw new Error(`fake Metaview: unexpected tool ${name}`);
      },
    };
    return { mcp: guardMcp(PROVIDERS.metaview, inner), requests };
  }
  const fieldList = { fields: [
    { id: 'default:candidate', name: 'Candidate' },
    // Free text whose name holds "stage" and "requisition": never taken.
    { id: 'OSPT:zzz', name: 'Stage notes' },
    { id: 'OSPT:yyy', name: 'Requisition approver comments' },
    { id: 'OSPT:aaa', name: 'Interview Stage' },
    { id: 'OSPT:bbb', name: 'Job Title' },
    { id: 'OSPT:ccc', name: 'Requisition ID' },
    { id: 'OSPT:ddd', name: 'Hiring Manager' },
  ] };

  it('reads the account and finds the stage, requisition and job title fields by exact name (Security #9)', async () => {
    const fake = fakeMetaview([], fieldList);
    await expect(readMetaviewAccount(fake.mcp)).resolves.toEqual({ label: 'ta-admin@example.test', isAdmin: true });
    await expect(discoverMetaviewFields(fake.mcp)).resolves.toEqual({ stage: 'OSPT:aaa', reqNumber: 'OSPT:ccc', jobTitle: 'OSPT:bbb' });
    for (const r of fake.requests) expect(typeof r.args.rationale).toBe('string');
  });

  it('asks for recorded conversations with only start, interviewer and the found fields', () => {
    const args = metaviewSearchArgs({ from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-11-15T00:00:00Z') }, { stage: 'OSPT:aaa', reqNumber: 'OSPT:ccc', jobTitle: null }, 50);
    expect(args).toMatchObject({ only_show_recorded_conversations: true, limit: 50, offset: 50, fields: ['default:start_time', 'default:interviewer', 'OSPT:aaa', 'OSPT:ccc'] });
    expect(typeof args.rationale).toBe('string');
    for (const forbidden of METAVIEW_FORBIDDEN_FIELDS) expect(args.fields).not.toContain(forbidden);
  });

  it('reads the shapes it can, skips and counts the rest, pages by offset until a short page', async () => {
    const good = (i: number) => ({ id: `mv-${i}`, fields: { 'default:start_time': '2026-11-10T15:00:00Z', 'default:interviewer': [{ name: 'Dana Reyes', email: 'Dana@Example.test' }], 'OSPT:aaa': 'Phone Screen', 'OSPT:ccc': ['JR900003'] }, 'default:candidate': 'Avery Candidate' });
    const page1 = Array.from({ length: 50 }, (_, i) => good(i));
    const page2 = [
      { conversation_id: 'mv-flat', 'default:start_time': 1794322800, properties: [{ id: 'OSPT:aaa', value: 'Onsite' }], 'default:interviewer': 'Sam Lee' },
      { id: 'mv-nostart', fields: {} },
      'garbage',
      { fields: { 'default:start_time': '2026-11-10T15:00:00Z' } },
    ];
    const fake = fakeMetaview([page1, page2], fieldList);
    const fields = await discoverMetaviewFields(fake.mcp);
    const res = await metaviewReader(fake.mcp, fields).readWindow({ from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-11-15T00:00:00Z') });
    expect(res.skipped).toBe(3);
    expect(res.truncated).toBe(false);
    expect(res.calls).toHaveLength(51);
    expect(res.calls[0]).toEqual({
      recordingId: 'mv-0', startedAt: new Date('2026-11-10T15:00:00Z'), durationSeconds: null, stageLabel: 'Phone Screen', reqNumber: 'JR900003',
      callType: null, interviewerNames: ['Dana Reyes'], interviewerEmails: ['dana@example.test'], recordingUrl: null,
    });
    expect(res.calls[50]).toMatchObject({ recordingId: 'mv-flat', startedAt: new Date(1794322800 * 1000), stageLabel: 'Onsite', interviewerNames: ['Sam Lee'] });
    expect(fake.requests.filter(r => r.name === 'search_conversations').map(r => r.args.offset)).toEqual([0, 50]);
    expect(JSON.stringify(res.calls)).not.toContain('Avery Candidate');
  });

  it('cuts a long field value to the label limit (Security #9)', () => {
    const fields = { stage: 'OSPT:aaa', reqNumber: 'OSPT:ccc', jobTitle: null };
    const call = readMetaviewConversation({ id: 'mv-1', start_time: '2026-11-10T15:00:00Z', fields: { 'OSPT:aaa': 'x'.repeat(400), 'OSPT:ccc': 'JR1' } }, fields);
    expect(call?.stageLabel).toHaveLength(MAX_LABEL_CHARS);
    expect(call?.reqNumber).toBe('JR1');
  });

  it('throws on a reply with no list at all, rather than reading it as an empty window', async () => {
    const inner: McpCaller = { async call() { return text({ message: 'something else' }); } };
    const reader = metaviewReader(guardMcp(PROVIDERS.metaview, inner), { stage: null, reqNumber: null, jobTitle: null });
    await expect(reader.readWindow({ from: new Date(0), to: new Date(DAY) })).rejects.toThrow('unreadable');
  });
});

describe('sign-in and discovery', () => {
  const res = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 404, json: async () => body });

  it('builds RFC 8414 metadata URLs, path-inserted first', () => {
    expect(authMetadataUrls('https://app.brighthire.ai/mcp/v1')).toEqual([
      'https://app.brighthire.ai/.well-known/oauth-authorization-server/mcp/v1',
      'https://app.brighthire.ai/mcp/v1/.well-known/oauth-authorization-server',
      'https://app.brighthire.ai/.well-known/openid-configuration',
    ]);
    expect(authMetadataUrls('https://auth.metaview.ai/')[0]).toBe('https://auth.metaview.ai/.well-known/oauth-authorization-server');
  });

  it('discovers BrightHire through its protected-resource metadata', async () => {
    const seen: string[] = [];
    const fetchFn: FetchLike = async url => {
      seen.push(url);
      if (url === PROVIDERS.brighthire.protectedResourceUrl) return res({ authorization_servers: ['https://app.brighthire.ai/mcp/v1'] });
      if (url === 'https://app.brighthire.ai/.well-known/oauth-authorization-server/mcp/v1') {
        return res({
          issuer: 'https://app.brighthire.ai/mcp/v1',
          authorization_endpoint: 'https://app.brighthire.ai/mcp/v1/oauth/authorize',
          token_endpoint: 'https://app.brighthire.ai/mcp/v1/oauth/token',
          registration_endpoint: 'https://app.brighthire.ai/mcp/v1/oauth/register',
          revocation_endpoint: 'https://app.brighthire.ai/mcp/v1/oauth/revoke',
        });
      }
      return res({}, false);
    };
    const { meta, discovered } = await discoverAuth(PROVIDERS.brighthire, fetchFn);
    expect(discovered).toBe(true);
    expect(meta.token_endpoint).toBe('https://app.brighthire.ai/mcp/v1/oauth/token');
    expect(meta.revocation_endpoint).toBe('https://app.brighthire.ai/mcp/v1/oauth/revoke');
    expect(seen).toHaveLength(2);
  });

  it('falls back to the known endpoints when discovery fails or names a host off the provider\'s domain', async () => {
    const failing: FetchLike = async () => { throw new Error('network'); };
    await expect(discoverAuth(PROVIDERS.metaview, failing)).resolves.toEqual({ meta: PROVIDERS.metaview.knownAuth, discovered: false });
    const hostile: FetchLike = async url => (url === PROVIDERS.metaview.protectedResourceUrl
      ? res({ authorization_servers: ['https://auth.metaview.ai/'] })
      : res({ authorization_endpoint: 'https://auth.metaview.ai/authorize', token_endpoint: 'https://evil.example/token', registration_endpoint: 'https://auth.metaview.ai/oauth2/register' }));
    await expect(discoverAuth(PROVIDERS.metaview, hostile)).resolves.toMatchObject({ discovered: false, meta: { token_endpoint: PROVIDERS.metaview.knownAuth.token_endpoint } });
    const offDomainIssuer: FetchLike = async () => res({ authorization_servers: ['https://auth.evil.example/'] });
    await expect(discoverAuth(PROVIDERS.metaview, offDomainIssuer)).resolves.toMatchObject({ discovered: false });
  });

  it('trusts only https endpoints on the provider\'s own domain', () => {
    expect(endpointTrusted(PROVIDERS.brighthire, 'https://app.brighthire.ai/x')).toBe(true);
    expect(endpointTrusted(PROVIDERS.brighthire, 'http://app.brighthire.ai/x')).toBe(false);
    expect(endpointTrusted(PROVIDERS.brighthire, 'https://brighthire.ai.evil.example/x')).toBe(false);
    expect(endpointTrusted(PROVIDERS.metaview, 'https://app.brighthire.ai/x')).toBe(false);
    expect(endpointTrusted(PROVIDERS.metaview, null)).toBe(false);
  });

  it('asks for the provider\'s scope and resource, with PKCE', () => {
    const url = new URL(authorizeUrl(PROVIDERS.metaview, { authorizationEndpoint: 'https://auth.metaview.ai/authorize', clientId: 'cl', redirectUri: 'https://x.test/cb', state: 'st', codeChallenge: 'ch' }));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code', client_id: 'cl', redirect_uri: 'https://x.test/cb', scope: 'openid email profile offline_access',
      state: 'st', code_challenge: 'ch', code_challenge_method: 'S256', resource: 'https://mcp.metaview.ai/mcp',
    });
    expect(PROVIDERS.brighthire.scope).toBe('mcp:read.all');
  });

  it('labels the account from the id_token email, else null', () => {
    const payload = Buffer.from(JSON.stringify({ email: 'admin@example.test', sub: '1' })).toString('base64url');
    expect(accountLabelFromTokens({ id_token: `h.${payload}.s` })).toBe('admin@example.test');
    expect(accountLabelFromTokens({ id_token: 'junk' })).toBeNull();
    expect(accountLabelFromTokens({})).toBeNull();
  });

  it('turns a rate-limit tool error into a backoff, and any other tool error into a fixed category with none of its text (Security #3)', () => {
    expect(() => toolPayload({ isError: true, content: [{ type: 'text', text: 'Rate limit exceeded' }] })).toThrow(McpRateLimited);
    let err: unknown;
    try { toolPayload({ isError: true, content: [{ type: 'text', text: `bad args near ${CANDIDATE_NAMES[0]}` }] }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolReplyError);
    expect((err as Error).message).toBe('tool_error');
    expect(errorCategory(err)).toBe('tool_error');
  });

  it('reads a reply that is not JSON as unreadable_reply, never quoting it (Security #3)', () => {
    const body = `<html>${CANDIDATE_NAMES[2]}</html>`;
    let err: unknown;
    try { parseMcpResponse('application/json', body, 2); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolReplyError);
    expect(String((err as Error).message)).toBe('unreadable_reply');
    expect(parseMcpResponse('application/json', JSON.stringify({ jsonrpc: '2.0', id: 2, result: { ok: true } }), 2)).toMatchObject({ result: { ok: true } });
    expect(parseMcpResponse('text/event-stream', `data: not json\n\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 3, result: 1 })}\n\n`, 3)).toMatchObject({ result: 1 });
  });

  it('maps every error to a fixed category', () => {
    expect(errorCategory(new ToolReplyError('http_503'))).toBe('http_503');
    expect(errorCategory(new McpRateLimited('x', null))).toBe('rate_limited');
    expect(errorCategory(new SyncTimeUp('x'))).toBe('timeout');
    expect(errorCategory(new ConnectionChanged())).toBe('connection_changed');
    expect(errorCategory(new ReauthRequired('x'))).toBe('reauth_required');
    expect(errorCategory(new Error(`something about ${CANDIDATE_NAMES[0]}`))).toBe('internal_error');
  });
});

describe('sync range', () => {
  const now = new Date('2026-12-09T12:00:00Z');

  it('cuts a range into windows of at most two weeks, newest first, with no gaps', () => {
    const ws = windowsNewestFirst(new Date(now.getTime() - 31 * DAY), now);
    expect(ws.map(w => (w.to.getTime() - w.from.getTime()) / DAY)).toEqual([14, 14, 3]);
    for (let i = 1; i < ws.length; i++) expect(ws[i].to.getTime()).toBe(ws[i - 1].from.getTime());
    expect(ws[0].to).toEqual(now);
  });

  it('a first sync reads the last 30 days first, then back to 180 days', () => {
    const plan = planSync(now, { syncedFrom: null, lastSyncedAt: null });
    expect(plan.recent[0].to).toEqual(new Date(now.getTime() + DAY));
    expect(plan.recentStart).toEqual(new Date(now.getTime() - ROUTINE_DAYS * DAY));
    expect(plan.history[0].to).toEqual(plan.recentStart);
    expect(plan.history[plan.history.length - 1].from).toEqual(new Date(now.getTime() - HISTORY_DAYS * DAY));
    // 31 days recent (two weeks, two weeks, 3 days), 150 days of history.
    expect([plan.recent.length, plan.history.length]).toEqual([Math.ceil((ROUTINE_DAYS + 1) / WINDOW_DAYS), Math.ceil((HISTORY_DAYS - ROUTINE_DAYS) / WINDOW_DAYS)]);
  });

  it('a routine sync re-reads 30 days; after a longer lapse, the rest is read again as history, never one long recent read', () => {
    const routine = planSync(now, { syncedFrom: new Date(now.getTime() - HISTORY_DAYS * DAY), lastSyncedAt: new Date(now.getTime() - 3 * 3600_000) });
    expect(routine.recentStart).toEqual(new Date(now.getTime() - ROUTINE_DAYS * DAY));
    expect(routine.history).toEqual([]);
    const lapsed = planSync(now, { syncedFrom: new Date(now.getTime() - HISTORY_DAYS * DAY), lastSyncedAt: new Date(now.getTime() - 60 * DAY) });
    expect(lapsed.recentStart).toEqual(new Date(now.getTime() - ROUTINE_DAYS * DAY));
    expect(lapsed.recent).toHaveLength(routine.recent.length);
    // The gap (and everything older) is history again, newest first, back to 180 days.
    expect(lapsed.history[0].to).toEqual(lapsed.recentStart);
    expect(lapsed.history[lapsed.history.length - 1].from).toEqual(new Date(now.getTime() - HISTORY_DAYS * DAY));
    expect(lapsed.baseSyncedFrom).toEqual(lapsed.recentStart);
    // A sync that stopped part way through history picks up where it stopped.
    const partial = planSync(now, { syncedFrom: new Date(now.getTime() - 90 * DAY), lastSyncedAt: new Date(now.getTime() - DAY) });
    expect(partial.history[0].to).toEqual(new Date(now.getTime() - 90 * DAY));
    expect(partial.history[partial.history.length - 1].from).toEqual(new Date(now.getTime() - HISTORY_DAYS * DAY));
    expect(partial.rotation).toBeNull();
  });

  it('once history is covered, reads one older window again on the first sync of a day, rotating back from the cursor (Security #5, Data #6)', () => {
    const covered = { syncedFrom: new Date(now.getTime() - HISTORY_DAYS * DAY - 5 * DAY), lastSyncedAt: new Date('2026-12-08T23:00:00Z') };
    const first = planSync(now, { ...covered, historyCursor: null });
    // Coverage never claims more than the 180 days kept.
    expect(first.baseSyncedFrom).toEqual(first.historyStart);
    expect(first.rotation).toEqual({ from: new Date(first.recentStart.getTime() - WINDOW_DAYS * DAY), to: first.recentStart });
    const next = planSync(now, { ...covered, historyCursor: first.rotation!.from });
    expect(next.rotation).toEqual({ from: new Date(first.rotation!.from.getTime() - WINDOW_DAYS * DAY), to: first.rotation!.from });
    // The oldest window stops at 180 days; a cursor at or past it starts over from the recent edge.
    const oldest = planSync(now, { ...covered, historyCursor: new Date(first.historyStart.getTime() + 3 * DAY) });
    expect(oldest.rotation).toEqual({ from: first.historyStart, to: new Date(first.historyStart.getTime() + 3 * DAY) });
    expect(planSync(now, { ...covered, historyCursor: first.historyStart }).rotation?.to).toEqual(first.recentStart);
    // A second sync the same UTC day reads no rotation window.
    expect(planSync(now, { ...covered, lastSyncedAt: new Date('2026-12-09T09:00:00Z'), historyCursor: null }).rotation).toBeNull();
    // Every 150 days of history is read again within this many daily windows.
    expect(Math.ceil((HISTORY_DAYS - ROUTINE_DAYS) / WINDOW_DAYS)).toBe(11);
  });
});

describe('throttle', () => {
  function fakeClock(start = 0): Clock & { slept: number[] } {
    let t = start;
    const slept: number[] = [];
    return { now: () => t, sleep: async ms => { slept.push(ms); t += ms; }, slept };
  }

  it('keeps under the per-minute limit by waiting, without real time passing', async () => {
    const clock = fakeClock();
    const inner = { call: jest.fn(async () => 'ok') };
    const mcp = throttleMcp(inner, { perMinute: 3, clock });
    for (let i = 0; i < 4; i++) await mcp.call('search', {});
    expect(inner.call).toHaveBeenCalledTimes(4);
    expect(clock.slept).toEqual([60_000]);
  });

  it('backs off on a rate limit, using the wait the server names', async () => {
    const clock = fakeClock();
    let n = 0;
    const inner = { call: jest.fn(async () => { if (n++ < 2) throw new McpRateLimited('429', n === 1 ? 7 : null); return 'ok'; }) };
    await expect(throttleMcp(inner, { perMinute: 50, clock }).call('search', {})).resolves.toBe('ok');
    expect(clock.slept).toEqual([7000, 10_000]);
  });

  it('backs off on a rate-limit tool error too, so a BrightHire window still reads whole', async () => {
    const clock = fakeClock();
    const fake = fakeBrightHire([
      { call_id: 'c1', at: '2026-11-10T15:00:00Z', position_id: 'pos-1', position_title: 'Software Engineer' },
    ], [{ id: 'pos-1', title: 'Software Engineer', requisition_id: 'JR900003' }]);
    let limitedOnce = false;
    const inner: McpCaller = {
      async call(name, args) {
        if (!limitedOnce) { limitedOnce = true; return { isError: true, content: [{ type: 'text', text: 'Rate limit exceeded, retry_after_seconds: 12' }] }; }
        return fake.mcp.call(name, args);
      },
    };
    const mcp = guardMcp(PROVIDERS.brighthire, throttleMcp(inner, { perMinute: 50, clock }));
    const res = await brightHireReader(mcp).readWindow(window14('2026-11-15T00:00:00Z'));
    expect(res.truncated).toBe(false);
    expect(res.calls.map(c => [c.recordingId, c.reqNumber])).toEqual([['c1', 'JR900003']]);
    expect(clock.slept).toEqual([12_000]);
    expect(toolRateLimit({ isError: true, content: [{ type: 'text', text: 'Too many requests' }] })).toBeNull();
    expect(toolRateLimit({ isError: true, content: [{ type: 'text', text: 'bad args' }] })).toBeUndefined();
    expect(toolRateLimit(text({ results: [] }))).toBeUndefined();
  });

  it('gives up with SyncTimeUp instead of waiting past the deadline', async () => {
    const clock = fakeClock();
    const inner = { call: jest.fn(async () => { throw new McpRateLimited('429', 30); }) };
    await expect(throttleMcp(inner, { perMinute: 50, clock, deadline: 10_000 }).call('search', {})).rejects.toBeInstanceOf(SyncTimeUp);
    expect(clock.slept).toEqual([]);
  });
});

describe('one sync', () => {
  const now = new Date('2026-12-09T12:00:00Z');
  const users = [{ user_id: 'gh-hm-10', name: 'Dana Reyes', email: null }];

  function harness(readerFor: (w: SyncWindow, i: number) => Promise<Awaited<ReturnType<RecordingReader['readWindow']>>>, hasTime = () => true) {
    const writes: Array<{ window: SyncWindow; rows: RecordingRow[] }> = [];
    const contexts: Array<{ reqNumbers: string[]; range: SyncWindow }> = [];
    let i = 0;
    return {
      writes, contexts,
      deps: {
        reader: { readWindow: (w: SyncWindow) => readerFor(w, i++) },
        loadContext: async (reqNumbers: string[], range: SyncWindow) => {
          contexts.push({ reqNumbers, range });
          return buildMatchContext({
            reqs: [{ req_id: 'req-1', req_number: ' JR900003 ' }],
            candidates: [{ candidate_id: 'gh-app-1', req_id: 'req-1' }],
            events: [
              { event_id: 'gh-evt-1-int-1', candidate_id: 'gh-app-1', req_id: 'req-1', event_type: 'INTERVIEW_COMPLETED', metadata: { started_at: '2026-12-01T15:00:00Z', ended_at: '2026-12-01T15:45:00Z', interviewer_ids: ['gh-hm-10'] } },
              { event_id: 'gh-evt-1-int-2', candidate_id: 'gh-app-1', req_id: 'req-1', event_type: 'INTERVIEW_SCHEDULED', metadata: { started_at: '2026-12-02T15:00:00Z', ended_at: '2026-12-02T15:45:00Z', interviewer_ids: ['gh-hm-10'], cancelled_at: '2026-12-01T00:00:00Z' } },
            ],
            users,
          }, bookingOf);
        },
        match: matchRecording,
        writeWindow: async (window: SyncWindow, rows: RecordingRow[]) => { writes.push({ window, rows }); },
        hasTime,
      },
    };
  }

  const recorded = (id: string, at: string) => ({
    recordingId: id, startedAt: new Date(at), durationSeconds: 2400, stageLabel: 'Screen', reqNumber: 'JR900003',
    callType: 'ZOOM', interviewerNames: ['Dana Reyes'], interviewerEmails: [], recordingUrl: null,
  });

  it('matches and writes every window read whole, then moves coverage back to 180 days', async () => {
    const plan = planSync(now, { syncedFrom: null, lastSyncedAt: null });
    const h = harness(async w => ({
      calls: w.from.getTime() <= Date.parse('2026-12-01T15:02:00Z') && Date.parse('2026-12-01T15:02:00Z') < w.to.getTime()
        ? [recorded('held', '2026-12-01T15:02:00Z'), recorded('cancelled-slot', '2026-12-02T15:01:00Z')]
        : [],
      skipped: 0, truncated: false, requests: 1,
    }));
    const result = await runRecordingSync(plan, h.deps);
    expect(result).toMatchObject({ recentComplete: true, windowsWritten: plan.recent.length + plan.history.length, windowsTruncated: 0, windowsLeft: 0, calls: 2 });
    expect(result.byStatus).toEqual({ matched: 2, ambiguous: 0, no_booking: 0, no_req: 0 });
    expect(result).toMatchObject({ stopCategory: null, failedCalls: 0 });
    expect(result.historyCursor).toBeUndefined();
    expect(result.syncedFrom).toEqual(plan.history[plan.history.length - 1].from);
    const rows = h.writes.flatMap(w => w.rows);
    expect(rows.find(r => r.recording_id === 'held')).toMatchObject({ match_status: 'matched', matched_event_id: 'gh-evt-1-int-1', req_id: 'req-1', interviewer_user_ids: ['gh-hm-10'] });
    // Cancelled in Greenhouse but recorded: matched, since no live booking fits (Data #8).
    expect(rows.find(r => r.recording_id === 'cancelled-slot')).toMatchObject({ match_status: 'matched', matched_event_id: 'gh-evt-1-int-2' });
    expect(h.contexts).toHaveLength(1);
    expect(h.contexts[0].reqNumbers).toEqual(['JR900003']);
  });

  it('never writes a window that stayed at the page cap, and leaves coverage alone', async () => {
    const plan = planSync(now, { syncedFrom: null, lastSyncedAt: null });
    const h = harness(async (_w, i) => ({ calls: [], skipped: 0, truncated: i === 1, requests: 1 }));
    const result = await runRecordingSync(plan, h.deps);
    expect(result.windowsTruncated).toBe(1);
    expect(result.recentComplete).toBe(false);
    expect(result.syncedFrom).toBeNull();
    expect(h.writes.map(w => w.window)).not.toContainEqual(plan.recent[1]);
    // Recent incomplete: history waits for a sync that reads it whole.
    expect(h.writes).toHaveLength(plan.recent.length - 1);
  });

  it('never writes a window holding a call whose lookup failed, counts it apart from the page cap, and ends as lookup_failed (review N1)', async () => {
    const plan = planSync(now, { syncedFrom: null, lastSyncedAt: null });
    const h = harness(async (_w, i) => ({ calls: [], skipped: 0, truncated: false, requests: 1, lookupFailed: i === 1 ? 3 : 0 }));
    const result = await runRecordingSync(plan, h.deps);
    expect(result).toMatchObject({ windowsLookupFailed: 1, windowsTruncated: 0, recentComplete: false, syncedFrom: null, stopCategory: null });
    expect(h.writes.map(w => w.window)).toEqual(plan.recent.filter((_w, i) => i !== 1));
    expect(syncFailure(result)).toBe('lookup_failed');
    const notes = syncNotes(result, 'BrightHire', { notFound: 0, capped: 0, noList: 0, failed: 1 });
    expect(notes.join(' ')).toMatch(/1 date range\(s\) held a BrightHire role whose lookup failed/);
    expect(notes.join(' ')).not.toMatch(/read whole/);
    expect(syncEndFields(result, notes, '2026-12-09T12:00:00.000Z')).toEqual({ status: 'error', status_detail: 'lookup_failed', last_sync_error: 'lookup_failed' });
    // A held-back history window breaks coverage there and leaves the recent range complete, still as lookup_failed.
    const old = harness(async (_w, i) => ({ calls: [], skipped: 0, truncated: false, requests: 1, lookupFailed: i === plan.recent.length + 1 ? 1 : 0 }));
    const hist = await runRecordingSync(plan, old.deps);
    expect(hist).toMatchObject({ recentComplete: true, windowsLookupFailed: 1, syncedFrom: plan.history[0].from });
    expect(syncEndFields(hist, [], '2026-12-09T12:00:00.000Z')).toMatchObject({ status: 'error', status_detail: 'lookup_failed', last_synced_at: '2026-12-09T12:00:00.000Z' });
    // A stop error outranks it.
    expect(syncFailure({ ...result, stopCategory: 'http_502' })).toBe('http_502');
  });

  it('stops when time is up, writes only what it read, and counts what is left', async () => {
    const plan = planSync(now, { syncedFrom: null, lastSyncedAt: null });
    let reads = 0;
    const h = harness(async (_w, i) => {
      reads++;
      if (i === plan.recent.length + 1) throw new SyncTimeUp('time up');
      return { calls: [], skipped: 0, truncated: false, requests: 1 };
    });
    const result = await runRecordingSync(plan, h.deps);
    expect(result.recentComplete).toBe(true);
    expect(h.writes).toHaveLength(plan.recent.length + 1);
    expect(result.windowsLeft).toBe(plan.history.length - 1);
    expect(result.syncedFrom).toEqual(plan.history[0].from);
    expect(reads).toBe(plan.recent.length + 2);

    const none = harness(async () => ({ calls: [], skipped: 0, truncated: false, requests: 1 }), () => false);
    const idle = await runRecordingSync(plan, none.deps);
    expect(idle).toMatchObject({ recentComplete: false, syncedFrom: null, windowsWritten: 0, windowsLeft: plan.recent.length + plan.history.length });
    expect(none.writes).toEqual([]);
  });

  it('a read that fails on window N writes the windows read before it and reports the category (Data #1)', async () => {
    const plan = planSync(now, { syncedFrom: null, lastSyncedAt: null });
    const h = harness(async (_w, i) => {
      if (i === plan.recent.length + 2) throw new ToolReplyError('http_502');
      return { calls: [], skipped: 0, truncated: false, requests: 1 };
    });
    const result = await runRecordingSync(plan, h.deps);
    expect(h.writes.map(w => w.window)).toEqual([...plan.recent, plan.history[0], plan.history[1]]);
    expect(result).toMatchObject({ recentComplete: true, stopCategory: 'http_502', windowsLeft: plan.history.length - 2 });
    expect(result.syncedFrom).toEqual(plan.history[1].from);
    // In the recent range: those written still are, but coverage does not move.
    const early = harness(async (_w, i) => { if (i === 1) throw new ToolReplyError('unreadable_reply'); return { calls: [], skipped: 0, truncated: false, requests: 1 }; });
    const stopped = await runRecordingSync(plan, early.deps);
    expect(early.writes.map(w => w.window)).toEqual([plan.recent[0]]);
    expect(stopped).toMatchObject({ recentComplete: false, syncedFrom: null, stopCategory: 'unreadable_reply' });
  });

  it('a changed connection stops the sync with nothing written', async () => {
    const plan = planSync(now, { syncedFrom: null, lastSyncedAt: null });
    const h = harness(async (_w, i) => { if (i === 2) throw new ConnectionChanged(); return { calls: [recorded('held', '2026-12-01T15:02:00Z')], skipped: 0, truncated: false, requests: 1 }; });
    await expect(runRecordingSync(plan, h.deps)).rejects.toBeInstanceOf(ConnectionChanged);
    expect(h.writes).toEqual([]);
  });

  it('writes the rotation window last, moves the cursor only once it is written, and leaves coverage alone (Security #5)', async () => {
    const covered = { syncedFrom: new Date(now.getTime() - HISTORY_DAYS * DAY), lastSyncedAt: new Date('2026-12-08T21:00:00Z') };
    const plan = planSync(now, { ...covered, historyCursor: null });
    const h = harness(async () => ({ calls: [], skipped: 0, truncated: false, requests: 1 }));
    const result = await runRecordingSync(plan, h.deps);
    expect(h.writes.map(w => w.window)).toEqual([...plan.recent, plan.rotation]);
    expect(result.historyCursor).toEqual(plan.rotation!.from);
    expect(result.syncedFrom).toEqual(plan.historyStart);
    // The oldest window written: the cursor starts over.
    const last = planSync(now, { ...covered, historyCursor: new Date(plan.historyStart.getTime() + DAY) });
    expect((await runRecordingSync(last, harness(async () => ({ calls: [], skipped: 0, truncated: false, requests: 1 })).deps)).historyCursor).toBeNull();
    // Cut off at the page cap: not written, the cursor stays.
    const capped = harness(async w => ({ calls: [], skipped: 0, truncated: w === plan.rotation, requests: 1 }));
    const kept = await runRecordingSync(plan, capped.deps);
    expect(capped.writes.map(w => w.window)).toEqual(plan.recent);
    expect(kept.historyCursor).toBeUndefined();
  });

  it('ends a sync as error with the category, as connected with notes when complete, and leaves the status alone on time up (Data #2)', async () => {
    const base = { recentComplete: true, syncedFrom: new Date('2026-06-12T12:00:00Z'), windowsWritten: 3, windowsTruncated: 0, windowsLookupFailed: 0, windowsLeft: 0, calls: 1, skipped: 0, failedCalls: 0, requests: 3, byStatus: { matched: 1, ambiguous: 0, no_booking: 0, no_req: 0 }, stopCategory: null, stopError: null };
    const at = '2026-12-09T12:00:00.000Z';
    expect(syncEndFields(base, [], at)).toEqual({ last_synced_at: at, synced_from: '2026-06-12T12:00:00.000Z', status: 'connected', status_detail: null, last_sync_error: null });
    const notes = syncNotes({ ...base, skipped: 2 }, 'BrightHire', { notFound: 1, capped: 2, noList: 0, failed: 3 });
    expect(notes.join(' ')).toMatch(/2 call\(s\).*1 BrightHire role.*2 BrightHire role.*3 BrightHire role lookup\(s\) failed/);
    expect(syncEndFields(base, notes, at)).toMatchObject({ status: 'connected', status_detail: notes.join(' '), last_sync_error: null });
    expect(syncEndFields({ ...base, stopCategory: 'tool_error' }, notes, at)).toMatchObject({ status: 'error', status_detail: 'tool_error', last_sync_error: 'tool_error', last_synced_at: at });
    expect(syncEndFields({ ...base, recentComplete: false, syncedFrom: null, stopCategory: 'http_500' }, [], at)).toEqual({ status: 'error', status_detail: 'http_500', last_sync_error: 'http_500' });
    expect(syncEndFields({ ...base, recentComplete: false, syncedFrom: null }, [], at)).toEqual({});
    expect(syncEndFields({ ...base, historyCursor: null }, [], at)).toMatchObject({ history_cursor: null });
  });
});

describe('matching context', () => {
  it('maps a requisition number every requisition carrying it (Data #4)', () => {
    const map = reqIdByNumberOf([
      { req_id: 'req-2', req_number: 'JR1 ' }, { req_id: 'req-1', req_number: ' JR1' }, { req_id: 'req-3', req_number: 'JR3' }, { req_id: 'req-4', req_number: null },
    ]);
    expect([...map]).toEqual([['JR1', ['req-1', 'req-2']], ['JR3', ['req-3']]]);
  });
});
