// Opened from "N urgent actions (P0)", the queue shows those urgent
// actions first, says how many of the whole queue they are, and offers the rest.
// The chip row slices the same list by priority, kind and owner; the list is
// grouped by owner until one is chosen.

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AllActionsModal } from '../AllActionsModal';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import type { ActionItem } from '../../../types/actionTypes';

const make = (id: string, priority: 'P0' | 'P1' | 'P2', title: string, owner = 'Dana Lee'): ActionItem => ({
  action_id: id,
  action_type: 'PROCESS_OPTIMIZATION',
  owner_type: 'RECRUITER',
  owner_id: 'rec_1',
  owner_name: owner,
  req_id: 'REQ-1',
  req_title: 'Senior Backend Engineer',
  title,
  priority,
  due_in_days: 3,
  due_date: new Date('2026-03-01T00:00:00.000Z'),
  created_at: new Date('2026-02-26T00:00:00.000Z'),
  status: 'OPEN',
  evidence: { kpi_key: 'k', explain_provider_key: 'k', short_reason: 'Waiting' },
  recommended_steps: [],
} as unknown as ActionItem);

const ACTIONS = [make('a1', 'P0', 'Urgent one'), make('a2', 'P1', 'High one'), make('a3', 'P0', 'Urgent two')];

const renderModal = (props: Partial<React.ComponentProps<typeof AllActionsModal>> = {}) =>
  render(
    <DataMaskingProvider>
      <AllActionsModal isOpen onClose={jest.fn()} actions={ACTIONS} actionCount={3} onMarkDone={jest.fn()} {...props} />
    </DataMaskingProvider>,
  );

describe('AllActionsModal — opened on the urgent actions', () => {
  it('shows only P0 with a count of the whole queue, then everything on Show all', () => {
    renderModal({ initialPriority: 'P0' });
    expect(screen.getByText('2 urgent (P0) of 3 actions')).toBeTruthy();
    expect(screen.getByText('Urgent one')).toBeTruthy();
    expect(screen.getByText('Urgent two')).toBeTruthy();
    expect(screen.queryByText('High one')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show all 3' }));
    expect(screen.getByText('High one')).toBeTruthy();
    expect(screen.getByText('3 actions requiring attention')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show all 3' })).toBeNull();
  });

  it('starts filtered again on the next opening', () => {
    const props = { onClose: jest.fn(), actions: ACTIONS, actionCount: 3, onMarkDone: jest.fn(), initialPriority: 'P0' as const };
    const { rerender } = render(<DataMaskingProvider><AllActionsModal isOpen {...props} /></DataMaskingProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 3' }));
    expect(screen.getByText('High one')).toBeTruthy();
    rerender(<DataMaskingProvider><AllActionsModal isOpen={false} {...props} /></DataMaskingProvider>);
    rerender(<DataMaskingProvider><AllActionsModal isOpen {...props} /></DataMaskingProvider>);
    expect(screen.queryByText('High one')).toBeNull();
  });

  it('without a priority it is the whole queue, as before', () => {
    renderModal();
    expect(screen.getByText('3 actions requiring attention')).toBeTruthy();
    expect(screen.getByText('High one')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  });
});

describe('AllActionsModal — slicing and grouping the queue', () => {
  const MANY = [
    make('a1', 'P0', 'Hiring decision needed', 'Amanda Foster'),
    make('a2', 'P0', 'Interview feedback needed', 'Patricia Brown'),
    make('a3', 'P1', 'Hiring decision needed', 'Amanda Foster'),
    make('a4', 'P2', 'Interview feedback needed', 'Patricia Brown'),
  ];

  it('filters by priority chip and says how many of the queue are shown', () => {
    renderModal({ actions: MANY, actionCount: 4 });
    const p1 = screen.getByRole('button', { name: 'P1 · 1' });
    expect(p1.getAttribute('title')).toBe('P1 — slows execution');
    fireEvent.click(p1);
    expect(p1.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('1 of 4 actions')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Mark done' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 4' }));
    expect(screen.getAllByRole('button', { name: 'Mark done' })).toHaveLength(4);
  });

  it('filters by kind', () => {
    renderModal({ actions: MANY, actionCount: 4 });
    fireEvent.click(screen.getByRole('button', { name: 'Interview feedback needed · 2' }));
    expect(screen.getByText('2 of 4 actions')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Mark done' })).toHaveLength(2);
  });

  it('groups by owner with a count until an owner is chosen', () => {
    renderModal({ actions: MANY, actionCount: 4 });
    expect(screen.getByRole('region', { name: 'Amanda Foster · 2' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Patricia Brown · 2' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Amanda Foster' })).toBeTruthy();
    expect(screen.getByLabelText('Owner')).toBeTruthy();
  });

  it('hands the detail the order on screen, so Back / Next walk the groups as shown', () => {
    const onSelectAction = jest.fn();
    renderModal({ actions: MANY, actionCount: 4, onSelectAction });
    fireEvent.click(screen.getAllByRole('button', { name: 'Interview feedback needed' })[0]);
    const [picked, order] = onSelectAction.mock.calls[0];
    expect(picked.action_id).toBe('a2');
    // Amanda's two first (her group sits where her top action does), then Patricia's.
    expect((order as ActionItem[]).map(a => a.action_id)).toEqual(['a1', 'a3', 'a2', 'a4']);
  });

  it('with masking on, masks owner names but never a role standing in for a missing name', () => {
    localStorage.setItem('dataMaskingEnabled', 'true');
    try {
      const unnamed = { ...make('a5', 'P1', 'Hiring decision needed', ''), owner_name: undefined } as unknown as ActionItem;
      renderModal({ actions: [...MANY, unnamed], actionCount: 5 });
      expect(screen.queryByRole('heading', { name: 'Amanda Foster' })).toBeNull();
      expect(screen.getByRole('heading', { name: 'Recruiter' })).toBeTruthy();
      expect(screen.getByRole('region', { name: 'Recruiter · 1' })).toBeTruthy();
    } finally {
      localStorage.removeItem('dataMaskingEnabled');
    }
  });

  it('offers no owner picker and no kind chips when there is only one of each', () => {
    renderModal();
    expect(screen.queryByLabelText('Owner')).toBeNull();
    expect(screen.getByRole('button', { name: 'P0 · 2' })).toBeTruthy();
  });

  it('every Mark done is a 44px shared button, on its own row on a phone', () => {
    renderModal();
    const buttons = screen.getAllByRole('button', { name: 'Mark done' });
    expect(buttons).toHaveLength(3);
    for (const b of buttons) {
      expect(b.className).toContain('min-h-[44px]');
      expect(b.className).toContain('basis-full');
      expect(b.className).toContain('md:basis-auto');
    }
    // The priority code says what it means on hover, not only to screen readers.
    expect(screen.getAllByText('P0').some(el => el.getAttribute('title') === 'P0 — blocks execution')).toBe(true);
  });
});
