import { normalizeSources } from '../sourceNormalizer';
import { Candidate, CandidateDisposition, CandidateSource } from '../../../types';
import type { SourceCategoryMapping } from '../../../types/enrichmentTypes';

// ===== FACTORY =====

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'c-1',
    name: 'Test',
    req_id: 'r-1',
    source: CandidateSource.Other,
    applied_at: new Date('2025-01-01'),
    first_contacted_at: null,
    current_stage: 'APPLIED',
    current_stage_entered_at: new Date('2025-01-01'),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

describe('normalizeSources', () => {
  // ===== CRITICAL RULE: NULL → UNKNOWN =====

  describe('null/empty source → Unknown (NEVER Sourced)', () => {
    it('maps null source to Unknown', () => {
      const c = makeCandidate({ source: null as any, raw_source: undefined });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Unknown');
    });

    it('maps empty string source to Unknown', () => {
      const c = makeCandidate({ source: '', raw_source: '' });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Unknown');
    });

    it('maps undefined raw_source to Unknown', () => {
      const c = makeCandidate({ raw_source: undefined, source: '' });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Unknown');
    });

    it('maps "Other (Not Listed)" to Unknown', () => {
      const c = makeCandidate({ raw_source: 'Other (Not Listed)' });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Unknown');
    });

    it('NEVER maps null to Sourced', () => {
      const c = makeCandidate({ source: null as any, raw_source: undefined });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).not.toBe('Sourced');
    });
  });

  // ===== SOURCED MAPPINGS =====

  describe('Sourced category', () => {
    const sourcedInputs = [
      'Recruiter Submission',
      'Recruiter Sourced',
      'Recruiter',
      'Direct Source',
      'Proactive',
      'Sourced',
      'CRM',
      'LinkedIn Recruiter',
    ];

    it.each(sourcedInputs)('maps "%s" to Sourced', (raw) => {
      const c = makeCandidate({ raw_source: raw });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Sourced');
    });

    it('maps sourced values case-insensitively', () => {
      const c = makeCandidate({ raw_source: 'RECRUITER SUBMISSION' });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Sourced');
    });
  });

  // ===== JOB BOARD MAPPINGS =====

  describe('Applied (Job Board) category', () => {
    const jobBoardInputs = [
      'LinkedIn',
      'Indeed',
      'Glassdoor',
      'ZipRecruiter',
      'Monster',
      'Dice',
      'Hired.com',
      'AngelList',
      'Talentify',
      'Naukri',
      'CareerBuilder',
      'Job Board',
    ];

    it.each(jobBoardInputs)('maps "%s" to Applied (Job Board)', (raw) => {
      const c = makeCandidate({ raw_source: raw });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Applied (Job Board)');
    });
  });

  // ===== CAREER SITE MAPPINGS =====

  describe('Applied (Career Site) category', () => {
    const careerSiteInputs = [
      'Career Site',
      'Career Portal',
      'Company Website',
      'Direct Application',
      'Inbound',
    ];

    it.each(careerSiteInputs)('maps "%s" to Applied (Career Site)', (raw) => {
      const c = makeCandidate({ raw_source: raw });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Applied (Career Site)');
    });

    it('maps substring "career site" via fallback', () => {
      const c = makeCandidate({ raw_source: 'Company Career Site 2025' });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Applied (Career Site)');
    });

    it('maps substring "career portal" via fallback', () => {
      const c = makeCandidate({ raw_source: 'Internal Career Portal' });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Applied (Career Site)');
    });
  });

  // ===== REFERRAL MAPPINGS =====

  describe('Referral category', () => {
    const referralInputs = ['Referral', 'Employee Referral', 'Email a Friend', 'Former Employee Referral'];

    it.each(referralInputs)('maps "%s" to Referral', (raw) => {
      const c = makeCandidate({ raw_source: raw });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Referral');
    });
  });

  // ===== INTERNAL MAPPINGS =====

  describe('Internal category', () => {
    const internalInputs = ['Current Employee', 'Internal', 'Internal Transfer', 'Re-hire', 'Re-hire (Former Employee)'];

    it.each(internalInputs)('maps "%s" to Internal', (raw) => {
      const c = makeCandidate({ raw_source: raw });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Internal');
    });
  });

  // ===== AGENCY MAPPINGS =====

  describe('Agency category', () => {
    const agencyInputs = ['Agency', 'Agency - With Fee', 'Staffing Agency', 'Recruitment Agency', 'Search Firm'];

    it.each(agencyInputs)('maps "%s" to Agency', (raw) => {
      const c = makeCandidate({ raw_source: raw });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Agency');
    });
  });

  // ===== UNIVERSITY MAPPINGS =====

  describe('University category', () => {
    const uniInputs = ['University', 'Campus', 'College', 'Handshake', 'Campus Recruiting'];

    it.each(uniInputs)('maps "%s" to University', (raw) => {
      const c = makeCandidate({ raw_source: raw });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('University');
    });
  });

  // ===== CUSTOM ORG MAPPINGS =====

  describe('custom org mappings', () => {
    it('uses custom mapping over default', () => {
      const c = makeCandidate({ raw_source: 'LinkedIn' });
      const customMappings: SourceCategoryMapping[] = [
        { rawSource: 'LinkedIn', category: 'Sourced' },
      ];
      const { candidates } = normalizeSources([c], customMappings);
      expect(candidates[0].normalized_source_category).toBe('Sourced');
    });

    it('custom mapping is case-insensitive', () => {
      const c = makeCandidate({ raw_source: 'CUSTOM SOURCE' });
      const customMappings: SourceCategoryMapping[] = [
        { rawSource: 'custom source', category: 'Referral' },
      ];
      const { candidates } = normalizeSources([c], customMappings);
      expect(candidates[0].normalized_source_category).toBe('Referral');
    });
  });

  // ===== UNMAPPED SOURCES =====

  describe('unmapped sources', () => {
    it('flags unmapped source values', () => {
      const c = makeCandidate({ raw_source: 'Magical Portal 3000' });
      const { unmappedSources } = normalizeSources([c]);
      expect(unmappedSources).toContain('Magical Portal 3000');
    });

    it('maps unmapped sources to Unknown', () => {
      const c = makeCandidate({ raw_source: 'Magical Portal 3000' });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Unknown');
    });

    it('deduplicates unmapped sources', () => {
      const c1 = makeCandidate({ candidate_id: 'c-1', raw_source: 'Weird Source' });
      const c2 = makeCandidate({ candidate_id: 'c-2', raw_source: 'Weird Source' });
      const { unmappedSources } = normalizeSources([c1, c2]);
      expect(unmappedSources.filter(s => s === 'Weird Source')).toHaveLength(1);
    });

    it('sorts unmapped sources alphabetically', () => {
      const c1 = makeCandidate({ candidate_id: 'c-1', raw_source: 'Zeta Source' });
      const c2 = makeCandidate({ candidate_id: 'c-2', raw_source: 'Alpha Source' });
      const { unmappedSources } = normalizeSources([c1, c2]);
      expect(unmappedSources).toEqual(['Alpha Source', 'Zeta Source']);
    });
  });

  // ===== raw_source PRESERVATION =====

  describe('raw_source preservation', () => {
    it('preserves raw_source on candidate', () => {
      const c = makeCandidate({ raw_source: 'LinkedIn (Sponsored)' });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].raw_source).toBe('LinkedIn (Sponsored)');
    });

    it('falls back to source field if raw_source not set', () => {
      const c = makeCandidate({ source: 'Indeed', raw_source: undefined });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].raw_source).toBe('Indeed');
      expect(candidates[0].normalized_source_category).toBe('Applied (Job Board)');
    });
  });

  // ===== IMMUTABILITY =====

  describe('immutability', () => {
    it('does not mutate input candidates', () => {
      const c = makeCandidate({ raw_source: 'LinkedIn' });
      const original = { ...c };
      normalizeSources([c]);
      expect(c).toEqual(original);
    });
  });

  // ===== EDGE CASES =====

  describe('edge cases', () => {
    it('handles empty candidate array', () => {
      const { candidates, unmappedSources } = normalizeSources([]);
      expect(candidates).toEqual([]);
      expect(unmappedSources).toEqual([]);
    });

    it('handles whitespace-only source', () => {
      const c = makeCandidate({ raw_source: '   ' });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Unknown');
    });

    it('trims source before lookup', () => {
      const c = makeCandidate({ raw_source: '  LinkedIn  ' });
      const { candidates } = normalizeSources([c]);
      expect(candidates[0].normalized_source_category).toBe('Applied (Job Board)');
    });

    it('processes many candidates efficiently', () => {
      const candidates = Array.from({ length: 10000 }, (_, i) =>
        makeCandidate({ candidate_id: `c-${i}`, raw_source: i % 2 === 0 ? 'LinkedIn' : 'Indeed' })
      );
      const start = Date.now();
      const { candidates: result } = normalizeSources(candidates);
      expect(Date.now() - start).toBeLessThan(1000);
      expect(result).toHaveLength(10000);
    });
  });
});

it.each([{ sourced_by_id: 'recruiter-1' }, { is_prospect: true }])('honors explicit Unknown ahead of inferred sourcing: %j', evidence => {
  const candidate = makeCandidate({ raw_source: ' Custom channel ', ...evidence });
  expect(normalizeSources([candidate], [{ rawSource: 'custom channel', category: 'Unknown' }]).candidates[0].normalized_source_category).toBe('Unknown');
  expect(normalizeSources([candidate]).candidates[0].normalized_source_category).toBe('Sourced');
});

describe('no recorded source, but a credit or a prospect flag', () => {
  const base = { candidate_id: 'x', req_id: 'R', applied_at: new Date('2026-07-24'), disposition: 'Active' } as unknown as Candidate;
  it('reads a credited application with no source as Sourced', () => {
    const { candidates } = normalizeSources([{ ...base, source: 'Other', raw_source: undefined, source_type: null, sourced_by_id: 'gh-recruiter-1' } as Candidate]);
    expect(candidates[0].normalized_source_category).toBe('Sourced');
  });
  it('reads a prospect with no source as Sourced', () => {
    const { candidates } = normalizeSources([{ ...base, source: 'Other', source_type: null, is_prospect: true } as Candidate]);
    expect(candidates[0].normalized_source_category).toBe('Sourced');
  });
  it('keeps Unknown when nothing at all was recorded', () => {
    const { candidates } = normalizeSources([{ ...base, source: 'Other', source_type: null } as Candidate]);
    expect(candidates[0].normalized_source_category).toBe('Unknown');
  });
  it('never overrides a channel the ATS did name', () => {
    const { candidates } = normalizeSources([{ ...base, source: 'Employee referral', source_type: 'Referral', sourced_by_id: 'gh-recruiter-1', is_prospect: true } as Candidate]);
    expect(candidates[0].normalized_source_category).toBe('Referral');
  });
});
