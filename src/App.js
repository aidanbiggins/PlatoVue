import React, { Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useSearchParams, useLocation } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { LandingPage } from './components/landing/LandingPage';
import { NotFoundPage } from './components/NotFoundPage';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { Analytics } from '@vercel/analytics/react';
import { publicPageEvent } from './publicAnalytics';
import { lazyWithRetry } from './productivity-dashboard/utils/lazyWithRetry';
import { safeReturnUrl } from './lib/safeReturnUrl';
import { isEmailLandingSearch } from './lib/emailLink';
import { requestedWorkspace, workspaceToOpen } from './lib/workspaceLink';

// The signed-out front door (/) ships only the landing page. Everything a
// visitor reaches after signing in, and the other public pages, load as their
// own chunks: the app shell no longer rides in the landing's bundle.
const importAppLayout = () => import('./productivity-dashboard/components/v2').then(m => ({ default: m.AppLayoutV2 }));
const AppLayoutV2 = lazyWithRetry(importAppLayout, 'app-layout-v2');
const Login = lazyWithRetry(() => import('./components/Login'), 'login');
const InviteAcceptPage = lazyWithRetry(() => import('./components/InviteAcceptPage').then(m => ({ default: m.InviteAcceptPage })), 'invite-accept');
const SharedReportPage = lazyWithRetry(() => import('./components/share/SharedReportPage').then(m => ({ default: m.SharedReportPage })), 'shared-report');
const OnboardingPage = lazyWithRetry(() => import('./components/OnboardingPage'), 'onboarding');
const AboutPage = lazyWithRetry(() => import('./components/landing/AboutPage').then(m => ({ default: m.AboutPage })), 'about');
const ConnectApprovePage = lazyWithRetry(() => import('./components/connect/ConnectApprovePage').then(m => ({ default: m.ConnectApprovePage })), 'connect-approve');
const PrivacyPage = lazyWithRetry(() => import('./components/landing/PrivacyPage').then(m => ({ default: m.PrivacyPage })), 'privacy');

const LOADING = <div className="flex justify-center items-center min-h-screen">Loading...</div>;

/** A lazily loaded route, behind the same "Loading..." the auth wait shows. */
function RouteSuspense({ children }) {
  return <Suspense fallback={LOADING}>{children}</Suspense>;
}

/**
 * Whether a session may be on its way: one stored by Supabase (lib/supabase.ts
 * storageKey), a dev bypass session, or a sign-in arriving in the URL. Without
 * one, a signed-out visitor sees the landing page at once instead of waiting
 * on the auth check.
 */
export function sessionMayExist() {
  try {
    if (window.localStorage.getItem('plato-vue-auth')) return true;
    if (window.localStorage.getItem('dev-auth-bypass')) return true;
  } catch {
    /* storage blocked: Supabase cannot have persisted a session either */
  }
  const { hash, search } = window.location;
  return /access_token=|refresh_token=|error_description=/.test(hash) || /[?&]code=/.test(search);
}

// Login route that redirects logged-in users to returnUrl or home
function LoginRoute() {
  const { user, loading } = useAuth();
  const [searchParams] = useSearchParams();
  // Only a path on this site (lib/safeReturnUrl): never another host.
  const returnUrl = safeReturnUrl(searchParams.get('returnUrl'));

  // Wait for auth to finish loading before deciding
  if (loading) {
    return LOADING;
  }

  // A password reset link signs the person in on /login?mode=reset, where
  // they choose the new password; every other signed-in visit moves on.
  if (user && searchParams.get('mode') !== 'reset') {
    return <Navigate to={returnUrl} replace />;
  }
  return <RouteSuspense><Login /></RouteSuspense>;
}

/** Sign-in, then back to this exact path and query. */
function signInFirst(location) {
  return `/login?returnUrl=${encodeURIComponent(location.pathname + location.search)}`;
}

// Protected route wrapper: a signed-out visitor signs in and comes back here.
function ProtectedRoute({ children }) {
  const { user, loading, orgLoading } = useAuth();
  const location = useLocation();

  if (loading || orgLoading) {
    return LOADING;
  }

  if (!user) {
    return <Navigate to={signInFirst(location)} replace />;
  }

  return <RouteSuspense>{children}</RouteSuspense>;
}

// Consent page for connecting an AI assistant. Signed-out visitors go to sign-in
// and come back to this exact path and query (authorization_id) through the
// login page's returnUrl, which password, Google and emailed-link sign-in all honour.
function ConnectApproveRoute() {
  const { user, supabaseUser, loading, orgLoading } = useAuth();
  const location = useLocation();
  if (loading || orgLoading) return LOADING;
  if (!user && !supabaseUser) {
    return <Navigate to={signInFirst(location)} replace />;
  }
  return <RouteSuspense><ConnectApprovePage /></RouteSuspense>;
}

// Home route - shows landing page for unauthenticated users, dashboard for authenticated
function HomeRoute({ requireSignIn: routeRequiresSignIn = false }) {
  const { user, loading, orgLoading, supabaseUser, currentOrg, switchOrganization } = useAuth();
  const location = useLocation();
  // A link from the Monday email always goes through sign-in, never to the landing page.
  const requireSignIn = routeRequiresSignIn || isEmailLandingSearch(location.search);
  // Read once per mount: whether to show the landing page before auth settles.
  const [mayHaveSession] = React.useState(sessionMayExist);
  // A link that names its workspace opens there for a member (lib/workspaceLink),
  // before the app shell mounts and loads the other workspace's data. Read
  // once, from the address this route arrived on, and acted on once: a later
  // switch in the sidebar must not be undone while ?workspace= is still there.
  const [requested] = React.useState(() => requestedWorkspace(location.search));
  const [workspaceSettled, setWorkspaceSettled] = React.useState(false);
  const membershipsKnown = !loading && !orgLoading && !!user;
  const switchTo = !workspaceSettled && membershipsKnown
    ? workspaceToOpen(requested, (user.memberships ?? []).map(m => m.organization_id), currentOrg?.id)
    : null;
  React.useEffect(() => {
    if (workspaceSettled || !membershipsKnown) return;
    setWorkspaceSettled(true);
    if (switchTo) switchOrganization(switchTo);
  }, [workspaceSettled, membershipsKnown, switchTo, switchOrganization]);

  // With a session on its way, fetch the app shell while auth checks it.
  React.useEffect(() => {
    if (!mayHaveSession) return undefined;
    const run = () => { importAppLayout().catch(() => {}); };
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(run, { timeout: 2000 });
      return () => { if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(handle); };
    }
    const timer = window.setTimeout(run, 1);
    return () => window.clearTimeout(timer);
  }, [mayHaveSession]);

  // No session anywhere: the landing page paints at once, before auth settles.
  if ((loading || orgLoading) && !user && !supabaseUser && !mayHaveSession && !requireSignIn) {
    return <LandingPage />;
  }

  if (loading || orgLoading) {
    return LOADING;
  }

  // Unauthenticated users see the landing page
  // Check both user (AuthUser) and supabaseUser to be safe
  if (!user && !supabaseUser) {
    if (requireSignIn) return <Navigate to={signInFirst(location)} replace />;
    return <LandingPage />;
  }

  // Switching to the workspace the link names: the shell waits for it.
  if (switchTo) {
    return LOADING;
  }

  // Authenticated users see the V2 dashboard
  return <RouteSuspense><AppLayoutV2 /></RouteSuspense>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginRoute />} />
      <Route path="/about" element={<RouteSuspense><AboutPage /></RouteSuspense>} />
      <Route path="/privacy" element={<RouteSuspense><PrivacyPage /></RouteSuspense>} />

      <Route path="/connect/approve" element={<ConnectApproveRoute />} />

      {/* Invite Accept Page - accessible without login but requires login to accept */}
      <Route path="/invite/:token" element={<RouteSuspense><InviteAcceptPage /></RouteSuspense>} />

      {/* Shared report snapshot - public by design. The recipient has no
          PlatoVue login, so this route sits outside ProtectedRoute and outside
          AppLayoutV2: no nav, no data store, no session. */}
      <Route path="/share/:token" element={<RouteSuspense><SharedReportPage /></RouteSuspense>} />

      {/* Onboarding - Post sign-in org selection/creation */}
      <Route path="/onboarding" element={
        <ProtectedRoute>
          <OnboardingPage />
        </ProtectedRoute>
      } />

      {/* Main Route - Landing page for unauthenticated, Dashboard for authenticated */}
      <Route path="/" element={<HomeRoute />} />

      {/* IA Routes - all handled by the V2 dashboard */}
      <Route path="/command-center" element={<HomeRoute />} />
      <Route path="/open-req-status" element={<HomeRoute requireSignIn />} />
      {/* One role's page; the shell renders it under Open Req Status. */}
      <Route path="/open-req-status/:reqId" element={<HomeRoute requireSignIn />} />
      {/* One application's page; only the id travels. The shell renders it. */}
      <Route path="/candidates/:candidateId" element={<HomeRoute requireSignIn />} />
      <Route path="/leader" element={<HomeRoute requireSignIn />} />
      <Route path="/pipeline-review" element={<HomeRoute requireSignIn />} />
      {/* PlatoVue staff pages; the sidebar entry and the page both check the role. */}
      <Route path="/benchmarks" element={<HomeRoute requireSignIn />} />
      <Route path="/organizations" element={<HomeRoute requireSignIn />} />
      {/* Help: how to use PlatoVue, and one article per address. */}
      <Route path="/help" element={<HomeRoute requireSignIn />} />
      <Route path="/help/:articleId" element={<HomeRoute requireSignIn />} />
      <Route path="/ops" element={<HomeRoute />} />
      <Route path="/control-tower" element={<Navigate to="/ops" replace />} />
      <Route path="/ask" element={<HomeRoute />} />
      <Route path="/diagnose/*" element={<HomeRoute />} />
      <Route path="/plan/*" element={<HomeRoute />} />
      <Route path="/settings/*" element={<HomeRoute />} />

      {/* Legacy deep links - resolved by V2 routing helpers */}
      <Route path="/overview" element={<HomeRoute />} />
      <Route path="/recruiter" element={<HomeRoute />} />
      <Route path="/hm-friction" element={<HomeRoute />} />
      <Route path="/hiring-managers" element={<HomeRoute />} />
      <Route path="/quality" element={<HomeRoute />} />
      <Route path="/activity" element={<HomeRoute />} />
      <Route path="/source-mix" element={<HomeRoute />} />
      <Route path="/velocity" element={<HomeRoute />} />
      <Route path="/capacity" element={<HomeRoute />} />
      <Route path="/forecasting" element={<HomeRoute />} />
      <Route path="/data-health" element={<HomeRoute />} />

      {/* The old V1 dashboard and its scenario planner are gone; old bookmarks land on the home page. */}
      <Route path="/v1" element={<Navigate to="/" replace />} />
      <Route path="/v1/*" element={<Navigate to="/" replace />} />
      <Route path="/legacy-dashboard" element={<Navigate to="/" replace />} />
      <Route path="/compare" element={<Navigate to="/" replace />} />

      {/* Legacy Routes */}
      {/* The sidebar calls the page Productivity (OD-53). */}
      <Route path="/productivity" element={<Navigate to="/diagnose/activity" replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

function App() {
  return (
    <HelmetProvider>
      <ThemeProvider>
        <AuthProvider>
          <Router>
            <AppRoutes />
          </Router>
          {/* Page views of the public pages only (publicAnalytics.ts). */}
          <Analytics beforeSend={publicPageEvent} />
        </AuthProvider>
      </ThemeProvider>
    </HelmetProvider>
  );
}

export default App;
