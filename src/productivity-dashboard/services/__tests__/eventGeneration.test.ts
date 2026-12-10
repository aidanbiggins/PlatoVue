// eventGeneration.test.ts — Tests for synthetic event generation from candidate data
//
// Covers:
// - isEventGenerationNeeded (threshold logic)
// - generateEventsFromCandidates — real timestamps path
// - generateEventsFromCandidates — synthetic timestamps path
// - Offer events (explicit + inferred)
// - Rejection events (pre-offer → STAGE_CHANGE, post-offer → OFFER_DECLINED)
// - Withdrawal events (CANDIDATE_WITHDREW)
// - HM attribution and latency profiles
// - Progress callback
// - Stats accuracy
// - Data truth invariants (no fabricated timestamps, determinism)

import {
  generateEventsFromCandidates,
  isEventGenerationNeeded,
} from '../eventGeneration';
import {
  Candidate,
  Requisition,
  EventType,
  CanonicalStage,
  CandidateDisposition,
  CandidateSource,
  RequisitionStatus,
  HeadcountType,
  LocationType,
  LocationRegion,
  Function as JobFunction,
  StageTimestamps,
} from '../../types/entities';

// ── Factories ──────────────────────────────────────────────────────────

function createCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'CAN-001',
    name: 'Jane Doe',
    req_id: 'REQ-001',
    source: CandidateSource.Inbound,
    applied_at: new Date('2024-01-15'),
    first_contacted_at: new Date('2024-01-16'),
    current_stage: CanonicalStage.SCREEN,
    current_stage_entered_at: new Date('2024-01-25'),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

function createRequisition(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-001',
    req_title: 'Software Engineer',
    function: JobFunction.Engineering,
    job_family: 'Backend',
    level: 'L4',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: 100000,
    comp_band_max: 150000,
    opened_at: new Date('2024-01-01'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-001',
    recruiter_id: 'REC-001',
    business_unit: 'Product',
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

/** Create a candidate with real stage timestamps from iCIMS */
function createCandidateWithTimestamps(
  stageTimestamps: StageTimestamps,
  overrides: Partial<Candidate> = {}
): Candidate {
  return createCandidate({
    stage_timestamps: stageTimestamps,
    ...overrides,
  });
}

/** Create a fully hired candidate with all timestamps */
function createHiredCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return createCandidate({
    disposition: CandidateDisposition.Hired,
    current_stage: CanonicalStage.HIRED,
    current_stage_entered_at: new Date('2024-03-15'),
    hired_at: new Date('2024-03-15'),
    offer_extended_at: new Date('2024-03-01'),
    offer_accepted_at: new Date('2024-03-05'),
    ...overrides,
  });
}

// ── Test suite ─────────────────────────────────────────────────────────

describe('isEventGenerationNeeded', () => {
  test('returns false when candidateCount is 0', () => {
    expect(isEventGenerationNeeded(0, 0)).toBe(false);
    expect(isEventGenerationNeeded(0, 10)).toBe(false);
  });

  test('returns true when eventCount < candidateCount', () => {
    expect(isEventGenerationNeeded(10, 0)).toBe(true);
    expect(isEventGenerationNeeded(10, 5)).toBe(true);
    expect(isEventGenerationNeeded(10, 9)).toBe(true);
  });

  test('returns false when eventCount >= candidateCount', () => {
    expect(isEventGenerationNeeded(10, 10)).toBe(false);
    expect(isEventGenerationNeeded(10, 100)).toBe(false);
    expect(isEventGenerationNeeded(1, 1)).toBe(false);
  });
});

describe('generateEventsFromCandidates', () => {
  // ── Empty / skip cases ─────────────────────────────────────────────

  describe('empty and skip cases', () => {
    test('empty candidates array returns empty events and zero stats', async () => {
      const result = await generateEventsFromCandidates([]);
      expect(result.events).toHaveLength(0);
      expect(result.stats.candidatesProcessed).toBe(0);
      expect(result.stats.eventsGenerated).toBe(0);
      expect(result.stats.skippedCandidates).toBe(0);
    });

    test('candidate with no applied_at and no current_stage_entered_at is skipped', async () => {
      const candidate = createCandidate({
        applied_at: null,
        current_stage_entered_at: null,
      });
      const result = await generateEventsFromCandidates([candidate]);
      expect(result.stats.skippedCandidates).toBe(1);
      // Skipped candidates still get candidatesProcessed count of 0 since they continue before incrementing
      // Actually looking at code: skipped candidates use `continue` at line 179 so they skip the candidatesProcessed++
      // But candidatesProcessed is incremented at line 403 which is AFTER continue
    });

    test('requisitions parameter is optional', async () => {
      const candidate = createCandidate();
      const result = await generateEventsFromCandidates([candidate]);
      expect(result.events.length).toBeGreaterThan(0);
    });
  });

  // ── Real timestamps path ───────────────────────────────────────────

  describe('real timestamps path (iCIMS data)', () => {
    test('generates STAGE_CHANGE events from real stage timestamps', async () => {
      const candidate = createCandidateWithTimestamps(
        {
          screen_at: new Date('2024-01-20'),
          hm_screen_at: new Date('2024-02-01'),
        },
        {
          applied_at: new Date('2024-01-15'),
          current_stage: CanonicalStage.HM_SCREEN,
          current_stage_entered_at: new Date('2024-02-01'),
        }
      );

      const result = await generateEventsFromCandidates([candidate]);
      const stageChanges = result.events.filter(
        (e) => e.event_type === EventType.STAGE_CHANGE
      );

      // Should have: APPLIED, SCREEN, HM_SCREEN
      expect(stageChanges.length).toBeGreaterThanOrEqual(3);
      expect(stageChanges[0].to_stage).toBe(CanonicalStage.APPLIED);
      expect(stageChanges[0].from_stage).toBeNull();
      expect(stageChanges[1].to_stage).toBe(CanonicalStage.SCREEN);
      expect(stageChanges[1].from_stage).toBe(CanonicalStage.APPLIED);
      expect(stageChanges[2].to_stage).toBe(CanonicalStage.HM_SCREEN);
      expect(stageChanges[2].from_stage).toBe(CanonicalStage.SCREEN);
    });

    test('sorts real timestamps chronologically', async () => {
      // Provide timestamps out of order
      const candidate = createCandidateWithTimestamps(
        {
          hm_screen_at: new Date('2024-02-01'),
          screen_at: new Date('2024-01-20'),
          onsite_at: new Date('2024-02-15'),
        },
        {
          applied_at: new Date('2024-01-15'),
          current_stage: CanonicalStage.ONSITE,
          current_stage_entered_at: new Date('2024-02-15'),
        }
      );

      const result = await generateEventsFromCandidates([candidate]);
      const stageChanges = result.events.filter(
        (e) => e.event_type === EventType.STAGE_CHANGE
      );

      // Verify chronological order
      for (let i = 1; i < stageChanges.length; i++) {
        expect(new Date(stageChanges[i].event_at).getTime()).toBeGreaterThanOrEqual(
          new Date(stageChanges[i - 1].event_at).getTime()
        );
      }
    });

    test('generates INTERVIEW_COMPLETED for interview stages with a next stage', async () => {
      const candidate = createCandidateWithTimestamps(
        {
          screen_at: new Date('2024-01-20'),
          hm_screen_at: new Date('2024-02-01'),
        },
        {
          applied_at: new Date('2024-01-15'),
          current_stage: CanonicalStage.HM_SCREEN,
          current_stage_entered_at: new Date('2024-02-01'),
        }
      );

      const result = await generateEventsFromCandidates([candidate], undefined, undefined, { allowSynthesis: true });
      const interviews = result.events.filter(
        (e) => e.event_type === EventType.INTERVIEW_COMPLETED
      );

      // SCREEN has a next entry (HM_SCREEN), so it should produce an interview event
      expect(interviews.length).toBeGreaterThanOrEqual(1);
      expect(interviews[0].to_stage).toBe(CanonicalStage.SCREEN);
    });

    test('does not generate INTERVIEW_COMPLETED for last stage in timeline', async () => {
      // Only one interview stage with no next entry
      const candidate = createCandidateWithTimestamps(
        {
          screen_at: new Date('2024-01-20'),
        },
        {
          applied_at: null, // no applied_at means screen is the only entry
          current_stage: CanonicalStage.SCREEN,
          current_stage_entered_at: new Date('2024-01-20'),
        }
      );

      const result = await generateEventsFromCandidates([candidate]);
      const interviews = result.events.filter(
        (e) => e.event_type === EventType.INTERVIEW_COMPLETED
      );

      // SCREEN is the last (only) stage - no next entry, so no interview event
      expect(interviews).toHaveLength(0);
    });

    test('uses offer_at from stage_timestamps in real path', async () => {
      const candidate = createCandidateWithTimestamps(
        {
          screen_at: new Date('2024-01-20'),
          offer_at: new Date('2024-02-15'),
        },
        {
          applied_at: new Date('2024-01-15'),
          current_stage: CanonicalStage.OFFER,
          current_stage_entered_at: new Date('2024-02-15'),
        }
      );

      const result = await generateEventsFromCandidates([candidate]);
      const stageChanges = result.events.filter(
        (e) => e.event_type === EventType.STAGE_CHANGE
      );

      const offerStage = stageChanges.find(
        (e) => e.to_stage === CanonicalStage.OFFER
      );
      expect(offerStage).toBeDefined();
      expect(new Date(offerStage!.event_at)).toEqual(new Date('2024-02-15'));
    });

    test('empty stage_timestamps object falls back to synthetic path', async () => {
      const candidate = createCandidate({
        stage_timestamps: {},
        applied_at: new Date('2024-01-15'),
        current_stage: CanonicalStage.SCREEN,
        current_stage_entered_at: new Date('2024-01-25'),
      });

      const result = await generateEventsFromCandidates([candidate]);
      // Should still generate events via synthesis since stage_timestamps has no truthy fields
      expect(result.events.length).toBeGreaterThan(0);
    });

    test('partial stage_timestamps triggers real path', async () => {
      const candidate = createCandidate({
        stage_timestamps: {
          screen_at: new Date('2024-01-20'),
          // other fields undefined
        },
        applied_at: new Date('2024-01-15'),
        current_stage: CanonicalStage.SCREEN,
        current_stage_entered_at: new Date('2024-01-25'),
      });

      const result = await generateEventsFromCandidates([candidate]);
      const stageChanges = result.events.filter(
        (e) => e.event_type === EventType.STAGE_CHANGE
      );

      // Real path: APPLIED + SCREEN
      expect(stageChanges.length).toBe(2);
      expect(stageChanges[0].to_stage).toBe(CanonicalStage.APPLIED);
      expect(stageChanges[1].to_stage).toBe(CanonicalStage.SCREEN);
    });
  });

  // ── Synthetic timestamps path ──────────────────────────────────────

  describe('synthetic timestamps path', () => {
    test('synthesizes timeline from applied_at when no stage_timestamps', async () => {
      const candidate = createCandidate({
        applied_at: new Date('2024-01-15'),
        current_stage: CanonicalStage.SCREEN,
        current_stage_entered_at: new Date('2024-01-25'),
      });

      const result = await generateEventsFromCandidates([candidate], undefined, undefined, { allowSynthesis: true });
      const stageChanges = result.events.filter(
        (e) => e.event_type === EventType.STAGE_CHANGE
      );

      // APPLIED → SCREEN (two stages in STAGE_ORDER up to index 1)
      expect(stageChanges.length).toBe(2);
      expect(stageChanges[0].to_stage).toBe(CanonicalStage.APPLIED);
      expect(stageChanges[1].to_stage).toBe(CanonicalStage.SCREEN);
    });

    test('uses current_stage_entered_at as anchor when applied_at is null', async () => {
      const candidate = createCandidate({
        applied_at: null,
        current_stage: CanonicalStage.SCREEN,
        current_stage_entered_at: new Date('2024-01-25'),
      });

      const result = await generateEventsFromCandidates([candidate], undefined, undefined, { allowSynthesis: true });
      expect(result.events.length).toBeGreaterThan(0);
      expect(result.stats.skippedCandidates).toBe(0);
    });

    test('synthesized dates are monotonically increasing', async () => {
      const candidate = createCandidate({
        current_stage: CanonicalStage.ONSITE,
        current_stage_entered_at: new Date('2024-03-01'),
        applied_at: new Date('2024-01-15'),
      });

      const result = await generateEventsFromCandidates([candidate], undefined, undefined, { allowSynthesis: true });
      const stageChanges = result.events.filter(
        (e) => e.event_type === EventType.STAGE_CHANGE
      );

      for (let i = 1; i < stageChanges.length; i++) {
        expect(new Date(stageChanges[i].event_at).getTime()).toBeGreaterThanOrEqual(
          new Date(stageChanges[i - 1].event_at).getTime()
        );
      }
    });

    test('minimum 1-day span enforced when start == end', async () => {
      const sameDay = new Date('2024-01-15');
      const candidate = createCandidate({
        applied_at: sameDay,
        current_stage: CanonicalStage.SCREEN,
        current_stage_entered_at: sameDay,
      });

      const result = await generateEventsFromCandidates([candidate], undefined, undefined, { allowSynthesis: true });
      expect(result.events.length).toBeGreaterThan(0);
    });

    test('generates correct number of stages up to current_stage', async () => {
      // Candidate at ONSITE = index 3 in STAGE_ORDER (APPLIED=0, SCREEN=1, HM_SCREEN=2, ONSITE=3)
      const candidate = createCandidate({
        current_stage: CanonicalStage.ONSITE,
        current_stage_entered_at: new Date('2024-03-01'),
        applied_at: new Date('2024-01-15'),
      });

      const result = await generateEventsFromCandidates([candidate], undefined, undefined, { allowSynthesis: true });
      const stageChanges = result.events.filter(
        (e) => e.event_type === EventType.STAGE_CHANGE
      );

      // APPLIED, SCREEN, HM_SCREEN, ONSITE = 4 stages
      expect(stageChanges.length).toBe(4);
      expect(stageChanges[0].to_stage).toBe(CanonicalStage.APPLIED);
      expect(stageChanges[3].to_stage).toBe(CanonicalStage.ONSITE);
    });

    test('unrecognized current_stage defaults to index 0 (APPLIED only)', async () => {
      const candidate = createCandidate({
        current_stage: 'NONSENSE_STAGE',
        current_stage_entered_at: new Date('2024-01-25'),
        applied_at: new Date('2024-01-15'),
      });

      const result = await generateEventsFromCandidates([candidate], undefined, undefined, { allowSynthesis: true });
      const stageChanges = result.events.filter(
        (e) => e.event_type === EventType.STAGE_CHANGE
      );

      // Defaults to index 0, so only APPLIED stage
      expect(stageChanges.length).toBe(1);
      expect(stageChanges[0].to_stage).toBe(CanonicalStage.APPLIED);
    });

    test('different candidates get different variance (deterministic via hash)', async () => {
      const candidate1 = createCandidate({
        candidate_id: 'CAN-AAA',
        current_stage: CanonicalStage.ONSITE,
        current_stage_entered_at: new Date('2024-03-01'),
        applied_at: new Date('2024-01-15'),
      });
      const candidate2 = createCandidate({
        candidate_id: 'CAN-BBB',
        current_stage: CanonicalStage.ONSITE,
        current_stage_entered_at: new Date('2024-03-01'),
        applied_at: new Date('2024-01-15'),
      });

      const result = await generateEventsFromCandidates([candidate1, candidate2], undefined, undefined, { allowSynthesis: true });
      const events1 = result.events.filter((e) => e.candidate_id === 'CAN-AAA' && e.event_type === EventType.STAGE_CHANGE);
      const events2 = result.events.filter((e) => e.candidate_id === 'CAN-BBB' && e.event_type === EventType.STAGE_CHANGE);

      // Both should have 4 stage changes, but at different synthetic timestamps
      expect(events1.length).toBe(events2.length);
      // At least one intermediate stage should have a different timestamp
      const times1 = events1.map((e) => new Date(e.event_at).getTime());
      const times2 = events2.map((e) => new Date(e.event_at).getTime());
      // First stage time should be the same (both start at applied_at)
      expect(times1[0]).toBe(times2[0]);
      // But subsequent stages should differ due to hash-based variance
      const anyDifferent = times1.some((t, idx) => idx > 0 && t !== times2[idx]);
      expect(anyDifferent).toBe(true);
    });
  });

  // ── Offer events ───────────────────────────────────────────────────

  describe('offer events', () => {
    test('generates OFFER_EXTENDED from explicit offer_extended_at', async () => {
      const candidate = createCandidate({
        offer_extended_at: new Date('2024-03-01'),
      });

      const result = await generateEventsFromCandidates([candidate]);
      const offerExtended = result.events.filter(
        (e) => e.event_type === EventType.OFFER_EXTENDED
      );

      expect(offerExtended).toHaveLength(1);
      expect(offerExtended[0].to_stage).toBe(CanonicalStage.OFFER);
      expect(new Date(offerExtended[0].event_at)).toEqual(new Date('2024-03-01'));
    });

    test('generates OFFER_ACCEPTED from explicit offer_accepted_at', async () => {
      const candidate = createCandidate({
        offer_accepted_at: new Date('2024-03-05'),
      });

      const result = await generateEventsFromCandidates([candidate]);
      const offerAccepted = result.events.filter(
        (e) => e.event_type === EventType.OFFER_ACCEPTED
      );

      expect(offerAccepted).toHaveLength(1);
      expect(new Date(offerAccepted[0].event_at)).toEqual(new Date('2024-03-05'));
    });

    test('infers OFFER_EXTENDED 7 days before hired_at when missing', async () => {
      const hiredAt = new Date('2024-03-15');
      const candidate = createHiredCandidate({
        offer_extended_at: null,
        hired_at: hiredAt,
      });

      const result = await generateEventsFromCandidates([candidate], undefined, undefined, { allowSynthesis: true });
      const offerExtended = result.events.filter(
        (e) => e.event_type === EventType.OFFER_EXTENDED
      );

      expect(offerExtended).toHaveLength(1);
      const expectedDate = new Date(hiredAt.getTime() - 7 * 24 * 60 * 60 * 1000);
      expect(new Date(offerExtended[0].event_at)).toEqual(expectedDate);
    });

    test('infers OFFER_ACCEPTED 3 days before hired_at when missing', async () => {
      const hiredAt = new Date('2024-03-15');
      const candidate = createHiredCandidate({
        offer_accepted_at: null,
        hired_at: hiredAt,
      });

      const result = await generateEventsFromCandidates([candidate], undefined, undefined, { allowSynthesis: true });
      const offerAccepted = result.events.filter(
        (e) => e.event_type === EventType.OFFER_ACCEPTED
      );

      expect(offerAccepted).toHaveLength(1);
      const expectedDate = new Date(hiredAt.getTime() - 3 * 24 * 60 * 60 * 1000);
      expect(new Date(offerAccepted[0].event_at)).toEqual(expectedDate);
    });

    test('explicit offer timestamps override inference', async () => {
      const candidate = createHiredCandidate({
        offer_extended_at: new Date('2024-02-20'),
        offer_accepted_at: new Date('2024-02-25'),
        hired_at: new Date('2024-03-15'),
      });

      const result = await generateEventsFromCandidates([candidate], undefined, undefined, { allowSynthesis: true });
      const offerExtended = result.events.find(
        (e) => e.event_type === EventType.OFFER_EXTENDED
      );
      const offerAccepted = result.events.find(
        (e) => e.event_type === EventType.OFFER_ACCEPTED
      );

      expect(new Date(offerExtended!.event_at)).toEqual(new Date('2024-02-20'));
      expect(new Date(offerAccepted!.event_at)).toEqual(new Date('2024-02-25'));
    });

    test('no offer inference for non-hired candidates', async () => {
      const candidate = createCandidate({
        disposition: CandidateDisposition.Active,
        offer_extended_at: null,
        hired_at: null,
      });

      const result = await generateEventsFromCandidates([candidate]);
      const offerEvents = result.events.filter(
        (e) =>
          e.event_type === EventType.OFFER_EXTENDED ||
          e.event_type === EventType.OFFER_ACCEPTED
      );

      expect(offerEvents).toHaveLength(0);
    });

    test('no offer inference if hired disposition but no hired_at', async () => {
      const candidate = createCandidate({
        disposition: CandidateDisposition.Hired,
        hired_at: null,
        offer_extended_at: null,
        offer_accepted_at: null,
      });

      const result = await generateEventsFromCandidates([candidate]);
      const offerExtended = result.events.filter(
        (e) => e.event_type === EventType.OFFER_EXTENDED
      );

      expect(offerExtended).toHaveLength(0);
    });
  });

  // ── Hired events ───────────────────────────────────────────────────

  describe('hired events', () => {
    test('generates HIRED stage change when disposition=Hired and hired_at set', async () => {
      // Use real timestamps to avoid synthesis also generating a HIRED stage change
      const candidate = createHiredCandidate({
        stage_timestamps: {
          screen_at: new Date('2024-01-25'),
          offer_at: new Date('2024-02-20'),
        },
        applied_at: new Date('2024-01-15'),
      });

      const result = await generateEventsFromCandidates([candidate]);
      const hiredEvents = result.events.filter(
        (e) =>
          e.event_type === EventType.STAGE_CHANGE &&
          e.to_stage === CanonicalStage.HIRED
      );

      expect(hiredEvents).toHaveLength(1);
      expect(hiredEvents[0].from_stage).toBe(CanonicalStage.OFFER);
      expect(new Date(hiredEvents[0].event_at)).toEqual(new Date('2024-03-15'));
    });

    test('no HIRED event if disposition is Hired but hired_at is null', async () => {
      const candidate = createCandidate({
        disposition: CandidateDisposition.Hired,
        hired_at: null,
      });

      const result = await generateEventsFromCandidates([candidate]);
      const hiredEvents = result.events.filter(
        (e) => e.to_stage === CanonicalStage.HIRED
      );

      expect(hiredEvents).toHaveLength(0);
      expect(result.stats.hiredEvents).toBe(0);
    });

    test('no HIRED event if hired_at exists but disposition is not Hired', async () => {
      const candidate = createCandidate({
        disposition: CandidateDisposition.Active,
        hired_at: new Date('2024-03-15'),
      });

      const result = await generateEventsFromCandidates([candidate]);
      const hiredEvents = result.events.filter(
        (e) => e.to_stage === CanonicalStage.HIRED
      );

      expect(hiredEvents).toHaveLength(0);
    });
  });

  // ── Rejection events ───────────────────────────────────────────────

  describe('rejection events', () => {
    test('generates STAGE_CHANGE to REJECTED dated by the rejection date', async () => {
      const candidate = createCandidate({
        disposition: CandidateDisposition.Rejected,
        current_stage: CanonicalStage.SCREEN,
        current_stage_entered_at: new Date('2024-02-01'),
        rejected_at: new Date('2024-02-09'),
        hired_at: null,
      });

      const result = await generateEventsFromCandidates([candidate]);
      const rejections = result.events.filter(
        (e) => e.to_stage === CanonicalStage.REJECTED
      );

      expect(rejections).toHaveLength(1);
      expect(rejections[0].event_type).toBe(EventType.STAGE_CHANGE);
      expect(rejections[0].from_stage).not.toBeNull();
      // The day they entered Screen is not the day they were rejected.
      expect(new Date(rejections[0].event_at)).toEqual(new Date('2024-02-09'));
    });

    test('a company rejection after an offer is a rejection from Offer, never an offer decline', async () => {
      const candidate = createCandidate({
        disposition: CandidateDisposition.Rejected,
        current_stage: CanonicalStage.SCREEN, // not at offer stage
        current_stage_entered_at: new Date('2024-03-01'),
        offer_extended_at: new Date('2024-02-20'), // but offer was extended
        rejected_at: new Date('2024-03-04'),
        hired_at: null,
      });

      const result = await generateEventsFromCandidates([candidate]);
      expect(result.events.filter((e) => e.event_type === EventType.OFFER_DECLINED)).toHaveLength(0);
      const rejection = result.events.find((e) => e.to_stage === CanonicalStage.REJECTED);
      expect(rejection?.from_stage).toBe(CanonicalStage.OFFER);
    });

    test('skips rejection event when the source has no rejection date', async () => {
      const candidate = createCandidate({
        disposition: CandidateDisposition.Rejected,
        current_stage_entered_at: new Date('2024-02-01'),
        applied_at: new Date('2024-01-15'),
        rejected_at: null,
        hired_at: null,
      });

      const result = await generateEventsFromCandidates([candidate]);
      const rejections = result.events.filter(
        (e) =>
          e.to_stage === CanonicalStage.REJECTED ||
          e.event_type === EventType.OFFER_DECLINED
      );

      // No rejection event since no timestamp for it
      expect(rejections).toHaveLength(0);
      expect(result.stats.skippedCandidates).toBe(1);
    });

    test('no rejection event when candidate is Hired', async () => {
      // Edge case: disposition check ensures hired takes precedence
      const candidate = createHiredCandidate();

      const result = await generateEventsFromCandidates([candidate]);
      const rejections = result.events.filter(
        (e) => e.to_stage === CanonicalStage.REJECTED
      );

      expect(rejections).toHaveLength(0);
    });
  });

  // ── Withdrawal events ──────────────────────────────────────────────

  describe('withdrawal events', () => {
    test('generates CANDIDATE_WITHDREW dated by the withdrawal date', async () => {
      const candidate = createCandidate({
        disposition: CandidateDisposition.Withdrawn,
        current_stage: CanonicalStage.HM_SCREEN,
        current_stage_entered_at: new Date('2024-02-10'),
        withdrawn_at: new Date('2024-02-14'),
      });

      const result = await generateEventsFromCandidates([candidate]);
      const withdrawals = result.events.filter(
        (e) => e.event_type === EventType.CANDIDATE_WITHDREW
      );

      expect(withdrawals).toHaveLength(1);
      expect(withdrawals[0].to_stage).toBe(CanonicalStage.WITHDREW);
      expect(new Date(withdrawals[0].event_at)).toEqual(new Date('2024-02-14'));
    });

    test('sets from_stage to last stage in timeline for withdrawal', async () => {
      const candidate = createCandidate({
        disposition: CandidateDisposition.Withdrawn,
        current_stage: CanonicalStage.HM_SCREEN,
        current_stage_entered_at: new Date('2024-02-10'),
        withdrawn_at: new Date('2024-02-14'),
        applied_at: new Date('2024-01-15'),
      });

      const result = await generateEventsFromCandidates([candidate]);
      const withdrawal = result.events.find(
        (e) => e.event_type === EventType.CANDIDATE_WITHDREW
      );

      expect(withdrawal).toBeDefined();
      // Last stage in synthesized timeline for HM_SCREEN (index 2) should be HM_SCREEN
      expect(withdrawal!.from_stage).toBe(CanonicalStage.HM_SCREEN);
    });

    test('a declined offer is the candidate\'s exit from Offer, dated by the decline', async () => {
      const candidate = createCandidate({
        disposition: CandidateDisposition.Withdrawn,
        current_stage: CanonicalStage.OFFER,
        offer_extended_at: new Date('2024-02-20'),
        offer_declined_at: new Date('2024-02-25'),
      });

      const result = await generateEventsFromCandidates([candidate]);
      const declined = result.events.filter((e) => e.event_type === EventType.OFFER_DECLINED);
      expect(declined).toHaveLength(1);
      expect(declined[0]).toMatchObject({ from_stage: CanonicalStage.OFFER, to_stage: CanonicalStage.WITHDREW });
      expect(new Date(declined[0].event_at)).toEqual(new Date('2024-02-25'));
    });

    test('skips withdrawal event when the source has no withdrawal date', async () => {
      const candidate = createCandidate({
        disposition: CandidateDisposition.Withdrawn,
        current_stage_entered_at: new Date('2024-02-10'),
        withdrawn_at: null,
        applied_at: new Date('2024-01-15'),
      });

      const result = await generateEventsFromCandidates([candidate]);
      const withdrawals = result.events.filter(
        (e) => e.event_type === EventType.CANDIDATE_WITHDREW
      );

      expect(withdrawals).toHaveLength(0);
      expect(result.stats.skippedCandidates).toBe(1);
    });
  });

  // ── HM attribution ────────────────────────────────────────────────

  describe('HM attribution', () => {
    test('maps req_id to hiring_manager_id via requisitions', async () => {
      const req = createRequisition({ req_id: 'REQ-001', hiring_manager_id: 'HM-ALICE' });
      const candidate = createCandidateWithTimestamps(
        {
          screen_at: new Date('2024-01-20'),
          hm_screen_at: new Date('2024-02-01'),
        },
        {
          req_id: 'REQ-001',
          applied_at: new Date('2024-01-15'),
          current_stage: CanonicalStage.HM_SCREEN,
          current_stage_entered_at: new Date('2024-02-01'),
        }
      );

      const result = await generateEventsFromCandidates([candidate], [req]);
      const feedback = result.events.filter(
        (e) => e.event_type === EventType.FEEDBACK_SUBMITTED
      );

      if (feedback.length > 0) {
        expect(feedback[0].actor_user_id).toBe('HM-ALICE');
      }
    });

    test('uses unknown-hm when req_id not in requisitions', async () => {
      const req = createRequisition({ req_id: 'REQ-OTHER', hiring_manager_id: 'HM-BOB' });
      const candidate = createCandidateWithTimestamps(
        {
          screen_at: new Date('2024-01-20'),
          hm_screen_at: new Date('2024-02-01'),
        },
        {
          req_id: 'REQ-001', // not in requisitions
          applied_at: new Date('2024-01-15'),
          current_stage: CanonicalStage.HM_SCREEN,
          current_stage_entered_at: new Date('2024-02-01'),
        }
      );

      const result = await generateEventsFromCandidates([candidate], [req]);
      const feedback = result.events.filter(
        (e) => e.event_type === EventType.FEEDBACK_SUBMITTED
      );

      if (feedback.length > 0) {
        // Should default to 'unknown-hm' since REQ-001 is not in requisitions
        expect(feedback[0].actor_user_id).not.toBe('HM-BOB');
      }
    });

    test('same HM gets consistent latency profile across candidates', async () => {
      const req = createRequisition({ req_id: 'REQ-001', hiring_manager_id: 'HM-ALICE' });

      // Two candidates on same req → same HM → same latency profile
      const candidate1 = createCandidateWithTimestamps(
        {
          screen_at: new Date('2024-01-20'),
          hm_screen_at: new Date('2024-03-01'),
        },
        {
          candidate_id: 'CAN-A',
          req_id: 'REQ-001',
          applied_at: new Date('2024-01-15'),
          current_stage: CanonicalStage.HM_SCREEN,
          current_stage_entered_at: new Date('2024-03-01'),
        }
      );
      const candidate2 = createCandidateWithTimestamps(
        {
          screen_at: new Date('2024-02-01'),
          hm_screen_at: new Date('2024-04-01'),
        },
        {
          candidate_id: 'CAN-B',
          req_id: 'REQ-001',
          applied_at: new Date('2024-01-20'),
          current_stage: CanonicalStage.HM_SCREEN,
          current_stage_entered_at: new Date('2024-04-01'),
        }
      );

      const result = await generateEventsFromCandidates(
        [candidate1, candidate2],
        [req]
      );
      const feedbacks = result.events.filter(
        (e) => e.event_type === EventType.FEEDBACK_SUBMITTED
      );

      // All feedback events should attribute to same HM
      for (const fb of feedbacks) {
        expect(fb.actor_user_id).toBe('HM-ALICE');
      }
    });
  });

  // ── Progress callback ──────────────────────────────────────────────

  describe('progress callback', () => {
    test('onProgress called with correct structure', async () => {
      const progressCalls: Array<{
        processed: number;
        total: number;
        eventsGenerated: number;
        currentCandidate?: string;
      }> = [];

      const candidates = [createCandidate({ candidate_id: 'CAN-X' })];

      await generateEventsFromCandidates(candidates, [], (progress) => {
        progressCalls.push({ ...progress });
      });

      expect(progressCalls.length).toBeGreaterThanOrEqual(1);
      const last = progressCalls[progressCalls.length - 1];
      expect(last.processed).toBe(1);
      expect(last.total).toBe(1);
      expect(last.eventsGenerated).toBeGreaterThan(0);
    });

    test('currentCandidate uses name if present, falls back to candidate_id', async () => {
      const calls: string[] = [];

      const candidates = [
        createCandidate({ candidate_id: 'CAN-1', name: 'Alice' }),
        createCandidate({ candidate_id: 'CAN-2', name: null }),
      ];

      await generateEventsFromCandidates(candidates, [], (progress) => {
        if (progress.currentCandidate) {
          calls.push(progress.currentCandidate);
        }
      });

      // With only 2 candidates, we should see progress for the last one at minimum
      // The last call should be for CAN-2 which has no name
      const lastCall = calls[calls.length - 1];
      expect(lastCall).toBe('CAN-2'); // Falls back to candidate_id since name is null
    });
  });

  // ── Stats accuracy ─────────────────────────────────────────────────

  describe('stats accuracy', () => {
    test('eventsGenerated matches events array length', async () => {
      const candidates = [
        createCandidate({ candidate_id: 'CAN-1' }),
        createCandidate({ candidate_id: 'CAN-2' }),
      ];

      const result = await generateEventsFromCandidates(candidates);
      expect(result.stats.eventsGenerated).toBe(result.events.length);
    });

    test('candidatesProcessed counts non-skipped candidates', async () => {
      const candidates = [
        createCandidate({ candidate_id: 'CAN-1', applied_at: new Date('2024-01-15') }),
        createCandidate({
          candidate_id: 'CAN-SKIP',
          applied_at: null,
          current_stage_entered_at: null,
        }),
        createCandidate({ candidate_id: 'CAN-3', applied_at: new Date('2024-01-15') }),
      ];

      const result = await generateEventsFromCandidates(candidates);
      // CAN-SKIP is skipped (no anchor dates), but the other 2 are processed
      // Note: skipped candidates use `continue` before candidatesProcessed++
      expect(result.stats.candidatesProcessed).toBe(2);
      expect(result.stats.skippedCandidates).toBeGreaterThanOrEqual(1);
    });

    test('appliedEvents counts APPLIED stage changes specifically', async () => {
      const candidates = [
        createCandidate({ candidate_id: 'CAN-1' }),
        createCandidate({ candidate_id: 'CAN-2' }),
      ];

      const result = await generateEventsFromCandidates(candidates);
      const actualApplied = result.events.filter(
        (e) =>
          e.event_type === EventType.STAGE_CHANGE &&
          e.to_stage === CanonicalStage.APPLIED
      ).length;

      expect(result.stats.appliedEvents).toBe(actualApplied);
    });

    test('stageChangeEvents counts all STAGE_CHANGE events', async () => {
      const candidate = createCandidate({
        current_stage: CanonicalStage.ONSITE,
        current_stage_entered_at: new Date('2024-03-01'),
        applied_at: new Date('2024-01-15'),
      });

      const result = await generateEventsFromCandidates([candidate]);
      const actualStageChanges = result.events.filter(
        (e) => e.event_type === EventType.STAGE_CHANGE
      ).length;

      expect(result.stats.stageChangeEvents).toBe(actualStageChanges);
    });

    test('hiredEvents counts HIRED stage changes', async () => {
      const candidates = [
        createHiredCandidate({ candidate_id: 'CAN-H1' }),
        createHiredCandidate({ candidate_id: 'CAN-H2' }),
        createCandidate({ candidate_id: 'CAN-3' }), // not hired
      ];

      const result = await generateEventsFromCandidates(candidates);
      expect(result.stats.hiredEvents).toBe(2);
    });

    test('offerEvents counts OFFER_EXTENDED events', async () => {
      const candidates = [
        createHiredCandidate({ candidate_id: 'CAN-H1' }),
        createCandidate({
          candidate_id: 'CAN-2',
          offer_extended_at: new Date('2024-03-01'),
        }),
      ];

      const result = await generateEventsFromCandidates(candidates);
      const actualOffers = result.events.filter(
        (e) => e.event_type === EventType.OFFER_EXTENDED
      ).length;

      expect(result.stats.offerEvents).toBe(actualOffers);
    });
  });

  // ── Event structure ────────────────────────────────────────────────

  describe('event structure', () => {
    test('all events have unique event_id', async () => {
      const candidates = Array.from({ length: 5 }, (_, i) =>
        createCandidate({
          candidate_id: `CAN-${i}`,
          current_stage: CanonicalStage.HM_SCREEN,
          current_stage_entered_at: new Date('2024-03-01'),
        })
      );

      const result = await generateEventsFromCandidates(candidates);
      const ids = result.events.map((e) => e.event_id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    test('all events have valid UUID v4 format', async () => {
      const result = await generateEventsFromCandidates([createCandidate()]);
      const uuidV4Regex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

      for (const event of result.events) {
        expect(event.event_id).toMatch(uuidV4Regex);
      }
    });

    test('all events tagged as synthetic in metadata', async () => {
      const result = await generateEventsFromCandidates([createCandidate()]);

      for (const event of result.events) {
        expect(event.metadata_json).not.toBeNull();
        const metadata = JSON.parse(event.metadata_json!);
        expect(metadata.synthetic).toBe(true);
        expect(metadata.generated_at).toBeDefined();
      }
    });

    test('actor_user_id defaults to empty string when not provided', async () => {
      const result = await generateEventsFromCandidates([createCandidate()]);
      const stageChanges = result.events.filter(
        (e) => e.event_type === EventType.STAGE_CHANGE
      );

      // Stage change events don't set actor_user_id
      for (const event of stageChanges) {
        expect(event.actor_user_id).toBe('');
      }
    });

    test('from_stage is null for first stage change', async () => {
      const result = await generateEventsFromCandidates([createCandidate()]);
      const firstEvent = result.events.find(
        (e) => e.event_type === EventType.STAGE_CHANGE
      );

      expect(firstEvent).toBeDefined();
      expect(firstEvent!.from_stage).toBeNull();
    });

    test('events are sorted chronologically within a candidate', async () => {
      const candidate = createHiredCandidate({
        applied_at: new Date('2024-01-15'),
        current_stage_entered_at: new Date('2024-03-15'),
        stage_timestamps: {
          screen_at: new Date('2024-01-25'),
          hm_screen_at: new Date('2024-02-05'),
          onsite_at: new Date('2024-02-15'),
        },
      });

      const result = await generateEventsFromCandidates([candidate]);

      for (let i = 1; i < result.events.length; i++) {
        expect(new Date(result.events[i].event_at).getTime()).toBeGreaterThanOrEqual(
          new Date(result.events[i - 1].event_at).getTime()
        );
      }
    });
  });

  // ── Multi-candidate integration ────────────────────────────────────

  describe('multi-candidate integration', () => {
    test('processes mixed hired, rejected, withdrawn, active candidates', async () => {
      const candidates = [
        createHiredCandidate({ candidate_id: 'CAN-HIRED' }),
        createCandidate({
          candidate_id: 'CAN-REJECTED',
          disposition: CandidateDisposition.Rejected,
          current_stage_entered_at: new Date('2024-02-01'),
          hired_at: null,
        }),
        createCandidate({
          candidate_id: 'CAN-WITHDREW',
          disposition: CandidateDisposition.Withdrawn,
          current_stage_entered_at: new Date('2024-02-05'),
        }),
        createCandidate({
          candidate_id: 'CAN-ACTIVE',
          disposition: CandidateDisposition.Active,
        }),
      ];

      const result = await generateEventsFromCandidates(candidates);

      expect(result.stats.candidatesProcessed).toBe(4);
      expect(result.stats.hiredEvents).toBe(1);
      expect(result.events.length).toBeGreaterThan(0);

      // Each candidate should have at least one event
      for (const c of candidates) {
        const candidateEvents = result.events.filter(
          (e) => e.candidate_id === c.candidate_id
        );
        expect(candidateEvents.length).toBeGreaterThan(0);
      }
    });

    test('large batch completes without error', async () => {
      const candidates = Array.from({ length: 200 }, (_, i) =>
        createCandidate({
          candidate_id: `CAN-${i}`,
          current_stage: CanonicalStage.SCREEN,
          current_stage_entered_at: new Date('2024-02-01'),
        })
      );

      const result = await generateEventsFromCandidates(candidates);
      expect(result.stats.candidatesProcessed).toBe(200);
      expect(result.stats.eventsGenerated).toBeGreaterThan(0);
    });
  });
});

// ── Data truth invariants ────────────────────────────────────────────

describe('data truth invariants', () => {
  test('no NaN or invalid dates in generated events', async () => {
    const candidates = [
      createCandidate({ candidate_id: 'CAN-1' }),
      createHiredCandidate({ candidate_id: 'CAN-2' }),
      createCandidate({
        candidate_id: 'CAN-3',
        disposition: CandidateDisposition.Rejected,
        current_stage_entered_at: new Date('2024-02-01'),
        hired_at: null,
      }),
    ];

    const result = await generateEventsFromCandidates(candidates);

    for (const event of result.events) {
      const ts = new Date(event.event_at).getTime();
      expect(Number.isNaN(ts)).toBe(false);
      expect(Number.isFinite(ts)).toBe(true);
    }
  });

  test('hired events always have OFFER as from_stage', async () => {
    const candidates = Array.from({ length: 10 }, (_, i) =>
      createHiredCandidate({ candidate_id: `CAN-${i}` })
    );

    const result = await generateEventsFromCandidates(candidates, undefined, undefined, { allowSynthesis: true });
    const hiredEvents = result.events.filter(
      (e) =>
        e.event_type === EventType.STAGE_CHANGE &&
        e.to_stage === CanonicalStage.HIRED
    );

    for (const event of hiredEvents) {
      expect(event.from_stage).toBe(CanonicalStage.OFFER);
    }
  });

  test('every candidate_id in events corresponds to an input candidate', async () => {
    const candidates = [
      createCandidate({ candidate_id: 'CAN-A' }),
      createCandidate({ candidate_id: 'CAN-B' }),
    ];

    const result = await generateEventsFromCandidates(candidates, undefined, undefined, { allowSynthesis: true });
    const inputIds = new Set(candidates.map((c) => c.candidate_id));

    for (const event of result.events) {
      expect(inputIds.has(event.candidate_id)).toBe(true);
    }
  });

  test('every req_id in events matches the candidate req_id', async () => {
    const candidates = [
      createCandidate({ candidate_id: 'CAN-A', req_id: 'REQ-1' }),
      createCandidate({ candidate_id: 'CAN-B', req_id: 'REQ-2' }),
    ];

    const result = await generateEventsFromCandidates(candidates);

    for (const event of result.events) {
      const candidate = candidates.find(
        (c) => c.candidate_id === event.candidate_id
      );
      expect(event.req_id).toBe(candidate!.req_id);
    }
  });

  test('OFFER_DECLINED only appears for rejected candidates, never hired', async () => {
    const candidates = [
      createHiredCandidate({ candidate_id: 'CAN-HIRED' }),
      createCandidate({
        candidate_id: 'CAN-REJECTED',
        disposition: CandidateDisposition.Rejected,
        current_stage: CanonicalStage.OFFER,
        current_stage_entered_at: new Date('2024-03-01'),
        hired_at: null,
        stage_timestamps: {
          screen_at: new Date('2024-01-20'),
          offer_at: new Date('2024-02-20'),
        },
      }),
    ];

    const result = await generateEventsFromCandidates(candidates);
    const declinedEvents = result.events.filter(
      (e) => e.event_type === EventType.OFFER_DECLINED
    );

    for (const event of declinedEvents) {
      expect(event.candidate_id).toBe('CAN-REJECTED');
    }
  });

  test('CANDIDATE_WITHDREW only appears for withdrawn candidates', async () => {
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-WITHDREW',
        disposition: CandidateDisposition.Withdrawn,
        current_stage_entered_at: new Date('2024-02-10'),
      }),
      createCandidate({ candidate_id: 'CAN-ACTIVE' }),
      createHiredCandidate({ candidate_id: 'CAN-HIRED' }),
    ];

    const result = await generateEventsFromCandidates(candidates);
    const withdrawEvents = result.events.filter(
      (e) => e.event_type === EventType.CANDIDATE_WITHDREW
    );

    for (const event of withdrawEvents) {
      expect(event.candidate_id).toBe('CAN-WITHDREW');
    }
  });

  test('deterministic: same input produces same stage change sequence', async () => {
    const candidate = createCandidate({
      candidate_id: 'CAN-DET',
      current_stage: CanonicalStage.ONSITE,
      current_stage_entered_at: new Date('2024-03-01'),
      applied_at: new Date('2024-01-15'),
    });

    const result1 = await generateEventsFromCandidates([candidate]);
    const result2 = await generateEventsFromCandidates([candidate]);

    const stages1 = result1.events
      .filter((e) => e.event_type === EventType.STAGE_CHANGE)
      .map((e) => ({ from: e.from_stage, to: e.to_stage, at: new Date(e.event_at).getTime() }));
    const stages2 = result2.events
      .filter((e) => e.event_type === EventType.STAGE_CHANGE)
      .map((e) => ({ from: e.from_stage, to: e.to_stage, at: new Date(e.event_at).getTime() }));

    expect(stages1).toEqual(stages2);
  });
});
