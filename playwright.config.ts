import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: 0,
  use: {
    baseURL: 'http://localhost:3099',
    headless: true,
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
  ],
  // Production build must be served before running:
  //   npx serve -s build -l 3099
  webServer: {
    command: 'npx serve -s build -l 3099',
    port: 3099,
    reuseExistingServer: true,
  },
});
