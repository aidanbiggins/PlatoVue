// The Back button of a page of one thing (a role, a hiring manager, a
// candidate). When there is a history, Back is one step back in it, so the
// page that opened this one comes back as it was (its own Back, its scroll):
// pushing the opener's address again would add a new entry, and two pages that
// open each other would then send Back forward and around forever. The opener
// that named itself in the router state ({ from, fromLabel }, as EntityLink
// and the role links pass it) only names the button. A fresh tab opened on
// the address has no history: Back goes to the opener's address when it was
// named, else the page's own fallback. "Has a history" is the router's own
// entry index (history.state.idx, 0 on the tab's first PlatoVue page): a
// replace (an old ?hm= link redirected, the filters written into the
// address) gives a fresh tab a new key, and stepping back from there would
// leave the app.

/** Where a page was opened from, when the opener said so: `from` is a pathname plus search. */
export interface EntityPageFrom { from: string; fromLabel: string }

export function entityBackTarget(state: unknown, locationKey: string, fallback: { label: string; to: string }): { label: string; to: string | -1 } {
  const from = state && typeof state === 'object' ? state as Partial<EntityPageFrom> : null;
  const opener = from && typeof from.from === 'string' && from.from && typeof from.fromLabel === 'string' && from.fromLabel ? { label: `Back to ${from.fromLabel}`, to: from.from } : null;
  if (hasInAppHistory(locationKey)) return { label: opener?.label ?? 'Back', to: -1 };
  return opener ?? fallback;
}

/** True when one step back stays inside the app. Outside a browser router (tests, MemoryRouter) the location key stands in. */
export function hasInAppHistory(locationKey: string): boolean {
  const idx = typeof window === 'undefined' ? undefined : (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === 'number' ? idx > 0 : locationKey !== 'default';
}
