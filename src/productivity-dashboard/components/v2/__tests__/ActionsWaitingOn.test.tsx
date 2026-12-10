// Who the open actions wait on: the people a TA leader nudges, most urgent
// first, each opening exactly their rows in the full list. Urgent means what
// the answer above means: a P0 not yet a month overdue. People only: never a
// placeholder ("Unknown"), a team ("TA Ops") or someone who has left.

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ActionsPanelSection, waitingOn } from '../ActionsPanelSection';
import { AllActionsModal, ownerKey } from '../AllActionsModal';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { STALE_ACTION_DAYS } from '../../../types/commandCenterTypes';
import type { ActionItem } from '../../../types/actionTypes';
import { commandCenterHelp } from '../../../help/pageHelp/commandCenter';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

let n = 0;
const make = (owner: string | null, priority: 'P0' | 'P1' | 'P2', o: Partial<ActionItem> = {}): ActionItem => ({
  action_id: `a${++n}`,
  action_type: 'FEEDBACK_DUE',
  owner_type: 'HIRING_MANAGER',
  owner_id: owner ? `id-${owner}` : '',
  owner_name: owner ?? '',
  req_id: 'REQ-1',
  req_title: 'Senior Backend Engineer',
  title: 'Interview feedback needed',
  priority,
  due_in_days: -3,
  due_date: new Date('2026-10-20T00:00:00.000Z'),
  created_at: new Date('2026-10-01T00:00:00.000Z'),
  status: 'OPEN',
  evidence: { kpi_key: 'k', explain_provider_key: 'k', short_reason: 'Waiting' },
  recommended_steps: [],
  ...o,
} as unknown as ActionItem);

const stale = { due_in_days: -STALE_ACTION_DAYS };
const ACTIONS: ActionItem[] = [
  // Ana: 3 open, 1 urgent (her other P0 is a month overdue: stale, not urgent).
  make('Ana Ruiz', 'P0'), make('Ana Ruiz', 'P0', stale), make('Ana Ruiz', 'P1'),
  // Ben: 2 urgent of 2.
  make('Ben Ode', 'P0'), make('Ben Ode', 'P0'),
  // Cy: 4 open, none urgent; holds actions as a recruiter and a hiring manager.
  make('Cy Park', 'P1'), make('Cy Park', 'P2'), make('Cy Park', 'P1', { owner_type: 'RECRUITER', action_type: 'PACE_BEHIND', title: 'Waiting past pace at Recruiter Screen' }), make('Cy Park', 'P1'),
  // Not people: no name; a placeholder named by the import; the team.
  make(null, 'P0'),
  make('Unknown', 'P0', { owner_id: '' }),
  make('Unassigned', 'P0', { owner_id: 'gh-hm-unknown' }),
  make('TA Ops', 'P1', { owner_type: 'TA_OPS', owner_id: 'ta_ops_team', action_type: 'REASSIGN_REQ', title: 'Reassign req' }),
  // An unnamed team action: the full list must never fold it into the "TA Ops" name.
  make(null, 'P1', { owner_type: 'TA_OPS', owner_id: '', action_type: 'PACE_BEHIND', title: 'Waiting past pace at HM Screen' }),
];

describe('waitingOn', () => {
  it('ranks people by urgent, then open, leaving out placeholders, teams and unnamed owners', () => {
    const people = waitingOn(ACTIONS);
    expect(people.map(p => [p.name, p.urgent, p.open])).toEqual([['Ben Ode', 2, 2], ['Ana Ruiz', 1, 3], ['Cy Park', 0, 4]]);
    expect(people.find(p => p.name === 'Cy Park')?.roles).toEqual(['Hiring manager', 'Recruiter']);
  });

  it('leaves out whoever the people-list rule leaves out (someone who has left)', () => {
    expect(waitingOn(ACTIONS, a => a.owner_name !== 'Ben Ode').map(p => p.name)).toEqual(['Ana Ruiz', 'Cy Park']);
  });

  it('breaks a tie by the longest overdue live action, stale cleanup after live work', () => {
    const people = waitingOn([
      make('Stale Sue', 'P1', { due_in_days: -2 * STALE_ACTION_DAYS }), make('Stale Sue', 'P1', { due_in_days: -1 }),
      make('Live Lee', 'P1', { due_in_days: -9 }), make('Live Lee', 'P1', { due_in_days: -2 }),
    ]);
    expect(people.map(p => p.name)).toEqual(['Live Lee', 'Stale Sue']);
  });
});

describe('ActionsPanelSection: Waiting on', () => {
  const renderPanel = (props: Partial<React.ComponentProps<typeof ActionsPanelSection>> = {}) => render(
    <DataMaskingProvider>
      <ActionsPanelSection openActions={ACTIONS} actionCount={ACTIONS.length} onViewAll={jest.fn()} onMarkDone={jest.fn()} onSelectAction={jest.fn()}
        people={waitingOn(ACTIONS)} onViewOwner={jest.fn()} {...props} />
    </DataMaskingProvider>,
  );

  it('says how many are urgent in the header, as the answer above counts them, and opens them', () => {
    const onViewUrgent = jest.fn();
    renderPanel({ onViewUrgent });
    // Ana 1 + Ben 2 + the unnamed, Unknown and Unassigned P0s: urgent whoever owns them.
    fireEvent.click(screen.getByRole('button', { name: '6 urgent actions: show them' }));
    expect(onViewUrgent).toHaveBeenCalled();
    expect(screen.getByText(`${ACTIONS.length} open`)).toBeTruthy();
  });

  it('lists the people, most urgent first; a name opens all their actions, the urgent count only the urgent ones', () => {
    const onViewOwner = jest.fn();
    const onViewOwnerUrgent = jest.fn();
    renderPanel({ onViewOwner, onViewOwnerUrgent });
    const block = document.querySelector('[data-waiting-on]') as HTMLElement;
    // How many; the order is the page help's ("most urgent first"), not a second line here.
    expect(within(block).getByText('3 people')).toBeTruthy();
    expect(within(block).queryByText(/most urgent first/)).toBeNull();
    expect(JSON.stringify(commandCenterHelp(45))).toMatch(/Waiting on lists the hiring managers and recruiters the actions wait on, most urgent first/);
    const rows = within(block).getAllByRole('button', { name: /Show their actions$/ });
    expect(rows.map(r => r.getAttribute('aria-label'))).toEqual([
      'Ben Ode, hiring manager: 2 open. Show their actions',
      'Ana Ruiz, hiring manager: 3 open. Show their actions',
      'Cy Park, hiring manager and recruiter: 4 open. Show their actions',
    ]);
    // The short role, so a long name gives way before it does.
    expect(within(rows[2]).getByText('HM · Recruiter')).toBeTruthy();
    fireEvent.click(rows[1]);
    expect(onViewOwner).toHaveBeenCalledWith('Ana Ruiz');
    fireEvent.click(within(block).getByRole('button', { name: 'Ana Ruiz: 1 urgent action. Show them' }));
    expect(onViewOwnerUrgent).toHaveBeenCalledWith('Ana Ruiz');
    // No urgent count to open for Cy.
    expect(within(block).queryByRole('button', { name: /^Cy Park: .* urgent/ })).toBeNull();
  });

  it('masks the names when masking is on', () => {
    window.localStorage.setItem('dataMaskingEnabled', 'true');
    try {
      renderPanel();
      const block = document.querySelector('[data-waiting-on]') as HTMLElement;
      expect(within(block).queryByText('Ben Ode')).toBeNull();
    } finally {
      window.localStorage.removeItem('dataMaskingEnabled');
    }
  });
});

describe('AllActionsModal opened on one person', () => {
  const renderModal = (props: Partial<React.ComponentProps<typeof AllActionsModal>> = {}) => render(
    <DataMaskingProvider>
      <AllActionsModal isOpen onClose={jest.fn()} actions={ACTIONS} actionCount={ACTIONS.length} onMarkDone={jest.fn()} {...props} />
    </DataMaskingProvider>,
  );

  it('shows exactly the rows that person\'s count says, and chips that count only theirs', () => {
    renderModal({ initialOwner: 'Cy Park' });
    const cy = waitingOn(ACTIONS).find(p => p.name === 'Cy Park')!;
    expect(screen.getByText(`${cy.open} of ${ACTIONS.length} actions`)).toBeTruthy();
    expect(screen.getByText('Waiting past pace at Recruiter Screen')).toBeTruthy();
    // Cy has 3 P1 and 1 P2: the chips say what they would show for Cy.
    expect(screen.getByText('P1 · 3')).toBeTruthy();
    expect(screen.queryByText(/^P0 · /)).toBeNull();
  });

  it('opens on one person\'s urgent actions alone', () => {
    renderModal({ initialOwner: 'Ana Ruiz', initialPriority: 'P0', initialStale: 'live' });
    expect(screen.getByText(`1 of ${ACTIONS.length} actions`)).toBeTruthy();
  });

  it('keeps the team named "TA Ops" apart from actions with no name', () => {
    expect(ownerKey(ACTIONS[ACTIONS.length - 2])).toBe('TA Ops');
    expect(ownerKey(ACTIONS[ACTIONS.length - 1])).toBe('role:TA_OPS');
    renderModal({ initialOwner: 'TA Ops' });
    expect(screen.getByText(`1 of ${ACTIONS.length} actions`)).toBeTruthy();
  });

  it('starts from the whole queue again when reopened without a person', () => {
    const props = { onClose: jest.fn(), actions: ACTIONS, actionCount: ACTIONS.length, onMarkDone: jest.fn() };
    const { rerender } = render(<DataMaskingProvider><AllActionsModal isOpen {...props} initialOwner="Cy Park" /></DataMaskingProvider>);
    expect(screen.getByText(`4 of ${ACTIONS.length} actions`)).toBeTruthy();
    rerender(<DataMaskingProvider><AllActionsModal isOpen={false} {...props} /></DataMaskingProvider>);
    rerender(<DataMaskingProvider><AllActionsModal isOpen {...props} /></DataMaskingProvider>);
    expect(screen.getByText(new RegExp(`^${ACTIONS.length} actions requiring attention`))).toBeTruthy();
  });

  it('lists the people in the order given, most urgent first', () => {
    renderModal({ ownerRank: waitingOn(ACTIONS).map(p => p.name) });
    const groups = screen.getAllByRole('region').map(r => r.getAttribute('aria-label')?.split(' · ')[0]);
    expect(groups.slice(0, 3)).toEqual(['Ben Ode', 'Ana Ruiz', 'Cy Park']);
    // The team named "TA Ops" and an unnamed team action read apart.
    expect(groups).toContain('TA Ops');
    expect(groups).toContain('TA Ops, no name recorded');
  });
});
