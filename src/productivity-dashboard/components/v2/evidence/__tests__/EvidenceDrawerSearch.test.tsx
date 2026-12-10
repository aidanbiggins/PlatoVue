// A long candidate section in the shared drawer can be searched in memory.
//
// The search narrows the rows and the pages under them; the section's count
// stays the number the screen showed. Short sections, requisition summaries
// and outreach sections get no search box.

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { EvidenceRow, EvidenceSectionSpec } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

function rows(count: number): EvidenceRow[] {
  return Array.from({ length: count }, (_, i) => ({
    candidateId: `gh-app-${i + 1}`,
    atsCandidateId: `${i + 1}`,
    name: null,
    reqId: i < 3 ? 'req-design' : 'req-eng',
    reqNumber: i < 3 ? 'JR777' : 'JR100',
    reqTitle: i < 3 ? 'Product Designer' : 'Staff Engineer',
    currentStage: 'APPLIED',
    reason: null,
    at: new Date(2026, 8, 1 + (i % 28)),
    source: i % 2 ? 'Referral' : 'LinkedIn',
    recruiterName: 'Rita Recruiter',
    hiringManagerName: 'Hal Manager',
  }));
}

const section = (count: number, shape: EvidenceSectionSpec['shape'] = 'source'): EvidenceSectionSpec => ({
  key: 'applied', label: 'Applied', shape, dateHeader: 'Applied on', rows: rows(count),
});

const panel = (spec: EvidenceSectionSpec) => (
  <DataMaskingProvider>
    <EvidenceDrawer open title="Applied" sections={[spec]} onClose={() => {}} />
  </DataMaskingProvider>
);

beforeEach(() => { (useIsMobile as jest.Mock).mockReturnValue(false); });

it('offers no search on a section of 100 rows or fewer', () => {
  render(panel(section(100)));
  expect(screen.queryByRole('textbox', { name: 'Search these rows' })).toBeNull();
});

it('filters a long section by req number or title, keeps the section count, and resets to the first page', () => {
  render(panel(section(130)));
  const search = screen.getByRole('textbox', { name: 'Search these rows' });
  expect(search.getAttribute('placeholder')).toBe('Candidate, req number or title, or source');
  // The page shows 25 of 130 before a search.
  expect(screen.getAllByRole('row')).toHaveLength(26);

  // Move to page 2 first so the reset is observable.
  fireEvent.click(screen.getByRole('button', { name: /next page/i }));

  fireEvent.change(search, { target: { value: 'designer' } });
  const bodyRows = screen.getAllByRole('row').slice(1);
  expect(bodyRows).toHaveLength(3);
  for (const row of bodyRows) expect(within(row).getByText('JR777')).not.toBeNull();
  expect(screen.getByText('Showing 3 of 130')).not.toBeNull();
  // The heading still carries the number the screen showed.
  expect(screen.getByText(/Applied \(130\)/)).not.toBeNull();

  fireEvent.change(search, { target: { value: 'jr777' } });
  expect(screen.getAllByRole('row').slice(1)).toHaveLength(3);
});

it('matches the candidate label and the source', () => {
  render(panel(section(130)));
  const search = screen.getByRole('textbox', { name: 'Search these rows' });

  fireEvent.change(search, { target: { value: 'Application 129' } });
  const match = screen.getAllByRole('row').slice(1);
  expect(match).toHaveLength(1);
  expect(within(match[0]).getByText('Application 129')).not.toBeNull();

  fireEvent.change(search, { target: { value: 'referral' } });
  expect(screen.getByText('Showing 65 of 130')).not.toBeNull();

  fireEvent.change(search, { target: { value: 'no such thing' } });
  expect(screen.getByText('Nothing matches')).not.toBeNull();
  expect(screen.getByText('Showing 0 of 130')).not.toBeNull();
});

it('offers no search on a requisition summary', () => {
  const spec: EvidenceSectionSpec = { ...section(130), shape: 'reqSummary' };
  render(panel(spec));
  expect(screen.queryByRole('textbox', { name: 'Search these rows' })).toBeNull();
});
