export function createInterviewerLoadWorker(): Worker | null {
  try {
    return new Worker(new URL('./interviewerLoad.worker.ts', import.meta.url));
  } catch {
    return null;
  }
}
