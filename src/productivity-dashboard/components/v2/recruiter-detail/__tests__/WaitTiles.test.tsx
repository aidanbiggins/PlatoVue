import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { WaitTiles, waitText } from '../WaitTiles';
import type { RecruiterPriorPeriodMetrics, TimeAttribution, TimeAttributionWait, WaitSamples } from '../../../../types';

const none: WaitSamples = { candidateIds: [], endedAt: [], hours: [] };
const samples = (hours: number[]): WaitSamples => ({ candidateIds: hours.map((_, i) => `C${i}`), endedAt: hours.map(() => 0), hours });
const sortedMedian = (hours: number[]) => [...hours].sort((a, b) => a - b)[Math.floor(hours.length / 2)];

/** Feedback waits of these hours; every other wait has none. */
function feedback(hours: number[]): TimeAttribution {
  return {
    recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
    hmControlledTime: { feedbackLatency: hours.length ? sortedMedian(hours) : null, decisionLatency: null },
    opsControlledTime: { offerApprovalLatency: null, available: true },
    waits: { leadToFirstAction: none, screenToSubmittal: none, decisionLatency: none, offerToHire: none, feedbackLatency: samples(hours) },
  };
}

function prior(median: number | null, count: number): RecruiterPriorPeriodMetrics {
  const zero = { median: null, count: 0 };
  const waits: Record<TimeAttributionWait, { median: number | null; count: number }> = {
    leadToFirstAction: zero, screenToSubmittal: zero, decisionLatency: zero, offerToHire: zero, feedbackLatency: { median, count },
  };
  return { hires: 0, weightedHires: 0, offers: 0, acceptRate: null, medianTTF: null, avgProductivity: null, label: 'prior 90d', waits };
}

const feedbackTile = () => screen.getByText('Feedback wait').closest('.glass-panel') as HTMLElement;

describe('WaitTiles', () => {
  it('groups the five waits by who owns them', () => {
    render(<WaitTiles own={feedback([])} prior={null} team={null} teamName="Whole team" onOpen={jest.fn()} />);
    expect(screen.getAllByText(/^(Recruiter|Hiring manager|TA ops|Lead to first action|Screen to submittal|Feedback wait|Decision wait|Offer to hire)$/).map(el => el.textContent)).toEqual([
      'Recruiter', 'Lead to first action', 'Screen to submittal',
      'Hiring manager', 'Feedback wait', 'Decision wait',
      'TA ops', 'Offer to hire',
    ]);
  });

  it('compares with the prior period once both sides have 5 waits, lower read as better', () => {
    const { rerender } = render(<WaitTiles own={feedback([10, 20, 30, 40, 50])} prior={prior(50, 5)} team={null} teamName="Whole team" onOpen={jest.fn()} />);
    // 50 hours prints in days, as the tiles do from 48 hours up.
    const pill = within(feedbackTile()).getByText(/^vs 2\.1 days$/);
    expect(pill.className).toContain('success');
    expect(within(feedbackTile()).getByText('prior 90d')).toBeTruthy();
    // Four waits in the prior window: too few to call a trend.
    rerender(<WaitTiles own={feedback([10, 20, 30, 40, 50])} prior={prior(50, 4)} team={null} teamName="Whole team" onOpen={jest.fn()} />);
    expect(within(feedbackTile()).queryByText(/^vs /)).toBeNull();
    // Four of their own: the same.
    rerender(<WaitTiles own={feedback([10, 20, 30, 40])} prior={prior(50, 9)} team={null} teamName="Whole team" onOpen={jest.fn()} />);
    expect(within(feedbackTile()).queryByText(/^vs /)).toBeNull();
  });

  it('reads flat when the two medians print the same', () => {
    render(<WaitTiles own={feedback([30, 30, 30.2, 30, 30])} prior={prior(29.8, 5)} team={null} teamName="Whole team" onOpen={jest.fn()} />);
    expect(waitText(29.8)).toBe(waitText(30));
    expect(within(feedbackTile()).getByText(/^vs 30 hrs$/).className).not.toContain('success');
  });

  it('opens its own waits, and the team line opens the team\'s', () => {
    const onOpen = jest.fn();
    render(<WaitTiles own={feedback([10, 20, 30, 40, 50])} prior={null} team={feedback([5, 6, 7])} teamName="Whole team" onOpen={onOpen} />);
    expect(within(feedbackTile()).getByText('5 waits')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Feedback wait: 30 hrs' }));
    expect(within(feedbackTile()).getByText('Whole team:')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Whole team feedback wait: 6 hrs, the median of 3 waits. Show them.' }));
    expect(onOpen.mock.calls).toEqual([['feedbackLatency', 'own', 'Feedback wait'], ['feedbackLatency', 'team', 'Feedback wait']]);
  });

  it('has no team line when the team is the recruiter, and says why a wait has no number', () => {
    render(<WaitTiles own={feedback([])} prior={null} team={null} teamName="Whole team" onOpen={jest.fn()} />);
    expect(screen.queryByText('Whole team:')).toBeNull();
    expect(within(feedbackTile()).getByText('No interview in this date range had its scorecard in it.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Feedback wait:/ })).toBeNull();
  });
});
