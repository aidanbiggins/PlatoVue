// Regression test for the Excel date-serial bug.
//
// Greenhouse Mega Report (and most ATS XLSX exports) store dates as Excel
// serial numbers — e.g. 2026-05-08 is the integer 46031. If XLSX.read isn't
// given { cellDates: true }, those cells stay as raw numbers, and
// sheet_to_csv writes "46031" instead of an ISO date. Every downstream date
// metric (TTF, latency, time-in-stage, etc.) then nulls out and the
// dashboards look empty.
//
// These tests build a minimal XLSX in memory with date columns, run it
// through the parser, and assert the output CSV contains ISO date strings.

import * as XLSX from 'xlsx';
import { excelToCsv, extractAllSheets } from '../excelParser';

function makeXlsxFile(
  sheets: Array<{ name: string; rows: Array<Record<string, unknown>> }>,
  fileName = 'test.xlsx',
): File {
  const wb = XLSX.utils.book_new();
  for (const { name, rows } of sheets) {
    const ws = XLSX.utils.json_to_sheet(rows, { cellDates: true, UTC: true });
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  const arrayBuffer = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new File([arrayBuffer], fileName, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

describe('excelParser — date serial handling', () => {
  it('keeps the calendar date of numeric Excel serial cells independent of timezone', async () => {
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet([['opened_at'], [46037]]);
    worksheet.A2.z = 'm/d/yy';
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Requisitions');
    const file = new File([XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })], 'dates.xlsx');
    expect(await excelToCsv(file)).toBe('opened_at\n2026-01-15');
  });

  it('rejects duplicate entity worksheets rather than silently dropping later records', async () => {
    const file = makeXlsxFile([
      { name: 'Candidates 2025', rows: [{ candidate_id: 'first' }] },
      { name: 'Candidates 2026', rows: [{ candidate_id: 'second' }] },
    ]);
    await expect(extractAllSheets(file)).rejects.toThrow('More than one worksheet contains candidates');
  });

  it('emits ISO yyyy-mm-dd dates in the CSV when the source XLSX cells are real Date objects', async () => {
    const file = makeXlsxFile([
      {
        name: 'Candidates',
        rows: [
          {
            'First Name': 'Patrick',
            'Last Name': 'Kelly',
            'Application Date': new Date(Date.UTC(2026, 0, 15)),
            'Offer Date': new Date(Date.UTC(2026, 1, 28)),
            Stage: 'Final Panel Interview',
          },
        ],
      },
    ]);

    const csv = await excelToCsv(file);

    // Critical: dates emitted as ISO, not as the raw Excel serials 46037 / 46081.
    expect(csv).toMatch(/2026-01-15/);
    expect(csv).toMatch(/2026-02-28/);
    expect(csv).not.toMatch(/46037/);
    expect(csv).not.toMatch(/46081/);
  });

  it('preserves dates through the multi-sheet extractor too (the path Mega Report uses)', async () => {
    const file = makeXlsxFile([
      {
        name: 'Data',
        rows: [
          {
            'Candidate ID': 900000112004,
            'Application Date': new Date(Date.UTC(2026, 0, 1)),
            'Rejection Date': new Date(Date.UTC(2026, 2, 14)),
            Stage: 'Phone Screen',
          },
        ],
      },
      {
        name: 'Details',
        rows: [{ Filter: 'Date range', Value: '2026' }],
      },
    ]);

    const result = await extractAllSheets(file);

    const allCsv = [
      result.candidates ?? '',
      result.requisitions ?? '',
      ...result.unclassified.map((s) => s.csv),
    ].join('\n');

    expect(allCsv).toMatch(/2026-01-01/);
    expect(allCsv).toMatch(/2026-03-14/);
    // The raw Excel serials for those dates are 46023 / 46095; neither
    // should appear if cellDates+dateNF wired correctly.
    expect(allCsv).not.toMatch(/\b46023\b/);
    expect(allCsv).not.toMatch(/\b46095\b/);
  });

  it('non-date cells round-trip unchanged', async () => {
    const file = makeXlsxFile([
      {
        name: 'Candidates',
        rows: [
          {
            'Candidate ID': 900000112004,
            'Application ID': 900000113004,
            Recruiter: 'Recruiter Alpha',
            Stage: 'Final Panel Interview',
          },
        ],
      },
    ]);

    const csv = await excelToCsv(file);

    expect(csv).toMatch(/900000112004/);
    expect(csv).toMatch(/900000113004/);
    expect(csv).toMatch(/Recruiter Alpha/);
    expect(csv).toMatch(/Final Panel Interview/);
  });
});
