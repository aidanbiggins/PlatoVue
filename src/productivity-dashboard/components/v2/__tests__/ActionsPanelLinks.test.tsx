/**
 * Command Center's action rows name who to chase and on which role; each name
 * with a page opens it (a hiring manager's or recruiter's page, the role
 * page), and a click anywhere else on the row still opens the action, as the
 * row's one button does. A team owner ("HM Team"), a workspace-wide action
 * and anything the loaded data has no page for stay plain text.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ActionsPanelSection, type ActionPages } from '../ActionsPanelSection';
import type { ActionItem } from '../../../types/actionTypes';

jest.mock('../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (value: string) => value, isMasked: false }) }));

function action(overrides: Partial<ActionItem> = {}): ActionItem {
  return {
    action_id: 'a1',
    owner_type: 'HIRING_MANAGER',
    owner_id: 'hm_1',
    owner_name: 'Manager One',
    req_id: 'R1',
    req_title: 'Process Engineer',
    action_type: 'FEEDBACK_DUE' as ActionItem['action_type'],
    title: 'Chase interview feedback',
    priority: 'P0',
    due_in_days: -2,
    due_date: new Date('2026-09-01'),
    evidence: { kpi_key: 'hm_latency', explain_provider_key: 'hm_friction', short_reason: '2d overdue' },
    recommended_steps: [],
    created_at: new Date('2026-09-01'),
    status: 'OPEN',
    ...overrides,
  } as ActionItem;
}

const known: ActionPages = {
  person: id => ['hm_1', 'rec_1'].includes(id),
  role: reqId => reqId === 'R1',
};

let location: { pathname: string; search: string; state: unknown } | null = null;
function Probe() {
  const here = useLocation();
  location = { pathname: here.pathname, search: here.search, state: here.state };
  return null;
}
function renderPanel(actions: ActionItem[], hasPage: ActionPages | null = known) {
  const onSelectAction = jest.fn();
  const onMarkDone = jest.fn();
  render(
    <MemoryRouter initialEntries={['/command-center']}>
      <Routes><Route path="*" element={<><ActionsPanelSection openActions={actions} actionCount={actions.length} onViewAll={jest.fn()} onMarkDone={onMarkDone} onSelectAction={onSelectAction} hasPage={hasPage ?? undefined} /><Probe /></>} /></Routes>
    </MemoryRouter>,
  );
  return { onSelectAction, onMarkDone };
}
const row = (title: string) => Array.from(document.querySelectorAll<HTMLElement>('[data-action-priority]')).find(item => item.textContent?.includes(title))!;

beforeEach(() => { location = null; });

describe('Command Center action rows', () => {
  it('a hiring manager owner opens their page, naming Command Center for Back, and does not open the action', () => {
    const { onSelectAction } = renderPanel([action()]);
    fireEvent.click(screen.getByRole('button', { name: 'Manager One' }));
    expect(location).toEqual({ pathname: '/diagnose/hiring-managers/hm_1', search: '', state: { from: '/command-center', fromLabel: 'Command Center' } });
    expect(onSelectAction).not.toHaveBeenCalled();
  });

  it('a recruiter owner opens the recruiter page, and the role opens the role page', () => {
    const { onSelectAction } = renderPanel([action({ owner_type: 'RECRUITER', owner_id: 'rec_1', owner_name: 'Recruiter One' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Recruiter One' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec_1');
    fireEvent.click(screen.getByRole('button', { name: 'Process Engineer' }));
    expect(location?.pathname).toBe('/open-req-status/R1');
    expect(onSelectAction).not.toHaveBeenCalled();
  });

  it('keeps the row\'s button: it opens the action, covers the row, and is described by who and which role', () => {
    const { onSelectAction, onMarkDone } = renderPanel([action()]);
    const open = screen.getByRole('button', { name: /^Chase interview feedback\b.*P0 — blocks execution$/ });
    expect(open.getAttribute('title')).toBe('P0 — blocks execution');
    // Its overlay spans the row, so a click on the row's words opens the action as before.
    expect(open.className).toContain('after:absolute');
    expect(open.className).toContain('after:inset-0');
    expect(document.getElementById(open.getAttribute('aria-describedby')!)!.textContent).toContain('Manager One');
    expect(document.getElementById(open.getAttribute('aria-describedby')!)!.textContent).toContain('Process Engineer');
    fireEvent.click(open);
    expect(onSelectAction).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Mark "Chase interview feedback" as done' }));
    expect(onMarkDone).toHaveBeenCalledWith('a1');
    expect(onSelectAction).toHaveBeenCalledTimes(1);
  });

  it('leaves a team owner, TA Ops, a workspace-wide action and an unknown role as plain text', () => {
    renderPanel([
      action({ action_id: 'team', owner_id: 'all_hms', owner_name: 'HM Team', title: 'Nudge the hiring managers' }),
      action({ action_id: 'ops', owner_type: 'TA_OPS', owner_id: 'ta_ops_team', owner_name: 'TA Ops', title: 'Review the queue', req_id: 'R9', req_title: 'Gone Role' }),
      action({ action_id: 'general', owner_type: 'RECRUITER', owner_id: 'rec_1', owner_name: 'Recruiter One', req_id: 'general', req_title: 'Every role', title: 'Tighten screens' }),
    ]);
    for (const name of ['HM Team', 'TA Ops', 'Gone Role', 'Every role']) expect(screen.queryByRole('button', { name })).toBeNull();
    // The recruiter still links on the workspace-wide action; only its role does not.
    expect(within(row('Tighten screens')).getByRole('button', { name: 'Recruiter One' })).toBeTruthy();
  });

  it('links nothing when the page passes no lookup', () => {
    renderPanel([action()], null);
    expect(screen.queryByRole('button', { name: 'Manager One' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Process Engineer' })).toBeNull();
    expect(screen.getByText('Manager One')).toBeTruthy();
  });
});
