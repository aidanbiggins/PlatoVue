// What each interviewer gave a candidate, beside their name on the role page.
import { interviewerResults } from '../roleInterviewsService';
import type { CalendarInterview, CalendarInterviewer } from '../interviewCalendarService';

const now = new Date(2026, 9, 5, 12);
const person = (id: string, scorecard: string | null | false): CalendarInterviewer => ({
  id, name: id, response: 'accepted', kitCount: 1, windowCount: 1, experienced: true, partial: false,
  scorecard: scorecard === false ? null : { submittedAt: now, recommendation: scorecard },
});
const iv = (eventId: string, start: Date, interviewers: CalendarInterviewer[], status: CalendarInterview['status'] = 'completed', candidateClosed = false): CalendarInterview =>
  ({ eventId, status, candidateClosed, startedAt: start, endedAt: new Date(start.getTime() + 3600000), interviewers } as unknown as CalendarInterview);

describe('interviewerResults', () => {
  it('lists each person once with one mark per interview they sat, earliest first', () => {
    // Latest first, as the group holds them.
    const interviews = [
      iv('e3', new Date(2026, 9, 5, 9), [person('a', false)]),
      iv('e2', new Date(2026, 9, 1, 9), [person('a', 'no'), person('b', false)]),
      iv('e1', new Date(2026, 8, 20, 9), [person('a', 'strong_yes')]),
    ];
    const results = interviewerResults({ interviews, interviewers: [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }] }, now, { chaseAfterHours: 24 });
    expect(results[0].marks).toEqual([
      { kind: 'vote', recommendation: 'strong_yes', eventId: 'e1' },
      { kind: 'vote', recommendation: 'no', eventId: 'e2' },
      // Three hours ago: owed, not yet past the chase line.
      { kind: 'owed', overdue: false, eventId: 'e3' },
    ]);
    expect(results[1].marks).toEqual([{ kind: 'owed', overdue: true, eventId: 'e2' }]);
  });

  it('says booked only for someone who has not sat yet; not filed once the candidate is closed; a cancelled interview says nothing', () => {
    const interviews = [
      iv('e9', new Date(2026, 9, 9, 9), [person('a', false), person('b', false)], 'booked'),
      iv('e8', new Date(2026, 9, 2, 9), [person('b', false)], 'completed', true),
      iv('e7', new Date(2026, 9, 1, 9), [person('c', false)], 'cancelled'),
    ];
    const results = interviewerResults({ interviews, interviewers: [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }, { id: 'c', name: 'c' }] }, now, { chaseAfterHours: 24 });
    expect(results[0].marks).toEqual([{ kind: 'booked', at: new Date(2026, 9, 9, 9), eventId: 'e9' }]);
    expect(results[1].marks).toEqual([{ kind: 'notFiled', eventId: 'e8' }]);
    expect(results[2].marks).toEqual([]);
  });
});
