// Tests for useMetricConfidence / useIsLowConfidence.
//
// These hooks plumb state.confidenceSummary.metrics to UI components so
// low-confidence metrics can render a visible indicator. The enrichment
// pipeline (services/enrichment/confidenceScorer.ts) owns the scoring
// formula; these tests only cover the last-mile plumbing.
//
// We mock useDashboard rather than rendering the real provider so the test
// doesn't transitively pull in services/index.ts (which has import.meta.url
// and breaks under Jest).

import { renderHook } from '@testing-library/react';
import { scoreConfidence } from '../../services/enrichment/confidenceScorer';
import {
  useMetricConfidence,
  useIsLowConfidence,
  useMetricConfidenceCaveats,
  humanizeConfidenceReason,
} from '../useMetricConfidence';
import type { ConfidenceSummary } from '../../types/enrichmentTypes';

// Mock useDashboard to return a controllable state snapshot.
const mockState: { state: { confidenceSummary?: ConfidenceSummary } } = { state: {} };
jest.mock('../useDashboardContext', () => ({
  useDashboard: () => mockState,
}));

describe('useMetricConfidence', () => {
  beforeEach(() => {
    mockState.state = {};
  });

  it('returns an empty map when no confidence summary is in state', () => {
    const { result } = renderHook(() => useMetricConfidence());
    expect(result.current.size).toBe(0);
  });

  it('returns an empty map when confidence summary has zero metrics', () => {
    mockState.state = { confidenceSummary: { overallConfidence: 'high', metrics: [] } };
    const { result } = renderHook(() => useMetricConfidence());
    expect(result.current.size).toBe(0);
  });

  it('maps every scored metric to its ConfidenceLevel', () => {
    mockState.state = {
      confidenceSummary: {
        overallConfidence: 'low',
        metrics: [
          { metricId: 'ttf', confidence: 'low', reasons: ['opened_at 30% complete'], completenessPercent: 30 },
          { metricId: 'hire_count', confidence: 'high', reasons: [], completenessPercent: 95 },
          { metricId: 'offer_acceptance_rate', confidence: 'medium', reasons: [], completenessPercent: 65 },
        ],
      },
    };
    const { result } = renderHook(() => useMetricConfidence());
    expect(result.current.get('ttf')).toBe('low');
    expect(result.current.get('hire_count')).toBe('high');
    expect(result.current.get('offer_acceptance_rate')).toBe('medium');
    expect(result.current.size).toBe(3);
  });
});

describe('useIsLowConfidence', () => {
  beforeEach(() => {
    mockState.state = {};
  });

  it('returns false when metricId is undefined', () => {
    const { result } = renderHook(() => useIsLowConfidence(undefined));
    expect(result.current).toBe(false);
  });

  it('returns false when metricId is null', () => {
    const { result } = renderHook(() => useIsLowConfidence(null));
    expect(result.current).toBe(false);
  });

  it('returns false when the metric is not scored', () => {
    mockState.state = {
      confidenceSummary: {
        overallConfidence: 'high',
        metrics: [{ metricId: 'ttf', confidence: 'high', reasons: [], completenessPercent: 95 }],
      },
    };
    const { result } = renderHook(() => useIsLowConfidence('not_a_real_metric'));
    expect(result.current).toBe(false);
  });

  it('returns false when the metric is scored MEDIUM', () => {
    mockState.state = {
      confidenceSummary: {
        overallConfidence: 'medium',
        metrics: [{ metricId: 'ttf', confidence: 'medium', reasons: [], completenessPercent: 65 }],
      },
    };
    const { result } = renderHook(() => useIsLowConfidence('ttf'));
    expect(result.current).toBe(false);
  });

  it('returns true only when the metric is scored LOW', () => {
    mockState.state = {
      confidenceSummary: {
        overallConfidence: 'low',
        metrics: [
          { metricId: 'ttf', confidence: 'low', reasons: [], completenessPercent: 30 },
          { metricId: 'hire_count', confidence: 'high', reasons: [], completenessPercent: 95 },
        ],
      },
    };
    const { result: lowResult } = renderHook(() => useIsLowConfidence('ttf'));
    expect(lowResult.current).toBe(true);

    const { result: highResult } = renderHook(() => useIsLowConfidence('hire_count'));
    expect(highResult.current).toBe(false);
  });
});

describe('humanizeConfidenceReason', () => {
  it('translates "<entity>.<field> is X% complete" into plain English', () => {
    expect(humanizeConfidenceReason('requisitions.opened_at is 30% complete'))
      .toBe('Only 30% of reqs have an open date');
    expect(humanizeConfidenceReason('candidates.hired_at is 45% complete'))
      .toBe('Only 45% of candidates have a hire date');
  });

  it('handles the "only" variant the scorer emits for <50% coverage', () => {
    expect(humanizeConfidenceReason('candidates.offer_extended_at is only 20% complete'))
      .toBe('Only 20% of candidates have an offer date');
  });

  it('translates "Missing field: <entity>.<field>"', () => {
    expect(humanizeConfidenceReason('Missing field: events.event_at'))
      .toBe('Missing: activity timestamps on events');
    expect(humanizeConfidenceReason('Missing field: candidates.applied_at'))
      .toBe('Missing: an application date on candidates');
  });

  it('translates truncation warnings into user-facing text', () => {
    expect(humanizeConfidenceReason('Data may be truncated (near iCIMS export limit)'))
      .toBe('Source data may be cut off — some activity missing');
  });

  it('falls back gracefully for unknown fields (returns prettified form, not raw field name)', () => {
    // Unknown entity.field pair — still rewrites structure, uses prettified field name
    const result = humanizeConfidenceReason('candidates.new_custom_field is 40% complete');
    expect(result).toBe('Only 40% of candidates have new custom field');
  });

  it('returns the raw reason unchanged if it matches no known pattern', () => {
    // Defensive — future scorer reasons we don't know yet pass through.
    expect(humanizeConfidenceReason('some unknown reason shape'))
      .toBe('some unknown reason shape');
  });

  it('translates absolute-count reasons for outcome fields', () => {
    // New mode introduced so outcome fields don't false-flag on funnel attrition.
    expect(humanizeConfidenceReason('candidates.offer_extended_at has only 2 captured records'))
      .toBe('Only 2 captured offers — too few to trust');
    expect(humanizeConfidenceReason('candidates.hired_at has only 1 captured records'))
      .toBe('Only 1 captured hires — too few to trust');
    expect(humanizeConfidenceReason('candidates.offer_accepted_at has only 0 captured records'))
      .toBe('Only 0 captured acceptances — too few to trust');
  });

});

describe('useMetricConfidenceCaveats', () => {
  beforeEach(() => {
    mockState.state = {};
  });

  it.each([100, 30])('does not warn about low conversion while preserving %i%% req-date coverage scoring', reqDateCoverage => {
    const totalCandidates = 94743;
    mockState.state = {
      confidenceSummary: scoreConfidence({
        overallMinDate: null,
        overallMaxDate: null,
        totalRows: totalCandidates + 1890,
        likelyTruncated: false,
        fieldBoundaries: [
          {
            field: 'requisitions.opened_at',
            minDate: null,
            maxDate: null,
            totalCount: 1890,
            nullCount: 1890 * (1 - reqDateCoverage / 100),
            completenessPercent: reqDateCoverage,
          },
          ...[
            { field: 'candidates.hired_at', count: 663 },
            { field: 'candidates.offer_extended_at', count: 758 },
            { field: 'candidates.offer_accepted_at', count: 652 },
          ].map(({ field, count }) => ({
            field,
            minDate: null,
            maxDate: null,
            totalCount: totalCandidates,
            nullCount: totalCandidates - count,
            completenessPercent: count / totalCandidates * 100,
          })),
        ],
      }),
    };
    const { result } = renderHook(() => ({
      caveats: useMetricConfidenceCaveats(),
      confidence: useMetricConfidence(),
    }));

    for (const metricId of ['hire_count', 'offer_volume', 'offer_acceptance_rate']) {
      expect(result.current.caveats.has(metricId)).toBe(false);
      expect(result.current.confidence.get(metricId)).toBe('high');
    }
    if (reqDateCoverage === 100) {
      expect(result.current.caveats.has('ttf')).toBe(false);
      expect(result.current.confidence.get('ttf')).toBe('high');
    } else {
      expect(result.current.caveats.get('ttf')).toBe('Only 30% of reqs have an open date');
      expect(result.current.confidence.get('ttf')).toBe('low');
    }
  });

  it('returns an empty map when no metrics are LOW', () => {
    mockState.state = {
      confidenceSummary: {
        overallConfidence: 'high',
        metrics: [
          { metricId: 'ttf', confidence: 'high', reasons: [], completenessPercent: 95 },
          { metricId: 'hire_count', confidence: 'medium', reasons: [], completenessPercent: 65 },
        ],
      },
    };
    const { result } = renderHook(() => useMetricConfidenceCaveats());
    expect(result.current.size).toBe(0);
  });

  it('populates a humanized reason for every LOW metric', () => {
    mockState.state = {
      confidenceSummary: {
        overallConfidence: 'low',
        metrics: [
          {
            metricId: 'ttf',
            confidence: 'low',
            reasons: ['requisitions.opened_at is 25% complete'],
            completenessPercent: 25,
          },
          {
            metricId: 'hire_count',
            confidence: 'high',
            reasons: [],
            completenessPercent: 95,
          },
          {
            metricId: 'offer_acceptance_rate',
            confidence: 'low',
            reasons: ['Missing field: candidates.offer_extended_at'],
            completenessPercent: 0,
          },
        ],
      },
    };
    const { result } = renderHook(() => useMetricConfidenceCaveats());
    expect(result.current.size).toBe(2);
    expect(result.current.get('ttf')).toBe('Only 25% of reqs have an open date');
    expect(result.current.get('offer_acceptance_rate')).toBe('Missing: an offer date on candidates');
    expect(result.current.has('hire_count')).toBe(false);
  });

  it('picks the worst-coverage reason when a LOW metric has multiple (Codex fixup)', () => {
    // The scorer appends reasons in required-field order, NOT severity order.
    // Regression: a [65% req field, 20% candidate field] metric must surface
    // the 20% one — that's the field actually driving LOW confidence.
    mockState.state = {
      confidenceSummary: {
        overallConfidence: 'low',
        metrics: [
          {
            metricId: 'ttf',
            confidence: 'low',
            reasons: [
              // 65% comes first (required-field order) but is MEDIUM
              'requisitions.opened_at is 65% complete',
              // 20% comes second but is LOW — should win
              'candidates.hired_at is only 20% complete',
            ],
            completenessPercent: 20,
          },
        ],
      },
    };
    const { result } = renderHook(() => useMetricConfidenceCaveats());
    expect(result.current.get('ttf')).toBe('Only 20% of candidates have a hire date');
  });

  it('treats "Missing field" as the worst possible reason', () => {
    mockState.state = {
      confidenceSummary: {
        overallConfidence: 'low',
        metrics: [
          {
            metricId: 'ttf',
            confidence: 'low',
            reasons: [
              'requisitions.opened_at is 30% complete',
              'Missing field: candidates.hired_at',
            ],
            completenessPercent: 0,
          },
        ],
      },
    };
    const { result } = renderHook(() => useMetricConfidenceCaveats());
    expect(result.current.get('ttf')).toBe('Missing: a hire date on candidates');
  });

  it('mixes absolute-count and coverage reasons correctly (picks the worst)', () => {
    // When a metric has one coverage-mode reason (65% complete) and one
    // absolute-count reason (2 captured records), the absolute-count should
    // win — 2 records maps to 20 on the severity scale (worse than 65).
    mockState.state = {
      confidenceSummary: {
        overallConfidence: 'low',
        metrics: [
          {
            metricId: 'offer_volume',
            confidence: 'low',
            reasons: [
              'candidates.offer_extended_at is 65% complete',
              'candidates.offer_extended_at has only 2 captured records',
            ],
            completenessPercent: 20,
          },
        ],
      },
    };
    const { result } = renderHook(() => useMetricConfidenceCaveats());
    expect(result.current.get('offer_volume')).toBe('Only 2 captured offers — too few to trust');
  });

  it('prefers real coverage reasons over truncation notice when both present', () => {
    mockState.state = {
      confidenceSummary: {
        overallConfidence: 'low',
        metrics: [
          {
            metricId: 'ttf',
            confidence: 'low',
            reasons: [
              'candidates.hired_at is only 40% complete',
              'Data may be truncated (near iCIMS export limit)',
            ],
            completenessPercent: 40,
          },
        ],
      },
    };
    const { result } = renderHook(() => useMetricConfidenceCaveats());
    expect(result.current.get('ttf')).toBe('Only 40% of candidates have a hire date');
  });

  it('omits LOW metrics with no reasons (defensive — should never happen)', () => {
    mockState.state = {
      confidenceSummary: {
        overallConfidence: 'low',
        metrics: [
          { metricId: 'ttf', confidence: 'low', reasons: [], completenessPercent: 30 },
        ],
      },
    };
    const { result } = renderHook(() => useMetricConfidenceCaveats());
    expect(result.current.has('ttf')).toBe(false);
  });
});
