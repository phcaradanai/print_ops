import { describe, it, expect, vi } from 'vitest';
import { CupsPrinterAdapter } from './cups-printer.adapter.js';
import { CupsError } from './cups-errors.js';
import {
  captureCupsCommand,
  cupsCommandError,
  isEmptyDestinationList,
  type CupsCommandCapture,
  type CupsCommandResult,
} from './cups-command.js';
import type { ippPostRequest } from '../windows/ipp-printer-client.js';

/** Minimal well-formed IPP response: version, status, request id, end tag. */
function ippResponse(statusCode: number): Buffer {
  const body = Buffer.alloc(9);
  body[0] = 0x02;
  body[1] = 0x00;
  body.writeUInt16BE(statusCode, 2);
  body.writeUInt32BE(1, 4);
  body[8] = 0x03;
  return body;
}

/** A real empty CUPS answers the root Get-Printer-Attributes with 0x0406. */
const EMPTY_CUPS_IPP_STATUS = 0x0406;

function probeOk(statusCode = EMPTY_CUPS_IPP_STATUS, httpStatus = 200) {
  return vi.fn(async (_target?: unknown, _path?: string, _body?: Buffer, _options?: unknown) => ({ httpStatus, body: ippResponse(statusCode) }));
}

type CommandOutcome = {
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  timedOut?: boolean;
  spawnError?: { code: string; message: string };
};

/** Build a structured capture that reports exactly what a client would. */
function capture(outcomes: Record<string, CommandOutcome | ((args: string[]) => CommandOutcome)>) {
  const calls: Array<{ file: string; args: string[]; server?: string }> = [];
  const runCapture: CupsCommandCapture = async (file, args, server) => {
    calls.push({ file, args, server });
    const key = `${file} ${args.join(' ')}`.trim();
    const entry = outcomes[key] ?? outcomes[file] ?? { exitCode: 0, stdout: '', stderr: '' };
    const outcome = typeof entry === 'function' ? entry(args) : entry;
    return {
      file,
      args,
      exitCode: outcome.exitCode ?? 0,
      stdout: outcome.stdout ?? '',
      stderr: outcome.stderr ?? '',
      timedOut: outcome.timedOut ?? false,
      ...(outcome.spawnError ? { spawnError: outcome.spawnError } : {}),
    } satisfies CupsCommandResult;
  };
  return { runCapture, calls };
}

function unreachableError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

async function expectCupsCode(promise: Promise<unknown>, code: string): Promise<CupsError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(CupsError);
    const cups = error as CupsError;
    expect(cups.code).toBe(code);
    return cups;
  }
  throw new Error(`Expected a CupsError with code ${code}, but the call succeeded`);
}

describe('CUPS scheduler connectivity', () => {
  it('accepts a reachable scheduler that has zero printer queues', async () => {
    const adminPost = probeOk();
    const h = capture({
      'lpstat -r': { exitCode: 0, stdout: 'scheduler is running\n' },
      // Real CUPS on a healthy scheduler with no destinations.
      'lpstat -p': { exitCode: 1, stdout: '', stderr: 'lpstat: No destinations added.\n' },
      'lpstat -v': { exitCode: 1, stdout: '', stderr: 'lpstat: No destinations added.\n' },
    });
    const adapter = new CupsPrinterAdapter({ server: 'printops-cups:631', runCapture: h.runCapture, adminPost });

    await expect(adapter.assertServerReachable('printops-cups:631')).resolves.toBeUndefined();
    await expect(adapter.listPrinters()).resolves.toEqual([]);
    await expect(adapter.listQueueDevices()).resolves.toEqual({});
    // No probe ever asked for the printer list; only the scheduler root.
    expect(adminPost).toHaveBeenCalledTimes(1);
  });

  it('accepts a reachable scheduler that already has printer queues', async () => {
    const adminPost = probeOk(0x0000);
    const h = capture({
      'lpstat -r': { exitCode: 0, stdout: 'scheduler is running\n' },
      'lpstat -p': { exitCode: 0, stdout: 'printer RAWTEST is idle.  enabled since Thu 27 Nov 2026\n' },
      'lpstat -v': { exitCode: 0, stdout: 'device for RAWTEST: socket://192.0.2.10:9100\n' },
    });
    const adapter = new CupsPrinterAdapter({ server: 'printops-cups:631', runCapture: h.runCapture, adminPost });

    await expect(adapter.assertServerReachable('printops-cups:631')).resolves.toBeUndefined();
    await expect(adapter.listPrinters()).resolves.toEqual(['RAWTEST']);
    await expect(adapter.listQueueDevices()).resolves.toEqual({ RAWTEST: 'socket://192.0.2.10:9100' });
  });

  it('reports an unreachable endpoint as CUPS_UNREACHABLE with diagnostics', async () => {
    const adminPost = vi.fn(async () => {
      throw unreachableError('connect ECONNREFUSED 127.0.0.1:631', 'ECONNREFUSED');
    });
    const adapter = new CupsPrinterAdapter({ runCapture: capture({}).runCapture, adminPost });
    const error = await expectCupsCode(adapter.assertServerReachable('127.0.0.1:631'), 'CUPS_UNREACHABLE');
    expect(error.diagnostic).toMatchObject({ operation: 'assertServerReachable', endpoint: '127.0.0.1:631' });
    expect(error.diagnostic.originalError?.code).toBe('ECONNREFUSED');
  });

  it('separates a DNS failure from an unreachable host', async () => {
    const adminPost = vi.fn(async () => {
      throw unreachableError('getaddrinfo ENOTFOUND no-such-cups', 'ENOTFOUND');
    });
    const adapter = new CupsPrinterAdapter({ runCapture: capture({}).runCapture, adminPost });
    const error = await expectCupsCode(adapter.assertServerReachable('no-such-cups:631'), 'CUPS_DNS_FAILED');
    expect(error.message).toContain('resolve');
  });

  it('reports a connection timeout as CUPS_TIMEOUT', async () => {
    const adminPost = vi.fn(async () => {
      throw unreachableError('CUPS scheduler probe timed out after 8000ms', 'ETIMEDOUT');
    });
    const adapter = new CupsPrinterAdapter({
      runCapture: capture({}).runCapture,
      adminPost,
      connectivityTimeoutMs: 8_000,
    });
    const error = await expectCupsCode(adapter.assertServerReachable('10.255.255.1:631'), 'CUPS_TIMEOUT');
    expect(error.diagnostic.timedOut).toBe(true);
  });

  it('reports rejected credentials as CUPS_AUTH_FAILED, not as an outage', async () => {
    const adapter = new CupsPrinterAdapter({
      runCapture: capture({}).runCapture,
      adminPost: vi.fn(async () => ({ httpStatus: 401, body: Buffer.alloc(0) })),
    });
    await expectCupsCode(adapter.assertServerReachable('cups:631'), 'CUPS_AUTH_FAILED');
  });

  it('reports a denied operation as CUPS_PERMISSION_DENIED', async () => {
    const adapter = new CupsPrinterAdapter({
      runCapture: capture({}).runCapture,
      adminPost: vi.fn(async () => ({ httpStatus: 403, body: Buffer.alloc(0) })),
    });
    await expectCupsCode(adapter.assertServerReachable('cups:631'), 'CUPS_PERMISSION_DENIED');
  });

  it('reports a missing CUPS client binary as a broken image, not a network failure', async () => {
    const h = capture({
      'lpstat -r': { spawnError: { code: 'ENOENT', message: 'spawn lpstat ENOENT' } },
      'lpstat -p': { spawnError: { code: 'ENOENT', message: 'spawn lpstat ENOENT' } },
    });
    const adapter = new CupsPrinterAdapter({ runCapture: h.runCapture, adminPost: probeOk() });
    const error = await expectCupsCode(adapter.assertServerReachable('cups:631'), 'CUPS_CLIENT_MISSING');
    expect(error.message).toContain('cups-client');
    // The same category is reported by the queue listing, not as CUPS_UNREACHABLE.
    await expectCupsCode(adapter.listPrinters(), 'CUPS_CLIENT_MISSING');
  });

  it('lets the CUPS client negotiate TLS when the scheduler requires encryption', async () => {
    // A `DefaultEncryption Required` CUPS answers plaintext IPP with HTTP 426;
    // the CUPS client tools upgrade the connection themselves.
    const h = capture({ 'lpstat -r': { exitCode: 0, stdout: 'scheduler is running\n' } });
    const adapter = new CupsPrinterAdapter({
      runCapture: h.runCapture,
      adminPost: vi.fn(async () => ({ httpStatus: 426, body: Buffer.alloc(0) })),
    });
    await expect(adapter.assertServerReachable('cups:631')).resolves.toBeUndefined();
  });

  it('sends the configured administrator identity with the probe and never logs its password', async () => {
    const adminPost = vi.fn(async (_target?: unknown, _path?: string, _body?: Buffer, _options?: unknown) => ({
      httpStatus: 401,
      body: Buffer.alloc(0),
    }));
    const adapter = new CupsPrinterAdapter({
      runCapture: capture({}).runCapture,
      adminPost,
      credentials: { user: 'cupsadmin', password: 'super-secret-value' },
    });
    const error = await expectCupsCode(adapter.assertServerReachable('cups:631'), 'CUPS_AUTH_FAILED');
    expect(adminPost).toHaveBeenCalledTimes(1);
    expect(adminPost.mock.calls[0]![3]).toMatchObject({ credentials: { user: 'cupsadmin', password: 'super-secret-value' } });
    expect(JSON.stringify(error.diagnostic)).not.toContain('super-secret-value');
    expect(error.message).not.toContain('super-secret-value');
  });

  it('validates the requested server instead of the environment or saved default', async () => {
    const previous = process.env['CUPS_SERVER'];
    process.env['CUPS_SERVER'] = 'env-default:631';
    try {
      const h = capture({ 'lpstat -r': { exitCode: 0, stdout: 'scheduler is running\n' } });
      const adminPost = probeOk();
      const adapter = new CupsPrinterAdapter({ server: 'saved-default:631', runCapture: h.runCapture, adminPost });
      expect(adapter.getServer()).toBe('saved-default:631');

      await adapter.assertServerReachable('printops-cups:631');
      expect(adminPost).toHaveBeenCalledTimes(1);
      const target = adminPost.mock.calls[0]![0] as { kind: string; hostname?: string };
      expect(target).toMatchObject({ kind: 'tcp', hostname: 'printops-cups' });
      // The probe is read-only: it does not silently repoint the adapter.
      expect(adapter.getServer()).toBe('saved-default:631');

      adapter.setServer('printops-cups:631');
      expect(adapter.getServer()).toBe('printops-cups:631');
    } finally {
      if (previous === undefined) delete process.env['CUPS_SERVER'];
      else process.env['CUPS_SERVER'] = previous;
    }
  });

  it('does not classify a reachable empty queue as CUPS_UNREACHABLE', async () => {
    const h = capture({ 'lpstat -p': { exitCode: 1, stderr: 'lpstat: No destinations added.\n' } });
    const adapter = new CupsPrinterAdapter({ runCapture: h.runCapture });
    await expect(adapter.listPrinters()).resolves.toEqual([]);
  });

  it('does not classify an unrelated non-zero exit as a connectivity failure', async () => {
    const h = capture({
      'lpstat -p': { exitCode: 1, stderr: 'lpstat: Invalid destination name.\n' },
    });
    const adapter = new CupsPrinterAdapter({ runCapture: h.runCapture });
    await expectCupsCode(adapter.listPrinters(), 'CUPS_OPERATION_FAILED');
  });

  it('reports a scheduler that answered IPP but is not running', async () => {
    const h = capture({ 'lpstat -r': { exitCode: 0, stdout: 'scheduler is not running\n' } });
    const adapter = new CupsPrinterAdapter({ runCapture: h.runCapture, adminPost: probeOk() });
    await expectCupsCode(adapter.assertServerReachable('cups:631'), 'CUPS_SCHEDULER_UNAVAILABLE');
  });

  it('reports a non-IPP answer on the CUPS port as an unavailable scheduler', async () => {
    const adapter = new CupsPrinterAdapter({
      runCapture: capture({}).runCapture,
      adminPost: vi.fn(async () => ({ httpStatus: 200, body: Buffer.from('<html>not cups</html>') })),
    });
    const error = await expectCupsCode(adapter.assertServerReachable('cups:631'), 'CUPS_SCHEDULER_UNAVAILABLE');
    expect(error.diagnostic.httpStatus).toBe(200);
  });

  it('propagates an unexpected internal error with its original cause', async () => {
    const adapter = new CupsPrinterAdapter({
      runCapture: capture({}).runCapture,
      adminPost: vi.fn(async () => {
        throw new TypeError('cannot read properties of undefined');
      }),
    });
    const error = await expectCupsCode(adapter.assertServerReachable('cups:631'), 'CUPS_OPERATION_FAILED');
    expect(error.diagnostic.originalError?.message).toContain('cannot read properties');
  });

  it('never puts credentials in the diagnostics', async () => {
    const h = capture({
      'lpstat -p': {
        exitCode: 1,
        stderr: 'lpstat: Unauthorized password=hunter2 authorization: Basic YWRtaW46aHVudGVyMg== https://admin:hunter2@cups/',
      },
    });
    const adapter = new CupsPrinterAdapter({ runCapture: h.runCapture });
    const error = await expectCupsCode(adapter.listPrinters(), 'CUPS_AUTH_FAILED');
    const serialized = JSON.stringify(error.diagnostic);
    expect(serialized).not.toContain('hunter2');
    expect(serialized).not.toContain('YWRtaW46aHVudGVyMg==');
    expect(serialized).toMatch(/\[redacted/);
  });
});

describe('CUPS command capture', () => {
  it('keeps a non-zero exit code and its stderr as data', async () => {
    const result = await captureCupsCommand(process.execPath, [
      '-e', 'process.stdout.write("scheduler is running\\n");process.stderr.write("lpstat: No destinations added.\\n");process.exit(1)',
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.timedOut).toBe(false);
    expect(result.stdout).toContain('scheduler is running');
    expect(result.stderr).toContain('No destinations added');
    expect(result.spawnError).toBeUndefined();
    expect(isEmptyDestinationList(result)).toBe(true);
  });

  it('reports a missing executable as a spawn error instead of throwing', async () => {
    const result = await captureCupsCommand('printops-no-such-cups-binary', []);
    expect(result.spawnError?.code).toBe('ENOENT');
    expect(result.exitCode).toBeNull();
    expect(cupsCommandError(result, 'listPrinters', 'cups:631').code).toBe('CUPS_CLIENT_MISSING');
  });

  it('flags a command that outlives its timeout', async () => {
    const result = await captureCupsCommand(process.execPath, ['-e', 'setTimeout(() => {}, 10_000)'], undefined, 150);
    expect(result.timedOut).toBe(true);
    expect(cupsCommandError(result, 'listPrinters', 'cups:631').code).toBe('CUPS_TIMEOUT');
  });

  it('treats only the real "no destinations" message as an empty queue', async () => {
    expect(isEmptyDestinationList({ file: 'lpstat', args: ['-p'], exitCode: 1, stdout: '', stderr: 'lpstat: No destinations added.\n', timedOut: false })).toBe(true);
    expect(isEmptyDestinationList({ file: 'lpstat', args: ['-p'], exitCode: 0, stdout: '', stderr: '', timedOut: false })).toBe(false);
    expect(isEmptyDestinationList({ file: 'lpstat', args: ['-p'], exitCode: 1, stdout: '', stderr: 'lpstat: Scheduler is not running.\n', timedOut: false })).toBe(false);
  });
});
