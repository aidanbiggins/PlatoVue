// Which canonical stage a Greenhouse interview stands for.
//
// One rule for every writer that turns an interview into an event: the
// /scheduled_interviews pass (INTERVIEW_SCHEDULED / INTERVIEW_COMPLETED /
// SCREEN_COMPLETED and the stage entry) and the /scorecards pass
// (FEEDBACK_SUBMITTED). Both carry Greenhouse's interview STEP id
// (`interview.id` on a scheduled interview, `interview_step.id` on a
// scorecard), and Harvest's /job_stages lists each stage's steps under
// `interviews[].id`, so the step tells us the job stage it sits in no matter
// what the step is called. Names alone are not enough: panels named after a
// competency or an interviewer ("Teamwork & Trust") say nothing
// about the stage.
//
// Order:
//   1. An admin pin on the interview name (gh_interview_names.override_set).
//      A pin to "skip" (override_stage null) still wins and skips.
//   2. The job stage that contains the step, through the tenant's
//      gh_stage_mapping (manual mappings included), when that stage is an
//      interview stage. A step on a stage mapped elsewhere (Application
//      Review → APPLIED, Offer) falls through.
//   3. The interview name: the tenant's stage-name mapping, then the regex.
//   4. Nothing: the interview is skipped, never guessed.

import { mapStageName } from './greenhouse.ts';

/** Canonical stages an interview event may carry. */
export const INTERVIEW_STAGES: ReadonlySet<string> = new Set(['SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL']);

export type InterviewStageSource = 'pin' | 'job_stage' | 'name';

export interface InterviewStageMaps {
  /** Lower-cased interview name → pinned stage; null = pinned to skip. Pinned names only. */
  pins: Map<string, string | null>;
  /** Interview step id → canonical stage of the job stage containing it (null = that stage is unmapped). */
  stepStages: Map<string, string | null>;
  /** Lower-cased stage name → canonical stage, from the tenant's stage mapping. */
  nameMap: Map<string, string>;
}

export interface ResolvedInterviewStage {
  stage: string | null;
  source: InterviewStageSource | null;
}

export function resolveInterviewStage(
  name: string | null | undefined,
  stepId: number | string | null | undefined,
  maps: InterviewStageMaps,
): ResolvedInterviewStage {
  const display = (name ?? '').trim();
  const key = display.toLowerCase();
  if (key && maps.pins.has(key)) {
    const pinned = maps.pins.get(key) ?? null;
    return { stage: pinned && INTERVIEW_STAGES.has(pinned) ? pinned : null, source: 'pin' };
  }
  if (stepId != null && stepId !== '') {
    const fromStage = maps.stepStages.get(String(stepId));
    if (fromStage && INTERVIEW_STAGES.has(fromStage)) return { stage: fromStage, source: 'job_stage' };
  }
  if (key) {
    const byName = maps.nameMap.get(key) ?? mapStageName(display);
    if (byName && INTERVIEW_STAGES.has(byName)) return { stage: byName, source: 'name' };
  }
  return { stage: null, source: null };
}

export interface InterviewStep {
  name: string;
  stepId: number | null;
}

/** The step a /scheduled_interviews row was booked against: `interview: { id, name }`. */
export function scheduledInterviewStep(iv: { interview?: { id?: number | null; name?: string | null } | null }): InterviewStep {
  return { name: (iv.interview?.name ?? '').trim(), stepId: iv.interview?.id ?? null };
}

/**
 * The step a /scorecards row answers: `interview_step: { id, name }`, with the
 * legacy `interview` name string kept first for the name (unchanged from the
 * original ingest) and a flattened `interview_id` some payloads carry.
 */
export function scorecardStep(sc: {
  interview?: string | null;
  interview_step?: { id?: number | null; name?: string | null } | null;
  interview_id?: number | null;
}): InterviewStep {
  return {
    name: (sc.interview ?? sc.interview_step?.name ?? '').trim(),
    stepId: sc.interview_step?.id ?? sc.interview_id ?? null,
  };
}

/** A Harvest v1 job stage as /job_stages and /jobs/{id}/stages return it (fields we read). */
export interface GhJobStageWithInterviews {
  id?: number | null;
  job_id?: number | null;
  name?: string | null;
  interviews?: Array<{ id?: number | null; name?: string | null } | null> | null;
}

export interface GhInterviewStepRow {
  organization_id: string;
  gh_interview_id: number;
  gh_stage_id: number;
  job_id: number | null;
  name: string | null;
  updated_at: string;
}

function validId(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
}

/**
 * gh_interview_steps rows for a page of job stages: one per interview step,
 * keyed by the step id. A step id seen twice on one page keeps its last
 * stage (Greenhouse files a step under exactly one stage).
 */
export function interviewStepRows(
  organizationId: string,
  stages: GhJobStageWithInterviews[],
  updatedAt: string,
): GhInterviewStepRow[] {
  const out = new Map<number, GhInterviewStepRow>();
  for (const stage of stages ?? []) {
    if (!stage || !validId(stage.id)) continue;
    for (const step of stage.interviews ?? []) {
      if (!step || !validId(step.id)) continue;
      const name = (step.name ?? '').trim();
      out.set(step.id, {
        organization_id: organizationId,
        gh_interview_id: step.id,
        gh_stage_id: stage.id,
        job_id: validId(stage.job_id) ? stage.job_id : null,
        name: name || null,
        updated_at: updatedAt,
      });
    }
  }
  return [...out.values()];
}

/** `gh-job-123` → `123`; null for anything else. */
export function jobIdFromReqId(reqId: string | null | undefined): string | null {
  const m = /^gh-job-(\d+)$/.exec(reqId ?? '');
  return m ? m[1] : null;
}
