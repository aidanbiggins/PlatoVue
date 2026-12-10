/**
 * A link to one interviewer (?view=self&person=<id>, from the calendar's
 * visit drawer) opens the Interviewer view on them. Someone the report has
 * no row for under the current filters gets a one-line reason, not a blank.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { InterviewersTabV2 } from '../InterviewersTabV2';
import { computeInterviewerLoad, type InterviewerLoadReport } from '../../../../services/interviewerLoadService';
import { EventType, RequisitionStatus, type Event, type Requisition } from '../../../../types';

let mockReport: InterviewerLoadReport | null = null;
jest.mock('../../../../hooks/useInterviewerLoadReport', () => ({
  useInterviewerLoadReport: () => ({ report: mockReport, measuring: false, error: null, retry: () => {} }),
}));
let mockUsers: Array<{ user_id: string; name: string }> = [];
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], events: [], users: mockUsers, config: {} }, filters: {} } }),
}));
jest.mock('../../../../contexts/DataMaskingContext', () => {
  // Stable, as the real provider's useCallback is: name sorts depend on it.
  const masking = { mask: (value: string) => value, isMasked: false };
  return { useMask: () => masking };
});
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => undefined }));

const NOW = new Date('2026-09-30T15:00:00Z');
const REQ = { req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', status: RequisitionStatus.Open, hiring_manager_id: 'hm-1', recruiter_id: 'rec-1', opened_at: new Date('2026-01-01') } as unknown as Requisition;
const held = (id: string, daysAgo: number, interviewers: string[]): Event => {
  const at = new Date(NOW.getTime() - daysAgo * 86400000);
  return {
    event_id: id, candidate_id: `C-${id}`, req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED,
    from_stage: null, to_stage: 'ONSITE', actor_user_id: null, event_at: at,
    metadata_json: JSON.stringify({ interviewer_ids: interviewers, started_at: at.toISOString() }),
  } as Event;
};
const users = [{ user_id: 'gh-hm-1', name: 'Ada Lovelace' }] as never;
let here = '';
function LocationProbe() { const location = useLocation(); here = `${location.pathname}${location.search}`; return null; }
const renderAt = (search: string) => render(<MemoryRouter initialEntries={[`/diagnose/interviewers${search}`]}><InterviewersTabV2 /><LocationProbe /></MemoryRouter>);

beforeEach(() => {
  mockUsers = [];
  mockReport = computeInterviewerLoad({ requisitions: [REQ], candidates: [], events: [held('a', 2, ['gh-hm-1']), held('b', 9, ['gh-hm-1'])], users, now: NOW });
});

it('opens the Interviewer view on the linked person', () => {
  renderAt('?view=self&person=gh-hm-1');
  expect(screen.getByRole('button', { name: 'Interviewer', pressed: true })).toBeTruthy();
  expect(screen.getAllByText('Ada Lovelace').length).toBeGreaterThan(0);
  expect(screen.getByText(/sits at the .* percentile of interviews in range/)).toBeTruthy();
  expect(screen.queryByText(/no interviews on roles in your current filters/)).toBeNull();
});

it('says why when the linked person has no numbers under the current filters', () => {
  renderAt('?view=self&person=gh-hm-404');
  expect(screen.getByText(/^This interviewer has no interviews on roles in your current filters and date range/)).toBeTruthy();
});

it('leaves the page on its usual Org view without a link', () => {
  renderAt('');
  expect(screen.getByRole('button', { name: 'Org', pressed: true })).toBeTruthy();
  expect(screen.queryByText(/no interviews on roles in your current filters/)).toBeNull();
});

it('names the linked person when they have no numbers, without the generic prompt', () => {
  mockUsers = [{ user_id: 'gh-hm-404', name: 'Grace Hopper' }];
  renderAt('?view=self&person=gh-hm-404');
  expect(screen.getByText(/^Grace Hopper has no interviews on roles in your current filters and date range/)).toBeTruthy();
  expect(screen.queryByText('Choose an interviewer to see their numbers.')).toBeNull();
});

it('keeps the address in step with the view and the person', () => {
  renderAt('?view=self&person=gh-hm-1');
  fireEvent.click(screen.getByRole('button', { name: 'Coordinator' }));
  expect(here).toBe('/diagnose/interviewers?view=coordinator');
  fireEvent.click(screen.getByRole('button', { name: 'Interviewer' }));
  expect(here).toBe('/diagnose/interviewers?view=self&person=gh-hm-1');
});

it('opens a view named in the address', () => {
  renderAt('?view=coordinator');
  expect(screen.getByRole('button', { name: 'Coordinator', pressed: true })).toBeTruthy();
});

it('opens the person on the interview calendar from their numbers', () => {
  renderAt('?view=self&person=gh-hm-1');
  fireEvent.click(screen.getByRole('button', { name: 'Open their calendar' }));
  expect(here).toBe('/diagnose/interview-calendar?interviewer=gh-hm-1');
});
