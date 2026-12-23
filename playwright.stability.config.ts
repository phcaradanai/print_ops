/**
 * Private harness config for the Studio stability suite.
 *
 * Separate from the root config on purpose:
 *
 *  - its own static server on port 4179, so a stability run never contends with
 *    the regression gates on 4173 or the pointer matrix on 4176;
 *  - `workers: 1`, because every scenario drives the same single-page studio and
 *    the point is to watch one interaction at a time;
 *  - `video: 'on'` at 1280x800 for every scenario: the recording is the evidence
 *    the counters are checked against, so it is never sampled or trimmed;
 *  - `trace`/`screenshot` off: a trace recorder perturbs frame timing, and this
 *    suite measures frame timing;
 *  - per-test timeout of four minutes, because S1 is a 60 s idle window and the
 *    500-field stress scenario has to lay out a 500-field document twice.
 */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './apps/web/e2e',
  testMatch: '**/studio-stability.spec.ts',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 30_000 },
  outputDir: './artifacts/browser/stability/test-results',
  reporter: [['line'], ['json', { outputFile: './artifacts/browser/stability/results.json' }]],
  use: {
    baseURL: 'http://127.0.0.1:4179',
    viewport: { width: 1280, height: 800 },
    video: { mode: 'on', size: { width: 1280, height: 800 } },
    trace: 'off',
    screenshot: 'off',
    actionTimeout: 30_000,
  },
  webServer: {
    command: 'python3 -m http.server 4179 --bind 127.0.0.1 --directory apps/web/dist',
    url: 'http://127.0.0.1:4179',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
