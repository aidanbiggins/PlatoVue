import React from 'react';
import { render, screen } from '@testing-library/react';
import { ReportingLineCard, chartDate } from '../common/ReportingLineCard';

const line = {
  person: { name: 'Dee', title: 'Senior Manager', vacancy: false },
  managers: [{ name: '(Unfilled)', title: 'Director', vacancy: true }, { name: 'Ana', title: 'Chief Executive Officer', vacancy: false }],
};

it('draws the chart top-down to the hiring manager, masks people but not empty positions, and dates the chart', () => {
  const { container } = render(<ReportingLineCard line={line} selfName="Masked Dee" asOf="2026-10-12" mask={name => `Masked ${name}`} />);
  const drawn = container.querySelector('[aria-hidden="true"]')!;
  expect(drawn.textContent).toBe('Masked AnaChief Executive Officer└(Unfilled)Director└Masked DeeSenior Manager');
  expect(screen.getByText('Masked Dee').className).toContain('font-semibold');
  expect(container.querySelector('.sr-only')!.textContent).toBe('Masked Dee, Senior Manager, reports to (Unfilled), Director, who reports to Masked Ana, Chief Executive Officer.');
  expect(screen.getByText(/^Org chart as of/).textContent).toBe(`Org chart as of ${chartDate('2026-10-12')}`);
});

it('says so when the hiring manager is not matched in the chart', () => {
  render(<ReportingLineCard line={null} selfName="Dee" asOf="2026-10-12" mask={name => name} />);
  expect(screen.getByText('Not matched in the org chart')).not.toBeNull();
});

it('names the hiring manager as the row does, not as the chart spells them', () => {
  const { container } = render(<ReportingLineCard line={{ ...line, person: { name: 'Dee Jones (Contractor)', title: 'Senior Manager', vacancy: false } }} selfName="Person_01" asOf="2026-10-12" mask={name => `Masked ${name}`} />);
  expect(screen.getByText('Person_01').className).toContain('font-semibold');
  expect(container.querySelector('.sr-only')!.textContent).toMatch(/^Person_01, Senior Manager, reports to/);
  expect(container.textContent).not.toMatch(/Contractor/);
});

it('reads the chart date as a calendar day, with the year only when it is not this year', () => {
  expect(chartDate('2026-10-12', new Date(2026, 10, 5))).toBe('Oct 12');
  expect(chartDate('2025-01-01', new Date(2026, 10, 5))).toBe('Jan 1, 2025');
});
