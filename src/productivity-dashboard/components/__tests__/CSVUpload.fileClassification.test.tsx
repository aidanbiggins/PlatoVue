// CSVUpload — file classification + state accumulation regression tests
// Verifies that the onChange handler classifies files into correct slots
// and accumulates across sequential picks.

import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

import { CSVUpload, extractCandidatesForPII } from '../CSVUpload';
import { trackEvent } from '../../services/analyticsService';

jest.mock('../../services/analyticsService', () => ({ trackEvent: jest.fn() }));

const mockUpdateConfig = jest.fn();

// --- Mocks (must precede component import) ---

jest.mock('../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    clearPersistedData: jest.fn(),
    canImportData: true,
    updateConfig: (...args: unknown[]) => mockUpdateConfig(...args),
    state: {
      dataStore: {
        config: {
          featureFlags: {},
          columnMapping: { customAliases: {} },
        },
        requisitions: [],
        candidates: [],
        events: [],
        users: [],
      },
    },
  }),
}));

jest.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    currentOrg: { id: 'org-1', name: 'Test Org' },
    refreshMemberships: jest.fn(),
    supabaseUser: { id: 'user-1' },
    userRole: 'admin',
    session: { access_token: 'token' },
  }),
}));

// Mock services to prevent side effects
jest.mock('../../utils/excelParser', () => ({
  readFileAsTextOrExcel: jest.fn(),
  FILE_ACCEPT: '.csv,.xls,.xlsx',
  isExcelFile: jest.fn(() => false),
  extractAllSheets: jest.fn(),
  SUPPORTED_EXTENSIONS: '.csv, .xls, .xlsx',
}));

jest.mock('../../services/csvParser', () => ({
  detectUnmappedHeaders: jest.fn(() => ({ unmapped: [], preview: null })),
  isICIMSFormat: jest.fn(() => false),
}));

jest.mock('../../services/icimsParser', () => ({
  isICIMSFormat: jest.fn(() => false),
}));

jest.mock('../../services/piiService', () => ({
  detectPII: jest.fn(),
}));

jest.mock('../../services/organizationService', () => ({
  createOrganization: jest.fn(),
}));

jest.mock('../../utils/sampleDataGenerator', () => ({
  generateSampleData: jest.fn(),
}));

jest.mock('../../services/ultimateDemoGenerator', () => ({
  generateUltimateDemo: jest.fn(),
}));

// Stub child components that are complex to mock
jest.mock('../ImportGuide', () => ({
  ImportGuide: () => null,
}));

jest.mock('../common/ClearDataConfirmationModal', () => ({
  ClearDataConfirmationModal: () => null,
}));

jest.mock('../common/ImportProgressModal', () => ({
  ImportProgressModal: () => null,
}));

// Mirrors the real drawer's bindings: the primary "Store names" button fires
// onImportAsIs, "Leave names out" fires onAnonymize (prop names kept for callers).
jest.mock('../common/PIIWarningDrawer', () => ({
  PIIWarningDrawer: ({ isOpen, onAnonymize, onImportAsIs }: any) => isOpen ? (
    <div>
      <button onClick={onImportAsIs}>Store names</button>
      <button onClick={onAnonymize}>Leave names out</button>
    </div>
  ) : null,
}));

jest.mock('../common/UltimateDemoModal', () => ({
  UltimateDemoModal: () => null,
}));

jest.mock('../v2/ColumnMappingDrawer', () => ({
  ColumnMappingDrawer: ({ isOpen, onConfirm }: any) => isOpen ? (
    <div>
      <button onClick={() => onConfirm({ req_title: 'Position' }, false)}>Use mapping once</button>
      <button onClick={() => onConfirm({ req_title: 'Position' }, true)}>Save mapping</button>
    </div>
  ) : null,
}));

jest.mock('../v2/ImportSummaryCard', () => ({
  ImportSummaryCard: () => null,
}));

jest.mock('../OrgSwitcher', () => ({
  OrgSwitcher: () => null,
  CreateOrgModal: () => null,
}));

// --- Helpers ---

/** Create a minimal File object with the given name */
function makeFile(name: string): File {
  return new File(['content'], name, { type: 'text/plain' });
}

/** Create a synthetic FileList-like object from an array of Files */
function makeFileList(files: File[]): FileList {
  const list = {
    length: files.length,
    item: (i: number) => files[i] ?? null,
    [Symbol.iterator]: function* () {
      for (const f of files) yield f;
    },
  } as unknown as FileList;
  // Index access
  files.forEach((f, i) => {
    Object.defineProperty(list, i, { value: f, enumerable: true });
  });
  return list;
}

/** Fire a change event on the file input with the given FileList */
function pickFiles(input: HTMLInputElement, files: File[]) {
  const fileList = makeFileList(files);
  Object.defineProperty(input, 'files', { value: fileList, writable: true });
  fireEvent.change(input);
}

// --- Tests ---

describe('CSVUpload file classification', () => {
  const defaultProps = {
    onUpload: jest.fn().mockResolvedValue({ success: true, errors: [] }),
    isLoading: false,
  };

  // We need a fresh render for each test since state resets
  function renderAndGetInput() {
    const result = render(<CSVUpload {...defaultProps} />);
    const input = result.container.querySelector('input[type="file"]');
    if (!input) throw new Error('File input not found');
    return { input: input as HTMLInputElement, ...result };
  }

  it('classifies a single Submittal file into candidates slot (not requisitions)', () => {
    const { input } = renderAndGetInput();

    pickFiles(input, [makeFile('Submittal_export_1_5_2026_9_00_AM.xls')]);

    // Should show in Candidates slot (getByText throws if not found)
    expect(screen.getByText('Submittal_export_1_5_2026_9_00_AM.xls')).toBeTruthy();
    // One export on its own is a whole import: nothing more is required.
    expect(screen.getByText('1 file ready to import.')).toBeTruthy();
  });

  it('classifies two files at once into correct slots', () => {
    const { input } = renderAndGetInput();

    pickFiles(input, [
      makeFile('Job_export_1_5_2026_8_55_AM.xls'),
      makeFile('Submittal_export_1_5_2026_9_00_AM.xls'),
    ]);

    expect(screen.getByText('Job_export_1_5_2026_8_55_AM.xls')).toBeTruthy();
    expect(screen.getByText('Submittal_export_1_5_2026_9_00_AM.xls')).toBeTruthy();
    // Both files selected
    expect(screen.getByText('2 files ready to import.')).toBeTruthy();
  });

  it('accumulates files across sequential picks', () => {
    const { input } = renderAndGetInput();

    // First pick: Job file
    pickFiles(input, [makeFile('Job_export.xls')]);
    expect(screen.getByText('Job_export.xls')).toBeTruthy();
    expect(screen.getByText('1 file ready to import.')).toBeTruthy();

    // Second pick: Submittal file
    pickFiles(input, [makeFile('Submittal_export.xls')]);

    // Both should be present
    expect(screen.getByText('Job_export.xls')).toBeTruthy();
    expect(screen.getByText('Submittal_export.xls')).toBeTruthy();
    expect(screen.getByText('2 files ready to import.')).toBeTruthy();
  });

  it('falls back unclassified file to requisitions when slot is empty', () => {
    const { input } = renderAndGetInput();

    pickFiles(input, [makeFile('data_2026.csv')]);

    // Unclassified should land in requisitions
    expect(screen.getByText('data_2026.csv')).toBeTruthy();
    expect(screen.queryByText(/file is required/)).toBeNull();
  });

  it('does not overwrite requisitions with unclassified file', () => {
    const { input } = renderAndGetInput();

    // First: classified Job file in requisitions
    pickFiles(input, [makeFile('Job_export.xls')]);
    expect(screen.getByText('Job_export.xls')).toBeTruthy();

    // Second: unclassified file — should NOT replace Job in requisitions
    pickFiles(input, [makeFile('data_2026.csv')]);

    expect(screen.getByText('Job_export.xls')).toBeTruthy();
    // Still just 1 file since unclassified was ignored
    expect(screen.getByText('1 file ready to import.')).toBeTruthy();
  });
});

describe('CSVUpload file list', () => {
  const props = {
    onUpload: jest.fn().mockResolvedValue({ success: true, errors: [] }),
    isLoading: false,
  };

  it('lists each picked file with where it goes, and removes one on request', () => {
    const { container } = render(<CSVUpload {...props} />);
    pickFiles(container.querySelector('input[type="file"]') as HTMLInputElement, [
      makeFile('Job_export.xls'),
      makeFile('Submittal_export.xls'),
    ]);
    const list = screen.getByRole('list', { name: 'Selected files' });
    expect(list.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByText('Requisitions or universal')).toBeTruthy();
    expect(screen.getByText('Candidates')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Submittal_export.xls' }));
    expect(screen.queryByText('Submittal_export.xls')).toBeNull();
    expect(screen.getByText('1 file ready to import.')).toBeTruthy();
  });

  it('says a jobs or application export is required, and makes it an error only after Import is pressed', () => {
    render(<CSVUpload {...props} />);
    const line = screen.getByText(/A jobs file, or one export with a row per application, is required/);
    expect(line.getAttribute('role')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Import data', exact: true }));
    expect(screen.getByRole('alert').textContent).toMatch(/is required/);
    expect(props.onUpload).not.toHaveBeenCalled();
  });

  it('takes files dropped on the drop zone', () => {
    render(<CSVUpload {...props} />);
    const zone = screen.getByRole('button', { name: 'Choose files' }).closest('div[class*="border-dashed"]') as HTMLElement;
    fireEvent.drop(zone, { dataTransfer: { files: [makeFile('Job_export.xls')] } });
    expect(screen.getByText('Job_export.xls')).toBeTruthy();
  });

  it('keeps its own workspace switcher and sample data only on the first-run screen', () => {
    const { rerender } = render(<CSVUpload {...props} />);
    expect(screen.getByRole('button', { name: 'Clear database' })).toBeTruthy();
    rerender(<CSVUpload {...props} variant="settings" />);
    // In Settings, clearing data lives in Organization → Danger zone.
    expect(screen.queryByRole('button', { name: 'Clear database' })).toBeNull();
    // The fixture's workspace has no rows: the sample data starts unfolded so
    // Settings offers the same three ways in as the first-run screen.
    expect(screen.getByRole('button', { name: /Try it with sample data/ }).getAttribute('aria-expanded')).toBe('true');
  });

  it('names the screen and the recommended way in on the first-run screen only', () => {
    const { rerender } = render(<CSVUpload {...props} onConnectGreenhouse={jest.fn()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Bring your recruiting data in' })).toBeTruthy();
    expect(screen.getByTestId('first-run-heading').textContent).toContain('See it with example data first, connect Greenhouse if you use it, or upload a CSV.');
    rerender(<CSVUpload {...props} variant="settings" />);
    expect(screen.queryByTestId('first-run-heading')).toBeNull();
  });

  it('says what each demo loads, from the generators (Settings keeps both loaders)', () => {
    render(<CSVUpload {...props} variant="settings" />);
    expect(screen.getByText('Named recruiters and hiring managers with set traits and planted patterns to find; the next step shows its size before it loads.')).toBeTruthy();
    expect(screen.getByText('40 reqs, about 480 candidates, 6 recruiters and 10 hiring managers, loaded at once.')).toBeTruthy();
  });

  it('in Settings, offers Greenhouse as the other way in until it is connected', () => {
    const onOpenSettings = jest.fn();
    const { rerender } = render(<CSVUpload {...props} variant="settings" onOpenSettings={onOpenSettings} greenhouseConnected={null} />);
    const line = screen.getByTestId('using-greenhouse-line');
    expect(line.textContent).toContain('Using Greenhouse with API access? Connect it instead and PlatoVue syncs every 10 minutes.');
    fireEvent.click(within(line).getByRole('button', { name: 'Connect Greenhouse' }));
    expect(onOpenSettings).toHaveBeenCalledWith('greenhouse-integration');
    rerender(<CSVUpload {...props} variant="settings" onOpenSettings={onOpenSettings} greenhouseConnected />);
    expect(screen.queryByTestId('using-greenhouse-line')).toBeNull();
    // The first-run screen has its own Connect Greenhouse card instead.
    rerender(<CSVUpload {...props} />);
    expect(screen.queryByTestId('using-greenhouse-line')).toBeNull();
  });
});

describe('CSVUpload mapping choices', () => {
  const onUpload = jest.fn();

  beforeEach(() => {
    Object.defineProperty(performance, 'mark', { configurable: true, value: jest.fn() });
    onUpload.mockResolvedValue({ success: true, errors: [] });
    mockUpdateConfig.mockResolvedValue({ saved: true });
    require('../../utils/excelParser').readFileAsTextOrExcel.mockResolvedValue('req_id,Position\nr1,Engineer');
    require('../../utils/excelParser').isExcelFile.mockReturnValue(false);
    require('../../services/piiService').detectPII.mockReturnValue({ hasPII: false });
    require('../../services/csvParser').detectUnmappedHeaders.mockReturnValue({
      preview: { mapped: [], unmapped: ['Position'], allRawHeaders: ['req_id', 'Position'] },
      sampleRow: { Position: 'Engineer' },
    });
  });

  async function openMapping() {
    const { container } = render(<CSVUpload onUpload={onUpload} isLoading={false} />);
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(['req_id,Position\nr1,Engineer'], 'jobs.csv', { type: 'text/csv' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Import data', exact: true }));
    await screen.findByRole('button', { name: 'Use mapping once' });
  }

  it('records csv_import_started and _succeeded with counts only', async () => {
    await openMapping();
    fireEvent.click(screen.getByRole('button', { name: 'Use mapping once' }));
    await waitFor(() => expect(trackEvent).toHaveBeenCalledWith('csv_import_succeeded', { file_count: 1 }));
    expect(trackEvent).toHaveBeenCalledWith('csv_import_started', { file_count: 1 });
  });

  it('records csv_import_failed with a class, never the message', async () => {
    onUpload.mockResolvedValue({ success: false, errors: ['Row 3: Jane Doe has no id'] });
    await openMapping();
    fireEvent.click(screen.getByRole('button', { name: 'Use mapping once' }));
    await waitFor(() => expect(trackEvent).toHaveBeenCalledWith('csv_import_failed', { error_class: 'import_rejected', error_count: 1 }));
    expect(JSON.stringify((trackEvent as jest.Mock).mock.calls)).not.toMatch(/Jane/);
  });

  it('applies a one-time mapping without saving it', async () => {
    await openMapping();
    fireEvent.click(screen.getByRole('button', { name: 'Use mapping once' }));
    await waitFor(() => expect(onUpload).toHaveBeenCalledTimes(1));
    // No names detected: nothing is posted to the protected name store.
    expect(onUpload.mock.calls[0][6]).toBe(false);
    expect(onUpload.mock.calls[0][7].customAliases).toEqual({ req_title: ['Position'] });
    expect(mockUpdateConfig).not.toHaveBeenCalled();
  });

  // The 7th onUpload argument is storeNames: true posts the names to the
  // protected name store after persist, false leaves them out. There is no
  // anonymize path (docs/candidate-names-design-2026-09-22.md, D9).
  it.each([
    ['Store names', true],
    ['Leave names out', false],
  ])('preserves the one-time mapping through the names choice: %s', async (choice, storeNames) => {
    require('../../utils/excelParser').readFileAsTextOrExcel.mockResolvedValue('req_id,Position,candidate_name\nr1,Engineer,Test Person');
    require('../../services/piiService').detectPII.mockReturnValue({ hasPII: true });
    await openMapping();
    fireEvent.click(screen.getByRole('button', { name: 'Use mapping once' }));
    await screen.findByRole('button', { name: String(choice) });
    expect(onUpload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: String(choice) }));
    await waitFor(() => expect(onUpload).toHaveBeenCalledTimes(1));
    expect(onUpload.mock.calls[0][6]).toBe(storeNames);
    expect(onUpload.mock.calls[0][7].customAliases).toEqual({ req_title: ['Position'] });
    expect(mockUpdateConfig).not.toHaveBeenCalled();
  });

  it('detects personal data in custom-mapped columns', () => {
    const candidates = extractCandidatesForPII('req_id,Person,Contact,MobileValue\nr1,Test Person,test@example.invalid,5550001234', '', {
      customAliases: { candidate_name: ['Person'], candidate_email: ['Contact'], candidate_phone: ['MobileValue'] },
    });
    expect(candidates[0]).toMatchObject({ candidate_name: 'Test Person', email: 'test@example.invalid', phone: '5550001234' });
  });

  it('waits for the saved mapping before beginning the import', async () => {
    let finishSave: (value: { saved: boolean }) => void = () => {};
    mockUpdateConfig.mockImplementation(() => new Promise(resolve => { finishSave = resolve; }));
    await openMapping();
    fireEvent.click(screen.getByRole('button', { name: 'Save mapping' }));
    expect(onUpload).not.toHaveBeenCalled();
    finishSave({ saved: true });
    await waitFor(() => expect(onUpload).toHaveBeenCalledTimes(1));
    expect(onUpload.mock.calls[0][7].customAliases).toEqual({ req_title: ['Position'] });
  });

  it('reports a rejected save and does not start the import', async () => {
    mockUpdateConfig.mockResolvedValue({ saved: false, error: 'Permission denied' });
    await openMapping();
    fireEvent.click(screen.getByRole('button', { name: 'Save mapping' }));
    await screen.findByText('Permission denied');
    expect(onUpload).not.toHaveBeenCalled();
  });
});
