// leaderViewService
//
// One page for a leader who has just taken over an org: the posted roles
// under them with a status each, the pipeline and time to fill behind those
// roles, and which recruiters cover each of their teams. Scoped by the
// published org structure (a person and how far down their reporting chain),
// or by the workspace's master filters when no leader is chosen.
//
// Pure: the page and the shared snapshot both render from the pack this
// builds, and the pack carries the candidate and requisition ids behind every
// count so a screen can open them without recomputing. Nothing here invents
// a threshold — role condition comes from the Open Req Status inventory, time
// to fill from the fill clock, days open from the opening date.

import { addWeeks, startOfWeek, subDays, subWeeks } from 'date-fns';
import type { Candidate, Event, Requisition, User } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import type { MetricFilters } from '../types/metrics';
import type { OrgScopeDepth, OrgStructurePayload } from '../types/orgStructure';
import { buildOpenReqInventory, openReqManagerIds, type OpenReqRow } from './openReqStatusService';
import { OPEN_REQ_PIPELINE_GROUPS, openReqNextAction, openReqPipelineCounts } from './openReqScan';
import { matchesOpenReqDimensions } from './openReqPresentation';
import { orgMatchIds, orgScopeNodeIds } from './orgStructureParser';
import { reqMatchesFilters } from './filterUtils';
import { isReviewQueue } from './requisitionPurpose';
import { addStageAgeSignals, reportedRequisitionAge } from './openReqDiagnostics';
import { buildOpenReqPipelineEvidence, type PipelineStage } from './openReqPipelineEvidence';
import { buildSharedPipelineView, type SharedPipelineView } from './sharedPipelineView';
import { buildOperationalStageBaselines } from './openReqStageBaselines';
import { openReqThresholds } from './openReqThresholds';
import { calculateOutcomeMetrics } from './metricsEngine';
import { timeToFillDays } from './fillClock';
import { isEffectiveHire, makeActionableRecruiterFilter } from './enrichment/selectors';
import { reqDisplayId } from './reqDisplay';
import { headcountKindOf, headcountRecordedOf, type HeadcountKind } from './headcountKind';
import { ABANDONED_STAGE_DAYS } from './reqHealthService';
import { DEFAULT_HYGIENE_SETTINGS } from '../types/dataHygieneTypes';
import { resolveOrgNodeId } from './orgNodeIdentity';
import { calendarDays } from '../../shared/calendarDays';
import { compareOutstanding, isInOfferStageNotSent, isOutstandingOffer } from './outstandingOffersService';
import { offerOutcomeOf } from './offerAnalysisService';
import { startDayOf, startsAfterToday } from './startDay';

/** Hires and offers are counted over this trailing window. */
export const LEADER_HIRES_WINDOW_DAYS = 90;
/** Time to fill is measured over roles filled in this trailing window. */
export const LEADER_TTF_WINDOW_DAYS = 365;
/**
 * A pending start: a hire whose accepted offer starts after today (the as-of
 * day), by calendar day. The Starts panel's rule (startsService), so Leader
 * View and Command Center count the same people.
 */
export function isPendingStart(candidate: Candidate, asOf: Date): boolean {
  return isEffectiveHire(candidate) && startsAfterToday(candidate.planned_start_at, asOf);
}

/** Weekly momentum (hires, offers out) covers this many Monday–Sunday weeks. */
export const LEADER_MOMENTUM_WEEKS = 26;
/** LinkedIn / Indeed marks light when applicants arrived from that board within this many days. */
export const POSTING_TRAFFIC_DAYS = 30;

/** A role whose furthest application sits at the Offer stage with no offer sent (the Offers page's words). */
export const LEADER_AT_OFFER_NOT_SENT = 'At Offer, nothing sent';
/** At the Offer stage with only a declined offer: the candidate said no and the application is still open. */
export const LEADER_OFFER_DECLINED = 'Offer declined';
/** At the Offer stage with the offer settled some other way (accepted, not yet a hire). */
export const LEADER_AT_OFFER = 'At Offer';

export const PIPELINE_GROUP_LABELS = [...OPEN_REQ_PIPELINE_GROUPS.map(group => group.label), 'Other'] as const;

/**
 * The four stage buckets as the Leader view names them, with the stages each
 * covers for a hover. The pack keeps its stored labels (Review, Screen,
 * Interview, Offer); this is display only.
 */
export const LEADER_STAGE_BUCKET: Record<string, { name: string; covers: string }> = {
  Review: { name: 'Review', covers: 'Lead and Applied' },
  Screen: { name: 'Recruiter screen', covers: 'Recruiter screen' },
  Interview: { name: 'Interviews (HM screen–final)', covers: 'HM screen, Onsite and Final' },
  Offer: { name: 'Offer', covers: 'Offer' },
  Other: { name: 'Unmapped stage', covers: 'Stages not mapped to a canonical stage' },
};
export const leaderStageName = (label: string): string => LEADER_STAGE_BUCKET[label]?.name ?? label;
export const leaderStageCovers = (label: string): string | null => LEADER_STAGE_BUCKET[label]?.covers ?? null;

/**
 * How long an active application has sat in its current stage, in the bands
 * the app already uses for stuck candidates (Data Health): under the stagnant
 * mark, stagnant, abandoned, and no recorded stage date (never counted as
 * fresh). Order matters: the bars draw them left to right.
 */
export const PIPELINE_WAIT_BANDS = [
  { key: 'moving', label: `Under ${DEFAULT_HYGIENE_SETTINGS.ghostThresholdDays} days`, phrase: `in the stage under ${DEFAULT_HYGIENE_SETTINGS.ghostThresholdDays} days` },
  { key: 'waiting', label: `${DEFAULT_HYGIENE_SETTINGS.ghostThresholdDays}–${ABANDONED_STAGE_DAYS} days`, phrase: `waiting ${DEFAULT_HYGIENE_SETTINGS.ghostThresholdDays}–${ABANDONED_STAGE_DAYS} days` },
  { key: 'stuck', label: `${ABANDONED_STAGE_DAYS}+ days`, phrase: `waiting ${ABANDONED_STAGE_DAYS}+ days` },
  { key: 'unknown', label: 'Stage date unverified', phrase: 'with no verified stage date' },
] as const;

function waitBand(days: number | null | undefined): number {
  if (days == null) return 3;
  if (days >= ABANDONED_STAGE_DAYS) return 2;
  return days >= DEFAULT_HYGIENE_SETTINGS.ghostThresholdDays ? 1 : 0;
}

export type LeaderRoleStatus = OpenReqRow['condition'];

/** Where a role is posted. The careers page is a fact from the ATS; the boards are inferred from applicant traffic. */
export interface LeaderPosting {
  /** Live external post on the company careers page. Null when the ATS sync has not assessed this requisition. */
  careers: boolean | null;
  careersSince: Date | null;
  /** Applicants from LinkedIn in the last POSTING_TRAFFIC_DAYS days. */
  linkedin: number;
  /** Applicants from Indeed in the last POSTING_TRAFFIC_DAYS days. */
  indeed: number;
}

export interface LeaderScope {
  /** The leader the view is scoped to, or null for the whole workspace (master filters still apply). */
  leaderName: string | null;
  leaderTitle: string | null;
  depth: OrgScopeDepth;
  /** People under the leader in the published structure (the leader included). */
  people: number;
  /** Of those, how many are matched to a hiring-manager account in the ATS. */
  matchedManagers: number;
  /** Structure as-of date, when a structure is published. */
  structureAsOf: string | null;
  label: string;
}

export interface LeaderRoleRow {
  reqId: string;
  reqNumber: string;
  title: string;
  team: string;
  feederMatchKey?: string;
  hiringManagerId: string | null;
  hiringManagerName: string;
  recruiterId: string | null;
  recruiterName: string;
  status: LeaderRoleStatus;
  /**
   * New position, backfill or unbudgeted, from the source's headcount field
   * (headcountKindOf). Absent on a snapshot shared before it was recorded.
   */
  headcount?: HeadcountKind;
  /** What the source wrote for it, as written; null when it wrote nothing. */
  headcountRecorded?: string | null;
  /** What the status rests on, in the inventory's words. */
  statusDetail: string;
  /**
   * Where the role stands in one phrase: the furthest stage an active
   * application has reached ("Offer out", "Interviewing", "Screening",
   * "Reviewing applicants"); with nobody active, an accepted offer awaiting
   * its start, a recent fill with openings left, or "No candidates".
   */
  furthest: string;
  /** Hires on this requisition in the hires window. A filled opening is not "no activity". */
  recentHires: number;
  lastHiredAt: Date | null;
  /** Hires on this requisition whose start date is still ahead (isPendingStart). */
  acceptedAwaitingStart: number;
  posted: LeaderPosting;
  /**
   * A feeder req: one of several open reqs with the same title in the same
   * department that is not posted and has no applicants of its own; the team
   * fills it by moving a finalist across from the posted parent. Points at
   * that parent.
   */
  feederOf: { reqId: string; reqNumber: string } | null;
  /** On a parent: the feeder reqs behind it. */
  feederReqIds: string[];
  daysOpen: number | null;
  /** Openings still to fill; null when the source does not settle it. */
  remaining: number | null;
  /** Active applications by group: Review, Screen, Interview, Offer, Other. */
  pipeline: number[];
  /** Per group, the applications in each PIPELINE_WAIT_BANDS band; absent when time in stage could not be measured. */
  pipelineWait?: number[][];
  active: number;
  lastActivity: { at: Date; label: string } | null;
  nextAction: string;
  /** Active applications on the role. Evidence. */
  candidateIds: string[];
  /**
   * The role's active applications at the offer step, for its offer lines:
   * offers out first (soonest to lapse first, as the Offers out table orders
   * them), then those at the Offer stage with nothing sent, longest there
   * first. They name applications, so a shared pack drops them
   * (stripLeaderViewIds); absent there and on a pack made before this.
   */
  offers?: LeaderRoleOffer[];
}

/** One application at the offer step on a role: an offer out (sent, no answer yet), or at the Offer stage with nothing sent. */
export interface LeaderRoleOffer {
  candidateId: string;
  kind: 'out' | 'notSent';
  extendedAt: Date | null;
  expiresAt: Date | null;
  /** When the application entered its current stage. */
  enteredAt: Date | null;
}

export interface LeaderTeamRow {
  team: string;
  openRoles: number;
  /** Sum of known remaining openings; null when no role in the team has a settled count. */
  remaining: number | null;
  needsAttention: number;
  active: number;
  /** Active applications at Interview or Offer. */
  late: number;
  hires: number;
  /** Of the open roles, how many are feeder reqs. */
  feeders: number;
  /** Active applications by group: Review, Screen, Interview, Offer, Other. */
  pipeline: number[];
  recruiters: Array<{ id: string; name: string; openRoles: number }>;
  hiringManagers: number;
  reqIds: string[];
  candidateIds: string[];
  hireIds: string[];
}

/** One person in the leader's reporting chain, with their whole branch rolled up. */
export interface LeaderOrgNode {
  id: string;
  parentId: string | null;
  name: string;
  title: string | null;
  /** Direct reports in the structure. */
  children: number;
  openRoles: number;
  feeders: number;
  needsAttention: number;
  remaining: number | null;
  active: number;
  hires: number;
  reqIds: string[];
  hireIds: string[];
}

/** A role filled in the time-to-fill window. Role-level only: no candidate. */
export interface LeaderFillRow {
  reqId: string;
  reqNumber: string;
  title: string;
  team: string;
  hiringManagerName: string;
  recruiterName: string;
  hiredAt: Date;
  /** Days from the opening the hire filled to the hire; null when the clock cannot start. */
  timeToFillDays: number | null;
}

/** A hire whose start date is still ahead. Role-level only: no candidate. */
export interface LeaderStartRow {
  reqId: string;
  reqNumber: string;
  title: string;
  team: string;
  hiringManagerName: string;
  recruiterName: string;
  /** The start day, local noon (a calendar date). */
  startsOn: Date;
}

/** An offer out with no answer yet. Role-level only: no candidate. */
export interface LeaderOfferRow {
  reqId: string;
  reqNumber: string;
  title: string;
  team: string;
  recruiterName: string;
  extendedAt: Date;
  daysWaiting: number;
}

/** One Monday–Sunday week of hiring momentum over the scoped roles. */
export interface LeaderWeek {
  weekStart: Date;
  /**
   * False for a week before the loaded data starts: its zeros mean "not
   * loaded", not "no hires". Absent on a pack made before this was recorded
   * (read as covered).
   */
  covered?: boolean;
  hires: number;
  offersOut: number;
  hireIds: string[];
  offerIds: string[];
}

export interface LeaderRecruiterRow {
  id: string;
  name: string;
  openRoles: number;
  /** Sum of known remaining openings on their roles; null when none is settled. Absent on an older pack. */
  remaining?: number | null;
  /** Their roles that need attention. Absent on an older pack. */
  needsAttention?: number;
  /** Active applications on their roles. Absent on an older pack. */
  active?: number;
  teams: string[];
  reqIds: string[];
}

export interface LeaderPipelineStage {
  label: string;
  count: number;
  candidateIds: string[];
  /** Applications in each PIPELINE_WAIT_BANDS band; absent when time in stage could not be measured (and on links made before it). */
  wait?: number[];
  /** The applications behind each band. Evidence; empty on a shared link. */
  waitIds?: string[][];
  /** Beside waitIds: when each entered its current stage (null when unverified). Evidence; empty on a shared link. */
  waitEnteredAt?: Array<Array<Date | null>>;
}

export interface LeaderViewPack {
  generatedAt: Date;
  asOf: Date;
  scope: LeaderScope;
  summary: {
    openRoles: number;
    /** Sum of known remaining openings; null when unknown everywhere. */
    remaining: number | null;
    /** Open roles whose remaining count is known. */
    remainingKnown: number;
    needsAttention: number;
    /** On-hold roles in scope: listed in the table as Paused, not in openRoles or any count beside it. */
    paused: number;
    /** Feeder reqs among the open roles; the posted parents they sit behind. */
    feeders: number;
    feederParents: number;
    /** Open roles live on the careers page; null when posting status is not synced for any role. */
    postedCareers: number | null;
    active: number;
    hires: number;
    offersPending: number;
    /**
     * Hires whose start date is still ahead, on any role in scope (a role
     * often closes once its last opening is filled). Null when no application
     * in scope records a start date; absent on a pack made before it existed.
     */
    pendingStarts?: number | null;
    timeToFillMedian: number | null;
    timeToFillSample: number;
    daysOpenMedian: number | null;
    daysOpenMeasured: number;
  };
  windows: { hiresDays: number; ttfDays: number; hiresStart: Date; ttfStart: Date };
  roles: LeaderRoleRow[];
  teams: LeaderTeamRow[];
  recruiters: LeaderRecruiterRow[];
  pipeline: LeaderPipelineStage[];
  /** The leader's reporting chain with open roles rolled up per branch; empty when no leader is chosen. */
  orgTree: { rootId: string | null; nodes: LeaderOrgNode[] };
  /** Hires and offers out per week, oldest first. */
  momentum: LeaderWeek[];
  /**
   * The Open Req Status inventory rows behind `roles`, in the same order.
   * For the Open Req Status view on a shared link; stripped from a stored
   * snapshot (the rows hold candidates) and replaced by a scrubbed copy.
   */
  openReqRows: OpenReqRow[];
  /**
   * The coloured stage boxes and pass-through rates for those rows, as
   * numbers: the same picture the Open Req Status table draws, safe to carry
   * on a login-free link. Keyed by requisition id.
   */
  pipelineView: SharedPipelineView;
  /** Stage columns the workspace shows, in order, for a shared table's header. */
  pipelineStages: Array<{ key: PipelineStage; label: string }>;
  /** Roles filled in the time-to-fill window, newest first. Role-level, so it travels with a snapshot. */
  fills: LeaderFillRow[];
  /** Offers out awaiting an answer, oldest first. Role-level. */
  offersOut: LeaderOfferRow[];
  /** Pending starts, soonest first. Role-level. Absent on a pack made before it existed. */
  pendingStarts?: LeaderStartRow[];
  /** Ids behind the summary tiles. */
  ids: {
    openReqIds: string[];
    attentionReqIds: string[];
    pausedReqIds: string[];
    activeCandidateIds: string[];
    hireIds: string[];
    offerPendingIds: string[];
    ttfHireIds: string[];
    /** Behind summary.pendingStarts, soonest first. */
    pendingStartIds?: string[];
    /** Every requisition in scope, any status (a stored snapshot may predate it). */
    scopedReqIds?: string[];
  };
  /** Roles left out because the structure could not verify who owns them. */
  unverifiedRoles: number;
}

export interface LeaderViewInputs {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
  filters: MetricFilters;
  structure: OrgStructurePayload | null;
  rootId: string | null;
  /**
   * Several leaders at once: the union of their branches (a pipeline review
   * group such as three engineering managers). Wins over `rootId` when given.
   */
  rootIds?: string[];
  /** Overrides the scope label, e.g. the name of a pipeline review group. */
  scopeLabel?: string;
  depth: OrgScopeDepth;
  asOf: Date;
  /** Applied to every person name on the way out (privacy mode). */
  maskName?: (name: string) => string;
}

/** The department label for a requisition the ATS gave no department. */
export const NO_TEAM = 'No department recorded';

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((first, second) => first - second);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function depthLabel(depth: OrgScopeDepth): string {
  return depth === 'all' ? 'full reporting chain' : depth === 'direct' ? 'own + direct reports' : 'own roles';
}

const PROSPECTING = /prospect|recruiter|sourc/i;
function boardOf(candidate: Candidate): 'linkedin' | 'indeed' | null {
  // Rows served to a login-free share carry the flag and no source label.
  if (candidate.source_board !== undefined) return candidate.source_board;
  const source = `${candidate.raw_source ?? ''} ${candidate.source ?? ''}`;
  if (PROSPECTING.test(source) || /prospect/i.test(candidate.source_type ?? '')) return null;
  if (/linkedin/i.test(source)) return 'linkedin';
  if (/indeed/i.test(source)) return 'indeed';
  return null;
}

/** The applicants each job board sent, per requisition. */
export interface PostingBoardApplicants { linkedin: Candidate[]; indeed: Candidate[] }

/**
 * The applicants LinkedIn and Indeed sent each requisition in the
 * POSTING_TRAFFIC_DAYS days to `asOf`: the rule behind Leader View's board
 * marks, inferred from each application's recorded source. Requisitions with
 * none are left out.
 */
export function postingBoardApplicants(candidates: readonly Candidate[], asOf: Date): Map<string, PostingBoardApplicants> {
  const trafficStart = subDays(asOf, POSTING_TRAFFIC_DAYS);
  const traffic = new Map<string, PostingBoardApplicants>();
  for (const candidate of candidates) {
    if (!candidate.applied_at || candidate.applied_at < trafficStart || candidate.applied_at > asOf) continue;
    const board = boardOf(candidate);
    if (!board) continue;
    const entry = traffic.get(candidate.req_id) ?? { linkedin: [], indeed: [] };
    entry[board].push(candidate);
    traffic.set(candidate.req_id, entry);
  }
  return traffic;
}

function clusterKey(title: string, team: string): string {
  return `${title.toLowerCase().replace(/\s+/g, ' ').trim()}|${team.toLowerCase()}`;
}

/**
 * Feeder reqs: several open reqs with one title in one department, of which
 * one is posted and worked while the rest wait, unposted and without
 * applicants of their own, for a finalist to be moved across. The parent is
 * the posted req with the most active applications. A sibling is a possible feeder when it is confirmed not posted on
 * the careers page and has nobody at Review or Screen: whatever sits on it
 * may have arrived at Interview or Offer. On-hold reqs
 * are neither parents nor feeders.
 */
export function clusterFeederReqs(roles: LeaderRoleRow[]): void {
  const groups = new Map<string, LeaderRoleRow[]>();
  for (const role of roles) {
    role.feederOf = null;
    role.feederReqIds = [];
    if (role.status === 'Paused') continue;
    if (!role.feederMatchKey) continue;
    const key = clusterKey(role.title, role.team) + role.feederMatchKey;
    const group = groups.get(key);
    if (group) group.push(role); else groups.set(key, [role]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const ranked = [...group].sort((first, second) =>
      Number(second.posted.careers === true) - Number(first.posted.careers === true)
      || second.active - first.active
      || (second.daysOpen ?? -1) - (first.daysOpen ?? -1));
    const parent = ranked[0];
    if (parent.posted.careers !== true) continue;
    for (const role of ranked.slice(1)) {
      if (role.posted.careers !== false) continue;
      if ((role.pipeline[0] ?? 0) + (role.pipeline[1] ?? 0) > 0) continue;
      role.feederOf = { reqId: parent.reqId, reqNumber: parent.reqNumber };
      parent.feederReqIds.push(role.reqId);
    }
  }
}

function stageGroupIndex(canonical: string): number {
  const index = OPEN_REQ_PIPELINE_GROUPS.findIndex(group => (group.stages as readonly string[]).includes(canonical));
  return index < 0 ? 4 : index;
}

export function buildLeaderView(inputs: LeaderViewInputs): LeaderViewPack {
  const { requisitions, candidates, events, users, config, filters, structure, rootId, depth, asOf } = inputs;
  const mask = inputs.maskName ?? ((name: string) => name);
  const userName = new Map(users.map(user => [user.user_id, user.name]));
  const nameOf = (id: string | null | undefined, fallback: string): string => (id ? mask(userName.get(id) ?? id) : fallback);

  // ---- Scope: the leader's managers, from the published structure ----
  const nodes = structure?.nodes ?? [];
  const rootList = (inputs.rootIds?.length ? inputs.rootIds : rootId ? [rootId] : [])
    // A saved id from an earlier chart is matched by name (orgNodeIdentity.ts).
    .map(id => { const current = resolveOrgNodeId(nodes, id); return current ? nodes.find(node => node.id === current) : undefined; })
    .filter((node): node is NonNullable<typeof node> => !!node);
  // One leader keeps the full page (org tiles and all); several are a union
  // of branches with no single top of the tree.
  const root = rootList.length === 1 ? rootList[0] : null;
  let scopeIds: Set<string> | null = null;
  for (const leader of rootList) {
    const branch = orgScopeNodeIds(nodes, leader.id, depth);
    scopeIds = scopeIds ? new Set([...scopeIds, ...branch]) : branch;
  }
  const scopedManagers = new Set<string>();
  if (scopeIds) {
    for (const [nodeId, ids] of Object.entries(structure?.matches ?? {})) {
      if (scopeIds.has(nodeId)) for (const id of orgMatchIds(ids)) scopedManagers.add(id);
    }
  }
  const leaderScoped = rootList.length > 0;
  const scope: LeaderScope = {
    leaderName: root ? mask(root.name) : null,
    leaderTitle: root?.title ?? null,
    depth,
    people: scopeIds?.size ?? 0,
    matchedManagers: scopedManagers.size,
    structureAsOf: structure?.asOf ?? null,
    label: inputs.scopeLabel
      ?? (rootList.length
        ? `${rootList.map(leader => mask(leader.name)).join(', ')} · ${depthLabel(depth)}`
        : filters.hiringManagerIds?.length ? 'Selected hiring managers' : 'Whole workspace'),
  };

  // Every requisition in scope (any status): fills and pending offers live on
  // closed roles too. Master filters apply; the hiring-manager filter is
  // replaced by the structure scope when a leader is chosen.
  const dimensionFilters: MetricFilters = leaderScoped ? { ...filters, hiringManagerIds: undefined } : filters;
  const inScope = (req: Requisition): boolean => {
    if (isReviewQueue(req.req_id, config)) return false;
    if (!reqMatchesFilters(req, dimensionFilters)) return false;
    if (!leaderScoped) return true;
    return openReqManagerIds(req).ids.some(managerId => scopedManagers.has(managerId));
  };
  const scopedReqs = requisitions.filter(inScope);
  const scopedReqIds = new Set(scopedReqs.map(req => req.req_id));
  const scopedCandidates = candidates.filter(candidate => scopedReqIds.has(candidate.req_id));

  // ---- Open roles: the Open Req Status inventory, scoped ----
  // Same enrichment as the Open Req Status page: a stage whose current wait
  // is long against the workspace's own history flags the role.
  const hiringReqs = requisitions.filter(req => !isReviewQueue(req.req_id, config));
  const inventory = addStageAgeSignals(
    buildOpenReqInventory(requisitions, candidates, events, config, asOf),
    () => buildOperationalStageBaselines(hiringReqs, events, asOf),
    openReqThresholds(config.openReqThresholds).stageAgeRatio,
    { events, cutoff: asOf },
  );
  let unverifiedRoles = 0;
  const rows = inventory.filter(row => {
    if (isReviewQueue(row.req.req_id, config)) return false;
    if (!matchesOpenReqDimensions(row, dimensionFilters)) return false;
    if (!leaderScoped) return true;
    if (!row.ownershipVerified) {
      // Fall back to the requisition's recorded manager when the structure
      // cannot verify the hiring team; a role with no recorded manager at all
      // is left out and counted.
      if (row.req.hiring_manager_id && scopedManagers.has(row.req.hiring_manager_id)) return true;
      unverifiedRoles += 1;
      return false;
    }
    return row.managerIds.some(id => scopedManagers.has(id));
  });

  // Applicant traffic from the boards, per requisition, in the trailing window.
  const traffic = postingBoardApplicants(candidates, asOf);

  // What happened on each requisition beyond its active pipeline: fills in
  // the hires window, and accepted offers still waiting to start.
  const hiresStart = subDays(asOf, LEADER_HIRES_WINDOW_DAYS);
  const fillsByReq = new Map<string, { count: number; latest: Date | null; awaiting: number }>();
  for (const candidate of candidates) {
    const entry = fillsByReq.get(candidate.req_id) ?? { count: 0, latest: null, awaiting: 0 };
    if (isEffectiveHire(candidate) && candidate.hired_at && candidate.hired_at >= hiresStart && candidate.hired_at <= asOf) {
      entry.count += 1;
      if (!entry.latest || candidate.hired_at > entry.latest) entry.latest = candidate.hired_at;
    }
    // Accepted and not started: the hire's start date is still ahead. (The
    // hire date is when the offer was marked hired, so it is never ahead.)
    if (isPendingStart(candidate, asOf)) entry.awaiting += 1;
    if (entry.count || entry.awaiting) fillsByReq.set(candidate.req_id, entry);
  }
  // A hire date is a calendar day from the ATS; name it in UTC so it does not slip a day west of Greenwich.
  const fmtDay = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

  const actionable = makeActionableRecruiterFilter(users);
  const roles: LeaderRoleRow[] = rows.map(row => {
    const next = openReqNextAction(row);
    const recruiterId = row.req.recruiter_id && actionable(row.req.recruiter_id) ? row.req.recruiter_id : null;
    const pipeline = openReqPipelineCounts(row);
    const fills = fillsByReq.get(row.req.req_id) ?? { count: 0, latest: null, awaiting: 0 };
    const active = row.applications.length;
    const remainingText = row.remaining == null ? 'openings to fill not settled' : `${row.remaining} ${row.remaining === 1 ? 'opening' : 'openings'} still to fill`;
    // The offer step as the role page and the Offers page split it: an offer
    // counts as out once it has a sent date; someone at the Offer stage with
    // nothing sent is not an offer out.
    const offersOut = row.applications.filter(isOutstandingOffer).sort(compareOutstanding);
    const notSent = row.applications.filter(candidate => isInOfferStageNotSent(candidate, config.stageMapping)).sort((a, b) => {
      const x = a.current_stage_entered_at;
      const y = b.current_stage_entered_at;
      return (x && y ? x.getTime() - y.getTime() : x ? -1 : y ? 1 : 0) || a.candidate_id.localeCompare(b.candidate_id);
    });
    const offers: LeaderRoleOffer[] = [
      ...offersOut.map(candidate => ({ candidateId: candidate.candidate_id, kind: 'out' as const, extendedAt: candidate.offer_extended_at ?? null, expiresAt: candidate.offer_expires_at ?? null, enteredAt: candidate.current_stage_entered_at ?? null })),
      ...notSent.map(candidate => ({ candidateId: candidate.candidate_id, kind: 'notSent' as const, extendedAt: null, expiresAt: null, enteredAt: candidate.current_stage_entered_at ?? null })),
    ];
    // The offer step leads, whatever stage bucket the application sits in:
    // an offer out, else someone at Offer with nothing sent, else an Offer
    // stage holding only a declined offer (or one otherwise settled).
    const atOfferSettled = offersOut.length === 0 && notSent.length === 0 && pipeline[3] > 0;
    let furthest = offersOut.length > 0 ? 'Offer out'
      : notSent.length > 0 ? LEADER_AT_OFFER_NOT_SENT
      : atOfferSettled ? (row.applications.some(candidate => offerOutcomeOf(candidate).outcome === 'declined') ? LEADER_OFFER_DECLINED : LEADER_AT_OFFER)
      : pipeline[2] > 0 ? 'Interviewing' : pipeline[1] > 0 ? 'Screening' : pipeline[0] > 0 ? 'Reviewing applicants' : pipeline[4] > 0 ? 'In an unmapped stage' : 'No candidates';
    let statusDetail = next.evidence;
    if (active === 0 && fills.awaiting > 0) {
      furthest = fills.awaiting === 1 ? 'Offer accepted, awaiting start' : `${fills.awaiting} offers accepted, awaiting start`;
      statusDetail = `${remainingText} · nobody else in play`;
    } else if (active === 0 && fills.count > 0) {
      furthest = `Filled ${fills.count === 1 ? 'one' : fills.count}${fills.latest ? ` on ${fmtDay(fills.latest)}` : ''}`;
      statusDetail = `${remainingText} · no candidates for it yet`;
    }
    return {
      reqId: row.req.req_id,
      reqNumber: reqDisplayId(row.req),
      title: row.req.req_title,
      team: row.req.business_unit?.trim() || NO_TEAM,
      feederMatchKey: JSON.stringify([row.req.location_region, row.req.location_city, row.req.location_type, row.req.level, row.req.job_family, [...row.managerIds].sort()]),
      hiringManagerId: row.req.hiring_manager_id ?? null,
      hiringManagerName: nameOf(row.req.hiring_manager_id, 'Not recorded'),
      recruiterId,
      recruiterName: recruiterId ? nameOf(recruiterId, 'Unassigned') : 'Unassigned',
      status: row.condition,
      headcount: headcountKindOf(row.req),
      headcountRecorded: headcountRecordedOf(row.req),
      statusDetail,
      furthest,
      recentHires: fills.count,
      lastHiredAt: fills.latest,
      acceptedAwaitingStart: fills.awaiting,
      posted: {
        careers: row.req.posting_checked_at ? !!row.req.posted_external_at : null,
        careersSince: row.req.posted_external_at ?? null,
        linkedin: traffic.get(row.req.req_id)?.linkedin.length ?? 0,
        indeed: traffic.get(row.req.req_id)?.indeed.length ?? 0,
      },
      feederOf: null,
      feederReqIds: [],
      daysOpen: reportedRequisitionAge(row.req, asOf),
      remaining: row.remaining,
      pipeline,
      active: row.applications.length,
      // The when and what only: which application it was stays on the role detail.
      lastActivity: row.lastActivity ? { at: row.lastActivity.at, label: row.lastActivity.label } : null,
      nextAction: next.label,
      candidateIds: row.applications.map(candidate => candidate.candidate_id),
      offers,
    };
  }).sort((first, second) => {
    const priority: Record<LeaderRoleStatus, number> = { 'Needs attention': 0, 'Unable to assess': 1, 'No detected issues': 2, Paused: 3 };
    return priority[first.status] - priority[second.status]
      || (second.daysOpen ?? -1) - (first.daysOpen ?? -1)
      || first.title.localeCompare(second.title);
  });

  clusterFeederReqs(roles);
  // On-hold (paused) roles stay in `roles` so the table lists them as Paused,
  // but they are not open roles: every count below reads `counted`.
  const counted = roles.filter(role => role.status !== 'Paused');
  const countedRows = rows.filter(row => row.condition !== 'Paused');
  const isFeeder = (role: LeaderRoleRow) => role.feederOf !== null;

  // The same evidence the Open Req Status page colours its cells from,
  // reduced to numbers. Built only for the rows in scope (the builder caches
  // per requisition), so a leader's page pays for their roles, not the org's.
  let pipelineView: SharedPipelineView = {};
  let pipelineStages: Array<{ key: PipelineStage; label: string }> = [];
  // Days each active application has sat in its current stage, from the
  // same verified stage entry Open Req Status uses; unknown stays unknown.
  let daysInStage: Map<string, { days: number | null; since: Date | null }> | null = null;
  try {
    const evidenceFor = buildOpenReqPipelineEvidence(requisitions, candidates, events, config, asOf);
    pipelineStages = evidenceFor.visibleStages.map(stage => ({ key: stage.key, label: stage.label }));
    pipelineView = buildSharedPipelineView(rows, evidenceFor, reqId => isReviewQueue(reqId, config));
    daysInStage = new Map();
    for (const row of rows) {
      // One role whose evidence cannot be built leaves only its own applications unmeasured.
      let evidence: ReturnType<typeof evidenceFor>;
      try { evidence = evidenceFor(row); } catch { continue; }
      for (const stage of evidence.stages) {
        for (const journey of stage.current) daysInStage.set(journey.candidate.candidate_id, { days: journey.ageDays, since: journey.stageEnteredAt ?? null });
      }
    }
  } catch {
    // The table falls back to plain counts; a missing picture is not a wrong one.
    pipelineView = {};
    pipelineStages = [];
    daysInStage = null;
  }

  // ---- Pipeline: active applications on the open roles, by stage group ----
  const stageMap = new Map(config.stageMapping.mappings.map(mapping => [mapping.atsStage, mapping.canonicalStage]));
  const stageIds: string[][] = PIPELINE_GROUP_LABELS.map(() => []);
  const waitIds: string[][][] = PIPELINE_GROUP_LABELS.map(() => PIPELINE_WAIT_BANDS.map(() => []));
  const waitSince: Array<Array<Array<Date | null>>> = PIPELINE_GROUP_LABELS.map(() => PIPELINE_WAIT_BANDS.map(() => []));
  const roleWait = new Map<string, number[][]>();
  for (const row of countedRows) {
    const perRole = PIPELINE_GROUP_LABELS.map(() => PIPELINE_WAIT_BANDS.map(() => 0));
    for (const candidate of row.applications) {
      const native = candidate.current_stage || '';
      const canonical = stageMap.get(native) ?? native;
      const group = stageGroupIndex(canonical);
      stageIds[group].push(candidate.candidate_id);
      if (daysInStage) {
        const measured = daysInStage.get(candidate.candidate_id);
        const band = waitBand(measured?.days);
        waitIds[group][band].push(candidate.candidate_id);
        waitSince[group][band].push(band === 3 ? null : measured?.since ?? null);
        perRole[group][band] += 1;
      }
    }
    if (daysInStage) roleWait.set(row.req.req_id, perRole);
  }
  const pipeline: LeaderPipelineStage[] = PIPELINE_GROUP_LABELS.map((label, index) => ({
    label, count: stageIds[index].length, candidateIds: stageIds[index],
    ...(daysInStage ? { wait: waitIds[index].map(ids => ids.length), waitIds: waitIds[index], waitEnteredAt: waitSince[index] } : {}),
  }));
  for (const role of roles) {
    const wait = roleWait.get(role.reqId);
    if (wait) role.pipelineWait = wait;
  }

  // ---- Hires, pending offers and time to fill over the scoped roles ----
  const ttfStart = subDays(asOf, LEADER_TTF_WINDOW_DAYS);
  const hires = scopedCandidates.filter(candidate => isEffectiveHire(candidate) && candidate.hired_at && candidate.hired_at >= hiresStart && candidate.hired_at <= asOf);
  const offersPending = scopedCandidates.filter(candidate =>
    candidate.offer_extended_at && candidate.offer_extended_at <= asOf && !candidate.offer_accepted_at && !candidate.offer_declined_at
    && !candidate.hired_at && !candidate.rejected_at && !candidate.withdrawn_at && candidate.disposition === 'Active');
  const ttfHires = scopedCandidates.filter(candidate => isEffectiveHire(candidate) && candidate.hired_at && candidate.hired_at >= ttfStart && candidate.hired_at <= asOf);
  // Pending starts on every role in scope, soonest first.
  const recordsStartDates = scopedCandidates.some(candidate => startDayOf(candidate.planned_start_at) !== null);
  const pendingStarts = scopedCandidates
    .filter(candidate => isPendingStart(candidate, asOf))
    .map(candidate => ({ candidate, startsOn: startDayOf(candidate.planned_start_at) as Date }))
    .sort((first, second) => first.startsOn.getTime() - second.startsOn.getTime() || first.candidate.candidate_id.localeCompare(second.candidate.candidate_id));
  // The engine's own time-to-fill definition, over the scoped roles and the
  // trailing window; the recruiter filter stays with the master filters.
  const outcome = calculateOutcomeMetrics(scopedCandidates, scopedReqs, {
    ...dimensionFilters,
    dateRange: { startDate: ttfStart, endDate: asOf },
    hiringManagerIds: undefined,
  });

  // ---- Role-level rows for fills and offers out (safe for a login-free link) ----
  const reqByIdAll = new Map(scopedReqs.map(req => [req.req_id, req]));
  const roleRow = (req: Requisition | undefined, reqId: string) => ({
    reqId,
    reqNumber: req ? reqDisplayId(req) : reqId,
    title: req?.req_title ?? 'Unknown role',
    team: req?.business_unit?.trim() || NO_TEAM,
    hiringManagerName: nameOf(req?.hiring_manager_id, 'Not recorded'),
    recruiterName: req?.recruiter_id && actionable(req.recruiter_id) ? nameOf(req.recruiter_id, 'Unassigned') : 'Unassigned',
  });
  const fills: LeaderFillRow[] = ttfHires
    .map(hire => {
      const req = reqByIdAll.get(hire.req_id);
      return { ...roleRow(req, hire.req_id), hiredAt: hire.hired_at as Date, timeToFillDays: req ? timeToFillDays(hire, req) : null };
    })
    .sort((first, second) => second.hiredAt.getTime() - first.hiredAt.getTime());
  const offersOutRows: LeaderOfferRow[] = offersPending
    .map(candidate => {
      const req = reqByIdAll.get(candidate.req_id);
      const { hiringManagerName: _hm, ...row } = roleRow(req, candidate.req_id);
      const extendedAt = candidate.offer_extended_at as Date;
      return { ...row, extendedAt, daysWaiting: Math.max(0, calendarDays(asOf, extendedAt)) };
    })
    .sort((first, second) => first.extendedAt.getTime() - second.extendedAt.getTime());

  const pendingStartRows: LeaderStartRow[] = pendingStarts.map(({ candidate, startsOn }) => ({ ...roleRow(reqByIdAll.get(candidate.req_id), candidate.req_id), startsOn }));

  // ---- Days open over the open roles ----
  const daysOpenValues = counted.map(role => role.daysOpen).filter((value): value is number => value !== null);

  // ---- Teams (departments) and the recruiters covering each ----
  const teamMap = new Map<string, { roles: LeaderRoleRow[]; hires: Candidate[] }>();
  const teamOf = (req: Requisition | undefined) => req?.business_unit?.trim() || NO_TEAM;
  for (const role of counted) {
    const bucket = teamMap.get(role.team) ?? { roles: [], hires: [] };
    bucket.roles.push(role);
    teamMap.set(role.team, bucket);
  }
  const reqById = new Map(scopedReqs.map(req => [req.req_id, req]));
  for (const hire of hires) {
    const team = teamOf(reqById.get(hire.req_id));
    const bucket = teamMap.get(team) ?? { roles: [], hires: [] };
    bucket.hires.push(hire);
    teamMap.set(team, bucket);
  }
  const teams: LeaderTeamRow[] = [...teamMap.entries()].map(([team, bucket]) => {
    const recruiterCounts = new Map<string, { name: string; openRoles: number }>();
    for (const role of bucket.roles) {
      if (!role.recruiterId) continue;
      const entry = recruiterCounts.get(role.recruiterId) ?? { name: role.recruiterName, openRoles: 0 };
      entry.openRoles += 1;
      recruiterCounts.set(role.recruiterId, entry);
    }
    const known = bucket.roles.filter(role => role.remaining !== null);
    return {
      team,
      openRoles: bucket.roles.length,
      remaining: known.length ? known.reduce((sum, role) => sum + (role.remaining ?? 0), 0) : null,
      needsAttention: bucket.roles.filter(role => role.status === 'Needs attention').length,
      active: bucket.roles.reduce((sum, role) => sum + role.active, 0),
      late: bucket.roles.reduce((sum, role) => sum + role.pipeline[2] + role.pipeline[3], 0),
      hires: bucket.hires.length,
      feeders: bucket.roles.filter(isFeeder).length,
      pipeline: bucket.roles.reduce((sum, role) => sum.map((value, index) => value + (role.pipeline[index] ?? 0)), [0, 0, 0, 0, 0]),
      recruiters: [...recruiterCounts.entries()].map(([id, entry]) => ({ id, name: entry.name, openRoles: entry.openRoles })).sort((first, second) => second.openRoles - first.openRoles || first.name.localeCompare(second.name, undefined, { numeric: true })),
      hiringManagers: new Set(bucket.roles.map(role => role.hiringManagerId).filter(Boolean)).size,
      reqIds: bucket.roles.map(role => role.reqId),
      candidateIds: bucket.roles.flatMap(role => role.candidateIds),
      hireIds: bucket.hires.map(hire => hire.candidate_id),
    };
  }).sort((first, second) => second.openRoles - first.openRoles || second.hires - first.hires || first.team.localeCompare(second.team));

  const recruiterMap = new Map<string, LeaderRecruiterRow>();
  for (const role of counted) {
    if (!role.recruiterId) continue;
    const entry = recruiterMap.get(role.recruiterId) ?? { id: role.recruiterId, name: role.recruiterName, openRoles: 0, remaining: null, needsAttention: 0, active: 0, teams: [], reqIds: [] };
    entry.openRoles += 1;
    if (role.remaining !== null) entry.remaining = (entry.remaining ?? 0) + role.remaining;
    if (role.status === 'Needs attention') entry.needsAttention = (entry.needsAttention ?? 0) + 1;
    entry.active = (entry.active ?? 0) + role.active;
    if (!entry.teams.includes(role.team)) entry.teams.push(role.team);
    entry.reqIds.push(role.reqId);
    recruiterMap.set(role.recruiterId, entry);
  }
  const recruiters = [...recruiterMap.values()].sort((first, second) => second.openRoles - first.openRoles || first.name.localeCompare(second.name, undefined, { numeric: true }));

  // ---- The org, as a tree of open roles ----
  // Each role sits on the node its hiring manager is matched to; a role whose
  // manager is in scope but unmatched to a node sits on the leader. Branches
  // roll up bottom-first.
  const orgNodes: LeaderOrgNode[] = [];
  if (root && scopeIds) {
    const nodeOfManager = new Map<string, string>();
    for (const [nodeId, ids] of Object.entries(structure?.matches ?? {})) {
      if (!scopeIds.has(nodeId)) continue;
      for (const id of orgMatchIds(ids)) if (!nodeOfManager.has(id)) nodeOfManager.set(id, nodeId);
    }
    const own = new Map<string, { roles: LeaderRoleRow[]; hires: Candidate[] }>();
    const bucketFor = (managerId: string | null | undefined) => {
      const nodeId = (managerId && nodeOfManager.get(managerId)) || root.id;
      const bucket = own.get(nodeId) ?? { roles: [], hires: [] };
      own.set(nodeId, bucket);
      return bucket;
    };
    const managerFor = (reqId: string) => {
      const req = reqById.get(reqId);
      if (!req) return null;
      const owners = openReqManagerIds(req).ids;
      return owners.find(managerId => managerId === req.hiring_manager_id && nodeOfManager.has(managerId))
        ?? owners.filter(managerId => nodeOfManager.has(managerId)).sort()[0] ?? null;
    };
    for (const role of counted) bucketFor(managerFor(role.reqId)).roles.push(role);
    for (const hire of hires) bucketFor(managerFor(hire.req_id)).hires.push(hire);
    const childrenOf = new Map<string, string[]>();
    for (const node of nodes) {
      if (!scopeIds.has(node.id) || !node.parentId || !scopeIds.has(node.parentId) || node.id === root.id) continue;
      const siblings = childrenOf.get(node.parentId) ?? [];
      siblings.push(node.id);
      childrenOf.set(node.parentId, siblings);
    }
    const nodeById = new Map(nodes.map(node => [node.id, node]));
    const rollup = (id: string, parentId: string | null, guard: number): LeaderOrgNode => {
      const node = nodeById.get(id)!;
      const mine = own.get(id) ?? { roles: [], hires: [] };
      const acc: LeaderOrgNode = {
        id, parentId, name: mask(node.name), title: node.title ?? null, children: (childrenOf.get(id) ?? []).length,
        openRoles: mine.roles.length,
        feeders: mine.roles.filter(isFeeder).length,
        needsAttention: mine.roles.filter(role => role.status === 'Needs attention').length,
        remaining: mine.roles.some(role => role.remaining !== null) ? mine.roles.reduce((sum, role) => sum + (role.remaining ?? 0), 0) : null,
        active: mine.roles.reduce((sum, role) => sum + role.active, 0),
        hires: mine.hires.length,
        reqIds: mine.roles.map(role => role.reqId),
        hireIds: mine.hires.map(hire => hire.candidate_id),
      };
      if (guard > 100) return acc;
      for (const childId of childrenOf.get(id) ?? []) {
        const child = rollup(childId, id, guard + 1);
        orgNodes.push(child);
        acc.openRoles += child.openRoles;
        acc.feeders += child.feeders;
        acc.needsAttention += child.needsAttention;
        acc.remaining = acc.remaining === null && child.remaining === null ? null : (acc.remaining ?? 0) + (child.remaining ?? 0);
        acc.active += child.active;
        acc.hires += child.hires;
        acc.reqIds.push(...child.reqIds);
        acc.hireIds.push(...child.hireIds);
      }
      return acc;
    };
    orgNodes.push(rollup(root.id, null, 0));
    orgNodes.sort((first, second) => second.openRoles - first.openRoles || first.name.localeCompare(second.name, undefined, { numeric: true }));
  }

  // ---- Momentum: hires and offers out per Monday–Sunday week ----
  const firstWeek = startOfWeek(subWeeks(asOf, LEADER_MOMENTUM_WEEKS - 1), { weekStartsOn: 1 });
  const momentum: LeaderWeek[] = Array.from({ length: LEADER_MOMENTUM_WEEKS }, (_, index) => ({ weekStart: addWeeks(firstWeek, index), hires: 0, offersOut: 0, hireIds: [], offerIds: [] }));
  // Weeks before the loaded data starts are zeros that mean "not loaded". The
  // data window's cutoff is where a windowed org's data begins; with no
  // window, the earliest application loaded. Unknown: every week counts.
  const windowDays = config.dataWindowDays;
  const windowCutoff = windowDays && windowDays > 0 ? new Date(asOf.getTime() - windowDays * 86400000) : null;
  let coverageStart: Date | null = windowCutoff;
  if (!coverageStart) {
    for (const candidate of candidates) {
      const applied = candidate.applied_at;
      if (applied && !Number.isNaN(applied.getTime()) && (!coverageStart || applied < coverageStart)) coverageStart = applied;
    }
  }
  if (coverageStart) {
    const start = coverageStart.getTime();
    for (const week of momentum) week.covered = addWeeks(week.weekStart, 1).getTime() > start;
  }
  const weekIndex = (date: Date | null | undefined): number => {
    if (!date || date > asOf) return -1;
    const index = Math.floor(calendarDays(startOfWeek(date, { weekStartsOn: 1 }), firstWeek) / 7);
    return index >= 0 && index < LEADER_MOMENTUM_WEEKS ? index : -1;
  };
  for (const candidate of scopedCandidates) {
    if (isEffectiveHire(candidate)) {
      const index = weekIndex(candidate.hired_at);
      if (index >= 0) { momentum[index].hires += 1; momentum[index].hireIds.push(candidate.candidate_id); }
    }
    const offerIndex = weekIndex(candidate.offer_extended_at);
    if (offerIndex >= 0) { momentum[offerIndex].offersOut += 1; momentum[offerIndex].offerIds.push(candidate.candidate_id); }
  }

  const attention = counted.filter(role => role.status === 'Needs attention');
  const paused = roles.filter(role => role.status === 'Paused');
  const feederRoles = counted.filter(isFeeder);
  const postingKnown = counted.some(role => role.posted.careers !== null);
  const known = counted.filter(role => role.remaining !== null);
  // Each role's inventory row by id (the first, as a search would find).
  const rowById = new Map<string, OpenReqRow>();
  for (const row of rows) if (!rowById.has(row.req.req_id)) rowById.set(row.req.req_id, row);

  return {
    generatedAt: new Date(),
    asOf,
    scope,
    summary: {
      // Roles the ATS marks Open. On-hold roles are in `paused`, not here.
      openRoles: counted.length,
      remaining: known.length ? known.reduce((sum, role) => sum + (role.remaining ?? 0), 0) : null,
      remainingKnown: known.length,
      needsAttention: attention.length,
      paused: paused.length,
      feeders: feederRoles.length,
      feederParents: counted.filter(role => role.feederReqIds.length > 0).length,
      postedCareers: postingKnown ? counted.filter(role => role.posted.careers === true).length : null,
      active: counted.reduce((sum, role) => sum + role.active, 0),
      hires: hires.length,
      offersPending: offersPending.length,
      pendingStarts: recordsStartDates ? pendingStarts.length : null,
      timeToFillMedian: outcome.timeToFillMedian,
      timeToFillSample: outcome.timeToFillSample,
      daysOpenMedian: median(daysOpenValues),
      daysOpenMeasured: daysOpenValues.length,
    },
    windows: { hiresDays: LEADER_HIRES_WINDOW_DAYS, ttfDays: LEADER_TTF_WINDOW_DAYS, hiresStart, ttfStart },
    roles,
    openReqRows: roles.map(role => rowById.get(role.reqId)!).filter(Boolean),
    pipelineView,
    pipelineStages,
    teams,
    recruiters,
    pipeline,
    orgTree: { rootId: root?.id ?? null, nodes: orgNodes },
    momentum,
    fills,
    offersOut: offersOutRows,
    pendingStarts: pendingStartRows,
    ids: {
      openReqIds: counted.map(role => role.reqId),
      attentionReqIds: attention.map(role => role.reqId),
      pausedReqIds: paused.map(role => role.reqId),
      activeCandidateIds: counted.flatMap(role => role.candidateIds),
      hireIds: hires.map(hire => hire.candidate_id),
      offerPendingIds: offersPending.map(candidate => candidate.candidate_id),
      ttfHireIds: ttfHires.map(hire => hire.candidate_id),
      pendingStartIds: pendingStarts.map(({ candidate }) => candidate.candidate_id),
      scopedReqIds: scopedReqs.map(req => req.req_id),
    },
    unverifiedRoles,
  };
}

/**
 * The pack without any candidate handle: what a login-free link may carry.
 * Requisition ids stay — the page already prints the same roles by number
 * and title, and the snapshot's own drill-downs list roles, never people.
 */
export function stripLeaderViewIds(pack: LeaderViewPack): LeaderViewPack {
  return {
    ...pack,
    ids: { ...pack.ids, activeCandidateIds: [], hireIds: [], offerPendingIds: [], ttfHireIds: [], pendingStartIds: [] },
    // The offer lines name applications: the app's own page shows them, a shared pack never carries them.
    roles: pack.roles.map(({ offers: _offers, ...role }) => ({ ...role, candidateIds: [] })),
    // The rows hold candidates; the picture built from them is only numbers and stays.
    openReqRows: [],
    teams: pack.teams.map(team => ({ ...team, candidateIds: [], hireIds: [] })),
    pipeline: pack.pipeline.map(stage => ({ ...stage, candidateIds: [], ...(stage.waitIds ? { waitIds: stage.waitIds.map(() => []), waitEnteredAt: stage.waitIds.map(() => []) } : {}) })),
    orgTree: { ...pack.orgTree, nodes: pack.orgTree.nodes.map(node => ({ ...node, hireIds: [] })) },
    momentum: pack.momentum.map(week => ({ ...week, hireIds: [], offerIds: [] })),
  };
}

/** What a screen does when a number is clicked. The app opens evidence; the shared snapshot opens its own role-level drawer. */
export interface LeaderViewOpeners {
  openRoles: () => void;
  attention: () => void;
  active: () => void;
  hires: () => void;
  offers: () => void;
  /** Hires whose start date is still ahead. */
  starts: () => void;
  timeToFill: () => void;
  daysOpen: () => void;
  stage: (label: string) => void;
  /** One band of one stage: the applications waiting that long there. */
  stageWait: (label: string, band: number) => void;
  team: (row: LeaderTeamRow) => void;
  role: (row: LeaderRoleRow) => void;
  /** One of a role's offer lines (LeaderRoleRow.offers); the signed-in page only. */
  offer?: (row: LeaderRoleRow, offer: LeaderRoleOffer) => void;
  recruiter: (row: LeaderRecruiterRow) => void;
  /** The roles under one person in the org tiles. */
  orgNode: (node: LeaderOrgNode) => void;
  /** Re-scope the page to one person. */
  scopeTo: (node: LeaderOrgNode) => void;
  week: (week: LeaderWeek) => void;
}

/** The status words the report shows; one map for the app page and the shared page. */
export const LEADER_STATUS_LABEL: Record<LeaderRoleStatus, string> = {
  'Needs attention': 'Needs attention',
  Paused: 'On hold',
  'No detected issues': 'No detected issues',
  'Unable to assess': 'Not assessable',
};

/**
 * How the open-roles table can be grouped. A reader of the shared report
 * groups the roles the way they think about them (by hiring manager, by
 * where each stands); the sender's choice travels in the link as `group=`.
 */
export type LeaderRoleGroupBy = 'none' | 'hiringManager' | 'recruiter' | 'department' | 'status' | 'stage';

export const LEADER_ROLE_GROUP_OPTIONS: ReadonlyArray<{ value: LeaderRoleGroupBy; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'hiringManager', label: 'Hiring manager' },
  { value: 'recruiter', label: 'Recruiter' },
  { value: 'department', label: 'Department' },
  { value: 'status', label: 'Status' },
  { value: 'stage', label: 'Stage' },
];

export function parseLeaderRoleGroupBy(value: string | null | undefined): LeaderRoleGroupBy {
  return LEADER_ROLE_GROUP_OPTIONS.some(option => option.value === value) ? (value as LeaderRoleGroupBy) : 'none';
}

const STATUS_ORDER: LeaderRoleStatus[] = ['Needs attention', 'Paused', 'No detected issues', 'Unable to assess'];
/** Furthest-stage groups in pipeline order, the way a leader reads a funnel: closest to a hire first. */
const STAGE_ORDER = ['Offer out', LEADER_AT_OFFER_NOT_SENT, LEADER_OFFER_DECLINED, LEADER_AT_OFFER, 'Accepted, awaiting start', 'Interviewing', 'Screening', 'Reviewing applicants', 'In an unmapped stage', 'Recently filled', 'No candidates'];

/** The stage group a role's `furthest` phrase belongs to: dated phrases ("Filled one on Sep 1") fold into one group. */
export function leaderStageGroup(furthest: string): string {
  if (/awaiting start$/.test(furthest)) return 'Accepted, awaiting start';
  if (/^Filled /.test(furthest)) return 'Recently filled';
  return furthest;
}

export interface LeaderRoleGroup {
  key: string;
  label: string;
  roles: LeaderRoleRow[];
  /** Roles whose status is Needs attention. */
  attention: number;
  /** Active applications across the group's roles. */
  active: number;
  /** Openings still to fill, over the roles that settle it. */
  toFill: number;
  /** Roles whose remaining openings are unknown; they are not in `toFill`. */
  toFillUnknown: number;
}

function rollup(roles: LeaderRoleRow[]): Pick<LeaderRoleGroup, 'attention' | 'active' | 'toFill' | 'toFillUnknown'> {
  let attention = 0; let active = 0; let toFill = 0; let toFillUnknown = 0;
  for (const role of roles) {
    // On-hold roles are listed but not open: they add nothing to a group's counts.
    if (role.status === 'Paused') continue;
    if (role.status === 'Needs attention') attention++;
    active += role.active;
    if (role.remaining == null) toFillUnknown++; else toFill += role.remaining;
  }
  return { attention, active, toFill, toFillUnknown };
}

/**
 * The roles in the caller's order, split into groups. People and department
 * groups run largest first and put the unassigned group last; status and
 * stage groups keep their fixed orders. Feeder reqs stay where the caller
 * placed them, so a feeder sits under its parent when the two share a group.
 */
export function groupLeaderRoles(roles: LeaderRoleRow[], by: LeaderRoleGroupBy): LeaderRoleGroup[] {
  if (by === 'none') return [{ key: 'all', label: 'All roles', roles, ...rollup(roles) }];
  const keyAndLabel = (row: LeaderRoleRow): [string, string] => {
    switch (by) {
      case 'hiringManager': return row.hiringManagerName && row.hiringManagerName !== '—' ? [`hm:${row.hiringManagerId ?? row.hiringManagerName}`, row.hiringManagerName] : ['hm:none', 'No hiring manager'];
      case 'recruiter': return row.recruiterName && row.recruiterName !== '—' ? [`rec:${row.recruiterId ?? row.recruiterName}`, row.recruiterName] : ['rec:none', 'No recruiter'];
      case 'department': return row.team ? [`dept:${row.team}`, row.team] : ['dept:none', 'No department'];
      case 'status': return [`status:${row.status}`, LEADER_STATUS_LABEL[row.status]];
      default: { const stage = leaderStageGroup(row.furthest); return [`stage:${stage}`, stage]; }
    }
  };
  const byKey = new Map<string, { label: string; roles: LeaderRoleRow[] }>();
  for (const role of roles) {
    const [key, label] = keyAndLabel(role);
    const group = byKey.get(key);
    if (group) group.roles.push(role); else byKey.set(key, { label, roles: [role] });
  }
  const groups: LeaderRoleGroup[] = [...byKey.entries()].map(([key, group]) => ({ key, label: group.label, roles: group.roles, ...rollup(group.roles) }));
  const rank = (group: LeaderRoleGroup): number => {
    if (by === 'status') return STATUS_ORDER.indexOf(group.key.slice('status:'.length) as LeaderRoleStatus);
    if (by === 'stage') { const i = STAGE_ORDER.indexOf(group.label); return i === -1 ? STAGE_ORDER.length : i; }
    return group.key.endsWith(':none') ? 1 : 0;
  };
  return groups.sort((a, b) => rank(a) - rank(b) || (by === 'status' || by === 'stage' ? 0 : b.roles.length - a.roles.length) || a.label.localeCompare(b.label));
}

/**
 * Feeder reqs sit directly under their parent whatever the sort, so the
 * cluster reads as one search with spare reqs behind it. Parents and
 * standalone roles keep the caller's order.
 */
export function attachFeeders(sorted: LeaderRoleRow[]): LeaderRoleRow[] {
  const byParent = new Map<string, LeaderRoleRow[]>();
  for (const role of sorted) {
    if (!role.feederOf) continue;
    const list = byParent.get(role.feederOf.reqId) ?? [];
    list.push(role);
    byParent.set(role.feederOf.reqId, list);
  }
  const out: LeaderRoleRow[] = [];
  const placed = new Set<string>();
  for (const role of sorted) {
    if (role.feederOf && byParent.has(role.feederOf.reqId) && sorted.some(parent => parent.reqId === role.feederOf!.reqId)) continue;
    out.push(role);
    for (const feeder of byParent.get(role.reqId) ?? []) { out.push(feeder); placed.add(feeder.reqId); }
  }
  return out;
}
