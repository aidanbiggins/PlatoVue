/**
 * CommandCenterSectionHeader inside a phone fold that shares its title row:
 * the badge, "?" and link sit on the fold's row (shown while it is open), and
 * the header leaves no row of its own unless it has section controls.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { Users } from 'lucide-react';
import { CommandCenterSectionHeader } from '../CommandCenterSectionHeader';
import { MobileSection } from '../MobileSection';

jest.mock('../../../hooks/useIsMobile', () => ({ __esModule: true, useIsMobile: () => true, default: () => true }));

const OPEN_ONLY = '[[aria-expanded=false]+div>.contents>&]:hidden';

describe('CommandCenterSectionHeader in a shared phone fold', () => {
  it('moves the "?" and the link onto the fold\'s title row and leaves no row in the panel', () => {
    const onCapacity = jest.fn();
    render(
      <MobileSection id="cc-team-capacity" title="Team capacity" summary="12 recruiters · 3 over capacity" shareHeader>
        <CommandCenterSectionHeader icon={Users} title="Team capacity" help={<p>Weekly workload estimate</p>} helpLabel="Capacity info" link={{ label: 'Capacity', onClick: onCapacity }} />
        <div>Capacity rows</div>
      </MobileSection>,
    );
    const toggle = document.getElementById('cc-team-capacity-header') as HTMLElement;
    const row = toggle.parentElement as HTMLElement;
    const region = document.getElementById('cc-team-capacity') as HTMLElement;
    // Shut and never opened: the title and its summary, nothing else.
    expect(within(toggle).getByText('12 recruiters · 3 over capacity')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Capacity info' })).toBeNull();

    fireEvent.click(toggle);
    const help = within(row).getByRole('button', { name: 'Capacity info' });
    const link = within(row).getByRole('button', { name: /Capacity$/ });
    expect(region.contains(help)).toBe(false);
    expect(toggle.contains(help)).toBe(false);
    expect(region.firstElementChild?.textContent).toBe('Capacity rows');
    fireEvent.click(link);
    expect(onCapacity).toHaveBeenCalledTimes(1);
    // Shown only while open, so a shut fold reads as it did before the first open.
    expect((help.closest('span') as HTMLElement).className).toContain(OPEN_ONLY);
  });

  it('keeps section controls on a row of their own in the panel', () => {
    render(
      <MobileSection id="cc-x" title="Pipeline funnel" shareHeader defaultOpenMobile>
        <CommandCenterSectionHeader icon={Users} title="Pipeline funnel" help={<p>How far candidates got</p>} actions={<button type="button">8 wk</button>} />
      </MobileSection>,
    );
    const region = document.getElementById('cc-x') as HTMLElement;
    const row = (document.getElementById('cc-x-header') as HTMLElement).parentElement as HTMLElement;
    expect(within(region).getByRole('button', { name: '8 wk' })).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'About Pipeline funnel' })).toBeTruthy();
  });

  it('draws its own row under a fold that does not share, as before', () => {
    render(
      <MobileSection id="cc-y" title="Team capacity" defaultOpenMobile>
        <CommandCenterSectionHeader icon={Users} title="Team capacity" helpLabel="Capacity info" help={<p>Weekly workload estimate</p>} />
      </MobileSection>,
    );
    const region = document.getElementById('cc-y') as HTMLElement;
    expect(within(region).getByRole('button', { name: 'Capacity info' })).toBeTruthy();
  });
});
