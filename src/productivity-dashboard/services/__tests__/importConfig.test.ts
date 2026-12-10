import { buildImportedConfig } from '../importConfig';
import { DEFAULT_CONFIG, DashboardConfig, StageMappingConfig, StatusMappingConfig } from '../../types/config';
import { CanonicalStage, RequisitionStatus } from '../../types/entities';

const suggestedStages: StageMappingConfig = {
  mappings: [{ atsStage: 'Phone conversation', canonicalStage: CanonicalStage.SCREEN }],
  unmappedStages: ['Panel discussion'],
  isComplete: false,
};
const suggestedStatuses: StatusMappingConfig = {
  mappings: [{ atsStatus: 'In progress', canonicalStatus: RequisitionStatus.Open }],
  unmappedValues: [],
  isComplete: true,
};

describe('import configuration', () => {
  it('retains the organization thresholds, weights, goals and benchmarks', () => {
    const existing: DashboardConfig = {
      ...DEFAULT_CONFIG,
      thresholds: { ...DEFAULT_CONFIG.thresholds, stalledReqDays: 42 },
      levelWeights: { Staff: 2.4 },
      recruiterGoals: [{ recruiter_id: 'recruiter-1', weeklyHireGoal: 3 }] as any,
      pipelineBenchmarks: { ...DEFAULT_CONFIG.pipelineBenchmarks },
      featureFlags: { onTrackPlanV1: false },
      columnMapping: { customAliases: { req_title: ['Position'] } },
    };
    const updated = buildImportedConfig(existing, suggestedStages, suggestedStatuses, ['Position']);
    expect(updated.thresholds.stalledReqDays).toBe(42);
    expect(updated.levelWeights).toEqual({ Staff: 2.4 });
    expect(updated.recruiterGoals).toBe(existing.recruiterGoals);
    expect(updated.pipelineBenchmarks).toBe(existing.pipelineBenchmarks);
    expect(updated.featureFlags).toEqual({ onTrackPlanV1: false });
    expect(updated.columnMapping).toEqual({ customAliases: { req_title: ['Position'] }, lastImportHeaders: ['Position'] });
    expect(existing.columnMapping.lastImportHeaders).toBeUndefined();
  });

  it('keeps deliberate stage choices and resolves known unmapped stages', () => {
    const existing = {
      ...DEFAULT_CONFIG,
      stageMapping: {
        mappings: [
          { atsStage: 'Phone conversation', canonicalStage: CanonicalStage.HM_SCREEN },
          { atsStage: 'Panel discussion', canonicalStage: CanonicalStage.ONSITE },
        ],
        unmappedStages: [],
        isComplete: true,
      },
    };
    const updated = buildImportedConfig(existing, suggestedStages, suggestedStatuses, []);
    expect(updated.stageMapping.mappings).toEqual(existing.stageMapping.mappings);
    expect(updated.stageMapping.unmappedStages).toEqual([]);
    expect(updated.stageMapping.isComplete).toBe(true);
  });

  it('keeps deliberate requisition status choices', () => {
    const existing = {
      ...DEFAULT_CONFIG,
      statusMapping: {
        mappings: [{ atsStatus: 'In progress', canonicalStatus: RequisitionStatus.OnHold }],
        unmappedValues: [],
        isComplete: true,
      },
    };
    expect(buildImportedConfig(existing, suggestedStages, suggestedStatuses, []).statusMapping.mappings)
      .toEqual(existing.statusMapping.mappings);
  });

  it('uses defaults for a first import while keeping genuinely unknown stages visible', () => {
    const updated = buildImportedConfig(undefined, suggestedStages, suggestedStatuses, ['Job']);
    expect(updated.thresholds).toEqual(DEFAULT_CONFIG.thresholds);
    expect(updated.stageMapping.unmappedStages).toEqual(['Panel discussion']);
    expect(updated.stageMapping.isComplete).toBe(false);
  });
});
