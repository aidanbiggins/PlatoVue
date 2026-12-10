/**
 * The By person table, rendered, when a person's goal covers only part of the
 * range (CR4): the cell keeps the range's full count, and a second line
 * compares only what is dated under the goal ("Since Sep 7: 1 / 3"), that
 * number opening exactly those rows. Real report (measureRecruiterProductivity
 * over the service fixtures), real goal figures (buildTeamGoalFigures); only
 * the drawer is mocked, to read what each click asks it to open.
 *
 * The clock is Wed Sep 9 2026, noon; the range is Mon Aug 31 – Sun Sep 13, so
 * goals are compared over Aug 31 – Sep 9.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { ProductivityTable } from '../ProductivityTable';
import { mergeProductivityRows, buildOutreachFacts, productivityWeekRows, sortProductivityRows, type ProductivityTableRow } from '../productivityRows';
import { rangeLabel, type ProductivityEvidenceContext } from '../productivityEvidence';
import { makeSnapshot, outreachRow } from '../__fixtures__/productivityFixture';
import { measureRecruiterProductivity } from '../../../../services/recruiterProductivityService';
import { buildOutreachSummary } from '../../../../services/outreachService';
import { evidenceLookup } from '../../../../services/evidenceRows';
import { sumTargets, type GoalTargets, type TeamGoalRevision } from '../../../../services/teamGoals';
import { buildTeamGoalFigures } from '../../../../hooks/useTeamGoalFigures';
import { ASOF, CONFIG, RANGE_NOW, USERS as SERVICE_USERS, aug, cand, interview, req, sep } from '../../../../services/__fixtures__/productivityFixtures';
import { GOAL_MEASURES, type GoalMeasure } from '../../../../types/teamGoalTypes';
import type { ProductivityMode } from '../../../../types/recruiterProductivityTypes';
import type { EvidenceRequest } from '../../../../types/evidence';
import type { SourcingActivityRow } from '../../../../services/juiceboxIntegrationService';
import { CandidateDisposition, CanonicalStage, type Candidate, type Event } from '../../../../types/entities';
import type { MetricFilters } from '../../../../types/metrics';

// The goals store is never read: the figures are built from the revisions below.
jest.mock('../../../../hooks/useTeamGoals', () => ({ useTeamGoals: jest.fn() }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
// The table reads no dashboard state; the module is stubbed so its worker imports never load.
const mockDashboard = { state: {} };
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => mockDashboard }));
const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence }) }));

// Ana has an email so her Juicebox rows match her; nothing on the ATS side reads it.
const USERS = SERVICE_USERS.map(u => (u.user_id === 'rec-1' ? { ...u, email: 'ana@co.test' } : u));
const REQS = [req({ req_id: 'r-ana', recruiter_id: 'rec-1' }), req({ req_id: 'r-ana-hard', recruiter_id: 'rec-1' }), req({ req_id: 'r-ben', recruiter_id: 'rec-2' })];

/** `n` screens on one day, sat by one person, each with its own candidate. */
function screensOn(prefix: string, who: string, reqId: string, at: Date, n: number): Event[] {
  return Array.from({ length: n }, (_, i) => interview(`${prefix}-${i}`, `${prefix}-cand-${i}`, reqId, 'SCREEN', at, { interviewers: [who] }));
}
const candidatesOf = (events: Event[]) => events.map(e => cand({ candidate_id: e.candidate_id, req_id: e.req_id }));

/** A weekly goal per person on one measure (screens unless named), in force from–to (YYYY-MM-DD; to null = open-ended). */
function revision(n: number, from: string, to: string | null, people: Record<string, { raw: number; weighted?: number }>, measure: GoalMeasure = 'screens'): TeamGoalRevision {
  const byPerson = new Map(Object.entries(people).map(([id, t]) => [id, Object.fromEntries(GOAL_MEASURES.map(m => [m, m === measure
    ? { raw: t.raw, weighted: t.weighted ?? null }
    : { raw: null, weighted: null }])) as Record<GoalMeasure, GoalTargets>]));
  return {
    revision: n, effectiveFrom: from, effectiveTo: to, label: null, updatedBy: 'admin', updatedAt: from,
    targets: sumTargets(byPerson.values()), people: byPerson, peopleCounted: byPerson.size,
  };
}

interface RenderOptions {
  /** Candidates beyond the ones the events name (hires, offers). */
  candidates?: Candidate[];
  /** Juicebox rows; without them Juicebox is not connected. */
  outreach?: { rows: SourcingActivityRow[]; weeks: string[]; syncedAt: string };
  filters?: MetricFilters;
}

function renderTable(events: Event[], revisions: TeamGoalRevision[], mode: ProductivityMode = 'raw', complexityScores = new Map<string, number>(), opts: RenderOptions = {}) {
  const candidates = [...candidatesOf(events), ...(opts.candidates ?? [])];
  const filters = opts.filters ?? RANGE_NOW;
  const report = measureRecruiterProductivity({
    users: USERS, config: CONFIG, complexityScores, asOf: ASOF,
    events, requisitions: REQS, candidates, filters,
  });
  const range = { startDate: new Date(report.range.start), endDate: new Date(report.range.end) };
  // No Juicebox connection unless rows are given: outreach is unknown ("—"), never 0.
  const snapshot = opts.outreach
    ? {
      ...makeSnapshot(opts.outreach.rows, true),
      weeks: opts.outreach.weeks.map(week_start => ({ week_start, synced_at: opts.outreach!.syncedAt, truncated: false })),
      rowsSyncedAt: opts.outreach.syncedAt,
      connection: { connected: true, status: 'connected', last_synced_at: opts.outreach.syncedAt, last_sync_started_at: null },
    } as ReturnType<typeof makeSnapshot>
    : makeSnapshot([], false);
  const summary = buildOutreachSummary({ snapshot, window: { kind: 'range', dateRange: range }, filters, users: USERS, now: ASOF });
  const outreach = buildOutreachFacts(summary, snapshot, USERS, null);
  const goals = buildTeamGoalFigures({ status: 'ready', message: null, revisions, local: false }, {
    range: { start: range.startDate, end: range.endDate },
    countedThrough: new Date(report.range.countedThrough),
    mode,
    selectedPeople: null,
    atsNarrowedBy: [],
    outreachWeeks: outreach.countedWeeks,
    thisWeekStart: report.cadence ? new Date(report.cadence.thisWeek.start) : null,
    nextWeekStart: report.cadence ? new Date(report.cadence.nextWeek.start) : null,
  }, ASOF);
  const ctx: ProductivityEvidenceContext = {
    report,
    candidateById: new Map(candidates.map(c => [c.candidate_id, c])),
    lookup: evidenceLookup(REQS, USERS),
    config: CONFIG,
    hmWeights: new Map(),
  };
  const merged = mergeProductivityRows({ report, outreach, users: USERS });
  const nameOf = (row: ProductivityTableRow) => row.name;
  render(
    <ProductivityTable
      report={report}
      merged={merged}
      sortedPeople={sortProductivityRows(report, merged.people, 'name', 'asc', mode, nameOf)}
      sortColumn="name"
      sortDirection="asc"
      onSort={() => {}}
      weekRows={productivityWeekRows(report, outreach)}
      mode={mode}
      goals={goals}
      ctx={ctx}
      summary={summary}
      outreach={outreach}
      spanLabel={rangeLabel(report.range.start, report.range.end)}
      nameOf={nameOf}
      onOpenRecruiter={() => {}}
      onOpenSourcers={() => {}}
    />,
  );
  // The table opens on Week to week when the report has recent weeks.
  fireEvent.click(within(screen.getByRole('group', { name: 'Table view' })).getByRole('button', { name: 'By person' }));
  return { report, goals };
}

/** What a cell reads, with the no-break spaces that keep each date whole read as spaces. */
const textOf = (el: HTMLElement) => (el.textContent ?? '').replace(/\u00a0/g, ' ');
const lastRequest = (): EvidenceRequest => mockOpenEvidence.mock.calls[mockOpenEvidence.mock.calls.length - 1][0];
const openedCandidates = () => lastRequest().sections.flatMap(s => s.rows.map(r => r.candidateId)).sort();
/** The By person cell for one person's screens: the button for their full count, and the cell around it. */
const screensCell = (name: string) => {
  const count = screen.getByRole('button', { name: `Open the rows behind Screens for ${name}` });
  return { count, cell: count.closest('td') as HTMLElement };
};
const underGoal = (name: string, label: string) =>
  screen.getByRole('button', { name: `Open the rows behind Screens for ${name}, ${label}, under their goal` });

const OLD = screensOn('old', 'rec-1', 'r-ana', sep(1), 10);
const LATER = screensOn('later', 'rec-1', 'r-ana', sep(8), 1);
const later = (n: number) => `later-cand-${n}`;

beforeEach(() => {
  mockOpenEvidence.mockReset();
  // The table view and the Week to week measure are kept for the session: each test starts fresh.
  try { window.sessionStorage.clear(); } catch { /* ignore */ }
});

describe('a person\'s goal over part of the range, rendered', () => {
  it('keeps the full count, compares only the days under the goal, and each number opens its own rows', () => {
    const { goals } = renderTable([...OLD, ...LATER], [revision(1, '2026-09-07', null, { 'rec-1': { raw: 7 } })]);
    expect(goals.goalFor!.range('rec-1', 'screens')?.partialLabel).toBe('Since Sep 7');

    const { count, cell } = screensCell('Ana Recruiter');
    expect(count.textContent).toBe('11');
    // Sep 7–9 of a weekly 7: 3. Never "11 / 3".
    expect(textOf(cell)).toBe('11Since Sep 7: 1 / 3');
    expect(within(cell).queryByText('/ 11')).toBeNull();

    const inGoal = underGoal('Ana Recruiter', 'Since Sep 7');
    expect(inGoal.textContent).toBe('1');
    fireEvent.click(inGoal);
    expect(openedCandidates()).toEqual([later(0)]);
    expect(lastRequest().sections[0].rows).toHaveLength(1);
    expect(lastRequest().title).toBe('Screens · Ana Recruiter · Since Sep 7');

    fireEvent.click(count);
    expect(lastRequest().sections[0].rows).toHaveLength(11);
    expect(openedCandidates()).toEqual([...OLD, ...LATER].map(e => e.candidate_id).sort());
  });

  it('keeps the goal line\'s count beside its label, not pushed to the edge of a 44px box', () => {
    // The week cells' 44px-wide, right-aligned box is for a number alone in a
    // cell; in "Since Sep 7: 1 / 3" it left a gap between the colon and the 1.
    renderTable([...OLD, ...LATER], [revision(1, '2026-09-07', null, { 'rec-1': { raw: 7 } })]);
    const inGoal = underGoal('Ana Recruiter', 'Since Sep 7');
    expect(inGoal.className).not.toContain('justify-end');
    expect(inGoal.className).not.toContain('min-w-[44px]');
    expect(inGoal.className).toContain('min-h-[44px]');
  });

  it('names a goal that ends inside the range "Through …" and counts only up to its end', () => {
    renderTable([...OLD, ...LATER], [revision(1, '2026-08-31', '2026-09-06', { 'rec-1': { raw: 7 } })]);
    const { count, cell } = screensCell('Ana Recruiter');
    expect(count.textContent).toBe('11');
    // Aug 31 – Sep 6: one whole week of 7; the ten Sep 1 screens fall under it.
    expect(textOf(cell)).toBe('11Through Sep 6: 10 / 7');
    fireEvent.click(underGoal('Ana Recruiter', 'Through Sep 6'));
    expect(openedCandidates()).toEqual(OLD.map(e => e.candidate_id).sort());
  });

  it('counts only the two runs of a goal with a gap, never the days between them', () => {
    // Under a goal Aug 31 – Sep 2 and Sep 6 on; the Sep 4 screens fall in the gap.
    const gap = screensOn('gap', 'rec-1', 'r-ana', sep(4), 2);
    renderTable([...OLD, ...gap, ...LATER], [
      revision(1, '2026-08-31', '2026-09-02', { 'rec-1': { raw: 7 } }),
      revision(2, '2026-09-03', '2026-09-05', { 'rec-2': { raw: 7 } }),
      revision(3, '2026-09-06', null, { 'rec-1': { raw: 7 } }),
    ]);
    const label = 'Aug 31 – Sep 9, 3 days without a goal';
    const { count, cell } = screensCell('Ana Recruiter');
    expect(count.textContent).toBe('13');
    // 3 days + 4 days of a weekly 7: 7.
    expect(textOf(cell)).toBe(`13${label}: 11 / 7`);
    fireEvent.click(underGoal('Ana Recruiter', label));
    expect(openedCandidates()).toEqual([...OLD, ...LATER].map(e => e.candidate_id).sort());
    expect(openedCandidates()).not.toContain('gap-cand-0');
  });

  it('aligns two people in one table to their own goal days', () => {
    const ben = [...screensOn('ben-old', 'rec-2', 'r-ben', sep(2), 4), ...screensOn('ben-new', 'rec-2', 'r-ben', sep(8), 2)];
    renderTable([...OLD, ...LATER, ...ben], [
      revision(1, '2026-08-31', '2026-09-06', { 'rec-2': { raw: 14 } }),
      revision(2, '2026-09-07', null, { 'rec-1': { raw: 7 } }),
    ]);
    expect(textOf(screensCell('Ana Recruiter').cell)).toBe('11Since Sep 7: 1 / 3');
    expect(textOf(screensCell('Ben Recruiter').cell)).toBe('6Through Sep 6: 4 / 14');

    fireEvent.click(underGoal('Ana Recruiter', 'Since Sep 7'));
    expect(openedCandidates()).toEqual([later(0)]);
    fireEvent.click(underGoal('Ben Recruiter', 'Through Sep 6'));
    expect(openedCandidates()).toEqual(['ben-old-cand-0', 'ben-old-cand-1', 'ben-old-cand-2', 'ben-old-cand-3']);
  });

  it('reads "count / goal" with no second line when the goal covers the whole span', () => {
    renderTable([...OLD, ...LATER], [revision(1, '2026-08-31', null, { 'rec-1': { raw: 7 } })]);
    const { count, cell } = screensCell('Ana Recruiter');
    expect(count.textContent).toBe('11');
    // Aug 31 – Sep 9: ten days of a weekly 7.
    expect(textOf(cell)).toBe('11/ 10');
    expect(screen.queryByRole('button', { name: /Screens for Ana Recruiter, .*under their goal/ })).toBeNull();
  });

  it('formats both numbers as weighted in Weighted mode', () => {
    // Ten screens on a role weighted 1.5, then one on a role weighted 2.5.
    const hard = screensOn('later', 'rec-1', 'r-ana-hard', sep(8), 1);
    renderTable([...OLD, ...hard], [revision(1, '2026-09-07', null, { 'rec-1': { raw: 7, weighted: 14 } })], 'weighted',
      new Map([['r-ana', 1.5], ['r-ana-hard', 2.5]]));
    const { count, cell } = screensCell('Ana Recruiter');
    // 10 × 1.5 + 2.5 over the range; 2.5 since Sep 7 against Sep 7–9 of a weekly weighted 14 (6), never the raw 3.
    expect(count.textContent).toBe('17.5');
    expect(textOf(cell)).toBe('17.5Since Sep 7: 2.5 / 6.0');
    fireEvent.click(underGoal('Ana Recruiter', 'Since Sep 7'));
    expect(openedCandidates()).toEqual([later(0)]);
    expect(lastRequest().note).toMatch(/weight/i);
  });
});

/** A hire on Ana's req, accepted and started on `at`. */
const hire = (id: string, at: Date) => cand({
  candidate_id: id, req_id: 'r-ana', disposition: CandidateDisposition.Hired, current_stage: CanonicalStage.HIRED,
  offer_extended_at: aug(25), offer_accepted_at: at, hired_at: at,
});
const hiresCell = (name: string) => {
  const count = screen.getByRole('button', { name: `Open the rows behind Hires for ${name}` });
  return { count, cell: count.closest('td') as HTMLElement };
};

describe('a person\'s goal over the whole range, with hires dated after the clock', () => {
  // The goal is prorated only up to the clock (Aug 31 – Sep 9), so a hire
  // dated Sep 11 is in the range's count and under no day of the goal.
  const goal = [revision(1, '2026-08-31', null, { 'rec-1': { raw: 1 } }, 'hires')];

  it('compares the goal with only the hires through the clock, as the Team goal row does', () => {
    const { goals } = renderTable([], goal, 'raw', new Map(), { candidates: [hire('h-past', sep(4)), hire('h-ahead', sep(11))] });
    expect(goals.goalFor!.range('rec-1', 'hires')?.partial).toBe(false);

    const { count, cell } = hiresCell('Ana Recruiter');
    expect(count.textContent).toBe('2');
    // Ten days of a weekly 1: 1.4. Never "2 / 1.4".
    expect(textOf(cell)).toBe('2Through Sep 9: 1 / 1.4');

    fireEvent.click(screen.getByRole('button', { name: 'Open the rows behind Hires for Ana Recruiter, Through Sep 9, under their goal' }));
    expect(openedCandidates()).toEqual(['h-past']);
    expect(lastRequest().title).toBe('Hires · Ana Recruiter · Through Sep 9');

    fireEvent.click(count);
    expect(openedCandidates()).toEqual(['h-ahead', 'h-past']);
  });

  it('reads "count / goal" when every hire falls under the goal', () => {
    renderTable([], goal, 'raw', new Map(), { candidates: [hire('h-past', sep(4))] });
    expect(textOf(hiresCell('Ana Recruiter').cell)).toBe('1/ 1.4');
    expect(screen.queryByRole('button', { name: /Hires for Ana Recruiter, .*under their goal/ })).toBeNull();
  });
});

describe('a goal from partway through the range, with hires dated after the clock', () => {
  // A goal from Sep 7 on, compared only through the Sep 9 clock; the range
  // runs to Sep 13 and hires count through it, so "Since Sep 7" would claim
  // the Sep 11 hire. The line names both ends.
  const goal = [revision(1, '2026-09-07', null, { 'rec-1': { raw: 1 } }, 'hires')];
  const candidates = [hire('h-before', sep(2)), hire('h-in', sep(8)), hire('h-ahead', sep(11))];
  const label = 'Sep 7 – Sep 9';

  it('names both ends on the person line, the Team goal row and the drawers, and opens only the hires under the goal', () => {
    const { goals } = renderTable([], goal, 'raw', new Map(), { candidates });
    expect(goals.goalFor!.range('rec-1', 'hires')?.partialLabel).toBe(label);
    expect(goals.figures.hires?.partialLabel).toBe(label);

    const { count, cell } = hiresCell('Ana Recruiter');
    expect(count.textContent).toBe('3');
    // Sep 7–9 of a weekly 1: 0.4, against the one hire dated in those days.
    expect(textOf(cell)).toBe(`3${label}: 1 / 0.4`);
    expect(textOf(cell)).not.toMatch(/Since/);

    fireEvent.click(screen.getByRole('button', { name: `Open the rows behind Hires for Ana Recruiter, ${label}, under their goal` }));
    expect(openedCandidates()).toEqual(['h-in']);
    expect(lastRequest().title).toBe(`Hires · Ana Recruiter · ${label}`);
    expect(lastRequest().description).toContain(`(${label})`);

    // The Team goal row reads the same label and opens the same cohort.
    const teamUnder = screen.getByRole('button', { name: `Open the rows behind ${label}, hires under the team goal` });
    expect(textOf(teamUnder.closest('td') as HTMLElement)).toBe(`1/ 0.4${label}`);
    fireEvent.click(teamUnder);
    expect(openedCandidates()).toEqual(['h-in']);
    expect(lastRequest().title).toBe(`Hires · ${label}`);
    expect(lastRequest().description).toContain(`(${label})`);

    fireEvent.click(count);
    expect(openedCandidates()).toEqual(['h-ahead', 'h-before', 'h-in']);
  });

  it('lays the goal line under the count without letting it size the column', () => {
    renderTable([], goal, 'raw', new Map(), { candidates });
    const { count, cell } = hiresCell('Ana Recruiter');
    // The count sits in a plain block, placed by the cell's own alignment
    // (right in the table, left on a phone card), not pushed right by flex.
    expect(count.parentElement!.className).toBe('block');
    const line = within(cell).getByRole('button', { name: /under their goal/ }).closest('.min-w-full') as HTMLElement;
    // Zero width of its own, as wide as the cell: it wraps inside the column.
    expect(line.className).toEqual(expect.stringContaining('w-0'));
    expect(line.className).not.toMatch(/whitespace-nowrap|justify-end/);
    // A wrap falls between the dates, never inside one.
    expect(line.textContent).toContain('Sep\u00a07 – Sep\u00a09:');
  });

  it('keeps "Since" when the range ends at the clock, so nothing is dated after it', () => {
    const toClock: MetricFilters = { ...RANGE_NOW, dateRange: { startDate: RANGE_NOW.dateRange.startDate, endDate: sep(9, 23) } };
    renderTable([], goal, 'raw', new Map(), { candidates: candidates.slice(0, 2), filters: toClock });
    expect(textOf(hiresCell('Ana Recruiter').cell)).toBe('2Since Sep 7: 1 / 0.4');
  });
});

describe('a person\'s outreach goal over some of the counted weeks, rendered', () => {
  // Aug 17 – Sep 13 at the Sep 9 clock: Juicebox weeks Aug 17, Aug 24 and
  // Aug 31 are complete; Sep 7 is this week and is never counted.
  const FOUR_WEEKS: MetricFilters = { ...RANGE_NOW, dateRange: { startDate: aug(17, 0), endDate: RANGE_NOW.dateRange.endDate } };
  const ana = (week_start: string, contacted: number) =>
    outreachRow({ week_start, recruiter_key: 'jb-ana', recruiter_email: 'ana@co.test', recruiter_name: 'Ana', contacted, synced_at: '2026-09-08T12:00:00Z' });
  const outreach = {
    rows: [ana('2026-08-17', 30), ana('2026-08-24', 20), ana('2026-08-31', 10), ana('2026-09-07', 5)],
    weeks: ['2026-08-17', '2026-08-24', '2026-08-31', '2026-09-07'],
    syncedAt: '2026-09-08T12:00:00Z',
  };
  const outreachCell = () => {
    const count = screen.getByRole('button', { name: 'Open the rows behind outreach for Ana Recruiter' });
    return { count, cell: count.closest('td') as HTMLElement };
  };
  const openedTotal = () => lastRequest().sections[0].outreach?.total;

  it('keeps the counted weeks\' total and compares the goal with only the weeks it covers', () => {
    const { goals } = renderTable([], [revision(1, '2026-08-24', null, { 'rec-1': { raw: 25 } }, 'outreach')], 'raw', new Map(), { outreach, filters: FOUR_WEEKS });
    const label = goals.goalFor!.range('rec-1', 'outreach')?.partialLabel;
    expect(label).toBe('Since Aug 24');

    const { count, cell } = outreachCell();
    // Three counted weeks: 30 + 20 + 10; this week's 5 is never in it.
    expect(count.textContent).toBe('60');
    // Two covered weeks of a weekly 25: 50, against their 20 + 10.
    expect(textOf(cell)).toBe('60Since Aug 24: 30 / 50');

    fireEvent.click(screen.getByRole('button', { name: 'Open the rows behind outreach for Ana Recruiter, Since Aug 24, under their goal' }));
    expect(openedTotal()).toBe(30);
    expect(lastRequest().title).toBe('Outreach · Ana Recruiter · Since Aug 24');
    fireEvent.click(count);
    expect(openedTotal()).toBe(60);
  });

  it('reads "count / goal" when the goal covers every counted week', () => {
    renderTable([], [revision(1, '2026-08-17', null, { 'rec-1': { raw: 25 } }, 'outreach')], 'raw', new Map(), { outreach, filters: FOUR_WEEKS });
    expect(outreachCell().cell.textContent).toBe('60/ 75');
    expect(screen.queryByRole('button', { name: /outreach for Ana Recruiter, .*under their goal/ })).toBeNull();
  });
});
