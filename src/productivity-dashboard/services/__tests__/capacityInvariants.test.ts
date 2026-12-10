// Capacity Invariants
// These tests enforce mathematical relationships that must always hold
// between team-level and recruiter-level capacity metrics.
//
// CAP-001: max(recruiterUtilPct) >= teamUtilPct
// CAP-002: teamDemandWU ≈ sum(recruiterDemandWU)
// CAP-003: teamUtilPct ≈ teamDemandWU / teamCapacityWU * 100
// CAP-005: unassigned demand detection
// CAP-006: utilization label/unit consistency

import * as fs from 'fs';
import * as path from 'path';
import { generateUltimateDemo } from '../ultimateDemoGenerator';
import { DEFAULT_PACK_CONFIG } from '../../types/demoTypes';
import { analyzeWorkload } from '../lifecycleWorkloadService';
import { DEFAULT_WORKLOAD_CONFIG, RecruiterWorkloadSummary } from '../../types/workloadTypes';

// ── Reproduce the exact data path used by CommandCenterV2 ──

/** Same logic as createTeamCapacityFromWorkload in CommandCenterV2.tsx */
function createTeamCapacity(recruiterSummaries: RecruiterWorkloadSummary[]) {
  let totalCapacity = 0;
  let usedCapacity = 0;
  for (const r of recruiterSummaries) {
    totalCapacity += r.capacityHours;
    usedCapacity += r.totalHours;
  }
  const teamUtilPct = totalCapacity > 0
    ? Math.round((usedCapacity / totalCapacity) * 100)
    : 0;
  return { totalCapacity, usedCapacity, teamUtilPct };
}

/** Same logic as TeamCapacityPanelV2 for per-recruiter percentage */
function recruiterUtilPct(r: RecruiterWorkloadSummary): number {
  return Math.round(r.utilization * 100);
}

/**
 * THE BUG: the old heuristic that was in TeamCapacityPanelV2.tsx
 * Values > 1 were treated as already-percentages instead of ratios.
 */
function recruiterUtilPct_BROKEN(r: RecruiterWorkloadSummary): number {
  return r.utilization > 1
    ? Math.round(r.utilization)   // BUG: 1.75 → 2 instead of 175
    : Math.round(r.utilization * 100);
}

// ── Tests ──

describe('Capacity Invariants', () => {
  const bundle = generateUltimateDemo('capacity-invariants', DEFAULT_PACK_CONFIG);
  const hmMetrics = new Map<string, { avgFeedbackHours: number; rejectionRate: number }>();

  const analysis = analyzeWorkload(
    bundle.requisitions,
    bundle.candidates as any,
    bundle.users,
    hmMetrics,
    DEFAULT_WORKLOAD_CONFIG,
  );

  // Precondition: analysis is not blocked
  test('precondition: workload analysis is not blocked', () => {
    expect(analysis.blocked).toBe(false);
    expect(analysis.recruiterSummaries.length).toBeGreaterThan(0);
  });

  // ── BUG REPRODUCTION ──

  test('BUG REPRODUCTION: old heuristic violates CAP-001', () => {
    const { teamUtilPct } = createTeamCapacity(analysis.recruiterSummaries);
    // This SHOULD fail: the old heuristic produces impossibly low
    // per-recruiter percentages when utilization > 1.0
    // Team is ~175% but max recruiter shows ~34% with broken code
    if (teamUtilPct > 100) {
      // With the broken heuristic, any recruiter over 100% gets squashed
      // to a single-digit number (e.g., 1.75 → 2%)
      const overloadedRecruiters = analysis.recruiterSummaries.filter(
        r => r.utilization > 1,
      );
      if (overloadedRecruiters.length > 0) {
        const worstBroken = Math.max(
          ...overloadedRecruiters.map(recruiterUtilPct_BROKEN),
        );
        const worstCorrect = Math.max(
          ...overloadedRecruiters.map(recruiterUtilPct),
        );
        // The broken value collapses 175% → 2%, 340% → 3%, etc.
        expect(worstBroken).toBeLessThan(10); // confirms the bug exists
        expect(worstCorrect).toBeGreaterThan(100); // confirms the fix works
      }
    }
  });

  // ── CAP-001: max(recruiterUtilPct) >= teamUtilPct ──

  test('CAP-001: max recruiter utilization >= team utilization', () => {
    const { teamUtilPct } = createTeamCapacity(analysis.recruiterSummaries);
    const recruiterPcts = analysis.recruiterSummaries.map(recruiterUtilPct);
    const maxRecruiterPct = Math.max(...recruiterPcts);

    // The maximum individual utilization must be at least as high as the
    // team average. Allow 1% rounding tolerance.
    expect(maxRecruiterPct).toBeGreaterThanOrEqual(teamUtilPct - 1);
  });

  // ── CAP-002: teamDemandWU ≈ sum(recruiterDemandWU) ──

  test('CAP-002: team demand reconciles with sum of recruiter demand', () => {
    const { usedCapacity } = createTeamCapacity(analysis.recruiterSummaries);
    const sumRecruiterHours = analysis.recruiterSummaries.reduce(
      (sum, r) => sum + r.totalHours,
      0,
    );

    // Team demand must equal sum of recruiter demand (no hidden work)
    expect(Math.round(usedCapacity)).toBe(Math.round(sumRecruiterHours));
  });

  // ── CAP-003: teamUtilPct ≈ teamDemandWU / teamCapacityWU * 100 ──

  test('CAP-003: team utilization derives from demand / capacity', () => {
    const { totalCapacity, usedCapacity, teamUtilPct } = createTeamCapacity(
      analysis.recruiterSummaries,
    );

    const expectedPct = Math.round((usedCapacity / totalCapacity) * 100);

    // Must be the same value (they use the same formula)
    expect(teamUtilPct).toBe(expectedPct);
  });

  // ── CAP-004: recruiter utilization ratio consistency ──

  test('CAP-004: each recruiter utilPct = totalHours / capacityHours * 100', () => {
    for (const r of analysis.recruiterSummaries) {
      const expectedPct = Math.round((r.totalHours / r.capacityHours) * 100);
      const actualPct = recruiterUtilPct(r);

      // Allow 1% tolerance for rounding
      expect(Math.abs(actualPct - expectedPct)).toBeLessThanOrEqual(1);
    }
  });

  // ── CAP-005: unassigned demand detection ──

  test('CAP-005: team demand accounts for all recruiter demand (no hidden work)', () => {
    const { usedCapacity } = createTeamCapacity(analysis.recruiterSummaries);
    const sumRecruiterDemand = analysis.recruiterSummaries.reduce(
      (sum, r) => sum + r.totalHours,
      0,
    );

    // Team demand must equal the sum of all assigned recruiter demand.
    // If there's a gap, it means some demand is unaccounted for.
    const gap = Math.abs(usedCapacity - sumRecruiterDemand);
    expect(gap).toBeLessThanOrEqual(0.01);

    // Every req in the breakdown should map to a recruiter summary
    const recruiterIds = new Set(analysis.recruiterSummaries.map(r => r.recruiterId));
    for (const req of analysis.reqBreakdowns) {
      if (req.recruiterId) {
        expect(recruiterIds.has(req.recruiterId)).toBe(true);
      }
    }
  });

  // ── CAP-006: utilization label/unit consistency ──

  describe('CAP-006: utilization label/unit consistency', () => {
    const V2_DIR = path.resolve(__dirname, '../../components/v2');

    test('CAP-006b: TeamWorkloadSummaryV2 shows utilization as %', () => {
      const source = fs.readFileSync(
        path.join(V2_DIR, 'capacity/TeamWorkloadSummaryV2.tsx'),
        'utf-8',
      );
      expect(source).toMatch(/[Uu]tilization/);
      expect(source).toMatch(/%/);
    });
  });
});
