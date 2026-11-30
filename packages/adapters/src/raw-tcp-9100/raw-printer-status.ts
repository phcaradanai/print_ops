/**
 * Verify a raw TCP 9100 printer's actual state, using whatever status channel
 * the device exposes.
 *
 * Port 9100 has no job protocol: a flushed write only proves that the printer
 * accepted the bytes. Two in-band status channels do exist and are non-printing
 * by construction:
 *
 *   - ZPL `~HS` (0x7E 0x48 0x53): the printer answers with three comma
 *     separated status strings (paper out, pause, buffer, head up, ribbon, …).
 *   - ESC/POS `DLE EOT n` (0x10 0x04 0x01 … 0x04): each query answers with one
 *     real-time status byte (online state, cover, paper sensors, cutter errors).
 *
 * A device that answers neither can still be checked over SNMP (Printer MIB /
 * Host Resources MIB) when the printer metadata supplies `snmpHost` /
 * `snmpCommunity`. SNMP is only attempted when explicitly provided.
 *
 * SAFETY: this module writes status queries only. It never sends `~!T`, any
 * `^XA…^XZ` label, a test page, or any other command that produces output.
 * `~HS` itself is only sent when the caller says the device speaks ZPL, so its
 * printable ASCII is never pushed into an unknown device's text buffer.
 *
 * Every failure path resolves to a result: an unreachable or silent printer is
 * reported, never thrown.
 */
import { connect as connectTcp, type Socket } from 'node:net';
import type { PrinterStatus } from '@printerops/domain';
import { describeDeviceState, readDeviceState, type PrinterDeviceState } from '../snmp/printer-mib.js';

/** Port a raw TCP print device listens on (`tcp://` / `socket://`). */
const DEFAULT_RAW_PORT = 9100;

/** Budget for one status query: connect plus the reply wait. */
const DEFAULT_STATUS_TIMEOUT_MS = 1_500;

/** How long a device gets to answer one status query. */
const REPLY_WINDOW_MS = 700;

/** Devices answer in one short burst; stop this soon after it instead. */
const REPLY_SETTLE_MS = 120;

/**
 * ZPL host status `~HS` (0x7E 0x48 0x53). Non-printing: the printer answers
 * with three status strings instead of consuming the bytes as a label.
 */
export const ZPL_HOST_STATUS_QUERY = Buffer.from([0x7e, 0x48, 0x53]);

/**
 * ESC/POS real-time status queries, one per requested status byte:
 * `DLE EOT 1` (printer), `2` (offline cause), `3` (error cause), `4` (paper
 * sensor). Non-printing: these are control bytes, never text or an image.
 */
export const ESCPOS_REALTIME_STATUS_QUERIES: readonly Buffer[] = Object.freeze([
  Buffer.from([0x10, 0x04, 0x01]),
  Buffer.from([0x10, 0x04, 0x02]),
  Buffer.from([0x10, 0x04, 0x03]),
  Buffer.from([0x10, 0x04, 0x04]),
]);

/** The four DLE EOT queries written as one buffer; replies arrive in order. */
export const ESCPOS_REALTIME_STATUS_QUERY = Buffer.concat([...ESCPOS_REALTIME_STATUS_QUERIES]);

/** Transport that produced a status reading, or `none` when nothing answered. */
export type RawPrinterStatusChannel = 'snmp' | 'zpl-host-status' | 'escpos-realtime' | 'none';

/** Native command language the device is known or believed to speak. */
export type RawPrinterLanguage = 'zpl' | 'tspl' | 'escpos' | 'unknown';

export interface RawPrinterSupplies {
  /** `out`, `low` or `ok` when the channel reports a paper sensor. */
  paper?: string;
  /** Supply levels keyed by marker name; values are the device's own units. */
  toner?: Record<string, number>;
}

export interface RawPrinterStatusResult {
  channel: RawPrinterStatusChannel;
  code: PrinterStatus['code'];
  message: string;
  details?: Record<string, string>;
  supplies?: RawPrinterSupplies;
}

export interface RawPrinterStatusInput {
  host: string;
  port?: number;
  /** Known native language; `tspl` has no reliably non-printing status query. */
  language?: RawPrinterLanguage;
  /** Per-query budget in milliseconds (connect + reply window). */
  timeoutMs?: number;
  /**
   * SNMP target. Only attempted when supplied — this is how printer metadata
   * (`snmpHost` / `snmpCommunity`) opts a device into device-level status.
   */
  snmp?: { community?: string; host?: string };
}

interface StatusAttempt {
  query: Buffer;
  parse: (reply: Buffer) => RawPrinterStatusResult | undefined;
}

interface SocketReply {
  connected: boolean;
  reply: Buffer;
}

/**
 * Ask a raw TCP printer for its state over the best channel available.
 *
 * Order: SNMP (only when provided) → the protocol channel for the known
 * language → plain TCP reachability. A failing SNMP query degrades to the
 * protocol result instead of masking it.
 */
export async function queryRawPrinterStatus(
  input: RawPrinterStatusInput,
): Promise<RawPrinterStatusResult> {
  const host = stripBrackets(typeof input?.host === 'string' ? input.host.trim() : '');
  if (!host) {
    return {
      channel: 'none',
      code: 'unknown',
      message: 'No printer address was supplied, so no status channel could be queried.',
    };
  }
  const port = validPort(input?.port) ?? DEFAULT_RAW_PORT;
  const timeoutMs = clampTimeout(input?.timeoutMs);
  const language: RawPrinterLanguage = input?.language ?? 'unknown';

  let snmpAttempted = false;
  const snmp = input?.snmp;
  if (snmp) {
    snmpAttempted = true;
    const snmpHost = typeof snmp.host === 'string' && snmp.host.trim()
      ? stripBrackets(snmp.host.trim())
      : host;
    const community = typeof snmp.community === 'string' && snmp.community.trim()
      ? snmp.community.trim()
      : 'public';
    try {
      const state = await readDeviceState(snmpHost, {
        community,
        timeoutMs: Math.min(timeoutMs, DEFAULT_STATUS_TIMEOUT_MS),
        retries: 0,
      });
      if (state) return snmpStatus(state);
    } catch {
      // SNMP only enriches a print result; a failure here must fall through to
      // the protocol channel and the TCP reachability answer below.
    }
  }

  for (const attempt of protocolAttempts(language)) {
    const answer = await requestStatus(host, port, attempt.query, timeoutMs);
    if (!answer.connected) {
      return {
        channel: 'none',
        code: 'offline',
        message:
          `${host}:${port} is unreachable: no connection could be opened, so no status channel exists to query.` +
          (snmpAttempted ? ' SNMP did not answer either.' : ''),
      };
    }
    const parsed = attempt.parse(answer.reply);
    if (parsed) return parsed;
  }

  // Nothing usable answered. Separate "the socket works" from "nothing is
  // there", but do not pretend either is status confirmation.
  const reachable = await probePort(host, port, timeoutMs);
  return {
    channel: 'none',
    code: reachable ? 'online' : 'offline',
    message: reachable
      ? `${host}:${port} accepted a TCP connection but answered no status query ` +
        `(no usable ZPL ~HS or ESC/POS DLE EOT reply${snmpAttempted ? ', and SNMP did not answer' : ''}). ` +
        'This printer exposes no status channel, so PrintOps can only confirm that the bytes were sent. ' +
        'Enable SNMP on the printer (v2c, community public) and set snmpHost/snmpCommunity on it, ' +
        'or add it through CUPS to read the spooler state.'
      : `${host}:${port} is unreachable, so no status channel could be queried.`,
  };
}

/**
 * Channels to try for a language. An unknown device is only asked in ESC/POS:
 * `DLE EOT` bytes are control codes that a ZPL printer ignores, whereas `~HS`
 * is printable ASCII a receipt printer could put on paper.
 */
function protocolAttempts(language: RawPrinterLanguage): StatusAttempt[] {
  if (language === 'zpl') {
    return [{ query: ZPL_HOST_STATUS_QUERY, parse: parseZplHostStatus }];
  }
  if (language === 'escpos') {
    return [{ query: ESCPOS_REALTIME_STATUS_QUERY, parse: parseEscposRealtimeStatus }];
  }
  if (language === 'tspl') {
    // TSPL's status queries (`~!I`, `~!T`) are not reliably non-printing, so no
    // TSPL status channel is attempted. Callers get `none` and the advice to
    // enable SNMP or use CUPS.
    return [];
  }
  return [{ query: ESCPOS_REALTIME_STATUS_QUERY, parse: parseEscposRealtimeStatus }];
}

// ── ZPL ~HS ───────────────────────────────────────────────────────────

/**
 * Parse the three ~HS status strings.
 *
 * String 1: `aaa,b,c,dddd,eee,f,g,h,iii,j,k,l` — communication settings,
 * paper-out, pause, label length, formats in the receive buffer, buffer-full,
 * diagnostic mode, partial format, unused, corrupt RAM, under-/over-temperature.
 * String 2: `mmm,n,o,p,q,r,s,t,uuuuuuuu,v,www` — function settings, head-up,
 * ribbon-out, transfer mode, print mode, print width, label waiting, labels
 * remaining, always-1, and the stored graphics count.
 */
export function parseZplHostStatus(reply: Buffer): RawPrinterStatusResult | undefined {
  const strings = zplStatusStrings(reply);
  const line1 = (strings[0] ?? '').split(',');
  if (line1.length < 6 || line1.some((field) => !/^\d+$/.test(field.trim()))) return undefined;

  const line2 = (strings[1] ?? '').split(',');
  const flag = (index: number): boolean => (line1[index] ?? '').trim() === '1';
  const flag2 = (index: number): boolean => (line2[index] ?? '').trim() === '1';

  const paperOut = flag(1);
  const paused = flag(2);
  const bufferFull = flag(5);
  // String 2 is optional on the wire, but when present it carries head/ribbon.
  const headOpen = line2.length > 2 && flag2(1);
  const ribbonOut = line2.length > 2 && flag2(2);
  const underTemperature = flag(10);
  const overTemperature = flag(11);
  const corruptRam = flag(9);
  const labelLength = (line1[3] ?? '').trim();

  const faults: string[] = [];
  if (paperOut) faults.push('paper out');
  if (headOpen) faults.push('head open');
  if (ribbonOut) faults.push('ribbon out');
  if (overTemperature) faults.push('over temperature');
  if (underTemperature) faults.push('under temperature');
  if (corruptRam) faults.push('corrupt RAM');

  const code: PrinterStatus['code'] = faults.length > 0
    ? 'error'
    : paused || bufferFull ? 'busy' : 'online';
  const state = faults.length > 0
    ? faults.join(', ')
    : paused ? 'paused' : bufferFull ? 'buffer full' : 'ready';

  const details: Record<string, string> = {
    paperOut: String(paperOut),
    paused: String(paused),
    headOpen: String(headOpen),
    bufferFull: String(bufferFull),
  };
  if (labelLength) details['labelLength'] = labelLength;

  return {
    channel: 'zpl-host-status',
    code,
    message: `ZPL ~HS: ${state}`,
    details,
    ...(paperOut ? { supplies: { paper: 'out' } } : {}),
  };
}

/** Extract the STX…ETX status strings, tolerating printers that omit line breaks. */
function zplStatusStrings(reply: Buffer): string[] {
  const text = reply.toString('latin1');
  const framed: string[] = [];
  const pattern = /\x02([\s\S]*?)\x03/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) framed.push(match[1] ?? '');
  if (framed.length > 0) {
    return framed.map((body) => body.replace(/[\r\n]/g, '').trim());
  }
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => line.replace(/[\x02\x03]/g, '').trim())
    .filter((line) => line.length > 0);
}

// ── ESC/POS DLE EOT ───────────────────────────────────────────────────

/** Every DLE EOT reply has bits 1 and 4 set and bits 0 and 7 clear (0x12). */
function isEscposStatusByte(byte: number): boolean {
  return (byte & 0x12) === 0x12 && (byte & 0x81) === 0x00;
}

/**
 * Parse the up to four DLE EOT status bytes, in query order:
 * 1 printer status, 2 offline cause, 3 error cause, 4 paper sensor.
 */
export function parseEscposRealtimeStatus(reply: Buffer): RawPrinterStatusResult | undefined {
  const bytes: number[] = [];
  for (const byte of reply) {
    if (isEscposStatusByte(byte)) bytes.push(byte);
  }
  if (bytes.length === 0) return undefined;

  const printerStatus = bytes[0] as number;
  const offlineCause = bytes[1];
  const errorCause = bytes[2];
  const paperSensor = bytes[3];

  const offline = (printerStatus & 0x08) !== 0;
  const coverOpen = offlineCause !== undefined && (offlineCause & 0x04) !== 0;
  const offlineError = offlineCause !== undefined && (offlineCause & 0x40) !== 0;
  const offlinePaperEnd = offlineCause !== undefined && (offlineCause & 0x20) !== 0;
  const paperEnd = paperSensor !== undefined
    ? (paperSensor & 0x60) !== 0
    : offlinePaperEnd;
  const paperNearEnd = paperSensor !== undefined && !paperEnd && (paperSensor & 0x0c) !== 0;
  const cutterError = errorCause !== undefined && (errorCause & 0x08) !== 0;
  const unrecoverable = errorCause !== undefined && (errorCause & 0x20) !== 0;
  const autoRecoverable = errorCause !== undefined && (errorCause & 0x40) !== 0;

  const faults: string[] = [];
  if (paperEnd) faults.push('paper out');
  if (coverOpen) faults.push('cover open');
  if (cutterError) faults.push('cutter error');
  if (unrecoverable) faults.push('unrecoverable error');
  if (autoRecoverable) faults.push('recoverable error');

  // An aggregate error bit with no decoded cause is still an error state; the
  // detail list stays honest about not knowing which one.
  const code: PrinterStatus['code'] = faults.length > 0 || offlineError
    ? 'error'
    : offline ? 'offline' : 'online';
  const state = faults.length > 0
    ? faults.join(', ')
    : offlineError ? 'error reported' : offline ? 'offline'
      : paperNearEnd ? 'paper near end' : 'ready';

  const details: Record<string, string> = {
    printerStatus: hexByte(printerStatus),
    paperOut: String(paperEnd),
    paperNearEnd: String(paperNearEnd),
    coverOpen: String(coverOpen),
    offline: String(offline),
  };
  if (offlineCause !== undefined) details['offlineCause'] = hexByte(offlineCause);
  if (errorCause !== undefined) details['errorCause'] = hexByte(errorCause);
  if (paperSensor !== undefined) details['paperSensor'] = hexByte(paperSensor);

  const supplies: RawPrinterSupplies | undefined = paperEnd
    ? { paper: 'out' }
    : paperNearEnd ? { paper: 'low' } : undefined;

  return {
    channel: 'escpos-realtime',
    code,
    message: `ESC/POS DLE EOT: ${state}`,
    details,
    ...(supplies ? { supplies } : {}),
  };
}

function hexByte(byte: number): string {
  return `0x${byte.toString(16).padStart(2, '0')}`;
}

// ── SNMP ──────────────────────────────────────────────────────────────

/** Map Printer MIB / Host Resources readings to a status code and supplies. */
function snmpStatus(state: PrinterDeviceState): RawPrinterStatusResult {
  const errors = state.errors;
  const offline = errors.includes('offline') || state.deviceStatus === 5;
  const code: PrinterStatus['code'] = state.blocked
    ? offline ? 'offline' : 'error'
    : state.printerStatus === 4 || state.printerStatus === 5
      ? 'busy'
      : state.printerStatus === 3
        ? 'idle'
        : state.deviceStatus === 2 ? 'online' : 'unknown';

  const details: Record<string, string> = {
    errors: errors.length > 0 ? errors.join(';') : 'none',
  };
  if (state.printerStatus !== undefined) details['printerStatus'] = String(state.printerStatus);
  if (state.deviceStatus !== undefined) details['deviceStatus'] = String(state.deviceStatus);
  if (state.pageCount !== undefined) details['pageCount'] = String(state.pageCount);
  if (state.supplyLevel !== undefined) details['supplyLevel'] = String(state.supplyLevel);

  const supplies: RawPrinterSupplies = {};
  if (errors.includes('noPaper') || errors.includes('inputTrayEmpty')) supplies.paper = 'out';
  else if (errors.includes('lowPaper')) supplies.paper = 'low';
  // prtMarkerSuppliesLevel index .1.1 is the device's primary marker supply
  // (toner cartridge or ribbon); negative values mean "unknown"/"some left".
  if (state.supplyLevel !== undefined && state.supplyLevel >= 0) {
    supplies.toner = { black: state.supplyLevel };
  }

  return {
    channel: 'snmp',
    code,
    message: errors.length > 0
      ? `SNMP: ${errors.join(', ')} (${describeDeviceState(state)})`
      : `SNMP: no reported errors (${describeDeviceState(state)})`,
    details,
    ...(Object.keys(supplies).length > 0 ? { supplies } : {}),
  };
}

// ── transport helpers ─────────────────────────────────────────────────

/** Write one status query and collect the reply; never throws. */
function requestStatus(
  host: string,
  port: number,
  query: Buffer,
  timeoutMs: number,
): Promise<SocketReply> {
  const replyWindow = Math.max(250, Math.min(REPLY_WINDOW_MS, timeoutMs));
  return new Promise<SocketReply>((resolve) => {
    let socket: Socket;
    try {
      socket = connectTcp({ host: stripBrackets(host), port });
    } catch {
      resolve({ connected: false, reply: Buffer.alloc(0) });
      return;
    }

    const chunks: Buffer[] = [];
    let connected = false;
    let settled = false;
    let deadline: NodeJS.Timeout | undefined;
    let quiet: NodeJS.Timeout | undefined;

    const finish = (): void => {
      if (settled) return;
      settled = true;
      if (deadline) clearTimeout(deadline);
      if (quiet) clearTimeout(quiet);
      socket.removeListener('data', onData);
      socket.removeListener('connect', onConnect);
      socket.removeListener('close', finish);
      socket.removeListener('error', finish);
      socket.destroy();
      resolve({ connected, reply: Buffer.concat(chunks) });
    };
    const onConnect = (): void => {
      connected = true;
    };
    const onData = (chunk: Buffer): void => {
      chunks.push(Buffer.from(chunk));
      if (quiet) clearTimeout(quiet);
      quiet = setTimeout(finish, REPLY_SETTLE_MS);
    };

    // A permanent listener keeps a late ECONNRESET from becoming uncaught; the
    // `once` handler only ends the wait early.
    socket.on('error', () => undefined);
    socket.once('connect', onConnect);
    socket.once('close', finish);
    socket.once('error', finish);
    socket.on('data', onData);
    // Reply window: also bounds a connect attempt that never completes.
    deadline = setTimeout(finish, timeoutMs);
    socket.write(query);
  });
}

/** True when a plain TCP connection succeeds. Never throws. */
async function probePort(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let socket: Socket;
    try {
      socket = connectTcp({ host: stripBrackets(host), port });
    } catch {
      resolve(false);
      return;
    }
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (reachable: boolean): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      socket.removeListener('error', onError);
      socket.destroy();
      resolve(reachable);
    };
    const onError = (): void => finish(false);
    timer = setTimeout(() => finish(false), Math.max(250, timeoutMs));
    socket.on('error', () => undefined);
    socket.once('error', onError);
    socket.once('connect', () => finish(true));
  });
}

function stripBrackets(host: string): string {
  return host.replace(/^\[(.+)\]$/, '$1');
}

function validPort(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 65_535
    ? value
    : undefined;
}

function clampTimeout(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_STATUS_TIMEOUT_MS;
  return Math.min(10_000, Math.max(250, Math.trunc(value)));
}
