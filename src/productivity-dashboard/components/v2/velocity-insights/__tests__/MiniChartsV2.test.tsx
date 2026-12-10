// The req-health mini chart is a 12px stacked bar and one line of counts. On a
// phone it stacks under the insight's claim, where a fixed 55px box left an
// empty band above the actions; it now takes the height of what it draws.

import React from 'react';
import { render, screen } from '@testing-library/react';

import { MiniChartV2 } from '../MiniChartsV2';

describe('MiniChartV2 req health bars', () => {
  it('keeps its width and sizes its height to the bar and its counts', () => {
    render(
      <MiniChartV2
        data={{ type: 'req_health_bars', zombie: 3, stalled: 2, total: 20 }}
        width={140}
        height={55}
      />
    );
    const chart = screen.getByTestId('req-health-bars');
    expect(chart.style.width).toBe('140px');
    expect(chart.style.height).toBe('');
    expect(chart.style.minHeight).toBe('');
    expect(screen.getByRole('img', { name: 'Req health: 3 zombie, 2 stalled, 15 healthy of 20' })).toBeTruthy();
  });

  // reqHealthService's at-risk reqs (open 120+ days, under 5 candidates) are
  // neither zombie, stalled nor healthy: the healthy remainder leaves them out.
  it('keeps at-risk reqs out of the healthy count, so the parts add up to the open reqs', () => {
    render(
      <MiniChartV2
        data={{ type: 'req_health_bars', zombie: 3, stalled: 2, atRisk: 4, total: 20 }}
        width={140}
        height={55}
      />
    );
    expect(screen.getByRole('img', { name: 'Req health: 3 zombie, 2 stalled, 4 at risk, 11 healthy of 20' })).toBeTruthy();
    expect(screen.getByText('4 at risk')).toBeTruthy();
  });
});
