import { classifyHires } from '../hireClassifier';
import { Candidate, Event, EventType, CanonicalStage, CandidateDisposition, CandidateSource } from '../../../types';

// ===== FACTORIES =====

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'c-1',
    name: 'Test Candidate',
    req_id: 'r-1',
    source: CandidateSource.Sourced,
    applied_at: new Date('2025-01-01'),
    first_contacted_at: null,
    current_stage: 'HIRED',
    current_stage_entered_at: new Date('2025-03-01'),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    event_id: 'e-1',
    candidate_id: 'c-1',
    req_id: 'r-1',
    event_type: EventType.STAGE_CHANGE,
    from_stage: null,
    to_stage: null,
    actor_user_id: 'u-1',
    event_at: new Date('2025-02-01'),
    metadata_json: null,
    ...overrides,
  };
}

describe('classifyHires', () => {
  // ===== is_hire: STATUS-DRIVEN =====

  describe('is_hire determination', () => {
    it('marks "Begin Onboarding" status as hire', () => {
      const c = makeCandidate({ raw_status: 'Begin Onboarding', hired_at: new Date('2025-03-01') });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(true);
    });

    it('marks "begin onboarding" case-insensitively', () => {
      const c = makeCandidate({ raw_status: 'BEGIN ONBOARDING - PENDING', hired_at: new Date('2025-03-01') });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(true);
    });

    it('marks "ONB Completed" as hire', () => {
      const c = makeCandidate({ raw_status: 'Onboarding Completed', hired_at: new Date('2025-03-01') });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(true);
    });

    it('marks "Offer Accepted" as hire', () => {
      const c = makeCandidate({ raw_status: 'Offer Accepted', hired_at: new Date('2025-03-01') });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(true);
    });

    it('marks "Closed Requisition" with hire_date as hire', () => {
      const c = makeCandidate({ raw_status: 'Closed Requisition', hired_at: new Date('2025-03-01') });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(true);
    });

    it('does NOT mark "Closed Requisition" without hire_date as hire', () => {
      const c = makeCandidate({ raw_status: 'Closed Requisition', hired_at: null });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(false);
    });

    it('falls back to Hired disposition when no raw_status', () => {
      const c = makeCandidate({ disposition: CandidateDisposition.Hired });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(true);
    });

    it('marks Active disposition without hire status as non-hire', () => {
      const c = makeCandidate({ disposition: CandidateDisposition.Active, raw_status: 'Interviewing' });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(false);
    });
  });

  // ===== ERRONEOUS HIRE DATES =====

  describe('has_erroneous_hire_date', () => {
    it('flags "Offer Declined" with hire_date as erroneous', () => {
      const c = makeCandidate({ raw_status: 'Offer Declined', hired_at: new Date('2025-03-01') });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(false);
      expect(candidates[0].has_erroneous_hire_date).toBe(true);
    });

    it('flags "Offer Rejected" with hire_date as erroneous', () => {
      const c = makeCandidate({ raw_status: 'Offer Rejected', hired_at: new Date('2025-03-01') });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(false);
      expect(candidates[0].has_erroneous_hire_date).toBe(true);
    });

    it('flags "Offer Rescinded" with hire_date as erroneous', () => {
      const c = makeCandidate({ raw_status: 'Offer Rescinded', hired_at: new Date('2025-03-01') });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(false);
      expect(candidates[0].has_erroneous_hire_date).toBe(true);
    });

    it('flags "Candidate Withdrew" with hire_date as erroneous', () => {
      const c = makeCandidate({ raw_status: 'Candidate Withdrew', hired_at: new Date('2025-03-01') });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(false);
      expect(candidates[0].has_erroneous_hire_date).toBe(true);
    });

    it('flags "Interviewed; Not Selected" with hire_date as erroneous', () => {
      const c = makeCandidate({ raw_status: 'Interviewed; Not Selected', hired_at: new Date('2025-03-01') });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(false);
      expect(candidates[0].has_erroneous_hire_date).toBe(true);
    });

    it('does NOT flag non-hire without hire_date', () => {
      const c = makeCandidate({ raw_status: 'Offer Declined', hired_at: null });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].has_erroneous_hire_date).toBe(false);
    });

    it('does NOT flag true hires', () => {
      const c = makeCandidate({ raw_status: 'Begin Onboarding', hired_at: new Date('2025-03-01') });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].has_erroneous_hire_date).toBe(false);
    });
  });

  // ===== is_recruited_hire =====

  describe('is_recruited_hire', () => {
    it('returns true when stage timestamps exist', () => {
      const c = makeCandidate({
        raw_status: 'Begin Onboarding',
        hired_at: new Date('2025-03-01'),
        stage_timestamps: { screen_at: new Date('2025-01-15') },
      });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_recruited_hire).toBe(true);
    });

    it('returns true when STAGE_CHANGE event exists to SCREEN', () => {
      const c = makeCandidate({
        raw_status: 'Begin Onboarding',
        hired_at: new Date('2025-03-01'),
      });
      const e = makeEvent({ candidate_id: 'c-1', to_stage: CanonicalStage.SCREEN });
      const { candidates } = classifyHires([c], [e]);
      expect(candidates[0].is_recruited_hire).toBe(true);
    });

    it('returns true when STAGE_CHANGE event exists to OFFER', () => {
      const c = makeCandidate({
        raw_status: 'Offer Accepted',
        hired_at: new Date('2025-03-01'),
      });
      const e = makeEvent({ candidate_id: 'c-1', to_stage: CanonicalStage.OFFER });
      const { candidates } = classifyHires([c], [e]);
      expect(candidates[0].is_recruited_hire).toBe(true);
    });

    it('returns true when first_contacted_at exists (submission evidence)', () => {
      const c = makeCandidate({
        raw_status: 'Begin Onboarding',
        hired_at: new Date('2025-03-01'),
        first_contacted_at: new Date('2025-01-10'),
      });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_recruited_hire).toBe(true);
    });

    it('returns false when no evidence and null/unknown source', () => {
      const c = makeCandidate({
        raw_status: 'Begin Onboarding',
        hired_at: new Date('2025-03-01'),
        source: 'Unknown',
        raw_source: undefined,
        first_contacted_at: null,
      });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_recruited_hire).toBe(false);
    });

    it('returns true with known source even without stage evidence (benefit of doubt)', () => {
      const c = makeCandidate({
        raw_status: 'Begin Onboarding',
        hired_at: new Date('2025-03-01'),
        source: 'LinkedIn',
        first_contacted_at: null,
      });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_recruited_hire).toBe(true);
    });

    it('returns false for non-hires', () => {
      const c = makeCandidate({ disposition: CandidateDisposition.Active });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_recruited_hire).toBe(false);
    });
  });

  // ===== hire_type =====

  describe('hire_type', () => {
    it('returns "recruited" for recruited hire', () => {
      const c = makeCandidate({
        raw_status: 'Begin Onboarding',
        hired_at: new Date('2025-03-01'),
        stage_timestamps: { screen_at: new Date('2025-01-15') },
      });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].hire_type).toBe('recruited');
    });

    it('returns "acquisition" for ONB paperwork with no source and no stages', () => {
      const c = makeCandidate({
        raw_status: 'ONB Paperwork Only',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2025-03-01'),
        source: 'Unknown',
        raw_source: undefined,
        first_contacted_at: null,
      });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].hire_type).toBe('acquisition');
    });

    it('returns "internal_transfer" for current employee source', () => {
      const c = makeCandidate({
        raw_status: 'Begin Onboarding',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2025-03-01'),
        source: 'Current Employee',
        raw_source: 'Current Employee',
        first_contacted_at: null,
      });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].hire_type).toBe('internal_transfer');
    });

    it('returns "conversion" for re-hire source', () => {
      const c = makeCandidate({
        raw_status: 'Begin Onboarding',
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2025-03-01'),
        source: 'Re-hire (Former Employee)',
        raw_source: 'Re-hire (Former Employee)',
        first_contacted_at: null,
      });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].hire_type).toBe('conversion');
    });

    it('returns undefined for non-hires', () => {
      const c = makeCandidate({ disposition: CandidateDisposition.Active });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].hire_type).toBeUndefined();
    });
  });

  // ===== DIAGNOSTICS =====

  describe('diagnostics', () => {
    it('counts hires correctly', () => {
      const candidates = [
        makeCandidate({ candidate_id: 'c-1', raw_status: 'Begin Onboarding', hired_at: new Date('2025-03-01'), stage_timestamps: { screen_at: new Date() } }),
        makeCandidate({ candidate_id: 'c-2', raw_status: 'Offer Declined', hired_at: new Date('2025-03-02') }),
        makeCandidate({ candidate_id: 'c-3', disposition: CandidateDisposition.Hired, hired_at: new Date('2025-03-03'), stage_timestamps: { offer_at: new Date() } }),
      ];
      const { diagnostics } = classifyHires(candidates, []);
      expect(diagnostics.totalCandidates).toBe(3);
      expect(diagnostics.hireCount).toBe(2);
      expect(diagnostics.erroneousHireDateCount).toBe(1);
      expect(diagnostics.recruitedHireCount).toBe(2);
    });

    it('counts hire types', () => {
      const candidates = [
        makeCandidate({ candidate_id: 'c-1', raw_status: 'Begin Onboarding', hired_at: new Date(), stage_timestamps: { screen_at: new Date() } }),
        makeCandidate({ candidate_id: 'c-2', disposition: CandidateDisposition.Hired, hired_at: new Date(), source: 'Unknown', first_contacted_at: null }),
      ];
      const { diagnostics } = classifyHires(candidates, []);
      expect(diagnostics.hireTypeCounts.recruited).toBe(1);
      expect(diagnostics.hireTypeCounts.acquisition).toBe(1);
    });
  });

  // ===== IMMUTABILITY =====

  describe('immutability', () => {
    it('does not mutate input candidates', () => {
      const c = makeCandidate({ raw_status: 'Begin Onboarding', hired_at: new Date() });
      const original = { ...c };
      classifyHires([c], []);
      expect(c).toEqual(original);
    });

    it('does not mutate input events', () => {
      const e = makeEvent({ to_stage: CanonicalStage.SCREEN });
      const original = { ...e };
      classifyHires([makeCandidate()], [e]);
      expect(e).toEqual(original);
    });
  });

  // ===== EDGE CASES =====

  describe('edge cases', () => {
    it('handles empty inputs', () => {
      const { candidates, diagnostics } = classifyHires([], []);
      expect(candidates).toEqual([]);
      expect(diagnostics.totalCandidates).toBe(0);
    });

    it('handles candidate with no raw_status and no disposition match', () => {
      const c = makeCandidate({ raw_status: undefined, disposition: CandidateDisposition.Active });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(false);
    });

    it('handles candidate with empty raw_status string', () => {
      const c = makeCandidate({ raw_status: '', disposition: CandidateDisposition.Hired });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(true); // falls back to disposition
    });

    it('handles multiple stage timestamps', () => {
      const c = makeCandidate({
        raw_status: 'Offer Accepted',
        hired_at: new Date('2025-03-01'),
        stage_timestamps: {
          screen_at: new Date('2025-01-10'),
          hm_screen_at: new Date('2025-01-20'),
          onsite_at: new Date('2025-02-01'),
          offer_at: new Date('2025-02-15'),
        },
      });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_recruited_hire).toBe(true);
      expect(candidates[0].hire_type).toBe('recruited');
    });

    it('handles "ONB " prefix status (with space)', () => {
      const c = makeCandidate({ raw_status: 'ONB Complete', hired_at: new Date('2025-03-01') });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_hire).toBe(true);
    });

    it('handles "Other (Not Listed)" source as unknown', () => {
      const c = makeCandidate({
        disposition: CandidateDisposition.Hired,
        hired_at: new Date('2025-03-01'),
        source: 'Other (Not Listed)',
        raw_source: 'Other (Not Listed)',
        first_contacted_at: null,
      });
      const { candidates } = classifyHires([c], []);
      expect(candidates[0].is_recruited_hire).toBe(false);
    });

    it('processes multiple candidates independently', () => {
      const c1 = makeCandidate({ candidate_id: 'c-1', raw_status: 'Begin Onboarding', hired_at: new Date(), first_contacted_at: new Date() });
      const c2 = makeCandidate({ candidate_id: 'c-2', raw_status: 'Offer Declined', hired_at: new Date() });
      const c3 = makeCandidate({ candidate_id: 'c-3', disposition: CandidateDisposition.Active });
      const { candidates } = classifyHires([c1, c2, c3], []);
      expect(candidates[0].is_hire).toBe(true);
      expect(candidates[1].is_hire).toBe(false);
      expect(candidates[2].is_hire).toBe(false);
    });
  });
});
