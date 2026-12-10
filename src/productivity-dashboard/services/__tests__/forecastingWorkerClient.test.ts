import { runForecastWorker } from '../forecastingWorkerClient';
import { getForecastingWorker, resetForecastingWorker } from '../../workers/forecastingWorkerLoader';
import type { ForecastInput, SimulationParameters } from '../probabilisticEngine';

jest.mock('../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(), resetForecastingWorker: jest.fn() }));

class FakeWorker extends EventTarget {
  postMessage = jest.fn();
  reply(data: unknown) { this.dispatchEvent(new MessageEvent('message', { data })); }
}

const inputs = [] as ForecastInput[];
const params = {} as SimulationParameters;
let worker: FakeWorker;

beforeEach(() => {
  jest.useFakeTimers();
  worker = new FakeWorker();
  (getForecastingWorker as jest.Mock).mockReturnValue(worker);
  (resetForecastingWorker as jest.Mock).mockClear();
});

afterEach(() => { worker.dispatchEvent(new Event('error')); jest.useRealTimers(); });

it('correlates concurrent responses without keeping request timers', async () => {
  const first = runForecastWorker(inputs, params);
  const second = runForecastWorker(inputs, params);
  const [firstId, secondId] = worker.postMessage.mock.calls.map(call => call[0].id);
  expect(firstId).not.toBe(secondId);
  worker.reply({ id: 'unrelated', results: [] });
  worker.reply({ id: secondId, results: [null] });
  worker.reply({ id: firstId, results: [] });
  expect(await first).toEqual([]);
  expect(await second).toEqual([null]);
  expect(jest.getTimerCount()).toBe(0);
});

it.each(['error', 'messageerror'])('rejects all pending requests on %s and allows a fresh worker', async eventName => {
  const first = runForecastWorker(inputs, params).catch(error => error);
  const second = runForecastWorker(inputs, params).catch(error => error);
  worker.dispatchEvent(new Event(eventName));
  expect((await first).message).toContain('stopped unexpectedly');
  expect((await second).message).toContain('stopped unexpectedly');
  expect(resetForecastingWorker).toHaveBeenCalledWith(worker);
  expect(jest.getTimerCount()).toBe(0);
  worker = new FakeWorker();
  (getForecastingWorker as jest.Mock).mockReturnValue(worker);
  const retried = runForecastWorker(inputs, params);
  worker.reply({ id: worker.postMessage.mock.calls[0][0].id, results: [] });
  expect(await retried).toEqual([]);
});

it('terminates a stalled worker after the deadline', async () => {
  const result = runForecastWorker(inputs, params).catch(error => error);
  jest.advanceTimersByTime(60000);
  expect((await result).message).toContain('took too long');
  expect(resetForecastingWorker).toHaveBeenCalledWith(worker);
  expect(jest.getTimerCount()).toBe(0);
});

it('cleans up a request that cannot be cloned', async () => {
  worker.postMessage.mockImplementationOnce(() => { throw new Error('DataCloneError'); });
  await expect(runForecastWorker(inputs, params)).rejects.toThrow('could not be sent');
  expect(jest.getTimerCount()).toBe(0);
});

it('rejects malformed correlated responses instead of hanging', async () => {
  const result = runForecastWorker(inputs, params);
  worker.reply(null);
  worker.reply({ id: worker.postMessage.mock.calls[0][0].id });
  await expect(result).rejects.toThrow('could not be calculated');
  expect(jest.getTimerCount()).toBe(0);
});

it('cancels one request without cancelling another, then terminates idle work', async () => {
  const firstController = new AbortController();
  const secondController = new AbortController();
  const first = runForecastWorker(inputs, params, firstController.signal).catch(error => error);
  const second = runForecastWorker(inputs, params, secondController.signal).catch(error => error);
  firstController.abort();
  expect((await first).name).toBe('AbortError');
  expect(resetForecastingWorker).not.toHaveBeenCalled();
  secondController.abort();
  expect((await second).name).toBe('AbortError');
  expect(resetForecastingWorker).toHaveBeenCalledWith(worker);
  expect(jest.getTimerCount()).toBe(0);
});

it('does not send an already cancelled request', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(runForecastWorker(inputs, params, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(worker.postMessage).not.toHaveBeenCalled();
});

it('returns the explicit main-thread fallback marker when no worker is available', async () => {
  (getForecastingWorker as jest.Mock).mockReturnValue(null);
  expect(await runForecastWorker(inputs, params)).toBeUndefined();
});
