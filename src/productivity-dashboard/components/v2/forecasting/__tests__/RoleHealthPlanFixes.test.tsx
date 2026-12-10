// Forecasting table: idle chip on every band, the idle issue in Data health's
// words with the real day count, Failure mode only for Medium and High risk,
// and a phone card that does not offer to open zero candidates.

import React from 'react';
import { render, screen } from '@testing-library/react';
import { RoleHealthDashboard } from '../RoleHealthDashboard';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { ReqHealthStatus } from '../../../../types/dataHygieneTypes';
import type { RoleHealthMetrics } from '../../../../types';
import { forecastProps, TEST_AS_OF } from '../__fixtures__/forecastRowsFixture';

const mockStore = { requisitions: [], users: [], candidates: [] };
const mockMobile = { current: false };
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: mockStore } }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn() }) }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockMobile.current }));
jest.mock('../../../../services/forecastingService', () => ({
  generateProbabilisticForecast: jest.fn(() => Promise.resolve(null)),
  prepareSimulationParameters: () => ({}),
  getCohortBenchmark: () => ({ benchmark: { stageConversionRates: {} } }),
}));
jest.mock('../../table', () => ({
  DataTableV2: ({ data, columns }: any) => (
    <ul aria-label="Desktop list">
      {data.map((row: any) => (
        <li key={row.reqId} data-testid={row.reqId}>
          {columns.filter((c: any) => ['status', 'failureMode'].includes(c.key)).map((c: any) => <div key={c.key} data-col={c.key}>{c.render(row)}</div>)}
        </li>
      ))}
    </ul>
  ),
}));
jest.mock('../ReqHealthDrawerV2', () => ({ ReqHealthDrawerV2: () => null }));

const role = (reqId: string, healthStatus: string, depth: number, primaryIssue: string | null) => ({
  reqId, reqTitle: reqId, healthStatus, healthScore: 50, primaryIssue,
  daysOpen: 60, benchmarkTTF: 40, currentPipelineDepth: depth, benchmarkPipelineDepth: 4,
  velocityTrend: 'stalled', function: 'Engineering', level: 'Senior', predictedFillDate: null,
}) as unknown as RoleHealthMetrics;

const pm = (reqId: string, band: string, mode: string) => [reqId, { req_id: reqId, risk_band: band, risk_score: 40, failure_mode: mode }] as const;

const props = (roles: RoleHealthMetrics[]) => ({
  roleHealthMetrics: roles,
  idleStatusByReqId: new Map([['zombie', ReqHealthStatus.ZOMBIE], ['stalled', ReqHealthStatus.STALLED]]) as any,
  preMortemByReqId: new Map([pm('zombie', 'HIGH', 'AGING_DECAY'), pm('stalled', 'LOW', 'STALLED_PIPELINE')]) as any,
  ...forecastProps(roles.map(r => [r.reqId, 'at-risk', 5] as [string, 'at-risk', number])),
  forecastsComputing: false,
  asOf: TEST_AS_OF,
  candidates: [],
  benchmarks: { global: { stageConversionRates: {} } } as any,
  config: DEFAULT_CONFIG,
});

const roles = [
  role('zombie', 'off-track', 0, 'Stalled: no activity in 52d'),
  role('stalled', 'at-risk', 1, 'Stalled: no activity in 23d'),
];

beforeEach(() => { mockMobile.current = false; });

it('shows the idle chip beside every status, not only On track', () => {
  render(<RoleHealthDashboard {...props(roles)} />);
  expect(screen.getByTestId('zombie').querySelector('[data-col="status"]')?.textContent).toContain('Zombie');
  expect(screen.getByTestId('stalled').querySelector('[data-col="status"]')?.textContent).toContain('Stalled');
});

it('words the idle issue in Data health’s term with the real day count', () => {
  render(<RoleHealthDashboard {...props(roles)} />);
  expect(screen.getByText('Zombie: no activity in 52d')).toBeTruthy();
  expect(screen.getByText('Stalled: no activity in 23d')).toBeTruthy();
});

it('names a failure mode only for Medium and High risk', () => {
  render(<RoleHealthDashboard {...props(roles)} />);
  expect(screen.getByTestId('zombie').querySelector('[data-col="failureMode"]')?.textContent).toContain('Age decay');
  expect(screen.getByTestId('stalled').querySelector('[data-col="failureMode"]')?.textContent?.startsWith('—')).toBe(true);
});

it('the phone card says there are no active candidates instead of offering to open 0', () => {
  mockMobile.current = true;
  render(<RoleHealthDashboard {...props(roles)} />);
  expect(screen.getByText('No active candidates')).toBeTruthy();
  expect(screen.getByRole('button', { name: /open the candidates/ }).textContent).toBe('Open the 1 pipeline candidate');
  expect(screen.queryByText(/Open the 0/)).toBeNull();
});
