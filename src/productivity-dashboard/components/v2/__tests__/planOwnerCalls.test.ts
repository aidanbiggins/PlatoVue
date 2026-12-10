// Owner calls from the 2026-10 app review, Plan pages.
import fs from 'fs';
import path from 'path';
import {
  WORKLOAD_STATUS_ACCENT,
  WORKLOAD_STATUS_DOT,
  WORKLOAD_STATUS_LABEL,
  WORKLOAD_STATUS_TEXT,
  WORKLOAD_STATUS_TONE,
} from '../workloadStatusTone';
import { getStatusLabel, getWorkloadStatus } from '../../../types/workloadTypes';
import { LOAD_STATUS_LABELS } from '../../../types/rebalancerTypes';
import { FORECASTING_PAGE_HELP } from '../../../help/pageHelp';

const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf-8');

describe('the most-room group reads as room, not as inactive', () => {
  it('is green and labelled "Has room" everywhere the status is painted', () => {
    expect(WORKLOAD_STATUS_LABEL.underutilized).toBe('Has room');
    expect(getStatusLabel('underutilized')).toBe('Has room');
    expect(LOAD_STATUS_LABELS.underutilized).toBe('Has room');
    expect(WORKLOAD_STATUS_TONE.underutilized).toBe('success');
    expect(WORKLOAD_STATUS_ACCENT.underutilized).toBe('success');
    expect(WORKLOAD_STATUS_TEXT.underutilized).toBe('text-success');
    expect(WORKLOAD_STATUS_DOT.underutilized).toMatch(/bg-success/);
  });

  it('keeps the busier room group, and its band edges, as they were', () => {
    expect(WORKLOAD_STATUS_LABEL.available).toBe('Available');
    expect(WORKLOAD_STATUS_TONE.available).toBe('success');
    expect(getWorkloadStatus(0.5)).toBe('underutilized');
    expect(getWorkloadStatus(0.8)).toBe('available');
  });
});

describe('Capacity is the one move engine', () => {
  const capacity = read('capacity/CapacityTabV2.tsx');

  it('calls planRebalanceMoves, not the old greedy optimizer or the ranker directly', () => {
    expect(capacity).toMatch(/planRebalanceMoves\(/);
    expect(capacity).not.toMatch(/rebalanceOptimizer|generateRebalanceRecommendations|adaptLifecycleForRebalancer/);
    expect(capacity).not.toMatch(/suggestReassignments\(/);
  });

  it('feeds the decision workflow from the shared moves', () => {
    expect(capacity).toMatch(/suggestionToRecommendation\(/);
  });

  it('the Rebalancer tab is gone and nothing writes under its dataset id', () => {
    expect(fs.existsSync(path.join(__dirname, '..', 'capacity-rebalancer'))).toBe(false);
    expect(capacity).not.toMatch(/ds_\$\{/);
  });

  it('over capacity, the hire headcount comes from hours over weekly capacity and only above the current team', () => {
    const block = read('capacity/OverCapacityActionsV2.tsx');
    expect(block).not.toMatch(/\/\s*10\b/);
    expect(block).toMatch(/verdict\.impliedHeadcount !== null && verdict\.impliedHeadcount > verdict\.recruiterCount/);
    expect(read('../../services/capacityRebalancerService.ts')).toMatch(/Math\.ceil\(totalWorkloadHours \/ weeklyCapacityHours\)/);
  });
});

describe('the On track status explains the one rule', () => {
  it('says a req that has used its whole 75% time to fill is At risk, on the page and in the help', () => {
    expect(String(FORECASTING_PAGE_HELP.howItWorks)).toMatch(/already used its whole 75% time to fill/);
    expect(read('forecasting/RoleHealthDashboard.tsx')).toMatch(/already used its whole 75% time to fill/);
  });
});
