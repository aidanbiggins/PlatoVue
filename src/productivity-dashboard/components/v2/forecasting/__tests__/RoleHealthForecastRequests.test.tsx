import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RoleHealthDashboard } from '../RoleHealthDashboard';
import { generateProbabilisticForecast } from '../../../../services/forecastingService';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { RoleHealthMetrics } from '../../../../types';
import { forecastProps, TEST_AS_OF } from '../__fixtures__/forecastRowsFixture';

const mockStore = { requisitions: [{ req_id: 'req-0', req_title: 'First' }, { req_id: 'req-1', req_title: 'Second' }], users: [], candidates: [] };
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: mockStore } }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn() }) }));
jest.mock('../../../../services/forecastingService', () => ({
  generateProbabilisticForecast: jest.fn(),
  prepareSimulationParameters: () => ({}),
  getCohortBenchmark: () => ({ benchmark: { stageConversionRates: {} } }),
}));
jest.mock('../../table', () => ({
  DataTableV2: ({ data, onRowClick }: any) => <div>{data.map((row: any) => <button key={row.reqId} onClick={() => onRowClick(row)}>Select {row.reqTitle}</button>)}</div>,
}));
jest.mock('../ReqHealthDrawerV2', () => ({
  ReqHealthDrawerV2: ({ isOpen, reqId, forecastLoading, forecastError, forecast, onRetryForecast, onClose }: any) => isOpen ? (
    <div role="dialog" aria-label={reqId}>
      <span>{forecastLoading ? 'Calculating' : 'Finished'}</span>
      {forecastError && <p role="alert">{forecastError}</p>}
      <span data-testid="forecast-result">{forecast?.debug?.seed ?? 'none'}</span>
      <button onClick={onRetryForecast}>Retry forecast</button>
      <button onClick={onClose}>Close forecast</button>
    </div>
  ) : null,
}));

const roles = ['First', 'Second'].map((title, index) => ({
  reqId: `req-${index}`, reqTitle: title, healthStatus: 'on-track', healthScore: 90,
  daysOpen: 10, benchmarkTTF: 40, currentPipelineDepth: 1, benchmarkPipelineDepth: 2,
  velocityTrend: 'stable', function: 'Engineering', level: 'Senior',
})) as RoleHealthMetrics[];
const props = { roleHealthMetrics: roles, preMortemByReqId: new Map(), ...forecastProps([['req-0', 'on-track'], ['req-1', 'on-track']]), forecastsComputing: false, asOf: TEST_AS_OF, candidates: [], benchmarks: { global: { stageConversionRates: {} } } as any, config: DEFAULT_CONFIG };

beforeEach(() => { (generateProbabilisticForecast as jest.Mock).mockReset().mockResolvedValue(null); });

it('shows a loading state, retains role details on failure, and retries', async () => {
  let rejectForecast!: (error: Error) => void;
  (generateProbabilisticForecast as jest.Mock).mockImplementationOnce(() => new Promise((resolve, reject) => { rejectForecast = reject; }));
  render(<RoleHealthDashboard {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Select First' }));
  expect(screen.getByText('Calculating')).toBeTruthy();
  await act(async () => rejectForecast(new Error('worker failed')));
  expect(screen.getByRole('alert').textContent).toContain('role health details are still available');
  fireEvent.click(screen.getByRole('button', { name: 'Retry forecast' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(generateProbabilisticForecast).toHaveBeenCalledTimes(2);
});

it('cancels the previous role and ignores its late result', async () => {
  let resolveFirst!: (value: unknown) => void;
  (generateProbabilisticForecast as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }));
  render(<RoleHealthDashboard {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Select First' }));
  const firstSignal = (generateProbabilisticForecast as jest.Mock).mock.calls[0][5] as AbortSignal;
  fireEvent.click(screen.getByRole('button', { name: 'Select Second' }));
  await waitFor(() => expect(screen.getByText('Finished')).toBeTruthy());
  expect(firstSignal.aborted).toBe(true);
  await act(async () => resolveFirst({ debug: { seed: 'wrong-role' } }));
  expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('req-1');
  expect(screen.getByTestId('forecast-result').textContent).toBe('none');
});

it('aborts the selected forecast on unmount', () => {
  (generateProbabilisticForecast as jest.Mock).mockImplementation(() => new Promise(() => {}));
  const { unmount } = render(<RoleHealthDashboard {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Select First' }));
  const signal = (generateProbabilisticForecast as jest.Mock).mock.calls[0][5] as AbortSignal;
  unmount();
  expect(signal.aborted).toBe(true);
});

it('forecasts only from candidates still in play, never from rejected or withdrawn ones', () => {
  // A req whose 219 applications were all closed had 44
  // rejected or withdrawn people at Screen…Offer. Counted by stage alone they
  // reached the Oracle, which "accepted" a dead offer: filled in 4 days, high confidence.
  const candidate = (id: string, current_stage: string, disposition: string) => ({ candidate_id: id, req_id: 'req-0', current_stage, disposition }) as any;
  render(<RoleHealthDashboard {...props} candidates={[
    candidate('rejected-at-offer', 'OFFER', 'Rejected'),
    candidate('withdrew-at-onsite', 'ONSITE', 'Withdrawn'),
    candidate('active-at-screen', 'SCREEN', 'Active'),
    candidate('active-at-review', 'APPLIED', 'Active'),
  ]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Select First' }));
  const pipeline = (generateProbabilisticForecast as jest.Mock).mock.calls[0][3] as Array<{ candidate_id: string }>;
  expect(pipeline.map(c => c.candidate_id)).toEqual(['active-at-screen']);
});
