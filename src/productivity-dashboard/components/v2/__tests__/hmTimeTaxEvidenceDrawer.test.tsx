// The evidence drawer is the answer to "why is this HM adding a 23% time tax?".
// It has to show the formula with this manager's real numbers, the candidates
// behind each wait, and an em dash wherever an input was never measured.

import React from 'react';
import { subDays } from 'date-fns';
import { act, render, screen, within, fireEvent, waitFor } from '@testing-library/react';

import { HMTimeTaxEvidenceDrawer } from '../hm-friction/HMTimeTaxEvidenceDrawer';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CanonicalStage } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';
import type { HiringManagerFriction, HMWaitObservation } from '../../../types/metrics';

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useMask: jest.fn() }));
// Candidate rows carry no name (candidate names design, D8): the drawer's
// <CandidateLabel> resolves the visible rows through the protected store when
// the signed-in account holds the grant.
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: jest.fn(),
  organizationHasCandidateNames: jest.fn(),
}));

const { useDashboard } = require('../../../hooks/useDashboardContext');
const { useMask } = require('../../../contexts/DataMaskingContext');
const { useAuth } = require('../../../../contexts/AuthContext');
const { resolveCandidateNames, organizationHasCandidateNames } = require('../../../services/candidateNamesService');

const ORG = '10000000-0000-0000-0000-000000000001';
/** A demo-shaped id prints as "Candidate 7" when no name is on record; the store may hold one. */
const CSV_CANDIDATE = 'cand_fixture_7';
const CSV_NAME = 'Dana Carver';

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'R1',
    req_number: 'JR1234',
    req_title: 'Process Engineer',
    function: 'Engineering',
    job_family: 'Software',
    level: 'L4',
    location_type: 'Onsite',
    location_region: 'Americas',
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date('2025-01-01'),
    closed_at: null,
    status: 'Open',
    hiring_manager_id: 'hm_beta',
    recruiter_id: 'rec_1',
    business_unit: 'ALPHA',
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  } as Requisition;
}

function makeCandidate(overrides: Partial<Candidate>): Candidate {
  return {
    candidate_id: 'c1',
    req_id: 'R1',
    source: 'Other',
    applied_at: null,
    first_contacted_at: null,
    current_stage: 'ONSITE',
    current_stage_entered_at: null,
    disposition: 'Active',
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  } as Candidate;
}

function wait(o: Partial<HMWaitObservation> & Pick<HMWaitObservation, 'candidateId' | 'kind' | 'hours'>): HMWaitObservation {
  return {
    reqId: 'R1',
    startedAt: new Date('2025-06-10T09:00:00Z'),
    endedAt: new Date('2025-06-12T09:00:00Z'),
    stage: CanonicalStage.ONSITE,
    ...o,
  } as HMWaitObservation;
}

function makeHM(overrides: Partial<HiringManagerFriction> = {}): HiringManagerFriction {
  return {
    hmId: 'hm_beta',
    hmName: 'Hiring Manager Beta',
    reqsInRange: 2,
    feedbackLatencyMedian: 72,      // 3.0d
    decisionLatencyMedian: 120,     // 5.0d
    decisionSampleSize: 2,
    feedbackSampleSize: 2,
    openDecisions: { count: 1, medianWaitDays: 30, maxWaitDays: 30 },
    missingFeedback: { count: 0, ofInterviews: 2, medianDaysOverdue: null },
    offerAcceptanceRate: 0.5,
    hmWeight: 1.1,
    loopCount: 3,
    composition: {
      activeTimeHours: 576,          // 24d of active stages; cycle = 24 + 3 + 5 = 32d
      feedbackLatencyHours: 72,
      decisionLatencyHours: 120,
      totalLatencyHours: 192,
      timeTaxPercent: 25,   // 192h wait / 768h cycle
      stageBreakdown: {
        sourcingHours: 144,
        screeningHours: 144,
        hmReviewHours: 144,
        interviewHours: 144,
        feedbackHours: 72,
        decisionHours: 120,
      },
    },
    evidence: {
      feedbackWaits: [
        wait({ candidateId: 'gh-app-10000001', kind: 'feedback', hours: 48 }),
        wait({ candidateId: CSV_CANDIDATE, kind: 'feedback', hours: 96 }),
      ],
      decisionWaits: [
        wait({ candidateId: CSV_CANDIDATE, kind: 'decision', hours: 120 }),
      ],
      openDecisions: [
        // Waiting since 30 dates ago: the list counts calendar days, as the tile does.
        wait({ candidateId: 'gh-app-10000001', kind: 'decision', hours: 30 * 24, startedAt: subDays(new Date(), 30), endedAt: null }),
      ],
      missingFeedback: [],
    },
    ...overrides,
  };
}

/** Render, then let each list's name request settle inside act. */
async function mount(hm: HiringManagerFriction, candidates: Candidate[] = []) {
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: [makeReq()],
        candidates,
        events: [],
        users: [],
        config: DEFAULT_CONFIG,
        lastImportAt: new Date('2025-06-30'),
      },
    },
  });
  const view = render(<HMTimeTaxEvidenceDrawer hm={hm} onClose={() => {}} />);
  await act(async () => {});
  return view;
}

describe('HM time tax evidence drawer', () => {
  beforeEach(() => {
    useMask.mockReturnValue({ mask: (v: string) => `MASKED:${v}`, isMasked: true });
    // A permitted viewer whose store holds one name: the CSV candidate's.
    useAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });
    resolveCandidateNames.mockResolvedValue({ names: new Map([[CSV_CANDIDATE, CSV_NAME]]), status: 'ok' });
    organizationHasCandidateNames.mockResolvedValue(true);
  });

  it('shows the formula with this hiring manager’s real numbers', async () => {
    await mount(makeHM());

    expect(screen.getByText('median 3.0d over 2 scorecards')).toBeTruthy();
    expect(screen.getByText('median 5.0d over 2 decisions')).toBeTruthy();
    expect(screen.getByText('32.0d (sum of stage medians)')).toBeTruthy();
    expect(screen.getByText('(3.0d + 5.0d) / 32.0d = 25%')).toBeTruthy();
  });

  it('renders an em dash and names the missing input when the cycle was never measured', async () => {
    const hm = makeHM({
      stageMoves: { timed: 0, overLimit: 0, underHour: 0 },
      composition: {
        activeTimeHours: null,
        feedbackLatencyHours: 72,
        decisionLatencyHours: 120,
        totalLatencyHours: 192,
        timeTaxPercent: null,
        stageBreakdown: {
          sourcingHours: null,
          screeningHours: null,
          hmReviewHours: null,
          interviewHours: null,
          feedbackHours: 72,
          decisionHours: 120,
        },
      },
    });
    await mount(hm);

    // The formula's cycle line and its result both read "—", never 0%.
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/= 0%/)).toBeNull();
    expect(screen.getByText(/no candidate entered and then left a stage before offer \(lead through final\) in the window, so there is no cycle to divide by/)).toBeTruthy();
  });

  it('says stage moves ran past the 30-day limit instead of claiming there were no stage dates', async () => {
    const hm = makeHM({
      stageMoves: { timed: 0, overLimit: 4, underHour: 0 },
      composition: {
        activeTimeHours: null,
        feedbackLatencyHours: 72,
        decisionLatencyHours: 120,
        totalLatencyHours: 192,
        timeTaxPercent: null,
        stageBreakdown: {
          sourcingHours: null, screeningHours: null, hmReviewHours: null, interviewHours: null,
          feedbackHours: 72, decisionHours: 120,
        },
      },
    });
    await mount(hm);

    expect(screen.getByText(/all 4 moves out of stages before offer came after 30 days or more in the stage, and a stage that long is not timed/)).toBeTruthy();
    expect(screen.queryByText(/no stage timestamps|no stage dates/i)).toBeNull();
  });

  it('names an unmeasured wait as missing and never calls the tax 0%', async () => {
    // A timed cycle, a feedback wait, and no decision on record. The decision
    // wait used to enter the tax as 0 hours.
    const hm = makeHM({
      decisionLatencyMedian: null,
      decisionSampleSize: 0,
      stageMoves: { timed: 4, overLimit: 0, underHour: 0 },
      composition: {
        activeTimeHours: 576,
        feedbackLatencyHours: 72,
        decisionLatencyHours: null,
        totalLatencyHours: null,
        timeTaxPercent: null,
        stageBreakdown: {
          sourcingHours: 144, screeningHours: 144, hmReviewHours: 144, interviewHours: 144,
          feedbackHours: 72, decisionHours: null,
        },
      },
      evidence: {
        feedbackWaits: [wait({ candidateId: 'gh-app-10000001', kind: 'feedback', hours: 72 })],
        decisionWaits: [],
        openDecisions: [],
        missingFeedback: [],
      },
    });
    await mount(hm);

    expect(screen.getByText(/Missing input: no interviewed candidate reached an offer or a rejection\./)).toBeTruthy();
    expect(screen.queryByText(/tax is 0%/)).toBeNull();
    expect(screen.queryByText(/%$/)).toBeNull();
    // A cycle missing its decision step is not the cycle: "—", not 27.0d.
    expect(screen.queryByText(/sum of stage medians/)).toBeNull();
  });

  it('masks a resolved candidate name but never an "Application N" label', async () => {
    await mount(makeHM(), [
      makeCandidate({ candidate_id: CSV_CANDIDATE }),
      makeCandidate({ candidate_id: 'gh-app-10000001', ats_candidate_id: '987' }),
    ]);

    await waitFor(() => expect(screen.getAllByText(`MASKED:${CSV_NAME}`).length).toBeGreaterThan(0));
    expect(screen.getAllByText('Application 10000001').length).toBeGreaterThan(0);
    expect(screen.queryByText('MASKED:Application 10000001')).toBeNull();
    // Only the rows on screen are resolved, and only through the store.
    expect(resolveCandidateNames).toHaveBeenCalledWith(ORG, expect.arrayContaining([CSV_CANDIDATE, 'gh-app-10000001']), expect.anything());
  });

  it('prints the id-derived label for an account without the grant and never asks the store', async () => {
    useAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: false });
    const { container } = await mount(makeHM(), [
      makeCandidate({ candidate_id: CSV_CANDIDATE }),
      makeCandidate({ candidate_id: 'gh-app-10000001', ats_candidate_id: '987' }),
    ]);

    await waitFor(() => expect(screen.getAllByRole('status').length).toBeGreaterThan(0));
    expect(screen.getAllByRole('status')[0].textContent).toMatch(/hidden for your account/);
    expect(screen.getAllByText('Candidate 7').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Application 10000001').length).toBeGreaterThan(0);
    expect(container.innerHTML).not.toContain(CSV_NAME);
    expect(resolveCandidateNames).not.toHaveBeenCalled();
  });

  it('links a Greenhouse row back to the application record', async () => {
    await mount(makeHM(), [
      makeCandidate({ candidate_id: 'gh-app-10000001', ats_candidate_id: '987' }),
    ]);

    const links = screen.getAllByLabelText('Open Application 10000001 in Greenhouse');
    expect(links[0].getAttribute('href')).toBe('https://app.greenhouse.io/people/987?application_id=10000001');
  });

  it('sorts the waits by longest first, and flips on a header click', async () => {
    await mount(makeHM());

    const table = screen.getByRole('table');
    const waited = () => within(table).getAllByText(/^\d+\.\d+d$/).map(el => el.textContent);
    expect(waited()).toEqual(['5.0d', '4.0d', '2.0d']);

    fireEvent.click(within(table).getByText('Waited'));
    expect(waited()).toEqual(['2.0d', '4.0d', '5.0d']);
  });

  it('lists the candidates still waiting right now', async () => {
    await mount(makeHM(), [
      makeCandidate({ candidate_id: 'gh-app-10000001', ats_candidate_id: '987' }),
    ]);

    expect(screen.getByText(/Waiting right now \(1\)/)).toBeTruthy();
    expect(screen.getByText(/since the last interview, no decision/)).toBeTruthy();
    expect(screen.getByText('30d')).toBeTruthy();
  });
});
