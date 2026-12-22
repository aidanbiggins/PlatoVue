// askAttentionRoles
//
// Ask's "what needs attention" names the same roles the phone's Today does
// (owner decision 2026-12-21: one "needs attention" rule everywhere). This is
// that list as a pack section: the open roles needing attention by the Open
// Req rules (phoneBriefService attentionRoles), in the brief's order, cut at
// the phone's BRIEF_LIST_TOP, with why each is on it (its Open Req findings)
// and its counts. No new ranking, threshold or blend with the req-health
// zombie and stalled rules.
//
// Two builders, one shape:
// - the browser's /ask canvas reads the brief the Open Req build worker
//   already answered (useEntityBrief), so nothing new runs on the main thread;
// - the server's pack builder runs the same build itself (attentionRolesFromRows).
//
// Name-free: req ids, redacted req titles, finding ids and titles, counts.

import type { AskFactPack, AttentionRoleFact, AttentionRolesPackSection } from '../types/askTypes';
import type { Candidate, Event, Requisition, User } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import { attentionRoles, BRIEF_LIST_TOP, buildPhoneBrief, type PhoneBrief, type PhoneRole } from './phoneBriefService';
import { isOperationalSignal } from './openReqStatusService';
import { buildOpenReqStatus } from './openReqBuild';
import { openReqLeadSignal } from './openReqScan';
import { redactReqTitle } from './askFactPackService';

/** Not counted yet (the browser's build has not answered): never read as "no role needs attention". */
export const PENDING_ATTENTION_ROLES: AttentionRolesPackSection = {
  available: false,
  pending: true,
  unavailable_reason: 'Roles needing attention are still being worked out.',
  open_roles: 0,
  count: 0,
  top: [],
};

function leadFirst(row: PhoneRole['row']) {
  const lead = openReqLeadSignal(row);
  const operational = row.signals.filter(isOperationalSignal);
  return lead ? [lead, ...operational.filter(signal => signal !== lead)] : operational;
}

function roleFact(role: PhoneRole): AttentionRoleFact {
  const { row } = role;
  return {
    req_id: row.req.req_id,
    req_title: redactReqTitle(row.req.req_title || row.req.req_id),
    // The findings that make a role need attention: the one its next step on
    // Open Req Status leads with first (openReqLeadSignal), then the rest in the row's order.
    signals: leadFirst(row).map(signal => ({ id: signal.id, title: signal.title, count: signal.count })),
    business_days_without_movement: row.movementBusinessDays,
    waiting: role.waiting.length,
  };
}

/** The section from a built brief (the phone's, or the server's own). */
export function attentionRolesSection(brief: Pick<PhoneBrief, 'roles'>): AttentionRolesPackSection {
  const attention = attentionRoles(brief.roles);
  return {
    available: true,
    open_roles: brief.roles.length,
    count: attention.length,
    top: attention.slice(0, BRIEF_LIST_TOP).map(roleFact),
  };
}

/** The pack with its attention roles; a null section (the build has not answered) is pending. */
export function withAttentionRolesSection(pack: AskFactPack, section: AttentionRolesPackSection | null): AskFactPack {
  return { ...pack, attention_roles: section ?? PENDING_ATTENTION_ROLES };
}

export interface AttentionRowsInput {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
}

/**
 * The server's section: the Open Req build the browser's worker runs (the
 * inventory with its stage-age findings, and each role's pipeline evidence)
 * at `now`, then the phone's brief over every open role (no master filter:
 * useEntityBrief's 'all' scope). Owed scorecards do not change the roles or
 * their order, so none are read. The caller sets the timezone (withTimezone),
 * as for every other day count on the server.
 */
export function attentionRolesFromRows(rows: AttentionRowsInput, now: Date): AttentionRolesPackSection {
  const build = buildOpenReqStatus(rows, rows.config, now);
  const brief = buildPhoneBrief({
    rows: build.inventory,
    evidenceFor: build.pipelineEvidence,
    config: rows.config,
    requisitions: rows.requisitions,
    users: rows.users,
    owedScorecards: null,
  });
  return attentionRolesSection(brief);
}
