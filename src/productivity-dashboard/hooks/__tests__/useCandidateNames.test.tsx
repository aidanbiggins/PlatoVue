import { renderHook, waitFor } from '@testing-library/react';

import { useCandidateNames } from '../useCandidateNames';
const mockUseAuth = jest.fn();
const mockResolve = jest.fn();
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined, resolveCandidateNames: (...a: unknown[]) => mockResolve(...a) }));


const ORG = '10000000-0000-0000-0000-000000000001';

beforeEach(() => {
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });
  mockResolve.mockResolvedValue({ names: new Map([['gh-app-1', 'Ada Fixture']]), status: 'ok' });
});

describe('useCandidateNames', () => {
  it('resolves the ids on screen for a permitted account', async () => {
    const { result } = renderHook(() => useCandidateNames(['gh-app-1', 'gh-app-1', '']));
    await waitFor(() => expect(result.current.names.get('gh-app-1')).toBe('Ada Fixture'));
    expect(mockResolve).toHaveBeenCalledWith(ORG, ['gh-app-1'], expect.anything());
    expect(result.current.status).toBe('ok');
    expect(result.current.loading).toBe(false);
  });

  it('never calls the server for an account without the grant and reports denied', async () => {
    mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: false });
    const { result } = renderHook(() => useCandidateNames(['gh-app-1']));
    await waitFor(() => expect(result.current.status).toBe('denied'));
    expect(result.current.names.size).toBe(0);
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('asks nothing for an empty page', () => {
    const { result } = renderHook(() => useCandidateNames([]));
    expect(result.current.names.size).toBe(0);
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('stops asking once the screen that asked is gone', async () => {
    let settle: (value: unknown) => void = () => undefined;
    mockResolve.mockReturnValue(new Promise((resolve) => { settle = resolve; }));
    const { unmount } = renderHook(() => useCandidateNames(['gh-app-1']));
    await waitFor(() => expect(mockResolve).toHaveBeenCalledTimes(1));
    const signal = mockResolve.mock.calls[0][2] as AbortSignal;
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
    settle({ names: new Map(), status: 'ok' });
  });

  it('stops asking for the old ids when the ids change', async () => {
    const { rerender } = renderHook(({ ids }) => useCandidateNames(ids), { initialProps: { ids: ['gh-app-1'] } });
    await waitFor(() => expect(mockResolve).toHaveBeenCalledTimes(1));
    const first = mockResolve.mock.calls[0][2] as AbortSignal;
    rerender({ ids: ['gh-app-2'] });
    await waitFor(() => expect(mockResolve).toHaveBeenCalledTimes(2));
    expect(first.aborted).toBe(true);
    expect((mockResolve.mock.calls[1][2] as AbortSignal).aborted).toBe(false);
  });
});
