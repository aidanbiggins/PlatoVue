/**
 * nullSourceBucketing.test.ts — Regression tests for null/empty source bucketing
 *
 * BUG: Candidates with no direct source column value but with a
 * "Last Resume Submissions:Recruiter" timestamp get source = "Sourced"
 * via the timestamp-based fallback (icimsParser.ts lines 582-597).
 * This misclassifies bulk onboarding records (e.g., staff joining through an acquisition)
 * that were never actively recruited.
 *
 * The correct behavior: if the candidate has no explicit source, they
 * should remain "Unknown" — the presence of a Recruiter submission
 * timestamp alone does not prove active sourcing.
 *
 * Additionally, calculateSourceEffectiveness should bucket candidates
 * with null/empty/undefined source into "Unknown", not "Sourced".
 */

import { parseICIMSSingleFile } from '../icimsParser';
import { calculateSourceEffectiveness } from '../metricsEngine';
import {
  Candidate,
  CandidateDisposition,
  CandidateSource,
  Requisition,
  RequisitionStatus,
  LocationType,
  LocationRegion,
  HeadcountType,
} from '../../types/entities';

// Suppress console.log noise from parser during tests
beforeAll(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => {
  jest.restoreAllMocks();
});

// ─────────────────────────────────────────────────────────────
// Fixtures: iCIMS parser tests
// ─────────────────────────────────────────────────────────────

const BASE_HEADERS = [
  'Job : Requisition ID',
  'Person : System ID',
  'Person : Full Name: First Last',
  'Job : Job Title and Job Code',
  'Job : Office Location',
  'Hiring Manager : Full Name: First Last',
  'Recruiter : Full Name: First Last',
  'Job : Business Unit',
  'Job : Department',
];

function buildCSV(headers: string[], rows: Record<string, string>[]): string {
  const headerLine = headers.map(h => `"${h}"`).join(',');
  const dataLines = rows.map(row =>
    headers.map(h => {
      const val = row[h] ?? '';
      return `"${val}"`;
    }).join(',')
  );
  return [headerLine, ...dataLines].join('\n');
}

function baseRow(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    'Job : Requisition ID': 'REQ-100',
    'Person : System ID': 'P-200',
    'Person : Full Name: First Last': 'Test Candidate',
    'Job : Job Title and Job Code': 'Software Engineer',
    'Job : Office Location': 'New York, NY',
    'Hiring Manager : Full Name: First Last': 'Alice Manager',
    'Recruiter : Full Name: First Last': 'Bob Recruiter',
    'Job : Business Unit': 'Engineering',
    'Job : Department': 'Platform',
    ...overrides,
  };
}

function singleRowCSV(
  rowOverrides: Record<string, string> = {},
  extraHeaders: string[] = []
): string {
  const allHeaders = [...BASE_HEADERS, ...extraHeaders];
  return buildCSV(allHeaders, [baseRow(rowOverrides)]);
}

// ─────────────────────────────────────────────────────────────
// Fixtures: metricsEngine tests
// ─────────────────────────────────────────────────────────────

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1',
    req_title: 'Software Engineer',
    function: 'Engineering',
    job_family: 'Software',
    level: 'L4',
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
    name: 'Jane Doe',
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

const WIDE_DATE_FILTER = {
  dateRange: {
    startDate: new Date('2024-01-01'),
    endDate: new Date('2025-12-31'),
  },
  useWeighted: false,
  normalizeByLoad: false,
};

// ─────────────────────────────────────────────────────────────
// iCIMS Parser: timestamp-based source fallback
// ─────────────────────────────────────────────────────────────

describe('iCIMS parser — null source bucketing', () => {
  test('candidate with NO direct source but WITH Recruiter timestamp should be Unknown, not Sourced', () => {
    // Simulate a bulk onboarding record (acquired company) that has a Recruiter
    // submission timestamp but was never actively sourced
    const recruiterCol = 'Last Resume Submissions: Recruiter';
    const csv = singleRowCSV(
      { [recruiterCol]: '3/15/2024 10:00:00 AM' },
      [recruiterCol]
    );

    const result = parseICIMSSingleFile(csv);

    expect(result.candidates).toHaveLength(1);
    // BUG: Currently returns 'Sourced' because SOURCE_COLUMN_MAP['Recruiter'] = 'Sourced'
    // EXPECTED: Should remain 'Unknown' — a Recruiter submission timestamp
    // alone does not prove active sourcing
    expect(result.candidates[0].source).toBe('Unknown');
  });

  test('candidate with ONLY Recruiter timestamp and no other source evidence stays Unknown', () => {
    // Another pattern: a paperwork-only onboarding candidate (e.g. from an acquisition)
    const recruiterCol = 'Last Resume Submissions: Recruiter';
    const csv = singleRowCSV(
      {
        'Person : System ID': 'P-ONB-001',
        'Person : Full Name: First Last': 'Acquisition Employee',
        [recruiterCol]: '6/1/2024 8:00:00 AM',
      },
      [recruiterCol]
    );

    const result = parseICIMSSingleFile(csv);

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].source).toBe('Unknown');
  });

  test('candidate with explicit Source column value still uses that value (not overridden)', () => {
    // Sanity check: direct source should still take priority
    const recruiterCol = 'Last Resume Submissions: Recruiter';
    const csv = singleRowCSV(
      {
        'Source': 'Employee Referral',
        [recruiterCol]: '3/15/2024 10:00:00 AM',
      },
      ['Source', recruiterCol]
    );

    const result = parseICIMSSingleFile(csv);

    expect(result.candidates).toHaveLength(1);
    // Direct source should win over timestamp fallback
    expect(result.candidates[0].source).toBe('Referral');
  });

  test('stats.sourcesInferred should count Unknown, not Sourced, for timestamp-only candidates', () => {
    const recruiterCol = 'Last Resume Submissions: Recruiter';
    const headers = [...BASE_HEADERS, recruiterCol];
    const rows = [
      baseRow({
        'Person : System ID': 'P-1',
        [recruiterCol]: '3/15/2024 10:00:00 AM',
      }),
      baseRow({
        'Person : System ID': 'P-2',
        [recruiterCol]: '4/1/2024 9:00:00 AM',
      }),
    ];
    const csv = buildCSV(headers, rows);

    const result = parseICIMSSingleFile(csv);

    expect(result.candidates).toHaveLength(2);
    // Both should be Unknown, not Sourced
    expect(result.stats.sourcesInferred['Unknown']).toBe(2);
    expect(result.stats.sourcesInferred['Sourced']).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────
// metricsEngine: source effectiveness bucketing
// ─────────────────────────────────────────────────────────────

describe('calculateSourceEffectiveness — null/empty source bucketing', () => {
  const req = makeReq();

  test('candidate with null source buckets to "Unknown", not "Sourced"', () => {
    const candidates: Candidate[] = [
      makeCandidate({
        candidate_id: 'C-null',
        source: null as unknown as CandidateSource,
      }),
      makeCandidate({
        candidate_id: 'C-sourced',
        source: CandidateSource.Sourced,
      }),
    ];

    const result = calculateSourceEffectiveness(
      candidates,
      [req],
      [],
      WIDE_DATE_FILTER
    );

    const sourceNames = result.bySource.map(s => s.source);
    expect(sourceNames).toContain('Unknown');
    expect(sourceNames).toContain('Sourced');

    const unknownBucket = result.bySource.find(s => s.source === 'Unknown');
    const sourcedBucket = result.bySource.find(s => s.source === 'Sourced');

    expect(unknownBucket).toBeDefined();
    expect(unknownBucket!.totalCandidates).toBe(1);

    expect(sourcedBucket).toBeDefined();
    expect(sourcedBucket!.totalCandidates).toBe(1);
  });

  test('candidate with empty string source buckets to "Unknown"', () => {
    const candidates: Candidate[] = [
      makeCandidate({
        candidate_id: 'C-empty',
        source: '' as CandidateSource,
      }),
    ];

    const result = calculateSourceEffectiveness(
      candidates,
      [req],
      [],
      WIDE_DATE_FILTER
    );

    const sourceNames = result.bySource.map(s => s.source);
    expect(sourceNames).toContain('Unknown');
    // Empty string should NOT create its own bucket
    expect(sourceNames).not.toContain('');
  });

  test('candidate with source "Unknown" stays in Unknown bucket (not mixed with Sourced)', () => {
    const candidates: Candidate[] = [
      makeCandidate({
        candidate_id: 'C-unknown',
        source: 'Unknown',
      }),
      makeCandidate({
        candidate_id: 'C-sourced',
        source: CandidateSource.Sourced,
        applied_at: new Date('2024-03-01'),
      }),
    ];

    const result = calculateSourceEffectiveness(
      candidates,
      [req],
      [],
      WIDE_DATE_FILTER
    );

    const unknownBucket = result.bySource.find(s => s.source === 'Unknown');
    const sourcedBucket = result.bySource.find(s => s.source === 'Sourced');

    expect(unknownBucket).toBeDefined();
    expect(unknownBucket!.totalCandidates).toBe(1);

    expect(sourcedBucket).toBeDefined();
    expect(sourcedBucket!.totalCandidates).toBe(1);
  });

  test('source distribution percentages do not lump Unknown into Sourced', () => {
    const candidates: Candidate[] = [
      makeCandidate({
        candidate_id: 'C-1',
        source: null as unknown as CandidateSource,
      }),
      makeCandidate({
        candidate_id: 'C-2',
        source: CandidateSource.Sourced,
        applied_at: new Date('2024-03-01'),
      }),
      makeCandidate({
        candidate_id: 'C-3',
        source: CandidateSource.Referral,
        applied_at: new Date('2024-04-01'),
      }),
    ];

    const result = calculateSourceEffectiveness(
      candidates,
      [req],
      [],
      WIDE_DATE_FILTER
    );

    const unknownDist = result.sourceDistribution.find(d => d.source === 'Unknown');
    const sourcedDist = result.sourceDistribution.find(d => d.source === 'Sourced');

    // Each should be ~33%, not Sourced at 66%
    expect(unknownDist).toBeDefined();
    expect(sourcedDist).toBeDefined();
    // percentages are 0-100 scale
    expect(sourcedDist!.percentage).toBeCloseTo(100 / 3, 0);
    expect(unknownDist!.percentage).toBeCloseTo(100 / 3, 0);
  });
});
