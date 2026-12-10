/**
 * The week drawer behind the Weekly Funnel Activity chart.
 *
 * The contract worth testing is arithmetic, not layout: a section's rows must
 * be the same cohort the chart counted. `collectWeekEvidence` reuses
 * `calculateWeeklyTrends`' own predicates, so these tests run the real engine
 * over one fixture and assert the two agree, week by week.
 *
 * Also covered: a Greenhouse tenant stores no candidate names, so the row
 * label is "Application <id>" — an id, not personal data, and therefore not
 * masked even with masking on.
 */

import React from 'react';
import { cleanup, render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { OverviewTabV2 } from '../OverviewTabV2';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { calculateWeeklyTrends, collectWeekEvidence } from '../../../services/metricsEngine';
import type { InterviewStagesRecorded } from '../../../services/interviewCalendarService';
import { DEFAULT_CONFIG, type DashboardConfig } from '../../../types/config';
import {
  Candidate,
  CandidateDisposition,
  CandidateSource,
  EventType,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
  UserRole,
} from '../../../types';
import type { Event, Requisition, User } from '../../../types/entities';
import type { MetricFilters, RecruiterSummary } from '../../../types/metrics';

jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));

jest.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count, estimateSize }: any) => ({
    getTotalSize: () => count * estimateSize(),
    getVirtualItems: () => Array.from({ length: count }, (_unused, index) => ({
      index, key: index, start: index * estimateSize(),
      end: (index + 1) * estimateSize(), size: estimateSize(),
    })),
    measureElement: () => {},
  }),
}));

jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  ComposedChart: ({ children }: any) => <div>{children}</div>,
  Area: ({ dataKey }: any) => <div data-testid={`area-${dataKey}`} />,
  Line: ({ dataKey }: any) => <div data-testid={`line-${dataKey}`} />,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  Legend: () => null,
}));

jest.mock('../../../services', () => ({
  exportRecruiterSummaryCSV: jest.fn(),
  calculatePipelineHealth: jest.fn(() => null),
  generateHistoricalBenchmarks: jest.fn(() => null),
}));

jest.mock('../../../hooks/useMetricConfidence', () => ({
  useMetricConfidence: () => new Map(),
  useMetricConfidenceCaveats: () => new Map(),
}));

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');

// ---------------------------------------------------------------------------
// Fixture: one req, one week that carries every series.
// Local-time constructors throughout — startOfWeek is local, and a UTC literal
// would slide into the previous week west of Greenwich.
// ---------------------------------------------------------------------------

const d = (month: number, day: number) => new Date(2026, month, day, 12, 0, 0);

const REQ: Requisition = {
  req_id: 'r1',
  req_number: 'JR-1',
  req_title: 'Build Engineer',
  function: 'Engineering',
  job_family: 'Software',
  level: 'IC3',
  location_type: LocationType.Remote,
  location_region: LocationRegion.AMER,
  location_city: null,
  comp_band_min: null,
  comp_band_max: null,
  opened_at: d(3, 1),
  closed_at: null,
  status: RequisitionStatus.Open,
  hiring_manager_id: 'u-hm',
  recruiter_id: 'u-rec',
  business_unit: null,
  headcount_type: HeadcountType.New,
  priority: null,
  target_start_date: null,
  candidate_slate_required: false,
  search_firm_used: false,
};

const USERS: User[] = [
  { user_id: 'u-rec', name: 'Ada Lovelace', role: UserRole.Recruiter, team: null } as User,
  { user_id: 'u-hm', name: 'Grace Hopper', role: UserRole.HiringManager, team: null } as User,
];

function candidate(overrides: Partial<Candidate>): Candidate {
  return {
    candidate_id: 'gh-app-1',
    name: null,
    req_id: 'r1',
    source: CandidateSource.Inbound,
    applied_at: null,
    first_contacted_at: null,
    current_stage: 'SCREEN',
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

// The week of Monday May 11 – Sunday May 17, 2026.
const CANDIDATES: Candidate[] = [
  // Withdrawals: two with a recorded reason, one without.
  candidate({
    candidate_id: 'gh-app-111', ats_candidate_id: '999',
    disposition: CandidateDisposition.Withdrawn,
    withdrawn_at: d(4, 12), rejection_reason: 'Accepted other offer',
  }),
  candidate({
    candidate_id: 'gh-app-112', ats_candidate_id: '888', name: 'Alan Turing',
    disposition: CandidateDisposition.Withdrawn,
    withdrawn_at: d(4, 13), rejection_reason: 'Accepted other offer',
  }),
  candidate({
    candidate_id: 'gh-app-113', ats_candidate_id: null,
    disposition: CandidateDisposition.Withdrawn,
    withdrawn_at: d(4, 14), rejection_reason: null,
  }),
  // A withdrawal on an unknown date: it belongs to no week, so no row anywhere.
  candidate({
    candidate_id: 'gh-app-114',
    disposition: CandidateDisposition.Withdrawn,
    withdrawn_at: null, rejection_reason: 'No Call No Show',
  }),
  // A hire and an offer in the same week.
  candidate({
    candidate_id: 'gh-app-121', ats_candidate_id: '777',
    disposition: CandidateDisposition.Hired, is_hire: true,
    hired_at: d(4, 13), offer_extended_at: d(4, 11), offer_accepted_at: d(4, 12),
    current_stage: 'HIRED',
  }),
  // Applicants across two reqs' worth of rows on the one req we have.
  candidate({ candidate_id: 'gh-app-131', applied_at: d(4, 11) }),
  candidate({ candidate_id: 'gh-app-132', applied_at: d(4, 12) }),
];

const EVENTS: Event[] = [
  {
    event_id: 'e1', candidate_id: 'gh-app-131', req_id: 'r1',
    event_type: EventType.STAGE_CHANGE, from_stage: 'APPLIED', to_stage: 'SCREEN',
    actor_user_id: 'u-rec', event_at: d(4, 12), metadata_json: null,
  },
  // The screen Greenhouse marked complete: the one screen held this week.
  // gh-app-132 below only moved into Screen, so it is not a screen held.
  {
    event_id: 'e2', candidate_id: 'gh-app-131', req_id: 'r1',
    event_type: EventType.SCREEN_COMPLETED, from_stage: null, to_stage: 'SCREEN',
    actor_user_id: 'u-rec', event_at: d(4, 13), metadata_json: null,
  },
  {
    event_id: 'e3', candidate_id: 'gh-app-132', req_id: 'r1',
    event_type: EventType.STAGE_CHANGE, from_stage: 'APPLIED', to_stage: 'SCREEN',
    actor_user_id: 'u-rec', event_at: d(4, 14), metadata_json: null,
  },
];

const FILTERS: MetricFilters = {
  dateRange: { startDate: d(4, 3), endDate: d(4, 30) },
  useWeighted: false,
  normalizeByLoad: false,
};

const WEEKLY_TRENDS = calculateWeeklyTrends(CANDIDATES, EVENTS, [REQ], FILTERS);
const TARGET_WEEK = WEEKLY_TRENDS.find(w => w.withdrawals > 0)!;

const SUMMARY = {
  recruiterId: 'u-rec',
  recruiterName: 'Ada Lovelace',
  team: null,
  outcomes: { hires: 1, offersExtended: 1, offersAccepted: 1, offerAcceptanceRate: 1, timeToFillMedian: 40 },
  executionVolume: {
    outreachSent: null, screensCompleted: 2, submittalsToHM: 0,
    interviewLoopsScheduled: 0, followUpVelocityMedian: null,
  },
  weighted: { weightedHires: 1, weightedOffers: 1, offerMultiplier: 0.5, complexityScores: [] },
  aging: { openReqCount: 1, agingBuckets: [], stalledReqs: { count: 0, threshold: 14, reqIds: [] } },
  productivityIndex: 1,
  activeReqLoad: 1,
} as unknown as RecruiterSummary;

// The same weeks from data with no interview records at all (a CSV from an
// ATS that exports none): the held series are unknown, not zero.
const STAGE_ONLY_EVENTS = EVENTS.filter(e => e.event_type === EventType.STAGE_CHANGE);
const STAGE_ONLY_TRENDS = calculateWeeklyTrends(CANDIDATES, STAGE_ONLY_EVENTS, [REQ], FILTERS);

function renderOverview(data: {
  events: Event[];
  weeklyTrends: typeof WEEKLY_TRENDS;
  /** The provider's answer over the data before the source filter. */
  interviewStages?: InterviewStagesRecorded;
  weeklyTrendsAsOf?: Date | null;
  config?: DashboardConfig;
} = { events: EVENTS, weeklyTrends: WEEKLY_TRENDS }) {
  useDashboard.mockReturnValue({
    interviewStages: data.interviewStages,
    state: {
      dataStore: {
        requisitions: [REQ],
        candidates: CANDIDATES,
        events: data.events,
        users: USERS,
        config: data.config ?? DEFAULT_CONFIG,
        lastImportAt: d(4, 30),
      },
      filters: FILTERS,
      hmFriction: [],
      weeklyTrends: data.weeklyTrends,
      weeklyTrendsAsOf: data.weeklyTrendsAsOf ?? null,
      overview: {
        totalHires: 1, totalWeightedHires: 1, totalOffers: 1, totalOfferAcceptanceRate: 1,
        medianTTF: 40, medianHMDecisionLatency: null, stalledReqCount: 0,
        recruiterSummaries: [SUMMARY],
        dataDateRange: {
          earliestHire: null, latestHire: null, earliestOffer: null,
          latestOffer: null, allTimeHires: 1, allTimeOffers: 1,
        },
      },
    },
    updateConfig: jest.fn(),
  });
  return render(
    <MemoryRouter>
      <DataMaskingProvider>
        <OverviewTabV2 />
      </DataMaskingProvider>
    </MemoryRouter>
  );
}

/** Open the drawer on the week that carries the withdrawals. */
function openTargetWeek() {
  const label = TARGET_WEEK.weekStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  // Clicking the chart opens a week; the keyboard path is a visually hidden
  // button per week, and that is what a test can reach.
  fireEvent.click(screen.getByRole('button', { name: `Open week of ${label}` }));
}

beforeEach(() => {
  try { window.localStorage.clear(); } catch { /* ignore */ }
});

describe('collectWeekEvidence — same cohort as the chart', () => {
  it('returns exactly the rows each weekly count counted', () => {
    for (const week of WEEKLY_TRENDS) {
      const evidence = collectWeekEvidence(CANDIDATES, EVENTS, [REQ], USERS, FILTERS, week.weekStart);
      expect(evidence.withdrawals.length).toBe(week.withdrawals);
      expect(evidence.offerDeclines.length).toBe(week.offerDeclines);
      expect(evidence.applicants.length).toBe(week.applicants);
      expect(evidence.offers.length).toBe(week.offers);
      expect(evidence.hires.length).toBe(week.hires);
      expect(evidence.screens.length).toBe(week.screens);
      // The fixture records screens only: HM screens and onsites are unknown
      // on the chart, and the drawer has no rows to list for them.
      expect(week.submissions).toBeNull();
      expect(week.onsites).toBeNull();
      expect(evidence.interviewStages).toEqual({ SCREEN: true, HM_SCREEN: false, ONSITE: false });
      expect(evidence.submissions).toEqual([]);
      expect(evidence.onsites).toEqual([]);
    }
  });

  it('credits one held screen to one entry: a re-entry closes the earlier entry\'s window', () => {
    // In Screen on the 13th, out to HM screen on the 14th, back in Screen on
    // the 15th, one screen held on the 16th: two entries, one screen, and
    // it answers for the second entry only.
    const reentry: Event[] = [
      { event_id: 'r1', candidate_id: 'gh-app-131', req_id: 'r1', event_type: EventType.STAGE_CHANGE, from_stage: 'APPLIED', to_stage: 'SCREEN', actor_user_id: 'u-rec', event_at: d(4, 13), metadata_json: null },
      { event_id: 'r2', candidate_id: 'gh-app-131', req_id: 'r1', event_type: EventType.STAGE_CHANGE, from_stage: 'SCREEN', to_stage: 'HM_SCREEN', actor_user_id: 'u-rec', event_at: d(4, 14), metadata_json: null },
      { event_id: 'r3', candidate_id: 'gh-app-131', req_id: 'r1', event_type: EventType.STAGE_CHANGE, from_stage: 'HM_SCREEN', to_stage: 'SCREEN', actor_user_id: 'u-rec', event_at: d(4, 15), metadata_json: null },
      { event_id: 'r4', candidate_id: 'gh-app-131', req_id: 'r1', event_type: EventType.SCREEN_COMPLETED, from_stage: null, to_stage: 'SCREEN', actor_user_id: 'u-rec', event_at: d(4, 16), metadata_json: null },
    ];
    const week = collectWeekEvidence(CANDIDATES, reentry, [REQ], USERS, FILTERS, d(4, 13));
    expect(week.screensEntered).toHaveLength(2);
    expect(week.screensEnteredHeld).toHaveLength(1);
    expect(week.screensEnteredHeld[0].at).toEqual(d(4, 16));
  });

  it('leaves a withdrawal with no recorded date out of every week', () => {
    const listed = WEEKLY_TRENDS.flatMap(w =>
      collectWeekEvidence(CANDIDATES, EVENTS, [REQ], USERS, FILTERS, w.weekStart).withdrawals);
    expect(listed.some(r => r.candidateId === 'gh-app-114')).toBe(false);
  });
});

describe('Weekly Funnel Activity — week drawer', () => {
  it('opens on the picked week and titles it with the week span', () => {
    renderOverview();
    openTargetWeek();

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('Week of May 11 – May 17')).toBeTruthy();
  });

  it('groups withdrawal reasons, and the groups sum to the chart value', () => {
    renderOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Withdrawals' }));
    openTargetWeek();

    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(`Withdrawals (${TARGET_WEEK.withdrawals})`)).toBeTruthy();

    // The reason line reports what the ATS recorded; "Not recorded" is a real
    // answer about the data, never a guess at the reason. The reasons are
    // the picture above the table, one bar each.
    const picture = screen.getByRole('dialog').querySelector('[data-rows-at-glance]') as HTMLElement;
    const bars = within(picture.querySelector('ul') as HTMLElement).getAllByRole('button').map(b => b.getAttribute('aria-label') ?? '');
    expect(bars.map(b => b.split(':')[0])).toEqual(['Accepted other offer', 'Not recorded']);
    const total = bars.reduce((n, b) => n + Number(/: (\d+) of/.exec(b)?.[1] ?? 0), 0);
    expect(total).toBe(TARGET_WEEK.withdrawals);
  });

  it('does not mask an application id — it is an id, not a name', () => {
    window.localStorage.setItem('dataMaskingEnabled', 'true');
    renderOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Withdrawals' }));
    openTargetWeek();

    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Application 111')).toBeTruthy();
    // A real ATS name IS personal data, so masking replaces it.
    expect(dialog.queryByText('Alan Turing')).toBeNull();
  });

  it('links a row back to its Greenhouse application', () => {
    renderOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Withdrawals' }));
    openTargetWeek();

    const dialog = within(screen.getByRole('dialog'));
    const link = dialog.getByRole('link', { name: 'Open Application 111 in Greenhouse' });
    expect(link.getAttribute('href')).toBe('https://app.greenhouse.io/people/999?application_id=111');
    // No person id means no guessed link.
    expect(dialog.queryByRole('link', { name: 'Open Application 113 in Greenhouse' })).toBeNull();
  });

  it('summarises the high-volume series by req instead of by candidate', () => {
    renderOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Applicants' }));
    openTargetWeek();

    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(`Applicants (${TARGET_WEEK.applicants})`)).toBeTruthy();
    expect(dialog.getByText(/candidates across 1 reqs/)).toBeTruthy();
    // Offers and Hires are on by default, so the req label appears in their
    // tables too — the summary just has to carry it as well.
    expect(dialog.getAllByText('JR-1 · Build Engineer').length).toBeGreaterThan(0);
  });

  it('lists the screens held that week, one row per visit, dated when held', () => {
    renderOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }));
    openTargetWeek();

    const dialog = within(screen.getByRole('dialog'));
    // gh-app-132 only moved into Screen; gh-app-131's screen was completed.
    expect(TARGET_WEEK.screens).toBe(1);
    expect(dialog.getByText(`Screens held (${TARGET_WEEK.screens})`)).toBeTruthy();
    expect(dialog.getAllByText('Held on').length).toBeGreaterThan(0);
    expect(dialog.getAllByText('Recruiter screen · Completed').length).toBeGreaterThan(0);
  });

  it('shows entered beside held: the entrants, those of them held so far, and the screens held', () => {
    renderOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }));
    openTargetWeek();

    const dialog = within(screen.getByRole('dialog'));
    // Both moved into Screen this week; only gh-app-131's screen was held since.
    expect(TARGET_WEEK.screensEntered).toBe(2);
    expect(dialog.getByText('Entered screen (2)')).toBeTruthy();
    expect(dialog.getByText('Of the 2 who entered, held a screen so far (1)')).toBeTruthy();
    expect(dialog.getByText(`Screens held (${TARGET_WEEK.screens})`)).toBeTruthy();
    expect(dialog.getAllByText('Entered on').length).toBeGreaterThan(0);
    // The so-far rows are exactly the entrants with a screen held since.
    const week = collectWeekEvidence(CANDIDATES, EVENTS, [REQ], USERS, FILTERS, TARGET_WEEK.weekStart);
    expect(week.screensEnteredHeld.map(r => r.candidateId)).toEqual(['gh-app-131']);
    expect(week.screensEntered.map(r => r.candidateId).sort()).toEqual(['gh-app-131', 'gh-app-132']);
  });

  it('Held lists only the screens held; Entered lists only the entrants', () => {
    renderOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }));
    fireEvent.click(screen.getByRole('button', { name: 'Held' }));
    openTargetWeek();
    let dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByText(/Entered screen/)).toBeNull();
    expect(dialog.getByText(`Screens held (${TARGET_WEEK.screens})`)).toBeTruthy();
    cleanup();

    renderOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }));
    fireEvent.click(screen.getByRole('button', { name: 'Entered' }));
    openTargetWeek();
    dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Entered screen (2)')).toBeTruthy();
    expect(dialog.queryByText(/Screens held \(/)).toBeNull();
    // Entered mode says nothing about held, the so-far line included.
    expect(dialog.queryByText(/who entered, held/)).toBeNull();
  });

  it('keeps entered counts when held is unknown, and says nothing about held in Entered mode', () => {
    expect(STAGE_ONLY_TRENDS.find(w => w.weekStart.getTime() === TARGET_WEEK.weekStart.getTime())).toMatchObject({ screens: null, screensEntered: 2 });
    renderOverview({ events: STAGE_ONLY_EVENTS, weeklyTrends: STAGE_ONLY_TRENDS });
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }));
    fireEvent.click(screen.getByRole('button', { name: 'Entered' }));
    expect(screen.queryByText(/are unknown/)).toBeNull();
    openTargetWeek();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Entered screen (2)')).toBeTruthy();
    // Held is unknown here, so there is no so-far line to draw, and the
    // drawer's note does not bring held up either.
    expect(dialog.queryByText(/who entered, held/)).toBeNull();
    expect(dialog.queryByText(/are unknown/)).toBeNull();
  });

  it('says held screens are unknown, not zero, when the data has no interview records', () => {
    renderOverview({ events: STAGE_ONLY_EVENTS, weeklyTrends: STAGE_ONLY_TRENDS });
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }));
    expect(screen.getByText('Screens held are unknown: this data has no recruiter screen interviews.')).toBeTruthy();

    openTargetWeek();
    const dialog = within(screen.getByRole('dialog'));
    // No "Screens held (0)" section: the drawer says why instead.
    expect(dialog.queryByText(/Screens held \(/)).toBeNull();
    expect(dialog.getByText(/Screens held are unknown: this data has no recruiter screen interviews/)).toBeTruthy();
  });

  it('names only the unknown series: screens are counted while HM screens are unknown', () => {
    // The fixture records screens and no HM screen interview.
    renderOverview();
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }));
    fireEvent.click(screen.getByRole('button', { name: 'HM screens' }));
    expect(screen.getByText('HM screens held are unknown: this data has no HM screen interviews.')).toBeTruthy();
    expect(screen.queryByText(/Screens held are unknown/)).toBeNull();

    openTargetWeek();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(`Screens held (${TARGET_WEEK.screens})`)).toBeTruthy();
    expect(dialog.queryByText(/HM screens held \(/)).toBeNull();
    expect(dialog.getByText(/HM screens held are unknown: this data has no HM screen interviews/)).toBeTruthy();
  });

  it('lists 0 screens held, not unknown, when the unfiltered data records screens this slice has none of', () => {
    // A source filter left a channel with no interview rows; the provider
    // asked the data before the filter, which records all three stages.
    const recorded = { SCREEN: true, HM_SCREEN: true, ONSITE: true };
    const trends = calculateWeeklyTrends(CANDIDATES, STAGE_ONLY_EVENTS, [REQ], FILTERS, undefined, undefined, { interviewStages: recorded });
    renderOverview({ events: STAGE_ONLY_EVENTS, weeklyTrends: trends, interviewStages: recorded });
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }));
    expect(screen.queryByText(/are unknown/)).toBeNull();

    openTargetWeek();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Screens held (0)')).toBeTruthy();
    expect(dialog.queryByText(/are unknown/)).toBeNull();
  });

  it('re-derives the week at the clock the chart was worked out with, not at the click', () => {
    // Worked out on Wednesday noon. A booked screen that started two hours
    // later, with a scorecard filed after it, was not held at that clock; at
    // the click it would be, and the drawer would list a row the point never
    // counted.
    const computedAt = d(4, 13);
    const slotStart = new Date(computedAt.getTime() + 2 * 3600000);
    const events: Event[] = [
      ...EVENTS,
      {
        event_id: 'e-booked', candidate_id: 'gh-app-132', req_id: 'r1',
        event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: 'SCREEN',
        actor_user_id: 'u-rec', event_at: slotStart,
        metadata_json: JSON.stringify({ interviewer_ids: ['u-rec'], gh_interview_id: 5, started_at: slotStart.toISOString() }),
      },
      {
        event_id: 'e-card', candidate_id: 'gh-app-132', req_id: 'r1',
        event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: null,
        actor_user_id: 'u-rec', event_at: new Date(slotStart.getTime() + 3600000),
        metadata_json: JSON.stringify({ interviewer_id: 'u-rec', gh_interview_id: 5 }),
      },
    ];
    const trends = calculateWeeklyTrends(CANDIDATES, events, [REQ], FILTERS, undefined, undefined, { now: computedAt });
    const week = trends.find(w => w.weekStart.getTime() === TARGET_WEEK.weekStart.getTime())!;
    expect(week.screens).toBe(1);
    // The same rows at a later clock hold the booked screen too.
    expect(calculateWeeklyTrends(CANDIDATES, [...events], [REQ], FILTERS).find(w => w.weekStart.getTime() === week.weekStart.getTime())!.screens).toBe(2);

    renderOverview({ events, weeklyTrends: trends, weeklyTrendsAsOf: computedAt });
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }));
    openTargetWeek();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Screens held (1)')).toBeTruthy();
  });

  it('lists an interview recorded by scorecard alone with its words, and leaves it out when the org switch is off', () => {
    // gh-app-132 was moved into Screen and never booked; the interviewer
    // filed a scorecard naming Thursday as the day. One more screen held.
    const card: Event = {
      event_id: 'e-card-only', candidate_id: 'gh-app-132', req_id: 'r1',
      event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: 'SCREEN',
      actor_user_id: 'u-hm', event_at: d(4, 15),
      metadata_json: JSON.stringify({ interviewer_id: 'u-hm', gh_interview_id: 9, interview_name: 'Recruiter Screen', interviewed_at: d(4, 14).toISOString() }),
    };
    // The kit was booked on a role not loaded here (placed at no stage,
    // cancelled): a card for a kit never booked anywhere is a review step.
    const kitBooked: Event = {
      event_id: 'kit-booked', candidate_id: 'cand-elsewhere', req_id: 'r-elsewhere', event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: null,
      actor_user_id: 'u-coordinator', event_at: new Date('2026-01-05T17:00:00Z'),
      metadata_json: JSON.stringify({ interview_name: 'Recruiter Screen', cancelled_at: '2026-01-04T17:00:00Z' }),
    };
    const events = [...EVENTS, card, kitBooked];
    const weekOf = (trends: typeof WEEKLY_TRENDS) => trends.find(w => w.weekStart.getTime() === TARGET_WEEK.weekStart.getTime())!;
    const on = calculateWeeklyTrends(CANDIDATES, events, [REQ], FILTERS);
    expect(weekOf(on).screens).toBe(2);

    renderOverview({ events, weeklyTrends: on });
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }));
    openTargetWeek();
    let dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Screens held (2)')).toBeTruthy();
    expect(dialog.getAllByText(/Recorded by scorecard, not scheduled in Greenhouse/).length).toBeGreaterThan(0);
    cleanup();

    // The switch off: the chart and its drawer agree the card is not a screen held.
    const off = calculateWeeklyTrends(CANDIDATES, events, [REQ], FILTERS, undefined, undefined, { countScorecardOnlyInterviews: false });
    expect(weekOf(off).screens).toBe(1);
    renderOverview({ events, weeklyTrends: off, config: { ...DEFAULT_CONFIG, countScorecardOnlyInterviews: false } });
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }));
    openTargetWeek();
    dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Screens held (1)')).toBeTruthy();
    expect(dialog.queryByText(/Recorded by scorecard/)).toBeNull();
  });

  it('keeps the evidence while closing, then removes the drawer', async () => {
    renderOverview();
    openTargetWeek();

    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(screen.getByRole('dialog').className).toContain('translate-x-full');
    expect(screen.getByRole('dialog').textContent).toContain('Offers');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
