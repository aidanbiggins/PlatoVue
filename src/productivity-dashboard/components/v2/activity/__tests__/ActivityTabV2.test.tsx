/**
 * The Productivity page, rendered from a hand-made report: skeleton until the
 * worker's report is in; tiles, table and follow-ups that open their rows;
 * the Raw / Weighted switch; the goal hide rules; old links; the pack.
 */

import React from 'react';
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import { ActivityTabV2 } from '../ActivityTabV2';
import { useProductivityEvidenceContext } from '../activityEvidence';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { MetricFilters } from '../../../../types/metrics';
import type { TeamGoalFigures } from '../../../../types/teamGoalTypes';
import type { EvidenceRequest } from '../../../../types/evidence';
import type { User } from '../../../../types/entities';
import { WEIGHTED_PREFERENCE_KEY } from '../useWeightedPreference';
import { recentOutreachSourcerIds } from '../productivityRows';
import {
  CANDIDATES,
  OUTREACH_ROWS,
  RANGE_END,
  RANGE_START,
  REQS,
  SYNCED_AT,
  USERS,
  makeReport,
  makeSnapshot,
  makeSummary,
  outreachRow,
} from '../__fixtures__/productivityFixture';

jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: jest.fn() }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/useTeamGoalFigures', () => ({ useTeamGoalFigures: jest.fn() }));
let mockIsMobile = false;
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockIsMobile }));
let mockSnapshot: unknown = null;
let mockSummary: unknown = null;
/** When set, the summary for a call's options (a report's selection, or {} to follow the live filters). */
let mockSummaryFor: ((options: { recruiterIds?: string[] | null }) => unknown) | null = null;
const mockOutreachCalls: unknown[][] = [];
jest.mock('../../../../hooks/useOutreach', () => ({
  useOutreach: (...args: unknown[]) => {
    mockOutreachCalls.push(args);
    return mockSummaryFor ? mockSummaryFor((args[1] ?? {}) as { recruiterIds?: string[] | null }) : mockSummary;
  },
  useOutreachSource: () => mockSnapshot,
}));
const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence }) }));
// One lookup per data load: counted, the real one runs.
jest.mock('../../../../services/evidenceRows', () => ({
  ...jest.requireActual('../../../../services/evidenceRows'),
  evidenceLookup: jest.fn(),
}));
// The page must never count on the main thread: the worker's report is the only source.
jest.mock('../../../../services/interviewCalendarService', () => ({
  ...jest.requireActual('../../../../services/interviewCalendarService'),
  classifyInterviewSittings: jest.fn(),
}));

// The real header renders; the props it got are kept so a test can read who the goals editor lists.
let mockHeaderProps: { goalPeople: Array<{ userId: string; name: string; role: string }> } | null = null;
jest.mock('../ProductivityHeader', () => {
  const actual = jest.requireActual('../ProductivityHeader');
  const mockReact = jest.requireActual('react');
  return {
    ...actual,
    ProductivityHeader: (props: { goalPeople: Array<{ userId: string; name: string; role: string }> }) => {
      mockHeaderProps = props;
      return mockReact.createElement(actual.ProductivityHeader, props);
    },
  };
});

const { useDashboard } = require('../../../../hooks/useDashboardContext');
const { useSoWhatRegister } = require('../../../../hooks/useSoWhat');
const { useTeamGoalFigures } = require('../../../../hooks/useTeamGoalFigures');
const { classifyInterviewSittings } = require('../../../../services/interviewCalendarService');
const { evidenceLookup } = require('../../../../services/evidenceRows');

const FILTERS: MetricFilters = {
  dateRange: { startDate: RANGE_START, endDate: RANGE_END },
  useWeighted: false,
  normalizeByLoad: false,
};

const UNAVAILABLE: TeamGoalFigures = { status: 'unavailable', message: null, periodLabel: null, revisionLine: null, hiddenAll: null, figures: {}, local: false };
const NO_EVIDENCE = 'Entered by an admin (revision 4, Sep 22), not counted from records';
const figure = (target: number | null, extra: Record<string, unknown> = {}) => ({
  target, state: target === null ? 'no_goal' : 'set', stateReason: null, span: null, spans: [], partial: false, partialLabel: null,
  breakdown: null, weeks: [], hiddenReason: null, thisWeek: 2, nextWeek: 3, noEvidence: NO_EVIDENCE, ...extra,
});

const updateFilters = jest.fn();
const selectRecruiter = jest.fn();
const setProductivitySourcerIds = jest.fn();

function mockState({ report = makeReport() as ReturnType<typeof makeReport> | null, filters = FILTERS, workerCCDone = true, isLoading = false, users = USERS as User[] } = {}) {
  useDashboard.mockReturnValue({
    updateFilters,
    selectRecruiter,
    setProductivitySourcerIds,
    rawDataStore: { users },
    state: {
      dataStore: { requisitions: REQS, candidates: CANDIDATES, events: [], users, config: DEFAULT_CONFIG, importSource: 'api' },
      filters,
      isLoading,
      workerCCDone,
      ccWorkerData: report ? { recruiterProductivity: report } : null,
      hmFriction: [],
    },
  });
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function page(path = '/diagnose/activity') {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<><ActivityTabV2 /><LocationProbe /></>} />
      </Routes>
    </MemoryRouter>
  );
}

function renderPage(path = '/diagnose/activity') {
  return render(page(path));
}

const tile = (label: string) => screen.getAllByText(label, { selector: 'span' }).map(el => el.closest('.glass-panel') as HTMLElement).find(Boolean)!;
/** One of the six overview tiles, by measure. */
const goalTile = (measure: string) => screen.getByTestId(`productivity-tile-${measure}`);
const SPAN = 'Sep 1 – Sep 30, 2026';
const SHORT = 'Sep 1 – Sep 30';
const lastRequest = (): EvidenceRequest => mockOpenEvidence.mock.calls[mockOpenEvidence.mock.calls.length - 1][0];
/** The table's footnotes sit in one "Data notes (n)" fold: open it, then read them. */
const openNotes = () => {
  fireEvent.click(screen.getByRole('button', { name: /^Data notes \(\d+\)$/ }));
  return screen.getByTestId('productivity-table-notes');
};

beforeEach(() => {
  evidenceLookup.mockImplementation(jest.requireActual('../../../../services/evidenceRows').evidenceLookup);
  mockIsMobile = false;
  mockSnapshot = makeSnapshot();
  mockSummary = makeSummary(mockSnapshot as ReturnType<typeof makeSnapshot>);
  mockSummaryFor = null;
  useTeamGoalFigures.mockReturnValue(UNAVAILABLE);
  try { window.localStorage.removeItem(WEIGHTED_PREFERENCE_KEY); } catch { /* ignore */ }
  // The table view and the Week to week measure are kept for the session: each test starts fresh.
  try { window.sessionStorage.clear(); } catch { /* ignore */ }
});

describe('loading', () => {
  it('shows a skeleton until the worker report is in, and counts nothing itself', () => {
    mockState({ report: null, workerCCDone: false });
    renderPage();
    expect(screen.getByTestId('activity-skeleton')).toBeTruthy();
    // Six tile-shaped blocks where the tiles land, then the table's.
    expect(screen.getAllByTestId('activity-skeleton-tile')).toHaveLength(6);
    expect(classifyInterviewSittings).not.toHaveBeenCalled();
  });

  it('says the numbers come with the next calculation when the worker finished without them', () => {
    mockState({ report: null, workerCCDone: true });
    renderPage();
    expect(screen.getByText(/come with the next calculation/)).toBeTruthy();
  });
});

describe('the period line', () => {
  it('ends this week on the same day as the filter chip, and says apart when the week ends', () => {
    // The chip reads 'This week · Sep 28 – Sep 29'; a line ending 'Oct 4'
    // under it read as a second range. The range end is the line's end too.
    const report = makeReport();
    const weekStart = report.cadence!.thisWeek.start;
    const thisWeek = makeReport({ range: { start: weekStart, end: report.range.countedThrough, countedThrough: report.range.countedThrough } });
    mockState({ report: thisWeek, filters: { ...FILTERS, dateRange: { startDate: new Date(weekStart), endDate: new Date(report.range.countedThrough) } } });
    renderPage();
    expect(screen.getByText('This week so far, Sep 28 – Sep 29 (week ends Sun Oct 4)')).toBeTruthy();
  });

  it('says the counted-through day only when it is earlier than the range end, with what it applies to', () => {
    const report = makeReport();
    const weekStart = report.cadence!.thisWeek.start;
    const thisWeek = makeReport({ range: { start: weekStart, end: RANGE_END.getTime(), countedThrough: report.range.countedThrough } });
    mockState({ report: thisWeek, filters: { ...FILTERS, dateRange: { startDate: new Date(weekStart), endDate: RANGE_END } } });
    renderPage();
    expect(screen.getByText('This week so far, Sep 28 – Sep 30 (week ends Sun Oct 4) · held and sourced counted through Sep 29; offers and hires through Sep 30')).toBeTruthy();
  });

  it('drops "so far" when the range runs to the week\'s last day', () => {
    const report = makeReport();
    const { start, end } = report.cadence!.thisWeek;
    mockState({ report: makeReport({ range: { start, end, countedThrough: end } }), filters: { ...FILTERS, dateRange: { startDate: new Date(start), endDate: new Date(end) } } });
    renderPage();
    expect(screen.getByText('This week, Sep 28 – Oct 4')).toBeTruthy();
  });

  it('says it is updating while the numbers are worked out, or the report is for another range', () => {
    mockState({ isLoading: true });
    renderPage();
    expect(screen.getByText(/^Sep 1 – Sep 30, 2026 .* · updating…$/)).toBeTruthy();
    cleanup();
    // The chip says This week; the report still describes September.
    mockState({ filters: { ...FILTERS, dateRange: { startDate: new Date(2026, 8, 28), endDate: RANGE_END } } });
    renderPage();
    expect(screen.getByText(/ · updating…$/)).toBeTruthy();
    cleanup();
    mockState();
    renderPage();
    expect(screen.queryByText(/updating…/)).toBeNull();
  });

  it('names no one for the whole team, the default, at every width; a narrowed view still names who', () => {
    mockState();
    renderPage();
    expect(screen.getByText(/^Sep 1 – Sep 30, 2026 \(this week, Sep 28 – Oct 4\)/)).toBeTruthy();
    expect(screen.queryByText(/Team overview/)).toBeNull();
    cleanup();
    mockIsMobile = true;
    mockState();
    renderPage();
    expect(screen.getByText(/^Sep 1 – Sep 30, 2026 \(this week, Sep 28 – Oct 4\)/)).toBeTruthy();
    expect(screen.queryByText(/Team overview/)).toBeNull();
    cleanup();
    mockState({ filters: { ...FILTERS, recruiterIds: ['rec-1'] }, report: makeReport({ selection: ['rec-1'] }) });
    renderPage();
    expect(screen.getByText(/^Ana Recruiter for Sep 1 – Sep 30, 2026/)).toBeTruthy();
  });
});

describe('tiles', () => {
  it('shows the six measures in funnel order, this week large and the range underneath, each opening its rows', async () => {
    mockState();
    renderPage();
    expect(screen.getAllByRole('heading', { level: 3 }).slice(0, 6).map(h => h.textContent)).toEqual(['Put into outreach', 'Screens', 'HM screens', 'Full loops', 'Offers', 'Hires']);
    expect(screen.getByText(/^Sep 1 – Sep 30, 2026 \(this week, Sep 28 – Oct 4\)/)).toBeTruthy();
    // This week, large.
    expect(screen.getByRole('button', { name: '5, put into outreach this week so far' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '0 held, screens this week' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '1 held, full loops this week' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Extended this week: 0 offers' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '0 hired this week' })).toBeTruthy();
    // The range, underneath.
    expect(screen.getByRole('button', { name: '1 complete week, Sep 21: 170, put into outreach' })).toBeTruthy();
    expect(screen.getByRole('button', { name: `${SHORT}: 2 screens held` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `${SHORT}: 1 hm screens held` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `${SHORT}: 1 full loops held` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `${SHORT}: 1 offers extended` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `${SHORT}: 1 hires` })).toBeTruthy();
    expect(screen.getByText('1 complete week, Sep 21')).toBeTruthy();
    // How a hire is dated is in the Hires tile's help, not on the tile.
    const hiresTile = screen.getByTestId('productivity-tile-hires');
    expect(within(hiresTile).queryByText(/dated by when they were marked hired/)).toBeNull();
    // The tooltip measures itself; jsdom has no ResizeObserver.
    if (!('ResizeObserver' in window)) {
      (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    }
    fireEvent.focus(within(hiresTile).getByRole('button', { name: 'About Hires' }));
    expect((await screen.findAllByText(/Hires are dated by when they were marked hired/)).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: `${SHORT}: 2 screens held` }));
    expect(lastRequest().sections[0].rows).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '1 held, full loops this week' }));
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['c3']);
    fireEvent.click(screen.getByRole('button', { name: '5, put into outreach this week so far' }));
    expect(lastRequest().sections[0].outreach?.total).toBe(5);
    expect(classifyInterviewSittings).not.toHaveBeenCalled();
  });

  it('splits this week\'s outreach by who put people in, each share opening its rows', () => {
    mockState();
    renderPage();
    const outreach = goalTile('outreach');
    expect(within(outreach).getByText('By a person')).toBeTruthy();
    expect(within(outreach).getByText('100%')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'By a person: 100%, 5 of 5 put into outreach this week so far' }));
    expect(lastRequest().sections[0].outreach?.total).toBe(5);
  });

  it('shows this week and next week, held and booked, each opening its visits', () => {
    mockState();
    renderPage();
    expect(within(goalTile('screens')).getByText('1 upcoming')).toBeTruthy();
    expect(within(goalTile('hm_screens')).getByText('Booked next week')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '1 upcoming, screens booked for later this week' }));
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['c4']);
    expect(lastRequest().actions?.[0].label).toBe('Open the interview calendar');
    fireEvent.click(screen.getByRole('button', { name: 'Booked next week: 1 hm screens' }));
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['c2']);
    fireEvent.click(screen.getByRole('button', { name: 'Waiting on candidate: 1 offers, as of today' }));
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['c5']);
  });

  it('leads with the range when it does not include today: no this week, no next week', () => {
    mockState({ report: makeReport({ cadence: null }) });
    renderPage();
    expect(screen.queryByText(/this week, Sep 28/)).toBeNull();
    expect(screen.queryByText('Booked next week')).toBeNull();
    expect(screen.queryByRole('button', { name: /this week/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `2 held, screens, ${SHORT}` }));
    expect(lastRequest().sections[0].rows).toHaveLength(2);
    expect(screen.getByRole('button', { name: `Extended, ${SPAN}: 1 offers` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `1 hired, ${SHORT}` })).toBeTruthy();
    expect(within(goalTile('screens')).getByText(SPAN)).toBeTruthy();
    // Outreach follows the same rule: the counted weeks, not this week so far.
    expect(screen.getByRole('button', { name: '170, put into outreach over 1 complete week, Sep 21' })).toBeTruthy();
    expect(screen.queryByText(/So far this week/)).toBeNull();
  });

  it('drops the Screens tile when no screens are recorded, keeping the notice and the other tiles', () => {
    const note = 'Screens are unknown: this data has no recruiter screen interviews.';
    mockState({ report: makeReport({ recorded: { screens: false, hm_screens: true, full_loops: true }, unknownNote: note }) });
    renderPage();
    expect(screen.getAllByRole('heading', { level: 3 }).slice(0, 5).map(h => h.textContent)).toEqual(['Put into outreach', 'HM screens', 'Full loops', 'Offers', 'Hires']);
    expect(screen.getByText(note)).toBeTruthy();
    expect(screen.getByTestId('productivity-tiles').getAttribute('data-wide')).toBe('false');
  });

  it('shows "—" with a two-word caption for a stage the data does not record, and says the reason once', () => {
    // The page notice carries the sentence; the tile said it again under the
    // dash and the pass-through card a third time as its headline.
    const note = 'Onsites and finals are not counted: this data has no interview records at those stages.';
    mockState({ report: makeReport({ recorded: { screens: true, hm_screens: true, full_loops: false }, unknownNote: note }) });
    renderPage();
    const fullLoops = goalTile('full_loops');
    expect(within(fullLoops).getByText('—')).toBeTruthy();
    expect(within(fullLoops).getByText('not recorded')).toBeTruthy();
    expect(within(fullLoops).queryByText(note)).toBeNull();
    // The sentence stays behind the dash's hover and the tile's help icon.
    expect(within(fullLoops).getByTitle(note)).toBeTruthy();
    expect(within(fullLoops).getByRole('button', { name: 'About Full loops' })).toBeTruthy();
    expect(within(fullLoops).queryByRole('button', { name: /^(?!About ).*full loops/i })).toBeNull();
    expect(screen.getAllByText(note)).toHaveLength(1);
  });
});

describe('Raw / Weighted', () => {
  it('shows weighted values to one decimal, keeps outreach raw, and remembers the choice', () => {
    mockState();
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Weighted' }));
    expect(screen.getByRole('button', { name: `${SHORT}: 2.4 screens held` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `${SHORT}: 1.5 hires` })).toBeTruthy();
    expect(screen.getByRole('button', { name: '1.5 held, full loops this week' })).toBeTruthy();
    expect(within(goalTile('outreach')).getByRole('heading', { name: 'Put into outreach (raw)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '1 complete week, Sep 21: 170, put into outreach' })).toBeTruthy();
    expect(window.localStorage.getItem(WEIGHTED_PREFERENCE_KEY)).toBe('1');

    fireEvent.click(screen.getByRole('button', { name: `${SHORT}: 2.4 screens held` }));
    expect(lastRequest().sections[0].shape).toBe('reason');
    expect(lastRequest().sections[0].rows[0].reason).toMatch(/^weight 1\.2 = level 1\.2/);
  });
});

describe('goals', () => {
  it('lists Week to week\'s recent-only people in the goals editor too, once each', () => {
    // hm-1 was credited in the recent weeks but is quiet in the range: only Week to week lists them.
    mockState({ report: makeReport({ recentRowKinds: { 'rec-1': 'recruiter', 'hm-1': 'recruiter' } }) });
    renderPage();
    const people = mockHeaderProps?.goalPeople ?? [];
    const ids = people.map(p => p.userId);
    expect(ids).toEqual(expect.arrayContaining(['rec-1', 'rec-2', 'src-1', 'hm-1']));
    expect(new Set(ids).size).toBe(ids.length);
    expect(people.find(p => p.userId === 'hm-1')).toEqual({ userId: 'hm-1', name: 'Hana Manager', role: 'Recruiter' });
  });

  it('shows the goal for the span and the weekly goal on the week lines', () => {
    useTeamGoalFigures.mockReturnValue({
      ...UNAVAILABLE, status: 'ready', revisionLine: 'Goals: Q4 2026 (revision 4, Sep 22)',
      figures: { screens: figure(4), outreach: figure(200) },
    });
    mockState();
    renderPage();
    expect(screen.getByTestId('productivity-goal-line').textContent).toContain('Goals: Q4 2026 (revision 4, Sep 22)');
    const screens = goalTile('screens');
    // This week against the weekly goal (2), with its ring; next week against its own (3); the range against the range's (4).
    expect(screen.getByRole('button', { name: '0 held, screens this week, against a goal of 2' })).toBeTruthy();
    expect(within(screens).getByText('/ 2').getAttribute('title')).toBe(NO_EVIDENCE);
    expect(within(screens).getByText('/ 3').getAttribute('title')).toBe(NO_EVIDENCE);
    expect(within(screens).getByText('/ 4 · 50%').getAttribute('title')).toBe(NO_EVIDENCE);
    expect(screens.querySelector('[data-goal-ring]')).not.toBeNull();
    // A goal to pace against: the bar is drawn.
    expect(screens.querySelector('[data-pace-bar]')).not.toBeNull();
    const outreach = goalTile('outreach');
    expect(within(outreach).getByText('/ 200 · 85%').getAttribute('title')).toBe(NO_EVIDENCE);
    expect(outreach.querySelector('[data-goal-ring]')).not.toBeNull();
    // No goal, no ring.
    expect(goalTile('hires').querySelector('[data-goal-ring]')).toBeNull();
  });

  it('names a partial span as the goals figure it, gap included', () => {
    const hull = { from: new Date(2026, 6, 6), to: new Date(2026, 8, 27) };
    const spans = [{ from: new Date(2026, 6, 6), to: new Date(2026, 7, 2) }, { from: new Date(2026, 7, 31), to: new Date(2026, 8, 27) }];
    useTeamGoalFigures.mockReturnValue({
      ...UNAVAILABLE, status: 'ready', revisionLine: 'Goals: Q3 2026 (revision 3, Sep 22)',
      figures: { screens: figure(4, { partial: true, span: hull, spans, partialLabel: 'Jul 6 – Sep 27, 4 weeks without a goal' }) },
    });
    mockState();
    renderPage();
    const screens = goalTile('screens');
    expect(within(screens).getByText('Jul 6 – Sep 27, 4 weeks without a goal:')).toBeTruthy();
    expect(within(screens).getByRole('button', { name: 'Jul 6 – Sep 27, 4 weeks without a goal, 2 screens under the goal' }).textContent).toBe('2');
    expect(within(screens).getByText('goal 4 · 50%').getAttribute('title')).toBe(NO_EVIDENCE);
    expect(screen.queryByText(/^Since Jul 6/)).toBeNull();
  });

  it('puts a partial goal against only what it covers, never the whole range, and opens those rows', () => {
    // Two complete Juicebox weeks: Sep 14 (30) and Sep 21 (170).
    const snapshot = makeSnapshot([...OUTREACH_ROWS, outreachRow({ week_start: '2026-09-14', contacted: 30 })]);
    snapshot.weeks = [{ week_start: '2026-09-14', synced_at: SYNCED_AT, truncated: false }, ...(snapshot.weeks ?? [])];
    mockSnapshot = snapshot;
    mockSummary = makeSummary(snapshot);
    // Goals from Sep 21 (outreach) and Sep 23 (screens): the whole range would meet both.
    useTeamGoalFigures.mockReturnValue({
      ...UNAVAILABLE, status: 'ready', revisionLine: 'Goals: Q3 2026 (revision 4, Sep 22)',
      figures: {
        screens: figure(2, { partial: true, partialLabel: 'Since Sep 23', spans: [{ from: new Date(2026, 8, 23), to: new Date(2026, 8, 29) }] }),
        outreach: figure(200, { partial: true, partialLabel: 'Since Sep 21', spans: [{ from: new Date(2026, 8, 21), to: new Date(2026, 8, 27) }] }),
      },
    });
    mockState();
    renderPage();
    const screens = goalTile('screens');
    expect(screen.getByRole('button', { name: `${SHORT}: 2 screens held` })).toBeTruthy();
    expect(within(screens).getByText('Since Sep 23:')).toBeTruthy();
    expect(within(screens).getByText('goal 2 · 50%')).toBeTruthy();
    expect(within(screens).queryByText(/\/ 2 · 100%/)).toBeNull();
    expect(screens.querySelector('circle[stroke="hsl(var(--success))"]')).toBeNull();
    fireEvent.click(within(screens).getByRole('button', { name: 'Since Sep 23, 1 screens under the goal' }));
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['c2']);

    const outreachTile = goalTile('outreach');
    expect(screen.getByRole('button', { name: '2 complete weeks, Sep 14 – Sep 21: 200, put into outreach' })).toBeTruthy();
    expect(within(outreachTile).getByText('goal 200 · 85%')).toBeTruthy();
    expect(within(outreachTile).queryByText(/\/ 200 · 100%/)).toBeNull();
    fireEvent.click(within(outreachTile).getByRole('button', { name: 'Since Sep 21, 170 put into outreach under the goal' }));
    expect(lastRequest().sections[0].outreach?.total).toBe(170);

    // The Team goal row puts the goal beside the count under it, not under the whole-range total.
    const table = screen.getByTestId('productivity-table');
    const goalRow = within(table).getAllByRole('row').find(r => r.textContent?.startsWith('Team goal'))!;
    fireEvent.click(within(goalRow).getByRole('button', { name: 'Open the rows behind Since Sep 23, screens under the team goal' }));
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['c2']);
    expect(within(goalRow).getByText('/ 2')).toBeTruthy();
    expect(within(goalRow).getByText('Since Sep 23')).toBeTruthy();
  });

  it('never says "No goal set" while the counts are not in, or when a set goal has nothing to compare', () => {
    const waitingReason = 'Reading Juicebox outreach; the goal shows once its weeks are in.';
    const nothingReason = 'The range has not started, so nothing is counted to compare with the goal.';
    useTeamGoalFigures.mockReturnValue({
      ...UNAVAILABLE, status: 'ready', revisionLine: 'Goals: Q4 2026 (revision 4, Sep 22)',
      figures: {
        outreach: figure(null, { state: 'waiting', stateReason: waitingReason }),
        screens: figure(null, { state: 'nothing_to_compare', stateReason: nothingReason }),
        hires: figure(null, { thisWeek: null, nextWeek: null }),
      },
    });
    mockState();
    renderPage();
    expect(within(goalTile('outreach')).getByText('Goal –').getAttribute('title')).toBe(waitingReason);
    expect(within(goalTile('screens')).getByText('Goal set, nothing to compare yet').getAttribute('title')).toBe(nothingReason);
    expect(within(goalTile('outreach')).queryByText(/No goal set/)).toBeNull();
    expect(within(goalTile('screens')).queryByText(/No goal set/)).toBeNull();
    // A goal not set says nothing on its tile (no ring, no "/ goal"): the header names the goals in force once.
    expect(within(goalTile('hires')).queryByText(/goal/i)).toBeNull();
    expect(goalTile('hires').querySelector('[data-goal-ring]')).toBeNull();
    // The Team goal row says why, too.
    const table = screen.getByTestId('productivity-table');
    const goalRow = within(table).getAllByRole('row').find(r => r.textContent?.startsWith('Team goal'))!;
    expect(within(goalRow).getByTitle(waitingReason)).toBeTruthy();
    expect(within(goalRow).getByTitle(nothingReason)).toBeTruthy();
    expect(within(goalRow).queryByText('No goal')).not.toBeNull();
  });

  it('tells the goals hook while Juicebox outreach is still being read', () => {
    const summary = mockSummary as { status: Record<string, unknown> };
    mockSummary = { ...summary, status: { ...summary.status, kind: 'loading' } };
    useTeamGoalFigures.mockReturnValue(UNAVAILABLE);
    mockState();
    renderPage();
    expect(useTeamGoalFigures).toHaveBeenLastCalledWith(expect.objectContaining({ outreachLoading: true }));
  });

  it('sums the selected people\'s goals under the Recruiters filter instead of hiding them', () => {
    useTeamGoalFigures.mockReturnValue({ ...UNAVAILABLE, status: 'ready', figures: { screens: figure(4) } });
    mockState({ filters: { ...FILTERS, recruiterIds: ['rec-1'] }, report: makeReport({ selection: ['rec-1'] }) });
    renderPage();
    expect(useTeamGoalFigures).toHaveBeenLastCalledWith(expect.objectContaining({ selectedPeople: ['rec-1'] }));
    expect(screen.queryByText(/none is set per recruiter/)).toBeNull();
    // One person selected: the line names them, not "Selected recruiters".
    expect(screen.getByText(/^Ana Recruiter for /)).toBeTruthy();
    // One recruiter selected: the page links to their detail.
    fireEvent.click(screen.getByRole('button', { name: 'Open Ana Recruiter’s recruiter detail' }));
    expect(selectRecruiter).toHaveBeenCalledWith('rec-1');
    // Their own address, the id in it, so the page can be shared.
    expect(screen.getByTestId('location').textContent).toBe('/diagnose/recruiter/rec-1');
  });

  it('hides ATS goals under a role filter and keeps the outreach goal', () => {
    const reason = 'Team goals cover the whole team, not one Function. Clear the Function filter to compare.';
    useTeamGoalFigures.mockReturnValue({
      ...UNAVAILABLE, status: 'ready', revisionLine: 'Goals: Q4 2026 (revision 4, Sep 22)',
      figures: { screens: figure(4, { hiddenReason: reason }), outreach: figure(200) },
    });
    mockState({ filters: { ...FILTERS, functions: ['Engineering'] } });
    renderPage();
    expect(useTeamGoalFigures).toHaveBeenLastCalledWith(expect.objectContaining({
      selectedPeople: null, atsNarrowedBy: ['Function'], outreachWeeks: ['2026-09-21'], outreachLoading: false, outreachUnknownReason: null,
    }));
    expect(screen.getByText(reason)).toBeTruthy();
    expect(within(goalTile('screens')).queryByText(/goal|\//)).toBeNull();
    expect(goalTile('screens').querySelector('[data-goal-ring]')).toBeNull();
    expect(within(goalTile('outreach')).getByText('/ 200 · 85%')).toBeTruthy();
  });
});

describe('goal visuals without a goal', () => {
  it('draws no pace bar without a goal: a bar scaled to its own count reads as a goal met', () => {
    mockState();
    renderPage();
    for (const m of ['screens', 'hm_screens', 'full_loops', 'hires']) {
      expect(goalTile(m).querySelector('[data-pace-bar]')).toBeNull();
      expect(goalTile(m).querySelector('[data-goal-ring]')).toBeNull();
    }
    // The held and upcoming numbers stay.
    expect(screen.getByRole('button', { name: '0 held, screens this week' })).toBeTruthy();
    expect(within(goalTile('screens')).getByText('1 upcoming')).toBeTruthy();
  });

  it('draws no Team goal row when no goal is set anywhere, rather than a row of "No goal"', () => {
    useTeamGoalFigures.mockReturnValue({
      ...UNAVAILABLE, status: 'ready', revisionLine: 'No team goals set',
      figures: { screens: figure(null, { thisWeek: null, nextWeek: null }), hires: figure(null, { thisWeek: null, nextWeek: null }), outreach: figure(null, { thisWeek: null, nextWeek: null }) },
    });
    mockState();
    renderPage();
    const table = screen.getByTestId('productivity-table');
    expect(within(table).getAllByRole('row').find(r => r.textContent?.startsWith('Team goal'))).toBeUndefined();
    expect(within(table).queryByText('No goal')).toBeNull();
  });
});

describe('table rows', () => {
  it('badges only the exceptions: a sourcer is marked, a recruiter is not', () => {
    mockState();
    renderPage();
    const table = screen.getByTestId('productivity-table');
    const ben = within(table).getByRole('row', { name: 'Ben Recruiter' }).querySelectorAll('td')[0] as HTMLElement;
    expect(within(ben).queryByText('Recruiter')).toBeNull();
    const sam = within(table).getByRole('row', { name: 'Sam Sourcer' }).querySelectorAll('td')[0] as HTMLElement;
    expect(within(sam).getByText('Sourcer')).toBeTruthy();
  });
});

describe('follow-up lists', () => {
  it('shows one list at a time, full width, switched from the tiles’ own order', () => {
    mockState();
    renderPage();
    const lists = screen.getByTestId('productivity-follow-up-lists');
    const chase = within(lists).getByRole('button', { name: 'Chase list (1)' });
    expect(chase.getAttribute('aria-pressed')).toBe('true');
    expect(within(lists).getByRole('columnheader', { name: /Interviewer/ })).toBeTruthy();
    // No application is waiting, so there is no By role list to pick.
    expect(within(lists).queryByRole('button', { name: /^By role/ })).toBeNull();
    fireEvent.click(within(lists).getByRole('button', { name: 'Nudge list (1)' }));
    expect(within(lists).getByRole('columnheader', { name: /Last action/ })).toBeTruthy();
    expect(within(lists).queryByRole('columnheader', { name: /Interviewer/ })).toBeNull();
  });
});

describe('FB layout review fixes', () => {
  it('says a goal is waiting on outreach while Juicebox is still being read', () => {
    const summary = mockSummary as { status: Record<string, unknown> };
    mockSummary = { ...summary, status: { ...summary.status, kind: 'loading' } };
    const waitingReason = 'Reading Juicebox outreach; the goal shows once its weeks are in.';
    useTeamGoalFigures.mockReturnValue({
      ...UNAVAILABLE, status: 'ready', revisionLine: 'Goals: Q4 2026 (revision 4, Sep 22)', goalsInForce: true,
      figures: { outreach: figure(null, { state: 'waiting', stateReason: waitingReason }) },
    });
    mockState();
    renderPage();
    expect(within(goalTile('outreach')).getByText('Goal –').getAttribute('title')).toBe(waitingReason);
  });

  it('says "No goal set" on a tile only when other goals are in force', () => {
    useTeamGoalFigures.mockReturnValue({
      ...UNAVAILABLE, status: 'ready', revisionLine: 'Goals: Q4 2026 (revision 4, Sep 22)', goalsInForce: true,
      figures: { screens: figure(4), hires: figure(null, { thisWeek: null, nextWeek: null }) },
    });
    mockState();
    renderPage();
    expect(within(goalTile('hires')).getByText('No goal set').getAttribute('title')).toBe(NO_EVIDENCE);
    expect(within(goalTile('screens')).queryByText('No goal set')).toBeNull();
  });

  it('shows no split when no one was put into outreach this week, never 0% of nobody', () => {
    const snapshot = makeSnapshot(OUTREACH_ROWS.map(r => (r.week_start === '2026-09-28' ? { ...r, contacted: 0 } : r)));
    mockSnapshot = snapshot;
    mockSummary = makeSummary(snapshot);
    mockState();
    renderPage();
    const outreach = goalTile('outreach');
    expect(within(outreach).getByText('No one put into outreach yet.')).toBeTruthy();
    expect(within(outreach).queryByText('0%')).toBeNull();
    expect(screen.getByRole('button', { name: '0, put into outreach this week so far' })).toBeTruthy();
  });

  it('names the selected recruiters, not the team, in the pass-through drawer', () => {
    mockState({ filters: { ...FILTERS, recruiterIds: ['rec-1'] }, report: makeReport({ selection: ['rec-1'] }) });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Open the rows behind Screen pass-through over the range, 100%, 1 of 1 judged$/ }));
    expect(lastRequest().description).toMatch(/credited to the selected recruiters/);
  });
});

describe('table', () => {
  it('ranks people, pins the residual and the total, and opens cells and rows', () => {
    mockState();
    renderPage();
    const table = screen.getByTestId('productivity-table');
    const names = within(table).getAllByRole('row').map(r => r.getAttribute('aria-label')).filter(Boolean);
    expect(names).toEqual(['Ben Recruiter', 'Sam Sourcer', 'Ana Recruiter', 'Zed Outreach', 'Ext Person']);
    expect(within(table).getByText('Unattributed')).toBeTruthy();
    expect(within(table).getByText('Team total')).toBeTruthy();
    expect(within(openNotes()).getByText(/sat by two or more recruiters/)).toBeTruthy();

    fireEvent.click(within(table).getByRole('button', { name: 'Open the rows behind Screens for Ana Recruiter' }));
    expect(lastRequest().sections[0].rows).toHaveLength(2);

    fireEvent.click(within(table).getByRole('row', { name: 'Sam Sourcer' }));
    const person = lastRequest();
    expect(person.sections.map(s => s.key)).toEqual(['outreach', 'sourced', 'screens', 'hm_screens', 'full_loops', 'offers', 'hires']);
    expect(person.actions?.[0].label).toBe('See on Sourcers');
  });

  it('switches to weeks, newest first, with partial weeks marked', () => {
    mockState();
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'By week' }));
    const table = screen.getByTestId('productivity-table');
    expect(within(table).getByText('partial, 3 of 7 days')).toBeTruthy();
    expect(within(table).getByText('5 so far')).toBeTruthy();
  });

  it('lays out as cards on a phone, all six tiles showing', () => {
    mockIsMobile = true;
    mockState();
    renderPage();
    expect(screen.queryByRole('button', { name: /Show \d+ more/ })).toBeNull();
    const table = screen.getByTestId('productivity-table');
    expect(within(table).queryByRole('table')).toBeNull();
    expect(screen.getAllByText('Ben Recruiter').length).toBeGreaterThan(0);
    // The residual and the total are pinned cards after the people, as the desktop footer.
    expect(within(table).getByText('Unattributed')).toBeTruthy();
    expect(within(table).getByText('Team total')).toBeTruthy();
    const pinned = [...table.querySelectorAll('[data-pinned]')].map(el => el.textContent ?? '');
    expect(pinned).toHaveLength(2);
    expect(pinned[0]).toContain('Unattributed');
    expect(pinned[1]).toContain('Team total');
    // HM screens is on every card's face, not behind "All measures".
    const benCard = within(table).getByText('Ben Recruiter').closest('li') as HTMLElement;
    expect(within(benCard).getByText('HM screens')).toBeTruthy();
  });

  it('keeps a departed person’s row and marks it "No longer active" beside the badge', () => {
    const users = USERS.map(u => (u.user_id === 'zed-1' ? { ...u, recruiter_status: 'disabled' } : u)) as User[];
    mockSummary = makeSummary(mockSnapshot as ReturnType<typeof makeSnapshot>, undefined, users);
    mockState({ users });
    renderPage();
    const table = screen.getByTestId('productivity-table');
    const row = within(table).getByRole('row', { name: 'Zed Outreach' });
    const nameCell = row.querySelectorAll('td')[0] as HTMLElement;
    expect(within(nameCell).getByText('Sourcer')).toBeTruthy();
    const marker = within(nameCell).getByText('No longer active');
    expect(marker.getAttribute('title')).toBe('No longer active in Greenhouse');
    // An active sourcer carries no marker.
    const sam = within(table).getByRole('row', { name: 'Sam Sourcer' }).querySelectorAll('td')[0] as HTMLElement;
    expect(within(sam).queryByText('No longer active')).toBeNull();
  });

  it('builds one evidence lookup for the whole page, follow-ups included', () => {
    mockState();
    renderPage();
    expect(evidenceLookup).toHaveBeenCalledTimes(1);
    // The follow-ups still open their rows from it.
    fireEvent.click(screen.getByRole('button', { name: 'Scorecards owed: 1' }));
    expect(lastRequest().sections.find(s => s.key === 'owed')?.rows.map(r => r.candidateId)).toEqual(['c1']);
  });

  it('reuses a screen’s own candidate index and lookup when it passes them (Overview)', () => {
    mockState();
    const shared = { candidateById: new Map(CANDIDATES.map(c => [c.candidate_id, c])), lookup: jest.requireActual('../../../../services/evidenceRows').evidenceLookup(REQS, USERS) };
    const report = makeReport();
    const { result } = renderHook(() => useProductivityEvidenceContext(report, shared));
    expect(result.current?.candidateById).toBe(shared.candidateById);
    expect(result.current?.lookup).toBe(shared.lookup);
    expect(evidenceLookup).not.toHaveBeenCalled();
  });

  it('shows each week’s goal beside its count By week, prorated on a partial week, opening nothing', () => {
    const goalWeek = (weekStart: string, target: number | null, days = 7, breakdown: string | null = null) => ({ weekStart, target, weekly: target === null ? null : 4, days, breakdown });
    useTeamGoalFigures.mockReturnValue({
      ...UNAVAILABLE, status: 'ready', revisionLine: 'Goals: Q4 2026 (revision 4, Sep 22)',
      figures: {
        screens: figure(4, { weeks: [goalWeek('2026-09-07', null), goalWeek('2026-09-21', 4), goalWeek('2026-09-28', 12 / 7, 3, '3 days × 4/7 = 1.7')] }),
        outreach: figure(200, { weeks: [{ weekStart: '2026-09-21', target: 70, weekly: 70, days: 7, breakdown: null }] }),
      },
    });
    mockState();
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'By week' }));
    const table = screen.getByTestId('productivity-table');
    const sep21 = within(table).getByRole('row', { name: 'Week of Sep 21' });
    const screensCount = within(sep21).getByRole('button', { name: 'Open the rows behind Screens, week of Sep 21' });
    expect(screensCount.textContent).toBe('2');
    const screensGoal = screensCount.parentElement!.querySelector('[data-no-evidence]') as HTMLElement;
    expect(screensGoal.textContent).toBe('/ 4');
    expect(screensGoal.getAttribute('title')).toBe(NO_EVIDENCE);
    expect(screensGoal.closest('button')).toBeNull();
    const outreachGoal = within(sep21).getByRole('button', { name: 'Open the rows behind outreach, week of Sep 21' }).parentElement!.querySelector('[data-no-evidence]') as HTMLElement;
    expect(outreachGoal.textContent).toBe('/ 70');
    // The partial week's goal is prorated, and says how.
    const sep28 = within(table).getByRole('row', { name: 'Week of Sep 28' });
    const partialGoal = within(sep28).getByRole('button', { name: 'Open the rows behind Screens, week of Sep 28' }).parentElement!.querySelector('[data-no-evidence]') as HTMLElement;
    // Under 10 and not whole: one decimal, so a goal of 0.4 never reads 0.
    expect(partialGoal.textContent).toBe('/ 1.7');
    expect(partialGoal.getAttribute('title')).toBe(`${NO_EVIDENCE} · 3 days × 4/7 = 1.7`);
    // A week with no goal in force reads its count alone.
    const sep07 = within(table).getByRole('row', { name: 'Week of Sep 7' });
    expect(sep07.querySelector('[data-no-evidence]')).toBeNull();
  });
});

describe('review fixes', () => {
  it('passes the people Juicebox matched with outreach back to the metrics run', () => {
    mockState();
    renderPage();
    // Sam, Ana and Zed have outreach in the complete week; Ext matches no one.
    // The recent weeks' people come from every stored row at the clock, not the range.
    expect(setProductivitySourcerIds).toHaveBeenLastCalledWith(
      ['rec-1', 'src-1', 'zed-1'],
      recentOutreachSourcerIds(mockSnapshot as ReturnType<typeof makeSnapshot>, USERS as User[], new Date()),
    );
  });

  it('hands the recent weeks the same people whatever the Recruiters filter or range', () => {
    mockState();
    const view = renderPage();
    const recent = setProductivitySourcerIds.mock.calls[setProductivitySourcerIds.mock.calls.length - 1][1];
    const narrow = { startDate: new Date(2026, 8, 28), endDate: new Date(2026, 9, 4, 23, 59) };
    mockSummaryFor = () => makeSummary(mockSnapshot as ReturnType<typeof makeSnapshot>, ['zed-1']);
    mockState({ filters: { ...FILTERS, dateRange: narrow, recruiterIds: ['zed-1'] } });
    view.rerender(page());
    expect(setProductivitySourcerIds.mock.calls[setProductivitySourcerIds.mock.calls.length - 1][1]).toEqual(recent);
  });

  it('opens the rows behind a footnote', () => {
    mockState();
    renderPage();
    fireEvent.click(within(openNotes()).getByRole('button', { name: /Open the rows behind The team total counts each screen once/ }));
    const request = lastRequest();
    expect(request.title).toBe('Screens sat by two or more');
    expect(request.sections[0].rows.map(r => r.candidateId)).toEqual(['c2']);
  });

  it('shows Sourced as "—" with the reason when the data records no source credit', () => {
    const base = makeReport();
    mockState({ report: makeReport({ notes: { ...base.notes, sourceCreditRecorded: false } }) });
    renderPage();
    const table = screen.getByTestId('productivity-table');
    expect(within(table).queryByRole('button', { name: 'Open the rows behind Sourced for Sam Sourcer' })).toBeNull();
    expect(within(table).getAllByTitle(/no application in this data records who sourced it/).length).toBeGreaterThan(0);
  });
});

describe('follow-ups', () => {
  it('opens the scorecards owed', () => {
    mockState();
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Scorecards owed: 1' }));
    expect(lastRequest().sections.find(s => s.key === 'owed')?.rows.map(r => r.candidateId)).toEqual(['c1']);
  });

  it('reads scorecards owed as unknown, not "0 · Every card is in", when no sitting was checked', () => {
    const base = makeReport();
    const scorecards = { ...base.followUps.scorecards, owed: 0, overdue: 0, oldestOwedDays: null, sittingsHeld: 0, interviewerMetadataAvailable: false, owedRefs: [], chase: [], owedRows: [] };
    mockState({ report: makeReport({ followUps: { ...base.followUps, scorecards } }) });
    renderPage();
    const card = tile('Scorecards owed');
    expect(within(card).getByText('—')).toBeTruthy();
    expect(within(card).getByText('No interview sittings in the range to check')).toBeTruthy();
    expect(within(card).queryByText('Every card is in')).toBeNull();
    const pack = useSoWhatRegister.mock.calls[useSoWhatRegister.mock.calls.length - 1][0];
    expect(pack.data.follow_ups.scorecards_owed).toBeNull();
  });
});

describe('review fixes 2', () => {
  beforeEach(() => { mockOutreachCalls.length = 0; });

  it('reads outreach, goal hide rules and notices from the report on screen, not the live filters of a run still pending', () => {
    // The filters moved on (October, one recruiter, a Function); the September team report is still on screen.
    const october = { startDate: new Date(2026, 9, 1), endDate: new Date(2026, 9, 31) };
    mockState({ filters: { ...FILTERS, dateRange: october, recruiterIds: ['rec-1'], functions: ['Engineering'] }, report: makeReport({ atsNarrowedBy: [] }) });
    renderPage();
    // The report-scoped read (the one on screen) passes the report's selection; the live one, for the run, passes none.
    const reportScoped = mockOutreachCalls.filter(([, o]) => (o as { recruiterIds?: unknown } | undefined)?.recruiterIds !== undefined);
    const [window, options] = reportScoped[reportScoped.length - 1] as [{ dateRange: { startDate: Date; endDate: Date } }, { recruiterIds?: string[] | null }];
    expect(window.dateRange.startDate.getTime()).toBe(RANGE_START.getTime());
    expect(window.dateRange.endDate.getTime()).toBe(RANGE_END.getTime());
    expect(options.recruiterIds).toBeNull();
    expect(useTeamGoalFigures).toHaveBeenLastCalledWith(expect.objectContaining({ selectedPeople: null, atsNarrowedBy: [] }));
    expect(screen.queryByText(/Outreach is not narrowed by/)).toBeNull();
    expect(screen.queryByRole('button', { name: /recruiter detail/ })).toBeNull();
    expect(screen.getByText(/^Sep 1 – Sep 30, 2026 /)).toBeTruthy();
    // The pack describes the same run as the page.
    const pack = useSoWhatRegister.mock.calls[useSoWhatRegister.mock.calls.length - 1][0];
    expect(pack.filter_context).toEqual(expect.objectContaining({ date_range: { start: '2026-09-01', end: '2026-09-30' }, recruiters: undefined, functions: undefined }));
  });

  it('takes the narrowing filters the report was built with', () => {
    useTeamGoalFigures.mockReturnValue(UNAVAILABLE);
    mockState({ report: makeReport({ atsNarrowedBy: ['Level'] }) });
    renderPage();
    expect(useTeamGoalFigures).toHaveBeenLastCalledWith(expect.objectContaining({ atsNarrowedBy: ['Level'] }));
    expect(screen.getByText('Outreach is not narrowed by Level: Juicebox outreach has no role.')).toBeTruthy();
  });

  it('reads the selected total’s outreach as unknown when none of the selected people is in Juicebox', () => {
    // Ben (rec-2) is in no Juicebox row: the synced weeks count 0 for him, which is not his outreach.
    mockSummary = makeSummary(mockSnapshot as ReturnType<typeof makeSnapshot>, ['rec-2']);
    const base = makeReport();
    mockState({
      filters: { ...FILTERS, recruiterIds: ['rec-2'] },
      report: makeReport({ selection: ['rec-2'], rows: base.rows.filter(r => r.key === 'rec-2') }),
    });
    renderPage();
    const outreachTile = goalTile('outreach');
    expect(within(outreachTile).getAllByText('—').length).toBeGreaterThan(0);
    expect(within(outreachTile).getByText('None of the selected people is in Juicebox')).toBeTruthy();
    expect(within(outreachTile).queryByRole('button', { name: /^(?!About ).*outreach/i })).toBeNull();
    const table = screen.getByTestId('productivity-table');
    const total = within(table).getAllByRole('row').find(r => r.textContent?.startsWith('Selected total'))!;
    expect(within(total).getAllByTitle('None of the selected people is in Juicebox').length).toBeGreaterThan(0);
    const pack = useSoWhatRegister.mock.calls[useSoWhatRegister.mock.calls.length - 1][0];
    expect(pack.data.team.outreach).toBeNull();
    expect(pack.data.team.unknown).toContainEqual({ measure: 'outreach', reason: 'None of the selected people is in Juicebox' });
    // By week, too: no week reads 0 for them.
    fireEvent.click(screen.getByRole('button', { name: 'By week' }));
    const sep21 = within(screen.getByTestId('productivity-table')).getByRole('row', { name: 'Week of Sep 21' });
    expect(within(sep21).queryByRole('button', { name: /outreach, week of Sep 21/ })).toBeNull();
    expect(within(sep21).getAllByTitle('None of the selected people is in Juicebox').length).toBeGreaterThan(0);
  });

  it('shows the computed footnotes, each opening its rows', () => {
    const base = makeReport();
    mockState({
      report: makeReport({
        notes: {
          ...base.notes,
          unplacedInterviews: 1,
          screensWithoutRowCredit: 1,
          sourcedUncreditedChannelSourced: 1,
          refs: {
            ...base.notes.refs!,
            unplacedInterviews: [{ candidateId: 'c1', at: new Date(2026, 8, 15, 10).getTime(), eventId: 'u1' }],
            screensWithoutRowCredit: [0],
            sourcedUncreditedChannelSourced: [{ candidateId: 'c4', at: new Date(2026, 8, 5).getTime() }],
          },
        },
      }),
    });
    renderPage();
    const notes = openNotes();
    fireEvent.click(within(notes).getByRole('button', { name: 'Open the rows behind 1 interview record in the range cannot be placed at a stage and is not counted.' }));
    expect(lastRequest().title).toBe('Interviews not placed at a stage');
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['c1']);
    fireEvent.click(within(notes).getByRole('button', { name: 'Open the rows behind 1 held screen names no one with a row, so it is on Unattributed.' }));
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['c1']);
    fireEvent.click(within(notes).getByRole('button', { name: 'Open the rows behind 1 application on a sourcing channel names no sourcer and is not counted in Sourced.' }));
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['c4']);
  });

  it('shows the as-of-today offer lines as counts in Weighted mode, as their labels say', () => {
    mockState();
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Weighted' }));
    expect(within(screen.getByRole('button', { name: 'Waiting on candidate: 1 offers, as of today' })).getByText('1')).toBeTruthy();
    expect(within(screen.getByRole('button', { name: 'Offer stage, nothing sent: 0 candidates, as of today' })).getByText('0')).toBeTruthy();
  });

  it('says in Weighted mode that the roles counted as 1.0 have no complexity score', () => {
    const base = makeReport();
    mockState({ report: makeReport({ unscoredReqsInScope: 1, notes: { ...base.notes, refs: { ...base.notes.refs!, unscoredReqIds: ['r2'] } } }) });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Weighted' }));
    const notes = openNotes();
    fireEvent.click(within(notes).getByRole('button', { name: 'Open the rows behind 1 role in scope has no complexity score and counts as 1.0.' }));
    expect(lastRequest().description).toBe('1 role in scope has no complexity score. Everything counted on them weighs 1.0.');
  });
});

describe('review fixes 3', () => {
  it('prints "—" and why on the Team goal row for a held measure the data does not record, never "0 / goal"', () => {
    const note = 'Onsites and finals have no interview records.';
    const empty = { count: 0, weighted: 0, ids: [] as number[] };
    const base = makeReport();
    useTeamGoalFigures.mockReturnValue({
      ...UNAVAILABLE, status: 'ready', revisionLine: 'Goals: Q3 2026 (revision 4, Sep 22)',
      figures: { full_loops: figure(5, { partial: true, partialLabel: 'Since Sep 23', spans: [{ from: new Date(2026, 8, 23), to: new Date(2026, 8, 29) }] }) },
    });
    mockState({ report: makeReport({ recorded: { screens: true, hm_screens: true, full_loops: false }, unknownNote: note, team: { ...base.team, full_loops: empty } }) });
    renderPage();
    const table = screen.getByTestId('productivity-table');
    const goalRow = within(table).getAllByRole('row').find(r => r.textContent?.startsWith('Team goal'))!;
    expect(within(goalRow).getByTitle(note).textContent).toBe('—');
    expect(within(goalRow).queryByText('/ 5')).toBeNull();
    expect(within(goalRow).queryByRole('button', { name: /full loops under the team goal/i })).toBeNull();
  });

  it('footnotes the offers and hires dated after the counted-through day, opening exactly them, and says the clock applies to held and sourced', () => {
    const base = makeReport();
    // The offer (item 0) is dated after the counted-through day: in the team total, in no week row.
    const after = { offers: { count: 1, weighted: 1.2, ids: [0] }, hires: { count: 0, weighted: 0, ids: [] as number[] } };
    const weeks = base.weeks.map(w => ({ ...w, cells: { ...w.cells, offers: { count: 0, weighted: 0, ids: [] as number[] } } }));
    const report = makeReport({ weeks, notes: { ...base.notes, afterCountedThrough: after } });
    mockState({ report });
    renderPage();
    expect(screen.getByText('Sep 1 – Sep 30, 2026 (this week, Sep 28 – Oct 4) · held and sourced counted through Sep 29; offers and hires through Sep 30')).toBeTruthy();
    const notes = openNotes();
    fireEvent.click(within(notes).getByRole('button', { name: 'Open the rows behind 1 offer dated after Sep 29 is in the totals, not in a week row.' }));
    const request = lastRequest();
    expect(request.title).toBe('Offers and hires after Sep 29');
    expect(request.sections.map(sec => sec.key)).toEqual(['offers']);
    expect(request.sections[0].rows.map(r => r.candidateId)).toEqual(['c5']);
    // The week rows and the footnote add up to the team total.
    const inWeeks = report.weeks.reduce((n, w) => n + w.cells.offers.count, 0);
    expect(inWeeks + request.sections[0].rows.length).toBe(report.team.offers.count);
  });

  it('hands the run the live selection\'s Juicebox people at once, so the report that comes back needs no second run', () => {
    const snapshot = mockSnapshot as ReturnType<typeof makeSnapshot>;
    let live: string[] = ['rec-1'];
    mockSummaryFor = (options) => makeSummary(snapshot, options.recruiterIds !== undefined ? options.recruiterIds ?? undefined : live);
    // Ana's report is on screen, built with her Juicebox id.
    mockState({ filters: { ...FILTERS, recruiterIds: ['rec-1'] }, report: makeReport({ selection: ['rec-1'], sourcerIds: ['rec-1'] }) });
    const view = renderPage();
    expect(setProductivitySourcerIds).toHaveBeenLastCalledWith(['rec-1'], expect.any(Array));
    // The Recruiters filter moves to Sam; Ana's report is still on screen while the run works.
    const before = setProductivitySourcerIds.mock.calls.length;
    live = ['src-1'];
    mockState({ filters: { ...FILTERS, recruiterIds: ['src-1'] }, report: makeReport({ selection: ['rec-1'], sourcerIds: ['rec-1'] }) });
    view.rerender(page());
    expect(setProductivitySourcerIds).toHaveBeenLastCalledWith(['src-1'], expect.any(Array));
    // Sam's report comes back built with his id: the ids handed on do not change, so nothing re-runs.
    mockState({ filters: { ...FILTERS, recruiterIds: ['src-1'] }, report: makeReport({ selection: ['src-1'], sourcerIds: ['src-1'] }) });
    view.rerender(page());
    expect(setProductivitySourcerIds.mock.calls.slice(before).map(([ids]) => ids)).toEqual(expect.arrayContaining([['src-1']]));
    expect(setProductivitySourcerIds.mock.calls.slice(before).every(([ids]) => ids.join(',') === 'src-1')).toBe(true);
  });
});

describe('old links', () => {
  it('turns ?lens=recruiter into the Recruiters filter and drops the params', () => {
    mockState();
    renderPage('/diagnose/activity?lens=recruiter&id=rec-2');
    expect(updateFilters).toHaveBeenCalledWith({ recruiterIds: ['rec-2'] });
    expect(screen.getByTestId('location').textContent).toBe('/diagnose/activity');
  });

  it('sends ?lens=req to Open Req Status search', () => {
    mockState();
    renderPage('/diagnose/activity?lens=req&id=r1');
    expect(screen.getByTestId('location').textContent).toBe('/open-req-status?reqSearch=R1');
  });
});

describe('so-what pack', () => {
  it('registers the page pack with no candidate ids in it', () => {
    mockState();
    renderPage();
    const pack = useSoWhatRegister.mock.calls[useSoWhatRegister.mock.calls.length - 1][0];
    expect(pack.page_id).toBe('diagnose-activity');
    expect(pack.page_label).toBe('Productivity');
    const json = JSON.stringify(pack);
    for (const c of CANDIDATES) expect(json).not.toContain(`"${c.candidate_id}"`);
  });
});

describe('on a phone', () => {
  const follows = (later: Node, earlier: Node) => !!(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('puts the goals in force, and why some are hidden, under the tiles; a load failure stays at the top', () => {
    mockIsMobile = true;
    const reason = 'Team goals cover the whole team, not one Function. Clear the Function filter to compare.';
    useTeamGoalFigures.mockReturnValue({
      ...UNAVAILABLE, status: 'error', message: 'Goals could not be loaded. Check your connection and retry.', revisionLine: 'Goals: Q4 2026 (revision 4, Sep 22)',
      figures: { screens: figure(4, { hiddenReason: reason }), outreach: figure(200) },
    });
    mockState({ filters: { ...FILTERS, functions: ['Engineering'] } });
    renderPage();
    const lastTile = goalTile('hires');
    expect(follows(screen.getByTestId('productivity-goal-line'), lastTile)).toBe(true);
    expect(follows(screen.getByText(reason), lastTile)).toBe(true);
    expect(follows(goalTile('outreach'), screen.getByText('Goals could not be loaded. Check your connection and retry.'))).toBe(true);
    // The note that changes how the outreach tile reads stays right above the tiles.
    expect(follows(goalTile('outreach'), screen.getByText(/^Outreach is not narrowed by Function/))).toBe(true);
  });

  it('sets the table from one View sheet: what it shows, the sort, and a line that says how it is set', async () => {
    mockIsMobile = true;
    mockState();
    renderPage();
    const table = screen.getByTestId('productivity-table');
    // No row of switches and no second Sort by above the cards.
    expect(within(table).queryByRole('group', { name: 'Table view' })).toBeNull();
    expect(within(table).queryByRole('combobox', { name: /Sort by/ })).toBeNull();
    const view = within(table).getByRole('button', { name: 'View options: By person · sorted by hires' });
    expect(within(table).getByText('By person · sorted by hires', { selector: 'p' })).toBeTruthy();

    fireEvent.click(view);
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sort ascending' }));
    expect(within(table).getByText('By person · sorted by hires, lowest first', { selector: 'p' })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('combobox', { name: /^Show/ }));
    fireEvent.click(screen.getByRole('option', { name: 'By week' }));
    expect(within(table).getByText('By week · sorted by week, newest first', { selector: 'p' })).toBeTruthy();
  });

  it('starts a picked column in its natural order in the View sheet, and picking it again changes nothing', async () => {
    mockIsMobile = true;
    mockState();
    renderPage();
    const table = screen.getByTestId('productivity-table');
    fireEvent.click(within(table).getByRole('button', { name: /^View options: / }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    const pick = (label: string) => {
      fireEvent.click(within(sheet).getByRole('combobox', { name: /Sort by/ }));
      fireEvent.click(screen.getByRole('option', { name: label }));
    };
    const line = (words: string) => within(table).getByText(`By person · sorted by ${words}`, { selector: 'p' });
    // A name starts A to Z, the order its line leaves unsaid.
    pick('Person');
    expect(line('person')).toBeTruthy();
    pick('Person');
    expect(line('person')).toBeTruthy();
    // Only the direction button flips it.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sort descending' }));
    expect(line('person, Z to A')).toBeTruthy();
    // A count starts highest first, whatever the last column's direction.
    pick('Hires');
    expect(line('hires')).toBeTruthy();
    pick('Hires');
    expect(line('hires')).toBeTruthy();
    // An acronym keeps its capitals.
    pick('HM screens');
    expect(line('HM screens')).toBeTruthy();
  });

  it('lays the follow-up tiles two-up and picks the list from one Show picker', () => {
    mockIsMobile = true;
    mockState();
    renderPage();
    const tileCard = screen.getByRole('button', { name: 'Scorecards owed: 1' });
    expect(tileCard.closest('.kpi-grid')).not.toBeNull();
    const lists = screen.getByTestId('productivity-follow-up-lists');
    expect(within(lists).queryByRole('group', { name: 'Follow-up list' })).toBeNull();
    expect(within(lists).getByRole('combobox', { name: /Show/ })).toBeTruthy();
  });
});
