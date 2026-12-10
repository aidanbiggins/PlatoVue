/**
 * No persisted or transferred candidate shape carries a name. These are the
 * shapes the boundary rests on; a `name` field on any of them is a leak.
 */
import { CANDIDATE_COLUMNS, selectFor } from '../tableColumns';
import { evidenceRowOf } from '../evidenceRows';
import { transformRawData } from '../rowTransform';
import { CACHE_SCHEMA_VERSION } from '../dataCache';
import type { Candidate, Requisition } from '../../types';

const CANARY = 'Zelda Fixture-Private';

describe('candidate shapes carry no name', () => {
  it('the bulk select list has no name column', () => {
    expect(CANDIDATE_COLUMNS).not.toContain('name');
    expect(selectFor('candidates')).not.toMatch(/\bname\b/);
  });

  it('rows read back from the database drop a name even when a widened select returns one', () => {
    const { candidates } = transformRawData(
      [{ req_id: 'r1', req_title: 'Engineer', status: 'Open' }],
      [{ candidate_id: 'gh-app-1', req_id: 'r1', source: 'x', current_stage: 'APPLIED', name: CANARY }],
      [],
      [],
    );
    expect(candidates).toHaveLength(1);
    expect('name' in candidates[0]).toBe(false);
    expect(JSON.stringify(candidates)).not.toContain(CANARY);
  });

  it('evidence rows carry ids, never a name', () => {
    const req = { req_id: 'r1', req_title: 'Engineer', recruiter_id: 'rec-1', hiring_manager_id: 'hm-1' } as unknown as Requisition;
    const candidate = { candidate_id: 'gh-app-1', ats_candidate_id: '77', req_id: 'r1', source: 'Referral', current_stage: 'SCREEN' } as unknown as Candidate;
    const row = evidenceRowOf(candidate, { reqById: new Map([[req.req_id, req]]), userNameById: new Map() });
    expect(row.candidateId).toBe('gh-app-1');
    expect(row.atsCandidateId).toBe('77');
    expect('name' in row).toBe(false);
  });

  it('the cache schema version was bumped past the last version that stored names', () => {
    expect(CACHE_SCHEMA_VERSION).toBeGreaterThanOrEqual(3);
  });
});
