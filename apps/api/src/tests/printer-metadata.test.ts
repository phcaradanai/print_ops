import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import { afterEach, describe, expect, it } from 'vitest';
import { FakePrinterAdapter, AdapterRegistry } from '@printerops/adapters';
import { printerRoutes } from '../routes/printer.routes.js';
import { InMemoryPrinterRepository } from '../infra/repos/in-memory-printer.repo.js';
import { InMemoryEventBus } from '../infra/eventbus/in-memory-eventbus.js';
import { InMemoryAuditRepository } from '../infra/repos/in-memory-audit.repo.js';
import { CreatePrinterService } from '../services/create-printer.service.js';
import { UpdatePrinterMetadataService } from '../services/update-printer-metadata.service.js';
import { GetPrinterStatusService } from '../services/get-printer-status.service.js';

const apps: ReturnType<typeof Fastify>[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); });

interface Harness {
  app: ReturnType<typeof Fastify>;
  printers: InMemoryPrinterRepository;
  audit: InMemoryAuditRepository;
  printerId: string;
  put: (body: unknown, role?: string) => Promise<{ statusCode: number; json(): any }>;
}

async function build(role = 'ADMIN'): Promise<Harness> {
  const app = Fastify();
  apps.push(app);
  await app.register(jwt, { secret: 'printer-metadata-test-secret' });
  const printers = new InMemoryPrinterRepository();
  const audit = new InMemoryAuditRepository();
  const printer = await printers.create({
    name: 'TCP receipt printer',
    protocol: 'raw_tcp_9100',
    connectionUri: 'tcp://192.0.2.50:9100',
    // Registrations from discovery carry keys the print path relies on; a
    // metadata edit must never drop them.
    metadata: {
      runnerId: 'runner-1',
      localPrinterName: 'TCP 192.0.2.50:9100',
      discoveryAttributes: { discoverySource: 'network_scan' },
      language: 'escpos',
    },
  });
  const registry = new AdapterRegistry();
  registry.registerAdapter(new FakePrinterAdapter());
  await printerRoutes(app, {
    printers, registry,
    createPrinter: new CreatePrinterService(printers, new InMemoryEventBus(), audit),
    updatePrinterMetadata: new UpdatePrinterMetadataService(printers, audit),
    getPrinterStatus: new GetPrinterStatusService(printers, registry),
  });
  const put = (body: unknown, requestRole = role) => app.inject({
    method: 'PUT', url: `/printers/${printer.id}/metadata`,
    headers: { authorization: `Bearer ${app.jwt.sign({ sub: 'operator', role: requestRole })}` },
    payload: body as Record<string, unknown>,
  });
  return { app, printers, audit, printerId: printer.id, put };
}

describe('PUT /printers/:id/metadata', () => {
  it('merges print-relevant keys onto the stored metadata and keeps discovery-owned keys', async () => {
    const h = await build();
    const response = await h.put({ language: 'zpl', languageProbe: true });
    expect(response.statusCode).toBe(200);
    const stored = (await h.printers.findById(h.printerId))!;
    expect(stored.metadata).toMatchObject({
      language: 'zpl',
      languageProbe: true,
      runnerId: 'runner-1',
      localPrinterName: 'TCP 192.0.2.50:9100',
      discoveryAttributes: { discoverySource: 'network_scan' },
    });
  });

  it('clears the language with null and leaves no languageProbe key when switched off', async () => {
    const h = await build();
    const response = await h.put({ language: null, languageProbe: false });
    expect(response.statusCode).toBe(200);
    const stored = (await h.printers.findById(h.printerId))!;
    expect('language' in stored.metadata).toBe(false);
    expect('languageProbe' in stored.metadata).toBe(false);
  });

  it('keeps keys absent from the body untouched', async () => {
    const h = await build();
    await h.put({ languageProbe: true });
    const stored = (await h.printers.findById(h.printerId))!;
    expect(stored.metadata['language']).toBe('escpos');
    expect(stored.metadata['languageProbe']).toBe(true);
  });

  it('audits the change as printer.updated with the effective values', async () => {
    const h = await build();
    await h.put({ language: 'zpl' });
    const entries = await h.audit.findAll({ limit: 20 });
    const update = entries.find((entry) => entry.action === 'printer.updated');
    expect(update).toBeTruthy();
    expect(update!.resourceId).toBe(h.printerId);
    expect(update!.metadata).toMatchObject({ language: 'zpl', languageProbe: false, changedKeys: ['language'] });
  });

  it('skips the audit trail and write when the body changes nothing', async () => {
    const h = await build();
    await h.put({ language: 'escpos' });
    const entries = await h.audit.findAll({ limit: 20 });
    expect(entries.find((entry) => entry.action === 'printer.updated')).toBeUndefined();
  });

  it('rejects an unsupported language and an empty body with 400', async () => {
    const h = await build();
    const invalidLanguage = await h.put({ language: 'postscript' });
    expect(invalidLanguage.statusCode).toBe(400);
    const empty = await h.put({});
    expect(empty.statusCode).toBe(400);
  });

  it('never stores fields outside the operator whitelist (Fastify strips them)', async () => {
    const h = await build();
    // Fastify's schema validation strips unknown keys instead of rejecting,
    // so the operator cannot smuggle `name` or metadata keys this way.
    const response = await h.put({ language: 'zpl', name: 'renamed' });
    expect(response.statusCode).toBe(200);
    const stored = (await h.printers.findById(h.printerId))!;
    expect(stored.name).toBe('TCP receipt printer');
    expect('name' in stored.metadata).toBe(false);
    expect(stored.metadata['language']).toBe('zpl');
  });

  it('returns 404 for an unknown printer', async () => {
    const h = await build();
    const response = await app404(h);
    expect(response.statusCode).toBe(404);
  });

  it('refuses callers without printer:update', async () => {
    const h = await build('VIEWER');
    const response = await h.put({ language: 'zpl' });
    expect(response.statusCode).toBe(403);
    const stored = (await h.printers.findById(h.printerId))!;
    expect(stored.metadata['language']).toBe('escpos');
  });
});

async function app404(h: Harness) {
  return h.app.inject({
    method: 'PUT', url: '/printers/no-such-printer/metadata',
    headers: { authorization: `Bearer ${h.app.jwt.sign({ sub: 'operator', role: 'ADMIN' })}` },
    payload: { language: 'zpl' },
  });
}
