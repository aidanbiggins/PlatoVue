/**
 * Names on Command Center open their pages. The action queue's role and
 * owner, the action's owner, and a hiring manager named in a bottleneck row
 * each open their page; the card, the title and the row keep doing what they
 * did. A sheet or modal closes first (Command Center stays mounted behind the
 * next page). A team owner ("Recruiting Team", TA Ops) is not a person and
 * stays text.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AllActionsModal, actionOwnerLink } from '../AllActionsModal';
import { ActionDetailModal } from '../ActionDetailModal';
import { BottleneckPanelV2, bottleneckPerson } from '../BottleneckPanelV2';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { hiringManagerPath, recruiterPath, rolePath } from '../../../routes/entityPaths';
import type { ActionItem } from '../../../types/actionTypes';
import type { BottleneckItem } from '../types';

jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, canViewCandidateNames: false }) }));

const action = (o: Partial<ActionItem> = {}): ActionItem => ({
  action_id: 'a1', action_type: 'PROCESS_OPTIMIZATION', owner_type: 'RECRUITER', owner_id: 'rec_1', owner_name: 'Dana Lee',
  req_id: 'REQ-1', req_title: 'Senior Backend Engineer', title: 'Review stalled reqs', priority: 'P1', due_in_days: 3,
  due_date: new Date('2026-03-01T00:00:00.000Z'), created_at: new Date('2026-02-26T00:00:00.000Z'), status: 'OPEN',
  evidence: { kpi_key: 'k', explain_provider_key: 'k', short_reason: 'Waiting' }, recommended_steps: [], ...o,
} as unknown as ActionItem);

function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}
const where = () => screen.getByTestId('where').textContent;
const inRouter = (ui: React.ReactElement) => render(
  <DataMaskingProvider><MemoryRouter initialEntries={['/']}>{ui}<Where /></MemoryRouter></DataMaskingProvider>,
);

describe('who an action\'s owner is', () => {
  it('a recruiter or hiring manager by id; a team or TA Ops never', () => {
    expect(actionOwnerLink(action())).toEqual({ kind: 'recruiter', id: 'rec_1' });
    expect(actionOwnerLink(action({ owner_type: 'HIRING_MANAGER', owner_id: 'hm_1' }))).toEqual({ kind: 'hm', id: 'hm_1' });
    expect(actionOwnerLink(action({ owner_id: 'all_recruiters' }))).toBeNull();
    expect(actionOwnerLink(action({ owner_type: 'HIRING_MANAGER', owner_id: 'all_hms' }))).toBeNull();
    // The queue's default owner, also on a RECRUITER action when no recruiter is on record.
    expect(actionOwnerLink(action({ owner_id: 'ta_ops_team' }))).toBeNull();
    expect(actionOwnerLink(action({ owner_type: 'TA_OPS', owner_id: 'ta-ops' }))).toBeNull();
  });
});

describe('the action queue sheet', () => {
  it('the owner and the req open their pages and close the sheet; the title still opens the action', () => {
    const onClose = jest.fn();
    const onSelectAction = jest.fn();
    inRouter(<AllActionsModal isOpen onClose={onClose} actions={[action(), action({ action_id: 'a2', owner_type: 'HIRING_MANAGER', owner_id: 'hm_1', owner_name: 'Hal Manager' })]} actionCount={2} onMarkDone={jest.fn()} onSelectAction={onSelectAction} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Review stalled reqs' })[0]);
    expect(onSelectAction).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Dana Lee' }));
    expect(where()).toBe(recruiterPath('rec_1'));
    fireEvent.click(screen.getByRole('button', { name: 'Hal Manager' }));
    expect(where()).toBe(hiringManagerPath('hm_1'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Senior Backend Engineer' })[0]);
    expect(where()).toBe(rolePath('REQ-1'));
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(onSelectAction).toHaveBeenCalledTimes(1);
  });

  it('a team owner stays text, and a click on it closes nothing', () => {
    const onClose = jest.fn();
    inRouter(<AllActionsModal isOpen onClose={onClose} actions={[action({ owner_id: 'all_recruiters', owner_name: 'Recruiting Team', req_id: 'general', req_title: 'All reqs' })]} actionCount={1} onMarkDone={jest.fn()} />);
    expect(screen.queryByRole('button', { name: 'Recruiting Team' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'All reqs' })).toBeNull();
    fireEvent.click(screen.getAllByText('Recruiting Team').pop()!);
    expect(onClose).not.toHaveBeenCalled();
    expect(where()).toBe('/');
  });
});

describe('one action', () => {
  it('the owner leaves the modal first, then opens their page', () => {
    const onLeave = jest.fn();
    const onClose = jest.fn();
    inRouter(<ActionDetailModal action={action()} onLeave={onLeave} onClose={onClose} onMarkDone={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dana Lee' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(where()).toBe(recruiterPath('rec_1'));
  });

  it('a team owner reads as text', () => {
    inRouter(<ActionDetailModal action={action({ owner_type: 'TA_OPS', owner_id: 'ta_ops_team', owner_name: 'TA Ops' })} onClose={jest.fn()} onMarkDone={jest.fn()} />);
    expect(screen.queryByRole('button', { name: 'TA Ops' })).toBeNull();
    expect(screen.getByText('TA Ops')).toBeTruthy();
  });
});

describe('a bottleneck row naming a hiring manager', () => {
  const slow: BottleneckItem = {
    id: 'hm-slow-0', hmId: 'hm_7', type: 'department', name: 'Slow HM feedback · Hal Manager', severity: 'bad',
    metric: '6d median wait on 12 scorecards, ≤3d', value: 6, unit: 'days', impact: '', recommendation: '',
  };

  it('splits into its label and the person, only for a hiring manager\'s row', () => {
    expect(bottleneckPerson(slow)).toEqual({ label: 'Slow HM feedback · ', name: 'Hal Manager', hmId: 'hm_7' });
    expect(bottleneckPerson({ ...slow, hmId: undefined, name: 'Zombie reqs' })).toBeNull();
  });

  it('the name opens their page; the row still opens what it counted', () => {
    const onRiskClick = jest.fn();
    inRouter(<BottleneckPanelV2 bottlenecks={[slow]} onRiskClick={onRiskClick} />);
    fireEvent.click(screen.getByRole('button', { name: /^Slow HM feedback · Hal Manager: 6d/ }));
    expect(onRiskClick).toHaveBeenCalledWith('hm-slow-0');
    fireEvent.click(screen.getByRole('button', { name: 'Hal Manager' }));
    expect(where()).toBe(hiringManagerPath('hm_7'));
    expect(onRiskClick).toHaveBeenCalledTimes(1);
    expect(document.querySelector('button button')).toBeNull();
    // The row keeps its status stripe.
    expect(document.querySelector('[data-bottleneck-status="bad"]')).toBeTruthy();
  });
});
