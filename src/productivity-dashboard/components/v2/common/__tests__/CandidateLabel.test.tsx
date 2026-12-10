/**
 * One label rule for every candidate cell: the name for accounts that may see
 * it (masked on request), the truthful id-derived label for everyone else,
 * and one notice per table rather than a line per row.
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';

import { CandidateLabel, CandidateNamesScope } from '../CandidateLabel';
const mockUseAuth = jest.fn();
const mockResolve = jest.fn();
const mockOrgHasNames = jest.fn();
const mockPeek = jest.fn();
const mockPrefetch = jest.fn();
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: (...a: unknown[]) => mockPeek(...a),
  prefetchCandidateNames: (...a: unknown[]) => mockPrefetch(...a),
  resolveCandidateNames: (...a: unknown[]) => mockResolve(...a),
  organizationHasCandidateNames: (...a: unknown[]) => mockOrgHasNames(...a),
}));


const ORG = '10000000-0000-0000-0000-000000000001';
const CANARY = 'Zelda Fixture-Private';

function renderScope(ids: string[], masked = false) {
  localStorage.setItem('dataMaskingEnabled', String(masked));
  return render(
    <DataMaskingProvider>
      <CandidateNamesScope candidateIds={ids}>
        <ul>
          {ids.map((id) => (
            <li key={id}><CandidateLabel candidateId={id} atsCandidateId={id === 'gh-app-10000001' ? '77' : null} /></li>
          ))}
        </ul>
      </CandidateNamesScope>
    </DataMaskingProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true, userRole: 'member' });
  mockResolve.mockResolvedValue({ names: new Map([['gh-app-10000001', CANARY]]), status: 'ok' });
  mockOrgHasNames.mockResolvedValue(true);
  mockPeek.mockReturnValue(new Map());
});

describe('CandidateLabel inside CandidateNamesScope', () => {
  it('shows the name to a permitted account, with the Greenhouse link', async () => {
    renderScope(['gh-app-10000001', 'cand_abc123_42', 'synth_cand_REQ-1_row_3']);
    await waitFor(() => expect(screen.getByText(CANARY)).toBeTruthy());
    expect(screen.getByLabelText(`Open ${CANARY} in Greenhouse`)).toBeTruthy();
    expect(screen.getByText('Candidate 42')).toBeTruthy();
    expect(screen.getByText('synth_cand_REQ-1_row_3')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('prints the truthful label and one notice for an account without the grant', async () => {
    mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: false });
    const { container } = renderScope(['gh-app-10000001', 'gh-app-2']);
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
    expect(screen.getByRole('status').textContent).toMatch(/hidden for your account/);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByText('Application 10000001')).toBeTruthy();
    expect(container.innerHTML).not.toContain(CANARY);
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('says nothing to a denied account when the organization holds no names', async () => {
    mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: false });
    mockOrgHasNames.mockResolvedValue(false);
    renderScope(['gh-app-10000001']);
    await waitFor(() => expect(mockOrgHasNames).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('Application 10000001')).toBeTruthy();
  });

  it('masks a resolved name on this device when the toggle is on, and the name is nowhere in the DOM', async () => {
    const { container } = renderScope(['gh-app-10000001'], true);
    await waitFor(() => expect(screen.getByText(/^Person_/)).toBeTruthy());
    expect(container.innerHTML).not.toContain(CANARY);
  });

  it('tells a granted account when the organization holds no names yet, and points an admin at the switch', async () => {
    mockOrgHasNames.mockResolvedValue(false);
    mockResolve.mockResolvedValue({ names: new Map(), status: 'ok' });
    renderScope(['gh-app-10000001']);
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/No candidate names are stored for this organization yet\.$/));
    expect(screen.getByText('Application 10000001')).toBeTruthy();
    mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true, userRole: 'admin' });
    renderScope(['gh-app-2']);
    await waitFor(() => expect(screen.getAllByRole('status').some((n) => /Turn on Ingest candidate names/.test(n.textContent || ''))).toBe(true));
  });

  it('paints names already in memory on the first frame, with no placeholder', () => {
    mockPeek.mockReturnValue(new Map([['gh-app-10000001', CANARY]]));
    mockResolve.mockReturnValue(new Promise(() => {}));
    renderScope(['gh-app-10000001']);
    expect(screen.getByText(CANARY)).toBeTruthy();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('shows a placeholder, not the id, while a name is on its way, and keeps the Greenhouse link', () => {
    mockResolve.mockReturnValue(new Promise(() => {}));
    renderScope(['gh-app-10000001', 'cand_abc_42']);
    expect(screen.queryByText('Application 10000001')).toBeNull();
    expect(screen.queryByText('Candidate 42')).toBeNull();
    expect(screen.getAllByText('Loading name')).toHaveLength(2);
    expect(screen.getByRole('link').getAttribute('href')).toContain('application_id=10000001');
  });

  it('fetches the next page once this page has its names', async () => {
    localStorage.setItem('dataMaskingEnabled', 'false');
    render(
      <DataMaskingProvider>
        <CandidateNamesScope candidateIds={['gh-app-10000001']} prefetchIds={['gh-app-2', 'gh-app-3']}>
          <CandidateLabel candidateId="gh-app-10000001" atsCandidateId="77" />
        </CandidateNamesScope>
      </DataMaskingProvider>,
    );
    await waitFor(() => expect(screen.getByText(CANARY)).toBeTruthy());
    await waitFor(() => expect(mockPrefetch).toHaveBeenCalledWith(ORG, ['gh-app-2', 'gh-app-3']));
  });

  it('never prefetches for an account without the grant', async () => {
    mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: false });
    render(
      <DataMaskingProvider>
        <CandidateNamesScope candidateIds={['gh-app-10000001']} prefetchIds={['gh-app-2']}>
          <CandidateLabel candidateId="gh-app-10000001" />
        </CandidateNamesScope>
      </DataMaskingProvider>,
    );
    await waitFor(() => expect(mockOrgHasNames).toHaveBeenCalled());
    expect(mockPrefetch).not.toHaveBeenCalled();
  });

  it('reports a failed load once, and keeps the truthful label', async () => {
    mockResolve.mockResolvedValue({ names: new Map(), status: 'unavailable' });
    renderScope(['gh-app-10000001']);
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/could not be loaded/));
    expect(screen.getByText('Application 10000001')).toBeTruthy();
  });
});
