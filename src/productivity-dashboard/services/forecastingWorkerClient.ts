import type { ForecastInput, ForecastResult, SimulationParameters } from './probabilisticEngine';
import { getForecastingWorker, resetForecastingWorker } from '../workers/forecastingWorkerLoader';

interface PendingForecast {
  resolve: (results: (ForecastResult | null)[]) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
}

interface ForecastSession {
  worker: Worker;
  pending: Map<string, PendingForecast>;
  detach: () => void;
}

let session: ForecastSession | null = null;
let nextRequestId = 0;

function closeSession(current: ForecastSession, error: Error): void {
  current.detach();
  resetForecastingWorker(current.worker);
  if (session === current) session = null;
  for (const request of current.pending.values()) {
    request.cleanup();
    request.reject(error);
  }
  current.pending.clear();
}

function attachSession(worker: Worker): ForecastSession {
  const current: ForecastSession = { worker, pending: new Map(), detach: () => {} };
  const onMessage = (event: MessageEvent) => {
    const response = event.data;
    if (!response || typeof response.id !== 'string') return;
    const request = current.pending.get(response.id);
    if (!request) return;
    current.pending.delete(response.id);
    request.cleanup();
    if (response.error || !Array.isArray(response.results)) {
      request.reject(new Error('The forecast could not be calculated. Please try again.'));
    } else {
      request.resolve(response.results);
    }
  };
  const onFailure = () => closeSession(current, new Error('The forecast worker stopped unexpectedly. Please try again.'));
  worker.addEventListener('message', onMessage);
  worker.addEventListener('error', onFailure);
  worker.addEventListener('messageerror', onFailure);
  current.detach = () => {
    worker.removeEventListener('message', onMessage);
    worker.removeEventListener('error', onFailure);
    worker.removeEventListener('messageerror', onFailure);
  };
  return current;
}

export async function runForecastWorker(
  inputs: ForecastInput[],
  params: SimulationParameters,
  signal?: AbortSignal,
): Promise<(ForecastResult | null)[] | undefined> {
  if (signal?.aborted) throw new DOMException('Forecast cancelled', 'AbortError');
  const worker = getForecastingWorker();
  if (!worker) return undefined;
  if (!session || session.worker !== worker) {
    if (session) closeSession(session, new Error('The forecast worker restarted. Please try again.'));
    session = attachSession(worker);
  }
  const current = session;
  return new Promise((resolve, reject) => {
    const id = `forecast-${++nextRequestId}`;
    const onAbort = () => {
      const request = current.pending.get(id);
      if (!request) return;
      current.pending.delete(id);
      request.cleanup();
      reject(new DOMException('Forecast cancelled', 'AbortError'));
      if (current.pending.size === 0) closeSession(current, new Error('Forecast cancelled'));
    };
    const timer = setTimeout(() => closeSession(current, new Error('The forecast took too long. Please try again with a smaller pipeline.')), 60000);
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    current.pending.set(id, { resolve, reject, cleanup });
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      worker.postMessage({ id, inputs, params });
    } catch {
      current.pending.delete(id);
      cleanup();
      reject(new Error('The forecast could not be sent to the calculation worker. Please try again.'));
    }
  });
}
