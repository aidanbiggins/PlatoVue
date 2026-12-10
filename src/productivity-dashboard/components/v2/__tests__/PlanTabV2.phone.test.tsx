/**
 * The Plan scope line on a phone: every Plan page that ignores the master
 * filters says so once, under its question, whether or not any are set. The
 * shell's line ("Whole team. The filters set on other pages … do not apply
 * here") speaks when filters are set; otherwise the Plan tab says "Master
 * filters don't apply here". On-track follows the filters and wider screens
 * keep the shell's line alone.
 */
import React, { useContext } from 'react';
import { render, screen } from '@testing-library/react';
import { PlanTabV2 } from '../PlanTabV2';
import { SubViewHeaderNoticeContext } from '../SubViewHeader';

const mockPhone = { current: true };
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone.current }));
const mockFilters: { current: Record<string, string[] | undefined> } = { current: {} };
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      filters: mockFilters.current,
      dataStore: { requisitions: [{ req_id: 'r1' }], candidates: [], events: [], users: [], config: {} },
      ccWorkerData: { pendingActions: [] },
      workerCCDone: true,
    },
  }),
}));
jest.mock('../../../hooks/useMetricsReadiness', () => ({ useMetricsReadiness: () => ({ computing: false }) }));

function MockNotice() {
  return <div data-testid="notice">{useContext(SubViewHeaderNoticeContext)}</div>;
}
jest.mock('../capacity', () => ({ CapacityTabV2: () => <MockNotice /> }));
jest.mock('../forecasting', () => ({ ForecastingTabV2: () => <MockNotice /> }));
jest.mock('../blueprint/HiringBlueprintPage', () => ({ HiringBlueprintPage: () => <MockNotice /> }));
jest.mock('../scenarios', () => ({ ScenarioLibraryTabV2: () => <MockNotice /> }));
jest.mock('../../../utils/lazyWithRetry', () => ({ lazyWithRetry: () => () => <MockNotice /> }));

const SHELL = <p>Whole team. The filters set on other pages do not apply here.</p>;
const SOURCES = <p>Only candidates from Referral are counted.</p>;

function renderPlan(subView: 'capacity' | 'forecasting' | 'hiring-blueprint' | 'scenarios' | 'on-track', shell: React.ReactNode = null) {
  render(
    <SubViewHeaderNoticeContext.Provider value={shell}>
      <PlanTabV2 defaultSubView={subView} />
    </SubViewHeaderNoticeContext.Provider>,
  );
  return screen.getByTestId('notice').textContent;
}

beforeEach(() => {
  mockPhone.current = true;
  mockFilters.current = {};
});

describe('PlanTabV2 scope line on a phone', () => {
  test.each(['capacity', 'forecasting', 'hiring-blueprint', 'scenarios'] as const)('%s says the master filters do not apply when none are set', subView => {
    expect(renderPlan(subView)).toBe("Master filters don't apply here");
  });

  test('with filters set, the shell says it, once', () => {
    mockFilters.current = { recruiterIds: ['rec-1'] };
    expect(renderPlan('capacity', SHELL)).toBe('Whole team. The filters set on other pages do not apply here.');
  });

  test('with only a Source filter set, the line says that one applies, beside the shell\'s sources line', () => {
    mockFilters.current = { sources: ['Referral'] };
    expect(renderPlan('forecasting', SOURCES)).toBe('Only the Source filter applies hereOnly candidates from Referral are counted.');
  });

  test('On-track follows the filters: no line of its own', () => {
    expect(renderPlan('on-track')).toBe('');
  });
});

describe('PlanTabV2 scope line from 768px up', () => {
  test('the shell\'s line passes through unchanged, and nothing is added without it', () => {
    mockPhone.current = false;
    expect(renderPlan('capacity')).toBe('');
  });

  test('with filters set, the shell\'s line alone', () => {
    mockPhone.current = false;
    mockFilters.current = { sources: ['Referral'] };
    expect(renderPlan('capacity', SOURCES)).toBe('Only candidates from Referral are counted.');
  });
});
