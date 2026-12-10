/**
 * The Interviewers page's Reschedules view: every number opens its
 * interviews in the shared evidence drawer, names are masked, weeks before
 * tracking began are not shown as 0, and the Every interviewer table carries
 * a sortable Rescheduled column. The shared drawer prints the moves and who
 * scheduled each interview.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReschedulesView } from '../ReschedulesView';
import { InterviewersTabV2 } from '../InterviewersTabV2';
import { EvidenceDrawer } from '../../evidence/EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { computeInterviewerLoad, type InterviewerLoadReport } from '../../../../services/interviewerLoadService';
import { EventType, RequisitionStatus, type Event, type Requisition, type User } from '../../../../types';
import type { EvidenceRequest } from '../../../../types/evidence';

const opened: EvidenceRequest[] = [];
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: (r: EvidenceRequest) => opened.push(r) }) }));
let mockReport: InterviewerLoadReport | null = null;
jest.mock('../../../../hooks/useInterviewerLoadReport', () => ({
  useInterviewerLoadReport: () => ({ report: mockReport, measuring: false, error: null, retry: () => {} }),
}));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], events: [], users: [], config: {} }, filters: {} } }),
}));
jest.mock('../../../../contexts/DataMaskingContext', () => {
  const actual = jest.requireActual('../../../../contexts/DataMaskingContext');
  const masking = { mask: (value: string) => value, isMasked: false };
  return { ...actual, useMask: () => masking };
});
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => undefined }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const NOW = new Date(2026, 9, 7, 12);
const at = (month: number, day: number, hour: number) => new Date(2026, month - 1, day, hour);
const REQS = [{ req_id: 'REQ-1', req_title: 'Platform Engineer', function: 'Engineering', status: RequisitionStatus.Open, hiring_manager_id: 'gh-hm-9', recruiter_id: 'gh-recruiter-7', opened_at: new Date('2026-01-01') } as unknown as Requisition];
const USERS = [
  { user_id: 'gh-recruiter-50', name: 'Sigrid Coordinator' },
  { user_id: 'gh-recruiter-51', name: 'Ingrid Coordinator' },
  { user_id: 'gh-recruiter-7', name: 'Rita Recruiter' },
  { user_id: 'gh-hm-1', name: 'Ada Lovelace' },
] as unknown as User[];

let n = 0;
const held = (start: Date, o: { moves?: number; actor?: string; rebookedFrom?: string; id?: string } = {}): Event => {
  n += 1;
  return {
    event_id: o.id ?? `gh-evt-${n}-int-${n}`, candidate_id: `gh-app-${n}`, req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED,
    from_stage: null, to_stage: 'ONSITE', actor_user_id: o.actor ?? 'gh-recruiter-50', event_at: start,
    metadata_json: JSON.stringify({
      interview_name: 'Onsite Panel', gh_interview_id: 602, interviewer_ids: ['gh-hm-1'], started_at: start.toISOString(),
      ended_at: new Date(start.getTime() + 3600000).toISOString(), duration_min: 60, reschedule_count: o.moves ?? 0,
      ...(o.rebookedFrom ? { rebooked_from: o.rebookedFrom, inherited_reschedules: 1, first_started_at: start.toISOString() } : {}),
    }),
  } as Event;
};
const cancelled = (start: Date, id: string, candidate: string): Event => ({
  event_id: id, candidate_id: candidate, req_id: 'REQ-1', event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: 'ONSITE',
  actor_user_id: 'gh-recruiter-51', event_at: start,
  metadata_json: JSON.stringify({ interview_name: 'Onsite Panel', gh_interview_id: 602, interviewer_ids: ['gh-hm-1'], started_at: start.toISOString(), reschedule_count: 0, cancelled_at: '2026-09-28T00:00:00Z', gh_status: 'deleted' }),
} as Event);

function events(): Event[] {
  const rebook = held(at(9, 30, 10), { moves: 1, actor: 'gh-recruiter-51', rebookedFrom: 'gh-evt-900-int-1', id: 'gh-evt-900-int-2' });
  return [
    held(at(9, 29, 10), { moves: 2 }),
    held(at(9, 29, 14)),
    held(at(10, 1, 9)),
    cancelled(at(9, 28, 10), 'gh-evt-900-int-1', rebook.candidate_id),
    rebook,
  ];
}
const build = (start = at(9, 20, 0)) => computeInterviewerLoad({
  requisitions: REQS, candidates: [], events: events(), users: USERS, now: NOW,
  filters: { dateRange: { startDate: start, endDate: NOW } } as never,
});

beforeEach(() => { opened.length = 0; });

describe('Reschedules view', () => {
  it('every tile opens its interviews, moved or rebooked first', () => {
    const report = build();
    render(<ReschedulesView report={report} mask={v => v} />);
    // The scope in one line; the full note rides in the drawers.
    expect(screen.getByText(/^Moves tracked since Sep 10, 2026; rebookings/)).toBeTruthy();
    expect(screen.queryByText(/Moves are tracked since/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Reschedule rate:/ }));
    const all = opened.pop()!;
    expect(all.note).toMatch(/^Moves are tracked since Sep 10, 2026/);
    expect(all.sections.map(s => [s.label, s.rows.length])).toEqual([['Moved or rebooked', 2], ['Not moved', 2]]);
    expect(all.sections[0].shape).toBe('interview');
    fireEvent.click(screen.getByRole('button', { name: /^Rebooked:/ }));
    expect(opened.pop()!.sections[0].rows).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /^Moved or rebooked:/ }));
    const moved = opened.pop()!;
    expect(moved.sections[0].rows.map(r => r.interview?.reschedule?.moves).sort()).toEqual([1, 2]);
    expect(moved.sections[0].rows.find(r => r.interview?.reschedule?.rebooked)!.interview!.scheduledBy).toBe('Ingrid Coordinator');
  });

  it('a week row and a Scheduled by row open the interviews they counted, names masked', () => {
    const report = build();
    render(<ReschedulesView report={report} mask={v => `Masked ${v.split(' ')[0]}`} />);
    const weeks = screen.getByText(/by the week each interview starts/, { selector: 'caption' }).closest('table') as HTMLElement;
    const firstWeek = within(weeks).getAllByRole('row').find(r => r.parentElement?.tagName === 'TBODY' && r.textContent?.includes('50%'))!;
    fireEvent.click(firstWeek);
    const week = opened.pop()!;
    expect(week.title).toMatch(/^Week of /);
    expect(week.sections.reduce((s, x) => s + x.rows.length, 0)).toBeGreaterThan(0);

    const groups = screen.getByText(/by scheduled by/, { selector: 'caption' }).closest('table') as HTMLElement;
    expect(within(groups).getByText('Masked Sigrid')).toBeTruthy();
    expect(within(groups).queryByText('Sigrid Coordinator')).toBeNull();
    fireEvent.click(within(groups).getByText('Masked Ingrid'));
    expect(opened.pop()!.sections.reduce((s, x) => s + x.rows.length, 0)).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Interview' }));
    expect(screen.getByText(/by interview/, { selector: 'caption' })).toBeTruthy();
  });

  it('after a decline is NA, never 0, while a moved interview predates the decline record', () => {
    const report = build();
    expect(report.reschedules.totals.afterDecline).toBeNull();
    render(<ReschedulesView report={report} mask={v => v} />);
    expect(screen.queryByRole('button', { name: /^After an interviewer declined:/ })).toBeNull();
    expect(screen.getByText('Not recorded for 1 moved interview')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Interviewer' }));
    const groups = screen.getByText(/by interviewer/, { selector: 'caption' }).closest('table') as HTMLElement;
    const ada = within(groups).getAllByRole('row').find(r => r.textContent?.includes('Ada Lovelace'))!;
    expect(within(ada).getAllByRole('cell').pop()!.textContent).toBe('—');
  });

  it('a date range before tracking began says so instead of showing zeros', () => {
    const report = computeInterviewerLoad({ requisitions: REQS, candidates: [], events: events(), users: USERS, now: NOW, filters: { dateRange: { startDate: at(8, 1, 0), endDate: at(8, 30, 0) } } as never });
    render(<ReschedulesView report={report} mask={v => v} />);
    expect(screen.getByText('Reschedules are tracked from Sep 10, 2026')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Reschedule rate:/ })).toBeNull();
  });
});

describe('Interviewers page', () => {
  it('opens the Reschedules view and sorts the Rescheduled column', () => {
    mockReport = build();
    render(<MemoryRouter><InterviewersTabV2 /></MemoryRouter>);
    fireEvent.click(within(screen.getByRole('group', { name: 'Interviewer view' })).getByRole('button', { name: 'Reschedules' }));
    expect(screen.getByText('Reschedule rate')).toBeTruthy();
    const table = screen.getByText('Interviewer volume, booked load, budget, scorecard quality and idle time', { selector: 'caption' }).closest('table') as HTMLElement;
    const header = within(table).getByRole('columnheader', { name: /^Rescheduled/ });
    fireEvent.click(header);
    expect(header.getAttribute('aria-sort')).not.toBe('none');
    const ada = within(table).getAllByRole('row').find(r => r.textContent?.includes('Ada Lovelace'))!;
    expect(ada.textContent).toContain('2');
  });

  it('the Rescheduled count opens the interviews it counted, not the interviewer drill', () => {
    mockReport = build();
    render(<MemoryRouter><InterviewersTabV2 /></MemoryRouter>);
    fireEvent.click(within(screen.getByRole('group', { name: 'Interviewer view' })).getByRole('button', { name: 'Coordinator' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rescheduled interviews for Ada Lovelace: 2' }));
    const request = opened.pop()!;
    expect(request.title).toBe('Ada Lovelace · rescheduled');
    // Only the interviews the number counts: moved or rebooked, recruiter screens excluded.
    expect(request.sections.map(s => [s.label, s.rows.length])).toEqual([['Moved or rebooked', 2]]);
    const bucket = mockReport.interviewerReschedules.by.interviewer.find(b => b.key === 'gh-hm-1')!;
    expect(bucket.rescheduled).toBe(2);
    expect(request.sections.reduce((n, s) => n + s.rows.length, 0)).toBe(bucket.rescheduled);
    // The click does not also open the person's drill.
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Rescheduled column: interviews only, like the rest of the row', () => {
  it('a moved recruiter screen does not raise an interviewer\'s Rescheduled count', () => {
    const base = build();
    const screenMoved: Event = {
      event_id: 'gh-evt-screen-moved', candidate_id: 'gh-app-screen', req_id: 'REQ-1', event_type: EventType.SCREEN_COMPLETED,
      from_stage: null, to_stage: 'SCREEN', actor_user_id: 'gh-recruiter-50', event_at: NOW,
      metadata_json: JSON.stringify({ interview_name: 'Recruiter Phone Screen', gh_interview_id: 701, interviewer_ids: ['gh-hm-1'], started_at: new Date(NOW.getTime() - 3 * 86400000).toISOString(), ended_at: new Date(NOW.getTime() - 3 * 86400000 + 1800000).toISOString(), duration_min: 30, reschedule_count: 3 }),
    } as Event;
    const withScreen = computeInterviewerLoad({
      requisitions: REQS, candidates: [], events: [...events(), screenMoved], users: USERS, now: NOW,
      filters: { dateRange: { startDate: at(9, 20, 0), endDate: NOW } } as never,
    });
    // The screen does count in the Reschedules view (by interviewer), just not on the row.
    expect(withScreen.reschedules.by.interviewer.find(b => b.key === 'gh-hm-1')!.rescheduled).toBe(base.reschedules.by.interviewer.find(b => b.key === 'gh-hm-1')!.rescheduled + 1);
    const ada = (report: typeof base) => report.interviewers.find(r => r.interviewerId === 'gh-hm-1')!.reliability.rescheduled;
    expect(ada(withScreen)).toBe(ada(base));
  });
});

describe('Rescheduled column: unknown is never 0', () => {
  it('shows a dash, not a 0 that opens an empty drawer, for someone with no interview in a tracked week', () => {
    // Bo sat one interview, before moves were tracked; Ada's are all in tracked weeks.
    const early: Event = {
      event_id: 'gh-evt-early', candidate_id: 'gh-app-early', req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED,
      from_stage: null, to_stage: 'ONSITE', actor_user_id: 'gh-recruiter-50', event_at: at(9, 2, 10),
      metadata_json: JSON.stringify({ interview_name: 'Onsite Panel', gh_interview_id: 602, interviewer_ids: ['gh-hm-3'], started_at: at(9, 2, 10).toISOString(), ended_at: at(9, 2, 11).toISOString(), duration_min: 60, reschedule_count: 1 }),
    } as Event;
    mockReport = computeInterviewerLoad({
      requisitions: REQS, candidates: [], events: [...events(), early], users: [...USERS, { user_id: 'gh-hm-3', name: 'Bo Early' } as unknown as User], now: NOW,
      filters: { dateRange: { startDate: at(8, 20, 0), endDate: NOW } } as never,
    });
    expect(mockReport.interviewers.find(r => r.interviewerId === 'gh-hm-3')!.reliability.rescheduled).toBeNull();
    render(<MemoryRouter><InterviewersTabV2 /></MemoryRouter>);
    fireEvent.click(within(screen.getByRole('group', { name: 'Interviewer view' })).getByRole('button', { name: 'Coordinator' }));
    const table = screen.getByText('Interviewer volume, booked load, budget, scorecard quality and idle time', { selector: 'caption' }).closest('table') as HTMLElement;
    const bo = within(table).getAllByRole('row').find(r => r.textContent?.includes('Bo Early'))!;
    const cell = within(bo).getAllByRole('cell').pop()!;
    expect(cell.textContent).toBe('—');
    expect(cell.querySelector('[title^="Not known"]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Rescheduled interviews for Bo Early/ })).toBeNull();
    // Ada still has a count that opens her interviews.
    expect(screen.getByRole('button', { name: 'Rescheduled interviews for Ada Lovelace: 2' })).toBeTruthy();
  });
});

describe('shared drawer', () => {
  it('prints the moves, the first time and who scheduled it, masked', () => {
    const report = build();
    render(<ReschedulesView report={report} mask={v => v} />);
    fireEvent.click(screen.getByRole('button', { name: /^Moved or rebooked:/ }));
    const request = opened.pop()!;
    render(<DataMaskingProvider><EvidenceDrawer open title={request.title} sections={request.sections} onClose={() => {}} /></DataMaskingProvider>);
    expect(screen.getAllByText(/^Moved 1× · rebooked after a cancellation · first booked for Sep 28/).length).toBe(1);
    expect(screen.getAllByText(/^Moved 2× · first time not recorded/).length).toBe(1);
    expect(screen.getByText('Scheduled by Ingrid Coordinator')).toBeTruthy();
  });
});
