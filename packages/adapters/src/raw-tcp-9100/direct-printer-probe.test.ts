import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ESCPOS_IDENTIFY_QUERY,
  ZPL_IDENTIFY_QUERY,
  probeDirectPrinter,
} from './direct-printer-probe.js';

const listeners: Server[] = [];

afterEach(async () => {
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
const PRINTING_COMMANDS = ['^XA', '^XZ', '~HS', '~!T'];

describe('probeDirectPrinter', () => {
  it('identifies a ZPL printer from the ~HI reply and recommends the direct path', async () => {
    const device = await startDevice((query, socket) => {
      if (query.includes(ZPL_IDENTIFY_QUERY)) socket.write('ZTC ZD230-203dpi ZPL\r\n');
    });

    const result = await probeDirectPrinter({ host: '127.0.0.1', port: device.port, timeoutMs: 1_000 });

    expect(result).toMatchObject({
      host: '127.0.0.1',
      port: device.port,
      reachable: true,
      language: 'zpl',
      ippReachable: false,
      recommendedPath: 'DIRECT',
    });
    expect(result.model).toContain('ZTC ZD230');
    expect(result.evidence.join('\n')).toContain('ZPL identification reply');

    // Exactly one query was sent, and it is the non-printing identification
    // query: no test page, no status request, no label.
    expect(device.received().equals(ZPL_IDENTIFY_QUERY)).toBe(true);
    expect(device.received().toString('ascii')).toBe('~HI');
  });

  it('falls back to the ESC/POS identification and reports the receipt printer', async () => {
    const device = await startDevice((query, socket) => {
      if (query.includes(ESCPOS_IDENTIFY_QUERY)) {
        socket.write(Buffer.concat([
          Buffer.from([0x1f, 0x00]),
          Buffer.from('EPSON TM-T88V'),
          Buffer.from([0x00]),
        ]));
      }
    });

    const result = await probeDirectPrinter({ host: '127.0.0.1', port: device.port, timeoutMs: 1_000 });

    expect(result).toMatchObject({
      reachable: true,
      language: 'escpos',
      recommendedPath: 'DIRECT',
    });
    expect(result.model).toContain('EPSON TM-T88V');
    // The ZPL query went unanswered, so the ESC/POS query was sent second.
    expect(device.received().equals(Buffer.concat([ZPL_IDENTIFY_QUERY, ESCPOS_IDENTIFY_QUERY]))).toBe(true);
  });

  it('reports a silent listener as reachable with an unknown language', async () => {
    const device = await startDevice();

    const result = await probeDirectPrinter({ host: '127.0.0.1', port: device.port, timeoutMs: 500 });

    expect(result).toMatchObject({
      reachable: true,
      language: 'unknown',
      ippReachable: false,
      recommendedPath: 'DIRECT',
    });
    expect(result.model).toBeUndefined();
    expect(result.evidence.join('\n')).toContain('no identification reply');
    // Both identification queries are non-printing by construction.
    expect(device.received().equals(Buffer.concat([ZPL_IDENTIFY_QUERY, ESCPOS_IDENTIFY_QUERY]))).toBe(true);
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

    const sent = Buffer.concat([zpl.received(), escpos.received(), silent.received()]).toString('latin1');
    for (const command of PRINTING_COMMANDS) {
      expect(sent).not.toContain(command);
    }
    // The only bytes ever written are the two identification queries.
    const sentBytes = Buffer.concat([zpl.received(), escpos.received(), silent.received()]);
    const remainder = sentBytes
      .toString('latin1')
      .replaceAll(ZPL_IDENTIFY_QUERY.toString('latin1'), '')
      .replaceAll(ESCPOS_IDENTIFY_QUERY.toString('latin1'), '');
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
    });
    expect(result.language).toBe('unknown');
    expect(result.evidence.join('\n')).toContain(`TCP ${ipp.port} answered`);
  });

  it('returns an unreachable result instead of throwing for an empty or unresolvable host', async () => {
    const empty = await probeDirectPrinter({ host: '   ', timeoutMs: 400 });
    expect(empty).toMatchObject({ reachable: false, recommendedPath: 'UNREACHABLE' });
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

  it('only ever sends the documented identification bytes', () => {
    expect([...ZPL_IDENTIFY_QUERY]).toEqual([0x7e, 0x48, 0x49]);
    expect([...ESCPOS_IDENTIFY_QUERY]).toEqual([0x1b, 0x40, 0x1d, 0x49]);
  });
});
