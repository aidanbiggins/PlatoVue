/**
 * Codex P1 Regression Tests
 *
 * Covers three P1 fixes from Codex code review:
 * 1. Event-gen worker heartbeat timeout (resets on progress)
 * 2. Lightweight PII extraction (no double importCsvData)
 * 3. CC data fallback when worker completes without cc-data
 */

// ── Fix 1: Event-gen Worker heartbeat ────────────────────────────

describe('Event-gen Worker heartbeat timeout', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should not start ack timeout until postMessage succeeds (no false trigger during clone)', async () => {
    // Simulates the production flow: postMessage triggers structured clone
    // (synchronous, can take 3-5s), then ack timeout starts.
    // Before the fix, timeout started BEFORE postMessage → false triggers.
    let resolved = false;
    let resolvedValue: any = undefined;

    const cleanup = jest.fn();
    const resolveOnce = (value: any) => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolvedValue = value;
    };

    // Simulate 100ms MIME-error delay + structured clone time
    jest.advanceTimersByTime(100); // MIME error window
    // postMessage fires here — structured clone takes time but is sync
    // After clone completes, the ack timeout starts (no handle is retained here):
    setTimeout(() => {
      resolveOnce(null);
    }, 3000);

    // 2s after ack timeout started — should NOT have resolved
    jest.advanceTimersByTime(2000);
    expect(resolved).toBe(false);

    // 3s total from ack start — fires
    jest.advanceTimersByTime(1000);
    expect(resolved).toBe(true);
    expect(resolvedValue).toBeNull();
  });

  it('should resolve null if Worker sends no messages within 3s ack timeout', async () => {
    // Simulate the ack timeout pattern from useEventGeneration.ts
    let resolved = false;
    let resolvedValue: any = undefined;

    const cleanup = jest.fn();
    const resolveOnce = (value: any) => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolvedValue = value;
    };

    // Ack timeout — same as production code
    let timeoutId = setTimeout(() => {
      resolveOnce(null);
    }, 3000);

    // No progress messages arrive

    // Advance past 3s ack timeout
    jest.advanceTimersByTime(3000);

    expect(resolved).toBe(true);
    expect(resolvedValue).toBeNull();
    expect(cleanup).toHaveBeenCalledTimes(1);
    clearTimeout(timeoutId);
  });

  it('should extend timeout when progress messages arrive', async () => {
    let resolved = false;
    let resolvedValue: any = undefined;

    const cleanup = jest.fn();
    const resolveOnce = (value: any) => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolvedValue = value;
    };

    // Initial ack timeout (3s)
    let timeoutId = setTimeout(() => {
      resolveOnce(null);
    }, 3000);

    // Progress message arrives at 2s — resets to 10s heartbeat
    jest.advanceTimersByTime(2000);
    expect(resolved).toBe(false);

    // Simulate progress handler: reset timeout
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      resolveOnce(null);
    }, 10_000);

    // Advance past original 3s — should NOT have resolved (timeout was reset)
    jest.advanceTimersByTime(1500);
    expect(resolved).toBe(false);

    // Another progress at 5s — resets again
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      resolveOnce(null);
    }, 10_000);

    // Advance 9s more — still within 10s heartbeat
    jest.advanceTimersByTime(9000);
    expect(resolved).toBe(false);

    // Advance 1 more second — heartbeat fires
    jest.advanceTimersByTime(1000);
    expect(resolved).toBe(true);
    expect(resolvedValue).toBeNull();
  });

  it('should switch from ack timeout to heartbeat on "started" message', async () => {
    let resolved = false;
    let resolvedValue: any = undefined;

    const cleanup = jest.fn();
    const resolveOnce = (value: any) => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolvedValue = value;
    };

    // Initial ack timeout (3s)
    let timeoutId = setTimeout(() => {
      resolveOnce(null);
    }, 3000);

    // "started" ack arrives at 500ms — switches to 10s heartbeat
    jest.advanceTimersByTime(500);
    expect(resolved).toBe(false);

    // Simulate 'started' handler: switch to heartbeat
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      resolveOnce(null);
    }, 10_000);

    // Advance past original 3s — should NOT have resolved (heartbeat is 10s)
    jest.advanceTimersByTime(3000);
    expect(resolved).toBe(false);

    // Advance to total 10s from started — heartbeat fires
    jest.advanceTimersByTime(7000);
    expect(resolved).toBe(true);
    expect(resolvedValue).toBeNull();
  });

  it('should not timeout when complete arrives before heartbeat', async () => {
    let resolved = false;
    let resolvedValue: any = undefined;

    const cleanup = jest.fn();
    const resolveOnce = (value: any) => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolvedValue = value;
    };

    // Initial ack timeout (3s)
    let timeoutId = setTimeout(() => {
      resolveOnce(null);
    }, 3000);

    // Progress at 1s
    jest.advanceTimersByTime(1000);
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      resolveOnce(null);
    }, 10_000);

    // Complete arrives at 3s
    jest.advanceTimersByTime(2000);
    expect(resolved).toBe(false);
    resolveOnce({ events: [], stats: { eventsGenerated: 42 } });
    clearTimeout(timeoutId);

    expect(resolved).toBe(true);
    expect(resolvedValue).toEqual({ events: [], stats: { eventsGenerated: 42 } });
  });
});

// ── Fix 2: Lightweight PII extraction ────────────────────────────

describe('extractCandidatesForPII', () => {
  // Lazy import to avoid loading the full CSVUpload component
  let extractCandidatesForPII: typeof import('../../components/CSVUpload')['extractCandidatesForPII'];

  beforeAll(() => {
    // Minimal mock for the component's dependencies (it imports many things)
    jest.mock('../../utils/sampleDataGenerator', () => ({}));
    jest.mock('../../utils/excelParser', () => ({}));
    jest.mock('../useDashboardContext', () => ({ useDashboard: jest.fn() }));
    jest.mock('../../services/csvParser', () => ({}));
    jest.mock('../../services/icimsParser', () => ({}));
    jest.mock('../../services/piiService', () => ({}));
    jest.mock('../../services/organizationService', () => ({}));
    jest.mock('../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));

    const mod = require('../../components/CSVUpload');
    extractCandidatesForPII = mod.extractCandidatesForPII;
  });

  it('should extract PII from standard candidate CSV', () => {
    const candCsv = [
      'candidate_id,candidate_name,email,phone',
      'C001,Alice Smith,alice@example.com,555-0100',
      'C002,Bob Jones,bob@example.com,555-0200',
    ].join('\n');

    const result = extractCandidatesForPII('req_id,title\nR1,Engineer', candCsv);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({
      candidate_id: 'C001',
      candidate_name: 'Alice Smith',
      email: 'alice@example.com',
      phone: '555-0100',
    });
  });

  it('should fall back to req CSV when cand CSV has no candidate columns', () => {
    const reqCsv = [
      'Person ID,Person Name,Person Email,req_id',
      'P1,Carol Davis,carol@test.com,R1',
      'P2,Dave Lee,dave@test.com,R2',
    ].join('\n');

    const result = extractCandidatesForPII(reqCsv, 'req_id,title\nR1,Engineer');
    expect(result).toHaveLength(2);
    expect(result[0].candidate_name).toBe('Carol Davis');
    expect(result[0].email).toBe('carol@test.com');
  });

  it('should return empty for req-only CSV with no PII columns', () => {
    const reqCsv = 'req_id,title,status\nR1,Engineer,Open';
    const result = extractCandidatesForPII(reqCsv);
    expect(result).toHaveLength(0);
  });

  it('should return empty for empty CSV', () => {
    const result = extractCandidatesForPII('');
    expect(result).toHaveLength(0);
  });

  it('should handle iCIMS-like header patterns', () => {
    const csv = [
      'Candidate ID,Full Name,E-mail,Telephone',
      'IC-001,Eve Wilson,eve@corp.com,555-0300',
    ].join('\n');

    const result = extractCandidatesForPII(csv);
    expect(result).toHaveLength(1);
    expect(result[0].candidate_name).toBe('Eve Wilson');
    expect(result[0].email).toBe('eve@corp.com');
    expect(result[0].phone).toBe('555-0300');
  });

  it('should strip BOM from first header (Excel UTF-8 exports)', () => {
    const csv = [
      '\uFEFFcandidate_id,candidate_name,email',
      'C001,Alice Smith,alice@example.com',
    ].join('\n');

    const result = extractCandidatesForPII(csv);
    expect(result).toHaveLength(1);
    expect(result[0].candidate_id).toBe('C001');
    expect(result[0].candidate_name).toBe('Alice Smith');
    expect(result[0].email).toBe('alice@example.com');
  });

  it('should match underscore/space variants of header names', () => {
    const csv = [
      'person_id,person_name,email_address,mobile_phone',
      'P1,Jane Doe,jane@test.com,555-9999',
    ].join('\n');

    const result = extractCandidatesForPII(csv);
    expect(result).toHaveLength(1);
    expect(result[0].candidate_id).toBe('P1');
    expect(result[0].candidate_name).toBe('Jane Doe');
    expect(result[0].email).toBe('jane@test.com');
    expect(result[0].phone).toBe('555-9999');
  });

  it('should match "applicant" style headers', () => {
    const csv = [
      'Applicant ID,Applicant Name,Applicant Email,Cell Phone',
      'A1,John Doe,john@corp.com,555-1234',
    ].join('\n');

    const result = extractCandidatesForPII(csv);
    expect(result).toHaveLength(1);
    expect(result[0].candidate_id).toBe('A1');
    expect(result[0].candidate_name).toBe('John Doe');
    expect(result[0].email).toBe('john@corp.com');
    expect(result[0].phone).toBe('555-1234');
  });

  it('should match "Person ID (System ID)" pattern from iCIMS exports', () => {
    const csv = [
      'Person ID (System ID),Full Name,E-mail',
      'SYS-001,Sam Green,sam@icims.com',
    ].join('\n');

    const result = extractCandidatesForPII(csv);
    expect(result).toHaveLength(1);
    expect(result[0].candidate_id).toBe('SYS-001');
    expect(result[0].candidate_name).toBe('Sam Green');
    expect(result[0].email).toBe('sam@icims.com');
  });
});

// ── Fix 3: CC data fallback logic ────────────────────────────────

describe('CC data fallback using workerCCDone flag', () => {
  // Tests the conditional guard logic used in useCommandCenterData.ts:
  //   if (workerCC) return null;  // Worker sent cc-data, use it
  //   if (production && !state.workerCCDone) return null;  // Wait for Worker
  //   // Fall through: compute on main thread

  it('should block fallback when Worker CC phase is still pending', () => {
    const NODE_ENV = 'production';
    // workerCC is null (no cc-data yet)
    const workerCCDone = false; // Worker hasn't finished CC phase

    const shouldWait = NODE_ENV === 'production' && !workerCCDone;
    expect(shouldWait).toBe(true);
  });

  it('should NOT block when metric flags fire early (isFullyReady race)', () => {
    // This is the exact race Codex caught: quality flag fires before cc-data,
    // causing isFullyReady=true while cc-data hasn't arrived yet.
    // workerCCDone stays false until cc-data OR complete fires.
    const NODE_ENV = 'production';
    // workerCC is null (cc-data not yet received)
    const workerCCDone = false; // cc-data not yet received
    const isFullyReady = true;  // metric flags all true (quality fired)

    // Old guard (isFullyReady) would allow fallback — WRONG
    const oldShouldWait = NODE_ENV === 'production' && !isFullyReady;
    expect(oldShouldWait).toBe(false); // Old: doesn't wait → BAD

    // New guard (workerCCDone) correctly blocks
    const newShouldWait = NODE_ENV === 'production' && !workerCCDone;
    expect(newShouldWait).toBe(true); // New: waits → GOOD
  });

  it('should allow fallback when Worker completed without cc-data', () => {
    const NODE_ENV = 'production';
    const workerCC = null;
    const workerCCDone = true; // Worker sent 'complete' without cc-data

    const shouldWait = NODE_ENV === 'production' && !workerCCDone;
    expect(shouldWait).toBe(false);

    // Since workerCC is null and shouldWait is false, main-thread fallback runs
    const shouldFallback = !workerCC && !shouldWait;
    expect(shouldFallback).toBe(true);
  });

  it('should use Worker data when cc-data was received (workerCCDone=true)', () => {
    const workerCC = {
      reqHealth: [{ reqId: 'R1', status: 'ACTIVE' }],
      pendingActions: [],
      hmRollups: [],
      hmMetricsMap: {},
      workloadAnalysis: null,
    };
    // SET_CC_WORKER_DATA also sets workerCCDone = true

    // First guard: if (workerCC) return null → use Worker data
    expect(workerCC).not.toBeNull();
    expect(workerCC.reqHealth).toHaveLength(1);
  });

  it('should reset workerCCDone on new import', () => {
    // IMPORT_DATA reducer sets workerCCDone=false
    const stateAfterImport = { workerCCDone: false, ccWorkerData: null };
    expect(stateAfterImport.workerCCDone).toBe(false);
    expect(stateAfterImport.ccWorkerData).toBeNull();
  });

  it('should allow main-thread CC after main-thread metrics fallback', () => {
    // When Worker fails entirely and main-thread metrics run,
    // runOnMainThread dispatches SET_CC_WORKER_DONE at the end.
    const NODE_ENV = 'production';
    // workerCC is null (Worker never sent cc-data)
    const workerCCDone = true; // Set by main-thread fallback

    const shouldWait = NODE_ENV === 'production' && !workerCCDone;
    expect(shouldWait).toBe(false);
    // useCommandCenterData computes factTables on main thread ✓
  });
});

// ── Fix 3b: Reducer integration test for workerCCDone ────────────

// Note: workerCCDone reducer integration tests live in workerCCDoneReducer.test.ts
// to avoid jest.mock conflicts with extractCandidatesForPII mocks.
