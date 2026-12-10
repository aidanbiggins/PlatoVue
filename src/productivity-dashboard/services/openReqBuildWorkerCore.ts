// What the Open Req build worker does with each message, kept out of the
// worker file so a test can drive it without a real Worker.
//
// The page streams its rows in slices (`rows`), once per row set, so no
// single clone blocks the main thread; each request then names the row set
// it was built for. A request for rows the worker no longer holds (a fresh
// worker, a newer row set) answers `rows-required` and the page sends them
// again.

import type { Candidate, Event, Requisition, User } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import type { MetricFilters } from '../types/metrics';
import type { OrgScopeDepth, OrgStructurePayload } from '../types/orgStructure';
import { buildLeaderView } from './leaderViewService';
import { buildOpenReqPipelineEvidence } from './openReqPipelineEvidence';
import { buildOpenReqStatusInventory, encodeEvidence, encodeLeaderPack, encodeOpenReqRows, indexRows, splitLeaderPack, type EncodedEvidence, type EncodedLeaderPack, type EncodedOpenReqRow, type LeaderPackPart, type PipelineEvidenceFn, type RowIndex } from './openReqBuild';
import { generatePseudonym } from '../contexts/DataMaskingContext';

export type RowEntity = 'requisitions' | 'candidates' | 'events' | 'users';

export interface LeaderBuildRequest {
  config: DashboardConfig;
  filters: MetricFilters;
  structure: OrgStructurePayload | null;
  rootId: string | null;
  depth: OrgScopeDepth;
  asOf: Date;
  /** Privacy mode: person names leave the build pseudonymised, as the page's mask() would. */
  masked: boolean;
}

export type OpenReqBuildIn =
  /** One slice of one entity. `reset` starts a new row set. */
  | { type: 'rows'; key: number; entity: RowEntity; rows: unknown[]; reset?: boolean }
  | { type: 'ors'; id: string; key: number; config: DashboardConfig; cutoff: Date }
  | ({ type: 'leader'; id: string; key: number } & LeaderBuildRequest);

export type OpenReqBuildOut =
  | { type: 'started'; id: string }
  | { type: 'rows-required'; id: string }
  | { type: 'ors-inventory'; id: string; inventory: EncodedOpenReqRow[]; visibleStages: PipelineEvidenceFn['visibleStages'] }
  | { type: 'ors-evidence'; id: string; items: EncodedEvidence[] }
  | { type: 'ors-done'; id: string; count: number }
  | { type: 'leader-part'; id: string; part: LeaderPackPart }
  /** The rest of the pack, after its parts. */
  | { type: 'leader'; id: string; pack: EncodedLeaderPack }
  | { type: 'error'; id: string; message: string };

/**
 * Roles per evidence message. A message is decoded in one main-thread task,
 * so the evidence for a few thousand roles arrives as many short tasks
 * instead of one long one.
 */
export const EVIDENCE_CHUNK = 150;

interface HeldRows {
  key: number;
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  index: RowIndex | null;
}

export function createOpenReqBuildHandler(post: (message: OpenReqBuildOut) => void) {
  let held: HeldRows | null = null;
  const rowsFor = (key: number) => {
    if (!held || held.key !== key) return null;
    held.index ??= indexRows(held);
    return held as HeldRows & { index: RowIndex };
  };
  return (message: OpenReqBuildIn) => {
    if (message.type === 'rows') {
      if (message.reset || !held || held.key !== message.key) held = { key: message.key, requisitions: [], candidates: [], events: [], users: [], index: null };
      const target = held[message.entity] as unknown[];
      for (const row of message.rows) target.push(row);
      held.index = null;
      return;
    }
    const rows = rowsFor(message.key);
    if (!rows) { post({ type: 'rows-required', id: message.id }); return; }
    post({ type: 'started', id: message.id });
    try {
      if (message.type === 'ors') {
        const inventory = buildOpenReqStatusInventory(rows, message.config, message.cutoff);
        const evidenceFor = buildOpenReqPipelineEvidence(rows.requisitions, rows.candidates, rows.events, message.config, message.cutoff);
        post({ type: 'ors-inventory', id: message.id, inventory: encodeOpenReqRows(inventory, rows.index), visibleStages: evidenceFor.visibleStages });
        for (let start = 0; start < inventory.length; start += EVIDENCE_CHUNK) {
          post({ type: 'ors-evidence', id: message.id, items: inventory.slice(start, start + EVIDENCE_CHUNK).map(row => encodeEvidence(row.req.req_id, evidenceFor(row), rows.index)) });
        }
        post({ type: 'ors-done', id: message.id, count: inventory.length });
        return;
      }
      const pack = buildLeaderView({
        requisitions: rows.requisitions,
        candidates: rows.candidates,
        events: rows.events,
        users: rows.users,
        config: message.config,
        filters: message.filters,
        structure: message.structure,
        rootId: message.rootId,
        depth: message.depth,
        asOf: message.asOf,
        maskName: message.masked ? name => (name ? generatePseudonym(name, 'name') : name) : undefined,
      });
      const { head, parts } = splitLeaderPack(encodeLeaderPack(pack, rows.index));
      for (const part of parts) post({ type: 'leader-part', id: message.id, part });
      post({ type: 'leader', id: message.id, pack: head });
    } catch (error) {
      post({ type: 'error', id: message.id, message: error instanceof Error ? error.message : String(error) });
    }
  };
}
