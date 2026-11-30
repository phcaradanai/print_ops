import { createServer, type Server } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  IPP_TAGS,
  decodeIppResponse,
  encodeIppAttribute,
  type IppTarget,
} from '@printerops/adapters';
import { CupsPrinterAdapter } from '@printerops/adapters';
import { ValidationError } from '@printerops/shared';
import { InMemoryAuditRepository } from '../infra/repos/in-memory-audit.repo.js';
import { InMemoryEventBus } from '../infra/eventbus/in-memory-eventbus.js';
import { InMemoryPrinterRepository } from '../infra/repos/in-memory-printer.repo.js';
import { CreatePrinterService } from '../services/create-printer.service.js';
import { CupsProvisioningService } from '../services/cups-provisioning.service.js';

function ippResponse(
  statusCode: number,
  operationAttributes: Array<[number, string, string | number | boolean]> = [],
  printerAttributes: Array<[number, string, string | number | boolean]> = [],
): Buffer {
  const header = Buffer.alloc(9);
  header[0] = 0x02;
  header[1] = 0x00;
  header.writeUInt16BE(statusCode, 2);
  header.writeUInt32BE(1, 4);
  header[8] = 0x01;
  const chunks: Buffer[] = [header];
  for (const [tag, name, value] of operationAttributes) chunks.push(encodeIppAttribute(tag, name, value));
  if (printerAttributes.length > 0) {
    chunks.push(Buffer.from([0x04]));
    for (const [tag, name, value] of printerAttributes) chunks.push(encodeIppAttribute(tag, name, value));
  }
  chunks.push(Buffer.from([0x03]));
  return Buffer.concat(chunks);
}

/** First string value of an attribute anywhere in an IPP request body. */
function requestAttribute(body: Buffer, name: string): string | undefined {
  const decoded = decodeIppResponse(body);
  for (const group of decoded.groups) {
    const found = group.attributes.get(name)?.[0];
    if (typeof found === 'string') return found;
  }
  return undefined;
}

type Harness = Awaited<ReturnType<typeof harness>>;

async function harness(options: {
  unauthorized?: boolean;
  stateReasons?: string[];
  probeFails?: boolean;
} = {}) {
  const queues = new Set<string>();
  const created: string[] = [];
  const adminPosts: Array<{ target: IppTarget; path: string; body: Buffer }> = [];
  const runs: Array<{ file: string; args: string[] }> = [];
  const adapter = new CupsPrinterAdapter({
    server: 'cups:631',
    credentials: { user: 'print', password: 'print' },
    run: async (file, args) => {
      runs.push({ file, args });
      if (args[0] === '-p' && args.length === 1) {
        return [...queues].map((queue) => `printer ${queue} is idle.  enabled since Thu 01 Jan 2026`).join('\n');
      }
      if (args[0] === '-v') {
        return [...queues].map((queue) => `device for ${queue}: ipps://192.168.10.11:631/ipp/print`).join('\n');
      }
      return 'scheduler is running';
    },
    probePrinter: async (endpoint) => {
      if (options.probeFails) throw new Error('connection refused');
      return {
        ok: true,
        endpoint,
        statusCode: 0,
        printer: {
          makeModel: 'EPSON L6580 Series',
          info: 'EPSON L6580 Series',
          state: 3,
          acceptingJobs: true,
          stateReasons: [],
          uriSupported: ['ipps://192.168.10.11:631/ipp/print', 'ipp://192.168.10.11:631/ipp/print'],
          formats: ['image/urf', 'image/pwg-raster', 'application/octet-stream'],
        },
      };
    },
    adminPost: async (target, path, body) => {
      adminPosts.push({ target, path, body });
      if (options.unauthorized) {
        return { httpStatus: 401, body: ippResponse(0x0401, [[IPP_TAGS.text, 'status-message', 'Unauthorized']]) };
      }
      const operation = body.readUInt16BE(2);
      if (operation === 0x4003) {
        const decoded = decodeIppResponse(body);
        const name = decoded.groups[0]!.attributes.get('printer-name')?.[0];
        if (typeof name === 'string') {
          queues.add(name);
          created.push(name);
        }
        return { httpStatus: 200, body: ippResponse(0x0000) };
      }
      const reasons = options.stateReasons ?? ['none'];
      return {
        httpStatus: 200,
        body: ippResponse(0x0000, [], [
          [IPP_TAGS.name, 'printer-make-and-model', 'EPSON L6580 Series'],
          [IPP_TAGS.enumeration, 'printer-state', 3],
          [IPP_TAGS.keyword, 'printer-is-accepting-jobs', true],
          ...reasons.map((reason) => [IPP_TAGS.keyword, 'printer-state-reasons', reason] as [number, string, string]),
        ]),
      };
    },
  });

  const printers = new InMemoryPrinterRepository();
  const audit = new InMemoryAuditRepository();
  const createPrinter = new CreatePrinterService(printers, new InMemoryEventBus(), audit);
  const service = new CupsProvisioningService(adapter, printers, createPrinter, audit);
  return { adapter, service, printers, audit, queues, created, adminPosts, runs };
}

describe('CUPS provisioning', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await harness();
  });

  it('finds an IPP printer that CUPS has never seen', async () => {
    const report = await h.service.scan(['192.168.10.11', '192.168.10.12']);
    expect(report.devices).toHaveLength(2);
    expect(report.failures).toHaveLength(0);
    expect(report.devices[0]!.uri).toBe('ipps://192.168.10.11:631/ipp/print');
    expect(report.devices[0]!.driverless).toBe(true);
  });

  it('creates the queue in CUPS and registers the printer in one step', async () => {
    const result = await h.service.createQueue({ host: '192.168.10.11', queue: 'EPSON_L6580' }, 'operator-1');
    expect(result.created).toBe(true);
    expect(result.registered).toBe(true);
    expect(result.queue).toBe('EPSON_L6580');
    expect(result.deviceUri).toBe('ipps://192.168.10.11:631/ipp/print');
    expect(result.readiness).toEqual({ ready: true, reasons: [], code: undefined });
    expect(h.queues.has('EPSON_L6580')).toBe(true);
    // One CUPS-Add-Modify-Printer request, sent to the admin channel.
    expect(h.adminPosts.filter((post) => post.body.readUInt16BE(2) === 0x4003)).toHaveLength(1);
    expect(h.adminPosts[0]!.path).toBe('/admin/');

    const printer = (await h.printers.findAll()).find((candidate) => candidate.connectionUri === 'cups://EPSON_L6580');
    expect(printer?.protocol).toBe('cups');
    expect(printer?.code).toBe('CUPS_EPSON_L6580');
    const actions = (await h.audit.findAll({ limit: 50 })).map((entry) => entry.action);
    expect(actions).toContain('printer.cups_queue_created');
  });

  it('is idempotent: a second call neither recreates the queue nor re-registers', async () => {
    await h.service.createQueue({ host: '192.168.10.11', queue: 'EPSON_L6580' }, 'operator-1');
    const second = await h.service.createQueue({ host: '192.168.10.11', queue: 'EPSON_L6580' }, 'operator-1');
    expect(second.created).toBe(false);
    expect(second.registered).toBe(false);
    expect(h.created).toEqual(['EPSON_L6580']);
  });

  it('asks for CUPS administrator credentials instead of failing opaquely', async () => {
    const denied = await harness({ unauthorized: true });
    await expect(denied.service.createQueue({ host: '192.168.10.11', queue: 'EPSON_L6580' }, 'operator-1'))
      .rejects.toMatchObject({ code: 'CUPS_ADMIN_REQUIRED', statusCode: 403 });
    expect(await denied.printers.findAll()).toHaveLength(0);
  });

  it('reports a queue whose CUPS filters are missing', async () => {
    const warning = await harness({ stateReasons: ['cups-missing-filter-warning'] });
    const result = await warning.service.createQueue({ host: '192.168.10.11', queue: 'EPSON_L6580' }, 'operator-1');
    expect(result.readiness).toEqual({
      ready: false,
      reasons: ['cups-missing-filter-warning'],
      code: 'MISSING_FILTER',
    });
  });

  it('accepts an explicit device URI without probing the network', async () => {
    const result = await h.service.createQueue(
      { deviceUri: 'ipps://192.168.10.20/ipp/print', queue: 'REMOTE_LABEL' },
      'operator-1',
    );
    expect(result.created).toBe(true);
    expect(result.device.uri).toBe('ipps://192.168.10.20/ipp/print');
  });

  it('rejects an unknown device, empty search and invalid queue names', async () => {
    const failing = await harness({ probeFails: true });
    await expect(failing.service.createQueue({ host: '192.168.10.99' }, 'operator-1'))
      .rejects.toMatchObject({ code: 'CUPS_DEVICE_NOT_FOUND', statusCode: 422 });
    await expect(h.service.scan([])).rejects.toThrow();
    await expect(h.service.createQueue({ host: '192.168.10.11', queue: 'bad name' }, 'operator-1'))
      .rejects.toThrow();
    await expect(h.service.createQueue({ queue: 'NO_DEVICE' }, 'operator-1')).rejects.toThrow();
  });

  it('creates an Epson TM queue from a device URI and vendor PPD without a host probe', async () => {
    const result = await h.service.createQueue({
      queue: 'epsonTM-L100',
      deviceUri: 'escposack://192.168.10.164:9100',
      ppdName: 'EPSON/tm-ba-thermal-rastertotmtr-203.ppd',
    }, 'operator-1');

    expect(result.created).toBe(true);
    expect(result.ppdName).toBe('EPSON/tm-ba-thermal-rastertotmtr-203.ppd');
    expect(result.device.uri).toBe('escposack://192.168.10.164:9100');
    expect(result.device.host).toBe('192.168.10.164');
    const add = h.adminPosts.find((post) => post.body.readUInt16BE(2) === 0x4003)!;
    expect(requestAttribute(add.body, 'device-uri')).toBe('escposack://192.168.10.164:9100');
    expect(requestAttribute(add.body, 'ppd-name')).toBe('EPSON/tm-ba-thermal-rastertotmtr-203.ppd');
  });

  it('defaults byte-stream devices to a raw queue and IPP devices to IPP Everywhere', async () => {
    const raw = await h.service.createQueue(
      { queue: 'SOCKET_RAW', deviceUri: 'socket://192.168.10.30:9100' },
      'operator-1',
    );
    const driverless = await h.service.createQueue(
      { queue: 'IPP_EVERY', deviceUri: 'ipp://192.168.10.31/ipp/print' },
      'operator-1',
    );
    expect(raw.ppdName).toBe('raw');
    expect(driverless.ppdName).toBe('everywhere');
    const ppdNames = h.adminPosts
      .filter((post) => post.body.readUInt16BE(2) === 0x4003)
      .map((post) => requestAttribute(post.body, 'ppd-name'));
    expect(ppdNames).toEqual(['raw', 'everywhere']);
  });

  it('rejects unsafe or unknown driver names before touching CUPS', async () => {
    for (const ppdName of ['../../etc/passwd', '/etc/passwd', 'bad name', 'x'.repeat(300), 'EPSON/../x.ppd']) {
      await expect(h.service.createQueue(
        { queue: 'BAD_PPD', deviceUri: 'socket://192.168.10.30:9100', ppdName },
        'operator-1',
      )).rejects.toBeInstanceOf(ValidationError);
    }
    expect(h.adminPosts.filter((post) => post.body.readUInt16BE(2) === 0x4003)).toHaveLength(0);
  });

  it('rejects a device URI scheme CUPS cannot print through', async () => {
    await expect(h.service.createQueue(
      { queue: 'HTTP_QUEUE', deviceUri: 'http://192.168.10.30/print' },
      'operator-1',
    )).rejects.toBeInstanceOf(ValidationError);
  });

  it('installs an uploaded PPD instead of a scheduler PPD name', async () => {
    const ppd = Buffer.from([
      '*PPD-Adobe: "4.3"',
      '*FormatVersion: "4.3"',
      '*Manufacturer: "Epson"',
      '*NickName: "Epson TM-L100"',
      '*End:',
      '',
    ].join('\n'));

    const result = await h.service.createQueue({
      queue: 'UPLOADED_PPD',
      deviceUri: 'escposack://192.168.10.164:9100',
      // A scheduler PPD name is still sent, but the upload must win.
      ppdName: 'raw',
      ppdFile: { fileName: 'C:\\drivers\\Epson TM-L100.ppd', content: ppd },
    }, 'operator-1');

    expect(result.created).toBe(true);
    expect(result.ppdName).toBe('Epson_TM-L100.ppd');

    const add = h.adminPosts.find((post) => post.body.readUInt16BE(2) === 0x4003)!;
    expect(requestAttribute(add.body, 'ppd-name')).toBe('Epson_TM-L100.ppd');
    // The decoded bytes reach the adapter verbatim, right after the IPP message.
    const start = add.body.indexOf(ppd);
    expect(start).toBeGreaterThan(9);
    expect(add.body[start - 1]).toBe(0x03);
    expect(add.body.subarray(start).equals(ppd)).toBe(true);
  });

  it('rejects an unusable PPD upload before contacting CUPS', async () => {
    const header = Buffer.from('*PPD-Adobe: "4.3"\n*End:\n');
    const cases: Array<{ label: string; fileName: string; content: Buffer }> = [
      { label: 'a file that is not a PPD', fileName: 'driver.ppd', content: Buffer.from('%PDF-1.4\nnot a printer description') },
      { label: 'an empty file', fileName: 'driver.ppd', content: Buffer.alloc(0) },
      { label: 'a file without the PPD header', fileName: 'driver.ppd', content: Buffer.from('hello world') },
      {
        label: 'a file above the 2 MiB ceiling',
        fileName: 'big.ppd',
        content: Buffer.concat([header, Buffer.alloc(2 * 1024 * 1024)]),
      },
      {
        label: 'a name above 128 characters',
        fileName: `${'a'.repeat(130)}.ppd`,
        content: header,
      },
    ];

    for (const testCase of cases) {
      await expect(h.service.createQueue({
        queue: 'BAD_UPLOAD',
        deviceUri: 'socket://192.168.10.30:9100',
        ppdFile: { fileName: testCase.fileName, content: testCase.content },
      }, 'operator-1'), testCase.label).rejects.toMatchObject({
        code: 'CUPS_PPD_INVALID',
        statusCode: 422,
      });
    }

    // Nothing was installed and no CUPS command ran.
    expect(h.adminPosts.filter((post) => post.body.readUInt16BE(2) === 0x4003)).toHaveLength(0);
    expect(h.runs).toHaveLength(0);
    expect(h.created).toHaveLength(0);
  });
});

describe('CUPS scan with a raw TCP-only device', () => {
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

  /** Scan service whose IPP probe answers only for `ippHost`. */
  function scanService(rawTcpPort: number, ippHost: string): CupsProvisioningService {
    const adapter = new CupsPrinterAdapter({
      probePrinter: async (endpoint) => {
        if (endpoint.hostname !== ippHost) throw new Error('connect ECONNREFUSED');
        return {
          ok: true,
          endpoint,
          statusCode: 0,
          printer: {
            makeModel: 'EPSON L6580 Series',
            info: 'EPSON L6580 Series',
            state: 3,
            acceptingJobs: true,
            stateReasons: [],
            uriSupported: [`ipps://${ippHost}:631/ipp/print`],
            formats: ['image/urf'],
          },
        };
      },
      rawTcpPort,
    });
    const printers = new InMemoryPrinterRepository();
    const audit = new InMemoryAuditRepository();
    return new CupsProvisioningService(
      adapter,
      printers,
      new CreatePrinterService(printers, new InMemoryEventBus(), audit),
      audit,
    );
  }

  it('reports a host that answers only on its raw TCP port', async () => {
    const port = await rawTcpDevice();

    const report = await scanService(port, '192.168.10.11').scan(['127.0.0.1']);

    expect(report.devices).toEqual([]);
    expect(report.rawTcpCandidates).toEqual([
      { host: '127.0.0.1', deviceUri: `socket://127.0.0.1:${port}`, port },
    ]);
    // The IPP failure is still reported, so nothing about the old contract moves.
    expect(report.failures.map((failure) => failure.host)).toEqual(['127.0.0.1']);
  });

  it('still lists IPP printers and adds the raw TCP candidate beside them', async () => {
    const port = await rawTcpDevice();

    const report = await scanService(port, '192.168.10.11').scan(['192.168.10.11', '127.0.0.1']);

    expect(report.devices.map((device) => device.host)).toEqual(['192.168.10.11']);
    expect(report.devices[0]!.uri).toBe('ipps://192.168.10.11:631/ipp/print');
    expect(report.rawTcpCandidates).toEqual([
      { host: '127.0.0.1', deviceUri: `socket://127.0.0.1:${port}`, port },
    ]);
    expect(report.failures.map((failure) => failure.host)).toEqual(['127.0.0.1']);
  });
});
