import { createServer, type Server } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { RawTcp9100Adapter } from './raw-tcp-9100.adapter.js';
import { ESCPOS_REALTIME_STATUS_QUERY, ZPL_HOST_STATUS_QUERY } from './raw-printer-status.js';
import {
  createNativeFallbackRenderer,
  encodeNativeRaster,
  encodeZplRaster,
  type NativeFallbackRenderer,
  type NativeRasterInput,
  type NativeRasterResult,
  type PbmImage,
} from './native-fallback.js';

interface Collector {
  port: number;
  received: () => Buffer;
  close: () => Promise<void>;
}

/** A fake printer: accepts the TCP connection and records every byte. */
async function startCollector(): Promise<Collector> {
  const chunks: Buffer[] = [];
  const server: Server = createServer((socket) => {
    socket.on('error', () => undefined);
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

/** 8x2 dots: first row 10000000, second row 01000000. */
const IMAGE: PbmImage = {
  widthDots: 8,
  heightDots: 2,
  bytesPerRow: 1,
  data: Buffer.from([0x80, 0x40]),
};

interface FakeRenderer {
  renderer: NativeFallbackRenderer;
  calls: NativeRasterInput[];
}

/** Stands in for Chromium + pdftoppm so the tests never spawn a process. */
function fakeRenderer(result?: NativeRasterResult): FakeRenderer {
  const calls: NativeRasterInput[] = [];
  return {
    calls,
    renderer: {
      async render(input: NativeRasterInput): Promise<NativeRasterResult> {
        calls.push(input);
        return result ?? {
          ok: true,
          image: IMAGE,
          pages: [IMAGE],
          sourceKind: 'html',
          renderer: 'chromium+pdftoppm',
        };
      },
    },
  };
}

const HTML = '<html><body><h1>Ward 7 / bed 12</h1></body></html>';
const PAPER = { widthMm: 50, heightMm: 25, dpi: 203, gapMm: 2, orientation: 'landscape' };

function htmlJob(port: number, overrides: Record<string, unknown> = {}) {
  return {
    jobId: 'job-html-1',
    printerId: 'printer-1',
    traceId: 'trace-html-1',
    connectionUri: `tcp://127.0.0.1:${port}`,
    renderedPrintPayload: HTML,
    mimeType: 'text/html',
    copies: 1,
    duplex: false,
    colorMode: 'monochrome' as const,
    metadata: { language: 'zpl', paperProfile: PAPER } as Record<string, unknown>,
    ...overrides,
  };
}

describe('RawTcp9100Adapter: native raster fallback', () => {
  it('renders an HTML job to a ZPL bitmap stream and never writes the HTML', async () => {
    const collector = await startCollector();
    const { renderer, calls } = fakeRenderer();
    try {
      const adapter = new RawTcp9100Adapter({
        nativeFallbackRenderer: renderer,
        connectTimeoutMs: 800,
        writeTimeoutMs: 1_000,
        statusTimeoutMs: 350,
      });

      const result = await adapter.executeCommand(htmlJob(collector.port));
      const expected = encodeZplRaster(IMAGE, 1);

      expect(result.success).toBe(true);
      expect(calls).toHaveLength(1);
      // The renderer got the actual document and the profile-derived page.
      expect(calls[0]?.sourceMime).toBe('text/html');
      expect(calls[0]?.bytes.toString()).toBe(HTML);
      expect(calls[0]?.page).toMatchObject({ dpi: 203, widthDots: 400, heightDots: 200, gapMm: 2 });

      const received = await waitForBytes(collector, expected.byteLength + ZPL_HOST_STATUS_QUERY.byteLength);
      expect(received.subarray(0, expected.byteLength).equals(expected)).toBe(true);
      // Only the non-printing ~HS verification follows the label.
      expect(received.subarray(expected.byteLength).equals(ZPL_HOST_STATUS_QUERY)).toBe(true);
      expect(received.toString('latin1')).not.toContain('<html');

      expect(result.raw).toMatchObject({
        bytesWritten: expected.byteLength,
        deviceConfirmation: 'raw-tcp-socket-delivery',
        nativeFallback: {
          sourceMime: 'text/html',
          language: 'zpl',
          widthDots: 8,
          heightDots: 2,
          copies: 1,
        },
      });
    } finally {
      await collector.close();
    }
  });

  it('never writes RAW_TEXT bytes as text (text/plain is no longer native)', async () => {
    const collector = await startCollector();
    const { renderer } = fakeRenderer();
    try {
      const adapter = new RawTcp9100Adapter({
        nativeFallbackRenderer: renderer,
        connectTimeoutMs: 800,
        writeTimeoutMs: 1_000,
        statusTimeoutMs: 350,
      });
      const text = 'Ward 7 <b>bed 12</b>';

      const result = await adapter.executeCommand(htmlJob(collector.port, {
        renderedPrintPayload: text,
        mimeType: 'text/plain',
      }));

      expect(result.success).toBe(true);
      const expected = encodeZplRaster(IMAGE, 1);
      const received = await waitForBytes(collector, expected.byteLength + ZPL_HOST_STATUS_QUERY.byteLength);
      expect(received.subarray(0, expected.byteLength).equals(expected)).toBe(true);
      // The plain text (and every character of it) must not reach the socket.
      expect(received.toString('latin1')).not.toContain('Ward');
      expect(result.raw).toMatchObject({ nativeFallback: { sourceMime: 'text/plain', language: 'zpl' } });
    } finally {
      await collector.close();
    }
  });

  it('rasterizes a PDF documentBase64 to ESC/POS when the printer speaks ESC/POS', async () => {
    const collector = await startCollector();
    const { renderer, calls } = fakeRenderer();
    const pdf = Buffer.from('%PDF-1.7\nward label\n');
    try {
      const adapter = new RawTcp9100Adapter({
        nativeFallbackRenderer: renderer,
        connectTimeoutMs: 800,
        writeTimeoutMs: 1_000,
        statusTimeoutMs: 350,
      });

      const result = await adapter.executeCommand(htmlJob(collector.port, {
        renderedPrintPayload: undefined,
        documentBase64: pdf.toString('base64'),
        mimeType: 'application/pdf',
        metadata: { language: 'escpos', paperProfile: PAPER },
      }));

      expect(result.success).toBe(true);
      expect(calls[0]?.sourceMime).toBe('application/pdf');
      expect(calls[0]?.bytes.equals(pdf)).toBe(true);

      const expected = encodeNativeRaster(IMAGE, 'escpos', 1);
      const received = await waitForBytes(collector, expected.byteLength + ESCPOS_REALTIME_STATUS_QUERY.byteLength);
      expect(received.subarray(0, expected.byteLength).equals(expected)).toBe(true);
      expect(received.subarray(expected.byteLength).equals(ESCPOS_REALTIME_STATUS_QUERY)).toBe(true);
      expect(result.raw).toMatchObject({ nativeFallback: { language: 'escpos', sourceMime: 'application/pdf' } });
    } finally {
      await collector.close();
    }
  });

  it('encodes the copies once inside the native stream', async () => {
    const collector = await startCollector();
    const { renderer } = fakeRenderer();
    try {
      const adapter = new RawTcp9100Adapter({
        nativeFallbackRenderer: renderer,
        connectTimeoutMs: 800,
        writeTimeoutMs: 1_000,
        statusTimeoutMs: 350,
      });

      const result = await adapter.executeCommand(htmlJob(collector.port, { copies: 3 }));
      const expected = encodeZplRaster(IMAGE, 3);

      expect(result.success).toBe(true);
      const received = await waitForBytes(collector, expected.byteLength + ZPL_HOST_STATUS_QUERY.byteLength);
      expect(received.subarray(0, expected.byteLength).equals(expected)).toBe(true);
      // One label command carrying ^PQ3 — not three separate writes.
      expect(received.subarray(0, expected.byteLength).toString('ascii').match(/\^XA/g)).toHaveLength(1);
      expect(received.subarray(0, expected.byteLength).toString('ascii')).toContain('^PQ3');
      expect(result.raw).toMatchObject({ nativeFallback: { copies: 3 } });
    } finally {
      await collector.close();
    }
  });

  it('probes the native language once and caches it per host (opt-in via injected probe)', async () => {
    const collector = await startCollector();
    const { renderer, calls } = fakeRenderer();
    const probe = vi.fn(async () => ({ language: 'zpl' as const, reachable: true }));
    try {
      const adapter = new RawTcp9100Adapter({
        nativeFallbackRenderer: renderer,
        probeLanguage: probe,
        connectTimeoutMs: 800,
        writeTimeoutMs: 1_000,
        statusTimeoutMs: 350,
      });
      // No declared language: only the explicitly wired probe can identify it.
      const job = (index: number) => htmlJob(collector.port, {
        jobId: `job-probe-${index}`,
        metadata: { paperProfile: PAPER },
      });

      const first = await adapter.executeCommand(job(1));
      const second = await adapter.executeCommand(job(2));
      expect(first.success).toBe(true);
      expect(second.success).toBe(true);

      expect(probe).toHaveBeenCalledTimes(1);
      expect(probe).toHaveBeenCalledWith({ host: '127.0.0.1', port: collector.port });
      expect(calls).toHaveLength(2);
      // A probe ran, so the evidence says so instead of pretending no socket was used.
      expect(first.raw).toMatchObject({ languageProbeUsed: true });
      expect(second.raw).toMatchObject({ languageProbeUsed: true });
    } finally {
      await collector.close();
    }
  });

  it('does not probe by default: an undeclared language fails with NATIVE_LANGUAGE_UNKNOWN', async () => {
    const collector = await startCollector();
    const { renderer, calls } = fakeRenderer();
    try {
      // No injected probe and no opt-in metadata: the printer is never contacted
      // for identification (a ZPL ~HI could print on an ESC/POS device).
      const adapter = new RawTcp9100Adapter({ nativeFallbackRenderer: renderer });

      const result = await adapter.executeCommand(htmlJob(collector.port, {
        metadata: { paperProfile: PAPER },
      }));

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('NATIVE_LANGUAGE_UNKNOWN');
      expect(result.message).toMatch(/metadata\.language/);
      expect(result.message).toMatch(/languageProbe/);
      expect(calls).toHaveLength(0);
      expect(collector.received().byteLength).toBe(0);
      expect(result.raw).toMatchObject({
        nativeFallback: { sourceMime: 'text/html', reason: 'language-unknown', socketWriteAttempted: false },
      });
    } finally {
      await collector.close();
    }
  });

  it('runs the probe only when the job explicitly opts in', async () => {
    const collector = await startCollector();
    const { renderer } = fakeRenderer();
    const probe = vi.fn(async () => ({ language: 'zpl' as const, reachable: true }));
    try {
      const adapter = new RawTcp9100Adapter({
        nativeFallbackRenderer: renderer,
        probeLanguage: probe,
        connectTimeoutMs: 800,
        writeTimeoutMs: 1_000,
        statusTimeoutMs: 350,
      });

      const result = await adapter.executeCommand(htmlJob(collector.port, {
        jobId: 'job-probe-opt-in',
        metadata: { paperProfile: PAPER, languageProbe: true },
      }));

      expect(result.success).toBe(true);
      expect(probe).toHaveBeenCalledTimes(1);
    } finally {
      await collector.close();
    }
  });

  it('reports a reachable but silent device as NATIVE_LANGUAGE_UNKNOWN after an opted-in probe', async () => {
    const collector = await startCollector();
    const { renderer, calls } = fakeRenderer();
    try {
      const adapter = new RawTcp9100Adapter({
        nativeFallbackRenderer: renderer,
        probeLanguage: async () => ({ language: 'unknown', reachable: true }),
      });

      const result = await adapter.executeCommand(htmlJob(collector.port, {
        metadata: { paperProfile: PAPER },
      }));

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('NATIVE_LANGUAGE_UNKNOWN');
      expect(result.message).toMatch(/did not identify/i);
      expect(calls).toHaveLength(0);
      expect(collector.received().byteLength).toBe(0);
      expect(result.raw).toMatchObject({
        nativeFallback: { sourceMime: 'text/html', reason: 'language-unknown', languageProbeUsed: true },
      });
      expect((result.raw as { nativeFallback: Record<string, unknown> }).nativeFallback)
        .not.toHaveProperty('socketWriteAttempted');
    } finally {
      await collector.close();
    }
  });

  it('reports PRINT_TRANSPORT_FAILED when the opted-in probe cannot reach the printer', async () => {
    const adapter = new RawTcp9100Adapter({
      probeLanguage: async () => ({ language: 'unknown', reachable: false }),
    });

    const result = await adapter.executeCommand(htmlJob(9100, {
      metadata: { paperProfile: PAPER },
    }));

    expect(result.success).toBe(false);
    expect(result.errorCode).toBe('PRINT_TRANSPORT_FAILED');
    expect(result.message).toMatch(/did not answer on TCP 9100/i);
    expect(result.raw).toMatchObject({
      host: '127.0.0.1',
      nativeFallback: { reason: 'printer-unreachable', languageProbeUsed: true },
    });
  });

  it('reports TSPL as unsupported instead of guessing TSPL BITMAP syntax', async () => {
    const collector = await startCollector();
    const { renderer, calls } = fakeRenderer();
    try {
      const adapter = new RawTcp9100Adapter({ nativeFallbackRenderer: renderer });

      const result = await adapter.executeCommand(htmlJob(collector.port, {
        metadata: { language: 'tspl', paperProfile: PAPER },
      }));

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('NATIVE_LANGUAGE_UNSUPPORTED');
      expect(result.message).toMatch(/TSPL/i);
      expect(calls).toHaveLength(0);
      expect(collector.received().byteLength).toBe(0);
      expect(result.raw).toMatchObject({
        nativeFallback: { reason: 'language-unsupported', language: 'tspl', socketWriteAttempted: false },
      });
    } finally {
      await collector.close();
    }
  });

  it('fails with NATIVE_PROFILE_MISSING before rendering when the job has no page geometry', async () => {
    const collector = await startCollector();
    const { renderer, calls } = fakeRenderer();
    try {
      const adapter = new RawTcp9100Adapter({ nativeFallbackRenderer: renderer });

      const result = await adapter.executeCommand(htmlJob(collector.port, {
        metadata: { language: 'zpl' },
      }));

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('NATIVE_PROFILE_MISSING');
      expect(result.message).toMatch(/paper profile/i);
      expect(calls).toHaveLength(0);
      expect(collector.received().byteLength).toBe(0);
      expect(result.raw).toMatchObject({
        nativeFallback: { reason: 'profile-missing', socketWriteAttempted: false },
      });
    } finally {
      await collector.close();
    }
  });

  it('passes a renderer failure through with evidence and no socket write', async () => {
    const collector = await startCollector();
    const { renderer } = fakeRenderer({
      ok: false,
      errorCode: 'NATIVE_RENDER_UNAVAILABLE',
      reason: 'chromium-missing',
      message: 'The chromium binary is not installed in this PrintOps image',
    });
    try {
      const adapter = new RawTcp9100Adapter({ nativeFallbackRenderer: renderer });

      const result = await adapter.executeCommand(htmlJob(collector.port));

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('NATIVE_RENDER_UNAVAILABLE');
      expect(result.message).toMatch(/chromium/i);
      expect(collector.received().byteLength).toBe(0);
      expect(result.raw).toMatchObject({
        nativeFallback: { sourceMime: 'text/html', reason: 'chromium-missing', socketWriteAttempted: false },
      });
    } finally {
      await collector.close();
    }
  });

  it('rejects an unbounded copy count before rendering or writing', async () => {
    const collector = await startCollector();
    const { renderer, calls } = fakeRenderer();
    try {
      const adapter = new RawTcp9100Adapter({ nativeFallbackRenderer: renderer });

      const result = await adapter.executeCommand(htmlJob(collector.port, { copies: 100_000 }));

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('NATIVE_RENDER_FAILED');
      expect(result.message).toMatch(/between 1 and 100/i);
      expect(calls).toHaveLength(0);
      expect(collector.received().byteLength).toBe(0);
      expect(result.raw).toMatchObject({
        nativeFallback: { reason: 'copies-too-large', socketWriteAttempted: false },
      });
    } finally {
      await collector.close();
    }
  });

  it('refuses to rasterize a payload that is really a native command stream', async () => {
    const collector = await startCollector();
    // Real renderer with a runner that must never be reached: the native-payload
    // guard has to reject the job before Chromium runs.
    const run = vi.fn(async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false }));
    const adapter = new RawTcp9100Adapter({
      nativeFallbackRenderer: createNativeFallbackRenderer({ run }),
    });
    try {
      const result = await adapter.executeCommand(htmlJob(collector.port, {
        renderedPrintPayload: '^XA^FO10,10^FDWard 7^FS^XZ',
        mimeType: 'text/plain',
      }));

      expect(result.success).toBe(false);
      expect(result.errorCode).toBe('NATIVE_RENDER_FAILED');
      expect(result.message).toMatch(/application\/zpl/);
      expect(run).not.toHaveBeenCalled();
      expect(collector.received().byteLength).toBe(0);
      expect(result.raw).toMatchObject({
        nativeFallback: { sourceMime: 'text/plain', reason: 'native-payload-mislabelled' },
      });
    } finally {
      await collector.close();
    }
  });

  it('still writes a native MIME payload verbatim without rendering it', async () => {
    const collector = await startCollector();
    const { renderer, calls } = fakeRenderer();
    try {
      const adapter = new RawTcp9100Adapter({
        nativeFallbackRenderer: renderer,
        connectTimeoutMs: 800,
        writeTimeoutMs: 1_000,
        statusTimeoutMs: 350,
      });
      const payload = '^XA^FO10,10^FDNative^FS^XZ';

      const result = await adapter.executeCommand(htmlJob(collector.port, {
        renderedPrintPayload: payload,
        mimeType: 'application/zpl',
      }));

      expect(result.success).toBe(true);
      expect(calls).toHaveLength(0);
      const received = await waitForBytes(collector, payload.length + ZPL_HOST_STATUS_QUERY.byteLength);
      expect(received.subarray(0, payload.length).toString('utf8')).toBe(payload);
      expect(result.raw).not.toHaveProperty('nativeFallback');
    } finally {
      await collector.close();
    }
  });

  it('reports PAYLOAD_MISSING for a non-native job with no document at all', async () => {
    const adapter = new RawTcp9100Adapter();

    const result = await adapter.executeCommand(htmlJob(9100, {
      renderedPrintPayload: undefined,
      documentBase64: undefined,
    }));

    expect(result.success).toBe(false);
    expect(result.errorCode).toBe('PAYLOAD_MISSING');
  });

  it('reports PRINTER_URI_INVALID when there is no printer address', async () => {
    const { renderer, calls } = fakeRenderer();
    const adapter = new RawTcp9100Adapter({ nativeFallbackRenderer: renderer });

    const result = await adapter.executeCommand(htmlJob(9100, { connectionUri: undefined }));

    expect(result.success).toBe(false);
    expect(result.errorCode).toBe('PRINTER_URI_INVALID');
    expect(calls).toHaveLength(0);
  });
});
