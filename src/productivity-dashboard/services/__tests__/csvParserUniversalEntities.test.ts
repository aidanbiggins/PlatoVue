/**
 * parseUniversalCsv — entity resolution and terminal timestamps.
 *
 * A universal (single-file) CSV is candidate-grain: headers resolve under
 * candidate alias precedence ("Status" is a stage, "Start Date" is a first-day
 * date), and only the columns the candidate entity does not own are offered
 * to the requisition pass. Terminal timestamps come from explicit columns
 * only — a terminal disposition never implies a date.
 */
import { parseUniversalCsv, planUniversalHeaders } from '../csvParser';
import { CandidateDisposition, RequisitionStatus } from '../../types';

/** Header set an ATS actually exports for a single-file candidate report. */
const HEADERS = [
  'Requisition ID', 'Job Title', 'Date Opened', 'Req Status',
  'Candidate ID', 'Candidate Name', 'Status', 'Application Date',
  'Start Date', 'Rejection Date', 'Withdrawn Date', 'Disposition',
].join(',');

function csv(rows: string[]): string {
  return [HEADERS, ...rows].join('\n');
}

describe('parseUniversalCsv — candidate/requisition column ownership', () => {
  const result = parseUniversalCsv(csv([
    // req              title       opened      reqstatus cand    name        stage           applied     start(hire) rejected   withdrawn  disposition
    'REQ-100,Software Engineer,2026-01-05,Open,CAND-1,Ada L,Phone Screen,2026-01-10,,,,Active',
    'REQ-100,Software Engineer,2026-01-05,Open,CAND-2,Bo K,Hired,2026-01-08,2026-03-01,,,Hired',
    'REQ-100,Software Engineer,2026-01-05,Open,CAND-3,Cy R,Withdrew,2026-01-09,,,2026-02-10,Withdrawn',
    'REQ-100,Software Engineer,2026-01-05,Open,CAND-4,Di M,Rejected,2026-01-09,,2026-02-20,,Rejected',
  ]));
  const req = result.requisitions.data[0];
  const byId = new Map(result.candidates.data.map(c => [c.candidate_id, c]));

  it('reads "Status" as the candidate stage and "Req Status" as the req status', () => {
    expect(byId.get('CAND-1')!.current_stage).toBe('Phone Screen');
    expect(req.status).toBe(RequisitionStatus.Open);
    // The regression: the stage value leaked onto the requisition.
    expect(req.status).not.toBe('Phone Screen');
  });

  it('reads the disposition column for every row', () => {
    expect(byId.get('CAND-1')!.disposition).toBe(CandidateDisposition.Active);
    expect(byId.get('CAND-2')!.disposition).toBe(CandidateDisposition.Hired);
    expect(byId.get('CAND-3')!.disposition).toBe(CandidateDisposition.Withdrawn);
    expect(byId.get('CAND-4')!.disposition).toBe(CandidateDisposition.Rejected);
  });

  it('lands hired_at, rejected_at and withdrawn_at on the candidate', () => {
    expect(byId.get('CAND-2')!.hired_at?.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    expect(byId.get('CAND-3')!.withdrawn_at?.toISOString()).toBe('2026-02-10T00:00:00.000Z');
    expect(byId.get('CAND-4')!.rejected_at?.toISOString()).toBe('2026-02-20T00:00:00.000Z');
    expect(byId.get('CAND-1')!.hired_at).toBeNull();
    expect(byId.get('CAND-1')!.rejected_at).toBeNull();
    expect(byId.get('CAND-1')!.withdrawn_at).toBeNull();
  });

  it('lands applied_at on the candidate and opened_at on the requisition', () => {
    expect(byId.get('CAND-1')!.applied_at?.toISOString()).toBe('2026-01-10T00:00:00.000Z');
    expect(req.opened_at?.toISOString()).toBe('2026-01-05T00:00:00.000Z');
    expect(req.req_title).toBe('Software Engineer');
  });

  it('generates an application event per row once applied_at survives parsing', () => {
    // No stage-entered column in this file, so only the application event is
    // generated — stage transitions are never dated from thin air.
    expect(result.events.data.filter(e => e.to_stage === 'Application')).toHaveLength(4);
  });

  it('never opens a requisition from a candidate hire date', () => {
    const noOpenCol = [
      'Requisition ID,Candidate ID,Status,Start Date',
      'REQ-200,CAND-9,Hired,2026-03-01',
    ].join('\n');
    const r = parseUniversalCsv(noOpenCol);
    expect(r.requisitions.data[0].opened_at).toBeNull();
    expect(r.candidates.data[0].hired_at?.toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });

  it('gives a canonically named file both status and current_stage', () => {
    const canonical = [
      'req_id,status,candidate_id,current_stage,opened_at',
      'REQ-300,Closed,CAND-8,Onsite,2026-01-02',
    ].join('\n');
    const r = parseUniversalCsv(canonical);
    expect(r.requisitions.data[0].status).toBe(RequisitionStatus.Closed);
    expect(r.candidates.data[0].current_stage).toBe('Onsite');
  });
});

describe('parseUniversalCsv — requisition status from a shared column', () => {
  it('sets the req status from a lone "Status" column when the value is a req status', () => {
    const r = parseUniversalCsv([
      'Requisition ID,Candidate ID,Status',
      'REQ-500,CAND-1,Closed',
      'REQ-501,CAND-2,Open',
    ].join('\n'));
    const byReq = new Map(r.requisitions.data.map(q => [q.req_id, q]));
    expect(byReq.get('REQ-500')!.status).toBe(RequisitionStatus.Closed);
    expect(byReq.get('REQ-501')!.status).toBe(RequisitionStatus.Open);
    // The same column is still the candidate's stage.
    expect(r.candidates.data[0].current_stage).toBe('Closed');
    expect(r.requisitions.warnings.filter(w => w.field === 'policy.unrecognized_req_status')).toHaveLength(0);
  });

  it('flags a stage value feeding req status instead of defaulting silently', () => {
    const r = parseUniversalCsv([
      'Requisition ID,Candidate ID,Status',
      'REQ-502,CAND-1,Phone Screen',
    ].join('\n'));
    expect(r.candidates.data[0].current_stage).toBe('Phone Screen');
    expect(r.requisitions.data[0].status).toBe(RequisitionStatus.Open);
    expect(r.requisitions.data[0].opened_at).toBeNull();
    const flagged = r.requisitions.warnings.filter(w => w.field === 'policy.unrecognized_req_status');
    expect(flagged).toHaveLength(1);
    expect(flagged[0].value).toBe('Phone Screen');
  });

  it('normalizes an ATS req status with the shared keyword mapping', () => {
    const r = parseUniversalCsv([
      'Requisition ID,Candidate ID,Status',
      'REQ-503,CAND-1,Filled',
    ].join('\n'));
    expect(r.requisitions.data[0].status).toBe(RequisitionStatus.Closed);
    expect(r.requisitions.warnings.filter(w => w.field === 'policy.unrecognized_req_status')).toHaveLength(1);
  });

  it('opens a requisition only from a req date column', () => {
    const withReqDate = parseUniversalCsv([
      'Requisition ID,Candidate ID,Open Date,Start Date',
      'REQ-504,CAND-1,2026-01-05,2026-03-01',
    ].join('\n'));
    expect(withReqDate.requisitions.data[0].opened_at?.toISOString()).toBe('2026-01-05T00:00:00.000Z');
    expect(withReqDate.candidates.data[0].planned_start_at?.toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });
});

describe('parseUniversalCsv — MISSING_TERMINAL_TIMESTAMP', () => {
  it('keeps the timestamp null and flags the row when a terminal disposition has no date column', () => {
    const r = parseUniversalCsv([
      'Requisition ID,Candidate ID,Status,Disposition',
      'REQ-400,CAND-1,Rejected,Rejected',
      'REQ-400,CAND-2,Withdrew,Withdrawn',
      'REQ-400,CAND-3,Offer,Hired',
    ].join('\n'));

    expect(r.candidates.data.every(c => c.rejected_at == null && c.withdrawn_at == null && c.hired_at == null)).toBe(true);

    const flagged = r.candidates.warnings.filter(w => w.field === 'policy.missing_terminal_timestamp');
    expect(flagged).toHaveLength(3);
    expect(flagged.every(w => w.message.startsWith('MISSING_TERMINAL_TIMESTAMP'))).toBe(true);
    expect(flagged.map(w => w.value).sort()).toEqual(['Hired', 'Rejected', 'Withdrawn']);
  });

  it('does not flag a terminal row that carries its timestamp', () => {
    const r = parseUniversalCsv([
      'Requisition ID,Candidate ID,Disposition,Rejection Date',
      'REQ-401,CAND-1,Rejected,2026-02-20',
    ].join('\n'));
    expect(r.candidates.data[0].rejected_at?.toISOString()).toBe('2026-02-20T00:00:00.000Z');
    expect(r.candidates.warnings.filter(w => w.field === 'policy.missing_terminal_timestamp')).toHaveLength(0);
  });

  it('does not flag an active candidate', () => {
    const r = parseUniversalCsv([
      'Requisition ID,Candidate ID,Disposition',
      'REQ-402,CAND-1,Active',
    ].join('\n'));
    expect(r.candidates.warnings.filter(w => w.field === 'policy.missing_terminal_timestamp')).toHaveLength(0);
  });
});

describe('planUniversalHeaders — duplicate suffixes', () => {
  it('leaves distinct headers unsuffixed', () => {
    const { columns } = planUniversalHeaders(['Requisition ID', 'Candidate ID', 'Application Date']);
    expect(columns.map(c => c.key)).toEqual(['req_id', 'candidate_id', 'applied_at']);
  });

  it('suffixes only a genuine duplicate', () => {
    const { columns } = planUniversalHeaders(['Notes', 'Notes']);
    expect(columns.map(c => c.key)).toEqual(['notes', 'notes_1']);
  });

  it('gives a literal header priority over an alias for the same field', () => {
    const { columns } = planUniversalHeaders(['status', 'current_stage']);
    expect(columns.map(c => c.key)).toEqual(['status', 'current_stage']);
    expect(columns[0].candidateOwned).toBe(false); // req status
    expect(columns[1].candidateOwned).toBe(true);  // candidate stage
    expect(columns[0].reqKey).toBe('status');      // explicit req column keeps the base name
    expect(columns[1].reqKey).toBe('current_stage'); // its own literal name, not the req status
  });

  it('shares non-date candidate columns with the requisition and withholds dates', () => {
    const { columns } = planUniversalHeaders(['Status', 'Start Date', 'Application Date', 'Job Title']);
    expect(columns.map(c => [c.key, c.reqKey])).toEqual([
      ['current_stage', 'status'],   // shared: a req status can only come from here
      ['planned_start_at', null],    // withheld: a first day must never open a req
      ['applied_at', null],
      ['req_title', 'req_title'],
    ]);
  });
});

describe('parseUniversalCsv — header rename logging', () => {
  let logSpy: jest.SpyInstance;
  beforeEach(() => { logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined); });
  afterEach(() => { logSpy.mockRestore(); });

  const renameLogs = () =>
    logSpy.mock.calls.filter(args => typeof args[0] === 'string' && args[0].includes('Duplicate header found and renamed'));

  it('does not rename distinct headers (PapaParse calls transformHeader twice per column)', () => {
    parseUniversalCsv('Requisition ID,Candidate ID,Application Date\nREQ-1,CAND-1,2026-01-01');
    expect(renameLogs()).toHaveLength(0);
  });

  it('renames exactly one column when a header is truly duplicated', () => {
    parseUniversalCsv('Requisition ID,Notes,Notes\nREQ-1,a,b');
    expect(renameLogs()).toHaveLength(1);
    expect(renameLogs()[0][0]).toContain('Notes -> notes_1');
  });
});
