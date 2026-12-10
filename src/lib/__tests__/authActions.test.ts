// The sign-up rules the client shares with migration 107's Before User Created
// hook: an invitee's sign-up carries their invite token so the hook can admit
// it (whether strangers may use email is src/lib/signupDoors.ts).

const mockAuth = {
  signUp: jest.fn(),
  signInWithOtp: jest.fn(),
  signInWithPassword: jest.fn(),
};
jest.mock('../supabase', () => ({ supabase: { auth: mockAuth } }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const actions = require('../authActions') as typeof import('../authActions');

beforeEach(() => {
  mockAuth.signUp.mockReset().mockResolvedValue({ data: { session: { user: { id: 'u1' } } }, error: null });
  mockAuth.signInWithOtp.mockReset().mockResolvedValue({ error: null });
  mockAuth.signInWithPassword.mockReset().mockResolvedValue({ error: null });
});

describe('authActions sign-up rules', () => {
  it('asks for 8-character passwords', () => {
    expect(actions.PASSWORD_MIN_LENGTH).toBe(8);
  });

  it('sends the invite token with an invitee password sign-up, and nothing extra without one', async () => {
    await actions.createAccountWithPassword('new.hire@contoso.test', 'long-enough', 'tok-1');
    expect(mockAuth.signUp).toHaveBeenLastCalledWith({ email: 'new.hire@contoso.test', password: 'long-enough', options: { data: { invite_token: 'tok-1' } } });
    await actions.createAccountWithPassword('someone@new.test', 'long-enough');
    expect(mockAuth.signUp).toHaveBeenLastCalledWith({ email: 'someone@new.test', password: 'long-enough' });
  });

  it('sends the confirmation link back to a path on this site', async () => {
    await actions.createAccountWithPassword('someone@new.test', 'long-enough', undefined, '/onboarding');
    expect(mockAuth.signUp).toHaveBeenLastCalledWith({ email: 'someone@new.test', password: 'long-enough', options: { emailRedirectTo: `${window.location.origin}/onboarding` } });
    await actions.createAccountWithPassword('new.hire@contoso.test', 'long-enough', 'tok-1', 'https://evil.test/');
    expect(mockAuth.signUp).toHaveBeenLastCalledWith({ email: 'new.hire@contoso.test', password: 'long-enough', options: { data: { invite_token: 'tok-1' }, emailRedirectTo: `${window.location.origin}/` } });
  });

  it('says what to do when an account has not confirmed its address yet', async () => {
    mockAuth.signInWithPassword.mockResolvedValueOnce({ error: { status: 400, code: 'email_not_confirmed', message: 'Email not confirmed' } });
    const result = await actions.signInWithPassword('someone@new.test', 'long-enough');
    expect(!result.ok && result.message).toMatch(/Confirm your email first/);
  });

  it('sends the invite token only with a link that may create the account', async () => {
    await actions.emailSignInLink('new.hire@contoso.test', '/invite/tok-1', true, 'tok-1');
    expect(mockAuth.signInWithOtp.mock.calls[0][0].options).toEqual(expect.objectContaining({ shouldCreateUser: true, data: { invite_token: 'tok-1' } }));
    await actions.emailSignInLink('member@contoso.test', '/onboarding', false, 'tok-1');
    expect(mockAuth.signInWithOtp.mock.calls[1][0].options.data).toBeUndefined();
    expect(mockAuth.signInWithOtp.mock.calls[1][0].options.shouldCreateUser).toBe(false);
  });

  it('says what to do when the hook refuses a sign-up', async () => {
    mockAuth.signUp.mockResolvedValueOnce({ data: { session: null }, error: { status: 403, message: 'New PlatoVue accounts are created with Google for now. Use Sign up with Google, or open the invite link your team sent you.' } });
    const result = await actions.createAccountWithPassword('victim@company.test', 'long-enough');
    expect(result).toEqual({ ok: false, message: actions.GOOGLE_SIGNUP_ONLY_MESSAGE });
    mockAuth.signInWithOtp.mockResolvedValueOnce({ error: { status: 500, message: 'Error running hook URI: pg-functions://postgres/public/hook_before_user_created' } });
    const link = await actions.emailSignInLink('victim@company.test', '/invite/x', true, 'x');
    expect(link).toEqual({ ok: false, message: actions.GOOGLE_SIGNUP_ONLY_MESSAGE });
  });

  it('names the password rule when the server finds a password weak', async () => {
    mockAuth.signUp.mockResolvedValueOnce({ data: { session: null }, error: { code: 'weak_password', message: 'Password is known to be weak and easy to guess, please choose a different one.' } });
    const result = await actions.createAccountWithPassword('new.hire@contoso.test', 'password', 'tok-1');
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toMatch(/at least 8 characters, and not one that has appeared in a data breach/);
  });
});
