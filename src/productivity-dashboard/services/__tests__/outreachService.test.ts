/**
 * outreachService — what the stored Juicebox weeks say for a window and the
 * master filters: UTC weeks, this week kept apart, unknown never 0, people
 * matched by email only with every list adding up, the filters that narrow
 * outreach and the ones that cannot, and one sentence per state.
 */
import {
  OUTREACH_LABELS,
  asOfLabel,
  buildOutreachSummary,
  matchOutreachPeople,
  outreachCopy,
  outreachFilterScope,
  outreachStatus,
  outreachWeeks,
  outreachWeekCompleteness,
  outreachWindowWeeks,
} from '../outreachService';
import { buildOutreachPackSection } from '../askOutreachPack';
import { outreachComparisonFinal } from '../weeklyOutreachLine';
import { UserRole, type User } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';
import type { OutreachSnapshot, OutreachStatusKind, OutreachWindow } from '../../types/outreach';
import type { JuiceboxConnection, SourcingActivityRow, SourcingWeekRow } from '../juiceboxIntegrationService';

// A Wednesday: this week began Monday Sep 28 (UTC).
const NOW = new Date('2026-09-30T15:00:00Z');
const SYNCED_AT = '2026-09-30T13:00:00Z';

const conn = (o: Partial<JuiceboxConnection> = {}): JuiceboxConnection => ({
  connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null, reauth_due_at: '2026-10-20T00:00:00Z', ...o,
});

const row = (o: Partial<SourcingActivityRow> = {}): SourcingActivityRow => ({
  week_start: '2026-09-21', recruiter_key: 'jb-juno', recruiter_email: 'juno@example.test', recruiter_name: 'Juno N', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
});

const ledger = (...weeks: string[]): SourcingWeekRow[] => weeks.map(week_start => ({ week_start, synced_at: SYNCED_AT, truncated: false }));

const snap = (o: Partial<OutreachSnapshot> = {}): OutreachSnapshot => ({
  orgId: 'org-1', available: true, connection: conn(), connectionError: null, rows: [], weeks: [],
  rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT, ...o,
});

const user = (o: Partial<User>): User => ({ user_id: 'u', name: 'Someone', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null, ...o } as User);

const FOUR: OutreachWindow = { kind: 'recent', count: 4 };
const filters = (o: Partial<MetricFilters> = {}): MetricFilters => ({
  dateRange: { startDate: new Date(2026, 7, 31), endDate: new Date(2026, 8, 27, 23, 59, 59, 999) }, useWeighted: false, normalizeByLoad: false, ...o,
});

const summarize = (snapshot: OutreachSnapshot, o: { window?: OutreachWindow; filters?: MetricFilters | null; users?: User[]; now?: Date } = {}) =>
  buildOutreachSummary({ snapshot, window: o.window ?? FOUR, filters: o.filters ?? null, users: o.users ?? [], now: o.now ?? NOW });

describe('weeks', () => {
  it('keys a range by the calendar days picked, whatever the reader\'s offset', () => {
    // The master range is local start of day to local end of day. Four whole
    // weeks, Monday Aug 3 to Sunday Aug 30, are those four weeks: in UTC-7 the
    // end is already Aug 31 in UTC, in UTC+10 the start is still Aug 2.
    const four = outreachWindowWeeks({ kind: 'range', dateRange: { startDate: new Date(2026, 7, 3), endDate: new Date(2026, 7, 30, 23, 59, 59, 999) } }, NOW);
    expect(four.complete).toEqual(['2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24']);
    const one = outreachWindowWeeks({ kind: 'range', dateRange: { startDate: new Date(2026, 8, 21), endDate: new Date(2026, 8, 27, 23, 59, 59, 999) } }, NOW);
    expect(one.complete).toEqual(['2026-09-21']);
    expect(one.current).toBeNull();
    // A range running into this week holds it as the current week, never a complete one.
    const running = outreachWindowWeeks({ kind: 'range', dateRange: { startDate: new Date(2026, 8, 21), endDate: new Date(2026, 8, 30, 23, 59, 59, 999) } }, NOW);
    expect(running).toEqual({ complete: ['2026-09-21'], current: '2026-09-28' });
  });

  it('keeps this week apart: never a complete week, never in totals', () => {
    const { complete, current } = outreachWindowWeeks(FOUR, NOW);
    expect(complete).toEqual(['2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21']);
    expect(current).toBe('2026-09-28');
    const summary = summarize(snap({
      rows: [row({ contacted: 5 }), row({ week_start: '2026-09-28', contacted: 999 })],
      weeks: ledger('2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28'),
    }));
    expect(summary.totals?.contacted).toBe(5);
    expect(summary.currentWeek).toMatchObject({ weekStart: '2026-09-28', current: true, state: 'synced' });
    expect(summary.currentWeek?.counts?.contacted).toBe(999);
    // A range that ends before this week has no current week.
    expect(summarize(snap(), { window: { kind: 'range', dateRange: filters().dateRange } }).currentWeek).toBeNull();
  });

  it('with the ledger: a synced week with no rows is 0, a week never read is unknown', () => {
    const summary = summarize(snap({ rows: [row({ contacted: 7 })], weeks: ledger('2026-09-14', '2026-09-21') }));
    const byWeek = Object.fromEntries(summary.weeks.map(w => [w.weekStart, w]));
    expect(byWeek['2026-09-14']).toMatchObject({ state: 'synced' });
    expect(byWeek['2026-09-14'].counts?.contacted).toBe(0);
    expect(byWeek['2026-09-07']).toMatchObject({ state: 'not_synced', counts: null });
    expect(summary.totals?.contacted).toBe(7);
    expect(summary.coverage).toMatchObject({ notSyncedWeeks: 2, notSyncedBeforeHistory: 2, firstWeek: '2026-09-14', ledger: true });
    expect(outreachWeeks(FOUR, NOW, snap({ weeks: ledger('2026-09-21') })).weeks.map(w => w.state)).toEqual(['not_synced', 'not_synced', 'not_synced', 'synced']);
  });

  it('without the ledger: only the routine weeks ending with the last sync count as synced, the rest unknown', () => {
    // Last sync Sep 30: the routine read covered Aug 31 to Sep 28. Aug 24 holds a row, so it was read too.
    const summary = summarize(snap({ weeks: null, rows: [row({ week_start: '2026-09-07', contacted: 3 }), row({ week_start: '2026-08-24', contacted: 2 })] }), { window: { kind: 'recent', count: 6 } });
    expect(summary.weeks.map(w => [w.weekStart, w.state, w.counts?.contacted ?? null])).toEqual([
      ['2026-08-17', 'not_synced', null],
      ['2026-08-24', 'synced', 2],
      ['2026-08-31', 'synced', 0],
      ['2026-09-07', 'synced', 3],
      ['2026-09-14', 'synced', 0],
      ['2026-09-21', 'synced', 0],
    ]);
    expect(summary.coverage.ledger).toBe(false);
    // A sync that found nothing still read its weeks: 0, not unknown.
    expect(summarize(snap({ weeks: null, rows: [] })).weeks.map(w => w.counts?.contacted ?? null)).toEqual([0, 0, 0, 0]);
    // Never synced: nothing is known.
    expect(summarize(snap({ weeks: null, rows: [], connection: conn({ last_synced_at: null }) })).totals).toBeNull();
  });

  it('gives no totals at all when no week in the window is synced', () => {
    const summary = summarize(snap({ weeks: [], rows: [] }));
    expect(summary.totals).toBeNull();
    expect(summary.weeks.every(w => w.counts === null)).toBe(true);
  });

  it('marks a capped week and counts it', () => {
    const weeks = ledger('2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21');
    weeks[2].truncated = true;
    const summary = summarize(snap({ weeks }));
    expect(summary.weeks.find(w => w.weekStart === '2026-09-14')?.truncated).toBe(true);
    expect(summary.coverage.truncatedWeeks).toBe(1);
    expect(outreachCopy.coverage(summary)).toContain('1 of these weeks passed Juicebox\'s 100-row limit and may be incomplete.');
  });
});

describe('totals and comparison', () => {
  const all = ledger('2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24', '2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21');

  it('never adds \'n/a\' rows to Put into outreach; they carry searches, views and exports', () => {
    const summary = summarize(snap({
      weeks: all,
      rows: [
        row({ contacted: 10, replied: 3, interested: 1, scheduling: 1, still_running: 4 }),
        row({ enrolled_by: 'agent_auto', contacted: 20, replied: 2 }),
        row({ enrolled_by: 'n/a', contacted: 50, replied: 50, searches: 9, profiles_viewed: 30, exported: 12 }),
      ],
    }));
    expect(summary.totals).toMatchObject({
      contacted: 30, replied: 5, interested: 1, scheduling: 1, stillRunning: 4, searches: 9, profilesViewed: 30, exported: 12,
      byEnrolledBy: { recruiter: 10, agent_approved: 0, agent_auto: 20 },
    });
  });

  it('compares with the same number of weeks just before, only when every one was read', () => {
    const rows = [row({ week_start: '2026-08-10', contacted: 4 }), row({ week_start: '2026-09-14', contacted: 6 })];
    expect(summarize(snap({ weeks: all, rows })).prior?.contacted).toBe(4);
    expect(summarize(snap({ weeks: all.filter(w => w.week_start !== '2026-08-17'), rows })).prior).toBeNull();
  });

  it('never compares when a week of the window itself was not read, however complete the weeks before', () => {
    // Sign-in lapsed: the ledger stops at Sep 7, so Sep 14 and 21 are unknown. Two weeks against four would read as a drop.
    const rows = [row({ week_start: '2026-08-10', contacted: 40 }), row({ week_start: '2026-09-07', contacted: 30 })];
    const summary = summarize(snap({ weeks: all.filter(w => w.week_start < '2026-09-14'), rows }));
    expect(summary.totals?.contacted).toBe(30);
    expect(summary.prior).toBeNull();
  });
});

describe('people', () => {
  const users = [
    user({ user_id: 'gh-hm-7', name: 'Juno Noreno', role: UserRole.HiringManager, email: 'Juno@Example.test ' }),
    user({ user_id: 'gh-recruiter-7', name: 'Juno Noreno', role: UserRole.Recruiter, email: 'juno@example.test' }),
    user({ user_id: 'gh-recruiter-9', name: 'Silas Kowalski', email: 'silas@example.test', recruiter_status: 'disabled' }),
    user({ user_id: 'gh-recruiter-unknown', name: 'Unknown', email: 'ghost@example.test' }),
  ];
  const rows = [
    row({ contacted: 10 }),
    row({ enrolled_by: 'agent_auto', contacted: 20 }),
    row({ recruiter_key: 'jb-silas', recruiter_email: 'silas@example.test', recruiter_name: 'Silas', contacted: 5 }),
    row({ recruiter_key: 'jb-ghost', recruiter_email: 'ghost@example.test', recruiter_name: 'Ghost', contacted: 2 }),
    row({ recruiter_key: 'jb-nomail1234', recruiter_email: null, recruiter_name: null, contacted: 3 }),
    row({ recruiter_key: '', recruiter_email: null, recruiter_name: null, enrolled_by: 'agent_auto', contacted: 4 }),
  ];
  const weeks = ledger('2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21');

  it('makes a recruiter record and a hiring-manager record with one email one person, labelled by the recruiter id', () => {
    const match = matchOutreachPeople(rows, users);
    const juno = match.people.get(match.personOf(rows[0]))!;
    expect(juno).toMatchObject({ kind: 'matched', name: 'Juno Noreno', userIds: ['gh-hm-7', 'gh-recruiter-7'], primaryUserId: 'gh-recruiter-7', departed: false });
  });

  it('flags a departed person, never matches a placeholder, and keeps unmatched and ownerless rows apart', () => {
    const summary = summarize(snap({ weeks, rows }), { users });
    const byKey = Object.fromEntries(summary.people.map(p => [p.key, p]));
    expect(byKey['person:silas@example.test']).toMatchObject({ kind: 'matched', departed: true });
    expect(byKey['jb:jb-ghost']).toMatchObject({ kind: 'not_matched', why: 'not_in_platovue', name: 'Ghost' });
    expect(byKey['jb:jb-nomail1234']).toMatchObject({ kind: 'not_matched', why: 'no_email', name: null, fallbackLabel: 'Juicebox user …1234' });
    expect(byKey.none).toMatchObject({ kind: 'no_owner', fallbackLabel: OUTREACH_LABELS.noOwner });
    expect(summary.people.map(p => p.kind)).toEqual(['matched', 'matched', 'not_matched', 'not_matched', 'no_owner']);
  });

  it('adds up: the people list sums to the total, for every count', () => {
    const summary = summarize(snap({ weeks, rows }), { users });
    const sum = (k: 'contacted' | 'replied') => summary.people.reduce((s, p) => s + p.totals[k], 0);
    expect(sum('contacted')).toBe(summary.totals?.contacted);
    expect(summary.totals?.contacted).toBe(44);
    expect(summary.people.reduce((s, p) => s + p.totals.byEnrolledBy.agent_auto, 0)).toBe(24);
  });

  it('narrows to the selected recruiters by any of their ids, and counts what it leaves out', () => {
    const summary = summarize(snap({ weeks, rows }), { users, filters: filters({ recruiterIds: ['gh-hm-7'] }), window: FOUR });
    expect(summary.people.map(p => p.key)).toEqual(['person:juno@example.test']);
    expect(summary.totals?.contacted).toBe(30);
    // Unmatched and ownerless outreach is left out, and said; Silas is a matched person not selected.
    expect(summary.scope.leftOut?.contacted).toBe(9);
    expect(summary.scope.narrowedBy).toEqual(['Recruiters']);
    expect(outreachCopy.scope(summary)[0]).toMatch(/^9 put into outreach by Juicebox users PlatoVue cannot match/);
    expect([...summary.rowIndex.values()].every(r => r.personKey === 'person:juno@example.test')).toBe(true);
  });
});

describe('filter scope', () => {
  it('names only the active filters outreach cannot follow', () => {
    const scope = outreachFilterScope(filters({ functions: ['Engineering'], businessUnits: ['ALPHA'], levels: [], sources: undefined }), { kind: 'range', dateRange: filters().dateRange });
    expect(scope).toEqual({ narrowedBy: ['Date range'], notNarrowedBy: ['Function', 'Business unit'] });
    expect(outreachFilterScope(filters(), FOUR)).toEqual({ narrowedBy: [], notNarrowedBy: [] });
    expect(outreachFilterScope(null, FOUR)).toEqual({ narrowedBy: [], notNarrowedBy: [] });
    const summary = summarize(snap(), { filters: filters({ functions: ['Engineering'], businessUnits: ['ALPHA'] }) });
    expect(outreachCopy.scope(summary)).toEqual(['Juicebox outreach has no role, so Function and Business unit do not narrow it.']);
  });
});

describe('status and copy', () => {
  const cases: Array<[OutreachStatusKind, OutreachSnapshot, RegExp, RegExp]> = [
    ['unavailable', snap({ available: false }), /not available/, /not available/],
    ['loading', snap({ connection: null, rows: null, weeks: null }), /^Reading Juicebox outreach/, /^Reading/],
    ['not_connected', snap({ connection: { connected: false }, rows: [], weeks: [] }), /Connect it in Settings/, /An organization admin can connect it/],
    ['disconnected', snap({ connection: { connected: false }, rows: [row({ contacted: 3 })], weeks: ledger('2026-09-14', '2026-09-21') }), /Outreach stops at the week of Sep 21\. Connect it again/, /Outreach stops at the week of Sep 21\.$/],
    ['first_sync', snap({ connection: conn({ last_synced_at: null, last_sync_started_at: '2026-09-30T14:58:00Z' }) }), /first Juicebox sync is running/, /first Juicebox sync is running/],
    ['first_sync_failed', snap({ connection: conn({ last_synced_at: null, last_sync_started_at: null, last_sync_error: 'bad field' }) }), /Sync again in Settings/, /An organization admin can sync again/],
    ['reauth_required', snap({ connection: conn({ status: 'reauth_required' }), rows: [row({ week_start: '2026-09-14', contacted: 1 })], weeks: ledger('2026-09-14') }), /fresh sign-in\. Outreach stops at the week of Sep 14\.$/, /An organization admin can sign in again/],
    ['no_analytics', snap({ connection: conn({ status: 'no_analytics' }) }), /cannot read analytics.*Juicebox admin/, /cannot read analytics.*connect another account/],
    ['status_unreadable', snap({ connection: null, connectionError: 'Juicebox request failed', rows: [row({ contacted: 2 })], weeks: ledger('2026-09-21') }), /Could not check the Juicebox connection\. Outreach here is as of/, /Could not check/],
    ['rows_unreadable', snap({ rows: null, weeks: null, rowsError: 'permission denied' }), /^Could not read the Juicebox weekly numbers\.$/, /^Could not read/],
  ];

  it.each(cases)('%s says so, for admins and members', (kind, snapshot, admin, member) => {
    const summary = summarize(snapshot);
    expect(summary.status.kind).toBe(kind);
    expect(outreachCopy.status(summary, { isAdmin: true })?.text).toMatch(admin);
    expect(outreachCopy.status(summary, { isAdmin: false })?.text).toMatch(member);
  });

  it('ready: no status line, an as-of footer, and a warning only when a sync stopped', () => {
    const summary = summarize(snap({ rows: [row({ contacted: 1 })], weeks: ledger('2026-09-21') }));
    expect(summary.status.kind).toBe('ready');
    expect(outreachCopy.status(summary, { isAdmin: true })).toBeNull();
    expect(outreachCopy.footer(summary)).toMatch(/^Juicebox · as of Sep 30, \d{1,2}:00 [AP]M$/);
    const stalled = summarize(snap({ connection: conn({ last_sync_started_at: '2026-09-30T14:00:00Z' }), rows: [row({ contacted: 1 })], weeks: ledger('2026-09-21') }));
    expect(stalled.status).toMatchObject({ kind: 'ready', stalled: true, syncing: false });
    expect(outreachCopy.status(stalled, { isAdmin: false })?.text).toMatch(/stopped before it finished/);
  });

  it('keeps a lapsed or near sign-in due in view', () => {
    expect(outreachStatus(snap({ connection: conn({ reauth_due_at: '2026-10-03T00:00:00Z' }) }), NOW).reauthSoon).toBe(true);
    expect(outreachStatus(snap({ connection: conn({ reauth_due_at: '2026-10-20T00:00:00Z' }) }), NOW).reauthSoon).toBe(false);
  });

  it('says a gap before the history starts is not zero, and a gap inside it too', () => {
    const before = summarize(snap({ weeks: ledger('2026-09-14', '2026-09-21') }));
    expect(outreachCopy.coverage(before)).toEqual(['Juicebox history starts the week of Sep 14; 2 earlier weeks in this range are not synced, not zero.']);
    const inside = summarize(snap({ weeks: ledger('2026-08-31', '2026-09-21') }));
    expect(outreachCopy.coverage(inside)).toEqual(['2 weeks in this range are not synced, not zero.']);
  });

  it('reads the period in UTC weeks', () => {
    expect(outreachCopy.period(summarize(snap()))).toBe('weeks of Aug 31 – Sep 21 (UTC)');
  });
});

describe('a comparison needs complete weeks on both sides', () => {
  // Last week (Sep 21) against the week before (Sep 14), both read after they ended.
  const ONE: OutreachWindow = { kind: 'recent', count: 1 };
  const ROWS = [row({ week_start: '2026-09-14', contacted: 10 }), row({ week_start: '2026-09-21', contacted: 100 })];
  const ANON = { recruiters: new Map<string, string>(), hms: new Map<string, string>(), reverse: new Map<string, string>() };
  const weekRow = (week_start: string, o: Partial<SourcingWeekRow> = {}): SourcingWeekRow => ({ week_start, synced_at: SYNCED_AT, truncated: false, ...o });
  /** The summary, and what each surface makes of it: the strip's gate and the Ask pack's change. */
  const compare = (weeks: SourcingWeekRow[], rows = ROWS) => {
    const snapshot = snap({ rows, weeks });
    const summary = summarize(snapshot, { window: ONE });
    const pack = buildOutreachPackSection(summary, ANON);
    return { summary, final: outreachComparisonFinal(summary, snapshot), change: pack.totals?.change_vs_prior_pct ?? null, note: pack.totals?.change_vs_prior_note ?? null };
  };

  it('compares two complete weeks: +900%', () => {
    const { summary, final, change, note } = compare([weekRow('2026-09-14'), weekRow('2026-09-21')]);
    expect(summary.prior?.contacted).toBe(10);
    expect(summary.comparisonGap).toBeNull();
    expect(final).toBe(true);
    expect(change).toBe(900);
    expect(note).toBeNull();
    expect(outreachCopy.comparison(summary)).toBeNull();
  });

  it('never compares with a capped week before: 10 is only a floor, so +900% is not known', () => {
    const { summary, final, change, note } = compare([weekRow('2026-09-14', { truncated: true }), weekRow('2026-09-21')]);
    // The window's own weeks are whole; the week before is not.
    expect(summary.coverage.truncatedWeeks).toBe(0);
    expect(summary.prior).toBeNull();
    expect(summary.comparisonGap).toEqual({ side: 'prior', weekStart: '2026-09-14', reason: 'truncated' });
    expect(final).toBe(false);
    expect(change).toBeNull();
    expect(note).toBe('Not compared with the 1 week before: the week of Sep 14 passed Juicebox\'s 100-row limit, so its count is only a floor.');
  });

  it('never compares a capped week of the window, alone or with a capped week before', () => {
    for (const weeks of [
      [weekRow('2026-09-14'), weekRow('2026-09-21', { truncated: true })],
      [weekRow('2026-09-14', { truncated: true }), weekRow('2026-09-21', { truncated: true })],
    ]) {
      const { summary, final, change } = compare(weeks);
      expect(summary.prior).toBeNull();
      expect(summary.comparisonGap).toEqual({ side: 'window', weekStart: '2026-09-21', reason: 'truncated' });
      expect(final).toBe(false);
      expect(change).toBeNull();
    }
  });

  it('never compares with a week that was not synced, or was read only while it ran', () => {
    // Sep 14 is in no ledger row and holds no rows: never read.
    const missing = compare([weekRow('2026-09-21')], ROWS.slice(1));
    expect(missing.summary.comparisonGap).toEqual({ side: 'prior', weekStart: '2026-09-14', reason: 'not_synced' });
    expect(missing.change).toBeNull();
    expect(missing.note).toMatch(/the week of Sep 14 is not synced\.$/);
    // Sep 14 read on Sunday Sep 20, before it ended.
    const running = compare([weekRow('2026-09-14', { synced_at: '2026-09-20T10:00:00Z' }), weekRow('2026-09-21')]);
    expect(running.summary.comparisonGap).toEqual({ side: 'prior', weekStart: '2026-09-14', reason: 'not_final' });
    expect(running.final).toBe(false);
    expect(running.change).toBeNull();
    expect(running.note).toMatch(/the week of Sep 14 was read only while it ran\.$/);
  });

  it('is one rule for a week: unknown, then capped, then read before it ended', () => {
    const read = { weeks: [weekRow('2026-09-14', { synced_at: '2026-09-20T10:00:00Z', truncated: true })], connection: conn(), rowsSyncedAt: SYNCED_AT };
    expect(outreachWeekCompleteness({ weekStart: '2026-09-14', state: 'not_synced', truncated: true }, read)).toBe('not_synced');
    expect(outreachWeekCompleteness({ weekStart: '2026-09-14', state: 'synced', truncated: true }, read)).toBe('truncated');
    expect(outreachWeekCompleteness({ weekStart: '2026-09-14', state: 'synced', truncated: false }, read)).toBe('not_final');
    expect(outreachWeekCompleteness({ weekStart: '2026-09-21', state: 'synced', truncated: false }, { ...read, weeks: [] })).toBe('complete');
  });
});

describe('each week is as of its own read', () => {
  // Last sync Sep 30 13:00 re-read Sep 7 to Sep 28; Aug 31 was last read on Sep 12.
  const OLD_READ = '2026-09-12T09:00:00Z';
  const weeks = (): SourcingWeekRow[] => [
    { week_start: '2026-08-31', synced_at: OLD_READ, truncated: false },
    ...ledger('2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28'),
  ];

  it('names the shown week read longest ago when the last sync did not read it, so its replies are not current', () => {
    const summary = summarize(snap({ rows: [row({ week_start: '2026-08-31', contacted: 5, replied: 1, still_running: 2 })], weeks: weeks() }));
    expect(summary.oldestRead).toEqual({ weekStart: '2026-08-31', at: new Date(OLD_READ) });
    expect(outreachCopy.footer(summary)).toBe(`Juicebox · as of ${asOfLabel(new Date(SYNCED_AT))} · replies for the week of Aug 31 as of ${asOfLabel(new Date(OLD_READ))}`);
  });

  it('says nothing more when every shown week was read by the last sync, or the old week is not shown', () => {
    expect(summarize(snap({ weeks: ledger('2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21') })).oldestRead).toBeNull();
    // Weeks one sync reads are stamped moments apart: the same read.
    const sameRun = ledger('2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21').map((w, i) => ({ ...w, synced_at: new Date(Date.parse(SYNCED_AT) - i * 20_000).toISOString() }));
    expect(summarize(snap({ weeks: sameRun })).oldestRead).toBeNull();
    const later: OutreachWindow = { kind: 'recent', count: 3 };
    expect(summarize(snap({ weeks: weeks() }), { window: later }).oldestRead).toBeNull();
  });

  it('without the ledger, reads a week\'s time from its rows', () => {
    const summary = summarize(snap({ weeks: null, rows: [row({ week_start: '2026-08-31', contacted: 5, synced_at: OLD_READ })] }));
    expect(summary.oldestRead).toEqual({ weekStart: '2026-08-31', at: new Date(OLD_READ) });
  });

  it('carries the oldest read into the Ask pack', () => {
    const summary = summarize(snap({ rows: [row({ week_start: '2026-08-31', contacted: 5 })], weeks: weeks() }));
    const pack = buildOutreachPackSection(summary, { recruiters: new Map(), hms: new Map(), reverse: new Map() });
    expect(pack.oldest_week_read).toEqual({ week_start: '2026-08-31', read_at: new Date(OLD_READ).toISOString() });
  });
});
