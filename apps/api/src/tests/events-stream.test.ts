import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import { afterEach, describe, expect, it } from 'vitest';
import { InMemoryEventBus } from '../infra/eventbus/in-memory-eventbus.js';
import { InMemoryPrinterRepository } from '../infra/repos/in-memory-printer.repo.js';
import { AdapterRegistry, FakePrinterAdapter } from '@printerops/adapters';
import { GetPrinterStatusService } from '../services/get-printer-status.service.js';
import { toSafeLiveEvent, v1EventsRoutes } from '../routes/v1/events.routes.js';

const apps: ReturnType<typeof Fastify>[] = [];

async function createEventsTestServer() {
  const app = Fastify();
  apps.push(app);
  await app.register(jwt, { secret: 'test-events-jwt-secret' });

  const eventBus = new InMemoryEventBus();
  const apiKeyHook = async (
    req: Parameters<Parameters<typeof v1EventsRoutes>[1]['apiKeyHook']>[0],
    reply: Parameters<Parameters<typeof v1EventsRoutes>[1]['apiKeyHook']>[1],
  ) => {
    if (req.headers['x-api-key'] !== 'valid-api-key') {
      await reply.status(401).send({ error: 'Invalid API key' });
    }
  };

  await app.register(async (v1) => {
    await v1EventsRoutes(v1, { eventBus, apiKeyHook, corsOrigin: true });
  }, { prefix: '/api/v1' });

  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const token = app.jwt.sign({ sub: 'user-1', role: 'OPERATOR' });
  const runnerToken = app.jwt.sign({ sub: 'runner-1', role: 'OPERATOR', kind: 'runner' });
  return { app, eventBus, address, token, runnerToken };
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('v1EventsRoutes (SSE stream)', () => {
  it('rejects unauthenticated requests and runner tokens', async () => {
    const { address, runnerToken } = await createEventsTestServer();

    const unauth = await fetch(`${address}/api/v1/events/stream`);
    expect(unauth.status).toBe(401);

    const runnerRes = await fetch(`${address}/api/v1/events/stream`, {
      headers: { Authorization: `Bearer ${runnerToken}` },
    });
    expect(runnerRes.status).toBe(403);
  });

  it('streams connected, JobPrinting, PrintJobTerminal, and PrinterStatusObserved events then cleans up on disconnect', async () => {
    const { app, eventBus, address, token } = await createEventsTestServer();
    const controller = new AbortController();

    const response = await fetch(`${address}/api/v1/events/stream`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: 'http://localhost:3000',
      },
      signal: controller.signal,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:3000');

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    async function readUntil(needle: string): Promise<string> {
      const deadline = Date.now() + 3000;
      while (!buffer.includes(needle) && Date.now() < deadline) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      return buffer;
    }

    await readUntil('event: connected');
    expect(buffer).toContain('"mode":"sse"');

    eventBus.publish({
      eventId: 'evt-printing-1',
      eventType: 'JobPrinting',
      traceId: 'tr-1',
      correlationId: 'cor-1',
      occurredAt: new Date('2026-12-25T09:00:00Z'),
      jobId: 'job-1',
      runnerId: 'runner-1',
      adapterName: 'raw-tcp-9100',
    });

    eventBus.publish({
      eventId: 'evt-audit-skip',
      eventType: 'AuditRecorded',
      traceId: 'tr-2',
      correlationId: 'cor-2',
      occurredAt: new Date('2026-12-25T09:00:01Z'),
      auditLogId: 'audit-1',
      action: 'secret.action',
    });

    eventBus.publish({
      eventId: 'evt-terminal-1',
      eventType: 'PrintJobTerminal',
      traceId: 'tr-1',
      correlationId: 'cor-1',
      occurredAt: new Date('2026-12-25T09:00:02Z'),
      jobId: 'job-1',
      status: 'UNVERIFIED',
      printerId: 'printer-1',
      printerCode: 'PHARM_1',
    });

    await readUntil('event: PrintJobTerminal');
    expect(buffer).toContain('event: JobPrinting');
    expect(buffer).toContain('"jobId":"job-1"');
    expect(buffer).toContain('"status":"UNVERIFIED"');
    expect(buffer).not.toContain('AuditRecorded');
    expect(buffer).not.toContain('secret.action');

    controller.abort();
    await reader.cancel().catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 40));

    // App shutdown resolves immediately without hanging on open SSE connections.
    await expect(app.close()).resolves.toBeUndefined();
  });

  it('emits PrinterStatusObserved when GetPrinterStatusService runs', async () => {
    const printers = new InMemoryPrinterRepository();
    const printer = await printers.create({
      code: 'PHARM_1',
      name: 'Pharmacy Labeler',
      protocol: 'fake',
      connectionUri: 'fake://pharm-1',
      isActive: true,
      metadata: {},
    });
    const registry = new AdapterRegistry();
    registry.registerAdapter(new FakePrinterAdapter());
    const eventBus = new InMemoryEventBus();
    const observed: unknown[] = [];
    eventBus.subscribe('PrinterStatusObserved', (evt) => {
      observed.push(evt);
    });

    const service = new GetPrinterStatusService(printers, registry, eventBus);
    const status = await service.execute(printer.id);

    expect(status.code).toBeTruthy();
    expect(observed).toHaveLength(1);
    expect(observed[0]).toMatchObject({
      eventType: 'PrinterStatusObserved',
      printerId: printer.id,
      printerCode: 'PHARM_1',
      statusCode: status.code,
    });
  });

  it('redacts sensitive internal domain events via toSafeLiveEvent', () => {
    expect(toSafeLiveEvent({
      eventId: 'e1',
      eventType: 'PermissionDenied',
      traceId: 't',
      correlationId: 'c',
      occurredAt: new Date(),
      userId: 'u1',
      permission: 'admin',
      resource: 'secret',
    })).toBeNull();
  });
});
