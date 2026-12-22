/**
 * `/ask` on a phone: Export data pack is a ⋯ item that downloads inside the
 * tap, and what the export holds is that item's second line instead of a
 * standing line under the question. A failed export still says so there.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { AskPlatoVueV2 } from '../AskPlatoVueV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { PageMoreItem } from '../common/PageMoreMenu';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

// The Hiring Blueprint section waits for the shared benchmarks pass; these tests do not run it.
jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: () => null }));
jest.mock('../../../hooks/useForecastingBenchmarks', () => ({ useForecastingBenchmarks: () => ({ benchmarks: null, status: 'idle' }) }));
jest.mock('../../../hooks/useOutreach', () => ({ useOutreach: () => null }));
jest.mock('../../../hooks/useCompanyOutreach', () => ({ useCompanyOutreach: () => ({ state: 'idle', summary: null, error: null, reload: () => undefined }) }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useDataMasking: () => ({ mask: (value: string) => value }) }));
jest.mock('../../../services/actionQueueService', () => ({ ...jest.requireActual('../../../services/actionQueueService'), loadManualActions: () => [] }));

let mockExport: { ok: true; text: string; filename: string } | { ok: false; error: string } = { ok: true, text: '{}', filename: 'pack.json' };
const mockDownload = jest.fn();
jest.mock('../../../services/askPackExport', () => ({
  buildPackExport: () => mockExport,
  downloadPackExport: (result: unknown) => mockDownload(result),
}));

// The canvas draws the header; the stub draws the real one with the shell's
// actions and ⋯ items, as the canvas passes them on a phone.
jest.mock('../assistant/AssistantCanvas', () => ({
  AssistantCanvas: ({ headerActions, moreItems }: { headerActions?: React.ReactNode; moreItems?: readonly PageMoreItem[] }) => {
    const { SubViewHeader } = jest.requireActual('../SubViewHeader');
    return <SubViewHeader title="Ask PlatoVue" question="Ask a question about your data" actions={headerActions} phoneActions={null} moreItems={moreItems} />;
  },
}));

const mockDashboard = {
  isAiEnabled: false,
  state: {
    dataStore: {
      requisitions: [],
      candidates: [],
      events: [],
      users: [],
      config: DEFAULT_CONFIG,
      dataHealth: { overallHealthScore: 90 },
      dataVersion: 'dataset_test',
      lastImportAt: null,
    },
    filters: {
      dateRange: { startDate: new Date('2026-09-01T00:00:00Z'), endDate: new Date('2026-09-30T23:59:59Z') },
      useWeighted: false,
      normalizeByLoad: false,
    },
    hmFriction: [],
    ccWorkerData: { pendingActions: [] },
    workerCCDone: true,
    loadingState: { hasOverviewMetrics: true },
    overview: {},
  },
};
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => mockDashboard }));

const openMenu = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

beforeEach(() => {
  mockExport = { ok: true, text: '{}', filename: 'pack.json' };
});

describe('Ask PlatoVue export on a phone', () => {
  it('is a ⋯ item that says what the file holds and downloads inside the tap', () => {
    render(<AskPlatoVueV2 />);
    expect(screen.queryByRole('button', { name: 'Export data pack' })).toBeNull();
    expect(screen.queryByText(/^Export data pack: summary numbers only/)).toBeNull();

    const item = within(openMenu()).getByRole('menuitem', { name: 'Export data pack' });
    expect(item.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(item.getAttribute('aria-describedby') as string)?.textContent)
      .toBe('Summary numbers only. People appear as Recruiter N and Manager N. No candidate names.');
    fireEvent.click(item);
    // Inside the tap, not after the menu closes: Safari drops a later download.
    expect(mockDownload).toHaveBeenCalledTimes(1);
  });

  it('keeps a failed export\'s notice under the question', () => {
    mockExport = { ok: false, error: 'Export blocked: the pack failed the privacy check' };
    render(<AskPlatoVueV2 />);
    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'Export data pack' }));
    expect(screen.getByText('Export blocked: the pack failed the privacy check')).toBeTruthy();
    expect(mockDownload).not.toHaveBeenCalled();
  });
});
