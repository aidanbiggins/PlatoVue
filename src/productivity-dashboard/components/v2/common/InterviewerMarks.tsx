/**
 * What an interviewer gave on an application, beside their name: each filed
 * scorecard's recommendation in its colour, or owed / overdue / not filed, or
 * when they are booked, or, for someone who only hosted (a lunch), that no
 * scorecard is expected. Marks read earliest first, and a run of the same
 * result reads once with its count ("overdue ×6").
 *
 *   {interviewerName}<Marks marks={person.marks} />
 */
import React from 'react';
import { format } from 'date-fns';
import { NA } from '../format';
import type { InterviewerMark } from '../../../services/roleInterviewsService';
import { HOSTED_SITTING_LABEL } from '../../../services/interviewCalendarService';
import { recommendationClass, recommendationLabel } from '../interview-calendar/calendarFormat';

/** A filed scorecard's recommendation on screen: the vote in its colour, or a muted dash when none was recorded. */
export const Vote = ({ recommendation }: { recommendation: string | null }) => {
  const label = recommendationLabel(recommendation);
  return label
    ? <span className={`font-medium ${recommendationClass(recommendation)}`}>{label}</span>
    : <span className="text-muted-foreground">{NA}<span className="sr-only"> no recommendation recorded</span></span>;
};

/** What one interviewer gave, beside their name: the vote, or owed / overdue / not filed, or when they are booked. */
export const Mark = ({ mark }: { mark: InterviewerMark }) => {
  switch (mark.kind) {
    case 'vote': return <Vote recommendation={mark.recommendation} />;
    case 'owed': return <span className={mark.overdue ? 'text-warning' : 'text-muted-foreground'}>{mark.overdue ? 'overdue' : 'owed'}<span className="sr-only"> scorecard</span></span>;
    case 'notFiled': return <span className="text-muted-foreground">not filed</span>;
    case 'hosted': return <span className="text-muted-foreground">{HOSTED_SITTING_LABEL.toLowerCase()}</span>;
    default: return <span className="text-muted-foreground tabular-nums">booked {format(mark.at, 'MMM d')}</span>;
  }
};

/** One mark's identity, so the same result twice in a row reads once with a count ("overdue ×6"). */
export const markKey = (mark: InterviewerMark): string => {
  switch (mark.kind) {
    case 'vote': return `vote:${mark.recommendation ?? ''}`;
    case 'owed': return mark.overdue ? 'overdue' : 'owed';
    case 'booked': return `booked:${format(mark.at, 'yyyy-MM-dd')}`;
    default: return mark.kind;
  }
};

/** An interviewer's marks after their name (" · Yes, overdue ×2"); nothing when there are none. */
export const Marks = ({ marks }: { marks: InterviewerMark[] }) => {
  if (marks.length === 0) return null;
  // Earliest first; a run of the same result is one entry with its count.
  const runs: Array<{ mark: InterviewerMark; count: number }> = [];
  for (const mark of marks) {
    const last = runs[runs.length - 1];
    if (last && markKey(last.mark) === markKey(mark)) last.count++;
    else runs.push({ mark, count: 1 });
  }
  return (
    <>
      <span className="text-muted-foreground"> · </span>
      {runs.map(({ mark, count }, index) => (
        <React.Fragment key={`${mark.eventId}:${index}`}>
          {index > 0 && <span className="text-muted-foreground">, </span>}
          <Mark mark={mark} />
          {count > 1 && <span className="tabular-nums text-muted-foreground"> ×{count}</span>}
        </React.Fragment>
      ))}
    </>
  );
};
