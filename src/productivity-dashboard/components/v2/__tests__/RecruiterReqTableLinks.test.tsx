// Recruiter page → Requisitions: every cell that names something opens it.
//
// Req number → the job in Greenhouse (a CSV req stays text); Title → the role
// page; HM → the Hiring Managers page with them picked (a placeholder stays
// text); Candidates → the candidates it counted, in the shared drawer;
// Complexity → how the score was calculated, in the shared drawer. Age and
// Status stay text and the row itself has no click.

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

import { RecruiterDetailTabV2 } from '../RecruiterDetailTabV2';
import { explainReqComplexity, reqComplexityEvidence } from '../reqComplexityEvidence';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { HiringManagerFriction, RecruiterSummary } from '../../../types/metrics';
import type { Candidate, Requisition, User } from '../../../types/entities';
import { CandidateDisposition, CanonicalStage, RequisitionStatus } from '../../../types/entities';
import type { EvidenceRequest } from '../../../types/evidence';
import { calculateAllComplexityScores, createHMWeightsMap } from '../../../services/complexityScoring';
import { greenhouseJobUrl } from '../../../services/atsLinks';
import { hiringManagerPath, rolePath } from '../../../routes/entityPaths';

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
jest.mock('../evidence', () => ({ useEvidence: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');
const { useEvidence } = require('../evidence');

const NOW = new Date('2026-06-01T00:00:00Z');
const OPENED = new Date('2026-04-01T00:00:00Z');

function makeReq(overrides: Partial<Requisition>): Requisition {
  return {
    req_id: 'R1',
    req_number: null,
    req_title: 'Role',
    function: 'Engineering',
    job_family: 'Security',
    level: 'IC4',
    location_type: 'Onsite' as Requisition['location_type'],
    location_region: 'Americas',
    location_city: 'London',
    comp_band_min: null,
    comp_band_max: null,
    opened_at: OPENED,
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'hm_slow',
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

function makeCandidate(id: string, reqId: string): Candidate {
  return {
    candidate_id: id,
    name: null,
    req_id: reqId,
    source: 'Referral',
    applied_at: OPENED,
    first_contacted_at: null,
    current_stage: CanonicalStage.SCREEN,
    current_stage_entered_at: OPENED,
    disposition: CandidateDisposition.InProcess,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
  } as Candidate;
}

// A Greenhouse req with every weight set and a measured (held) HM weight; a
// CSV req where every weight defaults; a req with a placeholder HM.
const requisitions: Requisition[] = [
  makeReq({ req_id: 'gh-job-4242', req_number: 'JR900013', req_title: 'Security Engineer', opened_at: new Date('2026-05-01T00:00:00Z') }),
  makeReq({
    req_id: 'csv-7', req_number: 'CSV-7', req_title: 'Office Lead', level: 'Z9', job_family: null, location_type: null as unknown as Requisition['location_type'],
    location_city: null, hiring_manager_id: 'hm_new', opened_at: new Date('2026-04-15T00:00:00Z'),
  }),
  makeReq({ req_id: 'csv-8', req_number: 'CSV-8', req_title: 'Quiet Role', hiring_manager_id: 'gh-hm-unknown', opened_at: OPENED }),
];

const users = [
  { user_id: 'hm_slow', name: 'Sam Slow', role: 'HiringManager' },
  { user_id: 'hm_new', name: 'Nia New', role: 'HiringManager' },
  { user_id: 'rec_1', name: 'Ada Recruiter', role: 'Recruiter' },
] as unknown as User[];

const candidates: Candidate[] = [
  makeCandidate('C1', 'gh-job-4242'),
  makeCandidate('C2', 'gh-job-4242'),
  makeCandidate('C3', 'gh-job-4242'),
  makeCandidate('C4', 'csv-7'),
];

function friction(hmId: string, decision: number | null, reason: HiringManagerFriction['hmWeightDefaultReason'], weight: number): HiringManagerFriction {
  return { hmId, hmName: hmId, decisionLatencyMedian: decision, hmWeightDefaultReason: reason, hmWeight: weight, loopCount: reason ? 1 : 5 } as HiringManagerFriction;
}
// Median decision wait across managers: 40h. hm_slow at 80h reads 2.0, held to 1.3.
const hmFriction: HiringManagerFriction[] = [
  friction('hm_slow', 80, null, 1.3),
  friction('hm_mid', 40, null, 1.0),
  friction('hm_fast', 20, null, 0.8),
  friction('hm_new', null, 'few_loops', 1.0),
];

const scores = calculateAllComplexityScores(requisitions, createHMWeightsMap(hmFriction), DEFAULT_CONFIG);

function makeSummary(unscored?: string): RecruiterSummary {
  const conversion = { entered: 0, converted: 0, rate: null, fromStage: CanonicalStage.SCREEN, toStage: CanonicalStage.HM_SCREEN } as unknown as RecruiterSummary['funnelConversion']['screenToHmScreen'];
  return {
    recruiterId: 'rec_1',
    recruiterName: 'Ada Recruiter',
    team: null,
    outcomes: { hires: 0, offersExtended: 0, offersAccepted: 0, offerAcceptanceRate: null, timeToFillMedian: null },
    executionVolume: { outreachSent: null, screensCompleted: 0, submittalsToHM: 0, interviewLoopsScheduled: 0, followUpVelocityMedian: null },
    funnelConversion: { screenToHmScreen: { ...conversion }, hmScreenToOnsite: { ...conversion }, onsiteToOffer: { ...conversion }, offerToHired: { ...conversion } },
    aging: { openReqCount: 3, agingBuckets: [], stalledReqs: { count: 0, threshold: 30, reqIds: [] } },
    weighted: {
      weightedHires: 0,
      weightedOffers: 0,
      offerMultiplier: 1,
      // As the engine carries them: the total from the metrics run, factors stubbed at 1.
      complexityScores: Array.from(scores.entries()).filter(([reqId]) => reqId !== unscored).map(([reqId, totalScore]) => ({ reqId, levelWeight: 1, marketWeight: 1, nicheWeight: 1, hmWeight: 1, totalScore })),
    },
    timeAttribution: {
      recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
      hmControlledTime: { feedbackLatency: null, decisionLatency: null },
      opsControlledTime: { offerApprovalLatency: null, available: false },
    },
    productivityIndex: 0,
    activeReqLoad: 3,
  } as unknown as RecruiterSummary;
}

let lastLocation = '';
let lastState: unknown = null;
function LocationProbe() {
  const loc = useLocation();
  lastLocation = `${loc.pathname}${loc.search}`;
  lastState = loc.state;
  return null;
}
const selectRecruiter = jest.fn();

const openEvidence = jest.fn();

function renderPage(opts: { unscored?: string; reqs?: Requisition[]; selectedRecruiterId?: string | null } = {}) {
  useEvidence.mockReturnValue({ openEvidence, closeEvidence: jest.fn() });
  useDashboard.mockReturnValue({
    state: {
      dataStore: { requisitions: opts.reqs ?? requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, lastImportAt: NOW },
      filters: { dateRange: { startDate: OPENED, endDate: NOW }, useWeighted: false, normalizeByLoad: false },
      overview: { recruiterSummaries: [makeSummary(opts.unscored)] },
      hmFriction,
      selectedRecruiterId: opts.selectedRecruiterId === undefined ? 'rec_1' : opts.selectedRecruiterId,
    },
    selectRecruiter,
  });
  render(
    <MemoryRouter initialEntries={['/diagnose/recruiter/rec_1']}>
      <RecruiterDetailTabV2 />
      <LocationProbe />
    </MemoryRouter>
  );
}

function rowFor(title: string): HTMLElement {
  const row = screen.getAllByRole('row').find(r => within(r).queryByText(title));
  if (!row) throw new Error(`no row for ${title}`);
  return row;
}

beforeEach(() => {
  lastLocation = '';
  lastState = null;
  openEvidence.mockReset();
  selectRecruiter.mockReset();
});

describe('Recruiter page requisitions table links', () => {
  it('links a Greenhouse req number to the job and leaves a CSV number as text', () => {
    renderPage();
    const gh = within(rowFor('Security Engineer')).getByRole('link', { name: 'Open JR900013 in Greenhouse' });
    expect(gh.getAttribute('href')).toBe(greenhouseJobUrl({ req_id: 'gh-job-4242' }));
    expect(within(rowFor('Office Lead')).queryByRole('link')).toBeNull();
    expect(within(rowFor('Office Lead')).getByText('CSV-7')).toBeTruthy();
  });

  it('opens the role page from the title', () => {
    renderPage();
    fireEvent.click(within(rowFor('Security Engineer')).getByRole('button', { name: 'Open role JR900013 · Security Engineer' }));
    expect(lastLocation).toBe(rolePath('gh-job-4242'));
  });

  it('opens the hiring manager on the Hiring Managers page; a placeholder HM stays text', () => {
    renderPage();
    fireEvent.click(within(rowFor('Security Engineer')).getByRole('button', { name: 'Open Sam Slow on Hiring managers' }));
    expect(lastLocation).toBe(hiringManagerPath('hm_slow'));
    const quiet = rowFor('Quiet Role');
    expect(within(quiet).getByText('gh-hm-unknown').closest('button')).toBeNull();
  });

  it('opens exactly the candidates the count was taken from', () => {
    renderPage();
    const row = rowFor('Security Engineer');
    fireEvent.click(within(row).getByRole('button', { name: 'Open the 3 candidates on JR900013' }));
    expect(openEvidence).toHaveBeenCalledTimes(1);
    const req = openEvidence.mock.calls[0][0] as EvidenceRequest;
    expect(req.sections).toHaveLength(1);
    expect(req.sections[0].rows.map(r => r.candidateId)).toEqual(['C1', 'C2', 'C3']);
    // A req with no candidates prints 0 and opens nothing.
    expect(within(rowFor('Quiet Role')).queryByRole('button', { name: /candidates on/ })).toBeNull();
  });

  it('opens how the complexity score was calculated, and the weights multiply to the number shown', () => {
    renderPage();
    const shown = scores.get('gh-job-4242')!.toFixed(2);
    const row = rowFor('Security Engineer');
    fireEvent.click(within(row).getByRole('button', { name: `How complexity ${shown} for JR900013 is calculated` }));
    expect(openEvidence).toHaveBeenCalledTimes(1);
    const req = openEvidence.mock.calls[0][0] as EvidenceRequest;
    expect(req.sections).toEqual([]);
    const { container } = render(<>{req.summary}</>);
    expect(container.querySelector('[data-complexity-formula]')!.textContent).toContain(`= ${shown}`);
    const weights = Array.from(container.querySelectorAll('[data-complexity-factor] dd')).map(dd => dd.textContent);
    // IC4 1.20 · Onsite 1.20 + London 0.10 · Security 1.40 · HM 80h ÷ 40h held to 1.30.
    expect(weights).toEqual(['1.20', '1.30', '1.40', '1.30']);
    expect(container.textContent).toContain('hard-market bonus 0.10 for London');
    expect(container.textContent).toContain('held to the 0.80–1.30 range');
  });

  it('shows the level with its whole text on hover, in a column wide enough to read it', () => {
    renderPage();
    const level = within(rowFor('Security Engineer')).getByText('IC4');
    expect(level.getAttribute('title')).toBe('IC4');
    expect(level.className).toContain('truncate');
  });

  it('a row click does nothing, as before: Age and Status are text', () => {
    renderPage();
    const row = rowFor('Security Engineer');
    fireEvent.click(row);
    fireEvent.click(within(row).getByText('Open'));
    expect(openEvidence).not.toHaveBeenCalled();
    expect(lastLocation).toBe('/diagnose/recruiter/rec_1');
  });
});

describe('Recruiter page: way back, role-page return, missing numbers and default weights', () => {
  it('a single recruiter\'s page has an All recruiters action that clears the pick and goes to the team', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'All recruiters' }));
    expect(selectRecruiter).toHaveBeenCalledWith(null);
    expect(lastLocation).toBe('/diagnose/recruiter');
  });

  it('the team page has no All recruiters action', () => {
    renderPage({ selectedRecruiterId: null });
    expect(screen.queryByRole('button', { name: 'All recruiters' })).toBeNull();
  });

  it('opens the role page with the way back to this page', () => {
    renderPage();
    fireEvent.click(within(rowFor('Security Engineer')).getByRole('button', { name: 'Open role JR900013 · Security Engineer' }));
    expect(lastState).toEqual({ from: '/diagnose/recruiter/rec_1', fromLabel: 'Recruiter' });
  });

  it('says "No req number" for a synced req the ATS gave none, with the internal id on hover', () => {
    const reqs = [
      ...requisitions,
      makeReq({ req_id: 'gh-job-9999', req_number: null, req_title: 'Numberless Role' }),
      makeReq({ req_id: 'csv-9', req_number: null, req_title: 'Imported Role' }),
    ];
    renderPage({ reqs });
    const cell = within(rowFor('Numberless Role')).getByText('No req number');
    expect(cell.closest('[title]')?.getAttribute('title')).toMatch(/^gh-job-9999/);
    // A CSV import's id is its own number: it shows as-is.
    expect(within(rowFor('Imported Role')).getByText('csv-9')).toBeTruthy();
    expect(within(rowFor('Office Lead')).getByText('CSV-7')).toBeTruthy();
  });

  it('marks an unscored req\'s 1.00 as the default, keeping the value', () => {
    renderPage({ unscored: 'csv-8' });
    const quiet = within(rowFor('Quiet Role')).getByRole('button', { name: /How complexity 1\.00 \(default\) for CSV-8/ });
    expect(quiet.getAttribute('title')).toBe('No complexity score; default weight 1.00');
    expect(quiet.textContent).toBe('1.00default');
    // A scored req shows its number alone.
    const scored = within(rowFor('Security Engineer')).getByRole('button', { name: /How complexity/ });
    expect(scored.getAttribute('title')).toBeNull();
    expect(scored.textContent).toBe(scores.get('gh-job-4242')!.toFixed(2));
  });

  it('the complexity drawer says the weights live in configuration, with no editor in Settings yet', () => {
    const req = reqComplexityEvidence({ req: requisitions[0], shown: scores.get('gh-job-4242')!, scored: true, hmFriction, config: DEFAULT_CONFIG });
    expect(req.note).toContain('set in this workspace\'s configuration (no editor in Settings yet)');
  });
});

describe('explainReqComplexity', () => {
  it('multiplies to the metrics run score for every req, defaults included', () => {
    for (const req of requisitions) {
      const e = explainReqComplexity(req, hmFriction, DEFAULT_CONFIG);
      const product = e.factors.reduce((p, f) => p * f.weight, 1);
      expect(product).toBeCloseTo(scores.get(req.req_id)!, 12);
      expect(e.total).toBe(scores.get(req.req_id));
    }
  });

  it('says which weights defaulted and why the HM weight is the default', () => {
    const e = explainReqComplexity(requisitions[1], hmFriction, DEFAULT_CONFIG);
    const byKey = Object.fromEntries(e.factors.map(f => [f.key, f]));
    expect(byKey.level).toMatchObject({ weight: 1, defaulted: true, source: 'Level Z9 has no weight set: default' });
    expect(byKey.market).toMatchObject({ weight: 1, defaulted: true, source: 'Location type not set: default 1.00' });
    expect(byKey.niche).toMatchObject({ weight: 1, defaulted: true, source: 'Job family not set: default' });
    expect(byKey.hm).toMatchObject({ weight: 1, defaulted: true, source: 'Default: fewer than 3 candidates interviewed' });
  });

  it('names a location type that has no market weight instead of calling it unset', () => {
    const req = { ...requisitions[1], location_type: 'On-site' as unknown as Requisition['location_type'] };
    const market = explainReqComplexity(req, hmFriction, DEFAULT_CONFIG).factors.find(f => f.key === 'market');
    expect(market).toMatchObject({ weight: 1, defaulted: true, source: 'Location type "On-site" has no market weight: default 1.00' });
  });

  it('a measured HM weight that does not print exactly gives "≈" and says the weights are rounded', () => {
    // 1.20 × 1.30 × 1.40 × 1.234 = 2.695…, shown 2.70; the printed 1.23 would give 2.69.
    const measured = [friction('hm_slow', 49.36, null, 1.234), ...hmFriction.slice(1)];
    const req = requisitions[0];
    const shown = calculateAllComplexityScores([req], createHMWeightsMap(measured), DEFAULT_CONFIG).get(req.req_id)!;
    const evidence = reqComplexityEvidence({ req, shown, scored: true, hmFriction: measured, config: DEFAULT_CONFIG });
    const { container } = render(<>{evidence.summary}</>);
    const formula = container.querySelector('[data-complexity-formula]')!.textContent;
    expect(formula).toBe(`1.20 × 1.30 × 1.40 × 1.23 ≈ ${shown.toFixed(2)}`);
    expect(container.querySelector('[data-complexity-rounding]')).not.toBeNull();
    // The exact case keeps "=" and no rounding line.
    const exact = reqComplexityEvidence({ req, shown: scores.get(req.req_id)!, scored: true, hmFriction, config: DEFAULT_CONFIG });
    const { container: c2 } = render(<>{exact.summary}</>);
    expect(c2.querySelector('[data-complexity-formula]')!.textContent).toContain('= ');
    expect(c2.querySelector('[data-complexity-rounding]')).toBeNull();
  });

  it('a hiring manager with no reading defaults, and a req the run did not score says the table counts 1.00', () => {
    const e = explainReqComplexity(requisitions[2], hmFriction, DEFAULT_CONFIG);
    expect(e.factors.find(f => f.key === 'hm')).toMatchObject({ weight: 1, defaulted: true });
    const req = reqComplexityEvidence({ req: requisitions[2], shown: 1, scored: false, hmFriction, config: DEFAULT_CONFIG });
    const { container } = render(<>{req.summary}</>);
    expect(container.querySelector('[data-complexity-unscored]')!.textContent).toContain('default 1.00');
  });
});
