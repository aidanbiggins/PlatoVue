// memberAccessService
//
// What a member may see in the app (migration 121): the pages they may open,
// master filters locked for them, and whether offer pay is hidden. No row is
// full access; admins are never restricted.
//
// Enforced in the app only, by the owner's choice (2026-10-14): a restricted
// member's browser still receives the organization's rows, as every member's
// does. These rules decide what the app draws.

import { supabase } from '../../lib/supabase';
import { boundedQuery } from './boundedQuery';
import type { Candidate } from '../types/entities';
import type { MetricFilters } from '../types/metrics';
import { HM_TEAM_SCOPE, LOCKABLE_FILTERS, followsHiringManagerTeam, hasLockedFilters, type LockableFilter, type LockedFilters, type MemberAccess } from './memberAccessRules';
import { orgMatchIds, orgScopeNodeIds } from './orgStructureParser';
import { NO_HIRING_MANAGERS } from './hiringManagerTree';
import type { OrgStructurePayload } from '../types/orgStructure';

// The page and lock rules live in memberAccessRules (no imports), so the
// connector's copy (server/mcpAccess.mjs) can be tested against them.
export {
  LOCKABLE_FILTERS, FILTER_BLIND_REASON, HM_TEAM_SCOPE, canOpenPage, filterBlindReason, followsHiringManagerTeam, hasLockedFilters, isGrantablePage,
  type LockableFilter, type LockedFilters, type MemberAccess,
} from './memberAccessRules';


export const LOCKABLE_LABEL: Record<LockableFilter, string> = {
  recruiterIds: 'Recruiters',
  hiringManagerIds: 'Hiring managers',
  functions: 'Function',
  businessUnits: 'Business unit',
  costCenters: 'Cost center',
  jobFamilies: 'Job family',
  levels: 'Level',
  regions: 'Region',
  sources: 'Source',
};


/** Full access: what a member with no row, and every admin, has. */
export const FULL_ACCESS: MemberAccess = { pages: null, lockedFilters: null, hideOfferPay: false };

/**
 * A member whose access is not read yet: no page opens, so nothing a
 * restriction would hide is drawn before the restriction arrives.
 */
export const PENDING_ACCESS: MemberAccess = { pages: [], lockedFilters: null, hideOfferPay: false };

/**
 * What the app holds: a member's access, null for full access, or 'pending'
 * while it is being read (set by the provider at start and on every
 * organization change). Absent reads as full access.
 */
export type MemberAccessState = MemberAccess | null | 'pending' | 'error';

/** The access itself, with pending (or a failed read) as none known (null). */
export function readAccess(state: MemberAccessState | undefined): MemberAccess | null {
  return state === 'pending' || state === 'error' || state === undefined ? null : state;
}

/**
 * The access to draw with: full (null) for admins; no pages for a member
 * whose access is not read yet or could not be read (it fails closed: a
 * timeout never lifts a restriction).
 */
export function effectiveAccess(state: MemberAccessState | undefined, isAdmin: boolean): MemberAccess | null {
  if (isAdmin) return null;
  return state === 'pending' || state === 'error' ? PENDING_ACCESS : readAccess(state);
}

export function isRestricted(access: MemberAccess | null | undefined): boolean {
  return !!access && (access.pages !== null || hasLockedFilters(access.lockedFilters) || access.hideOfferPay);
}


// ---- Filters ------------------------------------------------------------------

/** The filters with the locked dimensions set to the lock, whatever was asked for. */
export function applyFilterLock(filters: MetricFilters, lock: LockedFilters | null | undefined): MetricFilters {
  if (!hasLockedFilters(lock)) return filters;
  const next: MetricFilters = { ...filters };
  for (const k of LOCKABLE_FILTERS) {
    const values = lock[k];
    if (values && values.length > 0) next[k] = [...values];
  }
  return next;
}

/** Which dimensions are locked. */
export function lockedKeys(lock: LockedFilters | null | undefined): LockableFilter[] {
  return hasLockedFilters(lock) ? LOCKABLE_FILTERS.filter(k => (lock[k]?.length ?? 0) > 0) : [];
}

/** The lockable part of a set of filters: what "lock to these filters" saves. */
export function lockFromFilters(filters: Partial<MetricFilters>): LockedFilters | null {
  const lock: LockedFilters = {};
  for (const k of LOCKABLE_FILTERS) {
    const values = filters[k];
    if (Array.isArray(values) && values.length > 0) lock[k] = [...values];
  }
  return hasLockedFilters(lock) ? lock : null;
}

// ---- Offer pay ------------------------------------------------------------------

// The amounts only: whether an offer carried equity or a sign-on bonus is a
// term, not pay, and blanking it would read as "not recorded".
const PAY_FIELDS = ['offer_base_salary', 'offer_equity_amount', 'offer_sign_on_bonus_amount'] as const;

/**
 * The candidates with offer pay blanked, for a member who may not see it. The
 * offer itself (its dates and outcome) stays: counts and accept rates are not
 * pay. Returns the same array when nothing changes.
 */
export function stripOfferPay(candidates: Candidate[]): Candidate[] {
  let changed = false;
  const out = candidates.map(c => {
    const rec = c as unknown as Record<string, unknown>;
    if (!PAY_FIELDS.some(f => rec[f] != null)) return c;
    changed = true;
    const copy = { ...rec };
    for (const f of PAY_FIELDS) if (f in copy) copy[f] = null;
    return copy as unknown as Candidate;
  });
  return changed ? out : candidates;
}

// ---- Storage ------------------------------------------------------------------

interface Row {
  organization_id: string;
  user_id: string;
  pages: string[] | null;
  locked_filters: LockedFilters | null;
  hide_offer_pay: boolean;
  updated_at?: string;
}

function fromRow(row: Row): MemberAccess {
  const lock: LockedFilters = {};
  for (const k of LOCKABLE_FILTERS) {
    const v = row.locked_filters?.[k];
    if (Array.isArray(v)) lock[k] = v.filter((x): x is string => typeof x === 'string');
  }
  if (Array.isArray(row.locked_filters?.hiringManagerScope) && row.locked_filters?.hiringManagerScope.includes(HM_TEAM_SCOPE) && (lock.hiringManagerIds?.length ?? 0) > 0) {
    lock.hiringManagerScope = [HM_TEAM_SCOPE];
  }
  return { pages: row.pages ?? null, lockedFilters: hasLockedFilters(lock) ? lock : null, hideOfferPay: !!row.hide_offer_pay };
}

/**
 * A team lock's hiring managers: the leader's own records and every manager
 * under them in the published org chart, through the chart's own matches
 * (as the hiring manager filter picks "& team"). Null when there is no
 * chart or the leader is not matched in it: the caller then shows nothing,
 * never everyone.
 */
export function teamHiringManagerIds(leaderIds: readonly string[], payload: OrgStructurePayload | null | undefined): string[] | null {
  if (!payload || payload.nodes.length === 0 || leaderIds.length === 0) return null;
  const leaders = new Set(leaderIds);
  const root = payload.nodes.find(node => orgMatchIds(payload.matches[node.id]).some(id => leaders.has(id)));
  if (!root) return null;
  const ids = new Set(leaderIds);
  for (const nodeId of orgScopeNodeIds(payload.nodes, root.id, 'all')) {
    for (const id of orgMatchIds(payload.matches[nodeId])) ids.add(id);
  }
  return [...ids];
}

/**
 * The access to enforce: a team lock resolved against the org chart into the
 * hiring managers it covers today. A leader the chart cannot place leaves the
 * lock on a manager no req has, so the member sees no reqs rather than all.
 */
export function resolveTeamLock(access: MemberAccess, payload: OrgStructurePayload | null | undefined): MemberAccess {
  const lock = access.lockedFilters;
  if (!lock || !followsHiringManagerTeam(lock)) return access;
  const ids = teamHiringManagerIds(lock.hiringManagerIds ?? [], payload);
  return { ...access, lockedFilters: { ...lock, hiringManagerIds: ids ?? [NO_HIRING_MANAGERS], hiringManagerLeaderIds: [...(lock.hiringManagerIds ?? [])] } };
}

/** What an invite will give its invitee (migration 129): null is full access. */
export function inviteAccess(invite: { role: string; access_pages?: string[] | null; access_locked_filters?: LockedFilters | Record<string, string[]> | null; access_hide_offer_pay?: boolean }): MemberAccess | null {
  if (invite.role === 'admin') return null;
  const access = fromRow({
    organization_id: '', user_id: '',
    pages: invite.access_pages ?? null,
    locked_filters: (invite.access_locked_filters ?? null) as LockedFilters | null,
    hide_offer_pay: !!invite.access_hide_offer_pay,
  });
  return isRestricted(access) ? access : null;
}

/** The invite columns for an access choice; full access (or null) clears them. */
export function inviteAccessColumns(access: MemberAccess | null): { access_pages: string[] | null; access_locked_filters: LockedFilters | null; access_hide_offer_pay: boolean } {
  if (!access || !isRestricted(access)) return { access_pages: null, access_locked_filters: null, access_hide_offer_pay: false };
  return {
    access_pages: access.pages,
    access_locked_filters: hasLockedFilters(access.lockedFilters) ? access.lockedFilters : null,
    access_hide_offer_pay: access.hideOfferPay,
  };
}

/** Thrown when an invite was accepted before its access could be changed. */
export const INVITE_ALREADY_ACCEPTED = 'They have already joined. Set their access in Members.';

/**
 * Change what a pending invite will give its invitee. Only a pending invite
 * changes: once accepted, the access lives on the member (saveAccess).
 */
export async function saveInviteAccess(inviteId: string, access: MemberAccess | null): Promise<void> {
  if (!supabase) throw new Error('Not connected');
  const { data, error } = await supabase
    .from('organization_invites')
    .update(inviteAccessColumns(access))
    .eq('id', inviteId)
    .is('accepted_at', null)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error(INVITE_ALREADY_ACCEPTED);
}

/** This member's own access; full access with no row. */
export async function fetchMyAccess(orgId: string, userId: string): Promise<MemberAccess> {
  if (!supabase) return FULL_ACCESS;
  const { data, error } = await boundedQuery(
    supabase
      .from('member_access')
      .select('organization_id, user_id, pages, locked_filters, hide_offer_pay')
      .eq('organization_id', orgId)
      .eq('user_id', userId)
      .maybeSingle(),
    'Reading what you can see',
    15000,
  );
  if (error) throw error;
  return data ? fromRow(data as Row) : FULL_ACCESS;
}

/** Every restricted member of the organization, by user id (admins only). */
export async function listAccess(orgId: string): Promise<Map<string, MemberAccess>> {
  if (!supabase) return new Map();
  const { data, error } = await supabase
    .from('member_access')
    .select('organization_id, user_id, pages, locked_filters, hide_offer_pay')
    .eq('organization_id', orgId);
  if (error) throw error;
  return new Map(((data ?? []) as Row[]).map(r => [r.user_id, fromRow(r)]));
}

/** Save a member's access; full access removes the row. */
export async function saveAccess(orgId: string, userId: string, access: MemberAccess, updatedBy: string): Promise<void> {
  if (!supabase) throw new Error('Not connected');
  if (!isRestricted(access)) {
    const { error } = await supabase.from('member_access').delete().eq('organization_id', orgId).eq('user_id', userId);
    if (error) throw error;
    return;
  }
  const { error } = await supabase.from('member_access').upsert({
    organization_id: orgId,
    user_id: userId,
    pages: access.pages,
    locked_filters: hasLockedFilters(access.lockedFilters) ? access.lockedFilters : null,
    hide_offer_pay: access.hideOfferPay,
    updated_by: updatedBy,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'organization_id,user_id' });
  if (error) throw error;
}
