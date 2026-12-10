import * as XLSX from 'xlsx';
import { parseOrgWorkbook } from '../orgWorkbookParser';

function workbookBuffer(matrix: unknown[][], extraSheet = false): ArrayBuffer {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(matrix), 'Org Chart');
  if (extraSheet) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(matrix), 'Other Sheet');
  return XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
}

describe('bounded organization workbook parsing', () => {
  it('reads spreadsheet labels and preserves zero-valued identifiers', () => {
    const result = parseOrgWorkbook(workbookBuffer([['Unique Identifier', 'Name', 'Reports To'], [0, 'Example Leader', ''], [1, 'Example Report', 0]]));
    expect(result.rows[0]['Unique Identifier']).toBe('0');
    expect(result.rows[1]['Reports To']).toBe('0');
  });
  it('reads a CSV export without an Excel-only requirement', () => {
    const text = 'Unique Identifier,Name,Reports To\nroot,Example Leader,\nchild,Example Report,root';
    const buffer = Uint8Array.from(text, character => character.charCodeAt(0)).buffer;
    expect(parseOrgWorkbook(buffer).rows).toHaveLength(2);
  });
  it('rejects multiple sheets instead of silently picking the wrong tree', () => {
    expect(() => parseOrgWorkbook(workbookBuffer([['Name'], ['Example']], true))).toThrow(/one worksheet/);
  });
  it('rejects duplicate or empty headings and empty data', () => {
    expect(() => parseOrgWorkbook(workbookBuffer([['Name', 'Name'], ['A', 'B']]))).toThrow(/distinct/);
    expect(() => parseOrgWorkbook(workbookBuffer([['Name', ''], ['A', 'B']]))).toThrow(/nonempty/);
    expect(() => parseOrgWorkbook(workbookBuffer([['Name']]))).toThrow(/no organization entries/);
  });
  it('rejects oversized rows rather than silently truncating a hierarchy', () => {
    const matrix = [['ID', 'Name'], ...Array.from({ length: 25001 }, (unused, index) => [index, `Person ${index}`])];
    expect(() => parseOrgWorkbook(workbookBuffer(matrix))).toThrow(/25,000/);
  });
  it('rejects unnecessary sheet width before expanding the rows', () => {
    expect(() => parseOrgWorkbook(workbookBuffer([Array.from({ length: 33 }, (unused, index) => `Field ${index}`), ['Example']]))).toThrow(/32 columns/);
  });
  it('rejects empty and oversized file buffers', () => {
    expect(() => parseOrgWorkbook(new ArrayBuffer(0))).toThrow(/nonempty/);
    expect(() => parseOrgWorkbook(new ArrayBuffer(5 * 1024 * 1024 + 1))).toThrow(/5 MB/);
  });
});
