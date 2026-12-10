// Route Tests - Verifies URL-to-tab mapping and legacy redirects
import {
  ROUTE_CONFIG,
  LEGACY_REDIRECTS,
  BUCKET_DEFAULTS,
  getTabFromPath,
  getPathFromTab,
  getNavigationPath,
  getRedirectPath,
  parseUrl
} from '../routes';
import * as fs from 'fs';
import * as path from 'path';

describe('Route Configuration', () => {
  describe('ROUTE_CONFIG', () => {
    it('should have a route for the root path', () => {
      const rootRoute = ROUTE_CONFIG.find(r => r.path === '/');
      expect(rootRoute).toBeDefined();
      expect(rootRoute?.tab).toBe('command-center');
    });

    it('should have command-center and ops routes', () => {
      const ccRoute = ROUTE_CONFIG.find(r => r.path === '/command-center');
      expect(ccRoute).toBeDefined();
      expect(ccRoute?.tab).toBe('command-center');

      const opsRoute = ROUTE_CONFIG.find(r => r.path === '/ops');
      expect(opsRoute).toBeDefined();
      expect(opsRoute?.tab).toBe('control-tower');
    });

    it('should have all expected diagnose routes', () => {
      const diagnoseRoutes = ROUTE_CONFIG.filter(r => r.bucket === 'diagnose');
      expect(diagnoseRoutes.length).toBeGreaterThanOrEqual(7);

      // Check specific routes exist
      const expectedPaths = [
        '/diagnose/overview',
        '/diagnose/recruiter',
        '/diagnose/hiring-managers',
        '/diagnose/quality',
        '/diagnose/sources',
        '/diagnose/velocity'
      ];

      expectedPaths.forEach(path => {
        const route = ROUTE_CONFIG.find(r => r.path === path);
        expect(route).toBeDefined();
        expect(route?.bucket).toBe('diagnose');
      });
    });

    it('should have all expected plan routes', () => {
      const planRoutes = ROUTE_CONFIG.filter(r => r.bucket === 'plan');
      expect(planRoutes.length).toBeGreaterThanOrEqual(2);

      const capacityRoute = ROUTE_CONFIG.find(r => r.path === '/plan/capacity');
      expect(capacityRoute).toBeDefined();
      expect(capacityRoute?.tab).toBe('capacity');

      const forecastRoute = ROUTE_CONFIG.find(r => r.path === '/plan/forecast');
      expect(forecastRoute).toBeDefined();
      expect(forecastRoute?.tab).toBe('forecasting');
      expect(getTabFromPath('/plan/hiring-blueprint')).toBe('hiring-blueprint');
      expect(getPathFromTab('hiring-blueprint')).toBe('/plan/hiring-blueprint');
    });

    it('should have settings routes', () => {
      const settingsRoutes = ROUTE_CONFIG.filter(r => r.bucket === 'settings');
      expect(settingsRoutes.length).toBeGreaterThanOrEqual(3);

      const dataHealthRoute = ROUTE_CONFIG.find(r => r.path === '/diagnose/data-health');
      expect(dataHealthRoute).toBeDefined();
      expect(dataHealthRoute?.tab).toBe('data-health');
      expect(dataHealthRoute?.bucket).toBe('diagnose');

      const aiRoute = ROUTE_CONFIG.find(r => r.path === '/settings/ai');
      expect(aiRoute).toBeDefined();
      expect(aiRoute?.tab).toBe('ai-settings');

      const orgRoute = ROUTE_CONFIG.find(r => r.path === '/settings/org');
      expect(orgRoute).toBeDefined();
      expect(orgRoute?.tab).toBe('org-settings');
    });
  });

  describe('LEGACY_REDIRECTS', () => {
    it('should redirect old top-level paths to new bucket paths', () => {
      expect(LEGACY_REDIRECTS['/overview']).toBe('/diagnose/overview');
      expect(LEGACY_REDIRECTS['/recruiter']).toBe('/diagnose/recruiter');
      // /hm-friction is a folded page now: see FOLDED_ROUTES.
      expect(getRedirectPath('/hm-friction')).toBe('/diagnose/hiring-managers?view=friction');
      expect(LEGACY_REDIRECTS['/capacity']).toBe('/plan/capacity');
      expect(LEGACY_REDIRECTS['/forecasting']).toBe('/plan/forecast');
      expect(LEGACY_REDIRECTS['/data-health']).toBe('/diagnose/data-health');
    });

    it('should redirect diagnose source aliases to /diagnose/sources', () => {
      expect(LEGACY_REDIRECTS['/diagnose/source-mix']).toBe('/diagnose/sources');
      expect(LEGACY_REDIRECTS['/diagnose/source-effectiveness']).toBe('/diagnose/sources');
    });
  });

  describe('BUCKET_DEFAULTS', () => {
    it('should have default routes for each bucket', () => {
      expect(BUCKET_DEFAULTS['/diagnose']).toBe('/diagnose/overview');
      expect(BUCKET_DEFAULTS['/plan']).toBe('/plan/capacity');
      expect(BUCKET_DEFAULTS['/settings']).toBe('/settings/sla');
    });
  });
});

describe('getTabFromPath', () => {
  it('should return command-center for root path', () => {
    expect(getTabFromPath('/')).toBe('command-center');
  });

  it('should return control-tower for /ops path', () => {
    expect(getTabFromPath('/ops')).toBe('control-tower');
  });

  it('should return correct tab for new bucket paths', () => {
    expect(getTabFromPath('/diagnose/overview')).toBe('overview');
    expect(getTabFromPath('/diagnose/recruiter')).toBe('recruiter');
    // HM friction is a view of Hiring managers: its old address resolves to that page.
    expect(getTabFromPath('/diagnose/hm-friction')).toBe('hiring-managers');
    expect(getTabFromPath('/diagnose/hiring-managers')).toBe('hiring-managers');
    expect(getTabFromPath('/diagnose/quality')).toBe('quality');
    expect(getTabFromPath('/diagnose/sources')).toBe('source-mix');
    expect(getTabFromPath('/diagnose/velocity')).toBe('velocity');
    expect(getTabFromPath('/plan/capacity')).toBe('capacity');
    expect(getTabFromPath('/plan/forecast')).toBe('forecasting');
    expect(getTabFromPath('/diagnose/data-health')).toBe('data-health');
  });

  it('should handle legacy paths by following redirects', () => {
    expect(getTabFromPath('/overview')).toBe('overview');
    expect(getTabFromPath('/recruiter')).toBe('recruiter');
    expect(getTabFromPath('/capacity')).toBe('capacity');
    expect(getTabFromPath('/forecasting')).toBe('forecasting');
    expect(getTabFromPath('/data-health')).toBe('data-health');
  });

  it('should resolve source alias paths to source-mix tab', () => {
    expect(getTabFromPath('/diagnose/source-mix')).toBe('source-mix');
    expect(getTabFromPath('/diagnose/source-effectiveness')).toBe('source-mix');
  });

  it('should handle nested recruiter paths', () => {
    expect(getTabFromPath('/diagnose/recruiter/user123')).toBe('recruiter');
    expect(getTabFromPath('/diagnose/recruiter/abc-def-ghi')).toBe('recruiter');
  });

  it('should return command-center for unknown paths', () => {
    expect(getTabFromPath('/unknown')).toBe('command-center');
    expect(getTabFromPath('/foo/bar/baz')).toBe('command-center');
  });
});

describe('getPathFromTab', () => {
  it('should return correct path for each tab', () => {
    expect(getPathFromTab('command-center')).toBe('/');
    expect(getPathFromTab('control-tower')).toBe('/ops');
    expect(getPathFromTab('overview')).toBe('/diagnose/overview');
    expect(getPathFromTab('recruiter')).toBe('/diagnose/recruiter');
    expect(getPathFromTab('hm-friction')).toBe('/diagnose/hiring-managers?view=friction');
    expect(getPathFromTab('hiring-managers')).toBe('/diagnose/hiring-managers');
    expect(getPathFromTab('quality')).toBe('/diagnose/quality');
    expect(getPathFromTab('source-mix')).toBe('/diagnose/sources');
    expect(getPathFromTab('velocity')).toBe('/diagnose/velocity');
    expect(getPathFromTab('capacity')).toBe('/plan/capacity');
    expect(getPathFromTab('forecasting')).toBe('/plan/forecast');
    expect(getPathFromTab('data-health')).toBe('/diagnose/data-health');
  });

  it('should return root for unknown tab', () => {
    // Cast to any to test unknown tab handling
    expect(getPathFromTab('unknown-tab' as any)).toBe('/');
  });
});

describe('folded pages keep the link\'s other parameters', () => {
  it('sends the old HM friction address to the page with the view named, dates and filters intact', () => {
    const to = getRedirectPath('/diagnose/hm-friction', '?start=2026-01-01&end=2026-03-31&recruiters=r1,r2');
    const [path, query] = (to ?? '').split('?');
    expect(path).toBe('/diagnose/hiring-managers');
    const params = new URLSearchParams(query);
    expect(params.get('view')).toBe('friction');
    expect(params.get('start')).toBe('2026-01-01');
    expect(params.get('end')).toBe('2026-03-31');
    expect(params.get('recruiters')).toBe('r1,r2');
    // The Rebalancer is retired into Capacity: every old address lands on Capacity, other parameters kept.
    expect(getRedirectPath('/plan/rebalancer', '?businessUnits=BETA')).toBe('/plan/capacity?businessUnits=BETA');
    expect(getRedirectPath('/plan/rebalancer')).toBe('/plan/capacity');
    expect(getRedirectPath('/plan/capacity', '?view=rebalancer&businessUnits=BETA')).toBe('/plan/capacity?businessUnits=BETA');
    expect(getRedirectPath('/plan/capacity', '?view=rebalancer')).toBe('/plan/capacity');
    expect(getRedirectPath('/plan/capacity', '?businessUnits=BETA')).toBeNull();
    // A link that already names a view gets the page's own, once.
    expect(getRedirectPath('/hm-friction', '?view=managers')).toBe('/diagnose/hiring-managers?view=friction');
  });
});

describe('getRedirectPath', () => {
  it('should return redirect path for legacy routes', () => {
    expect(getRedirectPath('/overview')).toBe('/diagnose/overview');
    expect(getRedirectPath('/recruiter')).toBe('/diagnose/recruiter');
    expect(getRedirectPath('/capacity')).toBe('/plan/capacity');
  });

  it('should return redirect path for bucket roots', () => {
    expect(getRedirectPath('/diagnose')).toBe('/diagnose/overview');
    expect(getRedirectPath('/plan')).toBe('/plan/capacity');
    expect(getRedirectPath('/settings')).toBe('/settings/sla');
  });

  it('should handle legacy /settings/data-health redirect', () => {
    expect(getRedirectPath('/settings/data-health')).toBe('/diagnose/data-health');
  });

  it('should redirect source alias paths', () => {
    expect(getRedirectPath('/diagnose/source-mix')).toBe('/diagnose/sources');
    expect(getRedirectPath('/diagnose/source-effectiveness')).toBe('/diagnose/sources');
  });

  it('should return null for paths that do not need redirect', () => {
    expect(getRedirectPath('/')).toBeNull();
    expect(getRedirectPath('/diagnose/overview')).toBeNull();
    expect(getRedirectPath('/plan/capacity')).toBeNull();
    expect(getRedirectPath('/unknown')).toBeNull();
  });
});

describe('parseUrl', () => {
  it('should extract tab from path', () => {
    expect(parseUrl('/diagnose/overview', '').tab).toBe('overview');
    expect(parseUrl('/plan/forecast', '').tab).toBe('forecasting');
    expect(parseUrl('/', '').tab).toBe('command-center');
    expect(parseUrl('/ops', '').tab).toBe('control-tower');
  });

  it('should extract recruiter ID from path', () => {
    const result = parseUrl('/diagnose/recruiter/user123', '');
    expect(result.tab).toBe('recruiter');
    expect(result.recruiterId).toBe('user123');
  });

  it('should extract recruiter ID from query params', () => {
    const result = parseUrl('/diagnose/recruiter', '?id=user456');
    expect(result.tab).toBe('recruiter');
    expect(result.recruiterId).toBe('user456');
  });

  it('should not extract recruiter ID for non-recruiter tabs', () => {
    const result = parseUrl('/diagnose/overview', '?id=user789');
    expect(result.tab).toBe('overview');
    expect(result.recruiterId).toBeUndefined();
  });
});

describe('Route bidirectionality', () => {
  it('should have consistent tab-to-path and path-to-tab mapping', () => {
    const tabs = [
      'command-center', 'control-tower', 'overview', 'recruiter',
      'hiring-managers', 'quality', 'source-mix', 'velocity',
      'capacity', 'forecasting', 'data-health'
    ] as const;

    tabs.forEach(tab => {
      const path = getPathFromTab(tab);
      const resultTab = getTabFromPath(path);
      expect(resultTab).toBe(tab);
    });
  });
});

// AppLayoutV2.navigateToTabType: where a CTA or an Ask link to a tab goes.
describe('getNavigationPath', () => {
  it('opens Sourcers on its Outreach view when a link asks for it (Ask outreach answers)', () => {
    // An Ask link also carries the filter params; only view reaches the path.
    const target = getNavigationPath('sourcers', { view: 'outreach', recruiters: 'rec-1', start: '2026-09-01' });
    expect(target).toBe('/diagnose/sourcers?view=outreach');
    const [pathname, search] = target.split('?');
    expect(getTabFromPath(pathname)).toBe('sourcers');
    expect(new URLSearchParams(search).get('view')).toBe('outreach');
  });

  it('keeps Sourcers on its canonical path without the Outreach view', () => {
    expect(getNavigationPath('sourcers')).toBe('/diagnose/sourcers');
    expect(getNavigationPath('sourcers', { view: 'weekly' })).toBe('/diagnose/sourcers');
    // Another tab does not take the view.
    expect(getNavigationPath('source-mix', { view: 'outreach' })).toBe('/diagnose/sources');
  });

  it('nests the recruiter id in the recruiter path', () => {
    expect(getNavigationPath('recruiter', { recruiterId: 'rec 1' })).toBe('/diagnose/recruiter/rec%201');
    expect(getNavigationPath('recruiter', { id: 'rec-2' })).toBe('/diagnose/recruiter/rec-2');
    expect(getNavigationPath('recruiter')).toBe('/diagnose/recruiter');
  });

  it('is the path AppLayoutV2 navigates a tab to', () => {
    const layout = fs.readFileSync(path.resolve(__dirname, '../../components/v2/AppLayoutV2.tsx'), 'utf8');
    const body = layout.slice(layout.indexOf('const navigateToTabType'), layout.indexOf('const handleNavigateToTab'));
    // Through the nav helper, which replaces the entry when it is the page on screen.
    expect(body).toContain('navigateFromNav(getNavigationPath(tab, params));');
  });
});
