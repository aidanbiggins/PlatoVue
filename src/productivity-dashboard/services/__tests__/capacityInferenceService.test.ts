/**
 * Unit tests for capacityInferenceService.ts
 * Tests capacity inference from historical event data
 */

import { subWeeks, subDays } from 'date-fns';
import {
    inferCapacity,
    calculateCohortDefaults,
    buildStageCapacity,
    countStageTransitions,
    countStageEntriesByStage
} from '../capacityInferenceService';
import { CanonicalStage, Event, Candidate, Requisition, User, EventType, UserRole, CandidateSource, CandidateDisposition, RequisitionStatus, HeadcountType, LocationType, LocationRegion } from '../../types';
import { OracleInferCapacityInput, ORACLE_GLOBAL_CAPACITY_PRIORS } from '../../types/capacityTypes';
import { DEFAULT_CONFIG } from '../../types/config';

const MAPPING = DEFAULT_CONFIG.stageMapping;

// ===== TEST FIXTURES =====

const NOW = new Date('2024-01-15');
const RECRUITER_ID = 'rec-001';
const HM_ID = 'hm-001';
const REQ_ID = 'req-001';

function createEvent(
    overrides: Partial<Event> & { event_at: Date; event_type: EventType }
): Event {
    return {
        event_id: `evt-${Math.random().toString(36).substr(2, 9)}`,
        candidate_id: `cand-${Math.random().toString(36).substr(2, 9)}`,
        req_id: REQ_ID,
        from_stage: null,
        to_stage: null,
        actor_user_id: RECRUITER_ID,
        metadata_json: null,
        ...overrides
    };
}

function createCandidate(overrides: Partial<Candidate> = {}): Candidate {
    return {
        candidate_id: `cand-${Math.random().toString(36).substr(2, 9)}`,
        name: 'Test Candidate',
        req_id: REQ_ID,
        source: CandidateSource.Inbound,
        applied_at: subWeeks(NOW, 2),
        first_contacted_at: subWeeks(NOW, 1),
        current_stage: CanonicalStage.SCREEN,
        current_stage_entered_at: NOW,
        disposition: CandidateDisposition.Active,
        hired_at: null,
        offer_extended_at: null,
        offer_accepted_at: null,
        ...overrides
    };
}

function createRequisition(overrides: Partial<Requisition> = {}): Requisition {
    return {
        req_id: REQ_ID,
        req_title: 'Test Req',
        function: 'Engineering',
        job_family: 'Software',
        level: 'L4',
        location_type: LocationType.Remote,
        location_region: LocationRegion.AMER,
        location_city: null,
        comp_band_min: null,
        comp_band_max: null,
        opened_at: subWeeks(NOW, 4),
        closed_at: null,
        status: RequisitionStatus.Open,
        hiring_manager_id: HM_ID,
        recruiter_id: RECRUITER_ID,
        business_unit: null,
        headcount_type: HeadcountType.New,
        priority: null,
        target_start_date: null,
        candidate_slate_required: false,
        search_firm_used: false,
        ...overrides
    };
}

function createUser(id: string, role: UserRole, name: string = 'Test User'): User {
    return {
        user_id: id,
        name,
        role,
        team: null,
        manager_user_id: null,
        email: null
    };
}

// Generate events for N weeks with transitions per week
function generateWeeklyEvents(
    weeksBack: number,
    transitionsPerWeek: number,
    stage: CanonicalStage
): Event[] {
    const events: Event[] = [];
    for (let week = 0; week < weeksBack; week++) {
        for (let i = 0; i < transitionsPerWeek; i++) {
            events.push(createEvent({
                event_at: subWeeks(NOW, week),
                event_type: EventType.STAGE_CHANGE,
                to_stage: stage
            }));
        }
    }
    return events;
}

// ===== TEST SUITES =====

describe('capacityInferenceService', () => {
    describe('countStageTransitions', () => {
        it('counts stage transitions correctly', () => {
            const events: Event[] = [
                createEvent({ event_at: NOW, event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.SCREEN }),
                createEvent({ event_at: NOW, event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.SCREEN }),
                createEvent({ event_at: NOW, event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.HM_SCREEN }),
                createEvent({ event_at: NOW, event_type: EventType.FEEDBACK_SUBMITTED }),
            ];

            expect(countStageTransitions(events, CanonicalStage.SCREEN, MAPPING)).toBe(2);
            expect(countStageTransitions(events, CanonicalStage.HM_SCREEN, MAPPING)).toBe(1);
            expect(countStageTransitions(events, CanonicalStage.ONSITE, MAPPING)).toBe(0);
        });

        it('returns 0 for empty events', () => {
            expect(countStageTransitions([], CanonicalStage.SCREEN, MAPPING)).toBe(0);
        });

        // An ATS records interviews, offers, hires and rejections as their own
        // event types, each carrying the stage entered in to_stage, and never
        // writes a STAGE_CHANGE for OFFER or HIRED.
        it('counts stage entries from non-STAGE_CHANGE event types', () => {
            const events: Event[] = [
                createEvent({ candidate_id: 'c1', event_at: NOW, event_type: EventType.INTERVIEW_SCHEDULED, to_stage: CanonicalStage.ONSITE }),
                createEvent({ candidate_id: 'c2', event_at: NOW, event_type: EventType.INTERVIEW_COMPLETED, to_stage: CanonicalStage.HM_SCREEN }),
                createEvent({ candidate_id: 'c3', event_at: NOW, event_type: EventType.SCREEN_COMPLETED, to_stage: CanonicalStage.SCREEN }),
                createEvent({ candidate_id: 'c4', event_at: NOW, event_type: EventType.OFFER_EXTENDED, to_stage: CanonicalStage.OFFER }),
                createEvent({ candidate_id: 'c5', event_at: NOW, event_type: EventType.OFFER_ACCEPTED, to_stage: CanonicalStage.HIRED }),
                createEvent({ candidate_id: 'c6', event_at: NOW, event_type: EventType.REJECTION_SENT, to_stage: CanonicalStage.REJECTED }),
            ];

            expect(countStageTransitions(events, CanonicalStage.ONSITE, MAPPING)).toBe(1);
            expect(countStageTransitions(events, CanonicalStage.HM_SCREEN, MAPPING)).toBe(1);
            expect(countStageTransitions(events, CanonicalStage.SCREEN, MAPPING)).toBe(1);
            expect(countStageTransitions(events, CanonicalStage.OFFER, MAPPING)).toBe(1);
            expect(countStageTransitions(events, CanonicalStage.HIRED, MAPPING)).toBe(1);
            expect(countStageTransitions(events, CanonicalStage.REJECTED, MAPPING)).toBe(1);
        });

        it('ignores events with no destination stage', () => {
            const events: Event[] = [
                createEvent({ candidate_id: 'c1', event_at: NOW, event_type: EventType.FEEDBACK_SUBMITTED }),
                createEvent({ candidate_id: 'c1', event_at: NOW, event_type: EventType.NOTE_ADDED }),
            ];

            expect(countStageEntriesByStage(events, MAPPING).size).toBe(0);
        });

        it('counts a candidate once per stage, however many events land in it', () => {
            const events: Event[] = [
                createEvent({ candidate_id: 'c1', event_at: subDays(NOW, 5), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.ONSITE }),
                createEvent({ candidate_id: 'c1', event_at: subDays(NOW, 4), event_type: EventType.INTERVIEW_SCHEDULED, to_stage: CanonicalStage.ONSITE }),
                createEvent({ candidate_id: 'c1', event_at: subDays(NOW, 3), event_type: EventType.INTERVIEW_COMPLETED, to_stage: CanonicalStage.ONSITE }),
                createEvent({ candidate_id: 'c1', event_at: subDays(NOW, 2), event_type: EventType.FEEDBACK_SUBMITTED, to_stage: CanonicalStage.ONSITE }),
            ];

            expect(countStageTransitions(events, CanonicalStage.ONSITE, MAPPING)).toBe(1);
        });

        it('counts a re-entry into the same stage once', () => {
            const events: Event[] = [
                createEvent({ candidate_id: 'c1', event_at: subDays(NOW, 20), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.ONSITE }),
                createEvent({ candidate_id: 'c1', event_at: subDays(NOW, 10), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.SCREEN }),
                createEvent({ candidate_id: 'c1', event_at: subDays(NOW, 2), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.ONSITE }),
            ];

            expect(countStageTransitions(events, CanonicalStage.ONSITE, MAPPING)).toBe(1);
            expect(countStageTransitions(events, CanonicalStage.SCREEN, MAPPING)).toBe(1);
        });

        it('reads a mixed-event-type pipeline the same as a STAGE_CHANGE-only one', () => {
            const stageChangeOnly: Event[] = ['c1', 'c2', 'c3'].flatMap(id => [
                createEvent({ candidate_id: id, event_at: subDays(NOW, 9), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.SCREEN }),
                createEvent({ candidate_id: id, event_at: subDays(NOW, 6), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.ONSITE }),
                createEvent({ candidate_id: id, event_at: subDays(NOW, 3), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.OFFER }),
            ]);

            const mixedTypes: Event[] = ['c1', 'c2', 'c3'].flatMap(id => [
                createEvent({ candidate_id: id, event_at: subDays(NOW, 9), event_type: EventType.SCREEN_COMPLETED, to_stage: CanonicalStage.SCREEN }),
                createEvent({ candidate_id: id, event_at: subDays(NOW, 6), event_type: EventType.INTERVIEW_COMPLETED, to_stage: CanonicalStage.ONSITE }),
                createEvent({ candidate_id: id, event_at: subDays(NOW, 3), event_type: EventType.OFFER_EXTENDED, to_stage: CanonicalStage.OFFER }),
            ]);

            for (const stage of [CanonicalStage.SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER]) {
                expect(countStageTransitions(mixedTypes, stage, MAPPING)).toBe(countStageTransitions(stageChangeOnly, stage, MAPPING));
                expect(countStageTransitions(mixedTypes, stage, MAPPING)).toBe(3);
            }
        });
    });

    describe('buildStageCapacity', () => {
        it('returns correct throughput for sufficient data', () => {
            const transitions = 40; // 40 transitions
            const weeksAnalyzed = 8; // 8 weeks
            const priorThroughput = 5;

            const result = buildStageCapacity(
                CanonicalStage.SCREEN,
                transitions,
                weeksAnalyzed,
                priorThroughput
            );

            // Observed: 40/8 = 5 per week
            // With shrinkage toward 5, should stay around 5
            expect(result.throughput_per_week).toBeCloseTo(5, 1);
            expect(result.n_weeks).toBe(8);
            expect(result.n_transitions).toBe(40);
            expect(result.confidence).toBe('HIGH');
        });

        it('applies shrinkage for small sample sizes', () => {
            const transitions = 4; // Only 4 transitions
            const weeksAnalyzed = 2; // 2 weeks
            const priorThroughput = 8; // Prior is 8/week

            const result = buildStageCapacity(
                CanonicalStage.SCREEN,
                transitions,
                weeksAnalyzed,
                priorThroughput
            );

            // Observed: 4/2 = 2 per week
            // With shrinkage toward 8, should be pulled up
            expect(result.throughput_per_week).toBeGreaterThan(2);
            expect(result.throughput_per_week).toBeLessThan(8);
            expect(result.confidence).toBe('LOW');
        });

        it('returns LOW confidence for insufficient data', () => {
            const result = buildStageCapacity(
                CanonicalStage.SCREEN,
                2, // Very few transitions
                2, // Few weeks
                8
            );

            expect(result.confidence).toBe('LOW');
        });

        it('returns MED confidence for moderate data', () => {
            const result = buildStageCapacity(
                CanonicalStage.SCREEN,
                10, // Moderate transitions
                5, // 5 weeks
                8
            );

            expect(result.confidence).toBe('MED');
        });

        // The sample size is how much was observed, not how long we looked.
        it('shrinks by the number of observed transitions, not the window length', () => {
            // 40 screens over 8 weeks = 5/wk observed, against a 1/wk prior.
            const result = buildStageCapacity(CanonicalStage.SCREEN, 40, 8, 1);

            // 40 observations against a prior worth 4 pseudo-observations.
            expect(result.throughput_per_week).toBeCloseTo((40 * 5 + 4 * 1) / (40 + 4), 6);
            // Using the window length as n handed the prior 4/(8+4) of the answer
            // however much was observed, dragging 5/wk down to 3.67/wk.
            expect(result.throughput_per_week).not.toBeCloseTo((8 * 5 + 4 * 1) / (8 + 4), 2);
        });

        it('does not pull a well-observed rate toward the cohort prior', () => {
            // Live cohort: one recruiter, 16 offer entries in a 90-day (12-week)
            // window = 1.33/wk, against an org offer prior of 64/12/15 = 0.36/wk.
            const prior = 64 / 12 / 15;
            const result = buildStageCapacity(CanonicalStage.OFFER, 16, 12, prior);

            expect(result.confidence).toBe('HIGH');
            expect(result.observed_throughput).toBeCloseTo(16 / 12, 6);
            expect(result.throughput_per_week).toBeCloseTo((16 * (16 / 12) + 4 * prior) / 20, 6);
            // The window-length answer this page used to publish at HIGH confidence.
            expect(result.throughput_per_week).toBeGreaterThan((12 * (16 / 12) + 4 * prior) / 16);
        });

        it('returns the prior unchanged when nothing was observed', () => {
            const result = buildStageCapacity(CanonicalStage.OFFER, 0, 12, 0.36);

            expect(result.n_transitions).toBe(0);
            expect(result.observed_throughput).toBe(0);
            // No evidence about this person — the cohort prior stands, which is
            // also what every unobserved stage already falls back to.
            expect(result.throughput_per_week).toBeCloseTo(0.36, 6);
        });
    });

    describe('inferCapacity', () => {
        it('returns recruiter capacity when data exists', () => {
            const events = generateWeeklyEvents(8, 5, CanonicalStage.SCREEN);
            const requisitions = [createRequisition()];
            const candidates = [createCandidate()];
            const users = [
                createUser(RECRUITER_ID, UserRole.Recruiter, 'Test Recruiter'),
                createUser(HM_ID, UserRole.HiringManager, 'Test HM')
            ];

            const input: OracleInferCapacityInput = {
                reqId: REQ_ID,
                recruiterId: RECRUITER_ID,
                hmId: HM_ID,
                dateRange: { start: subWeeks(NOW, 12), end: NOW },
                events,
                candidates,
                requisitions,
                users
            };

            const result = inferCapacity(input, MAPPING);

            expect(result.recruiter).not.toBeNull();
            expect(result.recruiter?.recruiter_id).toBe(RECRUITER_ID);
            expect(result.recruiter?.recruiter_name).toBe('Test Recruiter');
            expect(result.recruiter?.screens_per_week.throughput_per_week).toBeGreaterThan(0);
        });

        it('returns null recruiter capacity when no reqs for recruiter', () => {
            const events = generateWeeklyEvents(8, 5, CanonicalStage.SCREEN);
            const requisitions: Requisition[] = []; // No reqs
            const candidates: Candidate[] = [];

            const input: OracleInferCapacityInput = {
                reqId: REQ_ID,
                recruiterId: RECRUITER_ID,
                hmId: HM_ID,
                dateRange: { start: subWeeks(NOW, 12), end: NOW },
                events,
                candidates,
                requisitions
            };

            const result = inferCapacity(input, MAPPING);

            expect(result.recruiter).toBeNull();
            expect(result.used_cohort_fallback).toBe(true);
        });

        it('falls back to cohort defaults when individual data insufficient', () => {
            const events: Event[] = []; // No events
            const requisitions = [createRequisition()];
            const candidates: Candidate[] = [];

            const input: OracleInferCapacityInput = {
                reqId: REQ_ID,
                recruiterId: RECRUITER_ID,
                hmId: HM_ID,
                dateRange: { start: subWeeks(NOW, 12), end: NOW },
                events,
                candidates,
                requisitions
            };

            const result = inferCapacity(input, MAPPING);

            // Should still have cohort defaults
            expect(result.cohort_defaults.screens_per_week).toBeGreaterThan(0);
            expect(result.overall_confidence).toBe('LOW');
        });

        it('includes confidence reasons', () => {
            const events = generateWeeklyEvents(2, 2, CanonicalStage.SCREEN);
            const requisitions = [createRequisition()];
            const candidates = [createCandidate()];

            const input: OracleInferCapacityInput = {
                reqId: REQ_ID,
                recruiterId: RECRUITER_ID,
                hmId: HM_ID,
                dateRange: { start: subWeeks(NOW, 12), end: NOW },
                events,
                candidates,
                requisitions
            };

            const result = inferCapacity(input, MAPPING);

            expect(result.confidence_reasons.length).toBeGreaterThan(0);
            expect(result.confidence_reasons.some(r => r.type === 'sample_size')).toBe(true);
        });

        // An ATS never writes a STAGE_CHANGE into OFFER or HIRED, so a
        // STAGE_CHANGE-only count reported zero offers for every recruiter and
        // fell back to the cohort prior.
        it('reads a recruiter\'s offers from OFFER_EXTENDED events', () => {
            const events: Event[] = Array.from({ length: 12 }, (_, i) =>
                createEvent({
                    candidate_id: `cand-offer-${i}`,
                    event_at: subDays(NOW, i * 3),
                    event_type: EventType.OFFER_EXTENDED,
                    to_stage: CanonicalStage.OFFER,
                })
            );
            const requisitions = [createRequisition()];
            const users = [
                createUser(RECRUITER_ID, UserRole.Recruiter, 'Test Recruiter'),
                createUser(HM_ID, UserRole.HiringManager, 'Test HM'),
            ];

            const input: OracleInferCapacityInput = {
                reqId: REQ_ID,
                recruiterId: RECRUITER_ID,
                hmId: HM_ID,
                dateRange: { start: subWeeks(NOW, 12), end: NOW },
                events,
                candidates: [],
                requisitions,
                users
            };

            const result = inferCapacity(input, MAPPING);

            expect(result.recruiter?.offers_per_week).toBeDefined();
            expect(result.recruiter?.offers_per_week?.n_transitions).toBe(12);
            expect(result.recruiter?.offers_per_week?.observed_throughput).toBeCloseTo(1, 5);
        });

        it('reads stage throughput the same from mixed ATS event types as from STAGE_CHANGE', () => {
            const buildInput = (events: Event[]): OracleInferCapacityInput => ({
                reqId: REQ_ID,
                recruiterId: RECRUITER_ID,
                hmId: HM_ID,
                dateRange: { start: subWeeks(NOW, 12), end: NOW },
                events,
                candidates: [],
                requisitions: [createRequisition()],
                users: [createUser(RECRUITER_ID, UserRole.Recruiter), createUser(HM_ID, UserRole.HiringManager)]
            });

            const ids = Array.from({ length: 10 }, (_, i) => `cand-${i}`);
            const stageChangeOnly = ids.flatMap((id, i) => [
                createEvent({ candidate_id: id, event_at: subDays(NOW, i + 20), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.SCREEN }),
                createEvent({ candidate_id: id, event_at: subDays(NOW, i + 10), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.ONSITE }),
            ]);
            const mixedTypes = ids.flatMap((id, i) => [
                createEvent({ candidate_id: id, event_at: subDays(NOW, i + 20), event_type: EventType.SCREEN_COMPLETED, to_stage: CanonicalStage.SCREEN }),
                createEvent({ candidate_id: id, event_at: subDays(NOW, i + 10), event_type: EventType.INTERVIEW_COMPLETED, to_stage: CanonicalStage.ONSITE }),
            ]);

            const fromStageChange = inferCapacity(buildInput(stageChangeOnly), MAPPING).recruiter;
            const fromMixed = inferCapacity(buildInput(mixedTypes), MAPPING).recruiter;

            expect(fromMixed?.screens_per_week.n_transitions).toBe(10);
            expect(fromMixed?.screens_per_week.throughput_per_week)
                .toBeCloseTo(fromStageChange!.screens_per_week.throughput_per_week, 10);
            expect(fromMixed?.onsites_per_week?.throughput_per_week)
                .toBeCloseTo(fromStageChange!.onsites_per_week!.throughput_per_week, 10);
        });
    });

    describe('calculateCohortDefaults', () => {
        // The default fixture events sit on REQ_ID, so the cohort's open reqs
        // must include it — numerator and divisor are the same population.
        const TWO_RECRUITER_REQS = [
            createRequisition({ req_id: REQ_ID, recruiter_id: 'rec-001', hiring_manager_id: 'hm-001' }),
            createRequisition({ req_id: 'req-b', recruiter_id: 'rec-002', hiring_manager_id: 'hm-002' }),
        ];
        const TWO_RECRUITER_USERS = [
            createUser('rec-001', UserRole.Recruiter, 'Rec One'),
            createUser('rec-002', UserRole.Recruiter, 'Rec Two'),
            createUser('hm-001', UserRole.HiringManager, 'HM One'),
            createUser('hm-002', UserRole.HiringManager, 'HM Two'),
        ];

        it('calculates reasonable defaults from event data', () => {
            const events = [
                ...generateWeeklyEvents(8, 10, CanonicalStage.SCREEN),
                ...generateWeeklyEvents(8, 5, CanonicalStage.HM_SCREEN),
                ...generateWeeklyEvents(8, 3, CanonicalStage.ONSITE),
            ];

            const dateRange = { start: subWeeks(NOW, 12), end: NOW };
            const result = calculateCohortDefaults(events, [], dateRange, TWO_RECRUITER_REQS, TWO_RECRUITER_USERS, MAPPING);

            expect(result.screens_per_week).toBeGreaterThan(0);
            expect(result.hm_screens_per_week).toBeGreaterThan(0);
            expect(result.onsites_per_week).toBeGreaterThan(0);
        });

        it('returns global priors when no data', () => {
            const dateRange = { start: subWeeks(NOW, 12), end: NOW };
            const result = calculateCohortDefaults([], [], dateRange, [], [], MAPPING);

            // Should use global priors
            expect(result.screens_per_week).toBeGreaterThan(0);
            expect(result.sample_sizes.weeks).toBeGreaterThan(0);
        });

        // Event actors are not a headcount: an ATS records hiring managers,
        // coordinators and interviewers as actors, which inflates the divisor
        // and makes every per-person rate read low.
        it('divides by recruiters who own open reqs, not by event actors', () => {
            // 80 screen entries, actors spread across 20 interviewers
            const events = generateWeeklyEvents(8, 10, CanonicalStage.SCREEN)
                .map((e, i) => ({ ...e, actor_user_id: `interviewer-${i % 20}` }));

            const dateRange = { start: subWeeks(NOW, 12), end: NOW };
            const result = calculateCohortDefaults(events, [], dateRange, TWO_RECRUITER_REQS, TWO_RECRUITER_USERS, MAPPING);

            expect(result.sample_sizes.recruiters).toBe(2);
            expect(result.sample_sizes.hms).toBe(2);
            // 80 entries / 12 weeks / 2 recruiters
            expect(result.screens_per_week).toBeCloseTo(80 / 12 / 2, 5);
        });

        it('excludes departed and placeholder req owners from the headcount', () => {
            const events = generateWeeklyEvents(8, 10, CanonicalStage.SCREEN);
            const reqs = [
                ...TWO_RECRUITER_REQS,
                createRequisition({ req_id: 'req-c', recruiter_id: 'rec-departed', hiring_manager_id: 'hm-departed' }),
                createRequisition({ req_id: 'req-d', recruiter_id: 'rec-unassigned', hiring_manager_id: 'hm-002' }),
            ];
            const users = [
                ...TWO_RECRUITER_USERS,
                { ...createUser('rec-departed', UserRole.Recruiter), recruiter_status: 'disabled' as const },
                { ...createUser('hm-departed', UserRole.HiringManager), recruiter_status: 'disabled' as const },
            ];

            const dateRange = { start: subWeeks(NOW, 12), end: NOW };
            const result = calculateCohortDefaults(events, [], dateRange, reqs, users, MAPPING);

            expect(result.sample_sizes.recruiters).toBe(2);
            expect(result.sample_sizes.hms).toBe(2);
        });

        // Numerator and divisor must be the same cohort. A tenant's closed reqs
        // carry years of history; counting them while dividing by today's open-req
        // recruiters inflates per-person throughput by an order of magnitude.
        it('does not count history on closed reqs the cohort recruiters no longer own', () => {
            const openEvents = generateWeeklyEvents(8, 10, CanonicalStage.SCREEN); // on REQ_ID
            const closedEvents = generateWeeklyEvents(8, 40, CanonicalStage.SCREEN)
                .map(e => ({ ...e, req_id: 'req-closed' }));
            const reqs = [
                ...TWO_RECRUITER_REQS,
                createRequisition({
                    req_id: 'req-closed',
                    recruiter_id: 'rec-001',
                    hiring_manager_id: 'hm-001',
                    status: RequisitionStatus.Closed,
                    closed_at: subWeeks(NOW, 20),
                }),
            ];

            const dateRange = { start: subWeeks(NOW, 12), end: NOW };
            const openOnly = calculateCohortDefaults(openEvents, [], dateRange, reqs, TWO_RECRUITER_USERS, MAPPING);
            const withClosedHistory = calculateCohortDefaults(
                [...openEvents, ...closedEvents], [], dateRange, reqs, TWO_RECRUITER_USERS, MAPPING
            );

            expect(withClosedHistory.screens_per_week).toBe(openOnly.screens_per_week);
            // 80 entries on the open req / 12 weeks / 2 recruiters — the 320 closed-req
            // entries do not lift it.
            expect(withClosedHistory.screens_per_week).toBeCloseTo(80 / 12 / 2, 5);
        });

        it('falls back to the global prior when no req owners are known', () => {
            const events = generateWeeklyEvents(8, 10, CanonicalStage.SCREEN);
            const dateRange = { start: subWeeks(NOW, 12), end: NOW };
            const result = calculateCohortDefaults(events, [], dateRange, [], [], MAPPING);

            expect(result.sample_sizes.recruiters).toBe(0);
            expect(result.screens_per_week).toBe(
                Math.max(1, ORACLE_GLOBAL_CAPACITY_PRIORS.screens_per_week)
            );
        });

        // Data truth: a measured rate is the answer, however low. Clamping it up
        // publishes capacity the tenant has never achieved and hides the
        // bottleneck the page exists to surface.
        it('publishes measured rates below the old floors without clamping them', () => {
            const events = [
                ...generateWeeklyEvents(2, 6, CanonicalStage.SCREEN),     // 12 entries
                ...generateWeeklyEvents(2, 3, CanonicalStage.HM_SCREEN),  // 6 entries
                ...generateWeeklyEvents(2, 2, CanonicalStage.ONSITE),     // 4 entries
                ...generateWeeklyEvents(1, 3, CanonicalStage.OFFER),      // 3 entries
            ];

            const dateRange = { start: subWeeks(NOW, 12), end: NOW };
            const result = calculateCohortDefaults(
                events, [], dateRange, TWO_RECRUITER_REQS, TWO_RECRUITER_USERS, MAPPING
            );

            // Every one of these sits below the floor that used to be applied
            // (1 / 0.5 / 0.5 / 0.25 respectively).
            expect(result.screens_per_week).toBeCloseTo(12 / 12 / 2, 6);      // 0.50, floor was 1
            expect(result.hm_screens_per_week).toBeCloseTo(6 / 12 / 2, 6);    // 0.25, floor was 0.5
            expect(result.onsites_per_week).toBeCloseTo(4 / 12 / 2, 6);       // 0.167, floor was 0.5
            expect(result.offers_per_week).toBeCloseTo(3 / 12 / 2, 6);        // 0.125, floor was 0.25
        });

        it('matches the measured HM screen rate rather than the 0.5 floor', () => {
            // An example cohort, last 12 weeks: 300 HM screen entries across 90
            // actionable hiring managers.
            // 300 / 12 weeks / 90 HMs = 0.278/wk. The floor published 0.50 —
            // far more HM interview capacity than the org has ever run.
            const HM_COUNT = 90;
            const reqs = Array.from({ length: HM_COUNT }, (_, i) =>
                createRequisition({
                    req_id: `req-hm-${i}`,
                    recruiter_id: 'rec-001',
                    hiring_manager_id: `hm-${i}`,
                })
            );
            const users = [
                createUser('rec-001', UserRole.Recruiter, 'Rec One'),
                ...Array.from({ length: HM_COUNT }, (_, i) =>
                    createUser(`hm-${i}`, UserRole.HiringManager, `HM ${i}`)
                ),
            ];
            const events = Array.from({ length: 300 }, (_, i) =>
                createEvent({
                    candidate_id: `cand-hm-${i}`,
                    req_id: `req-hm-${i % HM_COUNT}`,
                    event_at: subDays(NOW, i % 84),
                    event_type: EventType.INTERVIEW_COMPLETED,
                    to_stage: CanonicalStage.HM_SCREEN,
                })
            );

            const dateRange = { start: subWeeks(NOW, 12), end: NOW };
            const result = calculateCohortDefaults(events, [], dateRange, reqs, users, MAPPING);

            expect(result.sample_sizes.hms).toBe(HM_COUNT);
            expect(result.hm_screens_per_week).toBeCloseTo(300 / 12 / HM_COUNT, 6);
            expect(result.hm_screens_per_week).toBeLessThan(0.5);
        });

        it('counts offer entries recorded as OFFER_EXTENDED', () => {
            const offerEvents: Event[] = Array.from({ length: 24 }, (_, i) =>
                createEvent({
                    candidate_id: `cand-offer-${i}`,
                    event_at: subDays(NOW, i),
                    event_type: EventType.OFFER_EXTENDED,
                    to_stage: CanonicalStage.OFFER,
                })
            );

            const dateRange = { start: subWeeks(NOW, 12), end: NOW };
            const result = calculateCohortDefaults(offerEvents, [], dateRange, TWO_RECRUITER_REQS, TWO_RECRUITER_USERS, MAPPING);

            // 24 offers / 12 weeks / 2 recruiters = 1.0 — not the 0.25 floor the
            // STAGE_CHANGE-only count produced (an ATS writes no STAGE_CHANGE to OFFER).
            expect(result.offers_per_week).toBeCloseTo(1, 5);
        });
    });

    describe('HM capacity inference', () => {
        it('infers HM capacity from interview events', () => {
            const events = generateWeeklyEvents(8, 4, CanonicalStage.HM_SCREEN);
            const requisitions = [createRequisition()];
            const candidates = [createCandidate()];

            const input: OracleInferCapacityInput = {
                reqId: REQ_ID,
                recruiterId: RECRUITER_ID,
                hmId: HM_ID,
                dateRange: { start: subWeeks(NOW, 12), end: NOW },
                events,
                candidates,
                requisitions
            };

            const result = inferCapacity(input, MAPPING);

            expect(result.hm).not.toBeNull();
            expect(result.hm?.hm_id).toBe(HM_ID);
        });

        it('returns null HM capacity when no HM reqs', () => {
            const events = generateWeeklyEvents(8, 4, CanonicalStage.HM_SCREEN);
            // No reqs for this HM
            const requisitions = [createRequisition({ hiring_manager_id: 'other-hm' })];
            const candidates: Candidate[] = [];

            const input: OracleInferCapacityInput = {
                reqId: REQ_ID,
                recruiterId: RECRUITER_ID,
                hmId: HM_ID,
                dateRange: { start: subWeeks(NOW, 12), end: NOW },
                events,
                candidates,
                requisitions
            };

            const result = inferCapacity(input, MAPPING);

            expect(result.hm).toBeNull();
        });
    });
});

describe('transition evidence', () => {
    it('carries one ref per counted stage entry, with the candidate and the event time', () => {
        const ids = Array.from({ length: 4 }, (_, i) => `cand-${i}`);
        const events = ids.flatMap((id, i) => [
            createEvent({ candidate_id: id, event_at: subDays(NOW, i + 20), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.SCREEN }),
            // A repeat entry into the same stage is not a new transition, and gets no ref.
            createEvent({ candidate_id: id, event_at: subDays(NOW, i + 19), event_type: EventType.SCREEN_COMPLETED, to_stage: CanonicalStage.SCREEN }),
            createEvent({ candidate_id: id, event_at: subDays(NOW, i + 10), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.HM_SCREEN }),
        ]);
        const input: OracleInferCapacityInput = {
            reqId: REQ_ID,
            recruiterId: RECRUITER_ID,
            hmId: HM_ID,
            dateRange: { start: subWeeks(NOW, 12), end: NOW },
            events,
            candidates: [],
            requisitions: [createRequisition()],
            users: [createUser(RECRUITER_ID, UserRole.Recruiter), createUser(HM_ID, UserRole.HiringManager)]
        };

        const result = inferCapacity(input, MAPPING);
        const screens = result.recruiter!.screens_per_week;
        expect(screens.n_transitions).toBe(4);
        expect(screens.transition_refs).toHaveLength(4);
        expect(screens.transition_refs!.map(r => r.candidateId).sort()).toEqual(ids);
        expect(screens.transition_refs!.find(r => r.candidateId === 'cand-0')!.at).toEqual(subDays(NOW, 20));

        const hmInterviews = result.hm!.interviews_per_week!;
        expect(hmInterviews.transition_refs).toHaveLength(hmInterviews.n_transitions);
    });

    it('counts a movement with no candidate but carries no ref for it', () => {
        const events = [
            createEvent({ candidate_id: 'cand-a', event_at: subDays(NOW, 20), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.SCREEN }),
            createEvent({ candidate_id: '', event_at: subDays(NOW, 18), event_type: EventType.STAGE_CHANGE, to_stage: CanonicalStage.SCREEN }),
        ];
        const result = buildStageCapacity(CanonicalStage.SCREEN, 2, 8, 5);
        expect(result.transition_refs).toBeUndefined();

        const input: OracleInferCapacityInput = {
            reqId: REQ_ID, recruiterId: RECRUITER_ID, hmId: HM_ID,
            dateRange: { start: subWeeks(NOW, 12), end: NOW },
            events, candidates: [], requisitions: [createRequisition()],
            users: [createUser(RECRUITER_ID, UserRole.Recruiter), createUser(HM_ID, UserRole.HiringManager)]
        };
        const screens = inferCapacity(input, MAPPING).recruiter!.screens_per_week;
        expect(screens.n_transitions).toBe(2);
        expect(screens.transition_refs).toHaveLength(1);
    });
});
