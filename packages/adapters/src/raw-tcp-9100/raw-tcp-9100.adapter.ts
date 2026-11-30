import { connect, type Socket } from 'node:net';
import type {
  PrinterAdapterPort,
  PrinterAdapterResult,
  QueueEntry,
  PrinterCapability,
  PrinterStatus,
  PrintCommand,
  PrintTestPageContext,
} from '@printerops/domain';
import { buildTestLabel } from '../zpl/zpl.helper.js';
import { buildTsplTestLabel } from '../tspl/tspl.helper.js';

const DEFAULT_PORT = 9100;
const DEFAULT_CONNECT_TIMEOUT_MS = 5_000;
const DEFAULT_WRITE_TIMEOUT_MS = 15_000;

export interface RawTcp9100AdapterOptions {
  connectTimeoutMs?: number;
  writeTimeoutMs?: number;
  /** Injectable socket factory; defaults to `node:net`.connect. */
  openSocket?: (host: string, port: number) => Socket;
}

export interface RawTcpTarget {
  host: string;
  port: number;
}

/**
 * Raw TCP port 9100 adapter — the direct-to-printer transport used by label and
 * receipt printers (Zebra, TSC/Gprinter, POSTEK, Epson TM in socket mode, …).
 *
 * The payload is the already-rendered native document (`renderedPrintPayload`,
 * e.g. ZPL/TSPL/ESC-POS) or the raw `documentBase64`. Copies are **not**
 * re-sent here: the native renderer encodes them (`^PQ` in ZPL, `PRINT n,1` in
 * TSPL), and repeating the buffer would print duplicate labels.
 *
 * Delivery evidence: a TCP 9100 printer exposes no job channel, so the strongest
 * proof available is "the printer accepted the connection and every byte was
 * flushed before FIN". That is reported as `deviceConfirmation:
 * raw-tcp-socket-delivery`. A connection that drops mid-write is reported as
 * `PRINT_NOT_VERIFIABLE` (something may have printed), never as a plain failure,
 * so the caller is not encouraged to reprint.
 */
export class RawTcp9100Adapter implements PrinterAdapterPort {
  readonly protocol = 'raw_tcp_9100';
  readonly adapterName = 'RawTcp9100Adapter';

  private readonly connectTimeoutMs: number;
  private readonly writeTimeoutMs: number;
  private readonly openSocket: (host: string, port: number) => Socket;

  constructor(options: RawTcp9100AdapterOptions = {}) {
    this.connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    this.writeTimeoutMs = options.writeTimeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS;
    this.openSocket = options.openSocket ?? ((host, port) => connect({ host, port }));
  }

  /**
   * Accepts `tcp://host:port`, `socket://host:port`, `raw_tcp_9100://host:port`,
   * `host:port` and bare `host`. Port defaults to 9100.
   */
  parseUri(uri: string): RawTcpTarget {
    const raw = (uri ?? '').trim();
    if (!raw) throw new Error('TCP 9100 printer has no connection URI');

    const schemeEnd = raw.indexOf('://');
    if (schemeEnd > 0) {
      // The scheme is irrelevant (tcp://, socket://, raw_tcp_9100://), and an
      // underscore in it is not a legal URL scheme, so only the authority part
      // is handed to URL.
      const authority = raw.slice(schemeEnd + 3);
      let url: URL;
      try {
        url = new URL(`tcp://${authority}`);
      } catch {
        throw new Error(`TCP 9100 URI has no parseable host: ${uri}`);
      }
      const port = Number(url.port || DEFAULT_PORT);
      if (!url.hostname) throw new Error(`TCP 9100 URI has no host: ${uri}`);
      return { host: url.hostname.replace(/^\[|\]$/g, ''), port };
    }

    const bracket = /^\[([^\]]+)\](?::(\d+))?$/.exec(raw);
    if (bracket) {
      const host = bracket[1];
      if (!host) throw new Error(`TCP 9100 URI has no host: ${uri}`);
      return { host, port: Number(bracket[2] ?? DEFAULT_PORT) };
    }
    const lastColon = raw.lastIndexOf(':');
    if (lastColon > 0) {
      const port = Number(raw.slice(lastColon + 1));
      if (Number.isInteger(port) && port > 0) {
        return { host: raw.slice(0, lastColon), port };
      }
    }
    return { host: raw, port: DEFAULT_PORT };
  }

  async detect(connectionUri: string): Promise<boolean> {
    try {
      const socket = await this.connectSocket(connectionUri);
      socket.destroy();
      return true;
    } catch {
      return false;
    }
  }

  async getStatus(connectionUri: string): Promise<PrinterStatus> {
    const reachable = await this.detect(connectionUri);
    let target: RawTcpTarget | undefined;
    try {
      target = this.parseUri(connectionUri);
    } catch {
      target = undefined;
    }
    return {
      printerId: '',
      code: reachable ? 'online' : 'offline',
      message: reachable
        ? `TCP port accepted a connection (${target ? `${target.host}:${target.port}` : 'target'})`
        : `TCP port is unreachable (${target ? `${target.host}:${target.port}` : 'target'})`,
      detected: reachable,
      rawStatus: reachable ? 'tcp-9100-reachable' : 'tcp-9100-unreachable',
      checkedAt: new Date(),
    };
  }

  async getCapabilities(_uri: string): Promise<PrinterCapability> {
    return {
      colorSupported: false,
      duplexSupported: false,
      maxPageWidth: 104,
      maxPageHeight: 9999,
      supportedMediaTypes: ['label'],
      supportedResolutions: ['203dpi', '300dpi', '600dpi'],
      maxCopies: 9999,
    };
  }

  async executeCommand(cmd: PrintCommand): Promise<PrinterAdapterResult> {
    const payload = this.payloadFor(cmd);
    if (!payload) {
      return {
        success: false,
        jobId: cmd.jobId,
        errorCode: 'PAYLOAD_MISSING',
        message: 'Nothing to send: the job has no rendered payload and no document bytes',
      };
    }
    return this.deliver(cmd.connectionUri ?? stringField(cmd.metadata, 'connectionUri'), payload, cmd.jobId);
  }

  async printTestPage(
    connectionUri: string,
    printerId: string,
    context?: PrintTestPageContext,
  ): Promise<PrinterAdapterResult> {
    // A raw 9100 printer prints whatever language it understands, so the test
    // page is chosen from the printer's own identity (name/code/model). Sending
    // ZPL to a TSPL or ESC/POS device prints unreadable noise.
    return this.deliver(connectionUri, this.testPagePayload(printerId, context), undefined);
  }

  async listQueue(_uri: string): Promise<QueueEntry[]> {
    // No job channel exists on port 9100.
    return [];
  }

  async cancelJob(_uri: string, jobId: string): Promise<PrinterAdapterResult> {
    return {
      success: false,
      jobId,
      errorCode: 'CANCEL_UNSUPPORTED',
      message: 'Raw TCP 9100 does not support job cancellation after submission',
    };
  }

  private payloadFor(cmd: PrintCommand): Buffer | undefined {
    if (typeof cmd.renderedPrintPayload === 'string' && cmd.renderedPrintPayload.length > 0) {
      return Buffer.from(cmd.renderedPrintPayload, 'utf8');
    }
    // Without a rendered payload the only thing left may be a PDF/HTML blob,
    // which a 9100 socket cannot interpret. Saying so beats printing garbage.
    if (typeof cmd.documentBase64 === 'string' && cmd.documentBase64.length > 0) {
      if (!isNativePrinterLanguage(cmd.mimeType)) return undefined;
      return Buffer.from(cmd.documentBase64, 'base64');
    }
    return undefined;
  }

  /**
   * Language for the test page, inferred from the printer's identity. Real jobs
   * always use the rendered payload, so this never affects production output.
   */
  private testPageLanguage(context?: PrintTestPageContext): RawTcpLanguage {
    const metadata = context?.metadata ?? {};
    const declared = [
      metadata['language'],
      metadata['printerLanguage'],
      metadata['printer_language'],
      metadata['model'],
      metadata['printerModel'],
      context?.printerName,
      context?.printerCode,
    ]
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      .join(' ')
      .toLowerCase();

    if (/esc\/?pos|receipt|tm-?[tlum]|epson/.test(declared)) return 'escpos';
    if (/tspl|tsc[ -]|gprinter|xp-?\d|hprt|argox|postek|sato/.test(declared)) return 'tspl';
    return 'zpl';
  }

  private testPagePayload(printerId: string, context?: PrintTestPageContext): Buffer {
    switch (this.testPageLanguage(context)) {
      case 'tspl':
        return Buffer.from(buildTsplTestLabel(printerId), 'utf8');
      case 'escpos':
        // ESC/POS: init, text, feed, partial cut. Readable on any receipt printer.
        return Buffer.concat([
          Buffer.from([0x1b, 0x40]),
          Buffer.from('PrintOps Test Receipt\n', 'utf8'),
          Buffer.from(`Printer: ${printerId}\n`, 'utf8'),
          Buffer.from('\n\n\n', 'utf8'),
          Buffer.from([0x1d, 0x56, 0x00]),
        ]);
      default:
        return Buffer.from(buildTestLabel(printerId), 'utf8');
    }
  }

  private async deliver(
    connectionUri: string | undefined,
    payload: Buffer,
    jobId: string | undefined,
  ): Promise<PrinterAdapterResult> {
    let target: RawTcpTarget;
    try {
      if (!connectionUri) throw new Error('printer has no connection URI');
      target = this.parseUri(connectionUri);
    } catch (error) {
      return {
        success: false,
        jobId,
        errorCode: 'PRINTER_URI_INVALID',
        message: safeMessage(error),
      };
    }

    let socket: Socket;
    try {
      socket = await this.connectSocket(connectionUri);
    } catch (error) {
      return {
        success: false,
        jobId,
        errorCode: 'PRINT_TRANSPORT_FAILED',
        message: `Cannot reach ${target.host}:${target.port} — ${safeMessage(error)}`,
        raw: { host: target.host, port: target.port },
      };
    }

    const bytesWritten = await this.flush(socket, payload);
    if (bytesWritten === undefined) {
      // The connection died mid-write: partial output may already be on paper.
      return {
        success: false,
        jobId,
        errorCode: 'PRINT_NOT_VERIFIABLE',
        message: `The connection to ${target.host}:${target.port} dropped while sending; the job may have printed partially`,
        raw: { host: target.host, port: target.port, bytesWritten: 0 },
      };
    }

    return {
      success: true,
      jobId,
      message: `Sent ${bytesWritten} bytes to ${target.host}:${target.port}`,
      raw: {
        host: target.host,
        port: target.port,
        bytesWritten,
        deviceConfirmation: 'raw-tcp-socket-delivery',
      },
    };
  }

  private connectSocket(connectionUri: string): Promise<Socket> {
    const { host, port } = this.parseUri(connectionUri);
    return new Promise<Socket>((resolve, reject) => {
      const socket = this.openSocket(host, port);
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`connect timeout after ${this.connectTimeoutMs} ms`));
      }, this.connectTimeoutMs);

      const onError = (error: Error) => {
        clearTimeout(timer);
        socket.destroy();
        reject(error);
      };

      socket.once('error', onError);
      socket.once('connect', () => {
        clearTimeout(timer);
        socket.removeListener('error', onError);
        socket.setNoDelay(true);
        resolve(socket);
      });
    });
  }

  /** Resolves with the byte count once flushed, or `undefined` if the write failed. */
  private flush(socket: Socket, payload: Buffer): Promise<number | undefined> {
    return new Promise<number | undefined>((resolve) => {
      let settled = false;
      const finish = (value: number | undefined) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.removeListener('error', onError);
        socket.destroy();
        resolve(value);
      };

      const timer = setTimeout(() => finish(undefined), this.writeTimeoutMs);
      const onError = () => finish(undefined);
      socket.once('error', onError);

      socket.write(payload, (error) => {
        if (error) {
          finish(undefined);
          return;
        }
        // end() completes once every queued byte has been handed to the socket
        // and FIN is sent — the closest thing to an acknowledgement that port
        // 9100 offers.
        socket.end(() => finish(payload.byteLength));
      });
    });
  }
}

type RawTcpLanguage = 'zpl' | 'tspl' | 'escpos';

/**
 * MIME types that already contain native printer commands. Anything else
 * (application/pdf, text/html, images) must be rendered first.
 */
function isNativePrinterLanguage(mimeType: string | undefined): boolean {
  if (typeof mimeType !== 'string') return false;
  return new Set([
    'application/zpl',
    'application/vnd.zebra-zpl',
    'application/tspl',
    'application/epl',
    'application/pcl',
    'application/dpl',
    'application/vnd.datamax-dpl',
    'text/x-dpl',
    'application/escpos',
    'text/plain',
  ]).has(mimeType.trim().toLowerCase());
}

function stringField(metadata: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = metadata?.[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function safeMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}
