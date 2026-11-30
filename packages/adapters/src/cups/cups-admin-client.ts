import http from 'node:http';
import https from 'node:https';
import { setTimeout as delay } from 'node:timers/promises';
import {
  IPP_OPERATIONS,
  IPP_TAGS,
  decodeIppResponse,
  encodeIppRequest,
  ippPostRequest,
  readPrinterAttributes,
  requestedAttributeList,
  type IppAttribute,
  type IppPrinterAttributes,
  type IppRequestOptions,
  type IppTarget,
} from '../windows/ipp-printer-client.js';


/**
 * Result of a real CUPS administrator authentication check. CUPS protects its
 * configuration endpoint with the same `@SYSTEM` group as queue management, so
 * a successful GET with Basic credentials proves the account can manage queues
 * without creating or changing anything.
 */
export type CupsAdminCredentialProbe =
  | { ok: true; httpStatus: number }
  | {
      ok: false;
      reason: 'unauthorized' | 'unreachable' | 'timeout' | 'http';
      message: string;
      httpStatus?: number;
      errorCode?: string;
    };

/** Path protected by CUPS' administrator group; used only to test credentials. */
const ADMIN_CREDENTIAL_PROBE_PATH = '/admin/conf/cupsd.conf';

/**
 * Check whether a CUPS account can administer queues.
 *
 * A 401/403 answer means the credentials were rejected (wrong password, unknown
 * user, or a user outside the scheduler's administrator group). Transport
 * failures are reported separately so a temporarily unreachable scheduler does
 * not make an operator re-enter a perfectly good password.
 */
export function probeCupsAdminCredentials(
  target: CupsAdminTarget,
  credentials: CupsCredentials,
  timeoutMs = 5_000,
): Promise<CupsAdminCredentialProbe> {
  return new Promise((resolve) => {
    const auth = Buffer.from(`${credentials.user}:${credentials.password}`).toString('base64');
    const secure = target.kind === 'tcp' && target.secure;
    const transport = secure ? https : http;
    const request = transport.request(
      {
        ...(target.kind === 'socket'
          ? { socketPath: target.socketPath }
          : { hostname: target.hostname, port: target.port }),
        path: ADMIN_CREDENTIAL_PROBE_PATH,
        method: 'GET',
        headers: { authorization: `Basic ${auth}`, accept: 'text/plain' },
        ...(secure ? { rejectUnauthorized: false } : {}),
      },
      (response) => {
        const status = response.statusCode ?? 0;
        response.resume();
        if (status === 401 || status === 403) {
          resolve({
            ok: false,
            reason: 'unauthorized',
            httpStatus: status,
            message: status === 401
              ? 'CUPS rejected the administrator credentials (HTTP 401)'
              : 'CUPS authenticated the user but denied administrator access (HTTP 403)',
          });
          return;
        }
        if (status >= 200 && status < 400) {
          resolve({ ok: true, httpStatus: status });
          return;
        }
        resolve({
          ok: false,
          reason: 'http',
          httpStatus: status,
          message: `CUPS answered the administrator check with HTTP ${status}`,
        });
      },
    );
    request.setTimeout(timeoutMs, () => {
      const timeout = new Error(`CUPS administrator check timed out after ${timeoutMs}ms`);
      (timeout as NodeJS.ErrnoException).code = 'ETIMEDOUT';
      request.destroy(timeout);
    });
    request.on('error', (error: NodeJS.ErrnoException) => {
      const timedOut = error.code === 'ETIMEDOUT' || /timed out/i.test(error.message);
      resolve({
        ok: false,
        reason: timedOut ? 'timeout' : 'unreachable',
        errorCode: typeof error.code === 'string' ? error.code : undefined,
        message: error.message,
      });
    });
    request.end();
  });
}

/**
 * CUPS administrative access. A station's CUPS is its own spooler — the Linux
 * equivalent of the Windows spooler — so PrintOps manages it directly instead
 * of asking an operator to run `lpadmin` on the host. Every operation here is a
 * standard CUPS IPP request, sent either over the local domain socket or to a
 * TCP endpoint with HTTP Basic credentials.
 */
export type CupsAdminTarget =
  | { kind: 'socket'; socketPath: string }
  | { kind: 'tcp'; hostname: string; port: number; secure: boolean };

export type CupsCredentials = { user: string; password: string };

export type CupsAdminResult =
  | { ok: true; statusCode: number; transport: IppTarget }
  | {
      ok: false;
      transport: IppTarget;
      unauthorized: boolean;
      notFound: boolean;
      message: string;
      statusCode?: number;
      httpStatus?: number;
    };

/**
 * Answer to "is a CUPS scheduler answering here?", which is deliberately
 * independent of whether any printer queue exists.
 *
 * A healthy CUPS with zero queues answers a root Get-Printer-Attributes request
 * with a well-formed IPP response carrying `client-error-gone` (0x0406) — the
 * resource `/` is not a queue. That is proof the scheduler is alive, so any
 * decodable IPP response counts as success except an authentication rejection.
 */
export type CupsSchedulerProbe =
  | { ok: true; httpStatus: number; ippStatus: number }
  | { ok: false; reason: 'transport'; message: string; errorCode?: string; timedOut: boolean }
  | { ok: false; reason: 'auth'; message: string; httpStatus: number; ippStatus?: number }
  | { ok: false; reason: 'permission'; message: string; httpStatus: number; ippStatus?: number }
  | { ok: false; reason: 'not-ipp'; message: string; httpStatus: number; errorType: string }
  | { ok: false; reason: 'scheduler-error'; message: string; httpStatus: number; ippStatus?: number };

const DEFAULT_SOCKET = '/run/cups/cups.sock';
const DEFAULT_CUPS_PORT = 631;

/**
 * Media type a driver upload must NOT use.
 *
 * CUPS routes a POST by Content-Type: `application/ipp` reaches the IPP handler,
 * anything else (including `application/vnd.cups-ppd`) is handed to the web UI,
 * which answers HTTP 200 with an HTML page or an empty body. Uploading a PPD
 * therefore keeps `application/ipp` and appends the driver after the IPP message
 * — verified against CUPS 2.4: status `successful-ok` and the PPD lands in
 * `/etc/cups/ppd/<queue>.ppd`.
 */
const CUPS_WEB_UI_CONTENT_TYPE = 'application/vnd.cups-ppd';

/**
 * The name CUPS keeps for an uploaded PPD: a plain file name without any
 * directory part. The provisioning service sanitises the operator's file name
 * first; this keeps a direct adapter call from ever passing a path to CUPS.
 */
function ppdUploadName(fileName: string): string {
  const basename = fileName.replace(/\\/g, '/').split('/').pop()?.trim() ?? '';
  const cleaned = basename.replace(/[^A-Za-z0-9._+-]+/g, '_').replace(/^\.+/, '') || 'uploaded';
  const named = /\.ppd$/i.test(cleaned) ? cleaned : `${cleaned}.ppd`;
  return named.length <= 128 ? named : `${named.slice(0, 124)}.ppd`;
}

/**
 * Derive the admin transport from the configured `CUPS_SERVER`. A path means
 * the local scheduler socket (the app image default); anything else is a host
 * with an optional port, mirroring what `CUPS_SERVER` accepts for `lpstat`.
 */
export function resolveCupsAdminTarget(server: string | undefined): CupsAdminTarget {
  const value = server?.trim() ?? '';
  if (!value || value.startsWith('/')) {
    return { kind: 'socket', socketPath: value || DEFAULT_SOCKET };
  }
  const withScheme = /^https?:\/\//i.test(value) ? value : `http://${value}`;
  const parsed = new URL(withScheme);
  return {
    kind: 'tcp',
    hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
    port: parsed.port ? Number(parsed.port) : DEFAULT_CUPS_PORT,
    secure: parsed.protocol === 'https:',
  };
}

/** The transport handed to the IPP client. */
function targetOf(transport: CupsAdminTarget): IppTarget {
  return transport.kind === 'socket'
    ? { kind: 'socket', socketPath: transport.socketPath }
    : { kind: 'tcp', hostname: transport.hostname, port: transport.port, secure: transport.secure };
}

/** CUPS identifies a destination by its printer-uri, not by the socket path. */
function printerUri(transport: CupsAdminTarget, name: string): string {
  const host = transport.kind === 'socket' ? 'localhost' : hostnameForUri(transport.hostname);
  const port = transport.kind === 'socket' ? DEFAULT_CUPS_PORT : transport.port;
  return `ipp://${host}:${port}/printers/${encodeURIComponent(name)}`;
}

function hostnameForUri(hostname: string): string {
  return hostname.includes(':') ? `[${hostname}]` : hostname;
}

function baseAttributes(
  transport: CupsAdminTarget,
  name: string,
  options: IppRequestOptions,
): IppAttribute[] {
  return [
    { tag: IPP_TAGS.charset, name: 'attributes-charset', value: 'utf-8' },
    { tag: IPP_TAGS.naturalLanguage, name: 'attributes-natural-language', value: 'en' },
    { tag: IPP_TAGS.uri, name: 'printer-uri', value: printerUri(transport, name) },
    { tag: IPP_TAGS.name, name: 'requesting-user-name', value: options.credentials?.user ?? 'printops' },
  ];
}

function unauthorizedStatus(httpStatus: number, statusCode: number | undefined): boolean {
  if (httpStatus === 401 || httpStatus === 403) return true;
  // client-error-forbidden / not-authenticated / not-authorized
  return statusCode === 0x0401 || statusCode === 0x0402 || statusCode === 0x0403;
}

/** Four-digit hexadecimal IPP status, as it appears in CUPS diagnostics. */
function hex(status: number): string {
  return status.toString(16).padStart(4, '0');
}

/**
 * CUPS answers an unauthenticated administrative request with an HTTP 401 and
 * an HTML login page, not an IPP body. Recognise that before decoding so a
 * missing credential is reported as "credentials required" instead of a
 * misleading IPP parse error.
 */
function isIppResponseBody(body: Buffer): boolean {
  if (body.length < 9) return false;
  // IPP/1.x and IPP/2.x both start with a major version byte of 1 or 2.
  return body[0] === 0x01 || body[0] === 0x02;
}

/** Decode only when the body really is IPP; otherwise leave the status alone. */
function tryDecodeIpp(body: Buffer): { statusCode: number; statusMessage?: string } | undefined {
  if (!isIppResponseBody(body)) return undefined;
  try {
    const decoded = decodeIppResponse(body);
    return { statusCode: decoded.statusCode, ...(decoded.statusMessage ? { statusMessage: decoded.statusMessage } : {}) };
  } catch {
    return undefined;
  }
}

/** HTTP-level failure for a response that carried no IPP body. */
function httpFailure(
  transport: CupsAdminTarget,
  label: string,
  httpStatus: number,
): CupsAdminResult {
  const unauthorized = httpStatus === 401 || httpStatus === 403;
  return {
    ok: false,
    transport: targetOf(transport),
    unauthorized,
    notFound: httpStatus === 404,
    message: unauthorized
      ? `CUPS needs administrator credentials for ${label} (HTTP ${httpStatus})`
      : `CUPS returned HTTP ${httpStatus} for ${label}`,
    httpStatus,
  };
}

function failure(
  transport: CupsAdminTarget,
  operation: string,
  httpStatus: number,
  statusCode: number | undefined,
  statusMessage: string | undefined,
): CupsAdminResult {
  const unauthorized = unauthorizedStatus(httpStatus, statusCode);
  const detail =
    statusMessage ??
    (statusCode === undefined
      ? `CUPS returned HTTP ${httpStatus}`
      : `CUPS rejected ${operation} with status 0x${statusCode.toString(16).padStart(4, '0')}`);
  const message = unauthorized
    ? `CUPS needs administrator credentials for ${operation} (${detail})`
    : detail;
  return {
    ok: false,
    transport: targetOf(transport),
    unauthorized,
    notFound: statusCode === 0x0406,
    message,
    statusCode,
    httpStatus,
  };
}

export class CupsAdminClient {
  constructor(
    private readonly transport: CupsAdminTarget,
    private readonly post: typeof ippPostRequest = ippPostRequest,
  ) {}

  get target(): CupsAdminTarget {
    return this.transport;
  }

  /**
   * Ask the scheduler itself whether it is alive. No queue is required, which
   * is what makes this usable on a freshly deployed CUPS with no printers.
   */
  async probeScheduler(options: IppRequestOptions = {}): Promise<CupsSchedulerProbe> {
    const authority = this.transport.kind === 'socket'
      ? `localhost:${DEFAULT_CUPS_PORT}`
      : `${hostnameForUri(this.transport.hostname)}:${this.transport.port}`;
    const body = encodeIppRequest(IPP_OPERATIONS.getPrinterAttributes, [
      { tag: IPP_TAGS.charset, name: 'attributes-charset', value: 'utf-8' },
      { tag: IPP_TAGS.naturalLanguage, name: 'attributes-natural-language', value: 'en' },
      { tag: IPP_TAGS.uri, name: 'printer-uri', value: `ipp://${authority}/` },
      { tag: IPP_TAGS.name, name: 'requesting-user-name', value: options.credentials?.user ?? 'printops' },
      ...requestedAttributeList(['printer-name']),
    ]);
    const timeoutMs = options.timeoutMs ?? 5_000;
    let response: { httpStatus: number; body: Buffer };
    try {
      response = await this.post(targetOf(this.transport), '/', body, {
        timeoutMs,
        credentials: options.credentials,
        timeoutError: `CUPS scheduler probe timed out after ${timeoutMs}ms`,
      });
    } catch (error) {
      const failure = error as NodeJS.ErrnoException;
      const errorCode = typeof failure.code === 'string' ? failure.code : undefined;
      return {
        ok: false,
        reason: 'transport',
        message: failure.message || String(error),
        ...(errorCode ? { errorCode } : {}),
        timedOut: errorCode === 'ETIMEDOUT' || /timed out/i.test(failure.message ?? ''),
      };
    }

    const httpStatus = response.httpStatus;
    const statusMessage = `CUPS answered HTTP ${httpStatus} at ${authority}`;
    if (httpStatus === 401) return { ok: false, reason: 'auth', message: statusMessage, httpStatus };
    if (httpStatus === 403) return { ok: false, reason: 'permission', message: statusMessage, httpStatus };

    let decoded: ReturnType<typeof decodeIppResponse>;
    try {
      decoded = decodeIppResponse(response.body);
    } catch (error) {
      const described = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        reason: 'not-ipp',
        message: `The address answered HTTP ${httpStatus} but not with an IPP response (${described})`,
        httpStatus,
        errorType: error instanceof Error ? error.name : typeof error,
      };
    }

    const ippStatus = decoded.statusCode;
    // client-error-forbidden / client-error-not-authenticated
    if (ippStatus === 0x0401 || ippStatus === 0x0402) {
      return {
        ok: false,
        reason: 'auth',
        message: decoded.statusMessage ?? `CUPS requires authentication (IPP status 0x${hex(ippStatus)})`,
        httpStatus,
        ippStatus,
      };
    }
    if (ippStatus === 0x0403) {
      return {
        ok: false,
        reason: 'permission',
        message: decoded.statusMessage ?? `CUPS denied the probe (IPP status 0x${hex(ippStatus)})`,
        httpStatus,
        ippStatus,
      };
    }
    if (httpStatus < 200 || httpStatus >= 300) {
      return { ok: false, reason: 'scheduler-error', message: statusMessage, httpStatus, ippStatus };
    }
    return { ok: true, httpStatus, ippStatus };
  }

  /**
   * Create (or update) a CUPS queue that points at a discovered device.
   * `ppd-name=everywhere` selects the driverless IPP Everywhere PPD, which is
   * the only driver PrintOps can choose without guessing a vendor PPD name.
   * An uploaded `ppdFile` is installed instead: CUPS-Add-Modify-Printer accepts
   * the driver bytes appended to the IPP message, and `ppd-name` only names the
   * file the scheduler keeps for the queue.
   */
  async addPrinter(
    input: {
      name: string;
      deviceUri: string;
      info?: string;
      location?: string;
      shared?: boolean;
      ppdName?: string;
      /** Raw PPD chosen by an operator; it wins over `ppdName`. */
      ppdFile?: { fileName: string; content: Buffer };
    },
    options: IppRequestOptions = {},
  ): Promise<CupsAdminResult> {
    const uploaded = input.ppdFile;
    const attributes: IppAttribute[] = [
      ...baseAttributes(this.transport, input.name, options),
      { tag: IPP_TAGS.name, name: 'printer-name', value: input.name },
      { tag: IPP_TAGS.uri, name: 'device-uri', value: input.deviceUri },
      { tag: IPP_TAGS.name, name: 'ppd-name', value: uploaded ? ppdUploadName(uploaded.fileName) : input.ppdName ?? 'everywhere' },
      { tag: IPP_TAGS.boolean, name: 'printer-is-shared', value: input.shared ?? true },
    ];
    if (input.info) attributes.push({ tag: IPP_TAGS.text, name: 'printer-info', value: input.info });
    if (input.location) attributes.push({ tag: IPP_TAGS.text, name: 'printer-location', value: input.location });
    if (!uploaded) {
      return this.send(IPP_OPERATIONS.cupsAddModifyPrinter, 'CUPS-Add-Modify-Printer', '/admin/', attributes, options);
    }
    if (uploaded.content.length === 0) {
      return {
        ok: false,
        transport: targetOf(this.transport),
        unauthorized: false,
        notFound: false,
        message: `The uploaded PPD file ${ppdUploadName(uploaded.fileName)} is empty`,
      };
    }
    // CUPS reads a PPD upload as the IPP message with the driver bytes appended
    // straight after the end-of-attributes tag, labelled application/vnd.cups-ppd.
    const body = Buffer.concat([
      encodeIppRequest(IPP_OPERATIONS.cupsAddModifyPrinter, attributes),
      uploaded.content,
    ]);
    return this.sendBody('CUPS-Add-Modify-Printer', '/admin/', body, options);
  }

  /** Remove a queue. Idempotent: a missing queue reports `notFound`. */
  async deletePrinter(name: string, options: IppRequestOptions = {}): Promise<CupsAdminResult> {
    return this.send(
      IPP_OPERATIONS.cupsDeletePrinter,
      'CUPS-Delete-Printer',
      '/admin/',
      baseAttributes(this.transport, name, options),
      options,
    );
  }

  /**
   * CUPS stops a freshly added queue when the device reports an alert (paper
   * out, cover open) during the initial probe. Resuming it and accepting jobs
   * is what makes a new queue usable instead of silently disabled.
   */
  async resumePrinter(name: string, options: IppRequestOptions = {}): Promise<CupsAdminResult> {
    return this.send(
      IPP_OPERATIONS.resumePrinter,
      'Resume-Printer',
      '/admin/',
      baseAttributes(this.transport, name, options),
      options,
    );
  }

  async acceptJobs(name: string, options: IppRequestOptions = {}): Promise<CupsAdminResult> {
    return this.send(
      IPP_OPERATIONS.cupsAcceptJobs,
      'CUPS-Accept-Jobs',
      '/admin/',
      baseAttributes(this.transport, name, options),
      options,
    );
  }

  /**
   * Read a queue's own state, which is how CUPS reports missing filters.
   * A destination that was just created answers before it finishes loading, so
   * keep asking for a short, bounded window instead of reporting a phantom
   * "no state" queue.
   */
  async queueAttributes(
    name: string,
    options: IppRequestOptions = {},
  ): Promise<{ ok: true; printer: IppPrinterAttributes } | { ok: false; message: string; unauthorized: boolean }> {
    const requested = [
      'printer-name',
      'printer-make-and-model',
      'printer-info',
      'printer-state',
      'printer-state-reasons',
      'printer-is-accepting-jobs',
      'document-format-supported',
    ];
    const body = encodeIppRequest(IPP_OPERATIONS.getPrinterAttributes, [
      ...baseAttributes(this.transport, name, options),
      ...requestedAttributeList(requested),
    ]);
    const deadline = Date.now() + (options.timeoutMs ?? 4_000);
    for (;;) {
      try {
        const response = await this.post(targetOf(this.transport), '/', body, {
          timeoutMs: Math.min(2_000, Math.max(500, deadline - Date.now())),
          credentials: options.credentials,
          timeoutError: 'Get-Printer-Attributes timed out',
        });
        const decoded = tryDecodeIpp(response.body);
        if (!decoded || response.httpStatus < 200 || response.httpStatus >= 300 || decoded.statusCode >= 0x0400) {
          return {
            ok: false,
            message: decoded?.statusMessage
              ?? (decoded
                ? `CUPS returned ${response.httpStatus} / 0x${decoded.statusCode.toString(16).padStart(4, '0')}`
                : `CUPS returned HTTP ${response.httpStatus}`),
            unauthorized: unauthorizedStatus(response.httpStatus, decoded?.statusCode),
          };
        }
        const printer = readPrinterAttributes(response.body);
        if (printer.state !== undefined || Date.now() >= deadline) return { ok: true, printer };
        await delay(250);
      } catch (error) {
        return {
          ok: false,
          message: error instanceof Error ? error.message : String(error),
          unauthorized: false,
        };
      }
    }
  }

  private async send(
    operation: number,
    label: string,
    path: string,
    attributes: IppAttribute[],
    options: IppRequestOptions,
  ): Promise<CupsAdminResult> {
    return this.sendBody(label, path, encodeIppRequest(operation, attributes), options);
  }

  /**
   * Send one prepared IPP body. Almost every administrative operation is a bare
   * IPP message; a PPD upload appends the driver bytes and changes the
   * Content-Type, so the body and its media type are decided by the caller.
   */
  private async sendBody(
    label: string,
    path: string,
    body: Buffer,
    options: IppRequestOptions,
    contentType?: string,
  ): Promise<CupsAdminResult> {
    try {
      const response = await this.post(targetOf(this.transport), path, body, {
        timeoutMs: options.timeoutMs ?? 10_000,
        credentials: options.credentials,
        timeoutError: `${label} timed out`,
        ...(contentType ? { contentType } : {}),
      });
      // Check the HTTP status first: an unauthenticated CUPS answers 401 with
      // an HTML login page, which must not be parsed as IPP.
      const decoded = tryDecodeIpp(response.body);
      if (response.httpStatus < 200 || response.httpStatus >= 300) {
        if (decoded) {
          return failure(this.transport, label, response.httpStatus, decoded.statusCode, decoded.statusMessage);
        }
        return httpFailure(this.transport, label, response.httpStatus);
      }
      if (!decoded) {
        return {
          ok: false,
          transport: targetOf(this.transport),
          unauthorized: false,
          notFound: false,
          message: `CUPS answered ${label} with HTTP ${response.httpStatus} but no IPP response body. `
            + 'That answer means the request reached the CUPS web interface instead of its IPP handler '
            + '(it happens when a request body is labelled ' + CUPS_WEB_UI_CONTENT_TYPE + ' instead of application/ipp, '
            + 'or when the server is not the scheduler). Check that CUPS_SERVER points at the scheduler itself.',
          httpStatus: response.httpStatus,
        };
      }
      if (decoded.statusCode >= 0x0400) {
        return failure(this.transport, label, response.httpStatus, decoded.statusCode, decoded.statusMessage);
      }
      return { ok: true, statusCode: decoded.statusCode, transport: targetOf(this.transport) };
    } catch (error) {
      return {
        ok: false,
        transport: targetOf(this.transport),
        unauthorized: false,
        notFound: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
