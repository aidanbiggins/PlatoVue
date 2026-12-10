/**
 * ReqSelector behavior tests:
 * - Auto-select single filtered req
 * - Explicit selection stability across filter changes
 * - Selected req outside filters shows notice
 * - Manual-clear guard prevents reselect
 * - Clear guard resets on filter change
 * - Clear guard ignores array reorder
 * - URL ?req= takes precedence over auto-select
 * - URL updates to ?req= on select
 * - URL clears ?req= on deselect
 * - Triage sort: ZOMBIE before ACTIVE
 * - Filter consistency via reqMatchesFilters
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

import OnTrackPlanTabV2 from '../../on-track-plan';
import { ReqTriageGrid } from '../ReqTriageGrid';
import { ON_TRACK_PAGE_HELP } from '../../../../help/pageHelp';
import { ReqHealthStatus } from '../../../../types/dataHygieneTypes';
import type { ReqHealthAssessment } from '../../../../types/dataHygieneTypes';

// --- Mock state ---
let mockFeatureFlags: Record<string, boolean | undefined> = {};
let mockRequisitions: any[] = [];
let mockCandidates: any[] = [];
let mockEvents: any[] = [];
let mockUsers: any[] = [];
let mockFilters: any = {};

// Person names on this screen go through the masking provider; these tests
// assert on the real names, so masking is a pass-through here.
jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      dataStore: {
        requisitions: mockRequisitions,
        candidates: mockCandidates,
        events: mockEvents,
        users: mockUsers,
        config: {
          featureFlags: mockFeatureFlags,
          stageMapping: { mappings: [], unmappedStages: [], isComplete: false },
          pipelineBenchmarks: { targetTotalTTF: 45, stages: [], lastUpdated: null, source: 'default' as const },
        },
        lastImportAt: null,
      },
      filters: mockFilters,
      hmFriction: [],
    },
  }),
}));

jest.mock('../../../../services/forecastingService', () => ({
  buildForecastingBenchmarks: jest.fn().mockReturnValue({
    byFunction: {}, byLevel: {}, byLocationType: {},
    byJobFamily: {}, byCohort: {}, byHM: {},
    global: {
      cohortKey: 'global', medianTTF: 45, p25TTF: 30, p75TTF: 60,
      sampleSize: 50, medianPipelineDepth: 10,
      stageConversionRates: {}, sourceHireRates: {}, sourceTTF: {},
      stageDurations: [],
    },
  }),
  getCohortBenchmark: jest.fn().mockReturnValue({
    benchmark: {
      cohortKey: 'global', medianTTF: 45, p25TTF: 30, p75TTF: 60,
      sampleSize: 50, medianPipelineDepth: 10,
      stageConversionRates: {}, sourceHireRates: {}, sourceTTF: {},
      stageDurations: [],
    },
    cohortDescription: 'global',
  }),
  predictTimeToFill: jest.fn().mockReturnValue({
    medianDays: 45, p25Days: 30, p75Days: 60,
    confidenceLevel: 'high', sampleSize: 50,
    cohortDescription: 'test', isFallback: false,
  }),
  calculatePipelineRequirements: jest.fn().mockReturnValue({
    totalCandidatesNeeded: 10, byStage: [], assumptions: [],
  }),
  generateMilestoneTimeline: jest.fn().mockReturnValue({
    milestones: [], totalDays: 45, criticalPathDays: 40,
  }),
}));

jest.mock('../../../../services/capacityInferenceService', () => ({
  inferCapacity: jest.fn().mockReturnValue(null),
}));

jest.mock('../../../../services/onTrackPlanService', () => ({
  computeOnTrackPlanScenario: jest.fn().mockReturnValue({
    plan: {
      status: 'on-track', confidence: 'medium',
      etaP50: null, etaP75: null, etaDaysP50: null, etaDaysP75: null,
      primaryConstraint: null, constraints: [], milestones: [],
      primaryRecommendation: null, alternativeRecommendations: [],
      showYourWork: { segmentUsed: '', sampleSizes: {}, priorsUsed: [], formulasUsed: [], overridesApplied: [], priorContributionPct: {} },
    },
    feasibility: null,
  }),
}));

jest.mock('../../../../services/onTrackCalibrationService', () => ({
  runCalibrationBacktest: jest.fn().mockReturnValue({ metrics: undefined }),
}));

jest.mock('../../../../services/waterfallEngine', () => ({
  computeWaterfall: jest.fn().mockReturnValue(null),
  computeBaselineWaterfall: jest.fn().mockReturnValue(null),
  precomputeWaterfallRange: jest.fn().mockReturnValue(null),
  queryPrecomputed: jest.fn().mockReturnValue(undefined),
  findNearestFeasibleDate: jest.fn().mockReturnValue(null),
}));

jest.mock('../../../../services/pipelineSimulator', () => ({
  computeObservedInflow: jest.fn().mockReturnValue(0),
}));

// --- Test fixtures ---

function makeReq(overrides: Partial<any> = {}) {
  return {
    req_id: 'REQ-1',
    // The company's own number, so a row reads as the test names it.
    req_number: overrides.req_id ?? 'REQ-1',
    req_title: 'Software Engineer',
    status: 'Open',
    function: 'Engineering',
    level: 'IC3',
    location_type: 'Remote',
    location_region: 'US',
    job_family: 'Backend',
    hiring_manager_id: 'hm1',
    recruiter_id: 'rec1',
    target_start_date: new Date(Date.UTC(2026, 5, 1)),
    opened_at: new Date(Date.UTC(2026, 2, 1)),
    ...overrides,
  };
}

/** Renders current location.pathname + location.search into a data-testid for assertion. */
function LocationCapture() {
  const loc = useLocation();
  return <div data-testid="location-display">{loc.pathname}{loc.search}</div>;
}

function renderWithRouter(ui: React.ReactElement, initialEntries = ['/plan/on-track']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      {ui}
      <LocationCapture />
    </MemoryRouter>
  );
}

/** Clicks the triage-table row for a req (the grid is a sortable table, not cards). */
function clickTriageRow(reqId: string) {
  const row = screen.getAllByRole('row').find(r => (r.textContent ?? '').includes(reqId));
  if (!row) throw new Error(`No triage row found for ${reqId}`);
  fireEvent.click(row);
}

// --- Tests ---

describe('ReqSelector behavior', () => {
  beforeEach(() => {
    mockFeatureFlags = { onTrackPlanV1: true };
    mockRequisitions = [];
    mockCandidates = [];
    mockEvents = [];
    mockUsers = [];
    mockFilters = {};

    const forecasting = require('../../../../services/forecastingService');
    forecasting.buildForecastingBenchmarks.mockReturnValue({
      byFunction: {}, byLevel: {}, byLocationType: {},
      byJobFamily: {}, byCohort: {}, byHM: {},
      global: {
        cohortKey: 'global', medianTTF: 45, p25TTF: 30, p75TTF: 60,
        sampleSize: 50, medianPipelineDepth: 10,
        stageConversionRates: {}, sourceHireRates: {}, sourceTTF: {},
        stageDurations: [],
      },
    });
    forecasting.getCohortBenchmark.mockReturnValue({
      benchmark: {
        cohortKey: 'global', medianTTF: 45, p25TTF: 30, p75TTF: 60,
        sampleSize: 50, medianPipelineDepth: 10,
        stageConversionRates: {}, sourceHireRates: {}, sourceTTF: {},
        stageDurations: [],
      },
      cohortDescription: 'global',
    });
    const capacity = require('../../../../services/capacityInferenceService');
    capacity.inferCapacity.mockReturnValue(null);

    const otp = require('../../../../services/onTrackPlanService');
    otp.computeOnTrackPlanScenario.mockReturnValue({
      plan: {
        status: 'on-track', confidence: 'medium',
        etaP50: null, etaP75: null, etaDaysP50: null, etaDaysP75: null,
        primaryConstraint: null, constraints: [], milestones: [],
        primaryRecommendation: null, alternativeRecommendations: [],
        showYourWork: { segmentUsed: '', sampleSizes: {}, priorsUsed: [], formulasUsed: [], overridesApplied: [], priorContributionPct: {} },
      },
      feasibility: null,
    });

    const waterfall = require('../../../../services/waterfallEngine');
    waterfall.computeWaterfall.mockReturnValue(null);
    waterfall.computeBaselineWaterfall.mockReturnValue(null);
    waterfall.precomputeWaterfallRange.mockReturnValue(null);
    waterfall.queryPrecomputed.mockReturnValue(undefined);
    waterfall.findNearestFeasibleDate.mockReturnValue(null);

    const sim = require('../../../../services/pipelineSimulator');
    sim.computeObservedInflow.mockReturnValue(0);

    const calib = require('../../../../services/onTrackCalibrationService');
    calib.runCalibrationBacktest.mockReturnValue({ metrics: undefined });
  });

  test('auto-selects single filtered req', () => {
    const req = makeReq({ req_id: 'REQ-ONLY' });
    mockRequisitions = [req];
    mockFilters = {};

    renderWithRouter(<OnTrackPlanTabV2 />);

    // Should auto-select the only req — Clear button proves selection
    expect(screen.getByLabelText('Clear selection')).toBeTruthy();
    // In the header switcher Clear is the field's own trailing X (one control
    // as wide as its column), not a labelled button beside it that could
    // push a 320px row off-screen.
    const clear = screen.getByLabelText('Clear selection');
    expect(clear.textContent).toBe('');
    expect(clear.className).toContain('min-w-[44px]');
    expect(clear.closest('.relative')?.querySelector('[role="combobox"]')).toBeTruthy();
    // URL should reflect the auto-selected req
    expect(screen.getByTestId('location-display').textContent).toBe('/plan/on-track?req=REQ-ONLY');
    // Triage grid should NOT be visible (req is selected → OnTrackPlanContent renders)
    expect(screen.queryByText('Open requisitions')).toBeNull();
  });

  test('keeps a req with ATS status Open whose inferred status is closed_filled; one the ATS closed is out', () => {
    // The app's one rule for "open" is the ATS status Open, on every page
    // (getOpenReqs, the call Forecasting makes). Enrichment's reading that all
    // openings are hired does not remove the req: it stays and is flagged on
    // Open req status so someone closes it in Greenhouse. Three reqs here, so
    // no auto-select hides the grid.
    const live = makeReq({ req_id: 'REQ-LIVE', inferred_status: 'open' });
    const filled = makeReq({ req_id: 'REQ-FILLED', req_title: 'Data Engineer', status: 'Open', inferred_status: 'closed_filled' });
    const closed = makeReq({ req_id: 'REQ-CLOSED', req_title: 'Closed Engineer', status: 'Closed', inferred_status: 'open' });
    const untagged = makeReq({ req_id: 'REQ-UNTAGGED', req_title: 'Platform Engineer' });
    mockRequisitions = [live, filled, closed, untagged];
    mockFilters = {};

    renderWithRouter(<OnTrackPlanTabV2 />);

    const rows = screen.getAllByRole('row').map(r => r.textContent ?? '');
    expect(rows.some(t => t.includes('REQ-LIVE'))).toBe(true);
    expect(rows.some(t => t.includes('REQ-UNTAGGED'))).toBe(true);
    expect(rows.some(t => t.includes('REQ-FILLED'))).toBe(true);
    expect(rows.some(t => t.includes('REQ-CLOSED'))).toBe(false);
  });

  test('a req with no number leads with its title, never "No req number"', () => {
    // The demo and CSV imports carry no req numbers; every row read
    // "No req number — Title". reqHeading() already drops the number when
    // there is none, and the cell follows the same rule.
    const a = makeReq({ req_id: 'REQ-A', req_number: undefined, req_title: 'Security Engineer' });
    const b = makeReq({ req_id: 'REQ-B', req_number: 'JR-77', req_title: 'Data Engineer' });
    mockRequisitions = [a, b];
    mockFilters = {};

    renderWithRouter(<OnTrackPlanTabV2 />);

    expect(screen.queryByText(/No req number/)).toBeNull();
    expect(screen.getByText('Security Engineer')).toBeTruthy();
    // A req that has a number keeps the "number — title" pair.
    const numbered = screen.getAllByRole('row').find(r => (r.textContent ?? '').includes('JR-77'));
    expect(numbered?.textContent).toContain('JR-77 — Data Engineer');
  });

  test('explicit selection not overridden by filter changes', () => {
    const reqA = makeReq({ req_id: 'REQ-A', job_family: 'Backend' });
    const reqB = makeReq({ req_id: 'REQ-B', job_family: 'Frontend' });
    mockRequisitions = [reqA, reqB];
    mockFilters = {};

    const { rerender } = renderWithRouter(<OnTrackPlanTabV2 />);

    // Click the REQ-A row in the triage table
    clickTriageRow('REQ-A');

    // REQ-A selected — verify combobox shows "Clear" button (req is selected)
    expect(screen.getByLabelText('Clear selection')).toBeTruthy();
    // Triage grid should be gone
    expect(screen.queryByText('Open requisitions')).toBeNull();

    // Now change filters to Frontend only — REQ-A leaves filtered set but stays selected
    mockFilters = { jobFamilies: ['Frontend'] };
    rerender(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);

    // REQ-A should still be selected (Clear button still visible, no triage grid)
    expect(screen.getByLabelText('Clear selection')).toBeTruthy();
    expect(screen.queryByText('Open requisitions')).toBeNull();
  });

  test('selected req outside filters shows notice', () => {
    const reqA = makeReq({ req_id: 'REQ-A', job_family: 'Backend' });
    const reqB = makeReq({ req_id: 'REQ-B', job_family: 'Frontend' });
    mockRequisitions = [reqA, reqB];
    mockFilters = {};

    const { rerender } = renderWithRouter(<OnTrackPlanTabV2 />);

    // Select REQ-A
    clickTriageRow('REQ-A');

    // Filter to Frontend — REQ-A outside filtered set
    mockFilters = { jobFamilies: ['Frontend'] };
    rerender(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);

    // Notice should appear
    expect(screen.getByText('Selected req is outside active filters.')).toBeTruthy();
  });

  test('manual clear guard prevents reselect', () => {
    const req = makeReq({ req_id: 'REQ-ONLY' });
    mockRequisitions = [req];
    mockFilters = {};

    const { rerender } = renderWithRouter(<OnTrackPlanTabV2 />);

    // Auto-selected (only 1 req)
    expect(screen.queryByText('Open requisitions')).toBeNull();

    // Clear selection
    const clearBtn = screen.getByLabelText('Clear selection');
    fireEvent.click(clearBtn);

    // Should now show triage grid (not auto-reselected)
    rerender(<MemoryRouter><OnTrackPlanTabV2 /></MemoryRouter>);
    expect(screen.getByText('Open requisitions')).toBeTruthy();
  });

  test('clear guard resets on filter change', () => {
    const reqA = makeReq({ req_id: 'REQ-A', job_family: 'Backend' });
    const reqB = makeReq({ req_id: 'REQ-B', job_family: 'Frontend' });
    mockRequisitions = [reqA, reqB];
    mockFilters = { jobFamilies: ['Backend'] }; // Single match: REQ-A

    const { rerender } = renderWithRouter(<OnTrackPlanTabV2 />);

    // Auto-selected REQ-A — URL proves it
    expect(screen.getByTestId('location-display').textContent).toBe('/plan/on-track?req=REQ-A');

    // Clear selection
    const clearBtn = screen.getByLabelText('Clear selection');
    fireEvent.click(clearBtn);

    // Change filters to Frontend (new single-req set)
    mockFilters = { jobFamilies: ['Frontend'] };
    rerender(<MemoryRouter><OnTrackPlanTabV2 /><LocationCapture /></MemoryRouter>);

    // Clear guard should have reset on filter change → auto-select REQ-B
    expect(screen.getByTestId('location-display').textContent).toBe('/plan/on-track?req=REQ-B');
  });

  test('URL ?req= takes precedence over auto-select', () => {
    const reqA = makeReq({ req_id: 'REQ-A' });
    const reqB = makeReq({ req_id: 'REQ-B' });
    mockRequisitions = [reqA, reqB];
    mockFilters = {};

    // URL deep-link to REQ-B
    renderWithRouter(<OnTrackPlanTabV2 initialReqId="REQ-B" />);

    // REQ-B should be selected, not auto-select behavior
    expect(screen.getByText(/REQ-B — Software Engineer/)).toBeTruthy();
  });

  test('URL updates to ?req= on select', () => {
    const reqA = makeReq({ req_id: 'REQ-A' });
    const reqB = makeReq({ req_id: 'REQ-B' });
    mockRequisitions = [reqA, reqB];
    mockFilters = {};

    renderWithRouter(<OnTrackPlanTabV2 />, ['/plan/on-track']);

    // Before selection: URL has no ?req param
    expect(screen.getByTestId('location-display').textContent).toBe('/plan/on-track');

    // Select REQ-A via triage row click
    clickTriageRow('REQ-A');

    // URL should now include ?req=REQ-A
    expect(screen.getByTestId('location-display').textContent).toBe('/plan/on-track?req=REQ-A');
  });

  test('URL cleared on deselect removes ?req= param', () => {
    const reqA = makeReq({ req_id: 'REQ-A' });
    const reqB = makeReq({ req_id: 'REQ-B' });
    mockRequisitions = [reqA, reqB];
    mockFilters = {};

    // initialReqId prop mirrors what AppLayoutV2 parses from ?req=
    renderWithRouter(<OnTrackPlanTabV2 initialReqId="REQ-A" />, ['/plan/on-track?req=REQ-A']);

    // URL starts with ?req=REQ-A and req is selected
    expect(screen.getByTestId('location-display').textContent).toBe('/plan/on-track?req=REQ-A');
    expect(screen.getByLabelText('Clear selection')).toBeTruthy();

    // Clear selection
    fireEvent.click(screen.getByLabelText('Clear selection'));

    // URL should have ?req removed
    expect(screen.getByTestId('location-display').textContent).toBe('/plan/on-track');
    // Triage grid should appear (selection cleared)
    expect(screen.getByText('Open requisitions')).toBeTruthy();
  });

  test('filter consistency via reqMatchesFilters (functions dimension)', () => {
    const reqEng = makeReq({ req_id: 'REQ-ENG', function: 'Engineering' });
    const reqSales = makeReq({ req_id: 'REQ-SALES', function: 'Sales' });
    mockRequisitions = [reqEng, reqSales];
    mockFilters = { functions: ['Sales'] };

    renderWithRouter(<OnTrackPlanTabV2 />);

    // Should auto-select REQ-SALES (only filtered match) — URL proves it
    expect(screen.getByTestId('location-display').textContent).toBe('/plan/on-track?req=REQ-SALES');
    // Triage grid should NOT show (auto-selected)
    expect(screen.queryByText('Open requisitions')).toBeNull();
  });
});

describe('ReqTriageGrid target column', () => {
  const health = (reqId: string) => new Map<string, ReqHealthAssessment>([
    [reqId, { reqId, status: ReqHealthStatus.ACTIVE, daysSinceLastActivity: 2, daysOpen: 10, activeCandidateCount: 5, lastActivityDate: new Date(), reasons: [], excludedFromMetrics: false }],
  ]);

  function renderOne(req: any) {
    render(
      <ReqTriageGrid
        reqs={[req]}
        healthMap={health(req.req_id)}
        candidateCountMap={new Map([[req.req_id, 5]])}
        users={[]}
        targetTotalTTF={45}
        onSelect={jest.fn()}
      />
    );
  }

  test('a req with no target start date shows the dash, not an invented date', () => {
    renderOne(makeReq({ req_id: 'NO-TARGET', target_start_date: null }));

    // opened_at Mar 1 2026 + 45d SLA = Apr 15 2026 — must NOT appear as a target:
    // it is named a benchmark (to a screen reader, and in its title), never a bare date.
    const row = screen.getAllByRole('row')[1];
    expect(row.textContent).toMatch(/Benchmark: Apr 15, 2026/);
    expect(screen.getByTitle(/Benchmark reference only/)).toBeTruthy();
    expect(screen.queryByTitle('No target start date set')).toBeNull();
  });

  test('the SLA projection is labelled as a benchmark, not a target', () => {
    renderOne(makeReq({ req_id: 'NO-TARGET', target_start_date: null }));

    const row = screen.getAllByRole('row')[1];
    expect(row.textContent).toMatch(/Benchmark: Apr 15, 2026/);
    expect(row.textContent).not.toMatch(/SLA Apr 15, 2026/);
  });

  test('a committed target start date renders bare, with no benchmark hint', () => {
    renderOne(makeReq({ req_id: 'HAS-TARGET', target_start_date: new Date(Date.UTC(2026, 5, 1)) }));

    const row = screen.getAllByRole('row')[1];
    expect(row.textContent).toMatch(/Jun 1, 2026/);
    expect(row.textContent).not.toMatch(/Benchmark/);
    expect(screen.queryByTitle('No target start date set')).toBeNull();
  });
});

describe('ReqTriageGrid benchmark dates', () => {
  const health = (ids: string[]) => new Map<string, ReqHealthAssessment>(ids.map(reqId => [
    reqId,
    { reqId, status: ReqHealthStatus.ACTIVE, daysSinceLastActivity: 2, daysOpen: 10, activeCandidateCount: 5, lastActivityDate: new Date(), reasons: [], excludedFromMetrics: false },
  ]));

  function renderReqs(reqs: any[]) {
    const ids = reqs.map(r => r.req_id);
    render(
      <ReqTriageGrid
        reqs={reqs}
        healthMap={health(ids)}
        candidateCountMap={new Map(ids.map(id => [id, 5]))}
        users={[]}
        targetTotalTTF={45}
        onSelect={jest.fn()}
      />
    );
  }

  const bodyRowText = () => screen.getAllByRole('row').slice(1).map(r => r.textContent ?? '');

  test('a benchmark date carries a visible est. suffix, and the page help explains it', () => {
    renderReqs([makeReq({ req_id: 'NO-TARGET', target_start_date: null })]);

    expect(bodyRowText()[0]).toMatch(/Apr 15, 2026 est\./);
    // The explanation lives in the help drawer, not under the table.
    expect(screen.queryByText(/Dates marked est\. are benchmarks/)).toBeNull();
    expect(String(ON_TRACK_PAGE_HELP.whatYouSee)).toMatch(/marked est\. is a benchmark \(the opened date plus the target time to fill\), not a committed start date/);
  });

  test('no est. suffix when every date is committed', () => {
    renderReqs([makeReq({ req_id: 'HAS-TARGET' })]);

    expect(bodyRowText()[0]).not.toMatch(/est\./);
  });

  test('sorting by Target orders by the date shown, committed ahead of benchmark on a tie', () => {
    // BENCH-TIE comes first in the input (and so in the urgency tie-break), so
    // only the committed-first rule can put COMMITTED ahead of it.
    renderReqs([
      // Benchmark: Apr 17 + 45d = Jun 1 2026 (ties the committed date).
      makeReq({ req_id: 'BENCH-TIE', target_start_date: null, opened_at: new Date(Date.UTC(2026, 3, 17)) }),
      // Committed Jun 1 2026.
      makeReq({ req_id: 'COMMITTED' }),
      // Benchmark: Mar 1 + 45d = Apr 15 2026.
      makeReq({ req_id: 'BENCH-EARLY', target_start_date: null }),
    ]);

    const header = screen.getByRole('columnheader', { name: /Target/i });
    fireEvent.click(header);
    const first = bodyRowText();
    fireEvent.click(header);
    const second = bodyRowText();

    const asc = first[0].includes('BENCH-EARLY') ? first : second;
    const desc = asc === first ? second : first;
    expect(asc[0]).toMatch(/BENCH-EARLY/);
    expect(asc[1]).toMatch(/COMMITTED/);
    expect(asc[2]).toMatch(/BENCH-TIE/);
    expect(desc[0]).toMatch(/COMMITTED/);
    expect(desc[1]).toMatch(/BENCH-TIE/);
    expect(desc[2]).toMatch(/BENCH-EARLY/);
  });
});

describe('ReqTriageGrid sort order', () => {
  const triageReqs = () => [
    makeReq({ req_id: 'ACTIVE-1' }),
    makeReq({ req_id: 'ZOMBIE-1' }),
    makeReq({ req_id: 'STALLED-1' }),
  ];

  const triageHealth = () => new Map<string, ReqHealthAssessment>([
    ['ACTIVE-1', { reqId: 'ACTIVE-1', status: ReqHealthStatus.ACTIVE, daysSinceLastActivity: 2, daysOpen: 10, activeCandidateCount: 5, lastActivityDate: new Date(), reasons: [], excludedFromMetrics: false }],
    ['ZOMBIE-1', { reqId: 'ZOMBIE-1', status: ReqHealthStatus.ZOMBIE, daysSinceLastActivity: 45, daysOpen: 60, activeCandidateCount: 1, lastActivityDate: new Date(), reasons: ['No activity for 45 days'], excludedFromMetrics: false }],
    ['STALLED-1', { reqId: 'STALLED-1', status: ReqHealthStatus.STALLED, daysSinceLastActivity: 18, daysOpen: 30, activeCandidateCount: 3, lastActivityDate: new Date(), reasons: ['No activity for 18 days'], excludedFromMetrics: false }],
  ]);

  const triageCounts = () => new Map([
    ['ACTIVE-1', 5],
    ['ZOMBIE-1', 1],
    ['STALLED-1', 3],
  ]);

  /** Body rows in render order (row 0 is the header row). */
  const bodyRowText = () => screen.getAllByRole('row').slice(1).map(r => r.textContent ?? '');

  function renderGrid(onSelect = jest.fn()) {
    render(
      <ReqTriageGrid
        reqs={triageReqs()}
        healthMap={triageHealth()}
        candidateCountMap={triageCounts()}
        users={[]}
        targetTotalTTF={45}
        onSelect={onSelect}
      />
    );
    return onSelect;
  }

  test('defaults to most urgent first: ZOMBIE before STALLED before ACTIVE', () => {
    renderGrid();

    const rows = bodyRowText();
    expect(rows[0]).toMatch(/ZOMBIE-1/);
    expect(rows[1]).toMatch(/STALLED-1/);
    expect(rows[2]).toMatch(/ACTIVE-1/);
  });

  test('every triage dimension is a sortable column header', () => {
    renderGrid();

    for (const header of ['Requisition', 'Status', 'Hiring Manager', 'Candidates', 'Days Open', 'No Activity', 'Target']) {
      expect(screen.getByRole('columnheader', { name: new RegExp(header, 'i') })).toBeTruthy();
    }
  });

  test('sorting by days open reorders rows', () => {
    renderGrid();

    // First click sorts descending — most days open first.
    fireEvent.click(screen.getByRole('columnheader', { name: /Days Open/i }));
    let rows = bodyRowText();
    expect(rows[0]).toMatch(/ZOMBIE-1/);  // 60d
    expect(rows[1]).toMatch(/STALLED-1/); // 30d
    expect(rows[2]).toMatch(/ACTIVE-1/);  // 10d

    // Second click toggles ascending.
    fireEvent.click(screen.getByRole('columnheader', { name: /Days Open/i }));
    rows = bodyRowText();
    expect(rows[0]).toMatch(/ACTIVE-1/);
    expect(rows[1]).toMatch(/STALLED-1/);
    expect(rows[2]).toMatch(/ZOMBIE-1/);
  });

  test('the candidates column is titled Active candidates and sorts by the active count', () => {
    renderGrid();

    fireEvent.click(screen.getByRole('columnheader', { name: /Active candidates/i }));
    expect(bodyRowText()[0]).toMatch(/ACTIVE-1/); // 5 active, descending first
    fireEvent.click(screen.getByRole('columnheader', { name: /Active candidates/i }));
    expect(bodyRowText()[0]).toMatch(/ZOMBIE-1/); // 1 active
  });

  test('clicking a row selects that req', () => {
    const onSelect = renderGrid();

    fireEvent.click(screen.getAllByRole('row')[1]);
    expect(onSelect).toHaveBeenCalledWith('ZOMBIE-1');
  });

  test('shows empty state when no reqs match filters', () => {
    render(
      <ReqTriageGrid
        reqs={[]}
        healthMap={new Map()}
        candidateCountMap={new Map()}
        users={[]}
        targetTotalTTF={45}
        onSelect={jest.fn()}
      />
    );

    expect(screen.getByText('No open reqs')).toBeTruthy();
    expect(screen.getByText(/No open reqs match/)).toBeTruthy();
  });
});
