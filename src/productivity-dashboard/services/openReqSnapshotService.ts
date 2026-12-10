import { supabase } from '../../lib/supabase';
import { boundedQuery } from './boundedQuery';

export interface OpenReqSnapshotSummary {
  id: string;
  captured_at: string;
  structure_revision: number | null;
  rule_version: string;
  record_count: number;
}

export interface OpenReqSnapshotRecord {
  reqId: string;
  title: string;
  status: string;
  remaining: number | null;
  activeApplications: number;
}

export function findWeekEarlierCapture(snapshots: OpenReqSnapshotSummary[], later: OpenReqSnapshotSummary | undefined): OpenReqSnapshotSummary | undefined {
  if (!later) return undefined;
  const target = Date.parse(later.captured_at) - 7 * 86400000;
  return snapshots.filter(snapshot => snapshot.rule_version === later.rule_version && Date.parse(snapshot.captured_at) <= target)
    .sort((first, second) => Date.parse(second.captured_at) - Date.parse(first.captured_at) || first.id.localeCompare(second.id))[0];
}

function snapshotObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function snapshotCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function snapshotText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 2000;
}

export function parseOpenReqSnapshotSummaries(value: unknown): OpenReqSnapshotSummary[] {
  if (!Array.isArray(value) || value.length > 365) throw new Error('Snapshot history has an unsupported format. Reload history or contact your administrator.');
  const seen = new Set<string>();
  return value.map(summary => {
    if (!snapshotObject(summary) || !snapshotText(summary.id) || seen.has(summary.id) || !snapshotText(summary.captured_at) || !Number.isFinite(Date.parse(summary.captured_at)) || !snapshotText(summary.rule_version) || !snapshotCount(summary.record_count) || summary.record_count > 10000 || (summary.structure_revision !== null && !snapshotCount(summary.structure_revision))) throw new Error('Snapshot history contains an invalid capture. Reload history or contact your administrator.');
    seen.add(summary.id);
    return { id: summary.id, captured_at: summary.captured_at, rule_version: summary.rule_version, structure_revision: summary.structure_revision as number | null, record_count: summary.record_count };
  }).sort((first, second) => Date.parse(second.captured_at) - Date.parse(first.captured_at) || first.id.localeCompare(second.id));
}

export function parseOpenReqSnapshotRecords(value: unknown): OpenReqSnapshotRecord[] {
  if (!Array.isArray(value) || value.length > 10000) throw new Error('Snapshot evidence has an unsupported format.');
  const seen = new Set<string>();
  return value.map(record => {
    if (!snapshotObject(record) || !snapshotText(record.reqId) || seen.has(record.reqId) || !snapshotText(record.title) || !snapshotText(record.status) || !snapshotCount(record.activeApplications) || (record.remaining !== null && !snapshotCount(record.remaining))) throw new Error('Snapshot evidence contains an invalid requisition. A comparison cannot be shown safely.');
    seen.add(record.reqId);
    return { reqId: record.reqId, title: record.title, status: record.status, remaining: record.remaining as number | null, activeApplications: record.activeApplications };
  });
}

export async function listOpenReqSnapshots(orgId: string): Promise<OpenReqSnapshotSummary[]> {
  if (!supabase) throw new Error('Connect a workspace to read snapshot history.');
  const { data, error } = await boundedQuery(supabase.rpc('list_open_req_snapshots', { p_org: orgId }), 'Load inventory snapshots');
  if (error) throw new Error('Snapshot history could not be loaded. Check the connection and Open Req Status database update.');
  return parseOpenReqSnapshotSummaries(data ?? []);
}

export async function captureOpenReqSnapshot(orgId: string): Promise<void> {
  if (!supabase) throw new Error('Connect a workspace to capture a snapshot.');
  const { data, error } = await boundedQuery(supabase.rpc('capture_open_req_snapshot', { p_org: orgId }), 'Capture inventory snapshot');
  if (error || !data) throw new Error(error?.code === '55000' ? 'Wait for sync to finish, or reload if a snapshot was just captured.' : error?.code === '54000' ? 'Snapshot size or retention limit reached. Ask an administrator to review retention.' : 'Snapshot capture was not confirmed. Reload history before retrying.');
}

export async function loadOpenReqSnapshotRecords(orgId: string, snapshotId: string): Promise<OpenReqSnapshotRecord[]> {
  if (!supabase) throw new Error('Connect a workspace to read a snapshot.');
  const { data, error } = await boundedQuery(supabase.from('open_req_snapshots').select('records').eq('organization_id', orgId).eq('id', snapshotId).single(), 'Read inventory snapshot');
  if (error || !Array.isArray(data?.records)) throw new Error('The snapshot is unavailable in this workspace.');
  return parseOpenReqSnapshotRecords(data.records);
}

export function compareOpenReqSnapshots(previous: OpenReqSnapshotRecord[], current: OpenReqSnapshotRecord[]) {
  const previousById = new Map(previous.map(record => [record.reqId, record]));
  const currentById = new Map(current.map(record => [record.reqId, record]));
  return {
    added: [...currentById.values()].filter(record => !previousById.has(record.reqId)),
    removed: [...previousById.values()].filter(record => !currentById.has(record.reqId)),
    changed: [...currentById.values()].filter(record => {
      const before = previousById.get(record.reqId);
      return before && (before.remaining !== record.remaining || before.activeApplications !== record.activeApplications || before.status !== record.status);
    }),
  };
}
