import { boundedQuery } from '../boundedQuery';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('clears the deadline after a successful query', async () => {
  await expect(boundedQuery(Promise.resolve({ data: [1] }), 'Read')).resolves.toEqual({ data: [1] });
  expect(jest.getTimerCount()).toBe(0);
});

it('clears the deadline after a rejected query', async () => {
  await expect(boundedQuery(Promise.reject(new Error('Offline')), 'Read')).rejects.toThrow('Offline');
  expect(jest.getTimerCount()).toBe(0);
});

it('aborts a stalled transport and rejects with actionable guidance', async () => {
  let signal: AbortSignal | undefined;
  const request = new Promise<never>(() => {});
  const query = Object.assign(request, { abortSignal: (received: AbortSignal) => { signal = received; return request; } });
  const pending = boundedQuery(query, 'Candidate load');
  const assertion = expect(pending).rejects.toThrow('Candidate load timed out');
  jest.advanceTimersByTime(30000);
  await assertion;
  expect(signal?.aborted).toBe(true);
  expect(jest.getTimerCount()).toBe(0);
});

it('also bounds transports without abort support', async () => {
  const pending = boundedQuery(new Promise<never>(() => {}), 'Read', 5000);
  const assertion = expect(pending).rejects.toThrow('Read timed out');
  jest.advanceTimersByTime(5000);
  await assertion;
  expect(jest.getTimerCount()).toBe(0);
});

it('ignores a late transport result after timing out', async () => {
  let finish: (value: string) => void = () => {};
  const pending = boundedQuery(new Promise<string>(resolve => { finish = resolve; }), 'Read', 5000);
  const assertion = expect(pending).rejects.toThrow('timed out');
  jest.advanceTimersByTime(5000);
  finish('late');
  await assertion;
  expect(jest.getTimerCount()).toBe(0);
});
