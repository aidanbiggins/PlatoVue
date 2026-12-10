// HM review latency: a decision time, not a time-to-reject.
//
// Regression cover for the bucket-exit rule. Review periods used to close
// only on an event carrying a from_stage; ATS tenants write every
// STAGE_CHANGE with from_stage null, so the only detectable exits were
// rejections and withdrawals. Every candidate the HM advanced was dropped
// from the median or left counted as pending.

import {
    Candidate,
    CandidateDisposition,
    CandidateSource,
    CanonicalStage,
    Event,
    EventType,
    LocationRegion,
    LocationType,
    Requisition,
    RequisitionStatus,
    User,
    UserRole
} from '../../types/entities';
import { StageMappingConfig } from '../../types/config';
import { buildHMFactTables } from '../hmFactTables';
import { calculateHMLatencyMetrics } from '../hmMetricsEngine';

const HM_ID = 'hm_dana';
const RECRUITER_ID = 'rec_sam';
const REQ_ID = 'req_1';
const AS_OF = new Date('2026-03-01T00:00:00Z');

// Empty mapping: normalizeStage passes canonical values straight through.
const MAPPING: StageMappingConfig = { mappings: [], unmappedStages: [], isComplete: true };

const USERS: User[] = [
    { user_id: HM_ID, name: 'Dana Hm', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null },
    { user_id: RECRUITER_ID, name: 'Sam Rec', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null }
];

function makeReq(): Requisition {
    return {
        req_id: REQ_ID,
        req_title: 'Staff Engineer',
        function: 'Engineering',
        job_family: null,
        level: null,
        location_type: LocationType.Remote,
        location_region: LocationRegion.AMER,
        location_city: null,
        comp_band_min: null,
        comp_band_max: null,
        opened_at: new Date('2026-01-01T00:00:00Z'),
        closed_at: null,
        status: RequisitionStatus.Open,
        hiring_manager_id: HM_ID,
        recruiter_id: RECRUITER_ID,
        business_unit: null,
        headcount_type: null,
        priority: null,
        target_start_date: null,
        candidate_slate_required: false
    } as Requisition;
}

function makeCandidate(
    candidateId: string,
    currentStage: CanonicalStage,
    disposition: CandidateDisposition = CandidateDisposition.Active
): Candidate {
    return {
        candidate_id: candidateId,
        name: null,
        req_id: REQ_ID,
        source: CandidateSource.Sourced,
        applied_at: new Date('2026-01-05T00:00:00Z'),
        first_contacted_at: null,
        current_stage: currentStage,
        current_stage_entered_at: null,
        disposition,
        hired_at: null,
        offer_extended_at: null,
        offer_accepted_at: null
    } as Candidate;
}

let eventSeq = 0;
function makeEvent(
    candidateId: string,
    type: EventType,
    fromStage: CanonicalStage | null,
    toStage: CanonicalStage | null,
    at: string
): Event {
    eventSeq += 1;
    return {
        event_id: `evt_${eventSeq}`,
        candidate_id: candidateId,
        req_id: REQ_ID,
        event_type: type,
        from_stage: fromStage,
        to_stage: toStage,
        actor_user_id: HM_ID,
        event_at: new Date(at),
        metadata_json: null
    };
}

function reviewLatency(candidates: Candidate[], events: Event[]) {
    const facts = buildHMFactTables([makeReq()], candidates, events, USERS, MAPPING, AS_OF);
    return calculateHMLatencyMetrics(HM_ID, facts, USERS).reviewLatency;
}

describe('HM review latency — closes on the next stage entry, any event type', () => {
    beforeEach(() => { eventSeq = 0; });

    test('advance recorded with from_stage null closes the review period', () => {
        // The live-tenant shape: STAGE_CHANGE into HM_SCREEN carries no
        // from_stage, and the advance out is an INTERVIEW_SCHEDULED.
        const cand = makeCandidate('c_advanced', CanonicalStage.ONSITE);
        const events = [
            makeEvent('c_advanced', EventType.STAGE_CHANGE, null, CanonicalStage.HM_SCREEN, '2026-02-01T00:00:00Z'),
            makeEvent('c_advanced', EventType.INTERVIEW_SCHEDULED, null, CanonicalStage.ONSITE, '2026-02-05T00:00:00Z')
        ];

        const stats = reviewLatency([cand], events);

        expect(stats.sampleSize).toBe(1);
        expect(stats.median).toBe(4);
        expect(stats.openItems).toBe(0);
        // Evidence: the wait the median was taken over, dated by the move that ended it.
        expect(stats.samples).toEqual([
            { candidateId: 'c_advanced', reqId: REQ_ID, at: new Date('2026-02-05T00:00:00Z'), days: 4 }
        ]);
    });

    test('rejection out of HM review still closes the period', () => {
        const cand = makeCandidate('c_rejected', CanonicalStage.REJECTED, CandidateDisposition.Rejected);
        const events = [
            makeEvent('c_rejected', EventType.STAGE_CHANGE, null, CanonicalStage.HM_SCREEN, '2026-02-01T00:00:00Z'),
            makeEvent('c_rejected', EventType.REJECTION_SENT, CanonicalStage.HM_SCREEN, CanonicalStage.REJECTED, '2026-02-11T00:00:00Z')
        ];

        const stats = reviewLatency([cand], events);

        expect(stats.sampleSize).toBe(1);
        expect(stats.median).toBe(10);
        expect(stats.openItems).toBe(0);
    });

    test('no entry after HM review is pending, not a closed period', () => {
        const cand = makeCandidate('c_waiting', CanonicalStage.HM_SCREEN);
        const events = [
            makeEvent('c_waiting', EventType.STAGE_CHANGE, null, CanonicalStage.HM_SCREEN, '2026-02-20T00:00:00Z')
        ];

        const stats = reviewLatency([cand], events);

        expect(stats.sampleSize).toBe(0);
        expect(stats.median).toBeNull();  // no closed period -> null, never 0
        expect(stats.openItems).toBe(1);
    });

    test('an HM with no closed review period has a null median, not zero', () => {
        const stats = reviewLatency([makeCandidate('c_early', CanonicalStage.SCREEN)], [
            makeEvent('c_early', EventType.STAGE_CHANGE, null, CanonicalStage.SCREEN, '2026-02-20T00:00:00Z')
        ]);

        expect(stats.median).toBeNull();
        expect(stats.p75).toBeNull();
        expect(stats.p90).toBeNull();
        expect(stats.max).toBeNull();
        expect(stats.sampleSize).toBe(0);
    });

    test('per-HM median is unchanged for events that already carry from_stage', () => {
        // Legacy CSV shape — from_stage present on every move. 2, 6 and 10
        // day reviews: median 6, both before and after the exit-rule change.
        const candidates = [
            makeCandidate('c_a', CanonicalStage.ONSITE),
            makeCandidate('c_b', CanonicalStage.ONSITE),
            makeCandidate('c_c', CanonicalStage.ONSITE)
        ];
        const events = [
            makeEvent('c_a', EventType.STAGE_CHANGE, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, '2026-02-01T00:00:00Z'),
            makeEvent('c_a', EventType.STAGE_CHANGE, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, '2026-02-03T00:00:00Z'),
            makeEvent('c_b', EventType.STAGE_CHANGE, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, '2026-02-01T00:00:00Z'),
            makeEvent('c_b', EventType.STAGE_CHANGE, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, '2026-02-07T00:00:00Z'),
            makeEvent('c_c', EventType.STAGE_CHANGE, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, '2026-02-01T00:00:00Z'),
            makeEvent('c_c', EventType.STAGE_CHANGE, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, '2026-02-11T00:00:00Z')
        ];

        const stats = reviewLatency(candidates, events);

        expect(stats.sampleSize).toBe(3);
        expect(stats.median).toBe(6);
        expect(stats.max).toBe(10);
        expect(stats.openItems).toBe(0);
    });

    test('repeat events inside HM review keep the first entry as the anchor', () => {
        // A note and a scheduled HM screen both land in HM review; the stay
        // is measured from the first entry, not the last touch.
        const cand = makeCandidate('c_multi', CanonicalStage.ONSITE);
        const events = [
            makeEvent('c_multi', EventType.STAGE_CHANGE, null, CanonicalStage.HM_SCREEN, '2026-02-01T00:00:00Z'),
            makeEvent('c_multi', EventType.INTERVIEW_SCHEDULED, null, CanonicalStage.HM_SCREEN, '2026-02-04T00:00:00Z'),
            makeEvent('c_multi', EventType.INTERVIEW_COMPLETED, null, CanonicalStage.ONSITE, '2026-02-09T00:00:00Z')
        ];

        const stats = reviewLatency([cand], events);

        expect(stats.sampleSize).toBe(1);
        expect(stats.median).toBe(8);
    });

    test('final decision latency closes on the next entry too', () => {
        const cand = makeCandidate('c_final', CanonicalStage.OFFER);
        const events = [
            makeEvent('c_final', EventType.STAGE_CHANGE, null, CanonicalStage.FINAL, '2026-02-01T00:00:00Z'),
            makeEvent('c_final', EventType.OFFER_EXTENDED, null, CanonicalStage.OFFER, '2026-02-04T00:00:00Z')
        ];

        const facts = buildHMFactTables([makeReq()], [cand], events, USERS, MAPPING, AS_OF);
        const stats = calculateHMLatencyMetrics(HM_ID, facts, USERS).finalDecisionLatency;

        expect(stats.sampleSize).toBe(1);
        expect(stats.median).toBe(3);
    });
});
