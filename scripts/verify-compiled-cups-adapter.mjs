#!/usr/bin/env node
/**
 * Verify the COMPILED CUPS adapter and route that a production image will run.
 *
 * The incident this guards against was a runtime contract gap: the route called
 * `deps.cups.assertServerReachable(...)`, and the failure was reported as a
 * network problem. Compiling the workspaces is not proof that the image ships a
 * matching pair of artifacts, so this check imports exactly the files the image
 * executes and fails the Docker build when they disagree.
 *
 * Usage: node scripts/verify-compiled-cups-adapter.mjs [--root <dir>]
 */
import { readFile, access } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';

const REQUIRED_METHODS = [
  'getServer',
  'setServer',
  'assertServerReachable',
  'listPrinters',
  'listQueueDevices',
  'listPpds',
  'verifyAdminCredentials',
];

function parseArgs(argv) {
  let root = process.cwd();
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root' && argv[i + 1]) {
      root = resolve(argv[i + 1]);
      i += 1;
    }
  }
  return { root };
}

async function mustExist(path, label) {
  try {
    await access(path);
  } catch {
    throw new Error(`${label} is missing: ${path}. Build the workspaces before verifying the image.`);
  }
}

const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

const { root } = parseArgs(process.argv.slice(2));
const adaptersEntry = join(root, 'packages', 'adapters', 'dist', 'index.js');
const adaptersDts = join(root, 'packages', 'adapters', 'dist', 'cups', 'cups-printer.adapter.d.ts');
const routeEntry = join(root, 'apps', 'api', 'dist', 'routes', 'printer.routes.js');

await mustExist(adaptersEntry, 'Compiled adapters package');
await mustExist(adaptersDts, 'Compiled CUPS adapter declaration');
await mustExist(routeEntry, 'Compiled printer routes');

const adapters = await import(pathToFileURL(adaptersEntry).href);
const { CupsPrinterAdapter, missingCupsServerMethods } = adapters;
check(typeof CupsPrinterAdapter === 'function', 'The compiled package does not export CupsPrinterAdapter');

if (typeof CupsPrinterAdapter === 'function') {
  const prototype = CupsPrinterAdapter.prototype;
  const missing = REQUIRED_METHODS.filter((method) => typeof prototype[method] !== 'function');
  check(
    missing.length === 0,
    `The compiled CupsPrinterAdapter is missing: ${missing.join(', ')}. The image would ship a stale or incomplete adapter build.`,
  );
  if (typeof missingCupsServerMethods === 'function') {
    const probe = Object.create(prototype);
    check(
      missingCupsServerMethods(probe).length === 0,
      'The compiled runtime contract check does not recognise the compiled adapter methods.',
    );
  } else {
    failures.push('The compiled package does not export missingCupsServerMethods (stale build).');
  }
}

const routeSource = await readFile(routeEntry, 'utf8');
// The compiled route must actually route through the adapter contract method
// and the shared failure mapper, not a bare catch that turns everything into
// CUPS_UNREACHABLE.
check(
  routeSource.includes('assertServerReachable'),
  'The compiled printer route never calls assertServerReachable (stale route build).',
);
check(
  routeSource.includes('missingCupsServerMethods'),
  'The compiled printer route does not perform the runtime adapter contract check (stale route build).',
);
check(
  !/catch\s*\{\s*throw new AppError\('CUPS_UNREACHABLE'/.test(routeSource),
  'The compiled printer route still swallows the original exception into CUPS_UNREACHABLE.',
);

if (failures.length > 0) {
  console.error('Compiled CUPS integration check FAILED:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('Compiled CUPS integration check passed: adapter contract and route build match.');
