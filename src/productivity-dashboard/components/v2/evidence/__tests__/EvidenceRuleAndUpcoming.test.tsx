// The shared drawer's `rule` shape (why each row is in the count, in words)
// and `upcomingInterview` shape (one role's booked interviews with the
// interviews held before them, each interviewer's recommendation or that the
// scorecard was not filed). Interviewer names go through the masking provider.

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { EvidenceRow, EvidenceSectionSpec } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const base: Omit<EvidenceRow, 'candidateId' | 'atsCandidateId' | 'at'> = {
  reqId: 'req-1', reqNumber: 'JR900007', reqTitle: 'Support Technician', currentStage: 'HM screen', reason: null,
  source: 'Referral', recruiterName: 'Ruben Fairbanks', hiringManagerName: 'Hal Manager',
};

beforeEach(() => { (useIsMobile as jest.Mock).mockReturnValue(false); });

it('shows the rule rows with their source, measure and why, longest first', () => {
  const spec: EvidenceSectionSpec = {
    key: 'stale', label: 'Stale', shape: 'rule', dateHeader: 'Entered stage', measureHeader: 'Days in stage',
    rows: [
      { ...base, candidateId: 'gh-app-1', atsCandidateId: '1', at: new Date(2026, 8, 1), reason: 'In HM screen 12 days; usual 6 days', measure: { value: 12, text: '12 days' } },
      { ...base, candidateId: 'gh-app-2', atsCandidateId: '2', at: new Date(2026, 7, 1), reason: 'In HM screen 34 days; usual 6 days', measure: { value: 34, text: '34 days' } },
    ],
  };
  render(<DataMaskingProvider><EvidenceDrawer open title="HM screen · 2 stale" sections={[spec]} onClose={() => {}} /></DataMaskingProvider>);
  expect(screen.getByRole('columnheader', { name: /Why/ })).not.toBeNull();
  const rows = screen.getAllByRole('row').slice(1);
  expect(within(rows[0]).getByText('In HM screen 34 days; usual 6 days')).not.toBeNull();
  expect(within(rows[0]).getByText('34 days')).not.toBeNull();
  expect(within(rows[0]).getByText('Referral')).not.toBeNull();
});

it('shows each booked interview with the panel and the earlier interviews\' recommendations', () => {
  const spec: EvidenceSectionSpec = {
    key: 'upcoming', label: 'Upcoming interviews', shape: 'upcomingInterview', dateHeader: 'Interview',
    rows: [{
      ...base, candidateId: 'gh-app-1', atsCandidateId: '1', at: new Date(2026, 8, 15, 9, 0),
      interview: { stage: 'HM screen', kits: ['Hiring manager chat'], interviewers: ['Ana Lee'], endsAt: new Date(2026, 8, 15, 9, 45), status: 'Booked' },
      earlierInterviews: [
        { name: 'Recruiter screen', stage: 'Recruiter screen', startedAt: new Date(2026, 8, 3, 10), scorecards: [{ interviewer: 'J. Taylor', filed: true, recommendation: 'yes' }] },
        { name: 'Tech screen', stage: 'Recruiter screen', startedAt: new Date(2026, 8, 5, 10), scorecards: [{ interviewer: 'Sam Roe', filed: false, recommendation: null }, { interviewer: 'Di Fox', filed: true, recommendation: 'definitely_not' }] },
      ],
    }],
  };
  render(<DataMaskingProvider><EvidenceDrawer open title="HM screen · 1 upcoming interview" sections={[spec]} onClose={() => {}} /></DataMaskingProvider>);
  const row = screen.getByText('Application 1').closest('tr')!;
  expect(within(row).getByText('Referral · now in HM screen')).not.toBeNull();
  expect(within(row).getByText('Hiring manager chat')).not.toBeNull();
  expect(within(row).getByText('Ana Lee')).not.toBeNull();
  expect(within(row).getByText(/9:00\sAM–9:45\sAM/)).not.toBeNull();
  expect(within(row).getByText('Recruiter screen Sep 3 · Yes (J. Taylor)')).not.toBeNull();
  expect(within(row).getByText('Tech screen Sep 5 · scorecard not filed (Sam Roe), Definitely not (Di Fox)')).not.toBeNull();
});
