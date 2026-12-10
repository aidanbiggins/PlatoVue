// Harvest v3 → v1-shaped applications, for persistApplications
// (greenhouse-backfill/index.ts) and the shared helpers it calls
// (_shared/greenhouse.ts resolveCanonicalStage / classifyApplicationOutcome /
// ghEventRow). Pure mapper + GET-only fetchers. Wired into
// greenhouse-backfill through activityPages.ts (step 3).
//
// Design rule: the output is exactly the object persistApplications reads
// today, so candidate rows, event ids, raw_status strings and the client stay
// unchanged. Every place v3 cannot reproduce v1 is counted in the report
// (counts only, never ids or values), never papered over.
//
// ┌──────────────────────────────┬──────────────────────────────────────────────┬──────────────────────────────────────────────┐
// │ v1 field read by persist     │ v3 source                                    │ Difference / risk                            │
// ├──────────────────────────────┼──────────────────────────────────────────────┼──────────────────────────────────────────────┤
// │ id, candidate_id             │ id, candidate_id                             │ Same ids assumed (verify on real data).      │
// │ jobs[0].id                   │ job_id; else prospective_job_ids[] (prospect)│ v1 listed a prospect's jobs in jobs[]; v3    │
// │                              │                                              │ splits job_id / prospective_job_ids. Order   │
// │                              │                                              │ of several prospective jobs unverified.      │
// │ applied_at                   │ created_at (verbatim)                        │ APPLIED event id embeds its epoch ms         │
// │                              │                                              │ (gh-evt-<app>-applied-<ms>): must equal v1   │
// │                              │                                              │ applied_at to the millisecond. UNVERIFIED.   │
// │ status                       │ status: in_process → 'active'; rejected,     │ 'converted' exists in v1 too (unchanged).    │
// │                              │ hired, converted unchanged                   │ Unknown values pass through, counted.        │
// │ current_stage {id, name}     │ job_interview_stage_id + stage_name          │ v3 nulls the stage id on terminal apps;      │
// │                              │ (name else /v3/job_interview_stages lookup); │ v1 kept the last stage of a REJECTED app.    │
// │                              │ rejected/converted apps:                     │ Fallback: caller's /v3/application_stages    │
// │                              │ lastStageByApplication. HIRED apps: null.    │ map. v1 sent null for a HIRED app ("A hired  │
// │                              │                                              │ application no longer has a current stage",  │
// │                              │                                              │ v1 docs; all live hires in the shadow sample read     │
// │                              │                                              │ APPLIED), so v3's stage is dropped there.    │
// │ rejection_reason {name,      │ rejection_reason_id → /v3/rejection_reasons  │ type.key mapped to v1's type.name ('They     │
// │   type{name}}                │ (include_defaults=true) name + type.key      │ rejected us' = withdrew). SECURITY_CONCERN   │
// │                              │                                              │ is new: treated like v1 'None specified'.    │
// │ source {id, public_name}     │ source_id → /v3/sources name                 │ v1 public_name vs v3 name: same label        │
// │                              │                                              │ UNVERIFIED (changes source filter options).  │
// │ (sourceTypeById map)         │ /v3/sources type.name (sourceTypeMapFromV3)  │ Same as v1 /sources type.name.               │
// │ credited_to {id} (a USER)    │ referrer_id → /v3/referrers user_id          │ Referrers without a user (agencies, external)│
// │                              │                                              │ lose sourced_by_id. Counted.                 │
// │ prospect                     │ prospect                                     │ Same.                                        │
// │ rejected_at, last_activity_at│ rejected_at, last_activity_at                │ Same. No separate withdrawn date (v1 neither)│
// └──────────────────────────────┴──────────────────────────────────────────────┴──────────────────────────────────────────────┘
//
// Delta: v1 `last_activity_after=<iso>` → v3 `last_activity_at=gte|<iso>`.

import type { HarvestV3Page, V3Session } from '../greenhouseV3.ts';
import { byId, bump, fetchV3All, fetchV3ByIds, missingIds, paginateV3List, type V3PassStart } from './v3Fetch.ts';

// ----- v3 shapes (fields read) ----------------------------------------------

export interface V3Application {
  id: number;
  candidate_id: number | null;
  job_id: number | null;
  prospective_job_ids?: number[] | null;
  created_at: string | null;
  last_activity_at?: string | null;
  rejected_at?: string | null;
  status?: string | null;
  stage_id?: number | null;
  job_interview_stage_id?: number | null;
  stage_name?: string | null;
  rejection_reason_id?: number | null;
  source_id?: number | null;
  referrer_id?: number | null;
  prospect?: boolean | null;
}

export interface V3Source { id: number; name?: string | null; type?: { id?: number | null; name?: string | null } | null }
export interface V3Referrer { id: number; user_id?: number | null; name?: string | null }
export interface V3RejectionReason { id: number; name?: string | null; type?: { id?: number | null; key?: string | null; name?: string | null } | null }
export interface V3JobInterviewStage { id: number; job_id?: number | null; name?: string | null }

// ----- v1 shape (exactly what persistApplications reads) ---------------------

export interface V1Application {
  id: number;
  candidate_id?: number;
  jobs?: Array<{ id?: number }>;
  applied_at?: string | null;
  last_activity_at?: string | null;
  rejected_at?: string | null;
  status?: string;
  current_stage?: { id?: number | string; name?: string } | null;
  rejection_reason?: { name?: string | null; type?: { name?: string } | null } | null;
  source?: { id?: number | string; public_name?: string } | null;
  credited_to?: { id?: number | null } | null;
  prospect?: boolean | null;
}

export interface ApplicationLookups {
  sources: Map<number, V3Source>;
  referrers: Map<number, V3Referrer>;
  rejectionReasons: Map<number, V3RejectionReason>;
  stages: Map<number, V3JobInterviewStage>;
  /**
   * application id → job_interview_stage_id of its latest /v3/application_stages
   * row. v3 nulls job_interview_stage_id on terminal applications; v1 kept
   * the stage the person was rejected / hired in. Optional: when absent,
   * terminal applications with no stage are counted, not guessed.
   */
  lastStageByApplication?: Map<number, number>;
}

export type ApplicationDifference =
  | 'skipped_no_job'
  | 'prospect_jobs_from_prospective_job_ids'
  | 'status_in_process_to_active'
  | 'status_unknown_passed_through'
  | 'stage_from_application_stages'
  | 'stage_dropped_on_hired'
  | 'stage_missing_on_terminal'
  | 'stage_name_from_lookup'
  | 'stage_name_missing'
  | 'source_not_in_lookup'
  | 'referrer_not_in_lookup'
  | 'referrer_without_user'
  | 'rejection_reason_not_in_lookup'
  | 'rejection_type_unknown';

export type ApplicationReport = Partial<Record<ApplicationDifference, number>>;

// ----- Mapping tables -------------------------------------------------------

/** v3 application status → the v1 string persist and raw_status use. */
export const V3_TO_V1_APPLICATION_STATUS: Readonly<Record<string, string>> = {
  in_process: 'active',
  active: 'active',
  rejected: 'rejected',
  hired: 'hired',
  converted: 'converted',
};

/**
 * v3 rejection-reason type.key → v1 type.name. classifyApplicationOutcome
 * compares the lower-cased name with 'they rejected us' (withdrew). Keyed on
 * the stable key, not the display name, so a relabel cannot flip outcomes.
 */
export const V3_REJECTION_TYPE_NAME: Readonly<Record<string, string>> = {
  WE_REJECTED_THEM: 'We rejected them',
  THEY_REJECTED_US: 'They rejected us',
  NONE_SPECIFIED: 'None specified',
  SECURITY_CONCERN: 'Security concern',
};

/** Terminal statuses whose v1 row still named the stage the person left in. */
const TERMINAL_WITH_STAGE = new Set(['rejected', 'converted']);

// ----- Mapper ---------------------------------------------------------------

/** One v3 application as the v1 object, or null when v1 would have skipped it (no job). */
export function applicationToV1(app: V3Application, lookups: ApplicationLookups, report: ApplicationReport = {}): V1Application | null {
  let jobIds: number[] = app.job_id != null ? [app.job_id] : [];
  if (jobIds.length === 0 && Array.isArray(app.prospective_job_ids) && app.prospective_job_ids.length > 0) {
    jobIds = app.prospective_job_ids.filter((id) => id != null);
    if (jobIds.length) bump(report, 'prospect_jobs_from_prospective_job_ids');
  }
  if (jobIds.length === 0) {
    bump(report, 'skipped_no_job');
    return null;
  }

  const rawStatus = (app.status ?? '').trim();
  let status = V3_TO_V1_APPLICATION_STATUS[rawStatus.toLowerCase()];
  if (rawStatus.toLowerCase() === 'in_process') bump(report, 'status_in_process_to_active');
  if (status === undefined) {
    status = rawStatus;
    if (rawStatus) bump(report, 'status_unknown_passed_through');
  }

  // A hired application has no current stage in v1 (docs: "A hired
  // application no longer has a current stage"), whatever v3 still says.
  if (status === 'hired') {
    if (app.job_interview_stage_id != null || (app.stage_name ?? '').trim()) bump(report, 'stage_dropped_on_hired');
    return v1Row(app, jobIds, status, null, lookups, report);
  }

  // Current stage: the job interview stage definition id is the id
  // gh_stage_mapping is keyed by (v1 job_stage id; assumed equal).
  let stageId: number | null = app.job_interview_stage_id ?? null;
  if (stageId == null && TERMINAL_WITH_STAGE.has(status)) {
    const last = lookups.lastStageByApplication?.get(app.id);
    if (last != null) {
      stageId = last;
      bump(report, 'stage_from_application_stages');
    } else if (!app.stage_name) {
      bump(report, 'stage_missing_on_terminal');
    }
  }
  let stageName = (app.stage_name ?? '').trim() || null;
  if (!stageName && stageId != null) {
    const def = lookups.stages.get(stageId);
    if (def?.name) {
      stageName = def.name;
      bump(report, 'stage_name_from_lookup');
    } else {
      bump(report, 'stage_name_missing');
    }
  }
  const currentStage = stageId != null || stageName
    ? { ...(stageId != null ? { id: stageId } : {}), ...(stageName ? { name: stageName } : {}) }
    : null;
  return v1Row(app, jobIds, status, currentStage, lookups, report);
}

/** The rest of the v1 object: everything but the stage. */
function v1Row(
  app: V3Application,
  jobIds: number[],
  status: string,
  currentStage: V1Application['current_stage'],
  lookups: ApplicationLookups,
  report: ApplicationReport,
): V1Application {
  let rejectionReason: V1Application['rejection_reason'] = null;
  if (app.rejection_reason_id != null) {
    const r = lookups.rejectionReasons.get(app.rejection_reason_id);
    if (!r) {
      bump(report, 'rejection_reason_not_in_lookup');
    } else {
      const key = (r.type?.key ?? '').trim().toUpperCase();
      let typeName = V3_REJECTION_TYPE_NAME[key];
      if (typeName === undefined) {
        typeName = (r.type?.name ?? '').trim();
        bump(report, 'rejection_type_unknown');
      }
      rejectionReason = { name: r.name ?? null, type: typeName ? { name: typeName } : null };
    }
  }

  let source: V1Application['source'] = null;
  if (app.source_id != null) {
    const s = lookups.sources.get(app.source_id);
    if (!s) bump(report, 'source_not_in_lookup');
    source = { id: app.source_id, ...(s?.name ? { public_name: s.name } : {}) };
  }

  let creditedTo: V1Application['credited_to'] = null;
  if (app.referrer_id != null) {
    const ref = lookups.referrers.get(app.referrer_id);
    if (!ref) bump(report, 'referrer_not_in_lookup');
    else if (ref.user_id == null) bump(report, 'referrer_without_user');
    else creditedTo = { id: ref.user_id };
  }

  return {
    id: app.id,
    ...(app.candidate_id != null ? { candidate_id: app.candidate_id } : {}),
    jobs: jobIds.map((id) => ({ id })),
    applied_at: app.created_at ?? null,
    last_activity_at: app.last_activity_at ?? null,
    rejected_at: app.rejected_at ?? null,
    status,
    current_stage: currentStage,
    rejection_reason: rejectionReason,
    source,
    credited_to: creditedTo,
    prospect: typeof app.prospect === 'boolean' ? app.prospect : null,
  };
}

/** A page of v3 applications as v1 rows, plus the difference counts. */
export function applicationsToV1(rows: V3Application[], lookups: ApplicationLookups): { rows: V1Application[]; report: ApplicationReport } {
  const report: ApplicationReport = {};
  const out: V1Application[] = [];
  for (const app of rows) {
    const v1 = applicationToV1(app, lookups, report);
    if (v1) out.push(v1);
  }
  return { rows: out, report };
}

/**
 * The sourceTypeById map persistApplications takes (loadSourceTypes in the
 * backfill builds it from v1 /sources): source id → type name.
 */
export function sourceTypeMapFromV3(sources: Iterable<V3Source>): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of sources) {
    const t = s.type?.name?.trim();
    if (s.id != null && t) out.set(String(s.id), t);
  }
  return out;
}

// ----- Fetch (GET-only) -----------------------------------------------------

/** /v3/applications pages; delta by last activity, as v1 did. */
export function fetchV3Applications(session: V3Session, start: V3PassStart): AsyncGenerator<HarvestV3Page<V3Application>> {
  return paginateV3List<V3Application>(session, '/v3/applications', 'last_activity_at', start);
}

/** Lookups that stay valid for a whole pass: every source and rejection reason (both small). */
export async function loadApplicationTaxonomies(session: V3Session): Promise<Pick<ApplicationLookups, 'sources' | 'rejectionReasons'>> {
  const [sources, reasons] = await Promise.all([
    fetchV3All<V3Source>(session, '/v3/sources'),
    // Greenhouse's built-in reasons are excluded unless asked for.
    fetchV3All<V3RejectionReason>(session, '/v3/rejection_reasons', { include_defaults: true }),
  ]);
  return { sources: byId(sources), rejectionReasons: byId(reasons) };
}

/**
 * Fill the per-page lookups (referrers, stage definitions) for ids the cache
 * does not hold yet. Mutates and returns `lookups`.
 */
export async function loadApplicationPageLookups(session: V3Session, rows: V3Application[], lookups: ApplicationLookups): Promise<ApplicationLookups> {
  const referrerIds = missingIds(rows, (r) => r.referrer_id, lookups.referrers);
  for (const r of await fetchV3ByIds<V3Referrer>(session, '/v3/referrers', 'ids', referrerIds)) lookups.referrers.set(r.id, r);
  const stageIds = missingIds(
    rows.filter((r) => !(r.stage_name ?? '').trim() && (r.status ?? '').trim().toLowerCase() !== 'hired'),
    (r) => r.job_interview_stage_id ?? lookups.lastStageByApplication?.get(r.id),
    lookups.stages,
  );
  for (const s of await fetchV3ByIds<V3JobInterviewStage>(session, '/v3/job_interview_stages', 'ids', stageIds)) lookups.stages.set(s.id, s);
  return lookups;
}

/**
 * application id → job_interview_stage_id of the stage it was last in, from
 * /v3/application_stages (the row with the latest entered_at), for terminal
 * applications whose own job_interview_stage_id is null.
 */
export async function loadLastStages(session: V3Session, applicationIds: number[]): Promise<Map<number, number>> {
  type Row = { application_id: number; job_interview_stage_id: number; entered_at: string | null; current?: boolean };
  const rows = await fetchV3ByIds<Row>(session, '/v3/application_stages', 'application_ids', applicationIds);
  return lastStageFromHistory(rows);
}

/** Pure part of loadLastStages: the current row wins, else the latest entered_at. */
export function lastStageFromHistory(
  rows: Array<{ application_id: number; job_interview_stage_id: number; entered_at: string | null; current?: boolean }>,
): Map<number, number> {
  const best = new Map<number, { stage: number; current: boolean; at: number }>();
  for (const r of rows) {
    if (r.application_id == null || r.job_interview_stage_id == null) continue;
    const at = r.entered_at ? Date.parse(r.entered_at) : Number.NEGATIVE_INFINITY;
    const cur = r.current === true;
    const prev = best.get(r.application_id);
    if (!prev || (cur && !prev.current) || (cur === prev.current && at > prev.at)) {
      best.set(r.application_id, { stage: r.job_interview_stage_id, current: cur, at });
    }
  }
  return new Map([...best].map(([app, v]) => [app, v.stage]));
}
