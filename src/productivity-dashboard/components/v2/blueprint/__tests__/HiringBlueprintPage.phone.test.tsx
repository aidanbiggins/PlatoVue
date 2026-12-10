/**
 * The Hiring Blueprint on a phone. The header is the question, the help and
 * one ⋯ menu: Saved blueprints (once a role is set), Copy summary, Save this
 * blueprint and Send a link, then the related pages. A copy says it worked in
 * a flash that takes no room.
 */
import React from 'react';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { HiringBlueprintPage } from '../HiringBlueprintPage';
import type { HireRecord } from '../../../../services/blueprint/hireIndex';
import type { CohortBenchmark, ForecastingBenchmarks } from '../../../../types/forecastingTypes';

jest.mock('../../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (v: string) => v }) }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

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

jest.mock('../../../../services/reportShareService', () => ({
  ...jest.requireActual('../../../../services/reportShareService'),
  createBlueprintShare: jest.fn(),
  listMyShares: jest.fn(() => Promise.resolve([])),
}));

const more = () => screen.getByRole('button', { name: 'More for this page' });
const openMenu = () => {
  fireEvent.keyDown(more(), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};
const menuItems = () => within(openMenu()).getAllByRole('menuitem').map(item => item.textContent);

describe('Hiring blueprint header on a phone', () => {
  beforeEach(() => {
    Object.assign(navigator, { clipboard: { writeText: jest.fn(() => Promise.resolve()) } });
    jest.requireMock('../../../../services/reportShareService').listMyShares.mockImplementation(() => Promise.resolve([]));
  });

  test('the header\'s buttons move into ⋯; none sit under the question', async () => {
    mockOrg = { id: 'org-1', name: 'Org' };
    renderAt('?fn=Engineering&level=Senior');
    expect(screen.queryByRole('button', { name: 'Copy summary' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send a link' })).toBeNull();
    expect(menuItems()).toEqual(['Copy summary', 'Save this blueprint', 'Send a link', 'Forecasting', 'Capacity', 'Scenarios', 'On-track plan']);
  });

  test('Copy summary copies inside the tap and says so in a flash', async () => {
    renderAt('?fn=Engineering&level=Senior');
    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'Copy summary' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('flash-status').textContent).toBe('Summary copied'));
  });

  test('Send a link opens the share dialog from ⋯', async () => {
    mockOrg = { id: 'org-1', name: 'Org' };
    renderAt('?fn=Engineering&level=Senior');
    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'Send a link' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Send a link' })).toBeTruthy());
  });

  test('Save this blueprint opens its dialog from ⋯ and hands focus back to ⋯ when it closes', async () => {
    mockOrg = { id: 'org-1', name: 'Org' };
    renderAt('?fn=Engineering&level=Senior');
    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'Save this blueprint' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save this blueprint' });
    expect(document.activeElement).toBe(within(dialog).getByLabelText('Name'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(more()));
  });

  test('Saved blueprints is a ⋯ item once a role is set', async () => {
    mockOrg = { id: 'org-1', name: 'Org' };
    mockSaved.list = [{ id: 'b1', name: 'Two engineers', createdBy: 'u-me', createdAt: '2026-09-01T00:00:00Z', params: { profile: { function: 'Engineering', level: 'Senior', jobFamily: '', locationType: '' }, hires: 2, target: null, confidence: 75 }, summary: {}, reqId: null }];
    renderAt('?fn=Engineering&level=Senior');
    await act(async () => {});
    expect(menuItems()[0]).toBe('Saved blueprints (1)');
  });

  test('with no role yet, ⋯ holds only the related pages', () => {
    mockOrg = { id: 'org-1', name: 'Org' };
    renderAt('');
    expect(menuItems()).toEqual(['Forecasting', 'Capacity', 'Scenarios', 'On-track plan']);
  });
});

describe('Hiring blueprint role on a phone', () => {
  const roleLine = () => screen.getByRole('region', { name: 'The role' });

  test('with a role set, the form is one line with Change and a state line; the answer follows', () => {
    renderAt('?fn=Engineering&level=Senior');
    expect(roleLine().textContent).toContain('Engineering · Senior · 1 hire');
    expect(within(roleLine()).getByText('Planning at the 75% date · no start date')).toBeTruthy();
    expect(within(roleLine()).getByRole('button', { name: 'Change the role and plan: Engineering · Senior · 1 hire' })).toBeTruthy();
    expect(screen.queryByLabelText('Function')).toBeNull();
    // Plan at leaves the answer for the sheet.
    const answer = screen.getByRole('region', { name: 'Answer' });
    expect(within(answer).queryByRole('group', { name: 'Plan at' })).toBeNull();
    expect(roleLine().compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('the role line names every input that shapes the plan', () => {
    renderAt('?fn=Engineering&hires=2&target=2026-12-01&office=Austin&hm=hm-1&title=Senior%20Engineer');
    expect(roleLine().textContent).toContain('Senior Engineer · Engineering · any level · in Austin · hiring manager Hana Manager · 2 hires');
    expect(within(roleLine()).getByText('Planning at the 75% date · start by Dec 1, 2026')).toBeTruthy();
  });

  test('Change opens Role and plan: Plan at first, then the role\'s fields; a choice rewrites the state line in place', async () => {
    renderAt('?fn=Engineering&level=Senior');
    fireEvent.click(within(roleLine()).getByRole('button', { name: /^Change the role and plan/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Role and plan' });
    expect(within(sheet).getByText('Plan at')).toBeTruthy();
    expect(within(sheet).getByLabelText('Function')).toBeTruthy();
    expect(within(sheet).getByText('Add a job title to see the market for it.')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: '50%' }));
    expect(screen.getByTestId('url').textContent).toContain('conf=50');
    expect(within(roleLine()).getByText('Planning at the 50% date · no start date')).toBeTruthy();
  });

  test('Add it to see the odds opens the sheet with the start date field', async () => {
    renderAt('?fn=Engineering&level=Senior');
    fireEvent.click(screen.getByRole('button', { name: /Add it to see the odds/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Role and plan' });
    // jsdom has no native picker, so the field shows instead, focused.
    await waitFor(() => expect(within(sheet).getByLabelText('Start by').getAttribute('type')).toBe('date'));
  });

  test('before a role is set the form is the page; picking a function keeps it open until Done', async () => {
    renderAt('');
    expect(screen.getByRole('region', { name: 'Start' })).toBeTruthy();
    expect(screen.getByPlaceholderText('Type a job title')).toBeTruthy();
    fireEvent.click(screen.getByRole('combobox', { name: 'Function' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Engineering' }));
    expect(screen.getByTestId('url').textContent).toBe('?fn=Engineering');
    // Still the form, mid-edit: it folds only on Done.
    expect(screen.getByRole('combobox', { name: 'Function' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(roleLine().textContent).toContain('Engineering · any level · 1 hire');
  });

  test('a popular role folds the form at once', () => {
    renderAt('');
    fireEvent.click(within(screen.getByRole('region', { name: 'Start' })).getByRole('button', { name: /Engineering\s*Senior/ }));
    expect(roleLine().textContent).toContain('Engineering · Senior · 1 hire');
  });

  describe('a popular role picked far down the page', () => {
    const scrollTo = window.scrollTo;
    let scrolls: jest.Mock;
    let offsetTop: jest.SpyInstance;
    const scrolledTo = (y: number) => Object.defineProperty(window, 'scrollY', { configurable: true, value: y });
    beforeEach(() => {
      scrolls = jest.fn();
      window.scrollTo = scrolls as unknown as typeof window.scrollTo;
      // The app bar's height, as the shell sets it on the page's scroll padding.
      document.documentElement.style.scrollPaddingTop = '72px';
      // jsdom lays nothing out: the role line sits 300px down the page.
      offsetTop = jest.spyOn(HTMLElement.prototype, 'offsetTop', 'get')
        .mockImplementation(function (this: HTMLElement) { return this.getAttribute('aria-label') === 'The role' ? 300 : 0; });
    });
    afterEach(() => {
      window.scrollTo = scrollTo;
      document.documentElement.style.scrollPaddingTop = '';
      offsetTop.mockRestore();
      scrolledTo(0);
    });
    const pickPopular = () => fireEvent.click(within(screen.getByRole('region', { name: 'Start' })).getByRole('button', { name: /Engineering\s*Senior/ }));

    test('brings the role line up under the app bar, so it and the answer are in view', () => {
      renderAt('');
      scrolledTo(475);
      pickPopular();
      expect(roleLine()).toBeTruthy();
      expect(scrolls).toHaveBeenCalledTimes(1);
      expect(scrolls).toHaveBeenCalledWith({ top: 300 - 72, behavior: 'smooth' });
    });

    test('leaves the page alone when the role line is already in view near the top', () => {
      renderAt('');
      scrolledTo(100);
      pickPopular();
      expect(roleLine()).toBeTruthy();
      expect(scrolls).not.toHaveBeenCalled();
    });

    test('a role that arrives already folded never scrolls the page', () => {
      scrolledTo(475);
      renderAt('?fn=Engineering&level=Senior');
      expect(roleLine()).toBeTruthy();
      expect(scrolls).not.toHaveBeenCalled();
    });
  });

  test('an opened saved blueprint sits under the answer, so the answer still follows the role', async () => {
    mockOrg = { id: 'org-1', name: 'Org' };
    mockSaved.list = [{
      id: 'b1', name: 'Two engineers', createdBy: 'u-me', createdAt: new Date('2026-09-01T00:00:00Z'), updatedAt: new Date('2026-09-01T00:00:00Z'),
      params: { profile: { function: 'Engineering', level: 'Senior', jobFamily: '', locationType: '' }, hires: 2, target: null, confidence: 75, edits: {} },
      summary: { headline: 'Plan on Nov 1.' }, reqId: null, linkedAt: null,
    }];
    renderAt('?fn=Engineering&level=Senior&hires=2&saved=b1');
    const opened = await screen.findByRole('region', { name: 'Open blueprint' });
    const answer = screen.getByRole('region', { name: 'Answer' });
    expect(answer.compareDocumentPosition(opened) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('the empty market card waits for a job title', () => {
    renderAt('?fn=Engineering&level=Senior');
    expect(screen.queryByText('Type a job title above to see the market for it.')).toBeNull();
  });
});
