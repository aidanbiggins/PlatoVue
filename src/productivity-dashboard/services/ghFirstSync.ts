/**
 * The first Greenhouse sync of a new workspace (plan item 2, slice 5).
 *
 * After the first connect in an empty workspace, Connect Greenhouse hands the
 * first pull to the app shell, which shows the waiting screen at '/' instead
 * of leaving the person among Settings' advanced controls. The waiting screen
 * shows how long the pull has been running (elapsed only, never an estimate)
 * and records two events once per workspace: gh_first_sync_shown, and
 * gh_first_sync_ready with the minutes from the connection to the moment the
 * jobs and applications finished.
 */

import type { AtsSyncResource } from '../hooks/useAtsSyncStatus';

/** Connect Greenhouse → app shell: "show the waiting screen and start the first pull". */
export const GH_FIRST_SYNC_EVENT = 'platovue:gh-first-sync';

export interface GhFirstSyncDetail {
  orgId: string;
  /** The connect's warning (offers not visible), shown on the waiting screen. */
  warning: string | null;
}

/**
 * Asks the app shell to take over the first pull. True when it did (it
 * cancels the event); false when nothing listens, so the caller keeps the
 * pull where it is.
 */
export function handOffFirstSync(detail: GhFirstSyncDetail): boolean {
  if (typeof window === 'undefined') return false;
  const event = new CustomEvent<GhFirstSyncDetail>(GH_FIRST_SYNC_EVENT, { detail, cancelable: true });
  return !window.dispatchEvent(event);
}

/** The resources the waiting screen opens the dashboard on. */
const READY_RESOURCES: ReadonlyArray<AtsSyncResource['resource']> = ['jobs', 'applications'];

/**
 * When the first pull started: the earliest start among resources still on
 * their first (full) pass. A delta pass restarts its own clock, so it is not
 * the first pull's start. Null before any resource has started.
 */
export function firstSyncStartedAt(resources: AtsSyncResource[]): Date | null {
  let earliest: Date | null = null;
  for (const r of resources) {
    if (r.mode !== 'full' || !r.startedAt) continue;
    if (!earliest || r.startedAt < earliest) earliest = r.startedAt;
  }
  return earliest;
}

/** "Started 12 min ago": time since the pull started, in whole minutes. */
export function elapsedLabel(startedAt: Date, nowMs: number): string {
  const minutes = Math.floor((nowMs - startedAt.getTime()) / 60_000);
  if (minutes < 1) return 'Started under a minute ago';
  if (minutes < 60) return `Started ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `Started ${hours} h ago` : `Started ${hours} h ${rest} min ago`;
}

/**
 * Minutes from the connection to the moment jobs and applications had both
 * finished their first pull. Null when that moment is not known: either is
 * not finished, or has already moved on to a delta pass (which overwrites
 * the first completion time), or the connection time is unknown.
 */
export function minutesFromConnectToReady(resources: AtsSyncResource[], connectedAt: Date | null): number | null {
  if (!connectedAt) return null;
  let readyAt = 0;
  for (const resource of READY_RESOURCES) {
    const row = resources.find((r) => r.resource === resource);
    if (!row || row.status !== 'completed' || row.mode !== 'full' || !row.completedAt) return null;
    readyAt = Math.max(readyAt, row.completedAt.getTime());
  }
  const minutes = Math.round((readyAt - connectedAt.getTime()) / 60_000);
  return minutes >= 0 ? minutes : null;
}

/**
 * True the first time it is asked for this key and workspace in this browser,
 * then false. When the browser keeps nothing (private mode, blocked storage)
 * it answers true, so the event is recorded rather than lost.
 */
export function firstTimeForOrg(key: string, orgId: string): boolean {
  const storageKey = `platovue_${key}:${orgId}`;
  try {
    if (localStorage.getItem(storageKey)) return false;
    localStorage.setItem(storageKey, new Date().toISOString());
  } catch {
    // Nothing kept: record it.
  }
  return true;
}
