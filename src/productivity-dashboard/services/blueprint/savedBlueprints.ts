/**
 * Saved Hiring Blueprints (migration 130). Every member of the organization
 * sees them (owner, 2026-10-22); the author or an admin renames, links or
 * deletes one. A saved blueprint keeps the page's inputs, so it reopens on
 * today's data, and a frozen summary, so plan vs actual compares against
 * the plan as it was when saved.
 */

import { supabase } from '../../../lib/supabase';
import { boundedQuery } from '../boundedQuery';
import { sanitizeBlueprintSummary } from '../../../shared/reportSharePolicy';
import type { BlueprintSummary } from '../../../shared/blueprintSummary';
import type { RoleProfile } from '../../types/forecastingTypes';
import type { BlueprintConfidence, BlueprintEdits } from './blueprintPlan';

export interface SavedBlueprintParams {
  profile: RoleProfile;
  hires: number;
  target: string | null;
  confidence: BlueprintConfidence;
  edits: BlueprintEdits;
}

export interface SavedBlueprint {
  id: string;
  name: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  params: SavedBlueprintParams;
  summary: BlueprintSummary;
  reqId: string | null;
  linkedAt: Date | null;
}

type Row = Record<string, unknown>;
const COLUMNS = 'id, name, created_by, created_at, updated_at, params, summary, req_id, linked_at';

function cleanEdits(value: unknown): BlueprintEdits {
  const row = value && typeof value === 'object' ? value as Row : {};
  const numbers = (v: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (v && typeof v === 'object') for (const [k, n] of Object.entries(v as Row)) if (typeof n === 'number' && Number.isFinite(n)) out[k] = n;
    return out;
  };
  return { rates: numbers(row.rates), gaps: numbers(row.gaps) };
}

export function paramsFromRow(value: unknown): SavedBlueprintParams {
  const row = value && typeof value === 'object' ? value as Row : {};
  const p = row.profile && typeof row.profile === 'object' ? row.profile as Row : {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const conf = row.confidence === 50 || row.confidence === 90 ? row.confidence : 75;
  return {
    profile: { function: str(p.function), level: str(p.level), jobFamily: str(p.jobFamily), locationType: str(p.locationType), hiringManagerId: str(p.hiringManagerId) || undefined },
    hires: typeof row.hires === 'number' && row.hires >= 1 ? Math.floor(row.hires) : 1,
    target: typeof row.target === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.target) ? row.target : null,
    confidence: conf,
    edits: cleanEdits(row.edits),
  };
}

function fromRow(row: Row): SavedBlueprint | null {
  let summary: BlueprintSummary;
  try { summary = sanitizeBlueprintSummary(row.summary); } catch { return null; }
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    createdBy: String(row.created_by ?? ''),
    createdAt: new Date(String(row.created_at)),
    updatedAt: new Date(String(row.updated_at)),
    params: paramsFromRow(row.params),
    summary,
    reqId: typeof row.req_id === 'string' && row.req_id ? row.req_id : null,
    linkedAt: row.linked_at ? new Date(String(row.linked_at)) : null,
  };
}

/** The organization's saved blueprints, newest first. */
export async function listSavedBlueprints(orgId: string): Promise<SavedBlueprint[]> {
  if (!supabase) return [];
  const { data, error } = await boundedQuery(
    supabase.from('role_blueprints').select(COLUMNS).eq('organization_id', orgId).order('created_at', { ascending: false }).limit(200),
    'Reading saved blueprints',
    15000,
  );
  if (error) throw error;
  return ((data ?? []) as Row[]).map(fromRow).filter((b): b is SavedBlueprint => b !== null);
}

export async function saveBlueprint(input: { orgId: string; userId: string; name: string; params: SavedBlueprintParams; summary: BlueprintSummary }): Promise<SavedBlueprint> {
  if (!supabase) throw new Error('Not connected');
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new Error('Give the blueprint a name');
  const { data, error } = await supabase
    .from('role_blueprints')
    .insert({ organization_id: input.orgId, created_by: input.userId, name, params: input.params, summary: sanitizeBlueprintSummary(input.summary) })
    .select(COLUMNS)
    .single();
  if (error) throw new Error(error.message || 'Could not save the blueprint');
  const saved = fromRow(data as Row);
  if (!saved) throw new Error('Could not save the blueprint');
  return saved;
}

/** Link a saved blueprint to the req it became (by hand, D8), or unlink it with null. */
export async function linkBlueprintToReq(id: string, reqId: string | null): Promise<void> {
  if (!supabase) throw new Error('Not connected');
  const now = new Date().toISOString();
  const { error } = await supabase.from('role_blueprints').update({ req_id: reqId, linked_at: reqId ? now : null, updated_at: now }).eq('id', id);
  if (error) throw new Error(error.message || 'Could not link the blueprint');
}

export async function deleteSavedBlueprint(id: string): Promise<void> {
  if (!supabase) throw new Error('Not connected');
  const { error } = await supabase.from('role_blueprints').delete().eq('id', id);
  if (error) throw new Error(error.message || 'Could not delete the blueprint');
}
