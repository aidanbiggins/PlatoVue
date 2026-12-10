/**
 * Hiring blueprint's "Model a team of these in Scenarios" opens Spin up a
 * team with the blueprint's function and level already picked: the values
 * are on Scenarios' lists (functions, not job families), the fields show
 * them, and the scenario runs on them, planning time to fill from the same
 * past hires the blueprint did.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { HiringBlueprintPage } from '../HiringBlueprintPage';
import { ScenarioLibraryTabV2 } from '../../scenarios/ScenarioLibraryTabV2';
import type { HireRecord } from '../../../../services/blueprint/hireIndex';
import type { CohortBenchmark, ForecastingBenchmarks } from '../../../../types/forecastingTypes';
import type { ScenarioContext } from '../../../../types/scenarioTypes';

jest.mock('../../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (v: string) => v }) }));
jest.mock('../../SubViewHeader', () => ({ SubViewHeader: ({ title, actions }: { title: string; actions?: React.ReactNode }) => <header><h1>{title}</h1>{actions}</header> }));

const DAY = 86_400_000;
const KICKOFF = new Date('2026-10-01T00:00:00Z');
const hire = (i: number): HireRecord => ({
  candidateId: `h${i}`, reqId: `r${i % 2}`, function: 'Engineering', level: 'Senior', jobFamily: 'Backend', locationType: null,
  hiringManagerId: 'hm-1', source: 'Sourced', fillDays: 40 + i,
  stepDays: { SCREEN: 20 + i, HM_SCREEN: 25 + i, ONSITE: 30 + i, OFFER: 38 + i },
  startMs: KICKOFF.getTime() - 300 * DAY, hiredAtMs: KICKOFF.getTime() - (200 - i) * DAY,
});
const cohort = (key: string, median: number, hires: number): CohortBenchmark => ({
  cohortKey: key, medianTTF: median, p25TTF: median - 2, p75TTF: median + 2, sampleSize: hires, ttfSampleSize: hires, medianPipelineDepth: 10,
  stageConversionRates: { SCREEN: 0.5, HM_SCREEN: 0.5, ONSITE: 0.5, OFFER: 0.8 },
  stageConversionSampleSizes: { SCREEN: 40, HM_SCREEN: 20, ONSITE: 10, OFFER: 10 },
  stageConversionSampleIds: { SCREEN: ['h1'], HM_SCREEN: ['h1'], ONSITE: ['h1'], OFFER: ['h1'] },
  appliedToScreen: { passRate: 0.25, sampleSize: 160, sampleIds: ['h1'] },
  sourceHireRates: { Sourced: 0.1 }, sourceSampleSizes: { Sourced: 50 }, sourceTTF: {},
  stageDurations: [],
} as CohortBenchmark);
// Function and job family carry different names, and each cohort a
// different time to fill, so the test sees which one a plan came from.
const mockBenchmarks: ForecastingBenchmarks = {
  global: cohort('global', 70, 40),
  byFunction: { Engineering: cohort('function:Engineering', 55, 20) },
  byCohort: { 'Engineering|Senior': cohort('cohort:Engineering|Senior', 44, 8) },
  byJobFamily: { Backend: cohort('family:Backend', 90, 30) },
  byLevel: {}, byLocationType: {}, byHM: {},
  hires: Array.from({ length: 8 }, (_, i) => hire(i)),
};

jest.mock('../../../../hooks/useDashboardContext', () => {
  const state = {
    hmFriction: [],
    filters: {},
    dataStore: {
      // Engineering's reqs are all closed: Blueprint still offers it (it plans
      // from past hires), so Scenarios has to as well.
      requisitions: [
        { req_id: 'r0', req_title: 'Senior Engineer A', function: 'Engineering', job_family: 'Backend', level: 'Senior', status: 'Closed', closed_at: new Date('2026-04-01'), hiring_manager_id: 'hm-1' },
        { req_id: 'r1', req_title: 'Senior Engineer B', function: 'Engineering', job_family: 'Backend', level: 'Senior', status: 'Closed', closed_at: new Date('2026-05-01'), hiring_manager_id: 'hm-1' },
        { req_id: 'r9', req_title: 'Designer', function: 'Design', job_family: 'Product Design', level: 'Staff', status: 'Open', closed_at: null, hiring_manager_id: 'hm-1' },
      ],
      candidates: Array.from({ length: 8 }, (_, i) => ({ candidate_id: `h${i}`, req_id: `r${i % 2}`, hired_at: new Date('2026-04-01') })),
      events: [],
      users: [{ user_id: 'hm-1', name: 'Hana Manager' }],
      config: { ...jest.requireActual('../../../../types/config').DEFAULT_CONFIG },
      lastImportAt: new Date('2026-10-01T12:00:00Z'),
    },
  };
  return { useDashboard: () => ({ state, hiringDataStore: null, bookedKits: undefined }) };
});
jest.mock('../../../../hooks/useForecastingBenchmarks', () => ({ useForecastingBenchmarks: () => ({ benchmarks: mockBenchmarks, status: 'ready' }) }));
jest.mock('../../../../hooks/useMetricsReadiness', () => ({ useMetricsReadiness: () => ({ computing: false }) }));
jest.mock('../../../../hooks/useOutreach', () => ({ useOutreach: () => ({ weeks: [] }) }));
jest.mock('../../../../hooks/useBlueprintBacktest', () => ({ useBlueprintBacktest: () => ({ report: null, status: 'idle' }) }));
jest.mock('../../../../hooks/useBenchmarks', () => ({ useOwnBenchmarks: () => ({ status: 'loading' }) }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null, user: null, canManageMembers: false }) }));
jest.mock('../../../../services/blueprint/savedBlueprints', () => ({
  listSavedBlueprints: jest.fn(), saveBlueprint: jest.fn(), linkBlueprintToReq: jest.fn(), deleteSavedBlueprint: jest.fn(),
}));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
// AI off: Explain for execs writes from the numbers.
jest.mock('../../../../contexts/AiContext', () => ({ AiContext: jest.requireActual('react').createContext(null), useAi: () => ({ aiConfig: null }) }));
// The scenario's own inputs beside the forecasting benchmarks: enough open
// reqs, recruiters and history to pass the global gates, a measured funnel,
// and no capacity model (so no capacity claims).
const mockScenarioContext: ScenarioContext = {
  org_id: 'org', dataset_id: 'ds',
  requisitions: Array.from({ length: 5 }, (_, i) => ({
    req_id: `o${i}`, title: `Open ${i}`, status: 'Open', recruiter_id: `rec-${i % 2}`, hiring_manager_id: 'hm-1',
    job_family: null, level: null, location_type: null, opened_at: null, closed_at: null,
  })),
  candidates: [],
  events: [{ event_id: 'e1', candidate_id: 'c1', from_stage: 'APPLIED', to_stage: 'SCREEN', timestamp: new Date('2026-09-01') }],
  recruiters: [0, 1].map(i => ({ recruiter_id: `rec-${i}`, name: `Recruiter ${i}`, capacity_hours: 30, demand_hours: 10, utilization: 0.33, open_req_count: 2 })),
  hiringManagers: [],
  capacityAnalysis: null, fitMatrix: null,
  benchmarks: { median_ttf_days: null, funnel_conversion_rates: { APPLIED: 0.5, SCREEN: 0.5, HM_SCREEN: 0.5, ONSITE: 0.5, OFFER: 0.8 }, accept_rate: 0.8, candidates_per_hire: 10 },
};
jest.mock('../../../../services/scenarioContextBuilder', () => ({ buildScenarioContext: () => mockScenarioContext }));

function renderFromBlueprint(search: string) {
  render(
    <MemoryRouter initialEntries={[`/plan/hiring-blueprint${search}`]}>
      <Routes>
        <Route path="/plan/hiring-blueprint" element={<HiringBlueprintPage />} />
        <Route path="/plan/scenarios" element={<ScenarioLibraryTabV2 />} />
      </Routes>
    </MemoryRouter>
  );
}

describe("Hiring blueprint's Model a team of these, in Scenarios", () => {
  test('the function and level arrive picked, from the lists, and the team is planned from the same past hires', () => {
    renderFromBlueprint('?fn=Engineering&level=Senior&hires=2');
    const answer = screen.getByRole('region', { name: 'Answer' });
    expect(answer.textContent).toMatch(/From 8 past hires in similar Engineering Senior roles \(same function and level\)/);
    fireEvent.click(within(answer).getByText('Model a team of these in Scenarios'));

    // Spin up a team, with the blueprint's function and level showing in their fields.
    expect(screen.getByRole('heading', { name: 'Spin up a team' })).toBeTruthy();
    const fn = screen.getByRole('combobox', { name: 'Function' });
    expect(fn.textContent).toBe('Engineering');
    expect(screen.getByRole('combobox', { name: 'Level' }).textContent).toBe('Senior');
    expect(screen.queryByText(/No req in your data has/)).toBeNull();

    // The Function list is the reqs' functions, a function with no open req
    // included, each saying how many are open; never their job families.
    fireEvent.click(fn);
    const options = screen.getAllByRole('option').map(o => o.textContent);
    expect(options).toEqual(['Design1 open req', 'Engineering0 open reqs']);
    expect(options.join(' ')).not.toMatch(/Backend|Product Design/);
    // Closed without picking: what runs is the prefill as it arrived.
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(fn.textContent).toBe('Engineering');

    // It runs on them: the same cohort, and so the same time to fill, as the blueprint.
    fireEvent.click(screen.getByRole('button', { name: /Run scenario/ }));
    expect(screen.getByText('Spin up 5-person Engineering team')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /View citations/ }));
    const citations = screen.getByRole('dialog', { name: 'Citations' });
    const row = (label: string) => within(citations).getByText(label).parentElement?.textContent;
    // The blueprint's cohort and its median (44 days), not the job family's (90) or the function's (55).
    expect(row('Comparable roles used')).toBe('Comparable roles usedsimilar Engineering Senior roles');
    expect(row('Predicted median TTF (days)')).toBe('Predicted median TTF (days)44');
  });
});
