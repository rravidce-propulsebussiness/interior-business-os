import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
export default defineConfig({
  testDir: '.',
  testMatch: 'workspace.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [
    ['list'],
    ['json', { outputFile: `${root}/test-results/universal/results.json` }],
  ],
  outputDir: `${root}/test-results/universal/artifacts`,
  use: {
    browserName: 'chromium',
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 1365, height: 900 },
    launchOptions: process.env.BUSINESS_OS_BROWSER_EXECUTABLE
      ? {
          executablePath: process.env.BUSINESS_OS_BROWSER_EXECUTABLE,
          args: ['--no-sandbox'],
        }
      : {},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node v3/scripts/serve-universal.mjs',
    cwd: root,
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
