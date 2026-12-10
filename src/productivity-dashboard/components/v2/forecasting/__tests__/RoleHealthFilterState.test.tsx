// The forecast tiles filter the requisition list below them. A tap used to
// change nothing the reader could see: the pressed tile looked like the
// others, the list header named no filter and offered no way back, and on a
// phone the list sat under the fold. Now the list says which band it shows,
// the chip clears it, and on a phone the list comes up into view.

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { RoleHealthDashboard } from '../RoleHealthDashboard';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { RoleHealthMetrics } from '../../../../types';
import { forecastProps, TEST_AS_OF } from '../__fixtures__/forecastRowsFixture';

const mockStore = { requisitions: [], users: [], candidates: [] };
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: mockStore } }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn() }) }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));
jest.mock('../../../../services/forecastingService', () => ({
  generateProbabilisticForecast: jest.fn(() => Promise.resolve(null)),
  prepareSimulationParameters: () => ({}),
  getCohortBenchmark: () => ({ benchmark: { stageConversionRates: {} } }),
}));
jest.mock('../../table', () => ({
  DataTableV2: ({ data }: any) => <ul aria-label="Desktop list">{data.map((row: any) => <li key={row.reqId}>{row.reqTitle}</li>)}</ul>,
}));
jest.mock('../ReqHealthDrawerV2', () => ({ ReqHealthDrawerV2: () => null }));

const { useIsMobile } = require('../../../../hooks/useIsMobile');

const role = (title: string, index: number) => ({
  reqId: `req-${index}`, reqTitle: title, healthScore: 50,
  daysOpen: 10, benchmarkTTF: 40, currentPipelineDepth: 1, benchmarkPipelineDepth: 2,
  velocityTrend: 'stable', function: 'Engineering', level: 'Senior',
}) as unknown as RoleHealthMetrics;

const roles = [role('Steady role', 0), role('Wobbly role', 1), role('Untargeted role', 2)];
const props = {
  roleHealthMetrics: roles,
  preMortemByReqId: new Map(),
  ...forecastProps([['req-0', 'on-track'], ['req-1', 'at-risk', 9], ['req-2', 'no-target-date']]),
  forecastsComputing: false,
  asOf: TEST_AS_OF,
  candidates: [],
  benchmarks: { global: { stageConversionRates: {} } } as any,
  config: DEFAULT_CONFIG,
};

const desktopTitles = () => Array.from(screen.getByRole('list', { name: 'Desktop list' }).querySelectorAll('li')).map(li => li.textContent);

beforeEach(() => { (useIsMobile as jest.Mock).mockReturnValue(false); });

it('names the status the list shows and clears it from the chip; the default order is at risk first', () => {
  render(<RoleHealthDashboard {...props} />);
  expect(screen.queryByText(/^Showing:/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Total open: 3' }).getAttribute('aria-pressed')).toBe('true');
  expect(desktopTitles()).toEqual(['Wobbly role', 'Untargeted role', 'Steady role']);
  // Three states only: the one on-track rule has no Off track.
  expect(screen.queryByRole('button', { name: /Off track/ })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'No target date: 1' }));
  expect(screen.getByText('Showing: No target date')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'No target date: 1' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Total open: 3' }).getAttribute('aria-pressed')).toBe('false');
  expect(desktopTitles()).toEqual(['Untargeted role']);

  fireEvent.click(screen.getByRole('button', { name: 'Show every open requisition' }));
  expect(screen.queryByText(/^Showing:/)).toBeNull();
  expect(desktopTitles()).toHaveLength(3);
});

it('brings the list up on a phone when a tile is tapped and the list is below the fold', () => {
  (useIsMobile as jest.Mock).mockReturnValue(true);
  const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => { cb(0); return 0; });
  const scrollIntoView = jest.fn();
  const original = HTMLElement.prototype.scrollIntoView;
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
  HTMLElement.prototype.getBoundingClientRect = function () { return { top: window.innerHeight + 100 } as DOMRect; };
  try {
    render(<RoleHealthDashboard {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'At risk: 1' }));
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
  } finally {
    HTMLElement.prototype.scrollIntoView = original;
    HTMLElement.prototype.getBoundingClientRect = originalRect;
    raf.mockRestore();
  }
});

it('leaves the page where it is on a laptop', () => {
  const scrollIntoView = jest.fn();
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
  try {
    render(<RoleHealthDashboard {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'At risk: 1' }));
    expect(scrollIntoView).not.toHaveBeenCalled();
  } finally {
    HTMLElement.prototype.scrollIntoView = original;
  }
});
