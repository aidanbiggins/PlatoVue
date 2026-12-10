// Recruiter Detail, all-recruiters mode: the charts must obey the master filters.
//
// Regression. With no recruiter selected, activityRecruiterCandidates returned
// the whole `candidates` array and activityRecruiterEvents the whole `events`
// array, so Weekly Activity Volume and Productivity Trend were computed over
// the entire dataset while the KPI strip above them was filtered. Filtering to
// one hiring manager with 4 open reqs and no hires still drew 7 hires, 138
// screens and 183 submittals for the week — two cohorts in one view.

import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { format } from 'date-fns';

import { RecruiterDetailTabV2 } from '../RecruiterDetailTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters, RecruiterSummary } from '../../../types/metrics';
import type { Candidate, Event, Requisition } from '../../../types/entities';
import {
  CandidateDisposition,
  CanonicalStage,
  EventType,
  RequisitionStatus,
} from '../../../types/entities';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');
const WINDOW_START = new Date(NOW.getTime() - 60 * DAY);
const IN_WINDOW = new Date(NOW.getTime() - 20 * DAY);

// Person names on this screen go through the masking provider; these tests
// assert on the real names, so masking is a pass-through here.
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));

jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../../../services', () => ({ exportReqListCSV: jest.fn() }));

// The drawers the charts open, read back here.
const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({
  ...jest.requireActual('../evidence'),
  useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: () => {} }),
}));

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');

function makeReq(overrides: Partial<Requisition>): Requisition {
  return {
    req_id: 'R1',
    req_title: 'Process Engineer',
    function: 'Engineering',
    job_family: 'Software',
    level: 'L4',
    location_type: 'Onsite' as Requisition['location_type'],
    location_region: 'Americas',
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: WINDOW_START,
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'hm_busy',
    recruiter_id: 'rec_1',
    business_unit: 'ALPHA',
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<Candidate>): Candidate {
  return {
    candidate_id: 'C1',
    name: null,
    req_id: 'R-BUSY',
    source: 'Referral',
    applied_at: WINDOW_START,
    first_contacted_at: null,
    current_stage: CanonicalStage.SCREEN,
    current_stage_entered_at: IN_WINDOW,
    disposition: CandidateDisposition.InProcess,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  } as Candidate;
}

function makeEvent(overrides: Partial<Event>): Event {
  return {
    event_id: 'E1',
    candidate_id: 'C1',
    req_id: 'R-BUSY',
    event_type: EventType.SCREEN_COMPLETED,
    from_stage: null,
    to_stage: CanonicalStage.SCREEN,
    actor_user_id: 'rec_1',
    event_at: IN_WINDOW,
    metadata_json: null,
  };
}

// hm_busy owns the req with all the activity. hm_quiet owns a req with no
// candidates and no events at all.
const requisitions: Requisition[] = [
  makeReq({ req_id: 'R-BUSY', hiring_manager_id: 'hm_busy' }),
  makeReq({ req_id: 'R-QUIET', hiring_manager_id: 'hm_quiet' }),
];

const candidates: Candidate[] = [
  makeCandidate({ candidate_id: 'C1', req_id: 'R-BUSY' }),
  makeCandidate({ candidate_id: 'C2', req_id: 'R-BUSY' }),
];

const events: Event[] = [
  makeEvent({ event_id: 'E1', candidate_id: 'C1' }),
  makeEvent({ event_id: 'E2', candidate_id: 'C2' }),
];

/**
 * The engine's row. Its screens held are worked out by the metrics run under
 * the master filters, so a filter that leaves out R-BUSY leaves them out too.
 */
function makeSummary(screened: string[] = ['C1', 'C2']): RecruiterSummary {
  const conversion = {
    entered: 0,
    converted: 0,
    rate: null,
    fromStage: CanonicalStage.SCREEN,
    toStage: CanonicalStage.HM_SCREEN,
  } as RecruiterSummary['funnelConversion']['screenToHmScreen'];
  return {
    recruiterId: 'rec_1',
    recruiterName: 'Ada Recruiter',
    team: null,
    outcomes: {
      hires: 0,
      offersExtended: 0,
      offersAccepted: 0,
      offerAcceptanceRate: null,
      timeToFillMedian: null,
    },
    executionVolume: {
      outreachSent: null,
      screensCompleted: screened.length,
      submittalsToHM: 0,
      interviewLoopsScheduled: 0,
      followUpVelocityMedian: null,
      screenYield: {
        screens: screened.length, matured: 0, advanced: 0, pending: screened.length, advanceRate: null, maturityDays: 10,
        medianScreenMinutes: null, hoursPerAdvance: null,
        advancedScreens: [], missedScreens: [],
        pendingScreens: screened.map(id => ({ candidateId: id, at: IN_WINDOW, reason: 'Recorded interviewer · 30 min booked slot', eventId: `${id}|SCREEN` })),
      },
    },
    funnelConversion: {
      screenToHmScreen: { ...conversion },
      hmScreenToOnsite: { ...conversion },
      onsiteToOffer: { ...conversion },
      offerToHired: { ...conversion },
    },
    aging: {
      openReqCount: 2,
      agingBuckets: [],
      stalledReqs: { count: 0, threshold: 30, reqIds: [] },
    },
    weighted: {
      weightedHires: 0,
      weightedOffers: 0,
      offerMultiplier: 1,
      complexityScores: [],
    },
    timeAttribution: {
      recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
      hmControlledTime: { feedbackLatency: null, decisionLatency: null },
      opsControlledTime: { offerApprovalLatency: null, available: false },
    },
    productivityIndex: 0,
    activeReqLoad: 2,
  } as RecruiterSummary;
}

function renderWithFilters(overrides: Partial<MetricFilters>) {
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions,
        candidates,
        events,
        users: [],
        config: DEFAULT_CONFIG,
        lastImportAt: NOW,
      },
      filters: {
        dateRange: { startDate: WINDOW_START, endDate: NOW },
        useWeighted: false,
        normalizeByLoad: false,
        ...overrides,
      } as MetricFilters,
      overview: { recruiterSummaries: [makeSummary(overrides.hiringManagerIds?.includes('hm_quiet') ? [] : ['C1', 'C2'])] },
      selectedRecruiterId: null,
    },
  });
  return render(<MemoryRouter><RecruiterDetailTabV2 /></MemoryRouter>);
}

const NO_ACTIVITY = /No screens held, HM screen entries or hires in this window/;

describe('Recruiter Detail weekly activity in all-recruiters mode', () => {
  it('charts the activity when no filter excludes it', async () => {
    renderWithFilters({});
    await waitFor(() => {
      expect(screen.queryByText(NO_ACTIVITY)).toBeNull();
    });
  });

  it('is empty when the HM filter leaves reqs with no events', async () => {
    renderWithFilters({ hiringManagerIds: ['hm_quiet'] });
    await waitFor(() => {
      expect(screen.getByText(NO_ACTIVITY)).toBeTruthy();
    });
  });

  it('labels the Weekly Activity Volume chart with the selected date range', async () => {
    // The chart honours filters.dateRange, so a fixed "Last 12 Weeks" subtitle
    // described a window the bars were not drawn over.
    renderWithFilters({});
    const expected = `${format(WINDOW_START, 'MMM d, yyyy')} \u2013 ${format(NOW, 'MMM d, yyyy')}`;
    await waitFor(() => {
      expect(screen.getByText(expected)).toBeTruthy();
    });
  });

  it('falls back to the 12-week label when no date range is set', async () => {
    renderWithFilters({ dateRange: undefined as unknown as MetricFilters['dateRange'] });
    await waitFor(() => {
      expect(screen.getByText('Last 12 weeks')).toBeTruthy();
    });
  });
});

describe('what the Recruiter page calls its numbers', () => {
  it('names the HM screen series by what it counts: entries, not held HM screens', async () => {
    // Productivity's "HM screens" are held interviews; this series is every
    // candidate who entered the stage, the Overview chart's "Entered HM screen".
    mockOpenEvidence.mockClear();
    renderWithFilters({});
    await waitFor(() => expect(screen.queryByText(NO_ACTIVITY)).toBeNull());
    const weeks = screen.getByRole('list', { name: 'Open a week of activity' });
    fireEvent.click(within(weeks).getAllByRole('button', { name: /^Open week of / })[0]);
    const request = mockOpenEvidence.mock.calls[0][0];
    // Screens held are the screens the board sat; the other two series are
    // the candidates credited to it. The line names both rules.
    expect(request.description).toContain('Screens held: screens the recruiters on the board sat');
    expect(request.description).toContain('Entered HM screen and Hires: candidates credited to the recruiters on the board');
    expect(request.sections.map((s: { label: string }) => s.label)).toEqual(['Screens held', 'Entered HM screen', 'Hires']);
    expect(document.body.textContent).not.toContain('Submittals to HM');
  });

  it('says in its help that outcomes follow the credited recruiter and req counts follow ownership', async () => {
    // The Hires tile says "Credited to this recruiter"; the help said "owned by".
    renderWithFilters({});
    fireEvent.click(await screen.findByRole('button', { name: 'Show help' }));
    expect(screen.getByText(/credited to the recruiter on the application \(else the req's owner\)/)).toBeTruthy();
    expect(screen.getByText(/the reqs this recruiter owns/)).toBeTruthy();
    expect(screen.queryByText(/tied to requisitions owned by each recruiter/)).toBeNull();
  });
});
