/**
 * Bottlenecks on a phone: the question, its "?" and one ⋯ menu that holds
 * Create actions, the breach list's export and the related pages. The answer
 * (the stages) follows the header, not a loud button and a coverage card.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BottlenecksTabV2 } from '../BottlenecksTabV2';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { BottleneckSummary, SnapshotCoverage } from '../../../../types/slaTypes';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null }) }));
jest.mock('../../../../hooks/useMetricsReadiness', () => ({ useMetricsReadiness: () => ({ computing: false }) }));
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));
jest.mock('../../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../../services/exportService', () => ({ arrayToCSV: () => 'csv', downloadCSV: jest.fn() }));
jest.mock('../../../../services/slaAttributionService', () => ({
  ...jest.requireActual('../../../../services/slaAttributionService'),
  checkCoverageSufficiency: jest.fn(),
  checkEventCoverageSufficiency: jest.fn(),
  computeStageDwellMetrics: jest.fn(),
  computeStageDwellMetricsFromEvents: jest.fn(),
  summarizeDwellMetrics: jest.fn(),
}));

const { useDashboard } = jest.requireMock('../../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };
const exportService = jest.requireMock('../../../../services/exportService') as { downloadCSV: jest.Mock };
const sla = jest.requireMock('../../../../services/slaAttributionService') as Record<string, jest.Mock>;

const coverage: SnapshotCoverage = {
  snapshot_count: 0,
  event_count: 150,
  oldest_snapshot: new Date('2026-06-01T00:00:00Z'),
  newest_snapshot: new Date('2026-10-10T00:00:00Z'),
  day_span: 131,
  avg_gap_days: 1,
  coverage_percent: 100,
  is_sufficient: true,
  insufficiency_reasons: [],
  active_candidate_ids: ['c1', 'c2'],
  candidate_ids_with_stage_entry: ['c1', 'c2'],
};

const summary = {
  top_stages: [{
    stage_key: 'SCREEN',
    display_name: 'SCREEN',
    median_dwell_hours: 677,
    p90_dwell_hours: 900,
    candidate_count: 10,
    breach_count: 8,
    breach_rate: 0.8,
    total_breach_hours: 4000,
    owner_type: 'RECRUITER',
    bottleneck_score: 12.3,
    records: [],
  }],
  top_reqs: [{
    req_id: 'R1', req_number: 'JR1', req_title: 'Engineer', recruiter_id: 'u1', recruiter_name: 'Rec One', hiring_manager_id: 'u2', hiring_manager_name: 'HM Two',
    breach_count: 2, total_breach_hours: 300, worst_stage: 'SCREEN', worst_breach_hours: 200, days_open: 40, breach_records: [],
  }],
  top_owners: [],
  breach_counts: { SCREEN: 8 },
  breach_by_owner_type: { HM: 0, RECRUITER: 8, OPS: 0 },
  breach_records_by_owner_type: { HM: [], RECRUITER: [], OPS: [] },
  coverage,
  date_range: { start: new Date('2026-07-01T00:00:00Z'), end: new Date('2026-10-10T00:00:00Z') },
  total_candidates_analyzed: 10,
} as unknown as BottleneckSummary;

function renderTab(onCreateActions = jest.fn(() => 2)) {
  sla.checkEventCoverageSufficiency.mockReturnValue(coverage);
  sla.checkCoverageSufficiency.mockReturnValue({ ...coverage, is_sufficient: false });
  sla.computeStageDwellMetrics.mockReturnValue([]);
  sla.computeStageDwellMetricsFromEvents.mockReturnValue([{}]);
  sla.summarizeDwellMetrics.mockReturnValue(summary);
  useDashboard.mockReturnValue({
    regenerateDemoSnapshots: jest.fn(),
    state: {
      isLoading: false,
      filters: { dateRange: { startDate: new Date('2026-07-01T00:00:00Z'), endDate: new Date('2026-10-10T00:00:00Z') } },
      dataStore: {
        requisitions: [{ req_id: 'R1', req_title: 'Engineer', status: 'Open', opened_at: new Date('2026-06-01T00:00:00Z'), closed_at: null, recruiter_id: 'u1', hiring_manager_id: 'u2' }],
        candidates: [{ candidate_id: 'c1', req_id: 'R1', disposition: 'Active', current_stage: 'SCREEN' }],
        events: [],
        users: [],
        snapshots: [],
        snapshotEvents: [],
        importSource: 'csv',
        config: DEFAULT_CONFIG,
      },
    },
  });
  render(<BottlenecksTabV2 onNavigate={jest.fn()} onCreateActions={onCreateActions} />);
  return onCreateActions;
}

const openMenu = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

describe('Bottlenecks on a phone', () => {
  it('moves Create actions and the breach export into the ⋯ menu', async () => {
    const onCreateActions = renderTab();
    // Nothing loud under the question, and no export on the breach list.
    expect(screen.queryByRole('button', { name: 'Create actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();

    const menu = openMenu();
    expect(within(menu).getAllByRole('menuitem').map(item => item.textContent)).toEqual(
      expect.arrayContaining(['Create actions', 'Export SLA breaches (CSV)']),
    );
    // The download runs inside the tap.
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Export SLA breaches (CSV)' }));
    expect(exportService.downloadCSV).toHaveBeenCalledTimes(1);

    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'Create actions' }));
    await waitFor(() => expect(onCreateActions).toHaveBeenCalledTimes(1));
    // The result floats; nothing drops in above the stages.
    await waitFor(() => expect(screen.getByTestId('flash-status').textContent).toContain('2 actions added to Command Center'));
    expect(screen.queryByRole('button', { name: /View in Command Center/ })).toBeNull();
  });

  it('turns the coverage card into one line above the stages that still opens them, and the rest into a footnote', () => {
    renderTab();
    const line = screen.getByRole('button', { name: 'Open the 2 of 2 active candidates with a start date for their stage' });
    expect(line.textContent).toBe('2 of 2 active candidates have a start date for their stage');
    const stages = screen.getByText('Top bottleneck stages');
    expect(line.compareDocumentPosition(stages) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // How the stays were timed: a footnote directly under the stages it explains.
    const footnote = screen.getByText('SLA tracking enabled.');
    expect(stages.compareDocumentPosition(footnote) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(footnote.compareDocumentPosition(screen.getByText('SLA breach summary')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/150 stage events ·/)).toBeTruthy();
  });

  it('gives each stage its whole name on a line of its own, and leaves the score to the section help', () => {
    renderTab();
    const median = screen.getByText(/^Median 28\.2d ·$/);
    // Each figure stays with its label; the line may break only between them.
    const sla = median.nextElementSibling as HTMLElement;
    expect(sla.textContent).toMatch(/^SLA \S+$/);
    expect(median.className).toContain('whitespace-nowrap');
    expect(sla.className).toContain('whitespace-nowrap');
    const name = median.parentElement!.parentElement!.previousElementSibling as HTMLElement;
    expect(name.className).not.toContain('truncate');
    expect(name.className).toContain('break-words');
    expect(screen.queryByText(/Higher scores indicate worse bottlenecks/)).toBeNull();
  });

  it('shows the breach totals on a phone, and they open the breaches', () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^SLA breaches by requisition/ }));
    const totals = screen.getByRole('button', { name: /^Open the 2 breaches on these 1 reqs/ });
    expect(totals.className).not.toContain('hidden');
    fireEvent.click(totals);
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
  });
});
