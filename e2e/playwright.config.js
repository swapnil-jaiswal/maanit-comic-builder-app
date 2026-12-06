import { defineConfig } from '@playwright/test';

const base = process.env.BASE_PATH || '/';

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.js',
  timeout: 30000,
  use: {
    baseURL: `http://127.0.0.1:4173${base}`,
    trace: 'off',
    // Only for local runs without the bundled browser; CI uses Chromium 112.
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort --host 127.0.0.1',
    cwd: '..',
    url: `http://127.0.0.1:4173${base}`,
    reuseExistingServer: false,
  },
  projects: [{ name: 'chromium-112', use: { browserName: 'chromium' } }],
});
