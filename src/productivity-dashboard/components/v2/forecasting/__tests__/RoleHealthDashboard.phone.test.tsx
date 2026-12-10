/**
 * Forecasting's answer and list on a phone. The answer carries the data date
 * every forecast counts from, with or without a track record. The list has a
 * View button that holds its sort and a line saying what it shows; the tiles
 * stay the list's switch, and the line offers the way back to all reqs.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RoleHealthDashboard } from '../RoleHealthDashboard';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { RoleHealthMetrics } from '../../../../types';
import { forecastProps, TEST_AS_OF } from '../__fixtures__/forecastRowsFixture';

const mockStore = { requisitions: [], users: [], candidates: [] };
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: mockStore } }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn() }) }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../../services/forecastingService', () => ({
  generateProbabilisticForecast: jest.fn(() => Promise.resolve(null)),
  prepareSimulationParameters: () => ({}),
  getCohortBenchmark: () => ({ benchmark: { stageConversionRates: {} } }),
}));
jest.mock('../ReqHealthDrawerV2', () => ({ ReqHealthDrawerV2: () => null }));
// The desktop table is not what a phone sees; the cards are.
jest.mock('../../table', () => ({ DataTableV2: () => null }));

const role = (title: string, index: number) => ({
  reqId: `req-${index}`, reqTitle: title, healthScore: 50,
  daysOpen: 10 + index, benchmarkTTF: 40, currentPipelineDepth: 1 + index, benchmarkPipelineDepth: 2,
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

const renderBoard = (extra: Partial<typeof props> & { trust?: string } = {}) =>
  render(<MemoryRouter><RoleHealthDashboard {...props} {...extra} /></MemoryRouter>);

describe('Forecasting answer on a phone', () => {
  it('leads the trust line with the as-of date, then the track record', () => {
    renderBoard({ trust: 'Our 75% date held on 51% of 75 closed reqs.' });
    expect(screen.getByRole('region', { name: /answer/i }).textContent).toContain('As of Oct 19. Our 75% date held on 51% of 75 closed reqs.');
  });

  it('says the as-of date even with no track record yet', () => {
    renderBoard();
    expect(screen.getByRole('region', { name: /answer/i }).textContent).toContain('As of Oct 19.');
  });
});

const stateLine = () => screen.getByText(/open reqs? ·|: \d+ reqs? ·/);
const cardTitles = () => screen.getAllByText(/^(Steady|Wobbly|Untargeted) role$/).map(el => el.textContent);

describe('Forecasting list on a phone', () => {
  it('has a View button and a state line instead of the chip and the caption', () => {
    renderBoard();
    expect(stateLine().textContent).toBe('All 3 open reqs · at risk first');
    expect(screen.getByRole('button', { name: 'View options: All 3 open reqs · at risk first' })).toBeTruthy();
    expect(screen.queryByText(/^Showing:/)).toBeNull();
    expect(cardTitles()).toEqual(['Wobbly role', 'Untargeted role', 'Steady role']);
  });

  it('a tile narrows the list, the line says so, and Show all goes back', () => {
    renderBoard();
    fireEvent.click(screen.getByRole('button', { name: 'At risk: 1' }));
    expect(stateLine().textContent).toBe('At risk: 1 req · at risk first · Show all');
    expect(cardTitles()).toEqual(['Wobbly role']);
    // 44px tall: a 16px line plus 14px above and below, taken back by the margins so the line keeps its height.
    expect(screen.getByRole('button', { name: 'Show all' }).className).toContain('relative -my-[14px] rounded-sm py-[14px] text-xs');
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(stateLine().textContent).toBe('All 3 open reqs · at risk first');
    expect(screen.getByRole('button', { name: 'Total open: 3' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('the View sheet holds only the sort; its default maps back to at risk first', async () => {
    renderBoard();
    fireEvent.click(screen.getByRole('button', { name: /^View options:/ }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    expect(within(sheet).queryByText('Show')).toBeNull();
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Days open' }));
    await waitFor(() => expect(stateLine().textContent).toBe('All 3 open reqs · by days open, high to low'));
    expect(cardTitles()).toEqual(['Untargeted role', 'Wobbly role', 'Steady role']);

    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'At risk first' }));
    await waitFor(() => expect(stateLine().textContent).toBe('All 3 open reqs · at risk first'));
    expect(cardTitles()).toEqual(['Wobbly role', 'Untargeted role', 'Steady role']);
  });

  it('a name sort starts A to Z and says it as written; picking it again keeps the order the Order switch set', async () => {
    renderBoard();
    fireEvent.click(screen.getByRole('button', { name: /^View options:/ }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Role' }));
    await waitFor(() => expect(stateLine().textContent).toBe('All 3 open reqs · by role, A to Z'));
    expect(cardTitles()).toEqual(['Steady role', 'Untargeted role', 'Wobbly role']);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Z to A' }));
    await waitFor(() => expect(stateLine().textContent).toBe('All 3 open reqs · by role, Z to A'));
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Role' }));
    expect(stateLine().textContent).toBe('All 3 open reqs · by role, Z to A');
    expect(cardTitles()).toEqual(['Wobbly role', 'Untargeted role', 'Steady role']);
  });
});
