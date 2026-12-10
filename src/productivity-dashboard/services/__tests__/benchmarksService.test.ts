import {
  getBenchmarkCohort,
  getBenchmarksOptIn,
  getOwnBenchmarkRows,
  listInternalBenchmarkRows,
  setBenchmarksOptIn,
} from '../benchmarksService';

const mockRpc = jest.fn();
const mockFrom = jest.fn();

jest.mock('../../../lib/supabase', () => ({
  supabase: { rpc: (...a: any[]) => mockRpc(...a), from: (...a: any[]) => mockFrom(...a) },
}));


beforeEach(() => { mockRpc.mockReset(); mockFrom.mockReset(); });

describe('listInternalBenchmarkRows', () => {
  it('calls the audited function and keeps null as null', async () => {
    mockRpc.mockResolvedValue({
      data: [
        { organization_id: 'a', organization_name: 'Alpha', metric_key: 'ttf_days', period: 'trailing_90d', value: '41.5', sample_size: 8, computed_at: '2026-10-08T02:10:00Z' },
        { organization_id: 'a', organization_name: 'Alpha', metric_key: 'offer_accept_rate', period: 'trailing_90d', value: null, sample_size: 2, computed_at: '2026-10-08T02:10:00Z' },
        { organization_id: 'a', organization_name: 'Alpha', metric_key: 'unknown_metric', period: 'trailing_90d', value: 1, sample_size: 1, computed_at: '2026-10-08T02:10:00Z' },
      ],
      error: null,
    });
    const rows = await listInternalBenchmarkRows();
    expect(mockRpc).toHaveBeenCalledWith('benchmark_internal_rows');
    expect(rows).toHaveLength(2);
    expect(rows[0].value).toBe(41.5);
    expect(rows[1].value).toBeNull();
    expect(rows[1].sample_size).toBe(2);
  });

  it('raises the server refusal', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Only super admins can compare organizations' } });
    await expect(listInternalBenchmarkRows()).rejects.toEqual({ message: 'Only super admins can compare organizations' });
  });
});

describe('getBenchmarkCohort', () => {
  it('passes the metric and period and returns a shown cohort', async () => {
    mockRpc.mockResolvedValue({ data: { organizations: 6, median: 33, p25: 28, p75: 40, suppressed: false, reason: null, as_of: '2026-10-08T03:00:00Z' }, error: null });
    const cohort = await getBenchmarkCohort('ttf_days', 'trailing_90d');
    expect(mockRpc).toHaveBeenCalledWith('benchmark_cohort', { p_metric: 'ttf_days', p_period: 'trailing_90d' });
    expect(cohort).toMatchObject({ metric_key: 'ttf_days', period: 'trailing_90d', organizations: 6, median: 33, suppressed: false, reason: null });
  });

  it('keeps a suppressed cohort suppressed with its reason and no median', async () => {
    mockRpc.mockResolvedValue({ data: { organizations: 3, median: null, p25: null, p75: null, suppressed: true, reason: 'too_few_organizations', as_of: null }, error: null });
    const cohort = await getBenchmarkCohort('offer_accept_rate', 'trailing_365d');
    expect(cohort).toMatchObject({ suppressed: true, reason: 'too_few_organizations', median: null, organizations: 3 });
  });

  it('treats an unreadable answer as suppressed, never as a number', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null });
    const cohort = await getBenchmarkCohort('ttf_days', 'trailing_90d');
    expect(cohort.suppressed).toBe(true);
    expect(cohort.median).toBeNull();
  });
});

describe('getOwnBenchmarkRows', () => {
  it('keeps the newest row for each metric and period', async () => {
    const order = jest.fn().mockResolvedValue({
      data: [
        { organization_id: 'o', metric_key: 'ttf_days', period: 'trailing_90d', value: 40, sample_size: 9, computed_at: '2026-10-08T02:10:00Z', computed_on: '2026-10-08' },
        { organization_id: 'o', metric_key: 'ttf_days', period: 'trailing_90d', value: 50, sample_size: 7, computed_at: '2026-10-07T02:10:00Z', computed_on: '2026-10-07' },
        { organization_id: 'o', metric_key: 'ttf_days', period: 'trailing_365d', value: null, sample_size: 0, computed_at: '2026-10-08T02:10:00Z', computed_on: '2026-10-08' },
      ],
      error: null,
    });
    const eq = jest.fn().mockReturnValue({ order });
    const select = jest.fn().mockReturnValue({ eq });
    mockFrom.mockReturnValue({ select });
    const rows = await getOwnBenchmarkRows('o');
    expect(mockFrom).toHaveBeenCalledWith('benchmark_snapshots');
    expect(eq).toHaveBeenCalledWith('organization_id', 'o');
    expect(rows).toHaveLength(2);
    expect(rows.find(r => r.period === 'trailing_90d')?.value).toBe(40);
    expect(rows.find(r => r.period === 'trailing_365d')?.value).toBeNull();
  });
});

describe('opt in', () => {
  it('calls the admin function with the org and flag', async () => {
    mockRpc.mockResolvedValue({ error: null });
    await setBenchmarksOptIn('o', true);
    expect(mockRpc).toHaveBeenCalledWith('set_benchmarks_opt_in', { p_org: 'o', p_enabled: true });
  });

  it('raises a refusal', async () => {
    mockRpc.mockResolvedValue({ error: { message: 'Only organization admins can change benchmark sharing' } });
    await expect(setBenchmarksOptIn('o', false)).rejects.toEqual({ message: 'Only organization admins can change benchmark sharing' });
  });

  const readBack = (result: { data?: any; error?: any }) => {
    const maybeSingle = jest.fn().mockResolvedValue({ data: null, error: null, ...result });
    mockFrom.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle }) }) });
  };

  it('reads the flag, and reads off when the column is absent', async () => {
    readBack({ data: { benchmarks_opt_in: true } });
    await expect(getBenchmarksOptIn('o')).resolves.toBe(true);
    readBack({ error: { code: '42703', message: 'column does not exist' } });
    await expect(getBenchmarksOptIn('o')).resolves.toBe(false);
  });
});
