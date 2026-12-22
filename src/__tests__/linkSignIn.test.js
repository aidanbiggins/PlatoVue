// Links from outside the app (the Monday email, a shared view): a signed-out
// visitor signs in and comes back to the same path and query, sign-in never
// sends anyone off the site, and a link that names its workspace opens there
// for a member of it.
import React from 'react';
import { render, screen } from '@testing-library/react';
import App from '../App';

let mockAuth = { user: null, supabaseUser: null, loading: false, orgLoading: false };

jest.mock('../contexts/AuthContext', () => ({
  AuthProvider: ({ children }) => children,
  useAuth: () => mockAuth,
}));
jest.mock('../components/Login', () => ({
  __esModule: true,
  default: () => require('react').createElement('p', null, 'sign-in page'),
}));
jest.mock('../components/OnboardingPage', () => ({
  __esModule: true,
  default: () => require('react').createElement('p', null, 'onboarding page'),
}));
jest.mock('../productivity-dashboard/components/v2', () => ({
  AppLayoutV2: () => require('react').createElement('p', null, 'app shell'),
}));
jest.mock('../components/landing/LandingPage', () => ({
  LandingPage: () => require('react').createElement('h1', null, 'Landing page'),
}));

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});

describe('links that need sign-in', () => {
  beforeEach(() => { mockAuth = { user: null, supabaseUser: null, loading: false, orgLoading: false }; });
  const returnUrlNow = () => new URLSearchParams(window.location.search).get('returnUrl');

  it('sends a signed-out visitor of a protected page to sign-in with its path and query', async () => {
    window.history.replaceState(null, '', '/onboarding?returnUrl=%2Fsettings&x=1');
    render(<App />);
    await screen.findByText('sign-in page');
    expect(window.location.pathname).toBe('/login');
    expect(returnUrlNow()).toBe('/onboarding?returnUrl=%2Fsettings&x=1');
  });

  it('sends a signed-out visitor of an emailed Command Center link to sign-in, not the landing page', async () => {
    window.history.replaceState(null, '', '/command-center?src=weekly_email&wk=2026-12-14&businessUnits=BETA');
    render(<App />);
    await screen.findByText('sign-in page');
    expect(returnUrlNow()).toBe('/command-center?src=weekly_email&wk=2026-12-14&businessUnits=BETA');
  });

  it('keeps an emailed role link through sign-in', async () => {
    window.history.replaceState(null, '', '/open-req-status/req-1?src=weekly_email&wk=2026-12-14&workspace=org-2');
    render(<App />);
    await screen.findByText('sign-in page');
    expect(returnUrlNow()).toBe('/open-req-status/req-1?src=weekly_email&wk=2026-12-14&workspace=org-2');
  });

  it('still shows the landing page for a plain Command Center visit', () => {
    window.history.replaceState(null, '', '/command-center');
    render(<App />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Landing page');
  });
});

describe('after sign-in', () => {
  const member = (orgIds, extra = {}) => ({
    user: { id: 'u1', email: 'member@example.com', memberships: orgIds.map(id => ({ organization_id: id })), isSuperAdmin: false, ...extra },
    supabaseUser: { id: 'u1' },
    loading: false,
    orgLoading: false,
    currentOrg: { id: orgIds[0] ?? 'org-x' },
    switchOrganization: jest.fn(),
  });

  it('returns to the link it was given', async () => {
    mockAuth = member(['org-1']);
    window.history.replaceState(null, '', `/login?returnUrl=${encodeURIComponent('/open-req-status/req-1?src=weekly_email&wk=2026-12-14')}`);
    render(<App />);
    await screen.findByText('app shell');
    expect(window.location.pathname).toBe('/open-req-status/req-1');
    expect(window.location.search).toBe('?src=weekly_email&wk=2026-12-14');
  });

  // eslint-disable-next-line no-script-url
  it.each(['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', 'evil.com', '/\t/evil.com'])('refuses to leave the site for %j', async bad => {
    mockAuth = member(['org-1']);
    window.history.replaceState(null, '', `/login?returnUrl=${encodeURIComponent(bad)}`);
    render(<App />);
    await screen.findByText('app shell');
    expect(window.location.origin).toBe('http://localhost');
    expect(window.location.pathname).toBe('/');
  });

  it('opens a link in the workspace it names for a member of it, and keeps the parameter', async () => {
    mockAuth = member(['org-1', 'org-2']);
    mockAuth.switchOrganization.mockImplementation(id => { mockAuth = { ...mockAuth, currentOrg: { id } }; });
    const switchOrganization = mockAuth.switchOrganization;
    window.history.replaceState(null, '', '/command-center?workspace=org-2&src=weekly_email&wk=2026-12-14');
    render(<App />);
    await screen.findByText('app shell');
    expect(switchOrganization).toHaveBeenCalledTimes(1);
    expect(switchOrganization).toHaveBeenCalledWith('org-2');
    expect(new URLSearchParams(window.location.search).get('workspace')).toBe('org-2');
  });

  it.each([
    '/command-center?workspace=org-2&src=weekly_email&wk=2026-12-14',
    '/open-req-status?reqView=1&workspace=org-2',
  ])('switches once on arrival and lets the person switch away while %s is on screen', async url => {
    mockAuth = member(['org-1', 'org-2']);
    mockAuth.switchOrganization.mockImplementation(id => { mockAuth = { ...mockAuth, currentOrg: { id } }; });
    const switchOrganization = mockAuth.switchOrganization;
    window.history.replaceState(null, '', url);
    const view = render(<App />);
    await screen.findByText('app shell');
    expect(switchOrganization).toHaveBeenCalledTimes(1);
    // The sidebar's switcher moves them back to org-1 without leaving the page.
    mockAuth = { ...mockAuth, currentOrg: { id: 'org-1' } };
    view.rerender(<App />);
    expect(screen.getByText('app shell')).toBeTruthy();
    expect(screen.queryByText('Loading...')).toBeNull();
    expect(switchOrganization).toHaveBeenCalledTimes(1);
  });

  it('does not switch someone who is not a member of the named workspace', async () => {
    mockAuth = member(['org-1']);
    window.history.replaceState(null, '', '/open-req-status/req-1?workspace=org-9');
    render(<App />);
    await screen.findByText('app shell');
    expect(mockAuth.switchOrganization).not.toHaveBeenCalled();
  });

  it('does not switch a super admin who is not a member', async () => {
    mockAuth = member(['org-1'], { isSuperAdmin: true });
    window.history.replaceState(null, '', '/command-center?workspace=org-9');
    render(<App />);
    await screen.findByText('app shell');
    expect(mockAuth.switchOrganization).not.toHaveBeenCalled();
  });
});
