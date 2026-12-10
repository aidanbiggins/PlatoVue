/**
 * useSheetMode — true when overlays should open as bottom sheets.
 *
 * A phone held upright (narrower than the `md` breakpoint) or on its side (a
 * touch screen less than 500px tall). Everything else, tablets and desktops,
 * keeps the side panel and the centred modal exactly as they were.
 *
 * Read synchronously on the first render so a sheet never flashes in as a
 * side panel first.
 */

import { useSyncExternalStore } from 'react';

export const SHEET_MEDIA_QUERY = '(max-width: 767.98px), (pointer: coarse) and (max-height: 500px)';

/**
 * A screen too short for pinned chrome above a list: a phone on its side.
 * The same 500px line the sheet query uses for a sideways phone.
 */
export const SHORT_SCREEN_QUERY = '(max-height: 500px)';

function media(query: string = SHEET_MEDIA_QUERY): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  try {
    return window.matchMedia(query);
  } catch {
    return null;
  }
}

function subscribeTo(query: string) {
  return (onChange: () => void): (() => void) => {
    const list = media(query);
    if (!list) return () => {};
    if (typeof list.addEventListener === 'function') {
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    }
    // Safari < 14 only has the deprecated listener API.
    list.addListener?.(onChange);
    return () => list.removeListener?.(onChange);
  };
}

const subscribeSheet = subscribeTo(SHEET_MEDIA_QUERY);
const subscribeShort = subscribeTo(SHORT_SCREEN_QUERY);

export function isSheetMode(): boolean {
  return media()?.matches ?? false;
}

function isShortScreen(): boolean {
  return media(SHORT_SCREEN_QUERY)?.matches ?? false;
}

export function useSheetMode(): boolean {
  return useSyncExternalStore(subscribeSheet, isSheetMode, () => false);
}

/** True on a screen under 500px tall (a phone held sideways). */
export function useShortScreen(): boolean {
  return useSyncExternalStore(subscribeShort, isShortScreen, () => false);
}

export default useSheetMode;
