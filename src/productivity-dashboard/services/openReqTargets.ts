import { supabase } from '../../lib/supabase';
import { boundedQuery } from './boundedQuery';
import type { Requisition } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import { DEFAULT_PIPELINE_BENCHMARKS } from '../types/pipelineTypes';

export interface ReqTargetVersion { req_id: string; revision: number; target_date: string | null; updated_at: string; updated_by: string }
/**
 * 'Loading' / 'Not loaded': the shared targets are being read, or the read
 * failed. Never the same as no target, and never editable blind over a target
 * that may already exist.
 */
export interface ReqTarget { date: string | null; source: 'Shared override' | 'Source target' | 'TTF SLA' | 'Unavailable' | 'Loading' | 'Not loaded'; days?: number }
export const calendarDate = (date: Date): string => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export const validTargetDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= '2000-01-01' && value <= '2200-12-31' && calendarDate(new Date(`${value}T12:00:00`)) === value;
export function resolveReqTarget(req: Requisition, config: DashboardConfig, override?: ReqTargetVersion): ReqTarget {
  if (override?.target_date && validTargetDate(override.target_date)) return { date: override.target_date, source: 'Shared override' };
  // The ATS target is a date-only value stored as UTC midnight (dbService.toDbDateOnly),
  // so its day is read in UTC. Local parts would show the day before in the Americas.
  if (req.target_start_date && Number.isFinite(req.target_start_date.getTime())) return { date: req.target_start_date.toISOString().slice(0, 10), source: 'Source target' };
  const configured = config.pipelineBenchmarks?.targetTotalTTF;
  const days = Number.isFinite(configured) && configured! > 0 ? Math.ceil(configured!) : DEFAULT_PIPELINE_BENCHMARKS.targetTotalTTF;
  if (!req.opened_at || !Number.isFinite(req.opened_at.getTime())) return { date: null, source: 'Unavailable' };
  const target = new Date(req.opened_at); target.setDate(target.getDate() + days);
  return { date: calendarDate(target), source: 'TTF SLA', days };
}
function version(value: unknown): ReqTargetVersion {
  const result = value as ReqTargetVersion;
  if (!result || typeof result.req_id !== 'string' || !Number.isSafeInteger(result.revision) || result.revision < 1 || (result.target_date !== null && !validTargetDate(result.target_date)) || !Number.isFinite(Date.parse(result.updated_at)) || typeof result.updated_by !== 'string') throw new Error('The saved target could not be verified. Reload before editing.');
  return result;
}
export async function loadReqTargets(orgId: string, reqIds: string[]): Promise<ReqTargetVersion[]> {
  if (!supabase) throw new Error('Connect a workspace to load shared targets.');
  const result: ReqTargetVersion[] = [];
  for (let offset = 0; offset < reqIds.length; offset += 500) {
    const { data, error } = await boundedQuery(supabase.rpc('read_open_req_targets', { p_org: orgId, p_req_ids: reqIds.slice(offset, offset + 500) }), 'Load shared targets');
    if (error) throw new Error(['PGRST202', '42P01'].includes(error.code) ? 'Shared targets need database update 069. No target changes have been saved.' : 'Shared targets could not be verified. Check your connection and retry.');
    if (!Array.isArray(data)) throw new Error('The server did not return shared targets.');
    result.push(...data.map(version));
  }
  return result;
}
export async function saveReqTarget(orgId: string, reqId: string, revision: number, date: string | null): Promise<ReqTargetVersion> {
  if (!supabase || (date !== null && !validTargetDate(date))) throw new Error('Choose a valid calendar date.');
  const { data, error } = await boundedQuery(supabase.rpc('save_open_req_target', { p_org: orgId, p_req_id: reqId, p_expected_revision: revision, p_target_date: date }), 'Save shared target');
  if (error) throw new Error(error.code === '40001' ? 'Someone changed this target. Close and reopen it to review the latest value before saving.' : 'Save was not confirmed. Reload the target before retrying.');
  return version(data);
}
