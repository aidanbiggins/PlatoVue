/**
 * Names a page supplies itself (the landing's example data) are the names:
 * the hook returns them for the ids asked and never calls the server. With
 * no such names (null, everywhere in the app) it asks as before.
 */
import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { DemoCandidateNamesContext, useCandidateNames } from '../useCandidateNames';

const mockUseAuth = jest.fn();
const mockResolve = jest.fn();
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: (...a: unknown[]) => mockResolve(...a),
}));

const ORG = '10000000-0000-0000-0000-000000000001';
const DEMO = new Map([['cand_demo_1', 'Kenji Watanabe'], ['cand_demo_2', 'Leah Goldberg'], ['cand_demo_3', 'Rafael Costa']]);

beforeEach(() => {
  mockResolve.mockResolvedValue({ names: new Map([['gh-app-1', 'Ada Fixture']]), status: 'ok' });
});

it('returns the supplied names for the ids asked, and asks the server nothing', async () => {
  // Even a signed-in account with the grant is not asked for: the page has its names.
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });
  const wrapper = ({ children }: { children: React.ReactNode }) => <DemoCandidateNamesContext.Provider value={DEMO}>{children}</DemoCandidateNamesContext.Provider>;
  const { result } = renderHook(() => useCandidateNames(['cand_demo_1', 'cand_demo_3', 'cand_demo_9']), { wrapper });
  expect([...result.current.names.entries()]).toEqual([['cand_demo_1', 'Kenji Watanabe'], ['cand_demo_3', 'Rafael Costa']]);
  expect(result.current.status).toBe('ok');
  expect(result.current.loading).toBe(false);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(mockResolve).not.toHaveBeenCalled();
});

it('works signed out, where the app would report names denied', () => {
  mockUseAuth.mockReturnValue({ currentOrg: null, canViewCandidateNames: false });
  const wrapper = ({ children }: { children: React.ReactNode }) => <DemoCandidateNamesContext.Provider value={DEMO}>{children}</DemoCandidateNamesContext.Provider>;
  const { result } = renderHook(() => useCandidateNames(['cand_demo_2']), { wrapper });
  expect(result.current.names.get('cand_demo_2')).toBe('Leah Goldberg');
  expect(result.current.status).toBe('ok');
  expect(mockResolve).not.toHaveBeenCalled();
});

it('without supplied names (the default) asks the server as before', async () => {
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });
  const { result } = renderHook(() => useCandidateNames(['gh-app-1']));
  await waitFor(() => expect(result.current.names.get('gh-app-1')).toBe('Ada Fixture'));
  expect(mockResolve).toHaveBeenCalledWith(ORG, ['gh-app-1'], expect.anything());
});
