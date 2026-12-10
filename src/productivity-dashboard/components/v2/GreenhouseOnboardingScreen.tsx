import React, { useEffect, useRef, useState } from 'react';
import { runBackfillLoop } from '../../services/greenhouseBackfillClient';
import { invalidateCache } from '../../services/dataCache';
import { supabase } from '../../../lib/supabase';
import { CheckCircle2, Circle, Loader2, AlertTriangle, Settings } from 'lucide-react';
import { Button } from '../common/controls';
import { PageTitle } from './HeadingsV2';
import type { AtsSyncStatus, AtsSyncResource } from '../../hooks/useAtsSyncStatus';

interface GreenhouseOnboardingScreenProps {
  sync: AtsSyncStatus;
  orgId: string;
  /** Reload dashboard data from the server. */
  onLoadData: () => void;
  loading: boolean;
  /** What the dashboard load is doing right now (from the data lifecycle). */
  loadingStatus?: string | null;
  /** Last load error, if the dashboard fetch failed; stops auto-loading. */
  loadError?: string | null;
  onOpenSettings: () => void;
  header?: React.ReactNode;
}

// Order matches the backfill; copy is what the user gets, not the API name.
const STEPS: Array<{ resource: AtsSyncResource['resource']; title: string; detail: string }> = [
  { resource: 'users', title: 'People', detail: 'Recruiters and hiring managers, so every req has a real name on it' },
  { resource: 'jobs', title: 'Reqs', detail: 'Open and closed jobs with levels, offices, functions, and comp bands' },
  { resource: 'applications', title: 'Candidates', detail: 'Every application and where it stands. The largest pull; this is the slow part' },
  { resource: 'scheduled_interviews', title: 'Interviews', detail: 'Dated stage entries for Screen, HM Screen, Onsite, and Final' },
  { resource: 'scorecards', title: 'Feedback', detail: 'Interview scorecards, so hiring manager feedback latency is measured, not guessed' },
  { resource: 'offers', title: 'Offers', detail: 'Offer dates, outcomes, and base pay against the req band' },
];

type StepState = 'done' | 'running' | 'waiting' | 'failed';

function stateOf(r: AtsSyncResource | undefined, inProgress: boolean): StepState {
  if (!r) return 'waiting';
  if (r.status === 'completed') return 'done';
  if (r.status === 'failed') return 'failed';
  if (r.status === 'running' || r.status === 'paused') return inProgress ? 'running' : 'waiting';
  return 'waiting';
}

/**
 * First-run view for an ATS-connected org whose data has not loaded yet.
 * Walks the pull resource by resource with live counts, and loads the
 * dashboard on its own as soon as reqs and candidates have landed.
 */
export function GreenhouseOnboardingScreen({ sync, orgId, onLoadData, loading, loadingStatus, loadError, onOpenSettings, header }: GreenhouseOnboardingScreenProps) {
  // The pull is driven from a browser: chunks of ~25s, invoked until every
  // resource completes. If nothing is driving it, this screen can.
  const [driving, setDriving] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const continueSync = async () => {
    setDriving(true);
    setDriveError(null);
    cancelRef.current = false;
    const result = await runBackfillLoop(orgId, { shouldCancel: () => cancelRef.current });
    if (!result.ok && result.error !== 'Cancelled') setDriveError(result.error ?? 'Sync stopped');
    await invalidateCache(orgId).catch(() => {});
    setDriving(false);
  };
  useEffect(() => () => { cancelRef.current = true; }, []);

  // What is actually in PlatoVue for this org, independent of what the last
  // pass touched. Cheap head-count queries; refreshed when a pass completes.
  const [totals, setTotals] = useState<{ reqs: number; candidates: number; people: number; events: number } | null>(null);
  const completionKey = sync.lastCompletedAt?.toISOString() ?? '';
  useEffect(() => {
    if (!supabase) return;
    let cancelled = false;
    (async () => {
      const count = async (table: string) => {
        const { count: n } = await supabase!.from(table).select('*', { count: 'estimated', head: true }).eq('organization_id', orgId);
        return n ?? 0;
      };
      // Reqs and candidates only: counting a 200k-row events table on every
      // completion is slow and says nothing the user needs here.
      const [reqs, candidates, people] = await Promise.all([count('requisitions'), count('candidates'), count('users')]);
      if (!cancelled) setTotals({ reqs, candidates, people, events: 0 });
    })();
    return () => { cancelled = true; };
  }, [orgId, completionKey]);

  const byResource = new Map(sync.resources.map((r) => [r.resource, r]));
  const steps = STEPS.map((s) => ({ ...s, row: byResource.get(s.resource), state: stateOf(byResource.get(s.resource), sync.inProgress) }));
  const doneCount = steps.filter((s) => s.state === 'done').length;
  const readyToLoad = steps.find((s) => s.resource === 'jobs')?.state === 'done' && steps.find((s) => s.resource === 'applications')?.state === 'done';
  const allDone = doneCount === steps.length;

  // Load once, automatically, the first time reqs + candidates are complete.
  const autoLoadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!readyToLoad || loading || loadError) return;
    const key = byResource.get('applications')?.completedAt?.toISOString() ?? 'ready';
    if (autoLoadedFor.current === key) return;
    autoLoadedFor.current = key;
    onLoadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyToLoad, loading, loadError]);

  const headline = allDone
    ? 'Your Greenhouse data is ready'
    : sync.inProgress
      ? 'Connecting your Greenhouse'
      : readyToLoad
        ? 'Reqs and candidates are in'
        : 'Waiting for the first sync';

  const sub = allDone
    ? 'Everything has been pulled. Loading the dashboard.'
    : sync.inProgress
      ? 'PlatoVue is pulling your hiring data. The dashboard opens on its own once reqs and candidates are in; interviews and offers fill in behind it.'
      : readyToLoad
        ? 'Reqs and candidates are in. Interviews and offers will finish on their own within 10 minutes; open the dashboard now or continue from here to pull faster.'
        : 'PlatoVue syncs with Greenhouse every 10 minutes. Continue from here to pull faster while you wait.';

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {header}
      <main className="flex-1 flex items-center justify-center p-4 md:p-8">
        <div className="w-full max-w-2xl">
          <div className="glass-panel p-4 md:p-8">
            <div className="mb-6">
              <PageTitle>{headline}</PageTitle>
              <p className="text-sm text-muted-foreground mt-1">{sub}</p>
            </div>

            {/* Overall progress */}
            <div className="mb-6">
              <div className="flex items-center justify-between text-xs text-muted-foreground mb-1.5">
                <span>{doneCount} of {steps.length} complete</span>
              </div>
              <div className="h-1.5 rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount}>
                <div className="h-full bg-primary transition-[width] duration-700" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
              </div>
            </div>

            <ol className="space-y-3">
              {steps.map((s) => {
                const rows = s.row?.rowsPersisted ?? 0;
                return (
                  <li key={s.resource} className="flex items-start gap-3">
                    <span className="mt-0.5 shrink-0">
                      {s.state === 'done' && <CheckCircle2 className="h-5 w-5 text-success" />}
                      {s.state === 'running' && <Loader2 className="h-5 w-5 text-primary animate-spin" />}
                      {s.state === 'failed' && <AlertTriangle className="h-5 w-5 text-warning" />}
                      {s.state === 'waiting' && <Circle className="h-5 w-5 text-muted-foreground/40" />}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className={`text-sm font-medium ${s.state === 'waiting' ? 'text-muted-foreground' : 'text-foreground'}`}>{s.title}</span>
                        <span className=" text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                          {s.state === 'done' && (s.row?.mode === 'delta'
                            ? (rows > 0 ? `${rows.toLocaleString()} updated last sync` : 'up to date')
                            : `${rows.toLocaleString()} loaded`)}
                          {s.state === 'running' && (rows > 0 ? `${rows.toLocaleString()} so far` : 'starting…')}
                          {s.state === 'failed' && 'needs attention'}
                          {s.state === 'waiting' && 'queued'}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">{s.detail}</p>
                    </div>
                  </li>
                );
              })}
            </ol>

            {totals && (totals.reqs > 0 || totals.candidates > 0) && (
              <p className="mt-4 text-xs text-muted-foreground">
                In PlatoVue now: {totals.reqs.toLocaleString()} reqs · {totals.candidates.toLocaleString()} candidates · {totals.people.toLocaleString()} people
              </p>
            )}

            {loading && (
              <div className="mt-4 flex items-center gap-3" role="status" aria-live="polite">
                <Loader2 className="h-4 w-4 text-primary animate-spin shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-sm text-foreground">Loading the dashboard</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {loadingStatus || 'Pulling reqs, candidates and events into this browser…'}
                  </p>
                </div>
              </div>
            )}
            {driveError && (
              <p className="mt-4 text-xs text-destructive" role="alert">{driveError}</p>
            )}
            {sync.lastError && (
              <div className="mt-4 flex items-start gap-2 text-xs" role="alert">
                <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
                <div>
                  <p className="text-foreground">A sync pass failed: <span className="text-muted-foreground">{sync.lastError}</span></p>
                  <Button variant="link" onClick={onOpenSettings} className="mt-1 underline">Fix in Connect Greenhouse</Button>
                </div>
              </div>
            )}
            {loadError && (
              <div className="mt-4 flex items-start gap-2 text-xs" role="alert">
                <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
                <div>
                  <p className="text-foreground">The dashboard could not load: <span className="text-muted-foreground">{loadError}</span></p>
                  <Button variant="link" onClick={onLoadData} disabled={loading} className="mt-1 underline">Try again</Button>
                </div>
              </div>
            )}

            <div className="mt-6 pt-4 border-t border-border flex flex-col md:flex-row gap-2">
              {!allDone && !sync.inProgress && !driving && (
                <Button variant="primary" onClick={continueSync} fullWidthOnMobile>
                  {sync.resources.length === 0 ? 'Start sync' : 'Continue sync'}
                </Button>
              )}
              {driving && (
                <Button variant="secondary" onClick={() => { cancelRef.current = true; }} fullWidthOnMobile>
                  Stop pulling from here
                </Button>
              )}
              <Button
                variant={!allDone && !sync.inProgress && !driving ? 'secondary' : 'primary'}
                onClick={onLoadData}
                disabled={loading || !readyToLoad}
                fullWidthOnMobile
                title={readyToLoad ? 'Open the dashboard with what has loaded so far' : 'Available once reqs and candidates are in'}
              >
                {loading ? 'Loading dashboard…' : readyToLoad ? 'Open dashboard' : 'Waiting for reqs and candidates'}
              </Button>
              <Button variant="secondary" icon={Settings} onClick={onOpenSettings} fullWidthOnMobile>
                Connect Greenhouse settings
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground text-center mt-4">
            PlatoVue syncs with Greenhouse on its own every 10 minutes. Continuing from here pulls faster while you wait; if you leave, the scheduled sync picks up where this one stopped.
          </p>
        </div>
      </main>
    </div>
  );
}
