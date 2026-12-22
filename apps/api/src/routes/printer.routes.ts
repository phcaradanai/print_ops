import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isIP } from 'node:net';
import type { CreatePrinterService } from '../services/create-printer.service.js';
import type { UpdatePrinterMetadataService } from '../services/update-printer-metadata.service.js';
import type { GetPrinterStatusService } from '../services/get-printer-status.service.js';
import { evaluatePrinterReadiness, type PrinterRepositoryPort } from '@printerops/domain';
import {
  missingCupsServerMethods,
  probeDirectPrinter,
  type AdapterRegistry,
  type CupsPrinterAdapter,
  type CupsServerControlMethod,
  type DirectPrinterProbeInput,
} from '@printerops/adapters';
import { AppError, NotFoundError, ValidationError } from '@printerops/shared';
import {
  cupsAdminSettings,
  normalizeCupsAdminCredentials,
  normalizeCupsServer,
  type cupsServerSettings,
} from '../infra/cups-server-settings.js';
import { replyCupsFailure } from '../infra/http/cups-failure.js';
import { parseNetworkTargets } from '../services/network-printer-search.service.js';
import type { CupsPpdUpload, CupsProvisioningService, CupsQueueInput } from '../services/cups-provisioning.service.js';
import { requirePermission } from './v1/permission-guard.js';

/** Accept either explicit hosts or the CIDR/range input the scan form uses. */
function requestedHosts(body: { targets?: string; hosts?: string[] }): string[] {
  if (Array.isArray(body.hosts) && body.hosts.length > 0) return body.hosts;
  const targets = (body.targets ?? '').trim();
  if (!targets) throw new ValidationError('Enter IP addresses, a range or a host name to search');
  try {
    return parseNetworkTargets(targets);
  } catch (error) {
    // A single DNS name is a legitimate search target even though the IPv4
    // parser refuses it; anything else keeps the parser's message.
    if (/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/.test(targets)) return [targets];
    throw error;
  }
}

/**
 * Accept the address an operator pastes into the direct-printing check.
 *
 * The probe needs a bare host and an optional port. A pasted `host:9100` is
 * accepted (operators copy it from printer labels and CUPS URIs), while a full
 * device URI is rejected with instructions: probing a URI as if it were a host
 * would report a confusing "unreachable" for a perfectly good printer.
 */
function requestedDirectTarget(body: { host?: unknown; port?: unknown }): DirectPrinterProbeInput {
  const raw = typeof body.host === 'string' ? body.host.trim() : '';
  if (!raw) {
    throw new ValidationError('Enter the printer IP address or host name to check, such as 192.168.10.50');
  }
  if (raw.includes('://')) {
    throw new ValidationError('Enter the printer IP address or host name only, without socket:// or tcp://');
  }
  const bracketed = /^\[([0-9A-Fa-f:.]+)\](?::(\d{1,5}))?$/.exec(raw);
  const named = /^([A-Za-z0-9][A-Za-z0-9.-]{0,252})(?::(\d{1,5}))?$/.exec(raw);
  const bareIpv6 = isIP(raw) === 6 ? raw : undefined;
  const host = bareIpv6 ?? bracketed?.[1] ?? named?.[1];
  const embeddedPort = bracketed?.[2] ?? named?.[2];
  if (!host || (bracketed !== null && isIP(host) !== 6)) {
    throw new ValidationError('Enter the printer IP address or host name to check, such as 192.168.10.50');
  }
  const port = typeof body.port === 'number'
    ? body.port
    : embeddedPort === undefined ? undefined : Number(embeddedPort);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65_535)) {
    throw new ValidationError('Enter a TCP port between 1 and 65535');
  }
  return port === undefined ? { host } : { host, port };
}

/**
 * The queue body carries an optional uploaded PPD. It travels as base64 because
 * the request is JSON; the service receives the decoded bytes.
 */
type CupsQueueBody = Omit<CupsQueueInput, 'ppdFile'> & {
  ppdFile?: { fileName?: string; contentBase64?: string };
  adminUser?: string;
  adminPassword?: string;
};

/**
 * Decode a base64 PPD upload into the bytes CUPS must receive. Node's decoder
 * silently ignores characters it does not recognise, so a damaged transfer is
 * caught by requiring the canonical round trip instead of posting a corrupt
 * driver that only fails later inside the scheduler.
 */
function decodePpdUpload(
  upload: { fileName?: string; contentBase64?: string } | undefined,
): CupsPpdUpload | undefined {
  if (!upload) return undefined;
  const fileName = String(upload.fileName ?? '').trim();
  const contentBase64 = String(upload.contentBase64 ?? '').trim();
  if (!fileName || !contentBase64) {
    throw new AppError(
      'CUPS_PPD_INVALID',
      'The uploaded PPD file is empty. Choose the .ppd file from the printer driver package again.',
      422,
    );
  }
  const content = Buffer.from(contentBase64, 'base64');
  const canonical = content.toString('base64').replace(/=+$/, '');
  if (content.length === 0 || canonical !== contentBase64.replace(/=+$/, '')) {
    throw new AppError(
      'CUPS_PPD_INVALID',
      'The uploaded PPD could not be decoded. Choose the .ppd file again.',
      422,
    );
  }
  return { fileName, content };
}

export async function printerRoutes(
  app: FastifyInstance,
  deps: {
    printers: PrinterRepositoryPort;
    createPrinter: CreatePrinterService;
    updatePrinterMetadata: UpdatePrinterMetadataService;
    getPrinterStatus: GetPrinterStatusService;
    registry: AdapterRegistry;
    cups?: CupsPrinterAdapter;
    cupsSettings?: ReturnType<typeof cupsServerSettings>;
    cupsAdmin?: ReturnType<typeof cupsAdminSettings>;
    cupsProvisioning?: CupsProvisioningService;
    /**
     * Direct-printing probe. Defaults to the adapter implementation; injected
     * by tests so no real socket is opened.
     */
    probeDirect?: typeof probeDirectPrinter;
  }
): Promise<void> {
  // Previously guarded only by `app.authenticate` (any logged-in user, incl.
  // VIEWER, could create printers or fire test prints). Match the v1 routes'
  // permission model.
  const read = { onRequest: [requirePermission('printer:read')] };
  const create = { onRequest: [requirePermission('printer:create')] };
  const control = { onRequest: [requirePermission('printer:control')] };
  const update = { onRequest: [requirePermission('printer:update')] };

  /**
   * Resolve the CUPS adapter and prove the runtime build actually implements
   * the methods this route calls. A stale `@printerops/adapters/dist` makes
   * them undefined; calling one used to be caught by a bare `catch` and
   * reported as CUPS_UNREACHABLE, which hid a broken build behind a network
   * diagnosis.
   */
  function requireCups(
    methods: readonly CupsServerControlMethod[],
    req: FastifyRequest,
  ): CupsPrinterAdapter {
    if (!deps.cups) throw new NotFoundError('CUPS', 'local adapter');
    const missing = missingCupsServerMethods(deps.cups, methods);
    if (missing.length === 0) return deps.cups;
    req.log.error(
      { url: req.raw.url, missingMethods: missing },
      'CUPS adapter is missing required methods; the installed adapter build is stale',
    );
    throw new AppError(
      'CUPS_ADAPTER_CONTRACT_MISMATCH',
      `The installed CUPS adapter does not implement ${missing.join(', ')}. `
        + 'The @printerops/adapters build in this image is stale or incomplete; rebuild and redeploy the app image.',
      500,
      { missingMethods: missing, adapterName: (deps.cups as { adapterName?: string }).adapterName },
    );
  }

  app.get('/printers', read, async () => {
    return deps.printers.findAll();
  });

  app.post('/printers', create, async (req, reply) => {
    const actor = (req.user as { sub: string }).sub;
    const printer = await deps.createPrinter.execute(req.body as Parameters<typeof deps.createPrinter.execute>[0], actor);
    return reply.status(201).send(printer);
  });

  // Edit the metadata fields the print path depends on (native language and the
  // identification-probe opt-in). Discovery-owned keys are merged server-side,
  // so the body carries only what the operator is allowed to change.
  app.put<{ Body: { language?: 'zpl' | 'tspl' | 'escpos' | null; languageProbe?: boolean } }>(
    '/printers/:id/metadata',
    {
      onRequest: update.onRequest,
      schema: { body: {
        type: 'object', minProperties: 1, additionalProperties: false,
        properties: {
          language: { type: ['string', 'null'], enum: ['zpl', 'tspl', 'escpos', null] },
          languageProbe: { type: 'boolean' },
        },
      } },
    },
    async (req) => {
      const actorId = (req.user as { sub?: string }).sub ?? 'unknown';
      const { id } = req.params as { id: string };
      return deps.updatePrinterMetadata.execute(id, req.body, actorId);
    },
  );

  app.get('/printers/cups-server', read, async (req) => {
    return { server: requireCups(['getServer'], req).getServer() };
  });

  app.put<{ Body: { server: string } }>('/printers/cups-server', {
    onRequest: [requirePermission('printer:update')],
    schema: { body: {
      type: 'object', required: ['server'], properties: { server: { type: 'string', maxLength: 260 } },
    } },
  }, async (req, reply) => {
    const cups = requireCups(['getServer', 'setServer', 'assertServerReachable'], req);
    if (!deps.cupsSettings) throw new NotFoundError('CUPS', 'local adapter');
    // The requested server is the one that must be probed and saved; it is not
    // validated against the environment default or a previously saved value.
    const server = normalizeCupsServer(req.body.server);
    const context = { operation: 'PUT /printers/cups-server', endpoint: server };
    try {
      await cups.assertServerReachable(server);
    } catch (error) {
      // Keep the original exception: it is logged with structured diagnostics
      // and mapped to a status that matches its actual failure category.
      return replyCupsFailure(reply, req, error, context);
    }
    try {
      await deps.cupsSettings.save(server);
    } catch (error) {
      req.log.error(
        { operation: context.operation, endpoint: server, errorType: error instanceof Error ? error.name : typeof error },
        'unable to persist the CUPS server setting',
      );
      throw new AppError(
        'CUPS_SETTINGS_WRITE_FAILED',
        `Cannot save the CUPS server setting: ${error instanceof Error ? error.message : String(error)}`,
        500,
      );
    }
    cups.setServer(server);
    return { server };
  });

  app.get('/printers/cups-queues', read, async (req, reply) => {
    const cups = requireCups(['getServer', 'listPrinters', 'listQueueDevices'], req);
    const context = {
      operation: 'GET /printers/cups-queues',
      endpoint: cups.getServer() || 'local CUPS socket',
    };
    try {
      // A reachable CUPS with zero queues returns [] here: "no destinations
      // added" is the successful empty result of the query, not an outage.
      const [queues, printers, devices] = await Promise.all([
        cups.listPrinters(),
        deps.printers.findAll(),
        cups.listQueueDevices(),
      ]);
      const registered = new Set(printers.filter((printer) => printer.protocol === 'cups').map((printer) => printer.connectionUri));
      return queues.map((name) => ({
        name,
        registered: registered.has(`cups://${name}`),
        deviceUri: devices[name],
      }));
    } catch (error) {
      if (error instanceof AppError) throw error;
      return replyCupsFailure(reply, req, error, context);
    }
  });

  /**
   * Driver list an operator can choose from when adding a queue by address.
   * `lpinfo -m` runs against the configured CUPS server, so the result is the
   * scheduler's own driver set (for example the Epson TM PPD shipped in the
   * cups-epson image), not the app image's.
   */
  app.get<{ Querystring: { search?: string; limit?: string } }>('/printers/cups-ppds', read, async (req, reply) => {
    const cups = requireCups(['getServer', 'listPpds'], req);
    const context = {
      operation: 'GET /printers/cups-ppds',
      endpoint: cups.getServer() || 'local CUPS socket',
    };
    const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 128) : '';
    const requestedLimit = Number.parseInt(String(req.query.limit ?? ''), 10);
    const limit = Number.isFinite(requestedLimit) ? Math.min(200, Math.max(1, requestedLimit)) : 50;
    try {
      return { ppds: await cups.listPpds({ search, limit }) };
    } catch (error) {
      if (error instanceof AppError) throw error;
      return replyCupsFailure(reply, req, error, context);
    }
  });

  app.get('/printers/cups-admin', read, async () => {
    if (!deps.cupsAdmin) throw new NotFoundError('CUPS', 'local adapter');
    return deps.cupsAdmin.status();
  });

  /**
   * Prove the saved account against CUPS without changing anything.
   *
   * The dialog needs a way to answer "does this station's account still work?"
   * without a terminal: a deployment-managed account cannot be re-saved (the
   * PUT route refuses it), so a read-only check is the only way an operator can
   * tell a wrong password apart from a scheduler that is down.
   */
  app.post('/printers/cups-admin/verify', {
    onRequest: [requirePermission('printer:update')],
  }, async (req) => {
    if (!deps.cupsAdmin || !deps.cups) throw new NotFoundError('CUPS', 'local adapter');
    const cups = requireCups(['getServer', 'verifyAdminCredentials'], req);
    const credentials = await deps.cupsAdmin.read();
    if (!credentials) {
      return { configured: false, ok: false, reason: 'missing' as const };
    }
    const verification = await cups.verifyAdminCredentials(credentials);
    req.log.info(
      { operation: 'POST /printers/cups-admin/verify', endpoint: cups.getServer() || 'local CUPS socket',
        verified: verification.ok, httpStatus: verification.httpStatus,
        ...(verification.ok ? {} : { reason: verification.reason }) },
      'CUPS administrator account check',
    );
    return { configured: true, user: credentials.user, ...verification };
  });

  // Credentials let PrintOps manage the station's CUPS spooler itself, so an
  // operator never has to run lpadmin on the host.
  app.put<{ Body: { user: string; password: string } }>('/printers/cups-admin', {
    onRequest: [requirePermission('printer:update')],
    schema: { body: {
      type: 'object', required: ['user', 'password'], properties: {
        user: { type: 'string', maxLength: 64 }, password: { type: 'string', maxLength: 256 },
      },
    } },
  }, async (req) => {
    if (!deps.cupsAdmin || !deps.cups) throw new NotFoundError('CUPS', 'local adapter');
    // A station deployed with CUPS_ADMIN_USER owns its account in the stack, and
    // the CUPS container provisions exactly that user at start-up. Saving a
    // different one here would be silently ignored, so say so instead.
    const status = await deps.cupsAdmin.status();
    if (status.managed) {
      throw new AppError(
        'CUPS_ADMIN_MANAGED',
        `This station's CUPS administrator account (“${status.user ?? ''}”) is set by the deployment (CUPS_ADMIN_USER). Change it in the stack environment and redeploy; it cannot be changed from here.`,
        409,
      );
    }
    const cups = requireCups(['getServer', 'verifyAdminCredentials'], req);
    const credentials = normalizeCupsAdminCredentials(req.body);
    // CUPS protects queue management with the scheduler's administrator group.
    // Verify the account before saving it so a wrong password or a non-admin
    // user fails here with instructions, instead of surfacing as a 401 later
    // when the operator tries to add a printer.
    const verification = await cups.verifyAdminCredentials(credentials);
    if (!verification.ok && verification.reason === 'unauthorized') {
      req.log.warn(
        { operation: 'PUT /printers/cups-admin', endpoint: cups.getServer() || 'local CUPS socket',
          httpStatus: verification.httpStatus, message: verification.message },
        'CUPS rejected the administrator credentials',
      );
      throw new AppError(
        'CUPS_ADMIN_REQUIRED',
        `${verification.message}. On the CUPS host the user must exist and belong to the administrator group (lpadmin/@SYSTEM), then save the account again.`,
        403,
        { verified: false, httpStatus: verification.httpStatus, reason: verification.reason },
      );
    }
    await deps.cupsAdmin.save(credentials);
    deps.cups.setAdminCredentials(credentials);
    return {
      ...(await deps.cupsAdmin.status()),
      verified: verification.ok,
      ...(verification.ok ? {} : { verification: verification.reason, verificationMessage: verification.message }),
    };
  });

  app.delete('/printers/cups-admin', update, async () => {
    if (!deps.cupsAdmin || !deps.cups) throw new NotFoundError('CUPS', 'local adapter');
    const status = await deps.cupsAdmin.status();
    if (status.managed) {
      throw new AppError(
        'CUPS_ADMIN_MANAGED',
        `This station's CUPS administrator account (“${status.user ?? ''}”) is set by the deployment (CUPS_ADMIN_USER) and cannot be cleared here.`,
        409,
      );
    }
    await deps.cupsAdmin.clear();
    deps.cups.setAdminCredentials(undefined);
    return deps.cupsAdmin.status();
  });

  /** Probe candidate hosts for IPP printers CUPS has never seen. */
  app.post<{ Body: { targets?: string; hosts?: string[] } }>('/printers/cups-scan', {
    onRequest: [requirePermission('printer:read')],
    schema: { body: {
      type: 'object', properties: {
        targets: { type: 'string', maxLength: 4096 },
        hosts: { type: 'array', maxItems: 256, items: { type: 'string', maxLength: 260 } },
      },
    } },
  }, async (req) => {
    if (!deps.cupsProvisioning) throw new NotFoundError('CUPS', 'local adapter');
    return deps.cupsProvisioning.scan(requestedHosts(req.body));
  });

  /**
   * Check one printer address for direct printing without CUPS.
   *
   * This route deliberately needs no CUPS scheduler and no CUPS adapter: it
   * opens a raw TCP connection to the device itself, sends the non-printing
   * identification queries (`~HI`, `ESC @ + GS I`) and reports what answered.
   * That keeps the answer available on a Windows station as well as on a Linux
   * CUPS host.
   */
  app.post<{ Body: { host: string; port?: number } }>('/printers/direct-check', {
    onRequest: [requirePermission('printer:read')],
    schema: { body: {
      type: 'object', required: ['host'], properties: {
        host: { type: 'string', maxLength: 260 },
        port: { type: 'integer', minimum: 1, maximum: 65_535 },
      },
    } },
  }, async (req) => {
    const target = requestedDirectTarget(req.body);
    const probe = deps.probeDirect ?? probeDirectPrinter;
    return probe(target);
  });

  const adminCredentials = async (explicit?: { user?: string; password?: string }) => {
    if (explicit?.user && explicit.password) return normalizeCupsAdminCredentials(explicit);
    return deps.cupsAdmin ? deps.cupsAdmin.read() : undefined;
  };

  // Create the CUPS queue for a device and register it, in one call.
  app.post<{ Body: CupsQueueBody }>('/printers/cups-queues', {
    onRequest: [requirePermission('printer:create')],
    // A 2 MiB PPD becomes ~2.8 MB of base64 JSON, above Fastify's 1 MiB default;
    // the schema's 4,000,000-character ceiling keeps the payload bounded.
    bodyLimit: 4 * 1024 * 1024,
    schema: { body: {
      type: 'object', properties: {
        queue: { type: 'string', maxLength: 127 },
        host: { type: 'string', maxLength: 260 },
        deviceUri: { type: 'string', maxLength: 512 },
        ppdName: { type: 'string', maxLength: 256 },
        ppdFile: {
          type: 'object',
          required: ['fileName', 'contentBase64'],
          properties: {
            fileName: { type: 'string', maxLength: 128 },
            contentBase64: { type: 'string', maxLength: 4000000 },
          },
        },
        info: { type: 'string', maxLength: 127 },
        location: { type: 'string', maxLength: 127 },
        adminUser: { type: 'string', maxLength: 64 },
        adminPassword: { type: 'string', maxLength: 256 },
      },
    } },
  }, async (req, reply) => {
    if (!deps.cupsProvisioning) throw new NotFoundError('CUPS', 'local adapter');
    const credentials = await adminCredentials({ user: req.body.adminUser, password: req.body.adminPassword });
    try {
      const ppdFile = decodePpdUpload(req.body.ppdFile);
      const result = await deps.cupsProvisioning.createQueue({
        queue: req.body.queue,
        host: req.body.host,
        deviceUri: req.body.deviceUri,
        ppdName: req.body.ppdName,
        ...(ppdFile ? { ppdFile } : {}),
        info: req.body.info,
        location: req.body.location,
      }, (req.user as { sub: string }).sub, credentials);
      if (req.body.adminUser && req.body.adminPassword && deps.cupsAdmin && deps.cups) {
        // The request body carries adminUser/adminPassword; the validator expects user/password.
        const stored = normalizeCupsAdminCredentials({ user: req.body.adminUser, password: req.body.adminPassword });
        await deps.cupsAdmin.save(stored);
        deps.cups.setAdminCredentials(stored);
      }
      return reply.status(result.created ? 201 : 200).send(result);
    } catch (error) {
      if (error instanceof AppError) throw error;
      return replyCupsFailure(reply, req, error, {
        operation: 'POST /printers/cups-queues',
        endpoint: deps.cups?.getServer() || 'local CUPS socket',
      });
    }
  });

  // Register a queue that already exists in CUPS (created by a vendor tool).
  app.post<{ Params: { queue: string } }>('/printers/cups-queues/:queue', create, async (req, reply) => {
    const { queue } = req.params;
    const cups = requireCups(['getServer', 'listPrinters'], req);
    const actorId = (req.user as { sub: string }).sub;
    try {
      if (deps.cupsProvisioning) {
        const result = await deps.cupsProvisioning.registerQueue(queue, actorId);
        return reply.status(result.registered ? 201 : 200).send(result.printer);
      }
      if (!(await cups.listPrinters()).includes(queue)) throw new NotFoundError('CUPS queue', queue);
    } catch (error) {
      if (error instanceof AppError) throw error;
      return replyCupsFailure(reply, req, error, {
        operation: 'POST /printers/cups-queues/:queue',
        endpoint: cups.getServer() || 'local CUPS socket',
      });
    }
    const connectionUri = `cups://${queue}`;
    const existing = (await deps.printers.findAll()).find(
      (printer) => printer.protocol === 'cups' && printer.connectionUri === connectionUri,
    );
    if (existing) return existing;
    return reply.status(201).send(await deps.createPrinter.execute(
      { code: `CUPS_${queue}`, name: queue, protocol: 'cups', connectionUri, metadata: {} },
      actorId,
    ));
  });

  app.get('/printers/:id', read, async (req, reply) => {
    const { id } = req.params as { id: string };
    const printer = await deps.printers.findById(id);
    if (!printer) return reply.status(404).send({ error: 'Printer not found' });
    return printer;
  });

  app.get('/printers/:id/status', read, async (req) => {
    const { id } = req.params as { id: string };
    return deps.getPrinterStatus.execute(id);
  });

  app.post('/printers/:id/test-print', control, async (req, reply) => {
    const { id } = req.params as { id: string };
    const printer = await deps.printers.findById(id);
    if (!printer) throw new NotFoundError('Printer', id);

    // Keep the server-side physical-output gate aligned with the UI. Windows
    // USB queues may report UNKNOWN while WorkOffline=false; the shared policy
    // permits that with a warning, but still rejects explicit Offline, Error,
    // and Paused evidence. Adapter/device verification remains unchanged.
    const status = await deps.getPrinterStatus.execute(id);
    const readiness = evaluatePrinterReadiness({
      detected: status.detected,
      statusCode: status.code,
      rawStatus: status.rawStatus,
      rawState: status.rawState,
      workOffline: status.workOffline,
    });
    if (!readiness.ready) {
      return reply.status(409).send({
        error: 'PRINTER_NOT_READY',
        message: `Printer is not ready: ${readiness.blockedBy ?? 'explicit printer fault'}`,
        status,
      });
    }

    const adapter = deps.registry.getAdapterForPrinter(printer);
    // Raw transports (TCP 9100) must pick a native command language for the test
    // page from the printer's own identity; rendered jobs never need this.
    const result = await adapter.printTestPage(printer.connectionUri, printer.id, {
      printerName: printer.name,
      printerCode: printer.code,
      metadata: printer.metadata,
    });
    if (result.errorCode === 'PRINT_NOT_VERIFIABLE'
      && result.raw && typeof result.raw === 'object'
      && 'spoolerAccepted' in result.raw && result.raw.spoolerAccepted === true) {
      return reply.status(202).send(result);
    }
    // Command clients use HTTP status to decide whether the test was sent.
    // Preserve unverified delivery and preparation failures instead of reporting
    // a successful command merely because the adapter returned normally.
    if (!result.success) {
      return reply.status(result.errorCode === 'PAPER_PROFILE_REQUIRED' ? 422 : 502).send({
        ...result,
        error: result.errorCode ?? 'TEST_PRINT_FAILED',
        message: result.message ?? 'Test print failed',
      });
    }
    return result;
  });
}
