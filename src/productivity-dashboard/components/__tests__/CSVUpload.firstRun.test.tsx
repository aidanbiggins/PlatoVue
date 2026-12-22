// CSVUpload first-run screen: example data in one click, Greenhouse admin
// steps, and the funnel events.

import React from 'react';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';

import { CSVUpload, classifySampleDataError } from '../CSVUpload';
import { trackEvent } from '../../services/analyticsService';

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

// Closure variable so CRA's resetMocks cannot clear it.
let mockRole = 'admin';
jest.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    currentOrg: { id: 'org-1', name: 'Test Org' },
    refreshMemberships: jest.fn(),
    supabaseUser: { id: 'user-1' },
    userRole: mockRole,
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

// The real example data (Tallowbrook through utils/exampleData), so the
// button's files are checked as built; a test can hand back other files.
jest.mock('../../utils/exampleData', () => {
  const actual = jest.requireActual('../../utils/exampleData');
  return { ...actual, buildExampleDataCsv: jest.fn() };
});

jest.mock('../../services/analyticsService', () => ({
  trackEvent: jest.fn(),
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

// Loads an empty bundle, enough to run the full-demo path through onUpload.
jest.mock('../common/UltimateDemoModal', () => ({
  UltimateDemoModal: ({ isOpen, onLoadDemo }: any) => isOpen ? (
    <button onClick={() => onLoadDemo({ requisitions: [], candidates: [], events: [], users: [] })}>Load this demo</button>
  ) : null,
}));

// No live client by default, so the full demo's Greenhouse check is skipped;
// a test sets one (closure variable so CRA's resetMocks cannot clear it).
let mockSupabase: unknown = null;
jest.mock('../../../lib/supabase', () => ({
  get supabase() { return mockSupabase; },
  getSupabaseClient: () => null,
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


const upload = jest.fn();

beforeEach(() => {
  mockRole = 'admin';
  mockSupabase = null;
  const exampleData = require('../../utils/exampleData');
  exampleData.buildExampleDataCsv.mockImplementation(jest.requireActual('../../utils/exampleData').buildExampleDataCsv);
  const { detectPII } = require('../../services/piiService');
  detectPII.mockReturnValue({ hasPII: false });
  upload.mockResolvedValue({ success: true, errors: [] });
});

const tracked = () => (trackEvent as jest.Mock).mock.calls.map(([name, props]) => [name, props]);
const failures = () => tracked().filter(([n]) => n === 'sample_data_failed').map(([, props]) => props as Record<string, unknown>);
const clickExampleData = () => fireEvent.click(within(screen.getByTestId('example-data-card')).getByTestId('load-example-data-btn'));

describe('CSVUpload first-run screen', () => {
  it('puts example data above Greenhouse and upload, and says what it is', () => {
    render(<CSVUpload onUpload={upload} isLoading={false} onConnectGreenhouse={jest.fn()} />);
    const card = screen.getByTestId('example-data-card');
    expect(within(card).getByText(/This is example data; you can clear it and connect your own later/)).toBeTruthy();
    const gh = screen.getByTestId('connect-greenhouse-card');
    expect(card.compareDocumentPosition(gh) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(card).getByText('Or load the full demo')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear database' })).toBeTruthy();
    expect(screen.queryByText('Load basic demo')).toBeNull();
  });

  it('loads the basic demo in one click and records which demo', async () => {
    render(<CSVUpload onUpload={upload} isLoading={false} />);
    fireEvent.click(within(screen.getByTestId('example-data-card')).getByTestId('load-example-data-btn'));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    expect(upload.mock.calls[0][4]).toBe(true);
    await waitFor(() => expect(tracked()).toContainEqual(['sample_data_loaded', { demo: 'basic' }]));
    expect(tracked().some(([n]) => n === 'csv_import_started')).toBe(false);
  });

  it('loads Tallowbrook with ids of its own for this load', async () => {
    const before = Date.now();
    render(<CSVUpload onUpload={upload} isLoading={false} />);
    fireEvent.click(within(screen.getByTestId('example-data-card')).getByTestId('load-example-data-btn'));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    // Built on the visitor's clock.
    const [at] = require('../../utils/exampleData').buildExampleDataCsv.mock.calls[0];
    expect(at.getTime()).toBeGreaterThanOrEqual(before);
    expect(at.getTime()).toBeLessThanOrEqual(Date.now());
    const [requisitions, candidates, events, users] = upload.mock.calls[0] as string[];
    const session = /^cand_([a-z0-9]{6})_1,/m.exec(candidates)?.[1];
    expect(session).toBeDefined();
    expect(requisitions).toMatch(new RegExp(`^req_${session}_1,TB-\\d+,`, 'm'));
    expect(events).toMatch(new RegExp(`^ev_${session}_1,cand_${session}_\\d+,req_${session}_\\d+,`, 'm'));
    expect(users).toMatch(new RegExp(`^user_${session}_1,`, 'm'));
    for (const text of [requisitions, candidates, events, users]) expect(text).not.toMatch(/_demo_|gh-app-/);
    // No candidate names, so nothing for the privacy prompt.
    expect(require('../../services/piiService').detectPII).not.toHaveBeenCalled();
    expect(screen.queryByText('Store names')).toBeNull();
    await waitFor(() => expect(tracked()).toContainEqual(['sample_data_loaded', { demo: 'basic' }]));
    expect(failures()).toEqual([]);
  });

  it('gives a second load a different session', async () => {
    render(<CSVUpload onUpload={upload} isLoading={false} />);
    clickExampleData();
    await waitFor(() => expect(tracked().filter(([n]) => n === 'sample_data_loaded')).toHaveLength(1));
    clickExampleData();
    await waitFor(() => expect(tracked().filter(([n]) => n === 'sample_data_loaded')).toHaveLength(2));
    const sessionOf = (call: unknown[]) => /^cand_([a-z0-9]+)_1,/m.exec(call[1] as string)?.[1];
    const [first, second] = upload.mock.calls.map(sessionOf);
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first).not.toBe(second);
  });

  it('says in Settings what the basic demo loads, as the files hold it', async () => {
    render(<CSVUpload onUpload={upload} isLoading={false} variant="settings" />);
    expect(screen.getAllByText(/38 roles \(6 open\), 902 candidates and 4 recruiters/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Load basic demo/ }));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    const [requisitions, candidates, , users] = upload.mock.calls[0] as string[];
    const lines = (text: string) => text.split('\n').slice(1);
    expect([
      lines(requisitions).length,
      lines(requisitions).filter(line => line.includes(',Open,')).length,
      lines(candidates).length,
      lines(users).filter(line => line.includes(',Recruiter,')).length,
    ]).toEqual([38, 6, 902, 4]);
  });

  it('tracks first_run_shown once, without identity', () => {
    const { rerender } = render(<CSVUpload onUpload={upload} isLoading={false} onConnectGreenhouse={jest.fn()} />);
    rerender(<CSVUpload onUpload={upload} isLoading={true} onConnectGreenhouse={jest.fn()} />);
    expect(tracked().filter(([n]) => n === 'first_run_shown')).toEqual([['first_run_shown', { role: 'admin', greenhouse_offered: true }]]);
  });

  it('does not track first_run_shown in Settings', () => {
    render(<CSVUpload onUpload={upload} isLoading={false} variant="settings" />);
    expect(tracked().some(([n]) => n === 'first_run_shown')).toBe(false);
  });
});

describe('CSVUpload: Greenhouse admin steps', () => {
  it('copies plain-text steps and tracks it', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<CSVUpload onUpload={upload} isLoading={false} onConnectGreenhouse={jest.fn()} />);
    const card = screen.getByTestId('connect-greenhouse-card');
    expect(within(card).getByText('A Greenhouse Site Admin creates the credential.')).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: 'Send these steps to your Greenhouse admin' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toMatch(/Dev Center > API Credential Management/);
    expect(writeText.mock.calls[0][0]).toMatch(/Harvest V3 \(OAuth\)/);
    await waitFor(() => expect(tracked()).toContainEqual(['gh_steps_copied', undefined]));
    expect(screen.getByTestId('copy-gh-steps-status').textContent).toMatch(/Steps copied/);
  });

  it('says so when the clipboard is blocked, and does not track', async () => {
    Object.assign(navigator, { clipboard: { writeText: jest.fn().mockRejectedValue(new Error('no')) } });
    render(<CSVUpload onUpload={upload} isLoading={false} onConnectGreenhouse={jest.fn()} />);
    fireEvent.click(screen.getByTestId('copy-gh-steps-btn'));
    await waitFor(() => expect(screen.getByTestId('copy-gh-steps-status').textContent).toMatch(/Could not copy/));
    expect(tracked().some(([n]) => n === 'gh_steps_copied')).toBe(false);
  });
});

const ERROR_CLASSES = ['permission', 'ats_check', 'already_has_data', 'org_changed', 'persist', 'worker', 'pii_prompt', 'exception'];

describe('CSVUpload: example data that does not load', () => {
  it('shows a rejected load under the button and counts it by class', async () => {
    upload.mockRejectedValue(new Error('Failed to upsert to candidates: row 3'));
    render(<CSVUpload onUpload={upload} isLoading={false} onConnectGreenhouse={jest.fn()} />);
    clickExampleData();
    const notice = await within(screen.getByTestId('example-data-card')).findByTestId('example-data-error');
    expect(within(notice).getByText('Example data did not load')).toBeTruthy();
    expect(within(notice).getByText(/Failed to upsert to candidates/)).toBeTruthy();
    expect(screen.queryByText('The import did not finish')).toBeNull();
    expect(failures()).toEqual([{ demo: 'basic', error_class: 'persist' }]);
    expect(tracked().some(([n]) => n === 'sample_data_loaded')).toBe(false);
  });

  it('shows a refused load ({success:false}) under the button and counts it once', async () => {
    upload.mockResolvedValue({ success: false, errors: ['This organization already has data. Use a separate empty organization for the demo, or explicitly clear its data first.'] });
    render(<CSVUpload onUpload={upload} isLoading={false} />);
    clickExampleData();
    const notice = await within(screen.getByTestId('example-data-card')).findByTestId('example-data-error');
    expect(within(notice).getByText(/already has data/)).toBeTruthy();
    expect(screen.queryByText('The import did not finish')).toBeNull();
    expect(failures()).toEqual([{ demo: 'basic', error_class: 'already_has_data' }]);
  });

  it('maps the admin refusal to permission', async () => {
    upload.mockResolvedValue({ success: false, errors: ['Only organization admins can import data'] });
    render(<CSVUpload onUpload={upload} isLoading={false} />);
    clickExampleData();
    await waitFor(() => expect(failures()).toEqual([{ demo: 'basic', error_class: 'permission' }]));
  });

  it('counts the full demo too', async () => {
    upload.mockRejectedValue(new Error('boom'));
    render(<CSVUpload onUpload={upload} isLoading={false} />);
    fireEvent.click(within(screen.getByTestId('example-data-card')).getByText('Or load the full demo'));
    fireEvent.click(screen.getByText('Load this demo'));
    await within(screen.getByTestId('example-data-card')).findByTestId('example-data-error');
    expect(upload.mock.calls[0][4]).toBe(true);
    expect(failures()).toEqual([{ demo: 'full', error_class: 'exception' }]);
  });

  it('counts the full demo refused for a Greenhouse-connected organization as ats_check', async () => {
    const chain = { select: () => chain, eq: () => chain, maybeSingle: () => Promise.resolve({ data: { id: 'gh-1' }, error: null }) };
    mockSupabase = { from: () => chain };
    render(<CSVUpload onUpload={upload} isLoading={false} />);
    fireEvent.click(within(screen.getByTestId('example-data-card')).getByText('Or load the full demo'));
    fireEvent.click(screen.getByText('Load this demo'));
    const notice = await within(screen.getByTestId('example-data-card')).findByTestId('example-data-error');
    expect(within(notice).getByText(/is connected to Greenhouse/)).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();
    expect(failures()).toEqual([{ demo: 'full', error_class: 'ats_check' }]);
  });

  it('keeps a file import error under Upload files, not in the example-data card', async () => {
    Object.defineProperty(performance, 'mark', { configurable: true, value: jest.fn() });
    require('../../utils/excelParser').readFileAsTextOrExcel.mockResolvedValue('req_id,Position\nr1,Engineer');
    require('../../services/csvParser').detectUnmappedHeaders.mockReturnValue({ preview: { mapped: [], unmapped: [], allRawHeaders: ['req_id', 'Position'] }, sampleRow: {} });
    upload.mockResolvedValue({ success: false, errors: ['Failed to upsert to requisitions: bad row'] });
    const { container } = render(<CSVUpload onUpload={upload} isLoading={false} />);
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(['req_id,Position\nr1,Engineer'], 'jobs.csv', { type: 'text/csv' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Import data', exact: true }));
    expect(await screen.findByText('The import did not finish')).toBeTruthy();
    expect(screen.queryByTestId('example-data-error')).toBeNull();
    expect(failures()).toEqual([]);
    expect(tracked()).toContainEqual(['csv_import_failed', { error_class: 'import_rejected', error_count: 1 }]);
  });

  it('counts a load stopped by the privacy prompt as pii_prompt', async () => {
    const { detectPII } = require('../../services/piiService');
    detectPII.mockReturnValue({ hasPII: true });
    require('../../utils/exampleData').buildExampleDataCsv.mockReturnValue({ requisitions: 'req_id,candidate_name\nr1,Sample Person', candidates: '', events: '', users: '' });
    render(<CSVUpload onUpload={upload} isLoading={false} />);
    clickExampleData();
    await waitFor(() => expect(failures()).toEqual([{ demo: 'basic', error_class: 'pii_prompt' }]));
    expect(upload).not.toHaveBeenCalled();
  });

  it('never sends error text in event properties', async () => {
    const SENTINEL = 'zq-sentinel-message-41';
    upload.mockResolvedValue({ success: false, errors: [`Failed to upsert to requisitions: ${SENTINEL}`] });
    render(<CSVUpload onUpload={upload} isLoading={false} />);
    clickExampleData();
    await waitFor(() => expect(failures()).toHaveLength(1));
    for (const [, props] of tracked()) expect(JSON.stringify(props ?? {})).not.toContain(SENTINEL);
    for (const props of failures()) {
      expect(Object.keys(props).sort()).toEqual(['demo', 'error_class']);
      expect(ERROR_CLASSES).toContain(props.error_class);
    }
  });

  it('hides the example-data button from members, who see the view-only notice', () => {
    mockRole = 'member';
    render(<CSVUpload onUpload={upload} isLoading={false} />);
    expect(screen.queryByTestId('load-example-data-btn')).toBeNull();
    expect(screen.queryByTestId('example-data-card')).toBeNull();
    expect(screen.getByText('View-only access')).toBeTruthy();
    expect(screen.getByTestId('first-run-heading').textContent).not.toMatch(/example data/);
  });

  it('keeps example-data errors with the upload form in Settings, which has no example card', async () => {
    upload.mockResolvedValue({ success: false, errors: ['Only organization admins can import data'] });
    render(<CSVUpload onUpload={upload} isLoading={false} variant="settings" />);
    fireEvent.click(screen.getByRole('button', { name: /Load basic demo/ }));
    expect(await screen.findByText('The import did not finish')).toBeTruthy();
    expect(screen.queryByTestId('example-data-error')).toBeNull();
    expect(failures()).toEqual([{ demo: 'basic', error_class: 'permission' }]);
  });
});

describe('classifySampleDataError', () => {
  it.each([
    ['Only organization admins can import data', 'permission'],
    ['Database Permission Error: your account cannot import into this organization. Ask an organization admin to check your access.', 'permission'],
    ['Unauthorized: your session may have expired. Sign in again, then retry the import.', 'permission'],
    ['Cannot check the ATS connection. Demo import was stopped without changing any data.', 'ats_check'],
    ['ATS connection check timeout after 8000ms', 'ats_check'],
    ['Demo data cannot be loaded into an organization connected to Greenhouse. Use a separate demo organization.', 'ats_check'],
    ['Cannot verify whether this organization already has data. Demo import was stopped without changing any data.', 'already_has_data'],
    ['Existing data check timeout after 8000ms', 'already_has_data'],
    ['Switching between demo and real data requires a separate organization or an explicit Clear data action first. Nothing was deleted or imported.', 'already_has_data'],
    ['The organization changed during import. Any saved records belong to the original organization; switch back to check them.', 'org_changed'],
    ['The records were imported, but their activity history could not be completed. Retry the import before relying on event-based metrics.', 'worker'],
    ['Failed to upsert to events: duplicate key', 'persist'],
    ['Supabase execution skipped: Client not configured', 'persist'],
    ['An import is already running. Please wait for it to finish before starting another.', 'exception'],
    ['', 'exception'],
  ])('%s -> %s', (message, expected) => {
    expect(classifySampleDataError(message)).toBe(expected);
  });
});
