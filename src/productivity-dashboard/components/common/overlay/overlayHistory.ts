/**
 * Overlay history — Back closes the top sheet before it leaves the page.
 *
 * Android's Back button, the iOS edge swipe and the browser's Back all walk
 * the session history. An overlay that holds no history step is invisible to
 * them, so Back used to change the page underneath an open sheet. Each open
 * overlay therefore adds one step (same URL, a mark in `history.state`):
 *
 * - Back pops that step and the top overlay closes; the page stays put.
 * - Closing an overlay any other way (X, Escape, backdrop, Save) removes its
 *   step again, so no dead Back presses are left behind.
 * - Stacked overlays each hold a step and close top first.
 * - A step no overlay owns any more (left in the forward list by Back, or
 *   under a reloaded page) is skipped, so Back and Forward never do nothing.
 *
 * The router must not notice any of this. Our own traversals and the steps
 * Back spends on an overlay are swallowed before React Router's listener sees
 * them (a capturing listener on window runs first), and the entry we land on
 * is rewritten with the URL the page had on top, so a filter written to the
 * URL while a filter sheet was open survives the sheet closing.
 *
 * Two router calls are adjusted while overlays are open:
 * - A push while an overlay's step is on top replaces that step instead (a
 *   nav sheet link, an evidence action that changes screen). The route takes
 *   the overlay's place, so no orphan step sits under the new screen.
 * - A push or replace made while one of our traversals is still in flight
 *   waits for it. `history.back()` is asynchronous and would otherwise undo a
 *   navigation made in the same moment.
 */

const MARK = '__pvOverlay';

type HistoryState = Record<string, unknown> | null;

interface Entry {
  id: string;
  close: () => void;
  /** Closed while another overlay's step sat above it; removed with that one. */
  dead: boolean;
}

interface Snapshot {
  state: unknown;
  url: string;
}

/** Overlays whose step sits above the page's entry, oldest first. */
const entries: Entry[] = [];
/** Rewrites for the entries our own traversals land on, in order. */
const pending: Snapshot[] = [];
/** History calls waiting for those traversals to land. */
const deferred: Array<() => void> = [];
let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
let installed = false;
let seq = 0;
/**
 * Ids are unique across page loads: after a reload, the step the old page
 * left behind must not share an id with the first overlay the new one opens.
 */
const LOAD = Math.random().toString(36).slice(2, 8);
let nativePush: History['pushState'] = () => {};
let nativeReplace: History['replaceState'] = () => {};
/** The entry the page is on as far as this module knows (updated on every call it sees). */
let current: Snapshot = { state: null, url: '' };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function markOf(state: unknown): string | null {
  return isObject(state) && typeof state[MARK] === 'string' ? (state[MARK] as string) : null;
}

/** React Router's position counter on an entry, when it has one. */
function idxOf(state: unknown): number | null {
  return isObject(state) && typeof state.idx === 'number' ? state.idx : null;
}

function strip(state: unknown): HistoryState {
  if (!isObject(state)) return null;
  if (!(MARK in state)) return state;
  const { [MARK]: _mark, ...rest } = state;
  return rest;
}

function withMark(state: unknown, id: string): Record<string, unknown> {
  return { ...(strip(state) ?? {}), [MARK]: id };
}

function syncCurrent() {
  current = { state: window.history.state, url: window.location.href };
}

function flushDeferred() {
  while (deferred.length && !pending.length) deferred.shift()?.();
}

function armFallback() {
  if (fallbackTimer) clearTimeout(fallbackTimer);
  // A traversal that never reports back (the page was hidden, a test
  // environment without session history) must not hold router calls forever.
  fallbackTimer = setTimeout(() => {
    fallbackTimer = null;
    if (!pending.length) return;
    pending.length = 0;
    flushDeferred();
  }, 1000);
}

/** Go back `steps` entries and rewrite the entry we land on with `restore`. */
function traverseBack(steps: number, restore: Snapshot) {
  if (pending.length) {
    // One traversal at a time: two quick back() calls can coalesce.
    deferred.push(() => traverseBack(steps, restore));
    return;
  }
  pending.push(restore);
  current = restore;
  armFallback();
  window.history.go(-steps);
}

function onPopState(event: PopStateEvent) {
  if (pending.length) {
    // Our own traversal: the router never hears about it.
    const restore = pending.shift() as Snapshot;
    event.stopImmediatePropagation();
    nativeReplace(restore.state, '', restore.url);
    syncCurrent();
    if (!pending.length) {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      fallbackTimer = null;
      flushDeferred();
    }
    return;
  }

  const landed = event.state;
  // A fragment link (#section) makes an entry with no state; walking across
  // one is not a step any overlay owns.
  if (landed === null || landed === undefined) {
    syncCurrent();
    return;
  }
  const id = markOf(landed);
  const at = id ? entries.findIndex(entry => entry.id === id) : -1;

  if (entries.length && at < entries.length - 1) {
    // Back went below one or more open overlays: they take the step instead
    // of the page. Put their steps back first, with the URL the page had on
    // top, then let each close the normal way. An overlay that asks before
    // closing (unsaved changes) keeps its step that way, and one that does
    // close removes it again like any other close.
    event.stopImmediatePropagation();
    const left = current;
    const above = entries.splice(at + 1);
    const live = above.filter(entry => !entry.dead);
    const base = strip(left.state);
    nativeReplace(id && at >= 0 ? withMark(base, id) : base, '', left.url);
    for (const entry of live) nativePush(withMark(base, entry.id), '', left.url);
    entries.push(...live);
    syncCurrent();
    for (const entry of [...live].reverse()) entry.close();
    return;
  }

  const left = current;
  const leftId = markOf(left.state);
  const leftStale = leftId !== null && !entries.some(entry => entry.id === leftId);
  const before = idxOf(left.state);
  const landedIdx = idxOf(landed);
  const sameUrl = window.location.href === left.url;
  syncCurrent();
  // A step no open overlay owns any more looks exactly like the entry under
  // it (same URL, same screen), so landing on one or leaving one for that
  // entry would be a press that changes nothing. Such steps are left behind
  // when Back closes an overlay (its step stays in the forward list), when
  // the page reloads with an overlay open, or when an overlay closes under a
  // fragment link. Each is skipped in the direction of travel.
  if (id && at < 0 && before !== null && landedIdx !== null) {
    if (landedIdx < before) {
      // Back from another screen onto a stale step: the router shows that
      // screen, and the step is skipped so the next Back is not a dead press.
      traverseBack(1, { state: strip(landed), url: window.location.href });
      return;
    }
    if (sameUrl) {
      // Forward onto a stale step: carry on forward. With nothing beyond it
      // the browser stays here, and the next Back steps off it below.
      event.stopImmediatePropagation();
      window.history.go(1);
      return;
    }
  }
  if (leftStale && !id && sameUrl && before !== null && landedIdx !== null && landedIdx <= before) {
    // Back off a stale step onto the identical entry under it (the step a
    // reload or a Forward left us on): keep going, so this Back reaches the
    // screen before, and let the router hear that one.
    event.stopImmediatePropagation();
    window.history.back();
  }
}

function install() {
  if (installed || typeof window === 'undefined' || !window.history) return;
  installed = true;
  const history = window.history;
  nativePush = history.pushState.bind(history);
  nativeReplace = history.replaceState.bind(history);
  syncCurrent();

  history.pushState = function pushState(data: unknown, unused: string, url?: string | URL | null) {
    if (pending.length) {
      deferred.push(() => history.pushState(data, unused, url));
      return;
    }
    const top = entries[entries.length - 1];
    if (top && markOf(history.state) === top.id) {
      // A route change from on top of an overlay takes the overlay's step.
      entries.pop();
      while (entries.length && entries[entries.length - 1].dead) entries.pop();
      nativeReplace(data, unused, url);
    } else {
      nativePush(data, unused, url);
    }
    syncCurrent();
  };

  history.replaceState = function replaceState(data: unknown, unused: string, url?: string | URL | null) {
    if (pending.length) {
      deferred.push(() => history.replaceState(data, unused, url));
      return;
    }
    // The router rewrites the URL in place (filters, tabs). An overlay's step
    // keeps its mark so Back still finds it.
    const mark = markOf(history.state);
    nativeReplace(mark && !markOf(data) ? withMark(data, mark) : data, unused, url);
    syncCurrent();
  };

  window.addEventListener('popstate', onPopState, true);
}

/**
 * Give an open overlay a history step. Returns the function that removes it
 * when the overlay closes by any route other than Back. `close` runs when Back
 * spends the step.
 */
export function pushOverlayEntry(close: () => void): () => void {
  if (typeof window === 'undefined' || !window.history) return () => {};
  install();
  seq += 1;
  const id = `overlay-${LOAD}-${seq}`;
  let phase: 'waiting' | 'open' | 'closed' = 'waiting';

  const push = () => {
    if (phase !== 'waiting') return;
    phase = 'open';
    nativePush(withMark(window.history.state, id), '');
    syncCurrent();
    entries.push({ id, close, dead: false });
  };
  if (pending.length) deferred.push(push);
  else push();

  return () => {
    if (phase !== 'open') {
      phase = 'closed';
      return;
    }
    phase = 'closed';
    const index = entries.findIndex(entry => entry.id === id);
    // Gone already: Back spent it, or a route change took its place.
    if (index < 0) return;
    if (index < entries.length - 1) {
      entries[index].dead = true;
      return;
    }
    // Our step must really be on top. A fragment link above it means it is
    // not, and going back would land somewhere else.
    if (!pending.length && markOf(window.history.state) !== id) {
      entries.splice(index, 1);
      return;
    }
    let steps = 1;
    entries.pop();
    while (entries.length && entries[entries.length - 1].dead) {
      entries.pop();
      steps += 1;
    }
    const below = entries[entries.length - 1];
    const base = strip(current.state);
    traverseBack(steps, { state: below ? withMark(base, below.id) : base, url: current.url });
  };
}

// Installed when the app loads, not on the first overlay, so a page reloaded
// on top of an overlay's step knows where it stands before Back is pressed.
install();

/** True when none of our own traversals is in flight (exported for tests). */
export function isOverlayHistoryIdle(): boolean {
  return pending.length === 0 && deferred.length === 0;
}

/** Number of overlays holding a history step (exported for tests). */
export function getOverlayHistoryDepth(): number {
  return entries.filter(entry => !entry.dead).length;
}
