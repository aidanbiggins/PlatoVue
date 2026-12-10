// The Forecasting answer card (Plan Phase 2): the one on-track rule. Status
// from the tile counts (on track / at risk / no target date), the most common
// named failure mode among reqs at risk, the calibration trust line, and the
// latest at-risk req carried to the On-track plan only while that plan is on.

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ForecastVerdict } from '../RoleHealthDashboard';
import type { RoleHealthMetrics } from '../../../../types';
import { forecastProps } from '../__fixtures__/forecastRowsFixture';

jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: { requisitions: [], users: [], candidates: [] } } }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn() }) }));
jest.mock('../../../../services/forecastingService', () => ({}));
jest.mock('../ReqHealthDrawerV2', () => ({ ReqHealthDrawerV2: () => null }));

const role = (reqId: string) => ({ reqId, reqTitle: reqId, healthScore: 50 }) as unknown as RoleHealthMetrics;
const pm = (reqId: string, band: string, mode: string, score: number) =>
  [reqId, { req_id: reqId, risk_band: band, risk_score: score, failure_mode: mode }] as const;

function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.pathname + location.search}</div>;
}

function renderVerdict(props: React.ComponentProps<typeof ForecastVerdict>) {
  return render(
    <MemoryRouter initialEntries={['/plan/forecast']}>
      <Routes><Route path="*" element={<><ForecastVerdict {...props} /><Where /></>} /></Routes>
    </MemoryRouter>,
  );
}

const roles = [role('a'), role('b'), role('c'), role('d'), role('e')];
const statuses = forecastProps([['a', 'at-risk', 5], ['b', 'at-risk', 30], ['c', 'at-risk', 12], ['d', 'on-track', -10], ['e', 'no-target-date']]);
const preMortems = new Map([
  pm('a', 'MED', 'EMPTY_PIPELINE', 40),
  pm('b', 'HIGH', 'HM_DELAY', 80),
  pm('c', 'HIGH', 'EMPTY_PIPELINE', 70),
  pm('d', 'MED', 'HM_DELAY', 90), // on track: not counted as a cause
]) as any;

it('is at risk when any req with a target is at risk, counts them, names the most common cause and the reqs with no target', () => {
  renderVerdict({ roleHealthMetrics: roles, preMortemByReqId: preMortems, ...statuses, trust: 'Our 75% date held on 82% of 41 closed reqs.', onTrackPlanEnabled: true });
  const card = screen.getByRole('region', { name: 'Answer' });
  expect(card.textContent).toContain('At risk');
  expect(card.textContent).toContain('3 of 4 open reqs with a target are at risk of missing it.');
  expect(card.textContent).toContain('Most common cause: Empty pipeline (2 reqs).');
  expect(card.textContent).toContain('1 req has no target date.');
  expect(card.textContent).toContain('Our 75% date held on 82% of 41 closed reqs.');
});

it('opens the latest at-risk req (the default table order) in the On-track plan', () => {
  renderVerdict({ roleHealthMetrics: roles, preMortemByReqId: preMortems, ...statuses, onTrackPlanEnabled: true });
  fireEvent.click(screen.getByRole('button', { name: 'Open the latest req in On-track plan' }));
  expect(screen.getByTestId('where').textContent).toBe('/plan/on-track?req=b');
});

it('drops the On-track link when the plan is off, keeping the other next steps', () => {
  renderVerdict({ roleHealthMetrics: roles, preMortemByReqId: preMortems, ...statuses, onTrackPlanEnabled: false });
  expect(screen.queryByRole('button', { name: /On-track plan/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Plan a new role' }));
  expect(screen.getByTestId('where').textContent).toBe('/plan/hiring-blueprint');
  expect(screen.getByRole('button', { name: 'Check team capacity' })).toBeTruthy();
});

it('is on track when every req with a target is on track; there is no Off track state', () => {
  renderVerdict({ roleHealthMetrics: [role('a'), role('b')], preMortemByReqId: new Map(), ...forecastProps([['a', 'on-track'], ['b', 'on-track']]), onTrackPlanEnabled: false });
  expect(screen.getByRole('region', { name: 'Answer' }).textContent).toContain('On track');
  expect(screen.getByText('All 2 open reqs with a target are on track.')).toBeTruthy();
  expect(screen.queryByText('Off track')).toBeNull();
});

it('says not enough data when no req has a target, or none is open', () => {
  const view = renderVerdict({ roleHealthMetrics: [role('a')], preMortemByReqId: new Map(), ...forecastProps([['a', 'no-target-date']]), onTrackPlanEnabled: true });
  expect(screen.getByText('Not enough data')).toBeTruthy();
  expect(screen.getByText('None of the 1 open reqs has a target date to check.')).toBeTruthy();
  view.unmount();
  renderVerdict({ roleHealthMetrics: [], preMortemByReqId: new Map(), ...forecastProps([]), onTrackPlanEnabled: true });
  expect(screen.getByText('No open reqs to forecast yet.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /On-track plan/ })).toBeNull();
});

it('says it is still checking while targets or forecasts load, with no verdict yet', () => {
  renderVerdict({ roleHealthMetrics: [role('a'), role('b')], preMortemByReqId: new Map(), ...forecastProps([['a', 'pending'], ['b', 'pending']]), onTrackPlanEnabled: false });
  expect(screen.getByText('Not enough data')).toBeTruthy();
  expect(screen.getByText('Checking 2 open reqs against their targets.')).toBeTruthy();
});

it('does not name Unknown risk or a Low-band mode as the cause', () => {
  renderVerdict({
    roleHealthMetrics: [role('a'), role('b')],
    preMortemByReqId: new Map([pm('a', 'HIGH', 'UNKNOWN', 60), pm('b', 'LOW', 'HM_DELAY', 10)]) as any,
    ...forecastProps([['a', 'at-risk', 3], ['b', 'at-risk', 2]]), onTrackPlanEnabled: false,
  });
  expect(screen.queryByText(/Most common cause/)).toBeNull();
});
