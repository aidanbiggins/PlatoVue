// Deno test suite for the interview stage rule shared by the
// /scheduled_interviews and /scorecards passes.
//
// Run with:
//   deno test supabase/functions/_shared/__tests__/greenhouseInterviewStage.test.ts
//
// The same file also runs under Jest (src/lib/__tests__/greenhouseInterviewStage.test.ts
// maps Deno.test onto Jest's test), so it uses no Deno-only imports.

import {
  interviewStepRows,
  jobIdFromReqId,
  resolveInterviewStage,
  scheduledInterviewStep,
  scorecardStep,
  type InterviewStageMaps,
} from '../greenhouseInterviewStage.ts';

function assertEquals(actual: unknown, expected: unknown, msg = ''): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg ? msg + ': ' : ''}expected ${e}, got ${a}`);
}

function maps(over: Partial<InterviewStageMaps> = {}): InterviewStageMaps {
  return {
    pins: over.pins ?? new Map(),
    stepStages: over.stepStages ?? new Map(),
    nameMap: over.nameMap ?? new Map(),
  };
}

// ---- resolver order -----------------------------------------------------------

Deno.test('a manual pin on the name beats the job stage', () => {
  const m = maps({
    pins: new Map([['final panel interview', 'HM_SCREEN']]),
    stepStages: new Map([['501', 'ONSITE']]),
  });
  assertEquals(resolveInterviewStage('Final Panel Interview', 501, m), { stage: 'HM_SCREEN', source: 'pin' });
});

Deno.test('a pin to skip still wins over the job stage', () => {
  const m = maps({
    pins: new Map([['presentation', null]]),
    stepStages: new Map([['502', 'ONSITE']]),
  });
  assertEquals(resolveInterviewStage('Presentation', 502, m), { stage: null, source: 'pin' });
});

Deno.test('pins match the name case-insensitively and ignore surrounding space', () => {
  const m = maps({ pins: new Map([['final interview', 'FINAL']]), stepStages: new Map([['503', 'ONSITE']]) });
  assertEquals(resolveInterviewStage('  Final INTERVIEW ', 503, m).stage, 'FINAL');
});

Deno.test('the job stage beats the name map and the regex', () => {
  const m = maps({
    stepStages: new Map([['504', 'ONSITE']]),
    nameMap: new Map([['hiring manager interview', 'HM_SCREEN']]),
  });
  assertEquals(resolveInterviewStage('Hiring Manager Interview', 504, m), { stage: 'ONSITE', source: 'job_stage' });
});

Deno.test('a competency-named step resolves through its job stage', () => {
  const m = maps({ stepStages: new Map([['505', 'FINAL']]) });
  assertEquals(resolveInterviewStage('Teamwork & Trust', 505, m), { stage: 'FINAL', source: 'job_stage' });
  // The step id may arrive as a number or a string.
  assertEquals(resolveInterviewStage('Teamwork & Trust', '505', m).stage, 'FINAL');
});

Deno.test('an unknown step falls back to the name map, then the regex', () => {
  const m = maps({ nameMap: new Map([['culture conversation', 'HM_SCREEN']]) });
  assertEquals(resolveInterviewStage('Culture Conversation', 999, m), { stage: 'HM_SCREEN', source: 'name' });
  assertEquals(resolveInterviewStage('Recruiter Phone Screen', 999, m), { stage: 'SCREEN', source: 'name' });
  assertEquals(resolveInterviewStage('Recruiter Phone Screen', null, m), { stage: 'SCREEN', source: 'name' });
});

Deno.test('nothing maps: skipped', () => {
  assertEquals(resolveInterviewStage('Teamwork & Trust', 999, maps()), { stage: null, source: null });
  assertEquals(resolveInterviewStage('', null, maps()), { stage: null, source: null });
});

Deno.test('a job stage mapped to a non-interview stage falls through to the name', () => {
  const m = maps({ stepStages: new Map([['506', 'APPLIED'], ['507', 'OFFER'], ['508', null]]) });
  // Application Review step named like an onsite: the name decides.
  assertEquals(resolveInterviewStage('Technical Interview', 506, m), { stage: 'ONSITE', source: 'name' });
  // Offer-stage step with a name that maps nowhere: skipped.
  assertEquals(resolveInterviewStage('Drive & Ownership', 507, m), { stage: null, source: null });
  // A step whose stage has no mapping row behaves like an unknown step.
  assertEquals(resolveInterviewStage('Hiring Manager Interview', 508, m), { stage: 'HM_SCREEN', source: 'name' });
});

Deno.test('a name map entry outside the interview stages is not used', () => {
  const m = maps({ nameMap: new Map([['hiring manager review', 'APPLIED']]) });
  assertEquals(resolveInterviewStage('Hiring Manager Review', null, m), { stage: null, source: null });
});

Deno.test('an empty name with a known step still resolves by job stage', () => {
  const m = maps({ stepStages: new Map([['509', 'SCREEN']]) });
  assertEquals(resolveInterviewStage('', 509, m), { stage: 'SCREEN', source: 'job_stage' });
});

// ---- /job_stages interviews parsing ----------------------------------------------

Deno.test('interviewStepRows: one row per step, keyed to its stage and job (Harvest docs shape)', () => {
  const stages = [
    {
      id: 72200,
      name: 'Face to Face',
      active: true,
      job_id: 98765,
      priority: 0,
      interviews: [
        { id: 6001, name: 'Cultural Fit Interview', schedulable: true, estimated_minutes: 30, default_interviewer_users: [], interview_kit: { id: 9123, content: '', questions: [] } },
        { id: 6002, name: ' Executive Interview ', schedulable: true, estimated_minutes: 60, default_interviewer_users: [], interview_kit: { id: 9124, content: '', questions: [] } },
      ],
    },
    { id: 72201, name: 'Offer', job_id: 98765, interviews: [] },
  ];
  assertEquals(interviewStepRows('org-1', stages, '2026-10-02T00:00:00.000Z'), [
    { organization_id: 'org-1', gh_interview_id: 6001, gh_stage_id: 72200, job_id: 98765, name: 'Cultural Fit Interview', updated_at: '2026-10-02T00:00:00.000Z' },
    { organization_id: 'org-1', gh_interview_id: 6002, gh_stage_id: 72200, job_id: 98765, name: 'Executive Interview', updated_at: '2026-10-02T00:00:00.000Z' },
  ]);
});

Deno.test('interviewStepRows: skips bad ids, tolerates missing arrays, keeps one row per step', () => {
  const stages = [
    { id: 1, job_id: 10, interviews: null },
    { id: 2, job_id: null, interviews: [{ id: 20, name: '' }, { id: null, name: 'no id' }, null] },
    { id: null, job_id: 10, interviews: [{ id: 30, name: 'stage without id' }] },
    { id: 3, job_id: 10, interviews: [{ id: 20, name: 'Moved step' }] },
    { id: 4, job_id: 10 },
  ];
  assertEquals(interviewStepRows('org-1', stages, 't'), [
    { organization_id: 'org-1', gh_interview_id: 20, gh_stage_id: 3, job_id: 10, name: 'Moved step', updated_at: 't' },
  ]);
  assertEquals(interviewStepRows('org-1', [], 't'), []);
});

// ---- owner's example: a panel sitting and its scorecard land on one stage --------

Deno.test('scheduled interview and scorecard for the same step resolve to the same stage', () => {
  // Shape of req gh-job-1000002: "Final Panel Interview" (stage 3000001, mapped ONSITE) holds competency-named steps 4000001 and 4000002.
  const stepStages = new Map<string, string | null>([
    ['90000095004', 'ONSITE'],
    ['90000096004', 'ONSITE'],
  ]);
  const m = maps({ stepStages });
  for (const [stepId, name] of [[90000095004, 'Teamwork & Trust'], [90000096004, 'Drive & Ownership']] as const) {
    const scheduled = scheduledInterviewStep({ interview: { id: stepId, name } });
    const scorecard = scorecardStep({ interview: name, interview_step: { id: stepId, name } });
    assertEquals(scheduled, { name, stepId });
    assertEquals(scorecard, { name, stepId });
    const a = resolveInterviewStage(scheduled.name, scheduled.stepId, m);
    const b = resolveInterviewStage(scorecard.name, scorecard.stepId, m);
    assertEquals(a, { stage: 'ONSITE', source: 'job_stage' });
    assertEquals(b, a);
  }
  // Without the step link (today's behaviour) both are skipped.
  assertEquals(resolveInterviewStage('Teamwork & Trust', 90000095004, maps()).stage, null);
});

Deno.test('scorecardStep reads the flattened interview_id and the step name when interview is absent', () => {
  assertEquals(scorecardStep({ interview: null, interview_step: { id: 7, name: ' Panel ' } }), { name: 'Panel', stepId: 7 });
  assertEquals(scorecardStep({ interview_id: 8 }), { name: '', stepId: 8 });
  assertEquals(scheduledInterviewStep({ interview: null }), { name: '', stepId: null });
});

Deno.test('jobIdFromReqId reads Greenhouse req ids only', () => {
  assertEquals(jobIdFromReqId('gh-job-9000097004'), '9000097004');
  assertEquals(jobIdFromReqId('REQ-1'), null);
  assertEquals(jobIdFromReqId(null), null);
});
