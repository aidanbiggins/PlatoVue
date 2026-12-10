/**
 * The scorecards at the top of the interview drawer: how many are in, the
 * yes and no counts, and a chip per interviewer, so the votes read at a
 * glance before the role and slot details (owner, 2026-10-21).
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { InterviewDetailDrawer } from '../InterviewDetailDrawer';
import { panelScorecards } from '../calendarFormat';
import { CalendarPersonLinksProvider } from '../calendarPersonLinks';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import type { CalendarConfig, CalendarInterview, CalendarInterviewer, CalendarVisit } from '../../../../services/interviewCalendarService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));

const NOW = new Date(2026, 9, 8, 15, 0);
const MONDAY = new Date(2026, 9, 5);
const at = (day: Date, hour: number) => { const d = new Date(day); d.setHours(hour, 0, 0, 0); return d; };
const config = { chaseAfterHours: 48, kitActiveMinInterviews: 3, kitWindowDays: 365, staleScheduledHours: 48 } as unknown as CalendarConfig;

const person = (id: string, name: string, recommendation?: string | null): CalendarInterviewer => ({
  id, name, response: 'accepted', kitCount: 5, windowCount: 9, experienced: true, partial: false,
  scorecard: recommendation === undefined ? null : { submittedAt: at(NOW, 9), recommendation },
} as CalendarInterviewer);

const interview = (o: Partial<CalendarInterview> = {}): CalendarInterview => ({
  eventId: 'e1', status: 'completed', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: 'Panel',
  startedAt: at(MONDAY, 12), endedAt: at(MONDAY, 13), durationMin: 60, rescheduleCount: 0,
  candidateId: 'gh-app-1', atsCandidateId: null, reqId: 'gh-job-1', reqTitle: 'Engineer', reqNumber: 'JR1',
  recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null, scheduledByName: null, scheduledById: null,
  interviewers: [], ...o,
} as CalendarInterview);

const visitOf = (...interviews: CalendarInterview[]): CalendarVisit => ({ key: 'v', day: MONDAY, stage: interviews[0].stage, startedAt: interviews[0].startedAt, endedAt: interviews[0].endedAt, interviews, first: interviews[0] });

function renderDrawer(visit: CalendarVisit) {
  localStorage.setItem('dataMaskingEnabled', 'false');
  render(<DataMaskingProvider><InterviewDetailDrawer visit={visit} now={NOW} config={config} historyNote={null} onClose={() => {}} /></DataMaskingProvider>);
}

describe('panelScorecards', () => {
  it('counts each interviewer once, their latest card, and what is still owed', () => {
    const first = interview({ eventId: 'a', interviewers: [person('p1', 'Ada', 'yes'), person('p2', 'Bo'), person('p3', 'Cy', 'strong_yes')] });
    const second = interview({ eventId: 'b', startedAt: at(MONDAY, 14), endedAt: at(MONDAY, 15), interviewers: [person('p2', 'Bo', 'no'), person('p4', 'Di', null), person('p5', 'Ed')] });
    const s = panelScorecards(visitOf(first, second), NOW);
    expect(s.people.map(p => `${p.name}:${p.state}:${p.recommendation ?? ''}`)).toEqual(['Ada:vote:yes', 'Bo:vote:no', 'Cy:vote:strong_yes', 'Di:no-vote:', 'Ed:owed:']);
    expect(s).toMatchObject({ filed: 4, due: 5, yes: 2, no: 1, noDecision: 0, unrecorded: 1, owed: 1 });
    // Owed since Ed's sitting ended at 3 PM Monday: 72 hours by 3 PM Thursday.
    expect(s.people[4].owedHours).toBe(72);
  });

  it('owes nothing before a sitting is held, and nothing once the candidate is closed', () => {
    expect(panelScorecards(visitOf(interview({ status: 'booked', interviewers: [person('p1', 'Ada')] })), NOW).due).toBe(0);
    const closed = panelScorecards(visitOf(interview({ candidateClosed: true, interviewers: [person('p1', 'Ada')] })), NOW);
    expect(closed).toMatchObject({ due: 1, filed: 0, owed: 0 });
    expect(closed.people[0].state).toBe('closed');
  });
});

describe('the drawer', () => {
  it('leads with the scorecards: how many are in, the split, and a chip per person', () => {
    renderDrawer(visitOf(interview({ interviewers: [person('p1', 'Ada Lovelace', 'strong_yes'), person('p2', 'Bo Reyes', 'definitely_not'), person('p3', 'Cy Wu')] })));
    const summary = screen.getByTestId('scorecard-summary');
    expect(summary.textContent).toContain('2 of 3 in · 1 yes · 1 no · 1 owed');
    const rows = within(summary).getAllByRole('listitem').map(li => li.textContent);
    expect(rows).toEqual(['Strong yesAda Lovelace', 'Definitely notBo Reyes', 'Owed 3dCy Wu']);
    // It sits above the role details.
    const role = screen.getByText('Role');
    expect(summary.compareDocumentPosition(role) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows nothing for an interview still ahead', () => {
    renderDrawer(visitOf(interview({ status: 'booked', startedAt: at(NOW, 17), endedAt: at(NOW, 18), interviewers: [person('p1', 'Ada Lovelace')] })));
    expect(screen.queryByTestId('scorecard-summary')).toBeNull();
  });

  it('opens each voter on Interviewers from the summary when the calendar gives links', () => {
    const openPerson = jest.fn();
    localStorage.setItem('dataMaskingEnabled', 'false');
    render(
      <CalendarPersonLinksProvider value={{ openPerson, hasRecruiterPage: () => false }}>
        <DataMaskingProvider><InterviewDetailDrawer visit={visitOf(interview({ interviewers: [person('gh-hm-7', 'Ada Lovelace', 'yes')] }))} now={NOW} config={config} historyNote={null} onClose={() => {}} /></DataMaskingProvider>
      </CalendarPersonLinksProvider>,
    );
    fireEvent.click(within(screen.getByTestId('scorecard-summary')).getByRole('button', { name: 'Ada Lovelace' }));
    expect(openPerson).toHaveBeenCalledWith('interviewer', 'gh-hm-7');
  });
});
