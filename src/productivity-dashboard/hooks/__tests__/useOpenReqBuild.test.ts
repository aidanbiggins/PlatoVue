/**
 * A page showing a build keeps it on screen through a rebuild unless what it
 * was asked for changed. Scopes are values: the same selection handed out
 * again as a new object is the same scope.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { endOfDay, subDays, startOfDay } from 'date-fns';
import { useLeaderViewBuild, useOpenReqStatusBuild } from '../useOpenReqBuild';
import { buildLeaderViewInWorker, buildOpenReqStatusInWorker } from '../../services/openReqBuildClient';
import { rowsScopeKey } from '../../services/sourceFilter';
import { markRolled } from '../../utils/filterValues';
import type { MetricFilters } from '../../types/metrics';

jest.mock('../../services/openReqBuildClient', () => ({ buildOpenReqStatusInWorker: jest.fn(), buildLeaderViewInWorker: jest.fn() }));

const originalEnvironment = process.env.NODE_ENV;
beforeEach(() => { Object.assign(process.env, { NODE_ENV: 'production' }); });
afterEach(() => { Object.assign(process.env, { NODE_ENV: originalEnvironment }); });

const rows = () => ({ requisitions: [{ req_id: 'R1' } as any], candidates: [], events: [], users: [] });
const config = {} as any;
const cutoff = new Date(2026, 10, 16, 9);
const never = () => new Promise<null>(() => {});

describe('useOpenReqStatusBuild', () => {
  it('keeps the shown build through a sync when the scope holds the same values', async () => {
    const first = { inventory: [], pipelineEvidence: {} } as any;
    (buildOpenReqStatusInWorker as jest.Mock).mockResolvedValueOnce(first).mockImplementationOnce(never);
    const filters: MetricFilters = { dateRange: { startDate: new Date(2026, 7, 18), endDate: endOfDay(cutoff) }, hiringManagerIds: ['hm-1'], useWeighted: false, normalizeByLoad: false };
    const { result, rerender } = renderHook(({ data, scope }) => useOpenReqStatusBuild(data, config, cutoff, scope), {
      initialProps: { data: rows(), scope: rowsScopeKey(filters, 1) },
    });
    await waitFor(() => expect(result.current.build).toBe(first));
    // New rows from a sync, and the filters handed out again with the same values.
    rerender({ data: rows(), scope: rowsScopeKey({ ...filters, hiringManagerIds: ['hm-1', 'hm-2'] }, 1) });
    expect(result.current.build).toBe(first);
    expect(result.current.refreshing).toBe(true);
  });

  it('drops the shown build when the source filter or the dataset changes', async () => {
    const first = { inventory: [], pipelineEvidence: {} } as any;
    (buildOpenReqStatusInWorker as jest.Mock).mockResolvedValueOnce(first).mockImplementation(never);
    const { result, rerender } = renderHook(({ data, scope }) => useOpenReqStatusBuild(data, config, cutoff, scope), {
      initialProps: { data: rows(), scope: rowsScopeKey({}, 1) },
    });
    await waitFor(() => expect(result.current.build).toBe(first));
    rerender({ data: rows(), scope: rowsScopeKey({ sources: ['Referral'] }, 1) });
    expect(result.current.build).toBeNull();
    rerender({ data: rows(), scope: rowsScopeKey({}, 2) });
    expect(result.current.build).toBeNull();
  });
});

describe('useLeaderViewBuild', () => {
  const now = new Date();
  const yesterdays = { startDate: startOfDay(subDays(now, 91)), endDate: endOfDay(subDays(now, 1)) };
  const todays = { startDate: startOfDay(subDays(now, 90)), endDate: endOfDay(now) };
  markRolled(todays, yesterdays);
  const filters = (dateRange: MetricFilters['dateRange']): MetricFilters => ({ dateRange, hiringManagerIds: ['hm-1'], useWeighted: false, normalizeByLoad: false });
  const input = (f: MetricFilters, data = rows()) => ({ ...data, config, filters: f, structure: null, rootId: null, depth: 'all' as const, asOf: cutoff, mask: (v: string) => v, isMasked: false });

  it('keeps the pack up when the filters come back with the same values or the range rolls to today', async () => {
    const pack = { scope: { label: 'Whole workspace' } } as any;
    (buildLeaderViewInWorker as jest.Mock).mockResolvedValueOnce(pack).mockImplementation(never);
    const { result, rerender } = renderHook(({ value }) => useLeaderViewBuild(value), { initialProps: { value: input(filters(yesterdays)) } });
    await waitFor(() => expect(result.current.pack).toBe(pack));
    rerender({ value: input(filters({ ...yesterdays })) });
    expect(result.current.pack).toBe(pack);
    rerender({ value: input(filters(todays)) });
    expect(result.current.pack).toBe(pack);
    expect(result.current.refreshing).toBe(true);
  });

  it('shows no pack under a range picked by hand or another hiring manager', async () => {
    const pack = { scope: { label: 'Whole workspace' } } as any;
    (buildLeaderViewInWorker as jest.Mock).mockResolvedValueOnce(pack).mockImplementation(never);
    const { result, rerender } = renderHook(({ value }) => useLeaderViewBuild(value), { initialProps: { value: input(filters(yesterdays)) } });
    await waitFor(() => expect(result.current.pack).toBe(pack));
    rerender({ value: input(filters({ startDate: startOfDay(subDays(now, 30)), endDate: endOfDay(now) })) });
    expect(result.current.pack).toBeNull();
    rerender({ value: input(filters({ ...todays })) });
    expect(result.current.pack).toBeNull();
    rerender({ value: input({ ...filters(yesterdays), hiringManagerIds: ['hm-2'] }) });
    expect(result.current.pack).toBeNull();
  });
});
