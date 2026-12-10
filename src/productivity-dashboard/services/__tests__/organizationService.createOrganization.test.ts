/**
 * createOrganization: one path (the create_organization RPC, which since
 * migration 104 creates the organization for the caller only), no direct
 * insert fallback, and no name, email or user id in the logs.
 */
import { createOrganization } from '../organizationService';

jest.mock('../../../lib/supabase', () => {
  const stub = {
    rpc: (...args: unknown[]) => (global as any).__mockRpc(...args), // eslint-disable-line @typescript-eslint/no-explicit-any
    from: (...args: unknown[]) => (global as any).__mockFrom(...args), // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  return { __esModule: true, default: stub, supabase: stub };
});

type Result = { data: unknown; error: { message: string; code?: string } | null };

function orgReader(results: Result[]) {
  const calls: Array<{ table: string; op: string }> = [];
  const from = (table: string) => {
    let op = 'select';
    const b: Record<string, unknown> = {
      select: () => b,
      insert: () => { op = 'insert'; return b; },
      eq: () => b,
      single: () => { calls.push({ table, op }); return Promise.resolve(results.shift() ?? { data: null, error: { message: 'none' } }); },
    };
    return b;
  };
  return { from, calls };
}

const USER = '20000000-0000-0000-0000-000000000001';
const ORG = { id: 'org-new', name: 'Acme Recruiting', slug: 'acme-recruiting-x', created_by: USER };

let rpc: jest.Mock;
let reader: ReturnType<typeof orgReader>;

beforeEach(() => {
  rpc = jest.fn();
  reader = orgReader([]);
  (global as any).__mockRpc = rpc; // eslint-disable-line @typescript-eslint/no-explicit-any
  (global as any).__mockFrom = (table: string) => reader.from(table); // eslint-disable-line @typescript-eslint/no-explicit-any
});

describe('createOrganization', () => {
  it('creates the organization through the RPC for the signed-in user and returns it', async () => {
    rpc.mockResolvedValue({ data: 'org-new', error: null });
    reader = orgReader([{ data: ORG, error: null }]);
    const org = await createOrganization({ name: 'Acme Recruiting' }, USER);

    expect(org).toEqual(ORG);
    expect(rpc).toHaveBeenCalledTimes(1);
    const [fn, args] = rpc.mock.calls[0];
    expect(fn).toBe('create_organization');
    expect(args.org_name).toBe('Acme Recruiting');
    expect(args.creator_id).toBe(USER);
    expect(args.org_slug).toMatch(/^acme-recruiting-[a-z0-9]+$/);
    expect(reader.calls).toEqual([{ table: 'organizations', op: 'select' }]);
  });

  it('never falls back to inserting the organization directly when the RPC fails', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'permission denied for function create_organization', code: '42501' } });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(createOrganization({ name: 'Acme Recruiting' }, USER)).rejects.toThrow(/permission denied/);
    expect(reader.calls).toEqual([]);
  });

  it('refuses without a signed-in user', async () => {
    await expect(createOrganization({ name: 'Acme' }, '')).rejects.toThrow(/Not authenticated/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('hands back what it knows when the new organization is not readable yet', async () => {
    rpc.mockResolvedValue({ data: 'org-new', error: null });
    reader = orgReader([
      { data: null, error: { message: 'not found' } },
      { data: null, error: { message: 'not found' } },
      { data: null, error: { message: 'not found' } },
    ]);
    const org = await createOrganization({ name: 'Acme Recruiting' }, USER);
    expect(org).toMatchObject({ id: 'org-new', name: 'Acme Recruiting', created_by: USER });
    expect(reader.calls).toHaveLength(3);
  });

  it('logs no organization name or user id', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    rpc.mockResolvedValueOnce({ data: 'org-new', error: null });
    reader = orgReader([{ data: ORG, error: null }]);
    await createOrganization({ name: 'Acme Recruiting' }, USER);
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom', code: 'XX000' } });
    await expect(createOrganization({ name: 'Acme Recruiting' }, USER)).rejects.toThrow();
    const logged = [...log.mock.calls, ...error.mock.calls, ...warn.mock.calls].flat().map((v) => JSON.stringify(v)).join(' ');
    expect(logged).not.toContain('Acme');
    expect(logged).not.toContain(USER);
  });
});
