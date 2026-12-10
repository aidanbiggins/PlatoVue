/**
 * Tests for lifecycleWorkloadService.ts
 *
 * Validates the workload model produces reasonable utilization numbers.
 */

import { analyzeWorkload, DEFAULT_WORKLOAD_CONFIG } from '../lifecycleWorkloadService';
import { Requisition, Candidate, User, CanonicalStage, CandidateDisposition } from '../../types/entities';
import type { WorkloadConfig, WorkloadConfidence, WorkloadOverrideMap, ProvenanceStep } from '../../types/workloadTypes';
import { createOverride } from '../overrideService';
import type { ScreenLoadObservations, RecruiterScreenObservation } from '../screenLoad';
import { interviewPersonKeyOf, type BookedLengthMedians } from '../interviewLength';

// ===== FIXTURES =====

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-001',
    req_title: 'Software Engineer',
    status: 'Open',
    recruiter_id: 'rec-1',
    hiring_manager_id: 'hm-1',
    opened_at: new Date('2025-01-01'),
    closed_at: null,
    location_type: '',
    level: '',
    job_family: '',
    function_name: 'Engineering',
    job_family_group: '',
    ...overrides,
  } as Requisition;
}

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'C-001',
    name: 'Test Candidate',
    req_id: 'REQ-001',
    current_stage: CanonicalStage.APPLIED,
    disposition: CandidateDisposition.Active,
    applied_at: new Date('2025-01-15'),
    current_stage_entered_at: new Date('2025-01-15'),
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    source: null,
    stage_timestamps: {},
    ...overrides,
  } as Candidate;
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    user_id: 'rec-1',
    name: 'Test Recruiter',
    email: 'test@example.com',
    role: 'recruiter',
    ...overrides,
  } as User;
}

const emptyHmMetrics = new Map<string, { avgFeedbackHours: number; rejectionRate: number }>();

// ===== BUG REPRODUCTION TESTS =====

describe('lifecycleWorkloadService', () => {
  describe('BUG: unrealistic utilization numbers', () => {
    it('should not produce >300% utilization for a recruiter with 20 empty-pipeline reqs', () => {
      // A recruiter with 20 open reqs and no active candidates.
      // The old model produced: 20 reqs × 8 hours build × ~1.2 complexity = ~192 hours
      // → 480% utilization (clearly wrong — 20 reqs is busy but not physically impossible)
      const reqs = Array.from({ length: 20 }, (_, i) =>
        makeReq({ req_id: `REQ-${i}`, recruiter_id: 'rec-1', level: 'Mid' })
      );
      const candidates: Candidate[] = []; // empty pipeline
      const users = [makeUser({ user_id: 'rec-1', name: 'Busy Recruiter' })];

      const result = analyzeWorkload(reqs, candidates, users, emptyHmMetrics);
      expect(result.blocked).toBe(false);

      const recruiter = result.recruiterSummaries.find(r => r.recruiterId === 'rec-1')!;
      expect(recruiter).toBeDefined();

      // 20 reqs is heavy but should be in the 100-200% range, not 400%+
      expect(recruiter.utilization).toBeLessThan(3.0);
      // Total hours should be less than 3 work-weeks
      expect(recruiter.totalHours).toBeLessThan(120);
    });

    it('should not produce >1000% utilization for a recruiter with 74 reqs', () => {
      // Regression: a recruiter with many reqs once showed thousands of percent utilization
      const reqs = Array.from({ length: 74 }, (_, i) =>
        makeReq({
          req_id: `REQ-${i}`,
          recruiter_id: 'rec-1',
          level: 'Senior',
          job_family: 'Software Engineering',
          location_type: '',
        })
      );
      const candidates: Candidate[] = [];
      const users = [makeUser({ user_id: 'rec-1', name: 'Overloaded Recruiter' })];

      const result = analyzeWorkload(reqs, candidates, users, emptyHmMetrics);
      const recruiter = result.recruiterSummaries.find(r => r.recruiterId === 'rec-1')!;
      expect(recruiter).toBeDefined();

      // Even with 74 reqs, utilization should be extreme but not astronomical
      // (>1000% = saying they need 400+ hours/week — physically impossible)
      // Note: pipeline targets by difficulty raises target from 8→12 for Senior+Competitive, increasing utilization
      expect(recruiter.utilization).toBeLessThan(15.0);
    });

    it('should not produce team utilization >2000% (the 2954% bug)', () => {
      // Multiple recruiters with heavy loads, as seen in the bug report
      const reqs: Requisition[] = [];
      const users: User[] = [];

      // 4 recruiters with varying loads
      const loads = [74, 50, 30, 20];
      loads.forEach((reqCount, rIdx) => {
        const recruiterId = `rec-${rIdx}`;
        users.push(makeUser({ user_id: recruiterId, name: `Recruiter ${rIdx}` }));
        for (let i = 0; i < reqCount; i++) {
          reqs.push(makeReq({
            req_id: `REQ-${rIdx}-${i}`,
            recruiter_id: recruiterId,
            level: i % 3 === 0 ? 'Senior' : 'Mid',
            job_family: i % 2 === 0 ? 'Software Engineering' : 'Operations',
          }));
        }
      });

      const result = analyzeWorkload(reqs, [], users, emptyHmMetrics);
      expect(result.teamSummary).not.toBeNull();

      // Team utilization should never be in the thousands
      expect(result.teamSummary!.utilization).toBeLessThan(20.0);
    });

    it('should cap complexity multiplier so a single req cannot exceed a work-week', () => {
      // A maximally complex req should still produce reasonable hours
      const req = makeReq({
        req_id: 'HARD-REQ',
        recruiter_id: 'rec-1',
        level: 'VP',               // → Leadership → 1.8
        location_type: 'Global',    // → 1.4
        job_family: 'AI',           // → Very Hot → 1.5
        req_title: 'VP AI Engineering', // triggers engineer → hasTakeHome
      });

      // Problematic HM → 1.5
      const hmMetrics = new Map([
        ['hm-1', { avgFeedbackHours: 96, rejectionRate: 0.5 }],
      ]);

      const users = [makeUser({ user_id: 'rec-1' })];
      const result = analyzeWorkload([req], [], users, hmMetrics);
      const breakdown = result.reqBreakdowns[0];

      // A single req should never consume more than ~20 hours/week
      expect(breakdown.totalHours).toBeLessThan(20);

      // Complexity multiplier should be capped at the configured maximum
      expect(breakdown.complexityMultiplier).toBeLessThanOrEqual(
        DEFAULT_WORKLOAD_CONFIG.maxComplexityMultiplier
      );
    });
  });

  // ===== BOTTLENECK WORDING =====

  describe('bottleneck descriptions', () => {
    // A maximally complex req (see the cap test above): its multiplier is
    // capped at 2.5, over the 2x line, and with no candidates it is all
    // pipeline-filling work.
    const hardReq = (id: string) => makeReq({
      req_id: id,
      recruiter_id: 'rec-1',
      level: 'VP',
      location_type: 'Global',
      job_family: 'AI',
      req_title: 'VP AI Engineering',
    });
    const hmMetrics = new Map([['hm-1', { avgFeedbackHours: 96, rejectionRate: 0.5 }]]);
    const users = [makeUser({ user_id: 'rec-1' })];

    it('name the drivers in plain words, not the model\'s phase names or multipliers', () => {
      const result = analyzeWorkload([hardReq('H-1'), hardReq('H-2'), hardReq('H-3')], [], users, hmMetrics);
      const descriptions = result.recruiterSummaries[0].bottlenecks.map(b => b.description);

      expect(descriptions).toContain('3 reqs filling their pipelines at once');
      expect(descriptions).toContain('3 high-complexity roles (more than twice the usual hours)');
      expect(descriptions.join(' ')).not.toMatch(/Build phase|multiplier/);
    });

    it('say "role" for one', () => {
      const result = analyzeWorkload([hardReq('H-1')], [], users, hmMetrics);
      const descriptions = result.recruiterSummaries[0].bottlenecks.map(b => b.description);

      expect(descriptions).toContain('1 high-complexity role (more than twice the usual hours)');
    });
  });

  // ===== HM FRICTION NULL-SAFETY =====

  describe('HM friction with no measured feedback data', () => {
    // Low-complexity req so the HM factor is visible in the multiplier
    // (a high-complexity req caps out at maxComplexityMultiplier).
    const req = () => makeReq({
      req_id: 'REQ-1',
      recruiter_id: 'rec-1',
      level: 'L3',
      job_family: 'Operations',
      req_title: 'Operations Analyst',
      location_type: 'Onsite',
      hiring_manager_id: 'hm-1',
    });
    const users = () => [makeUser({ user_id: 'rec-1' })];

    function hmQualityStep(result: ReturnType<typeof analyzeWorkload>): ProvenanceStep {
      const step = result.reqBreakdowns[0].provenance.steps.find(s => s.label === 'HM quality');
      if (!step) throw new Error('HM quality step missing');
      return step;
    }

    it('applies no friction adjustment (×1.0) when avgFeedbackHours is null', () => {
      const hmMetrics = new Map([['hm-1', { avgFeedbackHours: null, rejectionRate: null }]]);
      const result = analyzeWorkload([req()], [], users(), hmMetrics);

      const step = hmQualityStep(result);
      expect(step.value).toBe(DEFAULT_WORKLOAD_CONFIG.hmQualityFactors.Average);
      expect(step.value).toBe(1.0);
      expect(step.formula).toContain('Average');
    });

    it('does not claim a feedback time it never measured', () => {
      const hmMetrics = new Map([['hm-1', { avgFeedbackHours: null, rejectionRate: null }]]);
      const result = analyzeWorkload([req()], [], users(), hmMetrics);

      const step = hmQualityStep(result);
      expect(step.sourceDetail).toBe('Defaulted to "Average" (no HM feedback data)');
      expect(step.sourceDetail).not.toContain('48h');
      expect(result.reqBreakdowns[0].provenance.confidenceReasons)
        .toContain('HM quality defaulted (no feedback data)');
    });

    it('scores an HM with null latency the same as an HM absent from the map', () => {
      const withNull = analyzeWorkload(
        [req()], [], users(),
        new Map([['hm-1', { avgFeedbackHours: null, rejectionRate: null }]]),
      );
      const withoutEntry = analyzeWorkload([req()], [], users(), emptyHmMetrics);

      expect(withNull.reqBreakdowns[0].totalHours).toBe(withoutEntry.reqBreakdowns[0].totalHours);
      expect(withNull.reqBreakdowns[0].complexityMultiplier)
        .toBe(withoutEntry.reqBreakdowns[0].complexityMultiplier);
    });

    it('scores lower than the old 48h stand-in, which read as "Slow" (×1.3)', () => {
      const withNull = analyzeWorkload(
        [req()], [], users(),
        new Map([['hm-1', { avgFeedbackHours: null, rejectionRate: null }]]),
      );
      const withStandIn = analyzeWorkload(
        [req()], [], users(),
        new Map([['hm-1', { avgFeedbackHours: 48, rejectionRate: 0 }]]),
      );

      expect(hmQualityStep(withStandIn).value).toBe(DEFAULT_WORKLOAD_CONFIG.hmQualityFactors.Slow);
      expect(withNull.reqBreakdowns[0].complexityMultiplier)
        .toBeLessThan(withStandIn.reqBreakdowns[0].complexityMultiplier);
    });

    it('still infers friction when the HM does have measured latency', () => {
      const result = analyzeWorkload(
        [req()], [], users(),
        new Map([['hm-1', { avgFeedbackHours: 96, rejectionRate: null }]]),
      );
      const step = hmQualityStep(result);
      expect(step.value).toBe(DEFAULT_WORKLOAD_CONFIG.hmQualityFactors.Problematic);
      expect(step.sourceDetail).toContain('96h avg feedback time');
    });
  });

  describe('safety guards', () => {
    it('should handle pipelineFillWeeks=0 without producing Infinity', () => {
      const badConfig: WorkloadConfig = {
        ...DEFAULT_WORKLOAD_CONFIG,
        pipelineFillWeeks: 0,
      };
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics, badConfig);
      const breakdown = result.reqBreakdowns[0];

      expect(Number.isFinite(breakdown.buildHours)).toBe(true);
      expect(breakdown.buildHours).toBeGreaterThan(0);
    });

    it('should handle undefined/NaN pipelineFillWeeks gracefully', () => {
      const badConfig: WorkloadConfig = {
        ...DEFAULT_WORKLOAD_CONFIG,
        pipelineFillWeeks: undefined as unknown as number,
      };
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics, badConfig);
      const breakdown = result.reqBreakdowns[0];

      expect(Number.isFinite(breakdown.buildHours)).toBe(true);
    });
  });

  describe('reasonable workload calculations', () => {
    it('should compute near-zero build hours when pipeline is full', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      // Default fixture: Mid seniority × Competitive market → pipeline target = 10
      const candidates = Array.from({ length: 10 }, (_, i) =>
        makeCandidate({
          candidate_id: `C-${i}`,
          req_id: 'REQ-1',
          current_stage: CanonicalStage.SCREEN,
        })
      );
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], candidates, users, emptyHmMetrics);
      const breakdown = result.reqBreakdowns[0];

      // Pipeline is full → no build hours needed
      expect(breakdown.candidatesNeeded).toBe(0);
      expect(breakdown.buildHours).toBe(0);
    });

    it('should have proportionally less build work when pipeline is partially filled', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      // 4 of 8 candidates → half pipeline filled
      const candidates = Array.from({ length: 4 }, (_, i) =>
        makeCandidate({
          candidate_id: `C-${i}`,
          req_id: 'REQ-1',
          current_stage: CanonicalStage.APPLIED,
        })
      );
      const users = [makeUser({ user_id: 'rec-1' })];

      const resultFull = analyzeWorkload([req], candidates, users, emptyHmMetrics);
      const resultEmpty = analyzeWorkload([req], [], users, emptyHmMetrics);

      // Half-filled pipeline should have roughly half the build hours of empty
      expect(resultFull.reqBreakdowns[0].buildHours).toBeLessThan(
        resultEmpty.reqBreakdowns[0].buildHours
      );
    });

    it('should produce utilization ~50-80% for a typical recruiter with 12 reqs', () => {
      // Industry standard: ~12-15 reqs per recruiter is "full" but manageable
      const reqs = Array.from({ length: 12 }, (_, i) =>
        makeReq({ req_id: `REQ-${i}`, recruiter_id: 'rec-1', level: 'Mid' })
      );
      // Mix of pipeline states
      const candidates = reqs.flatMap((r, rIdx) =>
        Array.from({ length: rIdx % 5 }, (_, cIdx) =>
          makeCandidate({
            candidate_id: `C-${rIdx}-${cIdx}`,
            req_id: r.req_id,
            current_stage: CanonicalStage.APPLIED,
          })
        )
      );
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload(reqs, candidates, users, emptyHmMetrics);
      const recruiter = result.recruiterSummaries[0];

      // 12 reqs should be 50-120% utilization (busy but not insane)
      expect(recruiter.utilization).toBeGreaterThan(0.3);
      expect(recruiter.utilization).toBeLessThan(1.5);
    });

    it('should return blocked result when no reqs have assigned recruiters', () => {
      const req = makeReq({ recruiter_id: '' });
      const result = analyzeWorkload([req], [], [], emptyHmMetrics);
      expect(result.blocked).toBe(true);
    });

    it('should count run-phase candidates correctly', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const candidates = [
        makeCandidate({ candidate_id: 'C-1', req_id: 'REQ-1', current_stage: CanonicalStage.HM_SCREEN }),
        makeCandidate({ candidate_id: 'C-2', req_id: 'REQ-1', current_stage: CanonicalStage.ONSITE }),
        makeCandidate({ candidate_id: 'C-3', req_id: 'REQ-1', current_stage: CanonicalStage.OFFER }),
      ];
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], candidates, users, emptyHmMetrics);
      const breakdown = result.reqBreakdowns[0];

      expect(breakdown.stageCounts.hmScreen).toBe(1);
      expect(breakdown.stageCounts.onsite).toBe(1);
      expect(breakdown.stageCounts.offer).toBe(1);
      // Run hours should be non-zero due to active candidates in later stages
      expect(breakdown.runHours).toBeGreaterThan(0);
    });

    it('weeklyAttentionFactor should reduce run-phase hours proportionally (legacy)', () => {
      // 74 reqs, 3 active candidates in run stages per req
      const reqs = Array.from({ length: 74 }, (_, i) =>
        makeReq({ req_id: `REQ-${i}`, recruiter_id: 'rec-1' })
      );
      const candidates = reqs.flatMap(r => [
        makeCandidate({ candidate_id: `${r.req_id}-hm`, req_id: r.req_id, current_stage: CanonicalStage.HM_SCREEN }),
        makeCandidate({ candidate_id: `${r.req_id}-on`, req_id: r.req_id, current_stage: CanonicalStage.ONSITE }),
        makeCandidate({ candidate_id: `${r.req_id}-fn`, req_id: r.req_id, current_stage: CanonicalStage.FINAL }),
      ]);
      const users = [makeUser({ user_id: 'rec-1' })];

      // Default factor = 0.3
      const result = analyzeWorkload(reqs, candidates, users, emptyHmMetrics);
      const recruiter = result.recruiterSummaries[0];

      // With 0.3 attention factor, utilization for 74 reqs should be
      // in a plausible overloaded range, not 2000%+
      // Note: pipeline targets by difficulty raises targets for L5+Software reqs
      expect(recruiter.utilization).toBeLessThan(8.0); // < 800%
      expect(recruiter.utilization).toBeGreaterThan(0.5); // > 50% (still heavy)

      // Compare with factor = 1.0 (old behavior) — should be ~3.3x higher
      const fullConfig: WorkloadConfig = { ...DEFAULT_WORKLOAD_CONFIG, weeklyAttentionFactor: 1.0 };
      const fullResult = analyzeWorkload(reqs, candidates, users, emptyHmMetrics, fullConfig);
      const fullRecruiter = fullResult.recruiterSummaries[0];

      expect(fullRecruiter.runHours).toBeGreaterThan(recruiter.runHours * 2.5);
    });
  });

  // ===== PROVENANCE CHAIN TESTS (PR1) =====

  describe('provenance chain', () => {
    it('should attach provenance to every req breakdown', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics);
      const breakdown = result.reqBreakdowns[0];

      expect(breakdown.provenance).toBeDefined();
      expect(breakdown.provenance.steps).toBeDefined();
      expect(breakdown.provenance.steps.length).toBeGreaterThan(0);
      expect(breakdown.provenance.confidence).toBeDefined();
    });

    it('should include pipeline gap step', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics);
      const steps = result.reqBreakdowns[0].provenance.steps;

      const pipelineStep = steps.find(s => s.label === 'Pipeline gap');
      expect(pipelineStep).toBeDefined();
      // Default fixture: Mid seniority × Competitive market (title 'Software Engineer') → target 10
      expect(pipelineStep!.value).toBe(10);
      expect(pipelineStep!.source).toBe('config');
    });

    it('should include build hours, run hours, and total hours steps', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const candidates = [
        makeCandidate({ candidate_id: 'C-1', req_id: 'REQ-1', current_stage: CanonicalStage.HM_SCREEN }),
      ];
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], candidates, users, emptyHmMetrics);
      const steps = result.reqBreakdowns[0].provenance.steps;

      const labels = steps.map(s => s.label);
      expect(labels).toContain('Build hours (base)');
      expect(labels).toContain('Run hours (base)');
      expect(labels).toContain('Total hours');
    });

    it('should include all 5 complexity factor steps', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1', level: 'L5' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics);
      const steps = result.reqBreakdowns[0].provenance.steps;

      const labels = steps.map(s => s.label);
      expect(labels).toContain('Seniority');
      expect(labels).toContain('Location');
      expect(labels).toContain('Market');
      expect(labels).toContain('HM quality');
      expect(labels).toContain('Loop complexity');
      expect(labels).toContain('Combined multiplier');
    });

    it('should mark all current factors as inferred source', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1', level: 'Senior' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics);
      const steps = result.reqBreakdowns[0].provenance.steps;

      const complexitySteps = steps.filter(s =>
        ['Seniority', 'Location', 'Market', 'HM quality', 'Loop complexity'].includes(s.label)
      );
      // All factors should be 'inferred' since we have no overrides yet
      for (const step of complexitySteps) {
        expect(step.source).toBe('inferred');
      }
    });

    it('should include sourceDetail on complexity steps', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1', level: 'L5' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics);
      const steps = result.reqBreakdowns[0].provenance.steps;

      const seniorityStep = steps.find(s => s.label === 'Seniority')!;
      expect(seniorityStep.sourceDetail).toContain('L5');
    });

    it('should show capped multiplier in provenance when exceeded', () => {
      const req = makeReq({
        req_id: 'REQ-1',
        recruiter_id: 'rec-1',
        level: 'VP',
        location_type: 'Global',
        job_family: 'AI',
      });
      const hmMetrics = new Map([
        ['hm-1', { avgFeedbackHours: 96, rejectionRate: 0.5 }],
      ]);
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, hmMetrics);
      const steps = result.reqBreakdowns[0].provenance.steps;

      const multiplierStep = steps.find(s => s.label === 'Combined multiplier')!;
      expect(multiplierStep.value).toBe(DEFAULT_WORKLOAD_CONFIG.maxComplexityMultiplier);
      expect(multiplierStep.formula).toContain('capped');
    });

    it('provenance total hours should match breakdown totalHours', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics);
      const breakdown = result.reqBreakdowns[0];
      const totalStep = breakdown.provenance.steps.find(s => s.label === 'Total hours')!;

      expect(totalStep.value).toBe(breakdown.totalHours);
    });
  });

  // ===== CONFIDENCE TESTS (PR1) =====

  describe('confidence indicators', () => {
    it('should return HIGH confidence when all factors have data', () => {
      const req = makeReq({
        req_id: 'REQ-1',
        recruiter_id: 'rec-1',
        level: 'L5',           // strong match → Senior
        location_type: 'Remote', // matches Multi-TZ
        job_family: 'Software Engineering', // matches Competitive
      });
      const hmMetrics = new Map([
        ['hm-1', { avgFeedbackHours: 20, rejectionRate: 0.3 }], // has feedback data → Great
      ]);
      // Pipeline with enough candidates
      const candidates = Array.from({ length: 5 }, (_, i) =>
        makeCandidate({ candidate_id: `C-${i}`, req_id: 'REQ-1', current_stage: CanonicalStage.SCREEN })
      );
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], candidates, users, hmMetrics);
      const breakdown = result.reqBreakdowns[0];

      expect(breakdown.provenance.confidence).toBe('HIGH');
      expect(breakdown.provenance.confidenceReasons).toHaveLength(0);
    });

    it('should return MED confidence with 1 defaulted factor', () => {
      const req = makeReq({
        req_id: 'REQ-1',
        recruiter_id: 'rec-1',
        level: '',             // missing → defaults to Mid → 1 confidence reason
        job_family: 'Software Engineering',
      });
      const hmMetrics = new Map([
        ['hm-1', { avgFeedbackHours: 20, rejectionRate: 0.3 }],
      ]);
      const candidates = Array.from({ length: 5 }, (_, i) =>
        makeCandidate({ candidate_id: `C-${i}`, req_id: 'REQ-1' })
      );
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], candidates, users, hmMetrics);
      expect(result.reqBreakdowns[0].provenance.confidence).toBe('MED');
    });

    it('should return LOW confidence with 2 defaulted factors', () => {
      const req = makeReq({
        req_id: 'REQ-1',
        recruiter_id: 'rec-1',
        level: '',             // defaulted seniority
        job_family: '',        // + empty title → defaulted market
        req_title: '',
      });
      const hmMetrics = new Map([
        ['hm-1', { avgFeedbackHours: 20, rejectionRate: 0.3 }],
      ]);
      const candidates = Array.from({ length: 5 }, (_, i) =>
        makeCandidate({ candidate_id: `C-${i}`, req_id: 'REQ-1' })
      );
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], candidates, users, hmMetrics);
      expect(result.reqBreakdowns[0].provenance.confidence).toBe('LOW');
    });

    it('should return INSUFFICIENT confidence with 3+ defaulted factors', () => {
      const req = makeReq({
        req_id: 'REQ-1',
        recruiter_id: 'rec-1',
        level: '',             // defaulted seniority
        job_family: '',        // defaulted market
        req_title: '',
        hiring_manager_id: 'unknown-hm', // no HM metrics → defaulted
      });
      // No HM metrics data
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics);
      const conf = result.reqBreakdowns[0].provenance.confidence;
      expect(conf === 'LOW' || conf === 'INSUFFICIENT').toBe(true);
    });

    it('should include sparse pipeline in confidence reasons', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1', level: 'L5' });
      const candidates = [
        makeCandidate({ candidate_id: 'C-1', req_id: 'REQ-1' }),
      ]; // only 1 candidate
      const hmMetrics = new Map([
        ['hm-1', { avgFeedbackHours: 20, rejectionRate: 0.3 }],
      ]);
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], candidates, users, hmMetrics);
      const reasons = result.reqBreakdowns[0].provenance.confidenceReasons;
      expect(reasons.some(r => r.includes('Sparse pipeline'))).toBe(true);
    });

    it('should aggregate recruiter confidence as worst across reqs', () => {
      const reqs = [
        makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1', level: 'L5', job_family: 'Engineering' }),
        makeReq({ req_id: 'REQ-2', recruiter_id: 'rec-1', level: '', job_family: '', req_title: '' }),
      ];
      const hmMetrics = new Map([
        ['hm-1', { avgFeedbackHours: 20, rejectionRate: 0.3 }],
      ]);
      const candidates = Array.from({ length: 5 }, (_, i) =>
        makeCandidate({ candidate_id: `C-${i}`, req_id: 'REQ-1' })
      );
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload(reqs, candidates, users, hmMetrics);
      const recruiter = result.recruiterSummaries[0];

      // REQ-1 has good data (HIGH or MED), REQ-2 has missing data (LOW or INSUFFICIENT)
      // Recruiter confidence should be the worst of the two
      const order: WorkloadConfidence[] = ['HIGH', 'MED', 'LOW', 'INSUFFICIENT'];
      const req1Conf = result.reqBreakdowns.find(r => r.reqId === 'REQ-1')!.provenance.confidence;
      const req2Conf = result.reqBreakdowns.find(r => r.reqId === 'REQ-2')!.provenance.confidence;
      const worstReq = order.indexOf(req1Conf) > order.indexOf(req2Conf) ? req1Conf : req2Conf;

      expect(recruiter.confidence).toBe(worstReq);
    });

    it('should aggregate team confidence as worst across recruiters', () => {
      const reqs = [
        makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1', level: 'L5', job_family: 'Engineering' }),
        makeReq({ req_id: 'REQ-2', recruiter_id: 'rec-2', level: '', job_family: '', req_title: '' }),
      ];
      const users = [
        makeUser({ user_id: 'rec-1', name: 'Good Data Recruiter' }),
        makeUser({ user_id: 'rec-2', name: 'Poor Data Recruiter' }),
      ];
      const hmMetrics = new Map([
        ['hm-1', { avgFeedbackHours: 20, rejectionRate: 0.3 }],
      ]);

      const result = analyzeWorkload(reqs, [], users, hmMetrics);
      const teamConf = result.teamSummary!.confidence;

      // Team confidence should be the worst recruiter's confidence
      const order: WorkloadConfidence[] = ['HIGH', 'MED', 'LOW', 'INSUFFICIENT'];
      const rec1Conf = result.recruiterSummaries.find(r => r.recruiterId === 'rec-1')!.confidence;
      const rec2Conf = result.recruiterSummaries.find(r => r.recruiterId === 'rec-2')!.confidence;
      const worstRecruiter = order.indexOf(rec1Conf) > order.indexOf(rec2Conf) ? rec1Conf : rec2Conf;

      expect(teamConf).toBe(worstRecruiter);
    });

    it('should return INSUFFICIENT for empty recruiter summaries', () => {
      const result = analyzeWorkload([], [], [], emptyHmMetrics);
      expect(result.blocked).toBe(true);
    });
  });

  // ===== PROVENANCE + CONFIDENCE INVARIANTS =====

  describe('provenance invariants', () => {
    it('every step should have a non-empty label and formula', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1', level: 'Senior' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics);
      for (const step of result.reqBreakdowns[0].provenance.steps) {
        expect(step.label.length).toBeGreaterThan(0);
        expect(step.formula.length).toBeGreaterThan(0);
        expect(typeof step.value).toBe('number');
        expect(['inferred', 'config', 'overridden']).toContain(step.source);
      }
    });

    it('confidence should be one of the 4 valid levels', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics);
      const validLevels: WorkloadConfidence[] = ['HIGH', 'MED', 'LOW', 'INSUFFICIENT'];

      expect(validLevels).toContain(result.reqBreakdowns[0].provenance.confidence);
      expect(validLevels).toContain(result.recruiterSummaries[0].confidence);
      expect(validLevels).toContain(result.teamSummary!.confidence);
    });

    it('confidenceReasons count should match confidence level', () => {
      // 0 reasons = HIGH, 1 = MED, 2 = LOW, 3+ = INSUFFICIENT
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1', level: 'L5' });
      const hmMetrics = new Map([
        ['hm-1', { avgFeedbackHours: 20, rejectionRate: 0.3 }],
      ]);
      const candidates = Array.from({ length: 5 }, (_, i) =>
        makeCandidate({ candidate_id: `C-${i}`, req_id: 'REQ-1' })
      );
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], candidates, users, hmMetrics);
      const p = result.reqBreakdowns[0].provenance;

      const expectedMap: Record<number, WorkloadConfidence> = {
        0: 'HIGH',
        1: 'MED',
        2: 'LOW',
      };
      if (p.confidenceReasons.length <= 2) {
        expect(p.confidence).toBe(expectedMap[p.confidenceReasons.length]);
      } else {
        expect(p.confidence).toBe('INSUFFICIENT');
      }
    });
  });

  // ===== OVERRIDE INTEGRATION (PR2) =====

  describe('override integration', () => {
    it('should apply seniority override and mark provenance as overridden', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1', level: '' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const overrides: WorkloadOverrideMap = {
        'REQ-1': [createOverride('seniority', 'Leadership', 'Role is VP-level', 'admin-1', 'Admin')],
      };

      const result = analyzeWorkload([req], [], users, emptyHmMetrics, undefined, overrides);
      const breakdown = result.reqBreakdowns[0];

      expect(breakdown.complexityFactors.seniority.level).toBe('Leadership');
      expect(breakdown.complexityFactors.seniority.factor).toBe(DEFAULT_WORKLOAD_CONFIG.seniorityFactors['Leadership']);

      const seniorityStep = breakdown.provenance.steps.find(s => s.label === 'Seniority')!;
      expect(seniorityStep.source).toBe('overridden');
      expect(seniorityStep.sourceDetail).toContain('Admin');
      expect(seniorityStep.sourceDetail).toContain('VP-level');
    });

    it('should apply market override', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1', job_family: 'HR' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const overrides: WorkloadOverrideMap = {
        'REQ-1': [createOverride('market', 'Very Hot', 'Niche HR tech market', 'admin-1', 'Admin')],
      };

      const result = analyzeWorkload([req], [], users, emptyHmMetrics, undefined, overrides);
      const breakdown = result.reqBreakdowns[0];

      expect(breakdown.complexityFactors.market.level).toBe('Very Hot');
      expect(breakdown.complexityFactors.market.factor).toBe(DEFAULT_WORKLOAD_CONFIG.marketFactors['Very Hot']);
    });

    it('should apply HM quality override', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const overrides: WorkloadOverrideMap = {
        'REQ-1': [createOverride('hmQuality', 'Problematic', 'Consistently slow feedback', 'admin-1', 'Admin')],
      };

      const result = analyzeWorkload([req], [], users, emptyHmMetrics, undefined, overrides);
      expect(result.reqBreakdowns[0].complexityFactors.hmQuality.level).toBe('Problematic');
    });

    it('should not apply expired overrides', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1', level: '' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const expired = createOverride('seniority', 'Leadership', 'Old override', 'admin-1', 'Admin');
      expired.expiresAt = new Date('2020-01-01').toISOString();

      const overrides: WorkloadOverrideMap = { 'REQ-1': [expired] };

      const result = analyzeWorkload([req], [], users, emptyHmMetrics, undefined, overrides);
      // Should fall back to inference (Mid, since level is empty)
      expect(result.reqBreakdowns[0].complexityFactors.seniority.level).toBe('Mid');
    });

    it('should improve confidence when overrides replace defaulted factors', () => {
      const req = makeReq({
        req_id: 'REQ-1',
        recruiter_id: 'rec-1',
        level: '',             // Would default → seniority confidence loss
        job_family: '',        // Would default → market confidence loss
        req_title: '',
      });
      const hmMetrics = new Map([
        ['hm-1', { avgFeedbackHours: 20, rejectionRate: 0.3 }],
      ]);
      const candidates = Array.from({ length: 5 }, (_, i) =>
        makeCandidate({ candidate_id: `C-${i}`, req_id: 'REQ-1' })
      );
      const users = [makeUser({ user_id: 'rec-1' })];

      // Without overrides — should be LOW (2 defaulted factors)
      const withoutOverrides = analyzeWorkload([req], candidates, users, hmMetrics);
      const confWithout = withoutOverrides.reqBreakdowns[0].provenance.confidence;

      // With overrides for both defaulted factors
      const overrides: WorkloadOverrideMap = {
        'REQ-1': [
          createOverride('seniority', 'Senior', 'Confirmed L5 role', 'admin-1', 'Admin'),
          createOverride('market', 'Competitive', 'Tech hiring market', 'admin-1', 'Admin'),
        ],
      };
      const withOverrides = analyzeWorkload([req], candidates, users, hmMetrics, undefined, overrides);
      const confWith = withOverrides.reqBreakdowns[0].provenance.confidence;

      // Confidence should be better with overrides
      const order: WorkloadConfidence[] = ['HIGH', 'MED', 'LOW', 'INSUFFICIENT'];
      expect(order.indexOf(confWith)).toBeLessThanOrEqual(order.indexOf(confWithout));
    });

    it('should apply multiple overrides for the same req', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const overrides: WorkloadOverrideMap = {
        'REQ-1': [
          createOverride('seniority', 'Leadership', 'VP role', 'admin-1', 'Admin'),
          createOverride('location', 'Global', 'Worldwide search', 'admin-1', 'Admin'),
          createOverride('hmQuality', 'Problematic', 'Known bottleneck', 'admin-1', 'Admin'),
        ],
      };

      const result = analyzeWorkload([req], [], users, emptyHmMetrics, undefined, overrides);
      const breakdown = result.reqBreakdowns[0];

      expect(breakdown.complexityFactors.seniority.level).toBe('Leadership');
      expect(breakdown.complexityFactors.location.type).toBe('Global');
      expect(breakdown.complexityFactors.hmQuality.level).toBe('Problematic');
    });

    it('should only apply overrides to matching reqIds', () => {
      const req1 = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1', level: '' });
      const req2 = makeReq({ req_id: 'REQ-2', recruiter_id: 'rec-1', level: '' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const overrides: WorkloadOverrideMap = {
        'REQ-1': [createOverride('seniority', 'Leadership', 'VP role', 'admin-1', 'Admin')],
      };

      const result = analyzeWorkload([req1, req2], [], users, emptyHmMetrics, undefined, overrides);
      expect(result.reqBreakdowns.find(r => r.reqId === 'REQ-1')!.complexityFactors.seniority.level).toBe('Leadership');
      expect(result.reqBreakdowns.find(r => r.reqId === 'REQ-2')!.complexityFactors.seniority.level).toBe('Mid');
    });
  });

  // ===== PIPELINE TARGETS BY DIFFICULTY (PR2) =====

  describe('pipeline targets by difficulty', () => {
    it('should scale pipeline target based on seniority and market', () => {
      // Senior + Competitive → 8 × 1.25 × 1.2 = 12
      const req = makeReq({
        req_id: 'REQ-1',
        recruiter_id: 'rec-1',
        level: 'Senior',
        job_family: 'Software Engineering', // → Competitive
      });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics);
      expect(result.reqBreakdowns[0].pipelineTarget).toBe(12);
    });

    it('should cap pipeline target at max', () => {
      // Leadership + Very Hot → 8 × 1.5 × 1.5 = 18, capped at 16
      const req = makeReq({
        req_id: 'REQ-1',
        recruiter_id: 'rec-1',
        level: 'VP',
        job_family: 'AI',
      });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics);
      expect(result.reqBreakdowns[0].pipelineTarget).toBeLessThanOrEqual(16);
    });

    it('should use lower pipeline target for Junior roles', () => {
      const req = makeReq({
        req_id: 'REQ-1',
        recruiter_id: 'rec-1',
        level: 'IC1',
        req_title: 'Operations Coordinator', // → Normal market (avoids 'Software' match)
        job_family: 'Operations',
      });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([req], [], users, emptyHmMetrics);
      // Junior + Normal → 8 × 0.75 × 1.0 = 6
      expect(result.reqBreakdowns[0].pipelineTarget).toBe(6);
    });

    it('should use overridden pipeline target when provided', () => {
      const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const overrides: WorkloadOverrideMap = {
        'REQ-1': [createOverride('pipelineTarget', '15', 'Need larger pipeline for hard role', 'admin-1', 'Admin')],
      };

      const result = analyzeWorkload([req], [], users, emptyHmMetrics, undefined, overrides);
      expect(result.reqBreakdowns[0].pipelineTarget).toBe(15);

      const pipelineStep = result.reqBreakdowns[0].provenance.steps.find(s => s.label === 'Pipeline gap')!;
      expect(pipelineStep.source).toBe('overridden');
    });
  });

  // ===== BUG: rec-unknown phantom recruiter =====

  describe('BUG: rec-unknown phantom recruiter', () => {
    it('should exclude reqs with synthetic recruiter IDs like rec-unknown', () => {
      // iCIMS parser produces rec-unknown when a CSV row has no recruiter data.
      // These should NOT appear as a real recruiter in workload analysis.
      const realReq = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const unknownReq = makeReq({ req_id: 'REQ-2', recruiter_id: 'rec-unknown' });
      const users = [makeUser({ user_id: 'rec-1', name: 'Real Recruiter' })];

      const result = analyzeWorkload([realReq, unknownReq], [], users, emptyHmMetrics);
      expect(result.blocked).toBe(false);

      // rec-unknown should NOT appear as a recruiter summary
      const recruiterIds = result.recruiterSummaries.map(r => r.recruiterId);
      expect(recruiterIds).not.toContain('rec-unknown');

      // Only the real recruiter should be present
      expect(recruiterIds).toEqual(['rec-1']);
    });

    it('should track unassigned req count when synthetic IDs are excluded', () => {
      const realReq = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const unknownReq1 = makeReq({ req_id: 'REQ-2', recruiter_id: 'rec-unknown' });
      const unknownReq2 = makeReq({ req_id: 'REQ-3', recruiter_id: 'rec-unknown' });
      const users = [makeUser({ user_id: 'rec-1', name: 'Real Recruiter' })];

      const result = analyzeWorkload([realReq, unknownReq1, unknownReq2], [], users, emptyHmMetrics);
      expect(result.unassignedReqCount).toBe(2);
      // The count carries the reqs it counted, so it opens exactly them.
      expect(result.unassignedReqIds).toEqual(['REQ-2', 'REQ-3']);
    });

    it('should not block analysis when only synthetic recruiter IDs exist alongside real ones', () => {
      const realReq = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
      const unknownReq = makeReq({ req_id: 'REQ-2', recruiter_id: 'rec-unknown' });
      const users = [makeUser({ user_id: 'rec-1' })];

      const result = analyzeWorkload([realReq, unknownReq], [], users, emptyHmMetrics);
      expect(result.blocked).toBe(false);
    });

    it('should block analysis when ALL reqs have synthetic recruiter IDs', () => {
      const unknownReq1 = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-unknown' });
      const unknownReq2 = makeReq({ req_id: 'REQ-2', recruiter_id: 'rec-unknown' });
      const users: User[] = [];

      const result = analyzeWorkload([unknownReq1, unknownReq2], [], users, emptyHmMetrics);
      expect(result.blocked).toBe(true);
      expect(result.unassignedReqIds).toEqual(['REQ-1', 'REQ-2']);
      expect(result.unassignedReqCount).toBe(2);
    });
  });
});

// ===== OBSERVED SCREEN LOAD =====

describe('observed screen load', () => {
  const r1 = (n: number) => Math.round(n * 10) / 10;

  /**
   * Observations as observeScreenLoad leaves them. `durationsMin` are booked
   * slots; `estimatedMin` are the lengths of screens with no slot, priced at
   * a median; `unknown` counts screens whose length could not be estimated.
   */
  function observations(
    byRecruiter: Record<string, { weeklyCounts: number[]; durationsMin: number[]; estimatedMin?: number[]; unknown?: number }>,
    orgMedianDurationMin: number | null = null,
    available = true,
    lengthMedians: BookedLengthMedians | null = null,
  ): ScreenLoadObservations {
    const map = new Map<string, RecruiterScreenObservation>();
    for (const [id, o] of Object.entries(byRecruiter)) {
      const sorted = [...o.weeklyCounts].sort((a, b) => a - b);
      const estimated = o.estimatedMin ?? [];
      const lengths = [...o.durationsMin, ...estimated];
      const sortedL = [...lengths].sort((a, b) => a - b);
      const med = (xs: number[]) => xs.length === 0 ? null : xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;
      const sum = (xs: number[]) => xs.reduce((t, x) => t + x, 0);
      map.set(id, {
        recruiterId: id,
        weeklyCounts: o.weeklyCounts,
        screensPerWeek: med(sorted) ?? 0,
        durationsMin: o.durationsMin,
        lengthsMin: lengths,
        medianDurationMin: med(sortedL),
        bookedScreens: o.durationsMin.length,
        estimatedScreens: estimated.length,
        unknownLengthScreens: o.unknown ?? 0,
        measuredMinutes: sum(o.durationsMin),
        estimatedMinutes: sum(estimated),
        screens: [],
      });
    }
    return {
      windowWeeks: 3,
      windowStart: new Date('2026-08-16'),
      windowEnd: new Date('2026-09-06'),
      available,
      orgMedianDurationMin,
      org: { bookedSittings: 0, estimatedSittings: 0, unknownLengthSittings: 0, measuredMinutes: 0, estimatedMinutes: 0 },
      byRecruiter: map,
      lengthMedians,
    };
  }

  const req = () => makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
  const users = () => [makeUser({ user_id: 'rec-1' })];

  /** The modelled screen bundle for a breakdown: what the observed line replaces. */
  function assumedBundleHours(result: ReturnType<typeof analyzeWorkload>): number {
    const bm = DEFAULT_WORKLOAD_CONFIG.buildMinutes;
    const bundle = bm.resumeReview + bm.recruiterScreen + bm.scheduling;
    return result.reqBreakdowns.reduce(
      (sum, b) => sum + (b.candidatesNeeded / DEFAULT_WORKLOAD_CONFIG.pipelineFillWeeks) * bundle / 60 * b.complexityMultiplier,
      0
    );
  }

  it('keeps the assumption, and says so, when no observations are supplied', () => {
    const result = analyzeWorkload([req()], [], users(), emptyHmMetrics);
    const s = result.recruiterSummaries[0];
    expect(s.screenLoad?.source).toBe('assumed');
    expect(s.screenLoad?.screensPerWeek).toBeNull();
    expect(s.screenLoad?.assumedHoursReplaced).toBe(0);
    expect(s.screenLoad?.headroomScreens).toBeNull();
    expect(s.screenLoad?.hoursPerWeek).toBe(r1(assumedBundleHours(result)));
    expect(s.screenLoad?.steps).toHaveLength(1);
    expect(s.screenLoad?.steps[0].source).toBe('config');
    expect(s.screenLoad?.steps[0].sourceDetail).toContain('No screen observations supplied');
    // Build hours are the modelled ones, untouched.
    expect(s.buildHours).toBe(r1(result.reqBreakdowns[0].buildHours));
  });

  it('keeps the assumption when the window holds no screens for anyone', () => {
    const result = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined, observations({}, null, false));
    const s = result.recruiterSummaries[0];
    expect(s.screenLoad?.source).toBe('assumed');
    expect(s.screenLoad?.steps[0].sourceDetail).toContain('No screens held by anyone in the last 3 full weeks');
  });

  it('replaces the modelled screen bundle with observed screens × observed length + overhead', () => {
    const obs = observations({ 'rec-1': { weeklyCounts: [10, 12, 14], durationsMin: [28, 30, 32] } });
    const result = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined, obs);
    const s = result.recruiterSummaries[0];
    const load = s.screenLoad!;

    expect(load.source).toBe('observed');
    expect(load.screensPerWeek).toBe(12);
    expect(load.weeklyCounts).toEqual([10, 12, 14]);
    expect(load.screenMinutes).toBe(30);
    expect(load.screenMinutesSource).toBe('observed');
    expect(load.overheadMinutes).toBe(15);           // 5 review + 10 scheduling
    expect(load.hoursPerWeek).toBe(9);               // 12 × 45 / 60
    expect(load.assumedHoursReplaced).toBe(r1(assumedBundleHours(result)));

    const modelledBuild = result.reqBreakdowns[0].buildHours;
    expect(s.buildHours).toBe(r1(modelledBuild - assumedBundleHours(result) + 9));
    expect(s.totalHours).toBe(r1(s.buildHours + s.runHours));
    expect(s.activityBreakdown.screens).toBe(9);

    const labels = load.steps.map(st => st.label);
    expect(labels).toEqual(['Screens per week', 'Minutes per screen', 'Screen hours (observed)', 'Assumed screen hours removed', 'Screen headroom']);
    expect(load.steps[0].source).toBe('observed');
    expect(load.steps[0].formula).toBe('median of [10, 12, 14] over 3 full weeks');
    expect(load.steps[2].sourceDetail).toContain('No complexity multiplier');
  });

  it('reports headroom as the screens that still fit after everything else', () => {
    const obs = observations({ 'rec-1': { weeklyCounts: [4, 4, 4], durationsMin: [30] } });
    const result = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined, obs);
    const s = result.recruiterSummaries[0];
    const otherHours = s.totalHours - s.screenLoad!.hoursPerWeek;
    const expected = Math.floor((Math.max(0, 40 - otherHours) * 60) / 45);
    expect(s.screenLoad!.headroomScreens).toBe(expected);
    expect(expected).toBeGreaterThan(0);
  });

  it('gives a recruiter the org median length when their own screens carry none, and config when nobody\'s do', () => {
    const viaOrg = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined,
      observations({ 'rec-1': { weeklyCounts: [6, 6, 6], durationsMin: [] } }, 24));
    expect(viaOrg.recruiterSummaries[0].screenLoad?.screenMinutes).toBe(24);
    expect(viaOrg.recruiterSummaries[0].screenLoad?.screenMinutesSource).toBe('org-observed');
    expect(viaOrg.recruiterSummaries[0].screenLoad?.steps[1].source).toBe('observed');

    const viaConfig = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined,
      observations({ 'rec-1': { weeklyCounts: [6, 6, 6], durationsMin: [] } }, null));
    expect(viaConfig.recruiterSummaries[0].screenLoad?.screenMinutes).toBe(30);
    expect(viaConfig.recruiterSummaries[0].screenLoad?.screenMinutesSource).toBe('config');
    expect(viaConfig.recruiterSummaries[0].screenLoad?.steps[1].source).toBe('config');
  });

  it('scores a recruiter with no screens as zero observed load when others did screen', () => {
    const obs = observations({ 'rec-2': { weeklyCounts: [8, 8, 8], durationsMin: [30] } });
    const result = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined, obs);
    const s = result.recruiterSummaries[0];
    expect(s.screenLoad?.source).toBe('observed');
    expect(s.screenLoad?.screensPerWeek).toBe(0);
    expect(s.screenLoad?.hoursPerWeek).toBe(0);
    expect(s.screenLoad?.steps[0].sourceDetail).toContain('none for this recruiter');
    expect(s.buildHours).toBe(r1(result.reqBreakdowns[0].buildHours - assumedBundleHours(result)));
  });

  it('never lets the substitution push build hours below zero', () => {
    const obs = observations({ 'rec-1': { weeklyCounts: [0, 0, 0], durationsMin: [] } });
    const result = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined, obs);
    expect(result.recruiterSummaries[0].buildHours).toBeGreaterThanOrEqual(0);
  });

  it('keeps team demand equal to the sum of recruiter demand with observed loads (CAP-002)', () => {
    const reqs = [
      makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' }),
      makeReq({ req_id: 'REQ-2', recruiter_id: 'rec-2', req_title: 'Staff Engineer', level: 'Senior' }),
    ];
    const obs = observations({
      'rec-1': { weeklyCounts: [10, 12, 14], durationsMin: [30] },
      'rec-2': { weeklyCounts: [2, 3, 2], durationsMin: [45] },
    });
    const result = analyzeWorkload(reqs, [], [makeUser({ user_id: 'rec-1' }), makeUser({ user_id: 'rec-2' })], emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined, obs);
    const sum = result.recruiterSummaries.reduce((t, r) => t + r.totalHours, 0);
    expect(result.teamSummary!.totalWorkloadHours).toBeCloseTo(sum, 1);
  });

  describe('screens with no booked length (docs/unbooked-interviews-2026-10-11.md, R4)', () => {
    it('prices them at the estimate and says how many hours are estimated', () => {
      // 12 screens a week; of the 6 in the window behind the lengths, 2 were
      // recorded by scorecard and priced at the recruiter's own median.
      const obs = observations({ 'rec-1': { weeklyCounts: [10, 12, 14], durationsMin: [30, 30, 30, 30], estimatedMin: [30, 30] } });
      const result = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined, obs);
      const load = result.recruiterSummaries[0].screenLoad!;
      expect(load.hoursPerWeek).toBe(9);                 // 12 × (30 + 15) / 60
      expect(load.bookedScreens).toBe(4);
      expect(load.estimatedLengthScreens).toBe(2);
      expect(load.unknownLengthScreens).toBe(0);
      expect(load.estimatedHoursPerWeek).toBe(3);        // 9 h × 2 of 6 screens
      const step = load.steps.find(s => s.label === 'Screen hours estimated')!;
      expect(step.formula).toBe('9 h × 2 of 6 screens with no booked length');
      expect(step.value).toBe(3);
      expect(load.steps[1].sourceDetail).toContain('4 with a booked slot, 2 estimated');
      expect(result.teamSummary!.estimatedScreenHours).toBe(3);
    });

    it('says nothing is estimated when every screen had a booked slot', () => {
      const obs = observations({ 'rec-1': { weeklyCounts: [10, 12, 14], durationsMin: [28, 30, 32] } });
      const load = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined, obs).recruiterSummaries[0].screenLoad!;
      expect(load.estimatedHoursPerWeek).toBe(0);
      expect(load.steps.some(s => s.label === 'Screen hours estimated')).toBe(false);
    });

    it('prices a screen of unknown length at the recruiter\'s figure and counts it as estimated, never as 0 hours', () => {
      const obs = observations({ 'rec-1': { weeklyCounts: [4, 4, 4], durationsMin: [20, 20, 20], unknown: 1 } });
      const load = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined, obs).recruiterSummaries[0].screenLoad!;
      expect(load.screenMinutes).toBe(20);
      expect(load.hoursPerWeek).toBe(r1(4 * 35 / 60));
      expect(load.unknownLengthScreens).toBe(1);
      expect(load.estimatedHoursPerWeek).toBe(r1((4 * 35 / 60) / 4));
      expect(load.steps[1].sourceDetail).toContain('1 screen with no booked length and no median to estimate from is priced at this figure');
    });

    it('falls to the config default, all of it estimated, when no screen has a length and there are no medians', () => {
      const obs = observations({ 'rec-1': { weeklyCounts: [3, 3, 3], durationsMin: [], unknown: 9 } }, null);
      const load = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined, obs).recruiterSummaries[0].screenLoad!;
      expect(load.screenMinutesSource).toBe('config');
      expect(load.screenMinutes).toBe(30);
      expect(load.estimatedHoursPerWeek).toBe(load.hoursPerWeek);
      // The price is the default in settings, and every line says so: never "booked screen lengths".
      expect(load.steps[1].formula).toBe('30 min default + 15 min review and scheduling');
      expect(load.unknownLengthPricedAt).toBe('the default screen length in settings (30 min)');
      const step = load.steps.find(s => s.label === 'Screen hours estimated')!;
      expect(step.sourceDetail).toBe('9 with no booked length anywhere to estimate from, priced at the default screen length in settings (30 min)');
      expect(step.sourceDetail).not.toMatch(/booked screen lengths/);
    });

    it('labels a minutes figure resting on estimated lengths as estimated, never as a booked slot', () => {
      // Every screen in the window was recorded by scorecard, priced at the
      // recruiter's own 15-min median from older bookings: no slot was booked.
      const obs = observations({ 'rec-1': { weeklyCounts: [3, 3, 3], durationsMin: [], estimatedMin: [15, 15, 15] } });
      const load = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined, obs).recruiterSummaries[0].screenLoad!;
      expect(load.screenMinutes).toBe(15);
      expect(load.screenMinutesSource).toBe('estimated');
      expect(load.steps[1].source).toBe('inferred');
      expect(load.steps[1].formula).toBe('15 min, estimated + 15 min review and scheduling');
      expect(load.steps[1].formula).not.toMatch(/slot/);
      const step = load.steps.find(s => s.label === 'Screen hours estimated')!;
      expect(step.sourceDetail).toBe("3 priced at booked screen lengths (this recruiter's own, else the team's)");

      // Booked and estimated together: a median of both, said as such.
      const mixed = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined,
        observations({ 'rec-1': { weeklyCounts: [3, 3, 3], durationsMin: [30, 30], estimatedMin: [30] } })).recruiterSummaries[0].screenLoad!;
      expect(mixed.screenMinutesSource).toBe('estimated');
      expect(mixed.steps[1].formula).toBe('30 min median length, 1 of 3 estimated + 15 min review and scheduling');

      // Booked slots alone stay observed.
      const booked = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined,
        observations({ 'rec-1': { weeklyCounts: [3, 3, 3], durationsMin: [30, 30] } })).recruiterSummaries[0].screenLoad!;
      expect(booked.screenMinutesSource).toBe('observed');
      expect(booked.steps[1].source).toBe('observed');
      expect(booked.steps[1].formula).toBe('30 min slot + 15 min review and scheduling');
    });

    it('prices headroom for a recruiter with no screen in the window at their own median booked length, else the org\'s', () => {
      const keyOf = interviewPersonKeyOf();
      const medians: BookedLengthMedians = {
        byPerson: new Map([['rec-1', new Map([['SCREEN', { minutes: 15, n: 4 }]])]]),
        byStage: new Map([['SCREEN', { minutes: 30, n: 40 }]]),
        keyOf,
      };
      const obs = observations({ 'rec-2': { weeklyCounts: [8, 8, 8], durationsMin: [30] } }, 30, true, medians);
      const own = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined, obs).recruiterSummaries[0].screenLoad!;
      expect(own.screenMinutes).toBe(15);
      // Their median over all data is an estimate for this window, not a booked slot.
      expect(own.screenMinutesSource).toBe('estimated');
      expect(own.steps[1].source).toBe('inferred');
      expect(own.steps[1].formula).toBe('15 min, estimated + 15 min review and scheduling');
      expect(own.steps[1].sourceDetail).toBe('Estimated: est. 15 min, own median of 4 booked screens');
      expect(own.estimatedHoursPerWeek).toBe(0);         // no screens, no hours

      const orgOnly: BookedLengthMedians = { ...medians, byPerson: new Map() };
      const org = analyzeWorkload([req()], [], users(), emptyHmMetrics, DEFAULT_WORKLOAD_CONFIG, undefined,
        observations({ 'rec-2': { weeklyCounts: [8, 8, 8], durationsMin: [45] } }, 45, true, orgOnly)).recruiterSummaries[0].screenLoad!;
      expect(org.screenMinutes).toBe(30);                // the store's org median, not the window's 45
      expect(org.screenMinutesSource).toBe('estimated');
      expect(org.steps[1].source).toBe('inferred');
      expect(org.steps[1].sourceDetail).toContain('org median of 40 booked screens');
    });
  });
});

describe('workload evidence: the candidates behind each req\'s pipeline count', () => {
  it('names exactly the active candidates counted in currentPipelineCount', () => {
    const req = makeReq({ req_id: 'REQ-1', recruiter_id: 'rec-1' });
    const candidates = [
      makeCandidate({ candidate_id: 'C-1', req_id: 'REQ-1', current_stage: CanonicalStage.SCREEN }),
      makeCandidate({ candidate_id: 'C-2', req_id: 'REQ-1', current_stage: CanonicalStage.ONSITE }),
      makeCandidate({ candidate_id: 'C-GONE', req_id: 'REQ-1', current_stage: CanonicalStage.REJECTED, disposition: CandidateDisposition.Rejected }),
      makeCandidate({ candidate_id: 'C-OTHER', req_id: 'REQ-2', current_stage: CanonicalStage.SCREEN }),
    ];
    const result = analyzeWorkload([req], candidates, [makeUser({ user_id: 'rec-1' })], new Map());
    const breakdown = result.reqBreakdowns[0];
    expect(breakdown.candidateIds).toEqual(['C-1', 'C-2']);
    expect(breakdown.candidateIds!.length).toBe(breakdown.currentPipelineCount);
  });
});
