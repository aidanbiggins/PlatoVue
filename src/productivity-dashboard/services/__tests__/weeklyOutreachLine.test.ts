/**
 * weeklyOutreachLine — last week's Juicebox outreach for the two weekly
 * reports: last complete UTC week against the synced weeks among the four
 * before it (no comparison under two, and none at all when a week on either
 * side passed the 100-row limit), replies so far, the agents' share,
 * and no line at all while a role or Source filter is on or last week is
 * unknown, or was read only while it ran. Counts only: nothing about a
 * person reaches the result, and counts a Recruiters filter narrowed are
 * marked as such.
 */
import { buildOutreachSummary } from '../outreachService';
import {
  OUTREACH_WEEK_NOT_FINAL_NOTE,
  WEEKLY_OUTREACH_WINDOW,
  briefOutreachLine,
  isOutreachWeekFinal,
  weeklyOutreachFacts,
  weeklyUpdateOutreachLine,
} from '../weeklyOutreachLine';
import type { MetricFilters } from '../../types/metrics';
import type { OutreachSnapshot } from '../../types/outreach';
import type { JuiceboxConnection, SourcingActivityRow, SourcingWeekRow } from '../juiceboxIntegrationService';

// A Wednesday: this week began Monday Sep 28 (UTC); last week is Sep 21.
const NOW = new Date('2026-09-30T15:00:00Z');
const SYNCED_AT = '2026-09-30T13:00:00Z';
const LAST = '2026-09-21';
const EARLIER = ['2026-08-24', '2026-08-31', '2026-09-07', '2026-09-14'];

const conn = (o: Partial<JuiceboxConnection> = {}): JuiceboxConnection => ({ connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null, ...o });
const row = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
  week_start: LAST, recruiter_key: 'jb-juno', recruiter_email: 'juno@example.test', recruiter_name: 'Juno Noreno', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
  searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
});
const ledger = (weeks: string[], truncated: string[] = []): SourcingWeekRow[] => weeks.map(week_start => ({ week_start, synced_at: SYNCED_AT, truncated: truncated.includes(week_start) }));
const snap = (o: Partial<OutreachSnapshot> = {}): OutreachSnapshot => ({
  orgId: 'org-1', available: true, connection: conn(), connectionError: null, rows: [], weeks: [],
  rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT, ...o,
});
const filters = (o: Partial<MetricFilters> = {}): MetricFilters => ({
  dateRange: { startDate: new Date(2026, 6, 1), endDate: new Date(2026, 8, 30) }, useWeighted: false, normalizeByLoad: false, ...o,
});

/** Last week: 402 by a person and 610 by agents with no one approving (1,012), 94 replied, 21 positive. */
const LAST_WEEK = [
  row({ contacted: 402, replied: 60, interested: 15, still_running: 150 }),
  row({ enrolled_by: 'agent_auto', contacted: 610, replied: 34, interested: 6, still_running: 400 }),
];
/** One week's outreach by one person. */
const week = (week_start: string, contacted: number) => row({ week_start, contacted });

interface Setup { rows?: SourcingActivityRow[]; weeks?: string[]; truncated?: string[]; filters?: MetricFilters | null; snapshot?: Partial<OutreachSnapshot> }
const snapshotOf = (o: Setup = {}) => snap({ rows: o.rows ?? LAST_WEEK, weeks: ledger(o.weeks ?? [...EARLIER, LAST, '2026-09-28'], o.truncated), ...o.snapshot });
const summarize = (o: Setup = {}) =>
  buildOutreachSummary({
    snapshot: snapshotOf(o),
    window: WEEKLY_OUTREACH_WINDOW,
    filters: o.filters === undefined ? filters() : o.filters,
    users: [],
    now: NOW,
  });
/** The facts from the summary and the read times of the snapshot it was built from. */
const factsOf = (o: Setup = {}, audience?: { isAdmin: boolean }) => weeklyOutreachFacts(summarize(o), snapshotOf(o), audience);

// The four weeks before average 1,236.
const BEFORE = [week(EARLIER[0], 1200), week(EARLIER[1], 1300), week(EARLIER[2], 1244), week(EARLIER[3], 1200)];

describe('weeklyOutreachFacts', () => {
  it('compares last week with the average of the four synced weeks before it', () => {
    const facts = factsOf({ rows: [...BEFORE, ...LAST_WEEK] })!;
    expect(facts).toMatchObject({
      state: 'ok', weekOf: LAST, contacted: 1012, priorWeeksCompared: 4, priorAvgContacted: 1236, changePct: -18,
      repliedSoFar: 94, positiveSoFar: 21, stillInSequences: 550, agentAuto: 610, agentAutoPct: 60, mayBeIncomplete: false, note: null,
    });
  });

  it('leaves a week that was never synced out of the average, rather than averaging it in as 0', () => {
    const facts = factsOf({ rows: [...BEFORE.slice(1), ...LAST_WEEK], weeks: [...EARLIER.slice(1), LAST] })!;
    expect(facts.priorWeeksCompared).toBe(3);
    expect(facts.priorAvgContacted).toBe(Math.round((1300 + 1244 + 1200) / 3));
  });

  it('averages synced quiet weeks as the 0 they are', () => {
    // Synced with no rows: nobody was put into outreach those weeks.
    const facts = factsOf({ rows: [week(EARLIER[2], 800), week(EARLIER[3], 800), ...LAST_WEEK] })!;
    expect(facts.priorAvgContacted).toBe(400);
    expect(facts.changePct).toBe(153);
  });

  it('does not compare with fewer than two synced weeks before', () => {
    const facts = factsOf({ rows: [week(EARLIER[3], 900), ...LAST_WEEK], weeks: [EARLIER[3], LAST] })!;
    expect(facts).toMatchObject({ state: 'ok', priorWeeksCompared: 0, priorAvgContacted: null, changePct: null, firstWeekSynced: false });
  });

  it('knows when last week is where the Juicebox history starts', () => {
    const facts = factsOf({ weeks: [LAST] })!;
    expect(facts).toMatchObject({ state: 'ok', priorWeeksCompared: 0, firstWeekSynced: true });
  });

  it('never compares against a floor: a week before that passed the 100-row limit stops the comparison', () => {
    // Four weeks before of 10, 1,300, 1,244, 1,200 with the first capped: 10 is only a floor.
    const facts = factsOf({ rows: [week(EARLIER[0], 10), ...BEFORE.slice(1), ...LAST_WEEK], truncated: [EARLIER[0]] })!;
    expect(facts).toMatchObject({ state: 'ok', contacted: 1012, priorWeeksCompared: 0, priorAvgContacted: null, changePct: null, mayBeIncomplete: false });
    // Leaving the capped week out would lower the average and read as a rise; it is not left out.
    expect(weeklyUpdateOutreachLine(facts, LAST)).toMatch(/^Outreach \(Juicebox\): 1,012 people put into outreach last week\. /);
    expect(briefOutreachLine(facts)).toBe('Outreach (Juicebox): 1,012 put into outreach in the week of Sep 21; 60% by agents with no one approving.');
  });

  it('flags last week\'s count as maybe incomplete when it passed the 100-row limit, and does not compare it', () => {
    const facts = factsOf({ rows: [...BEFORE, ...LAST_WEEK], truncated: [LAST] })!;
    expect(facts).toMatchObject({ state: 'ok', contacted: 1012, mayBeIncomplete: true, changePct: null, priorAvgContacted: null, priorWeeksCompared: 0 });
  });

  it('says last week is unknown, not zero, when it was never synced', () => {
    const facts = factsOf({ rows: BEFORE, weeks: EARLIER })!;
    expect(facts).toMatchObject({ state: 'unavailable', contacted: null });
    expect(facts.note).toBe('The week of Sep 21 is not synced from Juicebox, so its outreach is unknown, not zero.');
  });

  it('leaves outreach out while a role or Source filter is on, and says which', () => {
    const facts = factsOf({ filters: filters({ businessUnits: ['Cells'] }) })!;
    expect(facts).toMatchObject({ state: 'filtered_out', contacted: null });
    expect(facts.note).toBe('Juicebox outreach has no role, so Business unit does not narrow it. Outreach is left out of this report while that filter is on.');
    expect(factsOf({ filters: filters({ functions: ['Eng'], sources: ['Referral'] }) })!.note).toMatch(/Function and Source do not narrow it\. .* while those filters are on\.$/);
    // The Recruiters filter narrows outreach (by email), so the line stays.
    expect(factsOf({ filters: filters({ recruiterIds: ['gh-recruiter-1'] }) })!.state).toBe('ok');
  });

  it('says nothing when Juicebox is not connected, and is absent where outreach cannot be read', () => {
    expect(factsOf({ rows: [], weeks: [], snapshot: { connection: { connected: false } } })).toMatchObject({ state: 'not_connected', note: null });
    expect(factsOf({ snapshot: { available: false } })).toBeNull();
    expect(weeklyOutreachFacts(null, null)).toBeNull();
  });

  it('carries the connection\'s own sentence, per reader, when it cannot tell last week', () => {
    const reauth: Setup = { snapshot: { connection: conn({ status: 'reauth_required' }) } };
    expect(factsOf(reauth, { isAdmin: true })).toMatchObject({ state: 'unavailable', note: 'Juicebox needs a fresh sign-in. Outreach stops at the week of Sep 28.' });
    expect(factsOf(reauth)!.note).toBe('Juicebox needs a fresh sign-in. Outreach stops at the week of Sep 28. An organization admin can sign in again.');
  });

  it('holds counts only: no person, email or Juicebox id', () => {
    const text = JSON.stringify(factsOf({ rows: [...BEFORE, ...LAST_WEEK] }));
    for (const secret of ['@', 'juno', 'Juno', 'jb-']) expect(text).not.toContain(secret);
  });

  it('marks counts the Recruiters filter narrowed to those people\'s own', () => {
    expect(factsOf({ rows: [...BEFORE, ...LAST_WEEK] })!.recruiterScoped).toBe(false);
    expect(factsOf({ rows: [...BEFORE, ...LAST_WEEK], filters: filters({ recruiterIds: ['gh-recruiter-1'] }) })).toMatchObject({ state: 'ok', recruiterScoped: true });
    expect(factsOf({ filters: filters({ recruiterIds: ['gh-recruiter-1'], functions: ['Eng'] }) })).toMatchObject({ state: 'filtered_out', recruiterScoped: true });
  });
});

describe('a week read only while it ran', () => {
  // The sync's last run before this week began: Sunday night, UTC.
  const SUNDAY_NIGHT = '2026-09-27T23:00:00Z';
  /** The ledger with some weeks last read at other times. */
  const readAt = (at: Record<string, string>): Partial<OutreachSnapshot> => ({
    weeks: [...EARLIER, LAST].map(week_start => ({ week_start, synced_at: at[week_start] ?? SYNCED_AT, truncated: false })),
  });

  it('is final only once a read at or after the Monday that follows it', () => {
    const ledgerRead = (synced_at: string) => ({ weeks: [{ week_start: LAST, synced_at, truncated: false }], connection: conn(), rowsSyncedAt: SYNCED_AT });
    expect(isOutreachWeekFinal(ledgerRead(SUNDAY_NIGHT), LAST)).toBe(false);
    expect(isOutreachWeekFinal(ledgerRead('2026-09-28T00:00:00Z'), LAST)).toBe(true);
    // No ledger row: the connection's last sync, as of the rows' read.
    expect(isOutreachWeekFinal({ weeks: null, connection: conn(), rowsSyncedAt: SUNDAY_NIGHT }, LAST)).toBe(false);
    expect(isOutreachWeekFinal({ weeks: [], connection: conn(), rowsSyncedAt: SYNCED_AT }, LAST)).toBe(true);
    expect(isOutreachWeekFinal({ weeks: null, connection: conn(), rowsSyncedAt: null }, LAST)).toBe(true);
    expect(isOutreachWeekFinal({ weeks: null, connection: conn({ last_synced_at: SUNDAY_NIGHT }), rowsSyncedAt: null }, LAST)).toBe(false);
    expect(isOutreachWeekFinal({ weeks: null, connection: null, rowsSyncedAt: null }, LAST)).toBe(false);
    expect(isOutreachWeekFinal(null, LAST)).toBe(false);
  });

  it('gives last week no line, and says why, until a run after it ended reads it', () => {
    const facts = factsOf({ rows: [...BEFORE, ...LAST_WEEK], snapshot: readAt({ [LAST]: SUNDAY_NIGHT }) })!;
    expect(facts).toMatchObject({ state: 'unavailable', weekOf: null, contacted: null, changePct: null, note: 'Last week is not fully synced from Juicebox yet.' });
    expect(facts.note).toBe(OUTREACH_WEEK_NOT_FINAL_NOTE);
    expect(weeklyUpdateOutreachLine(facts, LAST)).toBeNull();
    expect(briefOutreachLine(facts)).toBeNull();
    expect(factsOf({ rows: [...BEFORE, ...LAST_WEEK], snapshot: readAt({ [LAST]: '2026-09-28T00:10:00Z' }) })).toMatchObject({ state: 'ok', contacted: 1012, changePct: -18 });
  });

  it('leaves an earlier week read only while it ran out of the average', () => {
    const facts = factsOf({ rows: [...BEFORE, ...LAST_WEEK], snapshot: readAt({ [EARLIER[0]]: '2026-08-30T12:00:00Z' }) })!;
    expect(facts.priorWeeksCompared).toBe(3);
    expect(facts.priorAvgContacted).toBe(Math.round((1300 + 1244 + 1200) / 3));
  });
});

describe('weeklyUpdateOutreachLine', () => {
  const line = (rows: SourcingActivityRow[], o: { weeks?: string[]; reportWeek?: string } = {}) =>
    weeklyUpdateOutreachLine(factsOf({ rows, weeks: o.weeks }), o.reportWeek ?? LAST);

  it('below the average', () => {
    expect(line([...BEFORE, ...LAST_WEEK])).toBe(
      'Outreach (Juicebox): 1,012 people put into outreach last week, 18% below the 4-week average of 1,236. 94 have replied so far, 21 positive. Agents put 610 of them into outreach with no one approving.',
    );
  });

  it('above the average', () => {
    const more = [row({ contacted: 890, replied: 60, interested: 15 }), row({ enrolled_by: 'agent_auto', contacted: 610, replied: 34, interested: 6 })];
    expect(line([...BEFORE, ...more])).toMatch(/^Outreach \(Juicebox\): 1,500 people put into outreach last week, 21% above the 4-week average of 1,236\./);
  });

  it('level with the average', () => {
    const level = [row({ contacted: 626, replied: 60, interested: 15 }), row({ enrolled_by: 'agent_auto', contacted: 610 })];
    expect(line([...BEFORE, ...level])).toMatch(/^Outreach \(Juicebox\): 1,236 people put into outreach last week, level with the 4-week average of 1,236\./);
  });

  it('against a 2-week average when only two weeks before were synced', () => {
    expect(line([week(EARLIER[2], 1100), week(EARLIER[3], 1300), ...LAST_WEEK], { weeks: [EARLIER[2], EARLIER[3], LAST] }))
      .toMatch(/, 16% below the 2-week average of 1,200\./);
  });

  it('in the first full week synced from Juicebox', () => {
    expect(line(LAST_WEEK, { weeks: [LAST] })).toMatch(/^Outreach \(Juicebox\): 1,012 people put into outreach last week, the first full week synced from Juicebox\./);
  });

  it('with no replies yet while people are still in sequences', () => {
    const quiet = [row({ contacted: 300, still_running: 300 }), row({ enrolled_by: 'agent_auto', contacted: 200, still_running: 200 })];
    expect(line([...BEFORE, ...quiet])).toBe(
      'Outreach (Juicebox): 500 people put into outreach last week, 60% below the 4-week average of 1,236. No replies yet. Agents put 200 of them into outreach with no one approving.',
    );
  });

  it('names the week when Juicebox\'s last week is not the report\'s', () => {
    expect(line([...BEFORE, ...LAST_WEEK], { reportWeek: '2026-09-14' })).toMatch(/^Outreach \(Juicebox\): 1,012 people put into outreach in the week of Sep 21, /);
  });

  it('is up from none when the weeks before put no one into outreach', () => {
    expect(line(LAST_WEEK, { weeks: [...EARLIER, LAST] })).toMatch(/last week, up from none in the 4 weeks before\./);
  });

  it('says the counts may be incomplete past the 100-row limit', () => {
    const facts = factsOf({ rows: [...BEFORE, ...LAST_WEEK], truncated: [LAST] });
    expect(weeklyUpdateOutreachLine(facts, LAST)).toMatch(/^Outreach \(Juicebox\): 1,012 people put into outreach last week\. .* Juicebox's 100-row limit was reached that week, so the counts may be incomplete\.$/);
    expect(briefOutreachLine(facts)).toBe('Outreach (Juicebox): 1,012 put into outreach in the week of Sep 21; 60% by agents with no one approving. That week passed Juicebox\'s 100-row limit and may be incomplete.');
  });

  it('is null whenever there is no line', () => {
    expect(line(BEFORE, { weeks: EARLIER })).toBeNull();
    expect(weeklyUpdateOutreachLine(factsOf({ filters: filters({ levels: ['L5'] }) }), LAST)).toBeNull();
    expect(weeklyUpdateOutreachLine(null, LAST)).toBeNull();
  });
});

describe('briefOutreachLine', () => {
  it('reads as one signal: the week, direction and size against the average, and the agents\' share', () => {
    expect(briefOutreachLine(factsOf({ rows: [...BEFORE, ...LAST_WEEK] }))).toBe(
      'Outreach (Juicebox): 1,012 put into outreach in the week of Sep 21, down 18% on the 4-week average of 1,236; 60% by agents with no one approving.',
    );
  });

  it('drops the comparison with fewer than two synced weeks before, and never asks for a decision', () => {
    const text = briefOutreachLine(factsOf({ rows: [week(EARLIER[3], 900), ...LAST_WEEK], weeks: [EARLIER[3], LAST] }));
    expect(text).toBe('Outreach (Juicebox): 1,012 put into outreach in the week of Sep 21; 60% by agents with no one approving.');
    expect(text).not.toMatch(/\?/);
  });

  it('is null unless the facts are ok', () => {
    expect(briefOutreachLine(factsOf({ filters: filters({ sources: ['Sourced'] }) }))).toBeNull();
    expect(briefOutreachLine(null)).toBeNull();
  });
});
