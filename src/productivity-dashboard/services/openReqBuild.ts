// openReqBuild
//
// The whole-dataset builds behind Open Req Status and Leader View, in one
// place, and the compact form their results take between the build worker
// and the page.
//
// Both pages used to build these in a render useMemo on the main thread. At
// Large-tenant scale (100k candidates, 200k events, 5k requisitions) that froze a
// phone for 20-35 seconds. The worker builds them over its own copy of the
// rows; what crosses back refers to requisitions and candidates by their
// position in the arrays the page sent, so the page puts its own row objects
// back in place and every screen reads exactly what a main-thread build
// would have given it.

import type { Candidate, Event, Requisition, User } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import { buildOpenReqInventory, type OpenReqRow } from './openReqStatusService';
import { addStageAgeSignals } from './openReqDiagnostics';
import { buildOperationalStageBaselines } from './openReqStageBaselines';
import { openReqThresholds } from './openReqThresholds';
import { hiringRequisitions } from './requisitionPurpose';
import { buildOpenReqPipelineEvidence, type ApplicationJourney, type ReqPipelineEvidence, type StageEvidence } from './openReqPipelineEvidence';
import type { LeaderViewPack } from './leaderViewService';

export interface OpenReqRows {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
}

export type PipelineEvidenceFn = ((row: OpenReqRow) => ReqPipelineEvidence) & { visibleStages: ReturnType<typeof buildOpenReqPipelineEvidence>['visibleStages'] };

/** What Open Req Status renders from: the inventory and each role's pipeline evidence. */
export interface OpenReqStatusBuild {
  inventory: OpenReqRow[];
  pipelineEvidence: PipelineEvidenceFn;
}

/** The Open Req Status inventory with its stage-age signals, as the page has always built it. */
export function buildOpenReqStatusInventory(rows: Pick<OpenReqRows, 'requisitions' | 'candidates' | 'events'>, config: DashboardConfig, cutoff: Date): OpenReqRow[] {
  const hiringReqs = hiringRequisitions(rows.requisitions, config);
  return addStageAgeSignals(
    buildOpenReqInventory(rows.requisitions, rows.candidates, rows.events, config, cutoff),
    () => buildOperationalStageBaselines(hiringReqs, rows.events, cutoff),
    openReqThresholds(config.openReqThresholds).stageAgeRatio,
    { events: rows.events, cutoff },
  );
}

export function buildOpenReqStatus(rows: Pick<OpenReqRows, 'requisitions' | 'candidates' | 'events'>, config: DashboardConfig, cutoff: Date): OpenReqStatusBuild {
  return {
    inventory: buildOpenReqStatusInventory(rows, config, cutoff),
    pipelineEvidence: buildOpenReqPipelineEvidence(rows.requisitions, rows.candidates, rows.events, config, cutoff),
  };
}

// ---------------------------------------------------------------------------
// Transport. A requisition or candidate crosses as its index in the arrays the
// page sent; a journey crosses once per role, and the role's lists name it by
// its place in that role's journey table.

/** Positions of the rows the page sent, to name them by index. */
export interface RowIndex {
  req: Map<Requisition, number>;
  candidate: Map<Candidate, number>;
}

export function indexRows(rows: Pick<OpenReqRows, 'requisitions' | 'candidates'>): RowIndex {
  const req = new Map<Requisition, number>();
  rows.requisitions.forEach((row, index) => { if (!req.has(row)) req.set(row, index); });
  const candidate = new Map<Candidate, number>();
  rows.candidates.forEach((row, index) => { if (!candidate.has(row)) candidate.set(row, index); });
  return { req, candidate };
}

const position = <T>(map: Map<T, number>, row: T, what: string): number => {
  const index = map.get(row);
  if (index === undefined) throw new Error(`openReqBuild: a ${what} in the result is not one of the rows sent`);
  return index;
};

export type EncodedOpenReqRow = Omit<OpenReqRow, 'req' | 'applications'> & { req: number; applications: number[] };

export function encodeOpenReqRows(rows: OpenReqRow[], index: RowIndex): EncodedOpenReqRow[] {
  return rows.map(row => ({ ...row, req: position(index.req, row.req, 'requisition'), applications: row.applications.map(candidate => position(index.candidate, candidate, 'candidate')) }));
}

export function decodeOpenReqRows(rows: EncodedOpenReqRow[], source: Pick<OpenReqRows, 'requisitions' | 'candidates'>): OpenReqRow[] {
  return rows.map(row => ({ ...row, req: source.requisitions[row.req], applications: row.applications.map(index => source.candidates[index]) }));
}

type EncodedJourney = Omit<ApplicationJourney, 'candidate'> & { candidate: number };
type JourneyList = number[];
type EncodedStage = Omit<StageEvidence, 'current' | 'ever' | 'recent' | 'stale' | 'resolved'> & { current: JourneyList; ever: JourneyList; recent: JourneyList; stale: JourneyList; resolved: JourneyList };
export interface EncodedEvidence {
  reqId: string;
  journeys: EncodedJourney[];
  evidence: Omit<ReqPipelineEvidence, 'stages' | 'accepted' | 'upcomingStarts'> & { stages: EncodedStage[]; accepted: JourneyList; upcomingStarts: JourneyList };
}

export function encodeEvidence(reqId: string, evidence: ReqPipelineEvidence, index: RowIndex): EncodedEvidence {
  const table = new Map<ApplicationJourney, number>();
  const journeys: EncodedJourney[] = [];
  const ref = (journey: ApplicationJourney) => {
    let at = table.get(journey);
    if (at === undefined) {
      at = journeys.length;
      table.set(journey, at);
      journeys.push({ ...journey, candidate: position(index.candidate, journey.candidate, 'candidate') });
    }
    return at;
  };
  const list = (items: ApplicationJourney[]) => items.map(ref);
  return {
    reqId,
    journeys,
    evidence: {
      ...evidence,
      stages: evidence.stages.map(stage => ({ ...stage, current: list(stage.current), ever: list(stage.ever), recent: list(stage.recent), stale: list(stage.stale), resolved: list(stage.resolved) })),
      accepted: list(evidence.accepted),
      upcomingStarts: list(evidence.upcomingStarts),
    },
  };
}

/** Rebuilds one role's evidence over the page's own candidate objects. The received journeys are reused in place. */
export function decodeEvidence(encoded: EncodedEvidence, candidates: Candidate[]): ReqPipelineEvidence {
  const journeys = encoded.journeys as unknown as ApplicationJourney[];
  for (const journey of encoded.journeys) (journey as unknown as ApplicationJourney).candidate = candidates[journey.candidate];
  const list = (items: JourneyList) => items.map(at => journeys[at]);
  const { evidence } = encoded;
  return {
    ...evidence,
    stages: evidence.stages.map(stage => ({ ...stage, current: list(stage.current), ever: list(stage.ever), recent: list(stage.recent), stale: list(stage.stale), resolved: list(stage.resolved) })),
    accepted: list(evidence.accepted),
    upcomingStarts: list(evidence.upcomingStarts),
  };
}

/**
 * The evidence function the page renders from, over decoded evidence. Every
 * role in the inventory has its evidence; a row from anywhere else gets an
 * empty picture rather than a guessed one.
 */
export function pipelineEvidenceFrom(byReq: Map<string, ReqPipelineEvidence>, visibleStages: PipelineEvidenceFn['visibleStages']): PipelineEvidenceFn {
  const visibleStageKeys = visibleStages.map(stage => stage.key);
  const empty: ReqPipelineEvidence = { stages: [], visibleStageKeys, accepted: [], upcomingStarts: [] };
  return Object.assign((row: OpenReqRow) => byReq.get(row.req.req_id) ?? empty, { visibleStages });
}

export type EncodedLeaderPack = Omit<LeaderViewPack, 'openReqRows'> & { openReqRows: EncodedOpenReqRow[] };

export function encodeLeaderPack(pack: LeaderViewPack, index: RowIndex): EncodedLeaderPack {
  return { ...pack, openReqRows: encodeOpenReqRows(pack.openReqRows, index) };
}

export function decodeLeaderPack(pack: EncodedLeaderPack, source: Pick<OpenReqRows, 'requisitions' | 'candidates'>): LeaderViewPack {
  return { ...pack, openReqRows: decodeOpenReqRows(pack.openReqRows, source) };
}

/** The parts of a pack big enough to be sent in slices. */
const SLICED_LISTS = ['roles', 'openReqRows', 'fills', 'offersOut'] as const;
export type LeaderPackPart =
  | { field: typeof SLICED_LISTS[number]; items: unknown[] }
  | { field: 'pipelineView'; items: Array<[string, LeaderViewPack['pipelineView'][string]]> };

/**
 * A Leader View pack for a large workspace runs to many MB once cloned, and one
 * message is decoded in one main-thread task. The long lists and the shared
 * pipeline picture go in slices ahead of the rest, so no single task holds
 * the page for long.
 */
export function splitLeaderPack(pack: EncodedLeaderPack, size = 400): { head: EncodedLeaderPack; parts: LeaderPackPart[] } {
  const parts: LeaderPackPart[] = [];
  for (const field of SLICED_LISTS) {
    const list = pack[field] as unknown[];
    for (let start = 0; start < list.length; start += size) parts.push({ field, items: list.slice(start, start + size) });
  }
  const view = Object.entries(pack.pipelineView);
  for (let start = 0; start < view.length; start += size) parts.push({ field: 'pipelineView', items: view.slice(start, start + size) });
  return { head: { ...pack, roles: [], openReqRows: [], fills: [], offersOut: [], pipelineView: {} }, parts };
}

/** Puts a sliced pack back together, every list in its original order. */
export function joinLeaderPack(head: EncodedLeaderPack, parts: LeaderPackPart[]): EncodedLeaderPack {
  const pack = { ...head, roles: [...head.roles], openReqRows: [...head.openReqRows], fills: [...head.fills], offersOut: [...head.offersOut], pipelineView: { ...head.pipelineView } };
  for (const part of parts) {
    if (part.field === 'pipelineView') { for (const [key, value] of part.items) pack.pipelineView[key] = value; continue; }
    (pack[part.field] as unknown[]).push(...part.items);
  }
  return pack;
}
