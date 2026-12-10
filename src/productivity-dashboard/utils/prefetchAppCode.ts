/**
 * Every code file of the running release, fetched once in idle time.
 *
 * Pages, workers and helpers load on demand from hashed files. A deploy
 * removes the old files, so a tab opened before it reloaded the whole page
 * (lazyWithRetry) the first time it reached anything it had not loaded yet:
 * with several deploys a day, a page refresh in the middle of someone's work.
 * The files are served immutable for a year (vercel.json), so once fetched
 * here they come from the browser's cache for the rest of the tab's life and
 * a deploy can no longer break it; the new release arrives on the next visit.
 *
 * Plain fetches, not <link rel="prefetch">, which Safari ignores. A few files
 * at a time, each when the browser is idle; the public pages' chunks are
 * skipped. It starts as soon as the app shell is up: until it is done, a
 * deploy can still take a page's code away from the tab.
 */

/** Files in flight at once: Safari has no idle callback, so one at a time left the tab exposed for most of a minute. */
export const PREFETCH_CONCURRENCY = 3;

let started = false;

const idle = () => new Promise<void>(resolve => {
  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(() => resolve(), { timeout: 2000 });
  else setTimeout(resolve, 50);
});

export function prefetchAppCode(): void {
  if (started || typeof window === 'undefined' || typeof fetch !== 'function') return;
  started = true;
  // The release this tab is running; absent under the dev server.
  const running = Array.from(document.scripts).map(s => s.src).find(src => /\/static\/js\/main\.[^/]+\.js$/.test(src));
  if (!running) return;
  void (async () => {
    try {
      const res = await fetch('/asset-manifest.json', { cache: 'no-store' });
      if (!res.ok) return;
      const files = (await res.json())?.files as Record<string, unknown> | undefined;
      const main = typeof files?.['main.js'] === 'string' ? files['main.js'] as string : null;
      // A newer release is already out: its files are not this tab's.
      if (!files || !main || !running.endsWith(main)) return;
      const queue = Object.values(files).filter((file): file is string =>
        typeof file === 'string' && /\.(js|css)$/.test(file) && !/landing/i.test(file) && file !== main && file !== files['main.css']);
      const lane = async () => {
        for (let file = queue.shift(); file; file = queue.shift()) {
          await idle();
          try {
            const chunk = await fetch(file, { credentials: 'same-origin' });
            await chunk.arrayBuffer();
          } catch {
            // A file that fails here still loads on demand, as before.
          }
        }
      };
      await Promise.all(Array.from({ length: PREFETCH_CONCURRENCY }, lane));
    } catch {
      // No manifest: pages keep loading on demand.
    }
  })();
}
