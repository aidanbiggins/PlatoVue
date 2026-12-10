/**
 * What Vercel Web Analytics may count (owner, 2026-10-17: measure who finds
 * the site and where they come from). Page views of the public pages and the
 * sign-in page only. Every app page is dropped: its address can carry an
 * invite token, a req id or a person, and none of that leaves the app. The
 * address keeps the sign-in/sign-up mode and campaign tags (utm_*) and loses
 * every other query parameter and the fragment.
 */
import type { BeforeSendEvent } from '@vercel/analytics/react';

/** Paths that are counted. "/" is the landing (and the app's home once signed in). */
export const COUNTED_PATHS: ReadonlySet<string> = new Set(['/', '/about', '/privacy', '/login']);

const KEPT_PARAMS = /^(utm_(source|medium|campaign|term|content)|mode)$/;

export function publicPageEvent(event: BeforeSendEvent): BeforeSendEvent | null {
  let url: URL;
  try {
    url = new URL(event.url);
  } catch {
    return null;
  }
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (!COUNTED_PATHS.has(path)) return null;
  const kept = new URLSearchParams();
  url.searchParams.forEach((value, key) => {
    if (KEPT_PARAMS.test(key)) kept.append(key, value);
  });
  const query = kept.toString();
  return { ...event, url: `${url.origin}${path}${query ? `?${query}` : ''}` };
}
