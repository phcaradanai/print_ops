import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './apps/web/e2e',
  // The screenshot/visual specs (webhooks, paper profiles, dimensions) saturate
  // a 16-core host at the default worker count and intermittently exceed the
  // 30s test timeout. Four workers keeps the full run deterministic; every spec
  // still passes in isolation.
  workers: 4,
  outputDir: './artifacts/browser/test-results',
  reporter: [['list'], ['html', { outputFolder: './artifacts/browser/report', open: 'never' }]],
  use: { baseURL: 'http://127.0.0.1:4173', trace: 'retain-on-failure' },
  webServer: {
    command: 'python3 -m http.server 4173 --bind 127.0.0.1 --directory apps/web/dist',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
  },
});
