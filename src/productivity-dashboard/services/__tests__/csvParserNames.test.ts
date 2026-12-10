/**
 * The CSV parsers put names beside the rows, never on them, and never build
 * an id out of a name. Email and phone columns are dropped entirely.
 */
import { importCsvData, parseCandidates } from '../csvParser';

const CANARY = 'Zelda Fixture-Private';
const EMAIL = 'zelda.private@example.test';
const PHONE = '+1 555 0100 9999';

const REQS = 'req_id,req_title,status,opened_at,hiring_manager_id,recruiter_id,headcount_type\nREQ-1,Engineer,Open,2026-01-01,hm-1,rec-1,New';

function candidatesCsv(rows: string[]) {
  return ['candidate_id,req_id,candidate_name,candidate_email,candidate_phone,source,applied_at,current_stage,disposition', ...rows].join('\n');
}

describe('names beside the rows', () => {
  it('parseCandidates keeps names in the side map only, and drops email and phone', () => {
    const result = parseCandidates(candidatesCsv([
      `c-1,REQ-1,${CANARY},${EMAIL},${PHONE},LinkedIn,2026-02-01,SCREEN,Active`,
      `c-2,REQ-1,,,,LinkedIn,2026-02-02,SCREEN,Active`,
    ]));
    expect(result.data).toHaveLength(2);
    expect(result.names).toEqual({ 'c-1': CANARY });
    const rowsJson = JSON.stringify(result.data);
    expect(rowsJson).not.toContain(CANARY);
    expect(rowsJson).not.toContain(EMAIL);
    expect(rowsJson).not.toContain(PHONE);
    expect(JSON.stringify(result.names)).not.toContain(EMAIL);
    expect(JSON.stringify(result.names)).not.toContain(PHONE);
  });

  it('never derives a candidate id from a name', () => {
    const result = parseCandidates(candidatesCsv([
      `,REQ-1,${CANARY},,,LinkedIn,2026-02-01,SCREEN,Active`,
      `,REQ-1,${CANARY},,,LinkedIn,2026-02-01,SCREEN,Active`,
    ]));
    const ids = result.data.map((c) => c.candidate_id);
    expect(ids).toHaveLength(2);
    for (const id of ids) {
      expect(id.toLowerCase()).not.toContain('zelda');
      expect(id).toMatch(/^synth_cand_REQ-1_row_\d+(_r\d+)?$/);
    }
    expect(new Set(ids).size).toBe(2);
  });

  it('treats an id that is really a person as absent', () => {
    const result = parseCandidates(candidatesCsv([
      `${EMAIL},REQ-1,${CANARY},,,LinkedIn,2026-02-01,SCREEN,Active`,
      `Zelda Fixture,REQ-1,${CANARY},,,LinkedIn,2026-02-01,SCREEN,Active`,
    ]));
    for (const c of result.data) {
      expect(c.candidate_id).toMatch(/^synth_cand_/);
      expect(c.candidate_id.toLowerCase()).not.toContain('zelda');
    }
    expect(result.warnings.filter((w) => w.field === 'policy.missing_candidate_id')).toHaveLength(2);
  });

  it('the universal import returns the same side map and name-free rows', () => {
    const result = importCsvData(REQS, candidatesCsv([`c-9,REQ-1,${CANARY},${EMAIL},${PHONE},LinkedIn,2026-02-01,SCREEN,Active`]));
    expect(result.candidates.names).toEqual({ 'c-9': CANARY });
    const everythingButNames = JSON.stringify({ ...result, candidates: { ...result.candidates, names: undefined } });
    expect(everythingButNames).not.toContain(CANARY);
    expect(everythingButNames).not.toContain(EMAIL);
    expect(everythingButNames).not.toContain(PHONE);
  });
});
