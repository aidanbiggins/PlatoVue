import { generateHistoricalBenchmarks } from '../pipelineBenchmarkService';
import { DEFAULT_CONFIG } from '../../types/config';
import { CanonicalStage } from '../../types/entities';

describe('historical targets never suggest an assumed number', () => {
  const current = {
    ...DEFAULT_CONFIG.pipelineBenchmarks,
    targetTotalTTF: 52,
    stages: DEFAULT_CONFIG.pipelineBenchmarks.stages.map(s => ({ ...s, targetDays: s.targetDays + 1, maxDays: s.maxDays + 2, targetPassRate: 0.37, minPassRate: 0.21 })),
  };
  const config = { ...DEFAULT_CONFIG, pipelineBenchmarks: current };

  it('keeps the current targets where the history has nothing to measure, and says so', () => {
    const result = generateHistoricalBenchmarks([], [], [], config);
    expect(result.benchmarks.targetTotalTTF).toBe(52);
    for (const stage of result.benchmarks.stages) {
      const kept = current.stages.find(s => s.stage === stage.stage)!;
      expect(stage).toMatchObject({ targetDays: kept.targetDays, maxDays: kept.maxDays, targetPassRate: 0.37, minPassRate: 0.21 });
    }
    expect(result.notes.join(' ')).toContain('No closed requisition to measure time to fill: your current target is kept');
    expect(result.notes.join(' ')).toContain('Nobody entered HM Screen: its current pass-rate targets are kept');
    expect(result.benchmarks.stages.map(s => s.stage)).toContain(CanonicalStage.HM_SCREEN);
  });
});
