// Tests for the email + password Login flow.
//
// We tried magic links (burned by corporate email scanners) and 6-digit OTP
// codes (burns through the built-in 2/hour rate limit on the Supabase free
// mailer). Password auth has none of those failure modes — one request, no
// email on the happy path, works for every email provider.
//
// These tests pin:
//   1. Sign-in calls signInWithPassword and navigates to /onboarding.
//   2. Sign-up calls signUp; if a session comes back (email confirmation off)
//      we go to /onboarding, otherwise we surface a "check your email" note
//      and switch back to the sign-in tab.
//   3. returnUrl is preserved through to /onboarding.
//   4. Errors stay on-screen and do NOT trigger navigation.
//   5. While email sign-up is closed (the project's Auth settings, read by
//      src/lib/signupDoors.ts; migration 107), a new account starts with Google
//      only; the password sign-up tests run with it open, as it will be once
//      addresses are confirmed by an emailed link.

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const mockSupabase = {
  auth: {
    signInWithPassword: jest.fn(),
    signUp: jest.fn(),
    signInWithOAuth: jest.fn(),
    signInWithOtp: jest.fn(),
    resetPasswordForEmail: jest.fn(),
    updateUser: jest.fn(),
    getSession: jest.fn(),
  },
};

jest.mock('../../lib/supabase', () => ({
  supabase: mockSupabase,
}));

let mockEmailSignupOpen = false;
jest.mock('../../lib/signupDoors', () => {
  const actual = jest.requireActual('../../lib/signupDoors');
  return {
    ...actual,
    useSignupDoors: () => ({ google: true, email: mockEmailSignupOpen }),
  };
});

jest.mock('../../lib/devBypass', () => ({
  isDevBypassAllowed: () => false,
  activateDevBypass: jest.fn(),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const Login = require('../Login').default;

function renderLogin(initialEntry = '/login') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Login />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockSupabase.auth.signInWithPassword.mockReset().mockResolvedValue({ data: { session: { user: { id: 'u1' } } }, error: null });
  mockSupabase.auth.signUp.mockReset().mockResolvedValue({ data: { session: { user: { id: 'u1' } } }, error: null });
  mockSupabase.auth.signInWithOAuth.mockReset().mockResolvedValue({ error: null });
  mockSupabase.auth.signInWithOtp.mockReset().mockResolvedValue({ error: null });
  mockSupabase.auth.resetPasswordForEmail.mockReset().mockResolvedValue({ data: {}, error: null });
  mockSupabase.auth.updateUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
  mockSupabase.auth.getSession.mockReset().mockResolvedValue({ data: { session: { user: { id: 'u1' } } } });
  mockNavigate.mockReset();
  mockEmailSignupOpen = false;
});

describe('Login — password flow', () => {
  it('unlocks the form when password sign-in throws', async () => {
    mockSupabase.auth.signInWithPassword.mockRejectedValueOnce(new Error('Network unavailable'));
    renderLogin();
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'user@example.com' } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'password123' } });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/check your connection/i));
    expect(screen.getByRole('button', { name: /^sign in$/i }).disabled).toBe(false);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('unlocks Google sign-in when the request throws', async () => {
    mockSupabase.auth.signInWithOAuth.mockRejectedValueOnce(new Error('Network unavailable'));
    renderLogin();
    fireEvent.click(screen.getByRole('button', { name: /sign in with Google/i }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Google sign-in could not connect/i));
    expect(screen.getByRole('button', { name: /sign in with Google/i }).disabled).toBe(false);
  });

  it('signs in an existing user and navigates to /onboarding', async () => {
    renderLogin();

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'user@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'hunter2hunter2' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => {
      expect(mockSupabase.auth.signInWithPassword).toHaveBeenCalledWith({
        email: 'user@example.com',
        password: 'hunter2hunter2',
      });
    });
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/onboarding', { replace: true });
    });
  });

  it('opens on Create account from /login?mode=signup (the landing\'s Get started free)', () => {
    renderLogin('/login?mode=signup');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Create your PlatoVue account');
    // Google sign-up is offered however email sign-up is set (self-serve closes it until a mail sender is connected).
    expect(screen.getByRole('button', { name: /sign up with google/i })).not.toBeNull();
    expect(mockSupabase.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('opens on Sign in for any other mode', () => {
    renderLogin('/login?mode=anything');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Sign in to PlatoVue');
  });

  it('creates an account, navigates to /onboarding when Supabase returns a session', async () => {
    mockEmailSignupOpen = true; // once a mail sender is connected
    renderLogin();

    fireEvent.click(screen.getByRole('button', { name: /create one/i }));

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'new-hire@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'newaccount123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(mockSupabase.auth.signUp).toHaveBeenCalledWith({
        email: 'new-hire@example.com',
        password: 'newaccount123',
        // Where the confirmation link lands when the project sends one.
        options: { emailRedirectTo: `${window.location.origin}/onboarding` },
      });
    });
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/onboarding', { replace: true });
    });
  });

  it('falls back to "check your email" when sign-up returns no session (email confirmation ON)', async () => {
    mockEmailSignupOpen = true; // once a mail sender is connected
    mockSupabase.auth.signUp.mockResolvedValueOnce({
      data: { session: null, user: { id: 'u1' } },
      error: null,
    });
    renderLogin();

    fireEvent.click(screen.getByRole('button', { name: /create one/i }));
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'new-hire@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'newaccount123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    const status = await screen.findByRole('status');
    expect(status.textContent).toMatch(/check your email/i);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^sign in$/i })).not.toBeNull();
  });

  it('preserves returnUrl through to /onboarding on sign-in', async () => {
    renderLogin('/login?returnUrl=%2Fcommand-center');

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'user@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'pw12345678' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(
        '/onboarding?returnUrl=%2Fcommand-center',
        { replace: true },
      );
    });
  });

  it('surfaces a sign-in error and does not navigate', async () => {
    mockSupabase.auth.signInWithPassword.mockResolvedValueOnce({
      data: { session: null },
      error: { message: 'Invalid login credentials' },
    });
    renderLogin();

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'user@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'wrongpassword' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    const alert = await screen.findByRole('alert');
    // The raw "Invalid login credentials" is replaced with what to do next.
    expect(alert.textContent).toMatch(/do not match/i);
    expect(alert.textContent).toMatch(/Google/);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('surfaces a sign-up error and stays on the sign-up tab', async () => {
    mockEmailSignupOpen = true; // once a mail sender is connected
    mockSupabase.auth.signUp.mockResolvedValueOnce({
      data: { session: null },
      error: { message: 'Password should be at least 6 characters' },
    });
    renderLogin();

    fireEvent.click(screen.getByRole('button', { name: /create one/i }));
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'new-hire@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'short' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/at least 8 characters/i);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /create account/i })).not.toBeNull();
  });

  it('toggles between sign-in and sign-up modes', () => {
    renderLogin();

    expect(screen.getByRole('button', { name: /^sign in$/i })).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /create one/i }));
    // Email sign-up is closed: the way in is Google, and there is no password form.
    expect(screen.getByRole('button', { name: /sign up with google/i })).not.toBeNull();
    expect(screen.queryByRole('button', { name: /create account/i })).toBeNull();
    expect(screen.queryByLabelText(/email address/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(screen.getByLabelText(/email address/i)).not.toBeNull();
    expect(screen.getByRole('button', { name: /sign in with google/i })).not.toBeNull();
  });

  it('toggles to the password form for sign-up once email sign-up is open', () => {
    mockEmailSignupOpen = true;
    renderLogin();
    fireEvent.click(screen.getByRole('button', { name: /create one/i }));
    expect(screen.getByRole('button', { name: /create account/i })).not.toBeNull();
  });
});

describe('Login — emailed sign-in link', () => {
  it('asks for the email first, then sends a link that never creates an account', async () => {
    renderLogin();
    fireEvent.click(screen.getByRole('button', { name: /email me a sign-in link/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/enter your email/i);
    expect(mockSupabase.auth.signInWithOtp).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'person@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /email me a sign-in link/i }));
    await waitFor(() => expect(mockSupabase.auth.signInWithOtp).toHaveBeenCalledTimes(1));
    const args = mockSupabase.auth.signInWithOtp.mock.calls[0][0];
    expect(args.email).toBe('person@example.com');
    expect(args.options.shouldCreateUser).toBe(false);
    expect(args.options.emailRedirectTo).toMatch(/\/onboarding$/);
    expect((await screen.findByRole('status')).textContent).toMatch(/If there is a PlatoVue account for person@example.com/);
  });

  it('does not reveal that no account exists for the address', async () => {
    mockSupabase.auth.signInWithOtp.mockResolvedValue({ error: { message: 'Signups not allowed for otp' } });
    renderLogin();
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'nobody@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /email me a sign-in link/i }));
    expect((await screen.findByRole('status')).textContent).toMatch(/If there is a PlatoVue account/);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('prefills the email from the link it was sent with', () => {
    renderLogin('/login?email=known%40example.com');
    expect(screen.getByLabelText(/email address/i).value).toBe('known@example.com');
  });
});

describe('Login — open sign-up', () => {
  it('opens on "Create account" from the landing page link, and says it is free', () => {
    renderLogin('/login?mode=signup');
    expect(screen.getByRole('heading', { name: /create your platovue account/i })).not.toBeNull();
    expect(screen.getByText(/Free\. No credit card\./)).not.toBeNull();
  });

  it('starts a new account with Google while email sign-up is closed, and points invitees at their link', async () => {
    renderLogin('/login?mode=signup&returnUrl=%2Fsettings');
    expect(screen.queryByLabelText(/email address/i)).toBeNull();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
    const note = screen.getByTestId('signup-google-only');
    expect(note.textContent).toMatch(/New accounts use Google for now\. No Google account\? Google can make one for your work email, no Gmail needed\. Invited by your team\? Open the link in your invite/);
    // Someone on Microsoft 365, or with no Google account, still has a way in.
    const help = screen.getByRole('link', { name: /Google can make one for your work email/ });
    expect(help.getAttribute('href')).toBe('https://support.google.com/accounts/answer/27441');
    expect(help.getAttribute('rel')).toMatch(/noopener/);
    fireEvent.click(screen.getByRole('button', { name: /sign up with google/i }));
    await waitFor(() => expect(mockSupabase.auth.signInWithOAuth).toHaveBeenCalledTimes(1));
    const args = mockSupabase.auth.signInWithOAuth.mock.calls[0][0];
    expect(args.provider).toBe('google');
    expect(args.options.redirectTo).toMatch(/\/onboarding\?returnUrl=%2Fsettings$/);
    expect(mockSupabase.auth.signUp).not.toHaveBeenCalled();
  });

  it('shows the password form on sign-up once email sign-up is open', () => {
    mockEmailSignupOpen = true;
    renderLogin('/login?mode=signup');
    expect(screen.getByRole('button', { name: /create account/i })).not.toBeNull();
    expect(screen.queryByTestId('signup-google-only')).toBeNull();
  });

  it('tells someone whose address already has an account what to do next', async () => {
    mockEmailSignupOpen = true; // once a mail sender is connected
    mockSupabase.auth.signUp.mockResolvedValueOnce({ data: { session: null }, error: { message: 'User already registered' } });
    renderLogin('/login?mode=signup');
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'taken@example.com' } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'password123' } });
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/already exists for this email\. Sign in instead/);
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe('Login — forgotten password', () => {
  it('emails a reset link that comes back to the reset screen, without saying whether the account exists', async () => {
    renderLogin('/login?returnUrl=%2Fsettings');
    fireEvent.click(screen.getByRole('button', { name: /email me a reset link/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/enter your email/i);
    expect(mockSupabase.auth.resetPasswordForEmail).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'person@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /email me a reset link/i }));
    await waitFor(() => expect(mockSupabase.auth.resetPasswordForEmail).toHaveBeenCalledTimes(1));
    const [address, options] = mockSupabase.auth.resetPasswordForEmail.mock.calls[0];
    expect(address).toBe('person@example.com');
    expect(options.redirectTo).toMatch(/\/login\?mode=reset&returnUrl=%2Fsettings$/);
    expect((await screen.findByRole('status')).textContent).toMatch(/If there is a PlatoVue account for person@example.com, a reset link/);
  });

  it('reads an unknown address the same as a sent link', async () => {
    mockSupabase.auth.resetPasswordForEmail.mockResolvedValueOnce({ data: null, error: { message: 'User not found' } });
    renderLogin();
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'nobody@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /email me a reset link/i }));
    expect((await screen.findByRole('status')).textContent).toMatch(/If there is a PlatoVue account/);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('saves a new password from the reset link and continues to onboarding', async () => {
    renderLogin('/login?mode=reset');
    const field = await screen.findByLabelText(/new password/i);
    fireEvent.change(field, { target: { value: 'brand-new-pass' } });
    fireEvent.click(screen.getByRole('button', { name: /save new password/i }));
    await waitFor(() => expect(mockSupabase.auth.updateUser).toHaveBeenCalledWith({ password: 'brand-new-pass' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/onboarding', { replace: true }));
  });

  it('says the link expired when it arrives without a session', async () => {
    mockSupabase.auth.getSession.mockResolvedValueOnce({ data: { session: null } });
    renderLogin('/login?mode=reset');
    expect((await screen.findByRole('alert')).textContent).toMatch(/expired or was already used/);
    expect(screen.queryByLabelText(/new password/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /back to sign in/i }));
    expect(screen.getByRole('button', { name: /^sign in$/i })).not.toBeNull();
  });

  it('keeps the reset screen when saving fails', async () => {
    mockSupabase.auth.updateUser.mockResolvedValueOnce({ data: null, error: { message: 'New password should be different from the old password.' } });
    renderLogin('/login?mode=reset');
    fireEvent.change(await screen.findByLabelText(/new password/i), { target: { value: 'same-old-pass' } });
    fireEvent.click(screen.getByRole('button', { name: /save new password/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/different from the old password/);
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
