import { parseCandidates } from '../csvParser';

const HEAD = 'candidate_id,req_id,source,applied_at,current_stage,disposition,rejected_at,withdrawn_at';

describe('candidate CSV: optional sourced_by_id and is_prospect columns', () => {
  it('reads the explicit columns', () => {
    const csv = [
      `${HEAD},sourced_by_id,is_prospect`,
      'c1,r1,LinkedIn,2026-09-01,Screen,Active,,,  u-7 ,true',
      'c2,r1,LinkedIn,2026-09-01,Screen,Active,,,,false',
    ].join('\n');
    const rows = parseCandidates(csv).data;
    expect(rows[0].sourced_by_id).toBe('u-7');
    expect(rows[0].is_prospect).toBe(true);
    expect(rows[1].sourced_by_id).toBeNull();
    expect(rows[1].is_prospect).toBe(false);
  });

  it('leaves null / false when the columns are absent', () => {
    const rows = parseCandidates([HEAD, 'c1,r1,LinkedIn,2026-09-01,Screen,Active,,'].join('\n')).data;
    expect(rows[0].sourced_by_id).toBeNull();
    expect(rows[0].is_prospect).toBe(false);
  });

  it('takes rejected_at and withdrawn_at only from their columns', () => {
    const csv = [HEAD, 'c1,r1,LinkedIn,2026-09-01,Screen,Rejected,2026-09-05T00:00:00.000Z,', 'c2,r1,LinkedIn,2026-09-01,Screen,Withdrawn,,'].join('\n');
    const rows = parseCandidates(csv).data;
    expect(rows[0].rejected_at?.toISOString()).toBe('2026-09-05T00:00:00.000Z');
    expect(rows[1].withdrawn_at).toBeNull();
  });
});
