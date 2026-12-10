/**
 * reportShareService — what leaves the tenant when a report is shared.
 *
 * The link goes to someone with no PlatoVue login, so the payload is the
 * security boundary: new-hire names must never be in it, candidate ids must
 * never be in it, and person names must be pseudonymised when privacy mode is
 * on. The rest of the suite covers the token, the expiry maths and the two
 * writes the client is allowed to make.
 */

import {
  buildHiringUpdateSharePayload,
  createHiringUpdateShare,
  generateShareToken,
  hiringUpdateShareTitle,
  listMyShares,
  reviveHiringUpdatePack,
  revokeShare,
  shareUrlFor,
  DEFAULT_SHARE_EXPIRY_DAYS,
  HIRING_UPDATE_KIND,
  SHARE_PAYLOAD_VERSION,
  type HiringUpdateSharePayload,
} from '../reportShareService';
import { sanitizeHiringUpdateSharePayload, sanitizeSharePayload } from '../../../shared/reportSharePolicy';
import { generatePseudonym } from '../../contexts/DataMaskingContext';
import type {
  RoleFilledRow,
  WeeklyHiringUpdatePack,
} from '../weeklyHiringUpdateService';

jest.mock('../../../lib/supabase', () => ({
  supabase: { from: jest.fn(), auth: { getUser: jest.fn() } },
}));

// jsdom has no WebCrypto. The service deliberately uses
// crypto.getRandomValues (a share token must be unguessable), so the test
// environment supplies one.
beforeAll(() => {
  if (!(globalThis as { crypto?: Crypto }).crypto?.getRandomValues) {
    Object.defineProperty(globalThis, 'crypto', {
      value: {
        getRandomValues: (arr: Uint8Array) => {
          for (let i = 0; i < arr.length; i++) arr[i] = (i * 37 + 11) % 256;
          return arr;
        },
      },
      configurable: true,
    });
  }
});

// ===== FIXTURES =====

const WEEK_START = new Date('2026-08-30T00:00:00.000Z');
const WEEK_END = new Date('2026-09-05T23:59:59.999Z');

/**
 * A hire as the signed-in report holds it: ids only, no name field. The stray
 * `newHireName` is a canary — the field left `RoleFilledRow`, but a stale
 * caller could still spread one in, and the allow-list must drop it.
 */
function row(overrides: Partial<RoleFilledRow> = {}): RoleFilledRow {
  return {
    candidateId: 'gh-app-99887766',
    atsCandidateId: '10000001',
    reqId: 'gh-job-1234',
    reqNumber: 'JR100',
    reqTitle: 'Director, Direct Procurement',
    hiringManagerName: 'Hiring Manager Beta',
    recruiterName: 'Dana Recruiter',
    newHireName: 'Candidate Gamma',
    kind: 'New',
    hiredAt: new Date('2026-08-31T12:00:00.000Z'),
    ...overrides,
  } as RoleFilledRow;
}

function makePack(rows: RoleFilledRow[] = [row()]): WeeklyHiringUpdatePack {
  return {
    generatedAt: new Date('2026-09-08T09:00:00.000Z'),
    window: {
      asOf: new Date('2026-09-08T09:00:00.000Z'),
      lastWeekStart: WEEK_START,
      lastWeekEnd: WEEK_END,
      thisWeekStart: new Date('2026-09-06T00:00:00.000Z'),
      lastWeekLabel: 'Aug 30 – Sep 5',
    },
    hires: {
      monthly: [{ month: '2026-08', label: 'Aug 2026', hires: 2 }],
      lastClosedMonth: null,
      sinceAnchor: null,
      weekly: [{ weekStart: WEEK_START, label: 'Aug 30', hires: 2, isRecord: true }],
      recordWeek: { weekStart: WEEK_START, label: 'Aug 30', hires: 2, weeksCompared: 26 },
      lastWeek: 2,
      thisWeekToDate: 1,
    },
    activity: { recruiterScreens: 4, teamScreens: 3, interviews: 2, applicationsReceived: null },
    rolesFilled: {
      total: rows.length,
      rows,
      groups: [{ kind: 'New', label: 'New positions', count: rows.length, rows }],
    },
    offers: {
      liveNow: 3,
      weeksCompared: 26,
      maxPriorWeeks: 5,
      maxPriorWeekStart: new Date('2026-07-05T00:00:00.000Z'),
      isHighestInWindow: false,
      unplaceableOffers: 0,
    },
    pipelinePushes: [],
    narrative: {
      month: null,
      sinceAnchor: null,
      recordWeek: null,
      week: 'Last week closed at 2 hires. This week is at 1 so far.',
      activity: 'Last week: 4 recruiter screens, 3 team screens, 2 interviews, — applications received.',
      offers: 'Offers out: 3 live now, below the 26-week high of 5.',
    },
  };
}

// ===== TOKEN =====

describe('generateShareToken', () => {
  it('is 32 random bytes as base64url', () => {
    const token = generateShareToken();
    // 32 bytes → 43 base64 characters once the '=' padding is stripped.
    expect(token).toHaveLength(43);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('builds the share URL on the current origin', () => {
    expect(shareUrlFor('abc123')).toBe(`${window.location.origin}/share/abc123`);
  });
});

// ===== PAYLOAD SCRUBBING =====

describe('buildHiringUpdateSharePayload', () => {
  it('never carries a new-hire name or an ATS person id, masked or not', () => {
    for (const maskNames of [false, true]) {
      const payload = buildHiringUpdateSharePayload({ pack: makePack(), maskNames });
      const rows = [payload.pack.rolesFilled.rows[0], payload.pack.rolesFilled.groups[0].rows[0]];
      for (const r of rows) {
        // Allow-list: the key is absent, not nulled — a renderer has nothing to fall back on.
        expect('newHireName' in r).toBe(false);
        expect(r.atsCandidateId).toBeNull();
      }
      const json = JSON.stringify(payload);
      expect(json).not.toContain('Candidate Gamma');
      expect(json).not.toContain('10000001');
    }
  });

  it('replaces the candidate id with a positional key', () => {
    const payload = buildHiringUpdateSharePayload({ pack: makePack(), maskNames: false });
    expect(payload.pack.rolesFilled.rows[0].candidateId).toBe('row-1');
    expect(JSON.stringify(payload)).not.toContain('gh-app-99887766');
  });

  it('gives the same hire the same key in rows and in groups', () => {
    const payload = buildHiringUpdateSharePayload({ pack: makePack(), maskNames: false });
    expect(payload.pack.rolesFilled.groups[0].rows[0].candidateId).toBe(
      payload.pack.rolesFilled.rows[0].candidateId,
    );
  });

  it('keeps hiring manager and recruiter names when privacy mode is off', () => {
    const payload = buildHiringUpdateSharePayload({ pack: makePack(), maskNames: false });
    expect(payload.pack.rolesFilled.rows[0].hiringManagerName).toBe('Hiring Manager Beta');
    expect(payload.pack.rolesFilled.rows[0].recruiterName).toBe('Dana Recruiter');
    expect(payload.namesMasked).toBe(false);
  });

  it('pseudonymises person names with the same function the panel uses', () => {
    const payload = buildHiringUpdateSharePayload({ pack: makePack(), maskNames: true });
    expect(payload.pack.rolesFilled.rows[0].hiringManagerName).toBe(
      generatePseudonym('Hiring Manager Beta', 'name'),
    );
    expect(payload.namesMasked).toBe(true);
    expect(JSON.stringify(payload)).not.toContain('Hiring Manager Beta');
  });

  it('leaves an unnamed hiring manager null rather than inventing a pseudonym', () => {
    const payload = buildHiringUpdateSharePayload({
      pack: makePack([row({ hiringManagerName: null, recruiterName: null })]),
      maskNames: true,
    });
    expect(payload.pack.rolesFilled.rows[0].hiringManagerName).toBeNull();
    expect(payload.pack.rolesFilled.rows[0].recruiterName).toBeNull();
  });

  it('keeps the job title, req number and every number', () => {
    const payload = buildHiringUpdateSharePayload({ pack: makePack(), maskNames: true });
    expect(payload.pack.rolesFilled.rows[0].reqTitle).toBe('Director, Direct Procurement');
    expect(payload.pack.rolesFilled.rows[0].reqNumber).toBe('JR100');
    expect(payload.pack.hires.lastWeek).toBe(2);
    expect(payload.pack.offers.liveNow).toBe(3);
    expect(payload.version).toBe(SHARE_PAYLOAD_VERSION);
    expect(payload.kind).toBe(HIRING_UPDATE_KIND);
  });

  it('serialises Dates to ISO strings and revives them unchanged', () => {
    const payload = buildHiringUpdateSharePayload({ pack: makePack(), maskNames: false });
    expect(typeof payload.pack.window.lastWeekStart).toBe('string');

    const revived = reviveHiringUpdatePack(payload.pack);
    expect(revived.window.lastWeekStart.getTime()).toBe(WEEK_START.getTime());
    expect(revived.hires.weekly[0].weekStart.getTime()).toBe(WEEK_START.getTime());
    expect(revived.hires.recordWeek?.weekStart.getTime()).toBe(WEEK_START.getTime());
    expect(revived.rolesFilled.rows[0].hiredAt.getTime()).toBe(
      new Date('2026-08-31T12:00:00.000Z').getTime(),
    );
    expect(revived.offers.maxPriorWeekStart?.getTime()).toBe(
      new Date('2026-07-05T00:00:00.000Z').getTime(),
    );
  });

  it('keeps a null date null through the round trip', () => {
    const pack = makePack();
    pack.offers.maxPriorWeekStart = null;
    const payload = buildHiringUpdateSharePayload({ pack, maskNames: false });
    expect(reviveHiringUpdatePack(payload.pack).offers.maxPriorWeekStart).toBeNull();
  });
});

// ===== WHAT THE READER IS SERVED =====
//
// The share function serves every kind through the allow-list in
// shared/reportSharePolicy.ts. What the client stores must come back through
// it as the same report, or the public page would render a different one.

describe('the served hiring update (shared/reportSharePolicy)', () => {
  it('revives to the same numbers, positional keys and no handle on the hire', () => {
    const payload = buildHiringUpdateSharePayload({ pack: makePack(), maskNames: false });
    const served = sanitizeSharePayload(HIRING_UPDATE_KIND, payload);
    expect(served.title).toBe('Weekly hiring update — week of Aug 30 – Sep 5');
    const revived = reviveHiringUpdatePack((served.payload as unknown as HiringUpdateSharePayload).pack);
    expect(revived.hires.lastWeek).toBe(2);
    expect(revived.hires.weekly[0].weekStart.getTime()).toBe(WEEK_START.getTime());
    expect(revived.offers.liveNow).toBe(3);
    expect(revived.rolesFilled.rows[0].reqTitle).toBe('Director, Direct Procurement');
    expect(revived.rolesFilled.rows[0].hiringManagerName).toBe('Hiring Manager Beta');
    expect(revived.rolesFilled.rows[0].candidateId).toBe('row-1');
    expect(revived.rolesFilled.groups[0].rows[0].candidateId).toBe('row-1');
    expect(revived.rolesFilled.rows[0].atsCandidateId).toBeNull();
    expect('newHireName' in revived.rolesFilled.rows[0]).toBe(false);
    expect(revived.rolesFilled.rows[0].hiredAt.getTime()).toBe(new Date('2026-08-31T12:00:00.000Z').getTime());
    expect(revived.narrative.week).toBe('Last week closed at 2 hires. This week is at 1 so far.');
    expect(JSON.stringify(served)).not.toContain('Candidate Gamma');
  });

  it('pseudonymises person names when the sender had privacy mode on', () => {
    const payload = buildHiringUpdateSharePayload({ pack: makePack(), maskNames: true });
    const served = JSON.stringify(sanitizeSharePayload(HIRING_UPDATE_KIND, payload));
    expect(served).not.toContain('Hiring Manager Beta');
    expect(served).not.toContain(generatePseudonym('Hiring Manager Beta', 'name'));
    expect(served).toContain('Person 1');
  });

  it('drops what the public page does not render, whatever a stored row carries', () => {
    const payload = buildHiringUpdateSharePayload({ pack: makePack(), maskNames: false }) as unknown as { pack: { rolesFilled: { rows: Record<string, unknown>[] } }; extra?: unknown };
    payload.pack.rolesFilled.rows[0].candidateId = 'synth_cand_candidate_gamma_gh-job-1234';
    payload.pack.rolesFilled.rows[0].atsCandidateId = '10000001';
    payload.pack.rolesFilled.rows[0].newHireName = 'Candidate Gamma';
    payload.pack.rolesFilled.rows[0].raw_source = 'Referral from candidate.gamma@example.test';
    payload.pack.rolesFilled.rows[0].rejection_reason = 'canary reason';
    payload.extra = { note: 'payload-private' };
    const served = JSON.stringify(sanitizeHiringUpdateSharePayload(payload));
    for (const secret of ['candidate_gamma', 'synth_cand_', '10000001', 'Candidate Gamma', 'candidate.gamma@example.test', 'canary reason', 'payload-private']) expect(served).not.toContain(secret);
  });

  it('refuses a kind with no public page and a payload that does not fit its kind', () => {
    expect(() => sanitizeSharePayload('exec-brief', buildHiringUpdateSharePayload({ pack: makePack() }))).toThrow();
    expect(() => sanitizeSharePayload('leader-view', buildHiringUpdateSharePayload({ pack: makePack() }))).toThrow();
  });
});

describe('the served hiring update carries outreach as team totals only', () => {
  const OK = {
    state: 'ok' as const, weekOf: '2026-08-31', contacted: 1012, priorWeeksCompared: 4, priorAvgContacted: 1236, changePct: -18,
    repliedSoFar: 94, positiveSoFar: 21, stillInSequences: 550, agentAuto: 610, agentAutoPct: 60, firstWeekSynced: false, mayBeIncomplete: false,
    recruiterScoped: false, note: null,
  };
  const LINE = 'Outreach (Juicebox): 1,012 people put into outreach last week, 18% below the 4-week average of 1,236.';
  const withOutreach = (outreach: Record<string, unknown>, line: string | null = LINE): WeeklyHiringUpdatePack => {
    const pack = makePack();
    return { ...pack, outreach, narrative: { ...pack.narrative, outreach: line } } as unknown as WeeklyHiringUpdatePack;
  };
  const serve = (pack: WeeklyHiringUpdatePack) =>
    sanitizeSharePayload(HIRING_UPDATE_KIND, buildHiringUpdateSharePayload({ pack })).payload as unknown as HiringUpdateSharePayload;

  it('passes the line and its org totals when the report showed it', () => {
    const revived = reviveHiringUpdatePack(serve(withOutreach(OK)).pack);
    expect(revived.outreach).toEqual(OK);
    expect(revived.narrative.outreach).toBe(LINE);
  });

  it('drops anything about a person, and the note, whatever a stored row carries', () => {
    const served = JSON.stringify(serve(withOutreach({
      ...OK, note: 'payload-private note', people: [{ name: 'Juno Noreno', email: 'juno@example.test', contacted: 400 }],
      recruiter_email: 'juno@example.test', recruiter_key: 'jb-juno',
    })));
    for (const secret of ['payload-private note', 'Juno', 'juno@example.test', 'jb-juno', '"people":', 'recruiter_']) expect(served).not.toContain(secret);
    expect(served).toContain('"note":null');
  });

  it('passes no outreach, and no line, when a Recruiters filter narrowed it to people\'s own counts', () => {
    const { recruiterScoped: _team, ...unscoped } = OK;
    for (const outreach of [{ ...OK, recruiterScoped: true }, unscoped]) {
      const payload = serve(withOutreach(outreach, LINE));
      expect('outreach' in (payload.pack as object)).toBe(false);
      expect('outreach' in payload.pack.narrative).toBe(false);
      expect(JSON.stringify(payload)).not.toContain('Juicebox');
    }
  });

  it('passes no outreach, and no line, unless the state is ok', () => {
    for (const state of ['filtered_out', 'unavailable', 'not_connected']) {
      const payload = serve(withOutreach({ ...OK, state, note: 'Juicebox outreach has no role, so Business unit does not narrow it.' }, LINE));
      expect('outreach' in (payload.pack as object)).toBe(false);
      expect('outreach' in payload.pack.narrative).toBe(false);
      expect(JSON.stringify(payload)).not.toContain('Juicebox');
    }
  });

  it('serves a link made before outreach existed exactly as before', () => {
    const payload = serve(makePack());
    expect(JSON.stringify(payload)).not.toContain('outreach');
    const revived = reviveHiringUpdatePack(payload.pack);
    expect(revived.narrative).toEqual(makePack().narrative);
    expect(revived.outreach).toBeUndefined();
  });
});

describe('hiringUpdateShareTitle', () => {
  it('names the week and the org', () => {
    expect(hiringUpdateShareTitle(makePack(), 'Contoso Ltd')).toBe(
      'Weekly hiring update — week of Aug 30 – Sep 5 · Contoso Ltd',
    );
  });
});

// ===== WRITES =====

describe('createHiringUpdateShare', () => {
  const OrigDate = Date;

  function mockClient(overrides: { insertResult?: unknown } = {}) {
    const single = jest.fn().mockResolvedValue({ data: { id: 'share-1' }, error: null });
    const select = jest.fn(() => ({ single }));
    const insert = jest.fn(() => ({ select }));
    const from = jest.fn(() => ({ insert, ...(overrides.insertResult ?? {}) }));
    const { supabase } = require('../../../lib/supabase');
    supabase.from = from;
    supabase.auth.getUser = jest.fn().mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    return { from, insert, select, single };
  }

  afterEach(() => {
    global.Date = OrigDate;
  });

  it('writes one org-scoped row with the scrubbed payload', async () => {
    const { from, insert } = mockClient();
    const result = await createHiringUpdateShare({
      pack: makePack(),
      organizationId: 'org-1',
      orgName: 'Contoso Ltd',
      expiresInDays: 30,
      maskNames: false,
    });

    expect(from).toHaveBeenCalledWith('report_shares');
    const written = insert.mock.calls[0][0] as Record<string, unknown>;
    expect(written.organization_id).toBe('org-1');
    expect(written.created_by).toBe('user-1');
    expect(written.kind).toBe(HIRING_UPDATE_KIND);
    expect(String(written.token)).toHaveLength(43);
    expect(JSON.stringify(written.payload)).not.toContain('Candidate Gamma');
    expect(result.url).toBe(`${window.location.origin}/share/${written.token}`);
    expect(result.id).toBe('share-1');
  });

  it('expires the link exactly N days out', async () => {
    const { insert } = mockClient();
    const before = Date.now();
    const result = await createHiringUpdateShare({
      pack: makePack(),
      organizationId: 'org-1',
      expiresInDays: 7,
    });
    const written = insert.mock.calls[0][0] as { expires_at: string };
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    expect(result.expiresAt.getTime() - before).toBeGreaterThanOrEqual(sevenDays - 1000);
    expect(result.expiresAt.getTime() - before).toBeLessThanOrEqual(sevenDays + 5000);
    expect(new Date(written.expires_at).getTime()).toBe(result.expiresAt.getTime());
  });

  it('defaults to 30 days', async () => {
    const { insert } = mockClient();
    const before = Date.now();
    await createHiringUpdateShare({ pack: makePack(), organizationId: 'org-1' });
    const written = insert.mock.calls[0][0] as { expires_at: string };
    const days = (new Date(written.expires_at).getTime() - before) / (24 * 60 * 60 * 1000);
    expect(Math.round(days)).toBe(DEFAULT_SHARE_EXPIRY_DAYS);
  });

  it('refuses to share when nobody is signed in', async () => {
    mockClient();
    const { supabase } = require('../../../lib/supabase');
    supabase.auth.getUser = jest.fn().mockResolvedValue({ data: null, error: { message: 'no session' } });
    await expect(
      createHiringUpdateShare({ pack: makePack(), organizationId: 'org-1' }),
    ).rejects.toThrow(/signed in/i);
  });
});

describe('revokeShare', () => {
  it('sets revoked_at on that row and nothing else', async () => {
    const eq = jest.fn().mockResolvedValue({ error: null });
    const update = jest.fn(() => ({ eq }));
    const { supabase } = require('../../../lib/supabase');
    supabase.from = jest.fn(() => ({ update }));
    supabase.auth.getUser = jest.fn();

    await revokeShare('share-1');

    const patch = update.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(patch)).toEqual(['revoked_at']);
    expect(eq).toHaveBeenCalledWith('id', 'share-1');
  });

  it('surfaces the database message', async () => {
    const eq = jest.fn().mockResolvedValue({ error: { message: 'permission denied' } });
    const { supabase } = require('../../../lib/supabase');
    supabase.from = jest.fn(() => ({ update: jest.fn(() => ({ eq })) }));
    await expect(revokeShare('share-1')).rejects.toThrow('permission denied');
  });
});

describe('listMyShares', () => {
  it('returns the caller’s links, newest first, with a live flag', async () => {
    const rows = [
      {
        id: 's-live',
        title: 'Weekly hiring update',
        token: 'tok-live',
        created_at: '2026-09-01T00:00:00.000Z',
        expires_at: new Date(Date.now() + 86400000).toISOString(),
        revoked_at: null,
        view_count: 3,
      },
      {
        id: 's-revoked',
        title: 'Weekly hiring update',
        token: 'tok-revoked',
        created_at: '2026-08-01T00:00:00.000Z',
        expires_at: new Date(Date.now() + 86400000).toISOString(),
        revoked_at: '2026-08-02T00:00:00.000Z',
        view_count: 0,
      },
      {
        id: 's-expired',
        title: 'Weekly hiring update',
        token: 'tok-expired',
        created_at: '2026-07-01T00:00:00.000Z',
        expires_at: '2026-07-08T00:00:00.000Z',
        revoked_at: null,
        view_count: 9,
      },
    ];

    const eqCalls: Array<[string, string]> = [];
    const builder: Record<string, unknown> = {};
    builder.select = jest.fn(() => builder);
    builder.order = jest.fn(() => builder);
    builder.limit = jest.fn(() => builder);
    builder.eq = jest.fn((col: string, val: string) => {
      eqCalls.push([col, val]);
      return builder;
    });
    builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve);

    const { supabase } = require('../../../lib/supabase');
    supabase.from = jest.fn(() => builder);
    supabase.auth.getUser = jest.fn().mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });

    const result = await listMyShares(HIRING_UPDATE_KIND, 'org-1');

    expect(eqCalls).toContainEqual(['created_by', 'user-1']);
    expect(eqCalls).toContainEqual(['kind', HIRING_UPDATE_KIND]);
    expect(eqCalls).toContainEqual(['organization_id', 'org-1']);
    expect(result.map((r) => r.isLive)).toEqual([true, false, false]);
    expect(result[0].url).toBe(`${window.location.origin}/share/tok-live`);
    expect(result[2].viewCount).toBe(9);
  });
});
