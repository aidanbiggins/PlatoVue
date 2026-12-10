// greenhouseBackfillClient
//
// Drives the chunked greenhouse-backfill edge function from the browser:
// invoke, read the per-resource report, invoke again while anything is
// still paging. Shared by Connect Greenhouse and the first-run screen.

import { supabase } from '../../lib/supabase';

export interface BackfillResourceReport {
  rows_persisted: number;
  status: string;
  mode?: 'full' | 'delta';
  error?: string;
}
export type BackfillReport = Record<string, BackfillResourceReport>;

export const MAX_BACKFILL_INVOCATIONS = 200;

export function isBackfillStillWorking(report: BackfillReport): boolean {
  return Object.values(report).some((r) => r.status === 'paused' || r.status === 'running' || r.status === 'budget_exhausted');
}

export function firstBackfillFailure(report: BackfillReport): { resource: string; error: string } | null {
  for (const [resource, r] of Object.entries(report)) {
    if (r.status === 'failed') return { resource, error: r.error ?? 'unknown error' };
  }
  return null;
}

function functionsBase(): string {
  const url = process.env.REACT_APP_SUPABASE_URL;
  if (!url) throw new Error('REACT_APP_SUPABASE_URL is not configured');
  return `${url}/functions/v1`;
}

export interface RunBackfillOptions {
  /** Extra body flags for the first invocation (e.g. rebuild_interviews). */
  firstInvocationFlags?: Record<string, unknown>;
  onPass?: (pass: number, report: BackfillReport) => void;
  /** Return true to stop between passes. */
  shouldCancel?: () => boolean;
}

export interface RunBackfillResult {
  ok: boolean;
  passes: number;
  error?: string;
  lastReport: BackfillReport | null;
}

export async function runBackfillLoop(orgId: string, opts: RunBackfillOptions = {}): Promise<RunBackfillResult> {
  if (!supabase) return { ok: false, passes: 0, error: 'Supabase is not configured', lastReport: null };
  const { data: { session } } = await supabase.auth.getSession();
  const jwt = session?.access_token;
  if (!jwt) return { ok: false, passes: 0, error: 'No active session', lastReport: null };

  let lastReport: BackfillReport | null = null;
  for (let i = 0; i < MAX_BACKFILL_INVOCATIONS; i++) {
    if (opts.shouldCancel?.()) return { ok: false, passes: i, error: 'Cancelled', lastReport };
    let res: Response;
    try {
      res = await fetch(`${functionsBase()}/greenhouse-backfill`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: JSON.stringify({ organization_id: orgId, ...(i === 0 ? opts.firstInvocationFlags ?? {} : {}) }),
      });
    } catch (e: unknown) {
      return { ok: false, passes: i + 1, error: `Network error: ${(e as Error).message ?? 'unknown'}`, lastReport };
    }
    const body = (await res.json().catch(() => ({}))) as { report?: BackfillReport; error?: string; skipped?: string };
    if (!res.ok) return { ok: false, passes: i + 1, error: body.error ?? `HTTP ${res.status}`, lastReport };
    if (body.skipped === 'in_progress') {
      // Another driver (the scheduled sync, or another tab) holds this org.
      // Wait for its chunk to finish, then take over.
      await new Promise((r) => setTimeout(r, 15_000));
      continue;
    }
    lastReport = body.report ?? {};
    opts.onPass?.(i + 1, lastReport);
    const failure = firstBackfillFailure(lastReport);
    if (failure) return { ok: false, passes: i + 1, error: `${failure.resource}: ${failure.error}`, lastReport };
    if (!isBackfillStillWorking(lastReport)) return { ok: true, passes: i + 1, lastReport };
  }
  return { ok: false, passes: MAX_BACKFILL_INVOCATIONS, error: 'Stopped after the maximum number of passes', lastReport };
}
