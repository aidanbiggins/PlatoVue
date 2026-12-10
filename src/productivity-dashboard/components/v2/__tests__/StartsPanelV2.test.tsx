/**
 * StartsPanelV2 says only what startsService counted: three figures, one
 * weekly table, and every number and row opening its people in the shared
 * drawer, dated "Starts on" with the hire date beside it. No zeros when the
 * data records no start dates.
 */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { StartsPanelV2 } from '../StartsPanelV2';
import { buildStarts } from '../../../services/startsService';
import type { Candidate } from '../../../types/entities';
import { CandidateDisposition, CanonicalStage } from '../../../types/entities';

const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({
  useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }),
}));

const at = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h);
const hire = (id: string, hiredOn: Date, start: Date | null) => ({
  candidate_id: id, req_id: 'REQ-1', name: null, source: 'Referral', applied_at: at(2026, 7, 1), first_contacted_at: null,
  current_stage: CanonicalStage.HIRED, current_stage_entered_at: hiredOn, disposition: CandidateDisposition.Hired, is_hire: true,
  hired_at: hiredOn, offer_accepted_at: hiredOn, planned_start_at: start, rejected_at: null, withdrawn_at: null, offer_extended_at: null,
}) as unknown as Candidate;

// Wednesday Oct 7, 2026; its week is Oct 5 – 11.
const today = at(2026, 10, 7, 9);
const range = { startDate: at(2026, 8, 1), endDate: at(2026, 10, 7, 23) };
const requisitions = [{ req_id: 'REQ-1', req_number: 'R-1', req_title: 'Engineer', recruiter_id: 'U1', hiring_manager_id: 'U2' }] as never[];
const users = [{ user_id: 'U1', name: 'Rec One' }, { user_id: 'U2', name: 'HM One' }] as never[];

function renderPanel(candidates: Candidate[]) {
  const starts = buildStarts({ candidates, dateRange: range, today });
  render(<StartsPanelV2 starts={starts} candidates={candidates} requisitions={requisitions} users={users} basis="accepted" dateRange={range} />);
  return starts;
}

const rows = [
  hire('mon', at(2026, 9, 20), at(2026, 10, 5)),
  hire('fri', at(2026, 9, 22), at(2026, 10, 9)),
  hire('nov', at(2026, 9, 30), at(2026, 11, 16)),
  // Marked hired after starting: placed by the start date.
  hire('late', at(2026, 9, 3), at(2026, 8, 31)),
  ...['w1', 'w2', 'w3', 'w4', 'w5', 'w6'].map((id, i) => hire(id, at(2026, 8, 1), at(2026, 8, 3 + 7 * i))),
  hire('nodate', at(2026, 9, 10), null),
];

describe('StartsPanelV2', () => {
  beforeEach(() => mockOpenEvidence.mockClear());

  it('leads with the three figures; how a start is dated is in the section help, not over them', () => {
    renderPanel(rows);
    expect(screen.queryByText(/weeks run Monday to Sunday/)).toBeNull();
    expect(screen.getByRole('button', { name: 'About Starts' })).toBeTruthy();
    expect(screen.getByTestId('starts-caption').textContent).toMatch(/Greenhouse does not record who actually showed up/);
    expect(screen.getByTestId('starts-this-week').textContent).toBe('2');
    expect(screen.getByText('1 already started · Oct 5 – 11, 2026')).toBeTruthy();
    expect(screen.getByTestId('starts-pending').textContent).toBe('2');
    expect(screen.getByText('Through Nov 16, 2026')).toBeTruthy();
    expect(screen.getByTestId('starts-in-range').textContent).toBe('8');
  });

  it('opens this week split into started and still to start, dated by the start with the hire date beside it', () => {
    renderPanel(rows);
    fireEvent.click(screen.getByTestId('starts-this-week'));
    const req = mockOpenEvidence.mock.calls[0][0];
    expect(req.title).toBe('Starting this week · Oct 5 – 11, 2026');
    expect(req.sections.map((s: { key: string; rows: { candidateId: string }[] }) => [s.key, s.rows.map(r => r.candidateId)])).toEqual([['started', ['mon']], ['to-start', ['fri']]]);
    const section = req.sections[0];
    expect(section.dateHeader).toBe('Starts on');
    expect(section.shape).toBe('hire');
    expect(section.measureHeader).toBe('Marked hired');
    expect(section.rows[0].at.getDate()).toBe(5);
    expect(section.rows[0].measure.text).toBe('Sep 20, 2026');
  });

  it('opens the pending starts and the hires with no start date', () => {
    renderPanel(rows);
    fireEvent.click(screen.getByTestId('starts-pending'));
    expect(mockOpenEvidence.mock.calls[0][0].sections[0].rows.map((r: { candidateId: string }) => r.candidateId)).toEqual(['fri', 'nov']);
    fireEvent.click(screen.getByTestId('starts-no-date'));
    const req = mockOpenEvidence.mock.calls[1][0];
    expect(req.title).toBe('No start date recorded');
    expect(req.sections[0].rows.map((r: { candidateId: string }) => r.candidateId)).toEqual(['nodate']);
  });

  it('draws the weeks as bars, with the table one click away', () => {
    renderPanel(rows);
    expect(screen.getByRole('group', { name: /^Starts per week/ })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show as table' }));
    expect(screen.getByRole('table')).toBeTruthy();
  });

  it('lists this week and the weeks ahead first, folds the earliest weeks past six rows, and every row opens its people', () => {
    renderPanel(rows);
    fireEvent.click(screen.getByRole('button', { name: 'Show as table' }));
    const weekCells = () => screen.getAllByRole('row').slice(1).map(r => r.querySelector('td')?.textContent);
    // This week, the week ahead, then the latest weeks behind: six rows.
    expect(weekCells()).toEqual(['Oct 5 – 11, 2026', 'Nov 16 – 22, 2026', 'Sep 7 – 13, 2026', 'Aug 31 – Sep 6, 2026', 'Aug 24 – 30, 2026', 'Aug 17 – 23, 2026']);
    expect(weekCells()).toHaveLength(6);
    expect(screen.getByText('Show earlier weeks (2)')).toBeTruthy();
    fireEvent.click(screen.getByText('Show earlier weeks (2)'));
    expect(weekCells()).toHaveLength(8);
    fireEvent.click(screen.getByLabelText('Nov 16 – 22, 2026'));
    const req = mockOpenEvidence.mock.calls[0][0];
    expect(req.title).toBe('Starts · Nov 16 – 22, 2026');
    expect(req.sections[0].rows.map((r: { candidateId: string }) => r.candidateId)).toEqual(['nov']);
  });

  it('says the data records no start dates instead of drawing zeros', () => {
    renderPanel([hire('a', at(2026, 9, 10), null)]);
    expect(screen.getByText('This data records no start dates')).toBeTruthy();
    expect(screen.queryByTestId('starts-this-week')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('StartsPanelV2 help', () => {
  // The "?" opens on a tap where the screen cannot hover; Radix needs these in jsdom.
  const originalMatchMedia = window.matchMedia;
  const originalResizeObserver = (global as unknown as { ResizeObserver?: unknown }).ResizeObserver;
  beforeAll(() => {
    (global as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    window.matchMedia = ((query: string) => ({
      matches: query === '(hover: none)', media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });
  afterAll(() => {
    window.matchMedia = originalMatchMedia;
    (global as unknown as { ResizeObserver?: unknown }).ResizeObserver = originalResizeObserver;
  });

  it('says how a start is dated and how a week runs', () => {
    renderPanel(rows);
    fireEvent.click(screen.getByRole('button', { name: 'About Starts' }));
    expect(screen.getByText(/by the start date on the accepted offer; weeks run Monday to Sunday/)).toBeTruthy();
  });
});
