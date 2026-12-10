import { clearDiagnostics, loadDiagnostics, saveDiagnostics } from '../importDiagnosticsService';
import type { ImportDiagnostics } from '../importDiagnosticsService';
import { analyzeImportData } from '../importDiagnosticsService';

const importedAt = new Date('2026-09-01T00:00:00Z');
const diagnostics = (): ImportDiagnostics => ({
  importedAt, requisitions: null, candidates: null, events: null, users: null,
  overallHealth: { totalRecords: 0, totalMappedColumns: 0, totalUnmappedColumns: 0, criticalMissing: [] },
});

beforeEach(() => localStorage.clear());

it('isolates diagnostics by organization and restores the timestamp', () => {
  saveDiagnostics(diagnostics(), 'org-one');
  expect(loadDiagnostics('org-one')).toEqual(diagnostics());
  expect(loadDiagnostics('org-two')).toBeNull();
});

it('does not reuse diagnostics from another import', () => {
  saveDiagnostics(diagnostics(), 'org-one');
  expect(loadDiagnostics('org-one', new Date('2026-09-02'))).toBeNull();
  expect(loadDiagnostics('org-one', importedAt)).not.toBeNull();
});

it('never displays old unscoped data', () => {
  localStorage.setItem('platovue_import_diagnostics', JSON.stringify(diagnostics()));
  expect(loadDiagnostics('org-one')).toBeNull();
  saveDiagnostics(diagnostics(), 'org-one');
  expect(localStorage.getItem('platovue_import_diagnostics')).toBeNull();
});

it('clears only the selected organization', () => {
  saveDiagnostics(diagnostics(), 'org-one');
  saveDiagnostics(diagnostics(), 'org-two');
  clearDiagnostics('org-one');
  expect(loadDiagnostics('org-one')).toBeNull();
  expect(loadDiagnostics('org-two')).not.toBeNull();
});

it('does not persist or load diagnostics without an organization', () => {
  saveDiagnostics(diagnostics(), '');
  expect(localStorage.length).toBe(0);
  expect(loadDiagnostics('')).toBeNull();
});

it('roundtrips real field coverage and mapping diagnostics', () => {
  const value = { ...diagnostics(), requisitions: analyzeImportData([{ req_id: 'req-one', req_title: 'Engineer' }], 'requisitions', 'jobs.csv') };
  saveDiagnostics(value, 'org-one');
  expect(loadDiagnostics('org-one')).toEqual(value);
});

it.each([
  { fieldCoverage: { req_id: null } },
  { fieldCoverage: { req_id: { filled: 1, total: 1, coverage: '100' } } },
  { mappedColumns: [{ unexpected: 'object' }] },
  { sourceFile: { unexpected: 'object' } },
  { synthesizedIds: -1 },
  { columnMappings: [{ originalName: 'req_id', normalizedName: 'req_id', mappedTo: 'req_id', sampleValues: [{}], nonEmptyCount: 1, totalCount: 1, coverage: 100 }] },
])('rejects nested diagnostics that would crash rendering %p', invalid => {
  const value = { ...diagnostics(), requisitions: { ...analyzeImportData([{ req_id: 'req-one' }], 'requisitions'), ...invalid } };
  localStorage.setItem('platovue_import_diagnostics:org-one', JSON.stringify(value));
  expect(loadDiagnostics('org-one')).toBeNull();
});

it.each([
  null,
  { ...diagnostics(), importedAt: 'invalid' },
  { ...diagnostics(), candidates: { rowCount: 1 } },
  { ...diagnostics(), overallHealth: null },
  { ...diagnostics(), overallHealth: {} },
  { ...diagnostics(), importedAt: null },
])('ignores malformed stored diagnostics %p', value => {
  localStorage.setItem('platovue_import_diagnostics:org-one', JSON.stringify(value));
  expect(loadDiagnostics('org-one')).toBeNull();
});
