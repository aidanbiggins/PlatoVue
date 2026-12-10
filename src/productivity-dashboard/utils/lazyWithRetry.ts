import { lazy } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';

/**
 * Chunk-load recovery for code-split routes.
 *
 * We deploy many times a day. A tab that was opened before a deploy still holds
 * the old `index.html`, so when it lazily navigates it asks for a hashed chunk
 * (`/static/js/482.eec99710.chunk.js`) that no longer exists on the CDN. The
 * dynamic import rejects with a `ChunkLoadError` and the tab is stuck — a
 * re-render cannot help, because the file is gone.
 *
 * The fix is to reload the page once so the browser fetches the new
 * `index.html` (and therefore the new chunk names). The reload is guarded by a
 * `sessionStorage` flag per chunk key so a genuinely broken deploy shows an
 * error instead of reload-looping. The flag is cleared as soon as that chunk
 * loads successfully.
 */

const FLAG_PREFIX = 'platovue.chunkReload.';

/**
 * Whether this document came from a chunk-error reload, read once when the app
 * code first runs, before any chunk loads and clears its flag. Feeds the
 * `page_reloaded` event, which tells a deploy reload from a tab the browser dropped.
 */
export const chunkReloadAtBoot: boolean = (() => {
  try {
    for (let index = 0; index < window.sessionStorage.length; index++) {
      if (window.sessionStorage.key(index)?.startsWith(FLAG_PREFIX)) return true;
    }
  } catch {
    /* storage unavailable */
  }
  return false;
})();

/**
 * Messages browsers/webpack use when a code-split asset cannot be fetched.
 * `Importing a module script failed` is Safari's wording — the phone case that
 * surfaced this bug.
 */
const CHUNK_ERROR_MESSAGE =
  /Loading chunk|Loading CSS chunk|Failed to fetch dynamically imported module|Importing a module script failed/i;

/** True when `error` is a missing/failed code-split asset, not an app crash. */
export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const candidate = error as { name?: unknown; code?: unknown; message?: unknown };
  if (candidate.name === 'ChunkLoadError') return true;
  if (candidate.code === 'CSS_CHUNK_LOAD_FAILED') return true;
  return typeof candidate.message === 'string' && CHUNK_ERROR_MESSAGE.test(candidate.message);
}

/** sessionStorage throws in some privacy modes — never let that break loading. */
function hasReloadedFor(key: string): boolean {
  try {
    return window.sessionStorage.getItem(FLAG_PREFIX + key) !== null;
  } catch {
    return false;
  }
}

function markReloadedFor(key: string): void {
  try {
    window.sessionStorage.setItem(FLAG_PREFIX + key, String(Date.now()));
  } catch {
    /* storage unavailable — the reload still happens, it just is not guarded */
  }
}

/** Clears the guard so a later deploy can trigger a fresh reload. */
export function clearChunkReloadFlag(key: string): void {
  try {
    window.sessionStorage.removeItem(FLAG_PREFIX + key);
  } catch {
    /* ignore */
  }
}

/**
 * Reloads the page once per `key` per tab session.
 *
 * @returns true when a reload was triggered, false when the guard blocked it
 *          (the caller should then surface "reload to get the latest version").
 */
export function reloadForChunkError(key: string): boolean {
  if (hasReloadedFor(key)) return false;
  markReloadedFor(key);
  try {
    window.location.reload();
  } catch {
    return false;
  }
  return true;
}

/**
 * Runs a dynamic import, reloading once on a chunk-load failure.
 * Exported separately from `lazyWithRetry` so it can be unit tested and reused
 * by non-component dynamic imports.
 */
export function loadWithChunkRetry<T>(importer: () => Promise<T>, key: string): Promise<T> {
  return importer().then(
    (loaded) => {
      clearChunkReloadFlag(key);
      return loaded;
    },
    (error) => {
      if (isChunkLoadError(error) && reloadForChunkError(key)) {
        // The document is being replaced. Never settling keeps the Suspense
        // fallback on screen instead of flashing an error boundary first.
        return new Promise<T>(() => {});
      }
      throw error;
    }
  );
}

/**
 * `React.lazy` with stale-deploy recovery.
 *
 * @param importer the dynamic import, exactly as passed to `React.lazy`
 * @param key      stable id for this chunk. For tab-level routes use the same
 *                 string as the `TabErrorBoundary` `tabKey` so both paths share
 *                 one guard and cannot reload twice for the same failure.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  key: string
): LazyExoticComponent<T> {
  return lazy(() => loadWithChunkRetry(importer, key));
}

/**
 * Derives a stable guard key from a failed script URL, e.g.
 * `https://app.platovue.com/static/js/482.eec99710.chunk.js` -> `script.482.eec99710.chunk.js`.
 * Keying on the hashed filename means a *new* broken deploy can still reload
 * once, while the *same* broken file never reloads twice.
 */
export function chunkKeyFromScriptSrc(src: string): string {
  const withoutQuery = src.split('?')[0];
  const file = withoutQuery.slice(withoutQuery.lastIndexOf('/') + 1);
  return `script.${file || 'unknown'}`;
}

/**
 * Global fallback for chunk fetches that never reach a `React.lazy` boundary
 * (webpack prefetch/preload tags, script tags injected by the runtime).
 * CRA/webpack has no `vite:preloadError`; resource errors surface as `error`
 * events on the `<script>` element, which do not bubble — hence capture phase.
 */
export function installChunkErrorListener(target: Window = window): () => void {
  const onError = (event: Event) => {
    const element = event.target as HTMLScriptElement | null;
    if (!element || element === (target as unknown as EventTarget)) return;
    if (element.tagName !== 'SCRIPT') return;
    const src = element.src || '';
    if (!src.includes('/static/js/')) return;
    reloadForChunkError(chunkKeyFromScriptSrc(src));
  };

  target.addEventListener('error', onError, true);
  return () => target.removeEventListener('error', onError, true);
}
