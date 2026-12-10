import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { NAME_TTL_MS, clearCandidateNames, onCandidateNamesDenied } from '../productivity-dashboard/services/candidateNamesService';
import { resetOutreach } from '../productivity-dashboard/services/outreachStore';
import { resetInterviewRecordings } from '../productivity-dashboard/services/interviewRecordingsStore';
import { resetCompanyOutreach } from '../productivity-dashboard/services/outreachCompanyStore';
import { purgeLegacyLocalStorage } from '../productivity-dashboard/services/legacyStoragePurge';
import { clearAllCaches } from '../productivity-dashboard/services/dataCache';
import {
    Organization,
    OrganizationMembership,
    AuthUser,
    UserRole,
} from '../productivity-dashboard/types/auth';
import {
    getUserMemberships,
    checkIsSuperAdmin,
    addSuperAdmin
} from '../productivity-dashboard/services/organizationService';
import {
    isDevBypassAllowed,
    getDevBypassSession,
    clearDevBypassSession
} from '../lib/devBypass';

// Super admin email - configurable via environment variable
// Set REACT_APP_SUPER_ADMIN_EMAIL in .env for production deployments
// Falls back to empty string (no auto-seeding) if not configured
const SUPER_ADMIN_EMAIL = process.env.REACT_APP_SUPER_ADMIN_EMAIL || '';

const CURRENT_ORG_KEY = 'current_org_id';

// Combined context type
interface AuthContextType {
    // Legacy - raw Supabase user
    supabaseUser: User | null;
    session: Session | null;
    loading: boolean;
    orgLoading: boolean;
    /** Signs out, then goes to `returnPath` (a path on this site) or the login page. */
    signOut: (returnPath?: string) => Promise<void>;
    // Org-aware - enriched user with memberships
    user: AuthUser | null;
    currentOrg: Organization | null;
    userRole: UserRole | null;
    switchOrganization: (orgId: string) => void;
    refreshMemberships: () => Promise<void>;
    canImportData: boolean;
    canManageMembers: boolean;
    canDeleteOrg: boolean;
    /** Per-user grants for the current organization (organization_member_permissions). */
    permissions: ReadonlySet<string>;
    /** Whether this account holds candidate_names.view for the current organization. */
    canViewCandidateNames: boolean;
    /** How much of a candidate's name this account may see: nothing, initials ("J…S"), or the full name. */
    candidateNameLevel: 'none' | 'initials' | 'full';
    refreshPermissions: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
    supabaseUser: null,
    session: null,
    loading: true,
    orgLoading: true,
    signOut: async () => { },
    user: null,
    currentOrg: null,
    userRole: null,
    switchOrganization: () => { },
    refreshMemberships: async () => { },
    canImportData: false,
    canManageMembers: false,
    canDeleteOrg: false,
    permissions: new Set(),
    canViewCandidateNames: false,
    candidateNameLevel: 'none',
    refreshPermissions: async () => { },
});

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
    // Legacy state
    const [user, setUser] = useState<User | null>(null);
    const [session, setSession] = useState<Session | null>(null);
    const [loading, setLoading] = useState(true);
    const loadingRef = useRef(loading);
    loadingRef.current = loading;

    // Org-aware state
    const [memberships, setMemberships] = useState<OrganizationMembership[]>([]);
    const [currentOrgId, setCurrentOrgId] = useState<string | null>(null);
    const [isSuperAdmin, setIsSuperAdmin] = useState(false);
    const [orgLoading, setOrgLoading] = useState(true);

    // Tracks whether memberships have been successfully loaded at least once.
    // Used by the auth listener to skip redundant reloads on routine events
    // (USER_UPDATED, SIGNED_IN on tab focus, etc.) that would otherwise risk
    // clobbering a working org context with an empty/failed query response.
    const membershipsLoadedRef = useRef(false);
    // Latest memberships for callbacks that must not wait for a re-render.
    const membershipsRef = useRef<OrganizationMembership[]>([]);
    const activeUserIdRef = useRef<string | null>(null);
    const membershipsUserIdRef = useRef<string | null>(null);
    const membershipRequestVersion = useRef(0);

    // Once per browser: storage written before the names release may hold names.
    useEffect(() => { purgeLegacyLocalStorage(); }, []);

    // Derived state
    const currentOrg: Organization | null = currentOrgId
        ? memberships.find(m => m.organization_id === currentOrgId)?.organization ?? null
        : null;

    const userRole: UserRole | null = isSuperAdmin
        ? 'super_admin'
        : currentOrgId
            ? memberships.find(m => m.organization_id === currentOrgId)?.role ?? null
            : null;

    const canImportData = userRole === 'super_admin' || userRole === 'admin';
    const canManageMembers = userRole === 'super_admin' || userRole === 'admin';
    const canDeleteOrg = userRole === 'super_admin' || userRole === 'admin';

    // Explicit per-user grants (candidate names). Read through RLS for this
    // account only: an admin's select would otherwise return every member's
    // rows. Re-read on org switch, token refresh, tab refocus, and whenever
    // the names function answers 403, so a revoke reaches a live session.
    const [permissions, setPermissions] = useState<ReadonlySet<string>>(() => new Set());
    const permissionsVersion = useRef(0);
    const refreshPermissions = useCallback(async () => {
        const version = ++permissionsVersion.current;
        const userId = user?.id;
        if (!supabase || !userId || !currentOrgId) {
            setPermissions(new Set());
            return;
        }
        try {
            const { data, error } = await supabase
                .from('organization_member_permissions')
                .select('permission')
                .eq('organization_id', currentOrgId)
                .eq('user_id', userId);
            if (version !== permissionsVersion.current) return;
            setPermissions(new Set(error ? [] : (data ?? []).map((row: { permission: string }) => row.permission)));
        } catch {
            if (version === permissionsVersion.current) setPermissions(new Set());
        }
    }, [user?.id, currentOrgId]);
    useEffect(() => {
        clearCandidateNames();
        void refreshPermissions();
        onCandidateNamesDenied(() => { void refreshPermissions(); });
        const onVisible = () => { if (document.visibilityState === 'visible') void refreshPermissions(); };
        document.addEventListener('visibilitychange', onVisible);
        // A revoke reaches an open tab within the name cache's lifetime even
        // if the tab never loses focus and the token is not refreshed.
        const poll = setInterval(() => { if (document.visibilityState === 'visible') void refreshPermissions(); }, NAME_TTL_MS);
        const auth = supabase?.auth.onAuthStateChange((event) => { if (event === 'TOKEN_REFRESHED') void refreshPermissions(); });
        return () => {
            clearInterval(poll);
            document.removeEventListener('visibilitychange', onVisible);
            auth?.data.subscription.unsubscribe();
            onCandidateNamesDenied(null);
        };
    }, [refreshPermissions]);
    const candidateNameLevel: 'none' | 'initials' | 'full' = permissions.has('candidate_names.view') ? 'full' : permissions.has('candidate_names.initials') ? 'initials' : 'none';
    const canViewCandidateNames = candidateNameLevel !== 'none';
    // Any change of level forgets every name this tab resolved: a revoke, and
    // a move from full names to initials, which must not leave full names on
    // screen until the cache expires.
    useEffect(() => {
        clearCandidateNames();
    }, [candidateNameLevel]);

    // AuthUser object for new API
    const authUser: AuthUser | null = user ? {
        id: user.id,
        email: user.email ?? '',
        memberships,
        currentOrgId,
        isSuperAdmin
    } : null;

    // Ensure super admin status for designated email
    const ensureSuperAdmin = useCallback(async (userId: string, email: string) => {
        if (email.toLowerCase() !== SUPER_ADMIN_EMAIL) return;

        console.log('[Auth] Checking super admin status for:', email);
        try {
            const isAlreadySuperAdmin = await checkIsSuperAdmin(userId);
            if (!isAlreadySuperAdmin) {
                console.log('[Auth] Auto-seeding super admin for:', email);
                await addSuperAdmin(userId);
            }
        } catch (err) {
            console.error('[Auth] Failed to ensure super admin status:', err);
            // Don't throw - this is a best-effort operation
        }
    }, []);

    // Load memberships for a user
    const loadMemberships = useCallback(async (userId: string, email?: string) => {
        const version = ++membershipRequestVersion.current;
        setOrgLoading(true);
        console.log('[Auth] Loading memberships for user:', userId);
        try {
            // Auto-seed super admin if this is the designated email
            if (email) {
                await ensureSuperAdmin(userId, email);
            }

            const [userMemberships, superAdminStatus] = await Promise.all([
                getUserMemberships(userId),
                checkIsSuperAdmin(userId)
            ]);
            if (version !== membershipRequestVersion.current || activeUserIdRef.current !== userId) return;

            console.log('[Auth] Memberships loaded:', userMemberships.length, 'isSuperAdmin:', superAdminStatus);

            setMemberships(userMemberships);
            membershipsRef.current = userMemberships;
            membershipsUserIdRef.current = userId;
            membershipsLoadedRef.current = true;
            setIsSuperAdmin(superAdminStatus);

            // Set current org from localStorage or default to first
            let savedOrgId: string | null = null;
            try { savedOrgId = localStorage.getItem(CURRENT_ORG_KEY); } catch {}
            if (savedOrgId && userMemberships.some(m => m.organization_id === savedOrgId)) {
                setCurrentOrgId(savedOrgId);
            } else if (userMemberships.length > 0) {
                setCurrentOrgId(userMemberships[0].organization_id);
                try { localStorage.setItem(CURRENT_ORG_KEY, userMemberships[0].organization_id); } catch {}
            } else {
                setCurrentOrgId(null);
                try { localStorage.removeItem(CURRENT_ORG_KEY); } catch {}
            }
            setOrgLoading(false);
        } catch (err) {
            if (version !== membershipRequestVersion.current || activeUserIdRef.current !== userId) return;
            console.error('[Auth] Failed to load memberships:', err);
            if (membershipsUserIdRef.current !== userId) {
                setMemberships([]);
                membershipsRef.current = [];
                setCurrentOrgId(null);
                setIsSuperAdmin(false);
            }
            setOrgLoading(false);
        }
    }, [ensureSuperAdmin]);

    // Refresh memberships (called after joining/leaving orgs)
    const refreshMemberships = useCallback(async () => {
        if (user?.id && user?.email) {
            await loadMemberships(user.id, user.email);
        }
    }, [user?.id, user?.email, loadMemberships]);

    // Switch current organization. Reads the latest membership list through a
    // ref: a caller that has just awaited refreshMemberships() still holds the
    // callback from the previous render, whose closed-over `memberships` would
    // not include the org it just joined.
    membershipsRef.current = memberships;
    const switchOrganization = useCallback((orgId: string) => {
        if (membershipsRef.current.some(m => m.organization_id === orgId) || isSuperAdmin) {
            setCurrentOrgId(orgId);
            localStorage.setItem(CURRENT_ORG_KEY, orgId);
        }
    }, [isSuperAdmin]);

    useEffect(() => {
        let isMounted = true;
        let authEventsReceived = 0;

        // Safety timeout - ensure loading never hangs indefinitely
        const safetyTimeout = setTimeout(() => {
            if (isMounted && loadingRef.current) {
                console.warn('Auth loading timeout - forcing complete');
                setOrgLoading(false);
                setLoading(false);
            }
        }, 10000); // 10 second timeout

        // Check for dev bypass - ONLY allowed on localhost with env flag
        // Security: getDevBypassSession() returns null if not on localhost or env flag not set
        const devBypassSession = getDevBypassSession();
        if (devBypassSession && isDevBypassAllowed()) {
            try {
                const fakeSession = devBypassSession as { user: { id: string; role?: string } };
                // A dev session marked member signs in as a plain member (to see
                // what member access shows a restricted member); otherwise admin.
                const devRole: 'admin' | 'member' = fakeSession.user.role === 'member' ? 'member' : 'admin';
                activeUserIdRef.current = fakeSession.user.id;
                membershipsUserIdRef.current = fakeSession.user.id;
                membershipsLoadedRef.current = true;
                setSession(fakeSession as unknown as Session);
                setUser(fakeSession.user as unknown as User);
                // For dev bypass, set a mock org (use valid UUID format for Supabase compatibility)
                const devOrgId = '00000000-0000-0000-0000-000000000001';
                setMemberships([{
                    id: '00000000-0000-0000-0000-000000000002',
                    organization_id: devOrgId,
                    user_id: fakeSession.user.id,
                    role: devRole,
                    created_at: new Date().toISOString(),
                    organization: {
                        id: devOrgId,
                        name: 'Development (localhost)',
                        slug: 'dev',
                        created_at: new Date().toISOString(),
                        created_by: null,
                        deleted_at: null
                    }
                }]);
                setCurrentOrgId(devOrgId);
                setIsSuperAdmin(devRole === 'admin'); // The dev admin is a super admin; a dev member is not
                setOrgLoading(false);
                setLoading(false);
                console.log('[Auth] Dev bypass activated (localhost only)');
                return () => { isMounted = false; clearTimeout(safetyTimeout); };
            } catch (e) {
                // Invalid session, clear it
                clearDevBypassSession();
            }
        } else if (!isDevBypassAllowed()) {
            // Security: Clear any lingering bypass data if we're not on localhost
            clearDevBypassSession();
        }

        if (!supabase) {
            console.warn('Supabase not configured. Auth disabled.');
            setOrgLoading(false);
            setLoading(false);
            return () => { isMounted = false; clearTimeout(safetyTimeout); };
        }

        // Use onAuthStateChange as the primary auth mechanism
        console.log('[Auth] Setting up auth listener');

        const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
            authEventsReceived += 1;
            const eventVersion = authEventsReceived;
            console.log('[Auth] Auth state changed:', event, session?.user ? 'session' : 'no session');
            if (!isMounted) return;
            const nextUserId = session?.user?.id ?? null;
            if (activeUserIdRef.current !== nextUserId) {
                activeUserIdRef.current = nextUserId;
                membershipRequestVersion.current += 1;
                membershipsLoadedRef.current = false;
                membershipsUserIdRef.current = null;
                membershipsRef.current = [];
                setMemberships([]);
                setCurrentOrgId(null);
                setIsSuperAdmin(false);
                setOrgLoading(nextUserId !== null);
            }

            setSession(session);
            setUser(session?.user ?? null);

            if (session?.user) {
                // Skip membership reload on routine auth events if we already have
                // an org context loaded. Supabase fires TOKEN_REFRESHED, USER_UPDATED,
                // SIGNED_IN, and INITIAL_SESSION events on tab focus / idle wake-up,
                // and any of them re-querying memberships risks an empty response
                // wiping the in-memory org and dropping the user back to the
                // "Select Organization" screen until they refresh.
                const isRoutineEvent =
                    event === 'TOKEN_REFRESHED' ||
                    event === 'USER_UPDATED' ||
                    event === 'SIGNED_IN' ||
                    event === 'INITIAL_SESSION';
                if (
                    isRoutineEvent &&
                    membershipsLoadedRef.current &&
                    membershipsUserIdRef.current === session.user.id &&
                    localStorage.getItem(CURRENT_ORG_KEY)
                ) {
                    console.log('[Auth]', event, '— keeping existing org context');
                    setLoading(false);
                    return;
                }
                try {
                    await loadMemberships(session.user.id, session.user.email ?? undefined);
                } catch (err) {
                    console.error('[Auth] Failed to load memberships:', err);
                }
            } else {
                setMemberships([]);
                setCurrentOrgId(null);
                setIsSuperAdmin(false);
                setOrgLoading(false);
                membershipsLoadedRef.current = false;
                membershipsRef.current = [];
                membershipsUserIdRef.current = null;
            }

            if (isMounted && eventVersion === authEventsReceived) setLoading(false);
        });

        // Explicitly get session from localStorage to ensure the client is initialized
        // This is critical for RLS - without this, auth.uid() returns NULL
        const initSession = async () => {
            if (!supabase) return; // Already checked above, but TypeScript needs this

            try {
                console.log('[Auth] Getting initial session from storage');
                const { data: { session: initialSession }, error } = await supabase.auth.getSession();
                if (!isMounted || authEventsReceived > 0) return;

                if (error) {
                    console.error('[Auth] getSession error:', error);
                    if (isMounted) {
                        setOrgLoading(false);
                        setLoading(false);
                    }
                    return;
                }

                if (initialSession && isMounted) {
                    activeUserIdRef.current = initialSession.user?.id ?? null;
                    console.log('[Auth] Initial session found');
                    setSession(initialSession);
                    setUser(initialSession.user ?? null);

                    if (initialSession.user) {
                        try {
                            await loadMemberships(initialSession.user.id, initialSession.user.email ?? undefined);
                        } catch (err) {
                            console.error('[Auth] Failed to load memberships:', err);
                        }
                    }
                    if (isMounted && authEventsReceived === 0) {
                        setOrgLoading(false);
                        setLoading(false);
                    }
                }
            } catch (err) {
                console.error('[Auth] initSession error:', err);
                if (isMounted) {
                    setOrgLoading(false);
                    setLoading(false);
                }
            }
        };

        initSession();

        // Fallback: if no auth event fires within 5 seconds, force loading complete
        const fallbackTimeout = setTimeout(() => {
            if (isMounted && loadingRef.current) {
                console.log('[Auth] No auth event received, completing loading');
                setOrgLoading(false);
                setLoading(false);
            }
        }, 5000);

        return () => {
            isMounted = false;
            membershipRequestVersion.current += 1;
            clearTimeout(safetyTimeout);
            clearTimeout(fallbackTimeout);
            subscription.unsubscribe();
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loadMemberships]);

    const signOut = async (returnPath?: string) => {
        // Menus pass signOut straight to onClick, so the argument can be a click event.
        const destination = typeof returnPath === 'string' && returnPath.startsWith('/') && !returnPath.startsWith('//') && !returnPath.includes('://') ? returnPath : '/login';
        console.log('[Auth] Signing out...');

        // Clear dev bypass session
        clearDevBypassSession();
        // Clear other local storage
        localStorage.removeItem(CURRENT_ORG_KEY);
        // Also clear Supabase session storage directly as backup
        localStorage.removeItem('plato-vue-auth');
        // Candidate names live in memory only; storage written before the
        // names release could still hold them, so both go now.
        clearCandidateNames();
        // Juicebox outreach (teammates' names and emails) lives in memory; it goes too.
        resetOutreach();
        resetCompanyOutreach();
        // Interview recordings (teammates' ids, recording links) too.
        resetInterviewRecordings();
        purgeLegacyLocalStorage(true);
        try { await clearAllCaches(); } catch { /* best effort */ }

        // Clear local state immediately to prevent UI flicker
        setUser(null);
        setSession(null);
        setMemberships([]);
        setCurrentOrgId(null);
        setIsSuperAdmin(false);
        membershipsLoadedRef.current = false;
        membershipsUserIdRef.current = null;
        membershipsRef.current = [];
        activeUserIdRef.current = null;
        membershipRequestVersion.current += 1;

        // Set up a fallback redirect in case supabase.auth.signOut() hangs
        const redirectTimeout = setTimeout(() => {
            console.log('[Auth] Redirect timeout triggered');
            window.location.href = destination;
        }, 2000);

        try {
            if (supabase) {
                await supabase.auth.signOut();
            }
        } catch (err) {
            console.error('[Auth] Sign out error:', err);
            // Continue with redirect even if supabase signOut fails
        }

        clearTimeout(redirectTimeout);
        console.log('[Auth] Redirecting after sign-out');
        // Always leave the app: to the given path, else the login page
        window.location.href = destination;
    };

    return (
        <AuthContext.Provider value={{
            supabaseUser: user,
            session,
            loading,
            orgLoading,
            signOut,
            user: authUser,
            currentOrg,
            userRole,
            switchOrganization,
            refreshMemberships,
            canImportData,
            canManageMembers,
            canDeleteOrg,
            permissions,
            canViewCandidateNames,
            candidateNameLevel,
            refreshPermissions,
        }}>
            {children}
        </AuthContext.Provider>
    );
};
