// Acting on the queue safely: Mark done can be undone for a few seconds from
// wherever it was clicked (a button, or Cmd/Ctrl+Z), and one person's queue
// copies as a plain note to send them, with no candidate names in it.

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ActionUndoBar, UNDO_MS } from '../ActionUndoBar';
import { actionNote } from '../ActionsPanelSection';
import { AllActionsModal } from '../AllActionsModal';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import type { ActionItem } from '../../../types/actionTypes';
import { applyPersistedStates, saveActionStateFor } from '../../../services/actionQueueService';
import { setActionStateScope } from '../../../services/actionStateCache';
import { flushActionStates, loadAccountActionStates, setActionStateBackend } from '../../../services/actionStateStore';
import type { ActionStateRow } from '../../../services/actionStateStore';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

let n = 0;
const make = (o: Partial<ActionItem> = {}): ActionItem => ({
  action_id: `a${++n}`,
  action_type: 'FEEDBACK_DUE',
  owner_type: 'HIRING_MANAGER',
  owner_id: 'id-ana',
  owner_name: 'Ana Ruiz',
  req_id: 'REQ-1',
  req_title: 'Senior Backend Engineer',
  application_id: `app-${n}`,
  title: 'Interview feedback needed',
  priority: 'P0',
  due_in_days: -3,
  due_date: new Date('2026-10-20T00:00:00.000Z'),
  created_at: new Date('2026-10-01T00:00:00.000Z'),
  status: 'OPEN',
  evidence: { kpi_key: 'k', explain_provider_key: 'k', short_reason: 'Waiting' },
  recommended_steps: [],
  ...o,
} as unknown as ActionItem);

describe('ActionUndoBar', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const renderBar = (action: ActionItem | null, onUndo = jest.fn(), onExpire = jest.fn()) => {
    render(<DataMaskingProvider><ActionUndoBar action={action} onUndo={onUndo} onExpire={onExpire} /></DataMaskingProvider>);
    return { onUndo, onExpire };
  };

  it('says what was marked done and for whom, and puts it back on Undo', () => {
    const { onUndo } = renderBar(make({ title: 'Hiring decision needed' }));
    expect(screen.getByTestId('action-undo-bar').textContent).toContain('Marked done');
    expect(screen.getByTestId('action-undo-bar').textContent).toContain('Hiring decision needed');
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('undoes on Cmd/Ctrl+Z, but not while the reader is typing', () => {
    const { onUndo } = renderBar(make());
    const field = document.createElement('input');
    document.body.appendChild(field);
    fireEvent.keyDown(field, { key: 'z', ctrlKey: true });
    expect(onUndo).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    expect(onUndo).toHaveBeenCalledTimes(1);
    field.remove();
  });

  it('goes after its time, and waits while the pointer is on it', () => {
    const { onExpire } = renderBar(make());
    fireEvent.pointerEnter(screen.getByTestId('action-undo-bar'));
    act(() => { jest.advanceTimersByTime(UNDO_MS * 2); });
    expect(onExpire).not.toHaveBeenCalled();
    fireEvent.pointerLeave(screen.getByTestId('action-undo-bar'));
    act(() => { jest.advanceTimersByTime(UNDO_MS); });
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('shows nothing with nothing to undo, but keeps its live region ready to speak', () => {
    renderBar(null);
    expect(screen.queryByTestId('action-undo-bar')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('tells a screen reader what was done and the keys that undo it', () => {
    renderBar(make({ title: 'Hiring decision needed' }));
    expect(screen.getByTestId('action-undo-status').textContent).toBe('Marked done: Hiring decision needed. Press Ctrl+Z or ⌘Z to undo.');
  });
});

// Command Center's handlers: Mark done saves DONE to the member's account,
// and the bar's Undo saves OPEN over it (the row is kept, not deleted).
describe('Mark done and Undo on the account', () => {
  const scope = { orgId: 'org-1', userId: 'user-1' };
  afterEach(() => {
    setActionStateScope(null);
    setActionStateBackend(null);
    localStorage.clear();
  });

  it('marks the action done on the account, and Undo reopens it there', async () => {
    const rows = new Map<string, ActionStateRow>();
    setActionStateBackend({
      fetch: async () => ({ ok: true, value: Array.from(rows.values()) }),
      upsert: async (_scope, batch) => { batch.forEach(r => rows.set(r.action_id, r)); return { ok: true, value: undefined }; },
    });
    setActionStateScope(scope);
    // Command Center reads the account when it opens (useCommandCenterData), before any mark.
    await loadAccountActionStates(scope, 'ds');
    const action = make({ action_id: 'action_undo' });

    saveActionStateFor('ds', action, 'DONE');
    await flushActionStates(scope);
    expect(rows.get('action_undo')?.status).toBe('DONE');
    expect(applyPersistedStates([action], 'ds')[0].status).toBe('DONE');

    render(<DataMaskingProvider><ActionUndoBar action={action} onUndo={() => saveActionStateFor('ds', action, 'OPEN')} onExpire={jest.fn()} /></DataMaskingProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    await flushActionStates(scope);
    expect(rows.get('action_undo')?.status).toBe('OPEN');
    expect(applyPersistedStates([action], 'ds')[0].status).toBe('OPEN');
  });
});

describe('actionNote', () => {
  it('lists each kind once per req, with its candidates and the oldest lateness, and no candidate names', () => {
    const note = actionNote([
      make({ title: 'Resume review needed', req_id: 'R2', req_title: 'Shift Planner', due_in_days: -27, application_id: 'Jane Doe' }),
      make({ title: 'Hiring decision needed', req_id: 'R3', req_title: 'Customer Success Manager', due_in_days: -1 }),
      make({ title: 'Resume review needed', req_id: 'R2', req_title: 'Shift Planner', due_in_days: -4 }),
      make({ title: 'Waiting past pace at Screen', action_type: 'PACE_BEHIND', req_id: 'R4', req_title: 'Cloud Engineer', due_in_days: 0, application_id: undefined, candidate_ids: ['x', 'y', 'z'] }),
    ]);
    expect(note).toBe([
      'Waiting on you in Greenhouse:',
      '• Resume review needed: Shift Planner (2 candidates, oldest 27 days overdue)',
      '• Hiring decision needed: Customer Success Manager (1 day overdue)',
      '• Waiting past pace at Screen: Cloud Engineer (3 candidates)',
    ].join('\n'));
    expect(note).not.toContain('Jane Doe');
  });
});

describe('Copy note in the action queue', () => {
  const ACTIONS = [make(), make({ owner_name: 'Ben Ode', owner_id: 'id-ben' }), make({ owner_type: 'TA_OPS', owner_name: '', owner_id: '' })];
  const renderModal = (initialOwner?: string) => render(
    <DataMaskingProvider>
      <AllActionsModal isOpen onClose={jest.fn()} actions={ACTIONS} actionCount={ACTIONS.length} onMarkDone={jest.fn()} initialOwner={initialOwner} />
    </DataMaskingProvider>,
  );

  it('is offered on one named person\'s queue only', () => {
    const { unmount } = renderModal();
    expect(screen.queryByTestId('copy-action-note')).toBeNull();
    unmount();
    renderModal('role:TA_OPS');
    expect(screen.queryByTestId('copy-action-note')).toBeNull();
  });

  it('copies that person\'s note and says so', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderModal('Ana Ruiz');
    fireEvent.click(screen.getByTestId('copy-action-note'));
    await waitFor(() => expect(screen.getByTestId('copy-action-note').textContent).toContain('Copied'));
    expect(writeText).toHaveBeenCalledWith('Waiting on you in Greenhouse:\n• Interview feedback needed: Senior Backend Engineer (3 days overdue)');
  });
});
