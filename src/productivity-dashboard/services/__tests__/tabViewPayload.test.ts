import { NAV_CATALOG } from '../../components/v2/AppSidebar';
import { PAGE_FOLDS } from '../../components/v2/pageFolds';
import { relatedPagePath } from '../../components/v2/common/RelatedPages';
import {
  bindNavVia,
  buildTabViewPayload,
  clearNavVia,
  finderPickKind,
  markNavVia,
  navKeepsTabView,
  navRowOfPath,
  pendingNavVia,
  tabViewKey,
  takeNavVia,
  viewOf,
  viewportOf,
} from '../tabViewPayload';

jest.mock('../../../lib/supabase', () => ({ supabase: null }));
jest.mock('../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../contexts/ThemeContext', () => ({ useTheme: jest.fn() }));

const ROWS = [
  ...NAV_CATALOG.top.filter(id => !NAV_CATALOG.groups[id]),
  ...Object.values(NAV_CATALOG.groups).flat(),
];

afterEach(() => clearNavVia());

describe('navRowOfPath', () => {
  it('maps every sidebar row to itself', () => {
    expect(ROWS).toContain('group:command-center');
    expect(ROWS).toContain('tab:ask-platovue');
    for (const row of ROWS) {
      expect([row, navRowOfPath(relatedPagePath(row), NAV_CATALOG)]).toEqual([row, row]);
    }
  });

  it('maps every folded view to the row that holds it', () => {
    for (const [page, fold] of Object.entries(PAGE_FOLDS)) {
      for (const view of fold.views) {
        expect([view.navId, navRowOfPath(relatedPagePath(view.navId), NAV_CATALOG)]).toEqual([view.navId, page]);
      }
    }
  });

  it('maps the ?view= folds and old addresses to their page', () => {
    expect(navRowOfPath('/diagnose/hiring-managers', NAV_CATALOG)).toBe('diagnose:hiring-managers');
    expect(navRowOfPath('/diagnose/hm-friction', NAV_CATALOG)).toBe('diagnose:hiring-managers');
    expect(navRowOfPath('/plan/rebalancer', NAV_CATALOG)).toBe('plan:capacity');
    expect(navRowOfPath('/productivity', NAV_CATALOG)).toBe('diagnose:recruiter');
    expect(navRowOfPath('/command-center', NAV_CATALOG)).toBe('group:command-center');
    expect(navRowOfPath('/', NAV_CATALOG)).toBe('group:command-center');
  });

  it('counts a page that names one thing under its row', () => {
    expect(navRowOfPath('/diagnose/recruiter/abc', NAV_CATALOG)).toBe('diagnose:recruiter');
  });

  it('gives null for an address the route table does not know, instead of Command Center', () => {
    expect(navRowOfPath('/no-such-page', NAV_CATALOG)).toBeNull();
    expect(navRowOfPath('/diagnose/nope', NAV_CATALOG)).toBeNull();
  });

  it('gives null for screens that are not sidebar rows', () => {
    for (const path of ['/diagnose/data-health', '/settings/sla', '/settings/import', '/help', '/help/start', '/candidates/abc', '/pipeline-review', '/benchmarks', '/organizations']) {
      expect([path, navRowOfPath(path, NAV_CATALOG)]).toEqual([path, null]);
    }
  });
});

describe('view and dedupe key', () => {
  it('reads ?view=friction and gives a new dedupe key', () => {
    expect(viewOf('?view=friction&recruiters=a')).toBe('friction');
    expect(viewOf('?recruiters=a')).toBeNull();
    expect(tabViewKey('/diagnose/hiring-managers', 'friction')).not.toBe(tabViewKey('/diagnose/hiring-managers', null));
  });

  it('keeps the key when only the filters in the query change', () => {
    expect(tabViewKey('/diagnose/overview', viewOf('?recruiters=a'))).toBe(tabViewKey('/diagnose/overview', viewOf('?recruiters=b')));
  });

  it('drops a view value that is not a plain token', () => {
    expect(viewOf('?view=Jane%20Doe')).toBeNull();
    expect(viewOf('?view=a@b.com')).toBeNull();
    expect(viewOf(`?view=${'x'.repeat(60)}`)).toBeNull();
  });
});

describe('navKeepsTabView', () => {
  it('is a new tab_view when the click drops the page\'s view', () => {
    expect(navKeepsTabView('/diagnose/hiring-managers', '/diagnose/hiring-managers', '?view=friction&recruiters=a')).toBe(false);
    expect(navKeepsTabView('/diagnose/sourcers?view=org', '/diagnose/sourcers', '?view=outreach')).toBe(false);
  });

  it('keeps the tab_view when the page and its view stay, whatever the filters', () => {
    expect(navKeepsTabView('/diagnose/overview', '/diagnose/overview/', '')).toBe(true);
    expect(navKeepsTabView('/diagnose/overview', '/diagnose/overview', '?recruiters=a')).toBe(true);
    expect(navKeepsTabView('/diagnose/hiring-managers?view=friction', '/diagnose/hiring-managers', '?view=friction&recruiters=a')).toBe(true);
  });

  it('is a new tab_view on another page', () => {
    expect(navKeepsTabView('/diagnose/offers', '/diagnose/overview', '')).toBe(false);
  });
});

describe('via marker', () => {
  it('is used once and only for its target path', () => {
    markNavVia('related', '/diagnose/offers');
    expect(takeNavVia('/diagnose/overview')).toBe('link');
    // Taken (and dropped) by the screen above: it does not wait for Offers.
    expect(takeNavVia('/diagnose/offers')).toBe('link');

    markNavVia('related', '/diagnose/offers?view=x');
    expect(takeNavVia('/diagnose/offers/')).toBe('related');
    expect(takeNavVia('/diagnose/offers')).toBe('link');
  });

  it('takes the path of the navigation made in the same click', () => {
    markNavVia('sidebar');
    expect(pendingNavVia()).toEqual({ via: 'sidebar', path: null });
    bindNavVia('/plan/capacity?view=a#top');
    expect(takeNavVia('/plan/capacity')).toBe('sidebar');
  });

  it('never binds a marker that already has a path', () => {
    markNavVia('tab_bar', '/');
    bindNavVia('/diagnose/overview');
    expect(takeNavVia('/')).toBe('tab_bar');
  });

  it('counts as a link when nothing was marked', () => {
    bindNavVia('/diagnose/overview');
    expect(takeNavVia('/diagnose/overview')).toBe('link');
  });

  it('lets go of a marker no navigation took', () => {
    jest.useFakeTimers();
    try {
      markNavVia('finder');
      jest.runOnlyPendingTimers();
      expect(pendingNavVia()).toBeNull();
      bindNavVia('/diagnose/overview');
      expect(takeNavVia('/diagnose/overview')).toBe('link');
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('buildTabViewPayload', () => {
  it('carries nav, via, view, viewport and example beside the screen', () => {
    expect(buildTabViewPayload({
      tab: 'diagnose', subTab: 'hiring-managers', path: '/diagnose/hiring-managers', view: viewOf('?view=friction&recruiters=r1'),
      nav: 'diagnose:hiring-managers', via: 'sidebar', viewportWidth: 1440, example: true,
    })).toEqual({
      tab: 'diagnose', subTab: 'hiring-managers', path: '/diagnose/hiring-managers',
      nav: 'diagnose:hiring-managers', via: 'sidebar', view: 'friction', viewport: 'desktop', example: true,
    });
  });

  it('splits phone from desktop where session_started does', () => {
    expect(viewportOf(767)).toBe('mobile');
    expect(viewportOf(768)).toBe('desktop');
  });
});

describe('finderPickKind', () => {
  it('names the kind of result, never the address or query', () => {
    expect(finderPickKind({ key: 'diagnose:offers', target: { kind: 'page' } })).toBe('page');
    expect(finderPickKind({ key: 'tab:ask-platovue', target: { kind: 'tab' } })).toBe('page');
    expect(finderPickKind({ key: 'settings:sla', target: { kind: 'settings' } })).toBe('settings');
    expect(finderPickKind({ key: 'view:paused', target: { kind: 'path' } })).toBe('view');
    expect(finderPickKind({ key: 'help-search', target: { kind: 'path' } })).toBe('help');
    expect(finderPickKind({ key: 'entity:role:req-123', target: { kind: 'path' } })).toBe('role');
    expect(finderPickKind({ key: 'entity:surprise:x', target: { kind: 'path' } })).toBe('entity');
  });
});
