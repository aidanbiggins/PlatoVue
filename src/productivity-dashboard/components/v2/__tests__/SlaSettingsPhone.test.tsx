// settings-18: on a phone each stage is one summary line that opens on tap to
// its fields, so changing one time limit does not mean scrolling past six
// full editors.
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SlaSettingsTabV2 } from '../SlaSettingsTabV2';
import { DEFAULT_SLA_POLICIES } from '../../../types/slaTypes';

jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'phone-org' } }) }));
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true }));

it('shows one closed line per stage, and opens a stage to its fields on tap', () => {
  localStorage.clear();
  render(<SlaSettingsTabV2 configuredPolicies={DEFAULT_SLA_POLICIES} />);
  // Every stage has a target, so no Add form; no stage editor is open.
  const closed = screen.queryAllByRole('spinbutton').length;
  expect(screen.getAllByRole('button', { expanded: false }).length).toBeGreaterThanOrEqual(DEFAULT_SLA_POLICIES.length);
  const first = DEFAULT_SLA_POLICIES[0];
  const line = screen.getByRole('button', { name: new RegExp(`^${first.display_name}`) });
  expect(line.getAttribute('aria-expanded')).toBe('false');
  expect(line.textContent).toContain(`${first.sla_hours}h`);
  fireEvent.click(line);
  expect(line.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getAllByRole('spinbutton')).toHaveLength(closed + 1);
  // A funnel stage is turned off with Enabled, not removed.
  expect(screen.queryByRole('button', { name: new RegExp(`Remove the ${first.display_name}`) })).toBeNull();
});

it('opens the stage a failed save names, so its bad field is in view', () => {
  localStorage.clear();
  const scrolled = jest.fn();
  Element.prototype.scrollIntoView = scrolled;
  render(<SlaSettingsTabV2 configuredPolicies={DEFAULT_SLA_POLICIES} />);
  const first = DEFAULT_SLA_POLICIES[0];
  const line = screen.getByRole('button', { name: new RegExp(`^${first.display_name}`) });
  const panel = () => document.getElementById(line.getAttribute('aria-controls') as string) as HTMLElement;
  fireEvent.click(line);
  fireEvent.change(within(panel()).getByLabelText('Display name'), { target: { value: '' } });
  // Closed again, the line shows the key; the error names it too.
  fireEvent.click(line);
  expect(line.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
  expect(screen.getByText(new RegExp(`Check ${first.stage_key}:`))).toBeTruthy();
  expect(line.getAttribute('aria-expanded')).toBe('true');
  expect((within(panel()).getByLabelText('Display name') as HTMLInputElement).value).toBe('');
  expect(scrolled).toHaveBeenCalled();
});

it('keeps Reset to defaults in the card\'s ⋯, and it still asks first', async () => {
  localStorage.clear();
  render(<SlaSettingsTabV2 configuredPolicies={DEFAULT_SLA_POLICIES} />);
  expect(screen.queryByRole('button', { name: 'Reset to defaults' })).toBeNull();
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for Stage targets' }), { key: 'ArrowDown' });
  fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Reset response targets…' }));
  await waitFor(() => expect(screen.getByRole('dialog', { name: 'Reset SLA policies?' })).toBeTruthy());
});
