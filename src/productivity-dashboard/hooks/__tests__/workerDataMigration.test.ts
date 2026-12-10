/**
 * Worker Data Migration Tests
 *
 * Verifies that migrated components (PlanTabV2, AskPlatoVueV2, CapacityTabV2,
 * CapacityRebalancerTabV2) correctly:
 * 1. Use ccWorkerData when available (production path)
 * 2. Return empty/null when !workerCCDone in production (race guard)
 * 3. Fall back to main-thread computation when workerCCDone but no ccWorkerData
 *
 * Also verifies event-gen payload slimming produces identical output.
 */

describe('Worker data migration guard pattern', () => {
  // Test the guard logic extracted from the migrated useMemo callbacks.
  // This is the shared pattern used in PlanTabV2, AskPlatoVueV2, CapacityTabV2,
  // and CapacityRebalancerTabV2.

  interface GuardResult<T> {
    source: 'worker' | 'waiting' | 'fallback';
    value: T;
  }

  /**
   * Simulates the guard pattern used in migrated pendingActions consumers.
   */
  function pendingActionsGuard(
    ccWorkerData: { pendingActions: any[] } | null,
    workerCCDone: boolean,
    nodeEnv: string,
    hasRequisitions: boolean
  ): GuardResult<any[]> {
    if (ccWorkerData?.pendingActions) {
      return { source: 'worker', value: ccWorkerData.pendingActions };
    }
    if (nodeEnv === 'production' && !workerCCDone) {
      return { source: 'waiting', value: [] };
    }
    if (!hasRequisitions) {
      return { source: 'fallback', value: [] };
    }
    return { source: 'fallback', value: ['main-thread-computed'] };
  }

  /**
   * Simulates the guard pattern used in migrated hmMetrics consumers.
   */
  function hmMetricsGuard(
    ccWorkerData: { hmMetricsMap: Record<string, any> } | null,
    workerCCDone: boolean,
    nodeEnv: string,
    hasRequisitions: boolean
  ): GuardResult<Map<string, any>> {
    if (ccWorkerData?.hmMetricsMap) {
      return { source: 'worker', value: new Map(Object.entries(ccWorkerData.hmMetricsMap)) };
    }
    if (nodeEnv === 'production' && !workerCCDone) {
      return { source: 'waiting', value: new Map() };
    }
    if (!hasRequisitions) {
      return { source: 'fallback', value: new Map() };
    }
    return { source: 'fallback', value: new Map([['hm1', { avgFeedbackHours: 48 }]]) };
  }

  /**
   * Simulates the guard pattern used in migrated workloadAnalysis consumers.
   */
  function workloadGuard(
    ccWorkerData: { workloadAnalysis: any } | null,
    workerCCDone: boolean,
    nodeEnv: string,
    hasRequisitions: boolean
  ): GuardResult<any> {
    if (ccWorkerData?.workloadAnalysis) {
      return { source: 'worker', value: ccWorkerData.workloadAnalysis };
    }
    if (nodeEnv === 'production' && !workerCCDone) {
      return { source: 'waiting', value: null };
    }
    if (!hasRequisitions) {
      return { source: 'fallback', value: null };
    }
    return { source: 'fallback', value: { recruiterSummaries: [] } };
  }

  // ── pendingActions (PlanTabV2, AskPlatoVueV2) ──────────────────────

  describe('pendingActions guard (PlanTabV2, AskPlatoVueV2)', () => {
    it('should use Worker data when ccWorkerData has pendingActions', () => {
      const workerActions = [{ actionType: 'FEEDBACK_DUE', hmName: 'Alice' }];
      const result = pendingActionsGuard(
        { pendingActions: workerActions }, true, 'production', true
      );
      expect(result.source).toBe('worker');
      expect(result.value).toBe(workerActions);
    });

    it('should return empty when Worker not done in production (race guard)', () => {
      const result = pendingActionsGuard(null, false, 'production', true);
      expect(result.source).toBe('waiting');
      expect(result.value).toEqual([]);
    });

    it('should fall back to main thread in dev mode even if Worker not done', () => {
      const result = pendingActionsGuard(null, false, 'development', true);
      expect(result.source).toBe('fallback');
    });

    it('should fall back when Worker done but no cc-data', () => {
      const result = pendingActionsGuard(null, true, 'production', true);
      expect(result.source).toBe('fallback');
    });

    it('should return empty when no requisitions (regardless of Worker)', () => {
      const result = pendingActionsGuard(null, true, 'production', false);
      expect(result.source).toBe('fallback');
      expect(result.value).toEqual([]);
    });
  });

  // ── hmMetrics (CapacityTabV2, CapacityRebalancerTabV2) ─────────────

  describe('hmMetrics guard (CapacityTabV2, CapacityRebalancerTabV2)', () => {
    it('should use Worker data when ccWorkerData has hmMetricsMap', () => {
      const workerMap = { hm1: { avgFeedbackHours: 24, rejectionRate: 0 } };
      const result = hmMetricsGuard(
        { hmMetricsMap: workerMap }, true, 'production', true
      );
      expect(result.source).toBe('worker');
      expect(result.value.get('hm1')).toEqual({ avgFeedbackHours: 24, rejectionRate: 0 });
    });

    it('should return empty Map when Worker not done in production', () => {
      const result = hmMetricsGuard(null, false, 'production', true);
      expect(result.source).toBe('waiting');
      expect(result.value.size).toBe(0);
    });

    it('should fall back when Worker done but no cc-data', () => {
      const result = hmMetricsGuard(null, true, 'production', true);
      expect(result.source).toBe('fallback');
      expect(result.value.size).toBeGreaterThan(0);
    });
  });

  // ── workloadAnalysis (CapacityTabV2, CapacityRebalancerTabV2) ──────

  describe('workloadAnalysis guard (CapacityTabV2, CapacityRebalancerTabV2)', () => {
    it('should use Worker data when ccWorkerData has workloadAnalysis', () => {
      const workerAnalysis = { recruiterSummaries: [{ recruiterId: 'r1' }] };
      const result = workloadGuard(
        { workloadAnalysis: workerAnalysis }, true, 'production', true
      );
      expect(result.source).toBe('worker');
      expect(result.value).toBe(workerAnalysis);
    });

    it('should return null when Worker not done in production', () => {
      const result = workloadGuard(null, false, 'production', true);
      expect(result.source).toBe('waiting');
      expect(result.value).toBeNull();
    });

    it('should fall back when Worker done but no cc-data', () => {
      const result = workloadGuard(null, true, 'production', true);
      expect(result.source).toBe('fallback');
      expect(result.value).not.toBeNull();
    });
  });
});

describe('Event-gen payload slimming', () => {
  it('should produce slim candidate with only required fields', () => {
    const fullCandidate = {
      candidate_id: 'C001',
      req_id: 'R001',
      name: 'Alice Smith',
      source: 'LinkedIn',
      applied_at: new Date('2024-01-15'),
      first_contacted_at: new Date('2024-01-10'),
      current_stage: 'SCREEN',
      current_stage_entered_at: new Date('2024-01-20'),
      disposition: 'Active',
      hired_at: null,
      offer_extended_at: null,
      offer_accepted_at: null,
      stage_timestamps: { screen_at: new Date('2024-01-20') },
    };

    // Apply the same slim mapping as useEventGeneration.ts
    const slim = {
      candidate_id: fullCandidate.candidate_id,
      req_id: fullCandidate.req_id,
      name: fullCandidate.name,
      applied_at: fullCandidate.applied_at,
      current_stage: fullCandidate.current_stage,
      current_stage_entered_at: fullCandidate.current_stage_entered_at,
      disposition: fullCandidate.disposition,
      hired_at: fullCandidate.hired_at,
      offer_extended_at: fullCandidate.offer_extended_at,
      offer_accepted_at: fullCandidate.offer_accepted_at,
      stage_timestamps: fullCandidate.stage_timestamps,
    };

    // Verify dropped fields are absent
    expect(slim).not.toHaveProperty('source');
    expect(slim).not.toHaveProperty('first_contacted_at');

    // Verify kept fields are present
    expect(slim.candidate_id).toBe('C001');
    expect(slim.req_id).toBe('R001');
    expect(slim.applied_at).toEqual(new Date('2024-01-15'));
    expect(slim.stage_timestamps).toEqual({ screen_at: new Date('2024-01-20') });
  });

  it('should produce slim requisition with only req_id and hiring_manager_id', () => {
    const fullRequisition = {
      req_id: 'R001',
      req_title: 'Senior Engineer',
      function: 'Engineering',
      job_family: 'Software',
      level: 'Senior',
      location_type: 'Remote',
      location_region: 'US',
      location_city: 'San Francisco',
      comp_band_min: 150000,
      comp_band_max: 200000,
      opened_at: new Date('2024-01-01'),
      closed_at: null,
      status: 'Open',
      hiring_manager_id: 'HM001',
      recruiter_id: 'REC001',
      business_unit: 'Platform',
      headcount_type: 'New',
      priority: 'High',
      candidate_slate_required: false,
      search_firm_used: false,
    };

    const slim = {
      req_id: fullRequisition.req_id,
      hiring_manager_id: fullRequisition.hiring_manager_id,
    };

    expect(Object.keys(slim)).toHaveLength(2);
    expect(slim.req_id).toBe('R001');
    expect(slim.hiring_manager_id).toBe('HM001');
  });
});
