/**
 * Hosted sittings on screen (a lunch, a meet and greet, a walk-out: the step
 * expects no scorecard). Wherever a sitting and its people are shown, a
 * hosted one lists who covered it and says "No scorecard expected" once,
 * quietly: no owed, overdue or not-filed mark, no "new" interviewer, no vote,
 * no owed badge, and it is not counted as an interview.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { InterviewList } from '../InterviewList';
import { InterviewDetailDrawer } from '../InterviewDetailDrawer';
import { VisitHoverCard } from '../VisitHoverCard';
import { visitDetailParts } from '../calendarFormat';
import { RoleInterviewsByCandidate } from '../../role-page/RoleInterviewsByCandidate';
import { CandidateInterviewsPanel } from '../../candidate/CandidateInterviewsPanel';
import { CandidateNamesScope } from '../../common/CandidateLabel';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { DEFAULT_INTERVIEWER_LOAD_CONFIG } from '../../../../services/interviewerLoadConfig';
import { groupInterviewsByCandidate } from '../../../../services/roleInterviewsService';
import { HOSTED_SITTING_LABEL, visitFlags, type CalendarConfig, type CalendarInterview, type CalendarInterviewer, type CalendarVisit } from '../../../../services/interviewCalendarService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false, default: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));
jest.mock('../../../../hooks/useCandidateNames', () => ({ useCandidateNames: () => ({ names: new Map(), status: 'ok', loading: false }) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  prefetchCandidateNames: () => undefined,
  organizationHasCandidateNames: async () => false,
}));

const NOW = new Date(2026, 9, 8, 15, 0);
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600000);
const config = { ...DEFAULT_INTERVIEWER_LOAD_CONFIG, chaseAfterHours: 24 } as unknown as CalendarConfig;

// New to the kit: an interview's row would say "new" in amber.
const person = (o: Partial<CalendarInterviewer> = {}): CalendarInterviewer => ({
  id: 'p1', name: 'Ada Lovelace', response: 'accepted', kitCount: 0, windowCount: 0, experienced: false, partial: false, scorecard: null, ...o,
} as CalendarInterviewer);

const interview = (o: Partial<CalendarInterview> = {}): CalendarInterview => ({
  eventId: 'e1', status: 'completed', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: 'Technical Interview',
  startedAt: hoursAgo(101), endedAt: hoursAgo(100), durationMin: 60, rescheduleCount: 0,
  candidateId: 'gh-app-1', atsCandidateId: null, reqId: 'gh-job-1', reqTitle: 'Engineer', reqNumber: 'JR1',
  recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null, scheduledByName: null, scheduledById: null,
  interviewers: [person()], ...o,
} as CalendarInterview);
// Held long past the chase mark, no card: an interview here would be overdue.
const lunch = (o: Partial<CalendarInterview> = {}) => interview({ eventId: 'l1', kit: 'Candidate Lunch', hosted: true, interviewers: [person({ id: 'h1', name: 'Hal Host' })], ...o });

const visitOf = (...interviews: CalendarInterview[]): CalendarVisit => ({ key: 'v', day: interviews[0].startedAt, stage: interviews[0].stage, startedAt: interviews[0].startedAt, endedAt: interviews[0].endedAt, interviews, first: interviews[0] });

const wrap = (node: React.ReactNode) => {
  localStorage.setItem('dataMaskingEnabled', 'false');
  return render(<DataMaskingProvider><CandidateNamesScope candidateIds={['gh-app-1']} notice={false}>{node}</CandidateNamesScope></DataMaskingProvider>);
};

describe('the calendar list', () => {
  it('lists a hosted sitting with its host and the label, nothing owed and no "new"', () => {
    wrap(<InterviewList interviews={[lunch()]} now={NOW} onOpen={() => {}} config={{ chaseAfterHours: 24 }} />);
    const table = screen.getByRole('table');
    expect(within(table).getByText('Hal Host')).toBeTruthy();
    const label = within(table).getByText(HOSTED_SITTING_LABEL);
    expect(label.className).toContain('text-muted-foreground');
    expect(table.textContent).not.toMatch(/owed|not filed|All scorecards in|· new|overdue/i);
  });

  it('still says an interview owes its card', () => {
    wrap(<InterviewList interviews={[interview()]} now={NOW} onOpen={() => {}} config={{ chaseAfterHours: 24 }} />);
    expect(screen.getByText('1 scorecard owed')).toBeTruthy();
    expect(screen.queryByText(HOSTED_SITTING_LABEL)).toBeNull();
  });
});

describe('the visit drawer', () => {
  const renderDrawer = (visit: CalendarVisit) => wrap(<InterviewDetailDrawer visit={visit} now={NOW} config={config} historyNote={null} onClose={() => {}} />);

  it('shows who covered a lunch, the label, and no scorecards, experience or owed card', () => {
    renderDrawer(visitOf(lunch()));
    expect(screen.queryByTestId('scorecard-summary')).toBeNull();
    const slots = screen.getByTestId('visit-interviews');
    expect(within(slots).getByText('Hal Host')).toBeTruthy();
    expect(within(slots).getByText(HOSTED_SITTING_LABEL)).toBeTruthy();
    expect(slots.textContent).not.toMatch(/New to this interview|Scorecard owed|No scorecard filed|experienced in this interview/);
    expect(screen.queryByText(/Experienced means/)).toBeNull();
    expect(within(slots).getByText('1 hosted')).toBeTruthy();
  });

  it('counts the interview apart from the lunch and keeps the lunch card out of the votes', () => {
    renderDrawer(visitOf(
      interview({ interviewers: [person({ scorecard: { submittedAt: hoursAgo(90), recommendation: 'yes' } as CalendarInterviewer['scorecard'] })] }),
      lunch({ interviewers: [person({ id: 'h1', name: 'Hal Host', scorecard: { submittedAt: hoursAgo(90), recommendation: 'no' } as CalendarInterviewer['scorecard'] })] }),
    ));
    expect(screen.getByTestId('scorecard-summary').textContent).toContain('1 of 1 in · 1 yes');
    expect(screen.getByText('1 interview · 1 hosted')).toBeTruthy();
    // The card filed on the lunch stays on it, plainly: no vote badge.
    expect(screen.getByText('Scorecard filed')).toBeTruthy();
  });
});

describe('the hover card', () => {
  it('says which slots expect no scorecard', () => {
    const visit = visitOf(interview(), lunch());
    render(<VisitHoverCard parts={visitDetailParts(visit, visitFlags(visit, NOW, config), name => name, 'Greenhouse', true)} />);
    expect(screen.getByText(`${HOSTED_SITTING_LABEL} for Candidate Lunch`)).toBeTruthy();
  });
});

describe('the role page', () => {
  it('reads a lunch-only candidate as hosted, with the host marked quietly and nothing owed', () => {
    wrap(<RoleInterviewsByCandidate interviews={[lunch()]} candidateById={new Map()} now={NOW} config={config} onOpenInterview={() => {}} caption="Interviews for this role" />);
    const table = screen.getByRole('table', { name: 'Interviews for this role' });
    const row = within(table).getAllByRole('row')[1];
    expect(row.textContent).toContain(HOSTED_SITTING_LABEL);
    expect(row.textContent).toContain(`Hal Host · ${HOSTED_SITTING_LABEL.toLowerCase()}`);
    expect(row.textContent).not.toMatch(/owed|overdue|not filed|\d+ interviews?\b/);
    fireEvent.click(row);
    const open = within(table).getAllByRole('row')[2];
    expect(open.textContent).toContain(HOSTED_SITTING_LABEL);
    expect(open.textContent).not.toMatch(/· new|owed|overdue/);
  });

  it('counts only the interview beside a lunch', () => {
    wrap(<RoleInterviewsByCandidate interviews={[interview({ startedAt: hoursAgo(103) }), lunch()]} candidateById={new Map()} now={NOW} config={config} onOpenInterview={() => {}} caption="Interviews for this role" />);
    const row = within(screen.getByRole('table', { name: 'Interviews for this role' })).getAllByRole('row')[1];
    expect(row.textContent).toContain('1 interview');
    expect(row.textContent).toContain('Ada Lovelace · overdue');
  });
});

describe('the candidate page', () => {
  const panel = (interviews: CalendarInterview[]) => {
    const group = groupInterviewsByCandidate(interviews, new Map(), NOW, config)[0];
    return wrap(<CandidateInterviewsPanel now={NOW} state={{ building: false, error: null, from: new Date(2026, 0, 1), config, interviews, group }} />);
  };

  it('lists a lunch with its host and the label, and no owed badge or mark', () => {
    panel([lunch()]);
    const section = screen.getByRole('region', { name: 'Interviews and scorecards' });
    expect(within(section).getByText('Hal Host')).toBeTruthy();
    expect(within(section).getByText(HOSTED_SITTING_LABEL)).toBeTruthy();
    expect(section.textContent).not.toMatch(/owed|overdue|not filed|0 in/);
  });

  it('owes the interview card beside a lunch, and only that one', () => {
    panel([interview({ startedAt: hoursAgo(103) }), lunch()]);
    const owed = screen.getByRole('button', { name: /1 scorecard owed, 1 overdue/ });
    expect(owed.textContent).toBe('1 overdue');
  });
});
