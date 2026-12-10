/**
 * Which ways a stranger can create a PlatoVue account, read from the
 * project's public Auth settings (GET /auth/v1/settings; the anon key that
 * ships in the page is the only credential). The login page and the landing
 * both read it, so they say what is true and change by themselves, without a
 * deploy, when the Auth settings change.
 *
 * Email sign-up (a password or an emailed link) is open only when the
 * project confirms each new address by an emailed link (mailer_autoconfirm
 * off, which needs a mail sender). While Supabase auto-confirms, anyone could
 * register an address they do not own, so the Before User Created hook
 * (migration 107) refuses those sign-ups on the server, and the pages offer
 * Google. `node scripts/self-serve-release-check.js --open-email-signup` makes
 * the switch. Anything unread or unreadable answers Google only, today's
 * truth and the safe reading.
 *
 * The self-serve and landing-v2 branches carry this file byte for byte.
 */
import { useEffect, useState } from 'react';

export interface SignupDoors {
  /** Sign up with Google. */
  google: boolean;
  /** Sign up with an email address: a password, or an emailed link. */
  email: boolean;
}

export const GOOGLE_ONLY: SignupDoors = { google: true, email: false };

/** The doors a /auth/v1/settings body opens. */
export function signupDoorsFrom(settings: unknown): SignupDoors {
  if (!settings || typeof settings !== 'object') return GOOGLE_ONLY;
  const s = settings as { external?: unknown; disable_signup?: unknown; mailer_autoconfirm?: unknown };
  if (!s.external || typeof s.external !== 'object') return GOOGLE_ONLY;
  const external = s.external as Record<string, unknown>;
  if (s.disable_signup === true) return { google: false, email: false };
  return {
    google: external.google === true,
    email: external.email === true && s.mailer_autoconfirm === false,
  };
}

/** The landing's line beside "Get started free": how a new account is made. */
export function signupDoorsLine(doors: SignupDoors): string {
  if (doors.google && doors.email) return 'Create your account with Google or your email.';
  if (doors.email) return 'Create your account with your email.';
  if (doors.google) return 'Create your account with Google.';
  return 'New accounts are paused for now.';
}

let pending: Promise<SignupDoors> | null = null;

/** Reads the settings once per page load; a failed read is retried on the next call. */
export function loadSignupDoors(): Promise<SignupDoors> {
  if (pending) return pending;
  const url = process.env.REACT_APP_SUPABASE_URL;
  const key = process.env.REACT_APP_SUPABASE_ANON_KEY;
  const doFetch = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null;
  if (!url || !key || !doFetch) return Promise.resolve(GOOGLE_ONLY);
  const request = doFetch(`${url.replace(/\/+$/, '')}/auth/v1/settings`, { headers: { apikey: key } })
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
    .then(signupDoorsFrom)
    .catch(() => {
      pending = null;
      return GOOGLE_ONLY;
    });
  pending = request;
  return request;
}

/** The doors, Google only until the settings are read. */
export function useSignupDoors(): SignupDoors {
  const [doors, setDoors] = useState<SignupDoors>(GOOGLE_ONLY);
  useEffect(() => {
    let live = true;
    loadSignupDoors().then((next) => {
      if (live) setDoors(next);
    });
    return () => {
      live = false;
    };
  }, []);
  return doors;
}
