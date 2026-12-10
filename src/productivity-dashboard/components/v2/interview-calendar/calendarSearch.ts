/**
 * The interview calendar's search and tab filters. It lives beside the page,
 * not in the service layer: a search reads the candidate names the viewer
 * may see, and names stay in the UI.
 */
import { CALENDAR_STAGE_LABEL, type CalendarInterview, type CalendarStage } from '../../../services/interviewCalendarService';
import { candidateRowLabel } from '../../../services/atsLinks';

export interface CalendarFilters {
  /** Empty = every stage. */
  stages: CalendarStage[];
  interviewerId: string | null;
  /** Words that must all appear in the interview's text (candidate, role, people, interview name). */
  query: string;
}

/**
 * What a search reads for an interview. `shownName` is the candidate name the viewer
 * may see (null otherwise); `display` applies the page's name mask.
 */
export function interviewSearchText(
  iv: CalendarInterview,
  shownName: string | null,
  display: (value: string) => string = v => v,
): string {
  const people = [iv.recruiterName, iv.hiringManagerName, iv.scheduledByName, ...iv.interviewers.map(p => p.name)]
    .filter((v): v is string => !!v)
    .map(display);
  return [
    // What the page prints for the candidate: the name when the viewer may
    // see it, else the id-derived label ("Application 10000001").
    shownName ? display(shownName) : candidateRowLabel(null, iv.candidateId),
    iv.atsCandidateId,
    iv.reqTitle,
    iv.reqNumber,
    iv.kit,
    CALENDAR_STAGE_LABEL[iv.stage],
    // A sitting recorded only by its scorecard is found by that word.
    iv.status === 'recorded' ? 'recorded' : null,
    ...people,
  ].filter(Boolean).join(' ').toLowerCase();
}

export function matchesCalendarFilters(iv: CalendarInterview, filters: CalendarFilters, searchText: () => string): boolean {
  if (filters.stages.length > 0 && !filters.stages.includes(iv.stage)) return false;
  if (filters.interviewerId && !iv.interviewers.some(p => p.id === filters.interviewerId)) return false;
  const terms = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const text = searchText();
  return terms.every(t => text.includes(t));
}
