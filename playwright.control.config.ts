import { lstatSync, mkdirSync, readFileSync, realpathSync, rmdirSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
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
 *   2. run:    npx playwright test --config playwright.control.config.ts --workers=1
 *
 * Step 2 works from the repo root and from `artifacts/browser/control-run` alike:
 * every suite and the shared harness (`e2e/support.ts:25`) resolve the served
 * bundle from `process.cwd()/apps/web/dist`, so `enterControlRunDirectory()`
 * below puts the process in a scratch directory whose `apps/web/dist` is an NTFS
 * junction to the control build. That is the mechanism `control-suite-audit.md`
 * records for the green run; it used to be a manual `cd` step, and forgetting it
 * is what produced the "7 failed / 75 skipped / 0 passed" shape (dashboard
 * detection on the wrong copy of `apps/web/dist`: the 75 control tests skip and
 * the 7 dashboard-only halves run against the control server). The
 * `PRINTOPS_CONTROL_*` variables still override every path with absolute values.
 */
const TEST_DIR = process.env['PRINTOPS_CONTROL_TEST_DIR'] ?? './apps/web/e2e';
const CONTROL_DIST = process.env['PRINTOPS_CONTROL_DIST_DIR'] ?? 'artifacts/browser/control-build';
const REPORT_DIR = process.env['PRINTOPS_CONTROL_REPORT_DIR'] ?? 'artifacts/browser/control-audit';
const CONTROL_RUN = process.env['PRINTOPS_CONTROL_RUN_DIR'] ?? 'artifacts/browser/control-run';

/**
 * True when `distDir` serves the Web Control build: the entry bundle of its
 * `index.html` registers `path:"/control/jobs"`. This is the exact marker the
 * four suites' own `detectsControlBuild()` reads, so the run directory agrees
 * with the gate those tests apply.
 */
function servesControlBuild(distDir: string): boolean {
  try {
    const html = readFileSync(join(distDir, 'index.html'), 'utf8');
    const entry = /<script[^>]+src="\/assets\/(index-[^"]+\.js)"/.exec(html)?.[1];
    if (!entry) return false;
    return readFileSync(join(distDir, 'assets', entry), 'utf8').includes('path:"/control/jobs"');
  } catch {
    return false;
  }
}

/**
 * Makes the suites read the control build at `process.cwd()/apps/web/dist`.
 *
 * Runs while the config is loaded, i.e. before any worker is forked and before
 * the webServer starts, so the whole run inherits the working directory. Every
 * path this config resolves (testDir, outputDir, reporters, webServer cwd) is
 * resolved against the config directory, never the process cwd, so only the
 * suites' own `process.cwd()` reads move.
 */
function enterControlRunDirectory(): void {
  const distDir = resolve(process.cwd(), CONTROL_DIST);
  const runDir = resolve(process.cwd(), CONTROL_RUN);
  if (servesControlBuild(join(process.cwd(), 'apps', 'web', 'dist'))) return;
  if (!servesControlBuild(distDir)) {
    throw new Error(
      `no Web Control build at ${distDir}. Build it first: ` +
      "VITE_CONTROL_APP=true npm run build -w apps/web -- --outDir ../../artifacts/browser/control-build --emptyOutDir",
    );
  }
  const link = join(runDir, 'apps', 'web', 'dist');
  mkdirSync(dirname(link), { recursive: true });
  let linkIsCurrent = false;
  try {
    linkIsCurrent = lstatSync(link).isSymbolicLink() && realpathSync(link) === realpathSync(distDir);
  } catch {
    linkIsCurrent = false;
  }
  if (!linkIsCurrent) {
    let existing;
    try { existing = lstatSync(link); } catch { existing = null; }
    if (existing?.isSymbolicLink()) rmdirSync(link);
    else if (existing) throw new Error(`${link} exists and is not a junction; remove it or set PRINTOPS_CONTROL_RUN_DIR`);
    symlinkSync(distDir, link, 'junction');
  }
  process.chdir(runDir);
}

enterControlRunDirectory();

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
