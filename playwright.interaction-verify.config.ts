/**
 * Pointer-interaction verification matrix for the Paper Profile Studio.
 *
 * Separate from the root config on purpose:
 *
 *  - its own static server on port 4176, so a verification run never contends
 *    with the regression gates on 4173;
 *  - `workers: 1`, because every workflow drives the same single-page studio and
 *    the videos have to stay readable (one workflow per video);
 *  - `video: 'on'` at 1280x800, which the root config keeps off for the perf
 *    matrix and only retains on failure elsewhere;
 *  - a phone-sized touch device is *not* emulated, but touch events are enabled,
 *    so `page.touchscreen` and CDP touch pointers both work at desktop layout.
 */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './apps/web/e2e',
  testMatch: '**/interaction-verify.spec.ts',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 240_000,
  outputDir: './artifacts/browser/interaction-verify/test-results',
  reporter: [['line']],
  use: {
    baseURL: 'http://127.0.0.1:4176',
    viewport: { width: 1280, height: 800 },
    hasTouch: true,
    video: { mode: 'on', size: { width: 1280, height: 800 } },
    trace: 'off',
    screenshot: 'off',
  },
  webServer: {
    command: 'python3 -m http.server 4176 --bind 127.0.0.1 --directory apps/web/dist',
    url: 'http://127.0.0.1:4176',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
