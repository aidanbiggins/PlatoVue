// Recruiter Detail, all-recruiters (team) view: the team's numbers, never one
// recruiter's, and one definition per label.
//
// Regression. With no recruiter selected, the aggregate (1) computed Offer
// accept rate as accepted / extended (pending offers counted as losses) while
// the Overview tile of the same name and this tile's own prior period use
// accepted / (accepted + declined); (2) showed the first recruiter's "Where
// time is going" medians as the team's; (3) pooled the funnel into the first
// recruiter's own summary object, rewriting that recruiter's numbers, and gave
// a stage nobody entered a 0% rate.

import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { RecruiterDetailTabV2, funnelRateLabel } from '../RecruiterDetailTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { FunnelConversionMetrics, MetricFilters, RecruiterSummary } from '../../../types/metrics';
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

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

// The tiles' drawers: the request each tile opens, read back here.
const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({
  ...jest.requireActual('../evidence'),
  useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: () => {} }),
}));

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


function conversion(entered: number, converted: number, from: CanonicalStage, to: CanonicalStage) {
  return { entered, converted, rate: entered > 0 ? converted / entered : null, fromStage: from, toStage: to } as RecruiterSummary['funnelConversion']['screenToHmScreen'];
}

function makeSummary(id: string, name: string, o: { extended: number; accepted: number; screenEntered: number; screenConverted: number; lead: number | null }): RecruiterSummary {
  return {
    recruiterId: id,
    recruiterName: name,
    team: null,
    outcomes: { hires: o.accepted, offersExtended: o.extended, offersAccepted: o.accepted, offerAcceptanceRate: o.extended ? o.accepted / o.extended : null, timeToFillMedian: null },
    executionVolume: { outreachSent: null, screensCompleted: o.screenEntered, submittalsToHM: 0, interviewLoopsScheduled: 0, followUpVelocityMedian: null },
    funnelConversion: {
      screenToHmScreen: conversion(o.screenEntered, o.screenConverted, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN),
      hmScreenToOnsite: conversion(0, 0, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE),
      onsiteToOffer: conversion(0, 0, CanonicalStage.ONSITE, CanonicalStage.OFFER),
      offerToHired: conversion(0, 0, CanonicalStage.OFFER, CanonicalStage.HIRED),
    },
    aging: { openReqCount: 1, agingBuckets: [], stalledReqs: { count: 0, threshold: 30, reqIds: [] } },
    weighted: { weightedHires: 0, weightedOffers: 0, offerMultiplier: 1, complexityScores: [] },
    timeAttribution: {
      recruiterControlledTime: { leadToFirstAction: o.lead, screenToSubmittal: null },
      hmControlledTime: { feedbackLatency: null, decisionLatency: null },
      opsControlledTime: { offerApprovalLatency: null, available: false },
    },
    productivityIndex: 0,
    activeReqLoad: 1,
  } as RecruiterSummary;
}

function renderTeam(summaries: RecruiterSummary[], totalOfferAcceptanceRate: number | null, selectedRecruiterId: string | null = null, funnelConversion?: FunnelConversionMetrics, stalled?: { stalledReqCount: number; stalledReqIds: string[] }) {
  useDashboard.mockReturnValue({
    state: {
      dataStore: { requisitions, candidates, events, users: [], config: DEFAULT_CONFIG, lastImportAt: NOW },
      filters: { dateRange: { startDate: WINDOW_START, endDate: NOW }, useWeighted: false, normalizeByLoad: false } as MetricFilters,
      overview: { recruiterSummaries: summaries, totalOfferAcceptanceRate, funnelConversion, ...stalled },
      selectedRecruiterId,
    },
  });
  return render(<MemoryRouter><RecruiterDetailTabV2 /></MemoryRouter>);
}

describe('Recruiter Detail team view', () => {
  // Ada: 4 extended, 2 accepted (1 declined, 1 pending); Ben: 2 extended, 1 accepted.
  const ada = () => makeSummary('rec_1', 'Ada Recruiter', { extended: 4, accepted: 2, screenEntered: 4, screenConverted: 2, lead: 48 });
  const ben = () => makeSummary('rec_2', 'Ben Recruiter', { extended: 2, accepted: 1, screenEntered: 0, screenConverted: 0, lead: 12 });

  it('shows the team accept rate by the one definition, the Overview tile\'s', async () => {
    // accepted / extended would be 3 / 6 = 50%; the team decided 3 of 4: 75%.
    renderTeam([ada(), ben()], 0.75);
    await waitFor(() => expect(screen.getAllByText('75%').length).toBeGreaterThan(0));
    expect(screen.queryByText('50%')).toBeNull();
  });

  it('reads the Overview\'s stalled count, not the rows added up (a stalled req with no owner row still counts)', async () => {
    // Both rows say 0 stalled; the Overview found one on a req whose owner has no row.
    renderTeam([ada(), ben()], 0.75, null, undefined, { stalledReqCount: 1, stalledReqIds: ['req-orphan'] });
    const tile = await screen.findByRole('button', { name: /^Stalled reqs: / });
    expect(tile.getAttribute('aria-label')).toBe('Stalled reqs: 1');
  });

  it('reads the Overview\'s team Offers and Weighted hires, not the rows added up (outcomes credited to no row still count)', async () => {
    // The rows add up to 6 offers and 0 weighted hires; the Overview's run counted 11 and 9.5,
    // including outcomes credited to no one.
    renderTeam([ada(), ben()], 0.75, null, undefined, { totalOffers: 11, totalWeightedHires: 9.5 } as unknown as { stalledReqCount: number; stalledReqIds: string[] });
    expect((await screen.findByRole('button', { name: /^Weighted hires: / })).getAttribute('aria-label')).toBe('Weighted hires: 9.5');
    expect(screen.getByRole('button', { name: /^Offers: / }).getAttribute('aria-label')).toBe('Offers: 11');
  });

  it('never rewrites a recruiter\'s own funnel with the team\'s totals', async () => {
    const first = ada();
    renderTeam([first, ben()], 0.75);
    await waitFor(() => expect(screen.getAllByText('75%').length).toBeGreaterThan(0));
    expect(first.funnelConversion.screenToHmScreen.entered).toBe(4);
    expect(first.funnelConversion.screenToHmScreen.converted).toBe(2);
    // A stage nobody entered keeps no rate rather than 0%.
    expect(first.funnelConversion.hmScreenToOnsite.rate).toBeNull();
  });

  it('asks for one recruiter instead of showing the first recruiter\'s medians as the team\'s', async () => {
    renderTeam([ada(), ben()], 0.75);
    await waitFor(() => expect(screen.getByText('Pick one recruiter to see where their time goes')).toBeTruthy());
    // How the waits count is in the page's help, not under the empty state.
    expect(screen.queryByText(/never the recruiters' medians averaged/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
    expect(await screen.findByText(/Where time is going needs one recruiter\. Each wait is a median over the waits on the reqs they own that started in the date range/)).toBeTruthy();
  });

  // Regression: no summary carries a screen yield (older cached payloads), so
  // the team has none, while the screen count still adds up the summaries'
  // (4 here). The tile said "No screen interviews recorded in this window": unknown as zero.
  it('says the team screen yield is not measured, not that nothing was screened', async () => {
    renderTeam([ada(), ben()], 0.75);
    await waitFor(() => expect(screen.getByText('Not measured for this view')).toBeTruthy());
    expect(screen.queryByText('No screen interviews recorded in this window')).toBeNull();
  });

  // Regression: the tile is the average of each recruiter's index, but the
  // drawer described the formula run over the pooled totals, a different number.
  it('describes the team Productivity figure as the average of each recruiter\'s index', async () => {
    renderTeam([ada(), ben()], 0.75);
    const tile = await screen.findByRole('button', { name: /^Weighted output per req:/ });
    fireEvent.click(tile);
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    const note: string = mockOpenEvidence.mock.calls[0][0].note;
    expect(note).toMatch(/^The team figure is the average of each recruiter’s index/);
    expect(note).toContain('plus half of their weighted offers by their active req load plus one');
  });

  it('keeps the formula note for one recruiter, whose tile is that formula', async () => {
    renderTeam([ada(), ben()], 0.75, 'rec_1');
    const tile = await screen.findByRole('button', { name: /^Weighted output per req:/ });
    fireEvent.click(tile);
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    expect(mockOpenEvidence.mock.calls[0][0].note)
      .toBe('The index divides weighted hires plus half of weighted offers by the active req load plus one; the reqs in the divisor are not candidate rows.');
  });

  // The team funnel is the engine's, computed once over every req in the
  // filters; adding up the rows dropped the reqs whose owner has no row.
  it('titles the funnel as the entered-each-stage measure and waits for the team funnel', async () => {
    renderTeam([ada(), ben()], 0.75);
    await waitFor(() => expect(screen.getByText('Stage conversion')).toBeTruthy());
    // How it counts is in the page's help, not under the title.
    expect(screen.queryByText(/Candidates who entered each stage/)).toBeNull();
    // The panel's "?" carries the same sentence.
    expect(screen.getByRole('button', { name: 'About Stage conversion' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
    expect(await screen.findByText(/Stage conversion takes the candidates who entered each stage in the date range and shows the share who later reached the next one/)).toBeTruthy();
    // Not sent yet: not known, never "nobody moved".
    expect(screen.getByText('Stage conversion is still being calculated.')).toBeTruthy();
    expect(screen.queryByText(/No candidate entered Screen/)).toBeNull();
  });

  it('shows the team funnel once it arrives, even where the pooled rows say nobody entered', async () => {
    const team: FunnelConversionMetrics = {
      screenToHmScreen: conversion(0, 0, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN),
      hmScreenToOnsite: conversion(3, 1, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE),
      onsiteToOffer: conversion(0, 0, CanonicalStage.ONSITE, CanonicalStage.OFFER),
      offerToHired: conversion(0, 0, CanonicalStage.OFFER, CanonicalStage.HIRED),
    };
    // Neither row saw anyone enter a stage (their reqs had no movement); the
    // team funnel counts 3 at HM screen on a req whose owner has no row.
    const quiet = (id: string, name: string) => makeSummary(id, name, { extended: 1, accepted: 1, screenEntered: 0, screenConverted: 0, lead: null });
    renderTeam([quiet('rec_1', 'Ada Recruiter'), quiet('rec_2', 'Ben Recruiter')], 1, null, team);
    await waitFor(() => expect(screen.getByText('Stage conversion')).toBeTruthy());
    expect(screen.queryByText('Stage conversion is still being calculated.')).toBeNull();
    expect(screen.queryByText(/No candidate entered Screen/)).toBeNull();
    expect(screen.queryByText(/No candidates moved between these stages/)).toBeNull();
  });
});

// People-01: the Req aging bars add up to the Open reqs tile, and an open req
// with no opened date is named under the chart instead of silently missing.
describe('Recruiter Detail team view: Req aging adds up to the Open reqs tile', () => {
  it('ages every open req that has an opened date and names the ones that have none', async () => {
    const reqs = [
      makeReq({ req_id: 'A', opened_at: new Date(Date.now() - 10 * DAY) }),
      makeReq({ req_id: 'B', opened_at: new Date(Date.now() - 75 * DAY) }),
      makeReq({ req_id: 'C', opened_at: null }),
      makeReq({ req_id: 'D', status: RequisitionStatus.OnHold, opened_at: new Date(Date.now() - 10 * DAY) }),
      // Owned by someone with no summary row: still an open req, still aged.
      makeReq({ req_id: 'E', recruiter_id: 'rec_nobody', opened_at: new Date(Date.now() - 200 * DAY) }),
    ];
    useDashboard.mockReturnValue({
      state: {
        dataStore: { requisitions: reqs, candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: NOW },
        filters: { dateRange: { startDate: WINDOW_START, endDate: NOW }, useWeighted: false, normalizeByLoad: false } as MetricFilters,
        overview: { recruiterSummaries: [makeSummary('rec_1', 'Ada Recruiter', { extended: 1, accepted: 1, screenEntered: 0, screenConverted: 0, lead: null })], totalOfferAcceptanceRate: 1 },
        selectedRecruiterId: null,
      },
    });
    render(<MemoryRouter><RecruiterDetailTabV2 /></MemoryRouter>);
    // The tile: A, B, C, E are open (D is on hold).
    const tile = await screen.findByRole('button', { name: /^Open reqs: 4$/ });
    expect(tile).toBeTruthy();
    // The chart: A, B and E are aged; C has no opened date and is named.
    // The header says its scope (as of today) and keeps how it counts behind its ?.
    expect(await screen.findByText('1 open req has no opened date and is not aged')).toBeTruthy();
    expect(screen.getByText('As of today')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'About Req aging distribution' })).toBeTruthy();
    expect(screen.queryByText(/by days open, as of today/)).toBeNull();
  });

  it('draws no line under Req aging when every open req has an opened date', async () => {
    useDashboard.mockReturnValue({
      state: {
        dataStore: { requisitions: [makeReq({ req_id: 'A', opened_at: new Date(Date.now() - 10 * DAY) })], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: NOW },
        filters: { dateRange: { startDate: WINDOW_START, endDate: NOW }, useWeighted: false, normalizeByLoad: false } as MetricFilters,
        overview: { recruiterSummaries: [makeSummary('rec_1', 'Ada Recruiter', { extended: 1, accepted: 1, screenEntered: 0, screenConverted: 0, lead: null })], totalOfferAcceptanceRate: 1 },
        selectedRecruiterId: null,
      },
    });
    render(<MemoryRouter><RecruiterDetailTabV2 /></MemoryRouter>);
    expect(await screen.findByText('As of today')).toBeTruthy();
    expect(screen.queryByText(/not aged/)).toBeNull();
  });
});

// A step at 0%, or with no rate, draws no bar, and a bar cannot be reached by
// keyboard: every step with entrants also opens its rows from a button.
describe('stage conversion: every step with entrants opens its rows', () => {
  beforeEach(() => mockOpenEvidence.mockClear());

  const refs = (ids: string[]) => ids.map(candidateId => ({ candidateId, at: IN_WINDOW }));
  const withRefs = (entered: string[], converted: string[], from: CanonicalStage, to: CanonicalStage, destinationRecorded = true) => ({
    fromStage: from,
    toStage: to,
    entered: entered.length,
    converted: destinationRecorded ? converted.length : 0,
    rate: entered.length > 0 && destinationRecorded ? converted.length / entered.length : null,
    destinationRecorded,
    enteredRefs: refs(entered),
    convertedRefs: destinationRecorded ? refs(converted) : [],
  });
  // A real 0% at Screen, nobody at HM screen or Onsite, and an unrecorded Hired.
  const team: FunnelConversionMetrics = {
    screenToHmScreen: withRefs(['C1', 'C2'], [], CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN),
    hmScreenToOnsite: withRefs([], [], CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE),
    onsiteToOffer: withRefs([], [], CanonicalStage.ONSITE, CanonicalStage.OFFER),
    offerToHired: withRefs(['C1'], [], CanonicalStage.OFFER, CanonicalStage.HIRED, false),
  };
  const quiet = (id: string, name: string) => makeSummary(id, name, { extended: 1, accepted: 1, screenEntered: 0, screenConverted: 0, lead: null });

  it('gives a 0% step a button that opens who entered and who passed', async () => {
    renderTeam([quiet('rec_1', 'Ada Recruiter')], 1, null, team);
    const button = await screen.findByRole('button', { name: /^Screen stage: 2 entered \(Screen → HM, Team\): 0% reached HM screen\. Show them\.$/ });
    // 44px to a thumb; one text line from md up, so the counts sit close under the chart.
    expect(button.className).toContain('min-h-[44px]');
    expect(button.className).toContain('md:min-h-0');
    fireEvent.click(button);
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.title).toBe('Screen → HM · Team');
    expect(request.sections.map((x: { key: string; rows: unknown[] }) => [x.key, x.rows.length])).toEqual([['entered', 2], ['passed', 0]]);
    expect(request.note).toContain('no record of HM screen (skipped or not logged)');
  });

  it('gives an unrecorded step a button that opens its entrants, and claims no passes', async () => {
    renderTeam([quiet('rec_1', 'Ada Recruiter')], 1, null, team);
    fireEvent.click(await screen.findByRole('button', { name: /^Offer stage: 1 entered \(Offer → Hired, Team\): no rate because Hired is not recorded\. Show them\.$/ }));
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.sections.map((x: { key: string }) => x.key)).toEqual(['entered']);
    expect(request.description).not.toContain('later reached');
    expect(request.note).toBe('No stage mapping or date records anyone reaching Hired, so a pass cannot be seen and there is no rate.');
  });

  it('gives a step nobody entered no button', async () => {
    renderTeam([quiet('rec_1', 'Ada Recruiter')], 1, null, team);
    await screen.findByRole('button', { name: /^Screen stage: \d+ entered \(Screen → HM, Team\)/ });
    expect(screen.queryByRole('button', { name: /^HM screen stage:/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Onsite stage:/ })).toBeNull();
  });

  it('opens the recruiter\'s own step and the whole team\'s beside it', async () => {
    const ada = makeSummary('rec_1', 'Ada Recruiter', { extended: 4, accepted: 2, screenEntered: 4, screenConverted: 2, lead: 48 });
    const ben = makeSummary('rec_2', 'Ben Recruiter', { extended: 2, accepted: 1, screenEntered: 0, screenConverted: 0, lead: 12 });
    renderTeam([ada, ben], 0.75, 'rec_1', team);
    // One row per stage, the recruiter's column beside the team's, so a count reads straight across.
    const counts = await screen.findByRole('group', { name: 'Candidates who entered each stage' });
    expect(within(counts).getAllByText(/^(Entered|Recruiter|Whole team|Screen|HM screen|Onsite|Offer|\d+)$/).map(el => el.textContent)).toEqual([
      'Entered', 'Recruiter', 'Whole team',
      'Screen', '4', '2',
      'HM screen', '0', '0',
      'Onsite', '0', '0',
      'Offer', '0', '1',
    ]);
    fireEvent.click(screen.getByRole('button', { name: /^Screen stage: 4 entered \(Screen → HM, Recruiter\): 50% reached HM screen\. Show them\.$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Screen stage: 2 entered \(Screen → HM, Whole team\): 0% reached HM screen\. Show them\.$/ }));
    expect(mockOpenEvidence.mock.calls.map(([r]) => r.title)).toEqual(['Screen → HM · Recruiter', 'Screen → HM · Whole team']);
  });

  it('says a next stage with no record may not have been logged, not that the candidate skipped it', async () => {
    renderTeam([quiet('rec_1', 'Ada Recruiter')], 1, null, team);
    // Said in the page's help (and each step's drawer note), not under the chart.
    await screen.findByText('Stage conversion');
    fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
    expect(await screen.findByText(/a candidate with no record of the next stage \(skipped or not logged\) counts as not passing/)).toBeTruthy();
    expect(screen.queryByText(/A skipped stage counts/)).toBeNull();
  });
});

describe('stage conversion bar labels', () => {
  const at = (entered: number, converted: number, destinationRecorded?: boolean) => ({
    ...conversion(entered, converted, CanonicalStage.OFFER, CanonicalStage.HIRED),
    ...(destinationRecorded === false ? { rate: null, converted: 0 } : {}),
    ...(destinationRecorded !== undefined ? { destinationRecorded } : {}),
  });

  it('says why there is no rate, and never shows 0% for an unrecorded stage', () => {
    expect(funnelRateLabel(at(8, 2))).toBe('25%');
    expect(funnelRateLabel(at(8, 0, true))).toBe('0%');
    expect(funnelRateLabel(at(8, 0, false))).toBe('\u2014 not recorded');
    expect(funnelRateLabel(at(0, 0))).toBe('\u2014 none entered');
  });
});

// OD-03: the team Hires tile is the Command Center's count (HiringOutcomes'
// rule), not the board rows added up: a hire credited to nobody, or to
// someone with no row, is still a hire in the filters.
describe('Recruiter Detail Hires: the Command Center count', () => {
  const hire = (id: string, attributed: string | null) => makeCandidate({
    candidate_id: id, req_id: 'R-BUSY', disposition: CandidateDisposition.Hired, hired_at: IN_WINDOW,
    current_stage: CanonicalStage.HIRED, attributed_recruiter_id: attributed,
  } as Partial<Candidate>);
  const rows = [makeSummary('rec_1', 'Ada Recruiter', { extended: 1, accepted: 1, screenEntered: 0, screenConverted: 0, lead: null })];

  function renderWith(selectedRecruiterId: string | null) {
    useDashboard.mockReturnValue({
      state: {
        dataStore: { requisitions, candidates: [...candidates, hire('H1', 'rec_1'), hire('H2', null)], events, users: [], config: DEFAULT_CONFIG, lastImportAt: NOW, dataVersion: null },
        filters: { dateRange: { startDate: WINDOW_START, endDate: NOW }, useWeighted: false, normalizeByLoad: false } as MetricFilters,
        overview: { recruiterSummaries: rows, totalOfferAcceptanceRate: 1 },
        selectedRecruiterId,
      },
    });
    return render(<MemoryRouter><RecruiterDetailTabV2 /></MemoryRouter>);
  }

  it('counts every hire in the filters for the team, Unattributed included, and opens those rows', async () => {
    renderWith(null);
    const tile = await screen.findByRole('button', { name: /^Hires: / });
    expect(tile.getAttribute('aria-label')).toBe('Hires: 2');
    fireEvent.click(tile);
    const request = mockOpenEvidence.mock.calls[mockOpenEvidence.mock.calls.length - 1][0];
    expect(request.sections[0].rows.map((r: { candidateId: string }) => r.candidateId).sort()).toEqual(['H1', 'H2']);
  });

  it('counts the hires credited to one recruiter for that recruiter', async () => {
    renderWith('rec_1');
    const tile = await screen.findByRole('button', { name: /^Hires: / });
    expect(tile.getAttribute('aria-label')).toBe('Hires: 1');
  });
});

// The team's screens held are the run's own team list (every held screen on
// the filtered reqs, whoever sat it: the Overview's "Screens held"), never
// the board rows added up, which drop a screen a hiring manager or a
// placeholder interviewer sat. Under a recruiter filter the rows are picked,
// so the selected rows' screens are the view's.
describe('Recruiter Detail team screens held', () => {
  const ada = () => makeSummary('rec_1', 'Ada Recruiter', { extended: 1, accepted: 1, screenEntered: 1, screenConverted: 0, lead: null });
  const ben = () => makeSummary('rec_2', 'Ben Recruiter', { extended: 1, accepted: 1, screenEntered: 0, screenConverted: 0, lead: null });
  const teamScreenYield = {
    screens: 7, matured: 5, advanced: 2, pending: 2, advanceRate: 0.4, maturityDays: 6, medianScreenMinutes: null, hoursPerAdvance: null,
    advancedScreens: [], missedScreens: [], pendingScreens: [],
  };

  function renderWith(opts: { filters?: Partial<MetricFilters>; reqs?: Requisition[]; overview?: Record<string, unknown> } = {}) {
    useDashboard.mockReturnValue({
      state: {
        dataStore: { requisitions: opts.reqs ?? requisitions, candidates, events, users: [], config: DEFAULT_CONFIG, lastImportAt: NOW, dataVersion: null },
        filters: { dateRange: { startDate: WINDOW_START, endDate: NOW }, useWeighted: false, normalizeByLoad: false, ...opts.filters } as MetricFilters,
        overview: { recruiterSummaries: [ada(), ben()], totalOfferAcceptanceRate: 1, ...opts.overview },
        selectedRecruiterId: null,
      },
    });
    return render(<MemoryRouter><RecruiterDetailTabV2 /></MemoryRouter>);
  }

  it('reads the team\'s screens held from the run, not the rows added up', async () => {
    renderWith({ overview: { teamScreenYield } });
    await waitFor(() => expect(screen.getByText('2 of 5 judged screens advanced')).toBeTruthy());
    const tile = await screen.findByRole('button', { name: /^Screen yield: / });
    fireEvent.click(tile);
    const request = mockOpenEvidence.mock.calls[mockOpenEvidence.mock.calls.length - 1][0];
    expect(request.description).toMatch(/^Screens held on reqs in your filters, whoever sat them,/);
  });

  it('says the team\'s weekly bars cover every screen and candidate on the filtered reqs', async () => {
    const withScreen = { ...teamScreenYield, pendingScreens: [{ candidateId: 'C1', at: IN_WINDOW, reason: 'Recorded interviewer · 30 min booked slot', eventId: 'loop-C1' }] };
    renderWith({ overview: { teamScreenYield: withScreen } });
    const weeks = await screen.findByRole('list', { name: 'Open a week of activity' });
    fireEvent.click(weeks.querySelector('button') as HTMLButtonElement);
    const request = mockOpenEvidence.mock.calls[mockOpenEvidence.mock.calls.length - 1][0];
    expect(request.description).toMatch(/^Screens held: screens on reqs in your filters, whoever sat them, booked and held or recorded by a scorecard when never booked\. Entered HM screen and Hires: candidates on reqs in your filters\./);
  });

  it('keeps the selected recruiters\' own screens under a recruiter filter', async () => {
    renderWith({ overview: { teamScreenYield }, filters: { recruiterIds: ['rec_1', 'rec_2'] } });
    await waitFor(() => expect(screen.getByText('Not measured for this view')).toBeTruthy());
    expect(screen.queryByText('2 of 5 judged screens advanced')).toBeNull();
  });
});

// One req scope for the whole page, the engine's (reqMatchesMetricFilters):
// any assigned hiring manager, and the location type. The Screens held bars
// come from the engine, so the other series must cover the same reqs.
describe('Recruiter Detail req scope', () => {
  const ada = () => makeSummary('rec_1', 'Ada Recruiter', { extended: 1, accepted: 1, screenEntered: 0, screenConverted: 0, lead: null });
  function renderWith(filters: Partial<MetricFilters>, reqs: Requisition[]) {
    useDashboard.mockReturnValue({
      state: {
        dataStore: { requisitions: reqs, candidates, events, users: [], config: DEFAULT_CONFIG, lastImportAt: NOW, dataVersion: null },
        filters: { dateRange: { startDate: WINDOW_START, endDate: NOW }, useWeighted: false, normalizeByLoad: false, ...filters } as MetricFilters,
        overview: { recruiterSummaries: [ada()], totalOfferAcceptanceRate: 1 },
        selectedRecruiterId: null,
      },
    });
    return render(<MemoryRouter><RecruiterDetailTabV2 /></MemoryRouter>);
  }

  it('keeps a req whose second assigned hiring manager is the one selected', async () => {
    const shared = [makeReq({ req_id: 'R-BUSY', hiring_manager_id: 'gh-hm-1', raw_data: { hiring_manager_ids: ['gh-hm-1', 'gh-hm-2'] } } as Partial<Requisition>)];
    renderWith({ hiringManagerIds: ['gh-hm-2'] }, shared);
    const tile = await screen.findByRole('button', { name: /^Open reqs: / });
    expect(tile.getAttribute('aria-label')).toBe('Open reqs: 1');
  });

  it('applies the location type filter', async () => {
    // Both reqs are onsite: an onsite filter keeps them ...
    const onsite = renderWith({ locationTypes: ['Onsite'] as MetricFilters['locationTypes'] }, requisitions);
    expect((await screen.findByRole('button', { name: /^Open reqs: / })).getAttribute('aria-label')).toBe('Open reqs: 2');
    onsite.unmount();
    // ... and a remote filter leaves no req, so no recruiter, to show.
    renderWith({ locationTypes: ['Remote'] as MetricFilters['locationTypes'] }, requisitions);
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Open reqs: / })).toBeNull());
    expect(screen.queryByRole('button', { name: /^Screen yield: / })).toBeNull();
  });
});
