// Route Smoke Tests - Verifies all routes are properly configured and map to valid tabs
// This test suite ensures every route in ROUTE_CONFIG has a corresponding tab implementation

import fs from 'fs';
import path from 'path';
import {
  ROUTE_CONFIG,
  LEGACY_REDIRECTS,
  FOLDED_ROUTES,
  BUCKET_DEFAULTS,
  getTabFromPath,
  getPathFromTab,
  getRedirectPath,
  TabType
} from '../routes';
import { candidateIdFromPath, candidatePath, hiringManagerIdFromPath, hiringManagerPath, roleIdFromPath, rolePath } from '../entityPaths';

// All tabs that should be renderable
const ALL_TABS: TabType[] = [
  'candidate',
  'open-req-status',
  'leader-view',
  'benchmarks',
  'organizations',
  'help',
  'org-structure',
  'command-center',
  'control-tower',
  'ask',
  'overview',
  'recruiter',
  'activity',
  'hiring-managers',
  'bottlenecks',
  'capacity',
  'quality',
  'source-mix',
  'velocity',
  'interviewers',
  'interview-calendar',
  'sourcers',
  'character-sheets',
  'forecasting',
  'hiring-blueprint',
  'scenarios',
  'data-health',
  'sla-settings',
  'pipeline-benchmarks',
  'ai-settings',
  'org-settings',
  'stage-mapping',
  'counting-rules'
];

// All routes that should be accessible
const ALL_ROUTES = [
  '/candidates',
  '/open-req-status',
  '/leader',
  '/benchmarks',
  '/organizations',
  '/help',
  '/settings/org-structure',
  '/',
  '/command-center',
  '/ops',
  '/ask',
  '/diagnose/overview',
  '/diagnose/recruiter',
  '/diagnose/activity',
  '/diagnose/hiring-managers',
  '/diagnose/bottlenecks',
  '/diagnose/quality',
  '/diagnose/sources',
  '/diagnose/velocity',
  '/diagnose/interviewers',
  '/diagnose/interview-calendar',
  '/diagnose/sourcers',
  '/diagnose/character-sheets',
  '/plan/capacity',
  '/plan/forecast',
  '/plan/hiring-blueprint',
  '/plan/scenarios',
  '/diagnose/data-health',
  '/settings/sla',
  '/settings/pipeline-targets',
  '/settings/ai',
  '/settings/org',
  '/settings/stage-mapping',
  '/settings/counting-rules'
];

describe('Route Smoke Tests', () => {
  describe('Route Configuration Completeness', () => {
    it('should have a route for every expected path', () => {
      ALL_ROUTES.forEach(path => {
        const route = ROUTE_CONFIG.find(r => r.path === path);
        expect(route).toBeDefined();
        expect(route?.tab).toBeDefined();
        expect(route?.bucket).toBeDefined();
      });
    });

    it('should have every tab mapped to at least one route', () => {
      ALL_TABS.forEach(tab => {
        const route = ROUTE_CONFIG.find(r => r.tab === tab);
        expect(route).toBeDefined();
      });
    });

    it('keeps the folded pages\' old addresses, each leading to the page that holds the view', () => {
      // HM friction is a view now (?view=friction); the Rebalancer is retired into Capacity.
      expect(Object.keys(FOLDED_ROUTES).sort()).toEqual(['/diagnose/hm-friction', '/hm-friction', '/plan/rebalancer']);
      expect(getRedirectPath('/diagnose/hm-friction')).toBe('/diagnose/hiring-managers?view=friction');
      expect(getRedirectPath('/plan/rebalancer')).toBe('/plan/capacity');
      expect(getRedirectPath('/plan/capacity', '?view=rebalancer')).toBe('/plan/capacity');
      expect(getTabFromPath('/diagnose/hm-friction')).toBe('hiring-managers');
      expect(getTabFromPath('/plan/rebalancer')).toBe('capacity');
      // The tab ids stay for links the app builds: they lead straight to the view.
      expect(getPathFromTab('hm-friction')).toBe('/diagnose/hiring-managers?view=friction');
      expect(getPathFromTab('capacity-rebalancer')).toBe('/plan/capacity');
    });

    it('should have unique paths (no duplicates)', () => {
      const paths = ROUTE_CONFIG.map(r => r.path);
      const uniquePaths = new Set(paths);
      expect(paths.length).toBe(uniquePaths.size);
    });
  });

  describe('Route Resolution', () => {
    it('should resolve all routes to valid tabs', () => {
      ALL_ROUTES.forEach(path => {
        const tab = getTabFromPath(path);
        expect(ALL_TABS).toContain(tab);
      });
    });

    it('should resolve legacy routes to new paths', () => {
      Object.entries(LEGACY_REDIRECTS).forEach(([legacy, newPath]) => {
        const tab = getTabFromPath(legacy);
        const newTab = getTabFromPath(newPath);
        expect(tab).toBe(newTab);
      });
    });

    it('should have redirects for bucket roots', () => {
      Object.entries(BUCKET_DEFAULTS).forEach(([bucket, defaultPath]) => {
        const redirect = getRedirectPath(bucket);
        expect(redirect).toBe(defaultPath);
      });
    });
  });

  describe('Route Bidirectionality', () => {
    it('should have consistent tab-to-path and path-to-tab mapping', () => {
      ALL_TABS.forEach(tab => {
        const path = getPathFromTab(tab);
        const resolvedTab = getTabFromPath(path);
        expect(resolvedTab).toBe(tab);
      });
    });
  });

  describe('Bucket Coverage', () => {
    it('should have at least one route per bucket', () => {
      const buckets = ['control-tower', 'diagnose', 'plan', 'settings'];
      buckets.forEach(bucket => {
        const routes = ROUTE_CONFIG.filter(r => r.bucket === bucket);
        expect(routes.length).toBeGreaterThan(0);
      });
    });

    it('should have Command Center at root and /command-center', () => {
      expect(getTabFromPath('/')).toBe('command-center');
      expect(getTabFromPath('/command-center')).toBe('command-center');
    });

    it('should have Control Tower at /ops', () => {
      expect(getTabFromPath('/ops')).toBe('control-tower');
    });

    it('should have all Diagnose routes in diagnose bucket', () => {
      const diagnoseRoutes = ROUTE_CONFIG.filter(r => r.bucket === 'diagnose');
      expect(diagnoseRoutes.length).toBe(14);
      diagnoseRoutes.forEach(r => {
        expect(r.path).toMatch(/^\/diagnose\//);
      });
    });

    it('should have all Plan routes in plan bucket', () => {
      const planRoutes = ROUTE_CONFIG.filter(r => r.bucket === 'plan');
      expect(planRoutes.length).toBe(5);
      planRoutes.forEach(r => {
        expect(r.path).toMatch(/^\/plan\//);
      });
    });

    it('should have all Settings routes in settings bucket', () => {
      const settingsRoutes = ROUTE_CONFIG.filter(r => r.bucket === 'settings');
      expect(settingsRoutes.length).toBe(17);
      settingsRoutes.forEach(r => {
        expect(r.path).toMatch(/^\/settings\//);
      });
    });
  });

  describe('Unknown Path Handling', () => {
    it('should default to command-center for unknown paths', () => {
      const unknownPaths = [
        '/unknown',
        '/foo/bar',
        '/diagnose/unknown',
        '/plan/unknown',
        '/settings/unknown'
      ];

      unknownPaths.forEach(path => {
        const tab = getTabFromPath(path);
        expect(tab).toBe('command-center');
      });
    });
  });

  describe('Public Share Route', () => {
    // /share/:token is opened by someone with no PlatoVue login. It must sit
    // in the App-level router, outside ProtectedRoute and outside
    // AppLayoutV2 - a redirect to /login there would strand the recipient.
    // What the page itself renders is covered by
    // src/components/share/__tests__/SharedReportPage.test.tsx.
    const appSource = fs.readFileSync(
      path.join(__dirname, '..', '..', '..', 'App.js'),
      'utf8'
    );

    it('should declare /share/:token in the App router', () => {
      expect(appSource).toContain('path="/share/:token"');
      expect(appSource).toContain('<SharedReportPage />');
    });

    it('should not gate the share route behind auth', () => {
      const route = appSource
        .split('path="/share/:token"')[1]
        .split('/>')[0];
      expect(route).not.toContain('ProtectedRoute');
      expect(route).toContain('SharedReportPage');
    });

    it('should keep the share route out of the authenticated shell', () => {
      expect(ROUTE_CONFIG.find(r => r.path.startsWith('/share'))).toBeUndefined();
    });
  });

  describe('Nested Path Handling', () => {
    it('should handle nested recruiter paths', () => {
      expect(getTabFromPath('/diagnose/recruiter/user123')).toBe('recruiter');
      expect(getTabFromPath('/diagnose/recruiter/abc-def')).toBe('recruiter');
    });

    it('should keep a role page under Open Req Status', () => {
      expect(getTabFromPath('/open-req-status/gh-job-4021')).toBe('open-req-status');
      expect(getTabFromPath(rolePath('gh-job-4021'))).toBe('open-req-status');
      expect(roleIdFromPath(rolePath('gh-job-4021'))).toBe('gh-job-4021');
      expect(roleIdFromPath('/open-req-status')).toBeNull();
    });

    it('should register the staff pages in the App router, not only in the shell', () => {
      // The sidebar links to /benchmarks and /organizations; without a
      // top-level Route, React Router's '*' renders the app-level 404 and the
      // shell (and the sidebar) never mounts.
      const app = fs.readFileSync(path.join(__dirname, '../../../App.js'), 'utf8');
      expect(app).toContain('<Route path="/benchmarks" element={<HomeRoute requireSignIn />} />');
      expect(app).toContain('<Route path="/organizations" element={<HomeRoute requireSignIn />} />');
    });

    it('should register every top-level shell address in the App router', () => {
      // A page added to ROUTE_CONFIG but not to App.js opens the app-level
      // 404 (Benchmarks and Organizations did; Help nearly did).
      const app = fs.readFileSync(path.join(__dirname, '../../../App.js'), 'utf8');
      // A page reached only with an id (/candidates/<id>) is routed with its id and nothing else.
      const covered = (p: string) => app.includes(`path="${p}"`) || app.includes(`path="${p}/:`)
        || ['/diagnose', '/plan', '/settings'].some(prefix => p.startsWith(`${prefix}/`) && app.includes(`path="${prefix}/*"`));
      expect(ROUTE_CONFIG.map(r => r.path).filter(p => !covered(p))).toEqual([]);
      expect(app).toContain('<Route path="/help/:articleId" element={<HomeRoute requireSignIn />} />');
    });

    it('should keep a hiring manager page under Hiring managers, read from its address', () => {
      expect(getTabFromPath(hiringManagerPath('gh-hm-8'))).toBe('hiring-managers');
      expect(hiringManagerIdFromPath(hiringManagerPath('gh-hm-8'))).toBe('gh-hm-8');
      expect(hiringManagerIdFromPath('/diagnose/hiring-managers')).toBeNull();
    });

    it('should give a candidate page its own tab, read from its address', () => {
      expect(getTabFromPath(candidatePath('gh-app-77')!)).toBe('candidate');
      expect(candidateIdFromPath(candidatePath('gh-app-77')!)).toBe('gh-app-77');
      expect(candidateIdFromPath('/candidates')).toBeNull();
    });

    it('should render the hiring manager and candidate pages from the shell, lazily, keyed by workspace and id', () => {
      const layout = fs.readFileSync(path.join(__dirname, '../../components/v2/AppLayoutV2.tsx'), 'utf8');
      expect(layout).toContain("lazyWithRetry(() => import('./hiring-manager/HiringManagerPage')");
      expect(layout).toContain("lazyWithRetry(() => import('./candidate/CandidatePage')");
      expect(layout).toContain('hiringManagerIdFromPath(location.pathname)');
      expect(layout).toContain('candidateIdFromPath(location.pathname)');
      const app = fs.readFileSync(path.join(__dirname, '../../../App.js'), 'utf8');
      expect(app).toContain('<Route path="/candidates/:candidateId" element={<HomeRoute requireSignIn />} />');
      // The bare /candidates is no page: the App router's 404 answers it.
      expect(app).not.toContain('path="/candidates"');
    });

    it('should render the role page from the shell', () => {
      const layout = fs.readFileSync(path.join(__dirname, '../../components/v2/AppLayoutV2.tsx'), 'utf8');
      expect(layout).toContain("import('./OpenReqRolePage')");
      expect(layout).toContain('roleIdFromPath(location.pathname)');
      const app = fs.readFileSync(path.join(__dirname, '../../../App.js'), 'utf8');
      expect(app).toContain('<Route path="/open-req-status/:reqId" element={<HomeRoute requireSignIn />} />');
    });
  });

  describe('No Console Errors Simulation', () => {
    // This test simulates what a browser would do when loading routes
    // In a full E2E setup, this would use puppeteer/playwright
    it('should not have any route config that would cause errors', () => {
      // Verify no undefined values
      ROUTE_CONFIG.forEach(route => {
        expect(route.path).toBeTruthy();
        expect(route.tab).toBeTruthy();
        expect(route.bucket).toBeTruthy();
        expect(typeof route.path).toBe('string');
        expect(typeof route.tab).toBe('string');
        expect(typeof route.bucket).toBe('string');
      });

      // Verify no empty strings
      ROUTE_CONFIG.forEach(route => {
        expect(route.path.length).toBeGreaterThan(0);
        expect(route.tab.length).toBeGreaterThan(0);
        expect(route.bucket.length).toBeGreaterThan(0);
      });
    });
  });
});
