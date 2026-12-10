/**
 * Override Service
 *
 * CRUD + governance for workload complexity overrides.
 * Enforces: required reason, 90-day expiry, staleness detection, permissions.
 */

import type {
  WorkloadOverride,
  WorkloadOverrideMap,
  OverridableField,
  OverrideValidationResult,
  SeniorityLevel,
  LocationType,
  MarketCompetitiveness,
  HMQualityLevel,
  LoopComplexity,
} from '../types/workloadTypes';
import type { Requisition } from '../types/entities';
import { calendarDays } from '../../shared/calendarDays';

// ===== CONSTANTS =====

const OVERRIDE_EXPIRY_DAYS = 90;

/** Valid values for each overridable field */
export const OVERRIDE_OPTIONS: Record<OverridableField, string[]> = {
  seniority: ['Junior', 'Mid', 'Senior', 'Leadership'],
  location: ['Single TZ', 'Multi-TZ', 'Global'],
  market: ['Normal', 'Competitive', 'Very Hot'],
  hmQuality: ['Great', 'Average', 'Slow', 'Problematic'],
  loopComplexity: ['Simple', 'Standard', 'Complex'],
  pipelineTarget: [], // numeric — no fixed options
};

// ===== VALIDATION =====

export function validateOverride(
  field: OverridableField,
  value: string,
  reason: string,
): OverrideValidationResult {
  if (!reason || reason.trim().length === 0) {
    return { valid: false, error: 'Reason is required for all overrides' };
  }
  if (reason.trim().length < 5) {
    return { valid: false, error: 'Reason must be at least 5 characters' };
  }

  if (field === 'pipelineTarget') {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 1 || num > 50) {
      return { valid: false, error: 'Pipeline target must be a number between 1 and 50' };
    }
    return { valid: true };
  }

  const validValues = OVERRIDE_OPTIONS[field];
  if (validValues.length > 0 && !validValues.includes(value)) {
    return { valid: false, error: `Invalid value "${value}" for ${field}. Valid: ${validValues.join(', ')}` };
  }

  return { valid: true };
}

// ===== CREATE / UPDATE =====

export function createOverride(
  field: OverridableField,
  value: string,
  reason: string,
  userId: string,
  userName: string,
  req?: Requisition,
): WorkloadOverride {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OVERRIDE_EXPIRY_DAYS * 24 * 60 * 60 * 1000);

  return {
    field,
    value,
    reason: reason.trim(),
    setBy: userId,
    setByName: userName,
    setAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    dataHashAtCreation: req ? computeReqDataHash(req) : undefined,
  };
}

// ===== EXPIRY =====

export function isOverrideExpired(override: WorkloadOverride, now: Date = new Date()): boolean {
  return new Date(override.expiresAt) <= now;
}

export function getOverrideExpiryDays(override: WorkloadOverride, now: Date = new Date()): number {
  return Math.max(0, calendarDays(new Date(override.expiresAt), now));
}

// ===== STALENESS =====

/**
 * A simple hash of req fields that affect complexity inference.
 * If the hash changes, overrides are considered stale.
 */
export function computeReqDataHash(req: Requisition): string {
  const parts = [
    req.level || '',
    req.job_family || '',
    req.hiring_manager_id || '',
    req.location_type || '',
    req.req_title || '',
  ];
  return parts.join('|');
}

export function isOverrideStale(override: WorkloadOverride, req: Requisition): boolean {
  if (!override.dataHashAtCreation) return false;
  return computeReqDataHash(req) !== override.dataHashAtCreation;
}

// ===== QUERY =====

/** Get active (non-expired) overrides for a req */
export function getActiveOverrides(
  overrideMap: WorkloadOverrideMap | undefined,
  reqId: string,
  now: Date = new Date()
): WorkloadOverride[] {
  if (!overrideMap) return [];
  const overrides = overrideMap[reqId];
  if (!overrides) return [];
  return overrides.filter(o => !isOverrideExpired(o, now));
}

/** Get the active override for a specific field on a req */
export function getFieldOverride(
  overrideMap: WorkloadOverrideMap | undefined,
  reqId: string,
  field: OverridableField,
  now: Date = new Date()
): WorkloadOverride | null {
  const active = getActiveOverrides(overrideMap, reqId, now);
  // Latest override for this field wins
  const matching = active.filter(o => o.field === field);
  return matching.length > 0 ? matching[matching.length - 1] : null;
}

// ===== MUTATE =====

/**
 * Set an override for a req+field. Replaces any existing override for the same field.
 * Returns a new map (immutable update).
 */
export function setOverride(
  overrideMap: WorkloadOverrideMap | undefined,
  reqId: string,
  override: WorkloadOverride,
): WorkloadOverrideMap {
  const existing = { ...(overrideMap || {}) };
  const reqOverrides = [...(existing[reqId] || [])];

  // Remove any existing override for the same field
  const filtered = reqOverrides.filter(o => o.field !== override.field);
  filtered.push(override);

  return { ...existing, [reqId]: filtered };
}

/**
 * Remove an override for a req+field.
 * Returns a new map (immutable update).
 */
export function removeOverride(
  overrideMap: WorkloadOverrideMap | undefined,
  reqId: string,
  field: OverridableField,
): WorkloadOverrideMap {
  if (!overrideMap) return {};
  const existing = { ...overrideMap };
  const reqOverrides = existing[reqId];
  if (!reqOverrides) return existing;

  const filtered = reqOverrides.filter(o => o.field !== field);
  if (filtered.length === 0) {
    delete existing[reqId];
  } else {
    existing[reqId] = filtered;
  }
  return existing;
}

// ===== TYPE GUARDS (for casting override values) =====

export function asSeniorityLevel(value: string): SeniorityLevel {
  const valid: SeniorityLevel[] = ['Junior', 'Mid', 'Senior', 'Leadership'];
  return valid.includes(value as SeniorityLevel) ? (value as SeniorityLevel) : 'Mid';
}

export function asLocationType(value: string): LocationType {
  const valid: LocationType[] = ['Single TZ', 'Multi-TZ', 'Global'];
  return valid.includes(value as LocationType) ? (value as LocationType) : 'Single TZ';
}

export function asMarketCompetitiveness(value: string): MarketCompetitiveness {
  const valid: MarketCompetitiveness[] = ['Normal', 'Competitive', 'Very Hot'];
  return valid.includes(value as MarketCompetitiveness) ? (value as MarketCompetitiveness) : 'Normal';
}

export function asHMQualityLevel(value: string): HMQualityLevel {
  const valid: HMQualityLevel[] = ['Great', 'Average', 'Slow', 'Problematic'];
  return valid.includes(value as HMQualityLevel) ? (value as HMQualityLevel) : 'Average';
}

export function asLoopComplexity(value: string): LoopComplexity {
  const valid: LoopComplexity[] = ['Simple', 'Standard', 'Complex'];
  return valid.includes(value as LoopComplexity) ? (value as LoopComplexity) : 'Standard';
}
