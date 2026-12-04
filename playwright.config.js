import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e/specs',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [['list'], ['html', { open: 'never' }]],
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  use: {
    baseURL: 'http://127.0.0.1:4173/',
    headless: true,
    launchOptions: {
      args: ['--use-fake-device-for-media-stream'],
    },
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: {
    command: `"${process.execPath}" e2e/server/static-server.mjs`,
    url: 'http://127.0.0.1:4173/',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
        baseURL: 'http://127.0.0.1:4173/',
        deviceScaleFactor: 1,
        colorScheme: 'light',
      },
    },
    {
      name: 'desktop-chromium-subpath',
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
        baseURL: 'http://127.0.0.1:4173/soar/',
        deviceScaleFactor: 2,
        colorScheme: 'light',
      },
    },
    {
      name: 'mobile-se-375',
      use: {
        browserName: 'chromium',
        viewport: { width: 375, height: 667 },
        baseURL: 'http://127.0.0.1:4173/',
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      },
    },
    {
      name: 'mobile-390',
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        baseURL: 'http://127.0.0.1:4173/',
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 3,
      },
    },
  ],
});
