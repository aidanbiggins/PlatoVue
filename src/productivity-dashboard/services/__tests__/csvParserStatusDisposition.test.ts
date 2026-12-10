/**
 * csvParser — Status/stage columns → candidate disposition
 *
 * A generic (non-iCIMS) export carries its outcome in a Status column. The
 * parser used to store that column as the stage only: the disposition stayed
 * Active, so the hire classifier saw no hires and every rejection/withdrawal
 * counted as live pipeline.
 *
 * Two rules keep that fix honest:
 *  - raw_status is the ATS *outcome* string (the disposition column, which is
 *    where a "Candidate Status" header lands) — never the stage column.
 *  - a stage only implies a disposition when it names a terminal canonical
 *    stage (HIRED / REJECTED / WITHDREW). An "Offer Accepted" stage is OFFER.
 *
 * Terminal timestamps still come only from explicit date columns — a status
 * never dates anything (CLAUDE.md data truth policy).
 */
import { parseCandidates, parseUniversalCsv } from '../csvParser';
import { classifyHires } from '../enrichment/hireClassifier';
import { isEffectiveHire } from '../enrichment/selectors';
import { CandidateDisposition } from '../../types';

const CANDIDATE_HEADERS = 'candidate_id,req_id,candidate_name,source,applied_at,Status,hired_at,rejected_at,withdrawn_at';

function candidateCsv(rows: string[]): string {
  return [CANDIDATE_HEADERS, ...rows].join('\n');
}

describe('csvParser — Status column drives disposition and raw_status', () => {
  const csv = candidateCsv([
    'C-1,REQ-1,Ada,Inbound,2025-01-02,Hired,2025-03-01,,',
    'C-2,REQ-1,Grace,Inbound,2025-01-03,Rejected,,2025-02-10,',
    'C-3,REQ-1,Alan,Inbound,2025-01-04,Candidate Withdrew,,,2025-02-11',
    'C-4,REQ-1,Edsger,Inbound,2025-01-05,Phone Screen,,,',
  ]);

  it('leaves raw_status unset when the only outcome signal is the stage column', () => {
    const { data } = parseCandidates(csv);
    // The stage names a position, not an ATS status — copying it into
    // raw_status is what made an "Offer Accepted" stage import as a hire.
    expect(data.map(c => c.raw_status)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('derives the terminal disposition from the status', () => {
    const { data } = parseCandidates(csv);
    expect(data.map(c => c.disposition)).toEqual([
      CandidateDisposition.Hired,
      CandidateDisposition.Rejected,
      CandidateDisposition.Withdrawn,
      CandidateDisposition.Active,
    ]);
  });

  it('counts only the hired row as an effective hire', () => {
    const { data } = parseCandidates(csv);
    const { candidates } = classifyHires(data, []);

    expect(candidates.filter(isEffectiveHire).map(c => c.candidate_id)).toEqual(['C-1']);
  });

  it('excludes terminal rows from the active pipeline', () => {
    const { data } = parseCandidates(csv);
    const active = data.filter(c => c.disposition === CandidateDisposition.Active);

    expect(active.map(c => c.candidate_id)).toEqual(['C-4']);
  });

  it('keeps terminal timestamps from their own columns only', () => {
    const { data } = parseCandidates(csv);

    expect(data[0].hired_at).toEqual(new Date('2025-03-01T00:00:00.000Z'));
    expect(data[0].rejected_at).toBeNull();
    expect(data[1].rejected_at).toEqual(new Date('2025-02-10T00:00:00.000Z'));
    expect(data[1].hired_at).toBeNull();
    expect(data[2].withdrawn_at).toEqual(new Date('2025-02-11T00:00:00.000Z'));
  });

  it('flags MISSING_TERMINAL_TIMESTAMP instead of inventing a date', () => {
    const { warnings } = parseCandidates(candidateCsv([
      'C-9,REQ-1,Barbara,Inbound,2025-01-02,Hired,,,',
    ]));

    expect(warnings.some(w =>
      w.field === 'policy.missing_terminal_timestamp' && w.message.includes('hired_at')
    )).toBe(true);
  });

  it('treats a declined offer as a candidate withdrawal and never dates it from the status', () => {
    const { data, warnings } = parseCandidates(candidateCsv([
      'C-10,REQ-1,Katherine,Inbound,2025-01-02,Offer Declined,,,',
    ]));

    expect(data[0].disposition).toBe(CandidateDisposition.Withdrawn);
    expect(data[0].offer_declined_at).toBeNull();
    expect(warnings.some(w => w.message.includes('offer_declined_at'))).toBe(true);
  });

  it('lets an explicit disposition column win over the status', () => {
    const { data } = parseCandidates([
      'candidate_id,req_id,candidate_name,source,applied_at,Status,disposition',
      'C-11,REQ-1,Margaret,Inbound,2025-01-02,Hired,Active',
    ].join('\n'));

    expect(data[0].disposition).toBe(CandidateDisposition.Active);
    expect(data[0].raw_status).toBe('Active');
  });

  it('applies the same rule on the universal single-file path', () => {
    const csvUniversal = [
      'req_id,job_title,opened_at,Req Status,hiring_manager_id,recruiter_id,candidate_id,candidate_name,source,applied_at,Status,hired_at',
      'REQ-1,Engineer,2025-01-01,Open,hm_1,rec_1,C-1,Ada,Inbound,2025-01-02,Hired,2025-03-01',
      'REQ-1,Engineer,2025-01-01,Open,hm_1,rec_1,C-2,Grace,Inbound,2025-01-03,Rejected,',
    ].join('\n');

    const result = parseUniversalCsv(csvUniversal);
    const { candidates } = classifyHires(result.candidates.data, []);

    expect(candidates.filter(isEffectiveHire).map(c => c.candidate_id)).toEqual(['C-1']);
    expect(candidates.find(c => c.candidate_id === 'C-2')!.disposition)
      .toBe(CandidateDisposition.Rejected);
  });

  it('never stamps the requisition status onto the candidate on the universal path', () => {
    const result = parseUniversalCsv([
      'req_id,job_title,opened_at,Req Status,hiring_manager_id,recruiter_id,candidate_id,candidate_name,source,applied_at,Status',
      'REQ-1,Engineer,2025-01-01,Open,hm_1,rec_1,C-1,Ada,Inbound,2025-01-02,Phone Screen',
    ].join('\n'));

    // "Req Status" is the req's column; reading it as the candidate's status
    // would put "Open" on every applicant the file carries.
    expect(result.candidates.data[0].raw_status).toBeUndefined();
    expect(result.candidates.data[0].disposition).toBe(CandidateDisposition.Active);
  });
});

describe('csvParser — a stage is a position, not an outcome', () => {
  it('keeps a candidate in an "Offer Accepted" stage Active, not hired', () => {
    const { data, warnings } = parseCandidates(candidateCsv([
      'C-12,REQ-1,Grace,Inbound,2025-01-02,Offer Accepted,,,',
    ]));

    // The ATS status map reads the string "Offer Accepted" as a hire. As a
    // STAGE it is the offer step: the candidate is live, and importing them
    // as hired invented a hire with hired_at null.
    expect(data[0].disposition).toBe(CandidateDisposition.Active);
    expect(data[0].current_stage).toBe('Offer Accepted');
    expect(data[0].hired_at).toBeNull();
    expect(warnings.some(w => w.field === 'policy.missing_terminal_timestamp')).toBe(false);
  });

  it('does not count an "Offer Accepted" stage as a hire', () => {
    const { data } = parseCandidates(candidateCsv([
      'C-12,REQ-1,Grace,Inbound,2025-01-02,Offer Accepted,,,',
    ]));
    const { candidates } = classifyHires(data, []);

    expect(candidates.filter(isEffectiveHire)).toHaveLength(0);
  });

  it('keeps a "Closed Requisition" stage Active — it describes the req, not the person', () => {
    const { data } = parseCandidates(candidateCsv([
      'C-13,REQ-1,Alan,Inbound,2025-01-02,Closed Requisition,,,',
    ]));

    expect(data[0].disposition).toBe(CandidateDisposition.Active);
  });
});

describe('csvParser — the outcome column is the status column', () => {
  it('reads the disposition and raw_status from the candidate status column', () => {
    // "Candidate Status" is the ATS outcome column; it normalizes to
    // `disposition` (a bare "Status" header is the stage).
    const { data } = parseCandidates([
      'candidate_id,req_id,candidate_name,source,applied_at,Candidate Status,hired_at',
      'C-14,REQ-1,Ada,Inbound,2025-01-02,Hired,2025-03-01',
    ].join('\n'));

    expect(data[0].disposition).toBe(CandidateDisposition.Hired);
    expect(data[0].raw_status).toBe('Hired');
  });

  it('falls through to the remaining outcome signal when the disposition is an unknown value', () => {
    const { data, warnings } = parseCandidates([
      'candidate_id,req_id,candidate_name,source,applied_at,Status,Candidate Status,rejected_at',
      'C-15,REQ-1,Katherine,Inbound,2025-01-02,Rejected,Disqualified,2025-02-01',
    ].join('\n'));

    // "Disqualified" is not a known disposition. It used to be stored verbatim
    // as the disposition, leaving the row neither terminal nor Active; the
    // terminal stage now decides, and the row says so.
    expect(data[0].disposition).toBe(CandidateDisposition.Rejected);
    expect(data[0].rejected_at).toEqual(new Date('2025-02-01T00:00:00.000Z'));
    expect(warnings.filter(w => w.field === 'policy.unrecognised_disposition')).toHaveLength(1);
  });
});
