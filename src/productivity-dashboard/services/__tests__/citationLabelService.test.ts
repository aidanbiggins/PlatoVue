/**
 * Citation Label Service Tests
 * Tests that technical citation paths are properly converted to human-readable labels
 */

import {
  getCitationLabel,
  getShortCitationLabel,
  shouldCollapseCitations,
  getCitationsSummary
} from '../citationLabelService';

describe('citationLabelService', () => {
  describe('getCitationLabel', () => {
    it('maps KPI paths to readable labels', () => {
      expect(getCitationLabel('kpis.median_ttf_days')).toBe('Median time to fill (TTF)');
      expect(getCitationLabel('kpis.offer_accept_rate')).toBe('Offer accept rate');
      expect(getCitationLabel('kpis.overall_fill_rate')).toBe('Fill rate');
      expect(getCitationLabel('kpis.decay_start_day')).toBe('Decay start day');
    });

    it('maps sample size paths to readable labels', () => {
      expect(getCitationLabel('sample_sizes.total_offers')).toBe('Total offers');
      expect(getCitationLabel('sample_sizes.total_reqs')).toBe('Total reqs');
      expect(getCitationLabel('sample_sizes.total_hires')).toBe('Total hires');
    });

    // The cohorts are requisitions ranked by time to hire (application to
    // hire). They once read "Fast hires cohort" / "Fast hires avg TTF" under a
    // claim about reqs and time to hire.
    it('names the fast/slow cohorts as requisitions and their days as time to hire', () => {
      expect(getCitationLabel('cohort_comparison.fast_hires')).toBe('Fastest-quartile reqs');
      expect(getCitationLabel('cohort_comparison.slow_hires')).toBe('Slowest-quartile reqs');
      expect(getCitationLabel('cohort_comparison.fast_hires.avg_ttf')).toBe('Fast reqs avg time to hire');
      expect(getCitationLabel('cohort_comparison.slow_hires.median_ttf')).toBe('Slow reqs median time to hire');
      expect(getCitationLabel('cohort_comparison.fast_hires.count')).toBe('Fast reqs (count)');
      expect(getCitationLabel('sample_sizes.fast_hires_cohort')).toBe('Fast reqs (count)');
      expect(getCitationLabel('sample_sizes.slow_hires_cohort')).toBe('Slow reqs (count)');
      expect(getShortCitationLabel('cohort_comparison.fast_hires')).toBe('Fast reqs');
    });

    it('maps contributing reqs paths to readable labels', () => {
      expect(getCitationLabel('contributing_reqs.zombie_req_ids')).toBe('Zombie reqs');
      expect(getCitationLabel('contributing_reqs.stalled_req_ids')).toBe('Stalled reqs');
    });

    it('handles uppercase paths (AI sometimes returns uppercase)', () => {
      expect(getCitationLabel('KPIS.MEDIAN_TTF_DAYS')).toBe('Median time to fill (TTF)');
      expect(getCitationLabel('SAMPLE_SIZES.TOTAL_OFFERS')).toBe('Total offers');
    });

    it('handles array index paths', () => {
      // bottleneck_stages maps to the base label
      expect(getCitationLabel('bottleneck_stages[0].stage')).toBe('Bottleneck stage');
      expect(getCitationLabel('bottleneck_stages[1].avg_days')).toBe('Bottleneck avg days');
      // candidate_decay.buckets paths get friendly labels
      expect(getCitationLabel('candidate_decay.buckets[0].rate')).toBe('Decay accept rate');
      expect(getCitationLabel('CANDIDATE_DECAY.BUCKETS[0].RATE')).toBe('Decay accept rate');
    });

    it('falls back to formatted label for unknown paths', () => {
      expect(getCitationLabel('some.unknown.path')).toBe('Path');
      expect(getCitationLabel('custom_metric_name')).toBe('Custom Metric Name');
    });

    it('trims whitespace', () => {
      expect(getCitationLabel('  kpis.median_ttf_days  ')).toBe('Median time to fill (TTF)');
    });
  });

  describe('getShortCitationLabel', () => {
    it('returns short versions of common labels', () => {
      expect(getShortCitationLabel('kpis.median_ttf_days')).toBe('TTF');
      expect(getShortCitationLabel('kpis.offer_accept_rate')).toBe('Accept %');
      expect(getShortCitationLabel('sample_sizes.total_offers')).toBe('Offers');
      expect(getShortCitationLabel('contributing_reqs.zombie_req_ids')).toBe('Zombie');
    });
  });

  describe('shouldCollapseCitations', () => {
    it('returns false for 3 or fewer citations', () => {
      expect(shouldCollapseCitations([])).toBe(false);
      expect(shouldCollapseCitations(['a'])).toBe(false);
      expect(shouldCollapseCitations(['a', 'b'])).toBe(false);
      expect(shouldCollapseCitations(['a', 'b', 'c'])).toBe(false);
    });

    it('returns true for more than 3 citations', () => {
      expect(shouldCollapseCitations(['a', 'b', 'c', 'd'])).toBe(true);
      expect(shouldCollapseCitations(['a', 'b', 'c', 'd', 'e', 'f'])).toBe(true);
    });
  });

  describe('getCitationsSummary', () => {
    it('returns empty string for no citations', () => {
      expect(getCitationsSummary([])).toBe('');
    });

    it('returns singular form for one citation', () => {
      expect(getCitationsSummary(['a'])).toBe('1 data point');
    });

    it('returns plural form for multiple citations', () => {
      expect(getCitationsSummary(['a', 'b'])).toBe('2 data points');
      expect(getCitationsSummary(['a', 'b', 'c', 'd', 'e', 'f'])).toBe('6 data points');
    });
  });
});
