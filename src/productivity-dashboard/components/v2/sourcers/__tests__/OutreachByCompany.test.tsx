// Sourcers → Outreach → Outreach by company: the table ranks companies, a
// search adds names together and opens their rows, and unread weeks are said.
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { OutreachByCompany } from '../OutreachByCompany';
import { buildCompanyOutreach, type CompanyOutreachRow } from '../../../../services/outreachCompanyService';
import type { CompanyOutreachResult } from '../../../../hooks/useCompanyOutreach';

const mockOpen = jest.fn();
let mockResult: CompanyOutreachResult;
jest.mock('../../../../hooks/useCompanyOutreach', () => ({ useCompanyOutreach: () => mockResult }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpen }) }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (s: string) => s }) }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const AT = '2026-09-30T13:00:00Z';
const row = (o: Partial<CompanyOutreachRow>): CompanyOutreachRow => ({
  week_start: '2026-09-21', company: 'Soylent', recruiter_key: 'jb-ana', recruiter_email: 'ana@example.test', recruiter_name: 'Ana', enrolled_by: 'recruiter',
  contacted: 0, replied: 0, interested: 0, scheduling: 0, question: 0, not_interested: 0, meetings_booked: 0, no_reply: 0, still_running: 0, bounced: 0, cancelled: 0,
  synced_at: AT, ...o,
});
const window = { kind: 'range' as const, dateRange: { startDate: new Date(2026, 8, 14), endDate: new Date(2026, 8, 27, 23, 59) } };
const summary = buildCompanyOutreach({
  rows: [row({ contacted: 60, replied: 12, not_interested: 6 }), row({ company: 'Soylent Systems', contacted: 1 }), row({ company: 'Hooli', contacted: 5 }), row({ company: 'Apple', contacted: 34 })],
  weeks: [{ week_start: '2026-09-21', synced_at: AT, truncated: false }],
  window, filters: null, users: [], now: new Date('2026-09-30T15:00:00Z'),
});

beforeEach(() => {
  mockOpen.mockReset();
  mockResult = { state: 'ready', summary, error: null, reload: jest.fn() };
});

it('ranks companies with their share, and a row opens that company\'s weekly rows', () => {
  render(<OutreachByCompany window={window} />);
  const rows = screen.getAllByRole('row').slice(1);
  expect(rows[0].textContent).toContain('Soylent');
  expect(rows[0].textContent).toContain('60%');
  fireEvent.click(rows[0]);
  expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ title: 'Soylent · put into outreach' }));
  expect(mockOpen.mock.calls[0][0].sections[0].outreach.total).toBe(60);
});

it('a search adds every name containing the words together and opens all of them', () => {
  render(<OutreachByCompany window={window} />);
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find companies' }), { target: { value: 'soylent, Hooli' } });
  const total = screen.getByTestId('company-search-total');
  expect(total.textContent).toContain('66 put into outreach');
  expect(total.textContent).toContain('Soylent, Hooli and Soylent Systems');
  expect(total.textContent).toContain('66% of 100');
  fireEvent.click(total);
  expect(mockOpen.mock.calls[0][0].sections.map((s: { label: string }) => s.label)).toEqual(['Soylent', 'Hooli', 'Soylent Systems']);
});

it('says a week not read yet is left out, and shows nothing at all before the tables exist', () => {
  // Sep 14 is before the company history (Sep 7 is its first week) only if unread and earlier; here Sep 7 starts it, so Sep 14 is still to come.
  const partial = buildCompanyOutreach({ rows: [row({ contacted: 3 })], weeks: [{ week_start: '2026-09-07', synced_at: AT, truncated: false }, { week_start: '2026-09-21', synced_at: AT, truncated: false }], window, filters: null, users: [], now: new Date('2026-09-30T15:00:00Z') });
  mockResult = { state: 'ready', summary: partial, error: null, reload: jest.fn() };
  const { unmount } = render(<OutreachByCompany window={window} />);
  expect(screen.getByTestId('company-notes').textContent).toContain('1 of 2 weeks has not been read by company yet');
  unmount();
  // A range reaching before the company history: those weeks are left out for good, not "yet".
  const early = buildCompanyOutreach({ rows: [row({ contacted: 3 })], weeks: [{ week_start: '2026-09-21', synced_at: AT, truncated: false }], window, filters: null, users: [], now: new Date('2026-09-30T15:00:00Z') });
  mockResult = { state: 'ready', summary: early, error: null, reload: jest.fn() };
  const second = render(<OutreachByCompany window={window} />);
  expect(screen.getByTestId('company-notes').textContent).toContain('Outreach by company starts the week of Sep 21 (UTC), so the 1 earlier week of this range is left out, not counted as 0.');
  second.unmount();
  mockResult = { state: 'not_installed', summary: null, error: null, reload: jest.fn() };
  const { container } = render(<OutreachByCompany window={window} />);
  expect(container.textContent).toBe('');
});

it('pins "No Juicebox profile" last in the sort and counts it apart from the companies', () => {
  const withNone = buildCompanyOutreach({
    rows: [row({ contacted: 60 }), row({ company: 'Apple', contacted: 34 }), row({ company: null as unknown as string, contacted: 300 })],
    weeks: [{ week_start: '2026-09-21', synced_at: AT, truncated: false }],
    window, filters: null, users: [], now: new Date('2026-09-30T15:00:00Z'),
  });
  mockResult = { state: 'ready', summary: withNone, error: null, reload: jest.fn() };
  render(<OutreachByCompany window={window} />);
  // The biggest line by far is the no-profile one, yet it is last, descending or not.
  let rows = screen.getAllByRole('row').slice(1);
  expect(rows[0].textContent).toContain('Soylent');
  expect(rows[rows.length - 1].textContent).toContain('No Juicebox profile');
  fireEvent.click(screen.getByRole('columnheader', { name: /Put into outreach/ }));
  rows = screen.getAllByRole('row').slice(1);
  expect(rows[rows.length - 1].textContent).toContain('No Juicebox profile');
  expect(screen.getByText(/^2 companies, plus 300 with no Juicebox profile; 394 put into outreach/)).toBeTruthy();
});
