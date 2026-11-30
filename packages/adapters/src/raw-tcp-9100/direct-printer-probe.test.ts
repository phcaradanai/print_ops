import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ESCPOS_IDENTIFY_QUERY,
  ZPL_IDENTIFY_QUERY,
  probeDirectPrinter,
} from './direct-printer-probe.js';
import {
  ESCPOS_REALTIME_STATUS_QUERY,
  ZPL_HOST_STATUS_QUERY,
} from './raw-printer-status.js';

const { readDeviceStateMock } = vi.hoisted(() => ({ readDeviceStateMock: vi.fn() }));

vi.mock('../snmp/printer-mib.js', () => ({
  readDeviceState: (...args: unknown[]) => readDeviceStateMock(...args),
  describeDeviceState: () => 'pages=1',
}));

const listeners: Server[] = [];

afterEach(async () => {
  readDeviceStateMock.mockReset();
  for (const listener of listeners.splice(0)) {
    await new Promise<void>((resolve) => listener.close(() => resolve()));
  }
});

type FakeDevice = {
  port: number;
  /** Every byte the probe ever sent, across all connections. */
  received: () => Buffer;
};

/** A local listener standing in for a printer's raw TCP port. */
async function startDevice(onData?: (query: Buffer, socket: Socket) => void): Promise<FakeDevice> {
  const chunks: Buffer[] = [];
  const server = createServer((socket) => {
    const connection: Buffer[] = [];
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      const received = Buffer.from(chunk);
      chunks.push(received);
      connection.push(received);
      onData?.(Buffer.concat(connection), socket);
    });
  });
  listeners.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the fake device has no port');
  return { port: address.port, received: () => Buffer.concat(chunks) };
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

/** Commands that would put paper on the floor; the probe must never send one. */
const PRINTING_COMMANDS = ['^XA', '^XZ', '~!T', '^FO', '^FD'];

/** ZPL ~HS reply with the documented three status strings. */
function zplStatusReply(options: { paperOut?: boolean } = {}): Buffer {
  const paperOut = options.paperOut ? '1' : '0';
  return Buffer.from(
    `\x02000,${paperOut},0,0800,0,0,0,0,000,0,0,0\x03\r\n` +
      '\x02000,0,0,0,0,0,0,0,1,0,0\x03\r\n' +
      '\x02000,0\x03\r\n',
    'latin1',
  );
}

/** The four DLE EOT status bytes of a healthy ESC/POS printer. */
const ESCPOS_STATUS_REPLY = Buffer.from([0x12, 0x12, 0x12, 0x12]);

describe('probeDirectPrinter', () => {
  it('identifies a ZPL printer from the ~HI reply and recommends the direct path', async () => {
    const device = await startDevice((query, socket) => {
      if (query.includes(ZPL_IDENTIFY_QUERY)) socket.write('ZTC ZD230-203dpi ZPL\r\n');
      else if (query.includes(ZPL_HOST_STATUS_QUERY)) socket.write(zplStatusReply());
    });

    const result = await probeDirectPrinter({ host: '127.0.0.1', port: device.port, timeoutMs: 1_000 });

    expect(result).toMatchObject({
      host: '127.0.0.1',
      port: device.port,
      reachable: true,
      language: 'zpl',
      ippReachable: false,
      recommendedPath: 'DIRECT',
      statusChannel: 'zpl-host-status',
    });
    expect(result.model).toContain('ZTC ZD230');
    expect(result.evidence.join('\n')).toContain('ZPL identification reply');
    expect(result.evidence.join('\n')).toContain('Status channel: ZPL ~HS');
    expect(result.statusSample).toMatchObject({ code: 'online' });
    expect(result.verificationAdvice.code).toBe('VERIFIED');

    // Only the non-printing identification and status queries were sent: no
    // test page and no label.
    expect(device.received().equals(Buffer.concat([ZPL_IDENTIFY_QUERY, ZPL_HOST_STATUS_QUERY]))).toBe(true);
  });

  it('falls back to the ESC/POS identification and reports the receipt printer', async () => {
    const device = await startDevice((query, socket) => {
      if (query.includes(ESCPOS_IDENTIFY_QUERY)) {
        socket.write(Buffer.concat([
          Buffer.from([0x1f, 0x00]),
          Buffer.from('EPSON TM-T88V'),
          Buffer.from([0x00]),
        ]));
      } else if (query.includes(ESCPOS_REALTIME_STATUS_QUERY)) {
        socket.write(ESCPOS_STATUS_REPLY);
      }
    });

    const result = await probeDirectPrinter({ host: '127.0.0.1', port: device.port, timeoutMs: 1_000 });

    expect(result).toMatchObject({
      reachable: true,
      language: 'escpos',
      recommendedPath: 'DIRECT',
      statusChannel: 'escpos-realtime',
    });
    expect(result.model).toContain('EPSON TM-T88V');
    expect(result.verificationAdvice.code).toBe('VERIFIED');
    // The ZPL query went unanswered, so the ESC/POS identification was sent
    // second and the DLE EOT status query last.
    expect(device.received().equals(Buffer.concat([
      ZPL_IDENTIFY_QUERY,
      ESCPOS_IDENTIFY_QUERY,
      ESCPOS_REALTIME_STATUS_QUERY,
    ]))).toBe(true);
  });

  it('reports a silent listener as reachable with an unknown language', async () => {
    const device = await startDevice();

    const result = await probeDirectPrinter({ host: '127.0.0.1', port: device.port, timeoutMs: 500 });

    expect(result).toMatchObject({
      reachable: true,
      language: 'unknown',
      ippReachable: false,
      recommendedPath: 'DIRECT',
      statusChannel: 'none',
      verificationAdvice: { code: 'ENABLE_SNMP' },
    });
    expect(result.model).toBeUndefined();
    expect(result.evidence.join('\n')).toContain('no identification reply');
    expect(result.evidence.join('\n')).toContain('No status channel answered');
    // An unidentified device is only asked in ESC/POS: identification plus the
    // non-printing DLE EOT status query. ~HS is never sent to it.
    expect(device.received().equals(Buffer.concat([
      ZPL_IDENTIFY_QUERY,
      ESCPOS_IDENTIFY_QUERY,
      ESCPOS_REALTIME_STATUS_QUERY,
    ]))).toBe(true);
  });

  it('never sends a command that prints, in any probe path', async () => {
    const zpl = await startDevice((query, socket) => {
      if (query.includes(ZPL_IDENTIFY_QUERY)) socket.write('ZEBRA ZD421 ZPL\n');
    });
    const escpos = await startDevice((query, socket) => {
      if (query.includes(ESCPOS_IDENTIFY_QUERY)) socket.write('STAR TSP143\n');
    });
    const silent = await startDevice();

    await probeDirectPrinter({ host: '127.0.0.1', port: zpl.port, timeoutMs: 800 });
    await probeDirectPrinter({ host: '127.0.0.1', port: escpos.port, timeoutMs: 800 });
    await probeDirectPrinter({ host: '127.0.0.1', port: silent.port, timeoutMs: 400 });

    const sentBytes = Buffer.concat([zpl.received(), escpos.received(), silent.received()]);
    const sent = sentBytes.toString('latin1');
    for (const command of PRINTING_COMMANDS) {
      expect(sent).not.toContain(command);
    }
    // The only bytes ever written are identification and status queries.
    const remainder = sent
      .replaceAll(ZPL_IDENTIFY_QUERY.toString('latin1'), '')
      .replaceAll(ESCPOS_IDENTIFY_QUERY.toString('latin1'), '')
      .replaceAll(ZPL_HOST_STATUS_QUERY.toString('latin1'), '')
      .replaceAll(ESCPOS_REALTIME_STATUS_QUERY.toString('latin1'), '');
    expect(remainder).toBe('');
  });

  it('reports a closed raw TCP port as unreachable when IPP is closed too', async () => {
    const port = await closedPort();
    const ippPort = await closedPort();

    const result = await probeDirectPrinter({ host: '127.0.0.1', port, ippPort, timeoutMs: 400 });

    expect(result).toMatchObject({
      reachable: false,
      language: 'unknown',
      ippReachable: false,
      recommendedPath: 'UNREACHABLE',
      statusChannel: 'none',
      verificationAdvice: { code: 'NOT_APPLICABLE' },
    });
    expect(result.evidence.join('\n')).toContain(`TCP ${port} did not accept a connection`);
    expect(result.evidence.join('\n')).toContain(`TCP ${ippPort} did not answer`);
  });

  it('recommends CUPS when only an IPP service answers', async () => {
    const port = await closedPort();
    const ipp = await startDevice();

    const result = await probeDirectPrinter({ host: '127.0.0.1', port, ippPort: ipp.port, timeoutMs: 400 });

    expect(result).toMatchObject({
      reachable: false,
      ippReachable: true,
      recommendedPath: 'CUPS_OR_IPP',
      statusChannel: 'none',
      verificationAdvice: { code: 'USE_CUPS' },
    });
    expect(result.language).toBe('unknown');
    expect(result.evidence.join('\n')).toContain(`TCP ${ipp.port} answered`);
  });

  it('returns an unreachable result instead of throwing for an empty or unresolvable host', async () => {
    const empty = await probeDirectPrinter({ host: '   ', timeoutMs: 400 });
    expect(empty).toMatchObject({
      reachable: false,
      recommendedPath: 'UNREACHABLE',
      verificationAdvice: { code: 'NOT_APPLICABLE' },
    });
    expect(empty.evidence.join(' ')).toContain('No printer address');

    // TEST-NET-1 never answers, without depending on DNS behaviour.
    const unresolvable = await probeDirectPrinter({
      host: '192.0.2.1',
      ippPort: await closedPort(),
      timeoutMs: 300,
    });
    expect(unresolvable.reachable).toBe(false);
    expect(unresolvable.recommendedPath).toBe('UNREACHABLE');
  });

  it('reports VERIFIED over SNMP when an SNMP target is supplied and answers', async () => {
    readDeviceStateMock.mockResolvedValue({
      host: '192.168.10.50',
      printerStatus: 3,
      deviceStatus: 2,
      errors: [],
      blocked: false,
    });
    const device = await startDevice((query, socket) => {
      if (query.includes(ZPL_IDENTIFY_QUERY)) socket.write('Zebra ZD421 ZPL\n');
    });

    const result = await probeDirectPrinter({
      host: '127.0.0.1',
      port: device.port,
      timeoutMs: 800,
      snmp: { host: '192.168.10.50', community: 'public' },
    });

    expect(result.statusChannel).toBe('snmp');
    expect(result.verificationAdvice.code).toBe('VERIFIED');
    expect(result.verificationAdvice.message).toContain('SNMP');
    expect(readDeviceStateMock).toHaveBeenCalledWith(
      '192.168.10.50',
      expect.objectContaining({ community: 'public' }),
    );
  });

  it('only ever sends the documented identification and status bytes', () => {
    expect([...ZPL_IDENTIFY_QUERY]).toEqual([0x7e, 0x48, 0x49]);
    expect([...ESCPOS_IDENTIFY_QUERY]).toEqual([0x1b, 0x40, 0x1d, 0x49]);
    expect([...ZPL_HOST_STATUS_QUERY]).toEqual([0x7e, 0x48, 0x53]);
    expect([...ESCPOS_REALTIME_STATUS_QUERY]).toEqual([
      0x10, 0x04, 0x01,
      0x10, 0x04, 0x02,
      0x10, 0x04, 0x03,
      0x10, 0x04, 0x04,
    ]);
  });
});
