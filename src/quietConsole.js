/**
 * console.log and console.debug do nothing in a production build.
 *
 * Route renders, auth transitions and the data pipeline log as they go: about
 * 80 messages over one boot and a navigation. That is noise in remote
 * debugging and a small CPU and memory cost on a phone, where each message
 * keeps its arguments alive in the console buffer. Warnings and errors still
 * print.
 *
 * Kept on for the local perf harness (its probes read these lines), and on
 * demand in production with localStorage `platovue_debug_logs` = "1".
 */
export function quietProductionConsole(env = process.env) {
  if (env.NODE_ENV !== 'production' || env.REACT_APP_PERF_HARNESS === 'true') return false;
  try {
    if (window.localStorage.getItem('platovue_debug_logs') === '1') return false;
  } catch {
    // Storage blocked: stay quiet.
  }
  const noop = () => {};
  console.log = noop;
  console.debug = noop;
  return true;
}

quietProductionConsole();
