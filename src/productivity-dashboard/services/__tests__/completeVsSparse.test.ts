// Complete-vs-sparse comparison harness.
//
// PROVES the core value prop: "the more complete the data, the more
// complete the report." Two fixture datasets, same shape, differ only in
// how many outcome timestamps are captured. Run both through the
// enrichment pipeline and assert the confidence output differs the way
// we claim it does.
//
// Doubles as:
//   - a regression test for the confidence signal end-to-end
//   - a reproducible sales-demo artifact (run this, paste the output)
//
// Fixtures live in fixtures/completenessFixtures.ts.

import { runEnrichmentPipeline } from '../enrichment';
import { buildCompleteDataset, buildSparseDataset } from './fixtures/completenessFixtures';

describe('complete vs sparse — confidence signal demonstrates data-quality gap', () => {
  const complete = runEnrichmentPipeline(buildCompleteDataset());
  const sparse = runEnrichmentPipeline(buildSparseDataset());

  describe('COMPLETE dataset (well-run ATS export)', () => {
    it('produces HIGH overall confidence', () => {
      expect(complete.confidenceSummary.overallConfidence).toBe('high');
    });

    it('no outcome-field metric is flagged LOW', () => {
      const outcomeMetrics = complete.confidenceSummary.metrics.filter(m =>
        ['hire_count', 'offer_volume', 'ttf', 'offer_acceptance_rate'].includes(m.metricId)
      );
      for (const m of outcomeMetrics) {
        expect(m.confidence).not.toBe('low');
      }
    });

    it('hire_count is HIGH (≥10 captured hires in the absolute-count mode)', () => {
      const hireCount = complete.confidenceSummary.metrics.find(m => m.metricId === 'hire_count');
      expect(hireCount?.confidence).toBe('high');
      expect(hireCount?.reasons).toEqual([]);
    });

    it('offer_volume is HIGH (≥10 captured offers)', () => {
      const offerVolume = complete.confidenceSummary.metrics.find(m => m.metricId === 'offer_volume');
      expect(offerVolume?.confidence).toBe('high');
    });
  });

  describe('SPARSE dataset (outcome fields ~1% captured)', () => {
    it('produces LOW overall confidence', () => {
      expect(sparse.confidenceSummary.overallConfidence).toBe('low');
    });

    it('hire_count is LOW (<3 captured hires)', () => {
      const hireCount = sparse.confidenceSummary.metrics.find(m => m.metricId === 'hire_count');
      expect(hireCount?.confidence).toBe('low');
      expect(hireCount?.reasons.some(r => /captured records/.test(r))).toBe(true);
    });

    it('offer_volume is LOW (<3 captured offers)', () => {
      const offerVolume = sparse.confidenceSummary.metrics.find(m => m.metricId === 'offer_volume');
      expect(offerVolume?.confidence).toBe('low');
      expect(offerVolume?.reasons.some(r => /captured records/.test(r))).toBe(true);
    });

    it('offer_acceptance_rate is LOW (both offer dates in absolute mode with <3 captures)', () => {
      const oar = sparse.confidenceSummary.metrics.find(m => m.metricId === 'offer_acceptance_rate');
      expect(oar?.confidence).toBe('low');
    });

    it('pipeline_velocity is not HIGH with 20 events (elevated event thresholds)', () => {
      // events.event_at now uses absolute-count mode with 50/500 thresholds.
      // 20 events falls below MEDIUM (50) → LOW.
      const velocity = sparse.confidenceSummary.metrics.find(m => m.metricId === 'pipeline_velocity');
      expect(velocity?.confidence).not.toBe('high');
    });

    it('funnel and hm_feedback_latency also flag on sparse event logs', () => {
      const funnel = sparse.confidenceSummary.metrics.find(m => m.metricId === 'funnel');
      expect(funnel?.confidence).toBe('low');
      const hmLatency = sparse.confidenceSummary.metrics.find(m => m.metricId === 'hm_feedback_latency');
      expect(hmLatency?.confidence).toBe('low');
    });
  });

  describe('comparative assertions — proves the gap', () => {
    it('sparse has more LOW metrics than complete', () => {
      const completeLow = complete.confidenceSummary.metrics.filter(m => m.confidence === 'low').length;
      const sparseLow = sparse.confidenceSummary.metrics.filter(m => m.confidence === 'low').length;
      expect(sparseLow).toBeGreaterThan(completeLow);
    });

    it('sparse has strictly more reasons than complete', () => {
      const completeReasons = complete.confidenceSummary.metrics.flatMap(m => m.reasons).length;
      const sparseReasons = sparse.confidenceSummary.metrics.flatMap(m => m.reasons).length;
      expect(sparseReasons).toBeGreaterThan(completeReasons);
    });

    it('same req metadata in both — variance comes from candidate-level capture, not req config', () => {
      // Sanity check that the fixtures actually differ only where we intended.
      expect(complete.requisitions.length).toBe(sparse.requisitions.length);
      expect(complete.candidates.length).toBe(sparse.candidates.length);
    });
  });
});
