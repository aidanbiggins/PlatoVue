/**
 * The Productivity header on a phone (below 768px): the question, the help
 * and one ⋯ menu (Edit goals, the one person's recruiter detail), one short
 * period line, then Raw / Weighted as the page's one full-width switch.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { ProductivityHeader, type ProductivityHeaderProps } from '../ProductivityHeader';
import type { TeamGoalFigures } from '../../../../types/teamGoalTypes';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

let mockGoals: { status: string; local: boolean } = { status: 'ready', local: true };
jest.mock('../../../../hooks/useTeamGoals', () => ({ useTeamGoals: () => mockGoals }));

// The editor itself has its own tests; here it only has to open.
jest.mock('../TeamGoalsModal', () => ({
  TeamGoalsModal: ({ open }: { open: boolean }) => (open ? <div role="dialog" aria-label="Team goals" /> : null),
}));

const GOALS: TeamGoalFigures = { status: 'ready', message: null, periodLabel: null, revisionLine: 'Goals: Q4 2026 (revision 4, Sep 22)', hiddenAll: null, figures: {}, local: false };

function renderHeader(props: Partial<ProductivityHeaderProps> = {}) {
  const onModeChange = jest.fn();
  render(
    <MemoryRouter>
      <ProductivityHeader
        goalPeople={[]}
        goalNameOf={id => id}
        periodLine="This week so far, Oct 26 – Oct 31 (week ends Sun Nov 1)"
        goals={GOALS}
        mode="raw"
        onModeChange={onModeChange}
        notices={[]}
        singleRecruiter={null}
        {...props}
      />
    </MemoryRouter>,
  );
  return { onModeChange };
}

const openMore = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

beforeEach(() => {
  mockGoals = { status: 'ready', local: true };
});

describe('Productivity header on a phone', () => {
  // The line names no one for the whole team at any width (ActivityTabV2.test).
  it('shows the period line, and Raw / Weighted as its own row', () => {
    const { onModeChange } = renderHeader();
    expect(screen.getByText('This week so far, Oct 26 – Oct 31 (week ends Sun Nov 1)')).toBeTruthy();
    // One switch, and the two small (?) tips are in the page's help instead.
    expect(screen.getAllByRole('button', { name: 'Weighted' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'What weighted means' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit goals' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Weighted' }));
    expect(onModeChange).toHaveBeenCalledWith('weighted');
  });

  it('opens the goals editor from ⋯ for whoever may edit them', async () => {
    renderHeader();
    const menu = openMore();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Edit goals' }));
    expect(await screen.findByRole('dialog', { name: 'Team goals' })).toBeTruthy();
  });

  it('leaves Edit goals out for a member, and keeps the note out of the header', () => {
    mockGoals = { status: 'ready', local: false };
    renderHeader({ singleRecruiter: { name: 'Ana Recruiter', onOpen: jest.fn() } });
    expect(screen.queryByRole('button', { name: 'Who sets goals' })).toBeNull();
    const menu = openMore();
    expect(within(menu).queryByRole('menuitem', { name: 'Edit goals' })).toBeNull();
    expect(within(menu).getByRole('menuitem', { name: 'Open Ana Recruiter’s recruiter detail' })).toBeTruthy();
  });

  it('moves the one person\'s recruiter detail link into ⋯', async () => {
    const onOpen = jest.fn();
    renderHeader({ singleRecruiter: { name: 'Ana Recruiter', onOpen } });
    expect(screen.queryByRole('button', { name: /recruiter detail/ })).toBeNull();
    const menu = openMore();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Open Ana Recruiter’s recruiter detail' }));
    // Deferred: it runs once the menu has closed.
    await screen.findByRole('button', { name: 'More for this page' });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
