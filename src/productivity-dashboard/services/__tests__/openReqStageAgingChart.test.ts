import { niceAxis, stackDots, stageAgingChartModel } from '../openReqStageAgingChart';
import type { StageAgingEvidence } from '../openReqStatusService';
import { openReqStageLabel } from '../openReqScan';

const finding = (overrides: Partial<StageAgingEvidence> = {}): StageAgingEvidence => ({
  stage: 'SCREEN', medianAge: 34, oldestAge: 34, usualDays: 6.3, ratio: 1.5,
  cohort: 'Operations & Logistics · S1 - I', sampleSize: 212, periodStart: '2025-10-05T00:00:00.000Z', periodEnd: '2026-10-05T00:00:00.000Z',
  applications: [{ index: 0, age: 34, enteredAt: '2026-09-01T00:00:00.000Z' }, { index: 1, age: 34, enteredAt: '2026-09-01T00:00:00.000Z' }, { index: 2, age: 5, enteredAt: '2026-09-30T00:00:00.000Z' }],
  ...overrides,
});

describe('the day axis', () => {
  it('rounds to a 1, 2 or 5 step with room past the furthest mark', () => {
    expect(niceAxis(34)).toEqual({ domainMax: 40, ticks: [0, 10, 20, 30, 40] });
    expect(niceAxis(9)).toEqual({ domainMax: 10, ticks: [0, 2, 4, 6, 8, 10] });
    expect(niceAxis(0).ticks[0]).toBe(0);
  });
});

describe('dots', () => {
  it('stacks equal ages into lanes either side of the baseline and colours only what is past the ratio', () => {
    const { dots, depth } = stackDots([{ index: 0, age: 34 }, { index: 1, age: 34 }, { index: 2, age: 34 }, { index: 3, age: 5 }], 40, 9.45);
    expect(dots.map(dot => [dot.index, dot.lane])).toEqual([[3, 0], [0, 0], [1, -1], [2, 1]]);
    expect(depth).toBe(1);
    expect(dots.find(dot => dot.index === 3)?.pastThreshold).toBe(false);
    expect(dots.filter(dot => dot.pastThreshold)).toHaveLength(3);
  });
  it('treats the ratio strictly, as the finding does', () => {
    expect(stackDots([{ index: 0, age: 9 }], 10, 9).dots[0].pastThreshold).toBe(false);
  });
});

describe('the chart model', () => {
  it('keeps the findings order, says the multiple the sentence says, and never plots an unknown age', () => {
    const model = stageAgingChartModel([
      { aging: finding({ applications: [...finding().applications!, { index: 3, age: null, enteredAt: null }] }), count: 4 },
      { aging: finding({ stage: 'HM_SCREEN', medianAge: 20, oldestAge: 22, usualDays: 8, sampleSize: 40, applications: [{ index: 4, age: 22, enteredAt: null }, { index: 5, age: 18, enteredAt: null }] }), count: 2 },
    ]);
    expect(model.rows.map(row => row.stage)).toEqual(['SCREEN', 'HM_SCREEN']);
    expect(model.rows[0]).toMatchObject({ multiple: '5.4', count: 4, unknown: 1, agesLoaded: true });
    expect(model.rows[0].dots).toHaveLength(3);
    expect(model.rows[0].thresholdDays).toBeCloseTo(9.45);
    expect(model.shared).toBe(true);
    expect(model.ticks).toEqual([0, 10, 20, 30, 40]);
    expect(model.footing).toEqual([`Usual times from Operations & Logistics · S1 - I, Oct 2025 – Oct 2026 · ${openReqStageLabel('SCREEN')} 212 completed intervals · ${openReqStageLabel('HM_SCREEN')} 40 completed intervals`]);
  });

  it('gives each stage its own scale when one range is more than four times another', () => {
    const model = stageAgingChartModel([
      { aging: finding({ medianAge: 200, oldestAge: 240, usualDays: 40, applications: [{ index: 0, age: 240, enteredAt: null }] }), count: 1 },
      { aging: finding({ stage: 'ONSITE', medianAge: 8, oldestAge: 8, usualDays: 3, applications: [{ index: 1, age: 8, enteredAt: null }] }), count: 1 },
    ]);
    expect(model.shared).toBe(false);
    expect(model.ticks).toEqual([]);
    expect(model.rows[0].domainMax).toBeGreaterThan(240);
    expect(model.rows[1].domainMax).toBeLessThanOrEqual(10);
  });

  it('names the cohort and sample in one line for a single stage', () => {
    const model = stageAgingChartModel([{ aging: finding(), count: 3 }]);
    expect(model.footing).toEqual(['Usual time from Operations & Logistics · S1 - I · 212 completed intervals, Oct 2025 – Oct 2026']);
  });

  it('shows the median alone, with the finding count, when the ages were not loaded', () => {
    const model = stageAgingChartModel([{ aging: finding({ applications: undefined }), count: 3 }]);
    expect(model.rows[0]).toMatchObject({ agesLoaded: false, count: 3, unknown: 0, dots: [] });
  });
});
