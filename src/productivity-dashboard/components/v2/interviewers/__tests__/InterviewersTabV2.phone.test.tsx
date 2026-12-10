/**
 * Interviewers on a phone. The header is the question, the "?" and the ⋯
 * menu: the "Period" line only restates the master date range, so a phone
 * shows it only when the period stops short of the range (it ends today).
 * The five views are one picker (the person picker shares its row), and the
 * weekly concentration chart runs sideways, one full-width row per week.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InterviewersTabV2 } from '../InterviewersTabV2';
import { computeInterviewerLoad, type InterviewerLoadReport } from '../../../../services/interviewerLoadService';
import { EventType, RequisitionStatus, type Event, type Requisition } from '../../../../types';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
let mockReport: InterviewerLoadReport | null = null;
jest.mock('../../../../hooks/useInterviewerLoadReport', () => ({
  useInterviewerLoadReport: () => ({ report: mockReport, measuring: false, error: null, retry: () => {} }),
}));
let mockFilters: Record<string, unknown> = {};
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], events: [], users: [], config: {} }, filters: mockFilters } }),
}));
jest.mock('../../../../contexts/DataMaskingContext', () => {
  const masking = { mask: (value: string) => value, isMasked: false };
  return { useMask: () => masking };
});
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => undefined }));

const NOW = new Date('2026-09-30T15:00:00Z');
const DAY = 86400000;
const REQ = { req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', status: RequisitionStatus.Open, hiring_manager_id: 'hm-1', recruiter_id: 'rec-1', opened_at: new Date('2026-01-01') } as unknown as Requisition;
const held = (id: string, daysAgo: number, interviewers: string[]): Event => {
  const at = new Date(NOW.getTime() - daysAgo * DAY);
  return {
    event_id: id, candidate_id: `C-${id}`, req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED,
    from_stage: null, to_stage: 'ONSITE', actor_user_id: null, event_at: at,
    metadata_json: JSON.stringify({ interviewer_ids: interviewers, started_at: at.toISOString() }),
  } as Event;
};
const users = [{ user_id: 'gh-hm-1', name: 'Interviewer One' }, { user_id: 'gh-hm-2', name: 'Interviewer Two' }] as never;

function renderWithRange(endDate: Date) {
  const filters = { dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate } };
  mockFilters = filters;
  mockReport = computeInterviewerLoad({ requisitions: [REQ], candidates: [], events: [held('a', 2, ['gh-hm-1'])], users, now: NOW, filters: filters as never });
  return render(<MemoryRouter initialEntries={['/diagnose/interviewers']}><InterviewersTabV2 /></MemoryRouter>);
}

beforeAll(() => {
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
});

describe('Interviewers header on a phone', () => {
  it('leaves the period to the date filter when the period is the range', () => {
    renderWithRange(NOW);
    expect(screen.queryByText(/^Period/)).toBeNull();
  });

  it('says so in one line when the range runs past today and the period stops at today', () => {
    renderWithRange(new Date(NOW.getTime() + 20 * DAY));
    expect(screen.getByText('Period ends today, Sep 30, 2026')).toBeTruthy();
    expect(screen.queryByText(/^Period:/)).toBeNull();
  });
});

describe('Interviewers views on a phone', () => {
  const renderAt = (search: string) => {
    mockFilters = {};
    // Two people over several weeks, so the weekly concentration has a reading.
    mockReport = computeInterviewerLoad({ requisitions: [REQ], candidates: [], events: [held('a', 2, ['gh-hm-1']), held('b', 3, ['gh-hm-2']), held('c', 9, ['gh-hm-1']), held('d', 10, ['gh-hm-2']), held('e', 30, ['gh-hm-1']), held('f', 31, ['gh-hm-1'])], users, now: NOW });
    return render(<MemoryRouter initialEntries={[`/diagnose/interviewers${search}`]}><InterviewersTabV2 /></MemoryRouter>);
  };

  it('puts the five views in one picker, so none sits past the edge', () => {
    renderAt('');
    expect(screen.queryByRole('group', { name: 'Interviewer view' })).toBeNull();
    const picker = screen.getByRole('combobox', { name: 'View' });
    fireEvent.click(picker);
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['Org', 'Coordinator', 'Recruiter', 'Interviewer', 'Reschedules', 'Recordings']);
    fireEvent.click(screen.getByRole('option', { name: 'Coordinator' }));
    expect(screen.getByRole('combobox', { name: 'View' }).textContent).toContain('Coordinator');
  });

  it('keeps the person picker in the same row as the view picker', () => {
    renderAt('?view=self&person=gh-hm-1');
    const view = screen.getByRole('combobox', { name: 'View' });
    const person = screen.getByRole('combobox', { name: 'Interviewer' });
    // The page's row (the page rises in, so the row carries an animation class too).
    const row = view.parentElement!.closest('.flex.items-center.gap-2');
    expect(row).toBeTruthy();
    expect(row!.contains(person)).toBe(true);
  });

  it('asks for a person in words that fit beside the view picker', () => {
    renderAt('?view=self');
    expect(screen.getByRole('combobox', { name: 'Interviewer' }).textContent).toContain('Pick a person');
    expect(screen.queryByText(/Choose an interviewer…/)).toBeNull();
  });

  it('draws the weekly concentration as rows, oldest first, each opening its week', () => {
    renderAt('');
    const list = screen.getByRole('list', { name: 'Concentration score by week' });
    const weeks = within(list).getAllByRole('button');
    expect(weeks.length).toBeGreaterThan(1);
    for (const week of weeks) expect(week.className).toContain('min-h-11');
    const dates = weeks.map(week => Date.parse((week.getAttribute('aria-label') ?? '').replace(/^Week of (.*?) ·.*$/, '$1')));
    expect([...dates].sort((a, b) => a - b)).toEqual(dates);
    fireEvent.click(weeks[weeks.length - 1]);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
