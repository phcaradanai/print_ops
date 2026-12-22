import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * Web Control E2E run configuration.
 *
 * The Web Control app is a *separate* Vite build: with `VITE_CONTROL_APP=true`,
 * `App.tsx` registers the `/control/*` routes. The shared `apps/web/dist` is the
 * PrintOps dashboard build and does not contain them, which is why the control
 * suites skip themselves there: they detect the served bundle and call
 * `test.skip()` (see `web-control-jobs.spec.ts:58`, `web-control-content-layout.spec.ts:21`,
 * `job-paper-preview.spec.ts:23`, `payload-key-labels.spec.ts:21`).
 *
 * This config runs exactly those suites against a control build, on its own port,
 * without rebuilding or replacing `apps/web/dist`:
 *
 *   1. build:  VITE_CONTROL_APP=true npm run build -w apps/web -- \
 *                --outDir ../../artifacts/browser/control-build --emptyOutDir
 *   2. serve:  python3 -m http.server 4174 --bind 127.0.0.1 --directory artifacts/browser/control-build
 *   3. run:    from `artifacts/browser/control-run`, where `apps/web/dist` is a
 *              junction to the control build - the shared harness (`e2e/support.ts`)
 *              and every build detection read `process.cwd()/apps/web/dist`:
 *              node <repo>/node_modules/@playwright/test/cli.js test -c <repo>/playwright.control.config.ts
 *
 * The `PRINTOPS_CONTROL_*` variables override the paths with absolute values so the
 * run does not depend on where the process was started. See
 * `artifacts/browser/control-suite-audit.md` for the recorded run.
 */
const TEST_DIR = process.env['PRINTOPS_CONTROL_TEST_DIR'] ?? './apps/web/e2e';
const CONTROL_DIST = process.env['PRINTOPS_CONTROL_DIST_DIR'] ?? 'artifacts/browser/control-build';
const REPORT_DIR = process.env['PRINTOPS_CONTROL_REPORT_DIR'] ?? 'artifacts/browser/control-audit';

export default defineConfig({
  testDir: TEST_DIR,
  testMatch: [
    '**/web-control-jobs.spec.ts',
    '**/web-control-content-layout.spec.ts',
    '**/job-paper-preview.spec.ts',
    '**/payload-key-labels.spec.ts',
  ],
  workers: 4,
  outputDir: join(REPORT_DIR, 'test-results'),
  reporter: [
    ['list'],
    ['json', { outputFile: join(REPORT_DIR, 'control-run.json') }],
    ['html', { outputFolder: join(REPORT_DIR, 'report'), open: 'never' }],
  ],
  use: { baseURL: 'http://127.0.0.1:4174', trace: 'retain-on-failure' },
  webServer: {
    command: `python3 -m http.server 4174 --bind 127.0.0.1 --directory "${CONTROL_DIST}"`,
    url: 'http://127.0.0.1:4174',
    reuseExistingServer: false,
  },
});
