/**
 * The shared drawer's requisitions open in Greenhouse.
 *
 * A candidate row already links to its application; the requisition beside it
 * links to its job dashboard on the org's own host, in the candidate shapes
 * and in the `reqSummary` counts. A requisition that did not come from
 * Greenhouse prints its number alone.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import { configureAtsLinks } from '../../../../services/atsLinks';
import type { EvidenceRow, EvidenceSectionSpec } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const row = (overrides: Partial<EvidenceRow>): EvidenceRow => ({
  candidateId: 'gh-app-1', atsCandidateId: '1', name: null,
  reqId: 'gh-job-4000001', reqNumber: 'JR900005', reqTitle: 'Help Desk Analyst I',
  currentStage: 'SCREEN', reason: null, at: new Date(2026, 8, 2),
  recruiterName: 'Rita Recruiter', hiringManagerName: 'Hal Manager',
  ...overrides,
});

const greenhouseRow = row({});
const csvRow = row({ candidateId: 'gh-app-2', atsCandidateId: '2', reqId: 'REQ-1', reqNumber: null, reqTitle: 'Imported from a CSV' });

const panel = (sections: EvidenceSectionSpec[]) => (
  <DataMaskingProvider>
    <EvidenceDrawer open title="Hires" sections={sections} onClose={() => {}} />
  </DataMaskingProvider>
);

beforeEach(() => {
  (useIsMobile as jest.Mock).mockReturnValue(false);
  configureAtsLinks({ greenhouseAppHost: 'app2.greenhouse.io' });
});
afterEach(() => configureAtsLinks({ greenhouseAppHost: null }));

it('links the Requisition column to the Greenhouse job, and only when the req came from Greenhouse', () => {
  render(panel([{ key: 'hires', label: 'Hires', dateHeader: 'Hired on', shape: 'people', rows: [greenhouseRow, csvRow] }]));

  const linked = screen.getByText('Application 1').closest('tr')!;
  const link = within(linked).getByRole('link', { name: 'Open JR900005 in Greenhouse' }) as HTMLAnchorElement;
  expect(link.getAttribute('href')).toBe('https://app2.greenhouse.io/sdash/4000001');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  // The number on the link, the title on a line under it.
  expect(link.textContent).toContain('JR900005');
  expect(within(linked).getByText('Help Desk Analyst I')).not.toBeNull();

  const plain = screen.getByText('Application 2').closest('tr')!;
  expect(within(plain).queryByRole('link', { name: 'Open REQ-1 in Greenhouse' })).toBeNull();
  // Only the candidate's own application link survives on that row.
  expect(within(plain).getAllByRole('link')).toHaveLength(1);
  expect(within(plain).getByText('REQ-1')).not.toBeNull();
  expect(within(plain).getByText('Imported from a CSV')).not.toBeNull();
});

it('links the requisition in the reqSummary counts', () => {
  render(panel([{
    key: 'stage', label: 'In screen', dateHeader: 'Entered on', shape: 'reqSummary',
    rows: [greenhouseRow, csvRow],
    requisitions: [
      { reqId: 'gh-job-4000001', reqNumber: 'JR900005', reqTitle: 'Help Desk Analyst I' },
      { reqId: 'REQ-1', reqNumber: null, reqTitle: 'Imported from a CSV' },
    ],
  }]));

  expect((screen.getByRole('link', { name: 'Open JR900005 in Greenhouse' }) as HTMLAnchorElement).getAttribute('href'))
    .toBe('https://app2.greenhouse.io/sdash/4000001');
  expect(screen.getAllByRole('link', { name: /^Open .* in Greenhouse$/ })).toHaveLength(1);
});

it('links the requisition in the offer shape', () => {
  render(panel([{
    key: 'offers', label: 'Offers', dateHeader: 'Offer sent', shape: 'offer',
    rows: [{ ...greenhouseRow, offerOutcome: 'accepted' }],
  }]));

  expect((screen.getByRole('link', { name: 'Open JR900005 in Greenhouse' }) as HTMLAnchorElement).getAttribute('href'))
    .toBe('https://app2.greenhouse.io/sdash/4000001');
});

describe('role page and blank numbers', () => {
  function Where() {
    const location = useLocation();
    return <p data-testid="where">{location.pathname}|{JSON.stringify(location.state)}</p>;
  }

  it('offers the role page beside each requisition link; it closes the drawer first, then opens the page', () => {
    const onClose = jest.fn();
    render(
      <MemoryRouter initialEntries={['/']}>
        <DataMaskingProvider>
          <EvidenceDrawer open title="Hires" sections={[{ key: 'hires', label: 'Hires', dateHeader: 'Hired on', shape: 'people', rows: [greenhouseRow] }]} onClose={onClose} />
        </DataMaskingProvider>
        <Routes><Route path="*" element={<Where />} /></Routes>
      </MemoryRouter>
    );
    const rowEl = screen.getByText('Application 1').closest('tr')!;
    fireEvent.click(within(rowEl).getByRole('button', { name: 'Open the role page' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('where').textContent).toBe('/open-req-status/gh-job-4000001|{"from":"/","fromLabel":"Command Center"}');
  });

  it('leaves the role page out when there is no router', () => {
    render(panel([{ key: 'hires', label: 'Hires', dateHeader: 'Hired on', shape: 'people', rows: [greenhouseRow] }]));
    expect(screen.queryByRole('button', { name: 'Open the role page' })).toBeNull();
  });

  it("says 'No req number', muted, for a synced req with no number, the id in the tooltip; a CSV key still prints", () => {
    const blank = row({ candidateId: 'gh-app-3', atsCandidateId: '3', reqId: 'gh-job-9000114004', reqNumber: '', reqTitle: 'Untitled role' });
    render(panel([{ key: 'hires', label: 'Hires', dateHeader: 'Hired on', shape: 'people', rows: [blank, csvRow] }]));
    const rowEl = screen.getByText('Application 3').closest('tr')!;
    expect(within(rowEl).queryByText('gh-job-9000114004')).toBeNull();
    const label = within(rowEl).getByText('No req number');
    expect(label.closest('a')!.className).toContain('text-muted-foreground');
    expect(label.closest('[title="gh-job-9000114004"]')).not.toBeNull();
    // The Greenhouse link stays.
    expect((within(rowEl).getByRole('link', { name: 'Open gh-job-9000114004 in Greenhouse' }) as HTMLAnchorElement).getAttribute('href'))
      .toBe('https://app2.greenhouse.io/sdash/9000114004');
    expect(within(screen.getByText('Application 2').closest('tr')!).getByText('REQ-1')).not.toBeNull();
  });
});
