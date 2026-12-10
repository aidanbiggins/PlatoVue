/**
 * Review items INT-08 and INT-09: every interviewer table sorts (Every
 * interviewer by name, the Coordinator's booked hours, the drawer's people
 * list and the ledger's text columns), and a line in the "Breaks this week"
 * drawer swaps the drawer to that line's interviews.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InterviewersTabV2 } from '../InterviewersTabV2';
import { computeInterviewerLoad, type InterviewerLoadReport } from '../../../../services/interviewerLoadService';
import { EventType, RequisitionStatus, type Event, type Requisition } from '../../../../types';

let mockReport: InterviewerLoadReport | null = null;
jest.mock('../../../../hooks/useInterviewerLoadReport', () => ({
  useInterviewerLoadReport: () => ({ report: mockReport, measuring: false, error: null, retry: () => {} }),
}));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], events: [], users: [], config: {} }, filters: {} } }),
}));
jest.mock('../../../../contexts/DataMaskingContext', () => {
  // Stable, as the real provider's useCallback is: name sorts depend on it.
  const masking = { mask: (value: string) => value, isMasked: false };
  return { useMask: () => masking };
});
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => undefined }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const NOW = new Date('2026-09-30T15:00:00Z');
const day = 86400000;
const reqOf = (id: string, title: string) => ({ req_id: id, req_title: title, function: 'Engineering', status: RequisitionStatus.Open, hiring_manager_id: 'hm-1', recruiter_id: 'rec-1', opened_at: new Date('2026-01-01') } as unknown as Requisition);
const REQS = [reqOf('REQ-1', 'Engineer 10'), reqOf('REQ-2', 'Engineer 2')];

let n = 0;
/** An interview `days` from now (negative = held), an hour long, on one req. */
const interview = (days: number, interviewers: string[], reqId = 'REQ-1'): Event => {
  const at = new Date(NOW.getTime() + days * day);
  n += 1;
  return {
    event_id: `e-${n}`, candidate_id: `C-${n}`, req_id: reqId,
    event_type: days < 0 ? EventType.INTERVIEW_COMPLETED : EventType.INTERVIEW_SCHEDULED,
    from_stage: null, to_stage: 'ONSITE', actor_user_id: null, event_at: at,
    metadata_json: JSON.stringify({ interviewer_ids: interviewers, started_at: at.toISOString(), duration_min: 60, interview_name: 'Onsite' }),
  } as Event;
};

// Held: Cy 3, Ana 2, Ben 1. Booked: Ben 3h this week, Ana 1h this week and 2h next week.
const EVENTS = [
  interview(-2, ['Cy']), interview(-3, ['Cy']), interview(-4, ['Cy'], 'REQ-2'),
  interview(-2, ['Ana']), interview(-5, ['Ana'], 'REQ-2'),
  interview(-6, ['Ben']),
  interview(0.1, ['Ben']), interview(0.2, ['Ben']), interview(0.3, ['Ben']),
  interview(0.1, ['Ana'], 'REQ-2'), interview(7.5, ['Ana']), interview(8, ['Ana']),
];
const build = () => computeInterviewerLoad({ requisitions: REQS, candidates: [], events: EVENTS, users: [], now: NOW });
const renderTab = () => render(<MemoryRouter><InterviewersTabV2 /></MemoryRouter>);
const pickView = (label: string) => fireEvent.click(within(screen.getByRole('group', { name: 'Interviewer view' })).getByRole('button', { name: label }));
/** Body rows' first-cell names, in order. */
const namesIn = (table: HTMLElement) => within(table).getAllByRole('row')
  .filter(r => r.parentElement?.tagName === 'TBODY')
  .map(r => (r.querySelector('td')?.textContent ?? '').replace(/HM$/, '').trim());
const tableNamed = (caption: string) => screen.getByText(caption, { selector: 'caption' }).closest('table') as HTMLElement;
const sortBy = (table: HTMLElement, header: string) => fireEvent.click(within(table).getByRole('columnheader', { name: new RegExp(`^${header}`) }));

beforeEach(() => { mockReport = build(); });

describe('Every interviewer sorts by name', () => {
  it('sorts A–Z then Z–A, never by interviews', () => {
    renderTab();
    pickView('Coordinator');
    const table = tableNamed('Interviewer volume, booked load, budget, scorecard quality and idle time');
    expect(namesIn(table)).toEqual(['Cy', 'Ana', 'Ben']);
    sortBy(table, 'Interviewer');
    expect(namesIn(table)).toEqual(['Cy', 'Ben', 'Ana']);
    sortBy(table, 'Interviewer');
    expect(namesIn(table)).toEqual(['Ana', 'Ben', 'Cy']);
  });
});

describe('Coordinator: booked hours, next four weeks', () => {
  it('opens on this week\'s hours, most first, and sorts by any week or by name', () => {
    renderTab();
    pickView('Coordinator');
    const table = tableNamed('Booked interview hours per interviewer per week');
    expect(namesIn(table)).toEqual(['Ben', 'Ana']);
    sortBy(table, 'Next week');
    expect(namesIn(table)).toEqual(['Ana', 'Ben']);
    sortBy(table, 'Interviewer');
    expect(namesIn(table)).toEqual(['Ben', 'Ana']);
    sortBy(table, 'Interviewer');
    expect(namesIn(table)).toEqual(['Ana', 'Ben']);
  });
});

describe('the drawer\'s people list', () => {
  it('opens on interviews, most first, and sorts every column', () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^Active interviewers/ }));
    const drawer = screen.getByRole('dialog');
    const table = within(drawer).getByText('Interviewers in this group', { selector: 'caption' }).closest('table') as HTMLElement;
    expect(namesIn(table)).toEqual(['Cy', 'Ana', 'Ben']);
    sortBy(table, 'Interviews');
    expect(namesIn(table)).toEqual(['Ben', 'Ana', 'Cy']);
    sortBy(table, 'Interviewer');
    expect(namesIn(table)).toEqual(['Cy', 'Ben', 'Ana']);
    sortBy(table, 'Last');
    // Days since last: Cy 2, Ana 2, Ben 6; ties by name.
    expect(namesIn(table)).toEqual(['Ben', 'Ana', 'Cy']);
  });
});

describe('the ledger\'s text columns', () => {
  it('sorts Role as text, "Engineer 2" before "Engineer 10"', () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^Interviews/ }));
    const drawer = screen.getByRole('dialog');
    const table = within(drawer).getByRole('table');
    const roles = () => within(table).getAllByRole('row').filter(r => r.parentElement?.tagName === 'TBODY')
      .map(r => (r.querySelectorAll('td')[2]?.textContent ?? '').replace(/Onsite.*$/, ''));
    sortBy(table, 'Role');
    expect(roles()).toEqual(['Engineer 10', 'Engineer 10', 'Engineer 10', 'Engineer 10', 'Engineer 2', 'Engineer 2']);
    sortBy(table, 'Role');
    expect(roles()).toEqual(['Engineer 2', 'Engineer 2', 'Engineer 10', 'Engineer 10', 'Engineer 10', 'Engineer 10']);
  });
});

describe('Breaks this week', () => {
  beforeEach(() => {
    const r = build();
    mockReport = {
      ...r,
      overBudget: [{ interviewerId: 'Ben', name: 'Ben', weekStart: NOW, bookedHours: 3, budgetHours: 2, alternates: [] }],
      fragility: [{ reqId: 'REQ-2', reqTitle: 'Engineer 2', kits: [{ kit: 'Onsite', activeInterviewers: 2, names: ['Ana', 'Cy'] }], fragile: true }],
    };
  });

  it('a fragile panel swaps the drawer to that req\'s interviews', () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^Breaks this week:/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Engineer 2: interviews on this req' }));
    const drawer = screen.getByRole('dialog');
    expect(within(drawer).getByRole('heading', { name: 'Engineer 2' })).toBeTruthy();
    // Held in range on REQ-2 (Cy, Ana) and Ana's booked one.
    expect(within(drawer).getAllByRole('row').filter(r => r.parentElement?.tagName === 'TBODY')).toHaveLength(3);
  });

  it('an over-budget person swaps the drawer to their booked week', () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^Breaks this week:/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ben: interviews booked this week' }));
    const drawer = screen.getByRole('dialog');
    expect(within(drawer).getByRole('heading', { name: 'Ben · this week' })).toBeTruthy();
    expect(within(drawer).getAllByRole('row').filter(r => r.parentElement?.tagName === 'TBODY')).toHaveLength(3);
  });
});
