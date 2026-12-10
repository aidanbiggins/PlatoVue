// Harvest v3 → v1-shaped scorecards, for persistScorecards
// (greenhouse-backfill/index.ts) and scorecardStep
// (_shared/greenhouseInterviewStage.ts). Pure mapper + GET-only fetchers.
// Wired into greenhouse-backfill through activityPages.ts (step 3).
//
// ┌──────────────────────────────┬───────────────────────────────────────────┬───────────────────────────────────────────┐
// │ v1 field read by persist     │ v3 source                                 │ Difference / risk                         │
// ├──────────────────────────────┼───────────────────────────────────────────┼───────────────────────────────────────────┤
// │ (all rows were submitted)    │ status = 'complete' only                  │ v3 also returns drafts: dropped (and the  │
// │                              │                                           │ fetch asks for status=complete).          │
// │ id, application_id           │ id, application_id                        │ Event id gh-evt-<app>-fb-<id>: v3 id must │
// │                              │                                           │ equal v1 scorecard id. UNVERIFIED.        │
// │ submitted_at                 │ created_at (else submitted_at)            │ v1's submitted_at is v3's created_at:     │
// │                              │                                           │ sampled cards matched live to the ms.     │
// │                              │                                           │ v3 submitted_at is the                    │
// │                              │                                           │ later "moved to complete" time.           │
// │ interview_step {id, name}    │ interview_kit_id → /v3/interview_kits     │ The step id is metadata.gh_interview_id,  │
// │ interview (name string)      │ .job_interview_id; else the scorecard's   │ the join to interviews. Missing kit and   │
// │                              │ /v3/interviewers row → interview →        │ panel → null step (persist then matches   │
// │                              │ job_interview_id. Name: /v3/job_interviews│ on candidate + stage + time). Counted.    │
// │ submitted_by {id}            │ submitter_id                              │ Same id space (users).                    │
// │ interviewer {id}             │ interviewer_id                            │ Same.                                     │
// │ overall_recommendation       │ candidate_rating via                      │ strong_no is new spelling of v1           │
// │                              │ V3_TO_V1_RECOMMENDATION_PENDING_APPROVAL  │ definitely_not. Owner APPROVED 2026-10-04.│
// │ questions[].answer (only a   │ notes ("Key Take-Aways"), private_notes   │ v1 listed both notes as questions. Select │
// │   word count is kept)        │ ("Private Notes"), and                    │ answers (option labels) are not loaded,   │
// │                              │ /v3/scorecard_question_answers answer /   │ so answer_words undercounts scorecards    │
// │                              │ boolean_value                             │ with select questions. Counted.           │
// └──────────────────────────────┴───────────────────────────────────────────┴───────────────────────────────────────────┘
//
// Delta: v1 `updated_after=<iso>` → v3 `updated_at=gte|<iso>`, plus
// status=complete.

import type { HarvestV3Page, V3Session } from '../greenhouseV3.ts';
import type { V3Interview, V3Interviewer, V3JobInterview } from './interviews.ts';
import { bump, fetchV3ByIds, missingIds, paginateV3List, type V3PassStart } from './v3Fetch.ts';

export interface V3Scorecard {
  id: number;
  application_id: number | null;
  interview_kit_id?: number | null;
  interviewer_id?: number | null;
  submitter_id?: number | null;
  status?: string | null;
  submitted_at?: string | null;
  created_at?: string | null;
  interviewed_at?: string | null;
  candidate_rating?: string | null;
  notes?: string | null;
  private_notes?: string | null;
}

export interface V3InterviewKit { id: number; job_interview_id?: number | null; job_id?: number | null }

export interface V3ScorecardAnswer {
  id: number;
  scorecard_id: number;
  answer?: string | null;
  boolean_value?: boolean | null;
  value?: unknown;
}

/** Exactly what persistScorecards reads. */
export interface V1Scorecard {
  id: number;
  application_id?: number | null;
  submitted_at?: string | null;
  interview?: string | null;
  interview_step?: { id?: number; name?: string | null } | null;
  submitted_by?: { id?: number | null } | null;
  interviewer?: { id?: number | null } | null;
  overall_recommendation?: string | null;
  questions?: Array<{ answer?: string | null }> | null;
  /**
   * When the interview happened, as the scorecard records it (v1 and v3 both
   * carry `interviewed_at`). For a card filed without a Greenhouse booking it
   * is the day the interviewer picked, at a placeholder noon: a date, not a
   * clock time. Null when Greenhouse has none.
   */
  interviewed_at?: string | null;
}

export interface ScorecardLookups {
  kits: Map<number, V3InterviewKit>;
  jobInterviews: Map<number, V3JobInterview>;
  /** scorecard id → its /v3/interviewers row (the second path to the step). */
  interviewerByScorecard?: Map<number, V3Interviewer>;
  /** interview id → interview (for job_interview_id via the interviewer row). */
  interviews?: Map<number, Pick<V3Interview, 'id' | 'job_interview_id'>>;
  /** scorecard id → its question answers. Absent = not loaded (counted). */
  answersByScorecard?: Map<number, V3ScorecardAnswer[]>;
}

export type ScorecardDifference =
  | 'dropped_draft'
  | 'step_from_interviewer_row'
  | 'step_missing'
  | 'step_name_missing'
  | 'rating_unmapped'
  | 'answers_not_loaded'
  | 'select_answer_not_counted';

export type ScorecardReport = Partial<Record<ScorecardDifference, number>>;

/**
 * ================== OWNER APPROVED 2026-10-04 (was: pending approval) ==================
 * v3 candidate_rating → the v1 overall_recommendation label stored in
 * events.metadata.overall_recommendation. Readers: interviewerLoadService
 * (POSITIVE = yes, strong_yes; NEGATIVE = no, definitely_not), the interview
 * calendar and interviewer drawer labels.
 *
 *   v3 candidate_rating │ proposed v1 label │ why
 *   ────────────────────┼───────────────────┼──────────────────────────────────────────────
 *   strong_no           │ definitely_not    │ v3 docs: strong_no is "Definitely Not" in the UI
 *   no                  │ no                │ same word
 *   yes                 │ yes               │ same word
 *   strong_yes          │ strong_yes        │ same word
 *   no_decision         │ no_decision       │ same word (submitted without a choice)
 *   anything else       │ null (counted)    │ never guessed
 *
 * Changing this changes the recommendation mix and the interviewer skew
 * numbers. The owner approved this table on 2026-10-04; the sync refuses the
 * v3 scorecards path while RECOMMENDATION_MAPPING_APPROVED is false. The
 * constant keeps its old name so existing imports keep working.
 * ================================================================================
 */
export const V3_TO_V1_RECOMMENDATION_PENDING_APPROVAL: Readonly<Record<string, string>> = {
  strong_no: 'definitely_not',
  no: 'no',
  yes: 'yes',
  strong_yes: 'strong_yes',
  no_decision: 'no_decision',
};
export const RECOMMENDATION_MAPPING_APPROVED = true;

/** The step (job interview) a scorecard answers: via its kit, else via its panel row's interview. */
export function scorecardStepId(sc: V3Scorecard, lookups: ScorecardLookups, report: ScorecardReport = {}): number | null {
  const viaKit = sc.interview_kit_id != null ? lookups.kits.get(sc.interview_kit_id)?.job_interview_id : null;
  if (viaKit != null) return viaKit;
  const row = lookups.interviewerByScorecard?.get(sc.id);
  const viaPanel = row ? lookups.interviews?.get(row.interview_id)?.job_interview_id : null;
  if (viaPanel != null) {
    bump(report, 'step_from_interviewer_row');
    return viaPanel;
  }
  bump(report, 'step_missing');
  return null;
}

export function scorecardToV1(sc: V3Scorecard, lookups: ScorecardLookups, report: ScorecardReport = {}): V1Scorecard | null {
  if ((sc.status ?? '').trim().toLowerCase() !== 'complete') {
    bump(report, 'dropped_draft');
    return null;
  }
  const stepId = scorecardStepId(sc, lookups, report);
  const name = stepId != null ? (lookups.jobInterviews.get(stepId)?.name ?? '').trim() || null : null;
  if (stepId != null && !name) bump(report, 'step_name_missing');

  let recommendation: string | null = null;
  if (sc.candidate_rating != null && sc.candidate_rating !== '') {
    recommendation = V3_TO_V1_RECOMMENDATION_PENDING_APPROVAL[sc.candidate_rating.trim().toLowerCase()] ?? null;
    if (recommendation === null) bump(report, 'rating_unmapped');
  }

  // v1 listed the two note boxes as questions with id null, then the kit's
  // questions. Only a word count of these is ever kept.
  const questions: Array<{ answer?: string | null }> = [];
  if (sc.notes) questions.push({ answer: sc.notes });
  if (sc.private_notes) questions.push({ answer: sc.private_notes });
  const answers = lookups.answersByScorecard?.get(sc.id);
  if (!lookups.answersByScorecard) bump(report, 'answers_not_loaded');
  for (const a of answers ?? []) {
    if (a.answer) questions.push({ answer: a.answer });
    else if (typeof a.boolean_value === 'boolean') questions.push({ answer: a.boolean_value ? 'Yes' : 'No' });
    else if (a.value != null && a.value !== '') bump(report, 'select_answer_not_counted');
  }

  return {
    id: sc.id,
    application_id: sc.application_id,
    // v1 dated feedback at the scorecard's creation (= v3 created_at); kept so feedback latency does not move.
    submitted_at: sc.created_at ?? sc.submitted_at ?? null,
    interview: name,
    interview_step: stepId != null ? { id: stepId, name } : null,
    submitted_by: sc.submitter_id != null ? { id: sc.submitter_id } : null,
    interviewer: sc.interviewer_id != null ? { id: sc.interviewer_id } : null,
    overall_recommendation: recommendation,
    questions,
    interviewed_at: sc.interviewed_at ?? null,
  };
}

export function scorecardsToV1(rows: V3Scorecard[], lookups: ScorecardLookups): { rows: V1Scorecard[]; report: ScorecardReport } {
  const report: ScorecardReport = {};
  const out: V1Scorecard[] = [];
  for (const sc of rows) {
    const v1 = scorecardToV1(sc, lookups, report);
    if (v1) out.push(v1);
  }
  return { rows: out, report };
}

// ----- Fetch (GET-only) -----------------------------------------------------

/** /v3/scorecards pages: submitted only, delta by updated_at. */
export function fetchV3Scorecards(session: V3Session, start: V3PassStart): AsyncGenerator<HarvestV3Page<V3Scorecard>> {
  return paginateV3List<V3Scorecard>(session, '/v3/scorecards', 'updated_at', start, { status: 'complete' });
}

/**
 * Kits, step names, answers, and (for scorecards whose kit gives no step)
 * the panel row + interview. Mutates and returns `lookups`.
 */
export async function loadScorecardPageLookups(session: V3Session, rows: V3Scorecard[], lookups: ScorecardLookups): Promise<ScorecardLookups> {
  const done = rows.filter((r) => (r.status ?? '').toLowerCase() === 'complete');
  const kitIds = missingIds(done, (r) => r.interview_kit_id, lookups.kits);
  for (const k of await fetchV3ByIds<V3InterviewKit>(session, '/v3/interview_kits', 'ids', kitIds)) lookups.kits.set(k.id, k);

  const noStep = done.filter((r) => r.interview_kit_id == null || lookups.kits.get(r.interview_kit_id)?.job_interview_id == null);
  if (noStep.length) {
    lookups.interviewerByScorecard ??= new Map();
    lookups.interviews ??= new Map();
    const panel = await fetchV3ByIds<V3Interviewer>(session, '/v3/interviewers', 'scorecard_ids', noStep.map((r) => r.id));
    for (const p of panel) if (p.scorecard_id != null) lookups.interviewerByScorecard.set(p.scorecard_id, p);
    const ivIds = missingIds(panel, (p) => p.interview_id, lookups.interviews);
    for (const iv of await fetchV3ByIds<V3Interview>(session, '/v3/interviews', 'ids', ivIds)) lookups.interviews.set(iv.id, iv);
  }

  const stepIds = new Set<number>();
  for (const r of done) {
    const s = scorecardStepId(r, lookups);
    if (s != null && !lookups.jobInterviews.has(s)) stepIds.add(s);
  }
  for (const j of await fetchV3ByIds<V3JobInterview>(session, '/v3/job_interviews', 'ids', stepIds)) lookups.jobInterviews.set(j.id, j);

  lookups.answersByScorecard ??= new Map();
  const answerIds = done.map((r) => r.id).filter((id) => !lookups.answersByScorecard!.has(id));
  for (const id of answerIds) lookups.answersByScorecard.set(id, []);
  for (const a of await fetchV3ByIds<V3ScorecardAnswer>(session, '/v3/scorecard_question_answers', 'scorecard_ids', answerIds)) {
    lookups.answersByScorecard.get(a.scorecard_id)?.push(a);
  }
  return lookups;
}
