// "Roles included" lists each group's roles by hiring manager: the managers
// with the most roles first, the unassigned ones last; a link made before
// roles carried a manager lists the titles alone.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { PipelineReviewFunnelTable } from '../PipelineReviewFunnelTable';

const group = (roles: Array<{ title: string; count: number; hiringManager?: string | null }>) => ({ label: 'Northstar', weeks: [], roles });

it('groups roles under their hiring manager, busiest first, unassigned last', () => {
  render(<PipelineReviewFunnelTable columns={['hires']} groups={[group([
    { title: 'Civil Engineer', count: 1, hiringManager: null },
    { title: 'Firmware Engineer', count: 2, hiringManager: 'Tilda Pham' },
    { title: 'Test Engineer', count: 1, hiringManager: 'Kofi Reyes' },
    { title: 'Load Test Engineer', count: 1, hiringManager: 'Tilda Pham' },
  ])]} />);
  const section = screen.getByRole('region', { name: 'Roles included in Northstar' });
  expect(within(section).getByText(/5 roles · 2 hiring managers/)).toBeTruthy();
  const managers = Array.from(section.querySelectorAll('p.font-medium')).map(p => p.textContent);
  expect(managers).toEqual(['Tilda Pham · 3 roles', 'Kofi Reyes · 1 role', 'No hiring manager recorded · 1 role']);
  const tilda = section.querySelectorAll('ul')[0];
  expect(Array.from(tilda.querySelectorAll('li')).map(li => li.textContent)).toEqual(['Firmware Engineer ×2', 'Load Test Engineer']);
});

it('lists the titles alone for a link made before roles carried a manager', () => {
  render(<PipelineReviewFunnelTable columns={['hires']} groups={[group([{ title: 'Civil Engineer', count: 1 }, { title: 'Firmware Engineer', count: 2 }])]} />);
  const section = screen.getByRole('region', { name: 'Roles included in Northstar' });
  expect(within(section).queryByText(/hiring manager/)).toBeNull();
  expect(Array.from(section.querySelectorAll('li')).map(li => li.textContent)).toEqual(['Civil Engineer', 'Firmware Engineer ×2']);
});
