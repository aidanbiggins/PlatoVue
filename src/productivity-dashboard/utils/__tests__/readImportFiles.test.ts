import { readImportFiles } from '../readImportFiles';
import { extractAllSheets, readFileAsTextOrExcel } from '../excelParser';

jest.mock('../excelParser', () => ({
  isExcelFile: (file: File) => /\.xlsx?$/.test(file.name),
  extractAllSheets: jest.fn(),
  readFileAsTextOrExcel: jest.fn(),
}));

const extract = extractAllSheets as jest.Mock;
const read = readFileAsTextOrExcel as jest.Mock;

beforeEach(() => {
  extract.mockResolvedValue({ requisitions: 'workbook jobs', candidates: 'workbook candidates', events: 'workbook events', unclassified: [] });
  read.mockImplementation((file: File) => Promise.resolve(file.name));
});

it('honors an explicitly selected CSV instead of a sheet from another workbook', async () => {
  const result = await readImportFiles({
    requisitions: new File([], 'all.xlsx'),
    candidates: new File([], 'chosen-candidates.csv'),
  });
  expect(result).toMatchObject({ requisitions: 'workbook jobs', candidates: 'chosen-candidates.csv', events: 'workbook events' });
  expect(read).toHaveBeenCalledTimes(1);
});

it('uses the assigned workbook for its slot instead of the first workbook', async () => {
  extract.mockResolvedValueOnce({ requisitions: 'first jobs', candidates: 'first candidates', unclassified: [] });
  extract.mockResolvedValueOnce({ candidates: 'selected candidates', unclassified: [] });
  const result = await readImportFiles({
    requisitions: new File([], 'first.xlsx'),
    candidates: new File([], 'selected.xlsx'),
  });
  expect(result.candidates).toBe('selected candidates');
  expect(read).not.toHaveBeenCalled();
});

it('reads an unclassified explicitly assigned workbook without inventing its type', async () => {
  extract.mockResolvedValue({ unclassified: [] });
  const result = await readImportFiles({ candidates: new File([], 'custom.xlsx') });
  expect(result.candidates).toBe('custom.xlsx');
});

it('extracts a shared workbook only once', async () => {
  const file = new File([], 'all.xlsx');
  await readImportFiles({ requisitions: file, candidates: file });
  expect(extract).toHaveBeenCalledTimes(1);
});

it('does not continue with partial content when a workbook cannot be read', async () => {
  extract.mockRejectedValue(new Error('Invalid workbook'));
  await expect(readImportFiles({ requisitions: new File([], 'broken.xlsx') })).rejects.toThrow('Invalid workbook');
});
