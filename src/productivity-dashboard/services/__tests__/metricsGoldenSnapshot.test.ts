// Golden Snapshot Tests for Command Center Fact Pack
// Any change to metric logic that alters the fact pack will cause a snapshot diff,
// forcing the developer to review and explicitly accept the change via --updateSnapshot.

import { DEFAULT_CONFIG } from '../../types/config';
import {
  buildFixtureAFactPack,
  getFixtureABundle,
  getFixtureAMetricFilters,
} from './fixtures/metricsAuditFixtures';
import { pinFixtureClock } from './fixtures/metricsAuditFixtures';
import {
  calculateOutcomeMetrics,
  calculateFunnelConversionMetrics,
  calculateAgingMetrics,
  calculateTimeAttribution,
} from '../metricsEngine';

// Same dataset on every run (see pinFixtureClock).
pinFixtureClock();

describe('Command Center Golden Snapshot', () => {
  test('CommandCenterFactPack matches golden snapshot', () => {
    const pack = buildFixtureAFactPack();

    // Normalize non-deterministic fields
    const normalized = {
      ...pack,
      meta: {
        ...pack.meta,
        computed_at: '<NORMALIZED>',
      },
    };

    expect(normalized).toMatchSnapshot();
  });

  test('OutcomeMetrics match golden snapshot', () => {
    const bundle = getFixtureABundle();
    const filters = getFixtureAMetricFilters();
    const outcomes = calculateOutcomeMetrics(
      bundle.candidates as any,
      bundle.requisitions,
      filters
    );

    // The golden numbers; the ids behind them are checked against the counts
    // here rather than pinned row by row.
    const { ids, ...numbers } = outcomes;
    expect(numbers).toMatchSnapshot();
    expect(ids?.hireIds).toHaveLength(outcomes.hires);
    expect(ids?.offerIds).toHaveLength(outcomes.offersExtended);
    expect(ids?.acceptedOfferIds).toHaveLength(outcomes.offersAccepted);
    expect(ids?.timeToFillMeasuredIds).toHaveLength(outcomes.timeToFillSample);
    expect(ids?.timeToFillExcludedIds).toHaveLength(outcomes.timeToFillExcluded);
  });

  test('FunnelConversionMetrics match golden snapshot', () => {
    const bundle = getFixtureABundle();
    const filters = getFixtureAMetricFilters();
    const funnel = calculateFunnelConversionMetrics(
      bundle.candidates as any,
      bundle.events,
      filters
    );

    expect(funnel).toMatchSnapshot();
  });

  test('AgingMetrics match golden snapshot', () => {
    const bundle = getFixtureABundle();
    const filters = getFixtureAMetricFilters();
    const aging = calculateAgingMetrics(
      bundle.requisitions,
      bundle.candidates as any,
      bundle.events,
      bundle.requisitions[0].recruiter_id,
      filters
    );

    // Normalize reqIds (order may vary) by sorting them
    const normalized = {
      ...aging,
      agingBuckets: aging.agingBuckets.map(b => ({
        ...b,
        reqIds: [...b.reqIds].sort(),
      })),
      stalledReqs: {
        ...aging.stalledReqs,
        reqIds: [...aging.stalledReqs.reqIds].sort(),
      },
      openReqIds: [...(aging.openReqIds ?? [])].sort(),
    };

    expect(normalized).toMatchSnapshot();
  });

  test('TimeAttribution match golden snapshot', () => {
    const bundle = getFixtureABundle();
    const filters = getFixtureAMetricFilters();
    const timeAttr = calculateTimeAttribution(
      bundle.events,
      bundle.candidates as any,
      bundle.requisitions,
      bundle.requisitions.find(r => r.recruiter_id)?.recruiter_id ?? '',
      filters,
      DEFAULT_CONFIG
    );

    expect(timeAttr).toMatchSnapshot();
  });
});
