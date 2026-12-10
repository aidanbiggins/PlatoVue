/**
 * WeeklyHiringUpdate panel (the ExecBrief modal's second report mode).
 *
 * The panel does no arithmetic: it renders the pack, renders "—" wherever a
 * value is unknown, masks person names in privacy mode, and hands the same
 * numbers over as plain text.
 *
 * The pack carries no candidate names (rows carry ids). A permitted account
 * sees the new hire's name because the wrapper resolves the hires on screen
 * through the candidate name store and passes them to the view; an account
 * without the grant gets no "New hire" column at all; copied and downloaded
 * text never carries one.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { WeeklyHiringUpdate } from '../WeeklyHiringUpdate';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { buildWeeklyHiringUpdate, NAMES_NOT_IN_TEXT } from '../../../../services/weeklyHiringUpdateService';
import type { WeeklyHiringUpdatePack } from '../../../../services/weeklyHiringUpdateService';
import { DEFAULT_CONFIG } from '../../../../types/config';
import {
  CandidateDisposition,
  CandidateSource,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
  UserRole,
} from '../../../../types/entities';
import type { Candidate, Requisition, User } from '../../../../types/entities';
import type { MetricFilters } from '../../../../types/metrics';

const mockUseAuth = jest.fn();
const mockResolve = jest.fn();
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: (...a: unknown[]) => mockResolve(...a),
}));

const ORG = '10000000-0000-0000-0000-000000000001';
const AS_OF = new Date(2026, 8, 8, 9, 0, 0); // Tue 8 Sep 2026

/**
 * What the protected name store holds. Synthetic people only. The backfill
 * hire (h-week-backfill) has no entry: the ATS never recorded a name.
 */
const STORED_NAMES = new Map<string, string>([
  ['h-week-new', 'Candidate Gamma'],
  ['h-thisweek', 'Candidate Epsilon'],
]);

function d(y: number, m: number, day: number): Date {
  return new Date(y, m - 1, day, 12, 0, 0);
}

function makeReq(overrides: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_title: 'Senior Project Engineer',
    function: 'Engineering',
    job_family: null,
    level: null,
    location_type: LocationType.Onsite,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: d(2025, 1, 1),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'u-hm1',
    recruiter_id: 'u-rec1',
    business_unit: null,
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function hire(id: string, when: Date, reqId: string, atsCandidateId: string | null = null): Candidate {
  return {
    candidate_id: id,
    req_id: reqId,
    ats_candidate_id: atsCandidateId,
    source: CandidateSource.Inbound,
    applied_at: null,
    first_contacted_at: null,
    current_stage: 'HIRED',
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    hired_at: when,
    offer_extended_at: null,
    offer_accepted_at: null,
  };
}

const REQS: Requisition[] = [
  makeReq({ req_id: 'R-NEW', req_number: 'JR100', req_title: 'Director, Direct Procurement', raw_data: { custom_fields: { additional_headcount_or_replacement: 'New Headcount' } } }),
  makeReq({ req_id: 'R-BF', req_number: 'JR200', req_title: 'Senior Project Engineer', hiring_manager_id: 'u-hm2', headcount_type: HeadcountType.Backfill }),
];

const USERS: User[] = [
  { user_id: 'u-rec1', name: 'Dana Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'u-hm1', name: 'Hiring Manager Beta', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
  { user_id: 'u-hm2', name: 'Hiring Manager Delta', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
];

const FILTERS: MetricFilters = {
  dateRange: { startDate: d(2026, 9, 7), endDate: d(2026, 9, 8) },
  useWeighted: false,
  normalizeByLoad: false,
};

function makePack(): WeeklyHiringUpdatePack {
  const candidates: Candidate[] = [
    // July: 1 hire. August: 2 hires (the last closed month). September: 2.
    hire('h-jul', d(2026, 7, 8), 'R-NEW'),
    hire('h-aug-1', d(2026, 8, 5), 'R-NEW'),
    // Last week (Sun 30 Aug – Sat 5 Sep): one New whose name the store holds,
    // one Backfill whose new hire the ATS never named.
    hire('h-week-new', d(2026, 8, 31), 'R-NEW', '77'),
    hire('h-week-backfill', d(2026, 9, 2), 'R-BF'),
    // This week, to date.
    hire('h-thisweek', d(2026, 9, 7), 'R-NEW'),
  ];
  return buildWeeklyHiringUpdate({
    requisitions: REQS,
    candidates,
    events: [],
    users: USERS,
    config: DEFAULT_CONFIG,
    filters: FILTERS,
    asOf: AS_OF,
  });
}

function renderPanel(masked = false) {
  window.localStorage.setItem('dataMaskingEnabled', String(masked));
  return render(
    <DataMaskingProvider>
      <WeeklyHiringUpdate pack={makePack()} orgName="Contoso Ltd" />
    </DataMaskingProvider>,
  );
}

/** The New hire column is on screen once the store has answered. */
async function waitForNewHireColumn() {
  await waitFor(() => expect(screen.getByText('New hire')).toBeTruthy());
}

beforeEach(() => {
  window.localStorage.clear();
  // Default: a signed-in member who holds candidate_names.view. The store
  // answers only for the ids it was asked about, like the real service.
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });
  mockResolve.mockImplementation(async (_orgId: string, ids: string[]) => ({
    names: new Map(ids.filter((id) => STORED_NAMES.has(id)).map((id) => [id, STORED_NAMES.get(id) as string])),
    status: 'ok',
  }));
});

describe('WeeklyHiringUpdate', () => {
  it('renders the deterministic headline sentences', async () => {
    renderPanel();
    const headline = screen.getByTestId('hiring-update-headline');
    expect(headline.textContent).toContain('August closed at 2 hires, up from 1 in July.');
    expect(headline.textContent).toContain('Last week closed at 2 hires. This week is at 1 so far.');
    await waitForNewHireColumn();
  });

  it('names the week window and its convention', async () => {
    renderPanel();
    expect(screen.getByText(/Week of Aug 31 – Sep 6/)).toBeTruthy();
    expect(screen.getByText(/weeks run Monday to Sunday/)).toBeTruthy();
    await waitForNewHireColumn();
  });

  it('groups the roles filled by headcount kind', async () => {
    renderPanel();
    expect(screen.getByText('Roles filled last week (2)')).toBeTruthy();
    expect(screen.getByTestId('roles-filled-groups').textContent).toBe('New positions (1) · Backfills (1)');
    await waitForNewHireColumn();
  });

  it('asks the name store only for the hires on screen', async () => {
    renderPanel();
    await waitForNewHireColumn();
    // Last week's two hires, and nothing from July, August or this week.
    expect(mockResolve).toHaveBeenCalledTimes(1);
    expect(mockResolve).toHaveBeenCalledWith(ORG, ['h-week-backfill', 'h-week-new'], expect.anything());
  });

  it('renders an em dash for a new hire the store has no name for', async () => {
    renderPanel();
    await waitForNewHireColumn();
    const row = screen.getByText('Senior Project Engineer').closest('tr') as HTMLElement;
    expect(within(row).getByText('Hiring Manager Delta')).toBeTruthy();
    // The hiring manager and recruiter are known, so the only unknown in this
    // row is the New hire cell.
    expect(within(row).getByText('—')).toBeTruthy();
  });

  it('shows the new hire to a permitted account when privacy mode is off', async () => {
    renderPanel(false);
    await waitFor(() => expect(screen.getByText('Candidate Gamma')).toBeTruthy());
    expect(screen.getByText('Hiring Manager Beta')).toBeTruthy();
    const row = screen.getByText('Director, Direct Procurement').closest('tr') as HTMLElement;
    expect(within(row).getByText('Candidate Gamma')).toBeTruthy();
    // This week's hire is not in last week's roles filled, so its name is not on screen.
    expect(screen.queryByText('Candidate Epsilon')).toBeNull();
  });

  it('renders no New hire column for an account without the grant', async () => {
    mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: false });
    const { container } = renderPanel(false);
    // Employee names stay; the candidate column is absent, not blank, and
    // the store is never asked.
    expect(screen.getByText('Hiring Manager Beta')).toBeTruthy();
    expect(screen.queryByText('New hire')).toBeNull();
    expect(container.innerHTML).not.toContain('Candidate Gamma');
    expect(container.innerHTML).not.toContain('h-week-new');
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('masks person names when privacy mode is on', async () => {
    const { container } = renderPanel(true);
    await waitForNewHireColumn();
    expect(screen.queryByText('Candidate Gamma')).toBeNull();
    expect(screen.queryByText('Hiring Manager Beta')).toBeNull();
    expect(screen.queryByText('Dana Recruiter')).toBeNull();
    expect(container.innerHTML).not.toContain('Candidate Gamma');
    // The resolved new-hire name is pseudonymised on this device, not dropped:
    // hiring manager, new hire and recruiter each read as a Person_ label.
    const row = screen.getByText('Director, Direct Procurement').closest('tr') as HTMLElement;
    expect(within(row).getAllByText(/^Person_/)).toHaveLength(3);
    // The role itself is not a person and stays readable.
    expect(screen.getByText('Director, Direct Procurement')).toBeTruthy();
  });

  it('states the live offer book', async () => {
    renderPanel();
    expect(screen.getByText(/Offers out: 0 live now/)).toBeTruthy();
    await waitForNewHireColumn();
  });

  it('copies the same numbers as plain text, with bullets, no markdown table and no candidate name', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    renderPanel();
    // The name is on screen for this account; it still stays out of the text.
    await waitFor(() => expect(screen.getByText('Candidate Gamma')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Copy as text/i }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const text = writeText.mock.calls[0][0] as string;
    expect(text).toContain('Weekly hiring update — Contoso Ltd');
    expect(text).toContain('August closed at 2 hires, up from 1 in July.');
    expect(text).toContain('Last week closed at 2 hires. This week is at 1 so far.');
    expect(text).toContain('Roles filled last week (2)');
    expect(text).toContain('• Director, Direct Procurement - Hiring Manager Beta\n');
    expect(text).toContain('• Senior Project Engineer - Hiring Manager Delta\n');
    expect(text).not.toContain('Candidate Gamma');
    expect(text).not.toContain('h-week-new');
    expect(text).not.toContain('|');
    expect(text.trimEnd().endsWith(NAMES_NOT_IN_TEXT)).toBe(true);

    await screen.findByText('Copied');
  });

  it('masks the employee names in the copied text too', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    renderPanel(true);
    await waitForNewHireColumn();
    fireEvent.click(screen.getByRole('button', { name: /Copy as text/i }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const text = writeText.mock.calls[0][0] as string;
    expect(text).not.toContain('Candidate Gamma');
    expect(text).not.toContain('Hiring Manager Beta');
    expect(text).toContain('Director, Direct Procurement');
    expect(text.trimEnd().endsWith(NAMES_NOT_IN_TEXT)).toBe(true);
  });
});
