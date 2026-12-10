import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const apiPort = 4199;
const frontendPort = 4189;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  reporter: [
    ['list'],
    [
      'html',
      {
        open: 'never',
        outputFolder: fileURLToPath(
          new URL('./playwright-report', import.meta.url),
        ),
      },
    ],
  ],
  outputDir: './test-results',
  use: {
    baseURL: `http://127.0.0.1:${frontendPort}`,
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node frontend/e2e/server.mjs',
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      url: `http://127.0.0.1:${apiPort}/api/board`,
      reuseExistingServer: false,
    },
    {
      command: `npm run dev:frontend -- --port ${frontendPort} --strictPort`,
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { BOARD_API_TARGET: `http://127.0.0.1:${apiPort}` },
      url: `http://127.0.0.1:${frontendPort}`,
      reuseExistingServer: false,
    },
  ],
});
