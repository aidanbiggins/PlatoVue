// Group by on the open-roles table: the same rows, split under headers that
// roll them up, on the app page and the login-free page alike.

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LeaderViewReport } from '../LeaderViewReport';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { buildLeaderView } from '../../../../services/leaderViewService';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { Candidate, Requisition, User } from '../../../../types/entities';
import { CandidateDisposition, CanonicalStage, LocationRegion, LocationType, RequisitionStatus } from '../../../../types/entities';
import { saveAs } from 'file-saver';
import type { LeaderViewOpeners } from '../../../../services/leaderViewService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('file-saver', () => ({ saveAs: jest.fn() }));
// A role's offer lines name the application (the signed-in page's openers include them).
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null, canViewCandidateNames: true }) }));
jest.mock('../../../../hooks/useCandidateNames', () => ({ useCandidateNames: () => ({ names: new Map(), status: 'ok', loading: false }) }));

const d = (iso: string) => new Date(iso);
const asOf = d('2026-09-16T12:00:00Z');
function req(o: Partial<Requisition> & { req_id: string }): Requisition {
  return { req_title: 'Engineer', function: 'Engineering', job_family: 'Exempt', level: 'P3', location_type: LocationType.Onsite, location_region: LocationRegion.AMER, location_city: null,
    opened_at: d('2026-07-01T00:00:00Z'), closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA', headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, ...o } as Requisition;
}
function cand(o: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate {
  return { name: null, source: 'Other', applied_at: d('2026-08-01T00:00:00Z'), first_contacted_at: null, current_stage: CanonicalStage.SCREEN, current_stage_entered_at: d('2026-09-10T00:00:00Z'), disposition: CandidateDisposition.Active, hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null, ...o } as Candidate;
}
const users: User[] = [
  { user_id: 'hm-a', name: 'Ada Manager', role: 'HiringManager' } as User,
  { user_id: 'hm-b', name: 'Bo Manager', role: 'HiringManager' } as User,
  { user_id: 'rec-1', name: 'Rae Recruiter', role: 'Recruiter' } as User,
];
const requisitions = [
  req({ req_id: 'R1', req_number: 'JR1', req_title: 'Electrical Engineer', hiring_manager_id: 'hm-a' } as Partial<Requisition> & { req_id: string }),
  req({ req_id: 'R2', req_number: 'JR2', req_title: 'Process Engineer', hiring_manager_id: 'hm-b' } as Partial<Requisition> & { req_id: string }),
  req({ req_id: 'R3', req_number: 'JR3', req_title: 'Controls Engineer', hiring_manager_id: 'hm-a' } as Partial<Requisition> & { req_id: string }),
];
const candidates = [
  cand({ candidate_id: 'c1', req_id: 'R1', current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-09-12T00:00:00Z') }),
  cand({ candidate_id: 'c2', req_id: 'R2', current_stage: CanonicalStage.SCREEN }),
];
// The picker: open the combobox, choose from its listbox.
const pick = (label: string) => {
  fireEvent.click(screen.getByRole('combobox', { name: 'Group by' }));
  fireEvent.click(within(screen.getByRole('listbox', { name: 'Group by' })).getByRole('option', { name: label }));
};
const groupLabel = (g: HTMLElement) => (g.querySelector('.text-sm.font-medium') as HTMLElement).textContent;

const pack = buildLeaderView({ requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf });

describe('LeaderViewReport grouping', () => {
  it('starts ungrouped, and groups the open roles under hiring managers with a rollup per group', () => {
    render(<LeaderViewReport pack={pack} />);
    expect(screen.queryAllByTestId('role-group')).toHaveLength(0);
    pick('Hiring manager');
    const groups = screen.getAllByTestId('role-group');
    expect(groups).toHaveLength(2);
    expect(groupLabel(groups[0])).toBe('Ada Manager');
    expect(within(groups[0]).getByText(/2 roles · /)).toBeTruthy();
    expect(groupLabel(groups[1])).toBe('Bo Manager');
    expect(within(groups[0]).getAllByRole('row')).toHaveLength(3); // header + 2 roles
  });

  it('groups by stage in pipeline order', () => {
    render(<LeaderViewReport pack={pack} />);
    pick('Stage');
    const labels = screen.getAllByTestId('role-group').map(groupLabel);
    expect(labels).toEqual(['Offer out', 'Screening', 'No candidates']);
  });

  it('is controlled by the page when the page keeps it in the link', () => {
    const onGroupByChange = jest.fn();
    render(<LeaderViewReport pack={pack} groupBy="recruiter" onGroupByChange={onGroupByChange} />);
    const groups = screen.getAllByTestId('role-group');
    expect(groups).toHaveLength(1);
    expect(groupLabel(groups[0])).toBe('Rae Recruiter');
    pick('Status');
    expect(onGroupByChange).toHaveBeenCalledWith('status');
  });
});

describe('LeaderViewReport downloads', () => {
  const openers = new Proxy({}, { get: () => jest.fn() }) as unknown as LeaderViewOpeners;

  it('offers CSV and Excel on the signed-in page, in the on-screen order and grouping', async () => {
    render(<LeaderViewReport pack={pack} open={openers} groupBy="hiringManager" onGroupByChange={jest.fn()} />, { wrapper: DataMaskingProvider });
    fireEvent.click(screen.getByRole('button', { name: 'Export open roles as CSV' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export open roles as Excel' }));
    const calls = (saveAs as jest.Mock).mock.calls;
    // The Excel library loads on the click.
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0][1]).toMatch(/^open-roles-all-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(calls[1][1]).toMatch(/\.xlsx$/);
    expect(calls[0][0]).toBeInstanceOf(Blob);
  });

  it('offers no download on the login-free page', () => {
    render(<LeaderViewReport pack={pack} />);
    expect(screen.queryByRole('button', { name: /Export open roles/ })).toBeNull();
  });
});
