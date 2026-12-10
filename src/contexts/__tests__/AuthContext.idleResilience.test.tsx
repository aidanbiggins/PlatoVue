// Regression test for the idle-tab "Select Organization" bug.
//
// Scenario: a signed-in user is viewing the dashboard with an org loaded.
// They sit idle for a few minutes. Supabase's auth client fires a routine
// event on tab focus / token refresh (USER_UPDATED, SIGNED_IN,
// INITIAL_SESSION, TOKEN_REFRESHED). Previously the listener would reload
// memberships on every event except TOKEN_REFRESHED; if the reload returned
// an empty array (transient RLS / network hiccup), the in-memory org was
// wiped and the UI dropped to the "Welcome to PlatoVue / Create
// Organization" empty state. A browser refresh would re-bootstrap cleanly.
//
// The fix has two layers:
//   1. AuthContext skips the membership reload on routine auth events once
//      a working org context is already loaded.
//   2. loadMemberships preserves the existing memberships array if a fresh
//      query unexpectedly returns [] after a successful initial load.
//
// These tests drive the Supabase auth event stream directly and assert
// that currentOrg stays populated across the routine events.

import React from 'react';
import { render, act } from '@testing-library/react';
import { Session, User } from '@supabase/supabase-js';
import { OrganizationMembership } from '../../productivity-dashboard/types/auth';

// --- Mocks ---------------------------------------------------------------

type AuthEvent =
  | 'INITIAL_SESSION'
  | 'SIGNED_IN'
  | 'SIGNED_OUT'
  | 'TOKEN_REFRESHED'
  | 'USER_UPDATED';

type AuthCallback = (event: AuthEvent, session: Session | null) => void;

const authCallbacks: AuthCallback[] = [];

const mockSupabase = {
  auth: {
    onAuthStateChange: jest.fn((cb: AuthCallback) => {
      authCallbacks.push(cb);
      return {
        data: {
          subscription: {
            unsubscribe: jest.fn(() => {
              const idx = authCallbacks.indexOf(cb);
              if (idx >= 0) authCallbacks.splice(idx, 1);
            }),
          },
        },
      };
    }),
    getSession: jest.fn(async () => ({ data: { session: null }, error: null })),
    signOut: jest.fn(async () => ({ error: null })),
  },
};

jest.mock('../../lib/supabase', () => ({
  supabase: mockSupabase,
  isLocalhost: false,
  ALLOW_SERVICE_ROLE: false,
  SERVICE_ROLE_KEY_PRESENT_BUT_DISABLED: false,
}));

jest.mock('../../lib/devBypass', () => ({
  isDevBypassAllowed: () => false,
  getDevBypassSession: () => null,
  clearDevBypassSession: jest.fn(),
}));

jest.mock('../../productivity-dashboard/services/organizationService', () => ({
  getUserMemberships: jest.fn(),
  checkIsSuperAdmin: jest.fn(),
  addSuperAdmin: jest.fn(),
}));

jest.mock('../../productivity-dashboard/services/outreachStore', () => ({ resetOutreach: jest.fn() }));

// Import AFTER mocks are wired up.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { AuthProvider, useAuth } = require('../AuthContext');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const organizationService = require('../../productivity-dashboard/services/organizationService');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const outreachStore = require('../../productivity-dashboard/services/outreachStore');

// --- Fixtures ------------------------------------------------------------

const ORG_ID = 'org-1';
const USER_ID = 'user-1';
const USER_EMAIL = 'user@example.com';

function makeSession(): Session {
  return {
    access_token: 'token',
    refresh_token: 'refresh',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: 'bearer',
    user: { id: USER_ID, email: USER_EMAIL } as User,
  } as Session;
}

function makeMembership(orgId = ORG_ID): OrganizationMembership {
  return {
    id: 'mem-1',
    organization_id: orgId,
    user_id: USER_ID,
    role: 'admin',
    created_at: new Date().toISOString(),
    organization: {
      id: orgId,
      name: 'Acme',
      slug: 'acme',
      created_at: new Date().toISOString(),
      created_by: USER_ID,
      deleted_at: null,
    },
  };
}

function fireAuthEvent(event: AuthEvent, session: Session | null) {
  // Snapshot to avoid mutation during iteration.
  const callbacks = [...authCallbacks];
  callbacks.forEach((cb) => cb(event, session));
}

// --- Test harness --------------------------------------------------------

type Captured = ReturnType<typeof useAuth>;

function Probe({ onRender }: { onRender: (ctx: Captured) => void }) {
  const ctx = useAuth();
  onRender(ctx);
  return null;
}

async function setupSignedInWithOrg() {
  organizationService.getUserMemberships.mockResolvedValue([makeMembership()]);
  organizationService.checkIsSuperAdmin.mockResolvedValue(false);

  const renders: Captured[] = [];
  const utils = render(
    <AuthProvider>
      <Probe onRender={(ctx) => renders.push(ctx)} />
    </AuthProvider>,
  );

  // Fire INITIAL_SESSION to populate memberships + currentOrg.
  await act(async () => {
    fireAuthEvent('INITIAL_SESSION', makeSession());
  });
  // Flush the awaited loadMemberships promise.
  await act(async () => { await Promise.resolve(); });

  return { renders, utils };
}

// --- Setup / teardown ----------------------------------------------------

beforeEach(() => {
  // CRA resetMocks: true clears implementations between tests — re-establish.
  mockSupabase.auth.onAuthStateChange.mockImplementation((cb: AuthCallback) => {
    authCallbacks.push(cb);
    return {
      data: {
        subscription: {
          unsubscribe: jest.fn(() => {
            const idx = authCallbacks.indexOf(cb);
            if (idx >= 0) authCallbacks.splice(idx, 1);
          }),
        },
      },
    };
  });
  mockSupabase.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
  mockSupabase.auth.signOut.mockResolvedValue({ error: null });

  localStorage.clear();
  localStorage.setItem('current_org_id', ORG_ID);
  authCallbacks.length = 0;
});

// --- Tests ---------------------------------------------------------------

describe('AuthContext idle-tab resilience', () => {
  it('keeps currentOrg populated when SIGNED_IN fires after initial load and memberships query returns empty', async () => {
    const { renders } = await setupSignedInWithOrg();

    // Initial load should have populated currentOrg.
    const afterInitial = renders[renders.length - 1];
    expect(afterInitial.currentOrg?.id).toBe(ORG_ID);
    expect(afterInitial.user?.id).toBe(USER_ID);

    // Simulate tab focus: Supabase fires SIGNED_IN again. The getUserMemberships
    // mock is now set to return [] (transient empty response). Before the fix,
    // this would wipe memberships and drop currentOrg to null.
    organizationService.getUserMemberships.mockResolvedValue([]);

    await act(async () => {
      fireAuthEvent('SIGNED_IN', makeSession());
    });
    await act(async () => { await Promise.resolve(); });

    const afterReFocus = renders[renders.length - 1];
    expect(afterReFocus.currentOrg?.id).toBe(ORG_ID);
  });

  it('skips the membership reload entirely on USER_UPDATED once an org is loaded', async () => {
    await setupSignedInWithOrg();

    const callsAfterInitial = organizationService.getUserMemberships.mock.calls.length;

    await act(async () => {
      fireAuthEvent('USER_UPDATED', makeSession());
    });
    await act(async () => { await Promise.resolve(); });

    // The listener short-circuit should have prevented a second query.
    expect(organizationService.getUserMemberships.mock.calls.length).toBe(callsAfterInitial);
  });

  it('skips the membership reload on TOKEN_REFRESHED once an org is loaded', async () => {
    await setupSignedInWithOrg();

    const callsAfterInitial = organizationService.getUserMemberships.mock.calls.length;

    await act(async () => {
      fireAuthEvent('TOKEN_REFRESHED', makeSession());
    });
    await act(async () => { await Promise.resolve(); });

    expect(organizationService.getUserMemberships.mock.calls.length).toBe(callsAfterInitial);
  });

  it('clears revoked access when an explicit refresh succeeds with no memberships', async () => {
    const { renders } = await setupSignedInWithOrg();
    expect(renders[renders.length - 1].currentOrg?.id).toBe(ORG_ID);

    organizationService.getUserMemberships.mockResolvedValue([]);

    await act(async () => {
      await renders[renders.length - 1].refreshMemberships();
    });
    await act(async () => { await Promise.resolve(); });

    expect(renders[renders.length - 1].currentOrg).toBeNull();
    expect(renders[renders.length - 1].canManageMembers).toBe(false);
  });

  it('preserves the same user’s view during a real membership query failure', async () => {
    const { renders } = await setupSignedInWithOrg();
    organizationService.getUserMemberships.mockRejectedValue(new Error('temporary network failure'));
    await act(async () => { await renders[renders.length - 1].refreshMemberships(); });
    expect(renders[renders.length - 1].currentOrg?.id).toBe(ORG_ID);
  });

  it('does not carry an old user’s organization or role into a new sign-in', async () => {
    const { renders } = await setupSignedInWithOrg();
    organizationService.getUserMemberships.mockResolvedValue([]);
    const nextSession = { ...makeSession(), user: { id: 'different-user', email: 'different@example.com' } as User };
    await act(async () => { fireAuthEvent('SIGNED_IN', nextSession); });
    const current = renders[renders.length - 1];
    expect(current.user?.id).toBe('different-user');
    expect(current.currentOrg).toBeNull();
    expect(current.canImportData).toBe(false);
    expect(current.canManageMembers).toBe(false);
  });

  it('ignores a membership response that arrives after sign-out', async () => {
    const { renders } = await setupSignedInWithOrg();
    let finish!: (value: OrganizationMembership[]) => void;
    organizationService.getUserMemberships.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    let refresh!: Promise<void>;
    await act(async () => { refresh = renders[renders.length - 1].refreshMemberships(); });
    await act(async () => { fireAuthEvent('SIGNED_OUT', null); });
    await act(async () => { finish([makeMembership()]); await refresh; });
    const current = renders[renders.length - 1];
    expect(current.user).toBeNull();
    expect(current.currentOrg).toBeNull();
    expect(current.canManageMembers).toBe(false);
  });

  it('clears org context on SIGNED_OUT', async () => {
    const { renders } = await setupSignedInWithOrg();
    expect(renders[renders.length - 1].currentOrg?.id).toBe(ORG_ID);

    await act(async () => {
      fireAuthEvent('SIGNED_OUT', null);
    });
    await act(async () => { await Promise.resolve(); });

    const after = renders[renders.length - 1];
    expect(after.currentOrg).toBeNull();
    expect(after.user).toBeNull();
  });
});

describe('AuthContext sign-out', () => {
  it('forgets the Juicebox outreach it held in memory', async () => {
    const { renders } = await setupSignedInWithOrg();
    const realLocation = window.location;
    // signOut leaves the app by setting location.href; hold it here.
    Object.defineProperty(window, 'location', { value: { ...realLocation, href: '' }, writable: true });
    try {
      await act(async () => { await renders[renders.length - 1].signOut(); });
    } finally {
      Object.defineProperty(window, 'location', { value: realLocation, writable: true });
    }
    expect(outreachStore.resetOutreach).toHaveBeenCalledTimes(1);
  });

  it('signs out to /login when a menu hands signOut its click event', async () => {
    const { renders } = await setupSignedInWithOrg();
    const realLocation = window.location;
    const location = { ...realLocation, href: '' };
    Object.defineProperty(window, 'location', { value: location, writable: true });
    try {
      // The sidebar menu passes signOut to onClick, which calls it with the event.
      const click = { type: 'click', target: null } as unknown as string;
      await act(async () => { await renders[renders.length - 1].signOut(click); });
    } finally {
      Object.defineProperty(window, 'location', { value: realLocation, writable: true });
    }
    expect(mockSupabase.auth.signOut).toHaveBeenCalledTimes(1);
    expect(location.href).toBe('/login');
  });
});
