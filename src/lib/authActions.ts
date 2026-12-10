/**
 * The ways into PlatoVue, shared by the login page and the invite page, so
 * both offer the same doors with the same wording. Every redirect comes back
 * to a path on this site; the caller passes a path, never a full URL.
 */
import { supabase } from './supabase';

export type AuthOutcome = { ok: true } | { ok: false; message: string };

// Whether a stranger may create an account with an email address is read
// from the project's Auth settings at run time (./signupDoors): closed while
// Supabase auto-confirms sign-ups, open once addresses are confirmed by an
// emailed link. An invitee holding their invite token signs up either way.

/** The server's minimum once the release sets password_min_length (scripts/self-serve-release-check.js). */
export const PASSWORD_MIN_LENGTH = 8;

/** What a refused sign-up says (the hook's own words, migration 107). */
export const GOOGLE_SIGNUP_ONLY_MESSAGE =
  'New PlatoVue accounts are created with Google for now. Use Sign up with Google, or open the invite link your team sent you.';

function safePath(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('://')) return '/';
  return path;
}

function absolute(path: string): string {
  return `${window.location.origin}${safePath(path)}`;
}

function describe(error: { message?: string; status?: number; code?: string } | null | undefined): string {
  const text = error?.message ?? '';
  if (/rate limit|too many|security purposes/i.test(text) || error?.status === 429) {
    return 'Too many sign-in emails were sent in the last hour. Try again later, or use Google or your password.';
  }
  if (/email not confirmed/i.test(text) || error?.code === 'email_not_confirmed') {
    return 'Confirm your email first: open the link we sent when you created the account. Lost it? Email yourself a sign-in link below.';
  }
  if (/invalid login credentials/i.test(text)) {
    return 'That email and password do not match. If you first signed in with Google, use the Google button; otherwise email yourself a sign-in link below.';
  }
  if (/already registered|already been registered|user already exists/i.test(text)) {
    return 'An account already exists for this email. Sign in instead, or email yourself a sign-in link.';
  }
  if (/created with Google for now|before[-_ ]user[-_ ]created|error running hook/i.test(text)) {
    return GOOGLE_SIGNUP_ONLY_MESSAGE;
  }
  if (/password should be at least|weak password|weak and easy to guess/i.test(text) || error?.code === 'weak_password') {
    return `Choose a stronger password: at least ${PASSWORD_MIN_LENGTH} characters, and not one that has appeared in a data breach.`;
  }
  if (/reauthentication/i.test(text) || error?.code === 'reauthentication_needed') {
    return 'For your security, ask for a new reset link from the sign-in page and choose your password from it.';
  }
  if (/auth session missing|session not found|session_not_found/i.test(text)) {
    return 'This reset link has expired or was already used. Ask for a new one.';
  }
  return text || 'Sign-in could not connect. Check your connection and try again.';
}

export async function continueWithGoogle(returnPath: string, emailHint?: string): Promise<AuthOutcome> {
  if (!supabase) return { ok: false, message: 'Sign-in is not configured.' };
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: absolute(returnPath),
      // Google pre-selects the matching account when one is signed in.
      queryParams: emailHint ? { login_hint: emailHint } : undefined,
    },
  });
  return error ? { ok: false, message: describe(error) } : { ok: true };
}

export async function signInWithPassword(email: string, password: string): Promise<AuthOutcome> {
  if (!supabase) return { ok: false, message: 'Sign-in is not configured.' };
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  return error ? { ok: false, message: describe(error) } : { ok: true };
}

/**
 * Creates the account. `signedIn` is false when the project requires email
 * confirmation first; the confirmation link then returns to `returnPath`.
 * `inviteToken` is the invite the person is accepting: while sign-ups are
 * auto-confirmed, the sign-up hook (migration 107) admits an email sign-up
 * only with an open invite to that exact address.
 */
export async function createAccountWithPassword(email: string, password: string, inviteToken?: string, returnPath?: string): Promise<AuthOutcome & { signedIn?: boolean }> {
  if (!supabase) return { ok: false, message: 'Sign-in is not configured.' };
  const options = {
    ...(inviteToken ? { data: { invite_token: inviteToken } } : {}),
    ...(returnPath ? { emailRedirectTo: absolute(returnPath) } : {}),
  };
  const { data, error } = await supabase.auth.signUp(
    Object.keys(options).length > 0 ? { email, password, options } : { email, password },
  );
  if (error) return { ok: false, message: describe(error) };
  return { ok: true, signedIn: Boolean(data?.session) };
}

/**
 * Emails a one-time sign-in link that returns to `returnPath`. The inbox is
 * the proof, so a forgotten password, or an account first made with Google,
 * stops mattering: the link signs into the same account either way.
 */
export async function emailSignInLink(email: string, returnPath: string, allowNewAccount: boolean, inviteToken?: string): Promise<AuthOutcome> {
  if (!supabase) return { ok: false, message: 'Sign-in is not configured.' };
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: absolute(returnPath),
      shouldCreateUser: allowNewAccount,
      // A new account from an emailed link needs the invite too (migration 107).
      ...(allowNewAccount && inviteToken ? { data: { invite_token: inviteToken } } : {}),
    },
  });
  // Signing in by link never reveals whether an account exists for an address
  // typed on the login page: "no such user" reads the same as success there.
  if (error && !allowNewAccount && /signups? not allowed|user not found/i.test(error.message ?? '')) return { ok: true };
  return error ? { ok: false, message: describe(error) } : { ok: true };
}

/**
 * Emails a password reset link that returns to `returnPath`, where the page
 * asks for a new password. Like the sign-in link, it never reveals whether an
 * account exists for the address.
 */
export async function emailPasswordReset(email: string, returnPath: string): Promise<AuthOutcome> {
  if (!supabase) return { ok: false, message: 'Sign-in is not configured.' };
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: absolute(returnPath) });
  if (error && /user not found/i.test(error.message ?? '')) return { ok: true };
  return error ? { ok: false, message: describe(error) } : { ok: true };
}

/** Sets the signed-in user's password: after a reset link, or to add one to a Google or link account. */
export async function setNewPassword(password: string): Promise<AuthOutcome> {
  if (!supabase) return { ok: false, message: 'Sign-in is not configured.' };
  const { error } = await supabase.auth.updateUser({ password });
  return error ? { ok: false, message: describe(error) } : { ok: true };
}

/** Whether this browser holds a session (a reset link signs the person in before they choose a password). */
export async function hasSession(): Promise<boolean> {
  if (!supabase) return false;
  const { data } = await supabase.auth.getSession();
  return Boolean(data?.session);
}
