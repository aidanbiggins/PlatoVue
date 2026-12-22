// The first Greenhouse pull, step by step, as the waiting screen
// (GreenhouseOnboardingScreen) walks it. One list and one rule for a step's
// state, so the first visit's "Reading interviews from Greenhouse" counts the
// same steps the waiting screen just showed.

import type { AtsSyncResource, AtsSyncStatus } from '../../hooks/useAtsSyncStatus';

// Order matches the backfill; copy is what the user gets, not the API name.
export const GREENHOUSE_SYNC_STEPS: ReadonlyArray<{ resource: AtsSyncResource['resource']; title: string; detail: string }> = [
  { resource: 'users', title: 'People', detail: 'Recruiters and hiring managers, so every req has a real name on it' },
  { resource: 'jobs', title: 'Reqs', detail: 'Open and closed jobs with levels, offices, functions, and comp bands' },
  { resource: 'applications', title: 'Candidates', detail: 'Every application and where it stands. The largest pull; this is the slow part' },
  { resource: 'scheduled_interviews', title: 'Interviews', detail: 'Dated stage entries for Screen, HM Screen, Onsite, and Final' },
  { resource: 'scorecards', title: 'Feedback', detail: 'Interview scorecards, so hiring manager feedback latency is measured, not guessed' },
  { resource: 'offers', title: 'Offers', detail: 'Offer dates, outcomes, and base pay against the req band' },
];

export type SyncStepState = 'done' | 'running' | 'waiting' | 'failed';

export function syncStepState(r: AtsSyncResource | undefined, inProgress: boolean): SyncStepState {
  if (!r) return 'waiting';
  if (r.status === 'completed') return 'done';
  if (r.status === 'failed') return 'failed';
  if (r.status === 'running' || r.status === 'paused') return inProgress ? 'running' : 'waiting';
  return 'waiting';
}

/** Each step with its gh_sync_state row and state. */
export function greenhouseSyncSteps(sync: Pick<AtsSyncStatus, 'resources' | 'inProgress'>) {
  const byResource = new Map(sync.resources.map(r => [r.resource, r]));
  return GREENHOUSE_SYNC_STEPS.map(step => ({ ...step, row: byResource.get(step.resource), state: syncStepState(byResource.get(step.resource), sync.inProgress) }));
}

/**
 * Whether the rows on screen are still without Greenhouse's interviews: the
 * interviews step has not completed, or its full pull completed after these
 * rows were loaded (the shell reloads them on its own). Null when the
 * interviews are in (or the org has no Greenhouse sync); otherwise how many of
 * the steps are done. A failed step is not "still reading": the sync's own
 * error says so elsewhere.
 *
 * A step in delta mode has finished its first pull: the scheduled sync only
 * starts a delta pass on a completed step, and marks it running (completed_at
 * cleared) every cycle. So a delta row counts as done here whatever its
 * status, or a synced org would read "still reading" every ten minutes.
 */
export function interviewsStillSyncing(sync: Pick<AtsSyncStatus, 'connected' | 'resources' | 'inProgress'>, loadedAt: Date | null): { done: number; total: number } | null {
  if (!sync.connected) return null;
  const steps = greenhouseSyncSteps(sync);
  const pulled = (step: (typeof steps)[number]) => step.state === 'done' || step.row?.mode === 'delta';
  const interviews = steps.find(step => step.resource === 'scheduled_interviews');
  if (!interviews || interviews.state === 'failed' || interviews.row?.mode === 'delta') return null;
  const landedAfterLoad = interviews.state === 'done' && !!interviews.row?.completedAt && !!loadedAt && interviews.row.completedAt > loadedAt;
  if (interviews.state === 'done' && !landedAfterLoad) return null;
  return { done: steps.filter(pulled).length, total: steps.length };
}
