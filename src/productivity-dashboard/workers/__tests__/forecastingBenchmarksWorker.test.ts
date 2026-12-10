// forecastingBenchmarks.worker — message round-trip.
//
// The Worker is the production path for the pass that used to freeze the
// On-Track Plan tab, so the contract worth locking in is the wire protocol:
// ack first (so the main thread cancels its fallback timer), benchmarks next
// (the plan renders from those), calibration last (a refinement that must not
// hold the plan up), and a failed backtest must not take the benchmarks down
// with it.
//
// It also checks the thing that would silently corrupt every date-based metric:
// the main thread sends epoch NUMBERS (~20x cheaper to structured-clone than
// Date objects), so the Worker has to rehydrate them before the services see
// them.

jest.mock('../../services/forecastingService', () => ({ buildPlanBenchmarks: jest.fn() }));
jest.mock('../../services/onTrackCalibrationService', () => ({ runCalibrationBacktest: jest.fn() }));
jest.mock('../../services/reqForecastService', () => ({ reqForecastChunks: jest.fn() }));

// CRA sets resetMocks:true, so grab the mocks through the module registry and
// re-establish their implementations in beforeEach.
const { buildPlanBenchmarks } = require('../../services/forecastingService');
const { runCalibrationBacktest } = require('../../services/onTrackCalibrationService');
const { reqForecastChunks } = require('../../services/reqForecastService');
const REQ_FORECASTS = [{ reqId: 'r1', etaP50Ms: 1, etaP75Ms: 2, pastBenchmark: false, monteCarlo: null, pipelineSize: 0, simulated: true }];
const AS_OF_MS = Date.UTC(2026, 9, 16);

const BENCHMARKS = { global: { cohortKey: 'global' }, byFunction: {} };
const METRICS = { sampleSize: 12, calibrationConfidence: 'medium' };

const OPENED_AT = Date.UTC(2026, 0, 1);
const APPLIED_AT = Date.UTC(2026, 1, 1);
const EVENT_AT = Date.UTC(2026, 2, 1);

type Posted = { id: string; type: string; data?: any; error?: string };

/**
 * Loads the Worker module against a stub `self`, capturing the message handler
 * it registers and everything it posts back.
 */
function loadWorker(): { send: (msg: any) => void; posted: Posted[] } {
  const posted: Posted[] = [];
  let handler: ((e: { data: any }) => void) | null = null;

  const addSpy = jest.spyOn(window, 'addEventListener')
    .mockImplementation((type: string, h: any) => {
      if (type === 'message') handler = h;
    });
  // The Worker posts through `self.postMessage` at call time, so the stub has
  // to stay in place for the whole test, not just the require.
  (window as any).postMessage = (msg: Posted) => { posted.push(msg); };

  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('../forecastingBenchmarks.worker');
  });

  addSpy.mockRestore();

  return {
    posted,
    send: (msg: any) => { handler?.({ data: msg }); },
  };
}

function computeMessage(overrides: Record<string, any> = {}) {
  return {
    type: 'compute',
    id: 'bench_1',
    epoch: 'epoch-a',
    requisitions: [{ req_id: 'r1', opened_at: OPENED_AT, closed_at: null, target_start_date: null }],
    candidates: [{
      candidate_id: 'c1', req_id: 'r1', applied_at: APPLIED_AT,
      first_contacted_at: null, current_stage_entered_at: null, hired_at: null,
      offer_extended_at: null, offer_accepted_at: null, rejected_at: null,
      withdrawn_at: null, offer_declined_at: null,
    }],
    events: [{ event_id: 'e1', req_id: 'r1', candidate_id: 'c1', event_at: EVENT_AT }],
    users: [],
    hmFriction: [],
    config: { stageMapping: { mappings: [] } },
    lookbackDays: 180,
    maxReqs: 50,
    asOfMs: AS_OF_MS,
    ...overrides,
  };
}

describe('forecastingBenchmarks worker', () => {
  const realPostMessage = window.postMessage;
  afterEach(() => { (window as any).postMessage = realPostMessage; });

  beforeEach(() => {
    buildPlanBenchmarks.mockReset().mockReturnValue(BENCHMARKS);
    runCalibrationBacktest.mockReset().mockReturnValue({ metrics: METRICS });
    reqForecastChunks.mockReset().mockImplementation(function* () { yield REQ_FORECASTS; });
  });

  it('acks, then posts benchmarks, then each open req\'s forecast in chunks, then calibration', () => {
    const { send, posted } = loadWorker();
    send(computeMessage());

    expect(posted.map((p) => p.type)).toEqual(['ack', 'benchmarks', 'req-forecasts', 'req-forecasts', 'calibration']);
    expect(posted.every((p) => p.id === 'bench_1')).toBe(true);
    expect(posted[1].data).toBe(BENCHMARKS);
    expect(posted[2]).toMatchObject({ data: REQ_FORECASTS, done: false });
    expect(posted[3]).toMatchObject({ data: [], done: true });
    expect(posted[4].data).toBe(METRICS);
  });

  it('forecasts every open req from the data date it is sent, with the Monte Carlo on', () => {
    const { send } = loadWorker();
    send(computeMessage());
    const [input, simulate] = reqForecastChunks.mock.calls[0];
    expect(input.asOf.getTime()).toBe(AS_OF_MS);
    expect(input.benchmarks).toBe(BENCHMARKS);
    expect(simulate).toBe(true);
  });

  it('keeps the benchmarks and still calibrates when the per-req forecasts fail', () => {
    reqForecastChunks.mockImplementation(() => ({ next: () => { throw new Error('forecast blew up'); }, [Symbol.iterator]() { return this; } }));
    const { send, posted } = loadWorker();
    send(computeMessage());
    expect(posted.map((p) => p.type)).toEqual(['ack', 'benchmarks', 'req-forecasts-failed', 'calibration']);
  });

  it('rehydrates epoch numbers back into Date objects before computing', () => {
    const { send } = loadWorker();
    send(computeMessage());

    const [reqs, cands, events] = buildPlanBenchmarks.mock.calls[0];
    expect(reqs[0].opened_at).toBeInstanceOf(Date);
    expect(reqs[0].opened_at.getTime()).toBe(OPENED_AT);
    // A missing date stays missing — null must never become the epoch.
    expect(reqs[0].closed_at).toBeNull();
    expect(cands[0].applied_at).toBeInstanceOf(Date);
    expect(cands[0].applied_at.getTime()).toBe(APPLIED_AT);
    expect(events[0].event_at).toBeInstanceOf(Date);
    expect(events[0].event_at.getTime()).toBe(EVENT_AT);
  });

  it('passes the caller-owned backtest window straight through', () => {
    const { send } = loadWorker();
    send(computeMessage());
    const input = runCalibrationBacktest.mock.calls[0][0];
    expect(input.lookbackDays).toBe(180);
    expect(input.maxReqs).toBe(50);
  });

  it('reports an error rather than an empty benchmark set when the pass throws', () => {
    buildPlanBenchmarks.mockImplementation(() => { throw new Error('bad data'); });
    const { send, posted } = loadWorker();
    send(computeMessage());

    expect(posted.map((p) => p.type)).toEqual(['ack', 'error']);
    expect(posted[1].error).toBe('bad data');
    // The backtest is never attempted without benchmarks to measure against.
    expect(runCalibrationBacktest).not.toHaveBeenCalled();
  });

  it('keeps the benchmarks when only the backtest fails', () => {
    runCalibrationBacktest.mockImplementation(() => { throw new Error('backtest blew up'); });
    const { send, posted } = loadWorker();
    send(computeMessage());

    expect(posted.map((p) => p.type)).toEqual(['ack', 'benchmarks', 'req-forecasts', 'req-forecasts', 'calibration-failed']);
    expect(posted[1].data).toBe(BENCHMARKS);
  });

  it('ignores messages that are not a compute request', () => {
    const { send, posted } = loadWorker();
    send({ type: 'something-else', id: 'x' });
    expect(posted).toHaveLength(0);
    expect(buildPlanBenchmarks).not.toHaveBeenCalled();
  });
});
