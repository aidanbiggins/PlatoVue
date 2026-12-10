// The Recruiter page with one recruiter open answers a 1:1 in one place, in
// order: the tiles, Needs a move, Close to offer, how their candidates do in
// interviews, their time on screens and onsites, their roles; then the
// sections that were there before. The team view stays as it was.

import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';

import { RecruiterDetailTabV2 } from '../../RecruiterDetailTabV2';
import { useRecruiterAddress } from '../useRecruiterAddress';
import { PRODUCTIVITY_TREND_TITLE } from '../../ProductivityTrendChart';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { CandidateDisposition, CanonicalStage, RequisitionStatus, type Candidate, type Requisition, type User } from '../../../../types/entities';
import type { MetricFilters, RecruiterSummary, StageConversion } from '../../../../types/metrics';
import type { EvidenceRequest } from '../../../../types/evidence';
import type { OpenReqRow } from '../../../../services/openReqStatusService';
import type { ApplicationJourney } from '../../../../services/openReqPipelineEvidence';

jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../../services', () => ({ exportReqListCSV: jest.fn() }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
// No member access by default (an admin); one test sets a lock.
jest.mock('../../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../../hooks/dashboardContextObject'),
  useMemberAccess: jest.fn(),
}));
jest.mock('../../evidence', () => ({ useEvidence: jest.fn() }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn(), default: jest.fn() }));
jest.mock('../../../../hooks/useEntityBrief', () => ({
  ...jest.requireActual('../../../../hooks/useEntityBrief'),
  useEntityBrief: jest.fn(),
}));
// The shared panels have their own tests (entity/__tests__): here, where they sit and what they are given.
jest.mock('../../entity', () => ({
  NeedsAMovePanel: ({ from, self }: { from?: string; self?: string }) => <section data-testid="needs-a-move" data-from={from} data-self={self}>Needs a move</section>,
  CloseToOfferPanel: ({ from, self }: { from?: string; self?: string }) => <section data-testid="close-to-offer" data-from={from} data-self={self}>Close to offer</section>,
}));

const { useDashboard } = require('../../../../hooks/useDashboardContext');
const { useEvidence } = require('../../evidence');
const { useEntityBrief } = require('../../../../hooks/useEntityBrief');
const { useMemberAccess } = require('../../../../hooks/dashboardContextObject');
const isMobile = require('../../../../hooks/useIsMobile');

const NOW = new Date('2026-10-30T12:00:00Z');
const OPENED = new Date('2026-08-01T00:00:00Z');

const req = (req_id: string, recruiter_id: string, title: string): Requisition => ({
  req_id, req_number: null, req_title: title, function: 'Engineering', job_family: 'Security', level: 'IC4',
  location_type: 'Remote', location_region: 'Americas', location_city: null, comp_band_min: null, comp_band_max: null,
  opened_at: OPENED, closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'hm_1', recruiter_id,
  business_unit: 'ALPHA', headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, search_firm_used: false,
} as unknown as Requisition);

const candidate = (id: string, reqId: string, over: Partial<Candidate> = {}): Candidate => ({
  candidate_id: id, name: null, req_id: reqId, source: 'Referral', applied_at: OPENED, first_contacted_at: null,
  current_stage: CanonicalStage.HM_SCREEN, current_stage_entered_at: OPENED, disposition: CandidateDisposition.Active,
  hired_at: null, offer_extended_at: null, offer_accepted_at: null, ...over,
} as Candidate);

const requisitions = [req('R1', 'rec_1', 'Security Engineer'), req('R2', 'rec_2', 'Data Engineer')];
const users = [
  { user_id: 'rec_1', name: 'Ada Recruiter', role: 'Recruiter' },
  { user_id: 'rec_2', name: 'Bo Recruiter', role: 'Recruiter' },
  { user_id: 'hm_1', name: 'Hal Manager', role: 'HiringManager' },
] as unknown as User[];
const candidates = [
  candidate('C1', 'R1'),
  candidate('C2', 'R2'),
  // An offer out, credited to rec_1 (the req owner), with no decision yet.
  candidate('C3', 'R1', { current_stage: CanonicalStage.OFFER, offer_extended_at: new Date('2026-10-20T00:00:00Z') }),
];

const conversion = (entered: number, converted: number): StageConversion => ({
  fromStage: CanonicalStage.SCREEN, toStage: CanonicalStage.HM_SCREEN, entered, converted, rate: entered ? converted / entered : null, enteredRefs: [], convertedRefs: [],
} as unknown as StageConversion);
const funnel = (screenToHm: StageConversion) => ({ screenToHmScreen: screenToHm, hmScreenToOnsite: conversion(0, 0), onsiteToOffer: conversion(0, 0), offerToHired: conversion(0, 0) });

function summary(recruiterId: string, name: string): RecruiterSummary {
  return {
    recruiterId, recruiterName: name, team: null,
    outcomes: { hires: 0, offersExtended: 1, offersAccepted: 0, offerAcceptanceRate: null, timeToFillMedian: null },
    executionVolume: { outreachSent: null, screensCompleted: 0, submittalsToHM: 0, interviewLoopsScheduled: 0, followUpVelocityMedian: null },
    funnelConversion: funnel(conversion(10, 4)),
    aging: { openReqCount: 1, agingBuckets: [], stalledReqs: { count: 0, threshold: 30, reqIds: [] } },
    weighted: { weightedHires: 0, weightedOffers: 0, offerMultiplier: 1, complexityScores: [] },
    timeAttribution: {
      recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
      hmControlledTime: { feedbackLatency: null, decisionLatency: null },
      opsControlledTime: { offerApprovalLatency: null, available: false },
    },
    productivityIndex: 0,
    activeReqLoad: 1,
  } as unknown as RecruiterSummary;
}

// The Open Req build the brief holds: rec_1 owns R1, rec_2 owns R2.
const journey = (id: string, reqId: string, yes: number, no: number): ApplicationJourney => ({
  candidate: candidates.find(c => c.candidate_id === id) ?? candidate(id, reqId), votes: { yes, no }, stageEnteredAt: OPENED,
} as unknown as ApplicationJourney);
const openRow = (r: Requisition): OpenReqRow => ({ req: r, condition: 'No detected issues', managerIds: ['hm_1'] } as unknown as OpenReqRow);
const rows = { R1: openRow(requisitions[0]), R2: openRow(requisitions[1]) };
const evidence: Record<string, unknown> = {
  R1: { stages: [{ key: CanonicalStage.HM_SCREEN, label: 'HM screen', current: [journey('C1', 'R1', 1, 1)] }] },
  R2: { stages: [{ key: CanonicalStage.HM_SCREEN, label: 'HM screen', current: [journey('C2', 'R2', 2, 0)] }] },
};
const build = { inventory: [rows.R1, rows.R2], pipelineEvidence: (row: OpenReqRow) => evidence[row.req.req_id] };

const WEEK = 7 * 86400000;
const weekStart = new Date('2026-10-26T00:00:00').getTime();
const zero = { count: 0, weighted: 0, ids: [] };
const weekCells = (hm: number) => ({ sourced: zero, screens: zero, hm_screens: { count: hm, weighted: hm, ids: hm ? [0] : [] }, full_loops: zero, offers: zero, hires: zero });
const report = {
  asOf: NOW.getTime(),
  range: { start: OPENED.getTime(), end: NOW.getTime(), countedThrough: NOW.getTime() },
  recorded: { screens: true, hm_screens: true, full_loops: true },
  unknownNote: null,
  rows: [{ key: 'rec_1', kind: 'recruiter', openReqsOwned: 1, cells: weekCells(1), screenPassThrough: {} }],
  recentWeeks: [
    { start: weekStart - WEEK, end: weekStart, daysCounted: 7, cells: weekCells(1), toDate: weekCells(1), rows: { rec_1: weekCells(1) } },
    { start: weekStart, end: weekStart + WEEK, daysCounted: 5, cells: weekCells(0), toDate: weekCells(0), rows: {} },
  ],
  visits: [{ key: 'v0', candidateId: 'C1', reqId: 'R1', stage: 'HM_SCREEN', startedAt: weekStart - 3 * 86400000, state: 'held', interviews: [], creditIds: ['rec_1'], creditBasis: 'credited_recruiter', sourceCreditId: null, weight: 1 }],
  items: { sourced: [], offers: [], hires: [], waiting: [], notSent: [] },
  notes: {},
};
const screenLoad = {
  source: 'observed', screensPerWeek: 6, weeklyCounts: [5, 6, 7], windowWeeks: 3, screenMinutes: 30, screenMinutesSource: 'observed',
  overheadMinutes: 15, hoursPerWeek: 4.5, assumedHoursReplaced: 0, headroomScreens: null, steps: [], estimatedHoursPerWeek: 0, screens: [],
};

const openEvidence = jest.fn();

const selectRecruiter = jest.fn();
let here = '';
let hereSearch = '';
function Probe() { const location = useLocation(); here = location.pathname; hereSearch = location.search; return null; }

interface PageOptions {
  /** Master filters on top of the date range. */
  filters?: Partial<MetricFilters>;
  /** The metrics run's board; both recruiters by default. */
  summaries?: RecruiterSummary[];
}

/** What useDashboard hands the page with this recruiter picked. */
function dashboardFor(selectedRecruiterId: string | null, options: PageOptions = {}) {
  return {
    state: {
      dataStore: { requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, lastImportAt: NOW },
      filters: { dateRange: { startDate: OPENED, endDate: NOW }, useWeighted: false, normalizeByLoad: false, ...options.filters },
      overview: { recruiterSummaries: options.summaries ?? [summary('rec_1', 'Ada Recruiter'), summary('rec_2', 'Bo Recruiter')], funnelConversion: funnel(conversion(20, 10)) },
      hmFriction: [],
      selectedRecruiterId,
      // The metrics run has answered: an empty result is a fact, not a gap.
      workerCCDone: true,
      ccWorkerData: {
        workloadAnalysis: { blocked: false, recruiterSummaries: [{ recruiterId: 'rec_1', screenLoad }] },
        recruiterProductivity: report,
      },
    },
    selectRecruiter,
  };
}

function mockPage(phone: boolean) {
  isMobile.useIsMobile.mockReturnValue(phone);
  isMobile.default.mockReturnValue(phone);
  useEvidence.mockReturnValue({ openEvidence, closeEvidence: jest.fn() });
  useEntityBrief.mockReturnValue({ brief: null, rows: [rows.R1], build, cutoff: NOW, scorecardsReady: false });
}

function renderPage(selectedRecruiterId: string | null = 'rec_1', phone = false, options: PageOptions = {}) {
  mockPage(phone);
  useDashboard.mockReturnValue(dashboardFor(selectedRecruiterId, options));
  render(
    <MemoryRouter initialEntries={[selectedRecruiterId ? `/diagnose/recruiter/${selectedRecruiterId}` : '/diagnose/recruiter']}>
      <RecruiterDetailTabV2 />
      <Probe />
    </MemoryRouter>
  );
}

const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const lastRequest = () => openEvidence.mock.calls[openEvidence.mock.calls.length - 1][0] as EvidenceRequest;

beforeEach(() => { openEvidence.mockReset(); selectRecruiter.mockReset(); });

describe('Recruiter page, one recruiter: the 1:1', () => {
  it('puts what to do first, then interviews, time, their roles, then the sections that were there', () => {
    renderPage();
    const order = [
      screen.getByRole('button', { name: /^Hires:/ }),
      screen.getByTestId('needs-a-move'),
      screen.getByTestId('close-to-offer'),
      screen.getByRole('region', { name: 'Scorecards' }),
      screen.getByRole('region', { name: 'Time on screens and onsites' }),
      screen.getByText('Requisitions'),
      screen.getAllByText(PRODUCTIVITY_TREND_TITLE)[0],
      screen.getByText('Where time is going'),
    ];
    order.slice(1).forEach((el, i) => expect(follows(order[i], el)).toBe(true));
    // One requisitions table, never two.
    expect(screen.getAllByText('Requisitions')).toHaveLength(1);
  });

  it('scopes the brief to the roles they own and names this page for the way back', () => {
    renderPage();
    expect(useEntityBrief).toHaveBeenCalledWith({ kind: 'recruiter', id: 'rec_1' }, undefined);
    expect(screen.getByTestId('needs-a-move').getAttribute('data-from')).toBe('Recruiter');
    expect(screen.getByTestId('close-to-offer').getAttribute('data-from')).toBe('Recruiter');
    // Their own name in the panels is plain text, not a link back to this page.
    expect(screen.getByTestId('needs-a-move').getAttribute('data-self')).toBe('rec_1');
    expect(screen.getByTestId('close-to-offer').getAttribute('data-self')).toBe('rec_1');
  });

  it('adds their offers still out to the Offers tile, and opens them', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Offers out now: 1 waiting on the candidate. Show them.' }));
    const request = lastRequest();
    expect(request.title).toBe('Offers out');
    expect(request.sections[0].rows.map(r => r.candidateId)).toEqual(['C3']);
  });

  it('shows their stage rates once: Stage conversion beside the team, no second Pass-through table', () => {
    renderPage();
    expect(screen.queryByRole('region', { name: 'Pass-through' })).toBeNull();
    expect(screen.getAllByText('Stage conversion')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /\(Screen → HM, Recruiter\): 40% reached/ }));
    expect(lastRequest().title).toBe('Screen → HM · Recruiter');
    fireEvent.click(screen.getByRole('button', { name: /\(Screen → HM, Whole team\): 50% reached/ }));
    expect(lastRequest().title).toBe('Screen → HM · Whole team');
  });

  it('shows scorecards on their roles beside every open role in the filters other than Recruiters', () => {
    // A Recruiters filter of this one recruiter: All open roles still holds the other recruiter's role.
    renderPage('rec_1', false, { filters: { recruiterIds: ['rec_1'] }, summaries: [summary('rec_1', 'Ada Recruiter')] });
    const panel = screen.getByRole('region', { name: 'Scorecards' });
    const hm = within(panel).getAllByRole('row').find(r => within(r).queryByText('HM screen'))!;
    expect(within(hm).getByText('3 of 4 yes')).toBeTruthy();
    fireEvent.click(within(hm).getByRole('button', { name: /all open roles: 3 of 4 scorecards say yes/ }));
    expect(lastRequest().description).toContain('every open role in your filters other than Recruiters');
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['C1', 'C2']);
  });

  it('shows scorecards on their roles beside every open role, by the stage candidates are in now', () => {
    renderPage();
    const panel = screen.getByRole('region', { name: 'Scorecards' });
    const hm = within(panel).getAllByRole('row').find(r => within(r).queryByText('HM screen'))!;
    // Theirs: C1, 1 yes and 1 no. Every open role: C1 and C2, 3 of 4 yes.
    expect(within(hm).getByText('1 of 2 yes')).toBeTruthy();
    expect(within(hm).getByText('3 of 4 yes')).toBeTruthy();
    fireEvent.click(within(hm).getByRole('button', { name: /all open roles: 3 of 4 scorecards say yes/ }));
    const request = lastRequest();
    expect(request.title).toBe('Scorecards · HM screen · All open roles');
    expect(request.sections[0].rows.map(r => [r.candidateId, r.measure?.text])).toEqual([['C1', '1 yes · 1 no'], ['C2', '2 yes · 0 no']]);
    fireEvent.click(hm);
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['C1']);
  });

  it('shows their own figure as the link it is: it opens their scorecards once, not the row twice', () => {
    renderPage();
    const panel = screen.getByRole('region', { name: 'Scorecards' });
    const hm = within(panel).getAllByRole('row').find(r => within(r).queryByText('HM screen'))!;
    openEvidence.mockClear();
    fireEvent.click(within(hm).getByRole('button', { name: 'HM screen, their roles: 1 of 2 scorecards say yes. Show them.' }));
    expect(openEvidence).toHaveBeenCalledTimes(1);
    expect(lastRequest().title).toBe('Scorecards · HM screen · Ada Recruiter');
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['C1']);
  });

  it('shows screens a week and screen hours, and the weeks of HM screens, each opening its interviews', () => {
    renderPage();
    const panel = screen.getByRole('region', { name: 'Time on screens and onsites' });
    expect(within(panel).getByRole('button', { name: 'Screens a week: 6' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Screen hours a week: 4.5h' }));
    expect(lastRequest().title).toBe('Screens held');
    expect(lastRequest().note).toContain('6 screens × 45 min');
    // This week first; last week held one HM screen.
    const weekRows = within(panel).getAllByRole('row').slice(1);
    expect(within(weekRows[0]).getByText('This week')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: /^HM screens, Week of .*: 1\. Show them\.$/ }));
    expect(lastRequest().sections[0].rows.map(r => r.candidateId)).toEqual(['C1']);
  });
});

describe('Recruiter page: the address picks the person', () => {
  it('shows the recruiter the address names over a single-recruiter filter: their row, never the filtered one', () => {
    renderPage('rec_2', false, { filters: { recruiterIds: ['rec_1'] } });
    expect(screen.getByRole('heading', { name: 'Bo Recruiter' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Ada Recruiter' })).toBeNull();
    expect(useEntityBrief).toHaveBeenCalledWith({ kind: 'recruiter', id: 'rec_2' }, undefined);
    expect(screen.getByTestId('needs-a-move')).toBeTruthy();
  });

  it('opens the 1:1 for the one recruiter in the Recruiters filter when the address names nobody ("Choose a recruiter in Filters")', () => {
    for (const phone of [false, true]) {
      renderPage(null, phone, { filters: { recruiterIds: ['rec_1'] } });
      expect(screen.getByRole('heading', { name: 'Ada Recruiter' })).toBeTruthy();
      expect(useEntityBrief).toHaveBeenCalledWith({ kind: 'recruiter', id: 'rec_1' }, undefined);
      expect(screen.getByTestId('needs-a-move')).toBeTruthy();
      cleanup();
    }
  });

  it('opens the 1:1 for a recruiter credited with outcomes who owns no req in the filters', () => {
    // A Hiring managers filter that none of the loaded reqs match: rec_1 is on
    // the run's board (a credited offer) but owns no req in the filters.
    renderPage('rec_1', false, { filters: { hiringManagerIds: ['hm_other'] } });
    expect(screen.getByRole('heading', { name: 'Ada Recruiter' })).toBeTruthy();
    expect(screen.getByTestId('needs-a-move')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Scorecards' })).toBeTruthy();
  });

  it('says the Recruiters filter leaves them out, by name, instead of showing another recruiter or the team', () => {
    // The run under a Recruiters filter of rec_1 has no row for rec_2.
    renderPage('rec_2', false, { filters: { recruiterIds: ['rec_1'] }, summaries: [summary('rec_1', 'Ada Recruiter')] });
    expect(screen.getByText('Bo Recruiter')).toBeTruthy();
    expect(screen.getByText('Your Recruiters filter leaves this recruiter out.')).toBeTruthy();
    expect(screen.queryByText('Ada Recruiter')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Hires:/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'All recruiters' }));
    expect(selectRecruiter).toHaveBeenCalledWith(null);
    expect(here).toBe('/diagnose/recruiter');
  });

  it('tells a member whose lock leaves out every req the recruiter owns that they have no access, and shows nothing else', () => {
    useMemberAccess.mockReturnValue({ pages: null, lockedFilters: { recruiterIds: ['rec_1'] }, hideOfferPay: false });
    renderPage('rec_2', false, { filters: { recruiterIds: ['rec_1'] }, summaries: [summary('rec_1', 'Ada Recruiter')] });
    expect(screen.getByText("You don't have access to this recruiter")).toBeTruthy();
    expect(screen.queryByText('Bo Recruiter')).toBeNull();
    expect(screen.queryByText('Ada Recruiter')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Hires:/ })).toBeNull();
  });

  it('names the recruiter for a member whose lock holds a req they own', () => {
    useMemberAccess.mockReturnValue({ pages: null, lockedFilters: { functions: ['Engineering'] }, hideOfferPay: false });
    renderPage('rec_2', false, { filters: { functions: ['Engineering'], recruiterIds: ['rec_1'] }, summaries: [summary('rec_1', 'Ada Recruiter')] });
    expect(screen.getByText('Bo Recruiter')).toBeTruthy();
    expect(screen.getByText('Your Recruiters filter leaves this recruiter out.')).toBeTruthy();
  });

  it('says a recruiter with nothing in the filters and date range has nothing there, never the team', () => {
    renderPage('rec_2', false, { summaries: [summary('rec_1', 'Ada Recruiter')] });
    expect(screen.getByText('Bo Recruiter')).toBeTruthy();
    expect(screen.getByText('This recruiter has no requisitions or outcomes in your current filters and date range.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Hires:/ })).toBeNull();
  });

  it("treats the team row's synthetic id 'all' as the team, not a person", () => {
    renderPage('all');
    expect(screen.getByRole('button', { name: /^Hires:/ })).toBeTruthy();
    expect(screen.queryByTestId('needs-a-move')).toBeNull();
  });

  it('with no one named, a single-recruiter filter is the person', () => {
    renderPage(null, false, { filters: { recruiterIds: ['rec_2'] } });
    expect(screen.getByRole('heading', { name: 'Bo Recruiter' })).toBeTruthy();
  });
});

// The shell's address rule (useRecruiterAddress, as AppLayoutV2 runs it) over
// the real page, with the pick held the way the dashboard holds it.
const PickContext = React.createContext<ReturnType<typeof dashboardFor> | null>(null);

function Shell({ children }: { children: React.ReactNode }) {
  const [picked, setPicked] = React.useState<string | null>(null);
  // Loading an org resets the dashboard: the pick goes, the epoch moves on.
  const [epoch, setEpoch] = React.useState(0);
  const select = React.useCallback((id: string | null) => { selectRecruiter(id); setPicked(id); }, []);
  useRecruiterAddress(picked, select, epoch);
  const value = React.useMemo(() => ({ ...dashboardFor(picked), selectRecruiter: select }), [picked, select]);
  return (
    <PickContext.Provider value={value}>
      {children}
      <button type="button" onClick={() => { setPicked(null); setEpoch(e => e + 1); }}>reload the org</button>
    </PickContext.Provider>
  );
}

/** What the rest of the app does: a link to one recruiter, and the browser's own Back. */
function Elsewhere() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => navigate('/diagnose/recruiter/rec_1')}>link to rec_1</button>
      <button type="button" onClick={() => navigate('/diagnose/recruiter/rec_1', { state: { from: '/diagnose/overview', fromLabel: 'Overview' } })}>leaderboard name rec_1</button>
      <button type="button" onClick={() => navigate(-1)}>browser back</button>
    </>
  );
}

function renderApp(at: string) {
  mockPage(false);
  useDashboard.mockImplementation(() => React.useContext(PickContext));
  render(
    <MemoryRouter initialEntries={at === '/diagnose/recruiter' ? [at] : ['/diagnose/overview', at]} initialIndex={at === '/diagnose/recruiter' ? 0 : 1}>
      <Shell>
        <RecruiterDetailTabV2 />
        <Probe />
        <Elsewhere />
      </Shell>
    </MemoryRouter>
  );
}

/** Let every effect, dispatch and replace run out, so a bounce would have happened. */
async function settle() {
  for (let i = 0; i < 5; i += 1) await act(async () => {});
}

const onTeam = () => !!screen.queryByRole('heading', { name: 'Recruiter' }) && !screen.queryByRole('heading', { name: 'Ada Recruiter' });

describe('Recruiter page: Back from one recruiter lands on the team and stays there', () => {
  it('in-page Back: team, then a recruiter, then Back', async () => {
    renderApp('/diagnose/recruiter');
    await settle();
    expect(onTeam()).toBe(true);
    // The team page has no Back.
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'link to rec_1' }));
    await settle();
    expect(screen.getByRole('heading', { name: 'Ada Recruiter' })).toBeTruthy();
    // Opened from inside the app with no name for the opener: one step back.
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await settle();
    expect(here).toBe('/diagnose/recruiter');
    expect(onTeam()).toBe(true);
    expect(selectRecruiter).toHaveBeenLastCalledWith(null);
  });

  it("the browser's own Back: team, then a recruiter, then a step back in the history", async () => {
    renderApp('/diagnose/recruiter');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'link to rec_1' }));
    await settle();
    expect(screen.getByRole('heading', { name: 'Ada Recruiter' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'browser back' }));
    await settle();
    expect(here).toBe('/diagnose/recruiter');
    expect(onTeam()).toBe(true);
  });

  it('names the page that opened it, and goes back there', async () => {
    renderApp('/diagnose/recruiter');
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'leaderboard name rec_1' }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Overview' }));
    await settle();
    // One step back: the team page this test opened from, whatever the label said.
    expect(here).toBe('/diagnose/recruiter');
    expect(onTeam()).toBe(true);
  });

  it('a fresh load of a recruiter address opens the person, and again after the org loads', async () => {
    renderApp('/diagnose/recruiter/rec_1');
    await settle();
    expect(screen.getByRole('heading', { name: 'Ada Recruiter' })).toBeTruthy();
    expect(here).toBe('/diagnose/recruiter/rec_1');
    fireEvent.click(screen.getByRole('button', { name: 'reload the org' }));
    await settle();
    expect(screen.getByRole('heading', { name: 'Ada Recruiter' })).toBeTruthy();
    expect(here).toBe('/diagnose/recruiter/rec_1');
  });

  it('on a tab opened on the address, Back is All recruiters, to the team, and stays there', async () => {
    mockPage(false);
    useDashboard.mockImplementation(() => React.useContext(PickContext));
    render(
      <MemoryRouter initialEntries={['/diagnose/recruiter/rec_1']}>
        <Shell><RecruiterDetailTabV2 /><Probe /></Shell>
      </MemoryRouter>
    );
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'All recruiters' }));
    await settle();
    expect(here).toBe('/diagnose/recruiter');
    expect(onTeam()).toBe(true);
  });

  it('rewrites an old ?id= link to the one address shape, keeping the rest of the query', async () => {
    renderApp('/diagnose/recruiter?id=rec_1&range=90d');
    await settle();
    expect(here).toBe('/diagnose/recruiter/rec_1');
    expect(hereSearch).toBe('?range=90d');
    expect(screen.getByRole('heading', { name: 'Ada Recruiter' })).toBeTruthy();
  });
});

describe('Recruiter page, one recruiter, on a phone', () => {
  it('keeps the 1:1 order: what to do, then the interview and time folds, then their roles, then the rest', () => {
    renderPage('rec_1', true);
    const order = [
      screen.getByTestId('needs-a-move'),
      screen.getByTestId('close-to-offer'),
      screen.getByText('Interviews'),
      screen.getByText('Time on screens and onsites'),
      screen.getByText('Requisitions'),
      screen.getAllByText(PRODUCTIVITY_TREND_TITLE)[0],
    ];
    order.slice(1).forEach((el, i) => expect(follows(order[i], el)).toBe(true));
    // The time fold says what is inside before it is opened; the interviews
    // fold no longer names a stage rate (Stage conversion holds those).
    expect(screen.queryByText('Screen → HM 40%')).toBeNull();
    expect(screen.getByText('6 screens a week · 4.5h')).toBeTruthy();
  });
});

describe('Recruiter page, the whole team', () => {
  it('runs no Open Req build and keeps the page as it was, requisitions last', () => {
    renderPage(null);
    expect(useEntityBrief).toHaveBeenCalledWith({ kind: 'all' }, { build: { build: null, cutoff: expect.any(Date) } });
    expect(screen.queryByTestId('needs-a-move')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Scorecards' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Offers out now/ })).toBeNull();
    expect(follows(screen.getByText('Where time is going'), screen.getByText('Requisitions'))).toBe(true);
  });
});
