// Separate module so Jest can mock it: import.meta.url does not parse in the
// CommonJS test environment. Single expression, so webpack bundles the worker
// as its own entry.
export function createOpenReqBuildWorker(): Worker | null {
  try {
    return new Worker(new URL('./openReqBuild.worker.ts', import.meta.url));
  } catch {
    return null;
  }
}
