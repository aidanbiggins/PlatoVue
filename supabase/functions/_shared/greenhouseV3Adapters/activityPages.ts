// v1-shaped PAGES for the four activity resources (applications, offers,
// scheduled interviews, scorecards), the way greenhouse-backfill consumes
// them: one HarvestPageResult per v3 page, rows already mapped to the v1
// object the persist function reads, nextUrl = the v3 rel="next" cursor to
// checkpoint in gh_sync_state.next_url.
//
// The batch-B adapters (applications.ts, offers.ts, interviews.ts,
// scorecards.ts) map rows and fetch raw v3 pages; this file joins the two and
// loads the per-page lookups each mapper needs. Lookup caches live in the
// objects the caller passes, so one invocation reuses them across pages.
//
// Difference counts (never ids or values) go to `onReport` per page.

import type { V3Session } from '../greenhouseV3.ts';
import { asV1Page, type V1ShapedPage } from './common.ts';
import {
  applicationsToV1,
  fetchV3Applications,
  loadApplicationPageLookups,
  loadApplicationTaxonomies,
  loadLastStages,
  sourceTypeMapFromV3,
  type ApplicationLookups,
  type ApplicationReport,
  type V1Application,
} from './applications.ts';
import { fetchV3Offers, offersToV1, type OfferReport, type V1Offer } from './offers.ts';
import {
  fetchV3Interviews,
  interviewsToV1,
  loadInterviewPageLookups,
  type InterviewLookups,
  type InterviewReport,
  type V1ScheduledInterview,
} from './interviews.ts';
import {
  RECOMMENDATION_MAPPING_APPROVED,
  fetchV3Scorecards,
  loadScorecardPageLookups,
  scorecardsToV1,
  type ScorecardLookups,
  type ScorecardReport,
  type V1Scorecard,
} from './scorecards.ts';
import type { V3PassStart } from './v3Fetch.ts';

/**
 * Terminal statuses whose v3 row carries no stage id but whose v1 row named
 * the last stage. Hired is not one: v1 sent no current stage for a hire.
 */
const TERMINAL_STATUSES = new Set(['rejected', 'converted']);

/** Lookups + the source-type map one applications pass needs (sources and rejection reasons: one fetch each). */
export interface ApplicationPass {
  lookups: ApplicationLookups;
  /** source id → type name, the map persistApplications takes (v1: loadSourceTypes). */
  sourceTypeById: Map<string, string>;
}

export async function startV3ApplicationPass(session: V3Session): Promise<ApplicationPass> {
  const taxonomies = await loadApplicationTaxonomies(session);
  return {
    lookups: {
      ...taxonomies,
      referrers: new Map(),
      stages: new Map(),
      lastStageByApplication: new Map(),
    },
    sourceTypeById: sourceTypeMapFromV3(taxonomies.sources.values()),
  };
}

/**
 * /v3/applications pages as v1 /applications pages. A rejected or converted
 * application comes back from v3 with no stage id; its last stage is read
 * from /v3/application_stages (the endpoint the stage-history pass reads) so
 * current_stage stays what v1 reported. A hired one keeps none, as in v1.
 */
export async function* fetchV3ApplicationPagesV1(
  session: V3Session,
  start: V3PassStart,
  pass: ApplicationPass,
  onReport?: (report: ApplicationReport) => void,
): AsyncGenerator<V1ShapedPage<V1Application>> {
  const lastStages = pass.lookups.lastStageByApplication ?? new Map<number, number>();
  pass.lookups.lastStageByApplication = lastStages;
  for await (const page of fetchV3Applications(session, start)) {
    const needLastStage = page.rows
      .filter((a) => a.job_interview_stage_id == null && TERMINAL_STATUSES.has((a.status ?? '').trim().toLowerCase()) && !lastStages.has(a.id))
      .map((a) => a.id);
    if (needLastStage.length) {
      for (const [app, stage] of await loadLastStages(session, needLastStage)) lastStages.set(app, stage);
    }
    await loadApplicationPageLookups(session, page.rows, pass.lookups);
    const { rows, report } = applicationsToV1(page.rows, pass.lookups);
    onReport?.(report);
    yield asV1Page(page, rows);
  }
}

/** A v1-shaped offers page that also says how many v3 rows came back (the zero-offers check). */
export type V1OfferPage = V1ShapedPage<V1Offer> & { v3RowCount: number };

/** /v3/offers pages (every version) as v1 /offers pages. */
export async function* fetchV3OfferPagesV1(
  session: V3Session,
  start: V3PassStart,
  onReport?: (report: OfferReport) => void,
): AsyncGenerator<V1OfferPage> {
  for await (const page of fetchV3Offers(session, start)) {
    const { rows, report } = offersToV1(page.rows);
    onReport?.(report);
    yield { ...asV1Page(page, rows), v3RowCount: page.rows.length };
  }
}

export function newInterviewLookups(): InterviewLookups {
  return { interviewersByInterview: new Map(), jobInterviews: new Map() };
}

/** /v3/interviews (+ panels + step names) as v1 /scheduled_interviews pages. */
export async function* fetchV3InterviewPagesV1(
  session: V3Session,
  start: V3PassStart,
  lookups: InterviewLookups,
  onReport?: (report: InterviewReport) => void,
): AsyncGenerator<V1ShapedPage<V1ScheduledInterview> & { statuses: InterviewStatusSighting[] }> {
  for await (const page of fetchV3Interviews(session, start)) {
    await loadInterviewPageLookups(session, page.rows, lookups);
    const { rows, report } = interviewsToV1(page.rows, lookups);
    // Panels are per page; drop them once mapped so a long pass stays small.
    for (const iv of page.rows) lookups.interviewersByInterview.delete(iv.id);
    onReport?.(report);
    yield { ...asV1Page(page, rows), statuses: interviewStatusSightings(page.rows) };
  }
}

/** One listed interview's id and Greenhouse status, kept even for rows the v1 mapping drops (to_be_scheduled). */
export interface InterviewStatusSighting {
  id: number;
  application_id: number;
  status: string;
}

export function interviewStatusSightings(rows: ReadonlyArray<{ id: number; application_id?: number | null; status?: string | null }>): InterviewStatusSighting[] {
  const out: InterviewStatusSighting[] = [];
  for (const iv of rows) {
    const status = (iv.status ?? '').trim().toLowerCase();
    if (!Number.isSafeInteger(iv.id) || iv.application_id == null || !status) continue;
    out.push({ id: iv.id, application_id: iv.application_id, status });
  }
  return out;
}

export function newScorecardLookups(): ScorecardLookups {
  return { kits: new Map(), jobInterviews: new Map() };
}

/**
 * /v3/scorecards (submitted only) as v1 /scorecards pages. Refuses to run
 * while the candidate_rating → overall_recommendation table is unapproved.
 */
export async function* fetchV3ScorecardPagesV1(
  session: V3Session,
  start: V3PassStart,
  lookups: ScorecardLookups,
  onReport?: (report: ScorecardReport) => void,
): AsyncGenerator<V1ShapedPage<V1Scorecard>> {
  if (!RECOMMENDATION_MAPPING_APPROVED) {
    throw new Error('Harvest v3 scorecards are off until the recommendation mapping is approved (scorecards.ts).');
  }
  for await (const page of fetchV3Scorecards(session, start)) {
    await loadScorecardPageLookups(session, page.rows, lookups);
    const { rows, report } = scorecardsToV1(page.rows, lookups);
    onReport?.(report);
    yield asV1Page(page, rows);
  }
}
