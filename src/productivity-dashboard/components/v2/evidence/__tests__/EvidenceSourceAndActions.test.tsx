// The shared drawer's `source` shape and its footer actions.
//
// Open Req screens drill into where people came from, and then want to leave
// for the req itself. Both live here so no screen mounts a popup of its own.

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { EvidenceSectionSpec } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const spec: EvidenceSectionSpec = {
  key: 'pipeline', label: 'In pipeline', shape: 'source', dateHeader: 'Applied on',
  rows: [
    {
      candidateId: 'gh-app-1', atsCandidateId: '1', name: null,
      reqId: 'req-1', reqNumber: 'JR100', reqTitle: 'Staff Engineer',
      currentStage: 'HM_SCREEN', reason: null, at: new Date(2026, 8, 2),
      source: 'Referral', recruiterName: 'Rita Recruiter', hiringManagerName: 'Hal Manager',
    },
    {
      candidateId: 'gh-app-2', atsCandidateId: '2', name: null,
      reqId: 'req-1', reqNumber: 'JR100', reqTitle: 'Staff Engineer',
      currentStage: 'APPLIED', reason: null, at: new Date(2026, 8, 4),
      source: null, recruiterName: 'Rita Recruiter', hiringManagerName: 'Hal Manager',
    },
  ],
};

const panel = (props: Partial<React.ComponentProps<typeof EvidenceDrawer>> = {}) => (
  <DataMaskingProvider>
    <EvidenceDrawer open title="In pipeline" sections={[spec]} onClose={() => {}} {...props} />
  </DataMaskingProvider>
);

beforeEach(() => { (useIsMobile as jest.Mock).mockReturnValue(false); });

it('shows candidate, date, requisition, stage and source, and sorts on source', () => {
  render(panel());

  const headers = screen.getAllByRole('columnheader').map(h => h.textContent);
  expect(headers).toHaveLength(5);
  expect(headers.join(' ')).toContain('Source');
  expect(headers.join(' ')).toContain('Applied on');

  const referralRow = screen.getByText('Application 1').closest('tr')!;
  expect(within(referralRow).getByText('Referral')).not.toBeNull();
  expect(within(referralRow).getByText('HM Screen')).not.toBeNull();

  // A record with no channel says so; it is never given one.
  const unknownRow = screen.getByText('Application 2').closest('tr')!;
  expect(within(unknownRow).getByText('—')).not.toBeNull();

  fireEvent.click(screen.getByRole('columnheader', { name: /^Source,/ }));
  const first = screen.getAllByRole('row')[1];
  expect(within(first).queryByText('Referral')).not.toBeNull();
});

it('renders up to two footer actions and closes before running one', () => {
  const order: string[] = [];
  const onClose = jest.fn(() => { order.push('close'); });
  const openReq = jest.fn(() => { order.push('open'); });
  render(panel({
    onClose,
    actions: [
      { label: 'Open the req', onSelect: openReq },
      { label: 'See the pipeline', onSelect: () => {} },
      { label: 'Third action', onSelect: () => {} },
    ],
  }));

  expect(screen.queryByRole('button', { name: 'Third action' })).toBeNull();
  const primary = screen.getByRole('button', { name: 'Open the req' });
  const secondary = screen.getByRole('button', { name: 'See the pipeline' });
  expect(primary.className).not.toBe(secondary.className);

  fireEvent.click(primary);
  expect(order).toEqual(['close', 'open']);
});

it('has no footer when the screen offers no actions', () => {
  const { container } = render(panel());
  expect(container.ownerDocument.querySelector('.glass-drawer-footer')).toBeNull();
});

it('renders a summary above the sections and marks each section for it to jump to', () => {
  render(panel({ summary: <p>Chart goes here</p> }));
  const drawer = screen.getByRole('dialog', { name: 'In pipeline' });
  const summary = drawer.querySelector('[data-evidence-summary]') as HTMLElement;
  expect(summary).not.toBeNull();
  expect(summary.textContent).toContain('Chart goes here');
  const section = drawer.querySelector('[data-evidence-section="pipeline"]');
  expect(section).not.toBeNull();
  expect(summary.compareDocumentPosition(section as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('the hire shape reads by recruiter, hiring manager and source, with the date the count used', () => {
  render(panel({ sections: [{ ...spec, key: 'hired', label: 'Hired (offer accepted)', shape: 'hire', dateHeader: 'Accepted on' }] }));
  const headers = screen.getAllByRole('columnheader').map(h => h.textContent);
  expect(headers).toHaveLength(6);
  expect(headers.join(' ')).toContain('Accepted on');
  expect(headers.join(' ')).toContain('Recruiter');
  expect(headers.join(' ')).toContain('Hiring manager');
  expect(headers.join(' ')).toContain('Source');
  const row = screen.getByText('Application 1').closest('tr')!;
  expect(within(row).getByText('Referral')).not.toBeNull();
  expect(within(row).getByText('Rita Recruiter')).not.toBeNull();
});
