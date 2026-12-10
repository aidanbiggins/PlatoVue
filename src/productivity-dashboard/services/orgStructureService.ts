import { supabase } from '../../lib/supabase';
import { boundedQuery } from './boundedQuery';
import { validateOrgPayload } from './orgStructureParser';
import type { OrgStructurePayload, OrgStructureVersion } from '../types/orgStructure';

function structureVersion(data: unknown): OrgStructureVersion {
  const version = data as OrgStructureVersion | null;
  if (!version || typeof version !== 'object' || !Number.isSafeInteger(version.revision) || version.revision < 1
    || typeof version.published_at !== 'string' || !Number.isFinite(Date.parse(version.published_at))
    || typeof version.published_by !== 'string' || !version.published_by
    || validateOrgPayload(version.payload).length) throw new Error('The saved organization structure is invalid. Reload and ask an administrator to review it.');
  return version;
}

export async function loadOrgStructure(organizationId: string): Promise<OrgStructureVersion | null> {
  if (!supabase) throw new Error('Connect a workspace before loading organization structure.');
  const { data, error } = await boundedQuery(supabase.rpc('read_org_structure', { p_org: organizationId }), 'Load organization structure');
  if (error) {
    if (['PGRST202', 'PGRST205', '42P01', '42883'].includes(error.code)) throw new Error('Org Structure is not installed in this workspace’s database yet. An administrator must apply the Org Structure database update (migration 064) before publishing. Your unmatched people are not the blocker.');
    if (['42501', 'PGRST301', 'PGRST302'].includes(error.code)) throw new Error('Your current sign-in could not read this workspace’s reporting structure. Sign in again or ask an administrator to verify your access.');
    throw new Error('Organization structure could not be loaded. Check the connection and retry loading the published version.');
  }
  if (!data) return null;
  return structureVersion(data);
}

export async function publishOrgStructure(organizationId: string, expectedRevision: number, payload: OrgStructurePayload): Promise<OrgStructureVersion> {
  if (!supabase) throw new Error('Connect a workspace before publishing organization structure.');
  const errors = validateOrgPayload(payload);
  if (errors.length) throw new Error(errors[0]);
  const { data, error } = await boundedQuery(supabase.rpc('publish_org_structure', {
    p_org: organizationId, p_expected_revision: expectedRevision, p_payload: payload,
  }), 'Publish organization structure');
  if (error) {
    if (error.code === '40001') throw new Error('Another administrator published a newer structure. Reload and review your changes before publishing again.');
    throw new Error('The structure was not confirmed as published. Reload to check the current version before retrying.');
  }
  if (!data || typeof data !== 'object') throw new Error('The server did not confirm publication. Reload before retrying.');
  return structureVersion(data);
}
