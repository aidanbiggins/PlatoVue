import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../evidence/EvidenceDrawer';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../hooks/useIsMobile';
import type { EvidenceSectionSpec } from '../../../types/evidence';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const spec: EvidenceSectionSpec = {
  key: 'above', label: 'Above band', shape: 'offer', dateHeader: 'Offer extended on',
  rows: (['accepted', 'declined', 'pending'] as const).map((outcome, index) => ({
    candidateId: `gh-app-10000000800${index}`, atsCandidateId: `10000000${index}`, name: null,
    reqId: 'role', reqNumber: 'JR900002', reqTitle: 'Staff Hardware Technical Program Manager',
    currentStage: 'OFFER', at: new Date(2026, 8, 2 + index),
    reason: outcome === 'declined' ? 'Compensation' : null,
    recruiterName: 'Recruiter One', hiringManagerName: 'Manager One', offerOutcome: outcome,
  })),
};

const panel = (section = spec) => <DataMaskingProvider><EvidenceDrawer open title="Above band" sections={[section]} onClose={() => {}} /></DataMaskingProvider>;

beforeEach(() => { (useIsMobile as jest.Mock).mockReturnValue(false); });

it('shows each application outcome in four readable columns and retains decline reasons and owners', () => {
  render(panel());
  expect(screen.getAllByRole('columnheader')).toHaveLength(4);
  for (const [index, outcome] of ['Accepted', 'Declined', 'Pending'].entries()) {
    const row = screen.getByText(`Application 10000000800${index}`).closest('tr')!;
    expect(within(row).getByText(outcome)).not.toBeNull();
    expect(within(row).getByText('Recruiter: Recruiter One')).not.toBeNull();
    expect(within(row).getByText('Hiring manager: Manager One')).not.toBeNull();
    expect(within(row).getByRole('link', { name: `Open Application 10000000800${index} in Greenhouse` }).getAttribute('href')).toContain(`application_id=10000000800${index}`);
  }
  expect(screen.getByText('Reason: Compensation')).not.toBeNull();
  fireEvent.click(screen.getByRole('columnheader', { name: /^Offer outcome,/ }));
  expect(within(screen.getAllByRole('row')[1]).getByText('Pending')).not.toBeNull();
  fireEvent.click(screen.getByRole('columnheader', { name: /^Offer outcome,/ }));
  expect(within(screen.getAllByRole('row')[1]).getByText('Accepted')).not.toBeNull();
});

it('keeps offer outcomes visible on mobile without opening more details', () => {
  (useIsMobile as jest.Mock).mockReturnValue(true);
  render(panel());
  expect(screen.queryByRole('table')).toBeNull();
  for (const outcome of ['Accepted', 'Declined', 'Pending']) {
    expect(screen.getByText(outcome).closest('[hidden]')).toBeNull();
  }
  expect(screen.getByText('Reason: Compensation')).not.toBeNull();
});

it('never invents a pending outcome when the row has no outcome and labels missing decline reasons', () => {
  render(panel({ ...spec, rows: [
    { ...spec.rows[0], offerOutcome: undefined },
    { ...spec.rows[1], reason: null },
  ] }));
  expect(screen.queryByText('Pending')).toBeNull();
  expect(screen.getByText('Reason: Not recorded')).not.toBeNull();
});
