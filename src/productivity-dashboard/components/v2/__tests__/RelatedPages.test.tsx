// ia-15: pages that answer neighbouring questions link to each other from
// the header's ⋯ menu, by the sidebar's name.
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SubViewHeader } from '../SubViewHeader';
import { RELATED_PAGES, RELATED_PAGE_NAMES, availableRelatedPages, relatedPages, pageQuestion } from '../pageMeta';
import { relatedPagePath } from '../common/RelatedPages';
import { DATA_HEALTH_NAV_ID, NAV_CATALOG, describeNavEntry } from '../AppSidebar';
import { isGroupId } from '../../../services/navLayout';
import { ROUTE_CONFIG } from '../../../routes/routes';

// AppSidebar is imported only for its names; its hooks never run here.
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../contexts/ThemeContext', () => ({ useTheme: jest.fn() }));
jest.mock('../../../../lib/supabase', () => ({ supabase: null }));

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname}</p>;
}

describe('Related pages', () => {
  // Pages that point to a results page without it pointing back (the Results page
  // would otherwise list every report it summarises).
  const ONE_WAY = new Set(['diagnose:offers>diagnose:overview', 'diagnose:source-mix>diagnose:overview']);

  it('links each pair both ways', () => {
    for (const [page, related] of Object.entries(RELATED_PAGES)) {
      for (const other of related) {
        if (ONE_WAY.has(`${page}>${other}`)) continue;
        expect([page, other, RELATED_PAGES[other]?.includes(page)]).toEqual([page, other, true]);
      }
    }
  });

  it('gives every sidebar page a Related entry and links to it from at least one other page', () => {
    // Ask PlatoVue is the workspace canvas, not a report: it has no Related line.
    const pages = [...NAV_CATALOG.top.filter(id => !isGroupId(id)), ...Object.values(NAV_CATALOG.groups).flat(), DATA_HEALTH_NAV_ID]
      .filter(id => id !== 'tab:ask-platovue');
    const targets = new Set(Object.values(RELATED_PAGES).flat());
    for (const id of pages) {
      expect([id, (RELATED_PAGES[id] ?? []).length > 0]).toEqual([id, true]);
      expect([id, targets.has(id)]).toEqual([id, true]);
    }
  });

  it('never points a view at its own page id (HM friction, Rebalancer)', () => {
    const all = [...Object.keys(RELATED_PAGES), ...Object.values(RELATED_PAGES).flat()];
    expect(all).not.toContain('diagnose:hm-friction');
    expect(all).not.toContain('plan:capacity-rebalancer');
  });

  it('keeps the On-track plan out of Forecasting and the Blueprint related lines while its flag is off', () => {
    expect(availableRelatedPages('plan:forecasting', { onTrackPlan: false, funnelReport: false })).not.toContain('plan:on-track');
    expect(availableRelatedPages('plan:forecasting', { onTrackPlan: true, funnelReport: false })).toContain('plan:on-track');
    expect(availableRelatedPages('plan:hiring-blueprint', { onTrackPlan: false, funnelReport: false })).toEqual(['plan:forecasting', 'plan:capacity', 'plan:scenarios']);
  });

  it('names every page as the sidebar does, and every page has a question and a route', () => {
    const paths = new Set(ROUTE_CONFIG.map(route => route.path));
    for (const id of new Set(Object.values(RELATED_PAGES).flat())) {
      if (id !== 'tab:pipeline-review') expect([id, RELATED_PAGE_NAMES[id]]).toEqual([id, describeNavEntry(id).label]);
      expect(pageQuestion(id)).toBeTruthy();
      expect(paths.has(relatedPagePath(id))).toBe(true);
    }
  });

  it('drops the On-track plan when its flag is off and the Funnel report for members', () => {
    expect(availableRelatedPages('tab:leader-view', { onTrackPlan: true, funnelReport: true })).toEqual(['tab:open-req-status', 'tab:pipeline-review', 'plan:on-track']);
    expect(availableRelatedPages('tab:leader-view', { onTrackPlan: false, funnelReport: false })).toEqual(['tab:open-req-status']);
  });

  it('lists them in the header\'s ⋯ menu and opens the other page', () => {
    render(
      <MemoryRouter initialEntries={['/diagnose/hiring-managers']}>
        <Routes>
          <Route path="*" element={<><SubViewHeader title="Hiring managers" question="Who is waiting" related={relatedPages('diagnose:hiring-managers')} /><Where /></>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
    const menu = screen.getByRole('menu');
    expect(within(menu).getByText('Related pages')).toBeTruthy();
    // HM friction is a view of Hiring managers now, so it is not listed as a neighbour.
    expect(menu.textContent).not.toContain('HM friction');
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Interviewers' }));
    expect(screen.getByTestId('where').textContent).toBe('/diagnose/interviewers');
  });

  it('offers no ⋯ outside a router or with no list', () => {
    render(<SubViewHeader title="Overview" question="Results" related={relatedPages('diagnose:overview')} />);
    expect(screen.queryByRole('button', { name: 'More for this page' })).toBeNull();
  });
});
