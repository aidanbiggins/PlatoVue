/**
 * Parity and perf for the indexed capacity rebalancer.
 *
 * `legacy/capacity*.legacy.ts` are the pre-indexing implementations (base
 * eee40a43), kept verbatim. The indexed code must return deep-equal results on
 * the demo generator and on seeded random data with edge cases: recruiters with
 * no events, unassigned / placeholder / departed owners, duplicate req ids,
 * withdrawn / rejected candidates, candidates with no disposition.
 */
import { buildFixture, CONTOSO_SHAPE, FixtureShape } from './capacityRebalancerFixtures';
import {
    computeRecruiterUtilization,
    suggestReassignments,
    simulateMoveImpact,
    RebalancerInput,
    HoursCapacityRecruiter,
} from '../capacityRebalancerService';
import * as legacy from './legacy/capacityRebalancerService.legacy';
import * as legacyInfer from './legacy/capacityInferenceService.legacy';
import * as legacyPenalty from './legacy/capacityPenaltyModel.legacy';
import { inferCapacity, buildCapacityInferenceIndex } from '../capacityInferenceService';
import { computeGlobalDemand, buildGlobalDemandIndex } from '../capacityPenaltyModel';
import { generateUltimateDemo } from '../ultimateDemoGenerator';
import { DEFAULT_PACK_CONFIG } from '../../types/demoTypes';
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition } from '../../types/entities';
import { isOpenReq } from '../enrichment/selectors';

const DAY = 86400000;

function demoInput(): RebalancerInput {
    const bundle = generateUltimateDemo('capacity-parity', DEFAULT_PACK_CONFIG);
    const end = new Date();
    return {
        candidates: bundle.candidates as unknown as RebalancerInput['candidates'],
        requisitions: bundle.requisitions,
        events: bundle.events,
        users: bundle.users,
        dateRange: { start: new Date(end.getTime() - 90 * DAY), end },
        stageMapping: DEFAULT_CONFIG.stageMapping,
    };
}

const base = { hms: 40, edges: true } as const;
const SHAPES: Array<[string, () => RebalancerInput]> = [
    ['ultimate demo', demoInput],
    ['random edge cases, loaded', () => buildFixture({ ...base, seed: 11, recruiters: 8, reqs: 140, candidates: 3500, events: 9000, activeShare: 0.5 })],
    ['random edge cases, light', () => buildFixture({ ...base, seed: 12, recruiters: 10, reqs: 220, candidates: 2500, events: 12000, activeShare: 0.04 })],
    ['random clean, mid', () => buildFixture({ ...base, edges: false, seed: 13, recruiters: 12, reqs: 300, candidates: 7000, events: 20000, activeShare: 0.3 })],
    ['no events', () => ({ ...buildFixture({ ...base, seed: 14, recruiters: 6, reqs: 80, candidates: 1500, events: 10, activeShare: 0.5 }), events: [] })],
];

function hoursLoadFor(input: RebalancerInput) {
    const rows = legacy.computeRecruiterUtilization(input).rows;
    const toHours = (r: { recruiterId: string; recruiterName: string }, total: number): HoursCapacityRecruiter =>
        ({ recruiterId: r.recruiterId, recruiterName: r.recruiterName, totalHours: total, capacityHours: 40 });
    return {
        overloaded: rows.slice(0, 2).map(r => toHours(r, 55)),
        available: [
            ...rows.slice(2).map(r => toHours(r, 20)),
            // an hours-model recruiter with no throughput row at all
            { recruiterId: 'rec-not-in-table', recruiterName: 'Nobody', totalHours: 5, capacityHours: 40 },
        ],
    };
}

describe('capacity rebalancer: indexed result equals the pre-index result', () => {
    let suggestionsSeen = 0;

    describe.each(SHAPES)('%s', (_name, make) => {
        const input = make();

        it('computeRecruiterUtilization', () => {
            expect(computeRecruiterUtilization(input)).toEqual(legacy.computeRecruiterUtilization(input));
        });

        it('suggestReassignments (throughput statuses)', () => {
            const result = suggestReassignments(input);
            expect(result).toEqual(legacy.suggestReassignments(input));
            suggestionsSeen += result.suggestions.length;
        });

        it('suggestReassignments (hours model decides who is over / has room)', () => {
            const options = { hoursLoad: hoursLoadFor(input), maxSuggestions: 8 };
            const result = suggestReassignments(input, options);
            expect(result).toEqual(legacy.suggestReassignments(input, options));
            suggestionsSeen += result.suggestions.length;
        });

        it('simulateMoveImpact for a sample of moves', () => {
            const util = legacy.computeRecruiterUtilization(input);
            const open = input.requisitions.filter(isOpenReq);
            const ids = util.rows.map(r => r.recruiterId);
            if (ids.length < 2) return;
            for (const req of open.slice(0, 12)) {
                const from = req.recruiter_id;
                const to = ids.find(id => id !== from) as string;
                const move = {
                    reqId: req.req_id, reqTitle: req.req_title ?? '', fromRecruiterId: from,
                    fromRecruiterName: from, toRecruiterId: to, toRecruiterName: to,
                    reqDemand: {}, totalCandidates: 0,
                };
                expect(simulateMoveImpact(move, input)).toEqual(legacy.simulateMoveImpact(move, input));
            }
        });

        it('inferCapacity / computeGlobalDemand with an index match the plain calls', () => {
            const active = input.candidates.filter(c => c.disposition === CandidateDisposition.Active || !c.disposition);
            const open = input.requisitions.filter(isOpenReq);
            const infIndex = buildCapacityInferenceIndex(
                { dateRange: input.dateRange, events: input.events, candidates: active, requisitions: open, users: input.users },
                input.stageMapping
            );
            const demandIndex = buildGlobalDemandIndex(active, open);
            const recruiterIds = [...new Set([...open.map(r => r.recruiter_id), 'nobody', ''])];
            const hmIds = [...new Set([...open.slice(0, 15).map(r => r.hiring_manager_id), 'nobody', ''])];
            for (const recruiterId of recruiterIds.slice(0, 25)) {
                for (const hmId of hmIds.slice(0, 4)) {
                    const common = {
                        reqId: open[0]?.req_id ?? 'x', recruiterId, hmId,
                        dateRange: input.dateRange, events: input.events,
                        candidates: active, requisitions: open, users: input.users,
                    };
                    expect(inferCapacity(common, input.stageMapping, infIndex))
                        .toEqual(legacyInfer.inferCapacity(common, input.stageMapping));
                    const demandInput = {
                        selectedReqId: open[1]?.req_id ?? 'x', recruiterId: recruiterId as string | null,
                        hmId: hmId as string | null, allCandidates: active, allRequisitions: open, users: input.users,
                    };
                    expect(computeGlobalDemand(demandInput, demandIndex))
                        .toEqual(legacyPenalty.computeGlobalDemand(demandInput));
                }
            }
        });
    });

    it('the shapes above are strong enough to produce move suggestions', () => {
        expect(suggestionsSeen).toBeGreaterThan(0);
    });
});

describe('capacity rebalancer perf: large-workspace scale (20 recruiters, 2,000 reqs, 90,000 candidates, 200,000 events)', () => {
    const input = buildFixture(CONTOSO_SHAPE as FixtureShape);

    it('computeRecruiterUtilization stays well under budget (was ~1.1 s)', () => {
        const start = performance.now();
        const result = computeRecruiterUtilization(input);
        const elapsed = performance.now() - start;
        expect(result.rows.length).toBe(20);
        expect(elapsed).toBeLessThan(600);
    });

    it('suggestReassignments with the hours model ranking many moves stays under budget (was ~100 s)', () => {
        const rows = computeRecruiterUtilization(input).rows;
        const hoursLoad = {
            overloaded: rows.slice(0, 3).map(r => ({ recruiterId: r.recruiterId, recruiterName: r.recruiterName, totalHours: 55, capacityHours: 40 })),
            available: rows.slice(-5).map(r => ({ recruiterId: r.recruiterId, recruiterName: r.recruiterName, totalHours: 20, capacityHours: 40 })),
        };
        const start = performance.now();
        const result = suggestReassignments(input, { hoursLoad });
        const elapsed = performance.now() - start;
        expect(result.utilizationResult.rows.length).toBe(20);
        expect(elapsed).toBeLessThan(2000);
    });
});
