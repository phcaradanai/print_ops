import { connect as connectTcp, type Socket } from 'node:net';
import type { PrinterStatus } from '@printerops/domain';
import {
  queryRawPrinterStatus,
  type RawPrinterLanguage,
  type RawPrinterStatusChannel,
} from './raw-printer-status.js';

/**
 * Direct-printer probe: can this address be driven without CUPS, and can its
 * state be verified?
 *
 * A wrong guess in a probe can put paper on the floor, so this module sends
 * **queries only** — never anything that prints a page:
 *
 *   - ZPL `~HI`  (0x7E 0x48 0x49) — host identification
 *   - ESC/POS `ESC @` + `GS I` (0x1B 0x40 0x1D 0x49) — printer identification
 *   - ZPL `~HS` (0x7E 0x48 0x53) — host status, sent only when the device
 *     identified itself as ZPL
 *   - ESC/POS `DLE EOT 1/2/3/4` (0x10 0x04 0x01 … 0x04) — real-time status
 *
 * `~!T` (TSPL self test), `^XA…^XZ` (a label) and every other command that
 * could produce a page are deliberately absent. The buffers listed above are
 * the only bytes this module ever writes; if a future probe needs another
 * query, it must be a query the printer answers without printing.
 *
 * The probe is timeout-bounded end to end and never throws for a printer that
 * is off, unreachable or silently broken: an unreachable address is a result,
 * not an exception.
 */

/** Port a raw TCP print device listens on (`tcp://` / `socket://`). */
const DEFAULT_DIRECT_PORT = 9100;

/** Port an IPP printer (and CUPS) listens on. */
const IPP_PORT = 631;

/** Budget for one connection attempt. */
const DEFAULT_PROBE_TIMEOUT_MS = 1_200;

/** How long a device gets to answer one identification query. */
const REPLY_WAIT_MS = 700;

/** Devices answer in one short burst; stop this soon after it instead of waiting out the window. */
const REPLY_SETTLE_MS = 120;

/** ZPL host identification `~HI`. Never prints. */
export const ZPL_IDENTIFY_QUERY = Buffer.from([0x7e, 0x48, 0x49]);

/** ESC/POS `ESC @` (initialise) followed by `GS I` (printer identification). Never prints. */
export const ESCPOS_IDENTIFY_QUERY = Buffer.from([0x1b, 0x40, 0x1d, 0x49]);

/** Native command language a device was seen speaking, or `unknown` when it stayed silent. */
export type DirectPrinterLanguage = 'zpl' | 'tspl' | 'escpos' | 'unknown';

/**
 * Which transport PrintOps should use for this address.
 *
 * `DIRECT` — raw TCP 9100 answers: register it as a `raw_tcp_9100` printer.
 * `CUPS_OR_IPP` — nothing on 9100, but an IPP service on 631: add it through CUPS.
 * `UNREACHABLE` — nothing answered on either port.
 * `CUPS` — reserved for a device that identifies itself as an office-class,
 * driver-only printer. Neither probe can prove that today (a silent 9100
 * device is still reported as `DIRECT`, because the socket is what CUPS would
 * drive anyway), so no code path currently emits it.
 */
export type DirectPrinterPath = 'DIRECT' | 'CUPS' | 'CUPS_OR_IPP' | 'UNREACHABLE';

export interface DirectPrinterProbeInput {
  host: string;
  port?: number;
  timeoutMs?: number;
  /**
   * IPP port checked when nothing answers the raw TCP port. Defaults to 631.
   * Exposed so tests can exercise the recommendation rules without binding a
   * privileged port; production callers never pass it.
   */
  ippPort?: number;
  /**
   * Optional SNMP target. When supplied the probe also asks the device over
   * SNMP, which is the only channel that works for a device that speaks no
   * in-band status protocol. Production callers leave it out: the check only
   * has an address, not saved printer metadata.
   */
  snmp?: { community?: string; host?: string };
}

export interface DirectPrinterProbe {
  /** Requested address, echoed back for the operator. */
  host: string;
  /** Raw TCP port that was probed. */
  port: number;
  /** True when the raw TCP port accepted a connection, with or without a reply. */
  reachable: boolean;
  /** Language identified from a device reply; `unknown` when the device stayed silent. */
  language: DirectPrinterLanguage;
  /** Model string from a reply, when the device answered with printable text. */
  model?: string;
  /** Human-readable record of what was probed and what answered. */
  evidence: string[];
  /** True when an IPP service answered on port 631. */
  ippReachable: boolean;
  recommendedPath: DirectPrinterPath;
  /**
   * Status transport the device actually answered, or `none` when it exposed
   * no usable channel. This is what decides whether a printed job can be
   * verified beyond "the bytes were flushed".
   */
  statusChannel: RawPrinterStatusChannel;
  /** One status reading from that channel, when it answered. */
  statusSample?: { code: PrinterStatus['code']; message: string };
  /**
   * What the operator has to do so PrintOps can report the device state —
   * and, crucially, so "delivery only" is not mistaken for a broken program.
   */
  verificationAdvice: DirectPrinterVerificationAdvice;
}

export type DirectPrinterVerificationCode = 'VERIFIED' | 'ENABLE_SNMP' | 'USE_CUPS' | 'NOT_APPLICABLE';

export interface DirectPrinterVerificationAdvice {
  code: DirectPrinterVerificationCode;
  message: string;
}

type IdentificationAttempt = {
  connected: boolean;
  reply: Buffer;
  error?: string;
};

/** A verdict before the status channel has been consulted. */
type ProbeVerdict = Omit<DirectPrinterProbe, 'statusChannel' | 'statusSample' | 'verificationAdvice'>;

/**
 * Ask one device address whether it can be driven directly.
 *
 * Raw TCP 9100 is probed first: a label or receipt printer answers it, and the
 * identification reply tells us which language its jobs must be rendered in.
 * Only when the connection is refused or times out does the probe look for an
 * IPP service on port 631, which means the device must go through CUPS instead.
 */
export async function probeDirectPrinter(input: DirectPrinterProbeInput): Promise<DirectPrinterProbe> {
  const host = stripBrackets(typeof input?.host === 'string' ? input.host.trim() : '');
  const port = validPort(input?.port) ?? DEFAULT_DIRECT_PORT;
  const ippPort = validPort(input?.ippPort) ?? IPP_PORT;
  const timeoutMs = clampTimeout(input?.timeoutMs);
  const evidence: string[] = [];

  if (!host) {
    return completeProbe({
      host,
      port,
      reachable: false,
      language: 'unknown',
      evidence: ['No printer address was supplied'],
      ippReachable: false,
      recommendedPath: 'UNREACHABLE',
    }, undefined, timeoutMs, input?.snmp);
  }

  const zpl = await identifyOnPort(host, port, timeoutMs, ZPL_IDENTIFY_QUERY);
  if (!zpl.connected) {
    evidence.push(`TCP ${port} did not accept a connection (${zpl.error})`);
  } else {
    evidence.push(`TCP ${port} accepted a connection and received the ZPL ~HI identification`);
    const model = zplModel(zpl.reply);
    if (model !== undefined) {
      evidence.push(`ZPL identification reply: ${quote(model)}`);
      return completeProbe({
        host,
        port,
        reachable: true,
        language: 'zpl',
        model,
        evidence,
        ippReachable: false,
        recommendedPath: 'DIRECT',
      }, 'zpl', timeoutMs, input?.snmp);
    }
    evidence.push(zpl.reply.byteLength === 0
      ? 'No reply to the ZPL ~HI identification'
      : `The ~HI reply was not a ZPL identity: ${quote(preview(zpl.reply))}`);
  }

  let reachable = zpl.connected;

  if (reachable) {
    // The device answered 9100 but not in ZPL, so ask again in ESC/POS on a
    // fresh connection. Nothing that prints is ever sent.
    evidence.push('Sending the ESC/POS ESC @ + GS I identification on a new connection');
    const escpos = await identifyOnPort(host, port, timeoutMs, ESCPOS_IDENTIFY_QUERY);
    reachable = reachable || escpos.connected;
    if (!escpos.connected) {
      evidence.push(`TCP ${port} did not accept the ESC/POS identification connection (${escpos.error})`);
    } else if (isEscposReply(escpos.reply)) {
      const model = printableText(escpos.reply);
      evidence.push(model
        ? `ESC/POS identification reply: ${quote(model)}`
        : `ESC/POS identification reply: ${preview(escpos.reply)}`);
      return completeProbe({
        host,
        port,
        reachable: true,
        language: 'escpos',
        ...(model ? { model } : {}),
        evidence,
        ippReachable: false,
        recommendedPath: 'DIRECT',
      }, 'escpos', timeoutMs, input?.snmp);
    } else {
      evidence.push('No reply to the ESC/POS ESC @ + GS I identification');
    }
  }

  if (reachable) {
    // The socket is usable, but nothing identified itself. That is still a raw
    // TCP printer from PrintOps' point of view: the rendered native payload is
    // written to the socket either way, so recommend the direct path.
    evidence.push(`TCP ${port} accepted a connection but no identification reply was received`);
    // An unidentified device is only asked for ESC/POS real-time status:
    // those are control bytes a ZPL printer ignores, while ~HS is printable
    // ASCII that a receipt printer could put on paper.
    return completeProbe({
      host,
      port,
      reachable: true,
      language: 'unknown',
      evidence,
      ippReachable: false,
      recommendedPath: 'DIRECT',
    }, 'unknown', timeoutMs, input?.snmp);
  }

  const ipp = await probeTcpPort(host, ippPort, timeoutMs);
  evidence.push(ipp.reachable
    ? `TCP ${ippPort} answered (IPP service present)`
    : `TCP ${ippPort} did not answer (${ipp.error})`);
  return completeProbe({
    host,
    port,
    reachable: false,
    language: 'unknown',
    evidence,
    ippReachable: ipp.reachable,
    recommendedPath: ipp.reachable ? 'CUPS_OR_IPP' : 'UNREACHABLE',
  }, undefined, timeoutMs, input?.snmp);
}

/**
 * Ask the device for one status reading and attach the channel, a sample and
 * the operator advice. `language === undefined` means the device is not
 * reachable as a raw printer, so no status query is attempted.
 */
async function completeProbe(
  verdict: ProbeVerdict,
  language: RawPrinterLanguage | undefined,
  timeoutMs: number,
  snmp: { community?: string; host?: string } | undefined,
): Promise<DirectPrinterProbe> {
  const evidence = [...verdict.evidence];
  let statusChannel: RawPrinterStatusChannel = 'none';
  let statusSample: DirectPrinterProbe['statusSample'];

  if (language) {
    const status = await queryRawPrinterStatus({
      host: verdict.host,
      port: verdict.port,
      language,
      timeoutMs,
      ...(snmp ? { snmp } : {}),
    });
    statusChannel = status.channel;
    if (status.channel !== 'none') {
      statusSample = { code: status.code, message: status.message };
      evidence.push(`Status channel: ${statusChannelLabel(status.channel)} — ${status.message}`);
    } else {
      evidence.push(`No status channel answered: ${status.message}`);
    }
  }

  return {
    ...verdict,
    evidence,
    statusChannel,
    ...(statusSample ? { statusSample } : {}),
    verificationAdvice: verificationAdviceFor(statusChannel, verdict),
  };
}

function verificationAdviceFor(
  channel: RawPrinterStatusChannel,
  verdict: ProbeVerdict,
): DirectPrinterVerificationAdvice {
  if (channel !== 'none') {
    return {
      code: 'VERIFIED',
      message:
        `PrintOps can verify this printer's state after each job over ${statusChannelLabel(channel)} ` +
        `(${statusChannelProves(channel)}), not just that the bytes were sent.`,
    };
  }
  if (verdict.reachable) {
    return {
      code: 'ENABLE_SNMP',
      message:
        'Delivery can only be confirmed as "bytes sent". To verify the device state, enable SNMP v2c on ' +
        'the printer (community "public" by default) and set snmpHost / snmpCommunity on this printer in ' +
        'PrintOps; or add the printer through CUPS and read the spooler state instead.',
    };
  }
  if (verdict.ippReachable) {
    return {
      code: 'USE_CUPS',
      message:
        'Nothing answered on raw TCP 9100, so no direct status channel exists. Add this printer through ' +
        'CUPS so PrintOps can read the spooler job and device state.',
    };
  }
  return {
    code: 'NOT_APPLICABLE',
    message:
      'No status channel can be checked because nothing answered on raw TCP 9100 or IPP. Fix the address, ' +
      'cable and firewall first.',
  };
}

function statusChannelLabel(channel: RawPrinterStatusChannel): string {
  if (channel === 'snmp') return 'SNMP';
  if (channel === 'zpl-host-status') return 'ZPL ~HS';
  if (channel === 'escpos-realtime') return 'ESC/POS DLE EOT';
  return 'no status channel';
}

function statusChannelProves(channel: RawPrinterStatusChannel): string {
  if (channel === 'snmp') return 'device state, paper and supply levels from the Printer MIB';
  if (channel === 'zpl-host-status') return 'paper out, head open, pause and buffer state';
  if (channel === 'escpos-realtime') return 'online state, cover, paper sensors and cutter errors';
  return 'nothing';
}

/** Open a socket, send one identification query, and collect whatever comes back. */
async function identifyOnPort(
  host: string,
  port: number,
  timeoutMs: number,
  query: Buffer,
): Promise<IdentificationAttempt> {
  let socket: Socket;
  try {
    socket = await openSocket(host, port, timeoutMs);
  } catch (error) {
    return { connected: false, reply: Buffer.alloc(0), error: errorCode(error) };
  }
  const reply = await collectReply(socket, query);
  return { connected: true, reply };
}

/**
 * Write the query and resolve with the reply bytes.
 *
 * Resolves at the latest after the reply window, so a device that accepts the
 * connection and says nothing costs one bounded wait instead of hanging.
 */
function collectReply(socket: Socket, query: Buffer): Promise<Buffer> {
  return new Promise<Buffer>((resolve) => {
    const chunks: Buffer[] = [];
    let settled = false;
    let deadline: NodeJS.Timeout | undefined;
    let quiet: NodeJS.Timeout | undefined;

    const finish = (): void => {
      if (settled) return;
      settled = true;
      if (deadline) clearTimeout(deadline);
      if (quiet) clearTimeout(quiet);
      socket.removeListener('data', onData);
      socket.removeListener('close', finish);
      socket.destroy();
      resolve(Buffer.concat(chunks));
    };
    const onData = (chunk: Buffer): void => {
      chunks.push(Buffer.from(chunk));
      if (quiet) clearTimeout(quiet);
      quiet = setTimeout(finish, REPLY_SETTLE_MS);
    };

    deadline = setTimeout(finish, REPLY_WAIT_MS);
    // Sockets carry a permanent no-op error listener (see openSocket); this one
    // only ends the wait early.
    socket.once('error', finish);
    socket.once('close', finish);
    socket.on('data', onData);
    socket.write(query);
  });
}

/** Connect with a hard timeout; rejects with the network error or a timeout error. */
function openSocket(host: string, port: number, timeoutMs: number): Promise<Socket> {
  return new Promise<Socket>((resolve, reject) => {
    let settled = false;
    let socket: Socket | undefined;
    let timer: NodeJS.Timeout | undefined;

    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      socket?.destroy();
      reject(error);
    };
    const succeed = (): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      socket?.removeListener('error', fail);
      resolve(socket!);
    };

    timer = setTimeout(() => fail(new Error(`connect timeout after ${timeoutMs} ms`)), timeoutMs);
    try {
      socket = connectTcp({ host: stripBrackets(host), port });
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    // A late error after `finish()` must not become an uncaught exception.
    socket.on('error', () => undefined);
    socket.once('error', fail);
    socket.once('connect', succeed);
  });
}

/** True when a port accepts a plain TCP connection. Never throws. */
async function probeTcpPort(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<{ reachable: boolean; error?: string }> {
  try {
    const socket = await openSocket(host, port, timeoutMs);
    socket.destroy();
    return { reachable: true };
  } catch (error) {
    return { reachable: false, error: errorCode(error) };
  }
}

/** Model string from a `~HI` reply, or `undefined` when the reply is not a ZPL identity. */
function zplModel(reply: Buffer): string | undefined {
  const text = printableText(reply);
  if (!text) return undefined;
  if (/zpl/i.test(text)) return text;
  // A real ~HI reply is the model, e.g. "ZTC ZD230-203dpi". A printer that does
  // not understand ZPL answers nothing, or binary noise with no readable model.
  return /^[A-Za-z0-9][A-Za-z0-9 ._/()+,-]*$/.test(text) && /[A-Za-z]{2,}/.test(text) ? text : undefined;
}

/** Any non-empty reply is enough to prove the device accepted the ESC/POS query. */
function isEscposReply(reply: Buffer): boolean {
  if (reply.byteLength === 0) return false;
  // GS I replies interleave binary device-ID bytes with the model name, so a
  // printable run OR the 0x1F / NUL framing counts as an answer.
  return printableText(reply).length >= 2 || reply.includes(0x1f) || reply.includes(0x00);
}

/** Printable ASCII from a reply, with control and high bytes collapsed to spaces. */
function printableText(bytes: Buffer): string {
  return bytes
    .toString('latin1')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u00ff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function quote(text: string): string {
  const clean = text.length > 120 ? `${text.slice(0, 117)}...` : text;
  return `"${clean}"`;
}

/** Short readable form of a reply that is not printable text. */
function preview(bytes: Buffer): string {
  return bytes.toString('hex').slice(0, 32);
}

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code) return code;
  }
  return error instanceof Error ? error.message : String(error);
}

function stripBrackets(host: string): string {
  return host.replace(/^\[(.+)\]$/, '$1');
}

function validPort(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 65_535 ? value : undefined;
}

function clampTimeout(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_PROBE_TIMEOUT_MS;
  return Math.min(10_000, Math.max(250, Math.trunc(value)));
}
