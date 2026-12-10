import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import {
  GOOGLE_SIGNUP_ONLY_MESSAGE,
  PASSWORD_MIN_LENGTH,
  createAccountWithPassword,
  emailPasswordReset,
  emailSignInLink,
  hasSession,
  setNewPassword,
  signInWithPassword,
} from '../lib/authActions';
import { useSignupDoors } from '../lib/signupDoors';
import { isDevBypassAllowed, activateDevBypass } from '../lib/devBypass';
import { Button, Notice } from '../productivity-dashboard/components/common/controls';
import { LogoIcon } from './LogoIcon';

// Sanitize returnUrl to prevent open redirect attacks
// Only allows relative paths starting with /
function sanitizeReturnUrl(url) {
  if (!url) return '/';
  if (
    url.startsWith('//') ||
    url.startsWith('http:') ||
    url.startsWith('https:') ||
    url.includes('://') ||
    // eslint-disable-next-line no-script-url
    url.startsWith('javascript:') ||
    url.startsWith('data:')
  ) {
    console.warn('[Login] Blocked potentially malicious returnUrl:', url);
    return '/';
  }
  if (!url.startsWith('/')) {
    return '/' + url;
  }
  return url;
}

// ?mode=signup opens on "Create account" (the landing page links there);
// ?mode=reset is where an emailed password reset link lands.
function initialMode(value) {
  return value === 'signup' || value === 'reset' ? value : 'signin';
}

const Login = () => {
  const [searchParams] = useSearchParams();
  const [mode, setMode] = useState(() => initialMode(searchParams.get('mode'))); // 'signin' | 'signup' | 'reset'
  const [resetLoading, setResetLoading] = useState(false);
  // Reset mode needs the session the emailed link signs in with.
  const [resetSession, setResetSession] = useState('checking'); // 'checking' | 'ready' | 'missing'
  const [email, setEmail] = useState(() => searchParams.get('email') || '');
  const [linkLoading, setLinkLoading] = useState(false);
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const navigate = useNavigate();
  // Email sign-up opens once the project confirms addresses by an emailed link.
  const doors = useSignupDoors();

  const returnUrl = sanitizeReturnUrl(searchParams.get('returnUrl'));
  const devBypassEnabled = isDevBypassAllowed();

  const finalRedirect = returnUrl !== '/' ? `?returnUrl=${encodeURIComponent(returnUrl)}` : '';

  useEffect(() => {
    if (mode !== 'reset') return undefined;
    let active = true;
    setResetSession('checking');
    hasSession()
      .then((signedIn) => { if (active) setResetSession(signedIn ? 'ready' : 'missing'); })
      .catch(() => { if (active) setResetSession('missing'); });
    return () => { active = false; };
  }, [mode]);

  const handleGoogleSignIn = async () => {
    if (!supabase) {
      setError('Application is missing Supabase configuration.');
      return;
    }

    setGoogleLoading(true);
    setError('');
    setMessage('');

    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/onboarding${finalRedirect}`,
        },
      });

      if (oauthError) {
        setError(oauthError.message);
        setGoogleLoading(false);
      }
    } catch {
      setError('Google sign-in could not connect. Please try again.');
      setGoogleLoading(false);
    }
  };

  const handleDevBypass = () => {
    if (devBypassEnabled) {
      activateDevBypass(returnUrl);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!supabase) {
      setError('Application is missing Supabase configuration. Please see setup_supabase.md');
      return;
    }

    setLoading(true);
    setError('');
    setMessage('');

    try {
      if (mode === 'reset') {
        const result = await setNewPassword(password);
        if (!result.ok) {
          setError(result.message);
          setLoading(false);
          return;
        }
        navigate(`/onboarding${finalRedirect}`, { replace: true });
        return;
      }

      if (mode === 'signup') {
        if (!doors.email) {
          setError(GOOGLE_SIGNUP_ONLY_MESSAGE);
          setLoading(false);
          return;
        }
        // The confirmation link, when the project sends one, lands on onboarding.
        const result = await createAccountWithPassword(email, password, undefined, `/onboarding${finalRedirect}`);

        if (!result.ok) {
          // describe(): an address that already has an account says what to do next.
          setError(result.message);
          setLoading(false);
          return;
        }

        // When email confirmation is OFF in Supabase project settings, signUp
        // returns a session immediately and we can proceed to onboarding. When
        // it's ON, the session is null and the user must confirm via email
        // before signing in. Detect both cases.
        if (result.signedIn) {
          navigate(`/onboarding${finalRedirect}`, { replace: true });
          return;
        }

        setMessage('Account created. Check your email to confirm before signing in.');
        setMode('signin');
        setPassword('');
        setLoading(false);
        return;
      }

      const result = await signInWithPassword(email, password);
      if (!result.ok) {
        setError(result.message);
        setLoading(false);
        return;
      }

      navigate(`/onboarding${finalRedirect}`, { replace: true });
    } catch {
      setError('Sign-in could not connect. Please check your connection and try again.');
      setLoading(false);
    }
  };

  // Forgot the password, or the account was made with Google: the inbox is
  // the proof. Never says whether an account exists for the address.
  const handleEmailLink = async () => {
    if (!email) {
      setError('Enter your email address first, then ask for a sign-in link.');
      return;
    }
    setLinkLoading(true);
    setError('');
    setMessage('');
    const result = await emailSignInLink(email, `/onboarding${finalRedirect}`, false);
    setLinkLoading(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setMessage(`If there is a PlatoVue account for ${email}, a sign-in link is on its way. Open it in this browser.`);
  };

  // A forgotten password: the emailed link signs the person in on this page,
  // where they choose a new one.
  const handlePasswordReset = async () => {
    if (!email) {
      setError('Enter your email address first, then ask for a reset link.');
      return;
    }
    setResetLoading(true);
    setError('');
    setMessage('');
    const result = await emailPasswordReset(email, `/login?mode=reset${returnUrl !== '/' ? `&returnUrl=${encodeURIComponent(returnUrl)}` : ''}`);
    setResetLoading(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setMessage(`If there is a PlatoVue account for ${email}, a reset link is on its way. Open it in this browser.`);
  };

  const toggleMode = () => {
    setMode(mode === 'signin' ? 'signup' : 'signin');
    setError('');
    setMessage('');
  };

  const backToSignIn = () => {
    setMode('signin');
    setPassword('');
    setError('');
    setMessage('');
  };

  if (!supabase) {
    return (
      <div className="max-w-7xl mx-auto px-4 flex flex-col items-center justify-center min-h-screen">
        <div className="bg-card border border-bad rounded-lg p-8 shadow-sm text-center" style={{ maxWidth: '500px' }}>
          <h1 className="text-xl font-semibold mb-3 text-bad">Setup Required</h1>
          <p className="text-lg">Database connection missing.</p>
          <p>The app cannot persist data or log you in until you connect it to Supabase.</p>
          <hr className="my-4 border-border" />
          <p className="text-sm text-muted-foreground">See <code>setup_supabase.md</code> for instructions.</p>
        </div>
      </div>
    );
  }

  const isSignup = mode === 'signup';
  const isReset = mode === 'reset';
  // Until the project confirms addresses by an emailed link, a new account
  // starts with Google (src/lib/signupDoors.ts).
  const showEmailForm = !isSignup || doors.email;

  return (
    <div className="relative isolate min-h-dvh overflow-hidden">
      {/* A faint grid behind the mark, fading out from its centre, as Untitled
          UI sets a sign-in page (and the loading screen sets ours). Drawn in
          the border token, so it reads in both themes. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[640px]"
        style={{
          backgroundImage:
            'linear-gradient(to right, hsl(var(--border) / 0.7) 1px, transparent 1px), linear-gradient(to bottom, hsl(var(--border) / 0.7) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
          maskImage: 'radial-gradient(ellipse 50% 60% at 50% 0%, #000 30%, transparent 75%)',
          WebkitMaskImage: 'radial-gradient(ellipse 50% 60% at 50% 0%, #000 30%, transparent 75%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[420px] w-[720px] max-w-full -translate-x-1/2"
        style={{ background: 'radial-gradient(ellipse at 50% 0%, hsl(var(--brand) / 0.10), transparent 65%)' }}
      />
    <div className="max-w-7xl mx-auto px-4 py-10 flex flex-col items-center justify-center min-h-dvh">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-5 flex size-16 items-center justify-center rounded-2xl bg-card/80 shadow-sm ring-1 ring-border backdrop-blur">
            <LogoIcon size={44} />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            {isReset ? 'Choose a new password' : isSignup ? 'Create your PlatoVue account' : 'Sign in to PlatoVue'}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {isReset
              ? 'Save it and you are signed in.'
              : isSignup
              ? 'Free. No credit card. Your team’s recruiting data, measured in one place.'
              : 'Welcome back. Your recruiting data is ready when you are.'}
          </p>
        </div>
      <div className="glass-panel rounded-2xl p-6 sm:p-8 w-full">
      {isReset ? (
        resetSession === 'ready' ? (
          <form onSubmit={handleSubmit} aria-busy={loading}>
            <div className="mb-5">
              <label htmlFor="login-new-password" className="block text-sm font-medium text-foreground mb-1.5">
                New password
              </label>
              <input
                id="login-new-password"
                type="password"
                className="w-full px-3.5 py-2 min-h-[44px] text-base md:text-sm bg-background/60 border border-border rounded-lg shadow-sm transition-colors placeholder:text-muted-foreground/70 focus:outline-none focus-visible:border-ring focus-visible:ring-4 focus-visible:ring-ring/15"
                placeholder={`At least ${PASSWORD_MIN_LENGTH} characters`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={PASSWORD_MIN_LENGTH}
                autoComplete="new-password"
              />
            </div>
            <Button type="submit" variant="primary" className="w-full" disabled={loading}>
              {loading ? 'Saving...' : 'Save new password'}
            </Button>
          </form>
        ) : resetSession === 'missing' ? (
          <div className="space-y-4">
            <Notice tone="danger">This reset link has expired or was already used. Ask for a new one.</Notice>
            <Button type="button" variant="secondary" className="w-full" onClick={backToSignIn}>
              Back to sign in
            </Button>
          </div>
        ) : (
          <p className="text-center text-sm text-muted-foreground" role="status">Checking your reset link...</p>
        )
      ) : (
      <>

        <Button
          type="button"
          variant={showEmailForm ? 'secondary' : 'primary'}
          className="w-full gap-2 mb-3"
          onClick={handleGoogleSignIn}
          disabled={googleLoading || loading}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
          </svg>
          {googleLoading ? 'Connecting...' : `${isSignup ? 'Sign up' : 'Sign in'} with Google`}
        </Button>

        {!showEmailForm && (
          <p className="text-center text-xs text-muted-foreground" data-testid="signup-google-only">
            New accounts use Google for now. No Google account?{' '}
            <a
              href="https://support.google.com/accounts/answer/27441"
              target="_blank"
              rel="noopener noreferrer"
              // Vertical padding on an inline link widens its tap target to
              // 44px without moving the lines around it.
              className="py-[15px] text-accent underline underline-offset-2"
            >
              Google can make one for your work email
            </a>
            , no Gmail needed. Invited by your team? Open the link in your invite instead.
          </p>
        )}

        {showEmailForm && (
        <>
        <div className="my-5 flex items-center">
          <hr className="grow border-border" />
          <span className="px-3 text-muted-foreground text-xs">or</span>
          <hr className="grow border-border" />
        </div>

        <form onSubmit={handleSubmit} aria-busy={loading}>
          <div className="mb-4">
            <label htmlFor="login-email" className="block text-sm font-medium text-foreground mb-1.5">
              Email address
            </label>
            <input
              id="login-email"
              type="email"
              className="w-full px-3.5 py-2 min-h-[44px] text-base md:text-sm bg-background/60 border border-border rounded-lg shadow-sm transition-colors placeholder:text-muted-foreground/70 focus:outline-none focus-visible:border-ring focus-visible:ring-4 focus-visible:ring-ring/15"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
          </div>
          <div className="mb-5">
            <label htmlFor="login-password" className="block text-sm font-medium text-foreground mb-1.5">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              className="w-full px-3.5 py-2 min-h-[44px] text-base md:text-sm bg-background/60 border border-border rounded-lg shadow-sm transition-colors placeholder:text-muted-foreground/70 focus:outline-none focus-visible:border-ring focus-visible:ring-4 focus-visible:ring-ring/15"
              placeholder={isSignup ? `At least ${PASSWORD_MIN_LENGTH} characters` : 'Your password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={isSignup ? PASSWORD_MIN_LENGTH : undefined}
              autoComplete={isSignup ? 'new-password' : 'current-password'}
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            className="w-full"
            disabled={loading || googleLoading}
          >
            {loading
              ? (isSignup ? 'Creating account...' : 'Signing in...')
              : (isSignup ? 'Create account' : 'Sign in')}
          </Button>
        </form>
        </>
        )}

        {!isSignup && (
          <>
            <p className="text-center text-xs text-muted-foreground mt-3">
              Forgot your password?{' '}
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={handlePasswordReset}
                disabled={loading || googleLoading || resetLoading}
                className="!p-0 !min-h-0 align-baseline"
              >
                {resetLoading ? 'Sending...' : 'Email me a reset link'}
              </Button>
            </p>
            <p className="text-center text-xs text-muted-foreground mt-1">
              Prefer no password?{' '}
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={handleEmailLink}
                disabled={loading || googleLoading || linkLoading}
                className="!p-0 !min-h-0 align-baseline"
              >
                {linkLoading ? 'Sending...' : 'Email me a sign-in link'}
              </Button>
            </p>
          </>
        )}

        <p className="text-center text-xs text-muted-foreground mt-3">
          {isSignup ? 'Already have an account?' : "Don't have an account?"}{' '}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={toggleMode}
            disabled={loading || googleLoading}
            className="text-accent"
          >
            {isSignup ? 'Sign in' : 'Create one'}
          </Button>
        </p>
      </>
      )}

        {error && (
          <div className="mt-4">
            <Notice tone="danger">{error}</Notice>
          </div>
        )}
        {!error && message && (
          <div className="mt-4">
            <Notice tone="success">{message}</Notice>
          </div>
        )}

        {devBypassEnabled && (
          <div className="mt-4 pt-4 border-t border-dashed border-warning/30">
            <div className="flex items-center gap-2 mb-2">
              <span className="inline-block w-2 h-2 rounded-full bg-warning" />
              <span className="text-xs font-medium text-warning">Dev bypass enabled</span>
            </div>
            <button
              type="button"
              onClick={handleDevBypass}
              className="w-full px-3 py-2 min-h-[44px] text-xs font-medium rounded-xl bg-warning/10 text-warning border border-warning/30 hover:bg-warning/20 focus-visible:ring-2 focus-visible:ring-ring"
            >
              Skip auth (localhost only)
            </button>
          </div>
        )}
      </div>
      </div>
    </div>
    </div>
  );
};

export default Login;
