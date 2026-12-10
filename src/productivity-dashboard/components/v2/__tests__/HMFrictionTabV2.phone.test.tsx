/**
 * HM friction on a phone: the page's one occasional tool, the export, is a ⋯
 * item run inside the tap (a download Safari allows only there), the folded
 * charts are bare rows that open their card, and the "All hiring managers"
 * card goes straight from its title to its rows.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HMFrictionTabV2 } from '../HMFrictionTabV2';
import { FoldedViews } from '../FoldedViews';
import { DEFAULT_CONFIG } from '../../../types/config';
import { RequisitionStatus } from '../../../types';
import type { MetricFilters } from '../../../types/metrics';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../services', () => ({ exportHMFrictionCSV: jest.fn() }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = jest.requireMock('../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };
const services = jest.requireMock('../../../services') as { exportHMFrictionCSV: jest.Mock };

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');
const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

function friction(id: string, name: string) {
  return {
    hmId: id,
    hmName: name,
    reqsInRange: 4,
    loopCount: 12,
    hmWeight: 1.1,
    feedbackLatencyMedian: 40,
    feedbackSampleSize: 8,
    decisionLatencyMedian: 90,
    decisionSampleSize: 6,
    offerAcceptanceRate: 0.7,
    missingFeedback: { count: 2, ofInterviews: 12, medianDaysOverdue: 3 },
    openDecisions: { count: 1, medianWaitDays: 5, maxWaitDays: 9 },
    composition: {
      totalLatencyHours: 130,
      activeTimeHours: 200,
      timeTaxPercent: 35,
      feedbackLatencyHours: 40,
      decisionLatencyHours: 90,
      stageBreakdown: { sourcingHours: 20, screeningHours: 30, hmReviewHours: 25, interviewHours: 35, feedbackHours: 40, decisionHours: 90 },
    },
  };
}

function setState(loading = false) {
  useDashboard.mockReturnValue({
    state: {
      isLoading: loading,
      dataStore: {
        requisitions: [{ req_id: 'REQ-1', hiring_manager_id: 'hm_1', status: RequisitionStatus.Open, opened_at: new Date('2026-01-10T00:00:00Z'), closed_at: null }],
        candidates: [],
        events: [],
        users: [],
        config: DEFAULT_CONFIG,
        lastImportAt: NOW,
      },
      filters: FILTERS,
      hmFriction: loading ? [] : [friction('hm_1', 'HM One'), friction('hm_2', 'HM Two')],
    },
  });
}

function renderTab() {
  setState();
  return render(<HMFrictionTabV2 title="Hiring managers" />);
}

/** As the Hiring managers page folds it in: the fold hands its switch to the view. */
function renderFolded(loading = false) {
  setState(loading);
  return render(
    <MemoryRouter initialEntries={['/diagnose/hiring-managers?view=friction']}>
      <FoldedViews ariaLabel="Hiring managers view" views={[{ value: 'managers', label: 'Hiring managers' }, { value: 'friction', label: 'HM friction' }]} phonePicker>
        {() => <HMFrictionTabV2 title="Hiring managers" />}
      </FoldedViews>
    </MemoryRouter>,
  );
}

const openMenu = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

describe('HM friction on a phone', () => {
  beforeEach(() => services.exportHMFrictionCSV.mockReset());

  it('keeps the export in the ⋯ menu, run inside the tap', () => {
    renderTab();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull();
    const item = within(openMenu()).getByRole('menuitem', { name: 'Export hiring managers (CSV)' });
    fireEvent.click(item);
    expect(services.exportHMFrictionCSV).toHaveBeenCalledTimes(1);
  });

  it('draws the page picker right under the header row, while loading too, so it never pops in', () => {
    for (const loading of [true, false]) {
      const { unmount } = renderFolded(loading);
      const question = screen.getByRole('button', { name: 'Show help' });
      const picker = screen.getByRole('combobox', { name: 'View' });
      expect(picker.textContent).toContain('HM friction');
      expect(question.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.queryByRole('group', { name: 'Hiring managers view' })).toBeNull();
      unmount();
    }
  });

  it('puts each chart\'s help in a "?" on its fold row, not under the chart, and says tap, not click', () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === '(hover: none)', media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      renderTab();
      const fold = screen.getByRole('button', { name: /^Hiring cycle breakdown/ });
      fireEvent.click(fold);
      // Nothing under the chart explains it any more.
      expect(screen.queryByText(/Tap a bar for the candidates behind it/)).toBeNull();
      fireEvent.click(within(fold.parentElement as HTMLElement).getByRole('button', { name: 'What the cycle chart shows' }));
      expect(screen.getByText(/Tap a bar for the candidates behind it\.$/)).toBeTruthy();
      expect(screen.queryByText(/Click a bar for the candidates behind it/)).toBeNull();
      for (const [title, label] of [['Candidate decay curve', 'What the decay chart shows'], ['Stage latency heatmap', 'What the heatmap colours mean']]) {
        const row = screen.getByRole('button', { name: new RegExp(`^${title}`) }).parentElement as HTMLElement;
        expect(within(row).getByRole('button', { name: label })).toBeTruthy();
      }
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('folds each chart as a bare row, as most pages do, with its body as the card', () => {
    renderTab();
    for (const title of ['Hiring cycle breakdown', 'Candidate decay curve', 'Stage latency heatmap']) {
      const fold = screen.getByRole('button', { name: new RegExp(`^${title}`) });
      expect(fold.closest('.glass-panel')).toBeNull();
      fireEvent.click(fold);
      const body = document.getElementById(fold.getAttribute('aria-controls') as string) as HTMLElement;
      expect(body.firstElementChild?.classList.contains('glass-panel')).toBe(true);
    }
  });

  it('starts the All hiring managers card with its title, then its rows', () => {
    renderTab();
    const title = screen.getByText('All hiring managers');
    expect(within(title.parentElement as HTMLElement).queryByRole('button')).toBeNull();
  });
});
