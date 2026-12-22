/**
 * A link that names its workspace (?workspace=<organization id>) opens in that
 * workspace for a person who belongs to it. A member of two workspaces would
 * otherwise land in whichever one they used last, and every number on the
 * page would be the other workspace's.
 *
 * Only a membership counts: a super admin who is not a member is not moved,
 * and a person who is not a member stays where they are (Open Req Status
 * then says the link is for another workspace). The parameter stays in the
 * address: a shared Open Req Status view checks it.
 */

/** The workspace the address asks for, or null. */
export function requestedWorkspace(search: string): string | null {
  const value = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).get('workspace');
  return value && value.trim() ? value : null;
}

/**
 * The workspace to switch to before the page loads: the requested one
 * (requestedWorkspace, read once from the address the link arrived on) when
 * the person is a member of it and is not already in it; otherwise null.
 */
export function workspaceToOpen(requested: string | null, memberOrgIds: readonly string[], currentOrgId: string | null | undefined): string | null {
  if (!requested || requested === currentOrgId) return null;
  return memberOrgIds.includes(requested) ? requested : null;
}
