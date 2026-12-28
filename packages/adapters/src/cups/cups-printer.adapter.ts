import type { PrinterAdapterPort, PrinterAdapterResult, QueueEntry, PrinterCapability, PrinterStatus, PrintCommand } from '@printerops/domain';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { connect as connectTcp } from 'node:net';
import { readRenderTransformOverrides } from '@printerops/shared';
import { applyHtmlRenderTransform, applyHtmlMarginCompensation, applyHtmlCalibration, resolveHtmlPageSettings } from '../windows/windows-spooler.adapter.js';
import {
  buildIppEndpointCandidates,
  getPrinterAttributes,
  ippPostRequest,
  parseIppEndpoint,
  queryIppJobs,
  type IppEndpoint,
  type IppRemoteJob,
  type IppRequestOptions,
} from '../windows/ipp-printer-client.js';
import {
  CupsAdminClient,
  probeCupsAdminCredentials,
  resolveCupsAdminTarget,
  type CupsAdminCredentialProbe,
  type CupsAdminResult,
  type CupsAdminTarget,
  type CupsCredentials,
} from './cups-admin-client.js';
import {
  CUPS_COMMAND_TIMEOUT_MS,
  CUPS_QUERY_TIMEOUT_MS,
  captureCupsCommand,
  cupsCommandCaptureFromRunner,
  cupsCommandError,
  isEmptyDestinationList,
  type CupsCommandCapture,
  type CupsCommandResult,
  type CupsCommandRunner,
} from './cups-command.js';
import {
  CupsError,
  createCupsDiagnostic,
  type CupsErrorCode,
} from './cups-errors.js';

/** Compact vector artwork; CUPS uses the queue's default media and resolution. */
function testPagePdf(): Buffer {
  const artwork = [
    '0 G 0 g 0.5 w 6 6 130 73 re S',
    'BT /F1 12 Tf 14 61 Td (PrintOps Test) Tj ET',
    'BT /F1 7 Tf 14 48 Td (Printer connection test) Tj ET',
    'BT /F1 6 Tf 14 13 Td (Queue defaults - 1 copy) Tj ET',
    '0.3 w 14 40 m 128 40 l S',
    ...Array.from({ length: 30 }, (_, index) => `${14 + index * 2} 25 1 10 re f`),
    ...Array.from({ length: 5 }, (_, index) => `${index / 4} g ${80 + index * 9} 25 9 10 re f`),
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 142 85] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(artwork)} >>\nstream\n${artwork}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

export interface CupsPrinterDeps {
  /** Throwing runner (legacy test seam). A rejected call means the command failed. */
  run?: CupsCommandRunner;
  /** Structured runner: resolves with exit code/streams instead of throwing. */
  runCapture?: CupsCommandCapture;
  server?: string;
  queryPrinterJobs: typeof queryIppJobs;
  deviceVerifyTimeoutMs: number;
  /** Injected CUPS admin transport, so tests never open a socket. */
  adminPost?: typeof ippPostRequest;
  /** Injected printer-attribute reader used by network discovery. */
  probePrinter?: typeof getPrinterAttributes;
  credentials?: CupsCredentials;
  /** Budget for one scheduler/connectivity probe; never applied to a print. */
  connectivityTimeoutMs?: number;
  /**
   * Raw TCP port reported as a fallback when a host answers no IPP endpoint.
   * Defaults to 9100; tests set an ephemeral port they control.
   */
  rawTcpPort?: number;
}

/** A printer found on the network by asking the device itself, not CUPS. */
export type CupsDiscoveredDevice = {
  host: string;
  /** Device URI PrintOps hands to CUPS as the queue's device-uri. */
  uri: string;
  secure: boolean;
  makeModel?: string;
  info?: string;
  state?: number;
  acceptingJobs?: boolean;
  formats: string[];
  /** True when the device can print through the driverless IPP Everywhere PPD. */
  driverless: boolean;
};

/**
 * A host that answered no IPP endpoint but accepted a plain TCP connection.
 * Raw TCP printers (ZPL/TSPL/ESC-POS label and receipt devices) do not speak
 * IPP at all, so CUPS drives them through a `socket://` queue instead.
 */
export type CupsRawTcpProbe = { reachable: boolean; port: number; deviceUri: string };

export type CupsProbeResult = {
  host: string;
  device?: CupsDiscoveredDevice;
  error?: string;
  rawTcp?: CupsRawTcpProbe;
};

/** One printer driver (PPD) the CUPS scheduler can install for a queue. */
export type CupsPpd = {
  /** PPD name accepted by CUPS-Add-Modify-Printer, e.g. `EPSON/tm-ba-thermal-rastertotmtr-203.ppd`. */
  name: string;
  /** Human-readable make and model shown next to the name. */
  makeModel: string;
};

/** Printers that expose a raster/stream format CUPS can drive without a vendor PPD. */
const DRIVERLESS_FORMATS = new Set([
  'image/urf',
  'image/pwg-raster',
  'application/pdf',
  'application/octet-stream',
]);

const queueName = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,126}$/;
const nativeFormats = new Set([
  'application/zpl', 'application/vnd.zebra-zpl', 'application/tspl',
  'application/epl', 'application/pcl', 'application/dpl', 'application/vnd.datamax-dpl',
]);

/** errno values that mean the host name itself never resolved. */
const DNS_FAILURE_ERRNOS = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'EAI_NODATA', 'ENODATA']);

/** errno values that mean the name resolved but nothing usable answered. */
const TRANSPORT_FAILURE_ERRNOS = new Set([
  'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNRESET',
  'EPIPE', 'ENOENT', 'EADDRNOTAVAIL', 'EHOSTDOWN', 'ECONNABORTED',
]);

function isDnsFailure(code: string | undefined): boolean {
  return code !== undefined && DNS_FAILURE_ERRNOS.has(code);
}

function isTransportFailure(code: string | undefined): boolean {
  return code !== undefined && TRANSPORT_FAILURE_ERRNOS.has(code);
}

/** Port a raw TCP print device listens on; CUPS reaches it over `socket://`. */
const RAW_TCP_DEFAULT_PORT = 9100;

/** Extra budget a raw-TCP hint may add to one host inside a range scan. */
const RAW_TCP_PROBE_TIMEOUT_MS = 1_200;

/**
 * Resolve true when `host:port` accepts a plain TCP connection.
 *
 * Every failure (refusal, timeout, DNS) resolves false: this probe only adds a
 * hint next to the IPP result, so it must never fail the discovery of a host.
 */
function probeRawTcpPort(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let socket: ReturnType<typeof connectTcp> | undefined;
    const finish = (reachable: boolean): void => {
      if (settled) return;
      settled = true;
      socket?.destroy();
      resolve(reachable);
    };
    try {
      socket = connectTcp({ host: host.replace(/^\[(.+)\]$/, '$1'), port });
    } catch {
      resolve(false);
      return;
    }
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

/**
 * Prefer the URI advertised for the transport that actually answered: printers
 * commonly advertise both `ipps://ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦` and `ipp://ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦`, and a queue created with
 * the plain URI prints nothing when the device only serves TLS.
 */
function preferredDeviceUri(endpoint: IppEndpoint, advertised: string[]): string {
  if (endpoint.transport === 'https:') {
    return advertised.find((uri) => /^ipps:/i.test(uri)) ?? endpoint.uri;
  }
  return advertised.find((uri) => /^ipp:/i.test(uri)) ?? endpoint.uri;
}

type DeviceDelivery =
  | { confirmed: true; id?: number; impressionsCompleted: number }
  | { confirmed: true; escposAcknowledged: true; cupsJobNumber: number }
  | { confirmed: false; detail: string };

/**
 * PrintOps' `escposack` CUPS backend (cups-epson/backend/escposack) exits
 * successfully only after the printer answers this job's ESC/POS process-ID
 * request on the same connection, so on such a queue a CUPS job that completed
 * successfully is a device acknowledgement, not just spooler bookkeeping.
 */
const ESCPOS_ACK_URI = /^escposack:\/\//i;

/** Endpoint of the queue on the CUPS scheduler itself, for its own job records. */
function cupsQueueEndpoint(server: string | undefined, queue: string): IppEndpoint | undefined {
  const host = !server || server.startsWith('/') ? 'localhost:631' : server;
  return parseIppEndpoint(`ipp://${host}/printers/${encodeURIComponent(queue)}`);
}

/** IPP `job-state-reasons` values that mean the device finished the job cleanly. */
const DEVICE_SUCCESS_REASONS = new Set(['completed-successfully', 'job-completed-successfully']);

/**
 * The counter a device actually published for output it produced. IPP defines
 * both impressions (sides) and media sheets; devices are free to publish only
 * one of them, and Epson leaves `job-impressions` empty while reporting
 * `job-impressions-completed`. Requiring an attribute a printer never sends
 * would reject a print that physically succeeded, so take the best available.
 */
function completedOutput(job: IppRemoteJob): number | undefined {
  const counters = [job.impressionsCompleted, job.mediaSheetsCompleted]
    .filter((value): value is number => value !== undefined);
  return counters.length === 0 ? undefined : Math.max(...counters);
}

/** A job only counts as delivered when the device's own reason says so. */
function succeededAtDevice(job: IppRemoteJob): boolean {
  return job.stateReasons.some((reason) => DEVICE_SUCCESS_REASONS.has(reason));
}

/** Stable identity of one physical device job, independent of how it is reported. */
function jobIdentity(job: IppRemoteJob): string {
  if (job.id !== undefined) return `id:${job.id}`;
  const fromUri = /\/jobs\/(\d+)\/?$/.exec(job.uri ?? '')?.[1];
  if (fromUri) return `id:${fromUri}`;
  if (job.uuid) return `uuid:${job.uuid}`;
  return `key:${job.key}`;
}

type AttemptMatch =
  | { kind: 'none' }
  | { kind: 'one'; job: IppRemoteJob }
  | { kind: 'ambiguous'; detail: string };

/**
 * Correlate the records carrying this attempt's name. An active job set and a
 * completed job set are two separate reads, so a device can legitimately return
 * the same physical job in both; those records collapse to one job. Only
 * genuinely distinct device jobs make the attempt ambiguous, because printing
 * one document twice is exactly what UNVERIFIED exists to prevent.
 */
function matchAttempt(jobs: IppRemoteJob[], jobTitle: string): AttemptMatch {
  const matched = jobs.filter((job) => job.name === jobTitle);
  if (matched.length === 0) return { kind: 'none' };
  const byIdentity = new Map<string, IppRemoteJob>();
  for (const job of matched) {
    const identity = jobIdentity(job);
    const seen = byIdentity.get(identity);
    // The most advanced state wins: a completed record supersedes a stale
    // in-flight copy of the same job.
    if (!seen || (job.state ?? 0) > (seen.state ?? 0)) byIdentity.set(identity, job);
  }
  if (byIdentity.size > 1) return { kind: 'ambiguous', detail: 'Multiple IPP jobs matched the print attempt' };
  return { kind: 'one', job: [...byIdentity.values()][0]! };
}

/** CUPS is the driver boundary: a queue must have a compatible Linux driver.
 * Only a correlated job completed at the device confirms delivery.
 */
export class CupsPrinterAdapter implements PrinterAdapterPort {
  readonly protocol = 'cups';
  readonly adapterName = 'CupsPrinterAdapter';
  private readonly run: CupsCommandRunner;
  private readonly capture: CupsCommandCapture;
  private server: string | undefined;
  private readonly queryPrinterJobs: typeof queryIppJobs;
  private readonly deviceVerifyTimeoutMs: number;
  private readonly adminPost: typeof ippPostRequest;
  private readonly probePrinter: typeof getPrinterAttributes;
  private readonly connectivityTimeoutMs: number;
  private readonly rawTcpPort: number;
  private credentials: CupsCredentials | undefined;
  /** Short-lived driver list; a stock CUPS has thousands of PPDs. */
  private ppdCache: { expiresAt: number; entries: CupsPpd[] } | undefined;

  constructor(deps: Partial<CupsPrinterDeps> = {}) {
    this.server = deps.server ?? process.env['CUPS_SERVER'];
    this.queryPrinterJobs = deps.queryPrinterJobs ?? queryIppJobs;
    this.deviceVerifyTimeoutMs = deps.deviceVerifyTimeoutMs ?? 40_000;
    this.adminPost = deps.adminPost ?? ippPostRequest;
    this.probePrinter = deps.probePrinter ?? getPrinterAttributes;
    this.connectivityTimeoutMs = deps.connectivityTimeoutMs ?? 8_000;
    this.rawTcpPort = deps.rawTcpPort ?? RAW_TCP_DEFAULT_PORT;
    this.credentials = deps.credentials;
    // Prefer the structured seam. The throwing seam stays supported for the
    // existing tests, and is adapted so an injected failure still carries the
    // exit code/streams when the caller can inspect them.
    this.capture = deps.runCapture
      ?? (deps.run ? cupsCommandCaptureFromRunner(deps.run) : captureCupsCommand);
    this.run = deps.run ?? (async (file, args, server, timeoutMs = CUPS_COMMAND_TIMEOUT_MS) => {
      const result = await this.capture(file, args, server, timeoutMs);
      if (result.spawnError || result.timedOut || result.exitCode !== 0) {
        throw cupsCommandError(result, `${file} ${args.join(' ')}`.trim(), this.endpoint(server));
      }
      return result.stdout;
    });
  }

  getServer(): string {
    return this.server ?? '';
  }

  setServer(server: string): void {
    this.server = server;
  }

  /** Human-readable endpoint used in messages and diagnostics. */
  private endpoint(server?: string): string {
    return server ?? this.server ?? 'local CUPS socket';
  }

  /**
   * Prove the configured address is a live CUPS scheduler.
   *
   * Connectivity, scheduler availability and queue enumeration are separate
   * facts, so this check deliberately does not enumerate printers:
   *   1. an IPP request to the scheduler root proves a CUPS scheduler answers
   *      even when it has zero queues (a queue-less CUPS replies with a valid
   *      IPP status for the root URI, not a connection error);
   *   2. the CUPS client tools must exist and reach that scheduler, because
   *      every other operation in this adapter shells out to them.
   * A non-zero exit code alone is never treated as CUPS_UNREACHABLE.
   */
  async assertServerReachable(server: string): Promise<void> {
    const endpoint = this.endpoint(server);
    const operation = 'assertServerReachable';
    const target = this.adminFor(server);
    const probe = await target.probeScheduler({
      timeoutMs: this.connectivityTimeoutMs,
      ...(this.credentials ? { credentials: this.credentials } : {}),
    });
    const base = { operation, endpoint };
    let probeFacts: { httpStatus?: number; ippStatus?: number } = {};
    let probeInconclusive: { message: string; httpStatus: number; errorType: string } | undefined;

    if (!probe.ok) {
      switch (probe.reason) {
        case 'transport': {
          // Only a recognised network errno or timeout is a connectivity
          // failure; an unrecognised error keeps its own category so an
          // internal bug is never disguised as CUPS_UNREACHABLE.
          const connectivityCode: CupsErrorCode | undefined = probe.timedOut
            ? 'CUPS_TIMEOUT'
            : isDnsFailure(probe.errorCode)
              ? 'CUPS_DNS_FAILED'
              : isTransportFailure(probe.errorCode)
                ? 'CUPS_UNREACHABLE'
                : undefined;
          const code: CupsErrorCode = connectivityCode ?? 'CUPS_OPERATION_FAILED';
          throw new CupsError(
            code,
            code === 'CUPS_TIMEOUT'
              ? `CUPS at ${endpoint} did not answer within ${this.connectivityTimeoutMs}ms.`
              : code === 'CUPS_DNS_FAILED'
                ? `Cannot resolve the CUPS host name in ${endpoint}.`
                : code === 'CUPS_UNREACHABLE'
                  ? `Cannot connect to CUPS at ${endpoint}: nothing answered on the CUPS port.`
                  : `The CUPS connectivity probe for ${endpoint} failed unexpectedly: ${probe.message}`,
            createCupsDiagnostic({
              ...base,
              errorType: probe.errorCode ?? (probe.timedOut ? 'TimeoutError' : 'UnexpectedError'),
              message: probe.message,
              originalError: { name: probe.errorCode ?? 'Error', ...(probe.errorCode ? { code: probe.errorCode } : {}), message: probe.message },
              timedOut: probe.timedOut,
            }),
          );
        }
        case 'auth':
          throw new CupsError(
            'CUPS_AUTH_FAILED',
            `CUPS at ${endpoint} requires authentication for a connectivity check. Enter the CUPS administrator credentials.`,
            createCupsDiagnostic({ ...base, message: probe.message, httpStatus: probe.httpStatus, ippStatus: probe.ippStatus }),
          );
        case 'permission':
          throw new CupsError(
            'CUPS_PERMISSION_DENIED',
            `CUPS at ${endpoint} denied the connectivity check for the configured user.`,
            createCupsDiagnostic({ ...base, message: probe.message, httpStatus: probe.httpStatus, ippStatus: probe.ippStatus }),
          );
        case 'scheduler-error':
          throw new CupsError(
            'CUPS_SCHEDULER_UNAVAILABLE',
            `CUPS at ${endpoint} answered with an error instead of an IPP response (HTTP ${probe.httpStatus}).`,
            createCupsDiagnostic({ ...base, message: probe.message, httpStatus: probe.httpStatus, ippStatus: probe.ippStatus }),
          );
        case 'not-ipp': {
          // A CUPS configured with `DefaultEncryption Required` answers a
          // plaintext IPP request with HTTP 426; the CUPS client tools upgrade
          // to TLS themselves, so let lpstat decide instead of rejecting a
          // hardened but healthy scheduler. Anything else that answers without
          // IPP is not a CUPS scheduler.
          if (probe.httpStatus !== 426) {
            throw new CupsError(
              'CUPS_SCHEDULER_UNAVAILABLE',
              `Something answered at ${endpoint}, but it is not a CUPS scheduler (no IPP response).`,
              createCupsDiagnostic({ ...base, message: probe.message, httpStatus: probe.httpStatus, errorType: probe.errorType }),
            );
          }
          probeInconclusive = { message: probe.message, httpStatus: probe.httpStatus, errorType: probe.errorType };
          probeFacts = { httpStatus: probe.httpStatus };
          break;
        }
      }
    } else {
      probeFacts = { httpStatus: probe.httpStatus, ippStatus: probe.ippStatus };
    }

    const client = await this.capture('lpstat', ['-r'], server, this.connectivityTimeoutMs);
    if (client.spawnError || client.timedOut || client.exitCode !== 0) {
      throw cupsCommandError(client, `${operation} (lpstat -r)`, endpoint);
    }
    // `lpstat -r` reports scheduler reachability, not queue state; zero queues
    // still prints "scheduler is running".
    if (!/scheduler is running/i.test(client.stdout)) {
      throw new CupsError(
        'CUPS_SCHEDULER_UNAVAILABLE',
        `CUPS at ${endpoint} did not report a running scheduler.`,
        createCupsDiagnostic({
          ...base,
          message: probeInconclusive?.message
            ?? ((client.stderr || client.stdout).trim() || 'lpstat -r did not report a running scheduler'),
          exitCode: client.exitCode,
          stdout: client.stdout,
          stderr: client.stderr,
          errorType: probeInconclusive?.errorType,
          ...probeFacts,
        }),
      );
    }
  }

  /** CUPS runs as a station-local spooler, so PrintOps manages its queues. */
  setAdminCredentials(credentials: CupsCredentials | undefined): void {
    this.credentials = credentials;
  }

  /**
   * List the printer drivers the scheduler can install for a queue.
   *
   * `lpinfo -m` asks the CUPS scheduler's driver service, so the answer is the
   * driver list of the *CUPS* host, not of the PrintOps image. The list is
   * cached briefly because a stock CUPS with the foomatic database returns more
   * than 12,000 models and the operator only needs to search it.
   */
  async listPpds(options: { search?: string; limit?: number; timeoutMs?: number } = {}): Promise<CupsPpd[]> {
    const search = options.search?.trim().toLowerCase() ?? '';
    const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)));
    const entries = await this.ppdEntries(options.timeoutMs);
    const matched = search
      ? entries.filter((entry) =>
          entry.name.toLowerCase().includes(search) || entry.makeModel.toLowerCase().includes(search))
      : entries;
    return matched.slice(0, limit);
  }

  private async ppdEntries(timeoutMs = 15_000): Promise<CupsPpd[]> {
    const now = Date.now();
    if (this.ppdCache && this.ppdCache.expiresAt > now) return this.ppdCache.entries;
    const result = await this.capture('lpinfo', ['-m'], this.server, timeoutMs);
    if (result.spawnError || result.timedOut || result.exitCode !== 0) {
      throw cupsCommandError(result, 'lpinfo -m (listPpds)', this.endpoint());
    }
    const entries = result.stdout.split('\n').flatMap((line) => {
      // `lpinfo -m` prints "<ppd-name> <make and model>"; the name never has a
      // space, the model may.
      const match = /^(\S+)\s+(.+)$/.exec(line.trim());
      return match ? [{ name: match[1]!, makeModel: match[2]!.trim() }] : [];
    });
    this.ppdCache = { expiresAt: now + 60_000, entries };
    return entries;
  }

  hasAdminCredentials(): boolean {
    return this.credentials !== undefined;
  }

  /**
   * Check a CUPS account can administer queues, without changing anything.
   * Used when saving the account so an operator learns about a wrong password
   * or a user outside the scheduler's administrator group immediately.
   */
  async verifyAdminCredentials(credentials: CupsCredentials): Promise<CupsAdminCredentialProbe> {
    return probeCupsAdminCredentials(resolveCupsAdminTarget(this.server), credentials);
  }

  getAdminTarget(): CupsAdminTarget {
    return resolveCupsAdminTarget(this.server);
  }

  private adminOptions(credentials?: CupsCredentials): IppRequestOptions {
    const resolved = credentials ?? this.credentials;
    return resolved ? { credentials: resolved } : {};
  }

  private adminFor(server?: string): CupsAdminClient {
    return new CupsAdminClient(resolveCupsAdminTarget(server ?? this.server), this.adminPost);
  }

  private admin(): CupsAdminClient {
    return this.adminFor();
  }

  /** Create the CUPS queue for a discovered device, without running lpadmin. */
  async addQueue(
    input: {
      name: string;
      deviceUri: string;
      ppdName?: string;
      /** Raw PPD uploaded by an operator; it wins over `ppdName`. */
      ppdFile?: { fileName: string; content: Buffer };
      info?: string;
      location?: string;
      shared?: boolean;
    },
    credentials?: CupsCredentials,
  ): Promise<CupsAdminResult> {
    return this.admin().addPrinter(input, this.adminOptions(credentials));
  }

  async removeQueue(name: string, credentials?: CupsCredentials): Promise<CupsAdminResult> {
    return this.admin().deletePrinter(name, this.adminOptions(credentials));
  }

  /** Re-enable a queue CUPS stopped, e.g. after an alert during creation. */
  async resumeQueue(name: string, credentials?: CupsCredentials): Promise<CupsAdminResult> {
    return this.admin().resumePrinter(name, this.adminOptions(credentials));
  }

  async acceptQueueJobs(name: string, credentials?: CupsCredentials): Promise<CupsAdminResult> {
    return this.admin().acceptJobs(name, this.adminOptions(credentials));
  }

  /** Read the queue's own state; CUPS reports missing filters here. */
  async queueState(name: string, credentials?: CupsCredentials) {
    return this.admin().queueAttributes(name, this.adminOptions(credentials));
  }

  /**
   * Device URIs of every configured queue, keyed by queue name.
   * A scheduler with zero queues answers `lpstat -v` with exit code 1 and
   * "No destinations added." ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â that is an empty map, not a failure.
   */
  async listQueueDevices(): Promise<Record<string, string>> {
    const output = await this.queryDestinations(['-v'], 'listQueueDevices');
    const devices: Record<string, string> = {};
    for (const line of output.split('\n')) {
      const match = /^device for (\S+): (.+)$/.exec(line.trim());
      if (match) devices[match[1]!] = match[2]!.trim();
    }
    return devices;
  }

  /**
   * Ask one host whether it is an IPP printer and how it wants to be addressed.
   * This is the discovery step that does not need CUPS to know the device yet.
   */
  async probeHost(host: string, options: { timeoutMs?: number } = {}): Promise<CupsProbeResult> {
    const clean = host.trim();
    if (!clean) return { host: clean, error: 'A host name or IP address is required' };
    const timeoutMs = options.timeoutMs ?? 2_500;
    let lastError = 'No IPP printer answered on port 631';
    for (const endpoint of buildIppEndpointCandidates(clean)) {
      let failure: string;
      try {
        const query = await this.probePrinter(endpoint, { timeoutMs });
        if (!query.ok) {
          lastError = query.error;
          continue;
        }
        const advertised = query.printer.uriSupported.filter((uri) => /^ipps?:/i.test(uri));
        const deviceUri = preferredDeviceUri(endpoint, advertised);
        return {
          host: clean,
          device: {
            host: clean,
            uri: deviceUri,
            secure: /^ipps:/i.test(deviceUri),
            makeModel: query.printer.makeModel,
            info: query.printer.info,
            state: query.printer.state,
            acceptingJobs: query.printer.acceptingJobs,
            formats: query.printer.formats,
            driverless: query.printer.formats.some((format) => DRIVERLESS_FORMATS.has(format)),
          },
        };
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      }
      lastError = failure;
    }
    // No IPP endpoint answered. A raw TCP label/receipt printer never speaks
    // IPP, so report the socket URI the operator can add instead of a dead end.
    const rawTcp = await this.rawTcpHint(clean);
    return rawTcp === undefined
      ? { host: clean, error: lastError }
      : { host: clean, error: lastError, rawTcp };
  }

  /**
   * Ask the host's raw TCP port, the transport CUPS uses for `socket://`
   * queues. This runs only after every IPP endpoint failed and its result is a
   * hint: a refusal or timeout is omitted, never raised, so discovery of a host
   * cannot fail because of it.
   */
  private async rawTcpHint(host: string): Promise<CupsRawTcpProbe | undefined> {
    const port = this.rawTcpPort;
    if (!(await probeRawTcpPort(host, port, RAW_TCP_PROBE_TIMEOUT_MS))) return undefined;
    return { reachable: true, port, deviceUri: `socket://${host}:${port}` };
  }

  /** Probe several hosts with bounded concurrency; result order matches input. */
  async probeHosts(
    hosts: string[],
    options: { timeoutMs?: number; concurrency?: number } = {},
  ): Promise<CupsProbeResult[]> {
    const concurrency = Math.max(1, options.concurrency ?? 8);
    const results = new Array<CupsProbeResult>(hosts.length);
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < hosts.length) {
        const index = next++;
        results[index] = await this.probeHost(hosts[index]!, options);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, hosts.length) }, worker));
    return results;
  }

  private queue(uri: string | undefined): string {
    // Parse directly: URL.hostname would lowercase case-sensitive queue names.
    const match = /^cups:\/\/([A-Za-z0-9][A-Za-z0-9_.-]{0,126})$/.exec(uri ?? '');
    if (!match) throw new Error('Use cups://QUEUE_NAME for a configured Linux CUPS queue');
    return match[1]!;
  }

  /**
   * Enumerate a destination set without conflating an empty CUPS with a broken
   * one. `lpstat` signals "no destinations added" with exit code 1 on a healthy
   * scheduler, so the real operation result decides instead of the exit code.
   */
  private async queryDestinations(args: string[], operation: string): Promise<string> {
    const result: CupsCommandResult = await this.capture('lpstat', args, this.server, CUPS_QUERY_TIMEOUT_MS);
    if (!result.spawnError && !result.timedOut && (result.exitCode === 0 || isEmptyDestinationList(result))) {
      return result.stdout;
    }
    throw cupsCommandError(result, `lpstat ${args.join(' ')} (${operation})`, this.endpoint());
  }

  async listPrinters(): Promise<string[]> {
    const output = await this.queryDestinations(['-p'], 'listPrinters');
    return output.split('\n').flatMap((line) => {
      const name = /^printer (\S+) /.exec(line)?.[1];
      return name && queueName.test(name) ? [name] : [];
    });
  }

  async detect(uri: string): Promise<boolean> {
    try { await this.run('lpstat', ['-p', this.queue(uri)], this.server); return true; }
    catch { return false; }
  }

  async getStatus(uri: string): Promise<PrinterStatus> {
    const queue = this.queue(uri);
    try {
      const status = await this.run('lpstat', ['-p', queue, '-l'], this.server);
      return { printerId: queue, code: /disabled|paused|error/i.test(status) ? 'error' : /printing/i.test(status) ? 'busy' : 'idle',
        detected: true, message: status.trim(), rawStatus: status, checkedAt: new Date() };
    } catch (error) {
      return { printerId: queue, code: 'unknown', detected: false, message: String(error), checkedAt: new Date() };
    }
  }

  async getCapabilities(uri: string): Promise<PrinterCapability> {
    // Do not fabricate a universal printer's physical limits or driver options.
    const options = await this.run('lpoptions', ['-p', this.queue(uri), '-l'], this.server);
    const resolutions = options.match(/\b\d+(?:x\d+)?dpi\b/g) ?? [];
    return { colorSupported: /ColorModel[^\n]*(?:RGB|CMYK|Color)/i.test(options),
      duplexSupported: /Duplex[^\n]*(?:DuplexNoTumble|DuplexTumble)/i.test(options),
      maxPageWidth: 0, maxPageHeight: 0, supportedMediaTypes: [],
      supportedResolutions: [...new Set(resolutions)], maxCopies: 999 };
  }

  async executeCommand(command: PrintCommand): Promise<PrinterAdapterResult> {
    let dir: string | undefined;
    let submitting = false;
    let receipt: string | undefined;
    try {
      const queue = this.queue(command.connectionUri);
      const server = this.server;
      if (!Number.isInteger(command.copies) || command.copies < 1 || command.copies > 999) {
        throw new Error('CUPS copies must be an integer between 1 and 999');
      }
      const mime = command.mimeType.toLowerCase().split(';')[0]!.trim();
      if (!['text/html', 'application/pdf', 'image/png', 'image/jpeg', 'text/plain'].includes(mime) && !nativeFormats.has(mime)) {
        throw new Error(`Unsupported CUPS document format: ${mime}`);
      }
      const bytes = command.documentBase64
        ? Buffer.from(command.documentBase64, 'base64')
        : Buffer.from(command.renderedPrintPayload ?? '', 'utf8');
      if (bytes.length === 0) throw new Error('A rendered payload or documentBase64 is required');
      // Read-only preflight, before any print submission.
      const status = await this.run('lpstat', ['-p', queue], server);
      if (/disabled|paused/i.test(status)) throw new Error(`CUPS queue ${queue} is disabled`);
      dir = await mkdtemp(join(tmpdir(), 'printops-cups-'));
      const file = join(dir, mime === 'text/html' ? 'label.pdf' : 'document');
      const jobTitle = `PrintOps:${command.jobId}:${randomUUID()}`;
      const args = ['-d', queue, '-n', String(command.copies), '-t', jobTitle,
        '-o', 'job-sheets=none', '-o', 'print-scaling=none',
        '-o', command.duplex ? 'sides=two-sided-long-edge' : 'sides=one-sided'];
      if (mime === 'text/html') {
        const overrides = { ...readRenderTransformOverrides(command.metadata),
          ...(command.rotate !== undefined ? { rotate: command.rotate } : {}),
          ...(command.flipHorizontal !== undefined ? { flipHorizontal: command.flipHorizontal } : {}),
          ...(command.flipVertical !== undefined ? { flipVertical: command.flipVertical } : {}) };
        const source = bytes.toString('utf8');
        const page = resolveHtmlPageSettings(source, command.metadata, overrides);
        const html = applyHtmlCalibration(applyHtmlMarginCompensation(applyHtmlRenderTransform(source, page, command, overrides), page, command, overrides), page, command);
        const isMultipage = /data-printops-page=/i.test(html);
        // Preserve the Windows driver margin origin without shrinking the page flow area.
        // CSS page margins split full-height label boxes into extra blank pages.
        // Multi-page documents omit html{contain:paint} so pages 2+ are never clipped;
        // each [data-printops-page] already clips its own face with overflow:hidden.
        // PDF and driver share the label face size; the feed gap is not a page.
        const css = isMultipage
          ? `<style>@page{size:${page.widthMm}mm ${page.heightMm}mm;margin:0}html,body{margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{position:relative;left:${page.marginLeftMm}mm;top:${page.marginTopMm}mm}[data-printops-page]{width:${page.widthMm}mm;height:${page.heightMm}mm;margin:0;padding:0;overflow:hidden;box-sizing:border-box;break-inside:avoid;page-break-inside:avoid}[data-printops-page]:not(:last-child){break-after:page;page-break-after:always}</style>`
          : `<style>@page{size:${page.widthMm}mm ${page.heightMm}mm;margin:0}html,body{margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}html{contain:paint}body{position:relative;left:${page.marginLeftMm}mm;top:${page.marginTopMm}mm}</style>`;
        const input = join(dir, 'label.html');
        await writeFile(input, html + css);
        await this.run('chromium', ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
          '--no-pdf-header-footer', `--user-data-dir=${join(dir, 'chromium')}`,
          `--print-to-pdf=${file}`, pathToFileURL(input).href]);
        const pdf = await readFile(file);
        if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error('Chromium did not produce a PDF');
        args.push('-o', `media=Custom.${page.widthMm}x${page.heightMm}mm`);
      } else {
        if (mime === 'application/pdf' && bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Invalid PDF document');
        await writeFile(file, bytes);
        if (nativeFormats.has(mime)) args.push('-o', 'raw');
      }
      if (command.colorMode !== 'auto') args.push('-o', `print-color-mode=${command.colorMode}`);
      if (command.resolution && /^\d+(?:x\d+)?dpi$/.test(command.resolution)) args.push('-o', `printer-resolution=${command.resolution}`);
      args.push('--', file);
      const remoteServer = server?.startsWith('/') ? undefined : server;
      const submission = remoteServer
        ? await this.prepareRemoteSubmission(remoteServer, queue, file, mime, command, args, jobTitle)
        : { file: 'lp', args };
      submitting = true;
      receipt = await this.run(submission.file, submission.args, server);
      const ippId = remoteServer ? /^\s*job-id \(integer\) = (\d+)\s*$/m.exec(receipt)?.[1] : undefined;
      const id = ippId ? `${queue}-${ippId}` : receipt.match(/request id is (\S+-\d+)/)?.[1];
      const evidence = { cupsJobId: id, cupsQueue: queue, spoolerAccepted: !!id,
        physicalDeliveryConfirmed: false, retried: false };
      let verificationDetail = 'CUPS did not return a job ID';
      if (id) {
        await command.onProgress?.({ stage: 'SPOOLER_ACCEPTED', occurredAt: new Date(), evidence });
        const cupsJobNumber = Number(id.slice(id.lastIndexOf('-') + 1));
        const delivery = await this.confirmDeviceDelivery(queue, jobTitle, command.copies, server, cupsJobNumber);
        if (delivery.confirmed && 'escposAcknowledged' in delivery) {
          return {
            success: true,
            jobId: id,
            message: `Printer acknowledged CUPS job ${id} after printing it (ESC/POS process-ID response)`,
            raw: {
              ...evidence,
              physicalDeliveryConfirmed: true,
              deviceConfirmed: true,
              deviceConfirmation: 'escpos-process-id',
            },
          };
        }
        if (delivery.confirmed) {
          return {
            success: true,
            jobId: id,
            message: `Printer confirmed CUPS job ${id} with ${delivery.impressionsCompleted} completed impression(s)`,
            raw: {
              ...evidence,
              physicalDeliveryConfirmed: true,
              deviceConfirmed: true,
              ippJobConfirmed: true,
              ippJobId: delivery.id,
              impressionsCompleted: delivery.impressionsCompleted,
            },
          };
        }
        verificationDetail = delivery.detail;
      }
      return { success: false, jobId: id, errorCode: 'PRINT_NOT_VERIFIABLE',
        message: `CUPS submission ${id ?? 'receipt unknown'}: physical delivery is unverified; ${verificationDetail}; do not auto-reprint`,
        raw: { ...evidence, verificationDetail } };
    } catch (error) {
      return { success: false, errorCode: submitting ? 'PRINT_NOT_VERIFIABLE' : 'CUPS_PREPARATION_FAILED',
        message: String(error), raw: { submissionAttempted: submitting, receipt, physicalDeliveryConfirmed: false, retried: false } };
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /**
   * Confirm delivery from the printer's own IPP job history. The CUPS receipt
   * only proves spooler acceptance, so this read is the whole evidence base:
   * it never repeats the submission.
   *
   * A device publishes completion evidence in its own dialect. The Epson L6580
   * reports a completed job with `job-impressions-completed` while sending an
   * empty `job-impressions`, and it drops already-completed counters to zero
   * while it is busy with another job, so a single read is not trustworthy:
   * the window below keeps polling until the device reports a matching,
   * terminally completed job with at least the requested copies of output, or
   * until the window honestly expires. Anything short of that stays unverified.
   */
  private async confirmDeviceDelivery(
    queue: string, jobTitle: string, copies: number, server?: string, cupsJobNumber?: number,
  ): Promise<DeviceDelivery> {
    try {
      const devices = await this.run('lpstat', ['-v', queue], server, 8_000);
      const prefix = `device for ${queue}: `;
      const uri = devices.split('\n').find((line) => line.startsWith(prefix))?.slice(prefix.length).trim();
      if (uri && ESCPOS_ACK_URI.test(uri)) return await this.confirmEscposAcknowledgement(queue, server, cupsJobNumber);
      let endpoint = uri && /^ipps?:\/\//i.test(uri) ? parseIppEndpoint(uri) : undefined;
      if (!endpoint) {
        const transport = /^(socket|usb|lpd):\/\//i.exec(uri ?? '')?.[1]?.toLowerCase();
        return {
          confirmed: false,
          detail: transport
            ? `The CUPS queue uses ${transport}:// without per-job device completion acknowledgements. CUPS acceptance or idle status cannot confirm physical output${transport === 'socket' ? ' (for Epson ESC/POS printers, point the queue at escposack:// instead)' : ''}. Check the physical output before any manual reprint`
            : 'The CUPS queue has no direct IPP device URI for per-job delivery verification. Check the physical output before any manual reprint',
        };
      }

      const deadline = performance.now() + this.deviceVerifyTimeoutMs;
      let detail = 'No matching completed IPP job';
      do {
        let response = await this.queryPrinterJobs(endpoint);
        if (!response.ok && endpoint.transport === 'http:' && response.error === 'IPP endpoint returned HTTP 426') {
          const secured = parseIppEndpoint(endpoint.uri.replace(/^ipp:/, 'ipps:'));
          if (!secured) return { confirmed: false, detail: 'Unable to use IPPS for the CUPS device URI' };
          endpoint = secured;
          response = await this.queryPrinterJobs(endpoint);
        }
        if (!response.ok) {
          // A read that failed says nothing about the paper: keep polling.
          detail = response.error;
        } else {
          const attempt = matchAttempt(response.jobs, jobTitle);
          if (attempt.kind === 'ambiguous') return { confirmed: false, detail: attempt.detail };
          const job = attempt.kind === 'one' ? attempt.job : undefined;
          if (job?.state === 7 || job?.state === 8) {
            return { confirmed: false, detail: `Device job ended in IPP state ${job.state}` };
          }
          detail = 'No matching completed IPP job';
          if (job?.state === 9) {
            const required = Math.max(copies, job.impressions ?? 0);
            const completed = completedOutput(job);
            if (completed !== undefined && completed >= required && succeededAtDevice(job)) {
              return { confirmed: true, id: job.id, impressionsCompleted: completed };
            }
            // The device may still be finalizing this job's counters.
            detail = 'The completed IPP job has not reported successful output for all requested copies';
          }
        }
        const remaining = deadline - performance.now();
        if (remaining > 0) await delay(Math.min(1_500, remaining));
      } while (performance.now() < deadline);
      return { confirmed: false, detail };
    } catch (error) {
      return { confirmed: false, detail: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * An `escposack://` queue completes a job only after the printer's ESC/POS
   * process-ID response, so read the scheduler's record of exactly this CUPS
   * job id. Job names are private to the owner on a stock CUPS, but job id,
   * state and reasons are public, and the id is exact. Read-only: never
   * resubmits.
   */
  private async confirmEscposAcknowledgement(
    queue: string, server: string | undefined, cupsJobNumber: number | undefined,
  ): Promise<DeviceDelivery> {
    if (cupsJobNumber === undefined || !Number.isInteger(cupsJobNumber) || cupsJobNumber < 1) {
      return { confirmed: false, detail: 'No CUPS job id to correlate with the printer acknowledgement' };
    }
    const endpoint = cupsQueueEndpoint(server, queue);
    if (!endpoint) return { confirmed: false, detail: 'Unable to address the CUPS queue for its job record' };
    const deadline = performance.now() + this.deviceVerifyTimeoutMs;
    let detail = `CUPS job ${cupsJobNumber} has not been acknowledged by the printer yet`;
    do {
      const response = await this.queryPrinterJobs(endpoint);
      if (!response.ok) {
        detail = response.error;
      } else {
        const job = response.jobs.find((candidate) => candidate.id === cupsJobNumber);
        if (job?.state === 9) {
          if (job.stateReasons.includes('job-completed-successfully')) {
            return { confirmed: true, escposAcknowledged: true, cupsJobNumber };
          }
          return { confirmed: false, detail: `CUPS job ${cupsJobNumber} completed without a successful printer acknowledgement` };
        }
        if (job?.state === 7 || job?.state === 8) {
          return {
            confirmed: false,
            detail: `The printer did not acknowledge CUPS job ${cupsJobNumber} (IPP state ${job.state}). Check the physical output before any manual reprint`,
          };
        }
        if (!job) detail = `CUPS job ${cupsJobNumber} is not in the queue's job history`;
      }
      const remaining = deadline - performance.now();
      if (remaining > 0) await delay(Math.min(1_000, remaining));
    } while (performance.now() < deadline);
    return { confirmed: false, detail };
  }

  private async prepareRemoteSubmission(
    server: string, queue: string, file: string, mime: string, command: PrintCommand, lpArgs: string[], jobTitle: string,
  ): Promise<{ file: string; args: string[] }> {
    const uri = new URL(`ipp://${server}/printers/${queue}`);
    const media = lpArgs.find((arg) => /^media=Custom\.[\d.]+x[\d.]+mm$/.test(arg))?.slice('media='.length);
    const resolution = lpArgs.find((arg) => arg.startsWith('printer-resolution='))?.slice('printer-resolution='.length);
    const testFile = `${file}.ipp`;
    const printRequest = [
      '{',
      'OPERATION Print-Job',
      'GROUP operation-attributes-tag',
      'ATTR charset attributes-charset utf-8',
      'ATTR language attributes-natural-language en',
      'ATTR uri printer-uri $uri',
      'ATTR name requesting-user-name $user',
      'ATTR name job-name $title',
      'ATTR mimeMediaType document-format $format',
      'GROUP job-attributes-tag',
      `ATTR integer copies ${command.copies}`,
      'ATTR keyword job-sheets none,none',
      'ATTR keyword print-scaling none',
      `ATTR keyword sides ${command.duplex ? 'two-sided-long-edge' : 'one-sided'}`,
      ...(command.colorMode === 'color' || command.colorMode === 'monochrome'
        ? [`ATTR keyword print-color-mode ${command.colorMode}`] : []),
      ...(media ? [`ATTR name media ${media}`] : []),
      ...(resolution ? [`ATTR resolution printer-resolution ${resolution}`] : []),
      'FILE $filename',
      'STATUS successful-ok',
      'STATUS successful-ok-ignored-or-substituted-attributes',
      'EXPECT job-id',
      '}',
    ].join('\n');
    await writeFile(testFile, printRequest);
    const format = nativeFormats.has(mime) ? 'application/vnd.cups-raw' : mime === 'text/html' ? 'application/pdf' : mime;
    return { file: 'ipptool', args: ['-tv', '-f', file, '-d', `title=${jobTitle}`, '-d', `format=${format}`, uri.href, testFile] };
  }

  async printTestPage(uri: string, id: string): Promise<PrinterAdapterResult> {
    return this.executeCommand({
      jobId: `test-${randomUUID()}`, printerId: id, traceId: randomUUID(),
      connectionUri: uri, mimeType: 'application/pdf',
      documentBase64: testPagePdf().toString('base64'),
      copies: 1, duplex: false, colorMode: 'auto', metadata: {},
    });
  }

  async listQueue(uri: string): Promise<QueueEntry[]> {
    const rows = await this.run('lpstat', ['-o', this.queue(uri)], this.server);
    return rows.trim().split('\n').filter(Boolean).map((line, position) => ({
      jobId: line.trim().split(/\s+/)[0]!, status: 'queued', position,
      // lpstat formats dates per server; do not invent a parseable submission time.
      submittedAt: new Date(0),
    }));
  }

  async cancelJob(uri: string, jobId: string): Promise<PrinterAdapterResult> {
    const queue = this.queue(uri);
    if (!jobId.startsWith(`${queue}-`) || !/^\d+$/.test(jobId.slice(queue.length + 1))) {
      return { success: false, errorCode: 'INVALID_CUPS_JOB', message: 'Job id must belong to this CUPS queue' };
    }
    try {
      await this.run('cancel', [jobId], this.server);
      return { success: true, jobId, message: 'CUPS cancellation requested; an already printed page cannot be recalled' };
    } catch (error) { return { success: false, errorCode: 'CUPS_CANCEL_FAILED', message: String(error) }; }
  }
}
