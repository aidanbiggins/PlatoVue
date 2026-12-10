/**
 * Seeded fixtures for the capacity rebalancer parity and perf tests.
 * Not a test file (no .test suffix); imported by capacityRebalancerParity.test.ts.
 */
import {
    Candidate,
    CandidateDisposition,
    CanonicalStage,
    Event,
    EventType,
    Requisition,
    RequisitionStatus,
    User,
    UserRole,
    Function as ReqFunction,
    LocationType,
    LocationRegion,
    HeadcountType,
    CandidateSource,
} from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';
import type { RebalancerInput } from '../capacityRebalancerService';

const DAY = 86400000;
const BASE = new Date('2026-10-01T12:00:00Z');

export function seededRandom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const STAGES = [
    CanonicalStage.APPLIED,
    CanonicalStage.SCREEN,
    CanonicalStage.HM_SCREEN,
    CanonicalStage.ONSITE,
    CanonicalStage.OFFER,
];

export interface FixtureShape {
    seed: number;
    recruiters: number;
    hms: number;
    reqs: number;
    candidates: number;
    events: number;
    /** Edge cases: unassigned reqs, placeholders, departed users, terminal candidates, empty recruiters, duplicate req ids. */
    edges: boolean;
    /** Share of candidates still active (default 0.18). */
    activeShare?: number;
}

export const CONTOSO_SHAPE: FixtureShape = {
    seed: 7, recruiters: 20, hms: 120, reqs: 2000, candidates: 90000, events: 200000, edges: false,
};

export function buildFixture(shape: FixtureShape): RebalancerInput {
    const rnd = seededRandom(shape.seed);
    const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
    const users: User[] = [];
    const recruiterIds: string[] = [];
    for (let i = 0; i < shape.recruiters; i++) {
        const id = `rec-${i}`;
        recruiterIds.push(id);
        // Every 7th recruiter has no display name (exercises the id fallback)
        users.push({
            user_id: id,
            name: shape.edges && i % 7 === 3 ? '' : `Recruiter ${i}`,
            role: UserRole.Recruiter,
            team: null,
            manager_user_id: null,
            email: null,
            ...(shape.edges && i === 5 ? { recruiter_status: 'disabled' as const } : {}),
        });
    }
    const hmIds: string[] = [];
    for (let i = 0; i < shape.hms; i++) {
        const id = `hm-${i}`;
        hmIds.push(id);
        users.push({
            user_id: id, name: `HM ${i}`, role: UserRole.HiringManager,
            team: null, manager_user_id: null, email: null,
            ...(shape.edges && i === 2 ? { recruiter_status: 'disabled' as const } : {}),
        });
    }

    // Skewed ownership so some recruiters are loaded and others light
    const ownerPool: string[] = [];
    recruiterIds.forEach((id, i) => {
        const weight = 1 + ((i * 5) % 7);
        for (let k = 0; k < weight; k++) ownerPool.push(id);
    });
    // The last recruiter has reqs but no events and no candidates in the edge shape
    const quietRecruiter = shape.edges ? recruiterIds[recruiterIds.length - 1] : null;

    const reqs: Requisition[] = [];
    for (let i = 0; i < shape.reqs; i++) {
        let recruiter: string | null | undefined = pick(ownerPool);
        if (shape.edges) {
            const roll = rnd();
            if (roll < 0.04) recruiter = '';
            else if (roll < 0.07) recruiter = 'rec-unknown';
            else if (roll < 0.09) recruiter = 'rec-ghost'; // not in users
            else if (roll < 0.11) recruiter = null;
        }
        if (quietRecruiter && i % 40 === 0) recruiter = quietRecruiter;
        const open = rnd() < 0.55;
        const opened = new Date(BASE.getTime() - (10 + Math.floor(rnd() * 300)) * DAY);
        reqs.push({
            req_id: `REQ-${i}`,
            req_title: `Role ${i}`,
            function: ReqFunction.Engineering,
            job_family: `JF-${i % 10}`,
            level: `IC${(i % 5) + 1}`,
            location_type: LocationType.Remote,
            location_region: LocationRegion.AMER,
            location_city: null,
            comp_band_min: null,
            comp_band_max: null,
            opened_at: opened,
            closed_at: open ? null : new Date(opened.getTime() + 40 * DAY),
            status: open ? RequisitionStatus.Open : RequisitionStatus.Closed,
            hiring_manager_id: shape.edges && i % 50 === 0 ? '' : pick(hmIds),
            recruiter_id: recruiter as string,
            business_unit: null,
            headcount_type: HeadcountType.New,
            priority: null,
            candidate_slate_required: false,
            search_firm_used: false,
        });
    }
    if (shape.edges && reqs.length > 10) {
        // A duplicated req id owned by someone else, and a req nobody owns that has candidates
        reqs.push({ ...reqs[4], recruiter_id: recruiterIds[1] });
        reqs.push({ ...reqs[8], req_id: 'REQ-orphan', recruiter_id: undefined as unknown as string });
    }

    const candidates: Candidate[] = [];
    const reqCount = reqs.length;
    for (let i = 0; i < shape.candidates; i++) {
        const r = reqs[Math.floor(rnd() * reqCount)];
        if (quietRecruiter && r.recruiter_id === quietRecruiter) continue;
        const roll = rnd();
        let disposition: CandidateDisposition | undefined = CandidateDisposition.Active;
        if (roll > (shape.activeShare ?? 0.18)) disposition = pick([CandidateDisposition.Rejected, CandidateDisposition.Rejected, CandidateDisposition.Withdrawn, CandidateDisposition.Hired]);
        if (shape.edges && roll < 0.02) disposition = undefined;
        candidates.push({
            candidate_id: `CAN-${i}`,
            name: `Candidate ${i}`,
            req_id: r.req_id,
            source: CandidateSource.Sourced,
            applied_at: new Date(BASE.getTime() - Math.floor(rnd() * 120) * DAY),
            first_contacted_at: null,
            current_stage: pick(STAGES),
            current_stage_entered_at: null,
            disposition: disposition as CandidateDisposition,
            hired_at: null,
            offer_extended_at: null,
            offer_accepted_at: null,
        } as Candidate);
    }

    const events: Event[] = [];
    const types = [
        EventType.STAGE_CHANGE, EventType.STAGE_CHANGE, EventType.INTERVIEW_COMPLETED,
        EventType.FEEDBACK_SUBMITTED, EventType.OFFER_EXTENDED, EventType.SCREEN_COMPLETED,
    ];
    for (let i = 0; i < shape.events; i++) {
        const cand = candidates.length ? candidates[Math.floor(rnd() * candidates.length)] : null;
        const toStage = rnd() < 0.85 ? pick(STAGES) : null;
        events.push({
            event_id: `EVT-${i}`,
            candidate_id: cand && !(shape.edges && i % 97 === 0) ? cand.candidate_id : '',
            req_id: cand ? cand.req_id : 'REQ-0',
            event_type: pick(types),
            from_stage: null,
            to_stage: toStage,
            actor_user_id: pick(recruiterIds),
            // Mostly inside the 90-day window, some older, some in the future
            event_at: new Date(BASE.getTime() - Math.floor((rnd() * 110 - 5) * DAY)),
            metadata_json: null,
        });
    }

    return {
        candidates,
        requisitions: reqs,
        events,
        users,
        dateRange: { start: new Date(BASE.getTime() - 90 * DAY), end: BASE },
        stageMapping: DEFAULT_CONFIG.stageMapping,
    };
}

// Jest runs every file under __tests__; this one is a helper for capacityRebalancerParity.test.ts.
test('module loads', () => {});
