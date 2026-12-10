// Weeks start on Monday everywhere in PlatoVue. A worker is its own bundle,
// so it loads the setting itself; without it the calendar's first week
// would start on Sunday while the page's weeks start on Monday.
import '../../weekStart';
import { buildInterviewCalendar, type InterviewCalendarInput } from '../services/interviewCalendarService';

const workerScope = globalThis as unknown as Worker;

workerScope.addEventListener('message', (event: MessageEvent<{ type: string; id: string; input: InterviewCalendarInput }>) => {
  if (event.data?.type !== 'build') return;
  const { id, input } = event.data;
  workerScope.postMessage({ type: 'started', id });
  try {
    workerScope.postMessage({ type: 'complete', id, result: buildInterviewCalendar(input) });
  } catch {
    workerScope.postMessage({ type: 'error', id });
  }
});
