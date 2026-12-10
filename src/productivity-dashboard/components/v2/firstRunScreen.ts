/**
 * Which full-screen first-run view, if any, replaces the app shell while an
 * org has no rows yet.
 *
 *   'greenhouse-sync' — Greenhouse is connected and its first pull is under
 *                       way (sync-state rows exist): progress, not the shell.
 *   'uploader'        — nothing connected and nothing imported: the CSV /
 *                       Excel uploader, with a way to connect Greenhouse.
 *   null              — the regular shell (it has data, or the first load has
 *                       not settled, or the person is on Settings).
 *
 * Settings is always reachable once there is an organization. A new org
 * connects Greenhouse there, and the first-sync screen's "Fix in Connect
 * Greenhouse" button leads there; both used to land back on the full-screen
 * view they came from. With no organization the uploader's "Create
 * organization" stays the way in.
 */
export type FirstRunScreen = 'greenhouse-sync' | 'uploader' | null;

export function firstRunScreen(input: {
  hasData: boolean;
  hasAtsIntegration: boolean;
  /** gh_sync_state has rows for the org (useAtsSyncStatus().connected). */
  syncConnected: boolean;
  hasOrg: boolean;
  initialLoadSettled: boolean;
  onSettings: boolean;
}): FirstRunScreen {
  if (input.hasData || (input.onSettings && input.hasOrg)) return null;
  if (input.hasAtsIntegration) {
    return input.hasOrg && input.syncConnected && input.initialLoadSettled ? 'greenhouse-sync' : null;
  }
  return 'uploader';
}
