/**
 * Regression test: Source effectiveness should count only recruited hires
 *
 * BUG: paperwork-only onboarding candidates with null source → "Unknown" bucket
 * were counted as hires in source effectiveness, making "Unknown" appear as
 * a "High Efficiency Channel" when it's really acquisition bulk-loads.
 *
 * FIX: calculateSourceEffectiveness should use is_recruited_hire for hire
 * counts, not is_hire. Non-recruited hires (acquisitions, internal transfers)
 * are not attributable to any recruiting source channel.
 */
import { calculateSourceEffectiveness } from '../metricsEngine';
import {
  Candidate,
  Requisition,
  CandidateDisposition,
  CandidateSource,
  RequisitionStatus,
  LocationType,
  LocationRegion,
  HeadcountType,
} from '../../types';

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1',
    req_title: 'Test',
    function: 'Engineering',
    job_family: 'Software',
    level: 'IC3',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date('2024-01-01'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-1',
    recruiter_id: 'REC-1',
    business_unit: null,
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'C-1',
    name: 'Test',
    req_id: 'REQ-1',
    source: CandidateSource.Sourced,
    applied_at: new Date('2024-02-01'),
    first_contacted_at: null,
    current_stage: 'APPLIED',
    current_stage_entered_at: new Date('2024-02-01'),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

const WIDE_FILTER = {
  dateRange: { startDate: new Date('2024-01-01'), endDate: new Date('2025-12-31') },
  useWeighted: false,
  normalizeByLoad: false,
};

describe('Source effectiveness — recruited hires only', () => {
  const req = makeReq();

  test('accepts a concentrated imported interview history without argument-stack overflow', () => {
    const candidate = makeCandidate({
      stage_timestamps: { interviews: Array.from({ length: 200000 }, () => ({ date: new Date('2024-01-20') })) } as Candidate['stage_timestamps'],
    });
    expect(() => calculateSourceEffectiveness([candidate], [req], [], WIDE_FILTER)).not.toThrow();
  });

  test('non-recruited acquisition hires in Unknown bucket should NOT count as hires', () => {
    const candidates: Candidate[] = [
      // 3 paperwork-only onboarding candidates — null source, not recruited, but is_hire=true
      makeCandidate({
        candidate_id: 'C-acq-1',
        source: '' as any,
        normalized_source_category: 'Unknown',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-06-01'),
        is_hire: true,
        is_recruited_hire: false,
        hire_type: 'acquisition',
      }),
      makeCandidate({
        candidate_id: 'C-acq-2',
        source: '' as any,
        normalized_source_category: 'Unknown',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-07-01'),
        is_hire: true,
        is_recruited_hire: false,
        hire_type: 'acquisition',
      }),
      makeCandidate({
        candidate_id: 'C-acq-3',
        source: '' as any,
        normalized_source_category: 'Unknown',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-08-01'),
        is_hire: true,
        is_recruited_hire: false,
        hire_type: 'acquisition',
      }),
      // 1 real recruited hire from LinkedIn
      makeCandidate({
        candidate_id: 'C-recruited-1',
        source: 'LinkedIn',
        normalized_source_category: 'Applied (Job Board)',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-09-01'),
        is_hire: true,
        is_recruited_hire: true,
        hire_type: 'recruited',
      }),
      // 5 active candidates from LinkedIn (not hired)
      ...Array.from({ length: 5 }, (_, i) => makeCandidate({
        candidate_id: `C-active-${i}`,
        source: 'LinkedIn',
        normalized_source_category: 'Applied (Job Board)',
      })),
    ];

    const result = calculateSourceEffectiveness(candidates, [req], [], WIDE_FILTER);

    const unknownBucket = result.bySource.find(s => s.source === 'Unknown');
    const jobBoardBucket = result.bySource.find(s => s.source === 'Applied (Job Board)');

    // Unknown should have 3 candidates but 0 recruited hires
    expect(unknownBucket).toBeDefined();
    expect(unknownBucket!.totalCandidates).toBe(3);
    expect(unknownBucket!.hires).toBe(0); // NOT 3 — acquisitions aren't recruited hires

    // Job Board should have 6 candidates and 1 recruited hire
    expect(jobBoardBucket).toBeDefined();
    expect(jobBoardBucket!.totalCandidates).toBe(6);
    expect(jobBoardBucket!.hires).toBe(1);
  });

  test('Unknown should NOT appear as a High Efficiency Channel', () => {
    const candidates: Candidate[] = [
      // 10 acquisition "hires" in Unknown
      ...Array.from({ length: 10 }, (_, i) => makeCandidate({
        candidate_id: `C-acq-${i}`,
        source: '' as any,
        normalized_source_category: 'Unknown',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-06-01'),
        is_hire: true,
        is_recruited_hire: false,
      })),
      // 20 active candidates from Sourced, 2 recruited hires
      ...Array.from({ length: 20 }, (_, i) => makeCandidate({
        candidate_id: `C-sourced-${i}`,
        source: CandidateSource.Sourced,
        normalized_source_category: 'Sourced',
        ...(i < 2 ? {
          disposition: CandidateDisposition.Hired,
          hired_at: new Date('2024-07-01'),
          is_hire: true,
          is_recruited_hire: true,
        } : {}),
      })),
    ];

    const result = calculateSourceEffectiveness(candidates, [req], [], WIDE_FILTER);

    const unknownBucket = result.bySource.find(s => s.source === 'Unknown');
    // With 0 hires, candidates/hire is null — Unknown is NOT efficient
    expect(unknownBucket!.hires).toBe(0);
    expect(unknownBucket!.hireRate).toBe(0);
  });

  test('recruited hires are still counted correctly', () => {
    const candidates: Candidate[] = [
      makeCandidate({
        candidate_id: 'C-1',
        source: CandidateSource.Referral,
        normalized_source_category: 'Referral',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-06-01'),
        is_hire: true,
        is_recruited_hire: true,
      }),
      makeCandidate({
        candidate_id: 'C-2',
        source: CandidateSource.Referral,
        normalized_source_category: 'Referral',
      }),
    ];

    const result = calculateSourceEffectiveness(candidates, [req], [], WIDE_FILTER);

    const referralBucket = result.bySource.find(s => s.source === 'Referral');
    expect(referralBucket!.hires).toBe(1);
    expect(referralBucket!.totalCandidates).toBe(2);
  });

  test('fallback: if enrichment has not run (is_recruited_hire undefined), falls back to isEffectiveHire', () => {
    const candidates: Candidate[] = [
      makeCandidate({
        candidate_id: 'C-1',
        source: CandidateSource.Sourced,
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2024-06-01'),
        // No enrichment fields set
      }),
    ];

    const result = calculateSourceEffectiveness(candidates, [req], [], WIDE_FILTER);

    const sourcedBucket = result.bySource.find(s => s.source === 'Sourced');
    expect(sourcedBucket!.hires).toBe(1); // Falls back to isEffectiveHire
  });
});
