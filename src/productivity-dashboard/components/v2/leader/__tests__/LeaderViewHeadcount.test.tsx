// The open-roles table says whether each role is a new position, a backfill
// or unbudgeted, sorts on it, and never guesses when the ATS said nothing.

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { LeaderViewReport } from '../LeaderViewReport';
import { buildLeaderView } from '../../../../services/leaderViewService';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { Requisition, User } from '../../../../types/entities';
import { LocationRegion, LocationType, RequisitionStatus } from '../../../../types/entities';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('file-saver', () => ({ saveAs: jest.fn() }));

const d = (iso: string) => new Date(iso);
const asOf = d('2026-09-16T12:00:00Z');
const headcount = (value: string | null) => (value === null ? null : { custom_fields: { additional_headcount_or_replacement: value } });
function req(o: Partial<Requisition> & { req_id: string }): Requisition {
  return { req_title: 'Engineer', function: 'Engineering', job_family: 'Exempt', level: 'P3', location_type: LocationType.Onsite, location_region: LocationRegion.AMER, location_city: null,
    opened_at: d('2026-07-01T00:00:00Z'), closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA', headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, ...o } as Requisition;
}
const users: User[] = [{ user_id: 'hm-a', name: 'Ada Manager', role: 'HiringManager' } as User, { user_id: 'rec-1', name: 'Rae Recruiter', role: 'Recruiter' } as User];
const requisitions = [
  req({ req_id: 'R1', req_number: 'JR1', req_title: 'Electrical Engineer', raw_data: headcount('Backfill') } as Partial<Requisition> & { req_id: string }),
  req({ req_id: 'R2', req_number: 'JR2', req_title: 'Process Engineer', raw_data: headcount('New Headcount') } as Partial<Requisition> & { req_id: string }),
  req({ req_id: 'R3', req_number: 'JR3', req_title: 'Controls Engineer', raw_data: headcount('Unapproved Position') } as Partial<Requisition> & { req_id: string }),
  req({ req_id: 'R4', req_number: 'JR4', req_title: 'Site Lead', raw_data: headcount(null) } as Partial<Requisition> & { req_id: string }),
];
const pack = buildLeaderView({ requisitions, candidates: [], events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf });

const table = () => screen.getByRole('table', { name: /Open roles with where each is posted/ });
const headcountOf = (reqNumber: string) => {
  const row = within(table()).getAllByRole('row').find(r => r.textContent?.includes(reqNumber))!;
  const index = within(table()).getAllByRole('columnheader').findIndex(h => h.textContent?.includes('Headcount'));
  return within(row).getAllByRole('cell')[index].textContent;
};

describe('LeaderViewReport headcount', () => {
  it('shows each open role as a new position, a backfill, unbudgeted or not recorded', () => {
    render(<LeaderViewReport pack={pack} />);
    expect(headcountOf('JR1')).toBe('Backfill');
    expect(headcountOf('JR2')).toBe('New position');
    expect(headcountOf('JR3')).toBe('Unbudgeted');
    expect(headcountOf('JR4')).toBe('Not recorded');
  });

  it('sorts on it: new, backfill, unbudgeted, then the rest', () => {
    render(<LeaderViewReport pack={pack} />);
    fireEvent.click(within(table()).getByRole('columnheader', { name: /Headcount/ }));
    const order = within(table()).getAllByRole('row').slice(1).map(r => r.textContent?.match(/JR\d/)?.[0]);
    const asc = ['JR2', 'JR1', 'JR3', 'JR4'];
    expect([asc, [...asc].reverse()]).toContainEqual(order);
  });

  it('shows a dash, not a guess, on a role shared before the field existed', () => {
    const old = { ...pack, roles: pack.roles.map(role => ({ ...role, headcount: undefined, headcountRecorded: undefined })) };
    render(<LeaderViewReport pack={old} />);
    expect(headcountOf('JR1')).not.toMatch(/Backfill|Not recorded/);
  });
});
