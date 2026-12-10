import { applyFiltersToSearch, readFiltersFromSearch, isDefaultDateRange } from '../urlState';
import type { MetricFilters } from '../../types';

const NOW = new Date('2026-09-09T17:00:00');
const day = (s: string) => new Date(`${s}T00:00:00`);
const base = (over: Partial<MetricFilters> = {}): MetricFilters => ({
  dateRange: { startDate: day('2026-06-11'), endDate: day('2026-09-09') },
  useWeighted: false,
  normalizeByLoad: false,
  ...over,
});

describe('shareable filter links', () => {
  it('writes chosen filters and keeps unrelated parameters', () => {
    const qs = applyFiltersToSearch('?lens=req&id=r1', base({ businessUnits: ['BETA'], recruiterIds: ['u1', 'u2'] }), NOW);
    const p = new URLSearchParams(qs);
    expect(p.get('lens')).toBe('req');
    expect(p.get('id')).toBe('r1');
    expect(p.get('businessUnits')).toBe('BETA');
    expect(p.getAll('recruiters')).toEqual(['u1', 'u2']);
    expect(p.has('tab')).toBe(false);
  });

  it('leaves the default 90-day range out of the URL, but writes a chosen range', () => {
    expect(isDefaultDateRange(base().dateRange, NOW)).toBe(true);
    expect(applyFiltersToSearch('', base(), NOW)).toBe('');
    const chosen = base({ dateRange: { startDate: day('2026-08-10'), endDate: day('2026-09-09') } });
    const p = new URLSearchParams(applyFiltersToSearch('', chosen, NOW));
    expect(p.get('start')).toBe('2026-08-10');
    expect(p.get('end')).toBe('2026-09-09');
  });

  it('clearing a filter removes its key', () => {
    const qs = applyFiltersToSearch('?businessUnits=BETA&lens=team', base(), NOW);
    expect(new URLSearchParams(qs).has('businessUnits')).toBe(false);
    expect(new URLSearchParams(qs).get('lens')).toBe('team');
  });

  it('reads the filters a link carries', () => {
    const f = readFiltersFromSearch('?businessUnits=BETA&businessUnits=ALPHA&functions=GAMMA&start=2026-08-10&end=2026-09-09&weighted=1');
    expect(f.businessUnits).toEqual(['BETA', 'ALPHA']);
    expect(f.functions).toEqual(['GAMMA']);
    expect(f.dateRange?.startDate.getFullYear()).toBe(2026);
    expect(f.useWeighted).toBe(true);
    expect(readFiltersFromSearch('?lens=req')).toEqual({});
  });

  it('carries the cost center filter', () => {
    const f = readFiltersFromSearch(`?${applyFiltersToSearch('', base({ costCenters: ['Finance', 'Engineering - BETA'] }), NOW)}`);
    expect(f.costCenters).toEqual(['Finance', 'Engineering - BETA']);
  });

  it('a value with a comma survives the round trip as one value', () => {
    // ATS labels carry commas ("San Francisco, CA"); a refresh used to split
    // the region into "San Francisco" and "CA" and match nothing.
    const qs = applyFiltersToSearch('', base({ regions: ['San Francisco, CA', 'Lakeside, OR'], businessUnits: ['BETA'] }), NOW);
    const f = readFiltersFromSearch(`?${qs}`);
    expect(f.regions).toEqual(['San Francisco, CA', 'Lakeside, OR']);
    expect(f.businessUnits).toEqual(['BETA']);
    // Rewriting the same filters over the existing query keeps one copy of each value.
    const again = readFiltersFromSearch(`?${applyFiltersToSearch(`?${qs}`, base({ regions: ['San Francisco, CA'] }), NOW)}`);
    expect(again.regions).toEqual(['San Francisco, CA']);
  });
});

describe('dates in the address name whole days', () => {
  it('reads the end date to the end of that day, so a hire later that day is inside the range', () => {
    const { dateRange } = readFiltersFromSearch('?start=2026-01-01&end=2026-09-28');
    expect(dateRange!.startDate).toEqual(new Date(2026, 0, 1));
    expect(dateRange!.endDate).toEqual(new Date(2026, 8, 28, 23, 59, 59, 999));
    const hireAt3pm = new Date(2026, 8, 28, 15, 28);
    expect(hireAt3pm <= dateRange!.endDate).toBe(true);
  });
});
