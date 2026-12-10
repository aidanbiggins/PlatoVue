/**
 * Command Center on a phone: the question, its "?" and one ⋯ menu, then the
 * answer. The panels are stubbed; what is checked is where the page puts its
 * header action and how its folds open.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CommandCenterV2 } from '../CommandCenterV2';
import { SubViewHeaderNoticeContext } from '../SubViewHeader';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { ActionItem } from '../../../types/actionTypes';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

const mockDashboard = {
  state: {
    dataStore: {
      requisitions: [{ req_id: 'R1' }],
      candidates: [],
      events: [],
      users: [],
      config: DEFAULT_CONFIG,
      importSource: 'csv',
      dataVersion: 'v1',
      lastImportAt: null,
      coverageMetrics: null,
    },
    overview: null,
    hmFriction: [],
    filters: {
      dateRange: { startDate: new Date('2026-08-01T00:00:00Z'), endDate: new Date('2026-10-30T00:00:00Z') },
      recruiterIds: [],
      functions: [],
    },
    ccWorkerData: null,
    workerCCDone: true,
    weeklyTrendsAsOf: null,
    isLoading: false,
    confidenceSummary: null,
  },
  isAiEnabled: false,
  aiConfig: null,
  interviewStages: [],
  bookedKits: undefined,
  hiringDataStore: undefined,
  dataCapabilities: undefined,
};
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => mockDashboard }));
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1', name: 'Org' }, userRole: 'admin', canManageMembers: true }) }));

function action(id: string, priority: 'P0' | 'P1'): ActionItem {
  return {
    action_id: id,
    owner_type: 'RECRUITER',
    owner_id: 'u1',
    owner_name: 'Recruiter 1',
    req_id: 'R1',
    req_title: 'Engineer',
    action_type: 'FEEDBACK_DUE' as ActionItem['action_type'],
    title: 'Chase feedback',
    priority,
    due_in_days: -1,
    due_date: new Date('2026-10-29'),
    evidence: { kpi_key: 'hm_latency', explain_provider_key: 'hm_friction', short_reason: '1d overdue' },
    recommended_steps: [],
    created_at: new Date('2026-10-20'),
    status: 'OPEN',
  } as ActionItem;
}

const mockCommandCenter = {
  datasetId: 'ds',
  filteredRequisitions: [],
  filteredReqHealth: { stalledReqs: [], zombieReqs: [] },
  filteredCandidates: [],
  reqHealthAssessments: [],
  activeCandidateIds: [],
  openOrHoldReqIds: [],
  openReqsToday: [],
  looksFinishedReqs: [],
  openAge: { measured: 0, measuredReqIds: [], noOpenDateReqIds: [] },
  scopedHmFriction: [],
  kpiMetrics: [],
  unifiedActions: [],
  openActions: [action('a1', 'P0'), action('a2', 'P1'), action('a3', 'P1')],
  paceReport: null,
  bottlenecks: [{ id: 'zombie-reqs', severity: 'bad' }, { id: 'stalled-reqs', severity: 'warn' }],
  pipelineStages: [],
  funnelCohortLabel: '',
  departedOpenReqs: 0,
  activeOffersCount: 0,
  expectedHiresResult: { perOffer: [], expectedHires: 0 },
  openReqsCount: 0,
  teamCapacity: [],
  recruiterDetails: [],
  workloadAnalysis: null,
  scopeCandidates: (rows: unknown[]) => rows,
};
jest.mock('../../../hooks/useCommandCenterData', () => ({ useCommandCenterData: () => mockCommandCenter }));
jest.mock('../../../hooks/useHiresLedger', () => ({ useHiresLedger: () => ({ rows: [], status: 'ready', retry: () => undefined }) }));
jest.mock('../../../services/hiresLedgerService', () => ({ withHireHistory: () => null }));
jest.mock('../../../services/hiringOutcomesService', () => ({
  buildHiringOutcomes: () => ({ total: 0, hiredIds: [], basis: 'accepted', basisLabel: '', awaitingStart: null }),
  basisForCandidates: () => 'accepted',
}));
jest.mock('../../../services/startsService', () => ({ buildStarts: () => ({ recordsStartDates: true }), startDayOf: () => null }));
// Plain functions, not jest.fn (resetMocks would clear them): each call is recorded.
const mockPreMortemCalls: unknown[][] = [];
jest.mock('../../../services/preMortemService', () => ({ runPreMortemBatch: (...args: unknown[]) => { mockPreMortemCalls.push(args); return []; } }));
const mockRiskTTF = { byReq: new Map([['R1', 30]]), fallbackTTF: 40 };
jest.mock('../../../services/forecastingService', () => ({ riskTTFBenchmarks: () => mockRiskTTF }));
let mockBenchmarks: object | null = null;
jest.mock('../../../hooks/useForecastingBenchmarks', () => ({ useForecastingBenchmarks: () => ({ benchmarks: mockBenchmarks }) }));
jest.mock('../../../services/expectedHiresService', () => ({ summarizeForecastEvidence: () => ({}) }));
jest.mock('../../../services/commandCenterService', () => ({
  ...jest.requireActual('../../../services/commandCenterService'),
  buildCommandCenterFactPack: () => ({ meta: { confidence: 'HIGH' } }),
}));
jest.mock('../../../services/execReportService', () => ({ buildExecReportFactPack: () => ({}), buildCapacitySummary: () => null }));
jest.mock('../../../services/rebalanceDecisionService', () => ({ loadWeekDecisions: () => [], getCurrentWeekKey: () => '2026-W44' }));
jest.mock('../../../services/execBriefNarrationService', () => ({ generateExecBriefNarration: () => Promise.resolve({}) }));
jest.mock('../../../services/weeklyHiringUpdateService', () => ({ buildWeeklyHiringUpdate: () => null, withWeeklyOutreach: (update: unknown) => update }));
jest.mock('../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));
jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => undefined }));
jest.mock('../../../hooks/useOutreach', () => ({ useOutreach: () => null, useOutreachSource: () => null }));
jest.mock('../outreach/useWeeklyOutreach', () => ({ useWeeklyOutreach: () => ({ facts: null, brief: null }), weeklyOutreachEvidence: () => null }));
jest.mock('../outreach/OutreachStripV2', () => ({ OutreachStripV2: () => null, OUTREACH_STRIP_WINDOW: { kind: 'recent', count: 4 }, topOfFunnelPack: () => null }));
jest.mock('../../../hooks/useMetricsReadiness', () => ({ useMetricsReadiness: () => ({ computing: false }) }));
jest.mock('../../../hooks/dashboardContextObject', () => ({ useMemberAccess: () => null }));
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: () => undefined }) }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (value: string) => value }) }));
jest.mock('../AnimatedEntry', () => ({ AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

// The panels are their own tests' business.
jest.mock('../HiresTrendV2', () => ({ HiresTrendV2: () => <div data-testid="hires-panel" /> }));
jest.mock('../StartsPanelV2', () => ({ StartsPanelV2: () => <div data-testid="starts-panel" /> }));
jest.mock('../offers-out/OffersOutPanelV2', () => ({ OffersOutPanelV2: () => <div data-testid="offers-out-panel" /> }));
jest.mock('../offers-out/useOffersOut', () => ({ useOffersOut: () => ({ pending: [], rows: [], lapsed: [], odds: new Map(), expected: { perOffer: [], expectedHires: 0 }, open: () => undefined, preparing: [], openPreparing: () => undefined }) }));
jest.mock('../HiringRunwayV2', () => ({ HiringRunwayV2: () => null, runwayVerdictShort: () => null }));
jest.mock('../BottleneckPanelV2', () => ({ BottleneckPanelV2: () => <div data-testid="bottlenecks-panel" /> }));
jest.mock('../HealthKPIsSection', () => ({ HealthKPIsSection: () => <div data-testid="health-panel" /> }));
jest.mock('../PipelineFunnelV2', () => ({ PipelineFunnelV2: () => <div data-testid="funnel-panel" /> }));
jest.mock('../TeamCapacityPanelV2', () => ({ TeamCapacityPanelV2: () => <div data-testid="capacity-panel" /> }));
jest.mock('../ActionsPanelSection', () => ({ ActionsPanelSection: () => <div data-testid="actions-panel" />, waitingOn: () => [] }));
jest.mock('../CommandCenterAnswer', () => ({ CommandCenterAnswer: () => <div data-testid="answer" /> }));
jest.mock('../commandCenterSections', () => ({ CommandCenterAlso: () => null, commandCenterOnThisPage: () => [] }));
jest.mock('../AllActionsModal', () => ({ AllActionsModal: () => null }));
jest.mock('../ActionDetailModal', () => ({ ActionDetailModal: () => null }));
jest.mock('../ActionUndoBar', () => ({ ActionUndoBar: () => null }));
jest.mock('../exec-brief/ExecBriefModal', () => ({
  ExecBriefModal: ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div role="dialog" aria-label="Brief" /> : null),
}));

const { trackEvent } = require('../../../services/analyticsService');

const renderPage = () => render(<MemoryRouter><CommandCenterV2 /></MemoryRouter>);
const openMenu = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

describe('Command Center header on a phone', () => {
  it('moves Generate brief from its own row into the ⋯ menu, which still opens the brief', async () => {
    renderPage();
    expect(screen.queryByRole('button', { name: 'Generate brief' })).toBeNull();

    const menu = openMenu();
    const items = within(menu).getAllByRole('menuitem').map(item => item.textContent);
    expect(items[0]).toBe('Generate brief');
    // The related pages follow it, as the Related line did on a laptop.
    expect(items).toEqual(expect.arrayContaining(['Overview']));

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Generate brief' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Brief' })).toBeTruthy());
    expect(trackEvent).toHaveBeenCalledWith('brief_opened');
  });
});

describe('Command Center first-run card on a phone', () => {
  it('keeps the shell\'s one-time Where to start card above the answer', () => {
    render(
      <MemoryRouter>
        <SubViewHeaderNoticeContext.Provider value={<section aria-label="Where to start">Where to start</section>}>
          <CommandCenterV2 />
        </SubViewHeaderNoticeContext.Provider>
      </MemoryRouter>,
    );
    const card = screen.getByRole('region', { name: 'Where to start' });
    expect(card.compareDocumentPosition(screen.getByTestId('answer')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('Command Center body on a phone', () => {
  it('leads with the answer: no line above it', () => {
    renderPage();
    expect(screen.queryByText("What's here")).toBeNull();
    expect(screen.getByTestId('answer')).toBeTruthy();
  });

  it('keeps Actions folded even with an urgent action, and its line says how many are urgent', () => {
    renderPage();
    const toggle = document.getElementById('cc-actions-header') as HTMLElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(toggle).getByText('3 open · 1 urgent')).toBeTruthy();
    expect(screen.queryByTestId('actions-panel')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByTestId('actions-panel')).toBeTruthy();
  });

  it('puts the Bottlenecks badge on the fold\'s title row once open, not on a row of its own', () => {
    renderPage();
    const toggle = document.getElementById('cc-bottlenecks-fold-header') as HTMLElement;
    const row = toggle.parentElement as HTMLElement;
    const region = document.getElementById('cc-bottlenecks-fold') as HTMLElement;
    expect(within(toggle).getByText('1 critical')).toBeTruthy();

    fireEvent.click(toggle);
    const badge = within(row).getAllByText('1 critical').find(el => !toggle.contains(el)) as HTMLElement;
    expect(badge).toBeTruthy();
    expect(region.contains(badge)).toBe(false);
    // Shut again, the row is the title and its summary: the badge is shown only while the fold is open.
    expect(badge.closest('span[class*="aria-expanded=false"]')).not.toBeNull();
    expect(within(region).getByTestId('bottlenecks-panel')).toBeTruthy();
  });
});

describe('Command Center risk model', () => {
  it('holds roles to the shared benchmarks\' time to fill, and the date picker moving the Overview median does not re-run it', () => {
    const initial = mockDashboard.state;
    mockBenchmarks = { global: {} };
    try {
      const { rerender } = renderPage();
      const runs = mockPreMortemCalls.length;
      const last = mockPreMortemCalls[runs - 1];
      expect(last[4]).toBe(mockRiskTTF.byReq);
      expect(last[7]).toMatchObject({ fallbackTTF: 40 });

      // A new date range: the Overview's median time to fill moves with it.
      mockDashboard.state = {
        ...initial,
        overview: { medianTTF: 20 } as any,
        filters: { ...initial.filters, dateRange: { startDate: new Date('2026-10-01T00:00:00Z'), endDate: new Date('2026-10-30T00:00:00Z') } },
      };
      rerender(<MemoryRouter><CommandCenterV2 /></MemoryRouter>);
      expect(mockPreMortemCalls.length).toBe(runs);
    } finally {
      mockDashboard.state = initial;
      mockBenchmarks = null;
    }
  });
});
