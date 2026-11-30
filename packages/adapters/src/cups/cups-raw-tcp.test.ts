import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { CupsPrinterAdapter } from './cups-printer.adapter.js';

const listeners: Server[] = [];

afterEach(async () => {
  for (const listener of listeners.splice(0)) {
    await new Promise<void>((resolve) => listener.close(() => resolve()));
  }
});

/** A local listener standing in for the raw TCP port of a label printer. */
async function rawTcpDevice(): Promise<number> {
  const listener = createServer((socket) => {
    socket.on('error', () => undefined);
    socket.end();
  });
  listeners.push(listener);
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const address = listener.address();
  if (address === null || typeof address === 'string') throw new Error('the raw TCP listener has no port');
  return address.port;
}

/** A port nothing listens on: bind it, read the number, then release it. */
async function closedPort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const address = listener.address();
  if (address === null || typeof address === 'string') throw new Error('the released listener has no port');
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return address.port;
}

/** Adapter whose IPP probe always refuses, so only the raw TCP port can answer. */
function adapter(rawTcpPort: number): CupsPrinterAdapter {
  return new CupsPrinterAdapter({
    probePrinter: async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:631');
    },
    rawTcpPort,
  });
}

describe('CUPS probe: raw TCP fallback', () => {
  it('reports the socket URI when only the raw TCP port answers', async () => {
    const port = await rawTcpDevice();

    const result = await adapter(port).probeHost('127.0.0.1');

    // No IPP device, but the host is usable through a socket:// queue.
    expect(result.device).toBeUndefined();
    expect(result.rawTcp).toEqual({
      reachable: true,
      port,
      deviceUri: `socket://127.0.0.1:${port}`,
    });
    // The IPP error stays available for the caller that only reads `error`.
    expect(result.error).toBeDefined();
  });

  it('omits rawTcp and keeps the IPP error when the port accepts nothing', async () => {
    const port = await closedPort();

    const result = await adapter(port).probeHost('127.0.0.1');

    expect(result.device).toBeUndefined();
    expect(result.rawTcp).toBeUndefined();
    expect(result.error).toContain('ECONNREFUSED');
  });
});
