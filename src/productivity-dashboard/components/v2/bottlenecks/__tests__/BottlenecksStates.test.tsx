/**
 * Bottlenecks has three states, decided by one rule. The green "SLA tracking
 * enabled" banner used to render on coverage alone, directly above a warning
 * that tracking needs more snapshots whenever coverage passed but nothing
 * could be timed; and "Generate snapshots" stayed on offer after a run of
 * snapshots already existed and could not change the outcome.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { BottlenecksTabV2 } from '../BottlenecksTabV2';
import { bottlenecksView, canOfferDemoSnapshots, untimedDescription } from '../bottlenecksState';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { SnapshotCoverage } from '../../../../types/slaTypes';

jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null }) }));
jest.mock('../../../../hooks/useMetricsReadiness', () => ({ useMetricsReadiness: () => ({ computing: false }) }));
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));
jest.mock('../../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../../services/slaAttributionService', () => ({
  ...jest.requireActual('../../../../services/slaAttributionService'),
  checkCoverageSufficiency: jest.fn(),
  computeStageDwellMetrics: jest.fn(),
  checkEventCoverageSufficiency: jest.fn(),
  computeStageDwellMetricsFromEvents: jest.fn(),
}));

const { useDashboard } = jest.requireMock('../../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };
const sla = jest.requireMock('../../../../services/slaAttributionService') as {
  checkCoverageSufficiency: jest.Mock;
  computeStageDwellMetrics: jest.Mock;
  checkEventCoverageSufficiency: jest.Mock;
  computeStageDwellMetricsFromEvents: jest.Mock;
};

const sufficient: SnapshotCoverage = {
  snapshot_count: 15,
  event_count: 945,
  oldest_snapshot: new Date('2026-09-12T00:00:00Z'),
  newest_snapshot: new Date('2026-10-10T00:00:00Z'),
  day_span: 28,
  avg_gap_days: 2,
  coverage_percent: 54,
  is_sufficient: true,
  insufficiency_reasons: [],
};

const req = { req_id: 'R1', req_number: 'JR1', req_title: 'Engineer', status: 'Open', opened_at: new Date('2026-09-01T00:00:00Z'), closed_at: null, recruiter_id: 'u1', hiring_manager_id: 'u2' };
const candidate = { candidate_id: 'c1', req_id: 'R1', disposition: 'Active', current_stage: 'SCREEN' };
const snapshotEvent = { event_id: 'se1', candidate_id: 'c1', req_id: 'R1', event_type: 'STAGE_CHANGE', from_stage: null, to_stage: 'SCREEN', event_at: new Date('2026-09-20T00:00:00Z') };

function renderTab(importSource: 'demo' | 'csv' = 'demo', withSnapshots = true) {
  const regenerateDemoSnapshots = jest.fn();
  useDashboard.mockReturnValue({
    regenerateDemoSnapshots,
    state: {
      isLoading: false,
      filters: { dateRange: { startDate: new Date('2026-09-10T00:00:00Z'), endDate: new Date('2026-10-10T00:00:00Z') } },
      dataStore: {
        requisitions: [req],
        candidates: [candidate],
        events: [],
        users: [],
        snapshots: withSnapshots ? [{ snapshot_id: 's1' }, { snapshot_id: 's2' }] : [],
        snapshotEvents: withSnapshots ? [snapshotEvent] : [],
        importSource,
        config: DEFAULT_CONFIG,
      },
    },
  });
  render(<BottlenecksTabV2 onNavigate={jest.fn()} />);
  return regenerateDemoSnapshots;
}

describe('the one rule for the Bottlenecks states', () => {
  it('names the three states from coverage and whether anything was timed', () => {
    expect(bottlenecksView(false, false)).toBe('blocked');
    expect(bottlenecksView(false, true)).toBe('blocked');
    expect(bottlenecksView(true, false)).toBe('untimed');
    expect(bottlenecksView(true, true)).toBe('tracked');
  });

  it('withholds Generate snapshots only where a run exists and could not change the outcome', () => {
    const base = { isDemo: true, hasCandidates: true };
    expect(canOfferDemoSnapshots({ ...base, hasSnapshotData: true, view: 'untimed' })).toBe(false);
    expect(canOfferDemoSnapshots({ ...base, hasSnapshotData: false, view: 'untimed' })).toBe(true);
    expect(canOfferDemoSnapshots({ ...base, hasSnapshotData: true, view: 'blocked' })).toBe(true);
    expect(canOfferDemoSnapshots({ ...base, isDemo: false, hasSnapshotData: false, view: 'blocked' })).toBe(false);
    expect(canOfferDemoSnapshots({ ...base, hasCandidates: false, hasSnapshotData: false, view: 'blocked' })).toBe(false);
  });

  it('carries the coverage facts into the untimed description and guesses no cause', () => {
    const text = untimedDescription(sufficient, 'snapshots');
    expect(text).toContain('54% of days have a snapshot (15 snapshots over 28 days)');
    expect(text).toContain('Widen the date range or clear a filter.');
    // The state's title says no stay could be timed; the description does not repeat it.
    expect(text).not.toMatch(/could be measured/);
    expect(text).not.toMatch(/every 3 days/);
  });
});

describe('BottlenecksTabV2 when coverage passes but nothing could be timed', () => {
  beforeEach(() => {
    sla.checkCoverageSufficiency.mockReturnValue(sufficient);
    sla.computeStageDwellMetrics.mockReturnValue([]);
    sla.checkEventCoverageSufficiency.mockReturnValue({ ...sufficient, is_sufficient: false, insufficiency_reasons: ['x'] });
  });

  it('shows one state, not a green banner above a warning, and keeps the Overview link', () => {
    renderTab();
    expect(screen.getByText('No stage stays to time in this range')).toBeTruthy();
    expect(screen.queryByText('SLA tracking enabled')).toBeNull();
    expect(screen.queryByText('Cannot track SLAs yet')).toBeNull();
    expect(screen.queryByText(/snapshot at least every 3 days/)).toBeNull();
    expect(screen.getByText(/15 snapshots over 28 days/)).toBeTruthy();
    expect(screen.queryByText(/coverage is enough|history is enough/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Open Pipeline health' })).toBeTruthy();
  });

  it('does not offer Generate snapshots when a run of snapshots already exists', () => {
    renderTab();
    expect(screen.queryByRole('button', { name: 'Generate snapshots' })).toBeNull();
  });
});

describe('BottlenecksTabV2 when snapshots time nothing but events do', () => {
  it('falls back to the event stream and shows the tracked page, not the untimed state', () => {
    sla.checkCoverageSufficiency.mockReturnValue(sufficient);
    sla.computeStageDwellMetrics.mockReturnValue([]);
    sla.checkEventCoverageSufficiency.mockReturnValue({ ...sufficient, snapshot_count: 0 });
    sla.computeStageDwellMetricsFromEvents.mockReturnValue([]);
    renderTab('csv');
    expect(sla.computeStageDwellMetricsFromEvents).toHaveBeenCalled();
    // events path answered: the untimed copy names the event facts, not snapshots
    expect(screen.queryByText(/snapshots over 28 days/)).toBeNull();
  });
});

describe('BottlenecksTabV2 when stage history passes but nothing could be timed', () => {
  const eventCoverage = {
    ...sufficient,
    snapshot_count: 0,
    coverage_percent: 60,
    active_candidate_ids: ['c1', 'c2', 'c3', 'c4', 'c5'],
    candidate_ids_with_stage_entry: ['c1', 'c2', 'c3'],
  };

  beforeEach(() => {
    sla.checkEventCoverageSufficiency.mockReturnValue(eventCoverage);
    sla.computeStageDwellMetricsFromEvents.mockReturnValue([]);
  });

  it('keeps the stage-entry count as a button that opens the candidates it counted', () => {
    renderTab('csv', false);
    expect(screen.getByText('No stage stays to time in this range')).toBeTruthy();
    expect(screen.queryByText('SLA tracking enabled')).toBeNull();
    expect(screen.queryByText(/60% of active candidates/)).toBeNull();
    const button = screen.getByRole('button', { name: 'Open the 3 of 5 active candidates with a stage-entry event' });
    expect(button.className).toContain('min-h-[44px]');
    expect(button.textContent).toContain('active candidates have a stage-entry event');
    expect(button.textContent).toContain('(60%)');
    fireEvent.click(button);
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    expect(mockOpenEvidence.mock.calls[0][0].title).toBe('Stage-entry coverage');
  });
});
