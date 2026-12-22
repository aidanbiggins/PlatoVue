import { defineConfig } from '@playwright/test';

/** The first-run check signs in to a real deployment; it needs no local build. */
const FIRST_RUN = /first-run\.spec\.ts$/;
const argv = process.argv;
const namedProjects = argv.flatMap((arg, i) => arg.startsWith('--project=') ? [arg.slice('--project='.length)] : arg === '--project' && argv[i + 1] ? [argv[i + 1]] : []);
const onlyFirstRun = namedProjects.length > 0 && namedProjects.every(name => name === 'first-run');
// The check creates an org, sends a welcome email and uses one of the test
// login's three org creations, so it runs only when its project is named
// (`npm run e2e:first-run`); a plain `playwright test` skips it. Workers
// inherit this from the runner.
if (namedProjects.includes('first-run')) process.env.FIRST_RUN_CHECK = '1';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: 0,
  use: {
    baseURL: 'http://localhost:3099',
    headless: true,
  },
  projects: [
    { name: 'chromium', testIgnore: FIRST_RUN, use: { browserName: 'chromium' } },
    // e2e/first-run.spec.ts: `npm run e2e:first-run`, see docs/first-run-check.md.
    // Trace and video stay off: both would record the test login's credentials.
    {
      name: 'first-run',
      testMatch: FIRST_RUN,
      outputDir: 'test-results/first-run',
      use: { browserName: 'chromium', trace: 'off', video: 'off', screenshot: 'off' },
    },
  ],
  // Production build must be served before running:
  //   npx serve -s build -l 3099
  // The first-run project alone runs against the deployment named in its local file.
  webServer: onlyFirstRun ? undefined : {
    command: 'npx serve -s build -l 3099',
    port: 3099,
    reuseExistingServer: true,
  },
});
