/**
 * Hosted sittings (a lunch, a walk-out: the step expects no scorecard) on the
 * calendar page: their blocks stay on the board, but no count counts them.
 * The stage row, the day header and the interviewer picker read interviews
 * only; someone who only hosted reads "N hosted". With no step mapped, the
 * same lunch counts as before.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { addDays, format, startOfWeek } from 'date-fns';
import { InterviewCalendarV2 } from '../InterviewCalendarV2';
import { countedVisits } from '../WeekBoard';
import { EvidenceProvider } from '../../evidence/EvidenceProvider';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useDashboard } from '../../../../hooks/useDashboardContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import { useInterviewCalendar } from '../../../../hooks/useInterviewCalendar';
import { EventType, type Event } from '../../../../types';
import type { InterviewStepMap } from '../../../../types/config';
import type { CalendarInterview, CalendarVisit } from '../../../../services/interviewCalendarService';

jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));
jest.mock('../../../../hooks/useInterviewCalendar', () => ({ useInterviewCalendar: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: async () => ({ names: new Map(), status: 'denied' }),
  organizationHasCandidateNames: async () => false,
}));

const tuesday = addDays(startOfWeek(new Date()), 1);
const slot = (hour: number) => { const d = new Date(tuesday); d.setHours(hour, 0, 0, 0); return d; };
let seq = 0;
function iv(type: EventType, candidate: string, stage: string, kit: string, start: Date, interviewers: string[], step: number): Event {
  const end = new Date(start.getTime() + 45 * 60000);
  return {
    event_id: `evt-${++seq}`, candidate_id: candidate, req_id: 'req-1', event_type: type, from_stage: null, to_stage: stage,
    actor_user_id: 'gh-recruiter-9', event_at: end,
    metadata_json: JSON.stringify({ interview_name: kit, gh_interview_id: step, interviewer_ids: interviewers, responses: {}, reschedule_count: 0, started_at: start.toISOString(), ended_at: end.toISOString(), duration_min: 45 }),
  } as Event;
}
const events = [
  iv(EventType.INTERVIEW_COMPLETED, 'gh-app-1', 'ONSITE', 'Technical Interview', slot(9), ['gh-hm-1'], 7),
  // The same candidate's lunch: one visit with the onsite, still one onsite.
  iv(EventType.INTERVIEW_COMPLETED, 'gh-app-1', 'ONSITE', 'Candidate Lunch', slot(12), ['gh-hm-4'], 90),
  // A candidate whose only sitting that day is a lunch: a block, not an onsite.
  iv(EventType.INTERVIEW_COMPLETED, 'gh-app-3', 'ONSITE', 'Candidate Lunch', slot(13), ['gh-hm-4'], 90),
  iv(EventType.SCREEN_COMPLETED, 'gh-app-2', 'SCREEN', 'Recruiter Screen', slot(11), ['gh-hm-3'], 5),
];
const decided = '2026-10-11T00:00:00.000Z';
const HOSTED: InterviewStepMap = { 'candidate lunch': { milestone: 'ONSITE', scorecard: false, label: 'Candidate Lunch', decidedAt: decided } };

const storeWith = (interviewSteps?: InterviewStepMap) => ({
  requisitions: [{ req_id: 'req-1', req_title: 'Platform Software Engineer', req_number: 'JR100', recruiter_id: 'gh-recruiter-5', hiring_manager_id: 'gh-hm-8' }],
  candidates: ['gh-app-1', 'gh-app-2', 'gh-app-3'].map((id, i) => ({ candidate_id: id, req_id: 'req-1', ats_candidate_id: `10${i}`, disposition: 'Active' })),
  events,
  users: [{ user_id: 'gh-hm-1', name: 'Ada Lovelace' }, { user_id: 'gh-hm-3', name: 'Rita Recruiter' }, { user_id: 'gh-hm-4', name: 'Lou Host' }],
  config: interviewSteps ? { interviewSteps } : {},
});

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver; });
afterAll(() => { global.ResizeObserver = originalResizeObserver; });

function renderPage(interviewSteps?: InterviewStepMap, view = 'week') {
  const store = storeWith(interviewSteps);
  (useIsMobile as jest.Mock).mockReturnValue(false);
  (useInterviewCalendar as jest.Mock).mockImplementation(jest.requireActual('../../../../hooks/useInterviewCalendar').useInterviewCalendar);
  (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore: store, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: store });
  localStorage.setItem('dataMaskingEnabled', 'false');
  return render(
    <MemoryRouter initialEntries={[`/diagnose/interview-calendar?view=${view}`]}>
      <DataMaskingProvider><EvidenceProvider><InterviewCalendarV2 /></EvidenceProvider></DataMaskingProvider>
    </MemoryRouter>
  );
}
const dayLabel = (n: number) => `${format(tuesday, 'EEEE, MMMM d')}: ${n} ${n === 1 ? 'candidate' : 'candidates'}. Open the day.`;

it('draws a lunch-only visit but counts no onsite or candidate for it', async () => {
  renderPage(HOSTED);
  const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  // Both onsite blocks are drawn: the record of who covered the lunch stays.
  expect(within(board).getAllByRole('button', { name: /Onsite.*with Application|with Application.*Onsite/ })).toHaveLength(2);
  const count = within(board).getByRole('button', { name: '1 onsite this week. Show it.' });
  expect(within(board).getByRole('button', { name: dayLabel(2) })).toBeTruthy();
  // The number opens the rows it counted: the one real onsite visit.
  fireEvent.click(count);
  const drawer = await screen.findByRole('dialog');
  expect(within(within(drawer).getByRole('table')).getAllByRole('row').slice(1)).toHaveLength(1);
});

it('reads "N hosted" for someone who only hosted, interviews for everyone else', async () => {
  renderPage(HOSTED);
  await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  fireEvent.click(screen.getByRole('combobox', { name: 'Interviewer' }));
  expect(screen.getByText('2 hosted')).toBeTruthy();
  expect(screen.getAllByText('1 interview this week')).toHaveLength(2);
  expect(screen.queryByText('2 interviews this week')).toBeNull();
});

it('counts the lunch as before when no step is hosted', async () => {
  renderPage();
  const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  expect(within(board).getByRole('button', { name: '2 onsites this week. Show them.' })).toBeTruthy();
  expect(within(board).getByRole('button', { name: dayLabel(3) })).toBeTruthy();
  fireEvent.click(screen.getByRole('combobox', { name: 'Interviewer' }));
  expect(screen.getByText('2 interviews this week')).toBeTruthy();
  expect(screen.queryByText(/hosted/)).toBeNull();
});

it('lists the lunches in the list view but counts only interviews in its badge', async () => {
  const listed = async (interviewSteps?: InterviewStepMap) => {
    const { unmount } = renderPage(interviewSteps, 'list');
    const heading = await screen.findByRole('heading', { name: /^Interviews/ });
    const text = heading.closest('section')?.textContent ?? '';
    const rows = within(heading.closest('section') as HTMLElement).getAllByRole('row').length - 1;
    unmount();
    return { badge: heading.parentElement?.textContent ?? '', text, rows };
  };
  const hosted = await listed(HOSTED);
  expect(hosted.rows).toBe(4);
  expect(hosted.badge).toContain('2');
  expect(hosted.badge).not.toContain('4');
  const plain = await listed();
  expect(plain.rows).toBe(4);
  expect(plain.badge).toContain('4');
});

describe('countedVisits', () => {
  const sitting = (hosted: boolean) => ({ eventId: `e${++seq}`, ...(hosted ? { hosted: true } : {}) }) as CalendarInterview;
  const visit = (...hosted: boolean[]) => ({ key: `v${++seq}`, interviews: hosted.map(sitting) }) as unknown as CalendarVisit;

  it('keeps the same list when nothing is hosted', () => {
    const list = [visit(false), visit(false, false)];
    expect(countedVisits(list)).toBe(list);
  });

  it('drops a visit made only of hosted sittings, keeps one with an interview', () => {
    const mixed = visit(false, true);
    const lunch = visit(true, true);
    expect(countedVisits([mixed, lunch])).toEqual([mixed]);
  });
});
