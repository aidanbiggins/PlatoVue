// Navigation Regression Tests
// Verifies: Command Center loads by default, bucket switching works

import {
  ROUTE_CONFIG,
  getTabFromPath,
  getPathFromTab,
  getRedirectPath,
  parseUrl
} from '../routes';

describe('Navigation Regression Tests', () => {
  describe('Command Center loads by default', () => {
    it('should map root path to command-center tab', () => {
      expect(getTabFromPath('/')).toBe('command-center');
    });

    it('should have command-center as root route in config', () => {
      const rootRoute = ROUTE_CONFIG.find(r => r.path === '/');
      expect(rootRoute).toBeDefined();
      expect(rootRoute?.tab).toBe('command-center');
      expect(rootRoute?.bucket).toBe('control-tower');
    });

    it('should map /command-center path to command-center tab', () => {
      expect(getTabFromPath('/command-center')).toBe('command-center');
    });

    it('should map /ops path to control-tower tab', () => {
      expect(getTabFromPath('/ops')).toBe('control-tower');
    });
  });

  describe('Switching buckets works', () => {
    it('should navigate from Command Center to Diagnose bucket', () => {
      const diagnosePath = '/diagnose/overview';
      const tab = getTabFromPath(diagnosePath);
      expect(tab).toBe('overview');

      // Verify we can get back to command center
      const ccPath = getPathFromTab('command-center');
      expect(ccPath).toBe('/');
      expect(getTabFromPath(ccPath)).toBe('command-center');
    });

    it('should navigate to control-tower via /ops', () => {
      const ctPath = getPathFromTab('control-tower');
      expect(ctPath).toBe('/ops');
      expect(getTabFromPath(ctPath)).toBe('control-tower');
    });

    it('should navigate from Diagnose to Plan bucket', () => {
      const planPath = '/plan/capacity';
      const tab = getTabFromPath(planPath);
      expect(tab).toBe('capacity');

      // Navigate to forecast
      const forecastPath = getPathFromTab('forecasting');
      expect(forecastPath).toBe('/plan/forecast');
      expect(getTabFromPath(forecastPath)).toBe('forecasting');
    });

    it('should navigate from Plan to Diagnose data-health', () => {
      const dataHealthPath = '/diagnose/data-health';
      const tab = getTabFromPath(dataHealthPath);
      expect(tab).toBe('data-health');
    });

    it('should correctly route all diagnose sub-routes', () => {
      const diagnoseRoutes = [
        { path: '/diagnose/overview', tab: 'overview' },
        { path: '/diagnose/recruiter', tab: 'recruiter' },
        { path: '/diagnose/hm-friction', tab: 'hiring-managers' },
        { path: '/diagnose/hiring-managers', tab: 'hiring-managers' },
        { path: '/diagnose/quality', tab: 'quality' },
        { path: '/diagnose/sources', tab: 'source-mix' },
        { path: '/diagnose/velocity', tab: 'velocity' }
      ];

      diagnoseRoutes.forEach(({ path, tab }) => {
        expect(getTabFromPath(path)).toBe(tab);
      });
    });

    it('should correctly route all plan sub-routes', () => {
      const planRoutes = [
        { path: '/plan/capacity', tab: 'capacity' },
        { path: '/plan/forecast', tab: 'forecasting' }
      ];

      planRoutes.forEach(({ path, tab }) => {
        expect(getTabFromPath(path)).toBe(tab);
      });
    });

    it('should correctly route data-health under diagnose', () => {
      expect(getTabFromPath('/diagnose/data-health')).toBe('data-health');
    });
  });

  describe('Legacy routes still work', () => {
    it('should redirect legacy top-level routes', () => {
      // These legacy routes should redirect to new bucket paths
      const legacyMappings = [
        { legacy: '/overview', redirectTo: '/diagnose/overview', tab: 'overview' },
        { legacy: '/recruiter', redirectTo: '/diagnose/recruiter', tab: 'recruiter' },
        { legacy: '/hm-friction', redirectTo: '/diagnose/hiring-managers?view=friction', tab: 'hiring-managers' },
        { legacy: '/hiring-managers', redirectTo: '/diagnose/hiring-managers', tab: 'hiring-managers' },
        { legacy: '/quality', redirectTo: '/diagnose/quality', tab: 'quality' },
        { legacy: '/source-mix', redirectTo: '/diagnose/sources', tab: 'source-mix' },
        { legacy: '/velocity', redirectTo: '/diagnose/velocity', tab: 'velocity' },
        { legacy: '/capacity', redirectTo: '/plan/capacity', tab: 'capacity' },
        { legacy: '/forecasting', redirectTo: '/plan/forecast', tab: 'forecasting' },
        { legacy: '/data-health', redirectTo: '/diagnose/data-health', tab: 'data-health' }
      ];

      legacyMappings.forEach(({ legacy, redirectTo, tab }) => {
        // Check redirect path is correct
        expect(getRedirectPath(legacy)).toBe(redirectTo);
        // Check tab can still be resolved from legacy path
        expect(getTabFromPath(legacy)).toBe(tab);
      });
    });

    it('should provide bucket default redirects', () => {
      expect(getRedirectPath('/diagnose')).toBe('/diagnose/overview');
      expect(getRedirectPath('/plan')).toBe('/plan/capacity');
      expect(getRedirectPath('/settings')).toBe('/settings/sla');
    });
  });

  describe('Deep links preserve navigation', () => {
    it('should handle recruiter deep links', () => {
      // Path with recruiter ID
      expect(getTabFromPath('/diagnose/recruiter/user123')).toBe('recruiter');
      expect(getTabFromPath('/diagnose/recruiter/abc-def-ghi')).toBe('recruiter');
    });

    it('should handle hiring manager pages: the sidebar keeps Hiring managers, the id comes from the path', () => {
      expect(getTabFromPath('/diagnose/hiring-managers/gh-hm-8')).toBe('hiring-managers');
      expect(parseUrl('/diagnose/hiring-managers/gh-hm-8', '')).toEqual({ tab: 'hiring-managers', hiringManagerId: 'gh-hm-8' });
      expect(parseUrl('/diagnose/hiring-managers', '?hm=gh-hm-8')).toEqual({ tab: 'hiring-managers' });
    });

    it('should handle candidate pages on their own tab, never with an id that holds a person', () => {
      expect(getTabFromPath('/candidates/gh-app-12')).toBe('candidate');
      expect(parseUrl('/candidates/gh-app-12', '')).toEqual({ tab: 'candidate', candidateId: 'gh-app-12' });
      expect(parseUrl(`/candidates/${encodeURIComponent('ada@example.com')}`, '')).toEqual({ tab: 'candidate' });
      expect(parseUrl(`/candidates/${encodeURIComponent('Ada Lovelace')}`, '')).toEqual({ tab: 'candidate' });
    });

    it('should handle unknown paths gracefully', () => {
      // Unknown paths should fall back to command-center
      expect(getTabFromPath('/unknown/path')).toBe('command-center');
      expect(getTabFromPath('/diagnose/unknown')).toBe('command-center');
    });
  });

  describe('Round-trip navigation consistency', () => {
    it('should maintain consistency when navigating through all tabs', () => {
      const allTabs = [
        'command-center', 'control-tower', 'overview', 'recruiter',
        'hiring-managers', 'quality', 'source-mix', 'velocity',
        'capacity', 'forecasting', 'data-health', 'stage-mapping'
      ] as const;

      // Verify every tab can be reached via its path and returns to the same tab
      allTabs.forEach(tab => {
        const path = getPathFromTab(tab);
        const resolvedTab = getTabFromPath(path);
        expect(resolvedTab).toBe(tab);
      });
    });
  });
});
