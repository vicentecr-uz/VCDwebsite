import { defineConfig } from '@playwright/test';

const port = Number(process.env.DEV_E2E_PORT ?? 4398);

export default defineConfig({
  testDir: 'e2e-dev',
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, browserName: 'chromium' },
  webServer: {
    command: `./node_modules/.bin/astro dev --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
