// The Forecast column (Plan Phase 2): every open req shows its simulated 50%
// fill date with the 10–90% range under it. A req with no simulated forecast
// shows the benchmark range, labelled as such; one still being forecast says
// so; one with neither reads as the unknown dash. The phone card says the same.

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { RoleHealthDashboard } from '../RoleHealthDashboard';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { RoleHealthMetrics } from '../../../../types';
import { forecastRowFor, TEST_AS_OF } from '../__fixtures__/forecastRowsFixture';
import { forecastSummary } from '../../../../services/forecastRowsService';

const mockStore = { requisitions: [], users: [], candidates: [] };
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: mockStore } }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn() }) }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../services/forecastingService', () => ({
  generateProbabilisticForecast: jest.fn(() => Promise.resolve(null)),
  prepareSimulationParameters: () => ({}),
  getCohortBenchmark: () => ({ benchmark: { stageConversionRates: {} } }),
}));
// Render only the Forecast cell of each row, tagged by req.
jest.mock('../../table', () => ({
  DataTableV2: ({ data, columns }: any) => {
    const col = columns.find((c: any) => c.key === 'forecast');
    return (
      <ul aria-label="Desktop list">
        {data.map((row: any) => <li key={row.reqId} data-testid={`fill-${row.reqId}`}>{col.render(row)}</li>)}
      </ul>
    );
  },
}));
jest.mock('../ReqHealthDrawerV2', () => ({ ReqHealthDrawerV2: () => null }));

const role = (reqId: string) => ({
  reqId, reqTitle: reqId, healthScore: 50, daysOpen: 10, benchmarkTTF: 40,
  currentPipelineDepth: 1, benchmarkPipelineDepth: 2, velocityTrend: 'stable', function: 'Engineering', level: 'Senior',
}) as unknown as RoleHealthMetrics;

const rows = new Map([
  ['simulated', forecastRowFor('simulated', 'on-track', -5, { forecast: { p10: new Date(2026, 10, 2), p50: new Date(2026, 10, 12), p90: new Date(2026, 11, 3), confidence: 'HIGH' } })],
  ['benchmark', forecastRowFor('benchmark', 'at-risk', 10, { benchmarkRange: { min: new Date(2026, 9, 30), max: new Date(2026, 11, 3) } })],
  ['pending', forecastRowFor('pending', 'pending')],
  ['none', forecastRowFor('none', 'no-target-date')],
]);

function renderDashboard() {
  render(
    <RoleHealthDashboard
      roleHealthMetrics={['simulated', 'benchmark', 'pending', 'none'].map(role)}
      preMortemByReqId={new Map()}
      forecastRows={rows}
      forecastSummary={forecastSummary(Array.from(rows.values()))}
      forecastsComputing={false}
      asOf={TEST_AS_OF}
      candidates={[]}
      benchmarks={{ global: { stageConversionRates: {} } } as any}
      config={DEFAULT_CONFIG}
    />
  );
}

it('shows the simulated 50% date with its range, else the labelled benchmark range, else what it is waiting for', () => {
  renderDashboard();
  expect(screen.getByTestId('fill-simulated').textContent).toBe('Nov 12Nov 2 – Dec 3');
  expect(screen.getByTestId('fill-benchmark').textContent).toBe('Oct 30 – Dec 3Benchmark range');
  expect(screen.getByTestId('fill-pending').textContent).toBe('Forecasting…');
  expect(screen.getByTestId('fill-none').textContent).toBe('—');
});

it('the phone card says the same, without the range line', () => {
  renderDashboard();
  const cardFill = (title: string) => {
    // The card's own button covers the card; the card is the box around it.
    const card = screen.getAllByRole('button', { name: `${title}: open its health` })
      .map(b => b.parentElement)
      .find(box => box?.querySelector('dl'));
    if (!card) throw new Error(`No phone card for ${title}`);
    return within(card).getByText('Forecast').nextElementSibling?.textContent;
  };
  expect(cardFill('simulated')).toBe('Nov 12');
  expect(cardFill('benchmark')).toBe('Oct 30 – Dec 3');
  expect(cardFill('none')).toBe('—');
});
