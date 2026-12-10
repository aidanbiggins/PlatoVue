/**
 * Scorecard votes at a glance: a held interview's votes sit in the card's
 * time row on the week board and the day view (one word per person up to
 * two, a tally past that), reach screen readers through the name, and
 * never grow a card. A scorecard owed, or filed with no recommendation, is
 * not a vote. The list says the votes after "All scorecards in".
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { WeekBoard } from '../WeekBoard';
import { DayTimeline } from '../DayTimeline';
import { InterviewList } from '../InterviewList';
import { cardVoteSegments, visitVotes, voteSegments, voteText } from '../calendarFormat';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { CalendarConfig, CalendarInterview, CalendarInterviewer, CalendarVisit } from '../../../../services/interviewCalendarService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));

// Thursday 2026-10-08, 3 pm; the interview was held on Monday the 5th.
const NOW = new Date(2026, 9, 8, 15, 0);
const MONDAY = new Date(2026, 9, 5);
const at = (day: Date, hour: number) => { const d = new Date(day); d.setHours(hour, 0, 0, 0); return d; };
const config = { chaseAfterHours: 48, kitActiveMinInterviews: 3, kitWindowDays: 365, staleScheduledHours: 48 } as unknown as CalendarConfig;

const person = (o: Partial<CalendarInterviewer> = {}): CalendarInterviewer => ({
  id: 'p1', name: 'Ada Lovelace', response: 'accepted', kitCount: 5, windowCount: 9, experienced: true, partial: false, scorecard: null, ...o,
} as CalendarInterviewer);
const filed = (recommendation: string | null) => ({ submittedAt: at(MONDAY, 14), recommendation });

const interview = (o: Partial<CalendarInterview> = {}): CalendarInterview => ({
  eventId: 'e1', status: 'completed', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: 'Technical Interview',
  startedAt: at(MONDAY, 12), endedAt: at(MONDAY, 13), durationMin: 60, rescheduleCount: 0,
  candidateId: 'gh-app-1', atsCandidateId: null, reqId: 'gh-job-1', reqTitle: 'Engineer', reqNumber: 'JR1',
  recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null, scheduledByName: null, scheduledById: null,
  interviewers: [person()], ...o,
} as CalendarInterview);

const visit = (iv: CalendarInterview): CalendarVisit => ({ key: `v-${iv.eventId}`, day: MONDAY, stage: iv.stage, startedAt: iv.startedAt, endedAt: iv.endedAt, interviews: [iv], first: iv });

const yesNo = interview({ interviewers: [person({ id: 'p1', name: 'Ada Lovelace', scorecard: filed('strong_yes') }), person({ id: 'p2', name: 'Augustin Ruiz', scorecard: filed('no') })] });

beforeEach(() => {
  (useIsMobile as jest.Mock).mockReturnValue(false);
  localStorage.setItem('dataMaskingEnabled', 'false');
  if (!('ResizeObserver' in window)) {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  }
});

describe('visitVotes and voteSegments', () => {
  it('counts only recorded recommendations on held sittings, latest per person', () => {
    const owed = person({ id: 'p3', name: 'Grace Hopper', scorecard: null });
    const blank = person({ id: 'p4', name: 'Alan Turing', scorecard: filed(null) });
    const booked = interview({ eventId: 'e2', status: 'booked', startedAt: at(NOW, 17), endedAt: at(NOW, 18), interviewers: [person({ id: 'p5', scorecard: filed('yes') })] });
    const votes = visitVotes([interview({ interviewers: [...yesNo.interviewers, owed, blank] }), booked]);
    expect(votes.map(v => `${v.id}:${v.recommendation}`)).toEqual(['p1:strong_yes', 'p2:no']);
  });

  it('counts the vote on a sitting recorded only by its scorecard: it was held', () => {
    const recorded = interview({ eventId: 'e3', status: 'recorded', datedBy: 'interview_day', endedAt: null, durationMin: null, interviewers: [person({ id: 'p6', name: 'Grace Hopper', scorecard: filed('yes') })] });
    expect(visitVotes([recorded]).map(v => `${v.id}:${v.recommendation}`)).toEqual(['p6:yes']);
  });

  it('says each word up to two votes and tallies past that', () => {
    expect(voteText(visitVotes([yesNo]))).toBe('Strong yes · No');
    const three = interview({ interviewers: [person({ id: 'a', scorecard: filed('yes') }), person({ id: 'b', scorecard: filed('strong_yes') }), person({ id: 'c', scorecard: filed('definitely_not') }), person({ id: 'd', scorecard: filed('no_decision') })] });
    expect(voteText(visitVotes([three]))).toBe('2 yes · 1 no · 1 no decision');
    expect(voteSegments(visitVotes([three])).map(s => s.className)).toEqual(['text-success', 'text-destructive', 'text-muted-foreground']);
  });

  it('gives a card one token: the label when every vote agrees, a count when they agree in kind, Mixed when they split', () => {
    const agree = interview({ interviewers: [person({ id: 'a', scorecard: filed('strong_yes') }), person({ id: 'b', scorecard: filed('strong_yes') })] });
    expect(cardVoteSegments(visitVotes([agree]))).toEqual([{ text: 'Strong yes', className: 'text-success' }]);
    const kind = interview({ interviewers: [person({ id: 'a', scorecard: filed('yes') }), person({ id: 'b', scorecard: filed('strong_yes') })] });
    expect(cardVoteSegments(visitVotes([kind]))).toEqual([{ text: '2 yes', className: 'text-success' }]);
    // Mixed is a fact, not a warning: never the amber this page keeps for "needs a look".
    expect(cardVoteSegments(visitVotes([yesNo]))).toEqual([{ text: 'Mixed', className: 'text-muted-foreground' }]);
    expect(cardVoteSegments(visitVotes([interview({ interviewers: [person({ scorecard: filed('definitely_not') })] })]))).toEqual([{ text: 'Definitely not', className: 'text-destructive' }]);
  });
});

describe('week board', () => {
  function renderBoard(visits: CalendarVisit[]) {
    const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(MONDAY); d.setDate(d.getDate() + i); return d; });
    render(
      <DataMaskingProvider>
        <WeekBoard days={days} stages={['ONSITE']} visits={visits} prior={null} next={null} weekStart={MONDAY} now={NOW} config={config} onOpenVisit={() => {}} onOpenDay={() => {}} onOpenRows={() => {}} />
      </DataMaskingProvider>,
    );
  }

  it('names the votes on the card, in the time row, and in the name screen readers hear', () => {
    renderBoard([visit(yesNo)]);
    const card = screen.getByRole('button', { name: /scorecards: Strong yes · No/ });
    expect(card.getAttribute('aria-label')).toMatch(/, scorecards: Strong yes · No/);
    // A split verdict reads as Mixed on the card itself, muted (amber would say "needs a look"); each word is in the name and the hover.
    const mixed = [...card.querySelectorAll('span')].find(el => el.textContent === 'Mixed');
    expect(mixed?.className).toContain('text-muted-foreground');
    expect(card.querySelector('.text-warning')).toBeNull();
    // The per-person words live only in the hidden description, never as a visible green word on the card.
    expect([...card.querySelectorAll('.text-success')].map(el => el.textContent)).not.toContain('Strong yes');
    expect(card.querySelector('[hidden]')?.textContent).toContain('Ada Lovelace — Strong yes; Augustin Ruiz — No');
    // Each person's chip carries their vote colour.
    const chips = [...card.querySelectorAll('.rounded-full')].map(el => el.className);
    expect(chips.some(c => c.includes('bg-success/15'))).toBe(true);
    expect(chips.some(c => c.includes('bg-destructive/15'))).toBe(true);
  });

  it('renders two identical votes without a duplicate key', () => {
    const warn = jest.spyOn(console, 'error').mockImplementation(() => {});
    renderBoard([visit(interview({ interviewers: [person({ id: 'a', scorecard: filed('yes') }), person({ id: 'b', scorecard: filed('yes') })] }))]);
    expect(screen.getByRole('button', { name: /scorecards: Yes · Yes/ }).textContent).toContain('Yes');
    expect(warn.mock.calls.some(call => String(call[0]).includes('same key'))).toBe(false);
    warn.mockRestore();
  });

  it('shows no vote while a scorecard is owed or filed without a recommendation', () => {
    renderBoard([visit(interview({ interviewers: [person({ scorecard: null }), person({ id: 'p2', scorecard: filed(null) })] }))]);
    const card = screen.getByRole('button', { name: /Engineer/ });
    expect(card.getAttribute('aria-label')).not.toMatch(/scorecards:/);
    expect(card.textContent).not.toMatch(/Yes|No\b/);
  });
});

describe('day view', () => {
  it('names the votes on the timeline row and on the phone card', () => {
    const v = visit(yesNo);
    const { unmount } = render(<DataMaskingProvider><DayTimeline day={MONDAY} visits={[v]} now={NOW} config={config} onOpenVisit={() => {}} /></DataMaskingProvider>);
    expect(screen.getByRole('button', { name: /scorecards: Strong yes · No/ })).toBeTruthy();
    unmount();
    (useIsMobile as jest.Mock).mockReturnValue(true);
    render(<DataMaskingProvider><DayTimeline day={MONDAY} visits={[v]} now={NOW} config={config} onOpenVisit={() => {}} /></DataMaskingProvider>);
    expect(screen.getByRole('button', { name: /scorecards: Strong yes · No/ })).toBeTruthy();
  });
});

describe('interview list', () => {
  it('says the votes after every scorecard is in', () => {
    render(<DataMaskingProvider><InterviewList interviews={[yesNo]} now={NOW} onOpen={() => {}} /></DataMaskingProvider>);
    const status = screen.getByText(/All scorecards in/);
    expect(status.textContent).toBe('All scorecards in · Strong yes · No');
    // Two identical votes are two words, each its own element.
    render(<DataMaskingProvider><InterviewList interviews={[interview({ eventId: 'e9', interviewers: [person({ id: 'a', scorecard: filed('no') }), person({ id: 'b', scorecard: filed('no') })] })]} now={NOW} onOpen={() => {}} /></DataMaskingProvider>);
    expect(screen.getAllByText(/All scorecards in/).map(el => el.textContent)).toContain('All scorecards in · No · No');
    expect(status.querySelector('.text-destructive')?.textContent).toBe('No');
  });
});

describe('week board neighbour weeks (interview-calendar-08)', () => {
  it('names the neighbouring weeks from today on a past board', () => {
    // The board shows the week before this one: its "next" week is this week.
    const lastMonday = new Date(MONDAY); lastMonday.setDate(lastMonday.getDate() - 7);
    const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(lastMonday); d.setDate(d.getDate() + i); return d; });
    const held = visit(interview());
    const stageMap = (v: CalendarVisit[]) => ({ ONSITE: v } as unknown as Record<CalendarVisit['stage'], CalendarVisit[]>);
    render(
      <DataMaskingProvider>
        <WeekBoard days={days} stages={['ONSITE']} visits={[]} prior={stageMap([held])} next={stageMap([held])} weekStart={lastMonday} now={NOW} config={config} onOpenVisit={() => {}} onOpenDay={() => {}} onOpenRows={() => {}} />
      </DataMaskingProvider>,
    );
    expect(screen.getByRole('button', { name: /this week so far\. Show it\./ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /2 weeks ago\. Show it\./ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /next week/ })).toBeNull();
  });
});
