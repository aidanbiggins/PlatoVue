export function getIngestWorker(): Worker | null {
  if (process.env.NODE_ENV !== 'production') return null;
  try {
    return new Worker(new URL('./ingest.worker.ts', import.meta.url));
  } catch {
    return null;
  }
}
