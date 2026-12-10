// Which ways a stranger can create an account, read from the project's public
// Auth settings: email opens only once addresses are confirmed by an emailed
// link, and anything unreadable means Google only.
import { GOOGLE_ONLY, signupDoorsFrom, signupDoorsLine } from '../signupDoors';

const settings = (over: Record<string, unknown> = {}) => ({
  external: { google: true, email: true, azure: false },
  disable_signup: false,
  mailer_autoconfirm: true,
  ...over,
});

describe('signupDoorsFrom', () => {
  it('is Google only while sign-ups are auto-confirmed (production today)', () => {
    expect(signupDoorsFrom(settings())).toEqual({ google: true, email: false });
  });

  it('opens email once addresses are confirmed by an emailed link', () => {
    expect(signupDoorsFrom(settings({ mailer_autoconfirm: false }))).toEqual({ google: true, email: true });
  });

  it('keeps email closed when the email provider is off', () => {
    expect(signupDoorsFrom(settings({ mailer_autoconfirm: false, external: { google: true, email: false } }))).toEqual({ google: true, email: false });
  });

  it('opens nothing when sign-ups are disabled', () => {
    expect(signupDoorsFrom(settings({ disable_signup: true, mailer_autoconfirm: false }))).toEqual({ google: false, email: false });
  });

  it('reads anything else as Google only', () => {
    for (const body of [null, undefined, 'nope', 42, {}, { external: null }, { mailer_autoconfirm: false }]) {
      expect(signupDoorsFrom(body)).toEqual(GOOGLE_ONLY);
    }
  });
});

describe('signupDoorsLine', () => {
  it('tells a visitor before they click that a new account starts with Google', () => {
    expect(signupDoorsLine(GOOGLE_ONLY)).toBe('Create your account with Google.');
  });

  it('names every open door', () => {
    expect(signupDoorsLine({ google: true, email: true })).toBe('Create your account with Google or your email.');
    expect(signupDoorsLine({ google: false, email: true })).toBe('Create your account with your email.');
    expect(signupDoorsLine({ google: false, email: false })).toBe('New accounts are paused for now.');
  });
});

describe('loadSignupDoors', () => {
  const env = { ...process.env };
  const realFetch = globalThis.fetch;

  afterEach(() => {
    process.env = { ...env };
    globalThis.fetch = realFetch;
  });

  function load() {
    let mod: typeof import('../signupDoors') | undefined;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      mod = require('../signupDoors');
    });
    return mod!;
  }

  it('asks /auth/v1/settings with the anon key once per page load', async () => {
    process.env.REACT_APP_SUPABASE_URL = 'https://project.supabase.test/';
    process.env.REACT_APP_SUPABASE_ANON_KEY = 'anon-key';
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => settings({ mailer_autoconfirm: false }) });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const { loadSignupDoors } = load();
    expect(await loadSignupDoors()).toEqual({ google: true, email: true });
    expect(await loadSignupDoors()).toEqual({ google: true, email: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://project.supabase.test/auth/v1/settings', { headers: { apikey: 'anon-key' } });
  });

  it('answers Google only when the read fails, and tries again next time', async () => {
    process.env.REACT_APP_SUPABASE_URL = 'https://project.supabase.test';
    process.env.REACT_APP_SUPABASE_ANON_KEY = 'anon-key';
    const fetchMock = jest.fn()
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: true, json: async () => settings({ mailer_autoconfirm: false }) });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const { loadSignupDoors } = load();
    expect(await loadSignupDoors()).toEqual(GOOGLE_ONLY);
    expect(await loadSignupDoors()).toEqual(GOOGLE_ONLY);
    expect(await loadSignupDoors()).toEqual({ google: true, email: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('answers Google only without Supabase configured, and asks nobody', async () => {
    delete process.env.REACT_APP_SUPABASE_URL;
    const fetchMock = jest.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const { loadSignupDoors } = load();
    expect(await loadSignupDoors()).toEqual(GOOGLE_ONLY);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
