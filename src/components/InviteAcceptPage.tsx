// Invite Accept Page
//
// The link is the invitee's key. Before anyone signs in, the page reads what
// the link may tell its holder (invite_welcome, migration 084): the
// organization, who sent it, the invited email, and whether an account already
// exists for that email and how it signs in. So the page can say exactly which
// door to use:
//   - an existing account: "Welcome back", with only the way that account
//     signs in (Google, password, or an emailed link), and the organization is
//     added to it;
//   - no account: "Create your account", with the email fixed to the invite;
//   - signed in as someone else: who the invite is for, and a switch button;
//   - after joining: "You're in", and straight into the organization.
// Sign-in happens on this page and comes back to it; acceptance is still judged
// only by accept_organization_invite, which requires the invited email.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Building2, CheckCircle2, Mail } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { Button } from '../productivity-dashboard/components/common/controls';
import {
  acceptInvite,
  getInviteWelcome,
  getUserMemberships,
  type InviteWelcome,
} from '../productivity-dashboard/services/organizationService';
import {
  PASSWORD_MIN_LENGTH,
  continueWithGoogle,
  createAccountWithPassword,
  emailSignInLink,
  signInWithPassword,
} from '../lib/authActions';

/** Set before leaving for Google or an emailed link, so the join finishes on return. */
const CONTINUE_KEY = (token: string) => `platovue_invite_continue:${token}`;

function rememberContinue(token: string) {
  try { localStorage.setItem(CONTINUE_KEY(token), '1'); } catch { /* private mode: the Join button remains */ }
}
function takeContinue(token: string): boolean {
  try {
    const set = localStorage.getItem(CONTINUE_KEY(token)) === '1';
    localStorage.removeItem(CONTINUE_KEY(token));
    return set;
  } catch {
    return false;
  }
}

const sameEmail = (a?: string | null, b?: string | null) => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());
const roleLabel = (role: string) => (role === 'admin' ? 'an admin' : 'a member');
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const orgWord = (n: number) => (n === 1 ? 'organization' : 'organizations');

function Card({ icon, tone = 'primary', title, children }: { icon: React.ReactNode; tone?: 'primary' | 'destructive' | 'success'; title: string; children: React.ReactNode }) {
  const toneClass = tone === 'destructive' ? 'bg-destructive/10 text-destructive' : tone === 'success' ? 'bg-success/10 text-success' : 'bg-primary/10 text-primary';
  return (
    <div className="min-h-dvh flex items-center justify-center px-4 py-8">
      <div className="glass-panel rounded-3xl w-full max-w-md">
        <div className="p-6 sm:p-8">
          <div className="text-center mb-5">
            <div className={`rounded-full inline-flex items-center justify-center mb-3 w-14 h-14 ${toneClass}`} aria-hidden="true">{icon}</div>
            <h1 className="text-lg font-semibold text-foreground">{title}</h1>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

function Alert({ children }: { children: React.ReactNode }) {
  return <div role="alert" className="mb-3 p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-sm">{children}</div>;
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}

const INPUT = 'w-full px-3 py-2 min-h-[44px] text-sm bg-card border border-border rounded-md focus:border-primary focus:outline-none';

/**
 * The ways in for a signed-out visitor, chosen from how the invited email's
 * account signs in. `onSignedIn` fires after a password sign-in or sign-up;
 * Google and emailed links leave the page and come back to it.
 */
function SignInDoors({ token, welcome, onSignedIn }: { token: string; welcome: InviteWelcome; onSignedIn: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'google' | 'password' | 'link' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linkSent, setLinkSent] = useState(false);
  const returnPath = `/invite/${token}`;
  const email = welcome.invited_email;
  const isNew = !welcome.account_exists;
  const google = isNew || welcome.signs_in_with_google;
  const passwordForm = isNew || welcome.signs_in_with_password;

  const goGoogle = async () => {
    setBusy('google');
    setError(null);
    rememberContinue(token);
    const result = await continueWithGoogle(returnPath, email);
    if (!result.ok) {
      setError(result.message);
      setBusy(null);
    }
  };

  const submitPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy('password');
    setError(null);
    if (isNew) {
      // The invite token admits this sign-up (migration 107's hook); the
      // confirmation link, when the project sends one, returns to this invite.
      const result = await createAccountWithPassword(email, password, token, returnPath);
      if (!result.ok) { setError(result.message); setBusy(null); return; }
      if (!result.signedIn) {
        rememberContinue(token);
        setError('Your account was created. Open the confirmation link we emailed you; it brings you back to this invite.');
        setBusy(null);
        return;
      }
    } else {
      const result = await signInWithPassword(email, password);
      if (!result.ok) { setError(result.message); setBusy(null); return; }
    }
    onSignedIn();
  };

  const sendLink = async () => {
    setBusy('link');
    setError(null);
    rememberContinue(token);
    const result = await emailSignInLink(email, returnPath, isNew, isNew ? token : undefined);
    setBusy(null);
    if (!result.ok) { setError(result.message); return; }
    setLinkSent(true);
  };

  if (linkSent) {
    return (
      <div className="text-center" role="status">
        <Mail className="w-6 h-6 mx-auto mb-2 text-primary" aria-hidden="true" />
        <p className="text-sm text-foreground mb-1">Check <strong>{email}</strong>.</p>
        <p className="text-sm text-muted-foreground">We sent a sign-in link. Open it in this browser and you'll come straight back here to join.</p>
        <Button variant="ghost" size="sm" className="mt-3" onClick={() => setLinkSent(false)}>Use another way</Button>
      </div>
    );
  }

  const linkOnly = !google && !passwordForm;
  return (
    <div>
      {error && <Alert>{error}</Alert>}
      {google && (
        <>
          <Button type="button" variant={passwordForm && !isNew ? 'secondary' : 'primary'} className="w-full gap-2" onClick={goGoogle} disabled={busy !== null}>
            <GoogleMark />
            {busy === 'google' ? 'Connecting...' : 'Continue with Google'}
          </Button>
          {!isNew && !passwordForm && (
            <p className="text-xs text-muted-foreground text-center mt-2">You made this account with Google, so there is no PlatoVue password to remember.</p>
          )}
          {isNew && <p className="text-xs text-muted-foreground text-center mt-2">Choose the Google account for {email}.</p>}
        </>
      )}
      {google && passwordForm && (
        <div className="flex items-center my-3">
          <hr className="grow border-border" />
          <span className="px-2 text-muted-foreground text-sm">or</span>
          <hr className="grow border-border" />
        </div>
      )}
      {passwordForm && (
        <form onSubmit={submitPassword} aria-busy={busy === 'password'}>
          <label htmlFor="invite-email" className="block text-xs font-medium text-muted-foreground mb-1">Email</label>
          <input id="invite-email" type="email" className={`${INPUT} mb-3 text-muted-foreground`} value={email} readOnly aria-readonly="true" autoComplete="email" />
          <label htmlFor="invite-password" className="block text-xs font-medium text-muted-foreground mb-1">{isNew ? 'Choose a password' : 'Password'}</label>
          <input
            id="invite-password"
            type="password"
            className={`${INPUT} mb-3`}
            placeholder={isNew ? `At least ${PASSWORD_MIN_LENGTH} characters` : 'Your password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={isNew ? PASSWORD_MIN_LENGTH : undefined}
            autoComplete={isNew ? 'new-password' : 'current-password'}
          />
          <Button type="submit" variant="primary" className="w-full" disabled={busy !== null}>
            {busy === 'password' ? (isNew ? 'Creating account...' : 'Signing in...') : (isNew ? `Create account and join ${welcome.organization_name}` : `Sign in and join ${welcome.organization_name}`)}
          </Button>
        </form>
      )}
      {linkOnly ? (
        <Button type="button" variant="primary" className="w-full gap-2" onClick={sendLink} disabled={busy !== null}>
          <Mail className="w-4 h-4" aria-hidden="true" />
          {busy === 'link' ? 'Sending...' : `Email a sign-in link to ${email}`}
        </Button>
      ) : (
        <p className="text-center text-xs text-muted-foreground mt-4">
          {isNew ? 'Rather not set a password?' : passwordForm ? 'Forgot your password, or not sure how you signed up?' : "Can't get into that Google account?"}{' '}
          <Button type="button" variant="link" size="sm" className="!p-0 !min-h-0 align-baseline" onClick={sendLink} disabled={busy !== null}>
            {busy === 'link' ? 'Sending...' : 'Email me a sign-in link'}
          </Button>
        </p>
      )}
    </div>
  );
}

export function InviteAcceptPage() {
  const { token = '' } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { supabaseUser, loading: authLoading, refreshMemberships, switchOrganization, signOut } = useAuth();

  // undefined: still loading; null: no such invite.
  const [welcome, setWelcome] = useState<InviteWelcome | null | undefined>(undefined);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [accepting, setAccepting] = useState(false);
  const [joined, setJoined] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The visitor just signed in on this page (or came back from Google or a link): join without a second click.
  const continueRef = useRef(false);
  const scopeRef = useRef(0);

  useEffect(() => {
    if (token && takeContinue(token)) continueRef.current = true;
  }, [token]);

  useEffect(() => {
    let live = true;
    setWelcome(undefined);
    setLookupFailed(false);
    if (!token) { setWelcome(null); return; }
    getInviteWelcome(token)
      .then((w) => { if (live) setWelcome(w); })
      .catch(() => { if (live) setLookupFailed(true); });
    return () => { live = false; };
    // Re-read once the session changes: already_member and status can move.
  }, [token, supabaseUser?.id, reload]);

  const openOrg = useCallback(async (orgId: string) => {
    await refreshMemberships();
    switchOrganization(orgId);
    navigate('/');
  }, [refreshMemberships, switchOrganization, navigate]);

  const accept = useCallback(async () => {
    if (!supabaseUser?.id || !welcome || accepting) return;
    const scope = ++scopeRef.current;
    setAccepting(true);
    setError(null);
    try {
      const membership = await acceptInvite(token, supabaseUser.id);
      if (scope !== scopeRef.current) return;
      await refreshMemberships();
      switchOrganization(membership.organization_id);
      setJoined({ id: membership.organization_id, name: welcome.organization_name });
    } catch (err: any) {
      if (scope !== scopeRef.current) return;
      // A second click, a reload, or a link opened twice: already in is success.
      try {
        const memberships = await getUserMemberships(supabaseUser.id);
        if (memberships.some((m) => m.organization_id === welcome.organization_id)) {
          await refreshMemberships();
          switchOrganization(welcome.organization_id);
          setJoined({ id: welcome.organization_id, name: welcome.organization_name });
          return;
        }
      } catch { /* fall through to the server's reason */ }
      setError(err?.message || 'The invite could not be accepted. Please try again.');
    } finally {
      if (scope === scopeRef.current) setAccepting(false);
    }
  }, [supabaseUser?.id, welcome, accepting, token, refreshMemberships, switchOrganization]);

  const signedInAsInvitee = Boolean(supabaseUser && welcome && sameEmail(supabaseUser.email, welcome.invited_email));

  // Finish the join the visitor started (password here, or Google / link and back).
  useEffect(() => {
    if (!continueRef.current || !signedInAsInvitee || !welcome || welcome.status !== 'open' || welcome.already_member || joined) return;
    continueRef.current = false;
    void accept();
  }, [signedInAsInvitee, welcome, joined, accept]);

  if (authLoading || (welcome === undefined && !lookupFailed)) {
    return (
      <div className="min-h-dvh flex items-center justify-center px-4 py-8">
        <div className="text-center" role="status">
          <div className="w-5 h-5 border-2 border-primary border-r-transparent rounded-full animate-spin mb-3 mx-auto" aria-hidden="true" />
          <p className="text-muted-foreground">Loading invite...</p>
        </div>
      </div>
    );
  }

  if (lookupFailed) {
    return (
      <Card icon={<AlertTriangle className="w-6 h-6" />} tone="destructive" title="This invite could not be read right now">
        <p className="text-sm text-muted-foreground text-center mb-4">Check your connection and try again.</p>
        <Button variant="primary" className="w-full" onClick={() => setReload((n) => n + 1)}>Try again</Button>
      </Card>
    );
  }

  if (!welcome) {
    return (
      <Card icon={<AlertTriangle className="w-6 h-6" />} tone="destructive" title="This invite link doesn't work">
        <p className="text-sm text-muted-foreground text-center mb-4">It may have been cancelled, or the link was cut short when it was copied. Ask the person who invited you for a new link.</p>
        <Button variant="secondary" className="w-full" onClick={() => navigate(supabaseUser ? '/' : '/login')}>{supabaseUser ? 'Go to PlatoVue' : 'Go to sign in'}</Button>
      </Card>
    );
  }

  const inviter = welcome.invited_by_name;
  const org = welcome.organization_name;

  if (joined) {
    return (
      <Card icon={<CheckCircle2 className="w-6 h-6" />} tone="success" title={`You're in ${joined.name}`}>
        <p className="text-sm text-muted-foreground text-center mb-2">
          {joined.name} has been added to your account as {roleLabel(welcome.role)}.
        </p>
        {welcome.other_organizations > 0 && (
          <p className="text-sm text-muted-foreground text-center mb-2">
            Your other {orgWord(welcome.other_organizations)} {welcome.other_organizations === 1 ? 'is' : 'are'} still there. Switch between them from the organization menu.
          </p>
        )}
        <Button variant="primary" className="w-full mt-3" onClick={() => navigate('/')}>Open {joined.name}</Button>
      </Card>
    );
  }

  if (welcome.status === 'expired') {
    return (
      <Card icon={<AlertTriangle className="w-6 h-6" />} tone="destructive" title="This invite has expired">
        <p className="text-sm text-muted-foreground text-center mb-4">
          The invite to {org} expired on {day(welcome.expires_at)}. Ask {inviter ?? `an admin of ${org}`} to send a new one.
        </p>
        <Button variant="secondary" className="w-full" onClick={() => navigate(supabaseUser ? '/' : '/login')}>{supabaseUser ? 'Go to PlatoVue' : 'Go to sign in'}</Button>
      </Card>
    );
  }

  // Signed in as someone other than the invitee.
  if (supabaseUser && !signedInAsInvitee) {
    return (
      <Card icon={<Building2 className="w-6 h-6" />} title="This invite is for a different account">
        <p className="text-sm text-muted-foreground text-center mb-1">
          The invite to <strong className="text-foreground">{org}</strong> was sent to <strong className="text-foreground">{welcome.invited_email}</strong>.
        </p>
        <p className="text-sm text-muted-foreground text-center mb-5">You're signed in as <strong className="text-foreground">{supabaseUser.email}</strong>. Only {welcome.invited_email} can accept it.</p>
        <div className="grid gap-2">
          <Button variant="primary" onClick={() => signOut(`/invite/${token}`)}>Sign out and continue as {welcome.invited_email}</Button>
          <Button variant="secondary" onClick={() => navigate('/')}>Stay signed in as {supabaseUser.email}</Button>
        </div>
      </Card>
    );
  }

  // Signed in as the invitee.
  if (supabaseUser) {
    if (welcome.status === 'accepted' || welcome.already_member) {
      return (
        <Card icon={<CheckCircle2 className="w-6 h-6" />} tone="success" title={`You're already in ${org}`}>
          <Button variant="primary" className="w-full" onClick={() => openOrg(welcome.organization_id)}>Open {org}</Button>
        </Card>
      );
    }
    return (
      <Card icon={<Building2 className="w-6 h-6" />} title={welcome.other_organizations > 0 ? 'Welcome back' : `Join ${org}`}>
        {error && <Alert>{error}</Alert>}
        <p className="text-sm text-muted-foreground text-center mb-1">
          {inviter ?? 'An admin'} invited you to join <strong className="text-foreground">{org}</strong> as {roleLabel(welcome.role)}.
        </p>
        {welcome.other_organizations > 0 && (
          <p className="text-sm text-muted-foreground text-center mb-1">It will be added to your account next to your other {orgWord(welcome.other_organizations)}.</p>
        )}
        <div className="grid gap-2 mt-5">
          <Button variant="primary" onClick={accept} disabled={accepting}>{accepting ? 'Joining...' : `Join ${org}`}</Button>
          <Button variant="secondary" onClick={() => navigate('/')} disabled={accepting}>Not now</Button>
        </div>
        <p className="text-muted-foreground text-xs text-center mt-4">Signed in as {supabaseUser.email}</p>
      </Card>
    );
  }

  // Signed out.
  if (welcome.status === 'accepted') {
    return (
      <Card icon={<Building2 className="w-6 h-6" />} title="This invite has already been used">
        <p className="text-sm text-muted-foreground text-center mb-5">Sign in as <strong className="text-foreground">{welcome.invited_email}</strong> to open {org}.</p>
        <SignInDoors token={token} welcome={welcome} onSignedIn={() => setReload((n) => n + 1)} />
      </Card>
    );
  }

  const returning = welcome.account_exists;
  return (
    <Card icon={<Building2 className="w-6 h-6" />} title={returning ? 'Welcome back' : `You're invited to ${org}`}>
      <p className="text-sm text-muted-foreground text-center mb-1">
        {inviter ?? 'An admin'} invited you to join <strong className="text-foreground">{org}</strong> as {roleLabel(welcome.role)}.
      </p>
      <p className="text-sm text-muted-foreground text-center mb-5">
        {returning
          ? <>You already have a PlatoVue account for <strong className="text-foreground">{welcome.invited_email}</strong>. Sign in and we'll add {org} to it{welcome.other_organizations > 0 ? `; your other ${orgWord(welcome.other_organizations)} stay${welcome.other_organizations === 1 ? 's' : ''} as ${welcome.other_organizations === 1 ? 'it is' : 'they are'}` : ''}.</>
          : <>Create your PlatoVue account for <strong className="text-foreground">{welcome.invited_email}</strong> to join.</>}
      </p>
      <SignInDoors token={token} welcome={welcome} onSignedIn={() => { continueRef.current = true; }} />
    </Card>
  );
}
