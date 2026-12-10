// The Hiring Managers tab reads the interviews held from the store's one
// classification, not the source-filtered view's (R7).

import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { HiringManagersTabV2 } from '../HiringManagersTabV2';
import { req, cand, interview, card, CONFIG, USERS, ASOF } from '../../../services/__fixtures__/productivityFixtures';
import type { MetricFilters } from '../../../types/metrics';

const day = (month: number, date: number, hour = 10) => new Date(2026, month - 1, date, hour);
const FILTERS: MetricFilters = {
  dateRange: { startDate: day(4, 1, 0), endDate: new Date(2026, 5, 30, 23, 59, 59, 999) },
  useWeighted: false,
  normalizeByLoad: false,
};

jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
// Report what the tab rolled up for each hiring manager.
jest.mock('../HMOverviewV2', () => ({
  HMOverviewV2: ({ hmRollups }: { hmRollups: { hmUserId: string; pendingActionsCount: number; latencyMetrics: { feedbackLatency: { median: number | null; openItems: number } } | null }[] }) => (
    <div data-testid="rollups">{JSON.stringify(hmRollups.map(h => ({
      hm: h.hmUserId,
      pending: h.pendingActionsCount,
      median: h.latencyMetrics?.feedbackLatency.median ?? null,
      open: h.latencyMetrics?.feedbackLatency.openItems ?? null,
    })))}</div>
  ),
}));
jest.mock('../HMScorecardV2', () => ({ HMScorecardV2: () => null }));
jest.mock('../HMActionQueueV2', () => ({ HMActionQueueV2: () => null }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');
const calendar = require('../../../services/interviewCalendarService');

const r1 = req({ req_id: 'r1', recruiter_id: 'rec-1', opened_at: day(3, 1) });
const c1 = cand({ candidate_id: 'c1', req_id: 'r1', current_stage: 'ONSITE', applied_at: day(3, 10) });
const c2 = cand({ candidate_id: 'c2', req_id: 'r1', current_stage: 'ONSITE', applied_at: day(3, 11) });
const EVENTS = [
  interview('A', 'c1', 'r1', 'ONSITE', day(4, 3), { step: 300, interviewers: ['hm-1'] }),
  card('card', 'c1', 'r1', day(4, 4, 9), 'hm-1', 300),
  interview('B', 'c2', 'r1', 'ONSITE', day(4, 6), { step: 300, interviewers: ['hm-1'] }),
];
const STORE = { requisitions: [r1], candidates: [c1, c2], events: EVENTS, users: USERS, config: CONFIG, lastImportAt: ASOF };

// The tab classifies the interviews held once per store (R7): a source-filter
// change hands it a new view of the same store, which must not classify the
// whole store again on the main thread (feedback_main_thread_budget).
it('classifies the store once, however the source filter changes the view', () => {
  const spy = jest.spyOn(calendar, 'classifyInterviewSittings');
  try {
    useDashboard.mockReturnValue({ state: { dataStore: STORE, filters: FILTERS }, hiringDataStore: STORE });
    const { rerender } = render(<MemoryRouter><HiringManagersTabV2 /></MemoryRouter>);
    const calls = spy.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    expect(spy.mock.calls.every(call => call[0] === EVENTS)).toBe(true);
    const view = { ...STORE, candidates: [c1], events: EVENTS.filter(e => e.candidate_id === 'c1') };
    useDashboard.mockReturnValue({ state: { dataStore: view, filters: FILTERS }, hiringDataStore: STORE });
    rerender(<MemoryRouter><HiringManagersTabV2 /></MemoryRouter>);
    expect(spy.mock.calls.length).toBe(calls);
  } finally {
    spy.mockRestore();
  }
});

// The Worker's run digests the interviews held and posts them with its
// Command Center data; with that digest the tab never classifies on the main
// thread, and rolls up exactly what its own classification would.
describe('with the metrics Worker\'s digest', () => {
  const { hmInterviewDigestOf, hmInterviewDigestForCandidates } = require('../../../services/hmFactTables');
  const { hmInterviewSourceOf, sittingRulesOf } = require('../../../services/hmHeldInterviews');
  const { interviewRowsKey } = require('../../../services/dataVersion');
  /** The Worker's digest of these rows, as the cc-data message carries it (stamped with the rows it covers). */
  const workerDigestOf = (rows: typeof STORE, sources?: string[]) => {
    const events = [...rows.events];
    const source = hmInterviewSourceOf(null, events, rows.candidates, ASOF, sittingRulesOf(CONFIG));
    return {
      hmInterviews: JSON.parse(JSON.stringify(hmInterviewDigestForCandidates(hmInterviewDigestOf(source), rows.candidates, CONFIG.stageMapping))),
      hmInterviewsKey: interviewRowsKey(rows, sources),
      // No booking in these rows ends after the run: no later clock changes it.
      hmInterviewsUntil: null as number | null,
    };
  };
  const environment = process.env.NODE_ENV;
  afterEach(() => { (process.env as Record<string, string>).NODE_ENV = environment!; });

  const rendered = (state: object) => {
    useDashboard.mockReturnValue({ state: { dataStore: STORE, filters: FILTERS, ...state }, hiringDataStore: STORE });
    const { getByTestId, unmount, queryByTestId } = render(<MemoryRouter><HiringManagersTabV2 /></MemoryRouter>);
    const text = queryByTestId('rollups') ? getByTestId('rollups').textContent : null;
    unmount();
    return text;
  };

  it('reads the digest instead of classifying, with the same rollups', () => {
    const own = rendered({ workerCCDone: true });
    // The Worker's own rows (a copy, so no classification is shared), sent
    // as the structured clone / JSON round trip would.
    const ccWorkerData = workerDigestOf(STORE);
    const spy = jest.spyOn(calendar, 'classifyInterviewSittings');
    try {
      const fromWorker = rendered({ workerCCDone: true, ccWorkerData });
      expect(spy).not.toHaveBeenCalled();
      expect(fromWorker).toBe(own);
      expect(JSON.parse(own!)).toEqual([expect.objectContaining({ hm: expect.any(String) })]);
    } finally {
      spy.mockRestore();
    }
  });

  it('waits for the Worker in production rather than classifying on the main thread', () => {
    (process.env as Record<string, string>).NODE_ENV = 'production';
    const spy = jest.spyOn(calendar, 'classifyInterviewSittings');
    try {
      useDashboard.mockReturnValue({ state: { dataStore: { ...STORE, events: [...EVENTS] }, filters: FILTERS, workerCCDone: false }, hiringDataStore: { ...STORE, events: [...EVENTS] } });
      const { queryByTestId, unmount } = render(<MemoryRouter><HiringManagersTabV2 /></MemoryRouter>);
      expect(spy).not.toHaveBeenCalled();
      expect(queryByTestId('rollups')).toBeNull();
      unmount();
    } finally {
      spy.mockRestore();
    }
  });

  it('classifies the store itself when the Worker finished without a digest', () => {
    (process.env as Record<string, string>).NODE_ENV = 'production';
    const spy = jest.spyOn(calendar, 'classifyInterviewSittings');
    try {
      const store = { ...STORE, events: [...EVENTS] };
      useDashboard.mockReturnValue({ state: { dataStore: store, filters: FILTERS, workerCCDone: true, ccWorkerData: null }, hiringDataStore: store });
      const { unmount } = render(<MemoryRouter><HiringManagersTabV2 /></MemoryRouter>);
      expect(spy).toHaveBeenCalled();
      unmount();
    } finally {
      spy.mockRestore();
    }
  });

  // A snapshot painted later than the run that built its digest: a booking
  // that ended in between is held at the tab's clock but not in the digest,
  // so past the digest's heldUntil the tab classifies for itself.
  it('classifies for itself once the tab\'s clock reaches the digest\'s heldUntil', () => {
    const own = rendered({ workerCCDone: true });
    const digest = workerDigestOf(STORE);
    const { hmInterviewsUntil: _drop, ...noUntil } = digest;
    const spy = jest.spyOn(calendar, 'classifyInterviewSittings');
    try {
      const current = rendered({ workerCCDone: true, ccWorkerData: { ...digest, hmInterviewsUntil: ASOF.getTime() + 1 } });
      expect(spy).not.toHaveBeenCalled();
      expect(current).toBe(own);
      // Fresh store arrays, so the classification cache from `own` is not reused.
      const renderedFresh = (ccWorkerData: object) => {
        const store = { ...STORE, events: [...EVENTS] };
        useDashboard.mockReturnValue({ state: { dataStore: store, filters: FILTERS, workerCCDone: true, ccWorkerData }, hiringDataStore: store });
        const { getByTestId, unmount } = render(<MemoryRouter><HiringManagersTabV2 /></MemoryRouter>);
        const text = getByTestId('rollups').textContent;
        unmount();
        return text;
      };
      const expired = renderedFresh({ ...digest, hmInterviewsUntil: ASOF.getTime() });
      expect(spy).toHaveBeenCalled();
      expect(expired).toBe(own);
      spy.mockClear();
      // A digest with no heldUntil at all (an older payload) is never read.
      renderedFresh(noUntil);
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  // A run that fell back to the main thread drops the digest
  // (DROP_CC_HM_INTERVIEWS): with none coming, the tab must follow the master
  // filters again instead of keeping the tables of older rows.
  it('follows filter changes again once a fallback run dropped the digest', () => {
    (process.env as Record<string, string>).NODE_ENV = 'production';
    const narrow = { ...STORE, candidates: [c1], events: EVENTS.filter(e => e.candidate_id === 'c1') };
    const wide = { ...STORE, events: [...EVENTS] };
    const at = (dataStore: typeof STORE, sources: string[] | undefined, more: object) => {
      useDashboard.mockReturnValue({ state: { dataStore, filters: { ...FILTERS, sources }, workerCCDone: true, ...more }, hiringDataStore: wide });
      return <MemoryRouter><HiringManagersTabV2 /></MemoryRouter>;
    };
    const narrowData = workerDigestOf(narrow, ['Referral']);
    const { getByTestId, rerender, unmount } = render(at(narrow, ['Referral'], { ccWorkerData: narrowData }));
    const shownNarrow = getByTestId('rollups').textContent;
    // What DROP_CC_HM_INTERVIEWS leaves (dashboardReducer test covers the action).
    const dropped = { ...narrowData, hmInterviews: undefined, hmInterviewsKey: undefined, hmInterviewsUntil: undefined };
    rerender(at(wide, undefined, { ccWorkerData: dropped }));
    expect(getByTestId('rollups').textContent).not.toBe(shownNarrow);
    unmount();
  });

  // A source filter widened the view from c1 to c1 and c2: the digest the
  // last run posted covers c1 alone. Read with c2, it would say c2 held no
  // onsite (a false review due); the tab keeps what it showed until the run
  // for the new rows posts its digest, and never classifies meanwhile.
  it('never reads a digest for other rows: keeps what it showed until the new run\'s digest lands', () => {
    (process.env as Record<string, string>).NODE_ENV = 'production';
    const narrow = { ...STORE, candidates: [c1], events: EVENTS.filter(e => e.candidate_id === 'c1') };
    const wide = { ...STORE, events: [...EVENTS] };
    const ownWide = (() => {
      (process.env as Record<string, string>).NODE_ENV = environment!;
      const text = rendered({ dataStore: wide, workerCCDone: true });
      (process.env as Record<string, string>).NODE_ENV = 'production';
      return text;
    })();
    const narrowData = workerDigestOf(narrow, ['Referral']);
    const wideData = workerDigestOf(wide);
    const spy = jest.spyOn(calendar, 'classifyInterviewSittings');
    try {
      const at = (dataStore: typeof STORE, sources: string[] | undefined, more: object) => {
        useDashboard.mockReturnValue({ state: { dataStore, filters: { ...FILTERS, sources }, workerCCDone: true, ...more }, hiringDataStore: wide });
        return <MemoryRouter><HiringManagersTabV2 /></MemoryRouter>;
      };
      const { getByTestId, queryByTestId, rerender, unmount } = render(at(narrow, ['Referral'], { ccWorkerData: narrowData }));
      const shownNarrow = getByTestId('rollups').textContent;
      // The filter is cleared: a silent run is on its way with the last digest still in state.
      rerender(at(wide, undefined, { ccWorkerData: narrowData, refreshing: true }));
      expect(getByTestId('rollups').textContent).toBe(shownNarrow);
      // The run lands.
      rerender(at(wide, undefined, { ccWorkerData: wideData }));
      expect(getByTestId('rollups').textContent).toBe(ownWide);
      expect(getByTestId('rollups').textContent).not.toBe(shownNarrow);
      expect(spy).not.toHaveBeenCalled();
      unmount();
      // Opened fresh while that run is in flight: the skeleton, not a mix.
      const fresh = render(at(wide, undefined, { ccWorkerData: narrowData, refreshing: true }));
      expect(fresh.queryByTestId('rollups')).toBeNull();
      expect(queryByTestId('rollups')).toBeNull();
      expect(spy).not.toHaveBeenCalled();
      fresh.unmount();
    } finally {
      spy.mockRestore();
    }
  });
});
