/**
 * weeklyReportPackService
 *
 * The three Greenhouse exports the TA leader used to forward by hand, rebuilt
 * from PlatoVue data. Two things are being protected here:
 *
 *   1. the file the boss opens still looks like the Greenhouse file (exact
 *      column headers, the same pivot shape, the same week labels), and
 *   2. nothing in it is invented — blanks stay blank, superseded offers are
 *      absent, and a hire with no hire date is not placed in a week.
 *
 * The "reference shapes" block checks the pack against synthetic totals
 * shaped like a Greenhouse export. No real names appear here.
 */

import {
  HIRES_FIXED_COLUMNS,
  HIRES_TOTAL_LABEL,
  OPEN_REQS_COLUMNS,
  SHEET_ALL_OFFERS,
  SHEET_NOTES,
  SHEET_NUMBER_OF_HIRES,
  SHEET_OPEN_REQS,
  applicationIdOf,
  buildWeeklyReportPack,
  firstOpeningId,
  formatCompensation,
  officesOf,
  offerStatusLabel,
  openingsCountOf,
  reqCustomField,
  splitPersonName,
  weekColumnLabel,
} from '../weeklyReportPackService';
import type { ReportCell, WeeklyReportPack } from '../weeklyReportPackService';
import {
  CandidateDisposition,
  CandidateSource,
  LocationRegion,
  LocationType,
  RequisitionStatus,
  UserRole,
} from '../../types/entities';
import type { Candidate, Requisition, User } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';

// Tue 8 Sep 2026 — the "as of" date used throughout.
const AS_OF = new Date(2026, 8, 8, 9, 0, 0);

function d(y: number, m: number, day: number): Date {
  return new Date(y, m - 1, day, 12, 0, 0);
}

const FILTERS: MetricFilters = {
  // Deliberately a one-day range: All Offers and Open Reqs must ignore it.
  dateRange: { startDate: d(2026, 9, 8), endDate: d(2026, 9, 8) },
  useWeighted: false,
  normalizeByLoad: false,
};

function makeReq(overrides: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_title: 'Security Specialist',
    function: 'Operations & Logistics',
    job_family: null,
    level: null,
    location_type: LocationType.Onsite,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: d(2026, 5, 6),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'u-hm1',
    recruiter_id: 'u-rec1',
    business_unit: 'Shared Services',
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate {
  return {
    source: CandidateSource.Inbound,
    applied_at: null,
    first_contacted_at: null,
    current_stage: 'OFFER',
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

const USERS: User[] = [
  { user_id: 'u-rec1', name: 'Dana Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'u-rec2', name: 'Sam Sourcer', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'u-hm1', name: 'Alex Manager', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
];

function sheetOf(pack: WeeklyReportPack, name: string) {
  const sheet = pack.sheets.find((s) => s.name === name);
  if (!sheet) throw new Error(`sheet ${name} missing`);
  return sheet;
}

function cell(columns: string[], row: ReportCell[], header: string): ReportCell {
  const i = columns.indexOf(header);
  if (i < 0) throw new Error(`column ${header} missing`);
  return row[i];
}

// ============================================================
// Column contract
// ============================================================

describe('Greenhouse column contract', () => {
  const pack = buildWeeklyReportPack({
    requisitions: [makeReq({ req_id: 'R1', req_number: 'JR900015' })],
    candidates: [],
    users: USERS,
    filters: FILTERS,
    asOf: AS_OF,
  });

  it('writes the workbook in the order All Offers, Number of Hires, Open Reqs, Notes', () => {
    expect(pack.sheets.map((s) => s.name)).toEqual([
      SHEET_ALL_OFFERS,
      SHEET_NUMBER_OF_HIRES,
      SHEET_OPEN_REQS,
      SHEET_NOTES,
    ]);
  });

  it('uses the All Offers headers exactly as Greenhouse spells them, minus the name columns', () => {
    expect(sheetOf(pack, SHEET_ALL_OFFERS).columns).toEqual([
      'Application ID',
      'Job Name',
      'Requisition ID',
      'Opening ID',
      'Source',
      'Credited To',
      'Department',
      'Offices',
      'Recruiter',
      'Status (Offer)',
      'Compensation',
      'Exempt Status',
      'Start Date (Application)',
      'Offer Date',
      'Resolved',
      'Resume Anonymized (Candidate)',
      'Status',
      'Cost Center',
      'Additional Headcount or Replacement',
      'Business Unit',
      'Hiring Manager',
      'Hiring Managers',
    ]);
  });

  it('carries no candidate name column in any sheet', () => {
    for (const sheet of pack.sheets) {
      expect(sheet.columns).not.toContain('First Name');
      expect(sheet.columns).not.toContain('Last Name');
      expect(sheet.columns.filter((c) => /^(first|last|full|candidate) name$/i.test(c))).toEqual([]);
    }
  });

  it('uses the Open Reqs headers exactly as Greenhouse spells them', () => {
    expect(sheetOf(pack, SHEET_OPEN_REQS).columns).toEqual([
      'Status (Job)',
      'Job Board Status',
      'Primary Recruiter',
      'Requisition ID',
      'Job Name',
      'Hiring Managers',
      'Open Date (Job)',
      'Openings',
      'Exempt Status',
      'Active Candidates',
      'Days Open (Job)',
      'Additional Headcount or Replacement',
      'PlatoVue Status',
    ]);
  });

  it('leads the hires pivot with Job and Requisition ID, then one column per week', () => {
    const sheet = sheetOf(pack, SHEET_NUMBER_OF_HIRES);
    expect(sheet.columns.slice(0, 2)).toEqual(HIRES_FIXED_COLUMNS);
    expect(sheet.columns.slice(2)).toEqual(pack.meta.weekLabels);
    expect(sheet.columns.slice(2).every((c) => c.startsWith('Week of '))).toBe(true);
  });
});

// ============================================================
// All Offers
// ============================================================

describe('All Offers', () => {
  const REQ = makeReq({
    req_id: 'gh-job-1',
    req_number: 'JR900015',
    req_title: 'Security Specialist',
    function: 'Operations & Logistics',
    business_unit: 'Shared Services',
    raw_data: {
      opening_ids: [null, 'P101739', 'P101740'],
      offices: ['Lakeside, OR', 'USA - Remote'],
      custom_fields: {
        exempt_status: 'Non-Exempt',
        cost_center: 'Security',
        additional_headcount_or_replacement: 'Backfill',
      },
    },
  });

  const accepted = makeCandidate({
    candidate_id: 'gh-app-900000121004',
    req_id: 'gh-job-1',
    source: "Applied through your website's jobs page",
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    raw_status: 'Hired',
    credited_to_id: 'u-rec2',
    offer_base_salary: 120000,
    offer_currency: 'USD',
    offer_extended_at: d(2026, 8, 14),
    offer_accepted_at: d(2026, 8, 19),
    hired_at: d(2026, 9, 14),
  });

  const declined = makeCandidate({
    candidate_id: 'gh-app-90000122004',
    req_id: 'gh-job-1',
    disposition: CandidateDisposition.Rejected,
    raw_status: 'Rejected',
    offer_extended_at: d(2026, 6, 28),
    offer_declined_at: d(2026, 7, 16),
  });

  const pending = makeCandidate({
    candidate_id: 'gh-app-900000123004',
    req_id: 'gh-job-1',
    raw_status: 'Active',
    offer_extended_at: d(2026, 6, 26),
  });

  const noOffer = makeCandidate({
    candidate_id: 'gh-app-999',
    req_id: 'gh-job-1',
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    hired_at: d(2026, 8, 3),
  });

  function build(extra: Partial<Parameters<typeof buildWeeklyReportPack>[0]> = {}) {
    return buildWeeklyReportPack({
      requisitions: [REQ],
      candidates: [accepted, declined, pending, noOffer],
      users: USERS,
      filters: FILTERS,
      asOf: AS_OF,
      ...extra,
    });
  }

  it('lists one row per offer that was actually extended, newest first', () => {
    const sheet = sheetOf(build(), SHEET_ALL_OFFERS);
    expect(sheet.rows).toHaveLength(3);
    const ids = sheet.rows.map((r) => cell(sheet.columns, r, 'Application ID'));
    expect(ids).toEqual([900000121004, 90000122004, 900000123004]);
  });

  it('never invents a row for a hire whose offer the ATS did not record', () => {
    const sheet = sheetOf(build(), SHEET_ALL_OFFERS);
    const ids = sheet.rows.map((r) => String(cell(sheet.columns, r, 'Application ID')));
    expect(ids).not.toContain('999');
  });

  it('maps every Greenhouse column off the req, the application and the offer', () => {
    const sheet = sheetOf(build(), SHEET_ALL_OFFERS);
    const row = sheet.rows[0];
    const get = (h: string) => cell(sheet.columns, row, h);

    expect(row).toHaveLength(sheet.columns.length);
    expect(get('Application ID')).toBe(900000121004);
    expect(get('Job Name')).toBe('Security Specialist');
    expect(get('Requisition ID')).toBe('JR900015');
    expect(get('Opening ID')).toBe('P101739');
    expect(get('Source')).toBe("Applied through your website's jobs page");
    expect(get('Credited To')).toBe('Sam Sourcer');
    expect(get('Department')).toBe('Operations & Logistics');
    expect(get('Offices')).toBe('Lakeside, OR, USA - Remote');
    expect(get('Recruiter')).toBe('Dana Recruiter');
    expect(get('Status (Offer)')).toBe('Accepted');
    expect(get('Compensation')).toBe('$120,000.00');
    expect(get('Exempt Status')).toBe('Non-Exempt');
    expect(get('Start Date (Application)')).toEqual(d(2026, 9, 14));
    expect(get('Offer Date')).toEqual(d(2026, 8, 14));
    expect(get('Resolved')).toEqual(d(2026, 8, 19));
    expect(get('Resume Anonymized (Candidate)')).toBeNull();
    expect(get('Status')).toBe('Hired');
    expect(get('Cost Center')).toBe('Security');
    expect(get('Additional Headcount or Replacement')).toBe('Backfill');
    expect(get('Business Unit')).toBe('Shared Services');
    expect(get('Hiring Manager')).toBe('Alex Manager');
    expect(get('Hiring Managers')).toBe('Alex Manager');
  });

  it('says Declined, not Rejected, when the candidate declined the offer', () => {
    const sheet = sheetOf(build(), SHEET_ALL_OFFERS);
    const row = sheet.rows[1];
    expect(cell(sheet.columns, row, 'Status (Offer)')).toBe('Declined');
    expect(cell(sheet.columns, row, 'Resolved')).toEqual(d(2026, 7, 16));
  });

  it('leaves an unresolved offer as Sent with a blank Resolved date', () => {
    const sheet = sheetOf(build(), SHEET_ALL_OFFERS);
    const row = sheet.rows[2];
    expect(cell(sheet.columns, row, 'Status (Offer)')).toBe('Sent');
    expect(cell(sheet.columns, row, 'Resolved')).toBeNull();
  });

  it('identifies a candidate by Application ID only: no name cell anywhere in the sheet', () => {
    const sheet = sheetOf(build(), SHEET_ALL_OFFERS);
    expect(sheet.columns).not.toContain('First Name');
    expect(sheet.columns).not.toContain('Last Name');
    for (const row of sheet.rows) {
      expect(row).toHaveLength(sheet.columns.length);
      expect(cell(sheet.columns, row, 'Application ID')).toEqual(expect.any(Number));
    }
    expect(JSON.stringify(sheet)).not.toMatch(/First Name|Last Name/);
  });

  it('leaves compensation blank rather than writing a zero when none was recorded', () => {
    const sheet = sheetOf(build(), SHEET_ALL_OFFERS);
    expect(cell(sheet.columns, sheet.rows[1], 'Compensation')).toBeNull();
  });

  it('ignores the dashboard date range so the whole offer book is listed', () => {
    // FILTERS spans a single day; all three offers predate it.
    expect(sheetOf(build(), SHEET_ALL_OFFERS).rows).toHaveLength(3);
  });

  it('honours dimension filters', () => {
    const sheet = sheetOf(
      build({ filters: { ...FILTERS, businessUnits: ['BETA'] } }),
      SHEET_ALL_OFFERS
    );
    expect(sheet.rows).toHaveLength(0);
  });

  it('lists an offer the ATS resolved without stamping a send date, with a blank Offer Date', () => {
    // Some Greenhouse offers look like this. Dropping them would understate
    // the offer book against the Greenhouse file.
    const noSendDate = makeCandidate({
      candidate_id: 'gh-app-777',
      req_id: 'gh-job-1',
      disposition: CandidateDisposition.Hired,
      is_hire: true,
      offer_accepted_at: d(2026, 4, 2),
    });
    const sheet = sheetOf(
      build({ candidates: [accepted, declined, pending, noOffer, noSendDate] }),
      SHEET_ALL_OFFERS
    );
    expect(sheet.rows).toHaveLength(4);
    // Undated offers sort last rather than being given a date.
    const row = sheet.rows[3];
    expect(cell(sheet.columns, row, 'Application ID')).toBe(777);
    expect(cell(sheet.columns, row, 'Offer Date')).toBeNull();
    expect(cell(sheet.columns, row, 'Status (Offer)')).toBe('Accepted');
    expect(cell(sheet.columns, row, 'Resolved')).toEqual(d(2026, 4, 2));
  });

  it('applies the display mask to every employee name cell and nothing else', () => {
    const sheet = sheetOf(build({ maskName: () => 'Person_04213' }), SHEET_ALL_OFFERS);
    const row = sheet.rows[0];
    expect(cell(sheet.columns, row, 'Recruiter')).toBe('Person_04213');
    expect(cell(sheet.columns, row, 'Credited To')).toBe('Person_04213');
    expect(cell(sheet.columns, row, 'Hiring Manager')).toBe('Person_04213');
    expect(cell(sheet.columns, row, 'Hiring Managers')).toBe('Person_04213');
    // Ids, titles and dates are not people: the mask never reaches them.
    expect(cell(sheet.columns, row, 'Application ID')).toBe(900000121004);
    expect(cell(sheet.columns, row, 'Job Name')).toBe('Security Specialist');
    expect(cell(sheet.columns, row, 'Offer Date')).toEqual(d(2026, 8, 14));
  });
});

// ============================================================
// Number of Hires
// ============================================================

describe('Number of Hires', () => {
  const reqs = [
    makeReq({ req_id: 'R-A', req_number: 'JR900016', req_title: 'Load Test Engineer, Platform' }),
    makeReq({ req_id: 'R-B', req_number: 'JR900017', req_title: 'Load Testing Technician' }),
  ];

  const candidates = [
    makeCandidate({
      candidate_id: 'c1', req_id: 'R-B', disposition: CandidateDisposition.Hired, is_hire: true,
      hired_at: d(2026, 8, 26), // Wed of the week beginning Mon 24 Aug
    }),
    makeCandidate({
      candidate_id: 'c2', req_id: 'R-A', disposition: CandidateDisposition.Hired, is_hire: true,
      hired_at: d(2025, 12, 30), // last year: outside the pivot
    }),
    makeCandidate({
      // Terminal disposition, no hire date. Cannot be placed in a week.
      candidate_id: 'c3', req_id: 'R-A', disposition: CandidateDisposition.Hired, is_hire: true,
      hired_at: null,
    }),
  ];

  const pack = buildWeeklyReportPack({
    requisitions: reqs, candidates, users: USERS, filters: FILTERS, asOf: AS_OF,
  });
  const sheet = sheetOf(pack, SHEET_NUMBER_OF_HIRES);

  it('labels each week with its Monday, the way Greenhouse labels its export', () => {
    // In a Greenhouse export, the column "Week of Jun 22" (Mon 22 Jun 2026) holds the
    // hires of the week Mon 22 – Sun 28 Jun.
    expect(weekColumnLabel(new Date(2026, 5, 22))).toBe('Week of Jun 22');
    expect(pack.meta.weekLabels).toContain('Week of Jun 22');
    expect(pack.meta.weekLabels[pack.meta.weekLabels.length - 1]).toBe('Week of Sep 7');
  });

  it('runs from the week containing 1 January to the week containing "as of"', () => {
    expect(pack.meta.year).toBe(2026);
    expect(pack.meta.weekLabels[0]).toBe('Week of Dec 29');
  });

  it('gives every requisition a row, alphabetically, plus a Total footer', () => {
    expect(sheet.rows).toHaveLength(3);
    expect(sheet.rows.map((r) => r[0])).toEqual([
      'Load Test Engineer, Platform',
      'Load Testing Technician',
      HIRES_TOTAL_LABEL,
    ]);
    expect(sheet.rows[2][1]).toBeNull();
  });

  it('counts a hire in the week of its hire date and nowhere else', () => {
    const col = sheet.columns.indexOf('Week of Aug 24');
    expect(col).toBeGreaterThan(1);
    expect(sheet.rows[1][col]).toBe(1);
    expect(sheet.rows[0][col]).toBe(0);
    // One hire in the whole year: the Total row agrees.
    const total = sheet.rows[2].slice(2).reduce<number>((a, v) => a + (v as number), 0);
    expect(total).toBe(1);
  });

  it('drops hires dated in another year and hires with no hire date', () => {
    const total = sheet.rows[2].slice(2).reduce<number>((a, v) => a + (v as number), 0);
    expect(total).toBe(1);
  });
});

// ============================================================
// The admin data window
// ============================================================

describe('the admin data window', () => {
  // The window starts Wed 1 Apr 2026: the first whole week after it is the
  // week of Mon 6 Apr.
  const WINDOW_START = new Date(2026, 3, 1, 9, 0, 0);
  const reqs = [makeReq({ req_id: 'R-A', req_number: 'JR1', req_title: 'Load Test Engineer' })];
  const hires = [
    makeCandidate({ candidate_id: 'h-feb', req_id: 'R-A', disposition: CandidateDisposition.Hired, is_hire: true, hired_at: d(2026, 2, 11) }),
    makeCandidate({ candidate_id: 'h-may', req_id: 'R-A', disposition: CandidateDisposition.Hired, is_hire: true, hired_at: d(2026, 5, 13) }),
  ];
  const build = (extra: Partial<Parameters<typeof buildWeeklyReportPack>[0]>) => buildWeeklyReportPack({
    requisitions: reqs, candidates: hires, users: USERS, filters: FILTERS, asOf: AS_OF, ...extra,
  });
  const notesOf = (pack: WeeklyReportPack) => sheetOf(pack, SHEET_NOTES).rows.map((r) => String(r[1])).join('\n');

  it('blanks the weeks before the window, Total included, while the hire history is not in', () => {
    const sheet = sheetOf(build({ dataWindowStart: WINDOW_START, hireHistoryComplete: false }), SHEET_NUMBER_OF_HIRES);
    const march30 = sheet.columns.indexOf('Week of Mar 30');
    const april6 = sheet.columns.indexOf('Week of Apr 6');
    const feb9 = sheet.columns.indexOf('Week of Feb 9');
    const may11 = sheet.columns.indexOf('Week of May 11');
    for (const row of sheet.rows) {
      expect(row.slice(2, april6)).toEqual(new Array(april6 - 2).fill(null));
      expect(row[march30]).toBeNull();
    }
    // The February hire is not reported as a zero, nor counted.
    expect(sheet.rows[0][feb9]).toBeNull();
    // From the first whole week on, weeks are measured: 0 is a real zero.
    expect(sheet.rows[0][april6]).toBe(0);
    expect(sheet.rows[0][may11]).toBe(1);
    expect(sheet.rows[1][may11]).toBe(1);
  });

  it('says on the Notes sheet why those weeks are blank', () => {
    const text = notesOf(build({ dataWindowStart: WINDOW_START, hireHistoryComplete: false }));
    expect(text).toContain('Weeks before Week of Apr 6 are blank, not zero');
    expect(text).toContain('1 Apr 2026');
  });

  it('counts every week once the hire history is in', () => {
    const pack = build({ dataWindowStart: WINDOW_START, hireHistoryComplete: true });
    const sheet = sheetOf(pack, SHEET_NUMBER_OF_HIRES);
    expect(sheet.rows[0][sheet.columns.indexOf('Week of Feb 9')]).toBe(1);
    expect(sheet.rows.every((row) => row.slice(2).every((v) => v !== null))).toBe(true);
    expect(notesOf(pack)).not.toContain('are blank, not zero');
  });

  it('blanks nothing when the window starts before the year', () => {
    const sheet = sheetOf(build({ dataWindowStart: new Date(2025, 5, 1), hireHistoryComplete: false }), SHEET_NUMBER_OF_HIRES);
    expect(sheet.rows.every((row) => row.slice(2).every((v) => v !== null))).toBe(true);
  });

  it('says every offer that became a hire is listed, and names the older offers that are not', () => {
    const text = notesOf(build({ dataWindowStart: WINDOW_START, hireHistoryComplete: true }));
    // The hire history holds rows with a hire date: an offer accepted and
    // never hired (reneged, rescinded) is not in it.
    expect(text).toContain('Every offer that became a hire is listed.');
    expect(text).toContain('Other offers made before 1 Apr 2026 on roles closed since (declined, closed, still out, or accepted but never hired) are outside the admin data window');
    expect(text).not.toContain('every offer on record is listed');
    expect(text).not.toContain('Every accepted offer on record');
  });

  it('judges the first column by 1 January, not its December Monday', () => {
    // A window starting Tue 30 Dec 2025: the first column counts 1–4 Jan
    // 2026, all after it, so nothing is blank.
    const sheet = sheetOf(build({ dataWindowStart: new Date(2025, 11, 30), hireHistoryComplete: false }), SHEET_NUMBER_OF_HIRES);
    expect(sheet.rows.every((row) => row.slice(2).every((v) => v !== null))).toBe(true);
  });

  it('does not claim accepted offers are complete before the hire history is in', () => {
    const text = notesOf(build({ dataWindowStart: WINDOW_START, hireHistoryComplete: false }));
    expect(text).not.toContain('Every offer that became a hire is listed.');
    expect(text).toContain('Offers made before 1 Apr 2026 on roles closed since, accepted ones included, are outside the admin data window');
  });

  it('keeps the whole-book claim when there is no data window', () => {
    const text = notesOf(build({ dataWindowStart: null }));
    expect(text).toContain('every offer on record is listed');
    expect(text).not.toContain('admin data window');
  });
});

// ============================================================
// Open Reqs
// ============================================================

describe('Open Reqs', () => {
  const open = makeReq({
    req_id: 'R-OPEN',
    req_number: 'JR900014',
    req_title: 'Field Service Electrician',
    opened_at: d(2025, 9, 4),
    status: RequisitionStatus.Open,
    raw_data: {
      opening_ids: ['P1', 'P2'],
      custom_fields: { exempt_status: 'Non-Exempt', additional_headcount_or_replacement: 'Post for Competitive Fill' },
    },
  });
  const closed = makeReq({
    req_id: 'R-CLOSED', req_number: 'JR900018', req_title: 'Closed Role', status: RequisitionStatus.Closed,
  });
  const undated = makeReq({ req_id: 'R-NODATE', req_number: 'JR900019', req_title: 'Zzz No Open Date', opened_at: null });

  const candidates = [
    makeCandidate({ candidate_id: 'a1', req_id: 'R-OPEN', disposition: CandidateDisposition.Active }),
    makeCandidate({ candidate_id: 'a2', req_id: 'R-OPEN', disposition: CandidateDisposition.Active }),
    makeCandidate({ candidate_id: 'a3', req_id: 'R-OPEN', disposition: CandidateDisposition.Rejected }),
  ];

  const pack = buildWeeklyReportPack({
    requisitions: [open, closed, undated], candidates, users: USERS, filters: FILTERS, asOf: AS_OF,
  });
  const sheet = sheetOf(pack, SHEET_OPEN_REQS);

  it('lists only open requisitions', () => {
    expect(sheet.rows).toHaveLength(2);
    expect(sheet.rows.map((r) => cell(sheet.columns, r, 'Requisition ID'))).toEqual(['JR900014', 'JR900019']);
  });

  it('maps the row the way the Greenhouse export does', () => {
    const row = sheet.rows[0];
    const get = (h: string) => cell(sheet.columns, row, h);
    expect(get('Status (Job)')).toBe('Open');
    expect(get('Primary Recruiter')).toBe('Dana Recruiter');
    expect(get('Job Name')).toBe('Field Service Electrician');
    expect(get('Hiring Managers')).toBe('Alex Manager');
    expect(get('Open Date (Job)')).toEqual(d(2025, 9, 4));
    expect(get('Openings')).toBe(2);
    expect(get('Exempt Status')).toBe('Non-Exempt');
    expect(get('Active Candidates')).toBe(2);
    expect(get('Days Open (Job)')).toBe(369);
    expect(get('Additional Headcount or Replacement')).toBe('Post for Competitive Fill');
  });

  it('leaves Job Board Status blank because PlatoVue does not sync it', () => {
    expect(cell(sheet.columns, sheet.rows[0], 'Job Board Status')).toBeNull();
  });

  it('leaves days open blank when the req has no open date, rather than ageing it from today', () => {
    const row = sheet.rows[1];
    expect(cell(sheet.columns, row, 'Open Date (Job)')).toBeNull();
    expect(cell(sheet.columns, row, 'Days Open (Job)')).toBeNull();
    expect(cell(sheet.columns, row, 'Openings')).toBeNull();
  });

  it('prefers the synced openings_count over the opening-id fallback', () => {
    const synced = buildWeeklyReportPack({
      requisitions: [{ ...open, openings_count: 5 }],
      candidates: [], users: USERS, filters: FILTERS, asOf: AS_OF,
    });
    expect(cell(OPEN_REQS_COLUMNS, sheetOf(synced, SHEET_OPEN_REQS).rows[0], 'Openings')).toBe(5);
  });

  it('counts zero active candidates as 0, because zero is a measured count', () => {
    expect(cell(sheet.columns, sheet.rows[1], 'Active Candidates')).toBe(0);
  });
});

// ============================================================
// Notes
// ============================================================

describe('Notes', () => {
  const pack = buildWeeklyReportPack({
    requisitions: [makeReq({ req_id: 'R1', req_number: 'JR1' })],
    candidates: [], users: USERS, filters: FILTERS, asOf: AS_OF,
  });
  const text = sheetOf(pack, SHEET_NOTES).rows.map((r) => String(r[1])).join('\n');

  it('explains that Declined is what Greenhouse calls Rejected', () => {
    expect(text).toContain('Declined = candidate declined; Greenhouse labels this Rejected.');
  });

  it('says superseded offer versions are not listed', () => {
    expect(text).toContain('Superseded offer versions are not listed.');
  });

  it('says a blank cell is not a zero', () => {
    expect(text).toContain('A blank is never a zero.');
  });

  it('says Job Board Status is not synced', () => {
    expect(text).toMatch(/Job Board Status is blank/);
  });

  it('names the week-label convention', () => {
    expect(text).toContain('labelled with its Monday');
  });

  it('notes privacy mode only when privacy mode was on', () => {
    expect(text).not.toContain('Privacy mode was on');
    const masked = buildWeeklyReportPack({
      requisitions: [makeReq({ req_id: 'R1' })],
      candidates: [], users: USERS, filters: FILTERS, asOf: AS_OF,
      maskName: (v) => v,
    });
    const maskedText = sheetOf(masked, SHEET_NOTES).rows.map((r) => String(r[1])).join('\n');
    expect(maskedText).toContain('Privacy mode was on');
  });
});

// ============================================================
// Reference shapes: export-sized totals, from synthetic data
// ============================================================

describe('reproduces export-sized totals', () => {
  // Weeks of 22 Jun … 7 Sep 2026 as the Greenhouse pivot labels them, with
  // synthetic hire counts.
  const WEEKLY_HIRES: Array<[string, number]> = [
    ['Week of Jun 22', 5],
    ['Week of Jun 29', 6],
    ['Week of Jul 6', 4],
    ['Week of Jul 13', 8],
    ['Week of Jul 20', 10],
    ['Week of Jul 27', 5],
    ['Week of Aug 3', 6],
    ['Week of Aug 10', 4],
    ['Week of Aug 17', 12],
    ['Week of Aug 24', 9],
    ['Week of Aug 31', 11],
    ['Week of Sep 7', 5],
  ];
  // Sunday that opens each of those weeks.
  const WEEK_STARTS = [
    d(2026, 6, 21), d(2026, 6, 28), d(2026, 7, 5), d(2026, 7, 12),
    d(2026, 7, 19), d(2026, 7, 26), d(2026, 8, 2), d(2026, 8, 9),
    d(2026, 8, 16), d(2026, 8, 23), d(2026, 8, 30), d(2026, 9, 6),
  ];
  const ACCEPTED = 500;
  const DECLINED = 120;
  const OPEN_JR_REQS = 40;

  const requisitions: Requisition[] = [];
  const candidates: Candidate[] = [];

  // Open reqs carrying a JR number, plus a handful of open jobs the ATS
  // never gave one (templates and scratch jobs).
  for (let i = 0; i < OPEN_JR_REQS; i += 1) {
    requisitions.push(makeReq({
      req_id: `R-open-${i}`,
      req_number: `JR${101000 + i}`,
      req_title: `Open Role ${String(i).padStart(3, '0')}`,
      status: RequisitionStatus.Open,
    }));
  }
  for (let i = 0; i < 12; i += 1) {
    requisitions.push(makeReq({
      req_id: `R-open-nonum-${i}`, req_number: null, req_title: `Template ${i}`, status: RequisitionStatus.Open,
    }));
  }
  requisitions.push(makeReq({ req_id: 'R-closed', req_number: 'JR999999', req_title: 'Closed', status: RequisitionStatus.Closed }));

  // Weekly hires, on the closed req so they never inflate the open-req sheet.
  let hireSeq = 0;
  WEEK_STARTS.forEach((start, w) => {
    for (let i = 0; i < WEEKLY_HIRES[w][1]; i += 1) {
      hireSeq += 1;
      candidates.push(makeCandidate({
        candidate_id: `gh-app-${900000 + hireSeq}`,
        req_id: 'R-closed',
        disposition: CandidateDisposition.Hired,
        is_hire: true,
        // Monday of the Sunday-start week — the very day Greenhouse names the
        // column after, so both grids agree and nothing is dated after `asOf`.
        hired_at: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1, 12),
        offer_extended_at: new Date(start.getFullYear(), start.getMonth(), start.getDate() - 20, 12),
        offer_accepted_at: new Date(start.getFullYear(), start.getMonth(), start.getDate() - 10, 12),
      }));
    }
  });

  // Offers, to the accepted/declined split set above. The
  // hires above are already accepted offers, so top up from there.
  //
  // Some offers are resolved without the ATS ever stamping a send date; a
  // few are shaped that way here so the sheet is proved to list them
  // instead of dropping them.
  const ACCEPTED_NO_SEND_DATE = 30;
  const DECLINED_NO_SEND_DATE = 30;
  const acceptedSoFar = candidates.length;
  for (let i = acceptedSoFar; i < ACCEPTED; i += 1) {
    const noSendDate = i < acceptedSoFar + ACCEPTED_NO_SEND_DATE;
    candidates.push(makeCandidate({
      candidate_id: `gh-app-${100000 + i}`,
      req_id: 'R-closed',
      disposition: CandidateDisposition.Hired,
      is_hire: true,
      hired_at: d(2024, 6, 1),
      offer_extended_at: noSendDate ? null : d(2024, 5, 1),
      offer_accepted_at: d(2024, 5, 8),
    }));
  }
  for (let i = 0; i < DECLINED; i += 1) {
    candidates.push(makeCandidate({
      candidate_id: `gh-app-${500000 + i}`,
      req_id: 'R-closed',
      disposition: CandidateDisposition.Rejected,
      offer_extended_at: i < DECLINED_NO_SEND_DATE ? null : d(2024, 5, 1),
      offer_declined_at: d(2024, 5, 20),
    }));
  }
  // An application the ATS never recorded an offer on: not an offer row.
  candidates.push(makeCandidate({
    candidate_id: 'gh-app-nooffer',
    req_id: 'R-closed',
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    hired_at: d(2024, 6, 1),
  }));

  const pack = buildWeeklyReportPack({
    requisitions, candidates, users: USERS, filters: FILTERS, asOf: AS_OF,
  });

  it('reports every accepted and declined offer, and no superseded versions', () => {
    const sheet = sheetOf(pack, SHEET_ALL_OFFERS);
    const statuses = sheet.rows.map((r) => cell(sheet.columns, r, 'Status (Offer)'));
    expect(statuses.filter((s) => s === 'Accepted')).toHaveLength(ACCEPTED);
    expect(statuses.filter((s) => s === 'Declined')).toHaveLength(DECLINED);
    expect(sheet.rows).toHaveLength(ACCEPTED + DECLINED);
    expect(new Set(statuses)).toEqual(new Set(['Accepted', 'Declined']));
  });

  it('reproduces the weekly hire counts in the pivot', () => {
    const sheet = sheetOf(pack, SHEET_NUMBER_OF_HIRES);
    const total = sheet.rows[sheet.rows.length - 1];
    expect(total[0]).toBe(HIRES_TOTAL_LABEL);
    for (const [label, expected] of WEEKLY_HIRES) {
      const col = sheet.columns.indexOf(label);
      expect(col).toBeGreaterThan(1);
      expect(total[col]).toBe(expected);
    }
    const sum = total.slice(2).reduce<number>((a, v) => a + (v as number), 0);
    expect(sum).toBe(WEEKLY_HIRES.reduce((a, [, n]) => a + n, 0)); // 85
  });

  it('reports the open requisitions carrying a JR number', () => {
    const sheet = sheetOf(pack, SHEET_OPEN_REQS);
    const ids = sheet.rows.map((r) => cell(sheet.columns, r, 'Requisition ID'));
    expect(ids.filter((v) => typeof v === 'string' && v.startsWith('JR'))).toHaveLength(OPEN_JR_REQS);
    expect(sheet.rows).toHaveLength(OPEN_JR_REQS + 12);
  });
});

// ============================================================
// Cell helpers
// ============================================================

describe('cell helpers', () => {
  it('recovers the ATS application id from the PlatoVue key', () => {
    expect(applicationIdOf('gh-app-900000121004')).toBe(900000121004);
    expect(applicationIdOf('csv-abc-123')).toBe('csv-abc-123');
  });

  it('splits a name on its first space and blanks an empty one', () => {
    expect(splitPersonName('Ada Lovelace')).toEqual(['Ada', 'Lovelace']);
    expect(splitPersonName('Ada Byron King Lovelace')).toEqual(['Ada', 'Byron King Lovelace']);
    expect(splitPersonName('Cher')).toEqual(['Cher', null]);
    expect(splitPersonName('   ')).toEqual([null, null]);
    expect(splitPersonName(null)).toEqual([null, null]);
  });

  it('formats money the way Greenhouse exports do', () => {
    expect(formatCompensation(120000, 'USD')).toBe('$120,000.00');
    expect(formatCompensation(25, null)).toBe('$25.00');
    expect(formatCompensation(null, 'USD')).toBeNull();
    expect(formatCompensation(undefined, 'USD')).toBeNull();
  });

  it('names the offer outcomes in PlatoVue vocabulary', () => {
    expect(offerStatusLabel('accepted')).toBe('Accepted');
    expect(offerStatusLabel('declined')).toBe('Declined');
    expect(offerStatusLabel('pending')).toBe('Sent');
    expect(offerStatusLabel('closed')).toBe('Closed');
  });

  it('reads job custom fields, including select-shaped values', () => {
    const req = { raw_data: { custom_fields: { cost_center: ' Security ', business_unit: { name: 'ALPHA' }, blank: '' } } };
    expect(reqCustomField(req, 'cost_center')).toBe('Security');
    expect(reqCustomField(req, 'business_unit')).toBe('ALPHA');
    expect(reqCustomField(req, 'blank')).toBeNull();
    expect(reqCustomField(req, 'absent')).toBeNull();
    expect(reqCustomField(undefined, 'cost_center')).toBeNull();
  });

  it('takes the first opening id the ATS actually recorded', () => {
    expect(firstOpeningId({ raw_data: { opening_ids: [null, 'P1', 'P2'] } })).toBe('P1');
    expect(firstOpeningId({ raw_data: { opening_ids: [null, null] } })).toBeNull();
    expect(firstOpeningId({ raw_data: null })).toBeNull();
  });

  it('counts openings from the synced column, then the opening list, then blank', () => {
    expect(openingsCountOf({ openings_count: 3, raw_data: { opening_ids: ['a'] } })).toBe(3);
    expect(openingsCountOf({ openings_count: null, raw_data: { opening_ids: ['a', 'b'] } })).toBe(2);
    expect(openingsCountOf({ raw_data: { opening_ids: [] } })).toBeNull();
    expect(openingsCountOf({ raw_data: null })).toBeNull();
  });

  it('joins office names, falling back to the flattened city', () => {
    expect(officesOf({ raw_data: { offices: ['Lakeside, OR', null] }, location_city: 'X' })).toBe('Lakeside, OR');
    expect(officesOf({ raw_data: { offices: [] }, location_city: 'San Francisco, CA' })).toBe('San Francisco, CA');
    expect(officesOf({ raw_data: null, location_city: null })).toBeNull();
  });
});
