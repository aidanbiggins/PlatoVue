export function createInterviewCalendarWorker(): Worker | null {
  try {
    return new Worker(new URL('./interviewCalendar.worker.ts', import.meta.url));
  } catch {
    return null;
  }
}
