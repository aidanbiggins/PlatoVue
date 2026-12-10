// /v3/jobs + its child endpoints → the v1 /jobs object persistJobs reads.
//
// v1 embedded the hiring team, openings, departments and offices on each
// job. v3 moved each to its own endpoint, so a job is rebuilt from:
//   /v3/jobs                    id, name, status, dates, requisition_id,
//                               is_template, department_id, office_ids,
//                               custom_fields
//   /v3/job_owners              recruiters / coordinators / sourcers,
//                               with `responsible`
//   /v3/job_hiring_managers     hiring managers
//   /v3/openings                openings (open flag → 'open'/'closed')
//   /v3/close_reasons           opening close_reason_id → name
//   /v3/departments, /v3/offices  id → name
// and handed to persistJobs unchanged. Everything persistJobs and the
// shared helpers read keeps its v1 name, nesting and value type:
//   job.hiring_team.hiring_managers[].id, .recruiters[].{id, responsible}
//   job.openings[].{id, opening_id, status, opened_at, closed_at,
//                   close_reason.name, application_id}
//   job.departments[].name, job.offices[].name
//   job.custom_fields: flat { <slug of display name>: value } (common.ts)

import type { V3Session } from '../greenhouseV3.ts';
import {
  asV1Page,
  byId,
  customFieldsToV1,
  fetchAllV3,
  fetchByParentIds,
  groupBy,
  isPositiveInt,
  updatedSinceQuery,
  V3_ID_CHUNK,
  walkV3,
  type V1ShapedPage,
  type V3WalkStart,
} from './common.ts';
import { fetchV3Departments, fetchV3Offices, type V3Department, type V3Office } from './orgStructure.ts';

export interface V3Job {
  id: number;
  name?: string | null;
  requisition_id?: string | null;
  status?: string | null;
  opened_at?: string | null;
  closed_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  is_template?: boolean | null;
  copied_from_id?: number | null;
  confidential?: boolean | null;
  department_id?: number | null;
  office_ids?: number[] | null;
  custom_fields?: Record<string, unknown> | null;
}

export interface V3JobOwner {
  id: number;
  job_id?: number | null;
  user_id?: number | null;
  type?: string | null;
  responsible?: boolean | null;
}

export interface V3JobHiringManager {
  id: number;
  job_id?: number | null;
  user_id?: number | null;
}

export interface V3Opening {
  id: number;
  job_id?: number | null;
  opening_id?: string | null;
  opened_at?: string | null;
  closed_at?: string | null;
  application_id?: number | null;
  close_reason_id?: number | null;
  open?: boolean | null;
  sort_order?: number | null;
}

export interface V3CloseReason {
  id: number;
  name?: string | null;
}

/** Org-wide id → name tables, loaded once per invocation. */
export interface JobLookups {
  departments: Map<number, V3Department>;
  offices: Map<number, V3Office>;
  closeReasons: Map<number, V3CloseReason>;
}

/** Child rows for any set of jobs; jobsToV1 groups them by job_id. */
export interface JobChildren {
  owners: V3JobOwner[];
  hiringManagers: V3JobHiringManager[];
  openings: V3Opening[];
}

export interface V1HiringTeamMember {
  id: number;
  responsible?: boolean;
}

export interface V1Opening {
  id: number;
  opening_id: string | null;
  status: 'open' | 'closed';
  opened_at: string | null;
  closed_at: string | null;
  application_id: number | null;
  close_reason: { id: number; name: string | null } | null;
}

export interface V1Job {
  id: number;
  name: string | null;
  requisition_id: string | null;
  status: string | null;
  opened_at: string | null;
  closed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  is_template: boolean | null;
  copied_from_id: number | null;
  confidential: boolean;
  departments: Array<{ id: number; name: string | null; parent_id: number | null; external_id: string | null }>;
  offices: Array<{ id: number; name: string | null; location: { name: string | null }; parent_id: number | null; external_id: string | null }>;
  hiring_team: {
    hiring_managers: V1HiringTeamMember[];
    recruiters: V1HiringTeamMember[];
    coordinators: V1HiringTeamMember[];
    sourcers: V1HiringTeamMember[];
  };
  openings: V1Opening[];
  custom_fields: Record<string, unknown>;
}

/** One opening in v1 shape: v3 `open` boolean → v1 status string; close_reason_id → { id, name }. */
export function openingToV1(opening: V3Opening, closeReasons: Map<number, V3CloseReason>): V1Opening {
  const open = typeof opening.open === 'boolean' ? opening.open : opening.closed_at == null;
  const reasonId = opening.close_reason_id;
  return {
    id: opening.id,
    opening_id: opening.opening_id ?? null,
    status: open ? 'open' : 'closed',
    opened_at: opening.opened_at ?? null,
    closed_at: opening.closed_at ?? null,
    application_id: opening.application_id ?? null,
    close_reason: isPositiveInt(reasonId) ? { id: reasonId, name: closeReasons.get(reasonId)?.name ?? null } : null,
  };
}

function owners(rows: readonly V3JobOwner[], type: string, withResponsible: boolean): V1HiringTeamMember[] {
  const seen = new Set<number>();
  const out: V1HiringTeamMember[] = [];
  for (const row of rows) {
    if ((row.type ?? '').toLowerCase() !== type || !isPositiveInt(row.user_id) || seen.has(row.user_id)) continue;
    seen.add(row.user_id);
    out.push(withResponsible ? { id: row.user_id, responsible: row.responsible === true } : { id: row.user_id });
  }
  return out;
}

/**
 * One job in v1 shape from its own child rows. Owners (recruiters,
 * coordinators, sourcers) are listed by USER id ascending: with no owner
 * flagged responsible, persistJobs takes the first recruiter, and v1's first
 * was the lowest user id in sampled jobs (the oldest assignment rarely
 * matched). Hiring managers stay in
 * assignment order: v1's HM order matched no field (ascending in some jobs,
 * descending in others), so some closed reqs differ there whatever we pick.
 * Openings: sort_order, then id.
 */
export function jobToV1(job: V3Job, children: JobChildren, lookups: JobLookups): V1Job {
  const ownerRows = [...children.owners].sort((a, b) => (a.user_id ?? 0) - (b.user_id ?? 0) || a.id - b.id);
  const hmRows = [...children.hiringManagers].sort((a, b) => a.id - b.id);
  const openingRows = [...children.openings].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id);
  const hmSeen = new Set<number>();
  const hiringManagers: V1HiringTeamMember[] = [];
  for (const row of hmRows) {
    if (!isPositiveInt(row.user_id) || hmSeen.has(row.user_id)) continue;
    hmSeen.add(row.user_id);
    hiringManagers.push({ id: row.user_id });
  }
  const department = isPositiveInt(job.department_id) ? lookups.departments.get(job.department_id) : undefined;
  return {
    id: job.id,
    name: job.name ?? null,
    requisition_id: job.requisition_id ?? null,
    status: job.status ?? null,
    opened_at: job.opened_at ?? null,
    closed_at: job.closed_at ?? null,
    created_at: job.created_at ?? null,
    updated_at: job.updated_at ?? null,
    is_template: job.is_template ?? null,
    copied_from_id: job.copied_from_id ?? null,
    confidential: job.confidential === true,
    // v3 has ONE department per job; v1 listed several, and the sync only
    // ever read the first.
    departments: isPositiveInt(job.department_id)
      ? [{ id: job.department_id, name: department?.name ?? null, parent_id: department?.parent_id ?? null, external_id: department?.external_id ?? null }]
      : [],
    offices: (job.office_ids ?? []).filter(isPositiveInt).map((id) => {
      const office = lookups.offices.get(id);
      return { id, name: office?.name ?? null, location: { name: office?.location ?? null }, parent_id: office?.parent_id ?? null, external_id: office?.external_id ?? null };
    }),
    hiring_team: {
      hiring_managers: hiringManagers,
      recruiters: owners(ownerRows, 'recruiter', true),
      coordinators: owners(ownerRows, 'coordinator', true),
      sourcers: owners(ownerRows, 'sourcer', false),
    },
    openings: openingRows.filter((o) => isPositiveInt(o?.id)).map((o) => openingToV1(o, lookups.closeReasons)),
    custom_fields: customFieldsToV1(job.custom_fields),
  };
}

/** A page of jobs in v1 shape; `children` may hold rows for other jobs too. */
export function jobsToV1(jobs: readonly V3Job[], children: JobChildren, lookups: JobLookups): V1Job[] {
  const ownersByJob = groupBy(children.owners, (r) => r.job_id);
  const hmsByJob = groupBy(children.hiringManagers, (r) => r.job_id);
  const openingsByJob = groupBy(children.openings, (r) => r.job_id);
  return jobs.filter((j) => isPositiveInt(j?.id)).map((job) => jobToV1(job, {
    owners: ownersByJob.get(job.id) ?? [],
    hiringManagers: hmsByJob.get(job.id) ?? [],
    openings: openingsByJob.get(job.id) ?? [],
  }, lookups));
}

/** Departments, offices and close reasons as lookup maps (three small full lists). */
export async function fetchV3JobLookups(session: V3Session): Promise<JobLookups> {
  const [departments, offices, closeReasons] = [
    await fetchV3Departments(session),
    await fetchV3Offices(session),
    await fetchAllV3<V3CloseReason>(session, '/v3/close_reasons'),
  ];
  return { departments: byId(departments), offices: byId(offices), closeReasons: byId(closeReasons) };
}

/** Children for the given jobs (job_ids filter, 50 per call), or for every job when `jobIds` is 'all'. */
export async function fetchV3JobChildren(session: V3Session, jobIds: readonly number[] | 'all'): Promise<JobChildren> {
  if (jobIds === 'all') {
    return {
      owners: await fetchAllV3<V3JobOwner>(session, '/v3/job_owners'),
      hiringManagers: await fetchAllV3<V3JobHiringManager>(session, '/v3/job_hiring_managers'),
      openings: await fetchAllV3<V3Opening>(session, '/v3/openings'),
    };
  }
  return {
    owners: await fetchByParentIds<V3JobOwner>(session, '/v3/job_owners', 'job_ids', jobIds),
    hiringManagers: await fetchByParentIds<V3JobHiringManager>(session, '/v3/job_hiring_managers', 'job_ids', jobIds),
    openings: await fetchByParentIds<V3Opening>(session, '/v3/openings', 'job_ids', jobIds),
  };
}

/**
 * A page with more jobs than this pulls every job's children once (and
 * reuses them for later pages) instead of 3 × ceil(n / 50) filtered calls.
 * Full passes take that path; delta pages are usually small.
 */
export const JOB_CHILDREN_BY_ID_MAX = 100;

export interface JobPageOptions {
  /** Pre-loaded lookups (else loaded before the first page). */
  lookups?: JobLookups;
}

/**
 * /v3/jobs pages as v1 /jobs pages. Templates come through (persistJobs
 * deletes them by is_template, as today). Delta: updated_at on the job
 * only; see fetchV3JobIdsWithChildChanges for hiring-team and opening edits.
 */
export async function* fetchV3JobPages(session: V3Session, start: V3WalkStart = {}, opts: JobPageOptions = {}): AsyncGenerator<V1ShapedPage<V1Job>> {
  const lookups = opts.lookups ?? await fetchV3JobLookups(session);
  let allChildren: JobChildren | null = null;
  for await (const page of walkV3<V3Job>(session, '/v3/jobs', start, {})) {
    const ids = page.rows.map((j) => j.id).filter(isPositiveInt);
    let children: JobChildren;
    if (ids.length === 0) children = { owners: [], hiringManagers: [], openings: [] };
    else if (allChildren) children = allChildren;
    else if (ids.length > JOB_CHILDREN_BY_ID_MAX) children = allChildren = await fetchV3JobChildren(session, 'all');
    else children = await fetchV3JobChildren(session, ids);
    yield asV1Page(page, jobsToV1(page.rows, children, lookups));
  }
}

/**
 * Jobs whose hiring team or openings changed since `since`, from the child
 * endpoints' own updated_at. v3 does not say whether those edits bump the
 * job's updated_at, so a delta pass that filters /v3/jobs by updated_at alone
 * could miss a reassigned recruiter or a closed opening. The caller re-pulls
 * these ids (/v3/jobs?ids=…). A REMOVED owner or opening leaves no row to
 * find: only a full pass catches those.
 */
export async function fetchV3JobIdsWithChildChanges(session: V3Session, since: string): Promise<number[]> {
  const query = updatedSinceQuery(since);
  const ids = new Set<number>();
  for (const path of ['/v3/job_owners', '/v3/job_hiring_managers', '/v3/openings']) {
    const rows = await fetchAllV3<{ job_id?: number | null }>(session, path, { ...query, fields: 'id,job_id' });
    for (const row of rows) if (isPositiveInt(row.job_id)) ids.add(row.job_id);
  }
  return [...ids].sort((a, b) => a - b);
}

/** /v3/jobs pages for specific job ids (the follow-up to fetchV3JobIdsWithChildChanges), V3_ID_CHUNK per call. */
export async function* fetchV3JobPagesByIds(session: V3Session, jobIds: readonly number[], opts: JobPageOptions = {}): AsyncGenerator<V1ShapedPage<V1Job>> {
  const lookups = opts.lookups ?? await fetchV3JobLookups(session);
  const unique = [...new Set(jobIds.filter(isPositiveInt))];
  for (let i = 0; i < unique.length; i += V3_ID_CHUNK) {
    const chunk = unique.slice(i, i + V3_ID_CHUNK);
    for await (const page of walkV3<V3Job>(session, '/v3/jobs', {}, { ids: chunk.join(',') })) {
      const children = await fetchV3JobChildren(session, page.rows.map((j) => j.id));
      yield asV1Page(page, jobsToV1(page.rows, children, lookups));
    }
  }
}
