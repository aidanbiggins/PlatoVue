/**
 * Hosted steps (a lunch, a walk-out: "Not an interview (no scorecard)") on
 * People > Interviewers: a sortable Hosted column on Every interviewer and a
 * Hosted tile on the Interviewer view, each opening the person's hosted
 * sittings in the shared evidence drawer. With no hosted step neither shows.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InterviewersTabV2 } from '../InterviewersTabV2';
import { computeInterviewerLoad, type InterviewerLoadReport } from '../../../../services/interviewerLoadService';
import { HOSTED_SITTING_LABEL } from '../../../../services/interviewCalendarService';
import { EventType, RequisitionStatus, type Candidate, type Event, type Requisition } from '../../../../types';
import type { InterviewStepMap } from '../../../../types/config';
import type { EvidenceRequest } from '../../../../types/evidence';

let mockReport: InterviewerLoadReport | null = null;
const opened: EvidenceRequest[] = [];
jest.mock('../../../../hooks/useInterviewerLoadReport', () => ({
  useInterviewerLoadReport: () => ({ report: mockReport, measuring: false, error: null, retry: () => {} }),
}));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], events: [], users: [], config: {} }, filters: {} } }),
}));
jest.mock('../../../../contexts/DataMaskingContext', () => {
  const masking = { mask: (value: string) => value, isMasked: false };
  return { useMask: () => masking };
});
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => undefined }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: (r: EvidenceRequest) => opened.push(r) }) }));

const NOW = new Date('2026-09-30T15:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000);
const REQ = { req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', status: RequisitionStatus.Open, hiring_manager_id: 'hm-1', recruiter_id: 'rec-1', opened_at: new Date('2026-01-01') } as unknown as Requisition;
const USERS = [{ user_id: 'iv-a', name: 'Ada Interviewer' }, { user_id: 'host-b', name: 'Ben Host' }] as any[];
const CANDIDATES = [{ candidate_id: 'C1', req_id: 'REQ-1', disposition: 'Active' }] as unknown as Candidate[];
const held = (id: string, kit: string, step: number, interviewers: string[], ago: number): Event => {
  const start = daysAgo(ago);
  const end = new Date(start.getTime() + 3600000);
  return {
    event_id: id, candidate_id: 'C1', req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED, from_stage: null, to_stage: 'ONSITE', actor_user_id: null, event_at: end,
    metadata_json: JSON.stringify({ interview_name: kit, gh_interview_id: step, interviewer_ids: interviewers, started_at: start.toISOString(), ended_at: end.toISOString(), duration_min: 60 }),
  } as Event;
};
const EVENTS = [
  held('onsite', 'Onsite Panel', 1, ['iv-a'], 3),
  held('lunch-1', 'Candidate Lunch', 2, ['host-b'], 3),
  held('lunch-2', 'Candidate Lunch', 3, ['host-b', 'iv-a'], 10),
];
const HOSTED: InterviewStepMap = { 'candidate lunch': { milestone: 'ONSITE', scorecard: false, label: 'Candidate Lunch', decidedAt: '2026-10-11T00:00:00.000Z' } };
const report = (interviewSteps?: InterviewStepMap) => computeInterviewerLoad({ requisitions: [REQ], candidates: CANDIDATES, events: EVENTS, users: USERS, now: NOW, config: interviewSteps ? { interviewSteps } : undefined });
const renderTab = (search: string) => render(<MemoryRouter initialEntries={[`/diagnose/interviewers${search}`]}><InterviewersTabV2 /></MemoryRouter>);

beforeEach(() => { opened.length = 0; });

it('adds a sortable Hosted column whose count opens the rows it counted', () => {
  mockReport = report(HOSTED);
  renderTab('?view=coordinator');
  expect(screen.getByRole('columnheader', { name: /Hosted/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Hosted for Ben Host: 2' }));
  expect(opened).toHaveLength(1);
  const [section] = opened[0].sections;
  expect(opened[0].title).toBe('Ben Host · hosted');
  expect(section.shape).toBe('interview');
  expect(section.rows).toHaveLength(2);
  expect(section.rows[0]).toMatchObject({ candidateId: 'C1', reqId: 'REQ-1', reqTitle: 'Engineer', interview: { kits: ['Candidate Lunch'], status: HOSTED_SITTING_LABEL, stage: 'Onsite' } });
  // Ada sat one interview and covered one lunch: the column and Interviews stay apart.
  expect(screen.getByRole('button', { name: 'Hosted for Ada Interviewer: 1' })).toBeTruthy();
  // The table opens on Interviews, Ada first; Hosted sorts either way.
  const order = () => screen.getAllByRole('button', { name: /^Hosted for / }).map(b => b.getAttribute('aria-label'));
  expect(order()).toEqual(['Hosted for Ada Interviewer: 1', 'Hosted for Ben Host: 2']);
  const header = () => screen.getByRole('columnheader', { name: /Hosted/ });
  fireEvent.click(header().querySelector('button') ?? header());
  const first = order();
  fireEvent.click(header().querySelector('button') ?? header());
  expect(order()).toEqual([...first].reverse());
});

it('shows a Hosted tile on the Interviewer view that opens their hosted sittings', () => {
  mockReport = report(HOSTED);
  renderTab('?view=self&person=host-b');
  fireEvent.click(screen.getByRole('button', { name: 'Hosted: 2' }));
  expect(opened).toHaveLength(1);
  expect(opened[0].sections[0].rows).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Interviews: 0' })).toBeTruthy();
});

it('shows neither with no hosted step', () => {
  mockReport = report();
  renderTab('?view=self&person=host-b');
  expect(screen.queryByRole('button', { name: /^Hosted/ })).toBeNull();
  expect(screen.queryByRole('columnheader', { name: /Hosted/ })).toBeNull();
});

it('keeps the Hosted record when the range holds only hosted sittings; the Org view, with no Hosted figure, stays empty', () => {
  mockReport = computeInterviewerLoad({ requisitions: [REQ], candidates: CANDIDATES, events: [held('lunch-1', 'Candidate Lunch', 2, ['host-b'], 3)], users: USERS, now: NOW, config: { interviewSteps: HOSTED } });
  expect(mockReport.org.interviews.period).toBe(0);
  const { unmount } = renderTab('?view=coordinator');
  expect(screen.getByRole('columnheader', { name: /Hosted/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Hosted for Ben Host: 1' })).toBeTruthy();
  // What sits above the table says only what is true of a range with no interviews.
  expect(screen.getByText('Nothing on the calendar.')).toBeTruthy();
  expect(screen.getByText(/no open req has an interview kit on record in the range/i)).toBeTruthy();
  unmount();
  renderTab('?view=org');
  expect(screen.getByText(/^No interviews in /)).toBeTruthy();
});

it('with nothing at all in the range, every view shows the empty state as before', () => {
  mockReport = computeInterviewerLoad({ requisitions: [REQ], candidates: CANDIDATES, events: [held('lunch-old', 'Candidate Lunch', 2, ['host-b'], 200)], users: USERS, now: NOW, config: { interviewSteps: HOSTED } });
  renderTab('?view=coordinator');
  expect(screen.getByText(/^No interviews in /)).toBeTruthy();
  expect(screen.queryByRole('columnheader', { name: /Hosted/ })).toBeNull();
});
