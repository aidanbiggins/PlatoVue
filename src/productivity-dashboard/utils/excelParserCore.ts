import * as XLSX from 'xlsx';

// Normalize a parsed worksheet in place so sheet_to_csv emits sane text:
//   - Date cells → ISO 'yyyy-mm-dd' strings (xlsx's `dateNF` option is
//     unreliable; it caches the cell's default m/d/yy display value and
//     ignores the override. Mutating cell.w + cell.t bypasses that.)
//   - Large numbers → plain decimal strings (sheet_to_csv otherwise emits
//     scientific notation for anything over ~10^10, which mangles
//     Greenhouse Candidate IDs / Application IDs.)
function normalizeWorksheetForCsv(ws: XLSX.WorkSheet): void {
  for (const addr of Object.keys(ws)) {
    if (addr[0] === '!') continue;
    const cell = (ws as { [key: string]: XLSX.CellObject })[addr];
    if (!cell) continue;
    if (cell.t === 'd' && cell.v instanceof Date) {
      const d = cell.v;
      const iso =
        d.getUTCFullYear() +
        '-' +
        String(d.getUTCMonth() + 1).padStart(2, '0') +
        '-' +
        String(d.getUTCDate()).padStart(2, '0');
      cell.t = 's';
      cell.v = iso;
      cell.w = iso;
    } else if (cell.t === 'n' && typeof cell.v === 'number' && Math.abs(cell.v) >= 1e10) {
      const asInt = Number.isInteger(cell.v) ? String(cell.v) : cell.v.toFixed(0);
      cell.t = 's';
      cell.v = asInt;
      cell.w = asInt;
    }
  }
}

/**
 * Check if a file is an Excel file based on extension
 */
export function isExcelFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.xls') || name.endsWith('.xlsx');
}

/**
 * Result of extracting all sheets from an Excel file
 */
export interface MultiSheetResult {
  requisitions?: string;
  candidates?: string;
  events?: string;
  users?: string;
  unclassified: { name: string; csv: string }[];
}

/**
 * Classify a sheet name to a data type
 */
function classifySheetName(name: string): keyof Omit<MultiSheetResult, 'unclassified'> | null {
  const lower = name.toLowerCase();

  // Requisitions patterns
  if (lower.includes('req') || lower.includes('job') || lower.includes('position') ||
      lower.includes('opening') || lower.includes('vacancy')) {
    return 'requisitions';
  }

  // Candidates patterns
  if (lower.includes('cand') || lower.includes('applicant') || lower.includes('person') ||
      lower.includes('talent') || lower.includes('submittal')) {
    return 'candidates';
  }

  // Events/Activity patterns
  if (lower.includes('event') || lower.includes('activity') || lower.includes('history') ||
      lower.includes('action') || lower.includes('log')) {
    return 'events';
  }

  // Users patterns
  if (lower.includes('user') || lower.includes('recruiter') || lower.includes('team') ||
      lower.includes('employee') || lower.includes('staff')) {
    return 'users';
  }

  return null;
}

/**
 * Extract all sheets from an Excel file and classify them by data type
 */
export async function extractAllSheets(file: File): Promise<MultiSheetResult> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        const data = e.target?.result;
        if (!data) {
          reject(new Error('Failed to read file'));
          return;
        }

        // cellDates: true converts Excel date serials (e.g. 46031) into JS
        // Date objects on read. normalizeWorksheetForCsv then rewrites them
        // to ISO strings + un-mangles large numeric IDs from scientific
        // notation. Without these steps, Greenhouse Mega Report dates land
        // in CSV as m/d/yy (or worse, raw integers) and Candidate/Application
        // IDs land as "1.36263E+11", breaking everything downstream.
        const workbook = XLSX.read(data, { type: 'array', cellDates: true });
        const result: MultiSheetResult = { unclassified: [] };

        console.log(`[ExcelParser] Found ${workbook.SheetNames.length} sheets: ${workbook.SheetNames.join(', ')}`);

        for (const sheetName of workbook.SheetNames) {
          const worksheet = workbook.Sheets[sheetName];
          if (!worksheet) continue;

          normalizeWorksheetForCsv(worksheet);
          const csv = XLSX.utils.sheet_to_csv(worksheet, {
            blankrows: false,
            strip: true,
          });

          // Skip empty sheets
          if (!csv.trim() || csv.split('\n').length < 2) {
            console.log(`[ExcelParser] Skipping empty sheet: ${sheetName}`);
            continue;
          }

          const dataType = classifySheetName(sheetName);

          if (dataType && !result[dataType]) {
            console.log(`[ExcelParser] Classified sheet "${sheetName}" as ${dataType}`);
            result[dataType] = csv;
          } else if (dataType && result[dataType]) {
            throw new Error(`More than one worksheet contains ${dataType}. Combine those worksheets or import them separately so no records are skipped.`);
          } else {
            console.log(`[ExcelParser] Could not classify sheet "${sheetName}", adding to unclassified`);
            result.unclassified.push({ name: sheetName, csv });
          }
        }

        // If we only found unclassified sheets, use the first one as requisitions (fallback)
        if (!result.requisitions && !result.candidates && result.unclassified.length > 0) {
          console.log(`[ExcelParser] No classified sheets found, using first unclassified as requisitions`);
          const first = result.unclassified.shift()!;
          result.requisitions = first.csv;
        }

        resolve(result);
      } catch (err) {
        reject(new Error(`Failed to parse Excel file: ${err instanceof Error ? err.message : 'Unknown error'}`));
      }
    };

    reader.onerror = () => {
      reject(new Error(`Failed to read file: ${file.name}`));
    };

    reader.readAsArrayBuffer(file);
  });
}

/**
 * Convert an Excel file to CSV string
 * Uses the first sheet by default, or finds the most relevant sheet
 */
export async function excelToCsv(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        const data = e.target?.result;
        if (!data) {
          reject(new Error('Failed to read file'));
          return;
        }

        // cellDates + normalizeWorksheetForCsv: see note on the matching
        // read in extractAllSheets.
        const workbook = XLSX.read(data, { type: 'array', cellDates: true });

        // Get the best sheet to use
        const sheetName = selectBestSheet(workbook);
        const worksheet = workbook.Sheets[sheetName];

        if (!worksheet) {
          reject(new Error('No valid worksheet found in Excel file'));
          return;
        }

        normalizeWorksheetForCsv(worksheet);
        // Convert to CSV
        const csv = XLSX.utils.sheet_to_csv(worksheet, {
          blankrows: false,
          strip: true,
        });

        resolve(csv);
      } catch (err) {
        reject(new Error(`Failed to parse Excel file: ${err instanceof Error ? err.message : 'Unknown error'}`));
      }
    };

    reader.onerror = () => {
      reject(new Error(`Failed to read file: ${file.name}`));
    };

    // Read as ArrayBuffer for xlsx library
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Select the best sheet from a workbook
 * Prioritizes sheets with relevant names, falls back to first sheet
 */
function selectBestSheet(workbook: XLSX.WorkBook): string {
  const sheetNames = workbook.SheetNames;

  if (sheetNames.length === 0) {
    throw new Error('Excel file has no sheets');
  }

  if (sheetNames.length === 1) {
    return sheetNames[0];
  }

  // Look for sheets with relevant names
  const relevantPatterns = [
    /data/i,
    /report/i,
    /export/i,
    /candidates/i,
    /requisitions/i,
    /jobs/i,
    /applications/i,
    /sheet1/i
  ];

  for (const pattern of relevantPatterns) {
    const match = sheetNames.find(name => pattern.test(name));
    if (match) {
      return match;
    }
  }

  // Default to first sheet
  return sheetNames[0];
}
