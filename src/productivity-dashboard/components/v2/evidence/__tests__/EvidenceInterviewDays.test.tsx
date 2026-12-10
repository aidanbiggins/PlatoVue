// The shared drawer's `interview` shape: one interview held over two days is
// one row that names both days and each day's times (owner, 2026-10-01).

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { EvidenceRow, EvidenceSectionSpec } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const at = (day: number, hour: number, minute = 0) => new Date(2026, 7, day, hour, minute);

const base: Omit<EvidenceRow, 'candidateId' | 'atsCandidateId' | 'at' | 'interview'> = {
  name: null, reqId: 'req-1', reqNumber: 'JR900007', reqTitle: 'Support Technician',
  currentStage: 'Onsite', reason: null, recruiterName: 'Ruben Fairbanks', hiringManagerName: 'Hal Manager',
};

const spec: EvidenceSectionSpec = {
  key: 'full_loops', label: 'Full loops', shape: 'interview', dateHeader: 'Held on',
  rows: [
    {
      ...base, candidateId: 'gh-app-1', atsCandidateId: '1', at: at(13, 9, 30),
      interview: {
        stage: 'Onsite', kits: ['Final Panel Interview'], interviewers: ['Ada', 'Bo', 'Cy', 'Di', 'Ed'], endsAt: at(14, 11), status: 'Completed',
        days: [{ startedAt: at(13, 9, 30), endedAt: at(13, 11, 30) }, { startedAt: at(14, 10, 30), endedAt: at(14, 11) }],
      },
    },
    {
      ...base, candidateId: 'gh-app-2', atsCandidateId: '2', at: at(12, 9),
      interview: {
        stage: 'Onsite', kits: ['Technical'], interviewers: ['Ada'], endsAt: at(12, 10), status: 'Completed',
        days: [{ startedAt: at(12, 9), endedAt: at(12, 10) }],
      },
    },
    // A loop with one booked day and one day recorded by scorecard alone
    // (its card names the day at a placeholder noon): that day gets no clock.
    {
      ...base, candidateId: 'gh-app-3', atsCandidateId: '3', at: at(15, 9),
      interview: {
        stage: 'Onsite', kits: ['Panel'], interviewers: ['Ada', 'Bo'], endsAt: at(15, 10), status: 'Completed',
        days: [{ startedAt: at(15, 9), endedAt: at(15, 10) }, { startedAt: at(16, 12), endedAt: null, dateOnly: true }],
      },
    },
  ],
};

beforeEach(() => { (useIsMobile as jest.Mock).mockReturnValue(false); });

it('shows a loop split over two days as one row with both days, and a one-day loop as before', () => {
  render(<DataMaskingProvider><EvidenceDrawer open title="Full loops" sections={[spec]} onClose={() => {}} /></DataMaskingProvider>);

  const split = screen.getByText('Application 1').closest('tr')!;
  expect(within(split).getByText('Aug 13 – Aug 14, 2026')).not.toBeNull();
  expect(within(split).getByText(/Aug 13 · 9:30\sAM–11:30\sAM/)).not.toBeNull();
  expect(within(split).getByText(/Aug 14 · 10:30\sAM–11:00\sAM/)).not.toBeNull();

  const oneDay = screen.getByText('Application 2').closest('tr')!;
  expect(within(oneDay).getByText('Aug 12, 2026')).not.toBeNull();
  expect(within(oneDay).getByText(/9:00\sAM–10:00\sAM/)).not.toBeNull();
});

it('prints "time not recorded" for a day recorded by scorecard alone, and the clock for the booked day beside it', () => {
  render(<DataMaskingProvider><EvidenceDrawer open title="Full loops" sections={[spec]} onClose={() => {}} /></DataMaskingProvider>);
  const mixed = screen.getByText('Application 3').closest('tr')!;
  expect(within(mixed).getByText('Aug 15 – Aug 16, 2026')).not.toBeNull();
  expect(within(mixed).getByText(/Aug 15 · 9:00\sAM–10:00\sAM/)).not.toBeNull();
  expect(within(mixed).getByText('Aug 16 · time not recorded')).not.toBeNull();
  expect(mixed.textContent).not.toMatch(/12:00/);
});
