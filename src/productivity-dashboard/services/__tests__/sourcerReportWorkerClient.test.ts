/**
 * The worker's answer is checked before the screen trusts it: a fresh report
 * with 'Sourced, no sourcer credit' passes, a report built before that group
 * existed still passes, and a malformed group is refused.
 */
import { isReport } from '../sourcerReportWorkerClient';
import { computeSourcerReport, type SourcerReport } from '../sourcerReportService';
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, CandidateSource, type Candidate, type Requisition } from '../../types';

jest.mock('../../workers/sourcerReportWorkerLoader', () => ({ createSourcerReportWorker: () => null }));

const NOW = new Date('2026-09-09T15:00:00Z');
const REQ = { req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', status: 'Open', opened_at: new Date('2026-01-01'), closed_at: null, recruiter_id: 'REC-1', hiring_manager_id: 'HM-1' } as unknown as Requisition;
const cand = (id: string, o: Partial<Candidate>): Candidate => ({
  candidate_id: id, name: null, req_id: 'REQ-1', source: CandidateSource.Sourced, applied_at: new Date('2026-09-01'),
  first_contacted_at: null, current_stage: 'APPLIED', current_stage_entered_at: null, disposition: CandidateDisposition.Active,
  hired_at: null, offer_extended_at: null, offer_accepted_at: null, ...o,
} as Candidate);

const fresh = (): SourcerReport => computeSourcerReport({
  requisitions: [REQ],
  candidates: [cand('S', { sourced_by_id: 'SRC-1' }), cand('U', { sourced_by_id: null })],
  events: [], users: [], stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW,
});

describe('isReport', () => {
  it('accepts a report carrying the new group', () => {
    const report = fresh();
    expect(report.org.uncreditedSourced?.count).toBe(1);
    expect(isReport(report)).toBe(true);
  });

  it('still accepts a report built before the group existed', () => {
    const report = fresh();
    const { uncreditedSourced: _drop, ...org } = report.org;
    const old = { ...report, org, sourcers: report.sourcers.map(({ uncredited: _u, ...s }) => s), coverage: report.coverage.map(({ uncreditedInRange: _c, ...c }) => c) };
    expect(isReport(old)).toBe(true);
  });

  it('refuses a report with no hire cohort: the hire tiles open those rows', () => {
    const { hires: _h, ...noHires } = fresh();
    expect(isReport(noHires)).toBe(false);
  });

  it('refuses a malformed group, and anything that is not a report', () => {
    const report = fresh();
    expect(isReport({ ...report, org: { ...report.org, uncreditedSourced: { count: 1 } } })).toBe(false);
    expect(isReport({ ...report, org: { ...report.org, uncreditedSourced: null } })).toBe(false);
    expect(isReport(null)).toBe(false);
    expect(isReport({ asOf: 'yesterday' })).toBe(false);
  });
});
