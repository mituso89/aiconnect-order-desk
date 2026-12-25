import { defineConfig } from '@playwright/test';

const baseURL = 'http://localhost:4721';

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.e2e.ts',
  timeout: 20_000,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  workers: 4,
  reporter: 'list',
  use: { baseURL, browserName: 'chromium', actionTimeout: 5_000, trace: 'retain-on-failure' },
  webServer: { command: 'node server/server.ts', env: { PORT: '4721' }, url: baseURL, reuseExistingServer: false },
});
