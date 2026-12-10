import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OpenReqStatus from '../OpenReqStatus';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { DEFAULT_CONFIG } from '../../../types/config';
import { RequisitionStatus } from '../../../types/entities';
import type { OpenReqReconciliation } from '../../../services/openReqReconciliation';

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
// useDashboard lives beside the context object; these screens import it from there.
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
}));
jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: jest.fn() }));
jest.mock('../../../hooks/useOpenReqTargets', () => ({ useOpenReqTargets: () => ({ ready: true, values: new Map(), error: null, reload: jest.fn(), save: jest.fn() }) }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useDataMasking: () => ({ mask: () => 'Masked person' }) }));
jest.mock('../OpenReqHistory', () => ({ OpenReqHistory: () => null }));
jest.mock('../OpenReqDetail', () => ({ OpenReqDetail: () => null }));
jest.mock('../OpenReqReconciliation', () => ({ OpenReqReconciliation: ({ report, open, dataChanged }: { report: OpenReqReconciliation; open: boolean; dataChanged: boolean }) => open ? <div data-testid="held-report" data-changed={String(dataChanged)}>{JSON.stringify(report)}</div> : null }));

const initialState = () => ({
  isLoading: false,
  freshness: { state: 'fresh', checkedAt: new Date() },
  filters: { businessUnits: ['Northstar'] },
  dataStore: {
    requisitions: [
      { req_id: 'included', req_title: 'Match included', hiring_manager_id: 'manager-1', business_unit: 'Northstar', status: RequisitionStatus.Open },
      { req_id: 'outside', req_title: 'Match outside', hiring_manager_id: 'manager-2', business_unit: 'Northstar', status: RequisitionStatus.Open },
      { req_id: 'other-unit', req_title: 'Match other unit', hiring_manager_id: 'manager-1', business_unit: 'Other', status: RequisitionStatus.Open },
      { req_id: 'other-search', req_title: 'Different search', hiring_manager_id: 'manager-1', business_unit: 'Northstar', status: RequisitionStatus.Open },
    ],
    candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: new Date('2026-09-12T12:00:00Z'),
  },
} as ReturnType<typeof useDashboard>['state']);

const setState = (state = initialState()) => jest.mocked(useDashboard).mockReturnValue({ state } as ReturnType<typeof useDashboard>);
const setOrg = (orgId = 'org-1') => jest.mocked(useOrgStructure).mockReturnValue({ orgId, loading: false, error: null, version: { revision: 1, payload: { asOf: '2026-09-12', nodes: [{ id: 'root', parentId: null, name: 'Private Employee', kind: 'person' }], matches: { root: ['manager-1'] } } } } as ReturnType<typeof useOrgStructure>);
const View = ({ search = '?orgRoot=root&reqSearch=Match' }: { search?: string }) => <MemoryRouter initialEntries={[`/open-req-status${search}`]}><OpenReqStatus /></MemoryRouter>;
const heldReport = () => JSON.parse(screen.getByTestId('held-report').textContent || '{}') as OpenReqReconciliation;
const openTools = () => fireEvent.keyDown(screen.getByRole('button', { name: 'Portfolio tools' }), { key: 'ArrowDown' });

describe('portfolio reconciliation scope and lifecycle', () => {
  beforeEach(() => { jest.clearAllMocks(); setState(); setOrg(); });

  it('includes only the selected branch, dimensions and search, with masked scope text', async () => {
    render(<View />);
    openTools();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reconcile counts' }));
    await screen.findByTestId('held-report');
    expect(heldReport().roles.map(role => role.id)).toEqual(['included']);
    expect(heldReport().context.scope).toContain('Masked person');
    expect(JSON.stringify(heldReport())).not.toContain('Private Employee');
    expect(new URLSearchParams(heldReport().context.viewDefinition).get('reqSearch')).toBe('Match');
  });

  it.each(['?reqView=1&workspace=another-org', '?reqView=99&workspace=org-1'])('does not prepare exports for an invalid shared view: %s', search => {
    render(<View search={search} />);
    openTools();
    expect(screen.getByRole('menuitem', { name: 'Reconcile counts' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByTestId('held-report')).toBeNull();
  });

  it('removes held evidence on a workspace change', async () => {
    const { rerender } = render(<View />);
    openTools();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reconcile counts' }));
    await screen.findByTestId('held-report');
    expect(heldReport().roles).toHaveLength(1);
    setOrg('org-2');
    rerender(<View />);
    expect(screen.queryByTestId('held-report')).toBeNull();
  });

  it('holds the extract steady when newer data replaces the portfolio', async () => {
    const { rerender } = render(<View />);
    openTools();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reconcile counts' }));
    await screen.findByTestId('held-report');
    const replacement = initialState();
    replacement.dataStore.requisitions = [];
    replacement.dataStore.lastImportAt = new Date('2026-09-12T13:00:00Z');
    setState(replacement);
    rerender(<View />);
    expect(heldReport().roles).toHaveLength(1);
    expect(screen.getByTestId('held-report').getAttribute('data-changed')).toBe('true');
  });
});
