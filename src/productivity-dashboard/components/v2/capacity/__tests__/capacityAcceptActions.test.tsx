/**
 * Accepting a move on Capacity writes the decision AND the action-queue items,
 * under the dataset id the Command Center's queue reads; Reject after an
 * Accept dismisses them; over capacity the page offers hire / reduce demand /
 * outsource inline instead of moves.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

import { CapacityTabV2 } from '../CapacityTabV2';
import { DEFAULT_WORKLOAD_CONFIG, getWorkloadStatus } from '../../../../types/workloadTypes';
import type { RecruiterWorkloadSummary, WorkloadAnalysisResult } from '../../../../types/workloadTypes';
import type { ReassignmentSuggestion } from '../../../../types/rebalancerTypes';
import { CanonicalStage, RequisitionStatus } from '../../../../types/entities';
import type { Requisition, User } from '../../../../types/entities';
import { generateUnifiedActionQueue } from '../../../../services/actionQueueService';
import { createRebalanceActions } from '../../../../services/rebalanceActionService';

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
// Same formula as useCommandCenterData's dataset id (no dataVersion).
const LAST_IMPORT = new Date('2026-09-01T00:00:00Z');
const DATASET_ID = `dataset_${LAST_IMPORT.getTime()}`;

function recruiter(index: number, totalHours: number): RecruiterWorkloadSummary {
  const utilization = totalHours / CAP;
  return {
    recruiterId: `rec_${index}`,
    recruiterName: `Recruiter ${index}`,
    reqCount: 3,
    totalCandidates: 12,
    buildHours: totalHours / 2,
    runHours: totalHours / 2,
    totalHours,
    capacityHours: CAP,
    utilization,
    status: getWorkloadStatus(utilization),
    confidence: 'MED',
    activityBreakdown: { sourcing: 0, screens: 0, scheduling: 0, coordination: 0, offers: 0 },
    bottlenecks: [],
    reqBreakdowns: [],
  };
}

function analysisOf(hours: number[]): WorkloadAnalysisResult {
  const recruiterSummaries = hours.map((h, i) => recruiter(i + 1, h));
  const totalWorkloadHours = hours.reduce((a, b) => a + b, 0);
  const totalCapacityHours = hours.length * CAP;
  const utilization = totalWorkloadHours / totalCapacityHours;
  return {
    blocked: false,
    blockReason: null,
    teamSummary: {
      totalReqs: hours.length * 3,
      totalCandidates: hours.length * 12,
      totalBuildHours: totalWorkloadHours / 2,
      totalRunHours: totalWorkloadHours / 2,
      totalWorkloadHours,
      totalCapacityHours,
      utilization,
      status: getWorkloadStatus(utilization),
      confidence: 'MED',
      buildPercentage: 50,
      runPercentage: 50,
      recruiterCounts: { critical: 0, overloaded: 0, balanced: 0, available: 0, underutilized: 0 },
      topBottlenecks: [],
    },
    recruiterSummaries,
    reqBreakdowns: [{ reqId: 'req_1', totalHours: 6 } as any],
    config: DEFAULT_WORKLOAD_CONFIG,
    unassignedReqCount: 0,
  };
}

const REQS = [{
  req_id: 'req_1',
  req_title: 'Role 1',
  status: RequisitionStatus.Open,
  opened_at: new Date('2026-01-01'),
  closed_at: null,
  recruiter_id: 'rec_1',
  hiring_manager_id: 'hm_1',
} as unknown as Requisition];
const USERS = [{ user_id: 'hm_1', name: 'Hana Moore' } as unknown as User];

const suggestion: ReassignmentSuggestion = {
  rank: 1,
  reqId: 'req_1',
  reqTitle: 'Role 1',
  fromRecruiterId: 'rec_1',
  fromRecruiterName: 'Recruiter 1',
  toRecruiterId: 'rec_2',
  toRecruiterName: 'Recruiter 2',
  rationale: 'Reduces load.',
  estimatedImpact: {
    delayReductionDays: 4,
    sourceUtilizationBefore: 1.2,
    sourceUtilizationAfter: 0.9,
    targetUtilizationBefore: 0.25,
    targetUtilizationAfter: 0.5,
  },
  confidence: 'MED',
  hedgeMessage: 'Based on similar cohorts',
  reqDemand: { [CanonicalStage.SCREEN]: 4 },
};

function mount(hours: number[], suggestions: ReassignmentSuggestion[]) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useDashboard } = require('../../../../hooks/useDashboardContext');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useDataMasking } = require('../../../../contexts/DataMaskingContext');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const service = require('../../../../services/capacityRebalancerService');
  const analysis = analysisOf(hours);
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
      dataStore: {
        requisitions: REQS,
        candidates: [],
        events: [],
        users: USERS,
        lastImportAt: LAST_IMPORT,
        config: { stageMapping: {} },
      },
      filters: null,
    },
  });
  return render(<CapacityTabV2 />);
}

const queue = () =>
  generateUnifiedActionQueue({ hmActions: [], explanations: new Map(), requisitions: REQS, users: USERS, datasetId: DATASET_ID });

beforeEach(() => localStorage.clear());

describe('Capacity: Accept feeds the action queue', () => {
  it('Accept writes a reassignment (TA Ops) and an HM notification into the queue', () => {
    mount([48, 10], [suggestion]);
    expect(queue()).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: /^accept/i }));

    const items = queue();
    expect(items.map(a => a.action_type).sort()).toEqual(['NOTIFY_HM_REASSIGN', 'REASSIGN_REQ']);
    expect(items.find(a => a.action_type === 'NOTIFY_HM_REASSIGN')).toMatchObject({
      owner_type: 'HIRING_MANAGER', owner_id: 'hm_1', owner_name: 'Hana Moore', status: 'OPEN',
    });
    expect(items.find(a => a.action_type === 'REASSIGN_REQ')).toMatchObject({ owner_type: 'TA_OPS', req_id: 'req_1', status: 'OPEN' });
    // The decision record is still written (same dataset id).
    expect(Object.keys(localStorage).filter(k => k.startsWith('platovue_rebalance_decisions_'))).toEqual([`platovue_rebalance_decisions_${DATASET_ID}`]);
  });

  it('Reject after an earlier Accept dismisses the items it opened', () => {
    // An earlier week accepted this move; this week the same req is suggested again.
    createRebalanceActions(DATASET_ID, {
      reqId: 'req_1', reqTitle: 'Role 1', fromRecruiterId: 'rec_1', fromRecruiterName: 'Recruiter 1', fromUtilization: 1.2,
      toRecruiterId: 'rec_2', toRecruiterName: 'Recruiter 2', toUtilization: 0.3, rationale: 'Reduces load.',
      fitScoreImprovement: null, demandImpact: 6, rank: 1,
    }, { id: 'hm_1', name: 'Hana Moore' });
    expect(queue().every(a => a.status === 'OPEN')).toBe(true);

    mount([48, 10], [suggestion]);
    fireEvent.click(screen.getByRole('button', { name: /^reject/i }));
    fireEvent.change(screen.getByPlaceholderText(/why are you rejecting/i), { target: { value: 'Handover too costly' } });
    fireEvent.click(screen.getByRole('button', { name: /^confirm/i }));

    const items = queue();
    expect(items).toHaveLength(2);
    expect(items.every(a => a.status === 'DISMISSED')).toBe(true);
  });

  it('nothing is written under any other dataset id', () => {
    mount([48, 10], [suggestion]);
    fireEvent.click(screen.getByRole('button', { name: /^accept/i }));
    const keys = Object.keys(localStorage).filter(k => k.startsWith('platovue_manual_actions_') || k.startsWith('platovue_action_states_'));
    expect(keys.every(k => k.endsWith(DATASET_ID))).toBe(true);
    expect(keys.some(k => k.includes('ds_'))).toBe(false);
  });
});

describe('Capacity: over capacity', () => {
  it('offers hire / reduce demand / outsource inline, with the headcount the hours imply, and no moves', () => {
    mount([48, 48, 48, 48], []);
    expect(screen.getByText('Team over capacity: moving reqs cannot fix it')).toBeTruthy();
    expect(screen.getByText('Hire more recruiters')).toBeTruthy();
    expect(screen.getByText(/needs about 5 recruiters at 40 h\/wk each; you have 4/)).toBeTruthy();
    expect(screen.getByText('Reduce demand')).toBeTruthy();
    expect(screen.getByText('Outsource or use agencies')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^accept/i })).toBeNull();
  });

  it('shows no over-capacity options when the team can carry the work', () => {
    mount([12, 12, 12], []);
    expect(screen.queryByText('Hire more recruiters')).toBeNull();
    expect(screen.queryByText('Team over capacity: moving reqs cannot fix it')).toBeNull();
  });
});
