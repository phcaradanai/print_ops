import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RawTcp9100Adapter } from './raw-tcp-9100.adapter.js';
import { ESCPOS_REALTIME_STATUS_QUERY, ZPL_HOST_STATUS_QUERY } from './raw-printer-status.js';

const { readDeviceStateMock } = vi.hoisted(() => ({ readDeviceStateMock: vi.fn() }));

vi.mock('../snmp/printer-mib.js', () => ({
  readDeviceState: (...args: unknown[]) => readDeviceStateMock(...args),
  describeDeviceState: () => 'pages=1',
}));

const listeners: Server[] = [];

afterEach(async () => {
  for (const listener of listeners.splice(0)) {
    await new Promise<void>((resolve) => listener.close(() => resolve()));
  }
});

beforeEach(() => {
  readDeviceStateMock.mockReset();
});

interface FakeDevice {
  port: number;
  received: () => Buffer;
}

/** A fake printer: accepts socket writes and answers when `reply` returns bytes. */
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

/** ZPL ~HS reply with the documented three strings. */
function zplStatusReply(options: { paperOut?: boolean; headOpen?: boolean } = {}): Buffer {
  const flag = (value: boolean | undefined): string => (value ? '1' : '0');
  const line1 = `000,${flag(options.paperOut)},0,0800,0,0,0,0,000,0,0,0`;
  const line2 = `000,${flag(options.headOpen)},0,0,0,0,0,0,1,0,0`;
  const line3 = '000,0';
  return Buffer.from(`\x02${line1}\x03\r\n\x02${line2}\x03\r\n\x02${line3}\x03\r\n`, 'latin1');
}

/** A printer that answers the non-printing ~HS query. */
function zplDevice(options: Parameters<typeof zplStatusReply>[0] = {}): Promise<FakeDevice> {
  return startDevice((query) => (query.includes(ZPL_HOST_STATUS_QUERY) ? zplStatusReply(options) : undefined));
}

const PAYLOAD = '^XA^FO10,10^FDPrintOps^FS^XZ';

function command(port: number, overrides: Record<string, unknown> = {}) {
  return {
    jobId: 'job-1',
    printerId: 'printer-1',
    traceId: 'trace-1',
    connectionUri: `tcp://127.0.0.1:${port}`,
    renderedPrintPayload: PAYLOAD,
    mimeType: 'application/zpl',
    copies: 1,
    duplex: false,
    colorMode: 'monochrome' as const,
    metadata: {} as Record<string, unknown>,
    ...overrides,
  };
}

describe('RawTcp9100Adapter: getStatus uses real status channels', () => {
  it('reports the answered channel and parsed state in rawStatus/rawState', async () => {
    const device = await zplDevice();
    const adapter = new RawTcp9100Adapter({ statusTimeoutMs: 600 });

    const status = await adapter.getStatus(`tcp://127.0.0.1:${device.port}`, { language: 'zpl' });

    expect(status).toMatchObject({ code: 'online', detected: true });
    expect(status.rawStatus).toContain('zpl-host-status,online');
    expect(status.rawStatus).toContain('paperOut=false');
    expect(status.rawState).toContain('paperOut=false');
    expect(status.message).toContain('ZPL ~HS');
    // The query is the non-printing ~HS, never a label.
    expect(device.received().equals(ZPL_HOST_STATUS_QUERY)).toBe(true);
  });

  it('reports paper out as an error instead of a bare "TCP reachable"', async () => {
    const device = await zplDevice({ paperOut: true });
    const adapter = new RawTcp9100Adapter({ statusTimeoutMs: 600 });

    const status = await adapter.getStatus(`tcp://127.0.0.1:${device.port}`, { language: 'zpl' });

    expect(status.code).toBe('error');
    expect(status.rawStatus).toContain('zpl-host-status,error');
    expect(status.message).toContain('paper out');
  });

  it('uses the printer metadata SNMP hint when it opts in', async () => {
    readDeviceStateMock.mockResolvedValue({
      host: '192.168.10.50',
      printerStatus: 3,
      deviceStatus: 2,
      errors: [],
      blocked: false,
      supplyLevel: 55,
    });
    const adapter = new RawTcp9100Adapter({ statusTimeoutMs: 400 });

    const status = await adapter.getStatus('tcp://192.168.10.50:9100', {
      snmpHost: '192.168.10.50',
      snmpCommunity: 'ward',
    });

    expect(status.rawStatus).toContain('snmp,idle');
    expect(status.tonerLevels).toEqual({ black: 55 });
    expect(readDeviceStateMock).toHaveBeenCalledWith(
      '192.168.10.50',
      expect.objectContaining({ community: 'ward' }),
    );
  });
});

describe('RawTcp9100Adapter: executeCommand verification evidence', () => {
  it('marks a flushed write device-confirmed when the device answers healthy ~HS', async () => {
    const device = await zplDevice();
    const adapter = new RawTcp9100Adapter({ statusTimeoutMs: 600 });

    const result = await adapter.executeCommand(command(device.port));

    expect(result.success).toBe(true);
    expect(result.raw).toMatchObject({
      verification: 'device-confirmed',
      statusChannel: 'zpl-host-status',
      statusCode: 'online',
    });
    expect(result.message).toContain('ZPL ~HS');
    // Payload first, then only the non-printing status query.
    expect(device.received().subarray(0, PAYLOAD.length).toString('utf8')).toBe(PAYLOAD);
    expect(device.received().subarray(PAYLOAD.length).equals(ZPL_HOST_STATUS_QUERY)).toBe(true);
  });

  it('returns PRINT_NOT_VERIFIABLE with device-fault when paper is out right after the write', async () => {
    const device = await zplDevice({ paperOut: true });
    const adapter = new RawTcp9100Adapter({ statusTimeoutMs: 600 });

    const result = await adapter.executeCommand(command(device.port));

    // The job is not a failure (it may have printed) and not a success: the
    // adapter hands back PRINT_NOT_VERIFIABLE so the job lands in UNVERIFIED.
    expect(result.success).toBe(false);
    expect(result.errorCode).toBe('PRINT_NOT_VERIFIABLE');
    expect(result.raw).toMatchObject({
      verification: 'device-fault',
      statusChannel: 'zpl-host-status',
      statusCode: 'error',
    });
    expect(result.message).toContain('paper out');
  });

  it('stays socket-only and sends no status query when no channel is known', async () => {
    const device = await startDevice();
    const adapter = new RawTcp9100Adapter({ statusTimeoutMs: 350 });

    // A native command format with no in-band status channel: the payload is
    // written verbatim and the language stays unknown, so nothing is polled.
    const result = await adapter.executeCommand(command(device.port, {
      mimeType: 'application/pcl',
      metadata: {},
    }));

    expect(result.success).toBe(true);
    expect(result.raw).toMatchObject({ verification: 'socket-only' });
    // Only the job payload reached the device: no unanswerable status query.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(device.received().toString('utf8')).toBe(PAYLOAD);
  });

  it('uses an SNMP opt-in from the printer metadata for device confirmation', async () => {
    readDeviceStateMock.mockResolvedValue({
      host: '127.0.0.1',
      printerStatus: 3,
      deviceStatus: 2,
      errors: [],
      blocked: false,
    });
    const device = await startDevice();
    const adapter = new RawTcp9100Adapter({ statusTimeoutMs: 350 });

    const result = await adapter.executeCommand(command(device.port, {
      mimeType: 'application/pcl',
      metadata: { snmpHost: '127.0.0.1', snmpCommunity: 'public' },
    }));

    expect(result.success).toBe(true);
    expect(result.raw).toMatchObject({
      verification: 'device-confirmed',
      statusChannel: 'snmp',
      statusCode: 'idle',
    });
  });

  it('keeps the ESC/POS delivery unverified (socket-only) when DLE EOT gets no reply', async () => {
    // A receipt printer that accepts text but never answers the real-time query.
    const device = await startDevice();
    const adapter = new RawTcp9100Adapter({ statusTimeoutMs: 350 });

    const result = await adapter.executeCommand(command(device.port, {
      mimeType: 'application/escpos',
      renderedPrintPayload: 'PrintOps Test Receipt\n',
    }));

    expect(result.success).toBe(true);
    expect(result.raw).toMatchObject({ verification: 'socket-only', statusChannel: 'none' });
    expect(result.message).toContain('no status channel');
    // The only extra bytes after the payload are the non-printing DLE EOT queries.
    const sent = device.received();
    expect(sent.subarray(0, 'PrintOps Test Receipt\n'.length).toString('utf8')).toBe('PrintOps Test Receipt\n');
    expect(sent.subarray('PrintOps Test Receipt\n'.length).equals(ESCPOS_REALTIME_STATUS_QUERY)).toBe(true);
  });
});
