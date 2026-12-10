import type { OpenReqRow } from './openReqStatusService';
import { OPEN_REQ_INVENTORY_RULE_VERSION } from './openReqStatusService';
import { RequisitionStatus } from '../types/entities';

export interface ReconciliationContext {
  workspaceId: string;
  assessedAt: string;
  loadedAt: string | null;
  preparedAt: string;
  scope: string;
  viewDefinition: string;
  structureRevision: number | null;
  freshness: string;
}

export interface ReconciliationRole {
  id: string;
  number: string;
  title: string;
  status: string;
  reportedCapacity: number | null;
  remaining: number | null;
  applications: number;
  ownershipVerified: boolean;
  managerIds: string[];
  checks: string[];
  openings: { id: string; state: string; openedAt: string | null }[];
}

export interface OpenReqReconciliation {
  ruleVersion: string;
  context: ReconciliationContext;
  roles: ReconciliationRole[];
  totals: { roles: number; paused: number; knownRemaining: number; resolvedRoles: number; unresolvedRoles: number; applications: number };
}

export function buildOpenReqReconciliation(rows: OpenReqRow[], context: ReconciliationContext): OpenReqReconciliation {
  const seen = new Set<string>();
  const roles = rows.filter(row => {
    if (seen.has(row.req.req_id)) return false;
    seen.add(row.req.req_id);
    return true;
  }).map(row => ({
    id: row.req.req_id,
    number: row.req.req_number || '',
    title: row.req.req_title,
    status: row.req.status,
    reportedCapacity: Number.isFinite(row.req.openings_count) ? row.req.openings_count ?? null : null,
    remaining: row.remaining,
    applications: row.applications.length,
    ownershipVerified: row.ownershipVerified,
    managerIds: [...row.managerIds],
    checks: row.signals.map(signal => signal.id),
    openings: row.openings.map(opening => ({ id: opening.id, state: opening.state, openedAt: opening.openedAt?.toISOString() || null })),
  }));
  return {
    ruleVersion: OPEN_REQ_INVENTORY_RULE_VERSION,
    context: { ...context },
    roles,
    totals: {
      roles: roles.length,
      paused: roles.filter(role => role.status === RequisitionStatus.OnHold).length,
      knownRemaining: roles.reduce((sum, role) => sum + (role.remaining ?? 0), 0),
      resolvedRoles: roles.filter(role => role.remaining !== null).length,
      unresolvedRoles: roles.filter(role => role.remaining === null).length,
      applications: roles.reduce((sum, role) => sum + role.applications, 0),
    },
  };
}

function csvCell(value: string | number | boolean | null): string {
  const text = value === null ? 'Unknown' : String(value);
  let prefixEnd = 0;
  while (prefixEnd < text.length && (text.charCodeAt(prefixEnd) < 33 || /\s/.test(text[prefixEnd]))) prefixEnd++;
  const safe = /^[=+@-]/.test(text.slice(prefixEnd)) || /^[\t\r\n]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function openReqReconciliationCsv(report: OpenReqReconciliation, kind: 'roles' | 'openings'): string {
  const viewDefinitionHeader = 'View definition (first data row only; reporting dates do not limit inventory)';
  const contextHeaders = ['Workspace ID', 'Assessment time UTC', 'Data loaded time UTC', 'Prepared time UTC', 'View scope', viewDefinitionHeader, 'Structure revision', 'Refresh state', 'Counting rule version', 'Evidence basis'];
  const contextValues = [report.context.workspaceId, report.context.assessedAt, report.context.loadedAt, report.context.preparedAt, report.context.scope, '', report.context.structureRevision, report.context.freshness, report.ruleVersion, 'Loaded-data extract; not live-source certification or a historical reconstruction'];
  const roleHeaders = ['Requisition ID', 'Requisition number', 'Role', 'Status'];
  const headers = [...contextHeaders, ...roleHeaders, ...(kind === 'roles'
    ? ['Reported ATS capacity (not remaining demand)', 'Openings to fill', 'Active applications', 'Ownership verified', 'Hiring manager account IDs', 'Opening records retained', 'Assigned opening records (not confirmed starts)', 'Closed unassigned opening records', 'Unresolved opening records', 'Data and operational rule IDs']
    : ['Opening ID', 'Opening state', 'Opening date UTC', 'Evidence availability'])];
  const records = report.roles.flatMap(role => {
    const common = [...contextValues, role.id, role.number, role.title, role.status];
    return kind === 'roles'
      ? [[...common, role.reportedCapacity, role.remaining, role.applications, role.ownershipVerified, role.managerIds.join(' | '), role.openings.length, role.openings.filter(opening => opening.state === 'assigned').length, role.openings.filter(opening => opening.state === 'closed').length, role.openings.filter(opening => opening.state === 'unknown').length, role.checks.join(' | ')]]
      : role.openings.length
        ? role.openings.map(opening => [...common, opening.id, opening.state, opening.openedAt, 'Retained opening record'])
        : [[...common, '', '', null, 'No individual opening records retained; this row is not an opening']];
  });
  if (records.length) records[0][contextHeaders.indexOf(viewDefinitionHeader)] = report.context.viewDefinition;
  return [headers, ...records].map(record => record.map(csvCell).join(',')).join('\r\n');
}
