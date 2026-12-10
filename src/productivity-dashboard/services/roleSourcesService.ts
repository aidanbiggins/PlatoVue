/**
 * roleSourcesService — where one role's pipeline came from, and how far each
 * channel got.
 *
 * Channels are the app's normalized source channels (sourceChannelOf: the
 * master Source filter's and Source Mix's channel), never a new mapping.
 * Stage reach is roleCohortService.reachFor: any event with a destination
 * stage, so ATS pulls that record screens, interviews, offers and hires as
 * their own event types count. "Reached Onsite" means reached it or a later
 * step, as Source Mix counts it.
 *
 * Each channel's reach on this role is set beside the same channel's reach
 * on its comparison cohort (the stage baselines' function × level peers), so
 * "this channel did better or worse here than usual" is readable. Every rate
 * carries its n; no rate is hidden or flagged for being small.
 */

import type { Candidate } from '../types/entities';
import type { EvidenceRef } from '../types/evidence';
import { sourceChannelOf } from './sourceFilter';
import { isEffectiveHire } from './enrichment/selectors';
import type { StageMappingConfig } from '../types/config';
import { FUNNEL_HIRED, ROLE_FUNNEL_STAGES, reachFor, type ReqRows } from './roleCohortService';

export interface RoleSourceStageCell {
  /** Index into ROLE_FUNNEL_STAGES. */
  step: number;
  label: string;
  /** Applications from this channel that reached this step or a later one. */
  count: number;
  /** count / the channel's applications on this role; null with no applications. */
  rate: number | null;
  /** The applications behind `count`, dated by their first recorded entry into the step. */
  refs: EvidenceRef[];
  /** The same channel on the comparison cohort; null when the cohort has no applications from it. */
  cohort: { count: number; applications: number; rate: number } | null;
}

export interface RoleSourceRow {
  source: string;
  applications: number;
  /** Every application from this channel, dated by its applied date. */
  applicationRefs: EvidenceRef[];
  cells: RoleSourceStageCell[];
  /** The furthest step any application from this channel reached; null when none reached the screen. */
  furthest: { step: number; label: string; count: number; rate: number } | null;
  /** Hires from this channel (applications that reached Hired). */
  hires: number;
}

export interface RoleSources {
  applications: number;
  /** Channels, most applications first. */
  rows: RoleSourceRow[];
  /** The channels this role hired from, most hires first. */
  hiredFrom: Array<{ source: string; hires: number }>;
  /**
   * Hires on this role that are not recruited hires (an acquisition or a
   * transfer): no recruiting channel can claim them, as on Source Mix.
   */
  unattributedHires: EvidenceRef[];
  /** Peers with at least one application in the comparison. */
  cohortRolesWithApplications: number;
  cohortApplications: number;
}

interface Tally { applications: number; reached: number[] }

function tallyCohort(peers: ReqRows[], mapping: StageMappingConfig): Map<string, Tally> {
  const out = new Map<string, Tally>();
  for (const peer of peers) {
    const reach = reachFor(peer, mapping);
    for (const candidate of peer.candidates) {
      const source = sourceChannelOf(candidate);
      let tally = out.get(source);
      if (!tally) { tally = { applications: 0, reached: ROLE_FUNNEL_STAGES.map(() => 0) }; out.set(source, tally); }
      tally.applications += 1;
      const furthest = reach.get(candidate.candidate_id)?.furthest ?? -1;
      for (let step = 0; step <= furthest; step++) tally.reached[step] += 1;
    }
  }
  return out;
}

export function buildRoleSources(role: ReqRows, peers: ReqRows[], mapping: StageMappingConfig): RoleSources {
  const reach = reachFor(role, mapping);
  const cohort = tallyCohort(peers, mapping);
  const bySource = new Map<string, Candidate[]>();
  for (const candidate of role.candidates) {
    const source = sourceChannelOf(candidate);
    const list = bySource.get(source);
    if (list) list.push(candidate); else bySource.set(source, [candidate]);
  }

  const rows: RoleSourceRow[] = [...bySource].map(([source, candidates]) => {
    const applications = candidates.length;
    const peerTally = cohort.get(source);
    const cells: RoleSourceStageCell[] = ROLE_FUNNEL_STAGES.map(({ label }, step) => {
      const refs: EvidenceRef[] = [];
      for (const candidate of candidates) {
        const own = reach.get(candidate.candidate_id);
        if (own && own.furthest >= step) refs.push({ candidateId: candidate.candidate_id, at: own.firstAt[step], stage: label });
      }
      return {
        step, label, count: refs.length, rate: applications ? refs.length / applications : null, refs,
        cohort: peerTally && peerTally.applications ? { count: peerTally.reached[step], applications: peerTally.applications, rate: peerTally.reached[step] / peerTally.applications } : null,
      };
    });
    const top = [...cells].reverse().find(cell => cell.count > 0) ?? null;
    return {
      source,
      applications,
      applicationRefs: candidates.map(candidate => ({ candidateId: candidate.candidate_id, at: candidate.applied_at ?? null })),
      cells,
      furthest: top ? { step: top.step, label: top.label, count: top.count, rate: top.count / applications } : null,
      hires: cells[FUNNEL_HIRED].count,
    };
  }).sort((first, second) => second.applications - first.applications || first.source.localeCompare(second.source));

  const hiredIds = new Set(rows.flatMap(row => row.cells[FUNNEL_HIRED].refs.map(ref => ref.candidateId)));
  const unattributedHires = role.candidates
    .filter(candidate => isEffectiveHire(candidate) && !hiredIds.has(candidate.candidate_id))
    .map(candidate => ({ candidateId: candidate.candidate_id, at: candidate.hired_at ?? null }));

  let cohortApplications = 0;
  for (const tally of cohort.values()) cohortApplications += tally.applications;
  return {
    applications: role.candidates.length,
    rows,
    hiredFrom: rows.filter(row => row.hires > 0).map(row => ({ source: row.source, hires: row.hires })).sort((first, second) => second.hires - first.hires),
    unattributedHires,
    cohortRolesWithApplications: peers.filter(peer => peer.candidates.length > 0).length,
    cohortApplications,
  };
}
