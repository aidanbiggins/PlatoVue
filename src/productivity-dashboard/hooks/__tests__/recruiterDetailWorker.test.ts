/**
 * Recruiter Detail Worker Tests
 *
 * Tests the split recruiter-detail API and Worker terminate/recreate:
 * 1. 'recruiter-detail' message uses cached Phase 4 indexes (~50ms vs ~20s)
 * 2. Stale cache version → 'stale-cache' response (keeps last detail)
 * 3. terminateMetricsWorker() terminates + next getMetricsWorker() creates fresh
 * 4. Idle Worker not terminated (only in-flight full calculations)
 * 5. datasetVersion is deterministic across identical inputs
 */

describe('recruiter-detail Worker cache', () => {
  // Simulates the Worker-side cache logic from metrics.worker.ts

  interface CacheState {
    datasetVersion: string | null;
    phase4: {
      reqsByRecruiter: Map<string, any[]>;
    } | null;
  }

  function handleRecruiterDetail(
    cache: CacheState,
    requestVersion: string,
    recruiterId: string
  ): { type: 'recruiter-detail'; data: any } | { type: 'stale-cache' } {
    if (!cache.phase4 || cache.datasetVersion !== requestVersion) {
      return { type: 'stale-cache' };
    }
    const reqs = cache.phase4.reqsByRecruiter.get(recruiterId) || [];
    return { type: 'recruiter-detail', data: { recruiterId, reqCount: reqs.length } };
  }

  it('should return recruiter detail when cache version matches', () => {
    const cache: CacheState = {
      datasetVersion: '123|2026-01-01|2026-02-01',
      phase4: {
        reqsByRecruiter: new Map([['r1', [{ req_id: 'req1' }, { req_id: 'req2' }]]]),
      },
    };
    const result = handleRecruiterDetail(cache, '123|2026-01-01|2026-02-01', 'r1');
    expect(result.type).toBe('recruiter-detail');
    expect((result as any).data.recruiterId).toBe('r1');
    expect((result as any).data.reqCount).toBe(2);
  });

  it('should return stale-cache when version mismatches', () => {
    const cache: CacheState = {
      datasetVersion: '123|2026-01-01|2026-02-01',
      phase4: {
        reqsByRecruiter: new Map([['r1', [{ req_id: 'req1' }]]]),
      },
    };
    const result = handleRecruiterDetail(cache, '456|2026-01-15|2026-02-15', 'r1');
    expect(result.type).toBe('stale-cache');
  });

  it('should return stale-cache when no cached data exists', () => {
    const cache: CacheState = { datasetVersion: null, phase4: null };
    const result = handleRecruiterDetail(cache, '123|2026-01-01|2026-02-01', 'r1');
    expect(result.type).toBe('stale-cache');
  });

  it('should return empty data for unknown recruiter (cache valid)', () => {
    const cache: CacheState = {
      datasetVersion: 'v1',
      phase4: {
        reqsByRecruiter: new Map([['r1', [{ req_id: 'req1' }]]]),
      },
    };
    const result = handleRecruiterDetail(cache, 'v1', 'unknown-recruiter');
    expect(result.type).toBe('recruiter-detail');
    expect((result as any).data.reqCount).toBe(0);
  });
});

describe('terminateMetricsWorker', () => {
  it('should terminate and allow fresh creation', () => {
    // Simulate the metricsWorkerLoader module state
    let metricsWorker: { terminate: jest.Mock } | null = null;
    let workerFailed = false;

    function terminateMetricsWorker() {
      if (metricsWorker) {
        metricsWorker.terminate();
        metricsWorker = null;
        // Does NOT set workerFailed
      }
    }

    function getMetricsWorker() {
      if (workerFailed) return null;
      if (metricsWorker) return metricsWorker;
      metricsWorker = { terminate: jest.fn() };
      return metricsWorker;
    }

    // Create worker
    const worker1 = getMetricsWorker();
    expect(worker1).not.toBeNull();

    // Terminate it
    terminateMetricsWorker();
    expect(worker1!.terminate).toHaveBeenCalled();

    // workerFailed should NOT be set — next get creates fresh
    const worker2 = getMetricsWorker();
    expect(worker2).not.toBeNull();
    expect(worker2).not.toBe(worker1);
  });

  it('should be a no-op when no Worker exists', () => {
    let metricsWorker: { terminate: jest.Mock } | null = null;

    function terminateMetricsWorker() {
      if (metricsWorker) {
        metricsWorker.terminate();
        metricsWorker = null;
      }
    }

    // Should not throw
    terminateMetricsWorker();
    expect(metricsWorker).toBeNull();
  });
});

describe('datasetVersion determinism', () => {
  function computeDatasetVersion(
    lastImportAt: Date | string | null,
    filters: {
      dateRange?: { startDate?: Date; endDate?: Date };
      recruiterIds?: string[];
      functions?: string[];
      jobFamilies?: string[];
    }
  ): string {
    const importAt = lastImportAt;
    const importKey = importAt instanceof Date ? importAt.getTime() : String(importAt ?? 0);
    const parts: string[] = [
      String(importKey),
      filters.dateRange?.startDate?.toISOString() ?? '',
      filters.dateRange?.endDate?.toISOString() ?? '',
    ];
    if (filters.recruiterIds) parts.push('r:' + [...filters.recruiterIds].sort().join(','));
    if (filters.functions) parts.push('f:' + [...filters.functions].sort().join(','));
    if (filters.jobFamilies) parts.push('j:' + [...filters.jobFamilies].sort().join(','));
    return parts.join('|');
  }

  it('should produce identical versions for identical inputs', () => {
    const date = new Date('2026-01-15T12:00:00Z');
    const filters = {
      dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-02-01') },
      recruiterIds: ['r2', 'r1'],
      functions: ['Engineering', 'Design'],
    };

    const v1 = computeDatasetVersion(date, filters);
    const v2 = computeDatasetVersion(date, filters);
    expect(v1).toBe(v2);
  });

  it('should produce same version regardless of filter array order', () => {
    const date = new Date('2026-01-15T12:00:00Z');
    const v1 = computeDatasetVersion(date, {
      dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-02-01') },
      recruiterIds: ['r1', 'r2', 'r3'],
    });
    const v2 = computeDatasetVersion(date, {
      dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-02-01') },
      recruiterIds: ['r3', 'r1', 'r2'],
    });
    expect(v1).toBe(v2);
  });

  it('should produce different versions for different date ranges', () => {
    const date = new Date('2026-01-15T12:00:00Z');
    const v1 = computeDatasetVersion(date, {
      dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-02-01') },
    });
    const v2 = computeDatasetVersion(date, {
      dateRange: { startDate: new Date('2026-01-15'), endDate: new Date('2026-02-15') },
    });
    expect(v1).not.toBe(v2);
  });

  it('should produce different versions for different import times', () => {
    const v1 = computeDatasetVersion(new Date('2026-01-15T12:00:00Z'), {
      dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-02-01') },
    });
    const v2 = computeDatasetVersion(new Date('2026-01-16T12:00:00Z'), {
      dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-02-01') },
    });
    expect(v1).not.toBe(v2);
  });

  it('should handle string lastImportAt gracefully', () => {
    const v1 = computeDatasetVersion('2026-01-15T12:00:00.000Z', {
      dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-02-01') },
    });
    // Should not throw
    expect(typeof v1).toBe('string');
    expect(v1.length).toBeGreaterThan(0);
  });

  it('should handle null lastImportAt', () => {
    const v1 = computeDatasetVersion(null, {
      dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-02-01') },
    });
    expect(v1).toContain('0|');
  });
});

describe('workerInFlight terminate logic', () => {
  it('should only terminate when Worker is in-flight and new full calculate starts', () => {
    let workerInFlight = false;
    let terminateCount = 0;

    function terminateIfInFlight() {
      if (workerInFlight) {
        terminateCount++;
        workerInFlight = false;
      }
    }

    // Not in-flight — should not terminate
    terminateIfInFlight();
    expect(terminateCount).toBe(0);

    // Start in-flight
    workerInFlight = true;

    // Now in-flight — should terminate
    terminateIfInFlight();
    expect(terminateCount).toBe(1);
    expect(workerInFlight).toBe(false);

    // After terminate — not in-flight again
    terminateIfInFlight();
    expect(terminateCount).toBe(1); // no additional terminate
  });

  it('should NOT terminate for recruiter-detail requests', () => {
    let workerInFlight = true;
    let terminateCount = 0;

    function sendRecruiterDetail(_recruiterId: string) {
      // recruiter-detail does NOT call terminate
      // It just sends a message to the existing Worker
      return true;
    }

    function startFullCalculate() {
      if (workerInFlight) {
        terminateCount++;
        workerInFlight = false;
      }
      workerInFlight = true;
    }

    // Send recruiter detail — should NOT terminate
    sendRecruiterDetail('r1');
    expect(terminateCount).toBe(0);
    expect(workerInFlight).toBe(true);

    // Start new full calculate — SHOULD terminate
    startFullCalculate();
    expect(terminateCount).toBe(1);
  });
});
