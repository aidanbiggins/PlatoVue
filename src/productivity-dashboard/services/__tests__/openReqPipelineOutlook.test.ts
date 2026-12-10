import { pipelineTransitionOutlook } from '../openReqPipelineEvidence';
import type { ApplicationJourney, StageEvidence } from '../openReqPipelineEvidence';

const stage = (rate: number, resolved = 100): StageEvidence => ({
  key: 'FINAL', label: 'Final', current: Array(7).fill({} as ApplicationJourney),
  ever: [], recent: [], stale: [], assessed: 0, scheduled: 0, resolved: [], passed: 0, expected: null,
  transition: { destination: 'Offer', observed: rate * resolved, resolved,
    expected: { rate, total: 100, passed: rate * 100, cohort: 'company', feedback: false, key: 'sample' },
    benchmark: { target: 0.5, minimum: 0.3 } },
});

it.each([[0.6, 'success'], [0.5, 'success'], [0.4, 'warning'], [0.3, 'warning'], [0.29, 'danger'], [0, 'danger']] as const)('compares actual %s against the configured target and minimum', (rate, tone) => {
  expect(pipelineTransitionOutlook(stage(rate)).tone).toBe(tone);
});

it('shows seven at final times 25 percent as 1.75 expected offers', () => {
  expect(pipelineTransitionOutlook(stage(0.25))).toMatchObject({ expected: 1.75, label: '1.75' });
  expect(pipelineTransitionOutlook(stage(0.25, 0))).toMatchObject({ expected: 1.75, tone: 'neutral' });
});

it('uses observed rates ahead of fallback history and does not multiply rounded display percentages', () => {
  const evidence = stage(1 / 3, 3);
  evidence.transition!.expected!.rate = 0.8;
  expect(pipelineTransitionOutlook(evidence).expected).toBeCloseTo(7 / 3);
});

it('does not grade missing or invalid benchmarks or turn unknown rates into zero', () => {
  const evidence = stage(0.25);
  evidence.transition!.benchmark = null;
  expect(pipelineTransitionOutlook(evidence).tone).toBe('neutral');
  evidence.transition!.benchmark = { target: 0.2, minimum: 0.8 };
  expect(pipelineTransitionOutlook(evidence).tone).toBe('neutral');
  evidence.transition!.resolved = 0;
  evidence.transition!.expected = null;
  expect(pipelineTransitionOutlook(evidence)).toMatchObject({ expected: null, label: '—', tone: 'neutral' });
  evidence.current = [];
  expect(pipelineTransitionOutlook(evidence).expected).toBe(0);
});

it('preserves small nonzero expected yields', () => {
  expect(pipelineTransitionOutlook(stage(0.001))).toMatchObject({ label: '<0.01' });
});

it('keeps observed SLA grading separate from source-adjusted expected yield', () => {
  const evidence = stage(0.1);
  evidence.transition!.projection = { expected: 1.75, total: 7, modeled: 7, sourceModeled: 7, feedbackModeled: 0 };
  expect(pipelineTransitionOutlook(evidence)).toMatchObject({ tone: 'danger', expected: 1.75, label: '1.75' });
  evidence.transition!.projection.expected = null;
  expect(pipelineTransitionOutlook(evidence).expected).toBeNull();
});
