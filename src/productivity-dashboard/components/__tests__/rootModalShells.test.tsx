/**
 * Overlay shell smoke tests for the modals at the `components/` root.
 *
 * These were the last hand-rolled centered modals in the app: their own
 * `z-[1000]` / `z-[70]` stack, a `bg-black/50` backdrop with no blur, no enter
 * or exit animation, no focus trap and no body scroll lock. An overlay
 * migration that scoped itself to `components/v2/**` and `components/common/**`
 * walked past all seven, and `ui:overlay-audit` reported 0 violations the whole
 * time (it skipped several of them by name).
 *
 * Each one now renders through `GlassModal`, so each must be exactly one
 * `role="dialog"` with an accessible name and a working close control.
 * `scripts/ui-overlay-audit.js` rules 4 and 5 stop the shell from being
 * hand-rolled again; these tests stop the wiring from rotting.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

import { CreateOrgModal } from '../OrgSwitcher';
import { ImportGuide } from '../ImportGuide';
import { BenchmarkConfigModal } from '../pipeline-health/BenchmarkConfigModal';
import { DEFAULT_PIPELINE_BENCHMARKS } from '../../types/pipelineTypes';

let mockRole = 'super_admin';
let mockIsMasked = false;
let mockDataStore: any = { requisitions: [], candidates: [], events: [], users: [] };

jest.mock('../../contexts/DataMaskingContext', () => ({
  useDataMasking: () => ({ isMasked: mockIsMasked }),
}));

jest.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { memberships: [] },
    supabaseUser: { id: 'u1' },
    currentOrg: { id: 'org1', name: 'Contoso Ltd', slug: 'contoso' },
    userRole: mockRole,
    switchOrganization: jest.fn(),
    refreshMemberships: jest.fn(),
  }),
}));

jest.mock('../../services/organizationService', () => ({
  getAllOrganizations: jest.fn().mockResolvedValue([]),
  deleteOrganization: jest.fn(),
  getOrganizationMembers: jest.fn().mockResolvedValue([]),
  getOrganizationInvites: jest.fn().mockResolvedValue([]),
  updateOrganization: jest.fn(),
  createInvite: jest.fn(),
  deleteInvite: jest.fn(),
  updateMemberRole: jest.fn(),
  removeMember: jest.fn(),
  getInviteUrl: jest.fn(() => 'https://example.test/invite'),
}));

jest.mock('../../services/importDiagnosticsService', () => ({
  loadDiagnostics: jest.fn(() => null),
  saveDiagnostics: jest.fn(),
  createDiagnosticsSummary: jest.fn(() => ({ score: 0, issues: [], warnings: [] })),
}));

jest.mock('../../services', () => ({
  extractAllStages: jest.fn(() => ['Phone Screen']),
  autoSuggestMappings: jest.fn(() => []),
  createStageMappingConfig: jest.fn(() => ({ mappings: [], unmappedStages: [], isComplete: false })),
  validateStageMappingCompleteness: jest.fn(() => ({
    isComplete: false,
    missingStages: ['SCREEN'],
    mappedStages: [],
  })),
}));

jest.mock('../../services/analyticsService', () => ({ trackEvent: jest.fn() }));

jest.mock('../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: { dataStore: mockDataStore },
  }),
}));

describe('root modals render through the overlay system', () => {
  // CRA sets `resetMocks: true`, which clears every implementation before each
  // test, so the ones the render path actually calls are re-established here.
  beforeEach(() => {
    mockIsMasked = false;
    mockDataStore = { requisitions: [], candidates: [], events: [], users: [] };
    const services = require('../../services');
    services.extractAllStages.mockReturnValue(['Phone Screen']);
    services.autoSuggestMappings.mockReturnValue([]);
    services.createStageMappingConfig.mockReturnValue({
      mappings: [], unmappedStages: [], isComplete: false,
    });
    services.validateStageMappingCompleteness.mockReturnValue({
      isComplete: false, missingStages: ['SCREEN'], mappedStages: [],
    });
    const orgs = require('../../services/organizationService');
    orgs.getAllOrganizations.mockResolvedValue([]);
    orgs.getOrganizationMembers.mockResolvedValue([]);
    orgs.getOrganizationInvites.mockResolvedValue([]);
    const diag = require('../../services/importDiagnosticsService');
    diag.loadDiagnostics.mockReturnValue(null);
    diag.createDiagnosticsSummary.mockReturnValue({ score: 0, issues: [], warnings: [] });
  });

  afterEach(() => {
    mockRole = 'super_admin';
  });

  it('CreateOrgModal is one dialog and keeps the empty-name guard', () => {
    const onClose = jest.fn();
    render(<CreateOrgModal isOpen onClose={onClose} onCreate={jest.fn()} />);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByText('Create new organization')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create organization' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('ImportGuide is one dialog and switches source tabs', () => {
    const onClose = jest.fn();
    render(<ImportGuide onClose={onClose} />);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByText('Data import guide')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Greenhouse' }));
    expect(screen.getByRole('button', { name: 'Greenhouse' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    expect(onClose).toHaveBeenCalled();
  });

  it('BenchmarkConfigModal is one dialog and saves the edited config', () => {
    const onClose = jest.fn();
    const onSave = jest.fn();
    render(
      <BenchmarkConfigModal
        isOpen
        onClose={onClose}
        currentConfig={DEFAULT_PIPELINE_BENCHMARKS}
        historicalBenchmarks={null}
        onSave={onSave}
        onLoadHistorical={jest.fn()}
      />
    );
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByText('Configure pipeline benchmarks')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Save benchmarks/ }));
    expect(onSave).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('BenchmarkConfigModal suggests from the targets in the modal, unsaved edits included, even with an earlier suggestion on hand', () => {
    const onLoadHistorical = jest.fn();
    const earlier = {
      benchmarks: { ...DEFAULT_PIPELINE_BENCHMARKS, source: 'historical' as const },
      confidence: 'low' as const, sampleSize: 0, dataRange: { start: new Date(), end: new Date() },
      notes: ['No closed requisition to measure time to fill: your current target is kept'],
    };
    render(
      <BenchmarkConfigModal
        isOpen
        onClose={jest.fn()}
        currentConfig={{ ...DEFAULT_PIPELINE_BENCHMARKS, targetTotalTTF: 45 }}
        historicalBenchmarks={earlier}
        onSave={jest.fn()}
        onLoadHistorical={onLoadHistorical}
      />
    );
    fireEvent.change(screen.getByLabelText('Target Total Time-to-Fill'), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: /Load from historical data/ }));
    expect(onLoadHistorical).toHaveBeenCalledTimes(1);
    expect(onLoadHistorical.mock.calls[0][0]).toMatchObject({ targetTotalTTF: 60 });
  });
});
