import { createServer, type Server } from 'node:net';
import { describe, expect, it } from 'vitest';
import { RawTcp9100Adapter } from './raw-tcp-9100.adapter.js';
import { ZPL_HOST_STATUS_QUERY } from './raw-printer-status.js';

interface Collector {
  port: number;
  received: () => Buffer;
  close: () => Promise<void>;
}

/** A fake printer: accepts the TCP connection and records every byte. */
async function startCollector(): Promise<Collector> {
  const chunks: Buffer[] = [];
  const server: Server = createServer((socket) => {
    socket.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    port,
    received: () => Buffer.concat(chunks),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function waitForBytes(collector: Collector, expected: number, timeoutMs = 2_000): Promise<Buffer> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const buffer = collector.received();
    if (buffer.byteLength >= expected) return buffer;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`collector received ${collector.received().byteLength} of ${expected} expected bytes`);
}

async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

describe('RawTcp9100Adapter', () => {
  it('parses every URI shape an operator or discovery can produce', () => {
    const adapter = new RawTcp9100Adapter();

    expect(adapter.parseUri('tcp://192.168.10.192:9100')).toEqual({ host: '192.168.10.192', port: 9100 });
    expect(adapter.parseUri('socket://10.0.0.7:9101')).toEqual({ host: '10.0.0.7', port: 9101 });
    expect(adapter.parseUri('raw_tcp_9100://10.0.0.7')).toEqual({ host: '10.0.0.7', port: 9100 });
    expect(adapter.parseUri('10.0.0.7:9200')).toEqual({ host: '10.0.0.7', port: 9200 });
    expect(adapter.parseUri('10.0.0.7')).toEqual({ host: '10.0.0.7', port: 9100 });
    expect(() => adapter.parseUri('   ')).toThrowError(/no connection URI/i);
  });

  it('writes the rendered native payload to port 9100 and reports delivery evidence', async () => {
    const collector = await startCollector();
    try {
      const adapter = new RawTcp9100Adapter({
        connectTimeoutMs: 1_000,
        writeTimeoutMs: 2_000,
        statusTimeoutMs: 350,
      });
      const payload = '^XA^FO10,10^FDPrintOps^FS^XZ';
      const result = await adapter.executeCommand({
        jobId: 'job-1',
        printerId: 'printer-1',
        traceId: 'trace-1',
        connectionUri: `tcp://127.0.0.1:${collector.port}`,
        renderedPrintPayload: payload,
        mimeType: 'application/zpl',
        copies: 1,
        duplex: false,
        colorMode: 'monochrome',
        metadata: {},
      });

      expect(result.success).toBe(true);
      expect(result.raw).toMatchObject({
        host: '127.0.0.1',
        port: collector.port,
        deviceConfirmation: 'raw-tcp-socket-delivery',
        // The collector never answers the status query, so delivery is honest
        // "socket only" rather than device-confirmed.
        verification: 'socket-only',
      });
      const received = await waitForBytes(
        collector,
        payload.length + ZPL_HOST_STATUS_QUERY.byteLength,
      );
      // The payload is followed only by the non-printing ZPL ~HS status query.
      expect(received.subarray(0, payload.length).toString('utf8')).toBe(payload);
      expect(received.subarray(payload.length).equals(ZPL_HOST_STATUS_QUERY)).toBe(true);
    } finally {
      await collector.close();
    }
  });

  it('refuses a PDF blob it cannot encode, instead of printing it raw', async () => {
    // No declared language and no probe opt-in: nothing identifies the device,
    // so the job fails before any socket is opened.
    const adapter = new RawTcp9100Adapter();
    const result = await adapter.executeCommand({
      jobId: 'job-2',
      printerId: 'printer-1',
      traceId: 'trace-2',
      connectionUri: 'tcp://127.0.0.1:9100',
      documentBase64: Buffer.from('%PDF-1.7 ...').toString('base64'),
      mimeType: 'application/pdf',
      copies: 1,
      duplex: false,
      colorMode: 'monochrome',
      metadata: { paperProfile: { widthMm: 100, heightMm: 50, dpi: 203 } },
    });

    expect(result.success).toBe(false);
    expect(result.errorCode).toBe('NATIVE_LANGUAGE_UNKNOWN');
    expect(result.message).toMatch(/cannot be encoded|native language/i);
    expect(result.raw).toMatchObject({
      nativeFallback: { sourceMime: 'application/pdf', reason: 'language-unknown', socketWriteAttempted: false },
    });
  });

  it('reports an unreachable printer as a transport failure, not a registry error', async () => {
    const port = await closedPort();
    const adapter = new RawTcp9100Adapter({ connectTimeoutMs: 400, writeTimeoutMs: 400 });
    const result = await adapter.executeCommand({
      jobId: 'job-3',
      printerId: 'printer-1',
      traceId: 'trace-3',
      connectionUri: `tcp://127.0.0.1:${port}`,
      renderedPrintPayload: '^XA^XZ',
      mimeType: 'application/zpl',
      copies: 1,
      duplex: false,
      colorMode: 'monochrome',
      metadata: {},
    });

    expect(result.success).toBe(false);
    expect(result.errorCode).toBe('PRINT_TRANSPORT_FAILED');
    expect(result.message).toContain(`127.0.0.1:${port}`);
  });

  it('detects reachability and maps it to an online/offline status', async () => {
    const collector = await startCollector();
    const port = await closedPort();
    try {
      const adapter = new RawTcp9100Adapter({
        connectTimeoutMs: 400,
        writeTimeoutMs: 400,
        statusTimeoutMs: 350,
      });

      expect(await adapter.detect(`tcp://127.0.0.1:${collector.port}`)).toBe(true);
      expect(await adapter.detect(`tcp://127.0.0.1:${port}`)).toBe(false);

      // A silent device exposes no status channel: the reachability answer is
      // still reported, but labelled `none` so it is never read as device state.
      const online = await adapter.getStatus(`tcp://127.0.0.1:${collector.port}`);
      expect(online).toMatchObject({ code: 'online', detected: true });
      expect(online.rawStatus).toBe('none,online');
      expect(online.message).toContain('no status channel');

      const offline = await adapter.getStatus(`tcp://127.0.0.1:${port}`);
      expect(offline).toMatchObject({ code: 'offline', detected: false });
      expect(offline.rawStatus).toBe('none,offline');
    } finally {
      await collector.close();
    }
  });

  it('sends a test page in the language the printer actually speaks', async () => {
    const collector = await startCollector();
    try {
      const adapter = new RawTcp9100Adapter({ connectTimeoutMs: 1_000, writeTimeoutMs: 2_000 });
      const uri = `tcp://127.0.0.1:${collector.port}`;

      const zpl = await adapter.printTestPage(uri, 'printer-1', { printerName: 'Zebra ZD230' });
      expect(zpl.success).toBe(true);
      const tspl = await adapter.printTestPage(uri, 'printer-1', { printerName: 'TSC TE200' });
      expect(tspl.success).toBe(true);
      const escpos = await adapter.printTestPage(uri, 'printer-1', { metadata: { model: 'Epson TM-L100' } });
      expect(escpos.success).toBe(true);

      // All three pages reach the same collector; each language leaves its own
      // marker (ZPL ^XA, ESC/POS init + cut) so a regression in the guess shows up.
      const escPosInit = Buffer.from([0x1b, 0x40]);
      const deadline = Date.now() + 2_000;
      let bytes = collector.received();
      while (Date.now() < deadline && !bytes.includes(escPosInit)) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        bytes = collector.received();
      }
      expect(bytes.toString('utf8')).toContain('^XA');
      expect(bytes.includes(escPosInit)).toBe(true);
      expect(bytes.includes(Buffer.from([0x1d, 0x56, 0x00]))).toBe(true);
    } finally {
      await collector.close();
    }
  });

  it('declines cancellation: port 9100 has no job channel', async () => {
    const adapter = new RawTcp9100Adapter();
    const result = await adapter.cancelJob('tcp://127.0.0.1:9100', 'job-4');
    expect(result.success).toBe(false);
    expect(result.errorCode).toBe('CANCEL_UNSUPPORTED');
  });

  it('refuses a ZPL document for a printer declared as TSPL instead of writing bytes it ignores', async () => {
    // The ward case: a TSC label printer ignores ZPL, so the socket accepted the
    // bytes and the job said SUCCESS while no label came out. The declared
    // language is the operator's own statement, so the mismatch is decided
    // before anything is sent.
    const collector = await startCollector();
    try {
      const adapter = new RawTcp9100Adapter({
        connectTimeoutMs: 1_000,
        writeTimeoutMs: 2_000,
        statusTimeoutMs: 350,
      });
      const result = await adapter.executeCommand({
        jobId: 'job-lang-mismatch',
        printerId: 'printer-1',
        traceId: 'trace-lang-mismatch',
        connectionUri: `tcp://127.0.0.1:${collector.port}`,
        renderedPrintPayload: '^XA^FO10,10^FDPrintOps^FS^XZ',
        mimeType: 'application/zpl',
        copies: 1,
        duplex: false,
        colorMode: 'monochrome',
        metadata: { language: 'tspl' },
      });

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('NATIVE_LANGUAGE_MISMATCH');
      expect(result.message).toMatch(/declared as TSPL/i);
      expect(result.raw).toMatchObject({ declaredLanguage: 'tspl', payloadLanguage: 'zpl' });
      // Nothing reached the device: this refusal must not feed a label's worth
      // of noise to a printer that is working fine.
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(collector.received().byteLength).toBe(0);
    } finally {
      await collector.close();
    }
  });

  it('delivers a TSPL payload to a printer declared as TSPL', async () => {
    const collector = await startCollector();
    try {
      const adapter = new RawTcp9100Adapter({
        connectTimeoutMs: 1_000,
        writeTimeoutMs: 2_000,
        statusTimeoutMs: 350,
      });
      const payload = 'SIZE 100 mm, 50 mm\r\nCLS\r\nTEXT 10,10,"3",0,1,1,"PrintOps"\r\nPRINT 1,1\r\n';
      const result = await adapter.executeCommand({
        jobId: 'job-tspl',
        printerId: 'printer-1',
        traceId: 'trace-tspl',
        connectionUri: `tcp://127.0.0.1:${collector.port}`,
        renderedPrintPayload: payload,
        mimeType: 'application/tspl',
        copies: 1,
        duplex: false,
        colorMode: 'monochrome',
        metadata: { language: 'tspl' },
      });

      expect(result.success).toBe(true);
      // The job carries what was actually sent, so "prints small / wrong size"
      // can be diagnosed from the job instead of from the printer.
      expect(result.raw).toMatchObject({
        payloadLanguage: 'tspl',
        payloadBytes: Buffer.byteLength(payload, 'utf8'),
      });
      const evidence = result.raw as Record<string, unknown>;
      expect(String(evidence['payloadHead'])).toContain('SIZE 100 mm, 50 mm');
      const received = await waitForBytes(collector, payload.length);
      expect(received.subarray(0, payload.length).toString('utf8')).toBe(payload);
    } finally {
      await collector.close();
    }
  });
});
