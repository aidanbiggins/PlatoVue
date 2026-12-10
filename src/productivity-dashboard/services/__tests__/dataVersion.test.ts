/**
 * dataVersion — the three fingerprints that decide whether last visit's rows
 * and numbers are safe to paint.
 *
 * The rule they encode: a snapshot may only be shown when this build produced
 * it with this config, and its numbers only when the filters also match.
 */

import {
  parseBuildId,
  getBuildId,
  resetBuildIdCache,
  stableStringify,
  configFingerprint,
  filtersFingerprint,
  makeDataVersion,
  makeMetricsVersion,
  dataVersionSuffix,
  isDataVersionCompatible,
  syncMarkOf,
} from '../dataVersion';
import { DEFAULT_CONFIG } from '../../types/config';
import type { DashboardConfig } from '../../types/config';
import type { MetricFilters } from '../../types/metrics';

const filters = (overrides: Partial<MetricFilters> = {}): MetricFilters => ({
  dateRange: { startDate: new Date('2026-06-01T09:15:00Z'), endDate: new Date('2026-09-09T18:42:11Z') },
  useWeighted: false,
  normalizeByLoad: false,
  ...overrides,
});

describe('parseBuildId', () => {
  it('reads the content hash out of the main bundle name', () => {
    expect(parseBuildId([
      'https://app.platovue.com/static/js/453.9c1f2ab3.chunk.js',
      'https://app.platovue.com/static/js/main.7f3a91cd.js',
    ])).toBe('7f3a91cd');
  });

  it('is "dev" when no main bundle is on the page', () => {
    expect(parseBuildId([])).toBe('dev');
    expect(parseBuildId(['https://cdn.example.com/analytics.js'])).toBe('dev');
  });
});

describe('getBuildId', () => {
  beforeEach(() => resetBuildIdCache());
  afterAll(() => resetBuildIdCache());

  it('falls back to "dev" under Jest, and memoises the answer', () => {
    const first = getBuildId();
    expect(first).toBe('dev');
    expect(getBuildId()).toBe(first);
  });
});

describe('stableStringify', () => {
  it('does not depend on key order', () => {
    expect(stableStringify({ a: 1, b: { c: 2, d: 3 } }))
      .toBe(stableStringify({ b: { d: 3, c: 2 }, a: 1 }));
  });

  it('keeps array order — a list is not a set', () => {
    expect(stableStringify([1, 2])).not.toBe(stableStringify([2, 1]));
  });

  it('serialises Dates as ISO strings and drops undefined members', () => {
    expect(stableStringify({ d: new Date('2026-01-02T03:04:05.000Z'), gone: undefined }))
      .toBe('{"d":"2026-01-02T03:04:05.000Z"}');
  });
});

describe('configFingerprint', () => {
  it('changes when an admin maps an interview step, and not for an empty mapping', () => {
    const steps = { 'video interview': { milestone: 'ONSITE' as const, decidedAt: '2026-10-11T00:00:00Z' } };
    expect(configFingerprint({ ...DEFAULT_CONFIG, interviewSteps: {} })).toBe(configFingerprint(DEFAULT_CONFIG));
    expect(configFingerprint({ ...DEFAULT_CONFIG, interviewSteps: steps })).not.toBe(configFingerprint(DEFAULT_CONFIG));
    expect(configFingerprint({ ...DEFAULT_CONFIG, interviewSteps: { 'video interview': { ...steps['video interview'], milestone: 'FINAL' } } }))
      .not.toBe(configFingerprint({ ...DEFAULT_CONFIG, interviewSteps: steps }));
  });
  it('invalidates computed results when shared response targets change', () => {
    expect(configFingerprint({ ...DEFAULT_CONFIG, slaPolicies: [] })).not.toBe(configFingerprint(DEFAULT_CONFIG));
    // The scorecard-only interviews switch changes every held number, so it changes the fingerprint.
    expect(configFingerprint({ ...DEFAULT_CONFIG, countScorecardOnlyInterviews: false })).not.toBe(configFingerprint(DEFAULT_CONFIG));
    expect(configFingerprint({ ...DEFAULT_CONFIG, countScorecardOnlyInterviews: true })).toBe(configFingerprint(DEFAULT_CONFIG));
    // A saved config does not rebuild the data version, so the metrics version carries the switch and the zone itself.
    const v = 'sync-1|cfg';
    expect(makeMetricsVersion(v, null, { ...DEFAULT_CONFIG, countScorecardOnlyInterviews: false })).not.toBe(makeMetricsVersion(v, null, DEFAULT_CONFIG));
    expect(makeMetricsVersion(v, null, { ...DEFAULT_CONFIG, timezone: 'America/Los_Angeles' })).not.toBe(makeMetricsVersion(v, null, DEFAULT_CONFIG));
    expect(makeMetricsVersion(v, null, { ...DEFAULT_CONFIG, countScorecardOnlyInterviews: true })).toBe(makeMetricsVersion(v, null, DEFAULT_CONFIG));
  });
  it('is stable across key order', () => {
    const a = { ...DEFAULT_CONFIG } as DashboardConfig;
    const reordered = Object.fromEntries(
      Object.entries(DEFAULT_CONFIG).reverse()
    ) as unknown as DashboardConfig;
    expect(configFingerprint(reordered)).toBe(configFingerprint(a));
  });

  it('ignores bookkeeping — `lastUpdated` is `new Date()` at module load, so a fingerprint that included it could never repeat across visits', () => {
    const later: DashboardConfig = {
      ...DEFAULT_CONFIG,
      lastUpdated: new Date('2030-01-01T00:00:00Z'),
      lastUpdatedBy: 'someone-else',
      version: '99',
    };
    expect(configFingerprint(later)).toBe(configFingerprint(DEFAULT_CONFIG));
  });

  it('changes when a mapping that changes the numbers changes', () => {
    const edited: DashboardConfig = {
      ...DEFAULT_CONFIG,
      thresholds: { ...DEFAULT_CONFIG.thresholds, ...( { stalledReqDays: 999 } as any) },
    };
    expect(configFingerprint(edited)).not.toBe(configFingerprint(DEFAULT_CONFIG));
  });
});

describe('filtersFingerprint', () => {
  it('keys the window to the UTC day, so the same day repeats across visits', () => {
    const morning = filters();
    const evening = filters({
      dateRange: { startDate: new Date('2026-06-01T23:59:59Z'), endDate: new Date('2026-09-09T00:00:01Z') },
    });
    expect(filtersFingerprint(evening)).toBe(filtersFingerprint(morning));
  });

  it('changes when the window moves to another day', () => {
    const next = filters({
      dateRange: { startDate: new Date('2026-06-02T09:15:00Z'), endDate: new Date('2026-09-09T18:42:11Z') },
    });
    expect(filtersFingerprint(next)).not.toBe(filtersFingerprint(filters()));
  });

  it('does not depend on the order ids were selected in', () => {
    const a = filters({ recruiterIds: ['u2', 'u1'], businessUnits: ['BETA', 'ALPHA'] });
    const b = filters({ recruiterIds: ['u1', 'u2'], businessUnits: ['ALPHA', 'BETA'] });
    expect(filtersFingerprint(a)).toBe(filtersFingerprint(b));
  });

  it('distinguishes "no filter" from "an empty selection"', () => {
    expect(filtersFingerprint(filters({ recruiterIds: [] })))
      .not.toBe(filtersFingerprint(filters()));
  });

  it('changes when a different dimension is filtered', () => {
    expect(filtersFingerprint(filters({ levels: ['L5'] })))
      .not.toBe(filtersFingerprint(filters({ regions: ['L5'] })));
  });
});

describe('version composition', () => {
  const MARK = '2026-09-09T18:18:00.123456+00:00';

  it('composes syncMark, config and build into the data version', () => {
    const v = makeDataVersion(MARK, DEFAULT_CONFIG, 'abc123');
    expect(v).toBe(`${MARK}|${configFingerprint(DEFAULT_CONFIG)}|abc123`);
    expect(syncMarkOf(v)).toBe(MARK);
  });

  it('composes the metrics version from the data version and the filters', () => {
    const dv = makeDataVersion(MARK, DEFAULT_CONFIG, 'abc123');
    expect(makeMetricsVersion(dv, filters())).toBe(`${dv}|${filtersFingerprint(filters())}`);
  });

  it('accepts a snapshot from this build with this config, whatever mark it carries', () => {
    const older = makeDataVersion('2026-09-01T00:00:00Z', DEFAULT_CONFIG, 'abc123');
    expect(isDataVersionCompatible(older, DEFAULT_CONFIG, 'abc123')).toBe(true);
    expect(older.endsWith(dataVersionSuffix(DEFAULT_CONFIG, 'abc123'))).toBe(true);
  });

  it('rejects a snapshot from another build — a new build must never paint an old build\'s numbers', () => {
    const v = makeDataVersion(MARK, DEFAULT_CONFIG, 'abc123');
    expect(isDataVersionCompatible(v, DEFAULT_CONFIG, 'def456')).toBe(false);
  });

  it('rejects a snapshot built under a different config', () => {
    const v = makeDataVersion(MARK, DEFAULT_CONFIG, 'abc123');
    const edited: DashboardConfig = {
      ...DEFAULT_CONFIG,
      featureFlags: { ...(DEFAULT_CONFIG.featureFlags ?? {}), onTrackPlanV1: false } as any,
    };
    expect(isDataVersionCompatible(v, edited, 'abc123')).toBe(false);
  });

  it('rejects nothing at all', () => {
    expect(isDataVersionCompatible(null, DEFAULT_CONFIG, 'abc123')).toBe(false);
    expect(syncMarkOf(null)).toBeNull();
  });
});
