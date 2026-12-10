/**
 * Velocity on a phone: the decay charts that answer the page sit right under
 * the insights. The P1 group starts folded (a P0 group still opens), with the
 * source line kept. The two "lives on" signposts stay directly under the
 * block each stands in for, and the chart help says to tap.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { VelocityCopilotPanelV2 } from '../VelocityCopilotPanelV2';
import { VelocityInsightsTabV2 } from '../VelocityInsightsTabV2';
import type { VelocityMetrics } from '../../../../types/velocityTypes';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../../services/velocityCopilotService', () => ({
  buildVelocityFactPack: jest.fn(),
  generateAIInsights: jest.fn(),
  generateDeterministicSummary: jest.fn(),
  generateDraftMessage: jest.fn(),
  generateDeterministicDraftMessage: jest.fn(),
}));
jest.mock('../../../../services/insightChartService', () => ({ getChartDataForInsight: jest.fn() }));
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], users: [] } } }),
}));
jest.mock('../../../../services', () => ({
  calculatePipelineHealth: jest.fn(() => null),
  generateHistoricalBenchmarks: jest.fn(() => null),
}));

const insight = (id: string, severity: 'P0' | 'P1' | 'P2', title: string) => ({
  id, severity, title, claim: `${title}.`, why_now: 'Now.', recommended_actions: ['Act'], citations: [], deep_link_params: {},
});

beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
  const svc = require('../../../../services/velocityCopilotService');
  svc.buildVelocityFactPack.mockReturnValue({ sample_sizes: { total_reqs: 5, total_offers: 2 } });
  svc.generateDeterministicSummary.mockReturnValue({
    insights: [insight('a', 'P0', 'A blocking risk'), insight('b', 'P1', 'A slowing risk'), insight('c', 'P2', 'An optimization')],
  });
  // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
  require('../../../../services/insightChartService').getChartDataForInsight.mockReturnValue({ type: 'none' });
});

describe('Velocity insights on a phone', () => {
  it('opens P0 only; P1 and P2 are one-line group headers with their counts, and the source line stays', async () => {
    render(
      <VelocityCopilotPanelV2
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        metrics={{} as any}
        requisitions={[]}
        candidates={[]}
        events={[]}
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        filters={{} as any}
        aiConfig={null}
      />,
    );
    expect(await screen.findByText('A blocking risk')).toBeTruthy();
    expect(screen.queryByText('A slowing risk')).toBeNull();
    expect(screen.queryByText('An optimization')).toBeNull();
    expect(screen.getByTestId('velocity-copilot-source').textContent).toMatch(/Calculated from your data/);
    const p1 = screen.getAllByRole('button', { expanded: false })[0];
    expect(p1.textContent).toContain('P1');
    fireEvent.click(p1);
    expect(screen.getByText('A slowing risk')).toBeTruthy();
  });
});

const EMPTY_METRICS: VelocityMetrics = {
  candidateDecay: {
    dataPoints: [], medianDaysToDecision: null, overallAcceptanceRate: null, totalOffers: 0, totalAccepted: 0, totalDeclined: 0,
    totalPending: 0, totalClosed: 0, decaySampleSize: 0, decayRatePerDay: null, decayStartDay: null,
    offerCandidateIds: [], acceptedCandidateIds: [], declinedCandidateIds: [], pendingCandidateIds: [], closedCandidateIds: [],
  },
  reqDecay: { dataPoints: [], medianDaysToFill: null, overallFillRate: 0, totalReqs: 0, totalFilled: 0, decayRatePerDay: null, decayStartDay: null },
  cohortComparison: null,
  cohortSampleHires: 0,
  insights: [],
};

describe('Velocity page on a phone', () => {
  it('keeps each signpost directly under the block it stands in for', () => {
    render(<MemoryRouter><VelocityInsightsTabV2 metrics={EMPTY_METRICS} /></MemoryRouter>);
    const offers = document.querySelector('[data-moved-to="diagnose:offers"]') as HTMLElement;
    const overview = document.querySelector('[data-moved-to="diagnose:overview"]') as HTMLElement;
    expect(document.querySelectorAll('[data-moved-to]')).toHaveLength(2);
    const follows = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    // The accept rate's line under the tiles; Pipeline health's at the head of the analysis.
    expect(follows(screen.getByText('Decay start'), offers)).toBe(true);
    expect(follows(overview, screen.getByText('Decay analysis'))).toBe(true);
  });

  it('says to tap, not click, in the chart help', () => {
    render(<MemoryRouter><VelocityInsightsTabV2 metrics={EMPTY_METRICS} /></MemoryRouter>);
    for (const summary of screen.getAllByRole('button', { name: 'How to read this chart' })) fireEvent.click(summary);
    expect(screen.getByText(/Tap a bar to open its offers\.$/)).toBeTruthy();
    expect(screen.getByText(/Tap a point to open its requisitions\.$/)).toBeTruthy();
    expect(screen.queryByText(/Click a (bar|point)/)).toBeNull();
  });
});
