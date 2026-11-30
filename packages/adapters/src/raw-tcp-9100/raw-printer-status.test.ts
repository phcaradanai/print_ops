import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ESCPOS_REALTIME_STATUS_QUERIES,
  ESCPOS_REALTIME_STATUS_QUERY,
  ZPL_HOST_STATUS_QUERY,
  queryRawPrinterStatus,
} from './raw-printer-status.js';

const { readDeviceStateMock } = vi.hoisted(() => ({ readDeviceStateMock: vi.fn() }));

vi.mock('../snmp/printer-mib.js', () => ({
  readDeviceState: (...args: unknown[]) => readDeviceStateMock(...args),
  describeDeviceState: (state: { pageCount?: number; printerStatus?: number; errors: string[] }) => {
    const parts: string[] = [];
    if (state.pageCount !== undefined) parts.push(`pages=${state.pageCount}`);
    if (state.printerStatus !== undefined) parts.push(`printerStatus=${state.printerStatus}`);
    if (state.errors.length > 0) parts.push(`errors=${state.errors.join(',')}`);
    return parts.join(' ');
  },
}));

const listeners: Server[] = [];

afterEach(async () => {
  for (const listener of listeners.splice(0)) {
    await new Promise<void>((resolve) => listener.close(() => resolve()));
  }
});

interface FakeDevice {
  port: number;
  /** Every byte the status query ever sent to this device. */
  received: () => Buffer;
}

/**
 * A local listener standing in for a printer's raw TCP port. The reply factory
 * runs on every received chunk and may answer with status bytes.
 */
async function startDevice(
  reply?: (query: Buffer, socket: Socket) => Buffer | undefined,
): Promise<FakeDevice> {
  const sent: Buffer[] = [];
  const server = createServer((socket) => {
    const connection: Buffer[] = [];
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      const received = Buffer.from(chunk);
      sent.push(received);
      connection.push(received);
      const answer = reply?.(Buffer.concat(connection), socket);
      if (answer) socket.write(answer);
    });
  });
  listeners.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the fake device has no port');
  return { port: address.port, received: () => Buffer.concat(sent) };
}

/** A port nothing listens on: bind it, read the number, then release it. */
async function closedPort(): Promise<number> {
  const listener = createServer();
  listeners.push(listener);
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const address = listener.address();
  if (address === null || typeof address === 'string') throw new Error('the released listener has no port');
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return address.port;
}

/** ~HS reply: three STX…ETX strings, exactly as a ZPL printer sends them. */
function zplStatusReply(options: {
  paperOut?: boolean;
  paused?: boolean;
  bufferFull?: boolean;
  headOpen?: boolean;
  ribbonOut?: boolean;
} = {}): Buffer {
  const flag = (value: boolean | undefined): string => (value ? '1' : '0');
  const line1 = `000,${flag(options.paperOut)},${flag(options.paused)},0800,0,${flag(options.bufferFull)},0,0,000,0,0,0`;
  const line2 = `000,${flag(options.headOpen)},${flag(options.ribbonOut)},0,0,0,0,0,1,0,0`;
  const line3 = '000,0';
  return Buffer.from(
    `\x02${line1}\x03\r\n\x02${line2}\x03\r\n\x02${line3}\x03\r\n`,
    'latin1',
  );
}

/** A ZPL printer that answers the non-printing ~HS status query. */
function zplDevice(options: Parameters<typeof zplStatusReply>[0] = {}): Promise<FakeDevice> {
  return startDevice((query) => (query.includes(ZPL_HOST_STATUS_QUERY) ? zplStatusReply(options) : undefined));
}

/** ESC/POS DLE EOT replies, in query order: printer, offline, error, paper. */
function escposReply(printer: number, offline: number, error: number, paper: number): Buffer {
  return Buffer.from([printer, offline, error, paper]);
}

/** A receipt printer that answers the DLE EOT status queries. */
function escposDevice(
  printer = 0x12,
  offline = 0x12,
  error = 0x12,
  paper = 0x12,
): Promise<FakeDevice> {
  return startDevice((query) =>
    query.includes(ESCPOS_REALTIME_STATUS_QUERY) ? escposReply(printer, offline, error, paper) : undefined,
  );
}

beforeEach(() => {
  readDeviceStateMock.mockReset();
});

describe('queryRawPrinterStatus: ZPL ~HS', () => {
  it('parses a healthy ~HS reply and sends only the non-printing query', async () => {
    const device = await zplDevice();

    const result = await queryRawPrinterStatus({
      host: '127.0.0.1',
      port: device.port,
      language: 'zpl',
      timeoutMs: 600,
    });

    expect(result.channel).toBe('zpl-host-status');
    expect(result.code).toBe('online');
    expect(result.message).toContain('ZPL ~HS');
    expect(result.details).toMatchObject({
      paperOut: 'false',
      paused: 'false',
      headOpen: 'false',
      bufferFull: 'false',
    });
    // Byte-for-byte: the query is exactly ~HS (0x7E 0x48 0x53).
    expect([...device.received()]).toEqual([0x7e, 0x48, 0x53]);
    expect(device.received().toString('ascii')).toBe('~HS');
  });

  it('maps paper out and head open to an error status', async () => {
    const paper = await zplDevice({ paperOut: true });
    const paperResult = await queryRawPrinterStatus({
      host: '127.0.0.1',
      port: paper.port,
      language: 'zpl',
      timeoutMs: 600,
    });
    expect(paperResult.code).toBe('error');
    expect(paperResult.details).toMatchObject({ paperOut: 'true' });
    expect(paperResult.message).toContain('paper out');
    expect(paperResult.supplies).toEqual({ paper: 'out' });

    const head = await zplDevice({ headOpen: true });
    const headResult = await queryRawPrinterStatus({
      host: '127.0.0.1',
      port: head.port,
      language: 'zpl',
      timeoutMs: 600,
    });
    expect(headResult.code).toBe('error');
    expect(headResult.details).toMatchObject({ headOpen: 'true' });
    expect(headResult.message).toContain('head open');
  });

  it('maps a full receive buffer (or pause) to busy, not to an error', async () => {
    const full = await zplDevice({ bufferFull: true });
    const fullResult = await queryRawPrinterStatus({
      host: '127.0.0.1',
      port: full.port,
      language: 'zpl',
      timeoutMs: 600,
    });
    expect(fullResult.code).toBe('busy');
    expect(fullResult.details).toMatchObject({ bufferFull: 'true' });

    const paused = await zplDevice({ paused: true });
    const pausedResult = await queryRawPrinterStatus({
      host: '127.0.0.1',
      port: paused.port,
      language: 'zpl',
      timeoutMs: 600,
    });
    expect(pausedResult.code).toBe('busy');
    expect(pausedResult.details).toMatchObject({ paused: 'true' });
  });
});

describe('queryRawPrinterStatus: ESC/POS DLE EOT', () => {
  it('sends the four DLE EOT queries byte-for-byte and parses a clear status', async () => {
    const device = await escposDevice();

    const result = await queryRawPrinterStatus({
      host: '127.0.0.1',
      port: device.port,
      language: 'escpos',
      timeoutMs: 600,
    });

    expect(result.channel).toBe('escpos-realtime');
    expect(result.code).toBe('online');
    expect(result.message).toContain('DLE EOT');
    expect(result.details).toMatchObject({
      printerStatus: '0x12',
      paperOut: 'false',
      coverOpen: 'false',
      offline: 'false',
    });
    // Byte-for-byte: DLE EOT 1/2/3/4 (0x10 0x04 0x01 … 0x04) and nothing else.
    expect([...device.received()]).toEqual([
      0x10, 0x04, 0x01,
      0x10, 0x04, 0x02,
      0x10, 0x04, 0x03,
      0x10, 0x04, 0x04,
    ]);
    expect([...ESCPOS_REALTIME_STATUS_QUERIES[0]!]).toEqual([0x10, 0x04, 0x01]);
    expect([...ESCPOS_REALTIME_STATUS_QUERIES[3]!]).toEqual([0x10, 0x04, 0x04]);
  });

  it('maps paper end from the paper sensor to an error status', async () => {
    const device = await escposDevice(0x12, 0x72, 0x12, 0x7e);

    const result = await queryRawPrinterStatus({
      host: '127.0.0.1',
      port: device.port,
      language: 'escpos',
      timeoutMs: 600,
    });

    expect(result.code).toBe('error');
    expect(result.details).toMatchObject({ paperOut: 'true' });
    expect(result.message).toContain('paper out');
    expect(result.supplies).toEqual({ paper: 'out' });
  });

  it('maps cover open and a near-end sensor to their own states', async () => {
    const cover = await escposDevice(0x12, 0x56, 0x12, 0x12);
    const coverResult = await queryRawPrinterStatus({
      host: '127.0.0.1',
      port: cover.port,
      language: 'escpos',
      timeoutMs: 600,
    });
    expect(coverResult.code).toBe('error');
    expect(coverResult.details).toMatchObject({ coverOpen: 'true' });

    const nearEnd = await escposDevice(0x12, 0x12, 0x12, 0x1e);
    const nearEndResult = await queryRawPrinterStatus({
      host: '127.0.0.1',
      port: nearEnd.port,
      language: 'escpos',
      timeoutMs: 600,
    });
    expect(nearEndResult.code).toBe('online');
    expect(nearEndResult.details).toMatchObject({ paperNearEnd: 'true', paperOut: 'false' });
    expect(nearEndResult.supplies).toEqual({ paper: 'low' });
  });
});

describe('queryRawPrinterStatus: no status channel', () => {
  it('reports channel none for a reachable but silent device, and says so', async () => {
    const device = await startDevice();

    const result = await queryRawPrinterStatus({
      host: '127.0.0.1',
      port: device.port,
      timeoutMs: 350,
    });

    expect(result.channel).toBe('none');
    expect(result.code).toBe('online');
    expect(result.message).toContain('accepted a TCP connection but answered no status query');
    expect(result.message).toContain('no status channel');
    // An unknown language is only asked in ESC/POS: ~HS is printable ASCII and
    // must not be pushed into an unidentified receipt printer's text buffer.
    expect([...device.received()]).toEqual([...ESCPOS_REALTIME_STATUS_QUERY]);
  });

  it('reports channel none and offline for an unreachable device instead of throwing', async () => {
    const port = await closedPort();

    const result = await queryRawPrinterStatus({ host: '127.0.0.1', port, timeoutMs: 350 });

    expect(result.channel).toBe('none');
    expect(result.code).toBe('offline');
    expect(result.message).toContain('unreachable');
  });

  it('does not ask a TSPL printer at all: TSPL has no non-printing status query', async () => {
    const device = await startDevice();

    const result = await queryRawPrinterStatus({
      host: '127.0.0.1',
      port: device.port,
      language: 'tspl',
      timeoutMs: 350,
    });

    expect(result.channel).toBe('none');
    expect(result.code).toBe('online');
    expect(device.received().byteLength).toBe(0);
  });

  it('never sends a command that prints, in any path', async () => {
    const zpl = await zplDevice();
    const escpos = await escposDevice();
    const silent = await startDevice();

    await queryRawPrinterStatus({ host: '127.0.0.1', port: zpl.port, language: 'zpl', timeoutMs: 500 });
    await queryRawPrinterStatus({ host: '127.0.0.1', port: escpos.port, language: 'escpos', timeoutMs: 500 });
    await queryRawPrinterStatus({ host: '127.0.0.1', port: silent.port, timeoutMs: 350 });

    const sent = Buffer.concat([zpl.received(), escpos.received(), silent.received()]).toString('latin1');
    for (const printingCommand of ['^XA', '^XZ', '~!T', '^FO', '^FD', '~JA']) {
      expect(sent).not.toContain(printingCommand);
    }
    // The only bytes ever written are the documented status queries.
    const remainder = sent
      .replaceAll(ZPL_HOST_STATUS_QUERY.toString('latin1'), '')
      .replaceAll(ESCPOS_REALTIME_STATUS_QUERY.toString('latin1'), '');
    expect(remainder).toBe('');
  });
});

describe('queryRawPrinterStatus: SNMP', () => {
  it('uses SNMP when it is provided and maps the device reading', async () => {
    readDeviceStateMock.mockResolvedValue({
      host: '192.168.10.50',
      printerStatus: 3,
      deviceStatus: 2,
      errors: [],
      blocked: false,
      supplyLevel: 40,
      pageCount: 1234,
    });

    const result = await queryRawPrinterStatus({
      host: '192.168.10.50',
      language: 'zpl',
      timeoutMs: 500,
      snmp: { host: '192.168.10.50', community: 'public' },
    });

    expect(result.channel).toBe('snmp');
    expect(result.code).toBe('idle');
    expect(result.supplies).toEqual({ toner: { black: 40 } });
    expect(result.details).toMatchObject({ errors: 'none', pageCount: '1234' });
    expect(readDeviceStateMock).toHaveBeenCalledWith('192.168.10.50', expect.objectContaining({ community: 'public' }));
  });

  it('degrades to the protocol channel when SNMP does not answer', async () => {
    readDeviceStateMock.mockResolvedValue(undefined);
    const device = await zplDevice();

    const result = await queryRawPrinterStatus({
      host: '127.0.0.1',
      port: device.port,
      language: 'zpl',
      timeoutMs: 500,
      snmp: { community: 'public' },
    });

    expect(result.channel).toBe('zpl-host-status');
    expect(result.code).toBe('online');
  });

  it('maps an SNMP blocking error to an error status', async () => {
    readDeviceStateMock.mockResolvedValue({
      host: '192.168.10.50',
      deviceStatus: 4,
      errors: ['noPaper'],
      blocked: true,
    });

    const result = await queryRawPrinterStatus({
      host: '192.168.10.50',
      timeoutMs: 500,
      snmp: { host: '192.168.10.50', community: 'public' },
    });

    expect(result.channel).toBe('snmp');
    expect(result.code).toBe('error');
    expect(result.supplies).toEqual({ paper: 'out' });
    expect(result.message).toContain('noPaper');
  });
});
