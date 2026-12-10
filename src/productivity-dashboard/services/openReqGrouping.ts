/**
 * Group by for Open Req Status: the same choices as the Leader view's open
 * roles (hiring manager, recruiter, department, status, stage), over the
 * page's own rows.
 *
 * Rows keep the caller's sort inside each group. People and department
 * groups run largest first with the unassigned group last; status runs in
 * the Leader view's order; stage runs closest-to-hire first and uses the
 * furthest stage box that holds anyone right now, so a group matches what
 * the boxes show.
 */

import type { OpenReqRow } from './openReqStatusService';
import type { ReqPipelineEvidence } from './openReqPipelineEvidence';
import { LEADER_ROLE_GROUP_OPTIONS, LEADER_STATUS_LABEL, parseLeaderRoleGroupBy, type LeaderRoleGroupBy } from './leaderViewService';

export type OpenReqGroupBy = LeaderRoleGroupBy;
export const OPEN_REQ_GROUP_OPTIONS = LEADER_ROLE_GROUP_OPTIONS;
export const parseOpenReqGroupBy = parseLeaderRoleGroupBy;

const NO_DEPARTMENT = 'No department recorded';
const STATUS_ORDER: OpenReqRow['condition'][] = ['Needs attention', 'Paused', 'No detected issues', 'Unable to assess'];

export interface OpenReqGroup {
  key: string;
  label: string;
  rows: OpenReqRow[];
  /** Roles flagged Needs attention. */
  attention: number;
  /** Active applications across the group's roles. */
  active: number;
  /** Openings still to fill, over the roles that settle it. */
  toFill: number;
  /** Roles whose remaining openings are unknown; they are not in `toFill`. */
  toFillUnknown: number;
}

export interface OpenReqGroupContext {
  /** Person names by user id (already masked when privacy mode is on). */
  nameOf: (id: string) => string | null;
  /** The live evidence behind a row, for stage groups. */
  evidenceFor?: (row: OpenReqRow) => ReqPipelineEvidence;
}

/** The furthest stage with someone in it now, closest to a hire first; or pending start / no candidates. */
export function openReqStageGroup(row: OpenReqRow, evidence?: ReqPipelineEvidence): { label: string; rank: number } {
  if (!evidence) return row.applications.length ? { label: 'Has active applications', rank: 50 } : { label: 'No candidates', rank: 100 };
  const occupied = evidence.stages.filter(stage => stage.key !== 'Other' && stage.current.length > 0);
  const furthest = occupied[occupied.length - 1];
  if (furthest) {
    const index = evidence.stages.findIndex(stage => stage.key === furthest.key);
    return { label: `At ${furthest.label}`, rank: evidence.stages.length - index };
  }
  if (evidence.upcomingStarts.length) return { label: 'Pending start only', rank: 90 };
  if (evidence.stages.some(stage => stage.key === 'Other' && stage.current.length > 0)) return { label: 'In an unmapped stage', rank: 95 };
  return { label: 'No candidates', rank: 100 };
}

function rollup(rows: OpenReqRow[]): Pick<OpenReqGroup, 'attention' | 'active' | 'toFill' | 'toFillUnknown'> {
  let attention = 0; let active = 0; let toFill = 0; let toFillUnknown = 0;
  for (const row of rows) {
    if (row.condition === 'Needs attention') attention++;
    active += row.applications.length;
    if (row.remaining == null) toFillUnknown++; else toFill += row.remaining;
  }
  return { attention, active, toFill, toFillUnknown };
}

export function groupOpenReqRows(rows: OpenReqRow[], by: OpenReqGroupBy, context: OpenReqGroupContext): OpenReqGroup[] {
  if (by === 'none') return [{ key: 'all', label: 'All roles', rows, ...rollup(rows) }];
  const stageRank = new Map<string, number>();
  const keyAndLabel = (row: OpenReqRow): [string, string] => {
    switch (by) {
      case 'hiringManager': {
        const id = row.managerIds[0] ?? row.req.hiring_manager_id ?? null;
        const name = id ? context.nameOf(id) ?? id : null;
        return name ? [`hm:${id}`, name] : ['hm:none', 'No hiring manager'];
      }
      case 'recruiter': {
        const id = row.req.recruiter_id ?? null;
        const name = id ? context.nameOf(id) ?? id : null;
        return name ? [`rec:${id}`, name] : ['rec:none', 'No recruiter'];
      }
      case 'department': {
        const team = row.req.business_unit?.trim();
        return team ? [`dept:${team}`, team] : ['dept:none', NO_DEPARTMENT];
      }
      case 'status': return [`status:${row.condition}`, LEADER_STATUS_LABEL[row.condition]];
      default: {
        const stage = openReqStageGroup(row, context.evidenceFor?.(row));
        stageRank.set(`stage:${stage.label}`, stage.rank);
        return [`stage:${stage.label}`, stage.label];
      }
    }
  };
  const byKey = new Map<string, { label: string; rows: OpenReqRow[] }>();
  for (const row of rows) {
    const [key, label] = keyAndLabel(row);
    const group = byKey.get(key);
    if (group) group.rows.push(row); else byKey.set(key, { label, rows: [row] });
  }
  const groups: OpenReqGroup[] = [...byKey.entries()].map(([key, group]) => ({ key, label: group.label, rows: group.rows, ...rollup(group.rows) }));
  const rank = (group: OpenReqGroup): number => {
    if (by === 'status') return STATUS_ORDER.indexOf(group.key.slice('status:'.length) as OpenReqRow['condition']);
    if (by === 'stage') return stageRank.get(group.key) ?? 0;
    return group.key.endsWith(':none') ? 1 : 0;
  };
  const fixedOrder = by === 'status' || by === 'stage';
  return groups.sort((a, b) => rank(a) - rank(b) || (fixedOrder ? 0 : b.rows.length - a.rows.length) || a.label.localeCompare(b.label));
}

/** A one-line summary of a group, the way the Leader view writes it. */
export function openReqGroupSummary(group: OpenReqGroup): string {
  const parts = [
    `${group.rows.length} ${group.rows.length === 1 ? 'role' : 'roles'}`,
    group.toFillUnknown === group.rows.length ? 'to fill not settled' : `${group.toFill} to fill${group.toFillUnknown ? ` (+${group.toFillUnknown} unsettled)` : ''}`,
    `${group.attention} need attention`,
    `${group.active} active applications`,
  ];
  return parts.join(' · ');
}
