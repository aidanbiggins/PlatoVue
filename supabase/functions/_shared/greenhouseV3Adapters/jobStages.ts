// /v3/job_interview_stages (+ /v3/job_interviews) → the v1 /job_stages row
// processJobStages reads: id, name, job_id for gh_stage_mapping, and
// interviews[] {id, name} for gh_interview_steps (interviewStepRows).
//
// PARITY CHECK: gh_stage_mapping.gh_stage_id holds v1 job_stage ids, and
// every manual stage mapping is keyed by them. v3 job_interview_stage ids
// must be the same numbers (the stage-history pass already assumes so).
// Likewise gh_interview_steps.gh_interview_id holds v1 interviews[].id, which
// must equal v3 job_interviews.id. Check both with idParity() in the shadow
// run before switching this resource.

import type { V3Session } from '../greenhouseV3.ts';
import { asV1Page, fetchByParentIds, groupBy, isPositiveInt, walkV3, type V1ShapedPage, type V3WalkStart } from './common.ts';

export interface V3JobInterviewStage {
  id: number;
  job_id?: number | null;
  name?: string | null;
  sort_order?: number | null;
  active?: boolean | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface V3JobInterview {
  id: number;
  job_interview_stage_id?: number | null;
  job_id?: number | null;
  name?: string | null;
  sort_order?: number | null;
  scheduling_type?: string | null;
  duration?: number | null;
  active?: boolean | null;
}

export interface V1JobStageInterview {
  id: number;
  name: string | null;
  schedulable: boolean;
  estimated_minutes: number | null;
}

export interface V1JobStage {
  id: number;
  name: string | null;
  job_id: number | null;
  priority: number | null;
  created_at: string | null;
  updated_at: string | null;
  interviews: V1JobStageInterview[];
}

/**
 * One stage in v1 shape. `interviews` are the stage's job_interviews in plan
 * order (sort_order, then id). v3 priority → sort_order; v1 schedulable =
 * scheduling_type "needs_scheduling" (the reference enum is lowercase, the
 * migration guide writes NEEDS_SCHEDULING, so compare case-insensitively).
 */
export function jobStageToV1(stage: V3JobInterviewStage, interviews: readonly V3JobInterview[] = []): V1JobStage {
  const ordered = [...interviews].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id);
  return {
    id: stage.id,
    name: stage.name ?? null,
    job_id: stage.job_id ?? null,
    priority: stage.sort_order ?? null,
    created_at: stage.created_at ?? null,
    updated_at: stage.updated_at ?? null,
    interviews: ordered.filter((i) => isPositiveInt(i?.id)).map((i) => ({
      id: i.id,
      name: i.name ?? null,
      schedulable: (i.scheduling_type ?? '').toLowerCase() === 'needs_scheduling',
      estimated_minutes: i.duration ?? null,
    })),
  };
}

/** Maps a page of stages, attaching each stage's interviews from the given rows. */
export function jobStagesToV1(stages: readonly V3JobInterviewStage[], interviews: readonly V3JobInterview[]): V1JobStage[] {
  const byStage = groupBy(interviews, (i) => i.job_interview_stage_id);
  return stages.filter((s) => isPositiveInt(s?.id)).map((s) => jobStageToV1(s, byStage.get(s.id) ?? []));
}

/**
 * /v3/job_interview_stages pages as v1 /job_stages pages, each stage carrying
 * its interviews (one /v3/job_interviews call per 50 stages on the page).
 * Active and retired stages and interviews both come back: retired ones keep
 * historical application stages and interviews resolvable.
 */
export async function* fetchV3JobStagePages(session: V3Session, start: V3WalkStart = {}): AsyncGenerator<V1ShapedPage<V1JobStage>> {
  for await (const page of walkV3<V3JobInterviewStage>(session, '/v3/job_interview_stages', start, {})) {
    const ids = page.rows.map((s) => s.id);
    const interviews = ids.length
      ? await fetchByParentIds<V3JobInterview>(session, '/v3/job_interviews', 'job_interview_stage_ids', ids)
      : [];
    yield asV1Page(page, jobStagesToV1(page.rows, interviews));
  }
}

/**
 * Every stage of one job, each with its interviews, in v1 /jobs/{id}/stages
 * shape. The backfill's interview-step learner calls this for a step it has
 * never seen (the v1 path reads /v1/jobs/{id}/stages).
 */
export async function fetchV3JobStagesForJob(session: V3Session, jobId: number | string): Promise<V1JobStage[]> {
  const stages: V3JobInterviewStage[] = [];
  for await (const page of walkV3<V3JobInterviewStage>(session, '/v3/job_interview_stages', {}, { job_ids: String(jobId) })) {
    stages.push(...page.rows);
  }
  const ids = stages.map((s) => s.id).filter(isPositiveInt);
  const interviews = ids.length
    ? await fetchByParentIds<V3JobInterview>(session, '/v3/job_interviews', 'job_interview_stage_ids', ids)
    : [];
  return jobStagesToV1(stages, interviews);
}
