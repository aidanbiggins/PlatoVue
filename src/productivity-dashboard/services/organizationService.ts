// Organization Service
// Handles all organization-related operations: CRUD, memberships, invites

import { supabase } from '../../lib/supabase';
import {
  Organization,
  OrganizationMembership,
  OrganizationInvite,
  CreateOrganizationInput,
  UpdateOrganizationInput,
  InviteMemberInput
} from '../types/auth';
// dbService is loaded only when an organization is deleted: the sign-in check
// imports this module, and dbService would otherwise ride into the public page's bundle.
import type { ClearProgressCallback } from './dbService';

// ============================================
// Organization CRUD
// ============================================

/**
 * Generate URL-safe slug from name (client-side fallback)
 */
function generateSlugClientSide(name: string): string {
  let slug = name.toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  if (!slug) slug = 'org';

  // Add timestamp suffix for uniqueness (simple approach for fallback)
  return `${slug}-${Date.now().toString(36)}`;
}

/**
 * Create a new organization with the signed-in user as its admin.
 *
 * One path only: the create_organization RPC. Since migration 104 it creates
 * the organization for auth.uid() alone (creator_id must be the caller), and a
 * direct insert must name the caller too. The old fallback (a direct insert
 * after a 15 s timeout) could create a second organization while the first
 * call was still finishing, so it is gone. Logs carry no name, email or id.
 */
export async function createOrganization(
  input: CreateOrganizationInput,
  userId: string
): Promise<Organization> {
  if (!supabase) {
    throw new Error('Supabase not configured');
  }
  if (!userId) {
    throw new Error('Not authenticated. Please log in.');
  }

  const slug = generateSlugClientSide(input.name);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('Creating the organization is taking too long. Refresh the page to see whether it was created before trying again.')),
      15000
    );
  });
  let rpcResult: { data: unknown; error: { message: string; code?: string } | null };
  try {
    rpcResult = await Promise.race([
      supabase.rpc('create_organization', { org_name: input.name, org_slug: slug, creator_id: userId }),
      timeout,
    ]) as typeof rpcResult;
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (rpcResult.error) {
    console.error('[OrgService] create_organization failed:', rpcResult.error.code ?? 'no code');
    throw new Error(`Failed to create organization: ${rpcResult.error.message}`);
  }
  const newOrgId = typeof rpcResult.data === 'string' ? rpcResult.data : null;
  if (!newOrgId) {
    throw new Error('Failed to create organization: no ID returned');
  }

  // Read it back, retrying briefly: the membership row that makes it visible
  // under RLS can lag the RPC's return by a moment.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, attempt * 200 + 100));
    const result = await supabase
      .from('organizations')
      .select('*')
      .eq('id', newOrgId)
      .single();
    if (!result.error && result.data) return result.data as Organization;
  }

  // Created, but not readable yet: hand back what we know.
  return {
    id: newOrgId,
    name: input.name,
    slug,
    created_by: userId,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    deleted_at: null
  } as Organization;
}

/**
 * Get organization by ID
 */
export async function getOrganization(orgId: string): Promise<Organization | null> {
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('organizations')
    .select('*')
    .eq('id', orgId)
    .is('deleted_at', null)
    .single();

  if (error) {
    if (error.code === 'PGRST116') return null; // Not found
    throw error;
  }
  return data as Organization;
}

/**
 * Get organization by slug
 */
export async function getOrganizationBySlug(slug: string): Promise<Organization | null> {
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('organizations')
    .select('*')
    .eq('slug', slug)
    .is('deleted_at', null)
    .single();

  if (error) {
    if (error.code === 'PGRST116') return null;
    throw error;
  }
  return data as Organization;
}

/**
 * Update organization details
 */
export async function updateOrganization(
  orgId: string,
  input: UpdateOrganizationInput
): Promise<Organization> {
  if (!supabase) throw new Error('Supabase not configured');

  // RLS refuses a write the caller may not make by matching zero rows. With
  // .single() that surfaced as PGRST116 ("JSON object requested, multiple (or
  // no) rows returned") in the settings banner; say what actually happened.
  const { data, error } = await supabase
    .from('organizations')
    .update(input)
    .eq('id', orgId)
    .select('*');

  if (error) throw error;
  if (!data || data.length === 0) throw new Error(ORG_WRITE_DENIED);
  return data[0] as Organization;
}

/**
 * Soft-delete organization (sets deleted_at timestamp)
 */
export async function deleteOrganization(orgId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');

  const { data, error } = await supabase
    .from('organizations')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', orgId)
    .select('id');

  if (error) throw error;
  if (!data || data.length === 0) throw new Error(ORG_WRITE_DENIED);
}

/**
 * Delete an organization and ALL its data.
 * Orchestrates: deleteAllOrgData (wipes 11 tables) → deleteOrganization (soft-delete).
 */
export async function deleteOrganizationWithData(
  orgId: string,
  onProgress?: ClearProgressCallback
): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  if (!orgId) throw new Error('Organization ID is required');

  console.log('[OrgService] deleteOrganizationWithData starting for:', orgId);

  // Step 1: Delete all org-scoped data
  const { deleteAllOrgData } = await import('./dbService');
  await deleteAllOrgData(orgId, onProgress);

  // Step 2: Soft-delete the org record
  await deleteOrganization(orgId);

  console.log('[OrgService] Organization fully deleted:', orgId);
}

// ============================================
// Membership Operations
// ============================================

/**
 * Get all memberships for a user (with org details)
 */
export async function getUserMemberships(userId: string): Promise<OrganizationMembership[]> {
  console.log('[OrgService] getUserMemberships called for:', userId);
  if (!supabase) {
    console.log('[OrgService] No supabase client');
    return [];
  }

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    console.log('[OrgService] Querying organization_members...');

    // Add timeout to prevent hanging indefinitely (must be shorter than auth timeout)
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error('organization_members query timeout')), 5000);
    });

    const queryPromise = supabase
      .from('organization_members')
      .select(`
        id,
        organization_id,
        user_id,
        role,
        created_at,
        organization:organizations (
          id,
          name,
          slug,
          created_at,
          created_by,
          deleted_at
        )
      `)
      .eq('user_id', userId);

    const { data, error } = await Promise.race([queryPromise, timeoutPromise]) as any;

    console.log('[OrgService] Query complete. Error:', error, 'Data:', data?.length ?? 0, 'rows');
    if (error) throw error;

    // Filter out memberships for deleted orgs and transform
    return (data || [])
      .filter((m: any) => m.organization && !m.organization.deleted_at)
      .map((m: any) => ({
        id: m.id,
        organization_id: m.organization_id,
        organization: m.organization,
        user_id: m.user_id,
        role: m.role,
        created_at: m.created_at
      }));
  } catch (err) {
    console.error('[OrgService] getUserMemberships error:', err);
    throw err;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

/**
 * Get all members of an organization
 */
export async function getOrganizationMembers(orgId: string): Promise<OrganizationMembership[]> {
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('organization_members')
    .select(`
      id,
      organization_id,
      user_id,
      role,
      created_at
    `)
    .eq('organization_id', orgId);

  if (error) throw error;

  return data as OrganizationMembership[];
}

// RLS rejects a write the caller is not allowed to make by matching zero rows,
// not by raising an error. Every membership/invite write therefore asks for the
// affected rows back and treats an empty result as a refusal — otherwise the UI
// reports success for a write the server never made.
const MEMBER_WRITE_DENIED =
  'You do not have permission to change members of this organization.';
const INVITE_WRITE_DENIED =
  'You do not have permission to change invites for this organization.';
const ORG_WRITE_DENIED =
  'You do not have permission to change this organization.';

/**
 * Update a member's role
 */
export async function updateMemberRole(
  memberId: string,
  role: 'admin' | 'member'
): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');

  const { data, error } = await supabase
    .from('organization_members')
    .update({ role })
    .eq('id', memberId)
    .select('id');

  if (error) throw error;
  if (!data || data.length === 0) throw new Error(MEMBER_WRITE_DENIED);
}

/**
 * Remove a member from an organization
 */
export async function removeMember(memberId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');

  const { data, error } = await supabase
    .from('organization_members')
    .delete()
    .eq('id', memberId)
    .select('id');

  if (error) throw error;
  if (!data || data.length === 0) throw new Error(MEMBER_WRITE_DENIED);
}

// ============================================
// Invite Operations
// ============================================

/**
 * Generate a secure random token for invites
 */
function generateInviteToken(): string {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Create an invite for a user to join an organization
 */
export async function createInvite(
  orgId: string,
  input: InviteMemberInput,
  invitedBy: string
): Promise<OrganizationInvite> {
  if (!supabase) throw new Error('Supabase not configured');

  const token = generateInviteToken();
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7); // 7 day expiry

  const { data, error } = await supabase
    .from('organization_invites')
    .insert({
      organization_id: orgId,
      email: input.email.toLowerCase(),
      role: input.role,
      token,
      invited_by: invitedBy,
      expires_at: expiresAt.toISOString(),
      // What a member invitee may see, set before the invite exists anywhere:
      // accepting copies it into member_access in the same step (129).
      ...(input.role === 'member' && input.access ? input.access : {}),
    })
    .select()
    .single();

  if (error) throw error;
  return data as OrganizationInvite;
}

/**
 * Get pending invites for an organization
 */
export async function getOrganizationInvites(orgId: string): Promise<OrganizationInvite[]> {
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('organization_invites')
    .select('*')
    .eq('organization_id', orgId)
    .is('accepted_at', null)
    .gt('expires_at', new Date().toISOString());

  if (error) throw error;
  return data as OrganizationInvite[];
}

/**
 * Get invite by token
 */
export async function getInviteByToken(token: string): Promise<OrganizationInvite | null> {
  if (!supabase) return null;

  const { data, error } = await supabase
    .from('organization_invites')
    .select(`
      *,
      organization:organizations (*)
    `)
    .eq('token', token)
    .is('accepted_at', null)
    .gt('expires_at', new Date().toISOString())
    .single();

  if (error) {
    if (error.code === 'PGRST116') return null;
    throw error;
  }
  return data as OrganizationInvite;
}

/**
 * Get pending invites for a user's email
 */
export async function getInvitesForEmail(email: string): Promise<OrganizationInvite[]> {
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('organization_invites')
    .select(`
      *,
      organization:organizations (*)
    `)
    .eq('email', email.toLowerCase())
    .is('accepted_at', null)
    .gt('expires_at', new Date().toISOString());

  if (error) throw error;
  return data as OrganizationInvite[];
}

/**
 * Accept an invite and add user to organization
 * Uses SECURITY DEFINER RPC function to bypass RLS
 */
export async function acceptInvite(token: string, userId: string): Promise<OrganizationMembership> {
  if (!supabase) throw new Error('Supabase not configured');

  // Do NOT read organization_invites first: the invitee is not a member of the
  // org yet, and org_invites_select is member-scoped, so the read returns
  // nothing and would fail every genuine acceptance. The SECURITY DEFINER RPC
  // is the only path that works — it validates the token, the expiry and the
  // invited email address server-side. There is no client-side fallback:
  // organization_members INSERT is admin-only under RLS.
  const { data: membershipId, error: rpcError } = await supabase.rpc('accept_organization_invite', {
    invite_token: token,
    accepting_user_id: userId
  });

  if (rpcError) {
    console.error('[OrgService] accept_organization_invite failed:', rpcError.message);
    // Surface the server's own reason ("already a member", "invite not found or
    // expired", "sent to a different email address") so the UI can show it.
    throw new Error(rpcError.message || 'Failed to accept invite');
  }

  // Fetch the full membership with org details
  const memberships = await getUserMemberships(userId);
  const newMembership = memberships.find(m => m.id === membershipId);

  if (!newMembership) {
    throw new Error('You joined the organization, but loading it failed. Please refresh.');
  }
  return newMembership;
}

/**
 * Delete/cancel an invite
 */
export async function deleteInvite(inviteId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');

  const { data, error } = await supabase
    .from('organization_invites')
    .delete()
    .eq('id', inviteId)
    .select('id');

  if (error) throw error;
  if (!data || data.length === 0) throw new Error(INVITE_WRITE_DENIED);
}

// ============================================
// Super Admin Operations
// ============================================

/**
 * Check if a user is a super admin
 */
export async function checkIsSuperAdmin(userId: string): Promise<boolean> {
  console.log('[OrgService] checkIsSuperAdmin called for:', userId);
  if (!supabase) {
    console.log('[OrgService] No supabase client');
    return false;
  }

  try {
    console.log('[OrgService] Querying super_admins...');

    // Add timeout to prevent hanging indefinitely
    // Must be shorter than auth loading timeout (10s) to avoid race conditions
    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('super_admins query timeout')), 5000);
    });

    // maybeSingle: a non-admin has no row, and .single() turns that into a
    // 406 error on every load (five red console errors for every user).
    const queryPromise = supabase
      .from('super_admins')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle();

    const { data, error } = await Promise.race([queryPromise, timeoutPromise]) as any;

    console.log('[OrgService] super_admins query complete. Error:', error, 'Data:', data);
    if (error) return false;
    return !!data;
  } catch (err) {
    console.error('[OrgService] checkIsSuperAdmin error:', err);
    return false;
  }
}

/**
 * Get all organizations (super admin only)
 */
export async function getAllOrganizations(): Promise<Organization[]> {
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('organizations')
    .select('*')
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data as Organization[];
}

/**
 * Add a super admin
 * Uses seed_super_admin RPC function to bypass RLS for initial seeding
 */
export async function addSuperAdmin(userId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');

  // Use the SECURITY DEFINER RPC function to bypass RLS
  // This allows the first super admin to be seeded
  const { error } = await supabase.rpc('seed_super_admin', {
    target_user_id: userId
  });

  if (error) {
    // Fallback to direct insert for backwards compatibility
    const { error: insertError } = await supabase
      .from('super_admins')
      .insert({ user_id: userId });

    if (insertError) throw insertError;
  }
}

/**
 * Remove a super admin (super admin only)
 */
export async function removeSuperAdmin(userId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');

  const { error } = await supabase
    .from('super_admins')
    .delete()
    .eq('user_id', userId);

  if (error) throw error;
}

// ============================================
// Utility Functions
// ============================================

/**
 * Generate invite URL
 */
/**
 * The host invite links point at. An admin may be on www.platovue.com or a
 * preview deployment when they copy a link, but sign-in redirects are only
 * allowed back to the app host, so the link must always name it. Local and
 * preview hosts keep their own origin so the flow can be tested there.
 */
export const APP_ORIGIN = 'https://app.platovue.com';

export function getInviteUrl(token: string): string {
  const origin = window.location.origin;
  const host = window.location.hostname;
  const isLocalOrPreview = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.vercel.app');
  return `${isLocalOrPreview ? origin : APP_ORIGIN}/invite/${token}`;
}

/** What the invitee is allowed to see about an invite (migration 053). */
export interface InvitePreview {
  organization_id: string;
  organization_name: string;
  role: 'admin' | 'member';
  email: string;
  expires_at: string;
  /** Set when this invite was already accepted (migration 056). */
  accepted_at?: string | null;
}

/**
 * Details of an unexpired, unaccepted invite addressed to the signed-in user.
 * Null when the token is unknown, used, expired, or sent to another address —
 * only accept_organization_invite can say which.
 */
export async function getInvitePreview(token: string): Promise<InvitePreview | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('invite_preview', { invite_token: token });
  if (error) {
    console.warn('[OrgService] invite_preview failed:', error.message);
    return null;
  }
  const row = Array.isArray(data) ? data[0] : data;
  return row ? (row as InvitePreview) : null;
}

/**
 * What an invite link can tell the person holding it, signed in or not
 * (migration 084): the organization, who sent it, the invited email, and
 * whether an account exists for that email and how it signs in.
 */
export interface InviteWelcome {
  status: 'open' | 'accepted' | 'expired';
  organization_id: string;
  organization_name: string;
  role: 'admin' | 'member';
  invited_email: string;
  invited_by_name: string | null;
  expires_at: string;
  account_exists: boolean;
  signs_in_with_google: boolean;
  signs_in_with_password: boolean;
  already_member: boolean;
  other_organizations: number;
}

/** Null when the token matches no invite (or the organization was deleted). Throws when the lookup itself failed. */
export async function getInviteWelcome(token: string): Promise<InviteWelcome | null> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.rpc('invite_welcome', { invite_token: token });
  if (error) throw new Error(error.message || 'Could not read the invite');
  const row = Array.isArray(data) ? data[0] : data;
  return row ? (row as InviteWelcome) : null;
}

/** An open invite for the signed-in user to an org they are not yet in. */
export interface PendingInvite {
  id: string;
  token: string;
  organization_id: string;
  organization_name: string;
  role: 'admin' | 'member';
  expires_at: string;
}

/**
 * Every open invite addressed to the signed-in user's email for organizations
 * they do not belong to yet (migration 053). Empty on any failure.
 */
export async function getMyPendingInvites(): Promise<PendingInvite[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('my_pending_invites');
  if (error) {
    console.warn('[OrgService] my_pending_invites failed:', error.message);
    return [];
  }
  return (data ?? []) as PendingInvite[];
}

/**
 * Check if user has any org memberships
 */
export async function hasAnyMembership(userId: string): Promise<boolean> {
  const memberships = await getUserMemberships(userId);
  return memberships.length > 0;
}

/** Members of an organization with their sign-in email; admins only (migration 056). */
export async function getOrgMemberEmails(orgId: string): Promise<Map<string, string>> {
  if (!supabase) return new Map();
  const { data, error } = await supabase.rpc('get_org_members', { p_org_id: orgId });
  if (error) {
    console.warn('[OrgService] get_org_members failed:', error.message);
    return new Map();
  }
  const out = new Map<string, string>();
  for (const row of (data ?? []) as Array<{ user_id: string; email: string | null }>) {
    if (row.email) out.set(row.user_id, row.email);
  }
  return out;
}

// ============================================
// Candidate names: the permission, the ingest switch and the audit
// (migration 080; docs/candidate-names-design-2026-09-22.md D3, D4, D13)
// ============================================

// The RPCs raise 42501 for anyone but an org admin, and PostgREST wraps the
// message. Rethrow the message alone: `details` / `hint` never reach a log or
// a banner (D8).
function rpcFailure(error: { message?: string } | null, fallback: string): Error {
  return new Error(error?.message || fallback);
}

/** One row of organization_member_permissions. */
export interface CandidateNamePermissionRow {
  permission: string;
  user_id: string;
  granted_by: string;
  granted_at: string;
}

/** Let a member of the organization see candidate names (org admins only). */
export async function grantCandidateNames(orgId: string, userId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.rpc('grant_candidate_names_permission', { p_org: orgId, p_user: userId });
  if (error) throw rpcFailure(error, 'Failed to grant candidate name access');
}

/** How much of a candidate's name a member may see. */
export type CandidateNameLevel = 'none' | 'initials' | 'full';

/** The level a permission row grants. */
export function candidateNameLevelOf(permission: string | null | undefined): CandidateNameLevel {
  return permission === 'candidate_names.view' ? 'full' : permission === 'candidate_names.initials' ? 'initials' : 'none';
}

/** Set how much of a candidate's name a member sees: nothing, initials, or the full name (org admins only). */
export async function setCandidateNamesLevel(orgId: string, userId: string, level: CandidateNameLevel): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.rpc('set_candidate_names_permission', { p_org: orgId, p_user: userId, p_level: level });
  if (error) throw rpcFailure(error, 'Failed to change candidate name access');
}

/** Take candidate name access away from a member (org admins only). */
export async function revokeCandidateNames(orgId: string, userId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.rpc('revoke_candidate_names_permission', { p_org: orgId, p_user: userId });
  if (error) throw rpcFailure(error, 'Failed to revoke candidate name access');
}

/**
 * Every explicit grant in the organization. RLS returns an admin every row
 * of their org and a member only their own.
 */
export async function listCandidateNamePermissions(orgId: string): Promise<CandidateNamePermissionRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('organization_member_permissions')
    .select('permission, user_id, granted_by, granted_at')
    .eq('organization_id', orgId);
  if (error) throw rpcFailure(error, 'Failed to load candidate name permissions');
  return (data ?? []) as CandidateNamePermissionRow[];
}

export type CandidateNamesAuditAction =
  | 'read' | 'read_denied' | 'grant' | 'revoke' | 'ingest' | 'ingest_enabled' | 'ingest_disabled'
  | 'migrate' | 'anonymize' | 'delete' | 'rotate';

/** One row of candidate_name_access_log, as candidate_names_audit returns it. */
export interface CandidateNamesAuditRow {
  id: number;
  organization_id: string;
  /** Null for the scheduled sync and other user-less writers. */
  user_id: string | null;
  action: CandidateNamesAuditAction;
  target_user_id: string | null;
  person_keys: string[] | null;
  requested: number | null;
  returned: number | null;
  reason: string | null;
  at: string;
}

/** The organization's name-access log, newest first (org admins only). */
export async function getCandidateNamesAudit(orgId: string, days = 30): Promise<CandidateNamesAuditRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('candidate_names_audit', { p_org: orgId, p_days: days });
  if (error) throw rpcFailure(error, 'Failed to load the candidate name access log');
  return (data ?? []) as CandidateNamesAuditRow[];
}

/** The Greenhouse ingest switch and who last moved it. */
export interface CandidateNamesIngest {
  enabled: boolean;
  changedBy: string | null;
  changedAt: string | null;
}

/** Null when the organization has no Greenhouse integration row. */
export async function getCandidateNamesIngest(orgId: string): Promise<CandidateNamesIngest | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('gh_integrations')
    .select('names_ingest_enabled, names_ingest_changed_by, names_ingest_changed_at')
    .eq('organization_id', orgId)
    .maybeSingle();
  if (error) throw rpcFailure(error, 'Failed to load the candidate name ingest setting');
  if (!data) return null;
  const row = data as { names_ingest_enabled?: boolean | null; names_ingest_changed_by?: string | null; names_ingest_changed_at?: string | null };
  return {
    enabled: row.names_ingest_enabled === true,
    changedBy: row.names_ingest_changed_by ?? null,
    changedAt: row.names_ingest_changed_at ?? null,
  };
}

/**
 * Turn the scheduled sync's name ingestion on or off (org admins only). The
 * columns are writable only through this RPC; enabling restarts the next
 * candidates pass from the beginning.
 */
export async function setCandidateNamesIngest(orgId: string, enabled: boolean): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.rpc('set_candidate_names_ingest', { p_org: orgId, p_enabled: enabled });
  if (error) throw rpcFailure(error, 'Failed to change candidate name ingestion');
}

/** Whether AI connections (the MCP server) see recruiter and hiring manager names. Off when the column is not there yet (migration 113). */
export async function getMcpShowPeopleNames(orgId: string): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase
    .from('organizations')
    .select('mcp_show_people_names')
    .eq('id', orgId)
    .maybeSingle();
  if (error) {
    if (error.code === '42703') return false; // migration 113 not applied yet
    throw error;
  }
  return (data as { mcp_show_people_names?: boolean } | null)?.mcp_show_people_names === true;
}

/** Org admins only. Candidate names are never shared whatever this says. */
export async function setMcpShowPeopleNames(orgId: string, enabled: boolean): Promise<void> {
  if (!supabase) throw new Error('Supabase not configured');
  const { error } = await supabase.rpc('set_mcp_show_people_names', { p_org: orgId, p_enabled: enabled });
  if (error) throw rpcFailure(error, 'Failed to change people names for AI connections');
}
