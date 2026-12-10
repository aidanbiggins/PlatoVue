/**
 * WeekBars — a person's weeks in the evidence drawer, drawn as a chart in
 * place of a tile per week. Each bar opens its week's rows (the drawer
 * scrolls to that section); a week with nothing in it opens nothing.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EvidenceDrawer } from '../../evidence/EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import { WeekBars, type WeekBar } from '../productivityVisuals';
import type { EvidenceSectionSpec } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const BARS: WeekBar[] = [
  { label: 'Sep 28', value: 3, running: false, sectionKey: 'week-2' },
  { label: 'Oct 5', value: 0, running: false, sectionKey: null },
  { label: 'Oct 12', value: 5, running: false, sectionKey: 'week-0' },
];
const section = (key: string, label: string): EvidenceSectionSpec => ({ key, label, shape: 'people', dateHeader: 'Held on', rows: [] });

function renderDrawer() {
  return render(
    <DataMaskingProvider>
      <EvidenceDrawer open title="HM screens · Ana · last 3 weeks" links={false} onClose={() => {}}
        summary={<WeekBars bars={BARS} measureLabel="HM screens" />}
        sections={[section('week-0', 'This week so far'), section('week-2', 'Week of Sep 28')]} />
    </DataMaskingProvider>,
  );
}

// The drawer scrolls only its own body to a section (scrollToTopWithin), never every box around it.
const mockScrolled: string[] = [];
jest.mock('../../common/scrollWithin', () => ({
  scrollToTopWithin: (target: Element) => { mockScrolled.push(target.getAttribute('data-evidence-section') ?? ''); },
}));
const scrolled = mockScrolled;
beforeEach(() => { mockScrolled.length = 0; });

it('opens each week\'s own rows from its bar, oldest on the left, in place of the section tiles', () => {
  (useIsMobile as jest.Mock).mockReturnValue(false);
  renderDrawer();
  const bars = screen.getAllByRole('button', { name: /Show these rows$/ });
  expect(bars.map(b => b.getAttribute('aria-label'))).toEqual(['Sep 28: 3 HM screens. Show these rows', 'Oct 12: 5 HM screens. Show these rows']);
  fireEvent.click(bars[0]);
  fireEvent.click(bars[1]);
  expect(scrolled).toEqual(['week-2', 'week-0']);
  // The chart is the navigation: no tile per week.
  expect(screen.queryByRole('navigation', { name: 'Sections' })).toBeNull();
  // A week with nothing in it is drawn, and says why it opens nothing.
  expect(document.querySelector('[data-no-evidence="Nothing counted in the week of Oct 5"]')).toBeTruthy();
});

it('outlines the running week and names it "so far"', () => {
  (useIsMobile as jest.Mock).mockReturnValue(false);
  render(<WeekBars bars={[...BARS.slice(0, 2), { ...BARS[2], running: true }]} measureLabel="HM screens" />);
  const running = screen.getByRole('button', { name: 'Oct 12 so far: 5 HM screens. Show these rows' });
  expect(running.querySelector('.border-dashed')).toBeTruthy();
});

it('lists the weeks this week first on a phone, each a full-width 44px row', () => {
  (useIsMobile as jest.Mock).mockReturnValue(true);
  renderDrawer();
  const rows = screen.getAllByRole('button', { name: /Show these rows$/ });
  expect(rows.map(b => b.getAttribute('aria-label'))).toEqual(['Oct 12: 5 HM screens. Show these rows', 'Sep 28: 3 HM screens. Show these rows']);
  for (const row of rows) expect(row.className).toContain('min-h-[44px]');
  fireEvent.click(rows[0]);
  expect(scrolled).toEqual(['week-0']);
});
