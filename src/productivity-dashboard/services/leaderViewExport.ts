/**
 * leaderViewExport — the open-roles list as a file.
 *
 * One row per role in the order the screen shows them (sorted, feeders under
 * their parents, grouped when the reader grouped them), every column the
 * table has plus the ones it folds into a cell: where the role stands and
 * why, the posting facts behind the R / L / i marks, the feeder links, the
 * recent fills. Names are whatever the pack carries, so a masked screen
 * exports masked names.
 *
 * Only the signed-in page offers this. The login-free shared page lists
 * roles and dates on purpose and offers no download; that policy is tested.
 */

import type { WorkBook } from 'xlsx';
import { saveAs } from 'file-saver';
import { arrayToCSV, downloadCSV } from './exportService';
import { headcountLabel } from './headcountKind';
import { loadWithChunkRetry } from '../utils/lazyWithRetry';
import { groupLeaderRoles, LEADER_ROLE_GROUP_OPTIONS, LEADER_STATUS_LABEL, POSTING_TRAFFIC_DAYS, type LeaderRoleGroupBy, type LeaderRoleRow, type LeaderViewPack } from './leaderViewService';

export type LeaderExportCell = string | number | Date | null;

export interface LeaderRolesExport {
  header: string[];
  rows: LeaderExportCell[][];
  /** Without an extension. */
  filename: string;
}

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function postedLabel(value: boolean | null): string {
  return value === null ? 'Unknown' : value ? 'Yes' : 'No';
}

/** The columns, then the rows, in screen order. */
export function leaderRolesExport(pack: LeaderViewPack, roles: LeaderRoleRow[], groupBy: LeaderRoleGroupBy): LeaderRolesExport {
  const grouped = groupBy !== 'none';
  const groupLabel = LEADER_ROLE_GROUP_OPTIONS.find(option => option.value === groupBy)?.label ?? 'Group';
  const header = [
    ...(grouped ? [groupLabel] : []),
    'Req', 'Title', 'Headcount', 'Headcount as recorded', 'Department', 'Hiring manager', 'Recruiter',
    'Status', 'Where it stands', 'Status detail',
    'Posted on careers page', 'Posted on careers page since', `LinkedIn applicants (last ${POSTING_TRAFFIC_DAYS} days)`, `Indeed applicants (last ${POSTING_TRAFFIC_DAYS} days)`,
    'Days open', 'Openings to fill',
    'Review', 'Screen', 'Interview', 'Offer', 'Unmapped stage', 'Active',
    'Last activity', 'Last activity type', 'Next step',
    'Possible feeder of', 'Possible feeder reqs behind', 'Hires (last 90 days)', 'Accepted, awaiting start',
  ];
  const rowOf = (role: LeaderRoleRow, group: string | null): LeaderExportCell[] => [
    ...(grouped ? [group] : []),
    role.reqNumber, role.title,
    role.headcount ? headcountLabel(role.headcount, role.headcountRecorded ?? null) : null, role.headcountRecorded ?? null,
    role.team || null, role.hiringManagerName || null, role.recruiterName || null,
    LEADER_STATUS_LABEL[role.status], role.furthest, role.statusDetail || null,
    postedLabel(role.posted.careers), role.posted.careersSince ?? null, role.posted.linkedin, role.posted.indeed,
    role.daysOpen, role.remaining,
    role.pipeline[0] ?? 0, role.pipeline[1] ?? 0, role.pipeline[2] ?? 0, role.pipeline[3] ?? 0, role.pipeline[4] ?? 0, role.active,
    role.lastActivity?.at ?? null, role.lastActivity?.label ?? null, role.nextAction || null,
    role.feederOf?.reqNumber ?? null, role.feederReqIds.length, role.recentHires, role.acceptedAwaitingStart,
  ];
  const rows: LeaderExportCell[][] = grouped
    ? groupLeaderRoles(roles, groupBy).flatMap(group => group.roles.map(role => rowOf(role, group.label)))
    : roles.map(role => rowOf(role, null));
  const scope = pack.scope.leaderName ? slug(pack.scope.leaderName) : 'all';
  return { header, rows, filename: `open-roles-${scope}-${day(pack.asOf)}` };
}

const csvCell = (cell: LeaderExportCell): string | number | null => (cell instanceof Date ? day(cell) : cell);

export function leaderRolesCsv(data: LeaderRolesExport): string {
  return arrayToCSV(data.header, data.rows.map(row => row.map(csvCell)));
}

export function downloadLeaderRolesCsv(data: LeaderRolesExport): void {
  downloadCSV(leaderRolesCsv(data), `${data.filename}.csv`);
}

/**
 * The Excel library loads only when a workbook is made: the report renders
 * without it. A tab left open across a deploy reloads once for the new chunk
 * (loadWithChunkRetry); any other failure rejects, and the button says so.
 */
const loadXlsx = () => loadWithChunkRetry(() => import(/* webpackChunkName: "xlsx" */ 'xlsx'), 'xlsx');

export async function leaderRolesWorkbook(data: LeaderRolesExport): Promise<WorkBook> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([data.header, ...data.rows], { cellDates: true, dateNF: 'yyyy-mm-dd' });
  ws['!cols'] = data.header.map((label, i) => ({ wch: Math.min(48, Math.max(label.length, ...data.rows.map(row => String(row[i] ?? '').length)) + 2) }));
  XLSX.utils.book_append_sheet(wb, ws, 'Open roles');
  return wb;
}

export async function downloadLeaderRolesXlsx(data: LeaderRolesExport): Promise<void> {
  const XLSX = await loadXlsx();
  const buffer = XLSX.write(await leaderRolesWorkbook(data), { bookType: 'xlsx', type: 'array', cellDates: true });
  saveAs(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${data.filename}.xlsx`);
}
