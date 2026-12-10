/**
 * The interview calendar on a phone: one control row (the week arrows, the
 * week and a View button), a line under it that always says how the view is
 * set (view, clock, any filter), then the week's exceptions wrapped so every
 * count is on screen. Week / Day / List, the clock and the search and filters
 * live in the View sheet; the key to the marks sits under the interviews.
 */
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { addDays, addWeeks, format, isSameYear, startOfWeek } from 'date-fns';
import { InterviewCalendarV2 } from '../InterviewCalendarV2';
import { formatDateRange } from '../../format';
import { EvidenceProvider } from '../../evidence/EvidenceProvider';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useDashboard } from '../../../../hooks/useDashboardContext';
import { useInterviewCalendar } from '../../../../hooks/useInterviewCalendar';
import { EventType, type Event } from '../../../../types';

jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../../hooks/useInterviewCalendar', () => ({ useInterviewCalendar: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false, canManageMembers: true }) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: async () => ({ names: new Map(), status: 'denied' }),
  organizationHasCandidateNames: async () => false,
}));

const tuesday = addDays(startOfWeek(new Date()), 1);
const slot = (hour: number, minute = 0) => { const d = new Date(tuesday); d.setHours(hour, minute, 0, 0); return d; };
let seq = 0;
function iv(type: EventType, candidate: string, stage: string, kit: string, start: Date, interviewers: string[]): Event {
  const end = new Date(start.getTime() + 45 * 60000);
  return {
    event_id: `evt-${++seq}`, candidate_id: candidate, req_id: 'req-1', event_type: type, from_stage: null, to_stage: stage,
    actor_user_id: 'gh-recruiter-9', event_at: end,
    metadata_json: JSON.stringify({ interview_name: kit, gh_interview_id: 7, interviewer_ids: interviewers, responses: {}, reschedule_count: 0, started_at: start.toISOString(), ended_at: end.toISOString(), duration_min: 45 }),
  } as Event;
}
const events = [
  ...[60, 90, 120].map((days, i) => iv(EventType.INTERVIEW_COMPLETED, `old-${i}`, 'ONSITE', 'Technical Interview', addDays(slot(10), -days), ['gh-hm-1'])),
  iv(EventType.INTERVIEW_COMPLETED, 'old-3', 'ONSITE', 'Site Walk', addDays(slot(10), -500), ['gh-hm-9']),
  iv(EventType.INTERVIEW_COMPLETED, 'gh-app-1', 'ONSITE', 'Technical Interview', slot(9), ['gh-hm-1']),
  iv(EventType.INTERVIEW_COMPLETED, 'gh-app-1', 'ONSITE', 'Culture Chat', slot(10), ['gh-hm-2']),
  iv(EventType.SCREEN_COMPLETED, 'gh-app-2', 'SCREEN', 'Recruiter Screen', slot(11), ['gh-hm-3']),
];
const dataStore = {
  requisitions: [{ req_id: 'req-1', req_title: 'Platform Software Engineer', req_number: 'JR100', recruiter_id: 'gh-recruiter-5', hiring_manager_id: 'gh-hm-8' }],
  candidates: [{ candidate_id: 'gh-app-1', req_id: 'req-1', ats_candidate_id: '101', disposition: 'Active' }, { candidate_id: 'gh-app-2', req_id: 'req-1', ats_candidate_id: '102', disposition: 'Active' }, ...[0, 1, 2, 3].map(i => ({ candidate_id: `old-${i}`, req_id: 'req-1', disposition: 'Rejected' }))],
  events,
  users: [
    { user_id: 'gh-hm-1', name: 'Panelist One' }, { user_id: 'gh-hm-2', name: 'Panelist Two' }, { user_id: 'gh-hm-3', name: 'Panelist Three' },
    { user_id: 'gh-recruiter-5', name: 'Recruiter Five' }, { user_id: 'gh-hm-8', name: 'Manager Eight' }, { user_id: 'gh-recruiter-9', name: 'Coordinator Nine' },
  ],
  config: {},
};

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => {
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
});
afterAll(() => { global.ResizeObserver = originalResizeObserver; });

beforeEach(() => {
  (useInterviewCalendar as jest.Mock).mockImplementation(jest.requireActual('../../../../hooks/useInterviewCalendar').useInterviewCalendar);
  (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: dataStore });
  localStorage.setItem('dataMaskingEnabled', 'false');
});

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function renderPage(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/diagnose/interview-calendar${search}`]}>
      <DataMaskingProvider><EvidenceProvider><InterviewCalendarV2 /></EvidenceProvider></DataMaskingProvider>
    </MemoryRouter>
  );
}

const stateLine = () => screen.getByText(/^(Week|Day|List) · times /);

describe('Interview calendar on a phone', () => {
  it('has one control row: the arrows, the week and a View button, then the line that says how it is set', async () => {
    renderPage(`?day=${ymd(tuesday)}`);
    await screen.findByRole('group', { name: 'Day' });
    const row = screen.getByRole('button', { name: 'Previous week' }).parentElement as HTMLElement;
    expect(row.hasAttribute('data-week-nav')).toBe(true);
    expect(within(row).getByRole('button', { name: 'Next week' })).toBeTruthy();
    const view = within(row).getByRole('button', { name: /^View options: Day · times / });
    expect(within(row).getByText('This week')).toBeTruthy();
    expect(stateLine().textContent).toMatch(/^Day · times /);
    expect(stateLine().className).toContain('min-h-[2.25rem]');
    // No view switch, clock switch or filters fold on the page itself.
    expect(screen.queryByRole('group', { name: 'Calendar view' })).toBeNull();
    expect(screen.queryByRole('searchbox', { name: 'Search interviews' })).toBeNull();
    expect(screen.queryByText('Search and filters')).toBeNull();
    expect(view).toBeTruthy();
  });

  it('wraps the Needs a look counts so none sits past the edge', async () => {
    renderPage(`?day=${ymd(tuesday)}`);
    const label = await screen.findByText('Needs a look this week:');
    const chips = label.parentElement as HTMLElement;
    expect(chips.className).toContain('flex-wrap');
    expect(chips.className).not.toContain('overflow-x-auto');
  });

  it('keeps Week, Day or List, and the search and filters, in the View sheet; the line names a filter that is on', async () => {
    renderPage(`?day=${ymd(tuesday)}`);
    await screen.findByRole('group', { name: 'Day' });
    fireEvent.click(screen.getByRole('button', { name: /^View options:/ }));
    const sheet = await screen.findByRole('dialog');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Onsite' }));
    fireEvent.change(within(sheet).getByRole('searchbox', { name: 'Search interviews' }), { target: { value: 'Platform' } });
    fireEvent.click(within(sheet).getByRole('button', { name: /Week/ }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    expect(stateLine().textContent).toBe(`Week · ${stateLine().textContent!.split(' · ')[1]} · Onsite · search “Platform”`);
    expect(await screen.findByRole('table', { name: 'Interviews this week by stage and day' })).toBeTruthy();
  });

  it('keeps Last week and Next week in the label, and offers the way back from further off', async () => {
    const thisWeek = startOfWeek(new Date());
    const { unmount } = renderPage(`?week=${ymd(addWeeks(thisWeek, 1))}`);
    const row = (await screen.findByRole('button', { name: 'Previous week' })).parentElement as HTMLElement;
    expect(within(row).getByText('Next week')).toBeTruthy();
    unmount();
    renderPage(`?week=${ymd(addWeeks(thisWeek, -3))}`);
    const back = await screen.findByRole('button', { name: 'Back to this week' });
    fireEvent.click(back);
    expect(await screen.findByText('This week')).toBeTruthy();
    // In this year the week reads without it, so it fits beside the arrows and View.
    const end = addDays(thisWeek, 6);
    const now = new Date();
    const label = isSameYear(thisWeek, now) && isSameYear(end, now) ? `${format(thisWeek, 'MMM d')} – ${format(end, 'MMM d')}` : formatDateRange(thisWeek, end);
    expect(screen.getByText(label)).toBeTruthy();
  });

  it('keeps the key to the marks under the interviews', async () => {
    renderPage('?view=week');
    const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
    const legend = screen.getByRole('button', { name: 'What the marks mean' });
    expect(board.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
