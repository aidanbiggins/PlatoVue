/**
 * An interview recorded by scorecard only (a card filed with no booking in
 * Greenhouse) counts on the Org tile, says so, and opens as a row that names
 * the rule and prints its day as a date: Greenhouse keeps that day at a
 * placeholder noon, so no clock time is ever shown for it.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InterviewersTabV2 } from '../InterviewersTabV2';
import { computeInterviewerLoad, RECORDED_SITTING_LABEL, type InterviewerLoadReport } from '../../../../services/interviewerLoadService';
import { EventType, RequisitionStatus, type Candidate, type Event, type Requisition } from '../../../../types';
import { NA } from '../../format';

let mockReport: InterviewerLoadReport | null = null;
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

const NOW = new Date('2026-09-30T15:00:00Z');
const REQ = { req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', status: RequisitionStatus.Open, hiring_manager_id: 'hm-1', recruiter_id: 'rec-1', opened_at: new Date('2026-01-01') } as unknown as Requisition;
const USERS = [{ user_id: 'hm-2', name: 'Jo Engineer' }, { user_id: 'hm-3', name: 'Kai Engineer' }] as any[];
const CANDIDATES = [{ candidate_id: 'C-a', req_id: 'REQ-1', disposition: 'Active' }, { candidate_id: 'C-b', req_id: 'REQ-1', disposition: 'Active' }] as unknown as Candidate[];
const held = (id: string, daysAgo: number, interviewers: string[]): Event => {
  const at = new Date(NOW.getTime() - daysAgo * 86400000);
  return {
    event_id: id, candidate_id: `C-${id}`, req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED,
    from_stage: null, to_stage: 'ONSITE', actor_user_id: null, event_at: at,
    metadata_json: JSON.stringify({ interviewer_ids: interviewers, started_at: at.toISOString(), ended_at: new Date(at.getTime() + 3600000).toISOString(), duration_min: 60 }),
  } as Event;
};
// Filed two days after the day it names; the day sits at Greenhouse's placeholder noon.
const INTERVIEW_DAY = new Date('2026-09-20T19:00:00Z');
const card = (id: string, by: string, candidate: string, filedDaysAgo: number, interviewedAt: Date | null): Event => ({
  event_id: id, candidate_id: candidate, req_id: 'REQ-1', event_type: EventType.FEEDBACK_SUBMITTED,
  from_stage: null, to_stage: 'ONSITE', actor_user_id: by, event_at: new Date(NOW.getTime() - filedDaysAgo * 86400000),
  metadata_json: JSON.stringify({ interviewer_id: by, gh_interview_id: 9, interview_name: 'Hiring Manager Screen', overall_recommendation: 'yes', ...(interviewedAt ? { interviewed_at: interviewedAt.toISOString() } : {}) }),
} as Event);
// The cards' kit was booked on a role not loaded here (placed at no stage,
// cancelled): a card for a kit never booked anywhere is a review step.
const KIT_BOOKED = {
    event_id: 'kit-booked', candidate_id: 'cand-elsewhere', req_id: 'REQ-ELSEWHERE', event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: null,
    actor_user_id: null, event_at: new Date('2026-01-05T17:00:00Z'),
    metadata_json: JSON.stringify({ interview_name: 'Hiring Manager Screen', cancelled_at: '2026-01-04T17:00:00Z' }),
  } as Event;
const report = (events: Event[]) => computeInterviewerLoad({ requisitions: [REQ], candidates: CANDIDATES, events: [...events, KIT_BOOKED], users: USERS, now: NOW });
const renderTab = (search = '') => render(<MemoryRouter initialEntries={[`/diagnose/interviewers${search}`]}><InterviewersTabV2 /></MemoryRouter>);
const drawerText = (pattern: RegExp) => within(screen.getByRole('dialog')).getByText(pattern);
const drawerHas = (text: string) => within(screen.getByRole('dialog')).queryAllByText(text).length;

it('counts a scorecard-only interview on the Org tile and says how many', () => {
  mockReport = report([held('a', 2, ['hm-2']), card('card-jo', 'hm-2', 'C-a', 8, INTERVIEW_DAY)]);
  renderTab();
  expect(screen.getByRole('button', { name: 'Interviews: 2' })).toBeTruthy();
  expect(screen.getByText('in range · last 7d 1 · 1 recorded by scorecard only')).toBeTruthy();
});

it('opens the row, names the rule, and prints the day without a clock time', () => {
  mockReport = report([held('a', 2, ['hm-2']), card('card-jo', 'hm-2', 'C-a', 8, INTERVIEW_DAY), card('card-kai', 'hm-3', 'C-b', 4, null)]);
  renderTab();
  fireEvent.click(screen.getByRole('button', { name: 'Interviews: 3' }));
  const drawer = screen.getByRole('dialog');
  expect(within(drawer).getAllByText(RECORDED_SITTING_LABEL)).toHaveLength(2);
  expect(within(drawer).getByText('time not recorded')).toBeTruthy();
  expect(within(drawer).getByText('time not recorded · dated by scorecard submission')).toBeTruthy();
  // The booked interview shows its clock time; the recorded ones never do.
  expect(within(drawer).getAllByText(/\d{1,2}:\d{2}/)).toHaveLength(1);
  // The recorded rows owe no card: the column says so (never "1 of 1", never
  // "0h"), and the header's totals leave them out the same way.
  expect(within(drawer).getAllByText('Recorded by scorecard')).toHaveLength(2);
  expect(within(drawer).queryByText('1 of 1')).toBeNull();
  expect(within(drawer).queryByText(/(^|\s)0h/)).toBeNull();
  // Neither recorded row has a booked length. Jo's is her own median booked
  // Onsite (her 60-minute slot); Kai has none, so his is the org's. Each row
  // says so, and the header says how much of the total is estimated.
  expect(within(drawer).getByText('3 interviews · 3.0 interviewer-hours (2.0 estimated) · 0 of 1 scorecards submitted (0%)')).toBeTruthy();
  expect(within(drawer).getByText('Length est. 60 min, own median of 1 booked onsite')).toBeTruthy();
  expect(within(drawer).getByText('Length est. 60 min, org median of 1 booked onsite')).toBeTruthy();
  expect(within(drawer).queryAllByText(NA)).toHaveLength(0);
});

it('says how much of the hours tile is estimated', () => {
  mockReport = report([held('a', 2, ['hm-2']), card('card-jo', 'hm-2', 'C-a', 8, INTERVIEW_DAY), card('card-kai', 'hm-3', 'C-b', 4, null)]);
  renderTab();
  expect(screen.getByRole('button', { name: 'Interviewer hours: 3.0h' })).toBeTruthy();
  // The estimated part belongs to the range figure, not the last seven days.
  expect(screen.getByText('in range (2.0h estimated) · last 7d 2.0h')).toBeTruthy();
});

describe('a length nobody can estimate is unknown everywhere, never 0h or 0%', () => {
  // Jo's booked Onsite is ten days back; Kai's only interview, four days
  // back, is a Final card, and nobody ever booked a Final.
  const events = () => [held('a', 10, ['hm-2']), { ...card('card-kai', 'hm-3', 'C-b', 4, null), to_stage: 'FINAL' }];

  it('on the Interviewer hours tile: the last 7 days read NA', () => {
    mockReport = report(events());
    renderTab();
    expect(screen.getByText(`in range (1 of unknown length) · last 7d ${NA}`)).toBeTruthy();
  });

  it('in the people drawer: Hours reads NA', () => {
    mockReport = report(events());
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Active interviewers: 2' }));
    const drawer = screen.getByRole('dialog');
    const kai = within(drawer).getByText('Kai Engineer').closest('tr')!;
    expect(within(kai).queryByText(/0\.0h/)).toBeNull();
    expect(within(kai).getAllByText(NA).length).toBeGreaterThan(0);
  });

  it('on the Interviewer view: Budget used and the panel hours read unknown', () => {
    mockReport = report(events());
    renderTab('?view=self&person=hm-3');
    expect(screen.getByRole('button', { name: `Budget used: ${NA}` })).toBeTruthy();
    expect(screen.getByText(/default · 1 of unknown length$/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `Hours: ${NA}` }));
    const drawer = screen.getByRole('dialog');
    expect(within(drawer).queryByText(/panel 0\.0/)).toBeNull();
    expect(within(drawer).getByText(/panel interviewer-hours unknown/)).toBeTruthy();
  });
});

it('leaves a length it cannot estimate unknown, never 0h', () => {
  // Nobody ever booked a Final, so Kai's Final card has no length to go by.
  mockReport = report([held('a', 2, ['hm-2']), { ...card('card-kai', 'hm-3', 'C-b', 4, null), to_stage: 'FINAL' }]);
  renderTab('?view=self&person=hm-3');
  expect(screen.getByRole('button', { name: `Hours: ${NA}` })).toBeTruthy();
  expect(screen.getByText(/of the org · 1 of unknown length$/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: `Hours: ${NA}` }));
  const drawer = screen.getByRole('dialog');
  expect(within(drawer).getByText(/^1 interview · hours unknown/)).toBeTruthy();
  expect(within(drawer).getByText('Length unknown')).toBeTruthy();
  expect(within(drawer).getAllByText(NA)).toHaveLength(1);
  expect(within(drawer).queryByText(/(^|\s)0(\.0)?h/)).toBeNull();
});

describe('scorecard tiles open only the booked interviews they were measured from', () => {
  // Jo sat two booked interviews (one card filed an hour late, one missing)
  // and filed one card with no booking behind it. The Interviews tile opens
  // all three; the scorecard tiles never open the recorded one.
  const bookedAt = new Date(NOW.getTime() - 5 * 86400000);
  const events = [
    held('a', 2, ['hm-2']),
    held('b', 5, ['hm-2']),
    { ...card('card-b', 'hm-2', 'C-b', 5, null), event_at: new Date(bookedAt.getTime() + 2 * 3600000) },
    card('card-jo', 'hm-2', 'C-a', 8, INTERVIEW_DAY),
  ];

  it('on the Org view: Scorecards submitted and Scorecard latency', () => {
    mockReport = report(events);
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Interviews: 3' }));
    expect(drawerText(/^3 interviews · /)).toBeTruthy();
    expect(drawerHas(RECORDED_SITTING_LABEL)).toBe(1);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /close/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Scorecards submitted: 50%' }));
    expect(drawerText(/^2 interviews · .* · 1 of 2 scorecards submitted \(50%\)$/)).toBeTruthy();
    expect(drawerHas(RECORDED_SITTING_LABEL)).toBe(0);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /close/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Scorecard latency: 1h' }));
    expect(drawerText(/^1 interview · .* · 1 of 1 scorecards submitted \(100%\)$/)).toBeTruthy();
    expect(drawerHas(RECORDED_SITTING_LABEL)).toBe(0);
  });

  it('on the Interviewer view: Scorecards and Latency', () => {
    mockReport = report(events);
    renderTab('?view=self&person=hm-2');
    fireEvent.click(screen.getByRole('button', { name: 'Interviews: 3' }));
    expect(drawerText(/^3 interviews · /)).toBeTruthy();
    expect(drawerHas(RECORDED_SITTING_LABEL)).toBe(1);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /close/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Scorecards: 50%' }));
    expect(drawerText(/^2 interviews · .* · 1 of 2 scorecards submitted \(50%\)/)).toBeTruthy();
    expect(drawerHas(RECORDED_SITTING_LABEL)).toBe(0);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /close/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Latency: 1h' }));
    expect(drawerText(/^1 interview · .* · 1 of 1 scorecards submitted \(100%\)/)).toBeTruthy();
    expect(drawerHas(RECORDED_SITTING_LABEL)).toBe(0);
  });
});

it('keeps the tile subtitle plain when none are recorded by scorecard', () => {
  mockReport = report([held('a', 2, ['hm-2'])]);
  renderTab();
  expect(screen.getByText('in range · last 7d 1')).toBeTruthy();
});
