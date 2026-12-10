/**
 * Overlay shell smoke tests for the V2 centered modals and special panels.
 *
 * Each migrated overlay must render as one dialog with an accessible name and
 * a close control wired to the component's own callback. The shell itself
 * (backdrop, z-index, focus trap, Escape) is covered by the overlay primitives'
 * own tests — these check the wiring at each call site.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { ActionDetailModal } from '../ActionDetailModal';
import { AllActionsModal } from '../AllActionsModal';
import { GenerateActionPlanButtonV2 } from '../scenarios/actions/GenerateActionPlanButtonV2';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import type { ActionItem } from '../../../types/actionTypes';

const action: ActionItem = {
  action_id: 'act_1',
  action_type: 'PROCESS_OPTIMIZATION',
  owner_type: 'RECRUITER',
  owner_id: 'rec_1',
  owner_name: 'Dana Lee',
  req_id: 'REQ-1',
  req_title: 'Senior Backend Engineer',
  title: 'Chase the pending scorecard',
  priority: 'P0',
  due_in_days: 3,
  due_date: new Date('2026-03-01T00:00:00.000Z'),
  created_at: new Date('2026-02-26T00:00:00.000Z'),
  status: 'OPEN',
  evidence: {
    kpi_key: 'hm_feedback_latency',
    explain_provider_key: 'hm_feedback_latency',
    short_reason: 'Waiting 6 days on feedback',
  },
  recommended_steps: ['Ping the hiring manager in Slack'],
} as ActionItem;

function dialogNamed(name: string) {
  return screen.getByRole('dialog', { name });
}

describe('ActionDetailModal', () => {
  it('renders one dialog titled by the action and closes', () => {
    const onClose = jest.fn();
    render(<DataMaskingProvider><ActionDetailModal action={action} onClose={onClose} onMarkDone={jest.fn()} /></DataMaskingProvider>);

    expect(dialogNamed('Chase the pending scorecard')).toBeTruthy();
    expect(screen.getByText('Waiting 6 days on feedback')).toBeTruthy();

    // Header close (IconButton) and the footer Close both call onClose.
    const closers = screen.getAllByRole('button', { name: 'Close' });
    expect(closers).toHaveLength(2);
    fireEvent.click(closers[0]);
    expect(onClose).toHaveBeenCalled();
  });

  it('renders nothing without an action', () => {
    const { container } = render(
      <DataMaskingProvider><ActionDetailModal action={null} onClose={jest.fn()} onMarkDone={jest.fn()} /></DataMaskingProvider>,
    );
    expect(container.innerHTML).toBe('');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('still fires onMarkDone from the footer', () => {
    const onMarkDone = jest.fn();
    render(<DataMaskingProvider><ActionDetailModal action={action} onClose={jest.fn()} onMarkDone={onMarkDone} /></DataMaskingProvider>);
    fireEvent.click(screen.getByRole('button', { name: /mark done/i }));
    expect(onMarkDone).toHaveBeenCalled();
  });
});

describe('AllActionsModal', () => {
  const renderModal = (props: Partial<React.ComponentProps<typeof AllActionsModal>> = {}) =>
    render(
      <DataMaskingProvider>
        <AllActionsModal
          isOpen
          onClose={jest.fn()}
          actions={[action]}
          actionCount={1}
          onMarkDone={jest.fn()}
          {...props}
        />
      </DataMaskingProvider>,
    );

  it('renders one dialog named Action queue and closes', () => {
    const onClose = jest.fn();
    renderModal({ onClose });

    expect(dialogNamed('Action queue')).toBeTruthy();
    expect(screen.getByText('1 actions requiring attention')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('renders nothing when closed', () => {
    renderModal({ isOpen: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('marks a row done', () => {
    const onMarkDone = jest.fn();
    renderModal({ onMarkDone });
    fireEvent.click(screen.getByRole('button', { name: /mark done/i }));
    expect(onMarkDone).toHaveBeenCalledWith('act_1');
  });
});

describe('GenerateActionPlanButtonV2', () => {
  it('opens one confirmation dialog and closes it again', async () => {
    render(
      <MemoryRouter>
        <GenerateActionPlanButtonV2 actions={[action]} datasetId="ds_overlay_test" />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /add to action queue \(1\)/i }));

    expect(dialogNamed('Add to action queue')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add actions' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
