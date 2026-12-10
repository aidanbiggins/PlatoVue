/**
 * Playwright E2E: Worker loading + UI responsiveness
 *
 * Verifies that:
 * 1. Worker chunk JS files are served with correct MIME type (not video/mp2t)
 * 2. Workers instantiate without errors in the production build
 * 3. Worker execution does not block the main thread (no long tasks >50ms)
 * 4. "Loading..." state clears within 5s budget (not stuck)
 * 5. Page load has no catastrophic long tasks (>2s)
 *
 * Run: npx playwright test
 * Requires: production build served on port 3099 (playwright.config.ts handles this)
 */

import { test, expect } from '@playwright/test';

// ── Helper: resolve worker chunk URLs from asset manifest ──────────

async function getWorkerChunkUrls(page: any): Promise<{ chunkId: string; path: string }[]> {
  const manifestResp = await page.request.get('/asset-manifest.json');
  const manifest = await manifestResp.json();
  const files: Record<string, string> = manifest.files;

  const mainJsPath = files['main.js'];
  const mainResp = await page.request.get(mainJsPath);
  const mainText = await mainResp.text();

  // Extract chunk IDs from Worker constructor patterns: new Worker(new URL(n.p+n.u(888)...))
  const workerChunkIds = [...new Set(
    [...mainText.matchAll(/new Worker\(new URL\(\w+\.p\+\w+\.u\((\d+)\)/g)].map(m => m[1])
  )];

  return workerChunkIds.map(chunkId => {
    const key = Object.keys(files).find(k => k.startsWith(`static/js/${chunkId}.`) && k.endsWith('.chunk.js'));
    return { chunkId, path: key ? files[key] : '' };
  }).filter(c => c.path);
}

// ── Worker chunk MIME type ─────────────────────────────────────────

test.describe('Worker chunks served correctly', () => {
  test('worker JS chunks return application/javascript MIME type', async ({ page }) => {
    const chunks = await getWorkerChunkUrls(page);
    expect(chunks.length).toBeGreaterThan(0);

    for (const { chunkId, path } of chunks) {
      const resp = await page.request.get(path);
      expect(resp.status()).toBe(200);

      const contentType = resp.headers()['content-type'] || '';
      // Must be JavaScript, NOT video/mp2t (the bug in CRA dev server)
      expect(contentType).toMatch(/javascript/);
      expect(contentType).not.toContain('video/mp2t');
    }
  });
});

// ── Worker instantiation ───────────────────────────────────────────

test.describe('Workers instantiate without errors', () => {
  test('all worker chunks load successfully in the browser', async ({ page }) => {
    await page.goto('/');

    const chunks = await getWorkerChunkUrls(page);
    expect(chunks.length).toBeGreaterThan(0);

    for (const { path } of chunks) {
      const workerOk = await page.evaluate(async (url: string) => {
        return new Promise<boolean>((resolve) => {
          try {
            const w = new Worker(url);
            const timeout = setTimeout(() => { w.terminate(); resolve(true); }, 1000);
            w.onerror = () => { clearTimeout(timeout); w.terminate(); resolve(false); };
          } catch { resolve(false); }
        });
      }, path);

      expect(workerOk).toBe(true);
    }
  });

  test('no MIME-type errors in console during Worker creation', async ({ page }) => {
    const mimeErrors: string[] = [];
    page.on('console', (msg: any) => {
      const text = msg.text();
      if (text.includes('MIME') || text.includes('video/mp2t')) {
        mimeErrors.push(text);
      }
    });

    await page.goto('/');
    // Wait for any lazy Worker creation to fire
    await page.waitForTimeout(1000);

    expect(mimeErrors).toHaveLength(0);
  });
});

// ── Worker execution does not block main thread ────────────────────

test.describe('Worker execution keeps main thread clear', () => {
  test('posting a large message to Worker causes zero long tasks on main thread', async ({ page }) => {
    // Set up Long Task observer BEFORE navigation
    await page.addInitScript(() => {
      (window as any).__longTasks = [];
      try {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            (window as any).__longTasks.push({
              duration: entry.duration,
              startTime: entry.startTime,
            });
          }
        });
        observer.observe({ type: 'longtask', buffered: true });
      } catch { /* longtask not supported */ }
    });

    await page.goto('/', { waitUntil: 'networkidle' });

    // Clear any long tasks from initial page load
    await page.evaluate(() => { (window as any).__longTasks = []; });

    const chunks = await getWorkerChunkUrls(page);
    expect(chunks.length).toBeGreaterThan(0);

    // Pick the larger chunk (likely the event generation worker)
    let workerUrl = chunks[0].path;
    for (const c of chunks) {
      const resp = await page.request.get(c.path);
      if ((await resp.body()).length > 5000) {
        workerUrl = c.path;
        break;
      }
    }

    // Create Worker and post a synthetic large dataset.
    // The Worker processes this off the main thread — main thread should stay clear.
    const result = await page.evaluate(async (url: string) => {
      // Generate a synthetic dataset (10K candidates, 1K reqs)
      const candidates = [];
      const now = new Date().toISOString();
      for (let i = 0; i < 10_000; i++) {
        candidates.push({
          candidate_id: `CAN-${i}`,
          name: `Candidate ${i}`,
          req_id: `REQ-${i % 1000}`,
          source: 'Inbound',
          applied_at: now,
          first_contacted_at: now,
          current_stage: 'SCREEN',
          current_stage_entered_at: now,
          disposition: 'Active',
          hired_at: null,
          offer_extended_at: null,
          offer_accepted_at: null,
        });
      }
      const requisitions = [];
      for (let i = 0; i < 1000; i++) {
        requisitions.push({
          req_id: `REQ-${i}`,
          req_title: `Role ${i}`,
          opened_at: now,
          closed_at: null,
          status: 'Open',
          hiring_manager_id: `hm-${i % 50}`,
          recruiter_id: `rec-${i % 30}`,
        });
      }

      return new Promise<{ ok: boolean; duration: number }>((resolve) => {
        try {
          const w = new Worker(url);
          const id = 'perf-test-' + Math.random().toString(36).substring(7);
          const start = performance.now();

          const timeout = setTimeout(() => {
            w.terminate();
            resolve({ ok: true, duration: performance.now() - start });
          }, 5000);

          w.onmessage = (event) => {
            if (event.data.id === id && (event.data.type === 'complete' || event.data.type === 'error')) {
              clearTimeout(timeout);
              w.terminate();
              resolve({ ok: true, duration: performance.now() - start });
            }
          };

          w.onerror = () => {
            clearTimeout(timeout);
            w.terminate();
            // Worker failed — that's OK for this test, we're checking main thread
            resolve({ ok: true, duration: performance.now() - start });
          };

          w.postMessage({ id, candidates, requisitions });
        } catch {
          resolve({ ok: false, duration: 0 });
        }
      });
    }, workerUrl);

    expect(result.ok).toBe(true);

    // Check that no long tasks (>50ms) occurred on the main thread during Worker execution.
    // Long tasks are defined as tasks >50ms by the PerformanceObserver spec.
    const longTasks = await page.evaluate(() =>
      ((window as any).__longTasks as { duration: number; startTime: number }[])
    );

    // Filter to only tasks during the Worker execution window
    // (some initial render tasks may linger, so we check that Worker execution
    // didn't ADD any new long tasks)
    expect(longTasks.length).toBe(0);
  });
});

// ── Loading state clears within budget ────────────────────────────

test.describe('Loading state budget', () => {
  test('"Loading..." disappears within 5 seconds of page load', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    // The app renders "Loading..." during auth initialization (ProtectedRoute/HomeRoute).
    // It must resolve (to landing page, login, or dashboard) within budget.
    // If the loading state gets stuck, this test will timeout and fail.
    const loadingText = page.getByText('Loading...', { exact: true });

    // Wait briefly for React to hydrate and show the Loading state
    await page.waitForTimeout(200);

    // If Loading... is visible, wait for it to disappear within budget
    const isLoadingVisible = await loadingText.isVisible().catch(() => false);
    if (isLoadingVisible) {
      await expect(loadingText).toBeHidden({ timeout: 5000 });
    }

    // Verify the page reached an interactive state — one of:
    // 1. Landing page (unauthenticated) — has "Sign In" link
    // 2. Login page — has login form
    // 3. Dashboard — has sidebar or upload interface
    const signIn = page.locator('a[href="/login"]').first();
    const uploadArea = page.locator('[data-testid="load-ultimate-demo-btn"]');
    const sidebar = page.locator('[data-sidebar]').first();

    // At least one of these must be visible
    await expect(
      signIn.or(uploadArea).or(sidebar)
    ).toBeVisible({ timeout: 5000 });
  });

  test('no "Loading..." text remains after full page load', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    // After full load, there should be no stuck "Loading..." on the page
    // (This catches the exact bug: dashboard stuck on Loading after IMPORT_DATA)
    const loadingElements = page.getByText('Loading...', { exact: true });
    const count = await loadingElements.count();
    expect(count).toBe(0);
  });
});

// ── Page load responsiveness ───────────────────────────────────────

test.describe('UI responsiveness', () => {
  test('no catastrophic long tasks (>2s) during page load', async ({ page }) => {
    await page.addInitScript(() => {
      (window as any).__longTasks = [];
      try {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            (window as any).__longTasks.push(entry.duration);
          }
        });
        observer.observe({ type: 'longtask', buffered: true });
      } catch { /* longtask not supported */ }
    });

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    const tasks = await page.evaluate(() => (window as any).__longTasks as number[]);
    const catastrophicTasks = tasks.filter((d: number) => d > 2000);
    expect(catastrophicTasks).toHaveLength(0);
  });

  test('page is interactive within 3 seconds', async ({ page }) => {
    const start = Date.now();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(3000);

    const signIn = page.locator('a[href="/login"]');
    await expect(signIn).toBeVisible({ timeout: 3000 });
  });
});
