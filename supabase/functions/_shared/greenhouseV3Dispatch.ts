// The backfill's persist targets, the shadow run's plumbing and the v3 offers
// check, for greenhouse-backfill. Pure functions only: no Deno-only imports,
// so Jest runs them (src/lib/__tests__/greenhouseV3Dispatch.test.ts).
//
// Every resource reads Harvest v3; gh_integrations.harvest_api_version
// (migration 098, the per-resource v1/v3 switch used for the move off v1) is
// no longer read.

import { parseShadowSample, type ShadowSample } from './greenhouseV3Adapters/sample.ts';

// ----- Persist targets ----------------------------------------------------------

/**
 * Tables the backfill's persist code writes, and reads its own rows back from
 * (req lookups, prior interview rows, stored requisitions). Org config the
 * sync only READS (gh_stage_mapping canonical stages, gh_interview_names pins,
 * gh_interview_steps step → stage) always comes from the live tables, so a
 * shadow run files stages exactly the way the live sync does.
 */
export interface SyncTables {
  requisitions: string;
  candidates: string;
  events: string;
  users: string;
  gh_stage_mapping: string;
  gh_interview_steps: string;
  gh_interview_names: string;
}

export const LIVE_SYNC_TABLES: Readonly<SyncTables> = Object.freeze({
  requisitions: 'requisitions',
  candidates: 'candidates',
  events: 'events',
  users: 'users',
  gh_stage_mapping: 'gh_stage_mapping',
  gh_interview_steps: 'gh_interview_steps',
  gh_interview_names: 'gh_interview_names',
});

/** Migration 099's structural copies. A shadow run writes ONLY these. */
export const SHADOW_SYNC_TABLES: Readonly<SyncTables> = Object.freeze({
  requisitions: 'gh_shadow_requisitions',
  candidates: 'gh_shadow_candidates',
  events: 'gh_shadow_events',
  users: 'gh_shadow_users',
  gh_stage_mapping: 'gh_shadow_gh_stage_mapping',
  gh_interview_steps: 'gh_shadow_gh_interview_steps',
  gh_interview_names: 'gh_shadow_gh_interview_names',
});

// ----- Shadow run -----------------------------------------------------------------

/** Resources a shadow run can pull, in the order it pulls them (BACKFILL_ORDER's order). */
export const SHADOW_RESOURCES = [
  'users',
  'jobs',
  'job_stages',
  'job_posts',
  'applications',
  'scorecards',
  'scheduled_interviews',
  'offers',
] as const;
export type ShadowResource = (typeof SHADOW_RESOURCES)[number];

/** gh_sync_state.resource for a shadow pass: 'shadow:<resource>'. Never one the live sync or the client reads. */
export const SHADOW_PREFIX = 'shadow:';
export const SHADOW_RUN_RESOURCE = 'shadow:run';
export function shadowStateResource(resource: ShadowResource): string {
  return `${SHADOW_PREFIX}${resource}`;
}

/** Default activity window for a shadow run. */
export const SHADOW_DEFAULT_DAYS = 120;
/**
 * Interviews and scorecards are fetched from this many days before the
 * window, so an interview booked before the window but held inside it (its
 * updated_at may predate the window) still lands in the shadow.
 */
export const SHADOW_INTERVIEW_LEAD_DAYS = 30;

/**
 * Where a shadow pass of `resource` starts: null = the full list. Users,
 * jobs, stages and posts are small and pulled in full. Applications are
 * limited to activity since `since`. Offers are pulled in full (a few
 * thousand rows) and only land on applications already in the shadow, so an
 * in-window application keeps its older offer. Interviews and scorecards
 * start SHADOW_INTERVIEW_LEAD_DAYS before `since`.
 */
export function shadowFetchSince(resource: ShadowResource, since: string): string | null {
  if (resource === 'applications') return since;
  if (resource === 'scheduled_interviews' || resource === 'scorecards') {
    return new Date(Date.parse(since) - SHADOW_INTERVIEW_LEAD_DAYS * 86_400_000).toISOString();
  }
  return null;
}

export interface ShadowRequest {
  resources: ShadowResource[];
  since: string;
  /** Delete this org's shadow rows and shadow sync state first. */
  reset: boolean;
  /**
   * Diagnostic instead of a run: read a few rows from v3, redacted, and
   * return them (greenhouseV3Adapters/sample.ts). Writes nothing.
   */
  sample?: ShadowSample;
}

/**
 * Validates `body.shadow`: { resources: [...] | ['all'], since?: ISO, reset?: boolean },
 * or a diagnostic { sample: { resource, ids } } on its own.
 * Returns the request in SHADOW_RESOURCES order, or a plain-words error.
 */
export function parseShadowRequest(raw: unknown, now: number): { ok: true; request: ShadowRequest } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'shadow must be an object: { resources, since?, reset? }' };
  const input = raw as { resources?: unknown; since?: unknown; reset?: unknown; sample?: unknown };
  if (input.sample !== undefined) {
    if (input.resources !== undefined || input.since !== undefined || input.reset !== undefined) {
      return { ok: false, error: 'shadow.sample is a diagnostic on its own: send it without resources, since or reset' };
    }
    const parsed = parseShadowSample(input.sample);
    if (!parsed.ok) return parsed;
    return { ok: true, request: { resources: [], since: '', reset: false, sample: parsed.sample } };
  }
  if (!Array.isArray(input.resources) || input.resources.length === 0) return { ok: false, error: 'shadow.resources must list at least one resource (or "all")' };
  const names = input.resources.map((r) => String(r));
  const wanted = names.includes('all') ? [...SHADOW_RESOURCES] : names;
  const unknown = wanted.filter((r) => !(SHADOW_RESOURCES as readonly string[]).includes(r));
  if (unknown.length) return { ok: false, error: `shadow.resources: not supported in a shadow run: ${unknown.join(', ')}` };
  let since: string;
  if (input.since == null || input.since === '') {
    since = new Date(now - SHADOW_DEFAULT_DAYS * 86_400_000).toISOString();
  } else {
    const t = typeof input.since === 'string' ? Date.parse(input.since) : NaN;
    if (!Number.isFinite(t)) return { ok: false, error: 'shadow.since must be an ISO date' };
    if (t > now) return { ok: false, error: 'shadow.since is in the future' };
    since = new Date(t).toISOString();
  }
  if (input.reset != null && typeof input.reset !== 'boolean') return { ok: false, error: 'shadow.reset must be true or false' };
  return {
    ok: true,
    request: {
      resources: SHADOW_RESOURCES.filter((r) => wanted.includes(r)),
      since,
      reset: input.reset === true,
    },
  };
}

// ----- Offers ------------------------------------------------------------------

/**
 * With a `sub` user that lacks the private-data permission, Harvest v3
 * answers /v3/offers with an EMPTY list instead of 403. Zero offers on a full
 * pass is therefore an error, never "no hires".
 */
export const ZERO_OFFERS_ON_FULL_PASS =
  'Harvest v3 returned no offers on a full pass. The v3 credential probably lacks the private-data permission for offers; hires were NOT set to zero. Fix the permission in Greenhouse and run again.';

export function zeroOffersOnFullPass(args: { deltaCursor: string | null | undefined; rowsSeenBefore: number | null | undefined; v3RowsThisInvocation: number }): boolean {
  return !args.deltaCursor && (args.rowsSeenBefore ?? 0) === 0 && args.v3RowsThisInvocation === 0;
}
