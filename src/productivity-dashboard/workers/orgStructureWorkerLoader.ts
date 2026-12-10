export function createOrgStructureWorker(): Worker | null {
  if (process.env.NODE_ENV !== 'production' || typeof Worker === 'undefined') return null;
  return new Worker(new URL('./orgStructure.worker.ts', import.meta.url));
}
