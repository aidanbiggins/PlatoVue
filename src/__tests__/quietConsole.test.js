// Production builds drop console.log/debug; warnings and errors still print,
// the perf harness keeps its logs, and localStorage can turn them back on.

import { quietProductionConsole } from '../quietConsole';

const original = { log: console.log, debug: console.debug, warn: console.warn, error: console.error };

afterEach(() => {
  Object.assign(console, original);
  window.localStorage.clear();
});

it('does nothing outside a production build', () => {
  expect(quietProductionConsole({ NODE_ENV: 'test' })).toBe(false);
  expect(console.log).toBe(original.log);
});

it('silences log and debug in production, and leaves warn and error', () => {
  expect(quietProductionConsole({ NODE_ENV: 'production' })).toBe(true);
  expect(console.log).not.toBe(original.log);
  expect(console.debug).not.toBe(original.debug);
  expect(console.warn).toBe(original.warn);
  expect(console.error).toBe(original.error);
});

it('keeps logs for the perf harness build', () => {
  expect(quietProductionConsole({ NODE_ENV: 'production', REACT_APP_PERF_HARNESS: 'true' })).toBe(false);
  expect(console.log).toBe(original.log);
});

it('keeps logs when a support session opts in', () => {
  window.localStorage.setItem('platovue_debug_logs', '1');
  expect(quietProductionConsole({ NODE_ENV: 'production' })).toBe(false);
  expect(console.log).toBe(original.log);
});
