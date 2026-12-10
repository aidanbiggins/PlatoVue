/**
 * An empty day says why, and claims nothing was on the Greenhouse calendar
 * only when no filter narrows the day: with the page's search or filters, or
 * the master filters, on, other interviews may well have been on it.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { DayTimeline } from '../DayTimeline';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { CalendarConfig, CalendarInterview, CalendarVisit } from '../../../../services/interviewCalendarService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));

const NOW = new Date(2026, 5, 10, 12, 0);
const TODAY = new Date(2026, 5, 10);
const PAST = new Date(2026, 5, 8);
const FUTURE = new Date(2026, 5, 12);
const config = {} as CalendarConfig;

function emptyDay(day: Date, flags: { filtersOn?: boolean; scoped?: boolean } = {}) {
  render(<DayTimeline day={day} visits={[]} now={NOW} config={config} onOpenVisit={() => {}} {...flags} />);
}

beforeEach(() => {
  (useIsMobile as jest.Mock).mockReturnValue(false);
});

it('says nothing was on the Greenhouse calendar only when no filter narrows the day', () => {
  emptyDay(PAST);
  expect(screen.getByText('No interviews were on the Greenhouse calendar that day.')).toBeTruthy();
});

it('says nothing is on today, or booked yet, when unfiltered', () => {
  const { unmount } = render(<DayTimeline day={TODAY} visits={[]} now={NOW} config={config} onOpenVisit={() => {}} />);
  expect(screen.getByText('Nothing is on the Greenhouse calendar today.')).toBeTruthy();
  unmount();
  emptyDay(FUTURE);
  expect(screen.getByText('Nothing is booked on the Greenhouse calendar for that day yet.')).toBeTruthy();
});

it('says nothing matches when the master filters narrow the calendar', () => {
  emptyDay(PAST, { scoped: true });
  expect(screen.getByText('Nothing that day matches the current filters.')).toBeTruthy();
  expect(screen.queryByText(/Greenhouse calendar/)).toBeNull();
});

it('names the search and filters when the page filters are on', () => {
  emptyDay(TODAY, { filtersOn: true, scoped: true });
  expect(screen.getByText('Nothing that day matches the search and filters.')).toBeTruthy();
  expect(screen.queryByText(/Greenhouse calendar/)).toBeNull();
});

describe('a sitting recorded only by its scorecard', () => {
  // The card names Monday Jun 8, which Greenhouse keeps at a placeholder noon.
  const recorded = {
    eventId: 'card-1', status: 'recorded', datedBy: 'interview_day', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: 'Technical Interview',
    startedAt: new Date(2026, 5, 8, 12), endedAt: null, durationMin: null, rescheduleCount: 0,
    candidateId: 'gh-app-1', atsCandidateId: null, reqId: 'gh-job-1', reqTitle: 'Engineer', reqNumber: 'JR1',
    recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null, scheduledByName: null, scheduledById: null,
    interviewers: [{ id: 'p1', name: 'Ada Lovelace', response: null, kitCount: 0, windowCount: 0, experienced: false, partial: false, scorecard: { submittedAt: new Date(2026, 5, 8, 16), recommendation: 'yes' } }],
  } as CalendarInterview;
  const visit: CalendarVisit = { key: 'v-1', day: PAST, stage: 'ONSITE', startedAt: recorded.startedAt, endedAt: null, interviews: [recorded], first: recorded };
  const renderDay = () => render(<DataMaskingProvider><DayTimeline day={PAST} visits={[visit]} now={NOW} config={{ chaseAfterHours: 24 } as CalendarConfig} onOpenVisit={() => {}} /></DataMaskingProvider>);

  it('is drawn at the start of the day with no clock, says so, and is not struck through', () => {
    localStorage.setItem('dataMaskingEnabled', 'false');
    renderDay();
    const row = screen.getByRole('button', { name: /^Recorded, Onsite with Application 1 for Engineer, recorded by scorecard, not scheduled in Greenhouse, scorecards: Yes$/ });
    expect(row.querySelector('.line-through')).toBeNull();
    // No native title: the bar's hover is the themed tooltip the week board uses, and the row's description says the same.
    expect(row.querySelector('[title]')).toBeNull();
    const bar = row.querySelector<HTMLElement>('[data-bar]');
    expect(document.getElementById(row.getAttribute('aria-describedby') ?? '')?.textContent).toBe('Recorded · Technical Interview. Recorded by scorecard, not scheduled in Greenhouse. Interviewers: Ada Lovelace. Scorecards: Ada Lovelace — Yes');
    expect(bar?.style.left).toBe('0%');
    expect(bar?.className).toContain('border-dashed');
    expect(row.textContent).not.toMatch(/12:00 PM/);
    // The panel needs no look: its one interviewer ran it and filed the card.
    expect(row.textContent).not.toMatch(/No experienced interviewer|Scorecards overdue/);
  });

  it('says so on the phone agenda too, in words and with no clock', () => {
    localStorage.setItem('dataMaskingEnabled', 'false');
    (useIsMobile as jest.Mock).mockReturnValue(true);
    renderDay();
    const card = screen.getByRole('button', { name: /recorded by scorecard, not scheduled in Greenhouse/ });
    expect(card.textContent).toContain('Recorded by scorecard, not scheduled in Greenhouse');
    expect(card.textContent).toContain('Recorded');
    expect(card.textContent).not.toMatch(/12:00 PM|Scheduled by/);
  });
});

describe('the needs-a-look mark', () => {
  // A booked onsite later today with nobody on it: the calendar flags "No interviewer recorded".
  const booked = {
    eventId: 'b-1', status: 'booked', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: 'Technical Interview',
    startedAt: new Date(2026, 5, 10, 14), endedAt: new Date(2026, 5, 10, 15), durationMin: 60, rescheduleCount: 0,
    candidateId: 'gh-app-2', atsCandidateId: null, reqId: 'gh-job-1', reqTitle: 'Engineer', reqNumber: 'JR1',
    recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null, scheduledByName: null, scheduledById: null,
    interviewers: [],
  } as CalendarInterview;
  const visit: CalendarVisit = { key: 'v-2', day: TODAY, stage: 'ONSITE', startedAt: booked.startedAt, endedAt: booked.endedAt, interviews: [booked], first: booked };
  const cfg = { chaseAfterHours: 24 } as CalendarConfig;

  it('is one amber dot on a timeline row, beside its reason, never a second one after the name', () => {
    localStorage.setItem('dataMaskingEnabled', 'false');
    render(<DataMaskingProvider><DayTimeline day={TODAY} visits={[visit]} now={NOW} config={cfg} onOpenVisit={() => {}} /></DataMaskingProvider>);
    const row = screen.getByRole('button', { name: /needs a look$/ });
    expect(row.querySelectorAll('.bg-warning')).toHaveLength(1);
    expect(row.querySelector('.text-warning')?.textContent).toBe('No interviewer');
  });

  it('on the phone card sits under the role with its reason, not before the stage name', () => {
    localStorage.setItem('dataMaskingEnabled', 'false');
    (useIsMobile as jest.Mock).mockReturnValue(true);
    render(<DataMaskingProvider><DayTimeline day={TODAY} visits={[visit]} now={NOW} config={cfg} onOpenVisit={() => {}} /></DataMaskingProvider>);
    const card = screen.getByRole('button', { name: /needs a look$/ });
    const stage = [...card.querySelectorAll('span')].find(el => el.textContent === 'Onsite');
    expect(stage?.querySelector('.bg-warning')).toBeNull();
    expect(card.querySelectorAll('.bg-warning')).toHaveLength(1);
    expect(card.querySelector('.text-warning')?.textContent).toBe('No interviewer');
  });
});

describe('a bar\'s hover', () => {
  it('leads with the slot\'s own time when the visit has several slots, which print only their names', () => {
    localStorage.setItem('dataMaskingEnabled', 'false');
    const slot = (id: string, kit: string, hour: number): CalendarInterview => ({
      eventId: id, status: 'completed', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit,
      startedAt: new Date(2026, 5, 8, hour), endedAt: new Date(2026, 5, 8, hour + 1), durationMin: 60, rescheduleCount: 0,
      candidateId: 'gh-app-3', atsCandidateId: null, reqId: 'gh-job-1', reqTitle: 'Engineer', reqNumber: 'JR1',
      recruiterId: null, recruiterName: null, hiringManagerId: null, hiringManagerName: null, scheduledByName: null, scheduledById: null,
      interviewers: [{ id: 'p1', name: 'Ada Lovelace', response: 'accepted', kitCount: 5, windowCount: 9, experienced: true, partial: false, scorecard: { submittedAt: new Date(2026, 5, 8, 16), recommendation: 'yes' } }],
    } as CalendarInterview);
    const a = slot('s-1', 'Technical Interview', 9);
    const b = slot('s-2', 'Culture Chat', 10);
    const visit: CalendarVisit = { key: 'v-3', day: PAST, stage: 'ONSITE', startedAt: a.startedAt, endedAt: b.endedAt, interviews: [a, b], first: a };
    render(<DataMaskingProvider><DayTimeline day={PAST} visits={[visit]} now={NOW} config={{ chaseAfterHours: 24 } as CalendarConfig} onOpenVisit={() => {}} /></DataMaskingProvider>);
    const row = screen.getByRole('button', { name: /Onsite with/ });
    const bars = row.querySelectorAll<HTMLElement>('[data-bar]');
    expect(bars).toHaveLength(2);
    expect(bars[1].textContent).toBe('Culture Chat');
    expect(row.querySelector('[title]')).toBeNull();
    // The description carries the visit's details once; the per-slot clock is in each bar's tooltip, not repeated here.
    expect(document.getElementById(row.getAttribute('aria-describedby') ?? '')?.textContent).toMatch(/^9:00 AM – 11:00 AM · Technical Interview, Culture Chat\. Interviewers: Ada Lovelace/);
  });
});
