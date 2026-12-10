/**
 * productivityRows — outreach merged into the report's rows by person,
 * complete weeks only; unknown is never 0; the ranking and the week join.
 */

import {
  buildOutreachFacts,
  cellValue,
  cellsForPerson,
  columnValue,
  measureKnown,
  measureUnknownReason,
  mergeProductivityRows,
  NONE_SELECTED_IN_JUICEBOX,
  outreachSourcerIds,
  outreachUnderGoal,
  passThroughRate,
  positiveRate,
  productivityWeekRows,
  sortProductivityRows,
  teamCellUnderGoal,
  teamPassThrough,
  type ProductivityTableRow,
} from '../productivityRows';
import { OUTREACH_ROWS, SYNCED_AT, USERS, makeReport, makeSnapshot, makeSummary, outreachRow } from '../__fixtures__/productivityFixture';

const facts = (snapshot = makeSnapshot()) => buildOutreachFacts(makeSummary(snapshot), snapshot, USERS);
const nameOf = (row: ProductivityTableRow) => row.name;

describe('buildOutreachFacts', () => {
  it('counts complete weeks only and names the weeks it leaves out', () => {
    const f = facts();
    expect(f.known).toBe(true);
    expect(f.countedWeeks).toEqual(['2026-09-21']);
    expect(f.leftOutWeeks.map(w => [w.weekStart, w.reason])).toEqual([
      ['2026-08-31', 'not_synced'],
      ['2026-09-07', 'not_synced'],
      ['2026-09-14', 'not_synced'],
    ]);
    expect(f.team?.contacted).toBe(170);
    expect(f.team?.interested).toBe(11);
    expect(f.team?.byEnrolledBy.agent_approved.contacted).toBe(40);
  });

  it('keeps the running week apart as "so far"', () => {
    const f = facts();
    expect(f.current?.weekStart).toBe('2026-09-28');
    expect(f.current?.contacted).toBe(5);
    // Never added to the team total.
    expect(f.team?.contacted).toBe(170);
  });

  it('splits the running week by who put people in, the parts adding up to its total', () => {
    const snapshot = makeSnapshot([
      ...OUTREACH_ROWS,
      outreachRow({ week_start: '2026-09-28', recruiter_key: 'jb-ana', recruiter_email: 'ana@co.test', recruiter_name: 'Ana', enrolled_by: 'agent_auto', contacted: 7 }),
    ]);
    const f = facts(snapshot);
    expect(f.current?.contacted).toBe(12);
    expect(f.current?.byEnrolledBy.recruiter.contacted).toBe(5);
    expect(f.current?.byEnrolledBy.agent_auto.contacted).toBe(7);
    expect(f.current?.byEnrolledBy.agent_approved.contacted).toBe(0);
    const parts = Object.values(f.current!.byEnrolledBy);
    expect(parts.reduce((n, p) => n + p.contacted, 0)).toBe(f.current?.contacted);
    expect(parts.flatMap(p => p.rowIds).sort()).toEqual([...f.current!.rowIds].sort());
    // The counted weeks' split is untouched.
    expect(f.team?.byEnrolledBy.agent_auto.contacted).toBe(0);
  });

  it('is unknown, not 0, when Juicebox is not connected', () => {
    const f = facts(makeSnapshot([], false));
    expect(f.known).toBe(false);
    expect(f.team).toBeNull();
    expect(f.unknownReason).toBe('Juicebox is not connected');
  });

  it('matches PlatoVue users to Juicebox people by email', () => {
    const f = facts();
    expect(f.personOfUser.get('src-1')).toBe('person:sam@co.test');
    expect(f.personOfUser.get('rec-2')).toBeUndefined();
  });
});

describe('mergeProductivityRows', () => {
  it('merges outreach by person: a matched person, a person not in Juicebox, a Juicebox-only user', () => {
    const report = makeReport();
    const merged = mergeProductivityRows({ report, outreach: facts(), users: USERS });
    const byKey = new Map(merged.people.map(r => [r.key, r]));

    expect(byKey.get('rec-1')?.outreach.count).toBe(40);
    expect(byKey.get('src-1')?.outreach.count).toBe(100);
    // Ben has no Juicebox account: unknown, with the reason.
    expect(byKey.get('rec-2')?.outreach.count).toBeNull();
    expect(byKey.get('rec-2')?.outreach.unknownReason).toMatch(/Not in Juicebox/);

    // The unmatched Juicebox user: outreach only, ATS cells unknown.
    const ext = merged.people.find(r => r.kind === 'juicebox');
    expect(ext?.name).toBe('Ext Person');
    expect(ext?.cells).toBeNull();
    expect(ext?.outreach.count).toBe(20);
  });

  it('gives a person with outreach and no report row a sourcer row, with real zeros', () => {
    const merged = mergeProductivityRows({ report: makeReport(), outreach: facts(), users: USERS });
    const zed = merged.people.find(r => r.key === 'zed-1');
    expect(zed?.kind).toBe('sourcer');
    expect(zed?.outreach.count).toBe(10);
    expect(zed?.cells?.screens.count).toBe(0);
    expect(zed?.cells?.hires.count).toBe(0);
  });

  it('every outreach count lands on one row, so people add up to the team total', () => {
    const merged = mergeProductivityRows({ report: makeReport(), outreach: facts(), users: USERS });
    const sum = [...merged.people, ...merged.residual].reduce((n, r) => n + (r.outreach.count ?? 0), 0);
    expect(sum).toBe(merged.total.outreach.count);
    expect(merged.total.name).toBe('Team total');
    expect(merged.residual.map(r => r.name)).toEqual(['Unattributed']);
  });

  it('moves a screen out of Unattributed when the person who sat it gets a row by outreach', () => {
    const report = makeReport();
    // A screen Zed sat, held while Zed had no row: the worker put it in Unattributed.
    report.visits.push({ ...report.visits[0], key: 'v6', creditIds: ['zed-1'] });
    const zedScreen = report.visits.length - 1;
    report.team.screens = { count: 3, weighted: 3.6, ids: [0, 1, zedScreen] };
    const unattributed = report.rows.find(r => r.kind === 'unattributed')!;
    unattributed.cells.screens = { count: 1, weighted: 1.2, ids: [zedScreen] };

    const merged = mergeProductivityRows({ report, outreach: facts(), users: USERS });
    expect(merged.people.find(r => r.key === 'zed-1')?.cells?.screens.ids).toEqual([zedScreen]);
    expect(merged.residual[0].cells?.screens.count).toBe(0);
  });

  it('names the total "Selected total" under the Recruiters filter', () => {
    const merged = mergeProductivityRows({ report: makeReport({ selection: ['rec-1'] }), outreach: facts(), users: USERS });
    expect(merged.total.name).toBe('Selected total');
  });
});

describe('cellsForPerson', () => {
  it('credits screens by who sat them and downstream measures by source credit', () => {
    const { cells } = cellsForPerson(makeReport(), new Set(['src-1']));
    expect(cells.sourced.count).toBe(1);
    expect(cells.screens.count).toBe(0);
    expect(cells.hm_screens.ids).toEqual([2]);
    expect(cells.full_loops.ids).toEqual([3]);
    expect(cells.hires.count).toBe(1);
    expect(cells.hires.weighted).toBeCloseTo(1.5);
  });
});

describe('values and ranking', () => {
  const report = makeReport();
  const merged = mergeProductivityRows({ report, outreach: facts(), users: USERS });

  it('ranks by hires, then offers, then name; unknown last', () => {
    const order = sortProductivityRows(report, merged.people, 'hires', 'desc', 'raw', nameOf).map(r => r.key);
    // Ben and Sam tie on hires and offers: name decides. The Juicebox-only
    // user has no ATS cells, so "—" sorts last.
    expect(order).toEqual(['rec-2', 'src-1', 'rec-1', 'zed-1', 'jb:jb-ext']);
  });

  it('breaks ties down the funnel: hires, offers, full loops, HM screens, screens, sourced, outreach, then name', () => {
    const base = merged.people.find(r => r.key === 'rec-1')!;
    const cell = (count: number) => ({ count, weighted: count, ids: [] });
    const flat = { sourced: cell(1), screens: cell(1), hm_screens: cell(1), full_loops: cell(1), offers: cell(1), hires: cell(1) };
    const row = (key: string, name: string, cells: Partial<typeof flat>): ProductivityTableRow =>
      ({ ...base, key, name, cells: { ...flat, ...cells } });
    const rows = [
      row('a', 'A', {}),
      row('b', 'B', { screens: cell(2) }),
      row('c', 'C', { full_loops: cell(2) }),
      row('d', 'D', { hires: cell(2), sourced: cell(1) }),
    ];
    // Sorted by Sourced: everyone but D ties at 1 there too, and D leads on hires.
    const order = sortProductivityRows(report, rows, 'sourced', 'desc', 'raw', nameOf).map(r => r.key);
    expect(order).toEqual(['d', 'c', 'b', 'a']);
  });

  it('sorts names with numbers in them by number ("Recruiter 2" before "Recruiter 10")', () => {
    const numbered: Record<string, string> = { 'rec-1': 'Recruiter 10', 'rec-2': 'Recruiter 2', 'src-1': 'Recruiter 1', 'zed-1': 'Recruiter 101', 'jb:jb-ext': 'Recruiter 11' };
    const byNumber = (r: { key: string }) => numbered[r.key] ?? r.key;
    const order = sortProductivityRows(report, merged.people, 'name', 'asc', 'raw', byNumber).map(byNumber);
    expect(order).toEqual(['Recruiter 1', 'Recruiter 2', 'Recruiter 10', 'Recruiter 11', 'Recruiter 101']);
  });

  it('sorts unknown last in both directions', () => {
    const asc = sortProductivityRows(report, merged.people, 'outreach', 'asc', 'raw', nameOf);
    const desc = sortProductivityRows(report, merged.people, 'outreach', 'desc', 'raw', nameOf);
    expect(asc[asc.length - 1].key).toBe('rec-2');
    expect(desc[desc.length - 1].key).toBe('rec-2');
    expect(desc[0].key).toBe('src-1');
  });

  it('reads weighted values in Weighted mode', () => {
    const rec1 = merged.people.find(r => r.key === 'rec-1')!;
    expect(cellValue(rec1, 'screens', 'raw')).toBe(2);
    expect(cellValue(rec1, 'screens', 'weighted')).toBeCloseTo(2.4);
  });

  it('reads an unrecorded stage as unknown for everyone', () => {
    const unknownReport = makeReport({ recorded: { screens: true, hm_screens: true, full_loops: false } });
    const rec2 = merged.people.find(r => r.key === 'rec-2')!;
    expect(columnValue(unknownReport, rec2, 'full_loops', 'raw')).toBeNull();
    expect(columnValue(unknownReport, rec2, 'hm_screens', 'raw')).toBe(1);
  });

  it('computes rates only with something to divide', () => {
    const src = merged.people.find(r => r.key === 'src-1')!;
    expect(positiveRate(src)).toBeCloseTo(0.08);
    expect(positiveRate(merged.people.find(r => r.key === 'rec-2')!)).toBeNull();
    expect(passThroughRate(merged.people.find(r => r.key === 'rec-1')!.passThrough)).toBe(1);
    expect(passThroughRate(merged.people.find(r => r.key === 'rec-2')!.passThrough)).toBeNull();
    expect(teamPassThrough(report)).toMatchObject({ matured: 1, advanced: 1, pending: 1 });
  });
});

describe('productivityWeekRows', () => {
  it('lists weeks newest first and joins outreach by Monday', () => {
    const weeks = productivityWeekRows(makeReport(), facts());
    expect(weeks.map(w => w.daysInRange)).toEqual([3, 7, 7]);
    expect(weeks[0].outreach?.current).toBe(true);
    expect(weeks[0].outreach?.contacted).toBe(5);
    expect(weeks[1].outreach?.weekStart).toBe('2026-09-21');
    expect(weeks[1].outreach?.contacted).toBe(170);
    expect(weeks[2].outreach?.completeness).toBe('not_synced');
  });
});

describe('outreachSourcerIds', () => {
  it('lists each matched person with outreach in the counted weeks once, by their user id', () => {
    expect(outreachSourcerIds(facts())).toEqual(['rec-1', 'src-1', 'zed-1']);
  });

  it('lists no one when outreach is unknown', () => {
    expect(outreachSourcerIds(facts(makeSnapshot([], false)))).toEqual([]);
  });
});

describe('Sourced with no source credit in the data', () => {
  it('is unknown with its own reason; a report that never asked reads as recorded', () => {
    const base = makeReport();
    const none = makeReport({ notes: { ...base.notes, sourceCreditRecorded: false } });
    expect(measureKnown(none, 'sourced')).toBe(false);
    expect(measureUnknownReason(none, 'sourced')).toMatch(/no application in this data records who sourced it/);
    expect(measureKnown(base, 'sourced')).toBe(true);
    const { sourceCreditRecorded: _omit, ...stored } = base.notes;
    expect(measureKnown(makeReport({ notes: stored }), 'sourced')).toBe(true);
  });
});

describe('review fixes: outreach under a selection', () => {
  it('is unknown, not 0, when none of the selected people is in Juicebox', () => {
    // Ben (rec-2) has no email Juicebox knows; the weeks are synced, so the summary counts 0.
    const snapshot = makeSnapshot();
    const summary = makeSummary(snapshot, ['rec-2']);
    expect(summary.weeks.find(w => w.weekStart === '2026-09-21')?.counts?.contacted).toBe(0);
    const f = buildOutreachFacts(summary, snapshot, USERS, ['rec-2']);
    expect(f.known).toBe(false);
    expect(f.team).toBeNull();
    expect(f.current).toBeNull();
    expect(f.unknownReason).toBe(NONE_SELECTED_IN_JUICEBOX);
    const merged = mergeProductivityRows({ report: makeReport({ selection: ['rec-2'] }), outreach: f, users: USERS });
    expect(merged.total.name).toBe('Selected total');
    expect(merged.total.outreach.count).toBeNull();
    expect(merged.total.outreach.unknownReason).toBe(NONE_SELECTED_IN_JUICEBOX);
  });

  it('counts a selection with someone in Juicebox, a 0 included', () => {
    const snapshot = makeSnapshot();
    const f = buildOutreachFacts(makeSummary(snapshot, ['rec-1', 'rec-2']), snapshot, USERS, ['rec-1', 'rec-2']);
    expect(f.known).toBe(true);
    expect(f.team?.contacted).toBe(40); // Ana
  });
});

describe('review fixes: the count under a goal', () => {
  const day = (d: number) => new Date(2026, 8, d);

  it('counts only what is dated on the days a partial goal covers, weights included', () => {
    const report = makeReport();
    // Screens held Sep 22 (v0) and Sep 23 (v1); a goal since Sep 23 covers v1 only.
    const under = teamCellUnderGoal(report, 'screens', [{ from: day(23), to: day(29) }]);
    expect(under.cell.ids).toEqual([1]);
    expect(under.cell.count).toBe(1);
    expect(under.cell.weighted).toBeCloseTo(1.2);
    expect(under.whole).toBe(false);
    // Two runs with a gap between them.
    expect(teamCellUnderGoal(report, 'screens', [{ from: day(1), to: day(22) }, { from: day(28), to: day(29) }]).cell.ids).toEqual([0]);
    // A goal over the whole compared span holds the whole cell.
    expect(teamCellUnderGoal(report, 'screens', [{ from: day(1), to: day(29) }])).toEqual({ cell: report.team.screens, whole: true });
  });

  it('leaves out a hire dated after the clock, which no goal span reaches', () => {
    const base = makeReport();
    const future = { candidateId: 'c6', reqId: 'r2', at: new Date(2026, 8, 30, 9).getTime(), creditId: 'rec-2', sourceCreditId: null, weight: 1.5 };
    const report = makeReport({
      items: { ...base.items, hires: [...base.items.hires, future] },
      team: { ...base.team, hires: { count: 2, weighted: 3, ids: [0, 1] } },
    });
    const under = teamCellUnderGoal(report, 'hires', [{ from: day(1), to: day(29) }]);
    expect(under.cell.ids).toEqual([0]);
    expect(under.whole).toBe(false);
  });

  it('counts outreach over the counted weeks a goal covers only', () => {
    const snapshot = makeSnapshot([...OUTREACH_ROWS, outreachRow({ week_start: '2026-09-14', contacted: 30, interested: 1 })]);
    snapshot.weeks = [{ week_start: '2026-09-14', synced_at: SYNCED_AT, truncated: false }, ...(snapshot.weeks ?? [])];
    const f = buildOutreachFacts(makeSummary(snapshot), snapshot, USERS);
    expect(f.countedWeeks).toEqual(['2026-09-14', '2026-09-21']);
    expect(f.team?.contacted).toBe(200);
    const under = outreachUnderGoal(f, [{ from: day(21), to: day(27) }]);
    expect(under).toEqual(expect.objectContaining({ contacted: 170, weeks: ['2026-09-21'], whole: false }));
    expect(under.rowIds).toHaveLength(4);
    expect(outreachUnderGoal(f, [{ from: day(14), to: day(27) }]).whole).toBe(true);
  });
});

describe('open reqs on the rows', () => {
  it('reads a person without a report row from the owners map: 0 when they own none, unknown on a report that did not keep it', () => {
    const report = makeReport({ recentRowKinds: { 'zed-1': 'sourcer', 'src-1': 'sourcer' }, openReqIdsByOwner: { 'rec-1': ['r-1'], 'zed-1': ['r-9'] } });
    const recent = mergeProductivityRows({ report: { ...report, rows: report.rows.filter(r => r.key !== 'src-1') }, outreach: facts(makeSnapshot([], false)), users: USERS }).recentOnly;
    expect(recent.find(r => r.key === 'zed-1')).toMatchObject({ openReqsOwned: 1, openReqIds: ['r-9'] });
    expect(recent.find(r => r.key === 'src-1')).toMatchObject({ openReqsOwned: 0, openReqIds: [] });
    const cached = mergeProductivityRows({ report: { ...makeReport({ recentRowKinds: { 'zed-1': 'sourcer' } }) }, outreach: facts(makeSnapshot([], false)), users: USERS }).recentOnly;
    expect(cached.find(r => r.key === 'zed-1')).toMatchObject({ openReqsOwned: null, openReqIds: null });
  });

  it('sorts by open reqs', () => {
    const report = makeReport();
    const rows = mergeProductivityRows({ report, outreach: facts(makeSnapshot([], false)), users: USERS }).people;
    const sorted = sortProductivityRows(report, rows.map((r, i) => ({ ...r, openReqsOwned: i })), 'openReqs', 'desc', 'raw', nameOf);
    expect(sorted.map(r => r.openReqsOwned)).toEqual([...sorted.map(r => r.openReqsOwned)].sort((a, b) => (b ?? -1) - (a ?? -1)));
    expect(columnValue(report, { ...rows[0], openReqsOwned: 7 }, 'openReqs', 'raw')).toBe(7);
  });
});
