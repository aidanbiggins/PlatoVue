/**
 * The hand-rolled centered modals in `components/common` after their move onto
 * the shared overlay shells (ConfirmDialog / GlassModal).
 *
 * Public props did not change; these assert the dialog role and title, that
 * closed means "nothing in the DOM", and that Escape / the backdrop close where
 * the pre-migration component allowed it (and do not where it did not).
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ClearDataConfirmationModal } from '../ClearDataConfirmationModal';
import { DeleteOrgConfirmationModal } from '../DeleteOrgConfirmationModal';
import { UltimateDemoModal } from '../UltimateDemoModal';
import { ImportProgressModal } from '../ImportProgressModal';
import { DataDrillDownModal } from '../DataDrillDownModal';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';

jest.mock('../../../services/ultimateDemoGenerator', () => ({
  generateUltimateDemo: jest.fn(),
}));

// DataDrillDownModal prints each candidate through <CandidateLabel>, which
// reads the viewer's permission and, only with it, the protected name store.
// These tests run as a plain member: the id-derived label, no store call.
const mockUseAuth = jest.fn();
const mockResolveCandidateNames = jest.fn();
const mockOrganizationHasCandidateNames = jest.fn();
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: (...args: unknown[]) => mockResolveCandidateNames(...args),
  organizationHasCandidateNames: (...args: unknown[]) => mockOrganizationHasCandidateNames(...args),
}));

function flushEnter() {
  act(() => {
    jest.advanceTimersByTime(50);
  });
}

/** The only click that closes a GlassModal is the padding around the panel. */
function clickBackdrop() {
  fireEvent.click(screen.getByTestId('overlay-backdrop'));
}

beforeEach(() => {
  jest.useFakeTimers();
  const { generateUltimateDemo } = require('../../../services/ultimateDemoGenerator');
  generateUltimateDemo.mockReturnValue({
    requisitions: [{ req_id: 'R1' }],
    candidates: [{ candidate_id: 'C1' }, { candidate_id: 'C2' }],
    events: [{ event_id: 'E1' }],
    users: [{ user_id: 'U1' }],
  });
  mockUseAuth.mockReturnValue({ currentOrg: { id: 'org-1' }, canViewCandidateNames: false });
  mockOrganizationHasCandidateNames.mockResolvedValue(false);
});
afterEach(() => {
  jest.useRealTimers();
  document.body.style.overflow = '';
});

describe('ClearDataConfirmationModal', () => {
  const props = {
    isOpen: true,
    onConfirm: () => {},
    onCancel: () => {},
    isClearing: false,
    clearProgress: null,
    error: null,
  };

  it('renders as a titled dialog with the destructive confirmation', () => {
    render(<ClearDataConfirmationModal {...props} />);
    const dialog = screen.getByRole('dialog', { name: 'Clear All Data?' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.className).toContain('glass-modal');
    expect(screen.getByRole('button', { name: 'Yes, Clear Everything' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('renders nothing while closed', () => {
    render(<ClearDataConfirmationModal {...props} isOpen={false} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes on Escape and on the backdrop', () => {
    const onCancel = jest.fn();
    render(<ClearDataConfirmationModal {...props} onCancel={onCancel} />);
    flushEnter();
    fireEvent.keyDown(document, { key: 'Escape' });
    clickBackdrop();
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('locks the buttons, hides close and refuses Escape while clearing', () => {
    const onCancel = jest.fn();
    render(
      <ClearDataConfirmationModal
        {...props}
        onCancel={onCancel}
        isClearing
        clearProgress={{ step: 2, totalSteps: 4, table: 'Candidates', rowsDeleted: 1200, status: 'running' } as never}
      />,
    );
    flushEnter();

    expect(screen.getByRole('dialog', { name: 'Clearing Data...' })).toBeTruthy();
    expect(screen.getByText('Deleting Candidates')).toBeTruthy();
    expect(screen.getByText('1,200')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('offers Close and Retry after a failure', () => {
    const onConfirm = jest.fn();
    render(
      <ClearDataConfirmationModal {...props} isClearing onConfirm={onConfirm} error="statement timeout" />,
    );
    expect(screen.getByRole('dialog', { name: 'Clear Failed' })).toBeTruthy();
    expect(screen.getByText('Database Operation Timed Out')).toBeTruthy();
    // Header close button plus the footer "Close" action.
    expect(screen.getAllByRole('button', { name: 'Close' }).length).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe('DeleteOrgConfirmationModal', () => {
  const props = {
    isOpen: true,
    orgName: 'Contoso Ltd',
    onConfirm: () => {},
    onCancel: () => {},
    isDeleting: false,
    deleteProgress: null,
    error: null,
  };

  it('renders as a titled dialog', () => {
    render(<DeleteOrgConfirmationModal {...props} />);
    const dialog = screen.getByRole('dialog', { name: 'Delete Organization?' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
  });

  it('renders nothing while closed', () => {
    render(<DeleteOrgConfirmationModal {...props} isOpen={false} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps confirm disabled until the org name is typed exactly', () => {
    render(<DeleteOrgConfirmationModal {...props} />);
    const confirm = screen.getByRole('button', { name: 'Delete Organization' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    const input = screen.getByPlaceholderText('Contoso Ltd');
    fireEvent.change(input, { target: { value: 'contoso ltd' } });
    expect(confirm.disabled).toBe(true);

    fireEvent.change(input, { target: { value: 'Contoso Ltd' } });
    expect(confirm.disabled).toBe(false);
  });

  it('closes on Escape', () => {
    const onCancel = jest.fn();
    render(<DeleteOrgConfirmationModal {...props} onCancel={onCancel} />);
    flushEnter();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('enables Retry after a failure without the type-to-confirm gate', () => {
    render(<DeleteOrgConfirmationModal {...props} isDeleting error="boom" />);
    expect(screen.getByRole('dialog', { name: 'Deletion Failed' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Retry' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('UltimateDemoModal', () => {
  const props = {
    isOpen: true,
    onClose: () => {},
    onLoadDemo: () => {},
  };

  it('renders as a titled dialog with the dataset counts', () => {
    render(<UltimateDemoModal {...props} />);
    expect(screen.getByRole('dialog', { name: 'Load Demo Data' })).toBeTruthy();
    expect(screen.getByText('Explore PlatoVue with sample data')).toBeTruthy();
    expect(screen.getByText('Candidates')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('renders nothing while closed', () => {
    render(<UltimateDemoModal {...props} isOpen={false} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes on Escape and loads the pre-generated bundle', () => {
    const onClose = jest.fn();
    const onLoadDemo = jest.fn();
    render(<UltimateDemoModal {...props} onClose={onClose} onLoadDemo={onLoadDemo} />);
    flushEnter();

    fireEvent.click(screen.getByRole('button', { name: /Load Demo/ }));
    expect(onLoadDemo).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ImportProgressModal', () => {
  const progress = {
    phase: 'persisting',
    table: 'Candidates',
    step: 3,
    totalSteps: 4,
    rowsProcessed: 4200,
    totalRows: 10000,
    status: 'running',
  } as never;

  it('renders as a titled dialog with a live status region', () => {
    render(<ImportProgressModal isOpen progress={progress} />);
    expect(screen.getByRole('dialog', { name: 'Importing Data' })).toBeTruthy();
    expect(screen.getByTestId('import-progress-status').textContent).toContain('Saving Candidates');
    expect(screen.getByText('4,200')).toBeTruthy();
  });

  it('renders nothing while closed or without progress', () => {
    const { rerender } = render(<ImportProgressModal isOpen={false} progress={progress} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<ImportProgressModal isOpen progress={null} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cannot be dismissed — the import owns its lifecycle', () => {
    render(<ImportProgressModal isOpen progress={progress} />);
    flushEnter();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    clickBackdrop();
    expect(screen.getByRole('dialog', { name: 'Importing Data' })).toBeTruthy();
  });
});

describe('DataDrillDownModal', () => {
  const props = {
    isOpen: true,
    onClose: () => {},
    title: 'Hires',
    type: 'hires' as const,
    records: [{ id: 'c1', candidateId: 'C-1', reqId: 'R1', reqTitle: 'Engineer' }],
  };

  /** The candidate cell applies the "Mask data" setting, so it needs the provider the app gives it. */
  const renderDrillDown = (ui: React.ReactElement) => render(<DataMaskingProvider>{ui}</DataMaskingProvider>);

  it('renders as a titled dialog with the record list', () => {
    renderDrillDown(<DataDrillDownModal {...props} />);
    expect(screen.getByRole('dialog', { name: 'Hires' })).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toContain('1 record');
    expect(screen.getByLabelText('Search records')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Export CSV/ })).toBeTruthy();
    expect(screen.getByText('Engineer')).toBeTruthy();
    // The row carries an id, never a name: a member without the grant sees the
    // id as it is, and the name store is never asked.
    expect(screen.getByText('C-1')).toBeTruthy();
    expect(mockResolveCandidateNames).not.toHaveBeenCalled();
  });

  it('renders nothing while closed', () => {
    renderDrillDown(<DataDrillDownModal {...props} isOpen={false} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes on Escape and on the backdrop', () => {
    const onClose = jest.fn();
    renderDrillDown(<DataDrillDownModal {...props} onClose={onClose} />);
    flushEnter();
    fireEvent.keyDown(document, { key: 'Escape' });
    clickBackdrop();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('still filters the list from the search box', () => {
    renderDrillDown(
      <DataDrillDownModal
        {...props}
        records={[
          { id: 'c1', candidateId: 'C-1', reqId: 'R1', reqTitle: 'Engineer' },
          { id: 'c2', candidateId: 'C-2', reqId: 'R2', reqTitle: 'Machinist' },
        ]}
      />,
    );
    fireEvent.change(screen.getByLabelText('Search records'), { target: { value: 'Machinist' } });
    expect(screen.queryByText('Engineer')).toBeNull();
    expect(screen.getByText('Machinist')).toBeTruthy();
  });
});
