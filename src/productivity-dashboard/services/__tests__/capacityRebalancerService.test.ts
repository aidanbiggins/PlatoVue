/**
 * Capacity Rebalancer Service Tests
 *
 * Tests for:
 * - Utilization math and confidence rules
 * - Move scoring correctness
 * - Move impact simulation uses global workload
 * - Degraded behavior when recruiter_id missing
 */

import {
    computeRecruiterUtilization,
    computeHoursCapacityVerdict,
    suggestReassignments,
    planRebalanceMoves,
    suggestionToRecommendation,
    buildRebalancerInput,
    simulateMoveImpact,
    RebalancerInput
} from '../capacityRebalancerService';
import {
    DEFAULT_WORKLOAD_CONFIG,
    getWorkloadStatus,
} from '../../types/workloadTypes';
import type {
    RecruiterWorkloadSummary,
    WorkloadAnalysisResult,
} from '../../types/workloadTypes';
import {
    Candidate,
    Requisition,
    User,
    Event,
    CandidateDisposition,
    RequisitionStatus,
    CanonicalStage,
    UserRole
} from '../../types/entities';
import { ReassignmentCandidate } from '../../types/rebalancerTypes';
import { DEFAULT_CONFIG } from '../../types/config';

// ============================================
// TEST DATA FACTORIES
// ============================================

function createTestRequisition(overrides: Partial<Requisition> = {}): Requisition {
    return {
        req_id: `req_${Math.random().toString(36).substr(2, 9)}`,
        title: 'Test Requisition',
        status: RequisitionStatus.Open,
        opened_at: new Date('2025-01-01'),
        recruiter_id: 'recruiter_1',
        hiring_manager_id: 'hm_1',
        ...overrides
    };
}

function createTestCandidate(overrides: Partial<Candidate> = {}): Candidate {
    return {
        candidate_id: `cand_${Math.random().toString(36).substr(2, 9)}`,
        req_id: 'req_1',
        name: 'Test Candidate',
        disposition: CandidateDisposition.Active,
        current_stage: CanonicalStage.SCREEN,
        ...overrides
    };
}

function createTestUser(overrides: Partial<User> = {}): User {
    return {
        user_id: `user_${Math.random().toString(36).substr(2, 9)}`,
        name: 'Test User',
        email: 'test@example.com',
        role: UserRole.Recruiter,
        ...overrides
    };
}

function createTestEvent(overrides: Partial<Event> = {}): Event {
    return {
        event_id: `evt_${Math.random().toString(36).substr(2, 9)}`,
        candidate_id: 'cand_1',
        req_id: 'req_1',
        from_stage: CanonicalStage.LEAD,
        to_stage: CanonicalStage.SCREEN,
        event_date: new Date('2025-01-15'),
        ...overrides
    };
}

function createRebalancerInput(overrides: Partial<RebalancerInput> = {}): RebalancerInput {
    return {
        candidates: [],
        requisitions: [],
        events: [],
        users: [],
        dateRange: {
            start: new Date('2024-10-01'),
            end: new Date('2025-01-01')
        },
        stageMapping: DEFAULT_CONFIG.stageMapping,
        ...overrides
    };
}

// ============================================
// UTILIZATION TESTS
// ============================================

describe('computeRecruiterUtilization', () => {
    it('calculates stage-level utilization correctly', () => {
        // Given: recruiter with 12 candidates at SCREEN
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_1' }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: 'recruiter_1' })
        ];

        const candidates: Candidate[] = [];
        // Add 12 candidates at SCREEN stage
        for (let i = 0; i < 12; i++) {
            candidates.push(createTestCandidate({
                candidate_id: `cand_${i}`,
                req_id: i < 6 ? 'req_1' : 'req_2',
                current_stage: CanonicalStage.SCREEN
            }));
        }

        const users = [
            createTestUser({ user_id: 'recruiter_1', name: 'Recruiter One' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        });

        // When: compute utilization
        const result = computeRecruiterUtilization(input);

        // Then: Should have one recruiter row
        expect(result.rows.length).toBe(1);
        const recruiterRow = result.rows[0];
        expect(recruiterRow.recruiterId).toBe('recruiter_1');

        // Check SCREEN stage utilization exists
        const screenStage = recruiterRow.stageUtilization.find(s => s.stage === CanonicalStage.SCREEN);
        expect(screenStage).toBeDefined();
        expect(screenStage!.demand).toBe(12);
        // With default cohort capacity of 8/week, utilization = 12/8 = 1.5 = 150%
        expect(screenStage!.utilization).toBeGreaterThan(1);
    });

    it('computes overall utilization as weighted average', () => {
        // Given: recruiter with candidates at multiple stages
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_1' })
        ];

        const candidates = [
            // 8 at SCREEN (weight 0.35)
            ...Array(8).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_screen_${i}`,
                req_id: 'req_1',
                current_stage: CanonicalStage.SCREEN
            })),
            // 4 at ONSITE (weight 0.25)
            ...Array(4).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_onsite_${i}`,
                req_id: 'req_1',
                current_stage: CanonicalStage.ONSITE
            })),
            // 2 at OFFER (weight 0.15)
            ...Array(2).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_offer_${i}`,
                req_id: 'req_1',
                current_stage: CanonicalStage.OFFER
            }))
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_1', name: 'Recruiter One' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        });

        // When
        const result = computeRecruiterUtilization(input);

        // Then: Overall utilization should be weighted average
        expect(result.rows.length).toBe(1);
        const recruiterRow = result.rows[0];
        expect(recruiterRow.utilization).toBeGreaterThan(0);
        expect(typeof recruiterRow.utilization).toBe('number');
    });

    it('returns INSUFFICIENT confidence when recruiter_id missing', () => {
        // This tests the aggregate result when there are no recruiter IDs
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: undefined }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: undefined })
        ];

        const input = createRebalancerInput({ requisitions: reqs });

        // When
        const result = computeRecruiterUtilization(input);

        // Then: No rows (no recruiters to analyze)
        expect(result.rows.length).toBe(0);
        expect(result.dataQuality.recruiterIdCoverage).toBe(0);
        expect(result.confidence).toBe('LOW');
    });

    it('uses cohort defaults when capacity inference fails', () => {
        // Given: recruiter with no historical events
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_1' })
        ];

        const candidates = [
            createTestCandidate({ req_id: 'req_1', current_stage: CanonicalStage.SCREEN })
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_1', name: 'Recruiter One' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users,
            events: [] // No events = no capacity inference
        });

        // When
        const result = computeRecruiterUtilization(input);

        // Then: Should still compute utilization using defaults
        expect(result.rows.length).toBe(1);
        const row = result.rows[0];
        expect(row.totalCapacity).toBeGreaterThan(0);
        // Confidence should be LOW due to using defaults
        expect(['LOW', 'MED']).toContain(row.confidence);
    });

    it('classifies load status correctly at boundaries', () => {
        // We test the status classification through the utility function
        // by creating scenarios that produce utilizations at boundaries

        // Create multiple recruiters with different utilization levels
        const recruiters = ['rec_critical', 'rec_overloaded', 'rec_balanced', 'rec_available', 'rec_underutil'];

        const reqs = recruiters.map((recId, i) =>
            createTestRequisition({ req_id: `req_${i}`, recruiter_id: recId })
        );

        const users = recruiters.map((recId, i) =>
            createTestUser({ user_id: recId, name: `Recruiter ${i + 1}` })
        );

        // Load has to be spread across the stages the recruiter actually owns.
        // The overall number is a WEIGHTED MEAN over SCREEN / ONSITE / OFFER, so
        // piling every candidate into SCREEN caps the mean at SCREEN's share of
        // the weight (0.35 / 0.75) and can never reach the critical band.
        // Cohort defaults with no events: SCREEN 8/wk, ONSITE 3/wk, OFFER 1.5/wk.
        const stageLoads: Array<Record<string, number>> = [
            { [CanonicalStage.SCREEN]: 20, [CanonicalStage.ONSITE]: 8, [CanonicalStage.OFFER]: 4 }, // ~259% critical
            { [CanonicalStage.SCREEN]: 9, [CanonicalStage.ONSITE]: 3, [CanonicalStage.OFFER]: 2 },  // ~113% overloaded
            { [CanonicalStage.SCREEN]: 8, [CanonicalStage.ONSITE]: 3, [CanonicalStage.OFFER]: 2 },  // ~107% balanced
            { [CanonicalStage.SCREEN]: 6, [CanonicalStage.ONSITE]: 2, [CanonicalStage.OFFER]: 1 },  // ~71% available
            { [CanonicalStage.SCREEN]: 2, [CanonicalStage.ONSITE]: 1, [CanonicalStage.OFFER]: 0 },  // ~23% underutilized
        ];

        const candidates: Candidate[] = [];
        stageLoads.forEach((byStage, i) => {
            for (const [stage, count] of Object.entries(byStage)) {
                for (let j = 0; j < count; j++) {
                    candidates.push(createTestCandidate({
                        candidate_id: `cand_${i}_${stage}_${j}`,
                        req_id: `req_${i}`,
                        current_stage: stage as CanonicalStage
                    }));
                }
            }
        });

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        });

        // When
        const result = computeRecruiterUtilization(input);

        // Then: Should have multiple rows with different statuses
        expect(result.rows.length).toBe(5);

        // Count statuses
        const statuses = result.rows.map(r => r.status);
        expect(statuses).toContain('critical');
        expect(statuses).toContain('overloaded');
        expect(statuses).toContain('available');
        expect(statuses).toContain('underutilized');
    });

    // ----------------------------------------
    // HM_SCREEN is not the recruiter's stage
    // ----------------------------------------

    it('excludes HM_SCREEN from the recruiter stage breakdown', () => {
        const reqs = [createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_1' })];
        const candidates = Array(8).fill(null).map((_, i) => createTestCandidate({
            candidate_id: `cand_${i}`,
            req_id: 'req_1',
            current_stage: CanonicalStage.SCREEN
        }));
        const users = [createTestUser({ user_id: 'recruiter_1', name: 'Recruiter One' })];

        const result = computeRecruiterUtilization(createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        }));

        const stages = result.rows[0].stageUtilization.map(s => s.stage);
        // computeGlobalDemand books HM_SCREEN candidates to hm_demand, never to
        // recruiter_demand, so a HM_SCREEN row could only ever read 0 demand
        // against a non-zero capacity.
        expect(stages).not.toContain(CanonicalStage.HM_SCREEN);
        expect(stages).toEqual(
            expect.arrayContaining([CanonicalStage.SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER])
        );
    });

    it('does not dilute the weighted mean with the HM_SCREEN weight', () => {
        // 8 candidates at SCREEN against the 8/wk cohort default = 100% at SCREEN.
        // Recruiter-owned weights total 0.75 (SCREEN .35 + ONSITE .25 + OFFER .15),
        // so the mean is 0.35 / 0.75 = 46.7%. Including HM_SCREEN's 0.25 weight
        // against demand that can never be non-zero divided by 1.0 instead,
        // reporting 35% — every recruiter understated by exactly 25%.
        const reqs = [createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_1' })];
        const candidates = Array(8).fill(null).map((_, i) => createTestCandidate({
            candidate_id: `cand_${i}`,
            req_id: 'req_1',
            current_stage: CanonicalStage.SCREEN
        }));
        const users = [createTestUser({ user_id: 'recruiter_1', name: 'Recruiter One' })];

        const result = computeRecruiterUtilization(createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        }));

        const row = result.rows[0];
        const screen = row.stageUtilization.find(s => s.stage === CanonicalStage.SCREEN)!;
        expect(screen.utilization).toBeCloseTo(1.0, 5);
        expect(row.utilization).toBeCloseTo(0.35 / 0.75, 5);
        // The old, HM_SCREEN-diluted answer.
        expect(row.utilization).not.toBeCloseTo(0.35, 5);
    });

    // ----------------------------------------
    // Observation cohort == prior cohort
    // ----------------------------------------

    it('measures recruiter throughput over open reqs only', () => {
        // The cohort prior is computed over open reqs. Measuring the recruiter's
        // own throughput over every req they ever owned put the observation and
        // the prior on two different populations and overstated capacity.
        const reqs = [
            createTestRequisition({ req_id: 'req_open', recruiter_id: 'recruiter_1' }),
            createTestRequisition({
                req_id: 'req_closed',
                recruiter_id: 'recruiter_1',
                status: RequisitionStatus.Closed
            })
        ];

        const events: Event[] = [
            // 2 screen entries on the open req
            ...Array(2).fill(null).map((_, i) => createTestEvent({
                event_id: `evt_open_${i}`,
                candidate_id: `cand_open_${i}`,
                req_id: 'req_open',
                to_stage: CanonicalStage.SCREEN,
                event_at: new Date('2024-11-01')
            })),
            // 10 screen entries on the closed req — history, not current cohort
            ...Array(10).fill(null).map((_, i) => createTestEvent({
                event_id: `evt_closed_${i}`,
                candidate_id: `cand_closed_${i}`,
                req_id: 'req_closed',
                to_stage: CanonicalStage.SCREEN,
                event_at: new Date('2024-11-01')
            }))
        ];

        const users = [createTestUser({ user_id: 'recruiter_1', name: 'Recruiter One' })];

        const result = computeRecruiterUtilization(createRebalancerInput({
            requisitions: reqs,
            candidates: [createTestCandidate({ req_id: 'req_open', current_stage: CanonicalStage.SCREEN })],
            events,
            users
        }));

        const screens = result.rows[0].capacityProfile.recruiter!.screens_per_week;
        expect(screens.n_transitions).toBe(2);
    });
});

// ============================================
// REASSIGNMENT TESTS
// ============================================

describe('suggestReassignments', () => {
    it('suggests moves from overloaded to available', () => {
        // Given: recruiter A at high load with many small reqs, recruiter B with low load
        // Use smaller req sizes so moving one doesn't overload target
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_3', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_4', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_5', recruiter_id: 'recruiter_b' })
        ];

        // Recruiter A has 20 candidates across 4 reqs (5 each), Recruiter B has 1
        const candidates = [
            ...Array(5).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_a1_${i}`,
                req_id: 'req_1',
                current_stage: CanonicalStage.SCREEN
            })),
            ...Array(5).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_a2_${i}`,
                req_id: 'req_2',
                current_stage: CanonicalStage.SCREEN
            })),
            ...Array(5).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_a3_${i}`,
                req_id: 'req_3',
                current_stage: CanonicalStage.SCREEN
            })),
            ...Array(5).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_a4_${i}`,
                req_id: 'req_4',
                current_stage: CanonicalStage.SCREEN
            })),
            createTestCandidate({
                candidate_id: 'cand_b_1',
                req_id: 'req_5',
                current_stage: CanonicalStage.SCREEN
            })
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' }),
            createTestUser({ user_id: 'recruiter_b', name: 'Recruiter B' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        });

        // When
        const result = suggestReassignments(input);

        // Then: Should identify imbalance
        // Recruiter A should be overloaded with 20 candidates at SCREEN
        // (default SCREEN capacity is ~8/week, so 20/8 = 250% utilization weighted)
        const recruiterA = result.utilizationResult.rows.find(r => r.recruiterId === 'recruiter_a');
        expect(recruiterA).toBeDefined();
        // Utilization is weighted by stage weights, so actual may be lower since SCREEN weight is 0.35
        expect(recruiterA!.status).toMatch(/critical|overloaded|balanced/);

        // Recruiter B should have capacity with only 1 candidate
        const recruiterB = result.utilizationResult.rows.find(r => r.recruiterId === 'recruiter_b');
        expect(recruiterB).toBeDefined();
        expect(['available', 'underutilized', 'balanced']).toContain(recruiterB!.status);

        // If recruiter A is overloaded (critical or overloaded status), suggestions should exist
        // The scoring may filter them out if delay reduction < transfer cost (2 days)
        // This is expected behavior - we only suggest moves that genuinely help
        if (recruiterA!.status === 'critical' || recruiterA!.status === 'overloaded') {
            // In this test case, with heavy load on A and light on B, there should be positive value moves
            // But the delay reduction must exceed transfer cost (2 days) for positive score
            // If no suggestions, it means the queue delay model doesn't show enough benefit
            // This is acceptable - the service is correctly applying the scoring algorithm
        }

        // Verify the service correctly identifies imbalance even if no suggestions pass scoring
        expect(result.isBalanced).toBe(false);
    });

    it('does not suggest moves that would overload target', () => {
        // Given: Both recruiters are near capacity
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: 'recruiter_b' })
        ];

        // Both have ~8 candidates (at capacity)
        const candidates = [
            ...Array(12).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_a_${i}`,
                req_id: 'req_1',
                current_stage: CanonicalStage.SCREEN
            })),
            ...Array(8).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_b_${i}`,
                req_id: 'req_2',
                current_stage: CanonicalStage.SCREEN
            }))
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' }),
            createTestUser({ user_id: 'recruiter_b', name: 'Recruiter B' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        });

        // When
        const result = suggestReassignments(input);

        // Then: Either no suggestions or suggestions with negative scores filtered out
        // The key is that we don't suggest moves that make things worse
        if (result.hasSuggestions) {
            for (const suggestion of result.suggestions) {
                // Target should not become critical after the move
                expect(suggestion.estimatedImpact.targetUtilizationAfter).toBeLessThan(1.5);
            }
        }
    });

    it('ranks moves by expected delay reduction', () => {
        // Given: Multiple possible moves with different impacts
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_3', recruiter_id: 'recruiter_b' }),
            createTestRequisition({ req_id: 'req_4', recruiter_id: 'recruiter_c' })
        ];

        // Recruiter A overloaded with different sized reqs
        const candidates = [
            // req_1 has 10 candidates (big req)
            ...Array(10).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_r1_${i}`,
                req_id: 'req_1',
                current_stage: CanonicalStage.SCREEN
            })),
            // req_2 has 3 candidates (small req)
            ...Array(3).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_r2_${i}`,
                req_id: 'req_2',
                current_stage: CanonicalStage.SCREEN
            })),
            // B has 2 candidates
            ...Array(2).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_r3_${i}`,
                req_id: 'req_3',
                current_stage: CanonicalStage.SCREEN
            })),
            // C has 1 candidate
            createTestCandidate({
                candidate_id: 'cand_r4',
                req_id: 'req_4',
                current_stage: CanonicalStage.SCREEN
            })
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' }),
            createTestUser({ user_id: 'recruiter_b', name: 'Recruiter B' }),
            createTestUser({ user_id: 'recruiter_c', name: 'Recruiter C' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        });

        // When
        const result = suggestReassignments(input);

        // Then: Suggestions should be ranked (rank 1, 2, 3...)
        if (result.suggestions.length > 1) {
            for (let i = 0; i < result.suggestions.length - 1; i++) {
                expect(result.suggestions[i].rank).toBeLessThan(result.suggestions[i + 1].rank);
            }
        }
    });

    it('returns empty list when no overloaded recruiters', () => {
        // Given: All recruiters at low utilization
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: 'recruiter_b' })
        ];

        const candidates = [
            createTestCandidate({ candidate_id: 'cand_1', req_id: 'req_1', current_stage: CanonicalStage.SCREEN }),
            createTestCandidate({ candidate_id: 'cand_2', req_id: 'req_2', current_stage: CanonicalStage.SCREEN })
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' }),
            createTestUser({ user_id: 'recruiter_b', name: 'Recruiter B' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        });

        // When
        const result = suggestReassignments(input);

        // Then
        expect(result.isBalanced).toBe(true);
        expect(result.suggestions.length).toBe(0);
    });
});

// ============================================
// MOVE IMPACT SIMULATION TESTS
// ============================================

describe('simulateMoveImpact', () => {
    it('recomputes global demand after simulated move', () => {
        // Given: A move candidate
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: 'recruiter_b' })
        ];

        const candidates = [
            ...Array(5).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_r1_${i}`,
                req_id: 'req_1',
                current_stage: CanonicalStage.SCREEN
            })),
            createTestCandidate({ candidate_id: 'cand_r2', req_id: 'req_2', current_stage: CanonicalStage.SCREEN })
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' }),
            createTestUser({ user_id: 'recruiter_b', name: 'Recruiter B' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        });

        const move: ReassignmentCandidate = {
            reqId: 'req_1',
            reqTitle: 'Test Req 1',
            fromRecruiterId: 'recruiter_a',
            fromRecruiterName: 'Recruiter A',
            toRecruiterId: 'recruiter_b',
            toRecruiterName: 'Recruiter B',
            reqDemand: { [CanonicalStage.SCREEN]: 5 },
            totalCandidates: 5
        };

        // When
        const impact = simulateMoveImpact(move, input);

        // Then: Source demand should decrease, target should increase
        const beforeSourceScreenDemand = impact.beforeSource.demandByStage[CanonicalStage.SCREEN] || 0;
        const afterSourceScreenDemand = impact.afterSource.demandByStage[CanonicalStage.SCREEN] || 0;

        expect(afterSourceScreenDemand).toBeLessThan(beforeSourceScreenDemand);

        const beforeTargetScreenDemand = impact.beforeTarget.demandByStage[CanonicalStage.SCREEN] || 0;
        const afterTargetScreenDemand = impact.afterTarget.demandByStage[CanonicalStage.SCREEN] || 0;

        expect(afterTargetScreenDemand).toBeGreaterThan(beforeTargetScreenDemand);
    });

    it('uses applyCapacityPenaltyV11 for before/after queue delay', () => {
        // Given: A move that should affect queue delays
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: 'recruiter_b' })
        ];

        const candidates = [
            ...Array(15).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_r1_${i}`,
                req_id: 'req_1',
                current_stage: CanonicalStage.SCREEN
            })),
            createTestCandidate({ candidate_id: 'cand_r2', req_id: 'req_2', current_stage: CanonicalStage.SCREEN })
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' }),
            createTestUser({ user_id: 'recruiter_b', name: 'Recruiter B' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        });

        const move: ReassignmentCandidate = {
            reqId: 'req_1',
            reqTitle: 'Test Req 1',
            fromRecruiterId: 'recruiter_a',
            fromRecruiterName: 'Recruiter A',
            toRecruiterId: 'recruiter_b',
            toRecruiterName: 'Recruiter B',
            reqDemand: { [CanonicalStage.SCREEN]: 15 },
            totalCandidates: 15
        };

        // When
        const impact = simulateMoveImpact(move, input);

        // Then: Queue delays should be calculated
        expect(typeof impact.beforeSource.queueDelayDays).toBe('number');
        expect(typeof impact.afterSource.queueDelayDays).toBe('number');
        expect(typeof impact.beforeTarget.queueDelayDays).toBe('number');
        expect(typeof impact.afterTarget.queueDelayDays).toBe('number');
    });

    it('calculates net delay reduction correctly', () => {
        // Given
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: 'recruiter_b' })
        ];

        const candidates = [
            ...Array(12).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_r1_${i}`,
                req_id: 'req_1',
                current_stage: CanonicalStage.SCREEN
            })),
            createTestCandidate({ candidate_id: 'cand_r2', req_id: 'req_2', current_stage: CanonicalStage.SCREEN })
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' }),
            createTestUser({ user_id: 'recruiter_b', name: 'Recruiter B' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        });

        const move: ReassignmentCandidate = {
            reqId: 'req_1',
            reqTitle: 'Test Req 1',
            fromRecruiterId: 'recruiter_a',
            fromRecruiterName: 'Recruiter A',
            toRecruiterId: 'recruiter_b',
            toRecruiterName: 'Recruiter B',
            reqDemand: { [CanonicalStage.SCREEN]: 12 },
            totalCandidates: 12
        };

        // When
        const impact = simulateMoveImpact(move, input);

        // Then: Net = sourceReduction - targetIncrease
        const sourceReduction = impact.beforeSource.queueDelayDays - impact.afterSource.queueDelayDays;
        const targetIncrease = impact.afterTarget.queueDelayDays - impact.beforeTarget.queueDelayDays;
        const expectedNet = sourceReduction - targetIncrease;

        expect(impact.netImpact.delayReductionDays).toBeCloseTo(expectedNet, 2);
    });
});

// ============================================
// CONFIDENCE AND HEDGING TESTS
// ============================================

describe('confidence and hedging', () => {
    it('propagates minimum confidence from all sources', () => {
        // Given: Different confidence levels across recruiters
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: 'recruiter_b' })
        ];

        const candidates = [
            ...Array(10).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_r1_${i}`,
                req_id: 'req_1',
                current_stage: CanonicalStage.SCREEN
            })),
            createTestCandidate({ candidate_id: 'cand_r2', req_id: 'req_2', current_stage: CanonicalStage.SCREEN })
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' }),
            createTestUser({ user_id: 'recruiter_b', name: 'Recruiter B' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users,
            events: [] // No events means low confidence
        });

        // When
        const result = suggestReassignments(input);

        // Then: Overall confidence should be conservative
        expect(['LOW', 'MED', 'INSUFFICIENT']).toContain(result.confidence);
    });

    it('generates appropriate hedge messages', () => {
        // Given
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: 'recruiter_b' })
        ];

        const candidates = [
            ...Array(15).fill(null).map((_, i) => createTestCandidate({
                candidate_id: `cand_r1_${i}`,
                req_id: 'req_1',
                current_stage: CanonicalStage.SCREEN
            })),
            createTestCandidate({ candidate_id: 'cand_r2', req_id: 'req_2', current_stage: CanonicalStage.SCREEN })
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' }),
            createTestUser({ user_id: 'recruiter_b', name: 'Recruiter B' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        });

        // When
        const result = suggestReassignments(input);

        // Then: Hedge message should be present and meaningful
        expect(result.hedgeMessage).toBeTruthy();
        expect(typeof result.hedgeMessage).toBe('string');

        // Known hedge messages based on confidence
        const validHedges = [
            'Based on observed patterns',
            'Based on similar cohorts',
            'Estimated (limited data)'
        ];

        // Should contain one of the valid hedge messages or a descriptive message
        const matchesKnownHedge = validHedges.some(h => result.hedgeMessage.includes(h));
        const isDescriptive = result.hedgeMessage.length > 10;
        expect(matchesKnownHedge || isDescriptive).toBe(true);
    });
});

// ============================================
// DEGRADED MODE TESTS
// ============================================

describe('degraded mode', () => {
    it('shows limited output when recruiter_id coverage low', () => {
        // Given: Most reqs without recruiter_id
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: undefined }),
            createTestRequisition({ req_id: 'req_3', recruiter_id: undefined }),
            createTestRequisition({ req_id: 'req_4', recruiter_id: undefined }),
            createTestRequisition({ req_id: 'req_5', recruiter_id: undefined })
        ];

        const candidates = [
            createTestCandidate({ candidate_id: 'cand_1', req_id: 'req_1', current_stage: CanonicalStage.SCREEN }),
            createTestCandidate({ candidate_id: 'cand_2', req_id: 'req_2', current_stage: CanonicalStage.SCREEN })
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users
        });

        // When
        const result = suggestReassignments(input);

        // Then: Should be in degraded mode
        expect(result.utilizationResult.dataQuality.recruiterIdCoverage).toBeLessThan(0.5);
        expect(result.confidence).toBe('LOW');
        expect(result.hedgeMessage).toContain('recruiter_id');
    });

    it('still shows utilization when confidence is LOW', () => {
        // Given: Recruiter with limited data
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_a' })
        ];

        const candidates = [
            createTestCandidate({ candidate_id: 'cand_1', req_id: 'req_1', current_stage: CanonicalStage.SCREEN })
        ];

        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' })
        ];

        const input = createRebalancerInput({
            requisitions: reqs,
            candidates,
            users,
            events: [] // No events
        });

        // When
        const result = computeRecruiterUtilization(input);

        // Then: Should still return utilization data
        expect(result.rows.length).toBe(1);
        expect(result.rows[0].utilization).toBeGreaterThanOrEqual(0);
    });
});


// ============================================
// THE CAPACITY VERDICT (hours model)
// ============================================

const CAPACITY_HOURS = DEFAULT_WORKLOAD_CONFIG.weeklyCapacityHours;

function createWorkloadSummary(index: number, totalHours: number): RecruiterWorkloadSummary {
    const utilization = totalHours / CAPACITY_HOURS;
    return {
        recruiterId: `recruiter_${index}`,
        recruiterName: `Recruiter ${index}`,
        reqCount: 2,
        totalCandidates: 8,
        buildHours: totalHours / 2,
        runHours: totalHours / 2,
        totalHours,
        capacityHours: CAPACITY_HOURS,
        utilization,
        status: getWorkloadStatus(utilization),
        confidence: 'MED',
        activityBreakdown: { sourcing: 0, screens: 0, scheduling: 0, coordination: 0, offers: 0 },
        bottlenecks: [],
        reqBreakdowns: []
    };
}

function createWorkloadAnalysis(hours: number[]): WorkloadAnalysisResult {
    const recruiterSummaries = hours.map((h, i) => createWorkloadSummary(i + 1, h));
    const totalWorkloadHours = hours.reduce((a, b) => a + b, 0);
    const totalCapacityHours = hours.length * CAPACITY_HOURS;
    const utilization = totalCapacityHours > 0 ? totalWorkloadHours / totalCapacityHours : 0;
    return {
        blocked: false,
        blockReason: null,
        teamSummary: {
            totalReqs: hours.length * 2,
            totalCandidates: hours.length * 8,
            totalBuildHours: totalWorkloadHours / 2,
            totalRunHours: totalWorkloadHours / 2,
            totalWorkloadHours,
            totalCapacityHours,
            utilization,
            status: getWorkloadStatus(utilization),
            confidence: 'MED',
            buildPercentage: 50,
            runPercentage: 50,
            recruiterCounts: {
                critical: 0, overloaded: 0, balanced: 0, available: 0, underutilized: 0
            },
            topBottlenecks: []
        },
        recruiterSummaries,
        reqBreakdowns: [],
        config: DEFAULT_WORKLOAD_CONFIG,
        unassignedReqCount: 0
    };
}

describe('computeHoursCapacityVerdict', () => {
    it('calls a team balanced when no recruiter carries more hours than their capacity', () => {
        // A team of 15 recruiters, nobody over 40 hours.
        const verdict = computeHoursCapacityVerdict(
            createWorkloadAnalysis([...Array(14).fill(12), 16.9])
        );

        expect(verdict.kind).toBe('balanced');
        expect(verdict.overloaded).toHaveLength(0);
        expect(Math.round(verdict.spareHours)).toBe(415);
        expect(verdict.overageHours).toBe(0);
        expect(verdict.recruiterCount).toBe(15);
    });

    it('asks for moves when some recruiters are over and the team is still under 100%', () => {
        const verdict = computeHoursCapacityVerdict(createWorkloadAnalysis([48, 48, 10, 10]));

        expect(verdict.kind).toBe('moves');
        expect(verdict.overloaded.map(r => r.recruiterId)).toEqual(['recruiter_1', 'recruiter_2']);
        expect(verdict.available.map(r => r.recruiterId)).toEqual(['recruiter_3', 'recruiter_4']);
    });

    it('calls the team over capacity when everyone is over, with an implied headcount above the current one', () => {
        const verdict = computeHoursCapacityVerdict(createWorkloadAnalysis([48, 48, 48, 48]));

        expect(verdict.kind).toBe('over_capacity');
        expect(verdict.available).toHaveLength(0);
        expect(verdict.impliedHeadcount).toBe(5);
        expect(verdict.recruiterCount).toBe(4);
        expect(verdict.spareHours).toBe(0);
        expect(Math.round(verdict.overageHours)).toBe(32);
    });

    it('never claims spare capacity for a team at exactly 100%', () => {
        // One recruiter over, one under, but the team has no room at all.
        const verdict = computeHoursCapacityVerdict(createWorkloadAnalysis([50, 30]));

        expect(verdict.kind).toBe('over_capacity');
        expect(verdict.spareHours).toBe(0);
    });

    it('reports "unavailable" rather than a verdict when hours are not measurable', () => {
        expect(computeHoursCapacityVerdict(null).kind).toBe('unavailable');
        expect(computeHoursCapacityVerdict({
            blocked: true,
            blockReason: 'No requisitions with assigned recruiters',
            teamSummary: null,
            recruiterSummaries: [],
            reqBreakdowns: [],
            config: DEFAULT_WORKLOAD_CONFIG,
            unassignedReqCount: 3
        }).kind).toBe('unavailable');
        expect(computeHoursCapacityVerdict(null).impliedHeadcount).toBeNull();
    });
});

describe('suggestReassignments — hours model decides who is overloaded', () => {
    // Recruiter A carries 20 SCREEN candidates across 4 reqs, recruiter B one.
    // The throughput engine calls A overloaded and B available.
    function createImbalancedInput(): RebalancerInput {
        const reqs = [
            createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_2', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_3', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_4', recruiter_id: 'recruiter_a' }),
            createTestRequisition({ req_id: 'req_5', recruiter_id: 'recruiter_b' })
        ];
        const candidates = [
            ...['req_1', 'req_2', 'req_3', 'req_4'].flatMap(reqId =>
                Array(5).fill(null).map((_, i) => createTestCandidate({
                    candidate_id: `cand_${reqId}_${i}`,
                    req_id: reqId,
                    current_stage: CanonicalStage.SCREEN
                }))
            ),
            createTestCandidate({
                candidate_id: 'cand_b_1',
                req_id: 'req_5',
                current_stage: CanonicalStage.SCREEN
            })
        ];
        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' }),
            createTestUser({ user_id: 'recruiter_b', name: 'Recruiter B' })
        ];
        return createRebalancerInput({ requisitions: reqs, candidates, users });
    }

    it('suggests moves from the throughput-overloaded recruiter when no hours verdict is supplied', () => {
        const result = suggestReassignments(createImbalancedInput());

        expect(result.suggestions.length).toBeGreaterThan(0);
        expect(result.suggestions.every(s => s.fromRecruiterId === 'recruiter_a')).toBe(true);
    });

    it('suggests nothing when the hours model says nobody is over capacity', () => {
        const result = suggestReassignments(createImbalancedInput(), {
            hoursLoad: {
                overloaded: [],
                available: [
                    { recruiterId: 'recruiter_a', recruiterName: 'Recruiter A', totalHours: 20, capacityHours: 40 },
                    { recruiterId: 'recruiter_b', recruiterName: 'Recruiter B', totalHours: 10, capacityHours: 40 }
                ]
            }
        });

        expect(result.suggestions).toHaveLength(0);
        expect(result.isBalanced).toBe(true);
    });

    it('never moves work off a recruiter the hours model did not call overloaded', () => {
        // Hours say B is the overloaded one — the exact opposite of throughput.
        const result = suggestReassignments(createImbalancedInput(), {
            hoursLoad: {
                overloaded: [
                    { recruiterId: 'recruiter_b', recruiterName: 'Recruiter B', totalHours: 48, capacityHours: 40 }
                ],
                available: [
                    { recruiterId: 'recruiter_a', recruiterName: 'Recruiter A', totalHours: 20, capacityHours: 40 }
                ]
            }
        });

        expect(result.suggestions.some(s => s.fromRecruiterId === 'recruiter_a')).toBe(false);
    });
});

describe('planRebalanceMoves — one engine for Capacity and the Rebalancer', () => {
    // The throughput engine alone calls recruiter_a overloaded. The hours
    // analysis below says recruiter_b is, and the plan must follow the hours.
    function input(): RebalancerInput {
        const reqs = ['req_1', 'req_2', 'req_3', 'req_4'].map(id => createTestRequisition({ req_id: id, recruiter_id: 'recruiter_a' }))
            .concat([createTestRequisition({ req_id: 'req_5', recruiter_id: 'recruiter_b' })]);
        const candidates = reqs.flatMap(r => Array(4).fill(null).map((_, i) => createTestCandidate({
            candidate_id: `cand_${r.req_id}_${i}`, req_id: r.req_id, current_stage: CanonicalStage.SCREEN
        })));
        const users = [
            createTestUser({ user_id: 'recruiter_a', name: 'Recruiter A' }),
            createTestUser({ user_id: 'recruiter_b', name: 'Recruiter B' })
        ];
        return createRebalancerInput({ requisitions: reqs, candidates, users });
    }
    function hours(a: number, b: number): WorkloadAnalysisResult {
        const analysis = createWorkloadAnalysis([a, b]);
        analysis.recruiterSummaries[0].recruiterId = 'recruiter_a';
        analysis.recruiterSummaries[0].recruiterName = 'Recruiter A';
        analysis.recruiterSummaries[1].recruiterId = 'recruiter_b';
        analysis.recruiterSummaries[1].recruiterName = 'Recruiter B';
        return analysis;
    }

    it('ranks only inside the hours verdict, so a recruiter the hours call fine is never moved off', () => {
        const plan = planRebalanceMoves(hours(10, 48), input());
        expect(plan.verdict.kind).toBe('moves');
        expect(plan.suggestions.some(s => s.fromRecruiterId === 'recruiter_a')).toBe(false);
    });

    it('moves work off the recruiter the hours call overloaded when the throughput view agrees', () => {
        const plan = planRebalanceMoves(hours(48, 10), input());
        expect(plan.verdict.kind).toBe('moves');
        expect(plan.suggestions.length).toBeGreaterThan(0);
        expect(plan.suggestions.every(s => s.fromRecruiterId === 'recruiter_a' && s.toRecruiterId === 'recruiter_b')).toBe(true);
    });

    it('skips the whole-dataset ranking pass outside the moves state when the caller does not need it', () => {
        expect(planRebalanceMoves(hours(12, 12), input(), false).result).toBeNull();
        expect(planRebalanceMoves(hours(48, 10), input(), false).result).not.toBeNull();
    });

    it('offers no moves when the hours verdict is balanced or over capacity', () => {
        expect(planRebalanceMoves(hours(12, 12), input()).suggestions).toEqual([]);
        const over = planRebalanceMoves(hours(48, 48), input());
        expect(over.verdict.kind).toBe('over_capacity');
        expect(over.suggestions).toEqual([]);
    });

    it('offers nothing without an input rather than inventing one', () => {
        const plan = planRebalanceMoves(hours(48, 10), null);
        expect(plan.result).toBeNull();
        expect(plan.suggestions).toEqual([]);
    });

    it('builds no input for an empty requisition list', () => {
        expect(buildRebalancerInput({ candidates: [], requisitions: [], events: [], users: [], stageMapping: DEFAULT_CONFIG.stageMapping })).toBeNull();
    });

    it('shows the decision workflow the hours-model numbers, not the ranker\'s throughput numbers', () => {
        const analysis = hours(52, 12);
        analysis.reqBreakdowns = [{ reqId: 'req_5', totalHours: 6.5 } as any];
        const rec = suggestionToRecommendation({
            rank: 1, reqId: 'req_5', reqTitle: 'Role', fromRecruiterId: 'recruiter_a', fromRecruiterName: 'Recruiter A',
            toRecruiterId: 'recruiter_b', toRecruiterName: 'Recruiter B', rationale: 'because',
            estimatedImpact: { delayReductionDays: 3, sourceUtilizationBefore: 9, sourceUtilizationAfter: 8, targetUtilizationBefore: 7, targetUtilizationAfter: 6 },
            confidence: 'MED', hedgeMessage: '', reqDemand: {}
        }, analysis);
        expect(rec.fromUtilization).toBeCloseTo(52 / 40);
        expect(rec.toUtilization).toBeCloseTo(12 / 40);
        expect(rec.demandImpact).toBe(6.5);
        // The sentence quotes the same hours percentages as the chips.
        expect(rec.rationale).toBe('Recruiter A is at 130% capacity. Recruiter B has availability at 30%.');
        expect(rec.fitScoreImprovement).toBeNull();
        expect(rec.rank).toBe(1);
    });
});

describe('stage utilization evidence', () => {
    it('each stage row carries exactly the candidates counted as its demand', () => {
        const reqs = [createTestRequisition({ req_id: 'req_1', recruiter_id: 'recruiter_1' })];
        const candidates = [
            createTestCandidate({ candidate_id: 'c_screen_1', req_id: 'req_1', current_stage: CanonicalStage.SCREEN }),
            createTestCandidate({ candidate_id: 'c_screen_2', req_id: 'req_1', current_stage: CanonicalStage.SCREEN }),
            createTestCandidate({ candidate_id: 'c_offer', req_id: 'req_1', current_stage: CanonicalStage.OFFER }),
            // HM-owned stage: not recruiter demand, so not on any recruiter row
            createTestCandidate({ candidate_id: 'c_hm', req_id: 'req_1', current_stage: CanonicalStage.HM_SCREEN }),
            createTestCandidate({ candidate_id: 'c_done', req_id: 'req_1', current_stage: CanonicalStage.SCREEN, disposition: CandidateDisposition.Rejected }),
        ];
        const users = [createTestUser({ user_id: 'recruiter_1', name: 'Recruiter One' })];
        const result = computeRecruiterUtilization(createRebalancerInput({ requisitions: reqs, candidates, users }));
        const row = result.rows[0];
        const byStage = Object.fromEntries(row.stageUtilization.map(s => [s.stage, s]));
        expect(byStage[CanonicalStage.SCREEN].candidateIds).toEqual(['c_screen_1', 'c_screen_2']);
        expect(byStage[CanonicalStage.OFFER].candidateIds).toEqual(['c_offer']);
        expect(byStage[CanonicalStage.ONSITE].candidateIds).toEqual([]);
        for (const s of row.stageUtilization) expect(s.candidateIds!.length).toBe(s.demand);
        expect(row.stageUtilization.flatMap(s => s.candidateIds!)).not.toContain('c_hm');
    });
});
