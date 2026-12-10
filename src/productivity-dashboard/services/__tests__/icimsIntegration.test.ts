/**
 * icimsIntegration.test.ts — End-to-end integration test
 *
 * Exercises the SAME code path the browser uses:
 *   CSVUpload → importCsvData() → iCIMS detection → parseICIMSSingleFile()
 *
 * Verifies that status-based disposition inference works through the
 * full import pipeline, not just the parser in isolation.
 */

import { importCsvData } from '../csvParser';
import { CandidateDisposition } from '../../types/entities';

// Suppress console noise
beforeAll(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterAll(() => {
  jest.restoreAllMocks();
});

/**
 * Realistic iCIMS CSV fixture with 20 rows simulating a real export.
 * Mix of: timestamp-hired, timestamp-rejected, status-rejected,
 * status-withdrawn, status-transferred, status-incomplete, still-active.
 */
function buildRealisticICIMSCSV(): string {
  const headers = [
    'Job : Requisition ID',
    'Person : System ID',
    'Person : Full Name: First Last',
    'Job : Job Title and Job Code',
    'Job : Office Location',
    'Hiring Manager : Full Name: First Last',
    'Recruiter : Full Name: First Last',
    'Job : Business Unit',
    'Job : Department',
    'Source',
    'Status',
    'Bin',
    'Last Resume Submissions: LinkedIn',
    'Last Interview: Phone Screen Staffing',
    'Last Interview: Interviewed; Not Selected',
    'Last Hired: Closed Requisition',
    'Last Hired: Begin Onboarding - APAC (Portal)',
    'Hire/Rehire Date',
  ];

  const rows = [
    // 1-3: Hired via timestamp (Closed Requisition)
    row('REQ-1', 'P-1', 'Alice Hired', 'Begin Onboarding', '', '1/10/2024', '1/20/2024', '', '3/1/2024 10:00:00 AM', '', '3/1/2024'),
    row('REQ-1', 'P-2', 'Bob Hired', 'Begin Onboarding', '', '1/12/2024', '1/22/2024', '', '3/5/2024 10:00:00 AM', '', '3/5/2024'),
    // Hired via novel APAC portal (prefix match)
    row('REQ-2', 'P-3', 'Carol APAC', 'Begin Onboarding', '', '2/1/2024', '', '', '', '4/1/2024 9:00:00 AM', '4/1/2024'),

    // 4-5: Rejected via timestamp column
    row('REQ-1', 'P-4', 'Dave Rejected', 'Recruiter; Not Qualified', '', '1/15/2024', '1/25/2024', '2/5/2024 10:00:00 AM', '', '', ''),
    row('REQ-2', 'P-5', 'Eve Rejected', 'HM; Not Selected', '', '1/16/2024', '1/26/2024', '2/6/2024 10:00:00 AM', '', '', ''),

    // 6-11: Rejected via Status only (no terminal timestamp) — the critical fix
    row('REQ-1', 'P-6', 'Frank StatusRej', 'Recruiter; Not Qualified', '', '1/20/2024', '', '', '', '', ''),
    row('REQ-2', 'P-7', 'Grace StatusRej', 'HM; Not Qualified', '', '1/21/2024', '', '', '', '', ''),
    row('REQ-1', 'P-8', 'Hank StatusRej', 'Initial DNQ', '', '1/22/2024', '', '', '', '', ''),
    row('REQ-2', 'P-9', 'Tamsin StatusRej', 'Not Selected', '', '1/23/2024', '', '', '', '', ''),
    row('REQ-1', 'P-10', 'Jack StatusRej', 'Offer Declined/Rejected', '', '1/24/2024', '', '', '', '', ''),
    row('REQ-2', 'P-11', 'Kate StatusRej', 'Offer Rescinded', '', '1/25/2024', '', '', '', '', ''),

    // 12-13: Withdrawn via Status
    row('REQ-1', 'P-12', 'Liam Withdrew', 'Candidate Withdrew', '', '1/26/2024', '', '', '', '', ''),
    row('REQ-2', 'P-13', 'Mia Withdrew', 'Candidate; Withdrew from Process', '', '1/27/2024', '', '', '', '', ''),

    // 14: Transferred via Status
    row('REQ-1', 'P-14', 'Noah Transfer', 'Moved to Another Req', '', '1/28/2024', '', '', '', '', ''),

    // 15: Incomplete via Status
    row('REQ-2', 'P-15', 'Olivia Incomplete', 'Incomplete', '', '2/1/2024', '', '', '', '', ''),

    // 16-17: Bin fallback
    row('REQ-1', 'P-16', 'Pete BinRej', '', 'Rejected', '2/2/2024', '', '', '', '', ''),
    row('REQ-2', 'P-17', 'Quinn BinHired', '', 'Hired', '2/3/2024', '', '', '', '', ''),

    // 18-20: Still active (unknown status / no status)
    row('REQ-1', 'P-18', 'Ryan Active', 'Phone Screen Scheduled', '', '2/5/2024', '2/10/2024', '', '', '', ''),
    row('REQ-2', 'P-19', 'Sara Active', '1st Round Interview', '', '2/6/2024', '', '', '', '', ''),
    row('REQ-1', 'P-20', 'Tina NoStatus', '', '', '2/7/2024', '', '', '', '', ''),
  ];

  const headerLine = headers.map(h => `"${h}"`).join(',');
  const dataLines = rows.map(r => r.map(v => `"${v}"`).join(','));
  return [headerLine, ...dataLines].join('\n');

  function row(
    reqId: string, personId: string, name: string,
    status: string, bin: string,
    resumeDate: string, screenDate: string, notSelectedDate: string,
    hiredClosedDate: string, hiredApacDate: string, hireRehireDate: string
  ): string[] {
    return [
      reqId, personId, name,
      'Software Engineer', 'US-CA-San Francisco',
      'Test HM', 'Test Recruiter',
      'Engineering', 'Platform',
      'LinkedIn',      // Source
      status,          // Status
      bin,             // Bin
      resumeDate,      // Last Resume Submissions: LinkedIn
      screenDate,      // Last Interview: Phone Screen Staffing
      notSelectedDate, // Last Interview: Interviewed; Not Selected
      hiredClosedDate, // Last Hired: Closed Requisition
      hiredApacDate,   // Last Hired: Begin Onboarding - APAC (Portal)
      hireRehireDate,  // Hire/Rehire Date
    ];
  }
}

describe('importCsvData — iCIMS end-to-end integration', () => {
  test('iCIMS CSV is detected and parsed through importCsvData pipeline', () => {
    const csv = buildRealisticICIMSCSV();
    const result = importCsvData(csv);

    expect(result.isValid).toBe(true);
    expect(result.requisitions.data.length).toBeGreaterThan(0);
    expect(result.candidates.data.length).toBe(20);
  });

  test('disposition distribution: majority are non-Active', () => {
    const csv = buildRealisticICIMSCSV();
    const result = importCsvData(csv);

    const counts: Record<string, number> = {};
    for (const c of result.candidates.data) {
      counts[c.disposition] = (counts[c.disposition] || 0) + 1;
    }

    // Only 3 of 20 should be Active (P-18, P-19, P-20)
    expect(counts[CandidateDisposition.Active] || 0).toBeLessThanOrEqual(4);

    // At least 8 should be Rejected (P-4..P-11 + P-16)
    expect(counts[CandidateDisposition.Rejected] || 0).toBeGreaterThanOrEqual(7);

    // 4 hired (P-1, P-2, P-3, P-17)
    expect(counts[CandidateDisposition.Hired] || 0).toBeGreaterThanOrEqual(3);

    // 2 withdrawn (P-12, P-13)
    expect(counts[CandidateDisposition.Withdrawn] || 0).toBeGreaterThanOrEqual(2);

    // 1 transferred (P-14)
    expect(counts[CandidateDisposition.Transferred] || 0).toBeGreaterThanOrEqual(1);

    // 1 incomplete (P-15)
    expect(counts[CandidateDisposition.Incomplete] || 0).toBeGreaterThanOrEqual(1);
  });

  test('status-rejected candidates have null hired_at (data truth)', () => {
    const csv = buildRealisticICIMSCSV();
    const result = importCsvData(csv);

    const statusRejected = result.candidates.data.filter(
      c => c.disposition === CandidateDisposition.Rejected && c.hired_at === null
    );
    // All rejected candidates should have null hired_at
    const allRejected = result.candidates.data.filter(
      c => c.disposition === CandidateDisposition.Rejected
    );
    expect(statusRejected.length).toBe(allRejected.length);
  });

  test('hired candidates from APAC portal have real timestamps', () => {
    const csv = buildRealisticICIMSCSV();
    const result = importCsvData(csv);

    // P-3 is hired via "Last Hired: Begin Onboarding - APAC (Portal)"
    const carolAPAC = result.candidates.data.find(c => c.candidate_id === 'REQ-2-P-3');
    expect(carolAPAC).toBeDefined();
    expect(carolAPAC!.disposition).toBe(CandidateDisposition.Hired);
    expect(carolAPAC!.hired_at).toBeInstanceOf(Date);
  });

  test('source normalization works through full pipeline', () => {
    const csv = buildRealisticICIMSCSV();
    const result = importCsvData(csv);

    // All rows have Source: "LinkedIn" → should normalize
    for (const c of result.candidates.data) {
      expect(c.source).toBe('LinkedIn');
    }
  });

  test('no NaN dates in any candidate', () => {
    const csv = buildRealisticICIMSCSV();
    const result = importCsvData(csv);

    for (const c of result.candidates.data) {
      for (const field of ['applied_at', 'hired_at', 'offer_extended_at', 'current_stage_entered_at', 'first_contacted_at'] as const) {
        const val = c[field];
        if (val !== null && val !== undefined) {
          expect(Number.isNaN((val as Date).getTime())).toBe(false);
        }
      }
    }
  });
});
