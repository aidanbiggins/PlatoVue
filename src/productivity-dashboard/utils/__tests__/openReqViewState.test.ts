import { createOpenReqViewSearch, openReqDimensionsEqual, readOpenReqSharedFilters } from '../openReqViewState';
import type { MetricFilters } from '../../types';

const filters: MetricFilters = { dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-09-12') }, useWeighted: false, normalizeByLoad: false };

it('encodes dimension filters and preserves hierarchy, search and view', () => {
  const search = createOpenReqViewSearch('?orgRoot=leader&orgDepth=direct&reqSearch=Engineer&view=data', { ...filters, regions: ['San Francisco, CA'], hiringManagerIds: ['account-1', 'account-2'] }, 'workspace-a');
  const parsed = readOpenReqSharedFilters(search, 'workspace-a');
  expect(parsed?.regions).toEqual(['San Francisco, CA']);
  expect(parsed?.hiringManagerIds).toEqual(['account-1', 'account-2']);
  expect(new URLSearchParams(search).get('orgRoot')).toBe('leader');
  expect(new URLSearchParams(search).get('view')).toBe('data');
});

it('explicitly clears dimensions absent from a shared view without changing date/source settings', () => {
  const incoming = readOpenReqSharedFilters(createOpenReqViewSearch('', filters, 'workspace-a'), 'workspace-a');
  expect(incoming?.functions).toEqual([]);
  expect(incoming?.recruiterIds).toEqual([]);
  expect(incoming?.dateRange).toBeUndefined();
  expect(incoming?.sources).toBeUndefined();
  expect(openReqDimensionsEqual({ ...filters, functions: ['Old filter'] }, incoming!)).toBe(false);
  expect(openReqDimensionsEqual(filters, incoming!)).toBe(true);
});

it.each(['?reqView=2&workspace=workspace-a', '?reqView=1', '?reqView=1&workspace=workspace-b', '?workspace=workspace-a'])('refuses unsupported, unscoped or other-workspace links: %s', search => {
  expect(readOpenReqSharedFilters(search, 'workspace-a')).toBeNull();
});

it('does not create or apply a workspace-less shared view', () => {
  expect(() => createOpenReqViewSearch('', filters, '')).toThrow();
  expect(readOpenReqSharedFilters('?reqView=1&workspace=workspace-a', undefined)).toBeNull();
});

it('does not copy unrelated tokens or callback parameters into a shared view', () => {
  const params = new URLSearchParams(createOpenReqViewSearch('?token=private&code=callback&orgRoot=leader', filters, 'workspace-a'));
  expect(params.has('token')).toBe(false);
  expect(params.has('code')).toBe(false);
  expect(params.get('orgRoot')).toBe('leader');
});

it('preserves the pipeline metric when sharing a comparison', () => {
  const params = new URLSearchParams(createOpenReqViewSearch('?pipeline=conversion', filters, 'workspace-a'));
  expect(params.get('pipeline')).toBe('conversion');
});

it('preserves the explicit review-queue inclusion in a shared view', () => {
  const params = new URLSearchParams(createOpenReqViewSearch('?reviewQueues=1', filters, 'workspace-a'));
  expect(params.get('reviewQueues')).toBe('1');
  expect(new URLSearchParams(createOpenReqViewSearch('', filters, 'workspace-a')).has('reviewQueues')).toBe(false);
});
