/**
 * Capacity on a phone: the header is the question, the help and one ⋯ menu.
 * The rebalance tools (Meeting pack, Export, Copy agenda) sit in that menu
 * exactly when the suggestions panel would show them, and a copy says it
 * worked in a flash that takes no room. The scope line is the Plan tab's.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { CapacityTabV2 } from '../CapacityTabV2';
import { CAPACITY_PANEL_HELP } from '../../../../help/pageHelp';
import { DEFAULT_WORKLOAD_CONFIG, getWorkloadStatus } from '../../../../types/workloadTypes';
import type { RecruiterWorkloadSummary, WorkloadAnalysisResult } from '../../../../types/workloadTypes';
import type { ReassignmentSuggestion } from '../../../../types/rebalancerTypes';
import { CanonicalStage, RequisitionStatus } from '../../../../types/entities';
import type { Requisition, User } from '../../../../types/entities';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useDataMasking: jest.fn() }));
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: jest.fn() }));
jest.mock('../../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));
jest.mock('../../../../services/capacityRebalancerService', () => ({
  __esModule: true,
  ...jest.requireActual('../../../../services/capacityRebalancerService'),
  planRebalanceMoves: jest.fn(),
}));

const CAP = DEFAULT_WORKLOAD_CONFIG.weeklyCapacityHours;
const LAST_IMPORT = new Date('2026-09-01T00:00:00Z');

function recruiter(index: number, totalHours: number): RecruiterWorkloadSummary {
  const utilization = totalHours / CAP;
  return {
    recruiterId: `rec_${index}`, recruiterName: `Recruiter ${index}`, reqCount: 3, totalCandidates: 12,
    buildHours: totalHours / 2, runHours: totalHours / 2, totalHours, capacityHours: CAP, utilization,
    status: getWorkloadStatus(utilization), confidence: 'MED',
    activityBreakdown: { sourcing: 0, screens: 0, scheduling: 0, coordination: 0, offers: 0 },
    bottlenecks: [], reqBreakdowns: [],
  };
}

function analysisOf(hours: number[], unassignedReqCount = 0): WorkloadAnalysisResult {
  const recruiterSummaries = hours.map((h, i) => recruiter(i + 1, h));
  const totalWorkloadHours = hours.reduce((a, b) => a + b, 0);
  const totalCapacityHours = hours.length * CAP;
  const utilization = totalWorkloadHours / totalCapacityHours;
  return {
    blocked: false,
    blockReason: null,
    teamSummary: {
      totalReqs: hours.length * 3, totalCandidates: hours.length * 12,
      totalBuildHours: totalWorkloadHours / 2, totalRunHours: totalWorkloadHours / 2,
      totalWorkloadHours, totalCapacityHours, utilization, status: getWorkloadStatus(utilization), confidence: 'MED',
      buildPercentage: 50, runPercentage: 50,
      recruiterCounts: { critical: 0, overloaded: 0, balanced: 0, available: 0, underutilized: 0 },
      topBottlenecks: [],
    },
    recruiterSummaries,
    reqBreakdowns: [{ reqId: 'req_1', totalHours: 6 } as any],
    config: DEFAULT_WORKLOAD_CONFIG,
    unassignedReqCount,
  };
}

const REQS = [{
  req_id: 'req_1', req_title: 'Role 1', status: RequisitionStatus.Open, opened_at: new Date('2026-01-01'),
  closed_at: null, recruiter_id: 'rec_1', hiring_manager_id: 'hm_1',
} as unknown as Requisition];
const USERS = [{ user_id: 'hm_1', name: 'Hana Moore' } as unknown as User];

const suggestion: ReassignmentSuggestion = {
  rank: 1, reqId: 'req_1', reqTitle: 'Role 1',
  fromRecruiterId: 'rec_1', fromRecruiterName: 'Recruiter 1', toRecruiterId: 'rec_2', toRecruiterName: 'Recruiter 2',
  rationale: 'Reduces load.',
  estimatedImpact: { delayReductionDays: 4, sourceUtilizationBefore: 1.2, sourceUtilizationAfter: 0.9, targetUtilizationBefore: 0.25, targetUtilizationAfter: 0.5 },
  confidence: 'MED', hedgeMessage: 'Based on similar cohorts', reqDemand: { [CanonicalStage.SCREEN]: 4 },
};

function mount(hours: number[], suggestions: ReassignmentSuggestion[], unassigned = 0) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useDashboard } = require('../../../../hooks/useDashboardContext');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useDataMasking } = require('../../../../contexts/DataMaskingContext');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const service = require('../../../../services/capacityRebalancerService');
  const analysis = analysisOf(hours, unassigned);
  service.planRebalanceMoves.mockImplementation((a: WorkloadAnalysisResult) => {
    const verdict = service.computeHoursCapacityVerdict(a);
    return { verdict, result: null, suggestions: verdict.kind === 'moves' ? suggestions : [] };
  });
  useDataMasking.mockReturnValue({ isMasked: false, mask: (v: string) => v });
  useDashboard.mockReturnValue({
    state: {
      isLoading: false,
      workerCCDone: true,
      ccWorkerData: { workloadAnalysis: analysis, hmMetricsMap: {} },
      dataStore: { requisitions: REQS, candidates: [], events: [], users: USERS, lastImportAt: LAST_IMPORT, config: { stageMapping: {} } },
      filters: null,
    },
  });
  return render(<MemoryRouter><CapacityTabV2 /></MemoryRouter>);
}

const more = () => screen.getByRole('button', { name: 'More for this page' });
const openMenu = () => {
  fireEvent.keyDown(more(), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};
const openFold = () => fireEvent.click(screen.getByRole('button', { name: /Rebalance suggestions/ }));
const menuItems = () => within(openMenu()).getAllByRole('menuitem').map(item => item.textContent);

beforeEach(() => {
  localStorage.clear();
  Object.assign(navigator, { clipboard: { writeText: jest.fn(() => Promise.resolve()) } });
});

describe('Capacity header on a phone', () => {
  it('drops the page\'s own scope copy (the Plan tab says it) and keeps the related pages in ⋯', () => {
    mount([48, 10], [suggestion]);
    expect(screen.queryByText("All open reqs · master filters don't apply")).toBeNull();
    expect(menuItems()).toEqual(expect.arrayContaining(['Recruiter', 'Forecasting']));
  });

  it('holds the rebalance tools in ⋯ whenever the suggestions panel has them, never above the moves', () => {
    mount([48, 10], [suggestion]);
    openFold();
    expect(screen.getByRole('button', { name: /^accept/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Meeting pack' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
    expect(screen.queryByRole('button', { name: /copy agenda/i })).toBeNull();
    expect(menuItems().slice(0, 3)).toEqual(['Meeting pack', 'Export decisions (CSV)', 'Copy agenda']);
  });

  it('Copy agenda copies inside the tap and says so in a flash', async () => {
    mount([48, 10], [suggestion]);
    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'Copy agenda' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('flash-status').textContent).toBe('Agenda copied'));
  });

  it('with no move to suggest, ⋯ holds only the related pages', () => {
    mount([12, 12, 12], []);
    expect(menuItems()).not.toContain('Meeting pack');
  });

  it('over capacity there is nothing to decide, so ⋯ holds only the related pages', () => {
    mount([48, 48, 48, 48], []);
    expect(menuItems()).not.toContain('Meeting pack');
  });
});

describe('Capacity body on a phone', () => {
  it('Team workload says how its hours are counted in its ?, not on the card', async () => {
    mount([48, 10], [suggestion]);
    expect(screen.queryByText(/hours open reqs create/)).toBeNull();
    expect(screen.queryByText(/Meetings and admin/)).toBeNull();
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
    fireEvent.focus(screen.getByRole('button', { name: 'About team workload' }));
    expect((await screen.findAllByText(/hours open reqs create .* Meetings and admin are not counted\./)).length).toBeGreaterThan(0);
  });

  it('the confidence badge\'s meaning is in the card\'s ?, where a tap reaches it', async () => {
    mount([48, 10], [suggestion]);
    // jsdom can hover, so the tip opens on focus here; a phone opens it on a tap.
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
    fireEvent.focus(screen.getByRole('button', { name: 'About team workload' }));
    expect((await screen.findAllByText('Medium confidence: based on how many complexity factors were inferred vs defaulted across all reqs.')).length).toBeGreaterThan(0);
  });

  it('Rebalance suggestions says how its moves are ranked in a ? on the fold\'s title row, the page help\'s sentence', async () => {
    mount([48, 10], [suggestion]);
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
    fireEvent.focus(screen.getByRole('button', { name: 'About rebalance suggestions' }));
    expect((await screen.findAllByText(CAPACITY_PANEL_HELP.rebalanceSuggestions)).length).toBeGreaterThan(0);
  });

  it('each figure in the team\'s totals has a 44px line of its own, so no two number buttons share a tap', () => {
    mount([48, 10], [suggestion]);
    const workload = screen.getByRole('button', { name: /^Total workload: [\d.,]+ hours a week/ });
    const utilization = screen.getByRole('button', { name: /^Utilization: \d+%/ });
    const counts = screen.getByRole('button', { name: /^\d+ reqs and [\d,]+ active candidates/ });
    const lines = [workload, utilization, counts].map(button => button.parentElement!);
    expect(new Set(lines).size).toBe(3);
    // Each line is 12px + a 20px line + 12px: its button's 44px band, and no other.
    lines.forEach(line => expect(line.className).toBe('block py-3'));
    expect(lines[0].parentElement!.className).toContain('leading-5');
    // The same words, one figure to a line.
    expect(lines[0].textContent).toMatch(/^[\d.,]+.* of [\d.,]+ h\/wk$/);
    expect(lines[1].textContent).toMatch(/^\d+%.* utilization$/);
    expect(lines[2].textContent).toMatch(/^\d+ reqs · [\d,]+ candidates · \d+ recruiters?$/);
    // A short number's button is never under 44px wide; its text stays where it was.
    [workload, utilization].forEach(button => expect(button.className).toContain('relative max-md:-mx-1.5 max-md:min-w-[44px] max-md:px-1.5'));
  });

  it('the unassigned reqs are one plain line under the team\'s totals, not a box above them', () => {
    mount([48, 10], [suggestion], 3);
    const line = screen.getByText(/reqs have no recruiter assigned and are excluded from workload calculations\./);
    expect(line.tagName).toBe('P');
    expect(line.closest('.glass-panel')?.textContent).toContain('Team workload');
    expect(screen.getAllByText(/no recruiter assigned/)).toHaveLength(1);
  });

  it('the moves come first, run with the page, and put Accept, Reject and Defer in one row; the decision stats follow them', () => {
    mount([48, 10], [suggestion]);
    openFold();
    const accept = screen.getByRole('button', { name: /^accept/i });
    const row = accept.parentElement!;
    expect(row.className).toBe('flex gap-2 px-4 pb-4');
    expect(within(row).getAllByRole('button').map(b => b.textContent)).toEqual(['Accept', 'Reject', 'Defer']);
    // No box that scrolls inside the page.
    expect(document.querySelector('.max-h-\\[600px\\]')).toBeNull();

    fireEvent.click(accept);
    const decided = screen.getByText('Decided');
    const card = screen.getByText('Role 1').closest('.rounded-xl')!;
    expect(card.compareDocumentPosition(decided) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
