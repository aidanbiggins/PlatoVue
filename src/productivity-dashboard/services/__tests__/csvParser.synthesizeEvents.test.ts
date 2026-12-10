/**
 * csvParser — event synthesis from iCIMS candidate timestamp columns
 *
 * Tests two things:
 * 1. importCsvData returns pendingEventSynthesis=true (events deferred to worker)
 * 2. synthesizeEventsFromParsedRows produces correct events when called directly
 */
import { importCsvData, synthesizeEventsFromParsedRows } from '../csvParser';
import { normalizeColumnName } from '../icimsCsvShared';
import { EventType, Candidate } from '../../types';
import Papa from 'papaparse';

// ===== HELPERS =====

/** Build a minimal requisition CSV */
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

/** Build a candidate CSV with optional iCIMS timestamp columns */
function candCsv(rows: Record<string, string>[]): string {
  const defaults: Record<string, string> = {
    candidate_id: '',
    candidate_name: '',
    req_id: '',
    source: 'Inbound',
    applied_at: '',
    current_stage: '',
    current_stage_entered_at: '',
    disposition: 'Active',
  };
  // Union all keys across all rows so extra columns on later rows aren't dropped
  const allKeys = new Set(Object.keys(defaults));
  for (const r of rows) { for (const k of Object.keys(r)) allKeys.add(k); }
  const headers = Array.from(allKeys);
  const lines = rows.map(r => {
    const merged = { ...defaults, ...r };
    return headers.map(h => merged[h] ?? '').join(',');
  });
  return [headers.join(','), ...lines].join('\n');
}

/** Build a minimal events CSV */
function eventsCsvStr(rows: Record<string, string>[]): string {
  const defaults: Record<string, string> = {
    event_id: '',
    candidate_id: '',
    req_id: '',
    event_type: 'STAGE_CHANGE',
    from_stage: '',
    to_stage: '',
    actor_user_id: '',
    event_at: '',
  };
  const headers = Object.keys({ ...defaults, ...rows[0] });
  const lines = rows.map(r => {
    const merged = { ...defaults, ...r };
    return headers.map(h => merged[h] ?? '').join(',');
  });
  return [headers.join(','), ...lines].join('\n');
}

/** Parse candidate CSV and run synthesizeEventsFromParsedRows (simulates what the worker does) */
function synthesizeFromCandCsv(candCsvStr: string, candidates: Candidate[]) {
  const parsed = Papa.parse<Record<string, string>>(candCsvStr, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h: string) => normalizeColumnName(h),
  });
  const rows = parsed.data;
  const headers = new Set(parsed.meta.fields || []);
  return synthesizeEventsFromParsedRows(rows, headers, candidates);
}

// ===== TESTS: importCsvData pendingEventSynthesis flag =====

describe('csvParser — importCsvData pendingEventSynthesis flag', () => {
  const defaultReq = reqCsv([{ req_id: 'REQ-001', req_title: 'Engineer' }]);

  it('should set pendingEventSynthesis=true when candidate CSV has iCIMS columns and no events CSV', () => {
    const cands = candCsv([{
      candidate_id: 'CAND-001',
      candidate_name: 'Jane Doe',
      req_id: 'REQ-001',
      applied_at: '2025-06-15',
      current_stage: 'Applied',
      disposition: 'Active',
      'Last Interview: 1st Round Interview': '2025-07-01',
    }]);

    const result = importCsvData(defaultReq, cands);

    expect(result.pendingEventSynthesis).toBe(true);
    // Events are NOT synthesized inline — they're deferred to the worker
    expect(result.events.data).toHaveLength(0);
  });

  it('should NOT set pendingEventSynthesis when events CSV IS provided', () => {
    const cands = candCsv([{
      candidate_id: 'CAND-001',
      candidate_name: 'Jane Doe',
      req_id: 'REQ-001',
      applied_at: '2025-06-15',
      current_stage: 'Applied',
      disposition: 'Active',
      'Last Interview: 1st Round Interview': '2025-07-01',
    }]);

    const evtCsv = eventsCsvStr([{
      event_id: 'EVT-001',
      candidate_id: 'CAND-001',
      req_id: 'REQ-001',
      event_type: 'STAGE_CHANGE',
      from_stage: 'Applied',
      to_stage: 'Screen',
      event_at: '2025-06-20',
    }]);

    const result = importCsvData(defaultReq, cands, evtCsv);

    expect(result.pendingEventSynthesis).toBeFalsy();
    // Events come from the events CSV, not synthesized
    expect(result.events.data.find(e => e.event_id === 'EVT-001')).toBeDefined();
    expect(result.events.data.find(e => e.event_id.startsWith('evt_icims_'))).toBeUndefined();
  });

  it('should return no events and pendingEventSynthesis=false when candidate CSV has no iCIMS columns', () => {
    const cands = candCsv([{
      candidate_id: 'CAND-001',
      candidate_name: 'Jane Doe',
      req_id: 'REQ-001',
      applied_at: '2025-06-15',
      current_stage: 'Applied',
      disposition: 'Active',
    }]);

    const result = importCsvData(defaultReq, cands);

    expect(result.events.data).toHaveLength(0);
    expect(result.pendingEventSynthesis).toBeFalsy();
  });
});

// ===== TESTS: synthesizeEventsFromParsedRows (direct, what the worker calls) =====

describe('csvParser — synthesizeEventsFromParsedRows (direct)', () => {
  it('should generate application event with null metadata when applied_at is present', () => {
    const cands = candCsv([{
      candidate_id: 'CAND-001',
      candidate_name: 'Jane Doe',
      req_id: 'REQ-001',
      applied_at: '2025-06-15',
      current_stage: 'Applied',
      disposition: 'Active',
      'Last Interview: Phone Screen Staffing': '2025-06-20',
    }]);

    // Parse candidates first (same as importCsvData does)
    const reqStr = reqCsv([{ req_id: 'REQ-001', req_title: 'Engineer' }]);
    const importResult = importCsvData(reqStr, cands);
    const candidates = importResult.candidates.data;

    const result = synthesizeFromCandCsv(cands, candidates);
    const appEvent = result.data.find(e => e.event_id.startsWith('evt_app_'));

    expect(appEvent).toBeDefined();
    expect(appEvent!.to_stage).toBe('Application');
    expect(appEvent!.from_stage).toBeNull();
    expect(appEvent!.event_type).toBe(EventType.STAGE_CHANGE);
    expect(appEvent!.metadata_json).toBeNull();
  });

  it('should generate inferred current-stage event with null metadata', () => {
    const cands = candCsv([{
      candidate_id: 'CAND-001',
      candidate_name: 'Jane Doe',
      req_id: 'REQ-001',
      applied_at: '2025-06-15',
      current_stage: 'Interview',
      current_stage_entered_at: '2025-07-01',
      disposition: 'Active',
      'Last Interview: Phone Screen Staffing': '2025-06-20',
    }]);

    const reqStr = reqCsv([{ req_id: 'REQ-001', req_title: 'Engineer' }]);
    const importResult = importCsvData(reqStr, cands);
    const candidates = importResult.candidates.data;

    const result = synthesizeFromCandCsv(cands, candidates);
    const currEvent = result.data.find(e => e.event_id.includes('_curr'));

    expect(currEvent).toBeDefined();
    expect(currEvent!.from_stage).toBe('Application');
    expect(currEvent!.to_stage).toBe('Interview');
    expect(currEvent!.metadata_json).toBeNull();
  });

  it('should generate chained iCIMS stage events sorted by date with icims_timestamp metadata', () => {
    const cands = candCsv([{
      candidate_id: 'CAND-001',
      candidate_name: 'Jane Doe',
      req_id: 'REQ-001',
      applied_at: '2025-06-15',
      current_stage: 'Applied',
      disposition: 'Active',
      'Last Interview: 1st Round Interview': '2025-07-10',
      'Last Interview: Final Interview': '2025-07-05',  // Earlier date — should come first after sort
    }]);

    const reqStr = reqCsv([{ req_id: 'REQ-001', req_title: 'Engineer' }]);
    const importResult = importCsvData(reqStr, cands);
    const candidates = importResult.candidates.data;

    const result = synthesizeFromCandCsv(cands, candidates);
    const icimsEvents = result.data.filter(e => e.event_id.startsWith('evt_icims_'));

    expect(icimsEvents).toHaveLength(2);

    // Sorted by date: Final Interview (Jul 5) before 1st Round (Jul 10)
    expect(icimsEvents[0].to_stage).toBe('Final Interview');
    expect(icimsEvents[0].from_stage).toBe('Application');
    expect(icimsEvents[1].to_stage).toBe('1st Round Interview');
    expect(icimsEvents[1].from_stage).toBe('Final Interview');

    // Both have icims_timestamp metadata
    expect(JSON.parse(icimsEvents[0].metadata_json!)).toEqual({ source: 'icims_timestamp' });
    expect(JSON.parse(icimsEvents[1].metadata_json!)).toEqual({ source: 'icims_timestamp' });
  });

  it('should distinguish metadata: null for app/current-stage, icims_timestamp for stage columns', () => {
    const cands = candCsv([{
      candidate_id: 'CAND-001',
      candidate_name: 'Jane Doe',
      req_id: 'REQ-001',
      applied_at: '2025-06-15',
      current_stage: 'Screen',
      current_stage_entered_at: '2025-06-20',
      disposition: 'Active',
      'Last Interview: 1st Round Interview': '2025-07-01',
    }]);

    const reqStr = reqCsv([{ req_id: 'REQ-001', req_title: 'Engineer' }]);
    const importResult = importCsvData(reqStr, cands);
    const candidates = importResult.candidates.data;

    const result = synthesizeFromCandCsv(cands, candidates);

    const appEvent = result.data.find(e => e.event_id.startsWith('evt_app_'));
    const currEvent = result.data.find(e => e.event_id.includes('_curr'));
    const icimsEvents = result.data.filter(e => e.event_id.startsWith('evt_icims_'));

    expect(appEvent!.metadata_json).toBeNull();
    expect(currEvent!.metadata_json).toBeNull();
    expect(icimsEvents.length).toBeGreaterThan(0);
    expect(JSON.parse(icimsEvents[0].metadata_json!)).toEqual({ source: 'icims_timestamp' });
  });

  it('should update candidate current_stage when latest iCIMS event is newer', () => {
    const cands = candCsv([{
      candidate_id: 'CAND-001',
      candidate_name: 'Jane Doe',
      req_id: 'REQ-001',
      applied_at: '2025-06-15',
      current_stage: 'Applied',
      current_stage_entered_at: '2025-06-15',
      disposition: 'Active',
      'Last Interview: Final Interview': '2025-08-01',
    }]);

    const reqStr = reqCsv([{ req_id: 'REQ-001', req_title: 'Engineer' }]);
    const importResult = importCsvData(reqStr, cands);
    const candidates = [...importResult.candidates.data]; // clone to allow mutation

    synthesizeFromCandCsv(cands, candidates);

    const candidate = candidates.find(c => c.candidate_id === 'CAND-001');
    expect(candidate!.current_stage).toBe('Final Interview');
    expect(candidate!.current_stage_entered_at!.toISOString()).toContain('2025-08-01');
  });

  it('should skip candidates with missing candidate_id', () => {
    const cands = candCsv([
      {
        candidate_id: '',  // Missing — rejected by parseCandidates
        candidate_name: 'No ID',
        req_id: 'REQ-001',
        applied_at: '2025-06-15',
        'Last Interview: 1st Round Interview': '2025-07-01',
      },
      {
        candidate_id: 'CAND-002',
        candidate_name: 'Valid',
        req_id: 'REQ-001',
        applied_at: '2025-06-16',
        'Last Interview: 1st Round Interview': '2025-07-02',
      },
    ]);

    const reqStr = reqCsv([{ req_id: 'REQ-001', req_title: 'Engineer' }]);
    const importResult = importCsvData(reqStr, cands);
    const candidates = importResult.candidates.data;

    const result = synthesizeFromCandCsv(cands, candidates);

    // Only CAND-002 events should exist
    const allCandIds = new Set(result.data.map(e => e.candidate_id));
    expect(allCandIds.has('CAND-002')).toBe(true);
    expect(allCandIds.size).toBe(1);
  });

  it('should skip duplicate candidates (second occurrence rejected by parseCandidates)', () => {
    const cands = candCsv([
      {
        candidate_id: 'CAND-001',
        candidate_name: 'First',
        req_id: 'REQ-001',
        applied_at: '2025-06-15',
        'Last Interview: 1st Round Interview': '2025-07-01',
      },
      {
        candidate_id: 'CAND-001',  // Duplicate — rejected by parseCandidates
        candidate_name: 'Duplicate',
        req_id: 'REQ-001',
        applied_at: '2025-06-16',
        'Last Interview: Final Interview': '2025-08-01',
      },
    ]);

    const reqStr = reqCsv([{ req_id: 'REQ-001', req_title: 'Engineer' }]);
    const importResult = importCsvData(reqStr, cands);
    const candidates = importResult.candidates.data;

    const result = synthesizeFromCandCsv(cands, candidates);

    // Only the first CAND-001's events should exist (1st Round Interview, not Final Interview)
    const icimsEvents = result.data.filter(e => e.event_id.startsWith('evt_icims_'));
    expect(icimsEvents).toHaveLength(1);
    expect(icimsEvents[0].to_stage).toBe('1st Round Interview');
  });
});
