/**
 * Capacity's counts open the rows they counted, in the shared drawer, and the
 * drawer's count is the number on the screen: the reqs with no recruiter
 * assigned (the Notice on a wide screen, the line under the totals on a
 * phone), and each Follow-through count (the accepted moves it counted).
 * Recruiter names in the rows read masked when masking is on.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { CapacityTabV2 } from '../CapacityTabV2';
import { EvidenceProvider } from '../../evidence';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { DEFAULT_WORKLOAD_CONFIG, getWorkloadStatus } from '../../../../types/workloadTypes';
import type { RecruiterWorkloadSummary, WorkloadAnalysisResult } from '../../../../types/workloadTypes';
import type { ReassignmentSuggestion } from '../../../../types/rebalancerTypes';
import { CandidateDisposition, CanonicalStage, RequisitionStatus } from '../../../../types/entities';
import type { Candidate, Requisition, User } from '../../../../types/entities';

let mockPhone = false;
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone, default: () => mockPhone }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: jest.fn() }));
jest.mock('../../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null, canViewCandidateNames: false }) }));
jest.mock('../../../../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: async () => ({ names: new Map(), status: 'denied' }),
  organizationHasCandidateNames: async () => false,
}));
jest.mock('../../../../services/capacityRebalancerService', () => ({
  __esModule: true,
  ...jest.requireActual('../../../../services/capacityRebalancerService'),
  planRebalanceMoves: jest.fn(),
}));

const CAP = DEFAULT_WORKLOAD_CONFIG.weeklyCapacityHours;
const LAST_IMPORT = new Date('2026-09-01T00:00:00Z');
const UNASSIGNED = ['req_u1', 'req_u2', 'req_u3'];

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

function analysisOf(hours: number[], unassignedReqIds: string[] | undefined): WorkloadAnalysisResult {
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
    unassignedReqCount: UNASSIGNED.length,
    unassignedReqIds,
  };
}

const req = (id: string, title: string, recruiterId: string | null) => ({
  req_id: id, req_number: id.toUpperCase(), req_title: title, status: RequisitionStatus.Open, opened_at: new Date('2026-01-01'),
  closed_at: null, recruiter_id: recruiterId, hiring_manager_id: 'hm_1',
} as unknown as Requisition);
const REQS = [req('req_1', 'Role 1', 'rec_1'), ...UNASSIGNED.map((id, i) => req(id, `Unowned role ${i + 1}`, null))];
const USERS = [{ user_id: 'hm_1', name: 'Hana Moore' } as unknown as User];
const CANDIDATES = [
  { candidate_id: 'c1', req_id: 'req_u1', disposition: CandidateDisposition.Active, current_stage: 'SCREEN' },
  { candidate_id: 'c2', req_id: 'req_u1', disposition: CandidateDisposition.Active, current_stage: 'ONSITE' },
] as unknown as Candidate[];

const suggestion: ReassignmentSuggestion = {
  rank: 1, reqId: 'req_1', reqTitle: 'Role 1',
  fromRecruiterId: 'rec_1', fromRecruiterName: 'Recruiter 1', toRecruiterId: 'rec_2', toRecruiterName: 'Recruiter 2',
  rationale: 'Reduces load.',
  estimatedImpact: { delayReductionDays: 4, sourceUtilizationBefore: 1.2, sourceUtilizationAfter: 0.9, targetUtilizationBefore: 0.25, targetUtilizationAfter: 0.5 },
  confidence: 'MED', hedgeMessage: 'Based on similar cohorts', reqDemand: { [CanonicalStage.SCREEN]: 4 },
};

/** `ids: null` stands for an analysis built before the ids were kept. */
function mount({ ids = UNASSIGNED as string[] | null, masked = false } = {}) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useDashboard } = require('../../../../hooks/useDashboardContext');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const service = require('../../../../services/capacityRebalancerService');
  service.planRebalanceMoves.mockImplementation((a: WorkloadAnalysisResult) => {
    const verdict = service.computeHoursCapacityVerdict(a);
    return { verdict, result: null, suggestions: verdict.kind === 'moves' ? [suggestion] : [] };
  });
  localStorage.setItem('dataMaskingEnabled', String(masked));
  useDashboard.mockReturnValue({
    state: {
      isLoading: false,
      workerCCDone: true,
      ccWorkerData: { workloadAnalysis: analysisOf([48, 10], ids ?? undefined), hmMetricsMap: {} },
      dataStore: { requisitions: REQS, candidates: CANDIDATES, events: [], users: USERS, lastImportAt: LAST_IMPORT, config: { stageMapping: {} } },
      filters: null,
    },
  });
  return render(<MemoryRouter><DataMaskingProvider><EvidenceProvider><CapacityTabV2 /></EvidenceProvider></DataMaskingProvider></MemoryRouter>);
}

const UNASSIGNED_BUTTON = '3 reqs with no recruiter assigned. Open the reqs';

beforeEach(() => {
  localStorage.clear();
  mockPhone = false;
});

describe('reqs with no recruiter assigned', () => {
  it('on a wide screen, the Notice\'s number opens the reqs it counted, and the drawer\'s count is that number', () => {
    mount();
    const button = screen.getByRole('button', { name: UNASSIGNED_BUTTON });
    expect(button.textContent).toBe('3');
    expect(button.parentElement?.textContent).toBe('3 reqs have no recruiter assigned and are excluded from workload calculations.');
    fireEvent.click(button);
    const drawer = screen.getByRole('dialog');
    expect(within(drawer).getByRole('heading', { name: 'Reqs with no recruiter assigned (3)' })).toBeTruthy();
    expect(drawer.textContent).toContain('3 requisitions · 2 candidate records');
    ['Unowned role 1', 'Unowned role 2', 'Unowned role 3'].forEach(title => expect(drawer.textContent).toContain(title));
    // The req that has a recruiter is not among them.
    expect(drawer.textContent).not.toContain('REQ_1');
  });

  it('on a phone, the line under the totals opens the same reqs from a 44px number', () => {
    mockPhone = true;
    mount();
    const button = screen.getByRole('button', { name: UNASSIGNED_BUTTON });
    expect(button.closest('p')?.className).toContain('text-xs');
    expect(button.className).toContain('-my-[14px] min-w-[44px]');
    expect(button.className).toContain('py-[14px]');
    fireEvent.click(button);
    expect(within(screen.getByRole('dialog')).getAllByText(/Reqs with no recruiter assigned/).length).toBeGreaterThan(0);
  });

  it('an analysis that kept no ids shows the number alone, never a drawer that disagrees with it', () => {
    mount({ ids: null });
    expect(screen.queryByRole('button', { name: UNASSIGNED_BUTTON })).toBeNull();
    expect(screen.getByText(/reqs have no recruiter assigned/)).toBeTruthy();
  });
});

describe('Follow-through counts', () => {
  const accept = () => fireEvent.click(screen.getByRole('button', { name: /^accept/i }));

  it('each count opens the accepted moves it counted, as many as the count says', () => {
    mount();
    accept();
    const count = screen.getByRole('button', { name: 'Follow-through: 1 open. Open the moves' });
    // A phone gets a 44px box for each count; the strip wraps rather than runs off the card.
    expect(count.className).toContain('max-md:inline-flex max-md:min-h-[44px] max-md:min-w-[44px]');
    expect(count.parentElement?.className).toContain('flex-wrap');
    fireEvent.click(count);
    const drawer = screen.getByRole('dialog');
    expect(within(drawer).getByRole('heading', { name: 'Open (1)' })).toBeTruthy();
    expect(drawer.textContent).toContain('Role 1');
    expect(drawer.textContent).toContain('Recruiter 1 → Recruiter 2');
    expect(drawer.textContent).toContain('Not set');
  });

  it('an overdue move opens under Overdue with its due date', () => {
    mount();
    accept();
    fireEvent.click(screen.getByRole('button', { name: 'Follow-through' }));
    fireEvent.change(screen.getByLabelText(/Due date/), { target: { value: '2020-01-06' } });
    fireEvent.click(screen.getByRole('button', { name: 'Follow-through: 1 overdue. Open the moves' }));
    const drawer = screen.getByRole('dialog');
    expect(within(drawer).getByRole('heading', { name: 'Overdue (1)' })).toBeTruthy();
    expect(drawer.textContent).toContain('Jan 6, 2020');
  });

  it('names the recruiters masked when masking is on', () => {
    mount({ masked: true });
    accept();
    fireEvent.click(screen.getByRole('button', { name: 'Follow-through: 1 open. Open the moves' }));
    const drawer = screen.getByRole('dialog');
    expect(within(drawer).getByRole('heading', { name: 'Open (1)' })).toBeTruthy();
    expect(drawer.textContent).toContain('→');
    expect(drawer.textContent).not.toContain('Recruiter 1');
    expect(drawer.textContent).not.toContain('Recruiter 2');
  });
});
