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
import { probeDirectPrinter } from './direct-printer-probe.js';
import {
  encodeNativeRaster,
  validateNativeCopies,
  resolveNativePageGeometry,
  createNativeFallbackRenderer,
  canRasterizeLanguage,
  type NativeFallbackErrorCode,
  type NativeFallbackRenderer,
} from './native-fallback.js';
import {
  queryRawPrinterStatus,
  type RawPrinterLanguage,
  type RawPrinterStatusResult,
  type RawPrinterSupplies,
} from './raw-printer-status.js';

const DEFAULT_PORT = 9100;
const DEFAULT_CONNECT_TIMEOUT_MS = 5_000;
const DEFAULT_WRITE_TIMEOUT_MS = 15_000;
/** Budget for one status query (connect + reply window). */
const DEFAULT_STATUS_TIMEOUT_MS = 1_500;
/** Budget for one explicitly opted-in identification probe. */
const DEFAULT_LANGUAGE_PROBE_TIMEOUT_MS = 1_500;
/** How long a probed native language is trusted for one host. */
const DEFAULT_LANGUAGE_CACHE_TTL_MS = 10 * 60 * 1000;

/**
 * Printer metadata flag that explicitly allows the identification probe.
 *
 * The probe is off by default: `probeDirectPrinter` sends ZPL `~HI` first, and
 * a device that is really ESC/POS may print those ASCII bytes as stray text.
 * Language discovery therefore relies on declared printer metadata; an operator
 * who accepts the probe can set `metadata.languageProbe: true` on the printer.
 */
export const LANGUAGE_PROBE_METADATA_KEY = 'languageProbe';

/** What an identification probe found, including whether the device answered at all. */
export interface NativeLanguageProbe {
  language: RawPrinterLanguage;
  /** False when nothing accepted a connection on the print port (address, power, cable). */
  reachable: boolean;
}

export type NativeLanguageProbeFn = (target: RawTcpTarget) => Promise<NativeLanguageProbe>;

export interface RawTcp9100AdapterOptions {
  connectTimeoutMs?: number;
  writeTimeoutMs?: number;
  /** Budget for a status query; shortened by tests so a silent device is cheap. */
  statusTimeoutMs?: number;
  /** Injectable socket factory; defaults to `node:net`.connect. */
  openSocket?: (host: string, port: number) => Socket;
  /**
   * Renders HTML/text/PDF to a printer raster (Chromium + pdfinfo + pdftoppm).
   * Tests inject a fake so no binary is needed.
   */
  nativeFallbackRenderer?: NativeFallbackRenderer;
  /**
   * Identification probe, injected by tests or by a deployment that explicitly
   * opts in. It is **not** called unless it is supplied or the job carries
   * `metadata.languageProbe: true`, because a ZPL `~HI` query can print stray
   * text on an ESC/POS device it was not meant for.
   */
  probeLanguage?: NativeLanguageProbeFn;
  /** Budget for one language probe. */
  languageProbeTimeoutMs?: number;
  /** How long a probed language is trusted per host; defaults to 10 minutes. */
  languageCacheTtlMs?: number;
}

/** How one delivered job is verified against the device's status channel. */
interface DeliveryVerification {
  language: RawPrinterLanguage;
  snmp?: { host: string; community: string };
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
 * A job whose payload is **not** native (HTML, plain text, PDF, JSON/unknown)
 * is never written to the socket as-is: port 9100 would print the markup
 * verbatim. Such a job goes through the native raster fallback
 * (`native-fallback.ts`): Chromium renders it to a PDF, `pdfinfo` proves it is a
 * single page, `pdftoppm` rasterizes it to PBM at the paper profile's DPI, and
 * the result is encoded as ZPL `^GFA` or ESC/POS `GS v 0`. The native language
 * comes from the printer metadata (`language`/model/name/code). Automatic
 * identification is **off by default** - the probe's ZPL `~HI` can print stray
 * text on an undeclared ESC/POS device - so without a declared language the job
 * fails with a typed `NATIVE_LANGUAGE_UNKNOWN`; an operator who accepts the
 * probe can opt in with `metadata.languageProbe: true`.
 *
 * Delivery evidence: the socket proves "the printer accepted the connection and
 * every byte was flushed before FIN" (`deviceConfirmation:
 * raw-tcp-socket-delivery`). That proves delivery, not paper. After a flushed
 * write the adapter therefore asks the device's status channel (ZPL ~HS,
 * ESC/POS DLE EOT, or SNMP when the printer metadata opts in) and records the
 * outcome in `raw.verification`: `device-confirmed` when the device reported its
 * state, `socket-only` when no channel answered, and `device-fault` (with
 * `PRINT_NOT_VERIFIABLE`) when the device reported paper out / cover open /
 * offline right after the write. A connection that drops mid-write is reported
 * as `PRINT_NOT_VERIFIABLE` (something may have printed), never as a plain
 * failure, so the caller is not encouraged to reprint.
 */
export class RawTcp9100Adapter implements PrinterAdapterPort {
  readonly protocol = 'raw_tcp_9100';
  readonly adapterName = 'RawTcp9100Adapter';

  private readonly connectTimeoutMs: number;
  private readonly writeTimeoutMs: number;
  private readonly statusTimeoutMs: number;
  private readonly languageProbeTimeoutMs: number;
  private readonly languageCacheTtlMs: number;
  private readonly openSocket: (host: string, port: number) => Socket;
  private readonly nativeFallbackRenderer: NativeFallbackRenderer;
  /** Only set when a probe was explicitly injected; never a default. */
  private readonly probeLanguage?: NativeLanguageProbeFn;
  /** Probed languages, keyed by `host:port`, so a silent device is not re-probed per job. */
  private readonly languageCache = new Map<string, { language: RawPrinterLanguage; expiresAt: number }>();

  constructor(options: RawTcp9100AdapterOptions = {}) {
    this.connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    this.writeTimeoutMs = options.writeTimeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS;
    this.statusTimeoutMs = options.statusTimeoutMs ?? DEFAULT_STATUS_TIMEOUT_MS;
    this.languageProbeTimeoutMs = options.languageProbeTimeoutMs ?? DEFAULT_LANGUAGE_PROBE_TIMEOUT_MS;
    this.languageCacheTtlMs = options.languageCacheTtlMs ?? DEFAULT_LANGUAGE_CACHE_TTL_MS;
    this.openSocket = options.openSocket ?? ((host, port) => connect({ host, port }));
    this.nativeFallbackRenderer = options.nativeFallbackRenderer ?? createNativeFallbackRenderer();
    this.probeLanguage = options.probeLanguage;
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

  /**
   * Ask the device for its real state over the best channel it exposes.
   *
   * `metadata` carries the SNMP hints the Windows adapter uses (`snmpHost`,
   * `snmpCommunity`, `snmpEnabled`); without them only the in-band protocol
   * channels are tried. Never throws: an unreachable device is reported as
   * offline, not as an exception.
   */
  async getStatus(
    connectionUri: string,
    metadata?: Record<string, unknown>,
  ): Promise<PrinterStatus> {
    const target = this.targetOrUndefined(connectionUri);
    if (!target) {
      return {
        printerId: '',
        code: 'unknown',
        message: 'The printer has no parseable TCP 9100 address, so no status channel can be queried',
        detected: false,
        rawStatus: 'none,unknown',
        checkedAt: new Date(),
      };
    }

    const snmp = this.snmpHint(metadata, target);
    const status = await queryRawPrinterStatus({
      host: target.host,
      port: target.port,
      language: this.statusLanguage(metadata),
      timeoutMs: this.statusTimeoutMs,
      ...(snmp ? { snmp } : {}),
    });

    // Compact machine-readable tokens: the channel first so operators (and the
    // readiness policy) can tell a device-confirmed state from a socket probe.
    const details = Object.entries(status.details ?? {}).map(([key, value]) => `${key}=${value}`);
    return {
      printerId: '',
      code: status.code,
      message: status.message,
      detected: status.channel !== 'none' || status.code === 'online',
      rawStatus: [status.channel, status.code, ...details].join(','),
      rawState: details.join(';') || status.channel,
      ...this.supplyLevels(status.supplies),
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
    const connectionUri = cmd.connectionUri ?? stringField(cmd.metadata, 'connectionUri');
    const target = this.targetOrUndefined(connectionUri);
    const snmp = target ? this.snmpHint(cmd.metadata, target) : undefined;
    const mimeType = normalizeMimeType(cmd.mimeType);

    // Native payloads (ZPL/TSPL/EPL/PCL/DPL/ESC-POS bytes) are written as they
    // arrived: a 9100 device consumes them directly and nothing here may
    // re-encode them.
    if (isNativePrinterLanguage(mimeType)) {
      const payload = this.nativePayload(cmd);
      if (!payload) {
        return {
          success: false,
          jobId: cmd.jobId,
          errorCode: 'PAYLOAD_MISSING',
          message: 'Nothing to send: the job has no rendered payload and no document bytes',
        };
      }

      // A device only executes the language it is actually running. Writing a
      // ZPL document to a TSPL unit (or the reverse) is accepted by the socket
      // and then silently ignored by the printer: the job reported SUCCESS and
      // no label came out. Only an explicit operator declaration is trusted
      // here — a name/model guess must never veto a unit that is legitimately
      // running another emulation.
      const declared = declaredLanguageSetting(cmd.metadata);
      const payloadLanguage = languageFromMime(mimeType);
      if (declared !== undefined && payloadLanguage !== undefined && declared !== payloadLanguage) {
        return {
          success: false,
          jobId: cmd.jobId,
          errorCode: 'NATIVE_LANGUAGE_MISMATCH',
          message:
            `This printer is declared as ${declared.toUpperCase()}, but the job payload is a ` +
            `${payloadLanguage.toUpperCase()} command stream. A ${declared.toUpperCase()} printer ignores ` +
            `${payloadLanguage.toUpperCase()} commands, so nothing would print. Use a ${declared.toUpperCase()} ` +
            `template, or change the printer's native language on its detail page if the unit really runs ` +
            `${payloadLanguage.toUpperCase()} emulation.`,
          raw: {
            declaredLanguage: declared,
            payloadLanguage,
            mimeType: normalizeMimeType(mimeType),
          },
        };
      }
      const inferredLanguage = declaredLanguage(cmd.metadata);

      return this.deliver(connectionUri, payload, cmd.jobId, {
        language: this.commandLanguage(cmd),
        ...(snmp ? { snmp } : {}),
      }, {
        // What the operator needs to debug a label that did not come out: which
        // stream was sent, and what the printer looks like it runs. A mismatch
        // with an undeclared language is not refused (a unit may legitimately
        // run another emulation), so it has to be visible in the job evidence.
        payloadLanguage: payloadLanguage ?? 'unknown',
        ...(declared !== undefined ? { declaredLanguage: declared } : {}),
        ...(inferredLanguage !== undefined ? { inferredLanguage } : {}),
        // The operator's only view of what the device actually received. A
        // label that prints small or clipped is usually a template authored in
        // another coordinate space, and this is where that shows up.
        payloadBytes: payload.byteLength,
        payloadHead: printableHead(payload),
      });
    }

    // Everything else (HTML, text, PDF, JSON/unknown) has to become a bitmap
    // stream first; the raw bytes must never reach the socket.
    return this.executeNativeFallback(cmd, mimeType, connectionUri, target, snmp);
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

  /**
   * Bytes of an already-native job. The caller has checked the MIME type, so
   * either carrier is written verbatim: re-encoding native commands would
   * corrupt them.
   */
  private nativePayload(cmd: PrintCommand): Buffer | undefined {
    if (typeof cmd.renderedPrintPayload === 'string' && cmd.renderedPrintPayload.length > 0) {
      return Buffer.from(cmd.renderedPrintPayload, 'utf8');
    }
    if (typeof cmd.documentBase64 === 'string' && cmd.documentBase64.length > 0) {
      return Buffer.from(cmd.documentBase64, 'base64');
    }
    return undefined;
  }

  /**
   * Deliver a non-native job as a printer bitmap stream.
   *
   * Order matters: the cheapest, most actionable failures come first (copy
   * count, unknown language, missing paper profile) so a broken job never spends
   * a Chromium + poppler run. The delivery socket is opened only after the
   * native stream has been built; the sole connection that can happen earlier is
   * an **explicitly opted-in** identification probe.
   */
  private async executeNativeFallback(
    cmd: PrintCommand,
    mimeType: string,
    connectionUri: string | undefined,
    target: RawTcpTarget | undefined,
    snmp: { host: string; community: string } | undefined,
  ): Promise<PrinterAdapterResult> {
    const source = this.fallbackSource(cmd, mimeType);
    if (!source) {
      return {
        success: false,
        jobId: cmd.jobId,
        errorCode: 'PAYLOAD_MISSING',
        message: 'Nothing to send: the job has no rendered payload and no document bytes',
      };
    }
    if (!target) {
      return {
        success: false,
        jobId: cmd.jobId,
        errorCode: 'PRINTER_URI_INVALID',
        message: 'The printer has no parseable TCP 9100 address, so a bitmap job cannot be delivered',
      };
    }
    const sourceMime = source.mimeType;

    // 1. Copy count first: it is free to check and bounds every later buffer.
    const copyCheck = validateNativeCopies(cmd.copies);
    if (!copyCheck.ok) {
      return this.nativeFallbackFailure(cmd.jobId, sourceMime, {
        errorCode: copyCheck.errorCode,
        reason: copyCheck.reason,
        message: copyCheck.message,
        ...(copyCheck.detail ? { detail: copyCheck.detail } : {}),
      });
    }
    const copies = copyCheck.copies;

    // 2. Which native language can carry the bitmap?
    //    Declared metadata only by default; the identification probe runs only
    //    when it was explicitly injected or the job opts in, because the ZPL
    //    `~HI` query can print stray text on an undeclared ESC/POS device.
    const declared = declaredLanguage(cmd.metadata);
    let language = declared;
    let languageProbeUsed = false;
    if (!language && this.languageProbeAllowed(cmd.metadata)) {
      languageProbeUsed = true;
      const probe = await this.detectLanguage(target);
      if (!probe.reachable) {
        return {
          success: false,
          jobId: cmd.jobId,
          errorCode: 'PRINT_TRANSPORT_FAILED',
          message:
            `The printer at ${target.host}:${target.port} did not answer on TCP 9100, so its native language ` +
            'could not be identified and this text/HTML/PDF job cannot be encoded. Check the printer address, ' +
            'power and network cable, or route the job through CUPS / the Windows spooler.',
          raw: {
            host: target.host,
            port: target.port,
            nativeFallback: { sourceMime, reason: 'printer-unreachable', languageProbeUsed: true },
          },
        };
      }
      language = probe.language;
    }
    if (language === undefined) {
      return this.nativeFallbackFailure(cmd.jobId, sourceMime, {
        errorCode: 'NATIVE_LANGUAGE_UNKNOWN',
        reason: 'language-unknown',
        message:
          'The printer native language is unknown, so a text/HTML/PDF job cannot be encoded. Set ' +
          'metadata.language on this printer to "zpl" or "escpos" (or send a native-template job), or route ' +
          'the job through CUPS / the Windows spooler. Automatic identification is off by default because its ' +
          'ZPL ~HI query can print stray text on an ESC/POS device; set metadata.languageProbe=true to opt in.',
      });
    }
    if (language === 'tspl') {
      return this.nativeFallbackFailure(cmd.jobId, sourceMime, {
        errorCode: 'NATIVE_LANGUAGE_UNSUPPORTED',
        reason: 'language-unsupported',
        language,
        languageProbeUsed,
        message:
          'This printer speaks TSPL and the HTML/text/PDF raster fallback does not implement TSPL bitmaps yet. ' +
          'Use a native TSPL template, a CUPS queue, or the Windows spooler for this job.',
      });
    }
    if (!canRasterizeLanguage(language)) {
      return this.nativeFallbackFailure(cmd.jobId, sourceMime, {
        errorCode: 'NATIVE_LANGUAGE_UNKNOWN',
        reason: 'language-unknown',
        languageProbeUsed,
        message:
          'The printer answered on TCP 9100 but did not identify its native language, so a text/HTML/PDF job ' +
          'cannot be encoded. Set metadata.language on this printer to "zpl" or "escpos", or route the job ' +
          'through CUPS / the Windows spooler.',
      });
    }

    // 3. Physical page: size, margins, orientation and head resolution.
    const geometry = resolveNativePageGeometry(cmd.metadata);
    if (!geometry.ok) {
      return this.nativeFallbackFailure(cmd.jobId, sourceMime, {
        errorCode: geometry.errorCode,
        reason: 'profile-missing',
        language,
        languageProbeUsed,
        message: `${geometry.message} Re-accept the job with a paper profile, or send a native-template job.`,
      });
    }

    // 4. Chromium -> PDF -> page check -> PBM at the profile DPI.
    const rendered = await this.nativeFallbackRenderer.render({
      sourceMime,
      bytes: source.bytes,
      page: geometry.page,
    });
    if (!rendered.ok) {
      return this.nativeFallbackFailure(cmd.jobId, sourceMime, {
        errorCode: rendered.errorCode,
        reason: rendered.reason,
        language,
        languageProbeUsed,
        message: rendered.message,
        ...(rendered.detail ? { detail: rendered.detail } : {}),
      });
    }

    // 5. Encode copies inside the native stream, then write the buffer once. A
    //    multi-page document becomes one label per page in the same stream, so
    //    the operator gets every page instead of a refusal — and nothing is
    //    silently dropped.
    // An injected renderer may only report the first page; treat that as one label.
    const labels = rendered.pages && rendered.pages.length > 0 ? rendered.pages : [rendered.image];
    const payload = Buffer.concat(labels.map((page) => encodeNativeRaster(page, language, copies)));
    const evidence = {
      sourceMime,
      language,
      widthDots: rendered.image.widthDots,
      heightDots: rendered.image.heightDots,
      copies,
      labels: labels.length,
      ...(rendered.combinedPages ? { combinedPages: rendered.combinedPages } : {}),
      ...(rendered.scale !== undefined && rendered.scale < 1
        ? { fitScale: Number(rendered.scale.toFixed(2)) }
        : {}),
    };
    const labelsNote = rendered.combinedPages && rendered.combinedPages > 1
      ? `the document was ${rendered.combinedPages} pages and was combined onto one label`
      : rendered.scale !== undefined && rendered.scale < 1
        ? `the document was scaled to ${Math.round(rendered.scale * 100)}% so it fits one label`
        : labels.length > 1
          ? `the document was ${labels.length} pages, so ${labels.length} labels were sent (one per page)`
          : undefined;
    return this.deliver(
      connectionUri,
      payload,
      cmd.jobId,
      { language, ...(snmp ? { snmp } : {}) },
      { nativeFallback: evidence, ...(languageProbeUsed ? { languageProbeUsed: true } : {}) },
      labelsNote,
    );
  }

  /**
   * True when the identification probe may run for this job: an explicitly
   * injected probe, or the printer/job metadata opt-in. Never automatic.
   */
  private languageProbeAllowed(metadata: Record<string, unknown> | undefined): boolean {
    if (this.probeLanguage) return true;
    return metadata?.[LANGUAGE_PROBE_METADATA_KEY] === true;
  }

  /** Native bytes of a non-native job, or `undefined` when there is nothing to render. */
  private fallbackSource(
    cmd: PrintCommand,
    mimeType: string,
  ): { bytes: Buffer; mimeType: string } | undefined {
    if (typeof cmd.renderedPrintPayload === 'string' && cmd.renderedPrintPayload.length > 0) {
      return { bytes: Buffer.from(cmd.renderedPrintPayload, 'utf8'), mimeType };
    }
    if (typeof cmd.documentBase64 === 'string' && cmd.documentBase64.length > 0) {
      const declaredMime = mimeType || 'application/octet-stream';
      return { bytes: Buffer.from(cmd.documentBase64, 'base64'), mimeType: declaredMime };
    }
    return undefined;
  }

  /**
   * Typed fallback failure: the job was never written to the print socket.
   *
   * When an opted-in probe ran, its identification queries did reach the device,
   * so the evidence says `languageProbeUsed: true` instead of claiming that no
   * socket write happened.
   */
  private nativeFallbackFailure(
    jobId: string,
    sourceMime: string,
    failure: {
      errorCode: NativeFallbackErrorCode;
      reason: string;
      message: string;
      language?: RawPrinterLanguage;
      languageProbeUsed?: boolean;
      detail?: Record<string, unknown>;
    },
  ): PrinterAdapterResult {
    return {
      success: false,
      jobId,
      errorCode: failure.errorCode,
      message: failure.message,
      raw: {
        nativeFallback: {
          sourceMime,
          reason: failure.reason,
          ...(failure.language ? { language: failure.language } : {}),
          ...(failure.languageProbeUsed ? { languageProbeUsed: true } : { socketWriteAttempted: false }),
          ...(failure.detail ? { detail: failure.detail } : {}),
        },
      },
    };
  }

  /**
   * Native language from the opted-in identification probe, cached per host so a
   * busy printer is not re-identified for every HTML job. Only a reachable
   * answer is cached: an address that did not answer may be back after a power
   * cycle and must be re-checked on the next job.
   */
  private async detectLanguage(target: RawTcpTarget): Promise<NativeLanguageProbe> {
    const key = `${target.host}:${target.port}`;
    const now = Date.now();
    const cached = this.languageCache.get(key);
    if (cached && cached.expiresAt > now) return { language: cached.language, reachable: true };

    let probe: NativeLanguageProbe;
    try {
      probe = await (this.probeLanguage ?? ((candidate) => this.probePrinterLanguage(candidate)))(target);
    } catch {
      probe = { language: 'unknown', reachable: true };
    }
    if (probe.reachable) {
      this.languageCache.set(key, { language: probe.language, expiresAt: now + this.languageCacheTtlMs });
    }
    return probe;
  }

  /** Default probe body: identifier queries only, never a page. */
  private async probePrinterLanguage(target: RawTcpTarget): Promise<NativeLanguageProbe> {
    const probe = await probeDirectPrinter({
      host: target.host,
      port: target.port,
      timeoutMs: this.languageProbeTimeoutMs,
    });
    return { language: probe.language, reachable: probe.reachable };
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
    verify?: DeliveryVerification,
    /** Extra job evidence merged into `raw` (e.g. how a bitmap was produced). */
    extraEvidence?: Record<string, unknown>,
    /** What the operator should know beyond the byte count (e.g. label count). */
    messageSuffix?: string,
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
        raw: { host: target.host, port: target.port, ...extraEvidence },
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
        raw: { host: target.host, port: target.port, bytesWritten: 0, ...extraEvidence },
      };
    }

    const raw: Record<string, unknown> = {
      host: target.host,
      port: target.port,
      bytesWritten,
      deviceConfirmation: 'raw-tcp-socket-delivery',
      ...extraEvidence,
    };
    const sentMessage = `Sent ${bytesWritten} bytes to ${target.host}:${target.port}`
      + (messageSuffix ? `; ${messageSuffix}` : '');
    if (!verify) return { success: true, jobId, message: sentMessage, raw };
    return this.verifyDelivery(sentMessage, raw, target, verify, jobId);
  }

  /**
   * Post-write device verification. It never turns a delivered job into a
   * transport failure: an unanswered status query keeps `socket-only`.
   */
  private async verifyDelivery(
    sentMessage: string,
    raw: Record<string, unknown>,
    target: RawTcpTarget,
    verify: DeliveryVerification,
    jobId: string | undefined,
  ): Promise<PrinterAdapterResult> {
    // Polling a device whose language is unknown would spend a reply window on
    // every job for no answer, so only ask when a channel is known to exist.
    if (verify.language === 'unknown' && !verify.snmp) {
      return {
        success: true,
        jobId,
        message: `${sentMessage}; the printer's status channel is unknown here, so delivery is not device-confirmed`,
        raw: { ...raw, verification: 'socket-only' },
      };
    }

    let status: RawPrinterStatusResult;
    try {
      status = await queryRawPrinterStatus({
        host: target.host,
        port: target.port,
        language: verify.language,
        timeoutMs: this.statusTimeoutMs,
        ...(verify.snmp ? { snmp: verify.snmp } : {}),
      });
    } catch {
      return { success: true, jobId, message: sentMessage, raw: { ...raw, verification: 'socket-only' } };
    }

    if (status.channel === 'none') {
      return {
        success: true,
        jobId,
        message: `${sentMessage}; ${status.message}`,
        raw: { ...raw, verification: 'socket-only', statusChannel: status.channel },
      };
    }

    const message = `${sentMessage}; ${status.message}`;
    const evidence: Record<string, unknown> = {
      ...raw,
      verification: 'device-confirmed',
      statusChannel: status.channel,
      statusCode: status.code,
      ...(status.details ? { statusDetails: status.details } : {}),
    };

    // A fault reported right after the write (paper out, cover open, offline)
    // means the page very likely did not come out. Hand back
    // PRINT_NOT_VERIFIABLE so the job becomes UNVERIFIED instead of SUCCESS and
    // nothing auto-reprints over a label that may not exist.
    if (status.code === 'error' || status.code === 'offline') {
      return {
        success: false,
        jobId,
        errorCode: 'PRINT_NOT_VERIFIABLE',
        message: `${message}. The device reported a fault right after the job was sent; the page may not have printed.`,
        raw: { ...evidence, verification: 'device-fault' },
      };
    }

    return { success: true, jobId, message, raw: evidence };
  }

  /** SNMP target from printer metadata, mirroring the Windows adapter's rules. */
  private snmpHint(
    metadata: Record<string, unknown> | undefined,
    target: RawTcpTarget,
  ): { host: string; community: string } | undefined {
    if (!metadata || metadata['snmpEnabled'] === false) return undefined;
    const communityValue = metadata['snmpCommunity'];
    const community = typeof communityValue === 'string' && communityValue.trim().length > 0
      ? communityValue.trim()
      : 'public';
    const hostValue = metadata['snmpHost'];
    const explicit = typeof hostValue === 'string' && hostValue.trim().length > 0
      ? hostValue.trim()
      : undefined;
    if (explicit) return { host: explicit, community };
    // "public" is only assumed when the printer metadata opts in; otherwise
    // there is no SNMP hint at all and the query is skipped.
    if (metadata['snmpEnabled'] === true) return { host: target.host, community };
    return undefined;
  }

  private statusLanguage(metadata: Record<string, unknown> | undefined): RawPrinterLanguage {
    return declaredLanguage(metadata) ?? 'unknown';
  }

  private commandLanguage(cmd: PrintCommand): RawPrinterLanguage {
    return declaredLanguage(cmd.metadata) ?? languageFromMime(cmd.mimeType) ?? 'unknown';
  }

  private targetOrUndefined(connectionUri: string | undefined): RawTcpTarget | undefined {
    if (!connectionUri) return undefined;
    try {
      return this.parseUri(connectionUri);
    } catch {
      return undefined;
    }
  }

  private supplyLevels(supplies: RawPrinterSupplies | undefined): { tonerLevels?: Record<string, number> } {
    if (!supplies?.toner || Object.keys(supplies.toner).length === 0) return {};
    return { tonerLevels: supplies.toner };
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
 * (application/pdf, text/html, text/plain, images, JSON) must be rendered to a
 * bitmap first — a 9100 socket prints whatever bytes it receives.
 *
 * `text/plain` is deliberately absent: it used to be treated as native, which
 * is exactly how RAW_TEXT jobs reached a printer as plain text.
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
  ]).has(normalizeMimeType(mimeType));
}

/** Lowercase MIME essence: no parameters, no whitespace. */
function normalizeMimeType(mimeType: string | undefined): string {
  if (typeof mimeType !== 'string') return '';
  return mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
}

function stringField(metadata: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = metadata?.[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

/**
 * Native language explicitly declared by printer metadata (identity fields the
 * Windows adapter also relies on). Returns undefined when nothing matches, so a
 * caller can fall back to the payload MIME type instead of guessing.
 */
function declaredLanguage(metadata: Record<string, unknown> | undefined): RawPrinterLanguage | undefined {
  const value = ['language', 'printerLanguage', 'printer_language', 'model', 'printerModel', 'printerName', 'printerCode']
    .map((key) => metadata?.[key])
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .join(' ')
    .toLowerCase();
  if (!value) return undefined;
  if (/esc\/?pos|receipt|tm-?[tlum]|epson|bixolon|rongta|citizen/.test(value)) return 'escpos';
  if (/tspl|tsc[ -]|gprinter|xp-?\d|hprt|argox|postek/.test(value)) return 'tspl';
  if (/zpl|zebra|zd\d|zt\d|gx\d|gk\d|godex/.test(value)) return 'zpl';
  return undefined;
}

/** Native language carried by the rendered payload's MIME type. */
function languageFromMime(mimeType: string | undefined): RawPrinterLanguage | undefined {
  switch (normalizeMimeType(mimeType)) {
    case 'application/zpl':
    case 'application/vnd.zebra-zpl':
      return 'zpl';
    case 'application/tspl':
      return 'tspl';
    case 'application/escpos':
      return 'escpos';
    default:
      return undefined;
  }
}

/**
 * The operator's explicit native-language choice (`metadata.language`, set on
 * Printer Detail and whitelisted by `PUT /printers/:id/metadata`).
 *
 * Narrower than `declaredLanguage` on purpose: model/name guessing is good
 * enough to pick a test page, but it must never refuse a real job on a unit
 * that is legitimately running a different emulation.
 */
function declaredLanguageSetting(
  metadata: Record<string, unknown> | undefined,
): RawPrinterLanguage | undefined {
  const value = stringField(metadata, 'language')?.trim().toLowerCase();
  if (value === 'zpl' || value === 'tspl' || value === 'escpos') return value;
  return undefined;
}

/** The first bytes of a native payload as printable text, for job evidence. */
function printableHead(payload: Buffer, limit = 240): string {
  return payload
    .subarray(0, limit)
    .toString('utf8')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ');
}

function safeMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}
