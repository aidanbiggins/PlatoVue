// The Leader view's reading order and its people tables: the open roles come
// before the charts and the coverage tables, a department names its busiest
// recruiters and counts the rest, a column every row repeats is said once, and
// the Open roles tile counts the roles the ATS marks Open and names the on-hold ones it leaves out.

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { LeaderViewReport } from '../LeaderViewReport';
import { buildLeaderView } from '../../../../services/leaderViewService';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { Candidate, Requisition, User } from '../../../../types/entities';
import { CandidateDisposition, CanonicalStage, LocationRegion, LocationType, RequisitionStatus } from '../../../../types/entities';
import type { LeaderViewOpeners } from '../../../../services/leaderViewService';
import { LEADER_PANEL_HELP, LEADER_VIEW_HELP } from '../../../../help/pageHelp/views';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('file-saver', () => ({ saveAs: jest.fn() }));

const d = (iso: string) => new Date(iso);
const asOf = d('2026-09-16T12:00:00Z');
function req(o: Partial<Requisition> & { req_id: string }): Requisition {
  return { req_title: 'Engineer', function: 'Engineering', job_family: 'Exempt', level: 'P3', location_type: LocationType.Onsite, location_region: LocationRegion.AMER, location_city: null,
    opened_at: d('2026-07-01T00:00:00Z'), closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA', headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, ...o } as Requisition;
}
function cand(o: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate {
  return { name: null, source: 'Other', applied_at: d('2026-08-01T00:00:00Z'), first_contacted_at: null, current_stage: CanonicalStage.SCREEN, current_stage_entered_at: d('2026-09-10T00:00:00Z'), disposition: CandidateDisposition.Active, hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null, ...o } as Candidate;
}

const recruiters = ['Ann', 'Ben', 'Cal', 'Dee', 'Eve'];
const users: User[] = [
  { user_id: 'hm-a', name: 'Ada Manager', role: 'HiringManager' } as User,
  ...recruiters.map((name, index) => ({ user_id: `rec-${index}`, name: `${name} Recruiter`, role: 'Recruiter' } as User)),
];
// Ann carries two roles, everyone else one; one of Ben's is on hold.
const requisitions = [
  req({ req_id: 'R0', req_number: 'JR0', recruiter_id: 'rec-0' }),
  req({ req_id: 'R1', req_number: 'JR1', recruiter_id: 'rec-0' }),
  ...recruiters.slice(1).map((name, index) => req({ req_id: `R${index + 2}`, req_number: `JR${index + 2}`, recruiter_id: `rec-${index + 1}`, status: index === 0 ? RequisitionStatus.OnHold : RequisitionStatus.Open })),
];
const candidates = [cand({ candidate_id: 'c1', req_id: 'R0' })];
const pack = buildLeaderView({ requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf });
// A second department makes the Teams table worth showing.
const twoDepartments = buildLeaderView({
  requisitions: [...requisitions, req({ req_id: 'R9', req_number: 'JR9', recruiter_id: 'rec-4', business_unit: 'GLOBAL' })],
  candidates, events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf,
});
const open = new Proxy({}, { get: () => jest.fn() }) as unknown as LeaderViewOpeners;

describe('LeaderViewReport layout', () => {
  it('puts every open role right under the pipeline, before the charts and the coverage tables', () => {
    render(<LeaderViewReport pack={twoDepartments} open={open} />);
    const titles = Array.from(document.querySelectorAll('h1, h2, h3, h4')).map(node => node.textContent);
    const at = (title: string) => titles.indexOf(title);
    expect(at('Where the pipeline stands')).toBeLessThan(at('Every open role'));
    expect(at('Every open role')).toBeLessThan(at('Hiring momentum'));
    expect(at('Hiring momentum')).toBeLessThan(at('Teams and who covers them'));
    expect(at('Teams and who covers them')).toBeLessThan(at('Recruiters'));
  });

  it('skips the department chart when there is only one department to compare', () => {
    render(<LeaderViewReport pack={pack} open={open} />);
    expect(screen.queryByText('Pipeline by department')).toBeNull();
  });

  it('shows the Teams table only with two or more departments', () => {
    const { unmount } = render(<LeaderViewReport pack={pack} open={open} />);
    expect(screen.queryByText('Teams and who covers them')).toBeNull();
    unmount();
    render(<LeaderViewReport pack={twoDepartments} open={open} />);
    expect(screen.getByText('Teams and who covers them')).not.toBeNull();
  });

  it('gives the Recruiters table the Teams table\'s columns when there is no Teams table', () => {
    render(<LeaderViewReport pack={pack} open={open} />);
    const table = screen.getByRole('table', { name: 'Recruiters covering the open roles in this scope' });
    for (const header of ['To fill', 'Need attention', 'In pipeline']) expect(within(table).getByRole('columnheader', { name: new RegExp(header) })).not.toBeNull();
    expect(within(table).getAllByText('Ann Recruiter').length).toBeGreaterThan(0);
  });

  it('keeps the Recruiters table to its own columns beside a Teams table', () => {
    render(<LeaderViewReport pack={twoDepartments} open={open} />);
    const table = screen.getByRole('table', { name: 'Recruiters covering the open roles in this scope' });
    expect(within(table).queryByRole('columnheader', { name: /In pipeline/ })).toBeNull();
  });

  it('folds the stage counts into one Pipeline column, and hides Posted and Department when they say nothing', () => {
    render(<LeaderViewReport pack={pack} open={open} />);
    const table = screen.getByRole('table', { name: /^Open roles with / });
    expect(within(table).getByRole('columnheader', { name: /Pipeline/ })).not.toBeNull();
    for (const header of ['Review', 'Interview', 'Offer', 'Active', 'Posted']) expect(within(table).queryByRole('columnheader', { name: new RegExp(`^${header}`) })).toBeNull();
    // A department is recorded, so its column stays.
    expect(within(table).queryByRole('columnheader', { name: /Department/ })).not.toBeNull();
  });

  it('drops the Department column, and says why once, when no role has a department', () => {
    const noTeam = buildLeaderView({
      requisitions: requisitions.map(r => ({ ...r, business_unit: null }) as Requisition), candidates, events: [], users, config: DEFAULT_CONFIG,
      filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf,
    });
    render(<LeaderViewReport pack={noTeam} open={open} />);
    const table = screen.getByRole('table', { name: /^Open roles with / });
    expect(within(table).queryByRole('columnheader', { name: /Department/ })).toBeNull();
    // Said once, over Every open role; the Recruiters panel does not repeat it.
    expect(screen.getAllByText('No open role has a department recorded.')).toHaveLength(1);
    expect(screen.queryByText('Teams and who covers them')).toBeNull();
  });

  it('names a department\'s three busiest recruiters and counts the rest', () => {
    render(<LeaderViewReport pack={twoDepartments} open={open} />);
    const row = screen.getByRole('row', { name: 'BETA' });
    // Ben's only role is on hold, so he covers no open role.
    expect(within(row).getByText(/^Ann Recruiter \(2\), /).textContent).toBe('Ann Recruiter (2), Cal Recruiter (1), Dee Recruiter (1) +1 more');
  });

  it('says a department every recruiter shares once, instead of on every row', () => {
    render(<LeaderViewReport pack={pack} open={open} />);
    expect(screen.getByText('All in BETA')).not.toBeNull();
    expect(screen.queryByRole('columnheader', { name: /Departments covered/ })).toBeNull();
  });

  it('starts the momentum at the first week with data, and counts only those weeks', () => {
    render(<LeaderViewReport pack={pack} open={open} />);
    const weeks = pack.momentum.filter(week => week.covered !== false).length;
    expect(weeks).toBeLessThan(pack.momentum.length);
    expect(screen.getByText(new RegExp(`in the ${weeks} weeks with data`))).not.toBeNull();
  });

  it('words the time-to-fill tile in hires', () => {
    render(<LeaderViewReport pack={pack} open={open} />);
    expect(screen.getByText('no hires in the last 12 months')).not.toBeNull();
  });

  it('says on-hold roles are not counted in the open-role count, and leaves what attention counts to its "?"', () => {
    render(<LeaderViewReport pack={pack} open={open} />);
    // 5 roles in the ATS as Open (R0, R1, R3, R4, R5); R2 is on hold and not counted.
    expect(pack.summary.openRoles).toBe(5);
    expect(pack.summary.paused).toBe(1);
    expect(screen.getByText(/^1 on hold, not counted · /)).not.toBeNull();
    expect(screen.queryByText('Waiting longer than usual, or not moving')).toBeNull();
    expect(screen.getByRole('button', { name: 'More info about Need attention' })).not.toBeNull();
  });

  it('gives each panel a "?" with the page help\'s own sentence', () => {
    render(<LeaderViewReport pack={twoDepartments} open={open} />);
    for (const title of ['Where the pipeline stands', 'Every open role', 'Hiring momentum', 'Teams and who covers them', 'Recruiters']) {
      expect(screen.getByRole('button', { name: `About ${title}` })).not.toBeNull();
    }
    const help = LEADER_VIEW_HELP as { howItWorks: string; watchOutFor: string[] };
    for (const key of ['pipelineStands', 'orgTiles', 'pipelineByDepartment', 'momentum', 'teams', 'recruiters'] as const) expect(help.howItWorks).toContain(LEADER_PANEL_HELP[key]);
    expect(help.watchOutFor).toContain(LEADER_PANEL_HELP.everyOpenRole);
  });
});
