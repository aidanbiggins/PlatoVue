/**
 * Under example names (DemoCandidateNamesContext, the public landing) the
 * scope and its notice ask the server nothing, even for a signed-in account
 * with the grant: no names prefetch for the next page, no "does this org
 * hold names" lookup. Without example names (the app) both run as before.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { CandidateLabel, CandidateNamesScope } from '../CandidateLabel';
import { DemoCandidateNamesContext } from '../../../../hooks/useCandidateNames';
import { StaticMaskingProvider } from '../../../../contexts/DataMaskingContext';

const mockUseAuth = jest.fn();
const mockPrefetch = jest.fn();
const mockHasNames = jest.fn();
const mockResolve = jest.fn();
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: (...a: unknown[]) => mockPrefetch(...a),
  organizationHasCandidateNames: (...a: unknown[]) => mockHasNames(...a),
  resolveCandidateNames: (...a: unknown[]) => mockResolve(...a),
}));

const ORG = '10000000-0000-0000-0000-000000000001';
const DEMO = new Map([['cand_demo_1', 'Kenji Watanabe']]);

beforeEach(() => {
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true, userRole: 'admin' });
  mockHasNames.mockResolvedValue(true);
  mockResolve.mockResolvedValue({ names: new Map([['gh-app-1', 'Ada Fixture']]), status: 'ok' });
});

it('asks nothing under example names, signed in or not', async () => {
  render(
    <StaticMaskingProvider>
      <DemoCandidateNamesContext.Provider value={DEMO}>
        <CandidateNamesScope candidateIds={['cand_demo_1']} prefetchIds={['cand_demo_2']}>
          <CandidateLabel candidateId="cand_demo_1" link={false} />
        </CandidateNamesScope>
      </DemoCandidateNamesContext.Provider>
    </StaticMaskingProvider>,
  );
  expect(screen.getByText('Kenji Watanabe')).toBeTruthy();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(mockPrefetch).not.toHaveBeenCalled();
  expect(mockHasNames).not.toHaveBeenCalled();
  expect(mockResolve).not.toHaveBeenCalled();
});

it('still prefetches and checks the org in the app', async () => {
  render(
    <StaticMaskingProvider>
      <CandidateNamesScope candidateIds={['gh-app-1']} prefetchIds={['gh-app-2']}>
        <CandidateLabel candidateId="gh-app-1" link={false} />
      </CandidateNamesScope>
    </StaticMaskingProvider>,
  );
  await screen.findByText('Ada Fixture');
  expect(mockHasNames).toHaveBeenCalledWith(ORG);
  expect(mockPrefetch).toHaveBeenCalledWith(ORG, ['gh-app-2']);
});
