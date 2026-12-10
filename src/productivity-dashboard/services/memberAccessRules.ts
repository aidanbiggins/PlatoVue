// memberAccessRules
//
// The page and lock rules of member access (migration 121), with no imports:
// the app reads them through memberAccessService, and the Claude connector
// keeps a copy (server/mcpAccess.mjs) that a test holds equal to this one.

/** The master filter dimensions an admin can lock. The date range stays the member's own. */
export const LOCKABLE_FILTERS = [
  'recruiterIds', 'hiringManagerIds', 'functions', 'businessUnits', 'costCenters', 'jobFamilies', 'levels', 'regions', 'sources',
] as const;
export type LockableFilter = typeof LOCKABLE_FILTERS[number];
export type LockedFilters = Partial<Record<LockableFilter, string[]>> & {
  /**
   * ['team']: the hiring managers locked are a leader's own records, and the
   * lock follows their reporting line in the published org chart (2026-10-20).
   * Stored beside the ids, so a reader that does not know it narrows to the
   * leader's own reqs and the connector refuses, never widening.
   */
  hiringManagerScope?: string[];
  /**
   * In memory only: the leader a resolved team lock started from (its
   * hiringManagerIds are then the whole team), so the filter bar can say
   * "<leader> & team". Never stored.
   */
  hiringManagerLeaderIds?: string[];
};

/** The key and value that make a hiring manager lock follow the org chart. */
export const HM_TEAM_SCOPE = 'team';

/** Whether a lock follows a hiring manager's reporting line. */
export function followsHiringManagerTeam(lock: LockedFilters | null | undefined): boolean {
  return !!lock && (lock.hiringManagerIds?.length ?? 0) > 0 && !!lock.hiringManagerScope?.includes(HM_TEAM_SCOPE);
}

export interface MemberAccess {
  /** Nav ids the member may open; null is every page. */
  pages: string[] | null;
  /** Master filters fixed for the member; null is none. */
  lockedFilters: LockedFilters | null;
  /** Base salary, equity and sign-on amounts blanked. */
  hideOfferPay: boolean;
}

export function hasLockedFilters(lock: LockedFilters | null | undefined): lock is LockedFilters {
  return !!lock && LOCKABLE_FILTERS.some(k => (lock[k]?.length ?? 0) > 0);
}

/**
 * Pages access is decided for. Settings and Help are always open (a member's
 * own preferences, and the guides); Plan's section row and anything not in
 * this list are not pages of their own.
 */
export function isGrantablePage(navId: string): boolean {
  return navId === 'group:command-center' || /^(diagnose|plan|tab):/.test(navId);
}

/** Why a page that cannot apply fixed filters is closed, in the editor's words. */
export const FILTER_BLIND_REASON = 'Shows the whole team; it cannot apply fixed filters';

/**
 * A page that does not apply the master filters would undo a lock, so it is
 * closed to a member with fixed filters: every Plan page (the filter bar does
 * not apply there), the Funnel report (built from org-chart groups), and
 * Leader View when hiring managers are fixed (a leader chosen there widens
 * past them). Null when the page can apply the lock.
 */
export function filterBlindReason(navId: string, lock: LockedFilters | null | undefined): string | null {
  if (!hasLockedFilters(lock)) return null;
  if (navId.startsWith('plan:') || navId === 'tab:pipeline-review') return FILTER_BLIND_REASON;
  if (navId === 'tab:leader-view' && (lock.hiringManagerIds?.length ?? 0) > 0) return FILTER_BLIND_REASON;
  return null;
}

/**
 * Juicebox outreach can be narrowed to recruiters and nothing else (it has
 * no link to roles, departments or hiring managers). A member with any other
 * filter fixed would see the whole team's outreach, so outreach is closed to
 * them everywhere: Sourcers, Command Center, Productivity, Ask and the
 * connector. Recruiters fixed alone narrow it as the filter does.
 */
export function outreachBlind(lock: LockedFilters | null | undefined): boolean {
  return hasLockedFilters(lock) && LOCKABLE_FILTERS.some(k => k !== 'recruiterIds' && (lock[k]?.length ?? 0) > 0);
}

/**
 * Pages folded into another as a view (2026-10-16): HM friction is a view of
 * Hiring managers, the Rebalancer a view of Capacity. Rows saved before the
 * fold name either id, so each pair opens on either one (the connector keeps
 * a copy of this in server/mcpAccess.mjs, held equal by a test).
 */
export const FOLDED_PAGE_PARENT: Record<string, string> = {
  'diagnose:hm-friction': 'diagnose:hiring-managers',
  'plan:capacity-rebalancer': 'plan:capacity',
};

/** The ids a grant for this page may be stored under: itself and the page folded into it (or it folds into). */
export function accessIdsOf(navId: string): string[] {
  const parent = FOLDED_PAGE_PARENT[navId] ?? navId;
  return [parent, ...Object.keys(FOLDED_PAGE_PARENT).filter(child => FOLDED_PAGE_PARENT[child] === parent)];
}

/** May this member open this page? Pages outside the grantable set are always open. */
export function canOpenPage(access: MemberAccess | null | undefined, navId: string): boolean {
  if (!access || !isGrantablePage(navId)) return true;
  if (filterBlindReason(navId, access.lockedFilters)) return false;
  return access.pages === null || accessIdsOf(navId).some(id => access.pages!.includes(id));
}
