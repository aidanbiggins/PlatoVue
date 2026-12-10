// Owner, 2026-10-17: never suggest handing off a req mid-offer. A req with an
// active candidate at Offer or Final is not a move option on Capacity or the
// Rebalancer (one engine).
import { computeRecruiterUtilization, suggestReassignments, RebalancerInput, HoursCapacityRecruiter } from '../capacityRebalancerService';
import { CandidateDisposition, CanonicalStage } from '../../types/entities';
import { buildFixture } from './capacityRebalancerFixtures';

const isActive = (c: { disposition?: string | null }) => c.disposition === CandidateDisposition.Active || !c.disposition;

function demo(): RebalancerInput {
  return buildFixture({ hms: 40, edges: false, seed: 13, recruiters: 12, reqs: 300, candidates: 7000, events: 20000, activeShare: 0.3 });
}

function options(input: RebalancerInput) {
  const rows = computeRecruiterUtilization(input).rows;
  const hours = (r: { recruiterId: string; recruiterName: string }, total: number): HoursCapacityRecruiter =>
    ({ recruiterId: r.recruiterId, recruiterName: r.recruiterName, totalHours: total, capacityHours: 40 });
  return { hoursLoad: { overloaded: rows.slice(0, 2).map(r => hours(r, 55)), available: rows.slice(2).map(r => hours(r, 20)) }, maxSuggestions: 8 };
}

it.each([CanonicalStage.OFFER, CanonicalStage.FINAL])('a suggested req is no longer suggested once a candidate on it reaches %s', stage => {
  const input = demo();
  const opts = options(input);
  const before = suggestReassignments(input, opts);
  expect(before.suggestions.length).toBeGreaterThan(0);
  const reqId = before.suggestions[0].reqId;

  // One active candidate on that req moves to Offer (or Final); nothing else changes.
  const target = input.candidates.find(c => c.req_id === reqId && isActive(c))!;
  const held = { ...input, candidates: input.candidates.map(c => (c === target ? { ...c, current_stage: stage } : c)) };
  const after = suggestReassignments(held, opts);
  expect(after.suggestions.some(s => s.reqId === reqId)).toBe(false);
});
