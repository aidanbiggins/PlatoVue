import * as XLSX from 'xlsx';
import { ORG_STRUCTURE_LIMIT } from './orgStructureParser';

export interface OrgWorkbookRows {
  headers: string[];
  rows: Record<string, string>[];
}

export function parseOrgWorkbook(buffer: ArrayBuffer): OrgWorkbookRows {
  if (!buffer.byteLength || buffer.byteLength > 5 * 1024 * 1024) throw new Error('Choose a nonempty file up to 5 MB.');
  const workbook = XLSX.read(buffer, { type: 'array', sheetRows: ORG_STRUCTURE_LIMIT + 2, cellFormula: false, cellHTML: false, cellText: true, dense: true });
  if (workbook.SheetNames.length !== 1) throw new Error('Choose an export with one worksheet, or save the organization sheet as CSV.');
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const range = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref'] || 'A1');
  if (range.e.c >= 32) throw new Error('Keep the export to 32 columns or fewer. Only reporting-structure fields are needed.');
  if (range.e.r > ORG_STRUCTURE_LIMIT) throw new Error(`Choose an export with no more than ${ORG_STRUCTURE_LIMIT.toLocaleString()} entries.`);
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: false, blankrows: false });
  const headers = (matrix[0] || []).map(value => String(value).trim());
  if (!headers.length || headers.some(column => !column || column.length > 300) || new Set(headers).size !== headers.length) throw new Error('The first row must contain distinct, nonempty column names of up to 300 characters.');
  if (matrix.length < 2) throw new Error('The file has column headings but no organization entries.');
  const rows = matrix.slice(1).map(values => Object.fromEntries(headers.map((column, index) => [column, String(values[index] ?? '')])));
  return { headers, rows };
}
