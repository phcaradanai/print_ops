import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AdapterRegistry,
  CupsPrinterAdapter,
  IPP_TAGS,
  encodeIppAttribute,
  type CupsAdminCredentialProbe,
  type CupsCommandCapture,
  type CupsCommandResult,
  type DirectPrinterProbe,
  type DirectPrinterProbeInput,
} from '@printerops/adapters';
import type { PrinterAdapterPort } from '@printerops/domain';
import { printerRoutes } from '../routes/printer.routes.js';
import { InMemoryPrinterRepository } from '../infra/repos/in-memory-printer.repo.js';
import { InMemoryEventBus } from '../infra/eventbus/in-memory-eventbus.js';
import { InMemoryAuditRepository } from '../infra/repos/in-memory-audit.repo.js';
import { CreatePrinterService } from '../services/create-printer.service.js';
import { UpdatePrinterMetadataService } from '../services/update-printer-metadata.service.js';
import { GetPrinterStatusService } from '../services/get-printer-status.service.js';
import { cupsServerSettings } from '../infra/cups-server-settings.js';
import { CupsProvisioningService } from '../services/cups-provisioning.service.js';
import { AppError } from '@printerops/shared';

const apps: ReturnType<typeof Fastify>[] = [];
const dataDirs: string[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  for (const dir of dataDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Minimal well-formed IPP response (status + request id + end tag). */
function ippResponse(statusCode = 0x0406): Buffer {
  const body = Buffer.alloc(9);
  body[0] = 0x02;
  body[1] = 0x00;
  body.writeUInt16BE(statusCode, 2);
  body.writeUInt32BE(1, 4);
  body[8] = 0x03;
  return body;
}

function probeOk(statusCode = 0x0406) {
  return vi.fn(async (_target?: unknown, _path?: string, _body?: Buffer, _options?: unknown) => ({ httpStatus: 200, body: ippResponse(statusCode) }));
}

type Outcome = {
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
  spawnError?: { code: string; message: string };
};

function capture(outcomes: Record<string, Outcome>): CupsCommandCapture {
  return async (file, args): Promise<CupsCommandResult> => {
    const outcome = outcomes[`${file} ${args.join(' ')}`.trim()]
      ?? outcomes[file]
      ?? { exitCode: 0, stdout: '', stderr: '' };
    return {
      file,
      args,
      exitCode: outcome.exitCode ?? 0,
      stdout: outcome.stdout ?? '',
      stderr: outcome.stderr ?? '',
      timedOut: outcome.timedOut ?? false,
      ...(outcome.spawnError ? { spawnError: outcome.spawnError } : {}),
    };
  };
}

const reachableClient = () => capture({ 'lpstat -r': { exitCode: 0, stdout: 'scheduler is running\n' } });

type Harness = Awaited<ReturnType<typeof buildHarness>>;

async function buildHarness(options: {
  cups?: unknown;
  cupsSettings?: boolean;
  cupsProvisioning?: unknown;
  /** Use the real provisioning service so the route runs the full upload path. */
  realCupsProvisioning?: boolean;
  cupsAdmin?: unknown;
  runCapture?: CupsCommandCapture;
  adminPost?: ReturnType<typeof probeOk>;
  server?: string;
  logLines?: string[];
  /** Injected direct-printing probe, so no test opens a device socket. */
  probeDirect?: (input: DirectPrinterProbeInput) => Promise<DirectPrinterProbe>;
  /** Extra adapter to register (e.g. a raw-TCP status fake for the status route). */
  extraAdapter?: PrinterAdapterPort;
  /** Build the station without any CUPS adapter, as a Windows/standalone host. */
  noCups?: boolean;
} = {}) {
  const logLines = options.logLines;
  const app = Fastify({
    logger: logLines
      ? { level: 'warn', stream: { write: (line: string) => { logLines.push(line); } } }
      : false,
  });
  apps.push(app);
  await app.register(jwt, { secret: 'cups-server-test-secret' });

  const dataDir = mkdtempSync(join(tmpdir(), 'printops-cups-server-'));
  dataDirs.push(dataDir);
  const cupsSettings = cupsServerSettings(dataDir);
  const printers = new InMemoryPrinterRepository();
  const registry = new AdapterRegistry();
  const adapter = options.cups !== undefined
    ? options.cups
    : new CupsPrinterAdapter({
        server: options.server ?? 'env-default:631',
        runCapture: options.runCapture ?? reachableClient(),
        adminPost: options.adminPost ?? probeOk(),
      });
  if (options.cups === undefined && !options.noCups) registry.registerAdapter(adapter as CupsPrinterAdapter);
  if (options.extraAdapter) registry.registerAdapter(options.extraAdapter);
  const audit = new InMemoryAuditRepository();
  const createPrinter = new CreatePrinterService(printers, new InMemoryEventBus(), audit);
  const provisioning = new CupsProvisioningService(
    adapter as CupsPrinterAdapter,
    printers,
    createPrinter,
    audit,
  );
  await printerRoutes(app, {
    printers,
    registry,
    createPrinter,
    updatePrinterMetadata: new UpdatePrinterMetadataService(printers, audit),
    getPrinterStatus: new GetPrinterStatusService(printers, registry),
    ...(options.noCups ? {} : { cups: adapter as CupsPrinterAdapter }),
    cupsSettings: options.cupsSettings === false ? undefined : cupsSettings,
    ...(options.cupsProvisioning
      ? { cupsProvisioning: options.cupsProvisioning as CupsProvisioningService }
      : options.realCupsProvisioning
        ? { cupsProvisioning: provisioning }
        : {}),
    ...(options.cupsAdmin ? { cupsAdmin: options.cupsAdmin as never } : {}),
    ...(options.probeDirect ? { probeDirect: options.probeDirect } : {}),
  });
  return {
    app,
    adapter: adapter as CupsPrinterAdapter,
    printers,
    provisioning,
    token: app.jwt.sign({ sub: 'operator', role: 'ADMIN' }),
    dataDir,
    settingsFile: join(dataDir, 'cups-server.conf'),
  };
}

function putServer(h: Harness, server: string) {
  return h.app.inject({
    method: 'PUT',
    url: '/printers/cups-server',
    headers: { authorization: `Bearer ${h.token}` },
    payload: { server },
  });
}

function getJson(h: Harness, url: string) {
  return h.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${h.token}` } });
}

describe('PUT /printers/cups-server', () => {
  it('connects to a reachable CUPS that has zero printer queues', async () => {
    const h = await buildHarness({
      runCapture: capture({
        'lpstat -r': { exitCode: 0, stdout: 'scheduler is running\n' },
        'lpstat -p': { exitCode: 1, stderr: 'lpstat: No destinations added.\n' },
        'lpstat -v': { exitCode: 1, stderr: 'lpstat: No destinations added.\n' },
      }),
    });

    const response = await putServer(h, 'printops-cups:631');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ server: 'printops-cups:631' });

    // The setting is saved and applied.
    expect(readFileSync(h.settingsFile, 'utf8').trim()).toBe('printops-cups:631');
    expect(h.adapter.getServer()).toBe('printops-cups:631');

    // The queue endpoint is an empty array, not a connectivity error.
    const queues = await getJson(h, '/printers/cups-queues');
    expect(queues.statusCode).toBe(200);
    expect(queues.json()).toEqual([]);

    // The UI's own server read reflects the accepted value.
    const stored = await getJson(h, '/printers/cups-server');
    expect(stored.json()).toEqual({ server: 'printops-cups:631' });
  });

  it('lists the queues that already exist', async () => {
    const h = await buildHarness({
      runCapture: capture({
        'lpstat -r': { exitCode: 0, stdout: 'scheduler is running\n' },
        'lpstat -p': { exitCode: 0, stdout: 'printer RAWTEST is idle.  enabled since Thu 27 Nov 2026\n' },
        'lpstat -v': { exitCode: 0, stdout: 'device for RAWTEST: socket://192.0.2.10:9100\n' },
      }),
      adminPost: probeOk(0x0000),
    });

    expect((await putServer(h, 'printops-cups:631')).statusCode).toBe(200);
    const queues = await getJson(h, '/printers/cups-queues');
    expect(queues.statusCode).toBe(200);
    expect(queues.json()).toEqual([{ name: 'RAWTEST', registered: false, deviceUri: 'socket://192.0.2.10:9100' }]);
  });

  it.each([
    {
      outcome: 'an unreachable endpoint',
      adminPost: vi.fn(async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); }),
      status: 422,
      code: 'CUPS_UNREACHABLE',
    },
    {
      outcome: 'a DNS failure',
      adminPost: vi.fn(async () => { throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }); }),
      status: 422,
      code: 'CUPS_DNS_FAILED',
    },
    {
      outcome: 'a connection timeout',
      adminPost: vi.fn(async () => { throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }); }),
      status: 504,
      code: 'CUPS_TIMEOUT',
    },
    {
      outcome: 'rejected credentials',
      adminPost: vi.fn(async () => ({ httpStatus: 401, body: Buffer.alloc(0) })),
      status: 502,
      code: 'CUPS_AUTH_FAILED',
    },
  ])('reports $outcome with its own status and never saves the server', async ({ adminPost, status, code }) => {
    const h = await buildHarness({ adminPost: adminPost as never });
    const response = await putServer(h, 'broken-cups:631');
    expect(response.statusCode).toBe(status);
    const body = response.json() as { code: string; message: string; diagnostics: { operation: string; endpoint: string } };
    expect(body.code).toBe(code);
    expect(body.diagnostics).toMatchObject({ operation: 'assertServerReachable', endpoint: 'broken-cups:631' });
    expect(existsSync(h.settingsFile)).toBe(false);
    expect(h.adapter.getServer()).toBe('env-default:631');
  });

  it('reports a missing CUPS client as a broken image, not a network outage', async () => {
    const h = await buildHarness({
      runCapture: capture({ 'lpstat -r': { spawnError: { code: 'ENOENT', message: 'spawn lpstat ENOENT' } } }),
    });
    const response = await putServer(h, 'printops-cups:631');
    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({ code: 'CUPS_CLIENT_MISSING' });
    expect(existsSync(h.settingsFile)).toBe(false);
  });

  it('uses the requested server, not the environment or saved default', async () => {
    const adminPost = probeOk();
    const h = await buildHarness({ adminPost, server: 'env-default:631' });
    const response = await putServer(h, 'printops-cups:631');

    expect(response.statusCode).toBe(200);
    expect(adminPost).toHaveBeenCalledTimes(1);
    const target = adminPost.mock.calls[0]![0] as unknown as { hostname?: string };
    expect(target.hostname).toBe('printops-cups');
    expect(h.adapter.getServer()).toBe('printops-cups:631');
  });

  it('reports a stale adapter build instead of CUPS_UNREACHABLE', async () => {
    // Simulates an image that copied an older @printerops/adapters/dist.
    const staleAdapter = {
      adapterName: 'CupsPrinterAdapter',
      getServer: () => '',
      setServer: () => undefined,
      listPrinters: async () => [],
      listQueueDevices: async () => ({}),
      // assertServerReachable is absent
    };
    const h = await buildHarness({ cups: staleAdapter });
    const response = await putServer(h, 'printops-cups:631');
    expect(response.statusCode).toBe(500);
    const body = response.json() as { code: string; message: string };
    expect(body.code).toBe('CUPS_ADAPTER_CONTRACT_MISMATCH');
    expect(body.message).toContain('assertServerReachable');
  });

  it('propagates an unexpected internal error as a real 500 with diagnostics and a log', async () => {
    const logLines: string[] = [];
    class ExplodingAdapter extends CupsPrinterAdapter {
      override async assertServerReachable(): Promise<void> {
        throw new Error('internal adapter bug: cannot read state');
      }
    }
    const h = await buildHarness({
      cups: new ExplodingAdapter({ runCapture: reachableClient() }),
      logLines,
    });
    const response = await putServer(h, 'printops-cups:631');
    expect(response.statusCode).toBe(500);
    const body = response.json() as { code: string; message: string; diagnostics: { message: string } };
    expect(body.code).toBe('CUPS_INTERNAL_ERROR');
    expect(body.message).toContain('internal adapter bug');
    expect(body.diagnostics.message).toContain('internal adapter bug');

    // The original exception is logged, not swallowed.
    const logs = logLines.join('');
    expect(logs).toContain('CUPS failure: CUPS_INTERNAL_ERROR');
    expect(logs).toContain('assertServerReachable');
    expect(logs).toContain('internal adapter bug');
  });

  it('logs structured diagnostics for a network failure', async () => {
    const logLines: string[] = [];
    const h = await buildHarness({
      adminPost: vi.fn(async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); }) as never,
      logLines,
    });
    expect((await putServer(h, 'printops-cups:631')).statusCode).toBe(422);
    const logs = logLines.join('');
    expect(logs).toContain('CUPS failure: CUPS_UNREACHABLE');
    expect(logs).toContain('printops-cups:631');
    expect(logs).toContain('ECONNREFUSED');
  });

  it('validates the address before touching CUPS', async () => {
    const h = await buildHarness();
    const response = await putServer(h, 'http://not-a-host:631');
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('reports a scheduler that is not running separately from an unreachable host', async () => {
    const h = await buildHarness({
      runCapture: capture({ 'lpstat -r': { exitCode: 0, stdout: 'scheduler is not running\n' } }),
    });
    const response = await putServer(h, 'printops-cups:631');
    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({ code: 'CUPS_SCHEDULER_UNAVAILABLE' });
  });

  it('returns an error for queue enumeration when CUPS is genuinely unreachable', async () => {
    const h = await buildHarness({
      runCapture: capture({ 'lpstat -p': { exitCode: 1, stderr: 'lpstat: Scheduler is not running.\n' } }),
      adminPost: probeOk(),
    });
    const response = await getJson(h, '/printers/cups-queues');
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: 'CUPS_UNREACHABLE' });
  });

  it('still rejects the setting when settings persistence is unavailable', async () => {
    const h = await buildHarness({ cupsSettings: false });
    const response = await putServer(h, 'printops-cups:631');
    expect(response.statusCode).toBe(404);
  });
});

describe('GET /printers/cups-queues', () => {
  it('returns an empty array instead of CUPS_UNREACHABLE for zero queues', async () => {
    const h = await buildHarness({
      runCapture: capture({
        'lpstat -p': { exitCode: 1, stderr: 'lpstat: No destinations added.\n' },
        'lpstat -v': { exitCode: 1, stderr: 'lpstat: No destinations added.\n' },
      }),
    });
    const response = await getJson(h, '/printers/cups-queues');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([]);
  });
});


describe('PUT /printers/cups-admin', () => {
  async function buildAdminHarness(verification: CupsAdminCredentialProbe) {
    const save = vi.fn(async () => undefined);
    const cupsAdmin = {
      read: async () => ({ user: 'print', password: 'Good-Pass1!' }),
      save,
      clear: async () => undefined,
      status: async () => ({ configured: true, user: 'print', source: 'file' }),
    };
    class VerifyingAdapter extends CupsPrinterAdapter {
      override async verifyAdminCredentials(): Promise<CupsAdminCredentialProbe> {
        return verification;
      }
    }
    const h = await buildHarness({
      cups: new VerifyingAdapter({ server: 'cups:631', runCapture: reachableClient() }),
      cupsAdmin,
    });
    return { ...h, save };
  }

  function putAdmin(h: { app: ReturnType<typeof Fastify>; token: string }, user: string, password: string) {
    return h.app.inject({
      method: 'PUT',
      url: '/printers/cups-admin',
      headers: { authorization: `Bearer ${h.token}` },
      payload: { user, password },
    });
  }

  it('saves an account the scheduler accepts', async () => {
    const h = await buildAdminHarness({ ok: true, httpStatus: 200 });
    const response = await putAdmin(h, 'print', 'Good-Pass1!');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ configured: true, verified: true });
    expect(h.save).toHaveBeenCalledWith({ user: 'print', password: 'Good-Pass1!' });
  });

  it('rejects an account CUPS refuses and does not save it', async () => {
    const h = await buildAdminHarness({
      ok: false,
      reason: 'unauthorized',
      httpStatus: 401,
      message: 'CUPS rejected the administrator credentials (HTTP 401)',
    });
    const response = await putAdmin(h, 'print', 'wrong-password');
    expect(response.statusCode).toBe(403);
    const body = response.json() as { code: string; message: string };
    expect(body.code).toBe('CUPS_ADMIN_REQUIRED');
    expect(body.message).toContain('lpadmin');
    expect(h.save).not.toHaveBeenCalled();
  });

  it('keeps the account when CUPS is temporarily unreachable', async () => {
    const h = await buildAdminHarness({
      ok: false,
      reason: 'unreachable',
      message: 'connect ECONNREFUSED 127.0.0.1:1',
      errorCode: 'ECONNREFUSED',
    });
    const response = await putAdmin(h, 'print', 'Good-Pass1!');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ verified: false, verification: 'unreachable' });
    expect(h.save).toHaveBeenCalledTimes(1);
  });
});

/**
 * A station deployed from the station stack gets its CUPS account from
 * `CUPS_ADMIN_USER`/`CUPS_ADMIN_PASSWORD`: the CUPS container provisions that
 * user (infra/docker/cups/bootstrap.sh) and the app only reads it. The dialog
 * must therefore never ask for a password on such a station, and an in-app save
 * must not silently pretend to change anything.
 */
describe('deployment-managed CUPS administrator account', () => {
  function managedAdmin(credentials?: { user: string; password: string }) {
    const save = vi.fn(async () => undefined);
    const clear = vi.fn(async () => undefined);
    return {
      read: async () => credentials,
      save,
      clear,
      status: async () => ({ configured: true, user: 'printops', source: 'env', managed: true }),
    };
  }

  function adapterVerifying(probe: CupsAdminCredentialProbe) {
    return class VerifyingAdapter extends CupsPrinterAdapter {
      override async verifyAdminCredentials(): Promise<CupsAdminCredentialProbe> {
        return probe;
      }
    };
  }

  async function buildManagedHarness(
    probe: CupsAdminCredentialProbe,
    credentials?: { user: string; password: string },
  ) {
    const admin = managedAdmin(credentials);
    const Adapter = adapterVerifying(probe);
    const h = await buildHarness({
      cups: new Adapter({ server: 'printops-cups:631', runCapture: reachableClient() }),
      cupsAdmin: admin,
    });
    return { ...h, admin };
  }

  const credentials = { user: 'printops', password: 'from-deployment' };

  it('reports the deployment account as managed and read-only', async () => {
    const h = await buildManagedHarness({ ok: true, httpStatus: 200 }, credentials);
    const response = await getJson(h, '/printers/cups-admin');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ configured: true, user: 'printops', source: 'env', managed: true });
  });

  it('refuses to overwrite the account the deployment provisions', async () => {
    const h = await buildManagedHarness({ ok: true, httpStatus: 200 }, credentials);
    const response = await h.app.inject({
      method: 'PUT',
      url: '/printers/cups-admin',
      headers: { authorization: `Bearer ${h.token}` },
      payload: { user: 'operator', password: 'Typed-in-the-ui1!' },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'CUPS_ADMIN_MANAGED' });
    expect(h.admin.save).not.toHaveBeenCalled();
  });

  it('refuses to clear the account the deployment provisions', async () => {
    const h = await buildManagedHarness({ ok: true, httpStatus: 200 }, credentials);
    const response = await h.app.inject({
      method: 'DELETE',
      url: '/printers/cups-admin',
      headers: { authorization: `Bearer ${h.token}` },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'CUPS_ADMIN_MANAGED' });
    expect(h.admin.clear).not.toHaveBeenCalled();
  });

  it('checks the deployment account without saving it', async () => {
    const h = await buildManagedHarness({ ok: true, httpStatus: 200 }, credentials);
    const response = await h.app.inject({
      method: 'POST',
      url: '/printers/cups-admin/verify',
      headers: { authorization: `Bearer ${h.token}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ configured: true, user: 'printops', ok: true, httpStatus: 200 });
    expect(h.admin.save).not.toHaveBeenCalled();
  });

  it('reports a rejected deployment account so the dialog can explain it', async () => {
    const h = await buildManagedHarness({
      ok: false,
      reason: 'unauthorized',
      httpStatus: 401,
      message: 'CUPS rejected the administrator credentials (HTTP 401)',
    }, credentials);
    const response = await h.app.inject({
      method: 'POST',
      url: '/printers/cups-admin/verify',
      headers: { authorization: `Bearer ${h.token}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      configured: true,
      ok: false,
      reason: 'unauthorized',
      httpStatus: 401,
    });
  });

  it('answers "missing" when the station has no account at all', async () => {
    const h = await buildManagedHarness({ ok: true, httpStatus: 200 }, undefined);
    const response = await h.app.inject({
      method: 'POST',
      url: '/printers/cups-admin/verify',
      headers: { authorization: `Bearer ${h.token}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ configured: false, ok: false, reason: 'missing' });
  });
});

describe('GET /printers/cups-ppds', () => {
  it('lists the drivers the CUPS server can install, filtered by search', async () => {
    const h = await buildHarness({ runCapture: capture({ 'lpinfo -m': { stdout: `EPSON/tm-ba-thermal-rastertotmtr-203.ppd EPSON TM Thermal (203dpi)\nEPSON/tm-ba-thermal-rastertotmtr-180.ppd EPSON TM Thermal (180dpi)\nfoomatic-db-compressed-ppds:0/ppd/foomatic-ppd/HP-LaserJet-4.ppd HP LaserJet 4 Foomatic/ljet4` } }) });
    const response = await getJson(h, '/printers/cups-ppds?search=epson&limit=10');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      ppds: [
        { name: 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd', makeModel: 'EPSON TM Thermal (203dpi)' },
        { name: 'EPSON/tm-ba-thermal-rastertotmtr-180.ppd', makeModel: 'EPSON TM Thermal (180dpi)' },
      ],
    });
  });

  it('returns an empty list when no driver matches', async () => {
    const h = await buildHarness({ runCapture: capture({ 'lpinfo -m': { stdout: `EPSON/tm-ba-thermal-rastertotmtr-203.ppd EPSON TM Thermal (203dpi)\nEPSON/tm-ba-thermal-rastertotmtr-180.ppd EPSON TM Thermal (180dpi)\nfoomatic-db-compressed-ppds:0/ppd/foomatic-ppd/HP-LaserJet-4.ppd HP LaserJet 4 Foomatic/ljet4` } }) });
    const response = await getJson(h, '/printers/cups-ppds?search=no-such-driver');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ppds: [] });
  });

  it('reports a stale adapter build instead of an empty driver list', async () => {
    const staleAdapter = {
      adapterName: 'CupsPrinterAdapter',
      getServer: () => 'cups:631',
      setServer: () => undefined,
      assertServerReachable: async () => undefined,
      listPrinters: async () => [],
      listQueueDevices: async () => ({}),
      // listPpds is absent
    };
    const h = await buildHarness({ cups: staleAdapter });
    const response = await getJson(h, '/printers/cups-ppds');
    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({ code: 'CUPS_ADAPTER_CONTRACT_MISMATCH' });
  });

  it('maps a driver-list failure to the CUPS error contract', async () => {
    const h = await buildHarness({
      runCapture: capture({ 'lpinfo -m': { exitCode: 1, stderr: 'lpstat: Scheduler is not running.\n' } }),
    });
    const response = await getJson(h, '/printers/cups-ppds');
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: 'CUPS_UNREACHABLE' });
  });
});

describe('POST /printers/cups-queues with a chosen driver', () => {
  function fakeProvisioning(overrides: { created?: boolean; error?: unknown } = {}) {
    const calls: Array<Record<string, unknown>> = [];
    const createQueue = vi.fn(async (input: Record<string, unknown>) => {
      calls.push(input);
      if (overrides.error) throw overrides.error;
      return {
        queue: input['queue'] ?? 'PRINT_192_168_10_164',
        deviceUri: input['deviceUri'],
        ppdName: input['ppdName'] ?? 'raw',
        created: overrides.created ?? true,
        registered: true,
        printer: { id: 'printer-1', code: 'CUPS_x', name: 'x', protocol: 'cups', connectionUri: 'cups://x', isActive: true },
        device: { host: '192.168.10.164', uri: input['deviceUri'], secure: false, formats: [], driverless: false },
        readiness: { ready: true, reasons: [] },
      };
    });
    return { createQueue, calls };
  }

  it('creates an Epson TM queue from a device URI and vendor PPD', async () => {
    const provisioning = fakeProvisioning();
    const h = await buildHarness({ cupsProvisioning: provisioning });
    const response = await h.app.inject({
      method: 'POST',
      url: '/printers/cups-queues',
      headers: { authorization: `Bearer ${h.token}` },
      payload: {
        queue: 'epsonTM-L100',
        deviceUri: 'escposack://192.168.10.164:9100',
        ppdName: 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd',
        adminUser: 'printops',
        adminPassword: 'Passw0rd!',
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      queue: 'epsonTM-L100',
      ppdName: 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd',
      created: true,
    });
    expect(provisioning.calls[0]).toMatchObject({
      queue: 'epsonTM-L100',
      deviceUri: 'escposack://192.168.10.164:9100',
      ppdName: 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd',
    });
  });

  it('keeps the automatic driver choice when no PPD is sent', async () => {
    const provisioning = fakeProvisioning();
    const h = await buildHarness({ cupsProvisioning: provisioning });
    const response = await h.app.inject({
      method: 'POST',
      url: '/printers/cups-queues',
      headers: { authorization: `Bearer ${h.token}` },
      payload: { queue: 'AUTO_QUEUE', deviceUri: 'socket://192.168.10.30:9100' },
    });
    expect(response.statusCode).toBe(201);
    expect(provisioning.calls[0]).toMatchObject({ queue: 'AUTO_QUEUE', deviceUri: 'socket://192.168.10.30:9100' });
    expect(provisioning.calls[0]!['ppdName']).toBeUndefined();
  });

  it('saves a per-request CUPS administrator account with the field names the validator expects', async () => {
    const save = vi.fn(async () => undefined);
    const cupsAdmin = {
      read: async () => ({ user: 'printops', password: 'Integration-Pass1!' }),
      save,
      clear: async () => undefined,
      status: async () => ({ configured: true, user: 'printops', source: 'file' }),
    };
    const provisioning = fakeProvisioning();
    const h = await buildHarness({ cupsProvisioning: provisioning, cupsAdmin });
    const response = await h.app.inject({
      method: 'POST',
      url: '/printers/cups-queues',
      headers: { authorization: `Bearer ${h.token}` },
      payload: {
        queue: 'epsonTM-L100',
        deviceUri: 'escposack://192.168.10.164:9100',
        ppdName: 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd',
        adminUser: 'printops',
        adminPassword: 'Integration-Pass1!',
      },
    });
    expect(response.statusCode).toBe(201);
    expect(save).toHaveBeenCalledWith({ user: 'printops', password: 'Integration-Pass1!' });
  });

  it('returns the CUPS administrator-required error unchanged', async () => {
    const provisioning = fakeProvisioning({ error: new AppError('CUPS_ADMIN_REQUIRED', 'CUPS needs administrator credentials', 403) });
    const h = await buildHarness({ cupsProvisioning: provisioning });
    const response = await h.app.inject({
      method: 'POST',
      url: '/printers/cups-queues',
      headers: { authorization: `Bearer ${h.token}` },
      payload: { queue: 'Q1', deviceUri: 'socket://192.168.10.30:9100' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'CUPS_ADMIN_REQUIRED' });
  });
});

/** IPP response carrying just enough queue state for the readiness read. */
function ippQueueState(): Buffer {
  const header = Buffer.alloc(9);
  header[0] = 0x02;
  header[1] = 0x00;
  header.writeUInt16BE(0x0000, 2);
  header.writeUInt32BE(1, 4);
  header[8] = 0x01;
  return Buffer.concat([
    header,
    Buffer.from([0x04]),
    encodeIppAttribute(IPP_TAGS.enumeration, 'printer-state', 3),
    Buffer.from([0x03]),
  ]);
}

describe('POST /printers/cups-queues with an uploaded PPD', () => {
  const PPD = Buffer.from([
    '*PPD-Adobe: "4.3"',
    '*FormatVersion: "4.3"',
    '*NickName: "Epson TM-L100"',
    '*End:',
    '',
  ].join('\n'));

  function queueCreation(input: Record<string, unknown>) {
    return {
      queue: input['queue'] ?? 'epsonTM-L100',
      deviceUri: input['deviceUri'],
      ppdName: input['ppdName'] ?? 'Epson_TM-L100.ppd',
      created: true,
      registered: true,
      printer: { id: 'printer-1', code: 'CUPS_x', name: 'x', protocol: 'cups', connectionUri: 'cups://x', isActive: true },
      device: { host: '192.168.10.164', uri: input['deviceUri'], secure: false, formats: [], driverless: false },
      readiness: { ready: true, reasons: [] },
    };
  }

  function postQueue(h: Harness, payload: Record<string, unknown>) {
    return h.app.inject({
      method: 'POST',
      url: '/printers/cups-queues',
      headers: { authorization: `Bearer ${h.token}` },
      payload,
    });
  }

  it('decodes the base64 upload and hands the bytes to the provisioning service', async () => {
    const createQueue = vi.fn(async (input: Record<string, unknown>) => queueCreation(input));
    const h = await buildHarness({ cupsProvisioning: { createQueue } });

    const response = await postQueue(h, {
      queue: 'epsonTM-L100',
      deviceUri: 'escposack://192.168.10.164:9100',
      ppdFile: { fileName: 'Epson TM-L100.ppd', contentBase64: PPD.toString('base64') },
    });

    expect(response.statusCode).toBe(201);
    expect(createQueue).toHaveBeenCalledTimes(1);
    const passed = createQueue.mock.calls[0]![0] as {
      ppdFile?: { fileName: string; content: Buffer };
      ppdName?: string;
    };
    expect(passed.ppdFile?.fileName).toBe('Epson TM-L100.ppd');
    expect(Buffer.isBuffer(passed.ppdFile?.content)).toBe(true);
    expect(passed.ppdFile!.content.equals(PPD)).toBe(true);
    // The upload is the only driver source.
    expect(passed.ppdName).toBeUndefined();
  });

  it('rejects a corrupt base64 upload with CUPS_PPD_INVALID before calling the service', async () => {
    const createQueue = vi.fn(async (input: Record<string, unknown>) => queueCreation(input));
    const h = await buildHarness({ cupsProvisioning: { createQueue } });

    const response = await postQueue(h, {
      queue: 'epsonTM-L100',
      deviceUri: 'escposack://192.168.10.164:9100',
      ppdFile: { fileName: 'Epson TM-L100.ppd', contentBase64: '*** not base64 ***' },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: 'CUPS_PPD_INVALID' });
    expect(createQueue).not.toHaveBeenCalled();
  });

  it('rejects a non-PPD upload through the route with 422 CUPS_PPD_INVALID', async () => {
    const h = await buildHarness({ realCupsProvisioning: true });

    const response = await postQueue(h, {
      queue: 'NOT_A_PPD',
      deviceUri: 'socket://192.168.10.30:9100',
      ppdFile: {
        fileName: 'notes.ppd',
        contentBase64: Buffer.from('%PDF-1.4 this is not a printer description').toString('base64'),
      },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: 'CUPS_PPD_INVALID' });
  });

  it('rejects an upload above 2 MiB instead of returning a body-limit failure', async () => {
    const h = await buildHarness({ realCupsProvisioning: true });
    const oversized = Buffer.concat([Buffer.from('*PPD-Adobe: "4.3"\n'), Buffer.alloc(2 * 1024 * 1024)]);

    const response = await postQueue(h, {
      queue: 'BIG_PPD',
      deviceUri: 'socket://192.168.10.30:9100',
      ppdFile: { fileName: 'big.ppd', contentBase64: oversized.toString('base64') },
    });

    expect(response.statusCode).toBe(422);
    const body = response.json() as { code: string; message: string };
    expect(body.code).toBe('CUPS_PPD_INVALID');
    expect(body.message).toContain('2 MiB');
  });

  it('creates the queue through CUPS with the uploaded PPD bytes and the IPP media type', async () => {
    const posts: Array<{ path: string; body: Buffer; contentType?: string }> = [];
    const adminPost = vi.fn(async (
      _target: unknown,
      path: string,
      body: Buffer,
      options?: { contentType?: string },
    ) => {
      posts.push({ path, body, contentType: options?.contentType });
      return body.readUInt16BE(2) === 0x4003
        ? { httpStatus: 200, body: ippResponse(0x0000) }
        : { httpStatus: 200, body: ippQueueState() };
    });
    const h = await buildHarness({ realCupsProvisioning: true, adminPost: adminPost as never });

    const response = await postQueue(h, {
      queue: 'epsonTM-L100',
      deviceUri: 'escposack://192.168.10.164:9100',
      ppdFile: { fileName: 'Epson TM-L100.ppd', contentBase64: PPD.toString('base64') },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      queue: 'epsonTM-L100',
      ppdName: 'Epson_TM-L100.ppd',
      created: true,
    });
    const add = posts.find((post) => post.body.readUInt16BE(2) === 0x4003);
    expect(add?.path).toBe('/admin/');
    // CUPS routes by Content-Type: only application/ipp reaches the IPP handler.
    // The driver bytes are appended to the IPP message; labelling the body
    // application/vnd.cups-ppd reached the web UI and never installed the PPD.
    expect(add?.contentType).toBeUndefined();
    const body = add!.body;
    const start = body.indexOf(PPD);
    expect(start).toBeGreaterThan(9);
    expect(body[start - 1]).toBe(0x03);
    expect(body.subarray(start).equals(PPD)).toBe(true);
    expect(body.includes(Buffer.from('Epson_TM-L100.ppd'))).toBe(true);
  });
});

describe('POST /printers/direct-check', () => {
  /** Probe double: records the target and answers with a direct-print verdict. */
  function fakeProbe(overrides: Partial<DirectPrinterProbe> = {}) {
    const calls: DirectPrinterProbeInput[] = [];
    const probeDirect = vi.fn(async (input: DirectPrinterProbeInput): Promise<DirectPrinterProbe> => {
      calls.push(input);
      return {
        host: input.host,
        port: input.port ?? 9100,
        reachable: true,
        language: 'zpl',
        model: 'ZTC ZD230-203dpi ZPL',
        evidence: ['TCP 9100 accepted a connection and received the ZPL ~HI identification'],
        ippReachable: false,
        recommendedPath: 'DIRECT',
        statusChannel: 'zpl-host-status',
        statusSample: { code: 'online', message: 'ZPL ~HS: ready' },
        verificationAdvice: {
          code: 'VERIFIED',
          message: "PrintOps can verify this printer's state after each job over ZPL ~HS",
        },
        ...overrides,
      };
    });
    return { probeDirect, calls };
  }

  function postDirect(h: Harness, payload: Record<string, unknown>, token?: string) {
    return h.app.inject({
      method: 'POST',
      url: '/printers/direct-check',
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
      payload,
    });
  }

  it('returns the probe verdict for a device that prints without CUPS', async () => {
    const probe = fakeProbe();
    const h = await buildHarness({ probeDirect: probe.probeDirect });

    const response = await postDirect(h, { host: '192.168.10.50' }, h.token);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      host: '192.168.10.50',
      port: 9100,
      reachable: true,
      language: 'zpl',
      model: 'ZTC ZD230-203dpi ZPL',
      ippReachable: false,
      recommendedPath: 'DIRECT',
      statusChannel: 'zpl-host-status',
      statusSample: { code: 'online' },
      verificationAdvice: { code: 'VERIFIED' },
    });
    expect(probe.calls).toEqual([{ host: '192.168.10.50' }]);
  });

  it('returns the delivery-only channel and the ENABLE_SNMP advice unchanged', async () => {
    const probe = fakeProbe({
      statusChannel: 'none',
      statusSample: undefined,
      verificationAdvice: {
        code: 'ENABLE_SNMP',
        message: 'Enable SNMP v2c on the printer and set snmpHost / snmpCommunity in PrintOps',
      },
    });
    const h = await buildHarness({ probeDirect: probe.probeDirect });

    const response = await postDirect(h, { host: '192.168.10.50' }, h.token);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      statusChannel: 'none',
      verificationAdvice: {
        code: 'ENABLE_SNMP',
        message: 'Enable SNMP v2c on the printer and set snmpHost / snmpCommunity in PrintOps',
      },
    });
    expect(response.json().statusSample).toBeUndefined();
  });

  it('returns USE_CUPS for a device only reachable over IPP', async () => {
    const probe = fakeProbe({
      reachable: false,
      language: 'unknown',
      model: undefined,
      ippReachable: true,
      recommendedPath: 'CUPS_OR_IPP',
      statusChannel: 'none',
      statusSample: undefined,
      verificationAdvice: { code: 'USE_CUPS', message: 'Add this printer through CUPS' },
    });
    const h = await buildHarness({ probeDirect: probe.probeDirect });

    const response = await postDirect(h, { host: '192.168.10.70' }, h.token);

    expect(response.json()).toMatchObject({
      recommendedPath: 'CUPS_OR_IPP',
      statusChannel: 'none',
      verificationAdvice: { code: 'USE_CUPS' },
    });
  });

  it('passes an explicit port through and accepts a pasted host:port', async () => {
    const probe = fakeProbe({ language: 'escpos', model: 'EPSON TM-T88V' });
    const h = await buildHarness({ probeDirect: probe.probeDirect });

    expect((await postDirect(h, { host: '192.168.10.60', port: 9200 }, h.token)).statusCode).toBe(200);
    expect((await postDirect(h, { host: '192.168.10.61:9101' }, h.token)).statusCode).toBe(200);
    expect(probe.calls).toEqual([
      { host: '192.168.10.60', port: 9200 },
      { host: '192.168.10.61', port: 9101 },
    ]);
  });

  it('rejects an empty or URI-shaped host with the shared validation error and never probes', async () => {
    const probe = fakeProbe();
    const h = await buildHarness({ probeDirect: probe.probeDirect });

    for (const host of ['   ', 'socket://192.168.10.50:9100', 'http://192.168.10.50']) {
      const response = await postDirect(h, { host }, h.token);
      expect(response.statusCode, host).toBe(400);
      expect(response.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
    }
    expect(probe.probeDirect).not.toHaveBeenCalled();
  });

  it('needs no CUPS scheduler or CUPS adapter', async () => {
    const probe = fakeProbe();
    const h = await buildHarness({ probeDirect: probe.probeDirect, noCups: true });

    const response = await postDirect(h, { host: '192.168.10.50' }, h.token);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ recommendedPath: 'DIRECT' });
    // The CUPS-only read fails on this station, which is exactly the point:
    // the direct-printing answer must not depend on it.
    expect((await getJson(h, '/printers/cups-server')).statusCode).toBe(404);
  });

  it('surfaces the adapter status channel through GET /printers/:id/status', async () => {
    const calls: Array<Record<string, unknown> | undefined> = [];
    const fakeAdapter: PrinterAdapterPort = {
      protocol: 'raw_tcp_9100',
      adapterName: 'FakeRawStatusAdapter',
      detect: async () => true,
      getStatus: async (_uri, metadata) => {
        calls.push(metadata);
        return {
          printerId: '',
          code: 'error',
          message: 'ZPL ~HS: paper out',
          detected: true,
          rawStatus: 'zpl-host-status,error,paperOut=true',
          rawState: 'paperOut=true',
          checkedAt: new Date(),
        };
      },
      getCapabilities: async () => ({
        colorSupported: false,
        duplexSupported: false,
        maxPageWidth: 104,
        maxPageHeight: 9_999,
        supportedMediaTypes: ['label'],
        supportedResolutions: ['203dpi'],
        maxCopies: 1,
      }),
      executeCommand: async () => ({ success: true }),
      printTestPage: async () => ({ success: true }),
      listQueue: async () => [],
      cancelJob: async () => ({ success: false }),
    };
    const h = await buildHarness({ noCups: true, extraAdapter: fakeAdapter });
    const printer = await h.printers.create({
      name: 'Ward labels',
      protocol: 'raw_tcp_9100',
      connectionUri: 'tcp://192.168.10.50:9100',
      metadata: { snmpHost: '192.168.10.50', snmpCommunity: 'ward' },
    });

    const response = await getJson(h, `/printers/${printer.id}/status`);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      code: 'error',
      detected: true,
      rawStatus: 'zpl-host-status,error,paperOut=true',
      rawState: 'paperOut=true',
    });
    // The service hands the adapter the printer metadata, which is how the
    // SNMP hint and declared language reach the status query.
    expect(calls[0]).toMatchObject({
      snmpHost: '192.168.10.50',
      snmpCommunity: 'ward',
      printerName: 'Ward labels',
    });
  });

  it('requires the printer:read permission', async () => {
    const probe = fakeProbe();
    const h = await buildHarness({ probeDirect: probe.probeDirect });
    const runnerToken = h.app.jwt.sign({ sub: 'runner-1', role: 'ADMIN', kind: 'runner' });

    expect((await postDirect(h, { host: '192.168.10.50' })).statusCode).toBe(401);
    expect((await postDirect(h, { host: '192.168.10.50' }, runnerToken)).statusCode).toBe(403);
    expect(probe.probeDirect).not.toHaveBeenCalled();
  });
});
