// CSVUpload first-run screen: a Greenhouse customer can reach the connect
// form from the uploader (the page has no sidebar).

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { CSVUpload } from '../CSVUpload';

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
});

describe('CSVUpload: Connect Greenhouse card', () => {
  it('offers an admin the Greenhouse connection above the file upload, with the landing promise', () => {
    const onConnect = jest.fn();
    render(<CSVUpload onUpload={upload} isLoading={false} onConnectGreenhouse={onConnect} />);
    const card = screen.getByTestId('connect-greenhouse-card');
    expect(within(card).getByText('Live sync with Greenhouse today. No API access? Import CSV or Excel report exports from Greenhouse or any other ATS.')).toBeTruthy();
    // It sits before the upload section.
    const uploadTitle = screen.getByText('Upload files');
    expect(card.compareDocumentPosition(uploadTitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: 'Connect Greenhouse' }));
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it('is not shown to a view-only member, in Settings, or without a handler', () => {
    mockRole = 'member';
    const { unmount } = render(<CSVUpload onUpload={upload} isLoading={false} onConnectGreenhouse={jest.fn()} />);
    expect(screen.queryByTestId('connect-greenhouse-card')).toBeNull();
    unmount();

    mockRole = 'admin';
    const second = render(<CSVUpload onUpload={upload} isLoading={false} variant="settings" onConnectGreenhouse={jest.fn()} />);
    expect(screen.queryByTestId('connect-greenhouse-card')).toBeNull();
    second.unmount();

    render(<CSVUpload onUpload={upload} isLoading={false} />);
    expect(screen.queryByTestId('connect-greenhouse-card')).toBeNull();
  });
});
