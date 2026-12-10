/**
 * The totals the review asked for (productivity-13, productivity-28): By week
 * pins a Range total under the weeks, and Week to week ends in a sortable
 * sum over the weeks shown. Same harness as ProductivityTablePersonGoal: a
 * real report over the service fixtures, only the drawer mocked.
 *
 * The clock is Wed Sep 9 2026, noon; the range is Mon Aug 31 – Sun Sep 13.
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

import { ProductivityTable, TABLE_VIEW_KEY, WEEKLY_MEASURE_KEY } from '../ProductivityTable';
import { mergeProductivityRows, buildOutreachFacts, productivityWeekRows, sortProductivityRows, type ProductivityTableRow } from '../productivityRows';
import { rangeLabel, type ProductivityEvidenceContext } from '../productivityEvidence';
import { makeSnapshot } from '../__fixtures__/productivityFixture';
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
import type { Candidate, Event } from '../../../../types/entities';
import type { MetricFilters } from '../../../../types/metrics';

// The goals store is never read: the figures are built from the revisions below.
jest.mock('../../../../hooks/useTeamGoals', () => ({ useTeamGoals: jest.fn() }));
let mockPhone = false;
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone }));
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
  /** Inside a router, so names that open a page are links (the app always has one). */
  router?: boolean;
}

let mockHere = '';
function Here() { mockHere = useLocation().pathname; return null; }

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
  const wrap = (node: React.ReactElement) => (opts.router ? <MemoryRouter initialEntries={['/diagnose/activity']}><Here />{node}</MemoryRouter> : node);
  render(wrap(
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
  ));
  return { report, goals };
}

const lastRequest = (): EvidenceRequest => mockOpenEvidence.mock.calls[mockOpenEvidence.mock.calls.length - 1][0];
const rowCount = (r: EvidenceRequest) => r.sections.reduce((n, s) => n + s.rows.length, 0);
const showView = (name: string) => fireEvent.click(within(screen.getByRole('group', { name: 'Table view' })).getByRole('button', { name }));

const ANA = screensOn('ana', 'rec-1', 'r-ana', sep(1), 3);
const BEN = [...screensOn('ben-a', 'rec-2', 'r-ben', aug(31), 1), ...screensOn('ben-b', 'rec-2', 'r-ben', sep(8), 4)];

beforeEach(() => {
  mockOpenEvidence.mockReset();
  mockPhone = false;
  // The table view and the Week to week measure are kept for the session: each test starts fresh.
  try { window.sessionStorage.clear(); } catch { /* ignore */ }
});

describe('By week: Range total', () => {
  it('pins one Range total row whose cells count each item once and open their rows', () => {
    const { report } = renderTable([...ANA, ...BEN], []);
    showView('By week');
    const foot = screen.getByText('Range total').closest('tr') as HTMLElement;
    expect(foot.parentElement?.tagName).toBe('TFOOT');
    const screens = within(foot).getByRole('button', { name: 'Open the rows behind Screens, range total' });
    expect(screens.textContent).toBe(String(report.team.screens.count));
    expect(report.team.screens.count).toBe(8);
    fireEvent.click(screens);
    expect(lastRequest().title).toBe('Screens · range total');
    expect(rowCount(lastRequest())).toBe(8);
    // Juicebox is not connected: outreach is unknown, never 0.
    expect(within(foot).queryByRole('button', { name: /outreach, range total/ })).toBeNull();
  });

  it('carries no weekly goal on the total', () => {
    renderTable([...ANA, ...BEN], [revision(1, '2026-08-31', null, { 'rec-1': { raw: 7 } })]);
    showView('By week');
    const foot = screen.getByText('Range total').closest('tr') as HTMLElement;
    expect(within(foot).queryByText(/^\/ /)).toBeNull();
    // The week rows keep theirs.
    const body = screen.getAllByRole('row').filter(r => r.parentElement?.tagName === 'TBODY');
    expect(body.some(r => /\/ \d/.test(r.textContent ?? ''))).toBe(true);
  });
});

describe('By week: the running week', () => {
  it('calls the week the clock is in "so far", as Week to week does', () => {
    renderTable([...ANA, ...BEN], []);
    showView('By week');
    // The range runs to Sun Sep 13; the clock is Wed Sep 9: the week of Sep 7 is under way, not cut.
    expect(screen.getByText('so far')).toBeTruthy();
    expect(screen.queryByText(/^partial, /)).toBeNull();
  });

  it('keeps "partial" for a week the range cuts, the running week included', () => {
    // The range starts Tue Sep 8: the week of Sep 7 is cut by the range, not just by the clock.
    renderTable([...ANA, ...BEN], [], 'raw', undefined, { filters: { ...RANGE_NOW, dateRange: { startDate: new Date(2026, 8, 8), endDate: RANGE_NOW.dateRange.endDate } } });
    showView('By week');
    expect(screen.getByText('partial, 2 of 7 days')).toBeTruthy();
    expect(screen.queryByText('so far')).toBeNull();
  });
});

describe('the view and the measure are kept for the session', () => {
  it('opens on Week to week by default, and on the last view and measure picked after that', () => {
    const first = renderTable([...ANA, ...BEN], []);
    expect(first.report.recentWeeks).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Table view' })).getByRole('button', { name: 'Week to week' }).getAttribute('aria-pressed')).toBe('true');
    showView('By week');
    expect(window.sessionStorage.getItem(TABLE_VIEW_KEY)).toBe('week');
    cleanup();
    renderTable([...ANA, ...BEN], []);
    expect(within(screen.getByRole('group', { name: 'Table view' })).getByRole('button', { name: 'By week' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('reads a stored measure, and ignores a stored value it does not know', () => {
    window.sessionStorage.setItem(WEEKLY_MEASURE_KEY, 'hires');
    window.sessionStorage.setItem(TABLE_VIEW_KEY, 'sideways');
    renderTable([...ANA, ...BEN], []);
    // An unknown view falls back to the default, Week to week.
    expect(within(screen.getByRole('group', { name: 'Table view' })).getByRole('button', { name: 'Week to week' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('columnheader', { name: /wks/ })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Open the rows behind Hires for / }).length).toBeGreaterThan(0);
  });

  it('falls back to the default when storage throws', () => {
    const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    try {
      renderTable([...ANA, ...BEN], []);
      expect(within(screen.getByRole('group', { name: 'Table view' })).getByRole('button', { name: 'Week to week' }).getAttribute('aria-pressed')).toBe('true');
    } finally {
      getItem.mockRestore();
    }
  });
});

describe('Week to week: the sum over the weeks shown', () => {
  it('adds a sortable "N wks" column whose number opens the row\'s week-by-week drawer', () => {
    const { report } = renderTable([...ANA, ...BEN], []);
    const n = report.recentWeeks!.length;
    const header = screen.getByRole('columnheader', { name: new RegExp(`^${n} wks`) });
    expect(header).toBeTruthy();

    const benSum = screen.getByRole('button', { name: `Open the rows behind Screens for Ben Recruiter, last ${n} weeks` });
    expect(benSum.textContent).toBe('5');
    fireEvent.click(benSum);
    const fromCell = lastRequest();
    expect(fromCell.title).toBe(`Screens · Ben Recruiter · last ${n} weeks`);
    expect(rowCount(fromCell)).toBe(5);

    // The weeks are a chart, each week its own section, so a bar opens its own week.
    expect(fromCell.summary).toBeTruthy();
    expect(new Set(fromCell.sections.map(s => s.key)).size).toBe(fromCell.sections.length);
    expect(fromCell.sectionsNote).toBe('Each bar opens its week below. The weeks add up to the 5 counted on the row.');

    // The row's own click opens the same drawer (the chart compared by what it draws).
    fireEvent.click(benSum.closest('tr') as HTMLElement);
    const { summary: rowChart, ...fromRow } = lastRequest();
    const { summary: cellChart, ...cellRest } = fromCell;
    expect(fromRow).toEqual(cellRest);
    expect((rowChart as React.ReactElement).props).toEqual((cellChart as React.ReactElement).props);

    // The Team total has its sum too.
    expect(screen.getByRole('button', { name: `Open the rows behind Screens for the team, last ${n} weeks` }).textContent).toBe('8');
  });

  it('gives every week cell a 44px-wide target with the digit at its right edge', () => {
    // On a phone a one-digit cell was a 17px-wide button: a thumb aimed at
    // "4" opened nothing or the neighbour. jsdom has no layout; pin the classes.
    renderTable([...ANA, ...BEN], []);
    for (const cell of screen.getAllByRole('button', { name: /^Open the rows behind Screens for Ben Recruiter/ })) {
      expect(cell.className).toContain('min-w-[44px]');
      expect(cell.className).toContain('min-h-[44px]');
      expect(cell.className).toContain('justify-end');
    }
  });

  it('opens sorted by the sum, most first (this week alone is all zeros on a Monday), then fewest first', () => {
    const { report } = renderTable([...ANA, ...BEN], []);
    const n = report.recentWeeks!.length;
    const order = () => screen.getAllByRole('row')
      .filter(r => r.parentElement?.tagName === 'TBODY')
      .map(r => (r.textContent ?? '').match(/(Ana|Ben) Recruiter/)?.[0])
      .filter(Boolean);
    const header = () => screen.getByRole('columnheader', { name: new RegExp(`^${n} wks`) });
    expect(header().getAttribute('aria-sort')).toBe('descending');
    expect(order()).toEqual(['Ben Recruiter', 'Ana Recruiter']);
    fireEvent.click(header());
    expect(order()).toEqual(['Ana Recruiter', 'Ben Recruiter']);
    fireEvent.click(header());
    expect(order()).toEqual(['Ben Recruiter', 'Ana Recruiter']);
  });
});

describe('Open reqs beside the work', () => {
  const personRow = (name: string) => screen.getAllByText(name).map(el => el.closest('tr')).find(Boolean) as HTMLElement;

  it('counts the open reqs each person owns, in both people views, and opens them', () => {
    const { report } = renderTable([...ANA, ...BEN], []);
    expect(report.rows.find(r => r.key === 'rec-1')?.openReqIds?.sort()).toEqual(['r-ana', 'r-ana-hard']);
    // Week to week (the default view) carries it beside the name.
    const ana = within(personRow('Ana Recruiter')).getByRole('button', { name: 'Open the rows behind open reqs for Ana Recruiter' });
    expect(ana.textContent).toBe('2');
    showView('By person');
    const ben = within(personRow('Ben Recruiter')).getByRole('button', { name: 'Open the rows behind open reqs for Ben Recruiter' });
    expect(ben.textContent).toBe('1');
    fireEvent.click(ben);
    expect(lastRequest().title).toBe('Open reqs · Ben Recruiter');
    expect(lastRequest().sections[0].requisitions?.map(r => r.reqId)).toEqual(['r-ben']);
  });

  it('sets the owner\'s work beside each req: the measure in view over the weeks shown, By person the screens in the range', () => {
    // Ana owns r-ana and r-ana-hard and sat 3 screens on r-ana (Sep 1); Ben sat 5 on r-ben.
    renderTable([...ANA, ...BEN], []);
    fireEvent.click(within(personRow('Ana Recruiter')).getByRole('button', { name: 'Open the rows behind open reqs for Ana Recruiter' }));
    const weekly = lastRequest();
    const [reqs, on] = weekly.sections;
    expect(reqs.measureHeader).toBe('Screens by owner, last 8 wks');
    expect(Object.fromEntries(reqs.requisitions!.map(r => [r.reqId, r.measure?.value]))).toEqual({ 'r-ana': 3, 'r-ana-hard': 0 });
    expect(on.rows).toHaveLength(3);
    // Every screen on Ana's row is on her reqs: no "other reqs" section.
    expect(weekly.sections).toHaveLength(2);
    expect(weekly.description).toContain('Of the 3 held recruiter screens credited to Ana Recruiter in the last 8 weeks, 3 were on these reqs.');

    showView('By person');
    fireEvent.click(within(personRow('Ben Recruiter')).getByRole('button', { name: 'Open the rows behind open reqs for Ben Recruiter' }));
    const person = lastRequest();
    expect(person.sections[0].measureHeader).toBe('Screens by owner, in range');
    expect(person.sections[0].requisitions?.[0].measure?.value).toBe(5);
    expect(person.description).toContain('in the date range (');
  });

  it('says whose work it is: the team\'s on the total; the reqs alone on Unattributed', () => {
    // Ben sits 2 screens on Ana's req: on the total they are the team's, not the owner's.
    renderTable([...ANA, ...BEN, ...screensOn('ben-x', 'rec-2', 'r-ana', sep(2), 2)], []);
    fireEvent.click(within(personRow('Team total')).getByRole('button', { name: 'Open the rows behind open reqs for the team' }));
    const team = lastRequest();
    expect(team.sections[0].measureHeader).toBe('Screens, last 8 wks');
    expect(team.sections[0].requisitions?.find(r => r.reqId === 'r-ana')?.measure?.value).toBe(5);
    fireEvent.click(within(personRow('Ana Recruiter')).getByRole('button', { name: 'Open the rows behind open reqs for Ana Recruiter' }));
    expect(lastRequest().sections[0].requisitions?.find(r => r.reqId === 'r-ana')?.measure?.value).toBe(3);
  });

  it('draws each person\'s load against the most anyone owns, and leaves the totals plain', () => {
    renderTable([...ANA, ...BEN], []);
    const anaBar = personRow('Ana Recruiter').querySelector('[data-load-bar] > span') as HTMLElement;
    const benBar = personRow('Ben Recruiter').querySelector('[data-load-bar] > span') as HTMLElement;
    expect(anaBar.style.width).toBe('100%');
    expect(benBar.style.width).toBe('50%');
    expect(personRow('Team total').querySelector('[data-load-bar]')).toBeNull();
  });

  it('totals the team once', () => {
    renderTable([...ANA, ...BEN], []);
    showView('By person');
    const total = within(personRow('Team total')).getByRole('button', { name: 'Open the rows behind open reqs for the team' });
    expect(total.textContent).toBe('3');
    fireEvent.click(total);
    expect(lastRequest().sections[0].requisitions?.map(r => r.reqId).sort()).toEqual(['r-ana', 'r-ana-hard', 'r-ben']);
  });
});

describe('Week to week: the weeks as a pattern', () => {
  const personRow = (name: string) => screen.getAllByText(name).map(el => el.closest('tr')).find(Boolean) as HTMLElement;
  const weekCell = (who: string, week: string) => screen.getByRole('button', { name: `Open the rows behind Screens for ${who}, ${week}` });

  it('tints whole weeks by their share of the most anyone did in one, and leaves the running week and the totals plain', () => {
    renderTable([...ANA, ...BEN], []);
    // The clock is Wed Sep 9: the week of Aug 31 is whole; Ana's 3 are the most in one, Ben's 1 a third of it.
    expect(weekCell('Ana Recruiter', 'week of Aug 31').className).toContain('bg-accent/45');
    expect(weekCell('Ben Recruiter', 'week of Aug 31').className).toContain('bg-accent/20');
    // Ben's 4 this week are not compared with whole weeks.
    expect(weekCell('Ben Recruiter', 'this week so far').className).not.toMatch(/bg-accent\//);
    expect(within(personRow('Team total')).getAllByRole('button').every(b => !/bg-accent\//.test(b.className))).toBe(true);
    // The tiles keep their 44px targets.
    expect(weekCell('Ana Recruiter', 'week of Aug 31').className).toContain('min-w-[44px]');
    expect(document.querySelector('[data-heat-legend]')?.textContent).toContain('More in a whole week');
  });

  it('draws the weeks as bars on a phone card, oldest first, beside counts that still open their rows', () => {
    mockPhone = true;
    renderTable([...ANA, ...BEN], []);
    // One strip per person and per pinned total.
    expect(document.querySelectorAll('[data-week-strip]').length).toBe(3);
    // A picture with its numbers for a screen reader, oldest first, ending on this week so far (Ben's card leads: most screens).
    const strip = screen.getAllByRole('img', { name: /^Screens by week, oldest first: / })[0];
    expect(strip.getAttribute('aria-label')).toMatch(/Aug 31 1, Sep 7 so far 4$/);
    expect(strip.textContent).toContain('Sep 7 so far');
    // Last week and this week stay on the card face as buttons, untinted (the strip is the
    // picture). A collapsed disclosure renders nothing, so a button found is on the face.
    expect(screen.getAllByRole('button', { name: /^Earlier weeks/ }).every(b => b.getAttribute('aria-expanded') === 'false')).toBe(true);
    expect(screen.getAllByRole('button', { name: /^Open the rows behind Screens for Ben Recruiter, this week so far/ })).toHaveLength(1);
    expect(weekCell('Ana Recruiter', 'week of Aug 31').className).not.toMatch(/bg-accent\//);
  });
});

describe('a recruiter\'s name', () => {
  it('opens their page from the desktop table, while the rest of the row still opens their week', () => {
    renderTable([...ANA, ...BEN], [], 'raw', new Map(), { router: true });
    fireEvent.click(screen.getAllByRole('button', { name: 'Ana Recruiter' })[0]);
    expect(mockHere).toBe('/diagnose/recruiter/rec-1');
    expect(mockOpenEvidence).not.toHaveBeenCalled();
  });
  it('stays text on a phone card, whose title is the row\'s own control', () => {
    mockPhone = true;
    try {
      renderTable([...ANA, ...BEN], [], 'raw', new Map(), { router: true });
      // The card's title opens their week, as before; no link sits inside it.
      fireEvent.click(screen.getAllByRole('button', { name: 'Ana Recruiter' })[0]);
      expect(mockHere).toBe('/diagnose/activity');
      expect(mockOpenEvidence).toHaveBeenCalled();
    } finally { mockPhone = false; }
  });
});
