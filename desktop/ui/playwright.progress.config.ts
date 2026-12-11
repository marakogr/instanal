import { defineConfig } from '@playwright/test';

// Separate port: never reuse or restart a real capture running on port 1420.
export default defineConfig({
  testDir: './e2e',
  testMatch: [
    'capture-status.spec.ts',
    'history-wizard.spec.ts',
    'friend-card.spec.ts',
    'dashboard-controls.spec.ts',
  ],
  workers: 4,
  fullyParallel: true,
  use: {
    baseURL: 'http://127.0.0.1:1421',
    headless: true,
    locale: 'ru-RU',
  },
  webServer: {
    command:
      'npm run dev -- --config vite.progress.config.ts --port 1421 --bypass-lock',
    url: 'http://127.0.0.1:1421',
    reuseExistingServer: false,
  },
});
