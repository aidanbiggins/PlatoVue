/**
 * A panel's structured help (help/panelHelp.ts) opens on a click in a
 * popover: the lead, the points, and the fine print folded under "How it's
 * counted". Plain help keeps the hover tip, so no other panel changes.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { HelpDrawer } from '../../common/HelpDrawer';
import type { PanelHelp } from '../../../help/panelHelp';

const HELP: PanelHelp = {
  lead: 'Where the pipeline stands.',
  points: ['Box: in the stage now.', 'Colour: enough to fill.'],
  details: ['Accepted offers are left out.'],
};

it('opens the structured help in a popover on click, fine print folded', () => {
  render(<SectionHeaderV2 title="Pipeline at a glance" help={HELP} />);
  expect(screen.queryByText('Where the pipeline stands.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'About Pipeline at a glance' }));
  expect(screen.getByText('Where the pipeline stands.')).toBeTruthy();
  expect(screen.getByText('Colour: enough to fill.')).toBeTruthy();
  const fold = screen.getByRole('button', { name: /How it's counted/ });
  expect(fold.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(fold);
  expect(screen.getByText('Accepted offers are left out.')).toBeTruthy();
});

it('keeps plain help on the hover tip', () => {
  render(<SectionHeaderV2 title="Role history" help="Each column is a week." helpLabel="How the role history counts" />);
  fireEvent.click(screen.getByRole('button', { name: 'How the role history counts' }));
  expect(screen.queryByRole('button', { name: /How it's counted/ })).toBeNull();
});

it('lists each panel\'s help in the drawer, fine print open', () => {
  render(<HelpDrawer isOpen onClose={() => {}} title="Role" content={{ whatYouSee: 'One role.', howItWorks: 'Live.', whatToLookFor: [], watchOutFor: [], panels: [{ title: 'Pipeline at a glance', help: HELP }] }} />);
  expect(screen.getByText('Panel by panel')).toBeTruthy();
  expect(screen.getByText('Pipeline at a glance')).toBeTruthy();
  expect(screen.getByText('Accepted offers are left out.')).toBeTruthy();
});
