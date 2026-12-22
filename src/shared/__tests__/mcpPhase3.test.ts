/**
 * Phase 3 of the MCP filters plan (§8b): saved-view patches, the filters an
 * ask question carries in its own words, and the live Leader View share row
 * built from the snapshot.
 */
import { UserRole, type Requisition, type User } from '../../productivity-dashboard/types/entities';
import { sanitizeLeaderSharePayload } from '../reportSharePolicy';
import {
  TIME_PHRASE_RULES, buildLeaderShareInsert, cleanScopeInput, mergeViewIntoInput, parseAskScope, validateViewName, viewDeletePatch, viewsFrom, viewsPatch,
} from '../mcpPhase3';
import type { ScopeLike } from '../mcpQueries';
import { FIXTURE_NOW, HM_BASTIAN, HM_ODILE, REC_ONE, mcpQueriesFixture } from './mcpQueriesFixture';

const NOW = new Date('2026-10-14T18:00:00Z'); // a Wednesday
const ORG = '10000000-0000-0000-0000-00000000000a';
const ORG_B = '10000000-0000-0000-0000-00000000000b';

const user = (user_id: string, name: string, role: UserRole, email: string | null): User => ({
  user_id, name, role, email, team: null, manager_user_id: null, recruiter_status: 'active' as User['recruiter_status'],
});

const USERS: User[] = [
  user('gh-hm-1', 'Odile Whitfield', UserRole.HiringManager, 'odile@acme.test'),
  user('gh-recruiter-1', 'Odile Whitfield', UserRole.Recruiter, 'odile@acme.test'),
  user('gh-hm-2', 'Bastian Ferraro', UserRole.HiringManager, 'bastian@acme.test'),
  user('gh-hm-3', 'Desmond Okafor', UserRole.HiringManager, 'desmond@acme.test'),
  user('gh-recruiter-7', 'Ana Ruiz', UserRole.Recruiter, 'ana@acme.test'),
  user('gh-hm-8', 'Pat Lee', UserRole.HiringManager, 'pat1@acme.test'),
  user('gh-hm-9', 'Pat Lee', UserRole.HiringManager, 'pat2@acme.test'),
  user('gh-hm-unknown', 'Unassigned', UserRole.HiringManager, null),
];

const req = (req_id: string, extra: Partial<Requisition> = {}): Requisition => ({
  req_id, req_title: 'Engineer', function: 'Engineering', job_family: null, level: null, location_type: 'Remote' as Requisition['location_type'],
  location_region: 'US', location_city: null, comp_band_min: null, comp_band_max: null, opened_at: new Date('2026-01-05T00:00:00Z'),
  closed_at: null, status: 'Open' as Requisition['status'], hiring_manager_id: 'gh-hm-1', recruiter_id: 'gh-recruiter-7', ...extra,
} as Requisition);

const REQS: Requisition[] = [
  req('gh-job-100', { cost_center: 'CC-ENG' }),
  req('gh-job-200', { function: 'Sales', cost_center: 'CC-SALES', hiring_manager_id: 'gh-hm-2' }),
];

const ctx = { users: USERS, requisitions: REQS, now: NOW, timezone: 'UTC' };

describe('saved views', () => {
  test('validateViewName accepts plain names and rejects the rest', () => {
    expect(validateViewName('exec-team-view')).toEqual({ ok: true, name: 'exec-team-view' });
    expect(validateViewName('  My View 2 ')).toEqual({ ok: true, name: 'My View 2' });
    expect(validateViewName('')).toMatchObject({ ok: false });
    expect(validateViewName('a'.repeat(61))).toMatchObject({ ok: false });
    expect(validateViewName('bad/name')).toMatchObject({ ok: false });
    expect(validateViewName(42)).toMatchObject({ ok: false });
  });

  test('cleanScopeInput keeps only scope keys with real values', () => {
    expect(cleanScopeInput({ hiring_managers: ['Odile Whitfield', ' ', 7], include_reports: true, recruiters: [], start_date: ' 2026-01-01 ', bogus: 1, period: '' }))
      .toEqual({ hiring_managers: ['Odile Whitfield'], include_reports: true, start_date: '2026-01-01' });
    expect(cleanScopeInput(null)).toEqual({});
    expect(cleanScopeInput({ include_reports: false })).toEqual({});
  });

  test('viewsPatch re-sends the whole mcp_views object with one view upserted, other orgs untouched', () => {
    const existing = { ai_enabled: true, mcp_views: { [ORG_B]: { old: { filters: { recruiters: ['Ana Ruiz'] }, saved_at: '2026-01-01T00:00:00.000Z' } } } };
    const patch = viewsPatch(existing, ORG, 'exec-team-view', { hiring_managers: ['Odile Whitfield', 'Desmond Okafor', 'Bastian Ferraro'], include_reports: true }, NOW);
    expect(Object.keys(patch)).toEqual(['mcp_views']);
    expect(patch.mcp_views[ORG_B].old.filters).toEqual({ recruiters: ['Ana Ruiz'] });
    expect(patch.mcp_views[ORG]['exec-team-view']).toEqual({
      name: 'exec-team-view',
      filters: { hiring_managers: ['Odile Whitfield', 'Desmond Okafor', 'Bastian Ferraro'], include_reports: true },
      saved_at: NOW.toISOString(),
    });
    // Saving again replaces the view in place.
    const again = viewsPatch({ mcp_views: patch.mcp_views }, ORG, 'exec-team-view', { recruiters: ['Ana Ruiz'] }, new Date('2026-10-15T00:00:00Z'));
    expect(again.mcp_views[ORG]['exec-team-view'].filters).toEqual({ recruiters: ['Ana Ruiz'] });
    expect(Object.keys(again.mcp_views[ORG])).toEqual(['exec-team-view']);
    // A case variant replaces the stored view: one view, under the new spelling.
    const lower = viewsPatch({}, ORG, 'team-west', { departments: ['Sales'] }, NOW);
    const variant = viewsPatch({ mcp_views: { ...lower.mcp_views, [ORG_B]: existing.mcp_views[ORG_B] } }, ORG, 'Team-West', { recruiters: ['Ana Ruiz'] }, new Date('2026-10-16T00:00:00Z'));
    expect(Object.keys(variant.mcp_views[ORG])).toEqual(['Team-West']);
    expect(variant.mcp_views[ORG]['Team-West'].filters).toEqual({ recruiters: ['Ana Ruiz'] });
    expect(variant.mcp_views[ORG_B].old).toBeDefined();
  });

  test('viewsFrom lists one organization newest first; viewDeletePatch removes one and says whether it existed', () => {
    const prefs = {
      mcp_views: {
        [ORG]: {
          a: { filters: { recruiters: ['Ana Ruiz'] }, saved_at: '2026-10-01T00:00:00.000Z' },
          b: { filters: { departments: ['Sales'] }, saved_at: '2026-10-05T00:00:00.000Z' },
        },
        [ORG_B]: { c: { filters: {}, saved_at: '2026-10-09T00:00:00.000Z' } },
      },
    };
    expect(viewsFrom(prefs, ORG).map(v => v.name)).toEqual(['b', 'a']);
    expect(viewsFrom(prefs, 'nope')).toEqual([]);
    expect(viewsFrom({ mcp_views: 'garbage' }, ORG)).toEqual([]);
    const del = viewDeletePatch(prefs, ORG, 'a');
    expect(del.removed).toBe(true);
    expect(Object.keys(del.patch.mcp_views[ORG])).toEqual(['b']);
    expect(del.patch.mcp_views[ORG_B].c).toBeDefined();
    expect(viewDeletePatch(prefs, ORG, 'zzz').removed).toBe(false);
    expect(viewDeletePatch(prefs, ORG, 'zzz').name).toBe('zzz');
    // Any case finds the stored key, as every lookup does.
    const mixed = viewDeletePatch(prefs, ORG, 'B');
    expect(mixed.removed).toBe(true);
    expect(mixed.name).toBe('b');
    expect(Object.keys(mixed.patch.mcp_views[ORG])).toEqual(['a']);
    // Two spellings stored before names were case-insensitive: the exact one is removed, not the first found.
    const twoSpellings = { mcp_views: { [ORG]: { 'team-west': { filters: {}, saved_at: '2026-10-01T00:00:00.000Z' }, 'Team-West': { filters: {}, saved_at: '2026-10-02T00:00:00.000Z' } } } };
    const exact = viewDeletePatch(twoSpellings, ORG, 'Team-West');
    expect(exact.name).toBe('Team-West');
    expect(Object.keys(exact.patch.mcp_views[ORG])).toEqual(['team-west']);
  });

  test('mergeViewIntoInput: explicit keys win; dates and period displace each other', () => {
    const view = { hiring_managers: ['Odile Whitfield'], include_reports: true, period: 'last_365d' as const };
    expect(mergeViewIntoInput(view, {})).toEqual(view);
    expect(mergeViewIntoInput(view, { hiring_managers: ['Bastian Ferraro'] })).toEqual({ ...view, hiring_managers: ['Bastian Ferraro'] });
    expect(mergeViewIntoInput(view, { start_date: '2026-09-01', end_date: '2026-09-30' })).toEqual({ hiring_managers: ['Odile Whitfield'], include_reports: true, start_date: '2026-09-01', end_date: '2026-09-30' });
    expect(mergeViewIntoInput({ start_date: '2026-01-01', end_date: '2026-01-31' }, { period: 'last_90d' })).toEqual({ period: 'last_90d' });
  });
});

describe('parseAskScope', () => {
  test("funnel for Bastian's org last 4 weeks → Bastian with reports, four Monday weeks", () => {
    const out = parseAskScope("funnel for Bastian's org last 4 weeks", ctx);
    expect(out.input.hiring_managers).toEqual(['gh-hm-2']);
    expect(out.input.include_reports).toBe(true);
    expect(out.parsed.people).toEqual([{ text: "Bastian's", matched_id_kind: 'hiring_manager', ids: ['gh-hm-2'] }]);
    // Wednesday 2026-10-14: this week's Monday is 10-12; four weeks back starts Monday 09-21.
    expect(out.input.start_date).toBe('2026-09-21');
    expect(out.input.end_date).toBe('2026-10-14');
    expect(out.parsed.date_range?.phrase).toBe('last 4 weeks');
    expect(out.remainder).toBe('funnel');
  });

  test('offers for Engineering last month → department and the previous calendar month', () => {
    const out = parseAskScope('offers for Engineering last month', ctx);
    expect(out.input.departments).toEqual(['Engineering']);
    expect(out.input.start_date).toBe('2026-09-01');
    expect(out.input.end_date).toBe('2026-09-30');
    expect(out.input.hiring_managers).toBeUndefined();
    expect(out.remainder).toBe('offers');
  });

  test('a full name resolves both of a person\'s records into the right kind; a recruiter goes to recruiters', () => {
    const odile = parseAskScope('what is on fire for Odile Whitfield', ctx);
    expect(odile.input.hiring_managers).toEqual(['gh-hm-1']);
    expect(odile.input.recruiters).toBeUndefined();
    expect(odile.input.include_reports).toBeUndefined();
    const ana = parseAskScope('how is Ana Ruiz doing this quarter', ctx);
    expect(ana.input.recruiters).toEqual(['gh-recruiter-7']);
    expect(ana.input.start_date).toBe('2026-10-01');
    expect(ana.input.end_date).toBe('2026-10-14');
  });

  test('"Odile Whitfield team" and "Desmond Okafor\'s reports" turn on include_reports', () => {
    expect(parseAskScope('open roles in Odile Whitfield team', ctx).input.include_reports).toBe(true);
    expect(parseAskScope("hires in Desmond Okafor's reports this year", ctx).input).toMatchObject({ hiring_managers: ['gh-hm-3'], include_reports: true, start_date: '2026-01-01' });
  });

  test('plain questions parse nothing', () => {
    const out = parseAskScope('what is on fire', ctx);
    expect(out.input).toEqual({});
    expect(out.parsed).toEqual({ people: [], include_reports: false, departments: [] });
    expect(out.remainder).toBe('what is on fire');
    expect(parseAskScope('How many hires did we make?', ctx).input).toEqual({});
  });

  test('a misspelled surname within one edit resolves; a shared name is left alone', () => {
    expect(parseAskScope('funnel for Bastian Ferrarro', ctx).input.hiring_managers).toEqual(['gh-hm-2']);
    const pat = parseAskScope('offers for Pat Lee', ctx);
    expect(pat.input.hiring_managers).toBeUndefined();
    expect(pat.parsed.people).toEqual([]);
    expect(pat.remainder).toContain('Pat Lee');
    expect(parseAskScope('offers for Zed Nobody', ctx).input).toEqual({});
  });

  test('time phrases: last 10 days, last week, last quarter, year to date, a month name', () => {
    expect(parseAskScope('hires last 10 days', ctx).input).toEqual({ start_date: '2026-10-04', end_date: '2026-10-14' });
    expect(parseAskScope('screens last week', ctx).input).toEqual({ start_date: '2026-10-05', end_date: '2026-10-11' });
    expect(parseAskScope('offers last quarter', ctx).input).toEqual({ start_date: '2026-07-01', end_date: '2026-09-30' });
    expect(parseAskScope('hires year to date', ctx).input).toEqual({ start_date: '2026-01-01', end_date: '2026-10-14' });
    expect(parseAskScope('hires in March', ctx).input).toEqual({ start_date: '2026-03-01', end_date: '2026-03-31' });
    expect(parseAskScope('hires in November', ctx).input).toEqual({ start_date: '2025-11-01', end_date: '2025-11-30' });
    expect(parseAskScope('hires last 2 months', ctx).input).toEqual({ start_date: '2026-08-01', end_date: '2026-10-14' });
  });

  test('the organization timezone decides today', () => {
    // 2026-10-14T06:30Z is still 2026-10-13 in Los Angeles.
    const la = parseAskScope('hires this week', { ...ctx, now: new Date('2026-10-14T06:30:00Z'), timezone: 'America/Los_Angeles' });
    expect(la.input).toEqual({ start_date: '2026-10-12', end_date: '2026-10-13' });
  });

  test('never lists names it did not match and never throws', () => {
    const out = parseAskScope('for Zed Nobody and Pat Lee', ctx);
    expect(JSON.stringify(out.parsed)).not.toContain('Pat Lee');
    expect(JSON.stringify(out.parsed)).not.toContain('Zed');
    expect(() => parseAskScope('', ctx)).not.toThrow();
    expect(() => parseAskScope('((( weird [[ input', { ...ctx, users: [], requisitions: [] })).not.toThrow();
  });
});

describe('buildLeaderShareInsert', () => {
  const rows = mcpQueriesFixture();
  const baseScope = (hiringManagerIds: string[]): ScopeLike => ({
    filters: { dateRange: { startDate: new Date('2026-07-01T00:00:00Z'), endDate: FIXTURE_NOW }, hiringManagerIds, useWeighted: false, normalizeByLoad: false },
    reqIds: null, hiringManagerIds, recruiterIds: [], showPeopleNames: false, timezone: 'UTC',
  });
  const random = (out: Uint8Array) => { for (let i = 0; i < out.length; i++) out[i] = (i * 7 + 3) % 256; };
  const options = { orgId: ORG, orgName: 'Acme', namesMasked: true, now: FIXTURE_NOW, userId: '20000000-0000-0000-0000-000000000001', random };

  test('builds a live leader-view row that passes the share policy, with a 43-char token and a 30-day expiry', () => {
    const result = buildLeaderShareInsert(rows, baseScope([HM_ODILE]), options);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.row.kind).toBe('leader-view');
    expect(result.row.organization_id).toBe(ORG);
    expect(result.row.created_by).toBe(options.userId);
    expect(result.row.token).toHaveLength(43);
    expect(result.row.token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(result.shareUrlPath).toBe(`/share/${result.row.token}`);
    expect(new Date(result.row.expires_at).getTime() - FIXTURE_NOW.getTime()).toBe(30 * 24 * 60 * 60 * 1000);
    expect(result.title).toMatch(/^Leader view — .* \(live\) · Acme$/);
    expect(() => sanitizeLeaderSharePayload(result.row.payload)).not.toThrow();
    expect(result.row.payload.mode).toBe('live');
    expect(result.row.payload.scope).toEqual({ rootId: null, depth: 'all', hiringManagerIds: [HM_ODILE], filters: null });
  });

  test('candidate ids never travel; names are pseudonyms when masked and real when not', () => {
    const masked = buildLeaderShareInsert(rows, baseScope([HM_ODILE, HM_BASTIAN]), options);
    expect(masked.ok).toBe(true);
    if (!masked.ok) return;
    const json = JSON.stringify(masked.row.payload);
    for (const c of rows.candidates) expect(json).not.toContain(c.candidate_id);
    expect(json).not.toMatch(/"candidateIds":\[[^\]]/);
    expect(json).not.toContain('Odile Example');
    expect(json).not.toContain('Rae Recruiter');
    expect(json).toMatch(/Person \d+/);
    const open = buildLeaderShareInsert(rows, baseScope([HM_ODILE, HM_BASTIAN]), { ...options, namesMasked: false });
    expect(open.ok).toBe(true);
    if (!open.ok) return;
    expect(JSON.stringify(open.row.payload)).toContain('Odile Example');
    expect(open.row.payload.namesMasked).toBe(false);
  });

  test('a scope with recruiters and a department keeps them in the live scope filters', () => {
    const scope: ScopeLike = { ...baseScope([HM_BASTIAN]), recruiterIds: [REC_ONE], filters: { ...baseScope([HM_BASTIAN]).filters, recruiterIds: [REC_ONE], functions: ['Engineering'] } };
    const result = buildLeaderShareInsert(rows, scope, { ...options, expiryDays: 7 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.row.payload.scope?.filters).toEqual({ functions: ['Engineering'], recruiterIds: [REC_ONE] });
    expect(new Date(result.row.expires_at).getTime() - FIXTURE_NOW.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
  });

  test('no hiring manager in scope is an error; a bad expiry is an error', () => {
    const none = buildLeaderShareInsert(rows, baseScope([]), options);
    expect(none).toMatchObject({ ok: false });
    if (!none.ok) expect(none.error).toMatch(/hiring manager/);
    const bad = buildLeaderShareInsert(rows, baseScope([HM_ODILE]), { ...options, expiryDays: 12 as unknown as 7 });
    expect(bad).toMatchObject({ ok: false });
  });
});

describe('parseAskScope time phrases (never a silent fallback)', () => {
  // Friday 2026-10-09 15:00Z: the current Monday week is 2026-10-05.
  const FRI = new Date('2026-10-09T15:00:00Z');
  const utc = { ...ctx, now: FRI, timezone: 'UTC' };
  const la = { ...ctx, now: FRI, timezone: 'America/Los_Angeles' };
  const range = (q: string, c = utc) => {
    const out = parseAskScope(q, c);
    return { start: out.input.start_date, end: out.input.end_date, phrase: out.parsed.date_range?.phrase, unparsed: out.unparsed_time };
  };

  test('explicit ranges in every common spelling', () => {
    expect(range('screens Sep 21 to Sep 27')).toMatchObject({ start: '2026-09-21', end: '2026-09-27', phrase: 'sep 21 to sep 27' });
    expect(range('screens September 21–27')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens September 21-27')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('Sep 21 - Sep 27, 2026 screens')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens 9/21 to 9/27')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens 2026-09-21 to 2026-09-27')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens between Sep 21 and Sep 27')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens from Sep 21 through Sep 27')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens Sep 21st to Sep 27th')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    // A date with no year is the most recent past occurrence: Nov 1-7 is last year.
    expect(range('hires Nov 1 to Nov 7')).toMatchObject({ start: '2025-11-01', end: '2025-11-07' });
    // A range that crosses a month boundary.
    expect(range('hires Sep 28 to Oct 4')).toMatchObject({ start: '2026-09-28', end: '2026-10-04' });
    for (const q of ['screens Sep 21 to Sep 27', 'screens 9/21 to 9/27']) expect(range(q).unparsed).toBeUndefined();
  });

  test('week of <date> is the Monday–Sunday week holding that date, capped at today', () => {
    expect(range('screens the week of September 21')).toMatchObject({ start: '2026-09-21', end: '2026-09-27', phrase: 'the week of september 21' });
    expect(range('screens week of Sep 23')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens week starting 9/21')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens week of Oct 7')).toMatchObject({ start: '2026-10-05', end: '2026-10-09' });
  });

  test('N weeks ago, the week before last, N days ago, yesterday, today', () => {
    expect(range('screens 2 weeks ago')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens two weeks ago')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens three weeks ago')).toMatchObject({ start: '2026-09-14', end: '2026-09-20' });
    expect(range('screens a week ago')).toMatchObject({ start: '2026-09-28', end: '2026-10-04' });
    expect(range('screens the week before last')).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens 3 days ago')).toMatchObject({ start: '2026-10-06', end: '2026-10-06' });
    expect(range('screens yesterday')).toMatchObject({ start: '2026-10-08', end: '2026-10-08' });
    expect(range('screens today')).toMatchObject({ start: '2026-10-09', end: '2026-10-09' });
  });

  test('last N weeks = the current partial week plus N-1 full weeks; last week = the last full week', () => {
    expect(range('screens last 6 weeks')).toMatchObject({ start: '2026-08-31', end: '2026-10-09' });
    expect(range('screens last 5 weeks')).toMatchObject({ start: '2026-09-07', end: '2026-10-09' });
    expect(range('screens last two weeks')).toMatchObject({ start: '2026-09-28', end: '2026-10-09' });
    expect(range('screens last week')).toMatchObject({ start: '2026-09-28', end: '2026-10-04' });
    expect(range('screens this week')).toMatchObject({ start: '2026-10-05', end: '2026-10-09' });
    expect(range('offers Q3 2026')).toMatchObject({ start: '2026-07-01', end: '2026-09-30' });
  });

  test('the same phrases in Los Angeles, where 15:00Z on Friday is still Friday', () => {
    expect(range('screens 2 weeks ago', la)).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens Sep 21 to Sep 27', la)).toMatchObject({ start: '2026-09-21', end: '2026-09-27' });
    expect(range('screens week of Oct 7', la)).toMatchObject({ start: '2026-10-05', end: '2026-10-09' });
    // Sunday 02:00Z is still Saturday in Los Angeles: "this week" ends Saturday there and Sunday in UTC.
    const sun = new Date('2026-10-11T02:00:00Z');
    expect(range('screens this week', { ...ctx, now: sun, timezone: 'America/Los_Angeles' })).toMatchObject({ start: '2026-10-05', end: '2026-10-10' });
    expect(range('screens this week', { ...ctx, now: sun, timezone: 'UTC' })).toMatchObject({ start: '2026-10-05', end: '2026-10-11' });
  });

  test('a time-like fragment the parser cannot read is reported, never a silent default', () => {
    expect(range('screens Sep 21st to the 27th')).toMatchObject({ start: undefined, end: undefined });
    expect(range('screens Sep 21st to the 27th').unparsed).toMatch(/sep 21/);
    expect(range('screens in the week before Thanksgiving').unparsed).toMatch(/week before/);
    expect(range('screens 14 weeks ago').start).toBe('2026-06-29');
    expect(range('screens next month').unparsed).toMatch(/next month/);
    expect(range('screens 13/45').unparsed).toMatch(/13\/45/);
  });

  test('questions without time words have no unparsed_time, and parsed ranges clear it', () => {
    for (const q of ['what is on fire', "funnel for Bastian's org", 'how many hires did we make?', 'weekly screens for Engineering', 'offers for Engineering last month']) {
      expect(parseAskScope(q, utc).unparsed_time).toBeUndefined();
    }
    expect(parseAskScope("funnel for Bastian's org last 4 weeks", utc)).toMatchObject({ input: { hiring_managers: ['gh-hm-2'], include_reports: true, start_date: '2026-09-14', end_date: '2026-10-09' } });
  });

  test('TIME_PHRASE_RULES states the rules in plain words', () => {
    expect(TIME_PHRASE_RULES.some(r => /last N weeks/.test(r) && /partial week/.test(r))).toBe(true);
    expect(TIME_PHRASE_RULES.some(r => /never the default window/.test(r))).toBe(true);
  });
});
