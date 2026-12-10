/**
 * Regressions for the 2026-09-30 calculations review (CR1–CR5), each the
 * review's own reproduction kept as a test:
 *
 *   CR1  a sourcer known from this week's Juicebox outreach keeps their GH hire
 *   CR2  the recent weeks' credit does not move when only the master range does,
 *        Juicebox identity included (follow-up review), and a source-credited
 *        outcome gives its sourcer a row (operator decision, 2026-09-30)
 *   CR3  screen yield never counts a booking that was not held as an advance
 *   CR4  a person's count is compared with their goal only over the goal's days
 *   CR5  one scorecard never answers two interviews in follow-up latency
 *
 * and the final verification's findings on the Productivity rows: a
 * selected person's credited outcomes never vanish, one person (records that
 * share an email) is one row, and who sources reads the org's source mappings.
 */
import { establishedSourcerIdsOf, measureRecruiterProductivity, showsSourcing } from '../recruiterProductivityService';
import { normalizeSources } from '../enrichment/sourceNormalizer';
import { buildEventIndex, calculateExecutionVolumeMetrics } from '../metricsEngine';
import { buildTeamGoalFigures } from '../../hooks/useTeamGoalFigures';
import { sumTargets } from '../teamGoals';
import { buildOutreachSummary, matchOutreachPeople, samePersonIdsOf } from '../outreachService';
import { buildOutreachFacts, cellUnderGoal, mergeProductivityRows, outreachSourcerIds, recentOutreachSourcerIds } from '../../components/v2/activity/productivityRows';
import { req, cand, interview, card, CONFIG, USERS, ASOF, sep, ago, RANGE_NOW } from '../__fixtures__/productivityFixtures';
import * as outreachFixture from '../../components/v2/activity/__fixtures__/productivityFixture';
import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus, UserRole, type User } from '../../types/entities';
import { GOAL_MEASURES } from '../../types/teamGoalTypes';
import type { MetricFilters } from '../../types/metrics';
import type { SourcingActivityRow } from '../../types/outreach';
import type { TeamGoalRevision } from '../teamGoals';

jest.mock('../../hooks/useTeamGoals', () => ({ useTeamGoals: jest.fn() }));

const measure = (data: Partial<Parameters<typeof measureRecruiterProductivity>[0]>, filters: MetricFilters = RANGE_NOW, extra: Partial<Parameters<typeof measureRecruiterProductivity>[0]> = {}) =>
  measureRecruiterProductivity({
    users: USERS, config: CONFIG, complexityScores: new Map(), asOf: ASOF, events: [], requisitions: [], candidates: [],
    ...data, filters, ...extra,
  });

const thisWeek: MetricFilters = { ...RANGE_NOW, dateRange: { startDate: sep(7, 0), endDate: sep(13, 23) } };
const closedReq = req({ req_id: 'closed', recruiter_id: 'rec-1', status: RequisitionStatus.Closed, closed_at: sep(4) });
const hired = cand({
  candidate_id: 'hired', req_id: 'closed', disposition: CandidateDisposition.Hired, is_hire: true,
  hired_at: sep(3), applied_at: sep(1), sourced_by_id: 'src-1', normalized_source_category: 'Sourced', source_type: 'Prospecting',
});
const lastWeekOf = (report: ReturnType<typeof measure>) => report.recentWeeks!.find(w => w.start === new Date(2026, 7, 31).getTime())!;

describe('CR2: recent weeks are credited by their own window', () => {
  it('keeps last week\'s recruiter credit whether the range is two weeks or this week', () => {
    const broad = lastWeekOf(measure({ requisitions: [closedReq], candidates: [hired] }));
    const narrow = lastWeekOf(measure({ requisitions: [closedReq], candidates: [hired] }, thisWeek));
    expect(broad.rows['rec-1']?.hires.count).toBe(1);
    expect(narrow.rows['rec-1']?.hires.count).toBe(1);
    expect(narrow.rows.__unattributed__?.hires.count ?? 0).toBe(0);
    expect(narrow.cells.hires.count).toBe(broad.cells.hires.count);
  });

  it('keeps a selected sourcer\'s last-week hire under any range, and lists them for the weekly view', () => {
    for (const filters of [RANGE_NOW, thisWeek]) {
      const report = measure({ requisitions: [closedReq], candidates: [hired] }, { ...filters, recruiterIds: ['src-1'] });
      expect(lastWeekOf(report).cells.hires.count).toBe(1);
      expect(lastWeekOf(report).rows['src-1']?.hires.count).toBe(1);
      expect(report.recentRowKinds?.['src-1']).toBe('sourcer');
    }
  });
});

describe('CR2 follow-up: the recent weeks\' Juicebox people do not depend on the range', () => {
  // The follow-up review's case: sourced Jan 1 (before the recent weeks, so
  // no recent add can stand in for identity), hired Sep 23, and Sam's matched
  // outreach only in the week of Sep 21. Clock Tue Sep 29.
  const users = outreachFixture.USERS;
  const NOW = outreachFixture.NOW;
  const snapshot = outreachFixture.makeSnapshot(outreachFixture.OUTREACH_ROWS.filter(row => row.week_start === '2026-09-21'));
  const oldSourcedHire = { ...hired, applied_at: new Date(2026, 0, 1), hired_at: new Date(2026, 8, 23) };
  const openReq = req({ req_id: 'open', recruiter_id: 'rec-1' });
  // A screen Sam sat last week: no source credit, so only outreach can name him for it.
  const screenSatBySam = interview('sam-screen', 'screened', 'open', 'SCREEN', new Date(2026, 8, 22, 10), { interviewers: ['src-1'] });
  const ranges = [
    { startDate: new Date(2026, 8, 1), endDate: new Date(2026, 8, 30, 23, 59) },
    { startDate: new Date(2026, 8, 28), endDate: new Date(2026, 9, 4, 23, 59) },
  ];
  const weekOf21 = (report: ReturnType<typeof measure>) => report.recentWeeks!.find(w => w.start === new Date(2026, 8, 21).getTime())!;
  const run = (dateRange: { startDate: Date; endDate: Date }, recruiterIds: string[] | undefined, data: Partial<Parameters<typeof measure>[0]>) => {
    const filters: MetricFilters = { ...RANGE_NOW, dateRange, ...(recruiterIds ? { recruiterIds } : {}) };
    // What the page hands the run: the range's people and the recent weeks' people, each from the real builders.
    const summary = buildOutreachSummary({ snapshot, window: { kind: 'range', dateRange }, filters, users, now: NOW });
    const sourcerIds = outreachSourcerIds(buildOutreachFacts(summary, snapshot, users, recruiterIds ?? null));
    const recentSourcerIds = recentOutreachSourcerIds(snapshot, users, NOW);
    return { sourcerIds, recentSourcerIds, report: measure({ users, ...data }, filters, { asOf: NOW, sourcerIds, recentSourcerIds }) };
  };

  it('takes the range\'s people from the range, and the recent weeks\' people from the recent weeks alone', () => {
    expect(run(ranges[0], undefined, {}).sourcerIds).toEqual(['rec-1', 'src-1', 'zed-1']);
    expect(run(ranges[1], undefined, {}).sourcerIds).toEqual([]);
    expect(run(ranges[0], undefined, {}).recentSourcerIds).toEqual(['rec-1', 'src-1', 'zed-1']);
    expect(run(ranges[1], ['src-1'], {}).recentSourcerIds).toEqual(['rec-1', 'src-1', 'zed-1']);
  });

  it.each([
    ['the whole team', undefined],
    ['Sam selected', ['src-1']],
  ])('keeps last week\'s hire for %s under Sep 1–30 and Sep 28–Oct 4', (_label, recruiterIds) => {
    const [broad, narrow] = ranges.map(r => weekOf21(run(r, recruiterIds, { requisitions: [closedReq], candidates: [oldSourcedHire] }).report));
    expect(broad.cells.hires.count).toBe(1);
    expect(narrow.cells.hires.count).toBe(broad.cells.hires.count);
    expect(narrow.rows['src-1']?.hires.count).toBe(1);
    expect(broad.rows['src-1']?.hires.count).toBe(1);
  });

  it.each([
    ['the whole team', undefined],
    ['Sam selected', ['src-1']],
  ])('keeps the screen Sam sat last week on his row for %s, whatever the range', (_label, recruiterIds) => {
    const data = { requisitions: [openReq], candidates: [cand({ candidate_id: 'screened', req_id: 'open' })], events: [screenSatBySam] };
    for (const dateRange of ranges) {
      const { report } = run(dateRange, recruiterIds, data);
      expect(weekOf21(report).rows['src-1']?.screens.count).toBe(1);
      expect(weekOf21(report).cells.screens.count).toBe(1);
      expect(weekOf21(report).rows.__unattributed__?.screens.count ?? 0).toBe(0);
      expect(report.recentRowKinds?.['src-1']).toBe('sourcer');
    }
  });

  it('names a person from this week\'s outreach alone, and the builder adds nothing to any count', () => {
    const current = outreachFixture.makeSnapshot(outreachFixture.OUTREACH_ROWS.filter(row => row.week_start === '2026-09-28'));
    expect(recentOutreachSourcerIds(current, users, NOW)).toEqual(['src-1']);
    // Weeks outside the recent eight name no one.
    expect(recentOutreachSourcerIds(snapshot, users, new Date(2026, 11, 1))).toEqual([]);
  });
});

describe('CR2 policy: a source-credited outcome gives its sourcer a row (operator decision, 2026-09-30)', () => {
  type Channel = 'Sourced' | 'Referral' | 'Applied (Job Board)' | 'Unknown';
  // A hire credited to no recruiter (the residual holds it in the team view),
  // source-credited to `by`. No outreach, no add in the range.
  // A Sourced channel the ATS named (source type Prospecting): a credit alone does not show someone sources.
  const named = (channel: Channel) => (channel === 'Sourced' ? { raw_source: 'LinkedIn', source_type: 'Prospecting' } : {});
  const quietHire = (by: string, channel: Channel = 'Sourced') => cand({
    candidate_id: 'quiet', req_id: 'closed', disposition: CandidateDisposition.Hired, is_hire: true, attributed_recruiter_id: null,
    hired_at: sep(3), applied_at: new Date(2026, 0, 1), sourced_by_id: by, normalized_source_category: channel, ...named(channel),
  });
  /** An application `by` sourced last year: what shows they source, in no period. */
  const sourcedLastYear = (by: string) => cand({
    candidate_id: 'old', req_id: 'closed', applied_at: new Date(2025, 10, 3), sourced_by_id: by, normalized_source_category: 'Sourced', ...named('Sourced'),
  });
  const run = (by: string, filters: MetricFilters = RANGE_NOW, channel?: Channel, history: ReturnType<typeof cand>[] = []) =>
    measure({ requisitions: [closedReq], candidates: [quietHire(by, channel), ...history] }, filters);

  it('gives a quiet eligible sourcer a row with the hire, on top of the residual, the team counting it once', () => {
    const report = run('src-1');
    expect(report.rows.find(r => r.key === 'src-1')).toMatchObject({ kind: 'sourcer' });
    expect(report.rows.find(r => r.key === 'src-1')?.cells.hires.count).toBe(1);
    expect(report.rows.find(r => r.key === '__unattributed__')?.cells.hires.count).toBe(1);
    expect(report.team.hires.count).toBe(1);
    expect(report.notes.downstreamOnSourcerRows.hires).toBe(1);
    // Under a selection of the sourcer, the hire stays in view.
    const selected = run('src-1', { ...RANGE_NOW, recruiterIds: ['src-1'] });
    expect(selected.team.hires.count).toBe(1);
    expect(selected.rows.map(r => r.key)).toEqual(['src-1']);
  });

  it.each([
    ['a departed person', 'departed', 'Sourced'],
    ['a placeholder', 'gh-recruiter-unknown', 'Sourced'],
    ['an employee whose only credit is a referral', 'ref-1', 'Referral'],
    ['someone credited only through a job board', 'src-1', 'Applied (Job Board)'],
    ['someone credited only through Other (Unknown)', 'hm-1', 'Unknown'],
  ] as const)('gives %s no row on the board; the hire stays on Unattributed and in the team', (_label, by, channel) => {
    const report = run(by, RANGE_NOW, channel);
    expect(report.rows.find(r => r.key === by)).toBeUndefined();
    expect(report.rows.find(r => r.key === '__unattributed__')?.cells.hires.count).toBe(1);
    expect(report.team.hires.count).toBe(1);
    expect(report.recentRowKinds?.[by]).toBeUndefined();
  });

  it.each([
    ['a departed person', 'departed', 'Sourced'],
    ['a placeholder', 'gh-recruiter-unknown', 'Sourced'],
  ] as const)('gives %s no row even when selected: the selection rule keeps departed and placeholder people out', (_label, by, channel) => {
    const selected = run(by, { ...RANGE_NOW, recruiterIds: [by] }, channel);
    expect(selected.rows).toEqual([]);
    expect(selected.team.hires.count).toBe(0);
  });

  it.each([
    ['an employee whose only credit is a referral', 'ref-1', 'Referral'],
    ['someone credited only through a job board', 'src-1', 'Applied (Job Board)'],
    ['someone credited only through Other (Unknown)', 'hm-1', 'Unknown'],
  ] as const)('keeps the hire of %s in view when they are selected: a sourcer row and the selected total', (_label, by, channel) => {
    const selected = run(by, { ...RANGE_NOW, recruiterIds: [by] }, channel);
    expect(selected.rows.map(r => [r.key, r.kind, r.cells.hires.count])).toEqual([[by, 'sourcer', 1]]);
    expect(selected.team.hires.count).toBe(1);
    expect(selected.items.hires[selected.rows[0].cells.hires.ids[0]].candidateId).toBe('quiet');
    // The recent weeks follow the same rule (Sep 3 is in them).
    expect(selected.recentRowKinds?.[by]).toBe('sourcer');
  });

  it('gives someone who sourced last year a row with a job-board hire credited to them this period', () => {
    const report = run('src-1', RANGE_NOW, 'Applied (Job Board)', [sourcedLastYear('src-1')]);
    expect(report.rows.find(r => r.key === 'src-1')).toMatchObject({ kind: 'sourcer' });
    expect(report.rows.find(r => r.key === 'src-1')?.cells.hires.count).toBe(1);
    expect(report.rows.find(r => r.key === '__unattributed__')?.cells.hires.count).toBe(1);
    expect(report.team.hires.count).toBe(1);
    expect(report.team).toEqual(run('src-1', RANGE_NOW, 'Applied (Job Board)').team);
    const selected = run('src-1', { ...RANGE_NOW, recruiterIds: ['src-1'] }, 'Applied (Job Board)', [sourcedLastYear('src-1')]);
    expect(selected.team.hires.count).toBe(1);
  });

  it('keeps team totals the same whoever the credit names', () => {
    const teams = ['src-1', 'departed', 'gh-recruiter-unknown'].map(by => run(by).team);
    expect(teams[1]).toEqual(teams[0]);
    expect(teams[2]).toEqual(teams[0]);
  });
});

describe('CR1: a sourcer known from this week\'s outreach keeps their hire', () => {
  const currentRange = { startDate: new Date(2026, 8, 28), endDate: new Date(2026, 9, 4, 23, 59) };
  const snapshot = outreachFixture.makeSnapshot();
  const summary = buildOutreachSummary({
    snapshot, window: { kind: 'range', dateRange: currentRange },
    filters: { dateRange: currentRange, useWeighted: false, normalizeByLoad: false, recruiterIds: ['src-1'] },
    users: outreachFixture.USERS, now: outreachFixture.NOW,
  });
  const facts = buildOutreachFacts(summary, snapshot, outreachFixture.USERS, ['src-1']);
  const currentHire = { ...hired, hired_at: new Date(2026, 8, 29, 10) };
  const run = (sourcerIds: string[]) => measure(
    { requisitions: [closedReq], candidates: [currentHire], users: outreachFixture.USERS },
    { ...thisWeek, dateRange: currentRange, recruiterIds: ['src-1'] },
    { sourcerIds, asOf: outreachFixture.NOW },
  );

  it('names this week\'s Juicebox people as known, without adding their outreach to any total', () => {
    expect(facts.current?.contacted).toBeGreaterThan(0);
    expect(outreachSourcerIds(facts)).toContain('src-1');
    expect(facts.team).toBeNull();
  });

  it('counts the selected sourcer\'s GH hire, with its row and its evidence, from this week\'s outreach identity', () => {
    const report = run(outreachSourcerIds(facts));
    expect(report.team.hires.count).toBe(1);
    const row = report.rows.find(r => r.key === 'src-1');
    expect(row?.cells.hires.count).toBe(1);
    expect(report.items.hires[row!.cells.hires.ids[0]].candidateId).toBe('hired');
  });
});

describe('CR3: screen yield reads only bookings that were held', () => {
  const openReq = req({ req_id: 'open', recruiter_id: 'rec-1' });
  const screen = interview('screen', 'screened', 'open', 'SCREEN', sep(1), { interviewers: ['rec-1'] });
  const yieldOf = (events: ReturnType<typeof interview>[], held?: Set<ReturnType<typeof interview>>) =>
    calculateExecutionVolumeMetrics(events, [openReq], 'rec-1', RANGE_NOW, CONFIG, buildEventIndex(events), undefined, false, 1, undefined, held).screenYield;

  it('does not count a future or a lapsed HM booking as an advance', () => {
    for (const at of [new Date(2030, 8, 10), sep(3)]) {
      const booking = interview('booking', 'screened', 'open', 'HM_SCREEN', at, { type: EventType.INTERVIEW_SCHEDULED });
      expect(yieldOf([screen, booking]).advanced).toBe(0);
    }
  });

  it('counts a booking the calendar calls held, and a completed HM interview', () => {
    const booking = interview('booking', 'screened', 'open', 'HM_SCREEN', sep(3), { type: EventType.INTERVIEW_SCHEDULED });
    expect(yieldOf([screen, booking], new Set([booking])).advanced).toBe(1);
    const held = interview('hm', 'screened', 'open', 'HM_SCREEN', sep(3));
    expect(yieldOf([screen, held]).advanced).toBe(1);
  });
});

describe('CR4: a person\'s count meets their goal only over the goal\'s days', () => {
  const targets = Object.fromEntries(GOAL_MEASURES.map(m => [m, { raw: m === 'screens' ? 7 : null, weighted: null }])) as TeamGoalRevision['targets'];
  const people = new Map([['rec-1', targets]]);
  const revision: TeamGoalRevision = {
    revision: 1, effectiveFrom: '2026-09-07', effectiveTo: null, label: null, updatedBy: 'admin', updatedAt: '2026-09-07',
    targets: sumTargets(people.values()), people, peopleCounted: 1,
  };
  const goals = buildTeamGoalFigures({ status: 'ready', message: null, revisions: [revision], local: false }, {
    range: { start: new Date(2026, 7, 31), end: sep(9, 23) }, countedThrough: sep(9, 23), mode: 'raw', selectedPeople: null,
    atsNarrowedBy: [], outreachWeeks: [], thisWeekStart: sep(7, 0), nextWeekStart: sep(14, 0),
  }, ASOF);
  const openReq = req({ req_id: 'open', recruiter_id: 'rec-1' });
  const oldScreens = Array.from({ length: 10 }, (_, i) => interview(`old-${i}`, `old-candidate-${i}`, 'open', 'SCREEN', sep(1), { interviewers: ['rec-1'] }));
  const report = measure({ requisitions: [openReq], events: oldScreens });

  it('gives the goal with the days it covers, and keeps the range\'s full count', () => {
    const goal = goals.goalFor!.range('rec-1', 'screens')!;
    expect(goal.target).toBeCloseTo(3, 9);
    expect(goal.partial).toBe(true);
    expect(goal.partialLabel).toBe('Since Sep 7');
    const row = report.rows.find(r => r.key === 'rec-1')!;
    expect(row.cells.screens.count).toBe(10);
    // Under the goal: none of the ten screens, so the pairing is 0 / 3, not 10 / 3.
    expect(cellUnderGoal(report, 'screens', row.cells.screens, goal.spans).cell.count).toBe(0);
  });

  it('counts what falls under the goal when some does', () => {
    const later = interview('later', 'later-candidate', 'open', 'SCREEN', sep(8), { interviewers: ['rec-1'] });
    const withLater = measure({ requisitions: [openReq], events: [...oldScreens, later] });
    const goal = goals.goalFor!.range('rec-1', 'screens')!;
    const row = withLater.rows.find(r => r.key === 'rec-1')!;
    const under = cellUnderGoal(withLater, 'screens', row.cells.screens, goal.spans).cell;
    expect(row.cells.screens.count).toBe(11);
    expect(under.count).toBe(1);
    expect(withLater.visits[under.ids[0]].startedAt).toBe(sep(8).getTime());
  });
});

describe('CR5: follow-up latency matches each scorecard to its own interview', () => {
  const openReq = req({ req_id: 'open', recruiter_id: 'rec-1' });
  const first = interview('first', 'feedback-person', 'open', 'HM_SCREEN', sep(1, 10), { step: 101, interviewers: ['hm-1'] });
  const second = interview('second', 'feedback-person', 'open', 'FINAL', sep(2, 10), { step: 202, interviewers: ['hm-1'] });
  const cardForSecond = card('card-second', 'feedback-person', 'open', sep(2, 11), 'hm-1', 202);

  it('answers only interview 202, in either input order, leaving 101 unanswered', () => {
    for (const events of [[first, second, cardForSecond], [cardForSecond, second, first]]) {
      const result = calculateExecutionVolumeMetrics(events, [openReq], 'rec-1', RANGE_NOW, CONFIG, buildEventIndex(events));
      expect(result.followUpVelocityMedian).toBe(1);
    }
  });

  it('does not guess when a card without an id could belong to either interview', () => {
    const loose = card('card-loose', 'feedback-person', 'open', sep(2, 11), 'hm-1', null);
    const a = interview('a', 'feedback-person', 'open', 'HM_SCREEN', sep(1, 10), { interviewers: ['hm-1'] });
    const b = interview('b', 'feedback-person', 'open', 'FINAL', sep(2, 10), { interviewers: ['hm-1'] });
    const events = [a, b, loose];
    const result = calculateExecutionVolumeMetrics(events, [openReq], 'rec-1', RANGE_NOW, CONFIG, buildEventIndex(events));
    expect(result.followUpVelocityMedian).toBeNull();
  });
});

describe('Final verification: a selected person\'s credited outcomes never vanish (owner decision, 2026-09-30)', () => {
  // The finding's case: a closed req owned by rec-2, and a hire on Sep 3
  // source-credited to src-1 (role Recruiter, owns no req, no outreach, no
  // add in the range), through a channel that does not show sourcing.
  const ownedByRec2 = req({ req_id: 'closed', recruiter_id: 'rec-2', status: RequisitionStatus.Closed, closed_at: sep(4) });
  const channels: Array<[string, object]> = [
    ['a job board', { source: 'Indeed', raw_source: 'Indeed', normalized_source_category: 'Applied (Job Board)' }],
    ['a referral', { source: 'Referral', raw_source: 'Referral', normalized_source_category: 'Referral' }],
    // Greenhouse sent no source name; the credit alone files it as Sourced.
    ['no source name', { source: null, raw_source: null, normalized_source_category: 'Sourced' }],
  ];
  const hireVia = (fields: object) => cand({
    candidate_id: 'h', req_id: 'closed', disposition: CandidateDisposition.Hired, is_hire: true,
    hired_at: sep(3), applied_at: new Date(2026, 0, 1), sourced_by_id: 'src-1', ...fields,
  });
  const selectSrc1 = (filters: MetricFilters = RANGE_NOW): MetricFilters => ({ ...filters, recruiterIds: ['src-1'] });

  it.each(channels)('selected, keeps a hire credited through %s on their sourcer row, in the selected total, with its evidence', (_label, fields) => {
    const report = measure({ requisitions: [ownedByRec2], candidates: [hireVia(fields)] }, selectSrc1());
    expect(report.rows.map(r => [r.key, r.kind, r.cells.hires.count])).toEqual([['src-1', 'sourcer', 1]]);
    expect(report.team.hires.count).toBe(1);
    expect(report.items.hires[report.rows[0].cells.hires.ids[0]].candidateId).toBe('h');
    // The recent weeks apply the same rule: Sep 3 is in the week of Aug 31.
    expect(lastWeekOf(report).rows['src-1']?.hires.count).toBe(1);
    expect(lastWeekOf(report).cells.hires.count).toBe(1);
    expect(report.recentRowKinds?.['src-1']).toBe('sourcer');
  });

  it.each(channels)('unselected, gives someone credited only through %s no row; the hire stays with the recruiter', (_label, fields) => {
    const report = measure({ requisitions: [ownedByRec2], candidates: [hireVia(fields)] });
    expect(report.rows.map(r => [r.key, r.kind, r.cells.hires.count])).toEqual([['rec-2', 'recruiter', 1]]);
    expect(report.team.hires.count).toBe(1);
    expect(report.recentRowKinds?.['src-1']).toBeUndefined();
    expect(lastWeekOf(report).rows['src-1']).toBeUndefined();
    expect(lastWeekOf(report).rows['rec-2']?.hires.count).toBe(1);
  });

  it('keeps the selected person\'s hire in a range holding only the hire, as the recent weeks do (rule a vs rule c)', () => {
    // The finding's case: src-1 credited with no source name on an add (Sep 2)
    // and on an old application hired Sep 8. Sep 7–13 holds the hire, not the add.
    const r1 = req({ req_id: 'r1', recruiter_id: 'rec-1' });
    const unnamed = { source: null, raw_source: null, sourced_by_id: 'src-1', normalized_source_category: 'Sourced' } as object;
    const add = cand({ candidate_id: 'new-add', req_id: 'r1', applied_at: sep(2), ...unnamed });
    const oldHire = cand({
      candidate_id: 'old-hire', req_id: 'r1', applied_at: new Date(2026, 3, 1), disposition: CandidateDisposition.Hired, is_hire: true, hired_at: sep(8), ...unnamed,
    });
    for (const filters of [RANGE_NOW, thisWeek]) {
      const report = measure({ requisitions: [r1], candidates: [add, oldHire] }, selectSrc1(filters));
      expect(report.rows.map(r => [r.key, r.kind, r.cells.hires.count])).toEqual([['src-1', 'sourcer', 1]]);
      expect(report.team.hires.count).toBe(1);
      const week7 = report.recentWeeks!.find(w => w.start === new Date(2026, 8, 7).getTime())!;
      expect(week7.rows['src-1']?.hires.count).toBe(1);
    }
  });
});

describe('Final verification: one person, one row (PlatoVue records that share an email)', () => {
  // The finding's case: Sam has two PlatoVue records with one email (src-1
  // primary, src-1b), outreach matched to Sam, and a prospect hire credited
  // to src-1b. Range Sep 1–30, clock Sep 29.
  const users: User[] = [
    ...outreachFixture.USERS,
    { user_id: 'src-1b', name: 'Sam Sourcer', role: UserRole.Sourcer, team: 'TA', manager_user_id: null, email: ' Sam@Co.test' },
  ];
  const closed = req({ req_id: 'closed', recruiter_id: 'rec-1', status: RequisitionStatus.Closed, closed_at: new Date(2026, 8, 4) });
  const aliasHire = cand({
    candidate_id: 'hired', req_id: 'closed', disposition: CandidateDisposition.Hired, is_hire: true, applied_at: new Date(2026, 0, 1),
    hired_at: new Date(2026, 8, 23), sourced_by_id: 'src-1b', is_prospect: true, normalized_source_category: 'Sourced',
  });
  const snapshot = outreachFixture.makeSnapshot(outreachFixture.OUTREACH_ROWS);
  const dateRange = { startDate: outreachFixture.RANGE_START, endDate: outreachFixture.RANGE_END };
  const run = (selection: string[] | undefined, data: Partial<Parameters<typeof measure>[0]> = {}, people: User[] = users) => {
    const filters: MetricFilters = { ...RANGE_NOW, dateRange, recruiterIds: selection };
    const summary = buildOutreachSummary({ snapshot, window: { kind: 'range', dateRange }, filters, users: people, now: outreachFixture.NOW });
    const facts = buildOutreachFacts(summary, snapshot, people, selection ?? null);
    const report = measure(
      { requisitions: [closed], candidates: [aliasHire], users: people, ...data },
      filters,
      { asOf: outreachFixture.NOW, sourcerIds: outreachSourcerIds(facts), recentSourcerIds: recentOutreachSourcerIds(snapshot, people, outreachFixture.NOW) },
    );
    return { report, merged: mergeProductivityRows({ report, outreach: facts, users: people }) };
  };
  const line = (row: { key: string; kind: string; cells: { hires: { count: number } } | null; outreach: { count: number | null } }) =>
    `${row.key}:${row.kind}:h${row.cells?.hires.count}:out${row.outreach.count}`;

  it('shows Sam once, with the alias\'s hire and his outreach counted once', () => {
    const { report, merged } = run(undefined);
    expect(merged.people.filter(p => p.kind !== 'juicebox').map(line)).toEqual([
      'rec-1:recruiter:h1:out40', 'src-1:sourcer:h1:out100', 'zed-1:sourcer:h0:out10',
    ]);
    // Every outreach count lands on one row: the people rows add up to the total.
    const outreachOnRows = [...merged.people, ...merged.residual].reduce((sum, row) => sum + (row.outreach.count ?? 0), 0);
    expect(outreachOnRows).toBe(merged.total.outreach.count);
    expect(merged.total.outreach.count).toBe(170);
    expect(report.team.hires.count).toBe(1);
    const sam = report.rows.find(r => r.key === 'src-1')!;
    expect(report.items.hires[sam.cells.hires.ids[0]]).toMatchObject({ candidateId: 'hired', sourceCreditId: 'src-1b' });
    expect(report.rows.find(r => r.key === 'src-1b')).toBeUndefined();
  });

  it.each([
    ['src-1', ['src-1']],
    ['src-1b', ['src-1b']],
    ['both records', ['src-1', 'src-1b']],
  ])('selecting %s selects Sam: his alias\'s hire, his outreach, one row', (_label, selection) => {
    const { report, merged } = run(selection);
    expect(merged.people.map(line)).toEqual(['src-1:sourcer:h1:out100']);
    expect(merged.total.cells?.hires.count).toBe(1);
    expect(merged.total.outreach.count).toBe(100);
    expect(report.items.hires[report.rows[0].cells.hires.ids[0]].candidateId).toBe('hired');
    // The selection the page reads names the person once (single-person mode holds for both records).
    expect(report.selection).toEqual(['src-1']);
  });

  it('puts a screen both of Sam\'s records sat on his one row, once', () => {
    const open = req({ req_id: 'open', recruiter_id: 'rec-1' });
    const screen = interview('both', 'screened', 'open', 'SCREEN', new Date(2026, 8, 22, 10), { interviewers: ['src-1', 'src-1b'] });
    const { report } = run(undefined, { requisitions: [closed, open], candidates: [aliasHire, cand({ candidate_id: 'screened', req_id: 'open' })], events: [screen] });
    expect(report.rows.find(r => r.key === 'src-1')?.cells.screens.count).toBe(1);
    expect(report.team.screens.count).toBe(1);
    expect(report.notes.screensMultiCredited).toBe(0);
    const week21 = report.recentWeeks!.find(w => w.start === new Date(2026, 8, 21).getTime())!;
    expect(week21.rows['src-1']?.screens.count).toBe(1);
    expect(week21.rows['src-1b']).toBeUndefined();
  });

  it('keeps a departed record\'s work on the person while another record is active, and gives an all-departed person no row', () => {
    const oldRecord = users.map(u => (u.user_id === 'src-1b' ? { ...u, recruiter_status: 'disabled' as const } : u));
    expect(run(undefined, {}, oldRecord).merged.people.find(p => p.key === 'src-1')?.cells?.hires.count).toBe(1);
    const allGone = users.map(u => (u.user_id === 'src-1b' || u.user_id === 'src-1' ? { ...u, recruiter_status: 'disabled' as const } : u));
    const { report } = run(undefined, {}, allGone);
    expect(report.rows.map(r => r.key)).not.toContain('src-1');
    expect(report.rows.find(r => r.key === 'rec-1')?.cells.hires.count).toBe(1);
    expect(report.team.hires.count).toBe(1);
  });

  it('keys a person with a recruiter record by it, and selecting their other record selects that row', () => {
    // Ana's second record (a sourcer record, same email) is the credited recruiter on a hire on rec-2's req.
    const people: User[] = [...users, { user_id: 'ana-src', name: 'Ana Recruiter', role: UserRole.Sourcer, team: 'TA', manager_user_id: null, email: 'ana@co.test' }];
    const r2 = req({ req_id: 'r2', recruiter_id: 'rec-2', status: RequisitionStatus.Closed, closed_at: new Date(2026, 8, 4) });
    const anaCredited = cand({
      candidate_id: 'ana-hire', req_id: 'r2', disposition: CandidateDisposition.Hired, is_hire: true, applied_at: new Date(2026, 8, 2),
      hired_at: new Date(2026, 8, 10), attributed_recruiter_id: 'ana-src',
    });
    const { report } = run(['ana-src'], { requisitions: [closed, r2], candidates: [anaCredited] }, people);
    expect(report.rows.map(r => [r.key, r.kind, r.cells.hires.count])).toEqual([['rec-1', 'recruiter', 1]]);
    expect(report.team.hires.count).toBe(1);
  });
});

describe('Final verification: who sources reads the org\'s source mappings', () => {
  const closed = req({ req_id: 'closed', recruiter_id: 'rec-2', status: RequisitionStatus.Closed, closed_at: sep(4) });
  it.each([
    // Unmapped by default: the credit alone files it as Sourced.
    ['a source only the org names', 'Talent Hunt'],
    // Filed as a job board by default; this org says its resume search is sourcing.
    ['a source the default files elsewhere', 'Indeed Resume'],
  ])('counts %s that the org maps to Sourced as sourcing', (_label, rawSource) => {
    const mapping = [{ rawSource, category: 'Sourced' as const }];
    const [hire] = normalizeSources([cand({
      candidate_id: 'h', req_id: 'closed', disposition: CandidateDisposition.Hired, is_hire: true, hired_at: sep(3),
      applied_at: new Date(2026, 0, 1), sourced_by_id: 'src-1', raw_source: rawSource,
    })], mapping).candidates;
    expect(hire.normalized_source_category).toBe('Sourced');
    expect(showsSourcing(hire)).toBe(false);
    expect(showsSourcing(hire, mapping)).toBe(true);
    // Kept apart per mapping set: the default answer is not reused for the org's.
    expect([...establishedSourcerIdsOf([hire])]).toEqual([]);
    const established = [...establishedSourcerIdsOf([hire], mapping)];
    expect(established).toEqual(['src-1']);
    // No add in the range, no outreach: rule c gives the row, on the board.
    const report = measure({ requisitions: [closed], candidates: [hire] }, RANGE_NOW, { establishedSourcerIds: established });
    expect(report.rows.map(r => [r.key, r.kind, r.cells.hires.count])).toEqual([['rec-2', 'recruiter', 1], ['src-1', 'sourcer', 1]]);
    expect(report.team.hires.count).toBe(1);
    expect(report.recentRowKinds?.['src-1']).toBe('sourcer');
  });
});

describe('Final verification, round 2: merging a person\'s records loses nothing either record showed', () => {
  const recentWeekOf = (report: ReturnType<typeof measure>, start: Date) =>
    report.recentWeeks!.find(w => w.start === start.getTime())!;
  const aug31 = new Date(2026, 7, 31);

  // Ana: a recruiter record (rec-1, owns a closed req, quiet) and an active
  // sourcer record (rec-1s, same email). rec-1s is the source credit (a
  // prospect) on a hire on rec-2's closed req, Sep 3.
  const ana: User[] = [
    ...USERS.map(u => (u.user_id === 'rec-1' ? { ...u, email: 'ana@co.test' } : u)),
    { user_id: 'rec-1s', name: 'Ana Recruiter', role: UserRole.Sourcer, team: 'TA', manager_user_id: null, email: 'ana@co.test' },
  ];
  const ownedByRec1 = req({ req_id: 'own', recruiter_id: 'rec-1', status: RequisitionStatus.Closed, closed_at: sep(4) });
  const ownedByRec2 = req({ req_id: 'other', recruiter_id: 'rec-2', status: RequisitionStatus.Closed, closed_at: sep(4) });
  const hireBy = (sourcedBy: string) => cand({
    candidate_id: 'h', req_id: 'other', disposition: CandidateDisposition.Hired, is_hire: true, hired_at: sep(3),
    applied_at: new Date(2026, 0, 1), sourced_by_id: sourcedBy, is_prospect: true, source: 'Sourced', normalized_source_category: 'Sourced',
  });

  it('carries the sourcer record\'s hire on Ana\'s recruiter row, on the board', () => {
    const report = measure({ requisitions: [ownedByRec1, ownedByRec2], candidates: [hireBy('rec-1s')], users: ana });
    expect(report.rows.map(r => [r.key, r.kind, r.cells.hires.count])).toEqual([['rec-1', 'recruiter', 1], ['rec-2', 'recruiter', 1]]);
    expect(report.team.hires.count).toBe(1);
    const anaRow = report.rows.find(r => r.key === 'rec-1')!;
    expect(anaRow.userIds).toEqual(['rec-1', 'rec-1s']);
    expect(report.items.hires[anaRow.cells.hires.ids[0]]).toMatchObject({ candidateId: 'h', sourceCreditId: 'rec-1s' });
    // On two rows, one team hire: the footnote says so.
    expect(report.notes.downstreamOnSourcerRows.hires).toBe(1);
    expect(recentWeekOf(report, aug31).rows).toEqual(expect.objectContaining({
      'rec-1': expect.objectContaining({ hires: expect.objectContaining({ count: 1 }) }),
      'rec-2': expect.objectContaining({ hires: expect.objectContaining({ count: 1 }) }),
    }));
    expect(report.recentRowKinds?.['rec-1']).toBe('recruiter');
  });

  it.each([['rec-1s'], ['rec-1']])('selecting %s keeps the sourcer record\'s hire, in the selected total and the recent weeks', id => {
    const report = measure({ requisitions: [ownedByRec1, ownedByRec2], candidates: [hireBy('rec-1s')], users: ana }, { ...RANGE_NOW, recruiterIds: [id] });
    expect(report.rows.map(r => [r.key, r.kind, r.cells.hires.count])).toEqual([['rec-1', 'recruiter', 1]]);
    expect(report.team.hires.count).toBe(1);
    expect(report.selection).toEqual(['rec-1']);
    expect(report.selectionUserIds).toEqual(['rec-1', 'rec-1s']);
    expect(recentWeekOf(report, aug31).rows['rec-1']?.hires.count).toBe(1);
  });

  it('leaves a recruiter record\'s own source credit on another recruiter\'s req where it was', () => {
    // The base rule: a recruiter row takes downstream outcomes as the credited recruiter only.
    const report = measure({ requisitions: [ownedByRec1, ownedByRec2], candidates: [hireBy('rec-1')], users: ana });
    expect(report.rows.map(r => [r.key, r.kind, r.cells.hires.count])).toEqual([['rec-2', 'recruiter', 1]]);
    expect(report.notes.downstreamOnSourcerRows.hires).toBe(0);
  });

  // Kim: an old, departed recruiter record (rec-a) and the active one in use
  // (rec-b, owns the open req, sat the screen), one email.
  const kim: User[] = [
    ...USERS,
    { user_id: 'rec-a', name: 'Kim Old', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: 'kim@co.test', recruiter_status: 'disabled' },
    { user_id: 'rec-b', name: 'Kim', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: 'kim@co.test' },
  ];
  const openB = req({ req_id: 'open-b', recruiter_id: 'rec-b', status: RequisitionStatus.Open });
  const screened = cand({ candidate_id: 'c1', req_id: 'open-b', applied_at: sep(1) });
  const screen = interview('i1', 'c1', 'open-b', 'SCREEN', sep(3), { interviewers: ['rec-b'] });

  it('keys a person by their active record, never a departed one', () => {
    expect(samePersonIdsOf(kim).personOf('rec-a')).toBe('rec-b');
    const outreachRow = { recruiter_key: 'jb-kim', recruiter_email: 'KIM@co.test', recruiter_name: 'Kim', week_start: '2026-08-31' } as SourcingActivityRow;
    const match = matchOutreachPeople([outreachRow], kim);
    expect(match.people.get('person:kim@co.test')).toMatchObject({ primaryUserId: 'rec-b', name: 'Kim', departed: false });
    for (const selected of [undefined, ['rec-b'], ['rec-a']]) {
      const report = measure({ requisitions: [openB], candidates: [screened], events: [screen], users: kim }, { ...RANGE_NOW, recruiterIds: selected });
      expect(report.rows.map(r => [r.key, r.kind, r.cells.screens.count, r.openReqsOwned])).toEqual([['rec-b', 'recruiter', 1, 1]]);
      // The leaderboard looks the row up by req owner; team goals sit on the record in use.
      expect(report.rows[0].userIds).toEqual(['rec-a', 'rec-b']);
      expect(report.selection).toEqual(selected ? ['rec-b'] : null);
      expect(report.selectionUserIds).toEqual(selected ? ['rec-a', 'rec-b'] : null);
    }
  });

  it('names every record on the row when the owner is not the primary record', () => {
    // Two active recruiter records: the lower id is the primary, the req owner is the other.
    const twoActive = kim.map(u => (u.user_id === 'rec-a' ? { ...u, recruiter_status: undefined } : u));
    const report = measure({ requisitions: [openB], candidates: [screened], events: [screen], users: twoActive });
    expect(report.rows.map(r => [r.key, r.cells.screens.count, r.openReqsOwned])).toEqual([['rec-a', 1, 1]]);
    const byRecord = new Map(report.rows.flatMap(row => (row.userIds ?? [row.key]).map(id => [id, row] as const)));
    expect(byRecord.get('rec-b')?.cells.screens.count).toBe(1);
  });

  it('keeps a selected person\'s offer with no extended date in their footnote', () => {
    const r2 = req({ req_id: 'r2', recruiter_id: 'rec-2', status: RequisitionStatus.Open });
    const undated = cand({
      candidate_id: 'o', req_id: 'r2', applied_at: new Date(2026, 6, 1), offer_extended_at: null, offer_accepted_at: sep(3),
      sourced_by_id: 'src-1', source: 'Referral', raw_source: 'Referral', normalized_source_category: 'Referral',
    });
    expect(measure({ requisitions: [r2], candidates: [undated] }).notes.offersWithoutDate).toBe(1);
    const selected = measure({ requisitions: [r2], candidates: [undated] }, { ...RANGE_NOW, recruiterIds: ['src-1'] });
    expect(selected.notes.offersWithoutDate).toBe(1);
    expect(selected.notes.refs?.offersWithoutDate.map(r => r.candidateId)).toEqual(['o']);
    expect(selected.rows.map(r => [r.key, r.kind])).toEqual([['src-1', 'sourcer']]);
    // Unselected, a referral-only employee stays off the board.
    expect(measure({ requisitions: [r2], candidates: [undated] }).rows.map(r => r.key)).not.toContain('src-1');
  });
});

describe('round 3: a person picked by either record gets the same follow-ups', () => {
  // Ana has two active Recruiter records sharing an email (rec-1, rec-1b), each
  // owning a req. An onsite on rec-1b's req 8 days ago has no scorecard.
  const users = USERS.map(u => (u.user_id === 'rec-1' ? { ...u, email: 'ana@co.test' } : u))
    .concat([{ user_id: 'rec-1b', name: 'Ana Recruiter', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: 'ana@co.test' } as User]);
  const reqs = [req({ req_id: 'r1', recruiter_id: 'rec-1' }), req({ req_id: 'r1b', recruiter_id: 'rec-1b' })];
  const candidate = cand({ candidate_id: 'c1', req_id: 'r1b', current_stage: CanonicalStage.ONSITE });
  const events = [
    interview('s1', 'c1', 'r1b', 'SCREEN', ago(9), { interviewers: ['rec-1b'], step: 500 }),
    interview('e1', 'c1', 'r1b', 'ONSITE', ago(8), { interviewers: ['hm-1'], step: 501 }),
  ];
  const run = (recruiterIds?: string[]) => measureRecruiterProductivity({
    requisitions: reqs, candidates: [candidate], events, users, config: CONFIG, complexityScores: new Map(), asOf: ASOF,
    filters: { dateRange: { startDate: ago(28), endDate: ASOF }, useWeighted: false, normalizeByLoad: false, recruiterIds },
  });

  it('owes the same scorecards and chases the same people whichever record is picked', () => {
    const team = run();
    for (const picked of [['rec-1'], ['rec-1b']]) {
      const report = run(picked);
      expect(report.selection).toEqual(['rec-1']);
      expect(report.followUps.scorecards.owed).toBe(team.followUps.scorecards.owed);
      expect(report.followUps.scorecards.chase.map(c => `${c.reqId}/${c.chaserId}`)).toEqual(team.followUps.scorecards.chase.map(c => `${c.reqId}/${c.chaserId}`));
    }
    expect(team.followUps.scorecards.owed).toBeGreaterThan(0);
  });
});
