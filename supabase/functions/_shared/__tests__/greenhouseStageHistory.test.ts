// Deno test suite for the stage-history row rule (/v3/application_stages).
//
// Run with:
//   deno test supabase/functions/_shared/__tests__/greenhouseStageHistory.test.ts
//
// The same file also runs under Jest (src/lib/__tests__/greenhouseStageHistory.test.ts
// maps Deno.test onto Jest's test), so it uses no Deno-only imports.

import { stageHistoryEvent, type GhApplicationStage, type GhInterviewStage } from '../greenhouseStageHistory.ts';

function assertEquals(actual: unknown, expected: unknown, msg?: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg ?? 'assertEquals'}: expected ${e}, got ${a}`);
}

const NOW = new Date('2026-10-05T00:00:00Z');
const ONSITE: GhInterviewStage = { id: 900, job_id: 77, name: 'Onsite Interview' };
const REVIEW: GhInterviewStage = { id: 901, job_id: 77, name: 'Application Review' };
const stageMap = new Map<string, string>([['900', 'ONSITE'], ['901', 'APPLIED']]);

function row(overrides: Partial<GhApplicationStage> = {}): GhApplicationStage {
  return {
    id: 5, application_id: 1234, job_interview_stage_id: 900,
    entered_at: '2026-09-01T15:00:00Z', exited_at: null, current: true, updated_at: '2026-09-02T00:00:00Z',
    ...overrides,
  };
}

function event(r: GhApplicationStage, definition: GhInterviewStage = ONSITE) {
  return stageHistoryEvent('org', r, definition, 'gh-job-77', stageMap, new Map(), NOW);
}

Deno.test('an open application at its current stage is an entry', () => {
  assertEquals(event(row())?.to_stage, 'ONSITE');
});

Deno.test('a passed stage (exited, not current) is an entry', () => {
  assertEquals(event(row({ current: false, exited_at: '2026-09-03T00:00:00Z' }))?.to_stage, 'ONSITE');
});

Deno.test('the stage a closed application ended in (current with an exit time) is an entry', () => {
  const e = event(row({ current: true, exited_at: '2026-09-04T00:00:00Z' }));
  assertEquals(e?.to_stage, 'ONSITE');
  assertEquals(e?.event_at, '2026-09-01T15:00:00.000Z', 'dated by entry, not exit');
  assertEquals((e?.metadata as { exited_at: string | null }).exited_at, '2026-09-04T00:00:00.000Z');
});

Deno.test('a closed application that ended at application review adds no row (applied_at already dates it)', () => {
  assertEquals(event(row({ job_interview_stage_id: 901, current: true, exited_at: '2026-09-04T00:00:00Z' }), REVIEW), null);
});

Deno.test('an open application still at application review keeps its row', () => {
  assertEquals(event(row({ job_interview_stage_id: 901 }), REVIEW)?.to_stage, 'APPLIED');
});

Deno.test('an exit before the entry is still rejected', () => {
  assertEquals(event(row({ exited_at: '2026-08-01T00:00:00Z' })), null);
});
