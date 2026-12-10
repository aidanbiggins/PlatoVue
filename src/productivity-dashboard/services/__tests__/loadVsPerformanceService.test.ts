/**
 * Tests for Load vs Performance Analysis
 *
 * Verifies the analysis that tests: "Recruiters hire faster with fewer reqs"
 *
 * The clock in this analysis runs application -> hire, which is TIME TO HIRE.
 * The fields are named for what they measure, and a bucket with nothing
 * measurable reports null, never 0 days.
 */

import { analyzeLoadVsPerformance, formatLoadVsPerformanceSummary } from '../loadVsPerformanceService';
import { generateUltimateDemo } from '../ultimateDemoGenerator';
import { CandidateDisposition, RequisitionStatus } from '../../types';
import type { Candidate, Requisition } from '../../types/entities';

const d = (s: string) => new Date(`${s}T12:00:00Z`);

const req = (over: Partial<Requisition> & { req_id: string }): Requisition => ({
  req_title: 'Engineer', function: null, job_family: null, level: null,
  location_type: 'Onsite' as any, location_region: 'NA', location_city: null,
  comp_band_min: null, comp_band_max: null,
  opened_at: d('2026-01-01'), closed_at: null,
  status: RequisitionStatus.Open, hiring_manager_id: 'hm', recruiter_id: 'rec',
  business_unit: null, headcount_type: null, priority: null, target_start_date: null,
  candidate_slate_required: false, search_firm_used: false,
  ...over,
} as Requisition);

const hire = (over: Partial<Candidate> & { candidate_id: string }): Candidate => ({
  req_id: 'r1', name: null, current_stage: 'HIRED' as any, current_stage_entered_at: null,
  applied_at: d('2026-02-01'), hired_at: d('2026-03-03'),
  disposition: CandidateDisposition.Hired,
  ...over,
} as Candidate);

describe('loadVsPerformanceService', () => {
  describe('analyzeLoadVsPerformance', () => {
    it('should analyze correlation between workload and time to hire', () => {
      // Generate demo data
      const demoData = generateUltimateDemo();
      const { requisitions, candidates } = demoData;

      const result = analyzeLoadVsPerformance(requisitions, candidates);

      // Should have bucket data
      expect(result.buckets).toHaveLength(4);
      expect(result.sampleSize).toBeGreaterThan(0);

      // Should have a correlation assessment
      expect(['positive', 'negative', 'none']).toContain(result.correlation.direction);
      expect(result.confidence).toBeDefined();
      expect(result.insight).toBeDefined();

      // Log the actual results for inspection
      console.log('\n========================================');
      console.log('LOAD VS PERFORMANCE ANALYSIS RESULTS');
      console.log('========================================\n');
      console.log(formatLoadVsPerformanceSummary(result));
      console.log('\n----------------------------------------');
      console.log('Bucket Details:');
      for (const bucket of result.buckets) {
        if (bucket.hireCount > 0) {
          console.log(`  ${bucket.label}: median=${bucket.medianTimeToHire?.toFixed(1)}d, avg=${bucket.avgTimeToHire?.toFixed(1)}d, n=${bucket.hireCount}`);
        }
      }
      console.log('----------------------------------------');
      console.log(`Correlation: ${result.correlation.direction} (${result.correlation.strength})`);
      console.log(`Confidence: ${result.confidence}`);
      console.log('========================================\n');
    });

    it('should handle empty data gracefully', () => {
      const result = analyzeLoadVsPerformance([], []);

      expect(result.buckets).toHaveLength(4);
      expect(result.sampleSize).toBe(0);
      expect(result.confidence).toBe('INSUFFICIENT');
    });

    it('reports null, not 0 days, for a bucket with nothing measurable', () => {
      const result = analyzeLoadVsPerformance([], []);

      for (const bucket of result.buckets) {
        expect(bucket.hireCount).toBe(0);
        expect(bucket.timeToHireValues).toEqual([]);
        expect(bucket.medianTimeToHire).toBeNull();
        expect(bucket.avgTimeToHire).toBeNull();
      }
    });

    it('excludes a hire whose dates run backwards rather than counting it as 0 days', () => {
      const requisitions = [req({ req_id: 'r1' })];
      const backwards = hire({
        candidate_id: 'c-backwards',
        applied_at: d('2026-03-03'),
        hired_at: d('2026-02-01'), // hired before applying: an ATS data fault
      });

      const result = analyzeLoadVsPerformance(requisitions, [backwards]);

      expect(result.sampleSize).toBe(0);
      expect(result.buckets.every(b => b.medianTimeToHire === null)).toBe(true);
      expect(result.buckets.every(b => b.avgTimeToHire === null)).toBe(true);
      expect(formatLoadVsPerformanceSummary(result)).not.toContain('0 days');
    });

    it('measures application to hire, and labels it as time to hire', () => {
      const requisitions = [req({ req_id: 'r1' })];
      const candidates = [
        hire({ candidate_id: 'c1', applied_at: d('2026-02-01'), hired_at: d('2026-03-03') }), // 30d
      ];

      const result = analyzeLoadVsPerformance(requisitions, candidates);

      const bucket = result.buckets.find(b => b.hireCount > 0)!;
      expect(bucket.timeToHireValues).toEqual([30]);
      expect(bucket.medianTimeToHire).toBe(30);
      expect(bucket.avgTimeToHire).toBe(30);
      expect(formatLoadVsPerformanceSummary(result)).toContain('30 days median time to hire');
    });

    it('carries the hires behind each bucket, in the order they were counted', () => {
      const reqs = [req({ req_id: 'r1' }), req({ req_id: 'r2' })];
      const result = analyzeLoadVsPerformance(reqs, [
        hire({ candidate_id: 'h1' }),
        hire({ candidate_id: 'h2', req_id: 'r2' }),
      ]);
      const bucket = result.buckets.find(b => b.hireCount > 0);
      expect(bucket?.label).toBe('1-5 reqs');
      expect(bucket?.hireCandidateIds).toEqual(['h1', 'h2']);
      expect(bucket?.hireCandidateIds).toHaveLength(bucket?.timeToHireValues.length ?? -1);
      for (const other of result.buckets.filter(b => b !== bucket)) expect(other.hireCandidateIds).toEqual([]);
    });

    it('counts only the hires dated inside the period it is given', () => {
      const reqs = [req({ req_id: 'r1', opened_at: d('2025-01-01') })];
      const hires = [
        hire({ candidate_id: 'in', applied_at: d('2026-02-01'), hired_at: d('2026-03-03') }),
        hire({ candidate_id: 'before', applied_at: d('2025-10-01'), hired_at: d('2025-11-03') }),
        hire({ candidate_id: 'edge', applied_at: d('2026-02-01'), hired_at: d('2026-03-31') }),
      ];
      const period = { startDate: d('2026-01-01'), endDate: d('2026-03-31') };
      const result = analyzeLoadVsPerformance(reqs, hires, period);
      expect(result.sampleSize).toBe(2);
      expect(result.buckets.flatMap(b => b.hireCandidateIds)).toEqual(['in', 'edge']);
      // Without a period, every loaded hire counts.
      expect(analyzeLoadVsPerformance(reqs, hires).sampleSize).toBe(3);
    });

    it('speaks of the period, not the dataset', () => {
      const reqs = [req({ req_id: 'r1' })];
      const result = analyzeLoadVsPerformance(reqs, [hire({ candidate_id: 'h1' })], { startDate: d('2026-01-01'), endDate: d('2026-12-31') });
      expect(result.insight).not.toMatch(/dataset/);
    });

    it('should categorize workloads into correct buckets', () => {
      const demoData = generateUltimateDemo();
      const { requisitions, candidates } = demoData;

      const result = analyzeLoadVsPerformance(requisitions, candidates);

      // Total hires across buckets should equal sample size
      const totalInBuckets = result.buckets.reduce((sum, b) => sum + b.hireCount, 0);
      expect(totalInBuckets).toBe(result.sampleSize);
    });
  });
});
