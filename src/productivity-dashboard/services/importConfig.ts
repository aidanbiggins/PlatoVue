import { DEFAULT_CONFIG, DashboardConfig, StageMappingConfig, StatusMappingConfig } from '../types/config';

export function buildImportedConfig(
  existing: DashboardConfig | undefined,
  suggestedStages: StageMappingConfig,
  suggestedStatuses: StatusMappingConfig,
  headers: string[],
): DashboardConfig {
  const base = existing ?? DEFAULT_CONFIG;
  const stages = new Map((suggestedStages.mappings ?? []).map(mapping => [mapping.atsStage, mapping]));
  for (const mapping of base.stageMapping.mappings) stages.set(mapping.atsStage, mapping);
  const statuses = new Map((suggestedStatuses.mappings ?? []).map(mapping => [mapping.atsStatus, mapping]));
  for (const mapping of base.statusMapping.mappings) statuses.set(mapping.atsStatus, mapping);
  const unmappedStages = (suggestedStages.unmappedStages ?? []).filter(stage => !stages.has(stage));
  const unmappedValues = (suggestedStatuses.unmappedValues ?? []).filter(status => !statuses.has(status));

  return {
    ...base,
    stageMapping: { mappings: [...stages.values()], unmappedStages, isComplete: unmappedStages.length === 0 },
    statusMapping: { mappings: [...statuses.values()], unmappedValues, isComplete: unmappedValues.length === 0 },
    columnMapping: { ...base.columnMapping, lastImportHeaders: headers },
    lastUpdated: new Date(),
    lastUpdatedBy: 'system',
  };
}
