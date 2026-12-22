/**
 * HTTP surface for the guided physical acceptance workflow.
 *
 * The route handlers are deliberately thin: they validate the wire shape, hand
 * the request to `PrintAcceptanceService`, and translate domain errors into the
 * same `{ error, message }` envelope the rest of v1 uses. The service owns the
 * in-memory session table and the audit trail.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type {
  AuditRepositoryPort,
  PaperProfileRepositoryPort,
  PrinterPaperCalibrationRepositoryPort,
  PrinterRepositoryPort,
} from '@printerops/domain';
import { AppError, type LabelOutputPolicy } from '@printerops/shared';
import { actor, requirePermission } from './permission-guard.js';
import {
  PrintAcceptanceService,
  type AcceptanceMeasurementInput,
} from '../../services/print-acceptance.service.js';

type RouteDeps = {
  printers: PrinterRepositoryPort;
  papers: PaperProfileRepositoryPort;
  calibrations: PrinterPaperCalibrationRepositoryPort;
  audit: AuditRepositoryPort;
};

const POLICIES: readonly LabelOutputPolicy[] = ['actual', 'rotate-media', 'fit', 'crop'];

function recordBody(request: FastifyRequest): Record<string, unknown> {
  return request.body && typeof request.body === 'object' && !Array.isArray(request.body)
    ? request.body as Record<string, unknown>
    : {};
}

function requiredId(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function invalid(reply: FastifyReply, message: string) {
  return reply.status(400).send({ error: 'VALIDATION_ERROR', message });
}

/** Domain errors keep their status; anything else is a real 500 and must surface. */
function failure(reply: FastifyReply, error: unknown) {
  if (error instanceof AppError) {
    return reply.status(error.statusCode).send({
      error: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    });
  }
  throw error;
}

/** Validates one measurement payload; returns the message describing the first problem. */
function parseMeasurements(value: unknown): { measurements: AcceptanceMeasurementInput[] } | { error: string } {
  if (!Array.isArray(value) || value.length === 0) {
    return { error: 'measurements must be a non-empty array' };
  }
  const measurements: AcceptanceMeasurementInput[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { error: 'each measurement must be an object' };
    }
    const entry = raw as Record<string, unknown>;
    const id = requiredId(entry['id']);
    if (!id) return { error: 'each measurement needs an id' };
    const measuredXMm = finiteNumber(entry['measuredXMm']);
    const measuredYMm = finiteNumber(entry['measuredYMm']);
    if (measuredXMm === undefined || measuredYMm === undefined) {
      return { error: `measurement '${id}' needs finite measuredXMm and measuredYMm` };
    }
    const measuredWidthMm = entry['measuredWidthMm'] === undefined
      ? undefined
      : finiteNumber(entry['measuredWidthMm']);
    const measuredHeightMm = entry['measuredHeightMm'] === undefined
      ? undefined
      : finiteNumber(entry['measuredHeightMm']);
    if ((entry['measuredWidthMm'] !== undefined && measuredWidthMm === undefined)
      || (entry['measuredHeightMm'] !== undefined && measuredHeightMm === undefined)) {
      return { error: `measurement '${id}' has a non-numeric size` };
    }
    measurements.push({
      id,
      measuredXMm,
      measuredYMm,
      ...(measuredWidthMm !== undefined ? { measuredWidthMm } : {}),
      ...(measuredHeightMm !== undefined ? { measuredHeightMm } : {}),
    });
  }
  return { measurements };
}

export async function printAcceptanceRoutes(
  app: FastifyInstance,
  deps: RouteDeps,
): Promise<void> {
  const service = new PrintAcceptanceService(deps);

  // ── Open a session ──────────────────────────────────────────────────
  // `printer:update` because the endpoint produces a document meant to be
  // printed on a physical device and opens a verifiable acceptance round.
  app.post(
    '/print-acceptance/sessions',
    { onRequest: [requirePermission('printer:update')] },
    async (request, reply) => {
      const body = recordBody(request);
      const printerId = requiredId(body['printerId']);
      const paperProfileId = requiredId(body['paperProfileId']);
      const dpi = body['dpi'];
      if (!printerId || !paperProfileId || !Number.isInteger(dpi) || (dpi as number) <= 0) {
        return invalid(reply, 'printerId, paperProfileId, and a positive integer dpi are required');
      }
      const rawPolicy = body['policy'];
      if (rawPolicy !== undefined
        && (typeof rawPolicy !== 'string' || !POLICIES.includes(rawPolicy as LabelOutputPolicy))) {
        return invalid(reply, 'policy must be one of ' + POLICIES.join(', '));
      }
      try {
        const view = await service.create({
          printerId,
          paperProfileId,
          dpi: dpi as number,
          ...(rawPolicy !== undefined ? { policy: rawPolicy as LabelOutputPolicy } : {}),
          actorId: actor(request),
        });
        return reply.status(201).send(view);
      } catch (error) {
        return failure(reply, error);
      }
    },
  );

  // ── Record measurements ─────────────────────────────────────────────
  app.post(
    '/print-acceptance/sessions/:id/measurements',
    { onRequest: [requirePermission('printer:update')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = recordBody(request);
      const parsed = parseMeasurements(body['measurements']);
      if ('error' in parsed) return invalid(reply, parsed.error);
      try {
        const result = await service.measure(id, parsed.measurements, actor(request));
        return reply.send(result);
      } catch (error) {
        return failure(reply, error);
      }
    },
  );

  // ── Read a session ──────────────────────────────────────────────────
  // Includes the sheet HTML so the operator can reprint it after a reload
  // without opening a second round.
  app.get(
    '/print-acceptance/sessions/:id',
    { onRequest: [requirePermission('paper-profile:read')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return reply.send(service.get(id));
      } catch (error) {
        return failure(reply, error);
      }
    },
  );
}
