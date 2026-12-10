export interface OpenReqThresholds {
  movementBusinessDays: number;
  stageAgeRatio: number;
}

export function validOpenReqThresholds(value: unknown): value is OpenReqThresholds {
  if (!value || typeof value !== 'object') return false;
  const settings = value as OpenReqThresholds;
  return Number.isInteger(settings.movementBusinessDays) && settings.movementBusinessDays >= 1 && settings.movementBusinessDays <= 365 && Number.isFinite(settings.stageAgeRatio) && settings.stageAgeRatio > 1 && settings.stageAgeRatio <= 10;
}

export function openReqThresholds(value: unknown): OpenReqThresholds {
  return validOpenReqThresholds(value) ? { movementBusinessDays: value.movementBusinessDays, stageAgeRatio: value.stageAgeRatio } : { movementBusinessDays: 10, stageAgeRatio: 1.5 };
}
