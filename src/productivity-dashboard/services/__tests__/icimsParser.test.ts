/**
 * icimsParser.test.ts — iCIMS Single-File Parser Tests
 *
 * Tests the iCIMS "Submittal Export" parser that transforms
 * a wide CSV export into normalized Requisition/Candidate/Event/User entities.
 */

import { isICIMSFormat, parseICIMSSingleFile, inferDispositionFromStatus, STATUS_DISPOSITION_MAP } from '../icimsParser';
import {
  CanonicalStage,
  CandidateDisposition,
  RequisitionStatus,
  LocationType,
  UserRole,
} from '../../types/entities';

// Suppress console.log noise from parser during tests
beforeAll(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => {
  jest.restoreAllMocks();
});

// ─────────────────────────────────────────────────────────────
// CSV Fixture Helpers
// ─────────────────────────────────────────────────────────────

/** Minimal iCIMS column set needed for a valid row */
const BASE_HEADERS = [
  'Job : Requisition ID',
  'Person : System ID',
  'Person : Full Name: First Last',
  'Job : Job Title and Job Code',
  'Job : Office Location',
  'Hiring Manager : Full Name: First Last',
  'Recruiter : Full Name: First Last',
  'Job : Business Unit',
  'Job : Department',
];

/** Build CSV from rows using given headers */
function buildCSV(headers: string[], rows: Record<string, string>[]): string {
  const headerLine = headers.map(h => `"${h}"`).join(',');
  const dataLines = rows.map(row =>
    headers.map(h => {
      const val = row[h] ?? '';
      return `"${val}"`;
    }).join(',')
  );
  return [headerLine, ...dataLines].join('\n');
}

/** Minimal valid row with overrides */
function baseRow(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    'Job : Requisition ID': 'REQ-100',
    'Person : System ID': 'P-200',
    'Person : Full Name: First Last': 'Test Candidate',
    'Job : Job Title and Job Code': 'Software Engineer',
    'Job : Office Location': 'New York, NY',
    'Hiring Manager : Full Name: First Last': 'Alice Manager',
    'Recruiter : Full Name: First Last': 'Bob Recruiter',
    'Job : Business Unit': 'Engineering',
    'Job : Department': 'Platform',
    ...overrides,
  };
}

/** Build a single-row iCIMS CSV with extra columns */
function singleRowCSV(
  rowOverrides: Record<string, string> = {},
  extraHeaders: string[] = []
): string {
  const allHeaders = [...BASE_HEADERS, ...extraHeaders];
  return buildCSV(allHeaders, [baseRow(rowOverrides)]);
}

// ─────────────────────────────────────────────────────────────
// isICIMSFormat
// ─────────────────────────────────────────────────────────────

describe('isICIMSFormat', () => {
  test('returns true for headers with Requisition ID + Person System ID + Resume Submissions', () => {
    const headers = [
      'Job : Requisition ID',
      'Person : System ID',
      'Last Resume Submissions: LinkedIn',
      'Other Column',
    ];
    expect(isICIMSFormat(headers)).toBe(true);
  });

  test('returns true for headers with Requisition ID + Person System ID + Interview columns', () => {
    const headers = [
      'Job : Requisition ID',
      'Person : System ID',
      'Last Interview: Phone Screen Staffing',
    ];
    expect(isICIMSFormat(headers)).toBe(true);
  });

  test('returns false when missing Requisition ID', () => {
    const headers = [
      'Person : System ID',
      'Last Resume Submissions: LinkedIn',
    ];
    expect(isICIMSFormat(headers)).toBe(false);
  });

  test('returns false when missing Person System ID', () => {
    const headers = [
      'Job : Requisition ID',
      'Last Resume Submissions: LinkedIn',
    ];
    expect(isICIMSFormat(headers)).toBe(false);
  });

  test('returns false when missing both Resume Submissions and Interview columns', () => {
    const headers = [
      'Job : Requisition ID',
      'Person : System ID',
      'Some Other Column',
    ];
    expect(isICIMSFormat(headers)).toBe(false);
  });

  test('returns false for empty headers', () => {
    expect(isICIMSFormat([])).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — basic parsing
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — basic parsing', () => {
  test('parses a minimal valid single-row CSV', () => {
    const csv = singleRowCSV();
    const result = parseICIMSSingleFile(csv);

    expect(result.requisitions).toHaveLength(1);
    expect(result.candidates).toHaveLength(1);
    expect(result.warnings).toEqual(expect.any(Array));
    expect(result.stats.totalRows).toBe(1);
    expect(result.stats.uniqueRequisitions).toBe(1);
    expect(result.stats.uniqueCandidates).toBe(1);
  });

  test('skips rows with missing reqId', () => {
    const csv = singleRowCSV({ 'Job : Requisition ID': '' });
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates).toHaveLength(0);
    expect(result.requisitions).toHaveLength(0);
  });

  test('skips rows with missing personId', () => {
    const csv = singleRowCSV({ 'Person : System ID': '' });
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates).toHaveLength(0);
  });

  test('counts skipped rows into a visible warning instead of dropping them silently', () => {
    const csv = buildCSV(BASE_HEADERS, [
      baseRow({ 'Person : System ID': 'P-1' }),
      baseRow({ 'Job : Requisition ID': '' }),
      baseRow({ 'Job : Requisition ID': '' }),
    ]);
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates).toHaveLength(1);
    expect(result.warnings).toContain('2 rows skipped: no requisition id');
  });

  test('parses a file whose column is "Requisition ID", not "Job : Requisition ID"', () => {
    // isICIMSFormat accepted this shape; the row loop read the exact
    // "Job : Requisition ID" key and dropped every row without a warning.
    const headers = BASE_HEADERS.map(h => (h === 'Job : Requisition ID' ? 'Requisition ID' : h));
    const rows = [
      { ...baseRow(), 'Requisition ID': 'REQ-100' },
      { ...baseRow({ 'Person : System ID': 'P-201' }), 'Requisition ID': 'REQ-100' },
    ];
    const csv = buildCSV(headers, rows);

    expect(isICIMSFormat([...headers, 'Last Interview: Phone Screen Staffing'])).toBe(true);

    const result = parseICIMSSingleFile(csv);
    expect(result.candidates).toHaveLength(2);
    expect(result.requisitions).toHaveLength(1);
    expect(result.requisitions[0].req_id).toBe('REQ-100');
    expect(result.warnings).not.toContain('2 rows skipped: no requisition id');
  });

  test('synthesizes candidate_id as reqId-personId', () => {
    const csv = singleRowCSV({
      'Job : Requisition ID': 'REQ-42',
      'Person : System ID': 'P-99',
    });
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].candidate_id).toBe('REQ-42-P-99');
  });

  test('deduplicates requisitions across multiple rows for same req', () => {
    const headers = [...BASE_HEADERS];
    const rows = [
      baseRow({ 'Person : System ID': 'P-1' }),
      baseRow({ 'Person : System ID': 'P-2' }),
      baseRow({ 'Person : System ID': 'P-3' }),
    ];
    const csv = buildCSV(headers, rows);
    const result = parseICIMSSingleFile(csv);

    expect(result.requisitions).toHaveLength(1);
    expect(result.candidates).toHaveLength(3);
  });

  test('creates separate requisitions for different req IDs', () => {
    const headers = [...BASE_HEADERS];
    const rows = [
      baseRow({ 'Job : Requisition ID': 'REQ-A' }),
      baseRow({ 'Job : Requisition ID': 'REQ-B' }),
    ];
    const csv = buildCSV(headers, rows);
    const result = parseICIMSSingleFile(csv);

    expect(result.requisitions).toHaveLength(2);
  });

  test('handles empty CSV (headers only)', () => {
    const csv = BASE_HEADERS.map(h => `"${h}"`).join(',');
    const result = parseICIMSSingleFile(csv);

    expect(result.requisitions).toHaveLength(0);
    expect(result.candidates).toHaveLength(0);
    expect(result.stats.totalRows).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — date parsing
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — date parsing', () => {
  const dateCol = 'Last Resume Submissions: LinkedIn';

  test('parses iCIMS date format M/D/YYYY h:mm:ss AM/PM', () => {
    const csv = singleRowCSV(
      { [dateCol]: '1/15/2024 2:30:00 PM' },
      [dateCol]
    );
    const result = parseICIMSSingleFile(csv);
    const candidate = result.candidates[0];

    expect(candidate.applied_at).toBeInstanceOf(Date);
    expect(candidate.applied_at!.getFullYear()).toBe(2024);
    expect(candidate.applied_at!.getMonth()).toBe(0); // January
    expect(candidate.applied_at!.getDate()).toBe(15);
  });

  test('parses short date format M/D/YYYY', () => {
    const csv = singleRowCSV(
      { [dateCol]: '3/5/2024' },
      [dateCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].applied_at).toBeInstanceOf(Date);
    expect(result.candidates[0].applied_at!.getMonth()).toBe(2); // March
  });

  test('returns null for empty date values (data truth policy)', () => {
    const csv = singleRowCSV({ [dateCol]: '' }, [dateCol]);
    const result = parseICIMSSingleFile(csv);

    // No date column populated → applied_at should be null
    expect(result.candidates[0].applied_at).toBeNull();
  });

  test('returns null for missing date columns (data truth policy)', () => {
    // No date columns at all
    const csv = singleRowCSV();
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].applied_at).toBeNull();
    expect(result.candidates[0].hired_at).toBeNull();
    expect(result.candidates[0].offer_extended_at).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — source detection
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — source detection', () => {
  test('detects source from direct Source column', () => {
    const csv = singleRowCSV(
      { 'Source': 'LinkedIn' },
      ['Source']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].source).toBe('LinkedIn');
  });

  test('normalizes source values (linkedin recruiter → LinkedIn)', () => {
    const csv = singleRowCSV(
      { 'Recruiting Source': 'linkedin recruiter' },
      ['Recruiting Source']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].source).toBe('LinkedIn');
  });

  test('normalizes referral variants to Referral', () => {
    const csv = singleRowCSV(
      { 'Source': 'Employee Referral' },
      ['Source']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].source).toBe('Referral');
  });

  test('timestamp-based source columns provide dates but not source attribution', () => {
    const sourceCol = 'Last Resume Submissions: LinkedIn';
    const csv = singleRowCSV(
      { [sourceCol]: '1/1/2024 9:00:00 AM' },
      [sourceCol]
    );
    const result = parseICIMSSingleFile(csv);

    // Timestamp columns are used for applied_at dating only — source stays Unknown
    // because the submission channel doesn't reliably indicate how the candidate was sourced
    expect(result.candidates[0].source).toBe('Unknown');
  });

  test('defaults to Unknown when no source columns present', () => {
    const csv = singleRowCSV();
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].source).toBe('Unknown');
  });

  test('tracks source counts in stats', () => {
    const headers = [...BASE_HEADERS, 'Source'];
    const rows = [
      baseRow({ 'Person : System ID': 'P-1', 'Source': 'LinkedIn' }),
      baseRow({ 'Person : System ID': 'P-2', 'Source': 'LinkedIn' }),
      baseRow({ 'Person : System ID': 'P-3', 'Source': 'indeed' }),
    ];
    const csv = buildCSV(headers, rows);
    const result = parseICIMSSingleFile(csv);

    expect(result.stats.sourcesInferred['LinkedIn']).toBe(2);
    expect(result.stats.sourcesInferred['Indeed']).toBe(1);
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — stage and disposition
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — stage and disposition', () => {
  test('maps phone screen column to SCREEN stage', () => {
    const stageCol = 'Last Interview: Phone Screen Staffing';
    const csv = singleRowCSV(
      { [stageCol]: '2/1/2024 10:00:00 AM' },
      [stageCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].current_stage).toBe(CanonicalStage.SCREEN);
  });

  test('maps HM interview column to HM_SCREEN stage', () => {
    const stageCol = 'Last Interview: Phone Screen Hiring Manager';
    const csv = singleRowCSV(
      { [stageCol]: '2/5/2024 10:00:00 AM' },
      [stageCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].current_stage).toBe(CanonicalStage.HM_SCREEN);
  });

  test('maps 2nd round to ONSITE stage', () => {
    const stageCol = 'Last Interview: 2nd Round Interview';
    const csv = singleRowCSV(
      { [stageCol]: '2/10/2024 10:00:00 AM' },
      [stageCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].current_stage).toBe(CanonicalStage.ONSITE);
  });

  test('maps offer column to OFFER stage', () => {
    const stageCol = 'Last Offer: Extended';
    const csv = singleRowCSV(
      { [stageCol]: '3/1/2024 10:00:00 AM' },
      [stageCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].current_stage).toBe(CanonicalStage.OFFER);
  });

  test('sets Hired disposition from hired column', () => {
    const hiredCol = 'Last Hired: Closed Requisition';
    const csv = singleRowCSV(
      { [hiredCol]: '3/15/2024 10:00:00 AM' },
      [hiredCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Hired);
    expect(result.candidates[0].hired_at).toBeInstanceOf(Date);
  });

  test('sets Rejected disposition from not-selected column', () => {
    const rejCol = 'Last Interview: Interviewed; Not Selected';
    const csv = singleRowCSV(
      { [rejCol]: '2/20/2024 10:00:00 AM' },
      [rejCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Rejected);
  });

  test('sets Withdrawn disposition from candidate-withdrew column', () => {
    const withCol = 'Last Interview: Candidate Withdrew';
    const csv = singleRowCSV(
      { [withCol]: '2/18/2024 10:00:00 AM' },
      [withCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Withdrawn);
  });

  test('defaults to Active disposition when no terminal column present', () => {
    const stageCol = 'Last Interview: Phone Screen Staffing';
    const csv = singleRowCSV(
      { [stageCol]: '2/1/2024 10:00:00 AM' },
      [stageCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Active);
  });

  test('hired overrides rejection when both columns have dates', () => {
    const hiredCol = 'Last Hired: Closed Requisition';
    const rejCol = 'Last Interview: Interviewed; Not Selected';
    const csv = singleRowCSV(
      {
        [rejCol]: '2/20/2024 10:00:00 AM',
        [hiredCol]: '3/15/2024 10:00:00 AM',
      },
      [rejCol, hiredCol]
    );
    const result = parseICIMSSingleFile(csv);

    // Hired should take priority
    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Hired);
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — requisition fields
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — requisition fields', () => {
  test('extracts hiring manager and recruiter as users', () => {
    const csv = singleRowCSV({
      'Hiring Manager : Full Name: First Last': 'Alice Manager',
      'Recruiter : Full Name: First Last': 'Bob Recruiter',
    });
    const result = parseICIMSSingleFile(csv);

    expect(result.users).toHaveLength(2);

    const hm = result.users.find(u => u.role === UserRole.HiringManager);
    expect(hm).toBeDefined();
    expect(hm!.name).toBe('Alice Manager');

    const rec = result.users.find(u => u.role === UserRole.Recruiter);
    expect(rec).toBeDefined();
    expect(rec!.name).toBe('Bob Recruiter');
  });

  test('closes the req on iCIMS\'s "Hired: Closed Requisition" status, but never invents closed_at', () => {
    const hiredCol = 'Last Hired: Closed Requisition';
    const csv = singleRowCSV(
      { [hiredCol]: '3/15/2024 10:00:00 AM' },
      [hiredCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.requisitions[0].status).toBe(RequisitionStatus.Closed);
    // A candidate's hire date is not the requisition's close date.
    expect(result.requisitions[0].closed_at).toBeNull();
  });

  test('does not backfill closed_at from a later row\'s hire date', () => {
    const hiredCol = 'Last Hired: Closed Requisition';
    const csv = buildCSV([...BASE_HEADERS, hiredCol], [
      baseRow({ 'Person : System ID': 'P-1' }),
      baseRow({ 'Person : System ID': 'P-2', [hiredCol]: '3/15/2024 10:00:00 AM' }),
    ]);
    const result = parseICIMSSingleFile(csv);

    expect(result.requisitions[0].status).toBe(RequisitionStatus.Closed);
    expect(result.requisitions[0].closed_at).toBeNull();
  });

  test('a hire under any other status fills an opening but leaves the req open', () => {
    const hiredCol = 'Last Hired: Onboarding Completed';
    const csv = singleRowCSV({ [hiredCol]: '3/15/2024 10:00:00 AM' }, [hiredCol]);
    expect(parseICIMSSingleFile(csv).requisitions[0].status).toBe(RequisitionStatus.Open);
  });

  test('uses "Job : Job Title" for req_title when the job-code column is absent', () => {
    const headers = BASE_HEADERS.filter(h => h !== 'Job : Job Title and Job Code');
    const row = baseRow({ 'Job : Requisition ID': 'REQ-9' });
    delete row['Job : Job Title and Job Code'];
    row['Job : Job Title'] = 'Packing Operator';
    const csv = buildCSV([...headers, 'Job : Job Title'], [row]);
    const result = parseICIMSSingleFile(csv);

    expect(result.requisitions[0].req_title).toBe('Packing Operator');
  });

  test('falls back to "Requisition <id>" only when no job title column has a value', () => {
    const headers = BASE_HEADERS.filter(h => h !== 'Job : Job Title and Job Code');
    const row = baseRow({ 'Job : Requisition ID': 'REQ-9' });
    delete row['Job : Job Title and Job Code'];
    const csv = buildCSV(headers, [row]);
    const result = parseICIMSSingleFile(csv);

    expect(result.requisitions[0].req_title).toBe('Requisition REQ-9');
  });

  test('sets requisition status to Open when no hire', () => {
    const csv = singleRowCSV();
    const result = parseICIMSSingleFile(csv);

    expect(result.requisitions[0].status).toBe(RequisitionStatus.Open);
    expect(result.requisitions[0].closed_at).toBeNull();
  });

  test('extracts business unit from CSV', () => {
    const csv = singleRowCSV({ 'Job : Business Unit': 'Product & Engineering' });
    const result = parseICIMSSingleFile(csv);

    expect(result.requisitions[0].business_unit).toBe('Product & Engineering');
  });

  test('sets opened_at to earliest date found (data truth: null if none)', () => {
    const csv = singleRowCSV();
    const result = parseICIMSSingleFile(csv);

    // No date columns → null
    expect(result.requisitions[0].opened_at).toBeNull();
  });

  test('never invents opened_at from candidate timestamps', () => {
    const sourceCol = 'Last Resume Submissions: LinkedIn';
    const csv = singleRowCSV(
      { [sourceCol]: '1/10/2024 9:00:00 AM' },
      [sourceCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.requisitions[0].opened_at).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — job title inference
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — job title inference', () => {
  function parseTitle(title: string) {
    const csv = singleRowCSV({ 'Job : Job Title and Job Code': title });
    return parseICIMSSingleFile(csv).requisitions[0];
  }

  test('infers Engineering function from "Software Engineer"', () => {
    const req = parseTitle('Software Engineer');
    expect(req.function).toBe('Engineering');
  });

  test('infers Product function from "Product Manager"', () => {
    const req = parseTitle('Product Manager');
    expect(req.function).toBe('Product');
  });

  test('infers Design function from "UX Designer"', () => {
    const req = parseTitle('UX Designer');
    expect(req.function).toBe('Design');
  });

  test('infers Sales function from "Account Executive"', () => {
    const req = parseTitle('Account Executive');
    expect(req.function).toBe('Sales');
  });

  test('infers People function from "Recruiter"', () => {
    const req = parseTitle('Recruiter');
    expect(req.function).toBe('People');
  });

  test('defaults to General for unrecognized titles', () => {
    const req = parseTitle('Office Coordinator');
    expect(req.function).toBe('General');
  });

  test('infers Senior level from "Senior Software Engineer"', () => {
    const req = parseTitle('Senior Software Engineer');
    expect(req.level).toBe('IC4');
  });

  test('infers Staff level from "Staff Engineer"', () => {
    const req = parseTitle('Staff Engineer');
    expect(req.level).toBe('IC5');
  });

  test('infers Director level from "Engineering Director"', () => {
    const req = parseTitle('Engineering Director');
    expect(req.level).toBe('M3');
  });

  test('infers Manager level from "Engineering Manager"', () => {
    const req = parseTitle('Engineering Manager');
    expect(req.level).toBe('M1');
  });

  test('infers Intern level from "Software Engineering Intern"', () => {
    const req = parseTitle('Software Engineering Intern');
    expect(req.level).toBe('Intern');
  });

  test('defaults to IC3 for unrecognized levels', () => {
    const req = parseTitle('Software Engineer');
    expect(req.level).toBe('IC3');
  });

  test('infers Frontend job family from "Frontend Engineer"', () => {
    const req = parseTitle('Frontend Engineer');
    expect(req.job_family).toBe('Frontend');
  });

  test('infers Mobile job family from "iOS Developer"', () => {
    const req = parseTitle('iOS Developer');
    expect(req.job_family).toBe('Mobile');
  });

  test('infers Data job family from "Machine Learning Engineer"', () => {
    const req = parseTitle('Machine Learning Engineer');
    expect(req.job_family).toBe('Data');
  });

  test('defaults engineering job family to Backend', () => {
    const req = parseTitle('Software Engineer');
    expect(req.job_family).toBe('Backend');
  });

  test('uses function as job family for non-engineering', () => {
    const req = parseTitle('Product Manager');
    expect(req.job_family).toBe('Product');
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — location inference
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — location inference', () => {
  function parseLoc(location: string) {
    const csv = singleRowCSV({ 'Job : Office Location': location });
    return parseICIMSSingleFile(csv).requisitions[0];
  }

  test('infers Remote from "Remote" location', () => {
    expect(parseLoc('Remote').location_type).toBe(LocationType.Remote);
  });

  test('infers Remote from "Virtual Office" location', () => {
    expect(parseLoc('Virtual Office').location_type).toBe(LocationType.Remote);
  });

  test('infers Hybrid from "Hybrid - NYC" location', () => {
    expect(parseLoc('Hybrid - NYC').location_type).toBe(LocationType.Hybrid);
  });

  test('infers Onsite from specific office location', () => {
    expect(parseLoc('New York, NY').location_type).toBe(LocationType.Onsite);
  });

  test('leaves the location type unsaid for an empty location (never assumed remote)', () => {
    expect(parseLoc('').location_type).toBeNull();
  });

  test('stores office location as location_city', () => {
    const req = parseLoc('San Francisco, CA');
    expect(req.location_city).toBe('San Francisco, CA');
  });

  test('stores null for empty location_city', () => {
    const req = parseLoc('');
    expect(req.location_city).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — stage timestamps
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — stage timestamps', () => {
  test('populates screen_at from phone screen column', () => {
    const col = 'Last Interview: Phone Screen Staffing';
    const csv = singleRowCSV({ [col]: '2/1/2024 10:00:00 AM' }, [col]);
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].stage_timestamps?.screen_at).toBeInstanceOf(Date);
  });

  test('populates hm_screen_at from HM screen column', () => {
    const col = 'Last Interview: Phone Screen Hiring Manager';
    const csv = singleRowCSV({ [col]: '2/5/2024 10:00:00 AM' }, [col]);
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].stage_timestamps?.hm_screen_at).toBeInstanceOf(Date);
  });

  test('populates onsite_at from 2nd round column', () => {
    const col = 'Last Interview: 2nd Round Interview';
    const csv = singleRowCSV({ [col]: '2/10/2024 10:00:00 AM' }, [col]);
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].stage_timestamps?.onsite_at).toBeInstanceOf(Date);
  });

  test('populates offer_at from offer column', () => {
    const col = 'Last Offer: Extended';
    const csv = singleRowCSV({ [col]: '3/1/2024 10:00:00 AM' }, [col]);
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].stage_timestamps?.offer_at).toBeInstanceOf(Date);
    expect(result.candidates[0].offer_extended_at).toBeInstanceOf(Date);
  });

  test('leaves first_contacted_at null when the source has no first-contact column', () => {
    const screenCol = 'Last Interview: Phone Screen Staffing';
    const csv = singleRowCSV(
      { [screenCol]: '2/1/2024 10:00:00 AM' },
      [screenCol]
    );
    const result = parseICIMSSingleFile(csv);

    // A screen stamp is a screen date, not a first touch.
    expect(result.candidates[0].first_contacted_at).toBeNull();
  });

  test('does not read first_contacted_at off a signed offer letter stamp', () => {
    const offerCol = 'Last Offer: Received Signed Offer Letter';
    const csv = singleRowCSV(
      { [offerCol]: '3/1/2024 10:00:00 AM' },
      [offerCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].first_contacted_at).toBeNull();
    expect(result.candidates[0].offer_extended_at).toBeNull();
    expect(result.candidates[0].offer_accepted_at).toBeInstanceOf(Date);
  });

  test('populates first_contacted_at from an explicit first-contact column', () => {
    const col = 'First Touch';
    const csv = singleRowCSV({ [col]: '1/5/2024 10:00:00 AM' }, [col]);
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].first_contacted_at).toBeInstanceOf(Date);
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — parser options
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — parser options', () => {
  test('maxRows limits rows processed', () => {
    const headers = [...BASE_HEADERS];
    const rows = Array.from({ length: 10 }, (_, i) =>
      baseRow({ 'Person : System ID': `P-${i}` })
    );
    const csv = buildCSV(headers, rows);
    const result = parseICIMSSingleFile(csv, { maxRows: 3 });

    expect(result.candidates).toHaveLength(3);
    expect(result.warnings).toContainEqual(
      expect.stringContaining('processing first 3')
    );
  });

  test('sampleRate samples every Nth row', () => {
    const headers = [...BASE_HEADERS];
    const rows = Array.from({ length: 10 }, (_, i) =>
      baseRow({ 'Person : System ID': `P-${i}` })
    );
    const csv = buildCSV(headers, rows);
    const result = parseICIMSSingleFile(csv, { sampleRate: 5 });

    // 10 rows sampled at every 5th → rows 0, 5 = 2 rows
    expect(result.candidates).toHaveLength(2);
  });

  test('generateEvents: false produces no events (default)', () => {
    const stageCol = 'Last Interview: Phone Screen Staffing';
    const csv = singleRowCSV(
      { [stageCol]: '2/1/2024 10:00:00 AM' },
      [stageCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.events).toHaveLength(0);
    expect(result.stats.eventsGenerated).toBe(0);
  });

  test('generateEvents: true produces events from stage columns', () => {
    const screenCol = 'Last Interview: Phone Screen Staffing';
    const hmCol = 'Last Interview: Phone Screen Hiring Manager';
    const csv = singleRowCSV(
      {
        [screenCol]: '2/1/2024 10:00:00 AM',
        [hmCol]: '2/10/2024 10:00:00 AM',
      },
      [screenCol, hmCol]
    );
    const result = parseICIMSSingleFile(csv, { generateEvents: true });

    expect(result.events.length).toBeGreaterThan(0);
    expect(result.stats.eventsGenerated).toBeGreaterThan(0);
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — multi-stage pipeline
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — multi-stage pipeline', () => {
  test('full pipeline: applied → screen → HM screen → onsite → offer → hired', () => {
    const extraCols = [
      'Last Resume Submissions: LinkedIn',
      'Last Interview: Phone Screen Staffing',
      'Last Interview: Phone Screen Hiring Manager',
      'Last Interview: 2nd Round Interview',
      'Last Offer: Extended',
      'Last Hired: Closed Requisition',
    ];
    const csv = singleRowCSV(
      {
        'Source': 'LinkedIn',
        'Last Resume Submissions: LinkedIn': '1/10/2024 9:00:00 AM',
        'Last Interview: Phone Screen Staffing': '1/20/2024 10:00:00 AM',
        'Last Interview: Phone Screen Hiring Manager': '2/1/2024 10:00:00 AM',
        'Last Interview: 2nd Round Interview': '2/10/2024 10:00:00 AM',
        'Last Offer: Extended': '2/20/2024 10:00:00 AM',
        'Last Hired: Closed Requisition': '3/1/2024 10:00:00 AM',
      },
      [...extraCols, 'Source']
    );
    const result = parseICIMSSingleFile(csv);
    const candidate = result.candidates[0];

    expect(candidate.source).toBe('LinkedIn');
    expect(candidate.disposition).toBe(CandidateDisposition.Hired);
    expect(candidate.hired_at).toBeInstanceOf(Date);
    expect(candidate.applied_at).toBeInstanceOf(Date);
    expect(candidate.offer_extended_at).toBeInstanceOf(Date);
    expect(candidate.stage_timestamps?.screen_at).toBeInstanceOf(Date);
    expect(candidate.stage_timestamps?.hm_screen_at).toBeInstanceOf(Date);
    expect(candidate.stage_timestamps?.onsite_at).toBeInstanceOf(Date);

    // Requisition should be Closed
    expect(result.requisitions[0].status).toBe(RequisitionStatus.Closed);
  });

  test('pipeline ending in rejection has correct disposition and null hired_at', () => {
    const extraCols = [
      'Last Resume Submissions: LinkedIn',
      'Last Interview: Phone Screen Staffing',
      'Last Interview: Interviewed; Not Selected',
    ];
    const csv = singleRowCSV(
      {
        'Last Resume Submissions: LinkedIn': '1/10/2024 9:00:00 AM',
        'Last Interview: Phone Screen Staffing': '1/20/2024 10:00:00 AM',
        'Last Interview: Interviewed; Not Selected': '2/1/2024 10:00:00 AM',
      },
      extraCols
    );
    const result = parseICIMSSingleFile(csv);
    const candidate = result.candidates[0];

    expect(candidate.disposition).toBe(CandidateDisposition.Rejected);
    expect(candidate.hired_at).toBeNull();
    expect(candidate.offer_accepted_at).toBeNull();
  });

  test('pipeline ending in withdrawal has Withdrawn disposition', () => {
    const extraCols = [
      'Last Resume Submissions: LinkedIn',
      'Last Interview: Phone Screen Staffing',
      'Last Interview: Candidate Withdrew',
    ];
    const csv = singleRowCSV(
      {
        'Last Resume Submissions: LinkedIn': '1/10/2024 9:00:00 AM',
        'Last Interview: Phone Screen Staffing': '1/20/2024 10:00:00 AM',
        'Last Interview: Candidate Withdrew': '1/25/2024 10:00:00 AM',
      },
      extraCols
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Withdrawn);
  });
});

// ─────────────────────────────────────────────────────────────
// Data truth invariants
// ─────────────────────────────────────────────────────────────

describe('Data truth invariants', () => {
  test('hired candidates have hired_at, but offer_accepted_at is not copied from it', () => {
    const hiredCol = 'Last Hired: Closed Requisition';
    const csv = singleRowCSV(
      { [hiredCol]: '3/15/2024 10:00:00 AM' },
      [hiredCol]
    );
    const result = parseICIMSSingleFile(csv);
    const candidate = result.candidates[0];

    expect(candidate.disposition).toBe(CandidateDisposition.Hired);
    expect(candidate.hired_at).not.toBeNull();
    // The hire date is not an offer-acceptance date.
    expect(candidate.offer_accepted_at).toBeNull();
  });

  test('offer_accepted_at comes from the signed offer letter column', () => {
    const acceptCol = 'Last Offer: Received Signed Offer Letter';
    const hiredCol = 'Last Hired: Closed Requisition';
    const csv = singleRowCSV(
      { [acceptCol]: '3/1/2024 10:00:00 AM', [hiredCol]: '3/15/2024 10:00:00 AM' },
      [acceptCol, hiredCol]
    );
    const candidate = parseICIMSSingleFile(csv).candidates[0];

    expect(candidate.offer_accepted_at?.getMonth()).toBe(2);
    expect(candidate.offer_accepted_at?.getDate()).toBe(1);
    expect(candidate.hired_at?.getDate()).toBe(15);
  });

  test('offer_extended_at comes from the routed-for-approval column, not from later offer stamps', () => {
    const routedCol = 'Last Offer: Offer Routed for Approval';
    const signedCol = 'Last Offer: Received Signed Offer Letter';
    const csv = singleRowCSV(
      { [routedCol]: '2/20/2024 10:00:00 AM', [signedCol]: '3/1/2024 10:00:00 AM' },
      [routedCol, signedCol]
    );
    const candidate = parseICIMSSingleFile(csv).candidates[0];

    expect(candidate.offer_extended_at?.getMonth()).toBe(1);
    expect(candidate.offer_extended_at?.getDate()).toBe(20);
  });

  test('non-hired candidates have null hired_at', () => {
    const stageCol = 'Last Interview: Phone Screen Staffing';
    const csv = singleRowCSV(
      { [stageCol]: '2/1/2024 10:00:00 AM' },
      [stageCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].hired_at).toBeNull();
    expect(result.candidates[0].offer_accepted_at).toBeNull();
  });

  test('no NaN values in date fields', () => {
    const extraCols = [
      'Last Resume Submissions: LinkedIn',
      'Last Interview: Phone Screen Staffing',
      'Last Hired: Closed Requisition',
    ];
    const csv = singleRowCSV(
      {
        'Last Resume Submissions: LinkedIn': '1/10/2024',
        'Last Interview: Phone Screen Staffing': '1/20/2024',
        'Last Hired: Closed Requisition': '3/1/2024',
      },
      extraCols
    );
    const result = parseICIMSSingleFile(csv);
    const c = result.candidates[0];

    const dateFields = [c.applied_at, c.hired_at, c.offer_extended_at, c.current_stage_entered_at, c.first_contacted_at];
    for (const d of dateFields) {
      if (d !== null) {
        expect(Number.isNaN(d.getTime())).toBe(false);
      }
    }
  });

  test('candidate_id is always a non-empty string', () => {
    const headers = [...BASE_HEADERS];
    const rows = Array.from({ length: 5 }, (_, i) =>
      baseRow({ 'Person : System ID': `P-${i}`, 'Job : Requisition ID': `REQ-${i}` })
    );
    const csv = buildCSV(headers, rows);
    const result = parseICIMSSingleFile(csv);

    for (const c of result.candidates) {
      expect(c.candidate_id).toBeTruthy();
      expect(typeof c.candidate_id).toBe('string');
      expect(c.candidate_id.length).toBeGreaterThan(0);
    }
  });

  test('all users have valid roles', () => {
    const csv = singleRowCSV();
    const result = parseICIMSSingleFile(csv);

    for (const u of result.users) {
      expect([UserRole.HiringManager, UserRole.Recruiter]).toContain(u.role);
    }
  });
});

// ─────────────────────────────────────────────────────────────
// inferDispositionFromStatus — unit tests
// ─────────────────────────────────────────────────────────────

describe('inferDispositionFromStatus', () => {
  test('exact match: "Initial DNQ" → Rejected', () => {
    const result = inferDispositionFromStatus('Initial DNQ');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Rejected);
  });

  test('exact match: "Candidate Withdrew" → Withdrawn', () => {
    const result = inferDispositionFromStatus('Candidate Withdrew');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Withdrawn);
  });

  test('exact match: "Moved to Another Req" → Transferred', () => {
    const result = inferDispositionFromStatus('Moved to Another Req');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Transferred);
  });

  test('exact match: "Incomplete" → Incomplete', () => {
    const result = inferDispositionFromStatus('Incomplete');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Incomplete);
  });

  test('exact match: "Offer Accepted" → Hired', () => {
    const result = inferDispositionFromStatus('Offer Accepted');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Hired);
  });

  test('structured: "Recruiter; Not Qualified" → Rejected with actor=Recruiter', () => {
    const result = inferDispositionFromStatus('Recruiter; Not Qualified');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Rejected);
    expect(result!.actor).toBe('Recruiter');
    expect(result!.reason).toBe('Not Qualified');
  });

  test('structured: "HM; Not Qualified" → Rejected with actor=HM', () => {
    const result = inferDispositionFromStatus('HM; Not Qualified');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Rejected);
    expect(result!.actor).toBe('HM');
    expect(result!.reason).toBe('Not Qualified');
  });

  test('structured: "HM; Did Not Clear Background Check" → Rejected', () => {
    const result = inferDispositionFromStatus('HM; Did Not Clear Background Check');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Rejected);
    expect(result!.actor).toBe('HM');
  });

  test('structured: "Candidate; Withdrew from Process" → Withdrawn', () => {
    const result = inferDispositionFromStatus('Candidate; Withdrew from Process');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Withdrawn);
  });

  test('returns null for empty string', () => {
    expect(inferDispositionFromStatus('')).toBeNull();
  });

  test('returns null for null/undefined', () => {
    expect(inferDispositionFromStatus(null)).toBeNull();
    expect(inferDispositionFromStatus(undefined)).toBeNull();
  });

  test('returns null for unknown status', () => {
    expect(inferDispositionFromStatus('Phone Screen Scheduled')).toBeNull();
  });

  test('returns null for active-sounding status', () => {
    expect(inferDispositionFromStatus('1st Round Interview')).toBeNull();
  });

  // Regression: iCIMS onboarding variants must map to Hired
  test('substring match: "Begin Onboarding - U.S. (Portal)" → Hired', () => {
    const result = inferDispositionFromStatus('Begin Onboarding - U.S. (Portal)');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Hired);
  });

  test('substring match: "Begin Onboarding - Canada (Portal)" → Hired', () => {
    const result = inferDispositionFromStatus('Begin Onboarding - Canada (Portal)');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Hired);
  });

  test('substring match: "ONB Paperwork - Manual Entry" → Hired', () => {
    const result = inferDispositionFromStatus('ONB Paperwork - Manual Entry');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Hired);
  });

  test('substring match: "Onboarding Completed - International" → Hired', () => {
    const result = inferDispositionFromStatus('Onboarding Completed - International');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Hired);
  });

  test('offer declined is a candidate withdrawal, not a company rejection', () => {
    const result = inferDispositionFromStatus('Offer Declined/Rejected');
    expect(result).not.toBeNull();
    expect(result!.disposition).toBe(CandidateDisposition.Withdrawn);
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — status-based disposition fallback
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — status-based disposition fallback', () => {
  test('Status "Recruiter; Not Qualified" → Rejected when no terminal timestamp', () => {
    const csv = singleRowCSV(
      { 'Status': 'Recruiter; Not Qualified' },
      ['Status']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Rejected);
    expect(result.candidates[0].current_stage).toBe(CanonicalStage.REJECTED);
  });

  test('Status "HM; Not Qualified" → Rejected', () => {
    const csv = singleRowCSV(
      { 'Status': 'HM; Not Qualified' },
      ['Status']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Rejected);
  });

  test('Status "Initial DNQ" → Rejected', () => {
    const csv = singleRowCSV(
      { 'Status': 'Initial DNQ' },
      ['Status']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Rejected);
  });

  test('Status "Candidate Withdrew" → Withdrawn (from Resume Submissions context)', () => {
    const csv = singleRowCSV(
      { 'Status': 'Candidate Withdrew' },
      ['Status']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Withdrawn);
  });

  test('Status "Moved to Another Req" → Transferred', () => {
    const csv = singleRowCSV(
      { 'Status': 'Moved to Another Req' },
      ['Status']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Transferred);
  });

  test('Status "Incomplete" → Incomplete', () => {
    const csv = singleRowCSV(
      { 'Status': 'Incomplete' },
      ['Status']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Incomplete);
  });

  test('timestamps take priority: HIRED timestamp + Status "Not Qualified" → Hired', () => {
    const hiredCol = 'Last Hired: Closed Requisition';
    const csv = singleRowCSV(
      {
        [hiredCol]: '3/15/2024 10:00:00 AM',
        'Status': 'Not Qualified',
      },
      [hiredCol, 'Status']
    );
    const result = parseICIMSSingleFile(csv);

    // Hired timestamp takes priority over Status column
    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Hired);
  });

  test('unknown Status stays Active', () => {
    const csv = singleRowCSV(
      { 'Status': 'Phone Screen Scheduled' },
      ['Status']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Active);
  });

  test('empty Status stays Active', () => {
    const csv = singleRowCSV(
      { 'Status': '' },
      ['Status']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Active);
  });

  test('Status-Rejected has hired_at=null (no fabricated timestamps)', () => {
    const csv = singleRowCSV(
      { 'Status': 'Recruiter; Not Qualified' },
      ['Status']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Rejected);
    expect(result.candidates[0].hired_at).toBeNull();
  });

  test('Bin "Hired" sets Hired disposition without fabricating hire date', () => {
    const csv = singleRowCSV(
      { 'Bin': 'Hired' },
      ['Bin']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Hired);
    // No hire date column present — should NOT fabricate
    expect(result.candidates[0].hired_at).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — hired column prefix matching
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — hired column prefix matching', () => {
  test('any "Last Hired:" column triggers Hired disposition (Canada variant)', () => {
    const hiredCol = 'Last Hired: Begin Onboarding - Canada (Portal)';
    const csv = singleRowCSV(
      { [hiredCol]: '4/1/2024 9:00:00 AM' },
      [hiredCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Hired);
    expect(result.candidates[0].hired_at).toBeInstanceOf(Date);
    expect(result.candidates[0].hired_at!.getMonth()).toBe(3); // April
  });

  test('any "Last Hired:" column triggers Hired disposition (novel APAC variant)', () => {
    const hiredCol = 'Last Hired: Begin Onboarding - APAC (Portal)';
    const csv = singleRowCSV(
      { [hiredCol]: '5/15/2024 9:00:00 AM' },
      [hiredCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Hired);
    expect(result.candidates[0].hired_at).toBeInstanceOf(Date);
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — source normalization (expanded)
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — source normalization (expanded)', () => {
  test('email-like Source preserved unchanged: careers.jobs@fabrikam.example', () => {
    const csv = singleRowCSV(
      { 'Source': 'careers.jobs@fabrikam.example' },
      ['Source']
    );
    const result = parseICIMSSingleFile(csv);

    // Should NOT title-case or mangle the email
    expect(result.candidates[0].source).toBe('careers.jobs@fabrikam.example');
  });

  test('"Job Board" → "Job Board"', () => {
    const csv = singleRowCSV(
      { 'Source': 'Job Board' },
      ['Source']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].source).toBe('Job Board');
  });

  test('"Recruiter Submission" → "Sourced"', () => {
    const csv = singleRowCSV(
      { 'Source': 'Recruiter Submission' },
      ['Source']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].source).toBe('Sourced');
  });

  test('"Agency - With Fee" → "Agency"', () => {
    const csv = singleRowCSV(
      { 'Source': 'Agency - With Fee' },
      ['Source']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].source).toBe('Agency');
  });

  test('"Current Employee" → "Internal"', () => {
    const csv = singleRowCSV(
      { 'Source': 'Current Employee' },
      ['Source']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].source).toBe('Internal');
  });

  test('"Other (Not Listed)" → "Other"', () => {
    const csv = singleRowCSV(
      { 'Source': 'Other (Not Listed)' },
      ['Source']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].source).toBe('Other');
  });

  test('"ACME Career Site Portal" contains "career site" → "Inbound"', () => {
    const csv = singleRowCSV(
      { 'Source': 'ACME Career Site Portal' },
      ['Source']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].source).toBe('Inbound');
  });
});

// ─────────────────────────────────────────────────────────────
// parseICIMSSingleFile — diagnostics
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — diagnostics', () => {
  test('diagnostics object is present in result', () => {
    const csv = singleRowCSV();
    const result = parseICIMSSingleFile(csv);

    expect(result.diagnostics).toBeDefined();
    expect(result.diagnostics.dispositionSources).toBeDefined();
    expect(result.diagnostics.unknownStatuses).toBeDefined();
    expect(result.diagnostics.unknownSources).toBeDefined();
  });

  test('disposition source tracks timestamp-based dispositions', () => {
    const hiredCol = 'Last Hired: Closed Requisition';
    const csv = singleRowCSV(
      { [hiredCol]: '3/15/2024 10:00:00 AM' },
      [hiredCol]
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.diagnostics.dispositionSources.timestamp).toBe(1);
  });

  test('disposition source tracks status-based dispositions', () => {
    const csv = singleRowCSV(
      { 'Status': 'Initial DNQ' },
      ['Status']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.diagnostics.dispositionSources.status).toBe(1);
  });

  test('disposition source tracks bin-based dispositions', () => {
    const csv = singleRowCSV(
      { 'Bin': 'Rejected' },
      ['Bin']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.diagnostics.dispositionSources.bin).toBe(1);
  });

  test('unknown statuses are tracked in diagnostics', () => {
    const csv = singleRowCSV(
      { 'Status': 'Some Weird Custom Status' },
      ['Status']
    );
    const result = parseICIMSSingleFile(csv);

    expect(result.diagnostics.unknownStatuses['Some Weird Custom Status']).toBe(1);
    expect(result.diagnostics.dispositionSources.unknown).toBe(1);
  });
});

// ─────────────────────────────────────────────────────────────
// Aggregate test — realistic mix
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — aggregate disposition distribution', () => {
  test('with Status column, majority of candidates get non-Active dispositions', () => {
    const headers = [
      ...BASE_HEADERS,
      'Status',
      'Last Hired: Closed Requisition',
      'Last Interview: Interviewed; Not Selected',
    ];

    // Build 100 representative rows
    const rows: Record<string, string>[] = [];

    // 15 hired via timestamp
    for (let i = 0; i < 15; i++) {
      rows.push(baseRow({
        'Person : System ID': `P-hired-${i}`,
        'Last Hired: Closed Requisition': '3/15/2024 10:00:00 AM',
        'Status': 'Begin Onboarding',
      }));
    }

    // 10 rejected via timestamp
    for (let i = 0; i < 10; i++) {
      rows.push(baseRow({
        'Person : System ID': `P-rej-ts-${i}`,
        'Last Interview: Interviewed; Not Selected': '2/20/2024 10:00:00 AM',
        'Status': 'Recruiter; Not Qualified',
      }));
    }

    // 40 rejected via Status only (no terminal timestamp)
    for (let i = 0; i < 40; i++) {
      rows.push(baseRow({
        'Person : System ID': `P-rej-status-${i}`,
        'Status': 'Recruiter; Not Qualified',
      }));
    }

    // 10 withdrawn via Status
    for (let i = 0; i < 10; i++) {
      rows.push(baseRow({
        'Person : System ID': `P-withdrew-${i}`,
        'Status': 'Candidate Withdrew',
      }));
    }

    // 5 transferred via Status
    for (let i = 0; i < 5; i++) {
      rows.push(baseRow({
        'Person : System ID': `P-transfer-${i}`,
        'Status': 'Moved to Another Req',
      }));
    }

    // 5 incomplete via Status
    for (let i = 0; i < 5; i++) {
      rows.push(baseRow({
        'Person : System ID': `P-incomplete-${i}`,
        'Status': 'Incomplete',
      }));
    }

    // 10 active (unknown status or no status)
    for (let i = 0; i < 10; i++) {
      rows.push(baseRow({
        'Person : System ID': `P-active-${i}`,
        'Status': 'Phone Screen Scheduled',
      }));
    }

    // 5 with empty status
    for (let i = 0; i < 5; i++) {
      rows.push(baseRow({
        'Person : System ID': `P-nostatus-${i}`,
      }));
    }

    const csv = buildCSV(headers, rows);
    const result = parseICIMSSingleFile(csv);

    // Count dispositions
    const counts: Record<string, number> = {};
    for (const c of result.candidates) {
      counts[c.disposition] = (counts[c.disposition] || 0) + 1;
    }

    // Active should be <30% (15 active + unknown out of 100)
    const activeCount = counts[CandidateDisposition.Active] || 0;
    expect(activeCount).toBeLessThan(30);

    // Rejected should be >50% (50 rejected + 10 via timestamp)
    const rejectedCount = counts[CandidateDisposition.Rejected] || 0;
    expect(rejectedCount).toBeGreaterThan(50 - 5); // allow small margin

    // Diagnostics should show mixed sources
    expect(result.diagnostics.dispositionSources.timestamp).toBeGreaterThan(0);
    expect(result.diagnostics.dispositionSources.status).toBeGreaterThan(0);
  });

  test('unknown status list is tracked in diagnostics', () => {
    const headers = [...BASE_HEADERS, 'Status'];
    const rows = [
      baseRow({ 'Person : System ID': 'P-1', 'Status': 'Totally Custom Status' }),
      baseRow({ 'Person : System ID': 'P-2', 'Status': 'Totally Custom Status' }),
      baseRow({ 'Person : System ID': 'P-3', 'Status': 'Another Unknown' }),
    ];
    const csv = buildCSV(headers, rows);
    const result = parseICIMSSingleFile(csv);

    expect(Object.keys(result.diagnostics.unknownStatuses).length).toBeGreaterThan(0);
    expect(result.diagnostics.unknownStatuses['Totally Custom Status']).toBe(2);
    expect(result.diagnostics.unknownStatuses['Another Unknown']).toBe(1);
  });
});

// ─────────────────────────────────────────────────────────────
// Terminal statuses (regression: "Rejected" imported as Active/APPLIED)
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — terminal Status values', () => {
  test('Status "Rejected" is a company rejection, not live pipeline', () => {
    const csv = singleRowCSV({ 'Status': 'Rejected' }, ['Status']);
    const result = parseICIMSSingleFile(csv);
    const candidate = result.candidates[0];

    expect(candidate.disposition).toBe(CandidateDisposition.Rejected);
    expect(candidate.current_stage).toBe(CanonicalStage.REJECTED);
    expect(result.diagnostics.unknownStatuses).toEqual({});
    expect(result.diagnostics.dispositionSources.status).toBe(1);
  });

  test('Status "Declined-by-company" is a rejection', () => {
    const csv = singleRowCSV({ 'Status': 'Declined-by-company' }, ['Status']);
    const candidate = parseICIMSSingleFile(csv).candidates[0];

    expect(candidate.disposition).toBe(CandidateDisposition.Rejected);
    expect(candidate.current_stage).toBe(CanonicalStage.REJECTED);
  });

  test('Status "Withdrawn" is a candidate withdrawal', () => {
    const csv = singleRowCSV({ 'Status': 'Withdrawn' }, ['Status']);
    const candidate = parseICIMSSingleFile(csv).candidates[0];

    expect(candidate.disposition).toBe(CandidateDisposition.Withdrawn);
    expect(candidate.current_stage).toBe(CanonicalStage.WITHDREW);
  });

  test('Status "Candidate withdrew" is a candidate withdrawal', () => {
    const csv = singleRowCSV({ 'Status': 'Candidate withdrew' }, ['Status']);
    const candidate = parseICIMSSingleFile(csv).candidates[0];

    expect(candidate.disposition).toBe(CandidateDisposition.Withdrawn);
    expect(candidate.current_stage).toBe(CanonicalStage.WITHDREW);
  });

  test('Status "Offer Declined" is a withdrawal that also counts as a decline', () => {
    const csv = singleRowCSV({ 'Status': 'Offer Declined' }, ['Status']);
    const result = parseICIMSSingleFile(csv);
    const candidate = result.candidates[0];

    expect(candidate.disposition).toBe(CandidateDisposition.Withdrawn);
    expect(candidate.current_stage).toBe(CanonicalStage.WITHDREW);
    // No decline date column in this file — timestamp stays null and is flagged.
    expect(candidate.offer_declined_at ?? null).toBeNull();
    expect(result.diagnostics.missingTerminalTimestamps['offer_declined_at']).toBe(1);
  });

  test('the status map carries the bare terminal statuses', () => {
    expect(STATUS_DISPOSITION_MAP['Rejected']).toBe(CandidateDisposition.Rejected);
    expect(STATUS_DISPOSITION_MAP['Declined-by-company']).toBe(CandidateDisposition.Rejected);
    expect(STATUS_DISPOSITION_MAP['Withdrawn']).toBe(CandidateDisposition.Withdrawn);
    expect(STATUS_DISPOSITION_MAP['Candidate Withdrew']).toBe(CandidateDisposition.Withdrawn);
    // A declined offer is a candidate withdrawal, never a company rejection.
    expect(STATUS_DISPOSITION_MAP['Offer Declined']).toBe(CandidateDisposition.Withdrawn);
  });

  test('genuinely unknown statuses stay unmapped and are logged', () => {
    const csv = singleRowCSV({ 'Status': 'Awaiting Panel Feedback' }, ['Status']);
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Active);
    expect(result.diagnostics.unknownStatuses['Awaiting Panel Feedback']).toBe(1);
  });

  test('"Offer Rescinded" stays a company rejection, not a decline', () => {
    const csv = singleRowCSV({ 'Status': 'Offer Rescinded' }, ['Status']);
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Rejected);
    expect(result.diagnostics.missingTerminalTimestamps['offer_declined_at']).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────
// Terminal timestamps and MISSING_TERMINAL_TIMESTAMP
// ─────────────────────────────────────────────────────────────

describe('parseICIMSSingleFile — terminal timestamps', () => {
  test('rejected_at comes from the rejection stage column', () => {
    const col = 'Last Interview: Interviewed; Not Selected';
    const csv = singleRowCSV({ [col]: '2/1/2024 10:00:00 AM' }, [col]);
    const candidate = parseICIMSSingleFile(csv).candidates[0];

    expect(candidate.disposition).toBe(CandidateDisposition.Rejected);
    expect(candidate.rejected_at).toBeInstanceOf(Date);
    expect(candidate.withdrawn_at ?? null).toBeNull();
  });

  test('withdrawn_at comes from the candidate-withdrew column', () => {
    const col = 'Last Interview: Candidate Withdrew';
    const csv = singleRowCSV({ [col]: '1/25/2024 10:00:00 AM' }, [col]);
    const candidate = parseICIMSSingleFile(csv).candidates[0];

    expect(candidate.disposition).toBe(CandidateDisposition.Withdrawn);
    expect(candidate.withdrawn_at).toBeInstanceOf(Date);
    expect(candidate.rejected_at ?? null).toBeNull();
  });

  test('an offer decline sets offer_declined_at and emits an OFFER_DECLINED event', () => {
    const col = 'Last Offer: Offer Declined/Rejected';
    const csv = singleRowCSV({ [col]: '3/5/2024 10:00:00 AM' }, [col]);
    const result = parseICIMSSingleFile(csv, { generateEvents: true });
    const candidate = result.candidates[0];

    expect(candidate.disposition).toBe(CandidateDisposition.Withdrawn);
    expect(candidate.offer_declined_at).toBeInstanceOf(Date);
    expect(candidate.withdrawn_at).toBeInstanceOf(Date);

    const declineEvents = result.events.filter(e => e.event_type === 'OFFER_DECLINED');
    expect(declineEvents).toHaveLength(1);
    expect(declineEvents[0].to_stage).toBe(CanonicalStage.WITHDREW);
    expect(declineEvents[0].event_at).toBeInstanceOf(Date);
  });

  test('emits MISSING_TERMINAL_TIMESTAMP when the rejection date column is blank', () => {
    const csv = singleRowCSV({ 'Status': 'Rejected', 'Rejection Date': '' }, ['Status', 'Rejection Date']);
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].rejected_at ?? null).toBeNull();
    expect(result.diagnostics.missingTerminalTimestamps['rejected_at']).toBe(1);
    expect(result.warnings.some(w => w.startsWith('MISSING_TERMINAL_TIMESTAMP') && w.includes('rejected_at'))).toBe(true);
  });

  test('no MISSING_TERMINAL_TIMESTAMP when the rejection date column is populated', () => {
    const csv = singleRowCSV({ 'Status': 'Rejected', 'Rejection Date': '2/1/2024' }, ['Status', 'Rejection Date']);
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].rejected_at).toBeInstanceOf(Date);
    expect(result.diagnostics.missingTerminalTimestamps['rejected_at']).toBeUndefined();
    expect(result.warnings.some(w => w.startsWith('MISSING_TERMINAL_TIMESTAMP'))).toBe(false);
  });

  test('emits MISSING_TERMINAL_TIMESTAMP for a Bin-only hire with no hire date', () => {
    const csv = singleRowCSV({ 'Bin': 'Hired' }, ['Bin']);
    const result = parseICIMSSingleFile(csv);

    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Hired);
    expect(result.candidates[0].hired_at).toBeNull();
    expect(result.diagnostics.missingTerminalTimestamps['hired_at']).toBe(1);
  });
});

describe('iCIMS applied_at header aliases', () => {
  it('reads "Applied Date" as applied_at, not only the literal "Application Date"', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { parseICIMSSingleFile: parseICIMSFile } = require("../icimsParser");
    const csv = [
      'Job : Requisition ID,Job : Job Title,Person : System ID,Status,Applied Date',
      'REQ-1,Packing Operator,P-1,Phone Screen,3/2/2024',
    ].join('\n');
    const result = parseICIMSFile(csv);
    const cand = result.candidates[0];
    expect(cand).toBeTruthy();
    expect(cand.applied_at).toBeInstanceOf(Date);
    expect(cand.applied_at.getFullYear()).toBe(2024);
  });
});
