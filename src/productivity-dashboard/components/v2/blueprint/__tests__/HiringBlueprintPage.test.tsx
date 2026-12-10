/**
 * The Hiring Blueprint page: the role lives in the URL, the answer leads,
 * every number opens its rows, and what-if edits are labelled and reset.
 */
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { HiringBlueprintPage } from '../HiringBlueprintPage';
import type { HireRecord } from '../../../../services/blueprint/hireIndex';
import type { CohortBenchmark, ForecastingBenchmarks } from '../../../../types/forecastingTypes';

jest.mock('../../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (v: string) => v }) }));
jest.mock('../../SubViewHeader', () => ({ SubViewHeader: ({ title, actions }: { title: string; actions?: React.ReactNode }) => <header><h1>{title}</h1>{actions}</header> }));

const DAY = 86_400_000;
const KICKOFF = new Date('2026-10-01T00:00:00Z');
const hire = (i: number): HireRecord => ({
  candidateId: `h${i}`, reqId: `r${i % 2}`, function: 'Engineering', level: 'Senior', jobFamily: null, locationType: null,
  hiringManagerId: 'hm-1', source: i % 3 === 0 ? 'Referral' : 'Sourced', fillDays: 40 + i,
  stepDays: { SCREEN: 20 + i, HM_SCREEN: 25 + i, ONSITE: 30 + i, OFFER: 38 + i },
  startMs: KICKOFF.getTime() - 300 * DAY, hiredAtMs: KICKOFF.getTime() - (200 - i) * DAY,
});
const RECORDS = Array.from({ length: 8 }, (_, i) => hire(i));
const cohort = (key: string): CohortBenchmark => ({
  cohortKey: key, medianTTF: 44, p25TTF: 42, p75TTF: 46, sampleSize: 8, ttfSampleSize: 8, medianPipelineDepth: 10,
  stageConversionRates: { SCREEN: 0.5, HM_SCREEN: 0.5, ONSITE: 0.5, OFFER: 0.8 },
  stageConversionSampleSizes: { SCREEN: 40, HM_SCREEN: 20, ONSITE: 10, OFFER: 10 },
  stageConversionSampleIds: { SCREEN: ['h1'], HM_SCREEN: ['h1'], ONSITE: ['h1'], OFFER: ['h1'] },
  appliedToScreen: { passRate: 0.25, sampleSize: 160, sampleIds: ['h1'] },
  sourceHireRates: { Sourced: 0.1, Referral: 0.3 }, sourceSampleSizes: { Sourced: 50, Referral: 20 }, sourceTTF: {},
  stageDurations: [],
} as CohortBenchmark);
const BENCHMARKS: ForecastingBenchmarks = {
  global: cohort('global'), byFunction: { Engineering: cohort('function:Engineering') }, byCohort: { 'Engineering|Senior': cohort('cohort:Engineering|Senior') },
  byLevel: {}, byJobFamily: {}, byLocationType: {}, byHM: {}, hires: RECORDS,
};

jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      hmFriction: [],
      dataStore: {
        requisitions: [
          { req_id: 'r0', req_title: 'Senior Engineer A', function: 'Engineering', level: 'Senior', hiring_manager_id: 'hm-1' },
          { req_id: 'r1', req_title: 'Senior Engineer B', function: 'Engineering', level: 'Senior', hiring_manager_id: 'hm-1' },
          // A manager whose user row has no name (it once crashed the manager list's sort).
          { req_id: 'r9', req_title: 'Designer', function: 'Design', level: 'Senior', hiring_manager_id: 'hm-unnamed' },
        ],
        candidates: Array.from({ length: 8 }, (_, i) => ({ candidate_id: `h${i}`, req_id: `r${i % 2}`, hired_at: new Date('2026-04-01') })),
        users: [{ user_id: 'hm-1', name: 'Hana Manager' }, { user_id: 'hm-unnamed', email: 'unnamed@example.test' }],
        config: { ...jest.requireActual('../../../../types/config').DEFAULT_CONFIG },
        lastImportAt: new Date('2026-10-01T12:00:00Z'),
      },
    },
  }),
}));
jest.mock('../../../../hooks/useForecastingBenchmarks', () => ({ useForecastingBenchmarks: () => ({ benchmarks: mockBenchmarks, status: 'ready' }) }));
let mockBenchmarks: ForecastingBenchmarks | null = null;
jest.mock('../../../../hooks/useOutreach', () => ({ useOutreach: () => ({ weeks: [] }) }));
let mockBacktest: unknown = { report: null, status: 'idle' };
jest.mock('../../../../hooks/useBlueprintBacktest', () => ({ useBlueprintBacktest: () => mockBacktest }));
jest.mock('../../../../hooks/useBenchmarks', () => ({ useOwnBenchmarks: () => ({ status: 'loading' }) }));
let mockOrg: { id: string; name: string } | null = null;
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: mockOrg, user: mockOrg ? { id: 'u-me' } : null, canManageMembers: false }) }));
const mockSaved = { list: [] as unknown[] };
jest.mock('../../../../services/blueprint/savedBlueprints', () => ({
  listSavedBlueprints: jest.fn(),
  saveBlueprint: jest.fn(),
  linkBlueprintToReq: jest.fn(),
  deleteSavedBlueprint: jest.fn(),
}));
const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));

function Where() {
  const location = useLocation();
  return <output data-testid="url">{location.search}</output>;
}

function GoTo({ search }: { search: string }) {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(`/plan/hiring-blueprint${search}`)}>go</button>;
}

function renderAt(search: string, next?: string) {
  return render(
    <MemoryRouter initialEntries={[`/plan/hiring-blueprint${search}`]}>
      <Routes><Route path="/plan/hiring-blueprint" element={<><HiringBlueprintPage /><Where />{next && <GoTo search={next} />}</>} /></Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  mockBenchmarks = BENCHMARKS;
  mockBacktest = { report: null, status: 'idle' };
  mockOrg = null;
  mockSaved.list = [];
  // CRA resets mock implementations before each test.
  jest.requireMock('../../../../services/blueprint/savedBlueprints').listSavedBlueprints.mockImplementation(() => Promise.resolve(mockSaved.list));
  mockOpenEvidence.mockReset();
});

describe('HiringBlueprintPage', () => {
  test('with no role chosen, offers the roles hired most often and starts from one in the URL', () => {
    const scrollTo = window.scrollTo;
    const scrolls = jest.fn();
    window.scrollTo = scrolls as unknown as typeof window.scrollTo;
    try {
      renderAt('');
      const start = screen.getByRole('region', { name: 'Start' });
      fireEvent.click(within(start).getByRole('button', { name: /Engineering\s*Senior/ }));
      expect(screen.getByTestId('url').textContent).toBe('?fn=Engineering&level=Senior');
      // The form stays where it is on a wide screen, so the page does not scroll.
      expect(scrolls).not.toHaveBeenCalled();
    } finally {
      window.scrollTo = scrollTo;
    }
  });

  test('leads with the answer for a start date, from the shared timing', () => {
    renderAt('?fn=Engineering&level=Senior&hires=2&target=2026-12-01');
    const answer = screen.getByRole('region', { name: 'Answer' });
    // The short verdict over the figures: the full sentence lives in Ask, the connector and Copy summary.
    expect(answer.textContent).toMatch(/On track for Dec 1: kick off by Oct 16, 2026\./);
    expect(answer.textContent).toMatch(/Odds of Dec 1\s*100%/);
    expect(answer.textContent).toMatch(/15 days to spare · kick off by Oct 16/);
  });

  test('a start date already out of reach says how late, not a kickoff date in the past', () => {
    renderAt('?fn=Engineering&level=Senior&target=2026-10-20');
    const answer = screen.getByRole('region', { name: 'Answer' });
    expect(answer.textContent).toMatch(/Oct 20 is out of reach for 1 hire: plan on Nov 16, 2026\./);
    expect(answer.textContent).toMatch(/Odds of Oct 20\s*0%/);
    expect(answer.textContent).toMatch(/27 days after your start date/);
    expect(answer.textContent).not.toMatch(/Kick off by/);
    expect(answer.textContent).toMatch(/From 8 past hires in similar Engineering Senior roles \(same function and level\)/);
  });

  test('every number opens its rows: the hires behind the timing, a step\'s entrants, a channel\'s hires', () => {
    renderAt('?fn=Engineering&level=Senior');
    fireEvent.click(screen.getAllByRole('button', { name: /8 past hires · P25 42/ })[0]);
    expect(mockOpenEvidence).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Past hires like this' }));
    expect(mockOpenEvidence.mock.lastCall[0].sections[0].rows).toHaveLength(8);
    expect(mockOpenEvidence.mock.lastCall[0].sections[0].rows[0].measure.text).toMatch(/days/);

    // The rate on the connector after recruiter screens (the wide flow; the narrow one repeats it).
    fireEvent.click(screen.getAllByRole('button', { name: /^50% of 40 went on to the next step/ })[0]);
    expect(mockOpenEvidence).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Recruiter screens: 50% go on' }));

    const where = screen.getByRole('region', { name: 'From where' });
    fireEvent.click(within(where).getByRole('button', { name: /Sourced/ }));
    expect(mockOpenEvidence).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Sourced: 5 past hires' }));
  });

  test('what-if edits show beside the measured rate, change the plan, and reset, without moving anything', () => {
    renderAt('?fn=Engineering&level=Senior');
    const howMany = screen.getByRole('region', { name: 'How many' });
    expect(within(howMany).getAllByText('2').length).toBeGreaterThan(0); // offers for 1 hire at 80%
    fireEvent.click(screen.getByRole('button', { name: 'What if' }));
    // The step table above stays as it was: What if never opens it.
    expect(screen.queryByRole('textbox', { name: /Days from/ })).toBeNull();
    const offerInput = within(howMany).getAllByRole('textbox', { name: /share that goes on/ }).pop()!;
    fireEvent.change(offerInput, { target: { value: '100' } });
    fireEvent.blur(offerInput);
    expect(within(howMany).getAllByRole('button', { name: 'was 80%' }).length).toBeGreaterThan(0);
    expect(screen.getByText('With your what-if edits')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'What if' }));
    fireEvent.click(screen.getByRole('button', { name: 'Your data' }));
    expect(within(howMany).getAllByText('your edit').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Reset edits' }));
    expect(within(howMany).queryByText('your edit')).toBeNull();
    expect(screen.queryByText('With your what-if edits')).toBeNull();
  });

  test('says there is no estimate rather than inventing one when no hire is measured', () => {
    mockBenchmarks = { ...BENCHMARKS, global: { ...cohort('global'), medianTTF: null, p25TTF: null, p75TTF: null, ttfSampleSize: 0 }, byFunction: {}, byCohort: {}, hires: [] };
    renderAt('?fn=Engineering&level=Senior');
    expect(screen.getByText(/No hire in your data has a measurable time to fill yet/)).toBeTruthy();
  });

  test('says how often the same rule held on past reqs, open reqs past their P75 counted as misses', () => {
    mockBacktest = { status: 'ready', report: { n: 10, p75Held: 6, rangeHeld: 4, openPastP75: 2, medianAbsErrorDays: 9, tooSoon: 3, skippedNoHistory: 0, lookbackDays: 730, results: [] } };
    renderAt('?fn=Engineering&level=Senior');
    expect(screen.getByRole('region', { name: 'Answer' }).textContent).toMatch(/Track record, all roles: the 75% date held on 6 of 10 past reqs \(60%\)\./);
    fireEvent.click(screen.getByRole('button', { name: /How this plan is worked out/ }));
    expect(document.body.textContent).toMatch(/2 of the misses are reqs still open past their P75/);
    expect(document.body.textContent).toMatch(/3 younger reqs are too soon to tell/);
  });

  test('team hours come from held interviews in the cohort, and each step opens its candidates', () => {
    mockBenchmarks = {
      ...BENCHMARKS,
      interviewLoad: [
        { candidateId: 'h1', reqId: 'r1', step: 'SCREEN', personMinutes: 30, sittings: 1, complete: true, sitters: ['rec-1'] },
        { candidateId: 'h2', reqId: 'r0', step: 'SCREEN', personMinutes: 30, sittings: 1, complete: true, sitters: ['rec-1'] },
        { candidateId: 'h3', reqId: 'r0', step: 'ONSITE', personMinutes: 240, sittings: 2, complete: true, sitters: ['hm-1'] },
        { candidateId: 'h4', reqId: 'r0', step: 'ONSITE', personMinutes: 999, sittings: 1, complete: false, sitters: ['hm-1'] },
      ],
    } as ForecastingBenchmarks;
    renderAt('?fn=Engineering&level=Senior');
    const hours = screen.getByRole('region', { name: 'Team hours' });
    // Screens: 0.5 h per candidate; onsites: 4 h (the incomplete record is left out).
    expect(hours.textContent).toMatch(/0.5 hours per candidate · median of 2 candidates/);
    expect(hours.textContent).toMatch(/4 hours per candidate · median of 1 candidate(?!s)/);
    // Who sat them sits in its own panel, each count opening its candidates.
    expect(screen.getByRole('region', { name: 'Who could take it' }).textContent).toMatch(/Hana Manager/);
    fireEvent.click(within(hours).getByRole('button', { name: /Final interviews/ }));
    expect(mockOpenEvidence).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Final interviews: 4 hours per candidate' }));
    expect(mockOpenEvidence.mock.lastCall[0].sections[0].rows).toHaveLength(1);
  });

  test('with an organization: save and share appear, and opening a saved blueprint loads its role and edits', async () => {
    mockOrg = { id: 'org-1', name: 'Example' };
    mockSaved.list = [{
      id: 'bp-1', name: 'Two seniors', createdBy: 'u-other', createdAt: new Date('2026-10-10T00:00:00Z'), updatedAt: new Date('2026-10-10T00:00:00Z'),
      params: { profile: { function: 'Engineering', level: 'Senior', jobFamily: '', locationType: '' }, hires: 2, target: null, confidence: 75, edits: { rates: { OFFER: 1 } } },
      summary: { kind: 'blueprint', version: 1, asOf: '2026-10-10', role: { function: 'Engineering', level: 'Senior', jobFamily: null, locationType: null }, hires: 2, confidence: 75, target: null, status: 'unknown', headline: 'About 46 days at P75.', cohort: { tier: 'functionLevel', description: 'similar Engineering Senior roles', hires: 8 }, timing: { p25: 42, p50: 44, p75: 46, p90: null, days: 46, date: '2026-11-25' }, likelihood: null, latestKickoff: null, daysLate: null, milestones: [], funnel: [], sources: [], outreach: null, load: [], manager: null, accuracy: null, edited: true },
      reqId: null, linkedAt: null,
    }];
    renderAt('');
    const list = await screen.findByRole('region', { name: 'Saved blueprints' });
    fireEvent.click(await within(list).findByText('Two seniors'));
    expect(screen.getByTestId('url').textContent).toBe('?fn=Engineering&level=Senior&hires=2&saved=bp-1');
    const opened = await screen.findByRole('region', { name: 'Open blueprint' });
    expect(opened.textContent).toMatch(/Then it said: About 46 days at P75\./);
    expect(opened.textContent).toMatch(/with the edits saved in it/);
    // Someone else's blueprint: it cannot be linked from here.
    expect(within(opened).getByText(/Only the person who saved it, or an admin, can link it/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'How many' })).getAllByText('your edit').length).toBeGreaterThan(0);
  });

  test('a hiring manager with no name on their user row is listed by email, and the page still renders', () => {
    renderAt('?fn=Engineering&level=Senior');
    fireEvent.click(screen.getByRole('button', { name: /^More/ }));
    expect(screen.getByRole('region', { name: 'Answer' })).toBeTruthy();
    expect(screen.getByLabelText('Hiring manager')).toBeTruthy();
  });

  test('the verdict leads with the odds of a start date, and each figure opens its rows', () => {
    renderAt('?fn=Engineering&level=Senior&hires=2&target=2026-12-01');
    const answer = screen.getByRole('region', { name: 'Answer' });
    fireEvent.click(within(answer).getByRole('button', { name: /Odds of Dec 1\s*100%/ }));
    expect(mockOpenEvidence).toHaveBeenLastCalledWith(expect.objectContaining({ title: expect.stringMatching(/^Filled within/) }));
    fireEvent.click(within(answer).getByRole('button', { name: /recruiter screens/ }));
    expect(mockOpenEvidence).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Recruiter screens: 50% go on' }));
  });

  test('what-if edits belong to the role they were made on', () => {
    renderAt('?fn=Engineering&level=Senior', '?fn=Engineering');
    fireEvent.click(screen.getByRole('button', { name: 'What if' }));
    const offerInput = within(screen.getByRole('region', { name: 'How many' })).getAllByRole('textbox', { name: /share that goes on/ }).pop()!;
    fireEvent.change(offerInput, { target: { value: '100' } });
    fireEvent.blur(offerInput);
    expect(screen.getByText('With your what-if edits')).toBeTruthy();
    // Changing the role starts the plan on its own data.
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(screen.getByTestId('url').textContent).toBe('?fn=Engineering');
    expect(screen.queryByText('With your what-if edits')).toBeNull();
  });

  test('the start date never shows as an empty date field: the button opens the picker, a chosen date reads in words', () => {
    const showPicker = jest.fn();
    Object.defineProperty(HTMLInputElement.prototype, 'showPicker', { configurable: true, value: showPicker });
    renderAt('?fn=Engineering&level=Senior');
    fireEvent.click(screen.getByRole('button', { name: 'Add a start date' }));
    expect(showPicker).toHaveBeenCalledTimes(1);
    // No visible date field with an empty value (Safari greys today's date into one).
    const visibleEmpty = Array.from(document.querySelectorAll('input[type="date"]')).filter(el => !(el as HTMLInputElement).value && el.getAttribute('aria-hidden') !== 'true');
    expect(visibleEmpty).toHaveLength(0);
    fireEvent.change(screen.getByTestId('start-date-picker'), { target: { value: '2027-01-05' } });
    expect(screen.getByTestId('url').textContent).toBe('?fn=Engineering&level=Senior&target=2027-01-05');
    expect(screen.getByRole('button', { name: /Start by Jan 5, 2027/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the start date' }));
    expect(screen.getByTestId('url').textContent).toBe('?fn=Engineering&level=Senior');
    delete (HTMLInputElement.prototype as unknown as { showPicker?: unknown }).showPicker;
  });

  test('without a start date, the odds slot invites one and opens the same picker', () => {
    const showPicker = jest.fn();
    Object.defineProperty(HTMLInputElement.prototype, 'showPicker', { configurable: true, value: showPicker });
    renderAt('?fn=Engineering&level=Senior');
    fireEvent.click(within(screen.getByRole('region', { name: 'Answer' })).getByRole('button', { name: /Add it to see the odds/ }));
    expect(showPicker).toHaveBeenCalledTimes(1);
    delete (HTMLInputElement.prototype as unknown as { showPicker?: unknown }).showPicker;
  });

  test('a job family that did not change the match says so instead of sitting there', () => {
    renderAt('?fn=Engineering&level=Senior&family=Exempt');
    expect(screen.getByRole('region', { name: 'Answer' }).textContent).toMatch(/Too few Exempt hires to narrow by job family, so it isn't used\./);
    expect(screen.getByRole('button', { name: /^More$/ })).toBeTruthy();
  });

  test('typing a title lists past titles; picking one fills the role from what those reqs recorded', () => {
    renderAt('');
    const box = screen.getByRole('combobox', { name: 'Job title' });
    fireEvent.change(box, { target: { value: 'senior engin' } });
    const list = screen.getByRole('listbox', { name: 'Past titles like this' });
    fireEvent.mouseDown(within(list).getAllByRole('option')[0]);
    expect(screen.getByTestId('url').textContent).toBe('?fn=Engineering&level=Senior&title=Senior+Engineer+A');
    expect(screen.getByText(/Read from 1 past "Senior Engineer A" role: function 1 of 1, level 1 of 1 agree\./)).toBeTruthy();
  });

  test('Enter on your own wording reads the closest past roles', () => {
    renderAt('');
    const box = screen.getByRole('combobox', { name: 'Job title' });
    fireEvent.change(box, { target: { value: 'Senior Engineer' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByTestId('url').textContent).toBe('?fn=Engineering&level=Senior&title=Senior+Engineer');
  });
});
