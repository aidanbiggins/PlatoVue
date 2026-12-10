import { loadOrgStructure } from '../orgStructureService';

const mockRpc = jest.fn();
jest.mock('../../../lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
jest.mock('../boundedQuery', () => ({ boundedQuery: (query: Promise<unknown>) => query }));

it.each(['PGRST202', 'PGRST205', '42P01', '42883'])('identifies missing database installation instead of blaming match gaps: %s', async code => {
  mockRpc.mockResolvedValue({ data: null, error: { code } });
  await expect(loadOrgStructure('org')).rejects.toThrow('migration 064');
});

it('distinguishes no published version from a failed schema read', async () => {
  mockRpc.mockResolvedValue({ data: null, error: null });
  await expect(loadOrgStructure('org')).resolves.toBeNull();
});

it('gives an access-specific explanation when sign-in is rejected', async () => {
  mockRpc.mockResolvedValue({ data: null, error: { code: '42501' } });
  await expect(loadOrgStructure('org')).rejects.toThrow('current sign-in');
});
