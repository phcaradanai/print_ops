import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type {
  AuditRepositoryPort,
  AuditAction,
  PaperProfile,
  PaperProfileRepositoryPort,
  PrinterPaperCalibrationRepositoryPort,
  PrinterRepositoryPort,
} from '@printerops/domain';
import { resolvePaperProfileGeometry, snapshotPaperProfileGeometry } from '@printerops/domain';
import { actor, requirePermission } from './permission-guard.js';
import type { CreatePrintJobService } from '../../services/create-print-job.service.js';
import type { ExecuteJobService } from '../../services/execute-job.service.js';
import { buildCalibrationSheet, calibrationSheetDiagnostics } from '../../services/calibration-sheet.service.js';

type RouteDeps = {
  calibrations: PrinterPaperCalibrationRepositoryPort;
  printers: PrinterRepositoryPort;
  papers: PaperProfileRepositoryPort;
  audit: AuditRepositoryPort;
  createJob?: CreatePrintJobService;
  executeJob?: ExecuteJobService;
};

function recordBody(request: FastifyRequest): Record<string, unknown> {
  return request.body && typeof request.body === 'object' && !Array.isArray(request.body)
    ? request.body as Record<string, unknown>
    : {};
}

function requiredId(value: unknown, field: string): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function integerOffset(value: unknown, field: string): string | undefined {
  if (!Number.isInteger(value) || Math.abs(value as number) > 10000) {
    return field + ' must be a signed whole number from -10000 to 10000';
  }
  return undefined;
}

async function resolvePrinter(
  body: Record<string, unknown>,
  printers: PrinterRepositoryPort,
): Promise<import('@printerops/domain').Printer | undefined> {
  const id = requiredId(body['printerId'], 'printerId');
  const code = requiredId(body['printerCode'], 'printerCode');
  return id ? printers.findById(id) : code ? printers.findByCode(code) : undefined;
}

async function resolvePaper(
  body: Record<string, unknown>,
  papers: PaperProfileRepositoryPort,
): Promise<PaperProfile | undefined> {
  const id = requiredId(body['paperProfileId'], 'paperProfileId');
  return id ? papers.findById(id) : undefined;
}

async function audit(
  deps: RouteDeps,
  request: FastifyRequest,
  action: AuditAction,
  resourceId: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  await deps.audit.create({
    traceId: 'calibration',
    action,
    actorId: actor(request),
    resourceType: 'printer_calibration',
    resourceId,
    metadata,
  });
}

export async function printerCalibrationRoutes(
  app: FastifyInstance,
  deps: RouteDeps,
): Promise<void> {
  app.get(
    '/printer-calibrations',
    { onRequest: [requirePermission('paper-profile:read')] },
    async (request) => {
      const query = request.query as {
        printerId?: string;
        paperProfileId?: string;
        dpi?: string;
      };
      const calibrations = await deps.calibrations.findAll({
        printerId: requiredId(query.printerId, 'printerId'),
        paperProfileId: requiredId(query.paperProfileId, 'paperProfileId'),
      });
      if (query.dpi === undefined) return calibrations;
      const dpi = Number(query.dpi);
      if (!Number.isInteger(dpi) || dpi <= 0) return [];
      return calibrations.filter((value) => value.dpi === dpi);
    },
  );

  app.get(
    '/printer-calibrations/:id',
    { onRequest: [requirePermission('paper-profile:read')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const calibration = await deps.calibrations.findById(id);
      if (!calibration) return reply.status(404).send({ error: 'Printer calibration not found' });
      return calibration;
    },
  );

  // ── Calibration sheet ────────────────────────────────────────────────
  // The sheet goes through the same renderer and transform as a real label, so
  // "the pattern is aligned but the label is not" cannot happen. `diagnostics`
  // explains what the page physically is, which is what makes a misprint
  // diagnosable instead of guesswork.

  app.get(
    '/printer-calibrations/:id/sheet',
    { onRequest: [requirePermission('paper-profile:read')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const calibration = await deps.calibrations.findById(id);
      if (!calibration) return reply.status(404).send({ error: 'Printer calibration not found' });
      const printer = await deps.printers.findById(calibration.printerId);
      if (!printer) return reply.status(404).send({ error: 'Printer not found' });
      const paper = await deps.papers.findById(calibration.paperProfileId);
      if (!paper) return reply.status(404).send({ error: 'Paper profile not found' });
      return buildCalibrationSheet({ printer, paperProfile: paper, calibration });
    },
  );

  app.post(
    '/printer-calibrations/preview-sheet',
    { onRequest: [requirePermission('printer:update')] },
    async (request, reply) => {
      const body = recordBody(request);
      const printerId = requiredId(body['printerId'], 'printerId');
      const paperProfileId = requiredId(body['paperProfileId'], 'paperProfileId');
      if (!printerId || !paperProfileId) {
        return reply.status(400).send({
          error: 'VALIDATION_ERROR',
          message: 'printerId and paperProfileId are required',
        });
      }
      const xOffsetDots = body['xOffsetDots'] ?? 0;
      const yOffsetDots = body['yOffsetDots'] ?? 0;
      const xIssue = integerOffset(xOffsetDots, 'xOffsetDots');
      const yIssue = integerOffset(yOffsetDots, 'yOffsetDots');
      if (xIssue || yIssue) {
        return reply.status(400).send({ error: 'VALIDATION_ERROR', message: xIssue ?? yIssue });
      }
      const printer = await deps.printers.findById(printerId);
      if (!printer) return reply.status(404).send({ error: 'Printer not found' });
      const paper = await deps.papers.findById(paperProfileId);
      if (!paper) return reply.status(404).send({ error: 'Paper profile not found' });
      // Preview never writes: it answers "what would this print?" for offsets
      // the operator is still tuning.
      return buildCalibrationSheet({
        printer,
        paperProfile: paper,
        calibration: { xOffsetDots: xOffsetDots as number, yOffsetDots: yOffsetDots as number },
      });
    },
  );

  app.get(
    '/printer-calibrations/diagnostics',
    { onRequest: [requirePermission('paper-profile:read')] },
    async (request, reply) => {
      const query = request.query as { printerId?: string; paperProfileId?: string };
      const printerId = requiredId(query.printerId, 'printerId');
      const paperProfileId = requiredId(query.paperProfileId, 'paperProfileId');
      if (!printerId || !paperProfileId) {
        return reply.status(400).send({
          error: 'VALIDATION_ERROR',
          message: 'printerId and paperProfileId query parameters are required',
        });
      }
      const printer = await deps.printers.findById(printerId);
      if (!printer) return reply.status(404).send({ error: 'Printer not found' });
      const paper = await deps.papers.findById(paperProfileId);
      if (!paper) return reply.status(404).send({ error: 'Paper profile not found' });
      // No stored calibration is a normal state, not an error: the panel shows
      // the geometry at zero offsets so the operator sees what they will tweak.
      const stored = await deps.calibrations.findByKey(printer.id, paper.id, paper.dpi);
      return calibrationSheetDiagnostics({
        printer,
        paperProfile: paper,
        calibration: stored
          ? { xOffsetDots: stored.xOffsetDots, yOffsetDots: stored.yOffsetDots }
          : undefined,
      });
    },
  );

  app.post(
    '/printer-calibrations',
    { onRequest: [requirePermission('printer:update')] },
    async (request, reply) => {
      const body = recordBody(request);
      const printerId = requiredId(body['printerId'], 'printerId');
      const paperProfileId = requiredId(body['paperProfileId'], 'paperProfileId');
      const dpi = body['dpi'];
      const xOffsetDots = body['xOffsetDots'];
      const yOffsetDots = body['yOffsetDots'];
      if (!printerId || !paperProfileId || !Number.isInteger(dpi) || (dpi as number) <= 0) {
        return reply.status(400).send({
          error: 'VALIDATION_ERROR',
          message: 'printerId, paperProfileId, and positive integer dpi are required',
        });
      }
      const xIssue = integerOffset(xOffsetDots, 'xOffsetDots');
      const yIssue = integerOffset(yOffsetDots, 'yOffsetDots');
      if (xIssue || yIssue) {
        return reply.status(400).send({ error: 'VALIDATION_ERROR', message: xIssue ?? yIssue });
      }
      const printer = await deps.printers.findById(printerId);
      if (!printer) return reply.status(404).send({ error: 'Printer not found' });
      const paper = await deps.papers.findById(paperProfileId);
      if (!paper) return reply.status(404).send({ error: 'Paper profile not found' });
      if (paper.dpi !== dpi) {
        return reply.status(400).send({
          error: 'VALIDATION_ERROR',
          message: 'dpi must match the selected paper profile DPI (' + paper.dpi + ')',
        });
      }
      const existing = await deps.calibrations.findByKey(printer.id, paper.id, dpi as number);
      if (existing) {
        return reply.status(409).send({
          error: 'CALIBRATION_EXISTS',
          message: 'A calibration already exists for this printer, paper profile, and DPI',
          calibration: existing,
        });
      }
      try {
        const created = await deps.calibrations.create({
          printerId: printer.id,
          paperProfileId: paper.id,
          dpi: dpi as number,
          xOffsetDots: xOffsetDots as number,
          yOffsetDots: yOffsetDots as number,
        });
        await audit(deps, request, 'printer_calibration.created', created.id, {
          printerId: printer.id,
          paperProfileId: paper.id,
          dpi,
          xOffsetDots,
          yOffsetDots,
        });
        return reply.status(201).send(created);
      } catch (error) {
        return reply.status(409).send({
          error: 'CALIBRATION_EXISTS',
          message: error instanceof Error ? error.message : 'Calibration could not be created',
        });
      }
    },
  );

  app.put(
    '/printer-calibrations/:id',
    { onRequest: [requirePermission('printer:update')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const current = await deps.calibrations.findById(id);
      if (!current) return reply.status(404).send({ error: 'Printer calibration not found' });
      const body = recordBody(request);
      if ('printerId' in body || 'paperProfileId' in body || 'dpi' in body) {
        return reply.status(400).send({
          error: 'VALIDATION_ERROR',
          message: 'printerId, paperProfileId, and dpi are immutable calibration key fields',
        });
      }
      const xOffsetDots = body['xOffsetDots'];
      const yOffsetDots = body['yOffsetDots'];
      const xIssue = integerOffset(xOffsetDots, 'xOffsetDots');
      const yIssue = integerOffset(yOffsetDots, 'yOffsetDots');
      if (xIssue || yIssue) {
        return reply.status(400).send({ error: 'VALIDATION_ERROR', message: xIssue ?? yIssue });
      }
      const updated = await deps.calibrations.update(id, {
        xOffsetDots: xOffsetDots as number,
        yOffsetDots: yOffsetDots as number,
      });
      await audit(deps, request, 'printer_calibration.updated', id, {
        xOffsetDots,
        yOffsetDots,
      });
      return updated;
    },
  );

  app.delete(
    '/printer-calibrations/:id',
    { onRequest: [requirePermission('printer:update')] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const current = await deps.calibrations.findById(id);
      if (!current) return reply.status(404).send({ error: 'Printer calibration not found' });
      await deps.calibrations.delete(id);
      await audit(deps, request, 'printer_calibration.deleted', id, {
        printerId: current.printerId,
        paperProfileId: current.paperProfileId,
        dpi: current.dpi,
      });
      return { deleted: true, id };
    },
  );

  app.post(
    '/printer-calibrations/test-print',
    { onRequest: [requirePermission('sandbox:send-test-print')] },
    async (request, reply) => {
      if (!deps.createJob || !deps.executeJob) {
        return reply.status(503).send({
          error: 'CALIBRATION_TEST_UNAVAILABLE',
          message: 'The in-process print executor is not configured',
        });
      }
      const body = recordBody(request);
      const printer = await resolvePrinter(body, deps.printers);
      if (!printer) return reply.status(404).send({ error: 'Printer not found' });
      const paper = await resolvePaper(body, deps.papers);
      if (!paper) return reply.status(404).send({ error: 'Paper profile not found' });
      const geometry = resolvePaperProfileGeometry(paper);
      const pageHeightMm = Math.max(
        paper.heightMm,
        geometry.layout.rowPitchMm + paper.marginTopMm + paper.marginBottomMm,
      );
      // Print the sheet with the offsets this printer actually has stored, so
      // what comes out of the printer is what a real job would produce.
      const stored = await deps.calibrations.findByKey(printer.id, paper.id, paper.dpi);
      const sheet = buildCalibrationSheet({
        printer,
        paperProfile: paper,
        calibration: stored
          ? { xOffsetDots: stored.xOffsetDots, yOffsetDots: stored.yOffsetDots }
          : undefined,
      });
      const job = await deps.createJob.execute({
        printerId: '',
        printerCode: printer.code,
        paperProfileId: paper.id,
        renderedPrintPayload: sheet.html,
        createdBy: actor(request),
        mimeType: 'text/html',
        copies: 1,
        duplex: false,
        colorMode: 'monochrome',
        metadata: {
          calibrationPattern: true,
          pageHeightMm,
          paperProfile: {
            paperProfileId: paper.id,
            widthMm: paper.widthMm,
            heightMm: paper.heightMm,
            gapMm: paper.gapMm ?? 0,
            marginTopMm: paper.marginTopMm,
            marginRightMm: paper.marginRightMm,
            marginBottomMm: paper.marginBottomMm,
            marginLeftMm: paper.marginLeftMm,
            orientation: paper.orientation,
            dpi: paper.dpi,
            // The sheet prints through the same transforms and policy as a real
            // job, so the 9100 raster path must receive them too.
            rotation: paper.rotation ?? 0,
            flipHorizontal: paper.flipHorizontal ?? false,
            flipVertical: paper.flipVertical ?? false,
            outputPolicy: paper.outputPolicy ?? 'actual',
            geometry: snapshotPaperProfileGeometry(paper),
          },
        },
      }, actor(request));
      const executed = await deps.executeJob.execute(job.id, actor(request));
      await audit(deps, request, 'printer_calibration.test_print', job.id, {
        printerId: printer.id,
        paperProfileId: paper.id,
        status: executed.status,
      });
      return reply.status(201).send({
        jobId: executed.id,
        status: executed.status,
        printerCode: printer.code,
        paperProfileId: paper.id,
      });
    },
  );
}
