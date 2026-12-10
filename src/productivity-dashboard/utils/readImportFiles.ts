import { extractAllSheets, isExcelFile, readFileAsTextOrExcel } from './excelParser';
import type { MultiSheetResult } from './excelParser';

const entityTypes = ['requisitions', 'candidates', 'events', 'users'] as const;
type EntityType = typeof entityTypes[number];
type ImportFiles = Partial<Record<EntityType, File | null>>;
type ImportContents = Partial<Record<EntityType, string>>;

export async function readImportFiles(files: ImportFiles, signal?: AbortSignal): Promise<ImportContents> {
  const extracted = new Map<File, MultiSheetResult>();
  const inferred: ImportContents = {};
  for (const entityType of entityTypes) {
    if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
    const file = files[entityType];
    if (!file || !isExcelFile(file) || extracted.has(file)) continue;
    const sheets = await extractAllSheets(file, signal);
    extracted.set(file, sheets);
    for (const sheetType of entityTypes) {
      if (!inferred[sheetType] && sheets[sheetType]) inferred[sheetType] = sheets[sheetType];
    }
  }

  const result: ImportContents = {};
  for (const entityType of entityTypes) {
    if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
    const file = files[entityType];
    result[entityType] = file
      ? extracted.get(file)?.[entityType] || await readFileAsTextOrExcel(file, signal)
      : inferred[entityType];
  }
  return result;
}
