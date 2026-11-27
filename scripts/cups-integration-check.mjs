#!/usr/bin/env node
/**
 * End-to-end verification of the CUPS connectivity fix against a REAL CUPS
 * scheduler with ZERO configured printers, using the production image itself.
 *
 * The unit tests prove the code paths; this script proves the artifact: it runs
 * the built app image, asks it to connect to a live empty CUPS container, and
 * then adds a queue and re-checks. It also asserts that the image's compiled
 * adapter implements the route contract.
 *
 * Requires Docker. When Docker is unavailable the check is skipped with exit 0,
 * because it is an infrastructure test rather than a unit test.
 *
 * Usage:
 *   node scripts/cups-integration-check.mjs --image printops-app:cups-hotfix
 *   node scripts/cups-integration-check.mjs --image ... --cups-image olbat/cupsd:latest
 *   node scripts/cups-integration-check.mjs --image ... --keep
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const DEFAULT_IMAGE = 'printops-app:cups-hotfix';
const DEFAULT_CUPS_IMAGE = 'olbat/cupsd:latest';
const APP_ALIAS = 'printops-app';
const CUPS_ALIAS = 'printops-cups';

function parseArgs(argv) {
  const options = {
    image: process.env.PRINTOPS_CUPS_TEST_IMAGE || DEFAULT_IMAGE,
    cupsImage: process.env.PRINTOPS_CUPS_TEST_CUPS_IMAGE || DEFAULT_CUPS_IMAGE,
    keep: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--image' && argv[i + 1]) options.image = argv[(i += 1)];
    else if (arg === '--cups-image' && argv[i + 1]) options.cupsImage = argv[(i += 1)];
    else if (arg === '--keep') options.keep = true;
  }
  return options;
}

function docker(args, options = {}) {
  return execFileSync('docker', args, { encoding: 'utf8', ...options });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const failures = [];
function check(condition, message) {
  if (condition) {
    console.log(`  PASS  ${message}`);
  } else {
    console.log(`  FAIL  ${message}`);
    failures.push(message);
  }
}

/** Run a script with Node inside the app container and return its JSON output. */
function appJson(script) {
  const output = docker(['exec', APP, 'node', '--input-type=module', '-e', script]);
  const line = output.trim().split('\n').filter(Boolean).at(-1) ?? '';
  return JSON.parse(line);
}

/** Log in as the seeded operator and call the dashboard API from inside the app. */
function apiCallScript(method, path, body) {
  return `
const base = 'http://127.0.0.1:3001/api';
const login = await fetch(base + '/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'admin@printerops.local', password: 'Dev-password1!' }),
});
const auth = await login.json();
if (!auth.token) {
  console.log(JSON.stringify({ error: 'login failed', status: login.status, body: auth }));
} else {
  const headers = { authorization: 'Bearer ' + auth.token, 'content-type': 'application/json' };
  const response = await fetch(base + ${JSON.stringify(path)}, {
    method: ${JSON.stringify(method)},
    headers,
    ${body === undefined ? '' : `body: JSON.stringify(${JSON.stringify(body)}),`}
  });
  const text = await response.text();
  let parsed = text;
  try { parsed = JSON.parse(text); } catch { /* keep text */ }
  console.log(JSON.stringify({ status: response.status, body: parsed }));
}
`;
}

function callApi(method, path, body) {
  const result = appJson(apiCallScript(method, path, body));
  if (result.error) throw new Error(`in-container login failed: ${JSON.stringify(result)}`);
  return result;
}

async function waitFor(label, predicate, timeoutMs = 90_000, intervalMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      if (await predicate()) return;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  throw new Error(`${label} did not become ready in ${timeoutMs}ms${lastError ? `: ${lastError.message}` : ''}`);
}

function containerEnv(name, key) {
  const output = docker(['exec', name, 'sh', '-lc', `printenv ${key}`]).trim();
  return output;
}

const options = parseArgs(process.argv.slice(2));
const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const network = `printops-cups-e2e-${suffix}`;
const CUPS = `cups-e2e-${suffix}`;
const APP = `app-e2e-${suffix}`;

try {
  docker(['version', '--format', '{{.Server.Version}}']);
} catch {
  console.log('Docker is not available; skipping the CUPS integration check.');
  process.exit(0);
}

let started = false;
try {
  console.log(`CUPS integration check`);
  console.log(`  image: ${options.image}`);
  console.log(`  cups:  ${options.cupsImage}`);
  console.log(`  net:   ${network}\n`);

  docker(['network', 'create', network]);
  started = true;

  // 1. A real CUPS scheduler with no printers configured, exactly like the
  //    production deployment before any queue was added.
  docker(['run', '-d', '--name', CUPS, '--network', network, '--network-alias', CUPS_ALIAS, options.cupsImage]);
  await waitFor('CUPS scheduler', () => docker(['exec', CUPS, 'lpstat', '-r']).includes('scheduler is running'));
  const emptyList = docker([
    'exec', CUPS, 'sh', '-lc',
    'lpstat -p >/tmp/queues.txt 2>&1; code=$?; cat /tmp/queues.txt; echo EXIT=$code',
  ]);
  check(/EXIT=1/.test(emptyList) && /No destinations added/.test(emptyList), 'the CUPS container really has zero printer queues');
  console.log(`  INFO  ${emptyList.trim().replace(/\n/g, ' | ')}`);

  // 2. The production image, pointed at the CUPS service alias on the overlay network.
  docker([
    'run', '-d', '--name', APP, '--network', network, '--network-alias', APP_ALIAS,
    '-e', `CUPS_SERVER=${CUPS_ALIAS}:631`,
    '-e', 'JWT_SECRET=cups-integration-check-secret',
    '-e', 'PRINTOPS_DEV_SEED=true',
    '-e', 'PRINTOPS_RUNTIME_MODE=linux-server',
    options.image,
  ]);
  await waitFor('app health', () => {
    const output = docker([
      'exec', APP, 'node', '-e',
      "fetch('http://127.0.0.1:3001/api/health').then(async (r) => { console.log(r.status); }).catch(() => console.log('err'))",
    ]);
    return output.trim() === '200';
  }, 120_000);
  console.log('  INFO  app image is healthy\n');

  // 3. The image's compiled adapter must implement the route's contract.
  const adapter = appJson(`
const mod = await import('/app/node_modules/@printerops/adapters/dist/index.js');
const required = ['getServer', 'setServer', 'assertServerReachable', 'listPrinters', 'listQueueDevices', 'listPpds', 'verifyAdminCredentials'];
const missing = required.filter((method) => typeof mod.CupsPrinterAdapter.prototype[method] !== 'function');
const route = await import('node:fs/promises').then((fs) => fs.readFile('/app/apps/api/dist/routes/printer.routes.js', 'utf8'));
console.log(JSON.stringify({ missing, routeCallsContract: route.includes('missingCupsServerMethods'), routeCallsAssert: route.includes('assertServerReachable') }));
`);
  check(adapter.missing.length === 0, `the image's compiled adapter exposes the full CUPS control contract (missing: ${adapter.missing.join(', ') || 'none'})`);
  check(adapter.routeCallsContract && adapter.routeCallsAssert, 'the image routes through the adapter contract check');

  // 4. The reported bug: save a reachable, empty CUPS server.
  const put = callApi('PUT', '/printers/cups-server', { server: `${CUPS_ALIAS}:631` });
  check(put.status === 200 && put.body.server === `${CUPS_ALIAS}:631`,
    `PUT /printers/cups-server succeeds against a reachable empty CUPS (HTTP ${put.status})`);

  const queueList = callApi('GET', '/printers/cups-queues');
  check(queueList.status === 200 && Array.isArray(queueList.body) && queueList.body.length === 0,
    `GET /printers/cups-queues returns an empty array, not CUPS_UNREACHABLE (HTTP ${queueList.status}: ${JSON.stringify(queueList.body)})`);

  const server = callApi('GET', '/printers/cups-server');
  check(server.status === 200 && server.body.server === `${CUPS_ALIAS}:631`, 'the accepted server is persisted and reported back');

  // 5. The same adapter must still enumerate queues once a printer exists.
  docker(['exec', CUPS, 'sh', '-lc', 'lpadmin -p RAWTEST -E -v socket://127.0.0.1:9100 -m raw >/dev/null 2>&1 || true']);
  const withQueue = callApi('GET', '/printers/cups-queues');
  const names = Array.isArray(withQueue.body) ? withQueue.body.map((rows) => rows.name) : [];
  check(withQueue.status === 200 && names.includes('RAWTEST'),
    `GET /printers/cups-queues lists an existing queue without a connectivity error (${names.join(', ') || 'none'})`);

  // 6. The operator flow this check exists for: add an Epson TM queue from the
  //    app itself (vendor PPD + escposack backend), with no lpadmin and no CUPS UI.
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  docker(['exec', CUPS, 'sh', '-lc', 'mkdir -p /usr/share/cups/model/EPSON']);
  docker(['cp', join(repoRoot, 'cups-epson/driver/ppd/tm-ba-thermal-rastertotmtr-203.ppd'),
    `${CUPS}:/usr/share/cups/model/EPSON/tm-ba-thermal-rastertotmtr-203.ppd`]);
  docker(['cp', join(repoRoot, 'cups-epson/backend/escposack'), `${CUPS}:/usr/lib/cups/backend/escposack`]);
  docker(['exec', CUPS, 'sh', '-lc', 'chmod 0755 /usr/lib/cups/backend/escposack']);
  docker(['restart', CUPS]);
  await waitFor('CUPS scheduler with the Epson driver', () => docker(['exec', CUPS, 'lpstat', '-r']).includes('scheduler is running'));
  docker(['exec', CUPS, 'sh', '-lc',
    "useradd -m -s /bin/sh -G lpadmin printops 2>/dev/null || true; echo 'printops:Integration-Pass1!' | chpasswd"]);
  const adminUser = 'printops';
  const adminPassword = 'Integration-Pass1!';

  const badAdmin = callApi('PUT', '/printers/cups-admin', { user: adminUser, password: 'wrong-password' });
  check(badAdmin.status === 403 && badAdmin.body.code === 'CUPS_ADMIN_REQUIRED',
    `saving a rejected CUPS account fails with 403 before any queue work (HTTP ${badAdmin.status}, ${badAdmin.body?.code})`);
  const goodAdmin = callApi('PUT', '/printers/cups-admin', { user: adminUser, password: adminPassword });
  check(goodAdmin.status === 200 && goodAdmin.body.verified === true,
    `saving a valid CUPS account verifies it against the scheduler (HTTP ${goodAdmin.status}, verified ${goodAdmin.body?.verified})`);

  const ppds = callApi('GET', '/printers/cups-ppds?search=EPSON/tm-ba&limit=10');
  const epsonPpd = Array.isArray(ppds.body?.ppds)
    ? ppds.body.ppds.find((entry) => entry.name === 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd')
    : undefined;
  check(ppds.status === 200 && epsonPpd !== undefined,
    `GET /printers/cups-ppds lists the Epson TM driver (HTTP ${ppds.status}, ${ppds.body?.ppds?.length ?? 0} match(es))`);

  const epsonCreate = callApi('POST', '/printers/cups-queues', {
    queue: 'epsonTM-L100',
    deviceUri: 'escposack://192.168.10.164:9100',
    ppdName: 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd',
    adminUser,
    adminPassword,
  });
  check(epsonCreate.status === 201 && epsonCreate.body.created === true && epsonCreate.body.queue === 'epsonTM-L100',
    `POST /printers/cups-queues creates the Epson TM queue from the app (HTTP ${epsonCreate.status}, ${JSON.stringify(epsonCreate.body?.code ?? epsonCreate.body?.queue)})`);

  const epsonDevice = docker(['exec', CUPS, 'sh', '-lc', 'lpstat -v epsonTM-L100 2>&1']);
  check(/escposack:\/\/192\.168\.10\.164:9100/.test(epsonDevice),
    `CUPS created the Epson queue on its escposack backend (${epsonDevice.trim().replace(/\n/g, ' | ')})`);

  const rawCreate = callApi('POST', '/printers/cups-queues', {
    queue: 'SOCKET_RAW', deviceUri: 'socket://127.0.0.1:9100', adminUser, adminPassword,
  });
  check(rawCreate.status === 201 && rawCreate.body.created === true && rawCreate.body.ppdName === 'raw',
    `a socket device defaults to a raw queue (HTTP ${rawCreate.status}, ppd ${rawCreate.body?.ppdName})`);

  const invalidPpd = callApi('POST', '/printers/cups-queues', {
    queue: 'BAD_PPD', deviceUri: 'socket://127.0.0.1:9100', ppdName: '../../etc/passwd', adminUser, adminPassword,
  });
  check(invalidPpd.status === 400 && invalidPpd.body.code === 'VALIDATION_ERROR',
    `an unsafe PPD name is rejected before CUPS is touched (HTTP ${invalidPpd.status}, ${invalidPpd.body?.code})`);

  const withEpson = callApi('GET', '/printers/cups-queues');
  const epsonRow = Array.isArray(withEpson.body) ? withEpson.body.find((row) => row.name === 'epsonTM-L100') : undefined;
  check(withEpson.status === 200 && epsonRow?.deviceUri === 'escposack://192.168.10.164:9100',
    `GET /printers/cups-queues shows the Epson queue with its escposack device (${JSON.stringify(epsonRow)})`);

  // 6. Genuine failures keep their own category and never overwrite the saved server.
  const refused = callApi('PUT', '/printers/cups-server', { server: '127.0.0.1:1' });
  check(refused.status === 422 && refused.body.code === 'CUPS_UNREACHABLE',
    `a genuinely unreachable endpoint is CUPS_UNREACHABLE/422 (HTTP ${refused.status}, code ${refused.body.code})`);
  check(refused.body.diagnostics && refused.body.diagnostics.operation === 'assertServerReachable',
    'the failure returns structured diagnostics naming the operation and endpoint');

  const dns = callApi('PUT', '/printers/cups-server', { server: 'cups-does-not-exist.invalid:631' });
  check(dns.status === 422 && dns.body.code === 'CUPS_DNS_FAILED',
    `a DNS failure is distinguished from an unreachable host (HTTP ${dns.status}, code ${dns.body.code})`);

  const stillSaved = callApi('GET', '/printers/cups-server');
  check(stillSaved.body.server === `${CUPS_ALIAS}:631`, 'a rejected server is not saved over the working one');

  const settingsOnDisk = docker(['exec', APP, 'sh', '-lc', 'cat /data/cups-server.conf']).trim();
  check(settingsOnDisk === `${CUPS_ALIAS}:631`, 'the accepted server is persisted to the data volume');

  const labels = docker([
    'image', 'inspect', options.image,
    '--format', '{{index .Config.Labels "org.opencontainers.image.version"}} {{index .Config.Labels "org.opencontainers.image.revision"}}',
  ]).trim();
  console.log(`  INFO  image version/revision: ${labels || '(no labels)'}`);
} catch (error) {
  console.error(`\nIntegration check aborted: ${error instanceof Error ? error.message : String(error)}`);
  failures.push('aborted');
  try {
    console.error('--- app logs ---');
    console.error(docker(['logs', '--tail', '80', APP], { stdio: 'pipe' }));
  } catch { /* container may not exist */ }
} finally {
  if (started && !options.keep) {
    try { docker(['rm', '-f', APP]); } catch { /* ignore */ }
    try { docker(['rm', '-f', CUPS]); } catch { /* ignore */ }
    try { docker(['network', 'rm', network]); } catch { /* ignore */ }
  } else if (options.keep) {
    console.log(`\nKept containers: ${APP}, ${CUPS} on ${network}`);
  }
}

if (failures.length > 0) {
  console.error(`\nCUPS integration check FAILED (${failures.length} assertion(s)).`);
  process.exit(1);
}
console.log('\nCUPS integration check passed.');
