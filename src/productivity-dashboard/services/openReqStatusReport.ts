import type { Candidate, Event, Requisition, User } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import type { MetricFilters } from '../types/metrics';
import { buildOpenReqInventory, OPEN_REQ_INVENTORY_RULE_VERSION } from './openReqStatusService';
import { addStageAgeSignals, reportedRequisitionAge } from './openReqDiagnostics';
import { buildOperationalStageBaselines } from './openReqStageBaselines';
import { matchesOpenReqDimensions, selectOpenReqRows } from './openReqPresentation';
import { openReqThresholds } from './openReqThresholds';

export interface OpenReqStatusReportInputs {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
  filters: MetricFilters;
  asOf: Date;
  loadedAt: Date | null;
  maskName?: (value: string) => string;
}

export function buildOpenReqStatusReport(inputs: OpenReqStatusReportInputs) {
  const { requisitions, candidates, events, users, config, filters, asOf, loadedAt, maskName } = inputs;
  if (!Number.isFinite(asOf.getTime())) throw new Error('A valid assessment date is required for the inventory report.');
  const inventory = addStageAgeSignals(buildOpenReqInventory(requisitions, candidates, events, config, asOf), () => buildOperationalStageBaselines(requisitions, events, asOf), openReqThresholds(config.openReqThresholds).stageAgeRatio);
  const selected = selectOpenReqRows(inventory.filter(row => matchesOpenReqDimensions(row, filters)), 'all', false, 'title');
  if (selected.length > 10000) throw new Error('Narrow the master filters to 10,000 requisitions or fewer before downloading the inventory report.');
  const names = new Map(users.map(user => [user.user_id, maskName ? maskName(user.name || user.user_id) : user.name || user.user_id]));
  const rows = selected.map(row => [
    row.req.req_id, row.req.req_number || null, row.req.req_title,
    row.managerIds.map(id => names.get(id) || (maskName ? maskName(id) : id)).join('; ') || null,
    row.ownershipVerified ? 'Verified assignments' : 'Primary account only; full ownership unavailable',
    row.remaining, row.capacityKnown ? 'Resolved' : 'Unknown', row.req.openings_count ?? null,
    row.applications.length, reportedRequisitionAge(row.req, asOf), row.req.target_start_date || null,
    row.lastActivity?.at || null, row.lastActivity?.label || null,
    row.condition, row.signals.map(signal => signal.title).join('; ') || null,
    asOf.toISOString(), loadedAt && Number.isFinite(loadedAt.getTime()) ? loadedAt.toISOString() : null, OPEN_REQ_INVENTORY_RULE_VERSION,
  ]);
  return {
    name: 'Open Req Status',
    columns: ['Requisition key', 'Requisition ID', 'Role', 'Hiring managers', 'Ownership evidence', 'Remaining openings to fill', 'Opening evidence', 'ATS opening records', 'Active unaccepted applications', 'Reported role age (calendar days)', 'Reported target start', 'Last qualifying activity', 'Activity type', 'Operational condition', 'Evidence to review', 'Assessed at', 'Loaded at', 'Counting rule'],
    columnWidths: [22, 18, 48, 40, 36, 28, 20, 23, 34, 36, 23, 25, 30, 25, 60, 28, 28, 28],
    rows,
  };
}
