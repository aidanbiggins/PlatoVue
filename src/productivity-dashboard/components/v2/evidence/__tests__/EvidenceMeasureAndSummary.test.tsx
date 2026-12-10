// The shared drawer's measure column and its summary-only form.
//
// A number that is a median, sum or weight over its rows (time to fill, days
// open, a hiring manager's waits) shows each row's own figure, so a phone
// reader sees why the number is what it is. A count of hiring managers lists
// them in the summary and has no candidate section, and must not say
// "nothing to show" under that list.

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { EvidenceRow, EvidenceSectionSpec } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const row = (id: string, days: number | null): EvidenceRow => ({
  candidateId: `gh-app-${id}`, atsCandidateId: id,
  reqId: 'req-1', reqNumber: 'JR100', reqTitle: 'Staff Engineer',
  currentStage: 'HIRED', reason: null, at: new Date(2026, 7, Number(id)),
  recruiterName: 'Rita Recruiter', hiringManagerName: 'Hal Manager',
  measure: days === null ? { value: null, text: '—' } : { value: days, text: `${days} days` },
});

const measured: EvidenceSectionSpec = {
  key: 'measured', label: 'Measured hires', shape: 'people', dateHeader: 'Hired on', measureHeader: 'Days to fill',
  rows: [row('1', 40), row('2', 120), row('3', null), row('4', 9)],
};

const panel = (props: Partial<React.ComponentProps<typeof EvidenceDrawer>> = {}) => (
  <DataMaskingProvider>
    <EvidenceDrawer open title="Median time to fill" sections={[measured]} onClose={() => {}} {...props} />
  </DataMaskingProvider>
);

beforeEach(() => { (useIsMobile as jest.Mock).mockReturnValue(false); });

it('adds the measure as its own sortable column', () => {
  render(panel());
  const header = screen.getByRole('columnheader', { name: /^Days to fill/ });
  expect(header).toBeTruthy();
  expect(within(screen.getByText('Application 2').closest('tr')!).getByText('120 days')).toBeTruthy();

  // Largest first, then smallest first; the row with no figure sorts last both ways.
  fireEvent.click(header);
  const order = () => screen.getAllByRole('row').slice(1).map(r => within(r).queryByText(/days$|^—$/)?.textContent ?? '');
  expect(order()).toEqual(['120 days', '40 days', '9 days', '—']);
  fireEvent.click(screen.getByRole('columnheader', { name: /^Days to fill/ }));
  expect(order()).toEqual(['9 days', '40 days', '120 days', '—']);
});

it('leads the phone card with the measure', () => {
  (useIsMobile as jest.Mock).mockReturnValue(true);
  render(panel());
  // The figure is on the card face, not behind "More details".
  const card = screen.getAllByText('120 days')[0];
  expect(card.closest('details')).toBeNull();
});

it('shows a requisition measure beside the candidate count', () => {
  const reqSection: EvidenceSectionSpec = {
    key: 'open', label: 'Open reqs', shape: 'reqSummary', dateHeader: 'Date', countHeader: 'Candidate records', measureHeader: 'Days open',
    rows: [],
    requisitions: [
      { reqId: 'req-1', reqNumber: 'JR100', reqTitle: 'Staff Engineer', measure: { value: 30, text: '30 days' } },
      { reqId: 'req-2', reqNumber: 'JR200', reqTitle: 'Designer', measure: { value: 210, text: '210 days' } },
    ],
  };
  render(panel({ sections: [reqSection], title: 'Median days open' }));
  expect(screen.getByRole('columnheader', { name: /^Days open/ })).toBeTruthy();
  // Opens on the measure, largest first: the req that has waited longest.
  const first = screen.getAllByRole('row')[1];
  expect(within(first).getByText('210 days')).toBeTruthy();
});

it('shows a summary with no sections without claiming there is nothing behind the number', () => {
  render(panel({ sections: [], summary: <p>Eight hiring managers listed here</p>, title: 'Total hiring managers' }));
  expect(screen.getByText('Eight hiring managers listed here')).toBeTruthy();
  expect(screen.queryByText('Nothing to show')).toBeNull();
  expect(screen.queryByText(/Only records the ATS holds are listed/)).toBeNull();
});

it('still says nothing is behind a number with no rows and no summary', () => {
  render(panel({ sections: [] }));
  expect(screen.getByText('Nothing to show')).toBeTruthy();
});
