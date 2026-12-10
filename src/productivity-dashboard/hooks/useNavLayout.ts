/**
 * The signed-in person's sidebar arrangement (services/navLayout.ts), one
 * copy shared by everything that reads it: the sidebar, its editor and the
 * phone's page strips.
 *
 * The server orders the saves (save_nav_layout, migration 091): each saved
 * arrangement has a revision, and a save lands only on top of the revision
 * it was based on. No device clock decides anything. So:
 * - this browser keeps its copy with the revision it came from, and whether
 *   it holds an edit the server has not taken yet;
 * - a device with nothing of its own takes whatever the server has;
 * - an edit is saved a beat later, on top of the revision it was made on; if
 *   the arrangement was changed elsewhere since (another device, another
 *   tab, or a server copy this device had not read yet), the server's wins,
 *   so no device ever overwrites an arrangement it never saw;
 * - only a newer revision replaces this copy, so a slow read cannot undo a
 *   save that has already landed; a read that fails changes nothing;
 * - other tabs of this browser follow at once; other devices on coming back
 *   to the page (and whenever the editor opens).
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import { readUserPreferences, saveNavLayout } from '../services/userPreferencesService';
import { defaultNavLayout, normalizeNavLayout, type NavCatalog, type NavLayout } from '../services/navLayout';

const SAVE_DELAY_MS = 600;
/** How often coming back to the page may look for a change from another device. */
const RECHECK_MS = 30_000;

/** This browser's copy: the arrangement, the server revision it is based on, and whether it holds an unsaved edit. */
interface Copy { layout: NavLayout; rev: number; dirty: boolean }

const storageKey = (userId: string) => `platovue_nav:${userId}`;
const revOf = (value: unknown) => {
  const rev = (value as { rev?: unknown } | null | undefined)?.rev;
  return typeof rev === 'number' && Number.isFinite(rev) ? rev : 0;
};

function readLocal(userId: string | null, catalog: NavCatalog): Copy | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { layout?: unknown; rev?: unknown; dirty?: unknown };
    return { layout: normalizeNavLayout(parsed.layout, catalog), rev: revOf(parsed), dirty: parsed.dirty === true };
  } catch {
    return null;
  }
}

function writeLocal(userId: string | null, copy: Copy) {
  if (!userId) return;
  try { localStorage.setItem(storageKey(userId), JSON.stringify(copy)); } catch { /* private mode: the server copy still holds it */ }
}

// ---- The one copy ------------------------------------------------------------

const listeners = new Set<() => void>();
let store: { userId: string | null; copy: Copy } | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saving = false;
let lastCheck = 0;
let accessToken: string | null = null;
let lastCatalog: NavCatalog | null = null;

const emit = () => listeners.forEach(listener => listener());

/** The copy for this person, read from this browser the first time (the default, at revision 0, when there is none). */
function current(userId: string | null, catalog: NavCatalog): Copy {
  if (!store || store.userId !== userId) {
    store = { userId, copy: readLocal(userId, catalog) ?? { layout: defaultNavLayout(catalog, new Date(0)), rev: 0, dirty: false } };
    lastCheck = 0;
  }
  return store.copy;
}

function put(userId: string | null, copy: Copy) {
  store = { userId, copy };
  writeLocal(userId, copy);
  emit();
}

/**
 * Sends this browser's unsaved edit, on top of the revision it was made on.
 * A refusal means the arrangement changed elsewhere since: the server's wins.
 */
async function push(userId: string | null, catalog: NavCatalog): Promise<void> {
  if (!store || store.userId !== userId || !store.copy.dirty || saving) return;
  const sent = store.copy;
  saving = true;
  const result = await saveNavLayout(sent.layout, sent.rev);
  saving = false;
  if (!store || store.userId !== userId) return;
  if (!result) return; // Offline or refused by the server: it stays unsaved and is tried again later.
  const latest = store.copy;
  if (result.saved) {
    // An edit made while this one was on its way is still unsaved, now on top of the new revision.
    put(userId, { layout: latest.layout, rev: result.rev, dirty: latest.layout !== sent.layout });
    if (latest.layout !== sent.layout) saveSoon(userId, catalog);
    return;
  }
  put(userId, { layout: normalizeNavLayout(result.layout, catalog), rev: result.rev, dirty: false });
}

function saveSoon(userId: string | null, catalog: NavCatalog) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void push(userId, catalog);
  }, SAVE_DELAY_MS);
}

/** Catch up with the server's copy. */
export async function checkNavLayout(userId: string | null, catalog: NavCatalog) {
  if (!userId) return;
  lastCheck = Date.now();
  lastCatalog = catalog;
  const { ok, prefs } = await readUserPreferences();
  // A failed read says nothing; an edit on its way up is not second-guessed.
  if (!ok || !store || store.userId !== userId || saveTimer || saving) return;
  if (store.copy.dirty) {
    await push(userId, catalog);
    return;
  }
  // Only a newer revision: a read that left before a save landed is older than it.
  if (prefs.nav_layout && revOf(prefs.nav_layout) > store.copy.rev) {
    put(userId, { layout: normalizeNavLayout(prefs.nav_layout, catalog), rev: revOf(prefs.nav_layout), dirty: false });
  }
}
const check = checkNavLayout;

/**
 * The page is going away with an edit not yet sent: send it now, as one
 * request that outlives the page. Its answer is never read; the copy stays
 * marked unsaved, and the next visit settles it against the server.
 */
function flushOnUnload() {
  if (!saveTimer || !store?.copy.dirty) return;
  const url = process.env.REACT_APP_SUPABASE_URL;
  const key = process.env.REACT_APP_SUPABASE_ANON_KEY;
  if (!url || !key || !accessToken) return; // The pending save stays; the next visit sends it.
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    void fetch(`${url}/rest/v1/rpc/save_nav_layout`, {
      method: 'POST',
      keepalive: true,
      headers: { apikey: key, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_layout: store.copy.layout, p_base_rev: store.copy.rev }),
    }).catch(() => undefined);
  } catch { /* the next visit sends it */ }
}

/** A tab going to the background (a phone switching apps) is still alive: save the normal way, now. */
function saveNowOnHide() {
  if (document.visibilityState !== 'hidden' || !saveTimer || !store || !lastCatalog) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  void push(store.userId, lastCatalog);
}

/** Another tab of this browser saved: follow it when it is newer. */
function followOtherTab(event: StorageEvent) {
  if (!store?.userId || event.key !== storageKey(store.userId) || !event.newValue || !lastCatalog) return;
  try {
    const parsed = JSON.parse(event.newValue) as { layout?: unknown; rev?: unknown; dirty?: unknown };
    if (revOf(parsed) > store.copy.rev && !store.copy.dirty) {
      store = { userId: store.userId, copy: { layout: normalizeNavLayout(parsed.layout, lastCatalog), rev: revOf(parsed), dirty: false } };
      emit();
    }
  } catch { /* not ours to read */ }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushOnUnload);
  document.addEventListener('visibilitychange', saveNowOnHide);
  window.addEventListener('storage', followOtherTab);
  // The keepalive send needs the current access token without an await.
  supabase?.auth.getSession().then(({ data }) => { accessToken = data.session?.access_token ?? null; }).catch(() => undefined);
  supabase?.auth.onAuthStateChange((_event, session) => { accessToken = session?.access_token ?? null; });
}

/** Tests only: forget the shared copy. */
export function resetNavLayoutStoreForTests() {
  if (saveTimer) clearTimeout(saveTimer);
  store = null;
  saveTimer = null;
  saving = false;
  lastCheck = 0;
  accessToken = null;
  listeners.clear();
}

// ---- The hook ------------------------------------------------------------------

export function useNavLayout(catalog: NavCatalog): { layout: NavLayout; setLayout: (next: NavLayout) => void; reset: () => void; refresh: () => void } {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const subscribe = useCallback((listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  lastCatalog = catalog;
  const layout = useSyncExternalStore(subscribe, () => current(userId, catalog).layout);

  // Once per person (however many readers mount), then again on coming back.
  useEffect(() => {
    if (Date.now() - lastCheck > RECHECK_MS) void check(userId, catalog);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastCheck > RECHECK_MS) void check(userId, catalog);
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [userId, catalog]);

  const setLayout = useCallback((next: NavLayout) => {
    const copy = current(userId, catalog);
    put(userId, { layout: next, rev: copy.rev, dirty: true });
    saveSoon(userId, catalog);
  }, [userId, catalog]);

  const reset = useCallback(() => setLayout(defaultNavLayout(catalog)), [setLayout, catalog]);
  // Before editing: catch up with the server, so an edit is made on the latest arrangement.
  const refresh = useCallback(() => { void check(userId, catalog); }, [userId, catalog]);

  return { layout, setLayout, reset, refresh };
}
