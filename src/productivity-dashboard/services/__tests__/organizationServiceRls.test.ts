/**
 * organizationService — RLS-shaped regression tests.
 *
 * Two classes of bug are covered:
 *
 * 1. acceptInvite used to read organization_invites before calling the RPC.
 *    org_invites_select (migration 043) is member-scoped, so the invitee — who
 *    is by definition not a member yet — read nothing back and every genuine
 *    acceptance died with "Invite not found or expired", then fell back to a
 *    direct organization_members INSERT that RLS also blocks.
 *
 * 2. Membership/invite writes had no .select(). RLS refuses a write by matching
 *    zero rows rather than raising, so the client saw success and the UI said
 *    "Member removed" while the server had done nothing.
 */

import {
  acceptInvite,
  updateMemberRole,
  removeMember,
  deleteInvite,
  updateOrganization,
} from '../organizationService';

const mockRpc = jest.fn();
const mockFrom = jest.fn();

jest.mock('../../../lib/supabase', () => {
  const stub = {
    rpc: (...args: any[]) => (global as any).__mockRpc(...args),
    from: (...args: any[]) => (global as any).__mockFrom(...args),
  };
  return {
    __esModule: true,
    default: stub,
    supabase: stub,
    getSupabaseClient: () => stub,
    isLocalhost: false,
    ALLOW_SERVICE_ROLE: false,
  };
});

/**
 * Minimal PostgREST query-builder double: every chained method returns the
 * builder, and awaiting it resolves to `result`.
 */
function builder(result: any) {
  const b: any = {
    select: jest.fn(() => b),
    insert: jest.fn(() => b),
    update: jest.fn(() => b),
    delete: jest.fn(() => b),
    eq: jest.fn(() => b),
    is: jest.fn(() => b),
    gt: jest.fn(() => b),
    single: jest.fn(() => Promise.resolve(result)),
    maybeSingle: jest.fn(() => Promise.resolve(result)),
    then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
  };
  return b;
}

beforeEach(() => {
  (global as any).__mockRpc = mockRpc;
  (global as any).__mockFrom = mockFrom;
  mockRpc.mockReset();
  mockFrom.mockReset();
});

describe('acceptInvite', () => {
  const membership = {
    id: 'membership-1',
    organization_id: 'org-1',
    organization: { id: 'org-1', name: 'Contoso', slug: 'contoso', created_at: '', created_by: null, deleted_at: null },
    user_id: 'user-1',
    role: 'member' as const,
    created_at: '2026-09-01T00:00:00Z',
  };

  it('calls the RPC without reading organization_invites first', async () => {
    mockRpc.mockResolvedValue({ data: 'membership-1', error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'organization_members') return builder({ data: [membership], error: null });
      throw new Error(`unexpected table read: ${table}`);
    });

    const result = await acceptInvite('tok-abc', 'user-1');

    expect(mockRpc).toHaveBeenCalledWith('accept_organization_invite', {
      invite_token: 'tok-abc',
      accepting_user_id: 'user-1',
    });
    // The only table touched is the post-accept membership read.
    expect(mockFrom.mock.calls.map(c => c[0])).toEqual(['organization_members']);
    expect(mockFrom).not.toHaveBeenCalledWith('organization_invites');
    expect(result.id).toBe('membership-1');
  });

  it('rethrows the RPC message so the UI can show the real reason', async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: 'You are already a member of this organization' },
    });

    await expect(acceptInvite('tok-abc', 'user-1')).rejects.toThrow(
      'You are already a member of this organization'
    );
  });

  it('never falls back to a direct organization_members insert when the RPC fails', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Invite not found or expired' } });

    await expect(acceptInvite('tok-abc', 'user-1')).rejects.toThrow('Invite not found or expired');
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

describe('membership and invite writes surface RLS refusals', () => {
  it.each([
    ['updateMemberRole', () => updateMemberRole('m-1', 'admin'), 'organization_members',
      'You do not have permission to change members of this organization.'],
    ['removeMember', () => removeMember('m-1'), 'organization_members',
      'You do not have permission to change members of this organization.'],
    ['deleteInvite', () => deleteInvite('i-1'), 'organization_invites',
      'You do not have permission to change invites for this organization.'],
  ])('%s throws when RLS matches zero rows', async (_name, run, table, message) => {
    const b = builder({ data: [], error: null });
    mockFrom.mockImplementation((t: string) => (t === table ? b : builder({ data: [], error: null })));

    await expect(run()).rejects.toThrow(message as string);
    // The refusal is only detectable because the write asks for rows back.
    expect(b.select).toHaveBeenCalledWith('id');
  });

  it.each([
    ['updateMemberRole', () => updateMemberRole('m-1', 'admin')],
    ['removeMember', () => removeMember('m-1')],
    ['deleteInvite', () => deleteInvite('i-1')],
  ])('%s resolves when the server returns the affected row', async (_name, run) => {
    mockFrom.mockImplementation(() => builder({ data: [{ id: 'm-1' }], error: null }));
    await expect(run()).resolves.toBeUndefined();
  });
});

describe('updateOrganization (rename) surfaces RLS refusals', () => {
  it('throws the org refusal message when the update matches zero rows', async () => {
    const b = builder({ data: [], error: null });
    mockFrom.mockImplementation(() => b);

    await expect(updateOrganization('org-1', { name: 'New Name' })).rejects.toThrow(
      'You do not have permission to change this organization.'
    );
    // .single() used to turn the refusal into PGRST116 ("JSON object requested,
    // multiple (or no) rows returned"), which the settings banner showed verbatim.
    expect(b.single).not.toHaveBeenCalled();
  });

  it('returns the updated organization when the server accepts the write', async () => {
    mockFrom.mockImplementation(() =>
      builder({ data: [{ id: 'org-1', name: 'New Name', slug: 'new-name' }], error: null })
    );
    await expect(updateOrganization('org-1', { name: 'New Name' })).resolves.toMatchObject({
      id: 'org-1',
      name: 'New Name',
    });
  });
});
