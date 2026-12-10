/**
 * Load vs Performance Analysis
 *
 * Tests the hypothesis: "Recruiters hire faster when they have a manageable number of reqs"
 *
 * Method:
 * 1. Find the hires dated inside the period asked about, with a measurable
 *    time to hire
 * 2. For each hire, calculate the recruiter's concurrent req load at that time
 * 3. Group by load buckets (1-5, 6-10, 11-15, 16+)
 * 4. Calculate median time to hire per bucket
 * 5. Return correlation data
 *
 * The clock here runs from the candidate's application to their hire date —
 * that is TIME TO HIRE, not time to fill, and every field and label says so.
 * Time to fill starts at the opening the hire filled (`fillClock.ts`); this
 * analysis deliberately measures the candidate-side clock because it is
 * computable from the candidate alone, so no hire drops out for want of a
 * requisition open date.
 */

import { Requisition, Candidate, RequisitionStatus, CandidateDisposition } from '../types';
import { timeToHireDays } from './fillClock';

export interface LoadBucket {
  label: string;
  minReqs: number;
  maxReqs: number;
  hireCount: number;
  /** Median days from application to hire in this bucket. Null when nothing is measurable. */
  medianTimeToHire: number | null;
  /** Mean days from application to hire in this bucket. Null when nothing is measurable. */
  avgTimeToHire: number | null;
  /** The per-hire day counts behind the two figures above. */
  timeToHireValues: number[];
  /** The hires behind `hireCount`, in the same order as `timeToHireValues`. */
  hireCandidateIds: string[];
}

export interface LoadVsPerformanceResult {
  buckets: LoadBucket[];
  correlation: {
    direction: 'positive' | 'negative' | 'none';
    strength: 'strong' | 'moderate' | 'weak' | 'none';
    description: string;
  };
  sampleSize: number;
  confidence: 'HIGH' | 'MED' | 'LOW' | 'INSUFFICIENT';
  insight: string;
}

/**
 * Calculate median of an array
 */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Calculate average of an array
 */
function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * For a given hire date and recruiter, count how many reqs were open at that time
 */
function countConcurrentReqs(
  recruiterId: string,
  hireDate: Date,
  requisitions: Requisition[]
): number {
  return requisitions.filter(req => {
    if (req.recruiter_id !== recruiterId) return false;

    // Req was open before or on hire date
    const openedBefore = req.opened_at && req.opened_at <= hireDate;

    // Req was either still open, or closed after the hire date
    const stillOpenOrClosedLater =
      req.status === RequisitionStatus.Open ||
      (req.closed_at && req.closed_at >= hireDate);

    return openedBefore && stillOpenOrClosedLater;
  }).length;
}

/**
 * Analyze the relationship between recruiter workload and hiring speed
 */
export function analyzeLoadVsPerformance(
  requisitions: Requisition[],
  candidates: Candidate[],
  /**
   * The period the hires are drawn from (the master date range), inclusive.
   * The loaded rows are whatever the admin data window kept, so without a
   * period the sample was never a period anyone chose.
   */
  hiredWithin?: { startDate: Date; endDate: Date } | null
): LoadVsPerformanceResult {
  // Define load buckets
  const bucketDefs = [
    { label: '1-5 reqs', minReqs: 1, maxReqs: 5 },
    { label: '6-10 reqs', minReqs: 6, maxReqs: 10 },
    { label: '11-15 reqs', minReqs: 11, maxReqs: 15 },
    { label: '16+ reqs', minReqs: 16, maxReqs: Infinity },
  ];

  // Initialize buckets
  const buckets: LoadBucket[] = bucketDefs.map(def => ({
    ...def,
    hireCount: 0,
    medianTimeToHire: null,
    avgTimeToHire: null,
    timeToHireValues: [],
    hireCandidateIds: [],
  }));

  // Hires in the period with both ends of the application-to-hire clock
  const hires = candidates.filter(c =>
    c.disposition === CandidateDisposition.Hired &&
    c.hired_at &&
    c.applied_at &&
    (!hiredWithin || (c.hired_at >= hiredWithin.startDate && c.hired_at <= hiredWithin.endDate))
  );

  // For each hire, calculate concurrent load and time to hire
  for (const hire of hires) {
    const req = requisitions.find(r => r.req_id === hire.req_id);
    if (!req || !req.recruiter_id || !hire.hired_at || !hire.applied_at) continue;

    // Null when the ATS's own dates run backwards — a data fault, not a fast
    // hire. Such a hire is excluded rather than counted as 0 days.
    const timeToHire = timeToHireDays(hire);
    if (timeToHire === null || timeToHire > 365) continue; // Sanity check

    const concurrentLoad = countConcurrentReqs(
      req.recruiter_id,
      hire.hired_at,
      requisitions
    );

    // Find the right bucket
    const bucket = buckets.find(b =>
      concurrentLoad >= b.minReqs && concurrentLoad <= b.maxReqs
    );

    if (bucket) {
      bucket.hireCount++;
      bucket.timeToHireValues.push(timeToHire);
      bucket.hireCandidateIds.push(hire.candidate_id);
    }
  }

  // Calculate stats for each bucket
  for (const bucket of buckets) {
    bucket.medianTimeToHire = median(bucket.timeToHireValues);
    bucket.avgTimeToHire = average(bucket.timeToHireValues);
  }

  // Calculate correlation
  const bucketsWithData = buckets.filter(b => b.medianTimeToHire !== null && b.hireCount >= 3);

  let correlation: LoadVsPerformanceResult['correlation'];
  let insight: string;

  if (bucketsWithData.length < 2) {
    correlation = {
      direction: 'none',
      strength: 'none',
      description: 'Insufficient data across load buckets',
    };
    insight = 'Not enough data to determine relationship between workload and hiring speed.';
  } else {
    // Check if time to hire increases with load (positive correlation = higher load = slower).
    // Both buckets are in `bucketsWithData`, so both medians are non-null.
    const firstBucket = bucketsWithData[0];
    const lastBucket = bucketsWithData[bucketsWithData.length - 1];

    const daysDiff = (lastBucket.medianTimeToHire ?? 0) - (firstBucket.medianTimeToHire ?? 0);
    const percentDiff = firstBucket.medianTimeToHire
      ? (daysDiff / firstBucket.medianTimeToHire) * 100
      : 0;

    if (percentDiff > 30) {
      correlation = {
        direction: 'positive',
        strength: percentDiff > 50 ? 'strong' : 'moderate',
        description: `Higher workload correlates with ${Math.round(percentDiff)}% slower hiring`,
      };
      insight = `Data supports the thesis: Recruiters with ${firstBucket.label} hire in ~${Math.round(firstBucket.medianTimeToHire ?? 0)} days from application, while those with ${lastBucket.label} take ~${Math.round(lastBucket.medianTimeToHire ?? 0)} days (+${Math.round(daysDiff)} days).`;
    } else if (percentDiff < -30) {
      correlation = {
        direction: 'negative',
        strength: percentDiff < -50 ? 'strong' : 'moderate',
        description: 'Higher workload correlates with faster hiring (unexpected)',
      };
      insight = `Counterintuitively, recruiters with higher loads hire faster. This may indicate that high performers get more reqs assigned to them.`;
    } else {
      correlation = {
        direction: 'none',
        strength: 'weak',
        description: 'No significant correlation between workload and hiring speed',
      };
      insight = `Workload doesn't significantly impact hiring speed in this period. Other factors (req difficulty, candidate quality) may be more important.`;
    }
  }

  const totalSample = buckets.reduce((sum, b) => sum + b.hireCount, 0);

  return {
    buckets,
    correlation,
    sampleSize: totalSample,
    confidence: totalSample >= 50 ? 'HIGH' : totalSample >= 20 ? 'MED' : totalSample >= 10 ? 'LOW' : 'INSUFFICIENT',
    insight,
  };
}

/**
 * Format the analysis as a summary for display
 */
export function formatLoadVsPerformanceSummary(result: LoadVsPerformanceResult): string {
  const lines: string[] = [];

  lines.push(`**Analysis: Workload vs. Hiring Speed** (n=${result.sampleSize})`);
  lines.push('');

  for (const bucket of result.buckets) {
    if (bucket.hireCount > 0) {
      const medianDays = bucket.medianTimeToHire;
      const shown = medianDays === null ? 'N/A' : medianDays.toFixed(0);
      lines.push(`• ${bucket.label}: ${shown} days median time to hire (${bucket.hireCount} hires)`);
    }
  }

  lines.push('');
  lines.push(`**Finding:** ${result.insight}`);

  return lines.join('\n');
}
