// Complete-vs-sparse fixtures for proving the "more complete data → more
// complete report" promise. Two datasets, same shape, differ only in how
// many records have their outcome timestamps captured.
//
// Used by complete-vs-sparse.test.ts (regression for the confidence
// signal) and demonstrable directly via:
//    CI=true npm test -- complete-vs-sparse
//
// Both fixtures share the same req layout so confidence variance is
// attributable to candidate-level data capture, not req metadata.

import type { Requisition, Candidate, Event, User } from '../../../types';
import {
  RequisitionStatus,
  LocationType,
  LocationRegion,
  HeadcountType,
  Priority,
  CandidateSource,
  CandidateDisposition,
  EventType,
  UserRole,
  Function as OrgFunction,
} from '../../../types/entities';

const IMPORT_DATE = new Date('2026-04-01');

function daysAgo(n: number): Date {
  const d = new Date(IMPORT_DATE);
  d.setDate(d.getDate() - n);
  return d;
}

function buildReqs(count: number): Requisition[] {
  const reqs: Requisition[] = [];
  for (let i = 0; i < count; i++) {
    const openedDaysAgo = 30 + (i % 120);
    reqs.push({
      req_id: `REQ-${1000 + i}`,
      req_title: `Engineer ${i}`,
      function: OrgFunction.Engineering,
      job_family: 'Backend',
      level: 'L4',
      location_type: LocationType.Remote,
      location_region: LocationRegion.AMER,
      location_city: null,
      comp_band_min: 150000,
      comp_band_max: 200000,
      opened_at: daysAgo(openedDaysAgo),
      closed_at: i % 5 === 0 ? daysAgo(openedDaysAgo - 20) : null,
      status: i % 5 === 0 ? RequisitionStatus.Closed : RequisitionStatus.Open,
      hiring_manager_id: `hm-${(i % 10) + 1}`,
      recruiter_id: `rec-${(i % 5) + 1}`,
      business_unit: 'Eng',
      headcount_type: HeadcountType.New,
      priority: Priority.P1,
      target_start_date: null,
      candidate_slate_required: false,
      search_firm_used: false,
    });
  }
  return reqs;
}

function buildUsers(): User[] {
  const users: User[] = [];
  for (let i = 1; i <= 10; i++) {
    users.push({
      user_id: `hm-${i}`,
      name: `HM ${i}`,
      role: UserRole.HiringManager,
      team: null,
      manager_user_id: null,
      email: null,
    });
  }
  for (let i = 1; i <= 5; i++) {
    users.push({
      user_id: `rec-${i}`,
      name: `Recruiter ${i}`,
      role: UserRole.Recruiter,
      team: null,
      manager_user_id: null,
      email: null,
    });
  }
  return users;
}

interface CandidateShape {
  totalCount: number;
  /** Ratio of candidates who get a captured offer_extended_at. */
  offerExtendedRate: number;
  /** Ratio of those offered who get a captured offer_accepted_at. */
  offerAcceptedRate: number;
  /** Ratio of total candidates who become hires with captured hired_at. */
  hireRate: number;
  /** Ratio of candidates who get a captured current_stage_entered_at. */
  stageEnteredRate: number;
  /** Ratio of candidates who get a captured applied_at. */
  appliedAtRate: number;
  /** Ratio of candidates whose events are captured in the events table.
   *  Separate from appliedAtRate — ATS can capture applied_at on the
   *  candidate record but lose the events audit trail. */
  eventCaptureRate: number;
}

function buildCandidatesAndEvents(
  reqs: Requisition[],
  shape: CandidateShape
): { candidates: Candidate[]; events: Event[] } {
  const candidates: Candidate[] = [];
  const events: Event[] = [];

  for (let i = 0; i < shape.totalCount; i++) {
    const req = reqs[i % reqs.length];
    const candidateId = `CAND-${i + 10000}`;
    const hasApplied = i < shape.totalCount * shape.appliedAtRate;
    const hasStageEntered = i < shape.totalCount * shape.stageEnteredRate;
    const hasOffer = i < shape.totalCount * shape.offerExtendedRate;
    const hasOfferAccepted = i < shape.totalCount * shape.offerAcceptedRate;
    const hasHired = i < shape.totalCount * shape.hireRate;

    const appliedAt = hasApplied ? daysAgo(60 - (i % 30)) : null;
    const stageEnteredAt = hasStageEntered ? daysAgo(40 - (i % 20)) : null;
    const offerExtendedAt = hasOffer ? daysAgo(20 - (i % 10)) : null;
    const offerAcceptedAt = hasOfferAccepted ? daysAgo(15 - (i % 8)) : null;
    const hiredAt = hasHired ? daysAgo(10 - (i % 5)) : null;

    const disposition = hasHired
      ? CandidateDisposition.Hired
      : i % 3 === 0
        ? CandidateDisposition.Rejected
        : CandidateDisposition.Active;

    candidates.push({
      candidate_id: candidateId,
      name: `Candidate ${i}`,
      req_id: req.req_id,
      source: CandidateSource.Inbound,
      applied_at: appliedAt,
      first_contacted_at: null,
      current_stage: 'SCREEN',
      current_stage_entered_at: stageEnteredAt,
      disposition,
      hired_at: hiredAt,
      offer_extended_at: offerExtendedAt,
      offer_accepted_at: offerAcceptedAt,
    });

    // Events capture independent of applied_at on the candidate record —
    // ATS configurations commonly log apply dates on the candidate while
    // missing the events audit trail entirely. A realistic pipeline has
    // multiple events per candidate (application, screen, HM screen,
    // onsite, offer, hire). Emit a sequence when the candidate's events
    // are captured.
    const hasEvent = i < shape.totalCount * shape.eventCaptureRate;
    if (appliedAt && hasEvent) {
      // Realistic event sequence: application → screen → HM screen →
      // onsite → offer → hired. Intermediate events inferred from
      // timestamps where present, plus HM/onsite events for candidates
      // past the screen stage.
      const intermediateAt = stageEnteredAt;
      const sequence: Array<{ stage: string; at: Date | null }> = [
        { stage: 'Application', at: appliedAt },
        { stage: 'Screen', at: stageEnteredAt },
        // HM Screen: for candidates who made it past screen
        { stage: 'HM Screen', at: intermediateAt ? daysAgo(35 - (i % 15)) : null },
        // Onsite: for candidates who made it past HM screen
        { stage: 'Onsite', at: intermediateAt ? daysAgo(25 - (i % 12)) : null },
        { stage: 'Offer', at: offerExtendedAt },
        { stage: 'Hired', at: hiredAt },
      ];
      let seqIdx = 0;
      for (const step of sequence) {
        if (!step.at) continue;
        events.push({
          event_id: `EVT-${i}-${seqIdx++}`,
          candidate_id: candidateId,
          req_id: req.req_id,
          event_type: EventType.STAGE_CHANGE,
          from_stage: null,
          to_stage: step.stage,
          actor_user_id: req.recruiter_id,
          event_at: step.at,
          metadata_json: null,
        });
      }
    }
  }

  return { candidates, events };
}

/**
 * COMPLETE dataset: a well-run ATS export where every reachable field is
 * captured. 50 reqs, 200 candidates, realistic funnel:
 *   - applied_at: 100%
 *   - current_stage_entered_at: 95%
 *   - offer_extended_at: 15% of candidates (~30 offers)
 *   - offer_accepted_at: 12% (~24 acceptances)
 *   - hired_at: 10% (~20 hires)
 *
 * Expected: overallConfidence HIGH. No metric flagged LOW.
 */
export function buildCompleteDataset() {
  const requisitions = buildReqs(50);
  const users = buildUsers();
  const { candidates, events } = buildCandidatesAndEvents(requisitions, {
    totalCount: 200,
    appliedAtRate: 1.0,
    stageEnteredRate: 0.95,
    offerExtendedRate: 0.15, // ~30 offers — well above absolute-count HIGH threshold
    offerAcceptedRate: 0.12, // ~24 acceptances
    hireRate: 0.1, // ~20 hires — well above HIGH threshold
    eventCaptureRate: 1.0, // full audit trail
  });
  return { requisitions, candidates, events, users };
}

/**
 * SPARSE dataset: the same shape as complete, but outcome fields are mostly
 * missing (simulating an ATS export that lost the offer/hire timestamp
 * columns, or an early-stage data-capture regime):
 *   - applied_at: 100% (the import system did log applications)
 *   - current_stage_entered_at: 30% (field dropped mid-year; only recent
 *     records have it)
 *   - offer_extended_at: 1% (~2 offers captured — below absolute-count LOW)
 *   - offer_accepted_at: 1% (~2 captured)
 *   - hired_at: 1% (~2 hires captured — below LOW threshold)
 *
 * Expected: overallConfidence LOW. hire_count, offer_volume,
 * offer_acceptance_rate all flagged LOW. TTF also LOW from the thin
 * hire data pulling down its coverage minimum.
 */
export function buildSparseDataset() {
  const requisitions = buildReqs(50);
  const users = buildUsers();
  const { candidates, events } = buildCandidatesAndEvents(requisitions, {
    totalCount: 200,
    appliedAtRate: 1.0,
    stageEnteredRate: 0.3,
    offerExtendedRate: 0.01, // ~2 offers — LOW threshold
    offerAcceptedRate: 0.01,
    hireRate: 0.01, // ~2 hires — LOW threshold
    // 5% of candidates have events, each producing a short sequence:
    // ~10 × 4 events = 40 total events, below the 50-event MEDIUM floor.
    // Represents an ATS export that lost most of the events audit trail.
    eventCaptureRate: 0.05,
  });
  return { requisitions, candidates, events, users };
}

// Placeholder test so Jest doesn't complain about this file being under
// __tests__/fixtures/ with no tests. The actual harness lives in
// completeVsSparse.test.ts.
test('completeness fixtures module loads', () => {
  expect(buildCompleteDataset).toBeDefined();
  expect(buildSparseDataset).toBeDefined();
});
