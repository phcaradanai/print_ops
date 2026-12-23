/**
 * build-all.js — Builds EVERYTHING needed for the PrintOps desktop installer:
 *   1. packages/* (domain, shared, adapters)
 *   2. apps/web (React frontend)
 *   3. apps/api → server.exe (pkg-bundled Node.js binary)
 *   4. apps/runner-go → printops-runner.exe (Go binary)
 *   5. Copy all resources into src-tauri/resources/
 *
 * Run:  node src-tauri/scripts/build-all.js
 * Or via Tauri:  npm run tauri:build
 */
const { execFileSync, execSync } = require('child_process');
const f = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
delete process.env.PRINTOPS_OTA_SECRET;
const {
  assertNoLocalOtaSigningSecret,
  resetOtaResourceDirectory,
  resolveOtaPublicKey,
} = require(path.join(ROOT, 'scripts', 'ota-signing.cjs'));
assertNoLocalOtaSigningSecret(ROOT);
const RUNNER_DIR = path.join(ROOT, 'apps', 'runner-go');
const UPDATER_DIR = path.join(ROOT, 'apps', 'updater-go');
const PRINT_HELPER_DIR = path.join(ROOT, 'apps', 'windows-print-helper');
const RELEASE_VERSION = JSON.parse(
  f.readFileSync(path.join(ROOT, 'package.json'), 'utf8'),
).version;

function run(cmd, opts = {}) {
  console.log(`\n  > ${cmd}`);
  execSync(cmd, { stdio: 'inherit', cwd: ROOT, ...opts });
}

function step(title, fn) {
  console.log(`\n[BUILD] ${title}`);
  console.log('='.repeat(50));
  fn();
}

// ──── Packages ────────────────────────────────────────────────────────
step('Building packages (domain, shared, adapters)', () => {
  run('npm run build -w packages/domain', { cwd: ROOT });
  run('npm run build -w packages/shared', { cwd: ROOT });
  run('npm run build -w packages/adapters', { cwd: ROOT });
});

// ──── Web frontend ────────────────────────────────────────────────────
step('Building web frontend (React → dist/)', () => {
  run('npm run build -w @printerops/web', { cwd: ROOT });
});

// ──── API server.exe ──────────────────────────────────────────────────
step('Building API server.exe (pkg bundle)', () => {
  try {
    run('npm run bundle -w @printerops/api', { cwd: ROOT });
  } catch (e) {
    console.error('[BUILD] ERROR: API bundle failed. Make sure "pkg" is installed:');
    console.error('[BUILD]   cd apps/api && npm install');
    console.error('[BUILD]   (pkg packages Node.js into a standalone .exe)');
    throw e;
  }
});

// ──── Go runner ───────────────────────────────────────────────────────
step('Building Go runner (printops-runner.exe)', () => {
  const goVer = execSync('go version', { encoding: 'utf8' }).trim();
  console.log(`[BUILD] ${goVer}`);

  execFileSync('go', [
    'build',
    '-trimpath',
    '-ldflags',
    `-X github.com/phcaradanai/print_ops/apps/runner-go/internal/config.Version=${RELEASE_VERSION}`,
    '-o',
    'printops-runner.exe',
    './cmd/printops-runner/',
  ], { stdio: 'inherit', cwd: RUNNER_DIR });
  console.log('[BUILD] OK: printops-runner.exe built');
});

// ── External OTA updater ────────────────────────────────────────────────────
step('Building external OTA updater (printops-updater.exe)', () => {
  const goVer = execSync('go version', { encoding: 'utf8' }).trim();
  console.log(`[BUILD] ${goVer}`);

  execFileSync('go', [
    'build',
    '-trimpath',
    '-o',
    'printops-updater.exe',
    './cmd/printops-updater/',
  ], { stdio: 'inherit', cwd: UPDATER_DIR });
  console.log('[BUILD] OK: printops-updater.exe built');
});

// ──── Windows HTML print helper ─────────────────────────────────────
step('Building WebView2 HTML print helper', () => {
  try {
    execSync(
      'dotnet publish PrintOps.HtmlPrint.csproj -c Release -r win-x64 --self-contained false -o publish',
      { stdio: 'inherit', cwd: PRINT_HELPER_DIR },
    );
    console.log('[BUILD] OK: WebView2 print helper built');
  } catch (e) {
    console.error('[BUILD] ERROR: WebView2 print helper build failed.');
    throw e;
  }
});

// ──── Copy resources ──────────────────────────────────────────────────
step('Copying resources into src-tauri/resources/', () => {
  const d = path.resolve(__dirname, '..', 'resources');
  const { publicKeyPath, previousPublicKey } = resetOtaResourceDirectory(d);

  const webDist = path.join(ROOT, 'apps', 'web', 'dist');

  // Copy the CURRENT web build into every packaged static directory and stamp
  // it with build-info.json. One implementation (scripts/build-resources.mjs)
  // keeps api/dist/static, resources/static and apps/web/dist in lockstep; the
  // old hand-copied flow shipped a stale studio bundle while web/dist already
  // had the fix.
  if (!f.existsSync(webDist)) {
    throw new Error('[BUILD] ERROR: web/dist not found');
  }
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-resources.mjs')], {
    stdio: 'inherit',
  });

  // Copy server.exe
  const serverExe = path.join(ROOT, 'apps', 'api', 'dist', 'server.exe');
  if (f.existsSync(serverExe)) {
    f.cpSync(serverExe, path.join(d, 'server.exe'));
    console.log('[BUILD] Copied server.exe');
  } else {
    console.error('[BUILD] ERROR: server.exe not found!');
    process.exit(1);
  }

  // Ship the network control worker as a supervised desktop sidecar.
  const controlAgentExe = path.join(ROOT, 'apps', 'api', 'dist', 'printops-control-agent.exe');
  if (f.existsSync(controlAgentExe)) {
    f.cpSync(controlAgentExe, path.join(d, 'printops-control-agent.exe'));
    console.log('[BUILD] Copied printops-control-agent.exe');
  } else {
    console.error('[BUILD] ERROR: printops-control-agent.exe not found!');
    process.exit(1);
  }

  // api/dist/static and resources/static were written (and verified) by
  // scripts/build-resources.mjs above; only assert they survived the reset.
  if (!f.existsSync(path.join(d, 'static', 'index.html'))) {
    throw new Error('[BUILD] ERROR: resources/static/index.html missing after build-resources');
  }

  // Copy sql-wasm.wasm
  const wasmPath = path.join(ROOT, 'apps', 'api', 'dist', 'sql-wasm.wasm');
  if (f.existsSync(wasmPath)) {
    f.cpSync(wasmPath, path.join(d, 'sql-wasm.wasm'));
    console.log('[BUILD] Copied sql-wasm.wasm');
  } else {
    throw new Error('[BUILD] ERROR: sql-wasm.wasm not found');
  }

  // Copy runner
  const runnerExe = path.join(RUNNER_DIR, 'printops-runner.exe');
  const runnerDst = path.join(d, 'printops-runner.exe');
  if (f.existsSync(runnerExe)) {
    f.cpSync(runnerExe, runnerDst);
    console.log('[BUILD] Copied printops-runner.exe');
  } else {
    throw new Error('[BUILD] ERROR: printops-runner.exe not found');
  }

  // Copy the updater outside the API/runner process tree. It is deliberately
  // bundled in the normal installer; users never install a second product.
  const updaterExe = path.join(UPDATER_DIR, 'printops-updater.exe');
  if (f.existsSync(updaterExe)) {
    f.cpSync(updaterExe, path.join(d, 'printops-updater.exe'));
    console.log('[BUILD] Copied printops-updater.exe');
  } else {
    throw new Error('[BUILD] ERROR: printops-updater.exe not found');
  }

  // Only a public verification key is bundled; signing stays in release verification.
  const acceptanceBuild = process.env.PRINTOPS_OTA_NATIVE_ACCEPTANCE_BUILD === '1';
  const acceptancePublicKeyFile = process.env.PRINTOPS_OTA_PUBLIC_KEY_FILE;
  const bundledPublicKey = resolveOtaPublicKey({
    previousPublicKey,
    acceptanceBuild,
    acceptancePublicKeyFile,
  });
  f.writeFileSync(publicKeyPath, `${bundledPublicKey}\n`);

  if (acceptanceBuild) {
    console.log('[BUILD] Copied OTA public key for native acceptance build');
  } else if (previousPublicKey && previousPublicKey !== 'unconfigured') {
    console.log('[BUILD] Kept existing OTA public key for local build');
  } else {
    console.log('[BUILD] OTA signing secret not configured (development build)');
  }

  // Copy WebView2 HTML print helper and its managed/native dependencies.
  const printHelperPublish = path.join(PRINT_HELPER_DIR, 'publish');
  const printHelperDst = path.join(d, 'print-helper');
  if (f.existsSync(printHelperPublish)) {
    f.cpSync(printHelperPublish, printHelperDst, { recursive: true });
    console.log('[BUILD] Copied WebView2 HTML print helper');
  } else {
    console.error('[BUILD] ERROR: WebView2 HTML print helper not found!');
    process.exit(1);
  }
});

console.log('\n' + '='.repeat(50));
console.log('[BUILD] All resources prepared — ready for Tauri bundle (msi/nsis)');
console.log('[BUILD] Run: cd apps/desktop && npm run tauri:build');
