import { act, renderHook, waitFor } from '@testing-library/react';
import { useOrgStructure } from '../useOrgStructure';
import { loadOrgStructure, publishOrgStructure } from '../../services/orgStructureService';
import type { OrgStructurePayload, OrgStructureVersion } from '../../types/orgStructure';

let mockOrgId = 'workspace-a';
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: mockOrgId } }) }));
jest.mock('../../services/orgStructureService', () => ({ loadOrgStructure: jest.fn(), publishOrgStructure: jest.fn() }));

const payload = { schemaVersion: 1, asOf: '2026-09-12', sourceName: 'Synthetic', nodes: [], matches: {} } as OrgStructurePayload;
const version = (revision: number): OrgStructureVersion => ({ revision, payload, published_at: '2026-09-12T12:00:00Z', published_by: 'test-admin' });
function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>(complete => { resolve = complete; });
  return { promise, resolve };
}

beforeEach(() => { mockOrgId = 'workspace-a'; jest.resetAllMocks(); });

it('does not expose a previous workspace result when a late request finishes', async () => {
  const first = deferred<OrgStructureVersion>();
  (loadOrgStructure as jest.Mock).mockImplementation(orgId => orgId === 'workspace-a' ? first.promise : Promise.resolve(version(2)));
  const { result, rerender } = renderHook(() => useOrgStructure());
  mockOrgId = 'workspace-b';
  rerender();
  await waitFor(() => expect(result.current.version?.revision).toBe(2));
  await act(async () => { first.resolve(version(1)); await first.promise; });
  expect(result.current.orgId).toBe('workspace-b');
  expect(result.current.version?.revision).toBe(2);
});

it('rejects duplicate publication even when clicked twice in the same render', async () => {
  (loadOrgStructure as jest.Mock).mockResolvedValue(version(1));
  const publication = deferred<OrgStructureVersion>();
  (publishOrgStructure as jest.Mock).mockReturnValue(publication.promise);
  const { result } = renderHook(() => useOrgStructure());
  await waitFor(() => expect(result.current.loading).toBe(false));
  let pending!: Promise<OrgStructureVersion>;
  await act(async () => {
    pending = result.current.save(payload);
    await expect(result.current.save(payload)).rejects.toThrow(/Reload/);
  });
  expect(publishOrgStructure).toHaveBeenCalledTimes(1);
  await act(async () => { publication.resolve(version(2)); await pending; });
  expect(result.current.version?.revision).toBe(2);
  expect(result.current.saving).toBe(false);
});

it('does not install a publication response into a different workspace', async () => {
  (loadOrgStructure as jest.Mock).mockResolvedValue(version(1));
  const publication = deferred<OrgStructureVersion>();
  (publishOrgStructure as jest.Mock).mockReturnValue(publication.promise);
  const { result, rerender } = renderHook(() => useOrgStructure());
  await waitFor(() => expect(result.current.loading).toBe(false));
  let pending!: Promise<OrgStructureVersion>;
  act(() => { pending = result.current.save(payload); });
  const rejection = expect(pending).rejects.toThrow(/Workspace changed/);
  mockOrgId = 'workspace-b'; rerender();
  await act(async () => { publication.resolve(version(2)); await rejection; });
  expect(result.current.version?.revision).toBe(1);
});

it('keeps failed loads explicit and supports a clean retry', async () => {
  (loadOrgStructure as jest.Mock).mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(version(2));
  const { result } = renderHook(() => useOrgStructure());
  await waitFor(() => expect(result.current.error).toBe('Offline'));
  await expect(result.current.save(payload)).rejects.toThrow(/Reload/);
  await act(async () => { await result.current.reload(); });
  expect(result.current.error).toBeNull();
  expect(result.current.version?.revision).toBe(2);
});
