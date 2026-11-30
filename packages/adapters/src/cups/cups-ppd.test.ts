import { describe, it, expect, vi } from 'vitest';
import { CupsPrinterAdapter } from './cups-printer.adapter.js';
import { CupsAdminClient } from './cups-admin-client.js';
import { CupsError } from './cups-errors.js';
import { decodeIppResponse } from '../windows/ipp-printer-client.js';
import type { CupsCommandCapture, CupsCommandResult } from './cups-command.js';

const LPINFO_OUTPUT = [
  'EPSON/tm-ba-thermal-rastertotmtr-203.ppd EPSON TM Thermal (203dpi)',
  'EPSON/tm-ba-thermal-rastertotmtr-180.ppd EPSON TM Thermal (180dpi)',
  'foomatic-db-compressed-ppds:0/ppd/foomatic-ppd/Alps-MD-1000-md2k.ppd Alps MD-1000 Foomatic/md2k',
  'foomatic-db-compressed-ppds:0/ppd/foomatic-ppd/HP-LaserJet-4.ppd HP LaserJet 4 Foomatic/ljet4',
].join('\n');

function capture(
  handler: (file: string, args: string[]) => Partial<CupsCommandResult>,
): { runCapture: CupsCommandCapture; calls: Array<{ file: string; args: string[] }> } {
  const calls: Array<{ file: string; args: string[] }> = [];
  const runCapture: CupsCommandCapture = async (file, args) => {
    calls.push({ file, args });
    const outcome = handler(file, args);
    return {
      file,
      args,
      exitCode: outcome.exitCode ?? 0,
      stdout: outcome.stdout ?? '',
      stderr: outcome.stderr ?? '',
      timedOut: outcome.timedOut ?? false,
      ...(outcome.spawnError ? { spawnError: outcome.spawnError } : {}),
    };
  };
  return { runCapture, calls };
}

/** Minimal IPP success body. */
function ippOk(): Buffer {
  const body = Buffer.alloc(9);
  body[0] = 0x02;
  body[8] = 0x03;
  return body;
}

function requestAttribute(body: Buffer, name: string): string | undefined {
  const decoded = decodeIppResponse(body);
  for (const group of decoded.groups) {
    const found = group.attributes.get(name)?.[0];
    if (typeof found === 'string') return found;
  }
  return undefined;
}

describe('CUPS driver (PPD) listing', () => {
  it('lists the drivers the CUPS scheduler can install and filters by search', async () => {
    const h = capture((file) => {
      expect(file).toBe('lpinfo');
      return { stdout: LPINFO_OUTPUT };
    });
    const adapter = new CupsPrinterAdapter({ server: 'cups:631', runCapture: h.runCapture });

    const epson = await adapter.listPpds({ search: 'epson' });
    expect(epson).toEqual([
      { name: 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd', makeModel: 'EPSON TM Thermal (203dpi)' },
      { name: 'EPSON/tm-ba-thermal-rastertotmtr-180.ppd', makeModel: 'EPSON TM Thermal (180dpi)' },
    ]);
    const byModel = await adapter.listPpds({ search: 'laserjet' });
    expect(byModel.map((entry) => entry.name)).toEqual([
      'foomatic-db-compressed-ppds:0/ppd/foomatic-ppd/HP-LaserJet-4.ppd',
    ]);
    const limited = await adapter.listPpds({ limit: 3 });
    expect(limited).toHaveLength(3);
    // The list is cached briefly: one lpinfo call serves all three lookups.
    expect(h.calls.filter((call) => call.file === 'lpinfo')).toHaveLength(1);
  });

  it('reports a missing CUPS client instead of an empty driver list', async () => {
    const h = capture(() => ({ spawnError: { code: 'ENOENT', message: 'spawn lpinfo ENOENT' } }));
    const adapter = new CupsPrinterAdapter({ server: 'cups:631', runCapture: h.runCapture });
    const error = await adapter.listPpds().catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(CupsError);
    expect((error as CupsError).code).toBe('CUPS_CLIENT_MISSING');
  });
});

describe('CUPS admin channel error reporting', () => {
  it('reports a 401 HTML login page as missing administrator credentials', async () => {
    const html = Buffer.from('<!DOCTYPE HTML><HTML><HEAD><TITLE>Unauthorized - CUPS</TITLE></HEAD></HTML>');
    const admin = new CupsAdminClient(
      { kind: 'tcp', hostname: 'cups', port: 631, secure: false },
      vi.fn(async () => ({ httpStatus: 401, body: html })),
    );
    const result = await admin.addPrinter({ name: 'Q1', deviceUri: 'socket://192.0.2.1:9100' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.unauthorized).toBe(true);
      expect(result.message).toContain('administrator credentials');
      expect(result.message).not.toContain('IPP response');
    }
  });

  it('reports a non-IPP HTTP error for queue attributes without a parse error', async () => {
    const admin = new CupsAdminClient(
      { kind: 'tcp', hostname: 'cups', port: 631, secure: false },
      vi.fn(async () => ({ httpStatus: 503, body: Buffer.from('Service Unavailable') })),
    );
    const state = await admin.queueAttributes('Q1');
    expect(state.ok).toBe(false);
    if (!state.ok) expect(state.message).toContain('HTTP 503');
  });

  it('sends the selected PPD with CUPS-Add-Modify-Printer', async () => {
    const posts: Array<{ path: string; body: Buffer }> = [];
    const admin = new CupsAdminClient(
      { kind: 'tcp', hostname: 'cups', port: 631, secure: false },
      vi.fn(async (_target, path, body) => {
        posts.push({ path, body });
        return { httpStatus: 200, body: ippOk() };
      }),
    );
    const result = await admin.addPrinter({
      name: 'epsonTM-L100',
      deviceUri: 'escposack://192.168.10.164:9100',
      ppdName: 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd',
    });
    expect(result.ok).toBe(true);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.path).toBe('/admin/');
    expect(requestAttribute(posts[0]!.body, 'ppd-name')).toBe('EPSON/tm-ba-thermal-rastertotmtr-203.ppd');
    expect(requestAttribute(posts[0]!.body, 'device-uri')).toBe('escposack://192.168.10.164:9100');
  });

  it('passes a raw PPD through the adapter queue creation', async () => {
    const posts: Buffer[] = [];
    const h = capture(() => ({ stdout: '' }));
    const adapter = new CupsPrinterAdapter({
      server: 'cups:631',
      runCapture: h.runCapture,
      adminPost: async (_target, _path, body) => {
        posts.push(body);
        return { httpStatus: 200, body: ippOk() };
      },
    });
    const result = await adapter.addQueue({ name: 'SOCKET_RAW', deviceUri: 'socket://192.0.2.10:9100', ppdName: 'raw' });
    expect(result.ok).toBe(true);
    expect(requestAttribute(posts[0]!, 'ppd-name')).toBe('raw');
  });
});

describe('CUPS PPD upload', () => {
  const PPD = Buffer.from([
    '*PPD-Adobe: "4.3"',
    '*FormatVersion: "4.3"',
    '*Manufacturer: "Epson"',
    '*NickName: "Epson TM-L100"',
    '*End:',
    '',
  ].join('\n'));

  function recordingAdmin() {
    const posts: Array<{ path: string; body: Buffer; contentType?: string }> = [];
    const admin = new CupsAdminClient(
      { kind: 'tcp', hostname: 'cups', port: 631, secure: false },
      vi.fn(async (_target, path, body, options) => {
        posts.push({ path, body, contentType: options?.contentType });
        return { httpStatus: 200, body: ippOk() };
      }),
    );
    return { admin, posts };
  }

  it('appends the PPD after the IPP end-of-attributes tag and sends the CUPS PPD media type', async () => {
    const { admin, posts } = recordingAdmin();

    const result = await admin.addPrinter({
      name: 'epsonTM-L100',
      deviceUri: 'escposack://192.168.10.164:9100',
      ppdFile: { fileName: 'C:\\drivers\\Epson TM-L100.ppd', content: PPD },
    });

    expect(result.ok).toBe(true);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.path).toBe('/admin/');
    // CUPS routes by Content-Type: only application/ipp reaches the IPP handler.
    // Labelling the body application/vnd.cups-ppd made the scheduler answer HTTP
    // 200 with no IPP body and never install the PPD.
    expect(posts[0]!.contentType).toBeUndefined();
    // The driver bytes start exactly where the IPP message ends.
    const start = posts[0]!.body.indexOf(PPD);
    expect(start).toBeGreaterThan(9);
    expect(posts[0]!.body[start - 1]).toBe(0x03);
    expect(posts[0]!.body.subarray(start).equals(PPD)).toBe(true);
    // CUPS names the installed PPD after a sanitised basename of the upload.
    expect(requestAttribute(posts[0]!.body, 'ppd-name')).toBe('Epson_TM-L100.ppd');
    expect(requestAttribute(posts[0]!.body, 'device-uri')).toBe('escposack://192.168.10.164:9100');
  });

  it('keeps the plain IPP request when no PPD file is uploaded', async () => {
    const { admin, posts } = recordingAdmin();

    await admin.addPrinter({ name: 'Q1', deviceUri: 'socket://192.0.2.1:9100', ppdName: 'raw' });

    expect(posts[0]!.contentType).toBeUndefined();
    expect(posts[0]!.body.includes(Buffer.from('*PPD-Adobe:'))).toBe(false);
    expect(requestAttribute(posts[0]!.body, 'ppd-name')).toBe('raw');
  });

  it('rejects an empty PPD upload without posting to CUPS', async () => {
    const post = vi.fn(async () => ({ httpStatus: 200, body: ippOk() }));
    const admin = new CupsAdminClient(
      { kind: 'tcp', hostname: 'cups', port: 631, secure: false },
      post,
    );

    const result = await admin.addPrinter({
      name: 'Q1',
      deviceUri: 'socket://192.0.2.1:9100',
      ppdFile: { fileName: 'empty.ppd', content: Buffer.alloc(0) },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('empty');
    expect(post).not.toHaveBeenCalled();
  });
});
