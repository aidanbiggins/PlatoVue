/**
 * csvParser — duplicate requisition ID regression tests
 *
 * Bug: parseRequisitions() created _2 suffix duplicates for duplicate req_ids
 * instead of deduplicating (keep-first). This caused:
 *   1. On-Track Plan showing duplicate reqs with 0 candidates
 *   2. Capacity calculations inflated 2x (double-counted reqs)
 *   3. Command Center metrics broken (candidate→req association lost)
 */
import { parseRequisitions, parseUniversalCsv } from '../csvParser';

// ===== HELPERS =====

function reqCsv(rows: Record<string, string>[]): string {
  const defaults: Record<string, string> = {
    req_id: '',
    req_title: '',
    function: '',
    job_family: '',
    level: '',
    location_type: 'Remote',
    location_region: 'AMER',
    opened_at: '2025-06-01',
    status: 'Open',
    hiring_manager_id: '',
    recruiter_id: '',
  };
  const headers = Object.keys({ ...defaults, ...rows[0] });
  const lines = rows.map(r => {
    const merged = { ...defaults, ...r };
    return headers.map(h => merged[h] ?? '').join(',');
  });
  return [headers.join(','), ...lines].join('\n');
}

function universalCsv(rows: Record<string, string>[]): string {
  const defaults: Record<string, string> = {
    req_id: '', job_title: '', job_family: '', level: '', location_type: '',
    opened_at: '', status: '', hiring_manager_id: '', recruiter_id: '',
    candidate_id: '', candidate_name: '', source: '', applied_at: '',
    current_stage: '', disposition: '',
  };
  const headers = Object.keys({ ...defaults, ...rows[0] });
  const lines = rows.map(r => {
    const merged = { ...defaults, ...r };
    return headers.map(h => merged[h] ?? '').join(',');
  });
  return [headers.join(','), ...lines].join('\n');
}

// ===== TESTS =====

describe('parseRequisitions — duplicate ID handling', () => {
  it('should NOT create _2 suffix for duplicate req_ids (keep-first)', () => {
    const csv = reqCsv([
      { req_id: 'REQ-100', req_title: 'First', recruiter_id: 'rec_1' },
      { req_id: 'REQ-100', req_title: 'Second', recruiter_id: 'rec_1' },
    ]);
    const result = parseRequisitions(csv);

    // Must produce exactly 1 req, not 2
    expect(result.data).toHaveLength(1);
    expect(result.data[0].req_id).toBe('REQ-100');

    // No _2 suffix should exist
    const ids = result.data.map(r => r.req_id);
    expect(ids).not.toContain('REQ-100_2');
  });

  it('should keep the first occurrence when duplicates exist', () => {
    const csv = reqCsv([
      { req_id: 'REQ-200', req_title: 'Original Title', recruiter_id: 'rec_a' },
      { req_id: 'REQ-200', req_title: 'Duplicate Title', recruiter_id: 'rec_b' },
    ]);
    const result = parseRequisitions(csv);

    expect(result.data).toHaveLength(1);
    expect(result.data[0].req_title).toBe('Original Title');
    expect(result.data[0].recruiter_id).toBe('rec_a');
  });

  it('should emit a warning when skipping duplicate', () => {
    const csv = reqCsv([
      { req_id: 'REQ-300', req_title: 'Keep' },
      { req_id: 'REQ-300', req_title: 'Skip' },
    ]);
    const result = parseRequisitions(csv);

    expect(result.data).toHaveLength(1);
    expect(result.warnings.some(w =>
      w.field === 'req_id' && w.message.includes('REQ-300') && w.message.toLowerCase().includes('duplicate')
    )).toBe(true);
  });

  it('should handle 3+ duplicates without creating _2 or _3', () => {
    const csv = reqCsv([
      { req_id: 'REQ-400', req_title: 'First' },
      { req_id: 'REQ-400', req_title: 'Second' },
      { req_id: 'REQ-400', req_title: 'Third' },
    ]);
    const result = parseRequisitions(csv);

    expect(result.data).toHaveLength(1);
    expect(result.data[0].req_title).toBe('First');

    const ids = result.data.map(r => r.req_id);
    expect(ids).not.toContain('REQ-400_2');
    expect(ids).not.toContain('REQ-400_3');
  });

  it('should still parse unique req_ids normally', () => {
    const csv = reqCsv([
      { req_id: 'REQ-500', req_title: 'Alpha' },
      { req_id: 'REQ-501', req_title: 'Beta' },
      { req_id: 'REQ-502', req_title: 'Gamma' },
    ]);
    const result = parseRequisitions(csv);

    expect(result.data).toHaveLength(3);
    expect(result.data.map(r => r.req_id)).toEqual(['REQ-500', 'REQ-501', 'REQ-502']);
  });

  it('should report correct successCount excluding duplicates', () => {
    const csv = reqCsv([
      { req_id: 'REQ-600', req_title: 'Keep' },
      { req_id: 'REQ-600', req_title: 'Skip' },
      { req_id: 'REQ-601', req_title: 'Keep too' },
    ]);
    const result = parseRequisitions(csv);

    expect(result.data).toHaveLength(2);
    expect(result.successCount).toBe(2);
  });
});

describe('parseUniversalCsv — duplicate req consistency', () => {
  it('should also deduplicate reqs (keep-first) in universal format', () => {
    const csv = universalCsv([
      {
        req_id: 'REQ-700', job_title: 'Engineer', job_family: 'Eng', level: 'IC3',
        location_type: 'Remote', opened_at: '2025-06-01', status: 'Open',
        hiring_manager_id: 'hm_1', recruiter_id: 'rec_1',
        candidate_id: 'CAND-1', candidate_name: 'Alice', source: 'Inbound',
        applied_at: '2025-06-15', current_stage: 'Screen', disposition: 'Active',
      },
      {
        req_id: 'REQ-700', job_title: 'Engineer', job_family: 'Eng', level: 'IC3',
        location_type: 'Remote', opened_at: '2025-06-01', status: 'Open',
        hiring_manager_id: 'hm_1', recruiter_id: 'rec_1',
        candidate_id: 'CAND-2', candidate_name: 'Bob', source: 'Inbound',
        applied_at: '2025-06-16', current_stage: 'HM Screen', disposition: 'Active',
      },
    ]);
    const result = parseUniversalCsv(csv);

    // One req, two candidates
    expect(result.requisitions.data).toHaveLength(1);
    expect(result.requisitions.data[0].req_id).toBe('REQ-700');
    expect(result.candidates.data).toHaveLength(2);

    // Both candidates reference the same req_id
    expect(result.candidates.data.every(c => c.req_id === 'REQ-700')).toBe(true);
  });
});
