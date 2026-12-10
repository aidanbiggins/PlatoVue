/**
 * SharedReportPage — the page the boss opens.
 *
 * No login, no data store, no navigation: one fetch, one snapshot, one
 * report. Unknown, revoked and expired links all land on the same friendly
 * state, because telling them apart would make the page a token oracle.
 */

import React from 'react';
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from '../../../contexts/ThemeContext';
import { SharedReportPage } from '../SharedReportPage';
import { buildHiringUpdateSharePayload } from '../../../productivity-dashboard/services/reportShareService';
import type { WeeklyHiringUpdatePack } from '../../../productivity-dashboard/services/weeklyHiringUpdateService';

// The shared page renders the Open Req Status portfolio, whose pipeline cells
// module imports the dashboard hook (unused off the app). That hook's module
// pulls the forecasting Worker loader, whose `import.meta` Jest cannot parse.
jest.mock('../../../productivity-dashboard/hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const WEEK_START = new Date('2026-08-30T00:00:00.000Z');

function makePack(): WeeklyHiringUpdatePack {
  return {
    generatedAt: new Date('2026-09-08T09:00:00.000Z'),
    window: {
      asOf: new Date('2026-09-08T09:00:00.000Z'),
      lastWeekStart: WEEK_START,
      lastWeekEnd: new Date('2026-09-05T23:59:59.999Z'),
      thisWeekStart: new Date('2026-09-06T00:00:00.000Z'),
      lastWeekLabel: 'Aug 30 – Sep 5',
    },
    hires: {
      monthly: [{ month: '2026-08', label: 'Aug 2026', hires: 2 }],
      lastClosedMonth: null,
      sinceAnchor: null,
      weekly: [{ weekStart: WEEK_START, label: 'Aug 30', hires: 2, isRecord: true }],
      recordWeek: null,
      lastWeek: 2,
      thisWeekToDate: 1,
    },
    activity: { recruiterScreens: 4, teamScreens: 3, interviews: 2, applicationsReceived: null },
    rolesFilled: {
      total: 1,
      rows: [
        {
          candidateId: 'gh-app-99887766',
          reqId: 'gh-job-1234',
          reqNumber: 'JR100',
          reqTitle: 'Director, Direct Procurement',
          hiringManagerName: 'Hiring Manager Beta',
          recruiterName: 'Dana Recruiter',
          newHireName: 'Candidate Gamma',
          kind: 'New',
          hiredAt: new Date('2026-08-31T12:00:00.000Z'),
        },
      ],
      groups: [],
    },
    offers: {
      liveNow: 3,
      weeksCompared: 26,
      maxPriorWeeks: 5,
      maxPriorWeekStart: null,
      isHighestInWindow: false,
      unplaceableOffers: 0,
    },
    pipelinePushes: [],
    narrative: {
      month: null,
      sinceAnchor: null,
      recordWeek: null,
      week: 'Last week closed at 2 hires. This week is at 1 so far.',
      activity: 'Last week: 4 recruiter screens, 3 team screens, 2 interviews, — applications received.',
      offers: 'Offers out: 3 live now, below the 26-week high of 5.',
    },
  };
}

function okResponse() {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      title: 'Weekly hiring update — week of Aug 30 – Sep 5',
      kind: 'hiring-update',
      payload: buildHiringUpdateSharePayload({ pack: makePack(), orgName: 'Contoso Ltd', maskNames: false }),
      org_name: 'Contoso Ltd',
      created_at: '2026-09-08T09:00:00.000Z',
      expires_at: '2026-10-08T09:00:00.000Z',
    }),
  };
}

function renderAt(token = 'tok-live') {
  return render(
    <HelmetProvider>
      <ThemeProvider>
        <MemoryRouter initialEntries={[`/share/${token}`]}>
          <Routes>
            <Route path="/share/:token" element={<SharedReportPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>
    </HelmetProvider>,
  );
}

beforeEach(() => {
  process.env.REACT_APP_SUPABASE_URL = 'https://project.supabase.co';
  (global as unknown as { fetch: jest.Mock }).fetch = jest.fn().mockResolvedValue(okResponse());
});

describe('SharedReportPage', () => {
  it.each([true, false])('labels a paused live cache honestly (stale=%s)', async stale => {
    const { buildLeaderView } = jest.requireActual('../../../productivity-dashboard/services/leaderViewService');
    const { buildLeaderViewSharePayload } = jest.requireActual('../../../productivity-dashboard/services/reportShareService');
    const { DEFAULT_CONFIG } = jest.requireActual('../../../productivity-dashboard/types/config');
    const asOf = new Date('2026-09-16T12:00:00Z');
    const scope = { rootId: null, depth: 'all', hiringManagerIds: ['hm-1'] };
    const pack = buildLeaderView({ requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, filters: { dateRange: { startDate: new Date('2026-01-01'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf });
    const payload = buildLeaderViewSharePayload({ pack, mode: 'live', scope });
    (global.fetch as jest.Mock).mockResolvedValue({ ok: true, status: 200, json: async () => ({ kind: 'leader-view', payload, created_at: asOf.toISOString(), expires_at: '2026-10-16T12:00:00Z', live_paused: true, live_stale: stale,
      live: { asOf: asOf.toISOString(), windowMonths: 13, scope, structure: null, config: DEFAULT_CONFIG, requisitions: [], candidates: [], events: [], users: [] },
    }) });
    renderAt();
    expect(await screen.findByText(/Refresh paused · as of/)).toBeTruthy();
    expect(screen.queryByText(/Refresh in a minute or two/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Check for updates' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refresh numbers' })).toBeNull();
  });
  it.each([
    [1, 'Recruiter screens', 'Interviews'],
    [2, 'Recruiter screens held', 'Onsites held'],
  ])('keeps a version %i funnel report in the words it was made with', async (version, screensLabel, onsitesLabel) => {
    const { buildLeaderView } = jest.requireActual('../../../productivity-dashboard/services/leaderViewService');
    const { buildPipelineReviewSharePayload } = jest.requireActual('../../../productivity-dashboard/services/reportShareService');
    const { DEFAULT_CONFIG } = jest.requireActual('../../../productivity-dashboard/types/config');
    const asOf = new Date('2026-09-23T12:00:00Z');
    const pack = buildLeaderView({ requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, filters: { dateRange: { startDate: new Date('2026-01-01'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf });
    const current = buildPipelineReviewSharePayload({
      orgName: 'Example Org', namesMasked: false, asOf, greenhouseHost: null, columns: ['screens', 'panels', 'hires'], detail: false,
      groups: [{ label: 'Northstar', leaders: [], roles: [], pack, openReqRows: [], people: {}, weeks: [{ weekStart: new Date('2026-09-14T00:00:00Z'), partial: false, applicants: 0, screens: 18, hmScreens: 3, panels: 1, offers: 0, hires: 1, offerDeclines: 0, withdrawals: 0 }] }],
    });
    // A link saved before held counts stored stage entries as version 1.
    const payload = { ...current, version };
    (global.fetch as jest.Mock).mockResolvedValue({ ok: true, status: 200, json: async () => ({ kind: 'pipeline-review', payload, created_at: asOf.toISOString(), expires_at: '2026-10-23T12:00:00Z' }) });
    renderAt();
    const table = await screen.findByRole('table');
    expect(within(table).getByText(screensLabel)).toBeTruthy();
    expect(within(table).getByText(onsitesLabel)).toBeTruthy();
    expect(within(table).queryAllByText(/held/).length).toBe(version === 1 ? 0 : 2);
  });
  it('asks the report-share function for that token', async () => {
    renderAt('tok-live');
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const url = (global.fetch as jest.Mock).mock.calls[0][0] as string;
    expect(url).toBe('https://project.supabase.co/functions/v1/report-share?token=tok-live');
  });

  it('renders the report and who shared it', async () => {
    renderAt();
    expect(await screen.findByTestId('weekly-hiring-update')).toBeTruthy();
    expect(screen.getByTestId('hiring-update-headline').textContent).toContain(
      'Last week closed at 2 hires. This week is at 1 so far.',
    );
    expect(screen.getByText(/Shared by Contoso Ltd/)).toBeTruthy();
    expect(screen.getByText(/Director, Direct Procurement/)).toBeTruthy();
  });

  it('shows no new-hire name, because the snapshot never carried one', async () => {
    renderAt();
    await screen.findByTestId('weekly-hiring-update');
    expect(screen.queryByText('Candidate Gamma')).toBeNull();
    expect(screen.queryByText('New hire')).toBeNull();
    expect(screen.getByText(/New-hire names are not included/)).toBeTruthy();
  });

  it('offers no copy, download or share actions', async () => {
    renderAt();
    await screen.findByTestId('weekly-hiring-update');
    expect(screen.queryByRole('button', { name: /Copy as text/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Send a link/i })).toBeNull();
  });

  it('lets the reader switch theme', async () => {
    renderAt();
    await screen.findByTestId('weekly-hiring-update');
    expect(screen.getByRole('button', { name: /Switch to (light|dark) theme/ })).toBeTruthy();
  });

  it('says a 404 link is no longer available, without saying why', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });
    renderAt('tok-dead');
    expect(await screen.findByText('This link is no longer available.')).toBeTruthy();
    expect(screen.queryByTestId('weekly-hiring-update')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('offers a safe retry after a network failure without exposing raw transport details', async () => {
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('Internal host failed')).mockResolvedValue(okResponse());
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('weekly-hiring-update')).toBeTruthy();
    expect(screen.queryByText('Internal host failed')).toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('bounds a stalled report request and aborts the old request before retry', async () => {
    jest.useFakeTimers();
    try {
      (global.fetch as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
      renderAt();
      const signal = (global.fetch as jest.Mock).mock.calls[0][1].signal;
      act(() => { jest.advanceTimersByTime(90000); });
      expect(signal.aborted).toBe(true);
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the report out of search results', async () => {
    renderAt();
    await screen.findByTestId('weekly-hiring-update');
    await waitFor(() => {
      const robots = document.head.querySelector('meta[name="robots"]');
      expect(robots?.getAttribute('content')).toBe('noindex, nofollow');
    });
  });
});
