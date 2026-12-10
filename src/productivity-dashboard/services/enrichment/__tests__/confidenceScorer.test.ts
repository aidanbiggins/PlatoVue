import { scoreConfidence } from '../confidenceScorer';
import type { DataBoundaryMeta, FieldBoundary } from '../../../types/enrichmentTypes';

function makeBoundary(overrides: Partial<DataBoundaryMeta> = {}): DataBoundaryMeta {
  return {
    overallMinDate: new Date('2025-01-01'),
    overallMaxDate: new Date('2025-06-01'),
    totalRows: 1000,
    likelyTruncated: false,
    fieldBoundaries: [],
    ...overrides,
  };
}

function makeField(field: string, completeness: number, totalCount = 100): FieldBoundary {
  const nullCount = Math.round(totalCount * (1 - completeness / 100));
  return {
    field,
    minDate: new Date('2025-01-01'),
    maxDate: new Date('2025-06-01'),
    completenessPercent: completeness,
    nullCount,
    totalCount,
  };
}

describe('scoreConfidence', () => {
  it('returns high confidence when all fields are complete', () => {
    const boundary = makeBoundary({
      fieldBoundaries: [
        makeField('requisitions.opened_at', 95),
        makeField('candidates.hired_at', 90),
        makeField('candidates.applied_at', 98),
        makeField('candidates.offer_extended_at', 85),
        makeField('candidates.offer_accepted_at', 88),
        // events.event_at uses absolute mode with 50/500 thresholds —
        // need ≥500 total events for HIGH. Using 1000 to give headroom.
        makeField('events.event_at', 100, 1000),
      ],
    });
    const result = scoreConfidence(boundary);
    expect(result.overallConfidence).toBe('high');
  });

  it('returns low confidence when a coverage-mode field has < 50% completeness', () => {
    // Uses opened_at (still coverage mode). hired_at moved to absolute
    // mode in a later fix — see absolute-count describe block for that
    // behavior.
    const boundary = makeBoundary({
      fieldBoundaries: [
        makeField('requisitions.opened_at', 30), // Low! (coverage mode)
        makeField('candidates.hired_at', 90),
        makeField('events.event_at', 95),
      ],
    });
    const result = scoreConfidence(boundary);
    expect(result.overallConfidence).toBe('low');
    const ttf = result.metrics.find(m => m.metricId === 'ttf');
    expect(ttf!.confidence).toBe('low');
  });

  it('returns medium confidence for 50-80% completeness', () => {
    const boundary = makeBoundary({
      fieldBoundaries: [
        makeField('requisitions.opened_at', 65),
        makeField('candidates.hired_at', 70),
        makeField('events.event_at', 95),
        makeField('candidates.applied_at', 75),
        makeField('candidates.offer_extended_at', 60),
        makeField('candidates.offer_accepted_at', 55),
      ],
    });
    const result = scoreConfidence(boundary);
    expect(result.overallConfidence).toBe('medium');
  });

  it('caps truncation-sensitive metrics at medium when truncated', () => {
    const boundary = makeBoundary({
      likelyTruncated: true,
      fieldBoundaries: [
        makeField('requisitions.opened_at', 95),
        makeField('candidates.hired_at', 90),
        makeField('events.event_at', 100),
        makeField('candidates.applied_at', 95),
      ],
    });
    const result = scoreConfidence(boundary);
    const ttf = result.metrics.find(m => m.metricId === 'ttf');
    expect(ttf!.confidence).toBe('medium');
    expect(ttf!.reasons).toContain('Data may be truncated (near iCIMS export limit)');
  });

  it('does not cap non-truncation-sensitive metrics', () => {
    const boundary = makeBoundary({
      likelyTruncated: true,
      fieldBoundaries: [
        makeField('candidates.offer_extended_at', 95),
        makeField('candidates.offer_accepted_at', 90),
      ],
    });
    const result = scoreConfidence(boundary);
    const oar = result.metrics.find(m => m.metricId === 'offer_acceptance_rate');
    expect(oar!.confidence).toBe('high');
  });

  it('provides reasons for low confidence', () => {
    // ttf now uses per-field modes: opened_at=coverage, hired_at=absolute.
    // Drive opened_at low to exercise the coverage-mode reason path.
    const boundary = makeBoundary({
      fieldBoundaries: [
        makeField('requisitions.opened_at', 25),
        makeField('candidates.hired_at', 90),
      ],
    });
    const result = scoreConfidence(boundary);
    const ttf = result.metrics.find(m => m.metricId === 'ttf');
    expect(ttf!.reasons.length).toBeGreaterThan(0);
    expect(ttf!.reasons.some(r => r.includes('requisitions.opened_at'))).toBe(true);
  });

  it('handles missing fields gracefully', () => {
    const boundary = makeBoundary({ fieldBoundaries: [] });
    const result = scoreConfidence(boundary);
    const ttf = result.metrics.find(m => m.metricId === 'ttf');
    expect(ttf!.confidence).toBe('low');
    expect(ttf!.reasons.some(r => r.includes('Missing field'))).toBe(true);
  });

  it('scores source_mix as high when no required fields and not truncated', () => {
    const boundary = makeBoundary({ fieldBoundaries: [] });
    const result = scoreConfidence(boundary);
    const sourceMix = result.metrics.find(m => m.metricId === 'source_mix');
    expect(sourceMix!.confidence).toBe('high');
  });

  it('scores source_mix as medium when truncated', () => {
    const boundary = makeBoundary({ likelyTruncated: true, fieldBoundaries: [] });
    const result = scoreConfidence(boundary);
    const sourceMix = result.metrics.find(m => m.metricId === 'source_mix');
    expect(sourceMix!.confidence).toBe('medium');
  });
});

// ============================================================================
// Absolute-count mode — regression for Codex W4 fixup review.
//
// Terminal/outcome fields (hired_at, offer_extended_at) have naturally low
// coverage over all candidates due to funnel attrition. The old per-field
// coverage formula flagged every healthy dataset LOW. Absolute-count mode
// ignores the percentage and asks: how many actual records do we have?
// HIGH ≥ 10, MEDIUM ≥ 3, LOW otherwise.
// ============================================================================
describe('scoreConfidence — absolute-count mode for outcome fields', () => {
  it('offer_volume: 10 captured offers on 100 candidates is HIGH (not LOW from 10% coverage)', () => {
    // THE Codex-requested regression. Normal funnel conversion, not missing data.
    const boundary = makeBoundary({
      fieldBoundaries: [makeField('candidates.offer_extended_at', 10, 100)],
    });
    const result = scoreConfidence(boundary);
    const offerVolume = result.metrics.find(m => m.metricId === 'offer_volume');
    expect(offerVolume!.confidence).toBe('high');
    expect(offerVolume!.reasons).toEqual([]);
  });

  it('offer_volume: 5 captured offers is MEDIUM', () => {
    const boundary = makeBoundary({
      fieldBoundaries: [makeField('candidates.offer_extended_at', 5, 100)],
    });
    const result = scoreConfidence(boundary);
    const offerVolume = result.metrics.find(m => m.metricId === 'offer_volume');
    expect(offerVolume!.confidence).toBe('medium');
    expect(offerVolume!.reasons[0]).toMatch(/5 captured records/);
  });

  it('offer_volume: 1 captured offer is LOW', () => {
    const boundary = makeBoundary({
      fieldBoundaries: [makeField('candidates.offer_extended_at', 1, 100)],
    });
    const result = scoreConfidence(boundary);
    const offerVolume = result.metrics.find(m => m.metricId === 'offer_volume');
    expect(offerVolume!.confidence).toBe('low');
    expect(offerVolume!.reasons[0]).toMatch(/1 captured records/);
  });

  it('offer_volume: 0 captured offers is LOW', () => {
    const boundary = makeBoundary({
      fieldBoundaries: [makeField('candidates.offer_extended_at', 0, 100)],
    });
    const result = scoreConfidence(boundary);
    const offerVolume = result.metrics.find(m => m.metricId === 'offer_volume');
    expect(offerVolume!.confidence).toBe('low');
    expect(offerVolume!.reasons[0]).toMatch(/0 captured records/);
  });

  it('hire_count: same absolute-count semantics (50 hires on 1000 candidates is HIGH)', () => {
    // 5% of candidates hired — normal. 50 actual hires is plenty.
    const boundary = makeBoundary({
      totalRows: 1000,
      fieldBoundaries: [makeField('candidates.hired_at', 5, 1000)],
    });
    const result = scoreConfidence(boundary);
    const hireCount = result.metrics.find(m => m.metricId === 'hire_count');
    expect(hireCount!.confidence).toBe('high');
  });

  it('offer_volume: 10 offers out of 10,000 candidates does not establish missing data', () => {
    const boundary = makeBoundary({
      totalRows: 10000,
      fieldBoundaries: [makeField('candidates.offer_extended_at', 0.1, 10000)],
    });
    const result = scoreConfidence(boundary);
    const offerVolume = result.metrics.find(m => m.metricId === 'offer_volume');
    expect(offerVolume!.confidence).toBe('high');
    expect(offerVolume!.reasons).toEqual([]);
  });

  it('hire_count: 50 hires out of 100,000 candidates does not establish missing data', () => {
    const boundary = makeBoundary({
      totalRows: 100000,
      fieldBoundaries: [makeField('candidates.hired_at', 0.05, 100000)],
    });
    const result = scoreConfidence(boundary);
    const hireCount = result.metrics.find(m => m.metricId === 'hire_count');
    expect(hireCount!.confidence).toBe('high');
    expect(hireCount!.reasons).toEqual([]);
  });

  it('two captured hires still receive a small-sample warning', () => {
    const boundary = makeBoundary({
      totalRows: 50,
      fieldBoundaries: [makeField('candidates.hired_at', 4, 50)],
    });
    const result = scoreConfidence(boundary);
    const hireCount = result.metrics.find(m => m.metricId === 'hire_count');
    expect(hireCount!.confidence).toBe('low');
    expect(hireCount!.reasons).toEqual(['candidates.hired_at has only 2 captured records']);
  });

  it('100 captured hires at 1% retain the same sample-size confidence', () => {
    const boundary = makeBoundary({
      totalRows: 10000,
      fieldBoundaries: [makeField('candidates.hired_at', 1.0, 10000)],
    });
    const result = scoreConfidence(boundary);
    const hireCount = result.metrics.find(m => m.metricId === 'hire_count');
    expect(hireCount!.confidence).toBe('high');
  });

  it.each([0, 1, 2, 3, 9, 10, 663])('scores %i outcomes by sample size, independent of candidate population', capturedCount => {
    const metricIds = ['ttf', 'hire_count', 'offer_volume', 'offer_acceptance_rate'];
    const summaries = [1000, 94743].map(totalCount => scoreConfidence(makeBoundary({
      totalRows: totalCount,
      fieldBoundaries: [
        makeField('requisitions.opened_at', 100, 1890),
        ...['hired_at', 'offer_extended_at', 'offer_accepted_at'].map(field =>
          makeField(`candidates.${field}`, capturedCount / totalCount * 100, totalCount)),
      ],
    })).metrics.filter(metric => metricIds.includes(metric.metricId)));

    expect(summaries[1]).toEqual(summaries[0]);
    const expectedConfidence = capturedCount < 3 ? 'low' : capturedCount < 10 ? 'medium' : 'high';
    expect(summaries[1].every(metric => metric.confidence === expectedConfidence)).toBe(true);
  });

  it('hire_count caps at MEDIUM when truncated, even with ≥10 captured hires (Codex fixup)', () => {
    // hire_count is absolute-count AND truncation-sensitive. When an iCIMS
    // export is likely truncated, we can't claim HIGH confidence even if
    // the hires-we-see count exceeds the threshold — the missing tail rows
    // might change the picture. Was a regression in the initial
    // absolute-mode implementation: truncation warning was appended but
    // the confidence was computed only from count.
    const boundary = makeBoundary({
      likelyTruncated: true,
      totalRows: 10000,
      fieldBoundaries: [makeField('candidates.hired_at', 50, 10000)], // 5000 captured hires — well above HIGH threshold
    });
    const result = scoreConfidence(boundary);
    const hireCount = result.metrics.find(m => m.metricId === 'hire_count');
    expect(hireCount!.confidence).toBe('medium');
    expect(hireCount!.reasons).toContain('Data may be truncated (near iCIMS export limit)');
  });

  it('ttf still uses coverage mode (requires opened_at on every req, not absolute count)', () => {
    // Coverage mode is correct for req.opened_at — every req SHOULD have it.
    const boundary = makeBoundary({
      fieldBoundaries: [
        makeField('requisitions.opened_at', 30, 100),
        makeField('candidates.hired_at', 5, 100),
      ],
    });
    const result = scoreConfidence(boundary);
    const ttf = result.metrics.find(m => m.metricId === 'ttf');
    expect(ttf!.confidence).toBe('low');
    // Reason attributes to opened_at (the coverage-failing field), NOT hired_at.
    expect(ttf!.reasons.some(r => /opened_at/.test(r))).toBe(true);
  });
});
