import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerResponse } from 'node:http';
import type { AnyDomainEvent } from '@printerops/domain';
import type { InMemoryEventBus } from '../../infra/eventbus/in-memory-eventbus.js';

export interface LiveEventPayload {
  eventId: string;
  eventType: AnyDomainEvent['eventType'];
  occurredAt: string;
  [key: string]: unknown;
}

const HEARTBEAT_INTERVAL_MS = 25_000;

/**
 * Project a domain event down to safe, redacted operational fields for live UI
 * updates. Never emits audit details, print payloads, secrets, or tokens.
 */
export function toSafeLiveEvent(event: AnyDomainEvent): LiveEventPayload | null {
  const base = {
    eventId: event.eventId,
    eventType: event.eventType,
    occurredAt: event.occurredAt.toISOString(),
  };

  switch (event.eventType) {
    case 'PrinterRegistered':
      return { ...base, printerId: event.printerId, printerName: event.printerName };
    case 'PrinterStatusObserved':
      return {
        ...base,
        printerId: event.printerId,
        printerCode: event.printerCode,
        statusCode: event.statusCode,
        detected: event.detected,
        workOffline: event.workOffline,
        rawState: event.rawState,
      };
    case 'JobAccepted':
      return {
        ...base,
        jobId: event.jobId,
        printerId: event.printerId,
        requestId: event.requestId,
        sourceSystem: event.sourceSystem,
      };
    case 'JobCreated':
      return { ...base, jobId: event.jobId, printerId: event.printerId };
    case 'JobValidated':
      return { ...base, jobId: event.jobId, validationMs: event.validationMs };
    case 'JobQueued':
      return { ...base, jobId: event.jobId, printerId: event.printerId };
    case 'JobDispatched':
      return { ...base, jobId: event.jobId, runnerId: event.runnerId, printerId: event.printerId };
    case 'JobStarted':
      return { ...base, jobId: event.jobId, runnerId: event.runnerId, printerId: event.printerId };
    case 'JobPrinting':
      return { ...base, jobId: event.jobId, runnerId: event.runnerId, adapterName: event.adapterName };
    case 'JobSucceeded':
      return { ...base, jobId: event.jobId, durationMs: event.durationMs };
    case 'JobFailed':
      return { ...base, jobId: event.jobId, errorCode: event.errorCode, errorMessage: event.errorMessage };
    case 'JobTimedOut':
      return { ...base, jobId: event.jobId };
    case 'JobCancelled':
      return { ...base, jobId: event.jobId };
    case 'JobDuplicateReturned':
      return {
        ...base,
        existingJobId: event.existingJobId,
        requestId: event.requestId,
        sourceSystem: event.sourceSystem,
      };
    case 'PrintJobTerminal':
      return {
        ...base,
        jobId: event.jobId,
        status: event.status,
        requestId: event.requestId,
        sourceSystem: event.sourceSystem,
        printerCode: event.printerCode,
        printerId: event.printerId,
        runnerId: event.runnerId,
        errorCode: event.errorCode,
        errorMessage: event.errorMessage,
        finishedAt: event.finishedAt?.toISOString(),
      };
    case 'RunnerRegistered':
      return { ...base, runnerId: event.runnerId, runnerName: event.runnerName };
    case 'RunnerHeartbeatReceived':
      return { ...base, runnerId: event.runnerId };
    case 'RunnerTerminated':
      return { ...base, runnerId: event.runnerId, runnerName: event.runnerName };
    case 'RunnerDeleted':
      return { ...base, runnerId: event.runnerId, runnerName: event.runnerName };
    case 'AuditRecorded':
    case 'PermissionDenied':
    case 'TraceRecorded':
    default:
      return null;
  }
}

function resolveCorsHeader(
  origin: string | undefined,
  corsOrigin: boolean | string[] | undefined,
): string | undefined {
  if (!origin) return undefined;
  if (corsOrigin === true || corsOrigin === undefined) return origin;
  if (Array.isArray(corsOrigin) && corsOrigin.includes(origin)) return origin;
  return undefined;
}

export async function v1EventsRoutes(
  app: FastifyInstance,
  deps: {
    eventBus: InMemoryEventBus;
    apiKeyHook: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    corsOrigin?: boolean | string[];
  },
): Promise<void> {
  const activeStreams = new Set<ServerResponse>();

  app.addHook('onClose', async () => {
    for (const res of [...activeStreams]) {
      try {
        res.end();
      } catch {
        // ignore teardown errors on closed sockets
      }
    }
    activeStreams.clear();
  });

  app.get('/events/stream', async (req, reply) => {
    // Authenticate via Bearer JWT or valid service X-Api-Key header.
    const hasAuthHeader = typeof req.headers.authorization === 'string' && req.headers.authorization.trim() !== '';
    const hasApiKey = typeof req.headers['x-api-key'] === 'string' && req.headers['x-api-key'].trim() !== '';
    if (hasAuthHeader) {
      try {
        await req.jwtVerify();
      } catch (err) {
        return reply.send(err);
      }
      const user = req.user as { kind?: string } | undefined;
      if (user?.kind === 'runner') {
        return reply.status(403).send({ error: 'Runner credentials cannot subscribe to operator event streams' });
      }
    } else if (hasApiKey) {
      await deps.apiKeyHook(req, reply);
      if (reply.sent) return;
    } else {
      return reply.status(401).send({ error: 'Authentication required' });
    }

    reply.hijack();
    const res = reply.raw;
    activeStreams.add(res);

    const headers: Record<string, string> = {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    };
    const allowedOrigin = resolveCorsHeader(req.headers.origin, deps.corsOrigin);
    if (allowedOrigin) {
      headers['Access-Control-Allow-Origin'] = allowedOrigin;
      headers['Vary'] = 'Origin';
    }

    res.writeHead(200, headers);
    res.write(`event: connected\ndata: ${JSON.stringify({ connectedAt: new Date().toISOString(), mode: 'sse' })}\n\n`);

    const unsubscribe = deps.eventBus.subscribeAll((event) => {
      if (res.writableEnded) return;
      const safe = toSafeLiveEvent(event);
      if (!safe) return;
      res.write(`id: ${safe.eventId}\nevent: ${safe.eventType}\ndata: ${JSON.stringify(safe)}\n\n`);
    });

    const pingTimer = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, HEARTBEAT_INTERVAL_MS);
    pingTimer.unref?.();

    const cleanup = () => {
      unsubscribe();
      clearInterval(pingTimer);
      activeStreams.delete(res);
    };

    req.raw.on('close', cleanup);
    res.on('close', cleanup);
  });
}
