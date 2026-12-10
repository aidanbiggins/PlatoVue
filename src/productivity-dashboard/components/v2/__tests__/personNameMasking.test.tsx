/**
 * Person names print through the masking provider.
 *
 * The "Mask data" toggle is what a TA leader flips before screen-sharing or
 * demoing. A surface that prints a recruiter or hiring manager straight from
 * the data store leaks a real employee name into that share. These components
 * used to do exactly that; the assertions here keep them honest.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';

import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { TeamCapacityPanelV2 } from '../TeamCapacityPanelV2';
import { HMOverviewV2 } from '../HMOverviewV2';
import type { HMRollup } from '../../../types/hmTypes';

jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

function renderMasked(ui: React.ReactElement, masked: boolean) {
  localStorage.setItem('dataMaskingEnabled', String(masked));
  return render(<DataMaskingProvider>{ui}</DataMaskingProvider>);
}

afterEach(() => {
  localStorage.clear();
});

const RECRUITERS = [
  {
    recruiterId: 'r1',
    recruiterName: 'Priya Raman',
    team: 'Core',
    openReqs: 4,
    utilization: 0.8,
  },
];

const TEAMS = [
  { team: 'Core', totalCapacity: 10, usedCapacity: 8, utilization: 0.8, headcount: 1, openReqs: 4 },
];

describe('TeamCapacityPanelV2', () => {
  it('prints the recruiter name when masking is off', () => {
    renderMasked(<TeamCapacityPanelV2 teams={TEAMS} recruiters={RECRUITERS} />, false);
    expect(screen.getByText('Priya Raman')).toBeTruthy();
  });

  it('never prints the recruiter name when masking is on', () => {
    const { container } = renderMasked(
      <TeamCapacityPanelV2 teams={TEAMS} recruiters={RECRUITERS} />,
      true,
    );
    expect(screen.queryByText('Priya Raman')).toBeNull();
    // The name is gone from the title attribute too, not just the visible text.
    expect(container.innerHTML).not.toContain('Priya Raman');
    expect(screen.getByText(/^Person_/)).toBeTruthy();
  });
});

function rollup(): HMRollup {
  return {
    hmUserId: 'hm1',
    hmName: 'Dana Ruiz',
    team: null,
    totalOpenReqs: 2,
    totalActiveCandidates: 9,
    pendingActionsCount: 1,
    feedbackDueCount: 1,
    reqsWithRiskFlags: 0,
    latencyMetrics: {
      reviewLatency: { median: null, p90: null, count: 0 },
      decisionLatency: { median: null, p90: null, count: 0 },
      feedbackLatency: { median: null, p90: null, count: 0 },
    },
  } as unknown as HMRollup;
}

describe('HMOverviewV2', () => {
  it('never prints the hiring manager name when masking is on', () => {
    const { container } = renderMasked(
      <HMOverviewV2
        hmRollups={[rollup()]}
        onToggleHM={jest.fn()}
        selectedHmUserIds={new Set<string>()}
        onClearSelection={jest.fn()}
      />,
      true,
    );
    expect(container.innerHTML).not.toContain('Dana Ruiz');
    expect(screen.getByText(/^Person_/)).toBeTruthy();
  });
});
