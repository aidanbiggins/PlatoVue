import { forgetStaleExampleRecord, isExampleData, readExampleDataFlag, writeExampleDataFlag } from '../exampleDataFlag';

// What the organizations select and the set_example_data call answer.
const mockAnswer: { read: () => Promise<unknown>; rpc: () => Promise<unknown>; calls: unknown[][] } = {
  read: () => Promise.resolve({ data: null, error: null }),
  rpc: () => Promise.resolve({ data: null, error: null }),
  calls: [],
};
jest.mock('../../../lib/supabase', () => {
  const client = {
    from: (table: string) => ({
      select: (cols: string) => ({
        eq: (column: string, value: string) => ({
          maybeSingle: () => { mockAnswer.calls.push(['from', table, cols, column, value]); return mockAnswer.read(); },
        }),
      }),
    }),
    rpc: (name: string, args: unknown) => { mockAnswer.calls.push(['rpc', name, args]); return mockAnswer.rpc(); },
  };
  return { supabase: client, default: client, getSupabaseClient: () => client };
});

beforeEach(() => {
  localStorage.clear();
  mockAnswer.calls = [];
  mockAnswer.read = () => Promise.resolve({ data: null, error: null });
  mockAnswer.rpc = () => Promise.resolve({ data: null, error: null });
});

describe('readExampleDataFlag', () => {
  it('reads the organization row\'s example_data_at', async () => {
    mockAnswer.read = () => Promise.resolve({ data: { example_data_at: '2026-12-20T10:00:00Z' }, error: null });
    await expect(readExampleDataFlag('org-1')).resolves.toBe(true);
    expect(mockAnswer.calls).toEqual([['from', 'organizations', 'example_data_at', 'id', 'org-1']]);
    mockAnswer.read = () => Promise.resolve({ data: { example_data_at: null }, error: null });
    await expect(readExampleDataFlag('org-1')).resolves.toBe(false);
  });

  it('cannot say (null) when the column is not there yet, the row is not visible, or the read throws', async () => {
    mockAnswer.read = () => Promise.resolve({ data: null, error: { code: '42703', message: 'column organizations.example_data_at does not exist' } });
    await expect(readExampleDataFlag('org-1')).resolves.toBeNull();
    mockAnswer.read = () => Promise.resolve({ data: null, error: null });
    await expect(readExampleDataFlag('org-1')).resolves.toBeNull();
    mockAnswer.read = () => Promise.reject(new Error('network'));
    await expect(readExampleDataFlag('org-1')).resolves.toBeNull();
    await expect(readExampleDataFlag('')).resolves.toBeNull();
  });
});

describe('writeExampleDataFlag', () => {
  it('calls set_example_data with the organization and the value', async () => {
    await expect(writeExampleDataFlag('org-1', true)).resolves.toBe('saved');
    expect(mockAnswer.calls).toEqual([['rpc', 'set_example_data', { p_org: 'org-1', p_on: true }]]);
  });

  it('is unavailable before the migration, and failed for anything else, logging the code only', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockAnswer.rpc = () => Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.set_example_data' } });
    await expect(writeExampleDataFlag('org-1', true)).resolves.toBe('unavailable');
    mockAnswer.rpc = () => Promise.resolve({ data: null, error: { code: '42501', message: 'Only organization admins can change this setting' } });
    await expect(writeExampleDataFlag('org-1', true)).resolves.toBe('failed');
    mockAnswer.rpc = () => Promise.reject(new TypeError('Failed to fetch'));
    await expect(writeExampleDataFlag('org-1', false)).resolves.toBe('failed');
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toMatch(/42501/);
    expect(logged).not.toMatch(/Only organization admins|org-1/);
    warn.mockRestore();
  });
});

describe('isExampleData', () => {
  it('is the server\'s answer when it gives one, else this browser\'s own record of a demo load', () => {
    expect(isExampleData('org-1', true)).toBe(true);
    expect(isExampleData('org-1', false)).toBe(false);
    expect(isExampleData('org-1', null)).toBe(false);
    localStorage.setItem('importSource_org-1', 'demo');
    expect(isExampleData('org-1', null)).toBe(true);
    // Another browser cleared it: the server's "no" wins over a stale record.
    expect(isExampleData('org-1', false)).toBe(false);
    localStorage.setItem('importSource_org-1', 'csv');
    expect(isExampleData('org-1', null)).toBe(false);
  });
});

describe('forgetStaleExampleRecord', () => {
  it('drops this browser\'s demo record only when the server says no example data', () => {
    localStorage.setItem('importSource_org-1', 'demo');
    forgetStaleExampleRecord('org-1', null);
    forgetStaleExampleRecord('org-1', true);
    expect(localStorage.getItem('importSource_org-1')).toBe('demo');
    forgetStaleExampleRecord('org-1', false);
    expect(localStorage.getItem('importSource_org-1')).toBeNull();
    localStorage.setItem('importSource_org-1', 'csv');
    forgetStaleExampleRecord('org-1', false);
    expect(localStorage.getItem('importSource_org-1')).toBe('csv');
  });
});
