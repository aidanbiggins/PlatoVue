// Tests for expectedHiresService — hierarchical fallback, min-sample
// guards, and the core "resolved offers only" invariant.

import { computeExpectedHires, isPendingOffer, RateDimension } from '../expectedHiresService';
import { Candidate, Requisition } from '../../types';
import {
  CandidateDisposition,
  CandidateSource,
  HeadcountType,
  LocationRegion,
  LocationType,
  Priority,
  RequisitionStatus,
  Function as OrgFunction,
} from '../../types/entities';

const MIN_SAMPLE = 5;

function buildReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: overrides.req_id ?? 'REQ-1',
    req_title: 'Engineer',
    function: OrgFunction.Engineering,
    job_family: 'Backend',
    level: 'L4',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date('2026-01-01'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'hm-1',
    recruiter_id: 'rec-1',
    business_unit: null,
    headcount_type: HeadcountType.New,
    priority: Priority.P1,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function buildCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: overrides.candidate_id ?? 'CAND-1',
    name: null,
    req_id: overrides.req_id ?? 'REQ-1',
    source: CandidateSource.Inbound,
    applied_at: new Date('2026-02-01'),
    first_contacted_at: null,
    current_stage: 'OFFER',
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

// Build resolved historical offers: `hires` accepted + `rejects` rejected.
// Uses explicit counts (not a rate × total) to avoid rounding drift
// between what the test claims the rate is and what it actually is.
function buildResolvedOffers(
  reqId: string,
  hires: number,
  rejects: number,
  idPrefix: string
): Candidate[] {
  const out: Candidate[] = [];
  for (let i = 0; i < hires; i++) {
    out.push(
      buildCandidate({
        candidate_id: `${idPrefix}-h-${i}`,
        req_id: reqId,
        offer_extended_at: new Date('2025-12-01'),
        hired_at: new Date('2025-12-15'),
        is_hire: true,
        disposition: CandidateDisposition.Hired,
      })
    );
  }
  for (let i = 0; i < rejects; i++) {
    out.push(
      // A candidate decline: the offer resolved as declined. A company
      // rejection with the offer out is a different state ('closed') and is
      // in no denominator; see the dedicated test.
      buildCandidate({
        candidate_id: `${idPrefix}-r-${i}`,
        req_id: reqId,
        offer_extended_at: new Date('2025-12-01'),
        offer_declined_at: new Date('2025-12-10'),
        hired_at: null,
        is_hire: false,
        disposition: CandidateDisposition.Rejected,
      })
    );
  }
  return out;
}

describe('expectedHiresService', () => {
  describe('isPendingOffer', () => {
    it('flags candidates with offer extended, no hire, no terminal disposition', () => {
      expect(
        isPendingOffer(buildCandidate({ offer_extended_at: new Date(), disposition: CandidateDisposition.Active }))
      ).toBe(true);
    });

    it('excludes hired candidates', () => {
      expect(
        isPendingOffer(
          buildCandidate({
            offer_extended_at: new Date(),
            hired_at: new Date(),
            disposition: CandidateDisposition.Hired,
          })
        )
      ).toBe(false);
    });

    it('excludes rejected and withdrawn', () => {
      expect(
        isPendingOffer(
          buildCandidate({ offer_extended_at: new Date(), disposition: CandidateDisposition.Rejected })
        )
      ).toBe(false);
      expect(
        isPendingOffer(
          buildCandidate({ offer_extended_at: new Date(), disposition: CandidateDisposition.Withdrawn })
        )
      ).toBe(false);
    });

    it('is the same rule as the Pending Offers tile: an explicit acceptance or decline is never pending', () => {
      // Accepted but not yet flagged hired (an import that carries the
      // acceptance date and no hire date): decided, not pending.
      expect(isPendingOffer(buildCandidate({ offer_extended_at: new Date('2026-08-01'), offer_accepted_at: new Date('2026-08-05') }))).toBe(false);
      // Declined while the application still reads active: decided.
      expect(isPendingOffer(buildCandidate({ offer_extended_at: new Date('2026-08-01'), offer_declined_at: new Date('2026-08-05') }))).toBe(false);
    });

    it('excludes candidates with no offer extended', () => {
      expect(isPendingOffer(buildCandidate({ offer_extended_at: null }))).toBe(false);
    });
  });

  describe('computeExpectedHires', () => {
    it('returns zero when no pending offers exist', () => {
      const req = buildReq();
      const result = computeExpectedHires([req], []);
      expect(result.pendingOfferCount).toBe(0);
      expect(result.expectedHires).toBe(0);
    });

    it('uses hm_level when the HM×Level bucket has ≥MIN_SAMPLE resolved offers', () => {
      const req = buildReq({ req_id: 'REQ-1', hiring_manager_id: 'hm-1', level: 'L4' });
      const pending = buildCandidate({
        candidate_id: 'PEND-1',
        req_id: 'REQ-1',
        offer_extended_at: new Date('2026-04-01'),
      });
      // 4 hires + 1 reject = 5 offers, 80% rate
      const history = buildResolvedOffers('REQ-1', 4, 1, 'hist');

      const result = computeExpectedHires([req], [...history, pending]);

      expect(result.pendingOfferCount).toBe(1);
      expect(result.perOffer[0].dimension).toBe<RateDimension>('hm_level');
      expect(result.perOffer[0].rate).toBeCloseTo(0.8, 5);
      expect(result.expectedHires).toBeCloseTo(0.8, 5);
    });

    it('falls back to hm when hm_level is below MIN_SAMPLE', () => {
      // HM has history on L5, but the pending offer is on L4 (no L4 history).
      const l5Req = buildReq({ req_id: 'REQ-L5', hiring_manager_id: 'hm-1', level: 'L5' });
      const l4Req = buildReq({ req_id: 'REQ-L4', hiring_manager_id: 'hm-1', level: 'L4' });
      // 3 hires + 2 rejects = 5 offers, 60% rate
      const history = buildResolvedOffers('REQ-L5', 3, 2, 'hist');
      const pending = buildCandidate({
        candidate_id: 'PEND-1',
        req_id: 'REQ-L4',
        offer_extended_at: new Date('2026-04-01'),
      });

      const result = computeExpectedHires([l5Req, l4Req], [...history, pending]);

      expect(result.perOffer[0].dimension).toBe<RateDimension>('hm');
      expect(result.perOffer[0].rate).toBeCloseTo(0.6, 5);
    });

    it('falls back to function_level when HM history is insufficient', () => {
      // Different HM, same function × level as a req with enough history.
      const reqWithHistory = buildReq({
        req_id: 'REQ-A',
        hiring_manager_id: 'hm-other',
        function: OrgFunction.Engineering,
        level: 'L4',
      });
      const pendingReq = buildReq({
        req_id: 'REQ-B',
        hiring_manager_id: 'hm-new', // brand new HM, no history
        function: OrgFunction.Engineering,
        level: 'L4',
        recruiter_id: 'rec-new',     // brand new recruiter too
        location_region: LocationRegion.EMEA, // different region
      });
      // For 50% rate we need even sample: bump to 6 = 3/3
      const history = buildResolvedOffers('REQ-A', 3, 3, 'hist');
      const pending = buildCandidate({
        candidate_id: 'PEND-1',
        req_id: 'REQ-B',
        offer_extended_at: new Date('2026-04-01'),
      });

      const result = computeExpectedHires([reqWithHistory, pendingReq], [...history, pending]);

      expect(result.perOffer[0].dimension).toBe<RateDimension>('function_level');
      expect(result.perOffer[0].rate).toBeCloseTo(0.5, 5);
    });

    it('falls back to overall rate when no specific bucket qualifies', () => {
      // Scatter history across many reqs so no single dimension reaches MIN_SAMPLE.
      const reqs: Requisition[] = [];
      const history: Candidate[] = [];
      for (let i = 0; i < MIN_SAMPLE * 2; i++) {
        const r = buildReq({
          req_id: `REQ-H-${i}`,
          hiring_manager_id: `hm-${i}`,          // every offer a distinct HM
          recruiter_id: `rec-${i}`,              // distinct recruiter
          function: `fn-${i}` as unknown as OrgFunction, // distinct function
          level: `L${i}`,                         // distinct level
          location_region: i % 2 === 0 ? LocationRegion.AMER : LocationRegion.EMEA,
        });
        reqs.push(r);
        history.push(...buildResolvedOffsOneEach(r.req_id, i % 2 === 0, `scatter-${i}`));
      }
      // Pending req with yet another unique HM/recruiter/function/level, but AMER region
      // (which also won't individually reach MIN_SAMPLE — region buckets had only MIN_SAMPLE
      // per region but spread as 1 offer each, totals still reach MIN_SAMPLE).
      // Actually: half the history is AMER, half EMEA → each region has MIN_SAMPLE offers.
      // To force fallback all the way to overall, route pending through a third region.
      const pendingReq = buildReq({
        req_id: 'REQ-PEND',
        hiring_manager_id: 'hm-pend',
        recruiter_id: 'rec-pend',
        function: 'fn-pend' as unknown as OrgFunction,
        level: 'L-pend',
        location_region: LocationRegion.APAC,
      });
      const pending = buildCandidate({
        candidate_id: 'PEND-1',
        req_id: 'REQ-PEND',
        offer_extended_at: new Date('2026-04-01'),
      });

      const result = computeExpectedHires([...reqs, pendingReq], [...history, pending]);

      expect(result.perOffer[0].dimension).toBe<RateDimension>('overall');
      expect(result.overallSampleSize).toBe(MIN_SAMPLE * 2);
    });

    it('returns "none" when not even the overall rate has MIN_SAMPLE resolved offers', () => {
      const req = buildReq();
      const pending = buildCandidate({
        candidate_id: 'PEND-1',
        req_id: req.req_id,
        offer_extended_at: new Date('2026-04-01'),
      });
      // Only 2 resolved historical offers — below MIN_SAMPLE at every level.
      // Only 2 resolved offers total — below MIN_SAMPLE at every level.
      const thinHistory = buildResolvedOffers(req.req_id, 1, 1, 'thin');

      const result = computeExpectedHires([req], [...thinHistory, pending]);

      expect(result.perOffer[0].dimension).toBe<RateDimension>('none');
      expect(result.expectedHires).toBe(0);
      expect(result.overallRate).toBe(null);
    });

    it('keeps company-closed offers out of the denominator: a rejection with the offer out is not a decline', () => {
      const req = buildReq();
      // Four accepted, one candidate decline: 80%.
      const decided = buildResolvedOffers('REQ-1', 4, 1, 'h');
      // Six applications the company rejected with an offer out. Counting
      // them as declines read 36% where the candidates had said yes 80% of
      // the time they were asked.
      const closed = Array.from({ length: 6 }, (_, i) => buildCandidate({
        candidate_id: `closed-${i}`, offer_extended_at: new Date('2025-12-01'), disposition: CandidateDisposition.Rejected, rejected_at: new Date('2025-12-20'),
      }));
      const pending = buildCandidate({ candidate_id: 'p', offer_extended_at: new Date('2026-02-01') });
      const result = computeExpectedHires([req], [pending], [...decided, ...closed]);
      expect(result.overallSampleSize).toBe(5);
      expect(result.perOffer[0].rate).toBeCloseTo(0.8);
    });

    it('names unestimated offers and adds nothing for them', () => {
      const req = buildReq();
      const pending = [buildCandidate({ candidate_id: 'p1', offer_extended_at: new Date('2026-02-01') }), buildCandidate({ candidate_id: 'p2', offer_extended_at: new Date('2026-02-01') })];
      const result = computeExpectedHires([req], pending, []);
      expect(result.unestimatedCount).toBe(2);
      expect(result.unestimatedIds).toEqual(['p1', 'p2']);
      expect(result.expectedHires).toBe(0);
    });

    it('scores an offer on the hiring manager\'s history on another recruiter\'s req when every req is in the lookup', () => {
      // The pending offer sits on recruiter A's req; the HM's five decided
      // offers are on recruiter B's req. A recruiter filter that handed only
      // A's reqs to the lookup scored this offer as "no data".
      const reqA = buildReq({ req_id: 'R-A', recruiter_id: 'rec-A', hiring_manager_id: 'hm-1' });
      const reqB = buildReq({ req_id: 'R-B', recruiter_id: 'rec-B', hiring_manager_id: 'hm-1' });
      const history = buildResolvedOffers('R-B', 5, 0, 'b');
      const pending = buildCandidate({ candidate_id: 'p', req_id: 'R-A', offer_extended_at: new Date('2026-02-01') });
      const full = computeExpectedHires([reqA, reqB], [pending], history).perOffer[0];
      expect(full.dimension).toBe('hm_level');
      expect(full.rate).toBe(1);
      const narrowed = computeExpectedHires([reqA], [pending], history).perOffer[0];
      expect(narrowed.dimension).toBe('none');
    });

    it('excludes pending offers from the historical denominator', () => {
      // 5 pending + 5 resolved (all accepted). Only the 5 resolved should
      // count toward the rate, yielding 100%.
      const req = buildReq();
      const pendings: Candidate[] = [];
      for (let i = 0; i < MIN_SAMPLE; i++) {
        pendings.push(
          buildCandidate({
            candidate_id: `PEND-${i}`,
            req_id: req.req_id,
            offer_extended_at: new Date('2026-04-01'),
          })
        );
      }
      const resolved = buildResolvedOffers(req.req_id, MIN_SAMPLE, 0, 'hist');

      const result = computeExpectedHires([req], [...pendings, ...resolved]);

      expect(result.pendingOfferCount).toBe(MIN_SAMPLE);
      expect(result.overallRate).toBeCloseTo(1.0, 5);
      expect(result.expectedHires).toBeCloseTo(MIN_SAMPLE, 5);
    });

    it('sums rates across many pending offers into expectedHires', () => {
      const req = buildReq();
      // 6 hires + 2 rejects = 8 offers at 75% rate
      const history = buildResolvedOffers(req.req_id, 6, 2, 'hist');
      const pendings: Candidate[] = [];
      for (let i = 0; i < 4; i++) {
        pendings.push(
          buildCandidate({
            candidate_id: `P-${i}`,
            req_id: req.req_id,
            offer_extended_at: new Date('2026-04-01'),
          })
        );
      }
      const result = computeExpectedHires([req], [...history, ...pendings]);
      expect(result.expectedHires).toBeCloseTo(4 * 0.75, 5);
    });

    it('tallies dimensionMix across multiple offers', () => {
      const reqHm = buildReq({
        req_id: 'REQ-HM',
        hiring_manager_id: 'hm-known',
        level: 'L4',
      });
      const reqOverall = buildReq({
        req_id: 'REQ-OV',
        hiring_manager_id: 'hm-new',
        function: 'fn-new' as unknown as OrgFunction,
        level: 'L-new',
        recruiter_id: 'rec-new',
        location_region: LocationRegion.APAC,
      });

      // Enough history to qualify hm_level for reqHm and overall only for reqOverall.
      // 7 hires + 3 rejects = 10 offers at 70% rate
      const history = buildResolvedOffers('REQ-HM', 7, 3, 'hm-hist');

      const pending1 = buildCandidate({
        candidate_id: 'P-1',
        req_id: 'REQ-HM',
        offer_extended_at: new Date('2026-04-01'),
      });
      const pending2 = buildCandidate({
        candidate_id: 'P-2',
        req_id: 'REQ-OV',
        offer_extended_at: new Date('2026-04-01'),
      });

      const result = computeExpectedHires([reqHm, reqOverall], [...history, pending1, pending2]);

      expect(result.dimensionMix.hm_level).toBe(1);
      // reqOverall has no HM/fn/level/recruiter/region match; overall has ≥ MIN_SAMPLE → 'overall'.
      expect(result.dimensionMix.overall).toBe(1);
    });

    it('marks pending offers as "none" when their req is missing', () => {
      const pending = buildCandidate({
        candidate_id: 'P-ORPHAN',
        req_id: 'REQ-NOT-IN-LIST',
        offer_extended_at: new Date('2026-04-01'),
      });
      const result = computeExpectedHires([], [pending]);
      expect(result.perOffer[0].dimension).toBe<RateDimension>('none');
    });
  });
});

// Helper for the scatter test — one resolved offer per req, alternating hire/reject.
function buildResolvedOffsOneEach(reqId: string, accepted: boolean, idPrefix: string): Candidate[] {
  return [
    buildCandidate({
      candidate_id: `${idPrefix}`,
      req_id: reqId,
      offer_extended_at: new Date('2025-11-01'),
      hired_at: accepted ? new Date('2025-11-15') : null,
      // A candidate decline, not a company closure: only a decided offer
      // belongs in a rate.
      offer_declined_at: accepted ? null : new Date('2025-11-10'),
      is_hire: accepted,
      disposition: accepted ? CandidateDisposition.Hired : CandidateDisposition.Rejected,
    }),
  ];
}
