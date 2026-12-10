// Tests for the Greenhouse Mega Report parser.
//
// Greenhouse exports its "Mega Report - Candidate Report" as a denormalized
// row-per-application sheet. This file pins the pivot behavior: detection,
// requisition dedup, candidate creation, stage normalization, disposition
// cascade, and synthetic event emission.

import {
  isGreenhouseMegaReportFormat,
  parseGreenhouseMegaReport,
} from '../greenhouseMegaReportParser';
import { CanonicalStage, CandidateDisposition, RequisitionStatus } from '../../types/entities';

// ---------- fixture builders -------------------------------------------------

const BASE_HEADERS = [
  'First Name',
  'Last Name',
  'Recruiter',
  'Source',
  'Sourcing Strategy',
  'Sourcers',
  'Application Date',
  'Offer Date',
  'Rejection Date',
  'Rejection Reason',
  'Last Stage Change',
  'Stage',
  'Prospect Stage',
  'Candidate ID',
  'Application ID',
  'Applied For',
  'Start Date (Application)',
  'Close Date (Job)',
  'Open Date (Job)',
  'Created (Offer)',
  'Resolved',
  'Sent',
  'Start Date (Offer)',
  'Background Cleared Date',
  'Primary Recruiter',
  'Opening ID',
  'Job ID',
  'Job Name',
];

function baseRow(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    'First Name': 'Pat',
    'Last Name': 'Kelly',
    Recruiter: 'Recruiter Alpha',
    Source: 'LinkedIn',
    'Sourcing Strategy': '',
    Sourcers: '',
    'Application Date': '2026-01-15',
    'Offer Date': '',
    'Rejection Date': '',
    'Rejection Reason': '',
    'Last Stage Change': '2026-01-20',
    Stage: 'Phone Screen',
    'Prospect Stage': '',
    'Candidate ID': '100001',
    'Application ID': '200001',
    'Applied For': 'Packing Operator',
    'Start Date (Application)': '',
    'Close Date (Job)': '',
    'Open Date (Job)': '2026-01-01',
    'Created (Offer)': '',
    Resolved: '',
    Sent: '',
    'Start Date (Offer)': '',
    'Background Cleared Date': '',
    'Primary Recruiter': 'Recruiter Alpha',
    'Opening ID': 'OPN-1',
    'Job ID': 'JOB-1',
    'Job Name': 'Packing Operator',
    ...overrides,
  };
}

function buildCsv(rows: Array<Record<string, string>>, headers: string[] = BASE_HEADERS): string {
  const head = headers.join(',');
  const body = rows
    .map((r) =>
      headers
        .map((h) => {
          const v = (r[h] ?? '').replace(/"/g, '""');
          return /[,"\n]/.test(v) ? `"${v}"` : v;
        })
        .join(','),
    )
    .join('\n');
  return `${head}\n${body}`;
}

// ---------- detection --------------------------------------------------------

describe('isGreenhouseMegaReportFormat', () => {
  it('detects the real Greenhouse Mega Report column signature', () => {
    expect(isGreenhouseMegaReportFormat(BASE_HEADERS)).toBe(true);
  });

  it('does NOT match an iCIMS report', () => {
    const icimsHeaders = [
      'Job : Requisition ID',
      'Person : System ID',
      'Last Resume Submissions: LinkedIn',
      'Last Interview: Phone Screen Staffing',
      'Bin',
      'Status',
    ];
    expect(isGreenhouseMegaReportFormat(icimsHeaders)).toBe(false);
  });

  it('does NOT match a generic universal CSV', () => {
    expect(isGreenhouseMegaReportFormat(['req_id', 'candidate_id', 'name', 'stage'])).toBe(false);
  });

  it('requires both Candidate ID and Application ID', () => {
    const partial = BASE_HEADERS.filter((h) => h !== 'Application ID');
    expect(isGreenhouseMegaReportFormat(partial)).toBe(false);
  });
});

// ---------- parsing happy path ----------------------------------------------

describe('parseGreenhouseMegaReport — basic shape', () => {
  it('emits one candidate + one req for a single-row file', () => {
    const csv = buildCsv([baseRow()]);
    const result = parseGreenhouseMegaReport(csv);

    expect(result.stats).toMatchObject({
      totalRows: 1,
      uniqueRequisitions: 1,
      uniqueCandidates: 1,
    });
    expect(result.requisitions[0].req_id).toBe('JOB-1');
    expect(result.requisitions[0].req_title).toBe('Packing Operator');
    expect(result.candidates[0].candidate_id).toBe('200001');
    expect(result.candidates[0].req_id).toBe('JOB-1');
  });

  it('dedups requisitions across multiple applications to the same job', () => {
    const csv = buildCsv([
      baseRow({ 'Application ID': '200001', 'Candidate ID': '100001' }),
      baseRow({ 'Application ID': '200002', 'Candidate ID': '100002' }),
      baseRow({ 'Application ID': '200003', 'Candidate ID': '100003' }),
    ]);
    const result = parseGreenhouseMegaReport(csv);
    expect(result.stats.uniqueRequisitions).toBe(1);
    expect(result.stats.uniqueCandidates).toBe(3);
  });

  it('persists ISO dates from the cleaned CSV (assumes excelParser already normalized)', () => {
    const csv = buildCsv([baseRow({ 'Application Date': '2026-03-15', 'Open Date (Job)': '2026-01-01' })]);
    const result = parseGreenhouseMegaReport(csv);
    const cand = result.candidates[0];
    expect(cand.applied_at?.toISOString().slice(0, 10)).toBe('2026-03-15');
    expect(result.requisitions[0].opened_at?.toISOString().slice(0, 10)).toBe('2026-01-01');
  });

  it('drops First Name / Last Name: no name field on the row, and the name reaches nothing in the result', () => {
    // No row shape the browser loads has a name field. Greenhouse names reach
    // the protected store only through the scheduled sync, per person; a
    // spreadsheet export never carries them past the parser.
    const csv = buildCsv([baseRow({ 'First Name': 'Wren', 'Last Name': 'Ashgrove' })]);
    const result = parseGreenhouseMegaReport(csv);
    const cand = result.candidates[0];
    expect(cand).not.toHaveProperty('name');
    expect(Object.keys(cand).filter((k) => /name|email|phone/i.test(k))).toEqual([]);
    // Not in candidates, events, requisitions, users, warnings or diagnostics.
    expect(JSON.stringify(result)).not.toMatch(/Wren|Ashgrove/);
  });
});

// ---------- stage mapping ----------------------------------------------------

describe('parseGreenhouseMegaReport — stage mapping', () => {
  const cases: Array<[string, CanonicalStage]> = [
    ['Application Review', CanonicalStage.APPLIED],
    ['New Application', CanonicalStage.APPLIED],
    ['Phone Screen', CanonicalStage.SCREEN],
    ['Recruiter Phone Screen', CanonicalStage.SCREEN],
    ['Hiring Manager Screen', CanonicalStage.HM_SCREEN],
    ['Hiring Manager Review', CanonicalStage.HM_SCREEN],
    ['HM Phone', CanonicalStage.HM_SCREEN],
    ['Onsite Interview', CanonicalStage.ONSITE],
    ['Team Interview', CanonicalStage.ONSITE],
    ['Final Panel Interview', CanonicalStage.FINAL],
    ['Debrief', CanonicalStage.FINAL],
    ['Offer', CanonicalStage.OFFER],
    ['Hired', CanonicalStage.HIRED],
    ['Withdrew', CanonicalStage.WITHDREW],
    ['Rejected', CanonicalStage.REJECTED],
    ['Prospect', CanonicalStage.LEAD],
  ];

  for (const [raw, expected] of cases) {
    it(`maps "${raw}" → ${expected}`, () => {
      const csv = buildCsv([baseRow({ Stage: raw })]);
      const result = parseGreenhouseMegaReport(csv);
      expect(result.candidates[0].current_stage).toBe(expected);
    });
  }
});

// ---------- disposition cascade ---------------------------------------------

describe('parseGreenhouseMegaReport — disposition cascade', () => {
  it('Rejection Date wins regardless of Stage', () => {
    const csv = buildCsv([
      baseRow({ Stage: 'Final Panel Interview', 'Rejection Date': '2026-02-10' }),
    ]);
    const result = parseGreenhouseMegaReport(csv);
    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Rejected);
    expect(result.diagnostics.dispositionSources.rejection_date).toBe(1);
  });

  it('Stage = Hired with no offer decision date: dated by the start date, kept as the first day', () => {
    const csv = buildCsv([
      baseRow({ Stage: 'Hired', 'Start Date (Application)': '2026-03-01', 'Offer Date': '2026-02-15' }),
    ]);
    const result = parseGreenhouseMegaReport(csv);
    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Hired);
    expect(result.candidates[0].hired_at?.toISOString().slice(0, 10)).toBe('2026-03-01');
    expect(result.candidates[0].planned_start_at?.toISOString().slice(0, 10)).toBe('2026-03-01');
  });

  it('a hire is the accepted offer\'s decision date and the start date is the first day (owner 2026-10-25)', () => {
    const csv = buildCsv([
      baseRow({ Stage: 'Hired', 'Start Date (Application)': '2026-03-16', 'Offer Date': '2026-02-15', Resolved: '2026-02-20' }),
    ]);
    const c = parseGreenhouseMegaReport(csv).candidates[0];
    expect(c.hired_at?.toISOString().slice(0, 10)).toBe('2026-02-20');
    expect(c.planned_start_at?.toISOString().slice(0, 10)).toBe('2026-03-16');
  });

  it('Start Date present + non-rejected → HIRED even if Stage still says Onsite', () => {
    // Greenhouse leaves Stage unchanged sometimes after hire; Start Date is the tell.
    const csv = buildCsv([baseRow({ Stage: 'Onsite Interview', 'Start Date (Application)': '2026-04-01' })]);
    const result = parseGreenhouseMegaReport(csv);
    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Hired);
    expect(result.candidates[0].hired_at?.toISOString().slice(0, 10)).toBe('2026-04-01');
  });

  it('Stage = Withdrew → Withdrawn disposition', () => {
    const csv = buildCsv([baseRow({ Stage: 'Withdrew' })]);
    const result = parseGreenhouseMegaReport(csv);
    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Withdrawn);
  });

  it('No terminal signal → Active', () => {
    const csv = buildCsv([baseRow({ Stage: 'Phone Screen' })]);
    const result = parseGreenhouseMegaReport(csv);
    expect(result.candidates[0].disposition).toBe(CandidateDisposition.Active);
  });
});

// ---------- requisition timestamps & status ---------------------------------

describe('parseGreenhouseMegaReport — requisition', () => {
  it('marks the req Closed when Close Date (Job) is present', () => {
    const csv = buildCsv([baseRow({ 'Close Date (Job)': '2026-04-30' })]);
    const result = parseGreenhouseMegaReport(csv);
    expect(result.requisitions[0].status).toBe(RequisitionStatus.Closed);
    expect(result.requisitions[0].closed_at?.toISOString().slice(0, 10)).toBe('2026-04-30');
  });

  it('marks the req Open when no Close Date', () => {
    const csv = buildCsv([baseRow({ 'Close Date (Job)': '' })]);
    const result = parseGreenhouseMegaReport(csv);
    expect(result.requisitions[0].status).toBe(RequisitionStatus.Open);
    expect(result.requisitions[0].closed_at).toBeNull();
  });

  it('synthesizes a recruiter user from Primary Recruiter name', () => {
    const csv = buildCsv([baseRow({ 'Primary Recruiter': 'Recruiter Alpha' })]);
    const result = parseGreenhouseMegaReport(csv);
    expect(result.users.some((u) => u.name === 'Recruiter Alpha')).toBe(true);
    expect(result.requisitions[0].recruiter_id).toBe('r-recruiter-alpha');
  });
});

// ---------- events -----------------------------------------------------------

describe('parseGreenhouseMegaReport — events', () => {
  it('emits APPLIED + stage-change + REJECTED events in chronological order', () => {
    const csv = buildCsv([
      baseRow({
        Stage: 'Phone Screen',
        'Application Date': '2026-01-15',
        'Last Stage Change': '2026-01-22',
        'Rejection Date': '2026-02-05',
      }),
    ]);
    const result = parseGreenhouseMegaReport(csv);
    const events = result.events;
    expect(events.length).toBeGreaterThanOrEqual(3);
    // Events must be in chronological order.
    for (let i = 1; i < events.length; i++) {
      expect(events[i].event_at.getTime()).toBeGreaterThanOrEqual(events[i - 1].event_at.getTime());
    }
    // First event is APPLIED, last is REJECTED.
    expect(events[0].to_stage).toBe(CanonicalStage.APPLIED);
    expect(events[events.length - 1].to_stage).toBe(CanonicalStage.REJECTED);
  });
});

// ---------- malformed input --------------------------------------------------

describe('parseGreenhouseMegaReport — robustness', () => {
  it('warns and continues when a row is missing Job ID', () => {
    const csv = buildCsv([
      baseRow({ 'Job ID': '', 'Job Name': '', 'Applied For': '' }),
      baseRow(),
    ]);
    const result = parseGreenhouseMegaReport(csv);
    expect(result.stats.uniqueCandidates).toBe(1);
    expect(result.warnings.some((w) => /missing Job ID/.test(w))).toBe(true);
  });

  it('caps rows when maxRows is set', () => {
    const rows = Array.from({ length: 20 }, (_, i) =>
      baseRow({ 'Application ID': `2000${i}`, 'Candidate ID': `1000${i}` }),
    );
    const result = parseGreenhouseMegaReport(buildCsv(rows), { maxRows: 5 });
    expect(result.stats.totalRows).toBe(5);
    expect(result.stats.uniqueCandidates).toBe(5);
  });
});

// ---------- terminal timestamps: decline vs withdrawal vs rejection ----------

describe('terminal timestamps', () => {
  it('company rejection persists rejected_at from the Rejection Date column', () => {
    const result = parseGreenhouseMegaReport(
      buildCsv([
        baseRow({
          Stage: 'Onsite',
          'Rejection Date': '2026-02-10',
          'Rejection Reason': 'Lacking skill(s)/qualification(s)',
        }),
      ]),
    );
    const c = result.candidates[0];

    expect(c.disposition).toBe(CandidateDisposition.Rejected);
    expect(c.rejected_at?.toISOString().slice(0, 10)).toBe('2026-02-10');
    expect(c.withdrawn_at ?? null).toBeNull();
    expect(c.offer_declined_at ?? null).toBeNull();
    expect(result.events.some((e) => e.event_type === 'REJECTION_SENT')).toBe(true);
  });

  it('pre-offer candidate exit stays Withdrawn with withdrawn_at, no decline', () => {
    const result = parseGreenhouseMegaReport(
      buildCsv([
        baseRow({
          Stage: 'Phone Screen',
          'Offer Date': '',
          'Rejection Date': '2026-02-05',
          'Rejection Reason': 'Candidate withdrew',
        }),
      ]),
    );
    const c = result.candidates[0];

    expect(c.disposition).toBe(CandidateDisposition.Withdrawn);
    expect(c.withdrawn_at?.toISOString().slice(0, 10)).toBe('2026-02-05');
    expect(c.rejected_at ?? null).toBeNull();
    expect(c.offer_declined_at ?? null).toBeNull();
    expect(result.events.some((e) => e.event_type === 'REJECTION_SENT')).toBe(false);
    expect(result.events.some((e) => e.event_type === 'OFFER_DECLINED')).toBe(false);
  });

  it('declined offer stays Withdrawn but also sets offer_declined_at and an OFFER_DECLINED event', () => {
    const result = parseGreenhouseMegaReport(
      buildCsv([
        baseRow({
          Stage: 'Offer',
          'Offer Date': '2026-03-01',
          'Rejection Date': '2026-03-10',
          'Rejection Reason': 'Candidate declined our offer',
        }),
      ]),
    );
    const c = result.candidates[0];

    expect(c.disposition).toBe(CandidateDisposition.Withdrawn);
    expect(c.offer_extended_at?.toISOString().slice(0, 10)).toBe('2026-03-01');
    expect(c.offer_declined_at?.toISOString().slice(0, 10)).toBe('2026-03-10');
    expect(c.withdrawn_at?.toISOString().slice(0, 10)).toBe('2026-03-10');
    expect(c.rejected_at ?? null).toBeNull();

    const declines = result.events.filter((e) => e.event_type === 'OFFER_DECLINED');
    expect(declines).toHaveLength(1);
    expect(declines[0].to_stage).toBe(CanonicalStage.WITHDREW);
    expect(declines[0].event_at.toISOString().slice(0, 10)).toBe('2026-03-10');
    expect(result.events.some((e) => e.event_type === 'REJECTION_SENT')).toBe(false);
  });

  it('"they rejected us" with an offer is a decline, not a company rejection', () => {
    const result = parseGreenhouseMegaReport(
      buildCsv([
        baseRow({
          Stage: 'Offer',
          'Offer Date': '2026-03-01',
          'Rejection Date': '2026-03-08',
          'Rejection Reason': 'Offer stage - they rejected us',
        }),
      ]),
    );
    const c = result.candidates[0];

    expect(c.disposition).toBe(CandidateDisposition.Withdrawn);
    expect(c.offer_declined_at?.toISOString().slice(0, 10)).toBe('2026-03-08');
  });

  it('withdrawal stage with no Rejection Date emits MISSING_TERMINAL_TIMESTAMP', () => {
    const result = parseGreenhouseMegaReport(
      buildCsv([baseRow({ Stage: 'Withdrew', 'Rejection Date': '', 'Rejection Reason': '' })]),
    );
    const c = result.candidates[0];

    expect(c.disposition).toBe(CandidateDisposition.Withdrawn);
    expect(c.withdrawn_at ?? null).toBeNull();
    expect(result.diagnostics.missingTerminalTimestamps['withdrawn_at']).toBe(1);
    expect(
      result.warnings.some((w) => w.startsWith('MISSING_TERMINAL_TIMESTAMP') && w.includes('withdrawn_at')),
    ).toBe(true);
  });

  it('a fully dated rejection emits no MISSING_TERMINAL_TIMESTAMP warning', () => {
    const result = parseGreenhouseMegaReport(
      buildCsv([baseRow({ Stage: 'Onsite', 'Rejection Date': '2026-02-10', 'Rejection Reason': 'Not a fit' })]),
    );

    expect(result.diagnostics.missingTerminalTimestamps).toEqual({});
    expect(result.warnings.some((w) => w.startsWith('MISSING_TERMINAL_TIMESTAMP'))).toBe(false);
  });
});
