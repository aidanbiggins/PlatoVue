// Harvest v3 → v1-shaped scheduled interviews, for persistScheduledInterviews
// (greenhouse-backfill/index.ts) and scheduledInterviewStep
// (_shared/greenhouseInterviewStage.ts). Pure mapper + GET-only fetchers.
// Wired into greenhouse-backfill through activityPages.ts (step 3).
//
// v1 /scheduled_interviews embedded the panel and the step; v3 splits one
// row into /v3/interviews + /v3/interviewers + /v3/job_interviews.
//
// ┌──────────────────────────────┬──────────────────────────────────────────┬────────────────────────────────────────────┐
// │ v1 field read by persist     │ v3 source                                │ Difference / risk                          │
// ├──────────────────────────────┼──────────────────────────────────────────┼────────────────────────────────────────────┤
// │ id                           │ interviews.id                            │ Event id gh-evt-<app>-int-<id>: v3 id must │
// │                              │                                          │ equal the v1 scheduled_interview id.       │
// │                              │                                          │ UNVERIFIED.                                │
// │ application_id               │ application_id                           │ Same.                                      │
// │ (row listed at all)          │ starts_at AND ends_at, or all-day dates  │ A row with starts_at but NO ends_at (not   │
// │                              │                                          │ all-day) is DROPPED: v3 lists interviews   │
// │                              │                                          │ held without a calendar event (starts_at = │
// │                              │                                          │ when feedback came in, no end); v1         │
// │                              │                                          │ /scheduled_interviews never did. Shadow    │
// │                              │                                          │ runs found every such row absent from      │
// │                              │                                          │ live; every live interview has an end      │
// │                              │                                          │ time.                                      │
// │ status                       │ status, verbatim                         │ to_be_scheduled placeholders are DROPPED   │
// │                              │                                          │ (v1 never listed them). skipped,           │
// │                              │                                          │ collect_feedback, to_be_sent, sent,        │
// │                              │                                          │ received are new: passed through (persist  │
// │                              │                                          │ then uses them for stage entry only) and   │
// │                              │                                          │ counted.                                   │
// │ start/end.date_time          │ starts_at / ends_at                      │ Same instant.                              │
// │ start/end.date (all-day)     │ all_day_start_on / all_day_end_on        │ v1 put all-day dates in .date; persist     │
// │                              │                                          │ skips them (no date_time). Unchanged.      │
// │ interview {id, name}         │ job_interview_id + /v3/job_interviews    │ id = the STEP id, metadata.gh_interview_id,│
// │                              │ name                                     │ the scorecard join key: must equal v1      │
// │                              │                                          │ interview.id. UNVERIFIED. Missing name →   │
// │                              │                                          │ persist skips the row (counted).           │
// │ organizer {id}               │ organizer_id                             │ Same id space (users).                     │
// │ interviewers[] {id,          │ /v3/interviewers?interview_ids= rows:    │ External attendees (user_id null) dropped  │
// │   response_status}           │ user_id, response_status                 │ (persist skipped them; email never kept).  │
// │                              │                                          │ Order: by interviewer row id (v1 order     │
// │                              │                                          │ unverified; affects interviewer_ids array  │
// │                              │                                          │ order only, not counts).                   │
// └──────────────────────────────┴──────────────────────────────────────────┴────────────────────────────────────────────┘
//
// Delta: v1 `updated_after=<iso>` → v3 `updated_at=gte|<iso>` on
// /v3/interviews. Whether a panel change (/v3/interviewers) bumps the
// interview's updated_at is UNVERIFIED; if not, panel edits arrive late.

import type { HarvestV3Page, V3Session } from '../greenhouseV3.ts';
import { bump, fetchV3ByIds, missingIds, paginateV3List, type V3PassStart } from './v3Fetch.ts';

export interface V3Interview {
  id: number;
  application_id: number | null;
  job_id?: number | null;
  job_interview_id: number | null;
  status?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  all_day_start_on?: string | null;
  all_day_end_on?: string | null;
  organizer_id?: number | null;
}

export interface V3Interviewer {
  id: number;
  interview_id: number;
  user_id?: number | null;
  scorecard_id?: number | null;
  response_status?: string | null;
}

export interface V3JobInterview {
  id: number;
  name?: string | null;
  job_interview_stage_id?: number | null;
  job_id?: number | null;
}

/** Exactly what persistScheduledInterviews reads. */
export interface V1ScheduledInterview {
  id: number;
  application_id?: number | null;
  status?: string | null;
  start?: { date_time?: string | null; date?: string | null } | null;
  end?: { date_time?: string | null; date?: string | null } | null;
  interview?: { id?: number; name?: string | null } | null;
  organizer?: { id?: number | null } | null;
  interviewers?: Array<{ id?: number | null; response_status?: string | null; scorecard_id?: number | null }> | null;
}

export interface InterviewLookups {
  /** interview id → its panel rows. */
  interviewersByInterview: Map<number, V3Interviewer[]>;
  jobInterviews: Map<number, V3JobInterview>;
}

export type InterviewDifference =
  | 'dropped_to_be_scheduled'
  | 'dropped_unscheduled_no_end'
  | 'status_new_in_v3'
  | 'status_unknown'
  | 'job_interview_name_missing'
  | 'external_interviewer_dropped'
  | 'response_status_unknown'
  | 'all_day';

export type InterviewReport = Partial<Record<InterviewDifference, number>>;

/** Statuses v1 /scheduled_interviews returned; persist acts on these three. */
export const V1_INTERVIEW_STATUSES: ReadonlySet<string> = new Set(['scheduled', 'awaiting_feedback', 'complete']);
/** Statuses only v3 has. Passed through unchanged (persist treats them as neither done nor scheduled). */
export const V3_ONLY_INTERVIEW_STATUSES: ReadonlySet<string> = new Set(['skipped', 'collect_feedback', 'to_be_sent', 'sent', 'received']);
/** RSVP values persist stores in metadata.responses (interviewerLoadService reads these). */
export const V1_RESPONSE_STATUSES: ReadonlySet<string> = new Set(['needs_action', 'declined', 'tentative', 'accepted']);

/**
 * Whether v1 /scheduled_interviews would have listed this interview: not a
 * to_be_scheduled placeholder, and not a calendar-less record (a start with
 * no end and no all-day dates; the docs only allow a null end when the start
 * is null too, or for all-day events).
 */
export function listedByV1(iv: Pick<V3Interview, 'status' | 'starts_at' | 'ends_at' | 'all_day_start_on'>): boolean {
  if ((iv.status ?? '').trim() === 'to_be_scheduled') return false;
  return !(iv.starts_at && !iv.ends_at && !iv.all_day_start_on);
}

export function interviewToV1(iv: V3Interview, lookups: InterviewLookups, report: InterviewReport = {}): V1ScheduledInterview | null {
  const status = (iv.status ?? '').trim();
  if (status === 'to_be_scheduled') {
    bump(report, 'dropped_to_be_scheduled');
    return null;
  }
  if (!listedByV1(iv)) {
    bump(report, 'dropped_unscheduled_no_end');
    return null;
  }
  if (V3_ONLY_INTERVIEW_STATUSES.has(status)) bump(report, 'status_new_in_v3');
  else if (!V1_INTERVIEW_STATUSES.has(status)) bump(report, 'status_unknown');

  const step = iv.job_interview_id != null ? lookups.jobInterviews.get(iv.job_interview_id) : undefined;
  const name = (step?.name ?? '').trim() || null;
  if (!name) bump(report, 'job_interview_name_missing');

  const allDay = !iv.starts_at && !!iv.all_day_start_on;
  if (allDay) bump(report, 'all_day');

  const panel = [...(lookups.interviewersByInterview.get(iv.id) ?? [])].sort((a, b) => a.id - b.id);
  const interviewers: NonNullable<V1ScheduledInterview['interviewers']> = [];
  for (const p of panel) {
    if (p.user_id == null) {
      bump(report, 'external_interviewer_dropped');
      continue;
    }
    if (p.response_status != null && !V1_RESPONSE_STATUSES.has(p.response_status)) bump(report, 'response_status_unknown');
    interviewers.push({ id: p.user_id, response_status: p.response_status ?? null, scorecard_id: p.scorecard_id ?? null });
  }

  return {
    id: iv.id,
    application_id: iv.application_id,
    status: status || null,
    start: allDay ? { date: iv.all_day_start_on ?? null } : { date_time: iv.starts_at ?? null },
    end: allDay ? { date: iv.all_day_end_on ?? null } : { date_time: iv.ends_at ?? null },
    interview: iv.job_interview_id != null ? { id: iv.job_interview_id, name } : null,
    organizer: iv.organizer_id != null ? { id: iv.organizer_id } : null,
    interviewers,
  };
}

export function interviewsToV1(rows: V3Interview[], lookups: InterviewLookups): { rows: V1ScheduledInterview[]; report: InterviewReport } {
  const report: InterviewReport = {};
  const out: V1ScheduledInterview[] = [];
  for (const iv of rows) {
    const v1 = interviewToV1(iv, lookups, report);
    if (v1) out.push(v1);
  }
  return { rows: out, report };
}

/** Group interviewer rows by interview id. */
export function groupInterviewers(rows: Iterable<V3Interviewer>): Map<number, V3Interviewer[]> {
  const out = new Map<number, V3Interviewer[]>();
  for (const r of rows) {
    if (r?.interview_id == null) continue;
    const list = out.get(r.interview_id) ?? [];
    list.push(r);
    out.set(r.interview_id, list);
  }
  return out;
}

// ----- Fetch (GET-only) -----------------------------------------------------

/** /v3/interviews pages; delta by updated_at. Placeholders are filtered by the mapper (the status filter takes one value). */
export function fetchV3Interviews(session: V3Session, start: V3PassStart): AsyncGenerator<HarvestV3Page<V3Interview>> {
  return paginateV3List<V3Interview>(session, '/v3/interviews', 'updated_at', start);
}

/** Panels for a page of interviews, and step names not yet cached. Mutates and returns `lookups`. */
export async function loadInterviewPageLookups(session: V3Session, rows: V3Interview[], lookups: InterviewLookups): Promise<InterviewLookups> {
  const wanted = rows.filter(listedByV1);
  const panels = await fetchV3ByIds<V3Interviewer>(session, '/v3/interviewers', 'interview_ids', wanted.map((r) => r.id));
  for (const id of wanted.map((r) => r.id)) lookups.interviewersByInterview.set(id, []);
  for (const [id, list] of groupInterviewers(panels)) lookups.interviewersByInterview.set(id, list);
  const stepIds = missingIds(wanted, (r) => r.job_interview_id, lookups.jobInterviews);
  for (const j of await fetchV3ByIds<V3JobInterview>(session, '/v3/job_interviews', 'ids', stepIds)) lookups.jobInterviews.set(j.id, j);
  return lookups;
}

/**
 * Greenhouse's answer for given interview (occurrence) ids, for the bookings
 * sweep (_shared/greenhouseInterviewBookings.ts): the raw v3 status and the
 * v1-shaped row persist reads (null when the mapper drops it, e.g. a
 * to_be_scheduled placeholder, whose status still reaches the sweep). An id
 * v3 does not return is absent from the map: Greenhouse no longer has it.
 * `ids` on /v3/interviews follows the other v3 list endpoints' id filter;
 * UNVERIFIED against Contoso until the first v3 sweep.
 */
export async function fetchV3InterviewsByIdV1(
  session: V3Session,
  ids: number[],
  lookups: InterviewLookups,
): Promise<Map<number, { status: string | null; row: V1ScheduledInterview | null }>> {
  const rows = await fetchV3ByIds<V3Interview>(session, '/v3/interviews', 'ids', ids);
  await loadInterviewPageLookups(session, rows, lookups);
  const out = new Map<number, { status: string | null; row: V1ScheduledInterview | null }>();
  for (const iv of rows) {
    if (!iv || !Number.isSafeInteger(iv.id)) continue;
    out.set(iv.id, { status: (iv.status ?? '').trim() || null, row: interviewToV1(iv, lookups) });
    lookups.interviewersByInterview.delete(iv.id);
  }
  return out;
}
