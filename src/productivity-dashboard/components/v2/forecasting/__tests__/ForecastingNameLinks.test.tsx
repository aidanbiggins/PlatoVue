/**
 * Forecasting: a role's title opens its role page from the table and from
 * the phone card, and the row and card still open the req's health drawer.
 * Inside that drawer the hiring manager and recruiter open their pages, and
 * leaving closes the drawer first.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { RoleHealthDashboard } from '../RoleHealthDashboard';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { RoleHealthMetrics } from '../../../../types';
import { forecastRowFor, TEST_AS_OF } from '../__fixtures__/forecastRowsFixture';
import { forecastSummary } from '../../../../services/forecastRowsService';

jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (v: string) => v, isMasked: false }) }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: { requisitions: [], users: [], candidates: [] } } }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn() }) }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../services/forecastingService', () => ({
  generateProbabilisticForecast: jest.fn(() => Promise.resolve(null)),
  prepareSimulationParameters: () => ({}),
  getCohortBenchmark: () => ({ benchmark: { stageConversionRates: {} } }),
}));
jest.mock('../OracleConfidenceWidgetV2', () => ({ OracleConfidenceWidgetV2: () => null }));
// The dashboard's drawer, as a marker of which req it was handed (it opens
// once that req's forecast settles); the real one is tested below.
jest.mock('../ReqHealthDrawerV2', () => ({
  ReqHealthDrawerV2: ({ healthData }: { healthData?: { reqId: string } | null }) =>
    (healthData ? <div data-testid="health-drawer">{healthData.reqId}</div> : null),
}));
const { ReqHealthDrawerV2: RealReqHealthDrawer } = jest.requireActual('../ReqHealthDrawerV2');

let location: { pathname: string; state: unknown } | null = null;
function Probe() {
  const here = useLocation();
  location = { pathname: here.pathname, state: here.state };
  return null;
}
function renderAt(node: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={['/plan/forecasting']}>
      <Routes><Route path="*" element={<>{node}<Probe /></>} /></Routes>
    </MemoryRouter>,
  );
}
beforeEach(() => { location = null; });

const role = (reqId: string, title: string) => ({
  reqId, reqTitle: title, healthScore: 50, healthStatus: 'on-track', daysOpen: 10, benchmarkTTF: 40,
  currentPipelineDepth: 1, benchmarkPipelineDepth: 2, velocityTrend: 'stable', function: 'Engineering', level: 'Senior',
  hiringManagerId: 'gh-hm-8', hiringManagerName: 'Hal Manager', recruiterId: 'rec-1', recruiterName: 'Rae Recruiter',
}) as unknown as RoleHealthMetrics;

describe('RoleHealthDashboard', () => {
  function renderDashboard() {
    const rows = new Map([['req-1', forecastRowFor('req-1', 'on-track', -5)]]);
    renderAt(
      <RoleHealthDashboard
        roleHealthMetrics={[role('req-1', 'Build Engineer')]}
        preMortemByReqId={new Map()}
        forecastRows={rows}
        forecastSummary={forecastSummary(Array.from(rows.values()))}
        forecastsComputing={false}
        asOf={TEST_AS_OF}
        candidates={[]}
        benchmarks={{ global: { stageConversionRates: {} } } as never}
        config={DEFAULT_CONFIG}
      />,
    );
  }

  it("the table's role title opens the role page; the row still opens the req's health", () => {
    renderDashboard();
    const table = screen.getByRole('table');
    fireEvent.click(within(table).getByRole('button', { name: 'Build Engineer' }));
    expect(location).toEqual({ pathname: '/open-req-status/req-1', state: { from: '/plan/forecasting', fromLabel: 'Forecasting' } });
    expect(screen.queryByTestId('health-drawer')).toBeNull();

    fireEvent.click(within(table).getByText('10d'));
    expect(screen.getByTestId('health-drawer').textContent).toBe('req-1');
  });

  it("the phone card's title opens the role page; the card still opens the req's health", () => {
    renderDashboard();
    const cardButton = screen.getByRole('button', { name: 'Build Engineer: open its health' });
    const card = cardButton.parentElement as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Build Engineer' }));
    expect(location?.pathname).toBe('/open-req-status/req-1');
    expect(screen.queryByTestId('health-drawer')).toBeNull();

    fireEvent.click(cardButton);
    expect(screen.getByTestId('health-drawer').textContent).toBe('req-1');
  });
});

describe('ReqHealthDrawerV2', () => {
  it('the hiring manager and recruiter open their pages, closing the drawer first', () => {
    const onClose = jest.fn();
    renderAt(
      <RealReqHealthDrawer
        isOpen
        onClose={onClose}
        healthData={role('req-1', 'Build Engineer')}
        forecast={null}
        preMortem={null}
        stageMapping={DEFAULT_CONFIG.stageMapping}
        requisition={{ req_id: 'req-1', req_number: null }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Hal Manager' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(location?.pathname).toBe('/diagnose/hiring-managers/gh-hm-8');
    fireEvent.click(screen.getByRole('button', { name: 'Rae Recruiter' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-1');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('a placeholder hiring manager stays text and does not close the drawer', () => {
    const onClose = jest.fn();
    renderAt(
      <RealReqHealthDrawer
        isOpen
        onClose={onClose}
        healthData={{ ...role('req-1', 'Build Engineer'), hiringManagerId: 'gh-hm-unknown', hiringManagerName: 'Unknown HM' }}
        forecast={null}
        preMortem={null}
        stageMapping={DEFAULT_CONFIG.stageMapping}
      />,
    );
    const name = screen.getByText('Unknown HM');
    expect(name.closest('button')).toBeNull();
    fireEvent.click(name);
    expect(onClose).not.toHaveBeenCalled();
  });
});
