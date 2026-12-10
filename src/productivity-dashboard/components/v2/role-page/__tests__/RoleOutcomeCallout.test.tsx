/**
 * The role's outcome line: an accepted offer with its start day (never a day
 * early west of UTC), the openings filled, the offers still out; each line
 * opens its rows, and the application named in it opens the candidate's page;
 * nothing at all when there is nothing decided.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { RoleOutcomeCallout } from '../RoleOutcomeCallout';
import { buildRoleOutcome } from '../../../../services/roleOutcomeService';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { CandidateDisposition, RequisitionStatus, type Candidate, type Requisition } from '../../../../types/entities';

const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null, canViewCandidateNames: true }) }));
const mockNames = new Map<string, string>();
jest.mock('../../../../hooks/useCandidateNames', () => ({ useCandidateNames: () => ({ names: mockNames, status: 'ok', loading: false }) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  prefetchCandidateNames: () => undefined,
  organizationHasCandidateNames: async () => true,
}));

// Greenhouse sends a bare start date, stored at UTC midnight.
const ghDay = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const today = new Date(2026, 9, 5, 15, 0);

const req = (extra: Partial<Requisition> = {}) => ({
  req_id: 'gh-job-100', req_number: 'JR100', req_title: 'Platform Software Engineer', status: RequisitionStatus.Open,
  opened_at: new Date(2026, 6, 1), recruiter_id: 'gh-recruiter-5', hiring_manager_id: 'gh-hm-8', raw_data: {}, ...extra,
} as unknown as Requisition);
const candidate = (id: string, extra: Partial<Candidate> = {}): Candidate => ({
  candidate_id: id, req_id: 'gh-job-100', ats_candidate_id: id.replace('gh-app-', ''), disposition: CandidateDisposition.Active,
  current_stage: 'OFFER', source: 'Referral', applied_at: new Date(2026, 7, 1), hired_at: null, offer_extended_at: null, offer_accepted_at: null, ...extra,
} as unknown as Candidate);
const hire = (id: string, extra: Partial<Candidate> = {}) => candidate(id, {
  disposition: CandidateDisposition.Hired, current_stage: 'HIRED', hired_at: new Date(2026, 9, 5, 10, 30),
  offer_extended_at: new Date(2026, 8, 28), offer_accepted_at: new Date(2026, 9, 5, 10, 30), planned_start_at: ghDay(2026, 10, 19), ...extra,
});
const filledOpening = { raw_data: { openings: [{ id: 501, status: 'closed', application_id: 111, opened_at: '2026-07-01T00:00:00Z' }], openings_observed: true }, openings_count: 1 } as Partial<Requisition>;

function renderCallout(role: Requisition, candidates: Candidate[], masked = false) {
  localStorage.setItem('dataMaskingEnabled', String(masked));
  const outcome = buildRoleOutcome(role, candidates, today, today);
  return render(
    <DataMaskingProvider>
      <RoleOutcomeCallout req={role} outcome={outcome} candidates={candidates} requisitions={[role]} users={[]} stageMapping={DEFAULT_CONFIG.stageMapping} today={today} />
    </DataMaskingProvider>
  );
}

/** The whole line a lead button starts: the application and the details follow it. */
const lineOf = (lead: HTMLElement) => lead.closest('li') as HTMLElement;

beforeEach(() => { mockOpenEvidence.mockReset(); mockNames.clear(); });

it('renders nothing when the role has no accepted and no pending offer', () => {
  const { container } = renderCallout(req(filledOpening), [candidate('gh-app-1', { current_stage: 'SCREEN' })]);
  expect(container.querySelector('section')).toBeNull();
});

it('calls out an accepted offer with its start day, never a day early west of UTC', () => {
  mockNames.set('gh-app-111', 'Arlo Yates');
  renderCallout(req(filledOpening), [hire('gh-app-111')]);
  const lead = screen.getByRole('button', { name: /^Offer accepted/ });
  const line = lineOf(lead);
  expect(line.textContent).toContain('Arlo Yates');
  // Stored as 2026-10-19T00:00Z, which reads as Sun Oct 18 in the Americas.
  expect(line.textContent).toContain('starts Mon Oct 19, 2026');
  expect(line.textContent).not.toContain('Oct 18');
  expect(line.textContent).toContain('marked hired Oct 5');
  // The lead names the whole line for a screen reader, the application apart.
  expect(lead.getAttribute('aria-label')).toBe('Offer accepted, starts Mon Oct 19, 2026, marked hired Oct 5');
  fireEvent.click(lead);
  const request = mockOpenEvidence.mock.calls[0][0];
  expect(request.sections[0].rows.map((row: { candidateId: string }) => row.candidateId)).toEqual(['gh-app-111']);
  expect(request.sections[0].dateHeader).toBe('Starts on');
  expect(request.sections[0].measureHeader).toBe('Marked hired');
  const at: Date = request.sections[0].rows[0].at;
  expect([at.getFullYear(), at.getMonth() + 1, at.getDate()]).toEqual([2026, 10, 19]);
});

it('says when no start date was recorded', () => {
  renderCallout(req(filledOpening), [hire('gh-app-111', { planned_start_at: null })]);
  expect(lineOf(screen.getByRole('button', { name: /^Offer accepted/ })).textContent).toContain('start date not recorded');
});

it('masks the candidate name when masking is on', () => {
  mockNames.set('gh-app-111', 'Arlo Yates');
  renderCallout(req(filledOpening), [hire('gh-app-111')], true);
  expect(lineOf(screen.getByRole('button', { name: /^Offer accepted/ })).textContent).not.toContain('Arlo');
});

it('counts the openings filled and opens the applications that filled them', () => {
  renderCallout(req(filledOpening), [hire('gh-app-111')]);
  const line = screen.getByRole('button', { name: /^1 of 1 openings filled/ });
  fireEvent.click(line);
  const request = mockOpenEvidence.mock.calls[0][0];
  expect(request.sections[0].rows.map((row: { candidateId: string }) => row.candidateId)).toEqual(['gh-app-111']);
});

it('says the openings are not settled rather than counting them', () => {
  renderCallout(req(), [hire('gh-app-111')]);
  expect(screen.getByText('Openings not settled in the ATS data for this role')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /openings filled/ })).toBeNull();
});

it('lists an offer still out beneath, and opens it as an outstanding offer', () => {
  renderCallout(req({ raw_data: { openings: [{ id: 501, status: 'open', application_id: null }], openings_observed: true }, openings_count: 1 } as Partial<Requisition>),
    [candidate('gh-app-222', { offer_extended_at: new Date(2026, 8, 30, 12) })]);
  const lead = screen.getByRole('button', { name: /^Offer out/ });
  expect(lineOf(lead).textContent).toContain('extended Sep 30');
  expect(screen.getByRole('button', { name: /^0 of 1 openings filled/ }).textContent).toBe('0 of 1 openings filled·1 still open');
  expect(screen.queryByText(/Offer accepted/)).toBeNull();
  fireEvent.click(lead);
  const section = mockOpenEvidence.mock.calls[0][0].sections[0];
  expect(section.shape).toBe('outstandingOffer');
  expect(section.rows[0].outstanding.openings).toBe(1);
});

describe('offers out: days out and expiry', () => {
  const offerLine = (extra: Partial<Candidate>) => {
    renderCallout(req(), [candidate('gh-app-222', { offer_extended_at: new Date(2026, 8, 30, 12), ...extra })]);
    return lineOf(screen.getByRole('button', { name: /^Offer out/ }));
  };

  it('says how long the offer has been out and when it lapses, each beside its date', () => {
    const line = offerLine({ offer_expires_at: new Date(2026, 9, 12, 12) });
    expect(line.textContent).toContain('extended Sep 30 · 5 days out');
    expect(line.textContent).toContain('expires Oct 12 · in 7 days');
    expect(screen.getByText('expires Oct 12 · in 7 days').className).toContain('text-muted-foreground');
  });

  it('tones an offer three days or fewer from lapsing amber, as the Offers out table does', () => {
    offerLine({ offer_expires_at: new Date(2026, 9, 7, 12) });
    expect(screen.getByText('expires Oct 7 · in 2 days').className).toContain('text-warning');
  });

  it('says a lapsed offer lapsed, in red, with how long ago', () => {
    offerLine({ offer_expires_at: new Date(2026, 9, 1, 12) });
    expect(screen.getByText('lapsed Oct 1 · 4 days ago').className).toContain('text-destructive');
  });

  it('says when no expiry was recorded rather than guessing one', () => {
    expect(offerLine({ offer_expires_at: null }).textContent).toContain('no expiry recorded');
  });
});

describe('at Offer with nothing sent', () => {
  const atOffer = (id: string, entered: Date | null) => candidate(id, { current_stage: 'OFFER', current_stage_entered_at: entered } as Partial<Candidate>);
  const renderWith = (notSent: Candidate[], others: Candidate[] = []) => {
    localStorage.setItem('dataMaskingEnabled', 'false');
    const role = req();
    const all = [...notSent, ...others];
    return render(
      <DataMaskingProvider>
        <RoleOutcomeCallout req={role} outcome={buildRoleOutcome(role, all, today, today)} candidates={all} requisitions={[role]} users={[]} stageMapping={DEFAULT_CONFIG.stageMapping} today={today} notSent={notSent} />
      </DataMaskingProvider>
    );
  };

  it('lists each one apart from the offers out, with how long they have been at Offer, and opens it', () => {
    renderWith([atOffer('gh-app-301', new Date(2026, 8, 28, 9)), atOffer('gh-app-302', null)]);
    const leads = screen.getAllByRole('button', { name: /^At Offer, nothing sent/ });
    expect(leads).toHaveLength(2);
    expect(lineOf(leads[0]).textContent).toContain('at Offer since Sep 28 · 7 days');
    expect(lineOf(leads[1]).textContent).toContain('stage entry not recorded');
    expect(screen.queryByRole('button', { name: /^Offer out/ })).toBeNull();
    fireEvent.click(leads[0]);
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.title).toBe('Platform Software Engineer · At Offer, nothing sent');
    expect(request.sections[0].key).toBe('notSent');
    expect(request.sections[0].dateHeader).toBe('Entered on');
    expect(request.sections[0].rows.map((row: { candidateId: string }) => row.candidateId)).toEqual(['gh-app-301']);
  });

  it('renders the callout for a role whose only news is an offer being prepared', () => {
    renderWith([atOffer('gh-app-301', new Date(2026, 8, 28, 9))]);
    expect(screen.getByRole('region', { name: 'Role outcome' })).toBeTruthy();
  });
});

describe('the application in a line', () => {
  let location = '';
  function LocationProbe() { const here = useLocation(); location = here.pathname; return null; }
  const renderInApp = (candidates: Candidate[]) => {
    localStorage.setItem('dataMaskingEnabled', 'false');
    const role = req(filledOpening);
    return render(
      <MemoryRouter initialEntries={['/open-req-status/gh-job-100']}>
        <DataMaskingProvider>
          <RoleOutcomeCallout req={role} outcome={buildRoleOutcome(role, candidates, today, today)} candidates={candidates} requisitions={[role]} users={[]} stageMapping={DEFAULT_CONFIG.stageMapping} today={today} />
          <LocationProbe />
        </DataMaskingProvider>
      </MemoryRouter>
    );
  };

  it('opens the candidate\'s page in one click, without also opening the line\'s rows', () => {
    mockNames.set('gh-app-111', 'Arlo Yates');
    renderInApp([hire('gh-app-111')]);
    const line = lineOf(screen.getByRole('button', { name: /^Offer accepted/ }));
    fireEvent.click(within(line).getByRole('button', { name: 'Arlo Yates' }));
    expect(location).toBe('/candidates/gh-app-111');
    expect(mockOpenEvidence).not.toHaveBeenCalled();
  });

  it('opens the line\'s rows from anywhere else on it, the details included', () => {
    renderInApp([hire('gh-app-111')]);
    const line = lineOf(screen.getByRole('button', { name: /^Offer accepted/ }));
    fireEvent.click(within(line).getByText('starts Mon Oct 19, 2026'));
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    expect(mockOpenEvidence.mock.calls[0][0].sections[0].rows.map((row: { candidateId: string }) => row.candidateId)).toEqual(['gh-app-111']);
    expect(location).toBe('/open-req-status/gh-job-100');
  });

  it('keeps each line 44px tall on a phone and the line\'s own height from md up', () => {
    renderInApp([hire('gh-app-111')]);
    const lead = screen.getByRole('button', { name: /^Offer accepted/ });
    // The line, past the span that keeps the lead and its "·" together.
    expect((lead.closest('div') as HTMLElement).className).toContain('min-h-[44px]');
    expect((lead.closest('div') as HTMLElement).className).toContain('md:min-h-0');
    expect(lead.className).toContain('min-h-[44px]');
    expect(lead.className).toContain('md:min-h-0');
    expect(screen.getByRole('button', { name: /^1 of 1 openings filled/ }).className).toContain('md:min-h-0');
  });
});
