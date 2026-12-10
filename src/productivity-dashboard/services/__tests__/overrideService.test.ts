/**
 * Tests for overrideService.ts
 *
 * Validates override CRUD, governance rules (validation, expiry, staleness),
 * and type guards.
 */

import {
  validateOverride,
  createOverride,
  isOverrideExpired,
  getOverrideExpiryDays,
  computeReqDataHash,
  isOverrideStale,
  getActiveOverrides,
  getFieldOverride,
  setOverride,
  removeOverride,
  asSeniorityLevel,
  asLocationType,
  asMarketCompetitiveness,
  asHMQualityLevel,
  asLoopComplexity,
  OVERRIDE_OPTIONS,
} from '../overrideService';
import type { WorkloadOverride, WorkloadOverrideMap } from '../../types/workloadTypes';
import type { Requisition } from '../../types/entities';

// ===== FIXTURES =====

function makeOverride(overrides: Partial<WorkloadOverride> = {}): WorkloadOverride {
  const now = new Date();
  return {
    field: 'seniority',
    value: 'Senior',
    reason: 'Role was re-leveled to L5',
    setBy: 'user-1',
    setByName: 'Jane Doe',
    setAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-001',
    req_title: 'Software Engineer',
    status: 'Open',
    recruiter_id: 'rec-1',
    hiring_manager_id: 'hm-1',
    level: 'L5',
    job_family: 'Engineering',
    location_type: 'Remote',
    ...overrides,
  } as Requisition;
}

// ===== VALIDATION =====

describe('overrideService', () => {
  describe('validateOverride', () => {
    it('should reject empty reason', () => {
      const result = validateOverride('seniority', 'Senior', '');
      expect(result.valid).toBe(false);
      expect(result.error).toContain('Reason is required');
    });

    it('should reject reason shorter than 5 chars', () => {
      const result = validateOverride('seniority', 'Senior', 'hi');
      expect(result.valid).toBe(false);
      expect(result.error).toContain('at least 5');
    });

    it('should accept valid seniority override', () => {
      const result = validateOverride('seniority', 'Senior', 'Role was re-leveled');
      expect(result.valid).toBe(true);
    });

    it('should reject invalid seniority value', () => {
      const result = validateOverride('seniority', 'Supreme', 'Just because');
      expect(result.valid).toBe(false);
      expect(result.error).toContain('Invalid value');
    });

    it('should accept valid pipeline target', () => {
      const result = validateOverride('pipelineTarget', '12', 'Harder role needs more pipeline');
      expect(result.valid).toBe(true);
    });

    it('should reject pipeline target out of range', () => {
      expect(validateOverride('pipelineTarget', '0', 'Some reason').valid).toBe(false);
      expect(validateOverride('pipelineTarget', '51', 'Some reason').valid).toBe(false);
      expect(validateOverride('pipelineTarget', 'abc', 'Some reason').valid).toBe(false);
    });

    it('should accept all valid enum values for each field', () => {
      for (const [field, values] of Object.entries(OVERRIDE_OPTIONS)) {
        if (field === 'pipelineTarget') continue;
        for (const value of values) {
          const result = validateOverride(field as any, value, 'Valid reason here');
          expect(result.valid).toBe(true);
        }
      }
    });
  });

  // ===== CREATE =====

  describe('createOverride', () => {
    it('should create an override with 90-day expiry', () => {
      const override = createOverride('seniority', 'Senior', 'Re-leveled', 'user-1', 'Jane');
      expect(override.field).toBe('seniority');
      expect(override.value).toBe('Senior');
      expect(override.reason).toBe('Re-leveled');
      expect(override.setBy).toBe('user-1');

      const setAt = new Date(override.setAt);
      const expiresAt = new Date(override.expiresAt);
      const diffDays = (expiresAt.getTime() - setAt.getTime()) / (24 * 60 * 60 * 1000);
      expect(Math.round(diffDays)).toBe(90);
    });

    it('should include data hash when req is provided', () => {
      const req = makeReq();
      const override = createOverride('seniority', 'Senior', 'Re-leveled', 'user-1', 'Jane', req);
      expect(override.dataHashAtCreation).toBeDefined();
      expect(override.dataHashAtCreation!.length).toBeGreaterThan(0);
    });

    it('should trim the reason', () => {
      const override = createOverride('seniority', 'Senior', '  Re-leveled  ', 'user-1', 'Jane');
      expect(override.reason).toBe('Re-leveled');
    });
  });

  // ===== EXPIRY =====

  describe('isOverrideExpired', () => {
    it('should not be expired for fresh override', () => {
      const override = makeOverride();
      expect(isOverrideExpired(override)).toBe(false);
    });

    it('should be expired when past expiresAt', () => {
      const override = makeOverride({
        expiresAt: new Date('2020-01-01').toISOString(),
      });
      expect(isOverrideExpired(override)).toBe(true);
    });

    it('should respect custom now parameter', () => {
      const override = makeOverride({
        expiresAt: new Date('2030-06-15').toISOString(),
      });
      expect(isOverrideExpired(override, new Date('2030-06-14'))).toBe(false);
      expect(isOverrideExpired(override, new Date('2030-06-16'))).toBe(true);
    });
  });

  describe('getOverrideExpiryDays', () => {
    it('should return positive days for active override', () => {
      const override = makeOverride();
      expect(getOverrideExpiryDays(override)).toBeGreaterThan(0);
    });

    it('should return 0 for expired override', () => {
      const override = makeOverride({
        expiresAt: new Date('2020-01-01').toISOString(),
      });
      expect(getOverrideExpiryDays(override)).toBe(0);
    });
  });

  // ===== STALENESS =====

  describe('staleness detection', () => {
    it('should not be stale when req data matches', () => {
      const req = makeReq();
      const hash = computeReqDataHash(req);
      const override = makeOverride({ dataHashAtCreation: hash });
      expect(isOverrideStale(override, req)).toBe(false);
    });

    it('should be stale when req level changes', () => {
      const reqBefore = makeReq({ level: 'L5' });
      const hash = computeReqDataHash(reqBefore);
      const override = makeOverride({ dataHashAtCreation: hash });

      const reqAfter = makeReq({ level: 'L7' });
      expect(isOverrideStale(override, reqAfter)).toBe(true);
    });

    it('should be stale when hiring manager changes', () => {
      const reqBefore = makeReq({ hiring_manager_id: 'hm-1' });
      const hash = computeReqDataHash(reqBefore);
      const override = makeOverride({ dataHashAtCreation: hash });

      const reqAfter = makeReq({ hiring_manager_id: 'hm-2' });
      expect(isOverrideStale(override, reqAfter)).toBe(true);
    });

    it('should not be stale if no data hash was captured', () => {
      const override = makeOverride({ dataHashAtCreation: undefined });
      expect(isOverrideStale(override, makeReq())).toBe(false);
    });
  });

  // ===== QUERY =====

  describe('getActiveOverrides', () => {
    it('should return empty array for undefined map', () => {
      expect(getActiveOverrides(undefined, 'REQ-1')).toEqual([]);
    });

    it('should return empty array for unknown req', () => {
      expect(getActiveOverrides({}, 'REQ-1')).toEqual([]);
    });

    it('should filter out expired overrides', () => {
      const map: WorkloadOverrideMap = {
        'REQ-1': [
          makeOverride({ field: 'seniority', expiresAt: new Date('2020-01-01').toISOString() }),
          makeOverride({ field: 'market' }),
        ],
      };
      const active = getActiveOverrides(map, 'REQ-1');
      expect(active).toHaveLength(1);
      expect(active[0].field).toBe('market');
    });
  });

  describe('getFieldOverride', () => {
    it('should return the active override for a field', () => {
      const map: WorkloadOverrideMap = {
        'REQ-1': [
          makeOverride({ field: 'seniority', value: 'Senior' }),
          makeOverride({ field: 'market', value: 'Very Hot' }),
        ],
      };
      const ovr = getFieldOverride(map, 'REQ-1', 'seniority');
      expect(ovr).not.toBeNull();
      expect(ovr!.value).toBe('Senior');
    });

    it('should return null for non-existent field', () => {
      const map: WorkloadOverrideMap = {
        'REQ-1': [makeOverride({ field: 'seniority' })],
      };
      expect(getFieldOverride(map, 'REQ-1', 'market')).toBeNull();
    });

    it('should return null for expired override', () => {
      const map: WorkloadOverrideMap = {
        'REQ-1': [makeOverride({ field: 'seniority', expiresAt: new Date('2020-01-01').toISOString() })],
      };
      expect(getFieldOverride(map, 'REQ-1', 'seniority')).toBeNull();
    });

    it('should return latest override when multiple exist for same field', () => {
      const map: WorkloadOverrideMap = {
        'REQ-1': [
          makeOverride({ field: 'seniority', value: 'Mid' }),
          makeOverride({ field: 'seniority', value: 'Leadership' }),
        ],
      };
      const ovr = getFieldOverride(map, 'REQ-1', 'seniority');
      expect(ovr!.value).toBe('Leadership');
    });
  });

  // ===== MUTATE =====

  describe('setOverride', () => {
    it('should add override to empty map', () => {
      const override = makeOverride({ field: 'seniority' });
      const map = setOverride(undefined, 'REQ-1', override);
      expect(map['REQ-1']).toHaveLength(1);
      expect(map['REQ-1'][0].field).toBe('seniority');
    });

    it('should replace existing override for same field', () => {
      const existing: WorkloadOverrideMap = {
        'REQ-1': [makeOverride({ field: 'seniority', value: 'Mid' })],
      };
      const newOverride = makeOverride({ field: 'seniority', value: 'Senior' });
      const map = setOverride(existing, 'REQ-1', newOverride);
      expect(map['REQ-1']).toHaveLength(1);
      expect(map['REQ-1'][0].value).toBe('Senior');
    });

    it('should not replace override for different field', () => {
      const existing: WorkloadOverrideMap = {
        'REQ-1': [makeOverride({ field: 'seniority', value: 'Mid' })],
      };
      const newOverride = makeOverride({ field: 'market', value: 'Very Hot' });
      const map = setOverride(existing, 'REQ-1', newOverride);
      expect(map['REQ-1']).toHaveLength(2);
    });

    it('should not mutate original map', () => {
      const existing: WorkloadOverrideMap = { 'REQ-1': [makeOverride()] };
      const newMap = setOverride(existing, 'REQ-1', makeOverride({ field: 'market' }));
      expect(existing['REQ-1']).toHaveLength(1);
      expect(newMap['REQ-1']).toHaveLength(2);
    });
  });

  describe('removeOverride', () => {
    it('should remove override for the field', () => {
      const existing: WorkloadOverrideMap = {
        'REQ-1': [
          makeOverride({ field: 'seniority' }),
          makeOverride({ field: 'market' }),
        ],
      };
      const map = removeOverride(existing, 'REQ-1', 'seniority');
      expect(map['REQ-1']).toHaveLength(1);
      expect(map['REQ-1'][0].field).toBe('market');
    });

    it('should remove req key when last override is removed', () => {
      const existing: WorkloadOverrideMap = {
        'REQ-1': [makeOverride({ field: 'seniority' })],
      };
      const map = removeOverride(existing, 'REQ-1', 'seniority');
      expect(map['REQ-1']).toBeUndefined();
    });

    it('should handle undefined map', () => {
      const map = removeOverride(undefined, 'REQ-1', 'seniority');
      expect(map).toEqual({});
    });
  });

  // ===== TYPE GUARDS =====

  describe('type guards', () => {
    it('asSeniorityLevel should return valid level or Mid', () => {
      expect(asSeniorityLevel('Senior')).toBe('Senior');
      expect(asSeniorityLevel('Leadership')).toBe('Leadership');
      expect(asSeniorityLevel('Invalid')).toBe('Mid');
    });

    it('asLocationType should return valid type or Single TZ', () => {
      expect(asLocationType('Global')).toBe('Global');
      expect(asLocationType('Invalid')).toBe('Single TZ');
    });

    it('asMarketCompetitiveness should return valid level or Normal', () => {
      expect(asMarketCompetitiveness('Very Hot')).toBe('Very Hot');
      expect(asMarketCompetitiveness('Invalid')).toBe('Normal');
    });

    it('asHMQualityLevel should return valid level or Average', () => {
      expect(asHMQualityLevel('Problematic')).toBe('Problematic');
      expect(asHMQualityLevel('Invalid')).toBe('Average');
    });

    it('asLoopComplexity should return valid level or Standard', () => {
      expect(asLoopComplexity('Complex')).toBe('Complex');
      expect(asLoopComplexity('Invalid')).toBe('Standard');
    });
  });
});
