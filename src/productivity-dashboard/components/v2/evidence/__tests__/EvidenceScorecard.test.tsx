// The shared drawer's `scorecard` shape: one row per filed scorecard with
// when it was filed, the interview it answers, who filed it (masked) and the
// recommendation Greenhouse recorded, or that none was.

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import { scorecardEvidenceRow } from '../../../../services/evidenceRows';
import type { EvidenceSectionSpec } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const base = {
  reqId: 'gh-job-1', reqNumber: 'JR900007', reqTitle: 'Support Technician', recruiterName: 'Ruben Fairbanks', hiringManagerName: 'Hal Manager',
  stageLabel: 'Onsite', kit: 'Technical Interview', startedAt: new Date(2026, 9, 1, 13, 0), endedAt: new Date(2026, 9, 1, 13, 45), statusLabel: 'Completed',
};

beforeEach(() => {
  (useIsMobile as jest.Mock).mockReturnValue(false);
  localStorage.setItem('dataMaskingEnabled', 'false');
});

it('shows each scorecard with its interview, interviewer, filing date and recommendation, and sorts by recommendation', () => {
  const spec: EvidenceSectionSpec = {
    key: 'scorecards', label: 'Scorecards in', shape: 'scorecard', dateHeader: 'Filed on',
    rows: [
      scorecardEvidenceRow({ ...base, candidateId: 'gh-app-1', atsCandidateId: '1', interviewerName: 'Ada Lovelace', submittedAt: new Date(2026, 9, 2, 9, 30), recommendation: 'definitely_not' }),
      scorecardEvidenceRow({ ...base, candidateId: 'gh-app-1', atsCandidateId: '1', interviewerName: 'Grace Hopper', submittedAt: new Date(2026, 9, 1, 18, 0), recommendation: 'strong_yes' }),
      scorecardEvidenceRow({ ...base, candidateId: 'gh-app-1', atsCandidateId: '1', kit: 'Recruiter Screen', stageLabel: 'Recruiter screen', interviewerName: null, submittedAt: new Date(2026, 8, 10, 12, 0), recommendation: null }),
    ],
  };
  render(<DataMaskingProvider><EvidenceDrawer open title="Scorecards in" sections={[spec]} onClose={() => {}} /></DataMaskingProvider>);
  expect(screen.getByRole('columnheader', { name: /Filed on/ })).not.toBeNull();
  expect(screen.getByRole('columnheader', { name: /Interviewer/ })).not.toBeNull();
  expect(screen.getByRole('columnheader', { name: /Recommendation/ })).not.toBeNull();
  // Latest filed first by default.
  let rows = screen.getAllByRole('row').slice(1);
  expect(rows).toHaveLength(3);
  expect(within(rows[0]).getByText('Ada Lovelace')).not.toBeNull();
  expect(within(rows[0]).getByText('Definitely not').className).toContain('text-destructive');
  expect(within(rows[0]).getByText('Technical Interview')).not.toBeNull();
  expect(within(rows[0]).getByText('Onsite · Completed')).not.toBeNull();
  expect(within(rows[0]).getByText(/Oct 1, 2026 · 1:00\sPM–1:45\sPM/)).not.toBeNull();
  expect(within(rows[1]).getByText('Strong yes').className).toContain('text-success');
  // Filed with no recommendation: said in words, never a vote; no interviewer named: said so.
  expect(within(rows[2]).getByText('None recorded')).not.toBeNull();
  expect(within(rows[2]).getByText('Unknown interviewer')).not.toBeNull();
  // Sorted by recommendation (a fresh column sorts descending first): definitely not leads one way,
  // strong yes the other, and a scorecard with none recorded sits last either way.
  fireEvent.click(screen.getByRole('columnheader', { name: /Recommendation/ }));
  rows = screen.getAllByRole('row').slice(1);
  expect(rows[0].textContent).toContain('Definitely not');
  expect(rows[1].textContent).toContain('Strong yes');
  expect(rows[2].textContent).toContain('None recorded');
  fireEvent.click(screen.getByRole('columnheader', { name: /Recommendation/ }));
  rows = screen.getAllByRole('row').slice(1);
  expect(rows[0].textContent).toContain('Strong yes');
  expect(rows[1].textContent).toContain('Definitely not');
  expect(rows[2].textContent).toContain('None recorded');
});
