/**
 * @jest-environment node
 *
 * The Juicebox connector's pure parts: the sign-in (PKCE, authorize URL),
 * reading MCP replies in either framing, the weeks a sync reads, and how
 * Juicebox's grouped rows become weekly totals per recruiter.
 */
import { webcrypto } from 'crypto';
import {
  FIRST_SYNC_WEEKS,
  JUICEBOX_MCP_URL,
  MAX_UNSETTLED_REREAD_WEEKS,
  ROUTINE_SYNC_WEEKS,
  authorizeUrl,
  buildWeekRows,
  dataRows,
  olderSyncWeeks,
  outreachQuery,
  parseMcpResponse,
  pkceChallenge,
  randomUrlToken,
  syncWeeks,
  teamOf,
  toolPayload,
  utcWeekStart,
  weeksToRead,
  weeksToSync,
} from '../juiceboxSync';

// The Edge Function runs on Deno, which has Web Crypto as a global; so does this test.
(globalThis as { crypto?: unknown }).crypto ??= webcrypto;

describe('sign-in', () => {
  it('derives the S256 challenge from the verifier (RFC 7636 appendix B)', async () => {
    expect(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('makes URL-safe random tokens of the asked length', () => {
    const token = randomUrlToken(32);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomUrlToken(32)).not.toBe(token);
  });

  it('asks for analytics only, with PKCE and the Juicebox resource', () => {
    const url = new URL(authorizeUrl({ authorizationEndpoint: 'https://mcp.juicebox.ai/api/oauth/authorize', clientId: 'client-1', redirectUri: 'https://x.test/cb', state: 'st', codeChallenge: 'ch' }));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code', client_id: 'client-1', redirect_uri: 'https://x.test/cb', scope: 'analytics:read',
      state: 'st', code_challenge: 'ch', code_challenge_method: 'S256', resource: JUICEBOX_MCP_URL,
    });
  });
});

describe('MCP replies', () => {
  const reply = { jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: '{"success":true,"rows":[{"a":1}],"truncated":false}' }] } };

  it('reads a plain JSON reply and a server-sent event stream alike', () => {
    expect(parseMcpResponse('application/json', JSON.stringify(reply), 2)).toEqual(reply);
    const sse = `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress' })}\n\nevent: message\ndata: ${JSON.stringify(reply)}\n\n`;
    expect(parseMcpResponse('text/event-stream; charset=utf-8', sse, 2)).toEqual(reply);
    expect(parseMcpResponse('application/json', JSON.stringify(reply), 3)).toBeNull();
  });

  it('takes the tool payload from structured content or the text block, and refuses a tool error', () => {
    expect(toolPayload(reply.result)).toEqual({ success: true, rows: [{ a: 1 }], truncated: false });
    expect(toolPayload({ structuredContent: { rows: [] }, content: [] })).toEqual({ rows: [] });
    expect(() => toolPayload({ isError: true, content: [{ type: 'text', text: 'not allowed' }] })).toThrow('not allowed');
    expect(dataRows({ success: true, rows: [{ a: 1 }], truncated: true })).toEqual({ rows: [{ a: 1 }], truncated: true });
    expect(() => dataRows({ success: false, error: 'bad query' })).toThrow('bad query');
  });
});

describe('weeks', () => {
  it('reads Monday-to-Sunday UTC weeks ending with the current one, oldest first', () => {
    const weeks = syncWeeks(new Date('2026-09-30T15:00:00Z'), 3);
    expect(weeks.map(w => w.weekStart)).toEqual(['2026-09-14', '2026-09-21', '2026-09-28']);
    expect(weeks[2]).toMatchObject({ from: '2026-09-28T00:00:00.000Z', to: '2026-10-04T23:59:59.999Z' });
    expect(syncWeeks(new Date('2026-09-28T00:00:00Z'), 1)[0].weekStart).toBe('2026-09-28');
    expect(syncWeeks(new Date('2026-10-04T23:59:00Z'), 1)[0].weekStart).toBe('2026-09-28');
  });

  it('keys a week by its UTC Monday, whatever the reader\'s clock says', () => {
    // Sunday 23:30 in UTC-7 is Monday 06:30 in UTC: the new week.
    expect(utcWeekStart(new Date('2026-09-27T23:30:00-07:00'))).toBe('2026-09-28');
    expect(utcWeekStart(new Date('2026-09-28T00:10:00Z'))).toBe('2026-09-28');
    expect(utcWeekStart(new Date('2026-09-27T23:59:59Z'))).toBe('2026-09-21');
  });

  it('reads all 13 weeks when the ledger is missing one, and the routine 5 when it holds them all', () => {
    const now = new Date('2026-09-30T15:00:00Z');
    const all = syncWeeks(now, FIRST_SYNC_WEEKS).map(w => w.weekStart);
    expect(weeksToRead(now, all)).toBe(ROUTINE_SYNC_WEEKS);
    expect(weeksToRead(now, [])).toBe(FIRST_SYNC_WEEKS);
    // Any week the routine read would not reach, oldest or in the middle.
    expect(weeksToRead(now, all.slice(1))).toBe(FIRST_SYNC_WEEKS);
    expect(weeksToRead(now, all.filter(w => w !== all[6]))).toBe(FIRST_SYNC_WEEKS);
    // A new week's first sync reads it anyway, so its absence is no gap.
    expect(weeksToRead(now, all.slice(0, -1))).toBe(ROUTINE_SYNC_WEEKS);
  });

  it('re-reads an older week while its people are still in sequences, at most the 8 older weeks of the last 13', () => {
    const now = new Date('2026-09-30T15:00:00Z');
    const all = syncWeeks(now, FIRST_SYNC_WEEKS).map(w => w.weekStart);
    const older = olderSyncWeeks(now);
    expect(older).toEqual(all.slice(0, FIRST_SYNC_WEEKS - ROUTINE_SYNC_WEEKS));
    expect(MAX_UNSETTLED_REREAD_WEEKS).toBe(8);
    // Settled: the routine five.
    expect(weeksToSync(now, ROUTINE_SYNC_WEEKS).map(w => w.weekStart)).toEqual(all.slice(-ROUTINE_SYNC_WEEKS));
    // An older week still settling joins them, in order.
    expect(weeksToSync(now, ROUTINE_SYNC_WEEKS, [older[0]]).map(w => w.weekStart)).toEqual([older[0], ...all.slice(-ROUTINE_SYNC_WEEKS)]);
    // Every older week settling: all 13, never more; a week past the 13 is never read again.
    expect(weeksToSync(now, ROUTINE_SYNC_WEEKS, [...older, '2026-01-05'])).toHaveLength(FIRST_SYNC_WEEKS);
    // A first sync or a gap reads all 13 anyway.
    expect(weeksToSync(now, FIRST_SYNC_WEEKS)).toEqual(syncWeeks(now, FIRST_SYNC_WEEKS));
  });

  it('filters outreach by enrollment time inside the week, optionally by status', () => {
    const week = syncWeeks(new Date('2026-09-30T15:00:00Z'), 1)[0];
    expect(outreachQuery(week).filters).toEqual([{ field: 'sequence_runs.createdAt', op: 'between', values: [week.from, week.to] }]);
    expect(outreachQuery(week, ['active']).filters[1]).toEqual({ field: 'sequence_runs.status', op: 'in', values: ['active'] });
  });
});

describe('weekly totals', () => {
  const week = syncWeeks(new Date('2026-09-22T12:00:00Z'), 1)[0];
  const team = teamOf([
    { document_id: 'u-ezra', displayName: 'Ezra Underwood', email: 'Ezra.Underwood@example.test' },
    { document_id: 'u-philippa', displayName: 'Philippa Dunleavy', email: 'philippa@example.test' },
    { document_id: 'u-juno', displayName: 'Juno N', email: 'juno@example.test' },
  ]);
  // The shape Juicebox returns for outreachQuery (field names as it sends them).
  const outreach = [
    { ownerId: 'u-ezra', approvedBy: null, document_id: 'u-ezra', status: 'active', threadStatus: null, sequenceRunCount: 9 },
    { ownerId: 'u-ezra', approvedBy: null, document_id: 'u-ezra', status: 'finished_reply', threadStatus: 'positive_response', sequenceRunCount: 2 },
    { ownerId: 'agent', approvedBy: 'u-philippa', document_id: 'u-philippa', status: 'finished_reply', threadStatus: 'scheduling', sequenceRunCount: 2 },
    { ownerId: 'agent', approvedBy: 'u-philippa', document_id: 'u-philippa', status: 'finished_no_reply', threadStatus: null, sequenceRunCount: 49 },
    { ownerId: 'agent', approvedBy: null, document_id: 'u-juno', status: 'active', threadStatus: null, sequenceRunCount: 103 },
    { ownerId: 'agent', approvedBy: null, document_id: 'u-juno', status: 'finished_reply', threadStatus: 'negative_response', sequenceRunCount: 2 },
    { ownerId: 'agent', approvedBy: null, document_id: 'u-juno', status: 'finished_meeting_booked', threadStatus: 'positive_response', sequenceRunCount: 1 },
    { ownerId: 'agent', approvedBy: null, document_id: null, status: 'bounced', threadStatus: null, sequenceRunCount: 3 },
    { ownerId: 'u-ezra', approvedBy: null, document_id: 'u-ezra', status: 'cancelled', threadStatus: null, sequenceRunCount: 4 },
  ];
  const rows = buildWeekRows(week, outreach, [
    { user_id: 'u-ezra', activity_type: 'view', uniqueContactCount: 103 },
    { user_id: 'u-ezra', activity_type: 'export', uniqueContactCount: 77 },
  ], [{ userId: 'u-ezra', searchCount: 12 }], team);
  const find = (key: string, by: string) => rows.find(r => r.recruiter_key === key && r.enrolled_by === by);

  it('credits a recruiter for the people they enrolled, with each outcome counted once', () => {
    expect(find('u-ezra', 'recruiter')).toMatchObject({
      week_start: '2026-09-21', recruiter_email: 'ezra.underwood@example.test', recruiter_name: 'Ezra Underwood',
      contacted: 15, replied: 2, interested: 2, still_running: 9, no_reply: 0, bounced: 0,
    });
  });

  it('credits an agent\'s approved leads to the approver', () => {
    expect(find('u-philippa', 'agent_approved')).toMatchObject({ contacted: 51, replied: 2, scheduling: 2, no_reply: 49 });
  });

  it('credits auto-approved agent leads to the project owner, marked as such, and keeps an ownerless project', () => {
    expect(find('u-juno', 'agent_auto')).toMatchObject({ contacted: 106, replied: 3, not_interested: 2, interested: 1, meetings_booked: 1, still_running: 103 });
    expect(find('', 'agent_auto')).toMatchObject({ contacted: 3, bounced: 3, recruiter_name: null });
  });

  it('keeps searches, profiles viewed and exports on a row of their own', () => {
    expect(find('u-ezra', 'n/a')).toMatchObject({ contacted: 0, searches: 12, profiles_viewed: 103, exported: 77 });
  });
});
