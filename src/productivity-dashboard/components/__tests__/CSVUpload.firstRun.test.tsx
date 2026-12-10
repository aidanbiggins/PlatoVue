// CSVUpload first-run screen: example data in one click, Greenhouse admin
// steps, and the funnel events.

import React from 'react';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';

import { CSVUpload } from '../CSVUpload';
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

jest.mock('../../utils/sampleDataGenerator', () => ({
  generateSampleData: jest.fn(),
}));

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


const upload = jest.fn();

beforeEach(() => {
  mockRole = 'admin';
  const { generateSampleData } = require('../../utils/sampleDataGenerator');
  generateSampleData.mockReturnValue({ requisitions: '', candidates: '', events: '', users: '' });
  const { detectPII } = require('../../services/piiService');
  detectPII.mockReturnValue({ hasPII: false });
  upload.mockResolvedValue({ success: true, errors: [] });
});

const tracked = () => (trackEvent as jest.Mock).mock.calls.map(([name, props]) => [name, props]);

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
