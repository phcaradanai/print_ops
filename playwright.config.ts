import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './apps/web/e2e',
  // The pointer-interaction verification matrix needs its own static server, one
  // video per workflow and a single worker, so it ships its own config
  // (`playwright.interaction-verify.config.ts`) and is not part of this gate.
  // The stability harness is out of this gate too: it records videos, holds the
  // machine for minutes and reports the unstable scenarios as red on purpose
  // (`playwright.stability.config.ts`).
  testIgnore: ['**/interaction-verify.spec.ts', '**/studio-stability.spec.ts'],
  // The screenshot/visual specs (webhooks, paper profiles, dimensions) saturate
  // a 16-core host at the default worker count and intermittently exceed the
  // 30s test timeout. Four workers keeps the full run deterministic; every spec
  // still passes in isolation.
  workers: 4,
  outputDir: './artifacts/browser/test-results',
  reporter: [['list'], ['html', { outputFolder: './artifacts/browser/report', open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    // Trace/screenshot/video recording perturbs frame timing by about one frame per
    // interaction, and the perf matrix is the only consumer that measures frames.
    trace: process.env.PERF_MATRIX ? 'off' : 'retain-on-failure',
    ...(process.env.PERF_MATRIX ? { screenshot: 'off' as const, video: 'off' as const } : {}),
  },
  webServer: {
    command: 'python3 -m http.server 4173 --bind 127.0.0.1 --directory apps/web/dist',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
