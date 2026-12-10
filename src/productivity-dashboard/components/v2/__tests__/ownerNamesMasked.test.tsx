/**
 * With Mask data on, the names that open a person's page are masked like
 * every other person label: an action's owner (a link for a recruiter, text
 * for a team) and the recruiter an on-track plan was set to. The link still
 * opens the right page; only ids travel.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ActionDetailModal } from '../ActionDetailModal';
import { ShowYourWorkDrawer } from '../on-track-plan/ShowYourWorkDrawer';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { recruiterPath } from '../../../routes/entityPaths';
import type { ActionItem } from '../../../types/actionTypes';
import type { ShowYourWork } from '../../../types/onTrackPlanTypes';
import type { User } from '../../../types/entities';

jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, canViewCandidateNames: false }) }));

const action = (o: Partial<ActionItem> = {}): ActionItem => ({
  action_id: 'a1', action_type: 'PROCESS_OPTIMIZATION', owner_type: 'RECRUITER', owner_id: 'rec_1', owner_name: 'Dana Lee',
  req_id: 'REQ-1', req_title: 'Senior Backend Engineer', title: 'Review stalled reqs', priority: 'P1', due_in_days: 3,
  due_date: new Date('2026-03-01T00:00:00.000Z'), created_at: new Date('2026-02-26T00:00:00.000Z'), status: 'OPEN',
  evidence: { kpi_key: 'k', explain_provider_key: 'k', short_reason: 'Waiting' }, recommended_steps: [], ...o,
} as unknown as ActionItem);

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
}
const masked = (ui: React.ReactElement) => render(
  <DataMaskingProvider><MemoryRouter initialEntries={['/plan/on-track']}>{ui}<Where /></MemoryRouter></DataMaskingProvider>,
);

beforeEach(() => { localStorage.setItem('dataMaskingEnabled', 'true'); });
afterAll(() => { localStorage.removeItem('dataMaskingEnabled'); });

describe('with Mask data on', () => {
  it("an action's owner is masked, and still opens their page", () => {
    masked(<ActionDetailModal action={action()} onClose={jest.fn()} onMarkDone={jest.fn()} />);
    expect(screen.queryByText('Dana Lee')).toBeNull();
    const ownerRow = screen.getByText('Owner').parentElement as HTMLElement;
    const owner = within(ownerRow).getByRole('button');
    expect(owner.textContent).toBeTruthy();
    expect(owner.textContent).not.toContain('Dana');
    fireEvent.click(owner);
    expect(screen.getByTestId('where').textContent).toBe(recruiterPath('rec_1'));
  });

  it('an owner that is not a person is masked as text too', () => {
    masked(<ActionDetailModal action={action({ owner_type: 'TA_OPS', owner_id: 'ta_ops_team', owner_name: 'TA Ops' })} onClose={jest.fn()} onMarkDone={jest.fn()} />);
    expect(screen.queryByText('TA Ops')).toBeNull();
  });

  it('the recruiter a plan was set to is masked, and still opens their page', () => {
    const work = {
      segment: 'all roles', sampleSizes: {}, priorsUsed: [], priorContribution: 1, conversionRates: {}, stageDurations: {}, formulas: [], notes: [],
    } as unknown as ShowYourWork;
    const users = [{ user_id: 'rec1', name: 'Rae Recruiter' }] as User[];
    masked(<ShowYourWorkDrawer showYourWork={work} overrides={{ recruiterId: 'rec1' }} users={users} onClose={jest.fn()} />);
    expect(screen.queryByText('Rae Recruiter')).toBeNull();
    const recruiterLine = screen.getByText('Recruiter:').parentElement as HTMLElement;
    fireEvent.click(within(recruiterLine).getByRole('button'));
    expect(screen.getByTestId('where').textContent).toBe(recruiterPath('rec1'));
  });
});
