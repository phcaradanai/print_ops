import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import os from 'node:os';
import { cupsAdminSettings, cupsServerSettings } from './infra/cups-server-settings.js';
import { InMemoryPrinterRepository } from './infra/repos/in-memory-printer.repo.js';
import { InMemoryJobRepository } from './infra/repos/in-memory-job.repo.js';
import { InMemoryTraceRepository } from './infra/repos/in-memory-trace.repo.js';
import { InMemoryRunnerRepository } from './infra/repos/in-memory-runner.repo.js';
import { InMemoryAuditRepository } from './infra/repos/in-memory-audit.repo.js';
import { InMemoryUserRepository } from './infra/repos/in-memory-user.repo.js';
import { InMemoryServiceAccountRepository } from './infra/repos/in-memory-service-account.repo.js';
import { InMemoryDiscoveredPrinterRepository } from './infra/repos/in-memory-discovered-printer.repo.js';
import { InMemoryPrintTemplateRepository } from './infra/repos/in-memory-template.repo.js';
import { InMemoryPaperProfileRepository } from './infra/repos/in-memory-paper-profile.repo.js';
import { InMemoryPrinterTemplateBindingRepository } from './infra/repos/in-memory-template-binding.repo.js';
import { InMemoryWebhookEndpointRepository, InMemoryWebhookRoutePolicyRepository } from './infra/repos/in-memory-webhook.repo.js';
import { InMemoryImportedDesignRepository } from './infra/repos/in-memory-imported-design.repo.js';
import { InMemoryIntakeAttemptRepository } from './infra/repos/in-memory-intake-attempt.repo.js';
import { InMemoryWebhookCallbackAttemptRepository } from './infra/repos/in-memory-webhook-callback-attempt.repo.js';
import { InMemoryPrinterPaperCalibrationRepository } from './infra/repos/in-memory-printer-paper-calibration.repo.js';
import { InMemoryOtaUpdateStateRepository } from './infra/repos/in-memory-ota-state.repo.js';

import { SqlitePrinterRepository } from './infra/repos/sqlite/sqlite-printer.repo.js';
import { SqliteJobRepository } from './infra/repos/sqlite/sqlite-job.repo.js';
import { SqliteTraceRepository } from './infra/repos/sqlite/sqlite-trace.repo.js';
import { SqliteRunnerRepository } from './infra/repos/sqlite/sqlite-runner.repo.js';
import { SqliteAuditRepository } from './infra/repos/sqlite/sqlite-audit.repo.js';
import { SqliteUserRepository } from './infra/repos/sqlite/sqlite-user.repo.js';
import { SqliteServiceAccountRepository } from './infra/repos/sqlite/sqlite-service-account.repo.js';
import { SqliteDiscoveredPrinterRepository } from './infra/repos/sqlite/sqlite-discovered-printer.repo.js';
import { SqlitePrintTemplateRepository } from './infra/repos/sqlite/sqlite-template.repo.js';
import { SqlitePaperProfileRepository } from './infra/repos/sqlite/sqlite-paper-profile.repo.js';
import { SqlitePrinterTemplateBindingRepository } from './infra/repos/sqlite/sqlite-printer-template-binding.repo.js';
import { SqliteLocationPrinterBindingRepository } from './infra/repos/sqlite/sqlite-location-printer-binding.repo.js';
import { InMemoryLocationPrinterBindingRepository } from './infra/repos/in-memory-location-printer-binding.repo.js';
import { LocationPrinterService } from './services/location-printer.service.js';
import { v1LocationBindingRoutes } from './routes/v1/location-bindings.routes.js';
import { SqliteWebhookEndpointRepository } from './infra/repos/sqlite/sqlite-webhook-endpoint.repo.js';
import { SqliteWebhookRoutePolicyRepository } from './infra/repos/sqlite/sqlite-webhook-route-policy.repo.js';
import { SqliteImportedDesignRepository } from './infra/repos/sqlite/sqlite-imported-design.repo.js';
import { SqlitePrinterPaperCalibrationRepository } from './infra/repos/sqlite/sqlite-printer-paper-calibration.repo.js';
import { SqliteOtaUpdateStateRepository } from './infra/repos/sqlite/sqlite-ota-state.repo.js';
import {
  InMemoryDeviceRegistryRepository,
  InMemoryEnrollmentTokenRepository,
  InMemoryControlCommandRepository,
  InMemoryReleaseCatalogRepository,
  InMemoryControlAuditRepository,
} from './infra/repos/in-memory-control.repo.js';
import {
  SqliteDeviceRegistryRepository,
  SqliteEnrollmentTokenRepository,
  SqliteControlCommandRepository,
  SqliteReleaseCatalogRepository,
  SqliteControlAuditRepository,
} from './infra/repos/sqlite/sqlite-control.repo.js';

import { InMemoryEventBus } from './infra/eventbus/in-memory-eventbus.js';
import { InMemoryJobQueue } from './infra/queue/in-memory-queue.js';
import { InMemoryExportAdapter } from './infra/export/in-memory-export.adapter.js';
import { RbacPermissionPolicy } from './infra/permission/rbac-permission.policy.js';
import { buildApiKeyAuth, hashApiKey, apiKeyPrefix } from './infra/middleware/api-key.js';
import { registerApiErrorHandler } from './infra/http/error-handler.js';
import { createSpaStaticServer } from './infra/http/static-assets.js';
import { SimpleTemplateRenderer } from './infra/template/simple-template-renderer.js';

import { AdapterRegistry, FakePrinterAdapter, WindowsSpoolerAdapter, CupsPrinterAdapter, RawTcp9100Adapter } from '@printerops/adapters';
import type { ControlCommandEnvelope, ControlOtaTransitionEvent, DeviceHeartbeatPayload } from '@printerops/domain';
import { generateId, ValidationError } from '@printerops/shared';

import { CreatePrinterService } from './services/create-printer.service.js';
import { UpdatePrinterMetadataService } from './services/update-printer-metadata.service.js';
import { CupsProvisioningService } from './services/cups-provisioning.service.js';
import { GetPrinterStatusService } from './services/get-printer-status.service.js';
import { CreatePrintJobService } from './services/create-print-job.service.js';
import { AcceptExternalJobService } from './services/accept-external-job.service.js';
import { CancelJobService } from './services/cancel-job.service.js';
import { ExecuteJobService } from './services/execute-job.service.js';
import { RegisterRunnerService } from './services/register-runner.service.js';
import { RunnerHeartbeatService } from './services/runner-heartbeat.service.js';
import { RunnerLifecycleService } from './services/runner-lifecycle.service.js';
import { ExportJobsService } from './services/export-jobs.service.js';
import { CheckPermissionService } from './services/check-permission.service.js';
import { SyncPrinterDiscoveryService } from './services/sync-printer-discovery.service.js';
import { ReconcileDiscoveredPrintersService } from './services/reconcile-discovered-printers.service.js';
import { RegisterDiscoveredPrinterService } from './services/register-discovered-printer.service.js';
import { DynamicIntakeService } from './services/dynamic-intake.service.js';
import { ResolvePrinterBindingService } from './services/resolve-printer-binding.service.js';
import { DynamicPrintService } from './services/dynamic-print.service.js';
import { ImportPaperProfileService } from './services/import-paper-profile.service.js';
import { ControlContentSyncService } from './services/control-content-sync.service.js';
import { getLocalControlDeviceInfo, LOCAL_CONTROL_CAPABILITIES } from './services/control-device-info.service.js';
import { SandboxService } from './services/sandbox.service.js';
import { PrinterConnectivityService } from './services/printer-connectivity.service.js';

import { authRoutes } from './routes/auth.routes.js';
import { printerRoutes } from './routes/printer.routes.js';
import { jobRoutes } from './routes/job.routes.js';
import { runnerRoutes } from './routes/runner.routes.js';
import { auditRoutes } from './routes/audit.routes.js';
import { exportRoutes } from './routes/export.routes.js';
import { v1PrintJobRoutes } from './routes/v1/print-jobs.routes.js';
import { v1PrinterPrintRoutes } from './routes/v1/printer-print.routes.js';
import { v1PrinterRoutes } from './routes/v1/printers.routes.js';
import { v1EventsRoutes } from './routes/v1/events.routes.js';
import { v1ExportRoutes } from './routes/v1/exports.routes.js';
import { v1RunnerPrinterRoutes } from './routes/v1/runner-printers.routes.js';
import { v1NetworkPrinterSearchRoutes } from './routes/v1/network-printer-search.routes.js';
import { NetworkPrinterSearchService } from './services/network-printer-search.service.js';
import { InMemoryNetworkPrinterSearchRepository } from './infra/repos/in-memory-network-printer-search.repo.js';
import { SqliteNetworkPrinterSearchRepository } from './infra/repos/sqlite/sqlite-network-printer-search.repo.js';
import { v1RunnerJobRoutes } from './routes/v1/runner-jobs.routes.js';
import { templateRoutes } from './routes/v1/template.routes.js';
import { webhookRoutes } from './routes/v1/webhook.routes.js';
import { v1UserRoutes } from './routes/v1/users.routes.js';
import { WebhookCallbackService, type NatsPublisher } from './services/webhook-callback.service.js';
import { InMemoryCallbackDeliveryRepository } from './infra/repos/in-memory-callback-delivery.repo.js';
import { SqliteCallbackDeliveryRepository } from './infra/repos/sqlite/sqlite-callback-delivery.repo.js';
import {
  ResultCallbackDispatcher,
  type CallbackHttpSender,
  type CallbackNatsSender,
} from './services/result-callback-dispatcher.js';
import { retryPolicyFromEnv } from './services/callback-retry-policy.js';
import { paperProfileImportRoutes } from './routes/v1/paper-profile-imports.routes.js';
import { sandboxRoutes } from './routes/v1/sandbox.routes.js';
import { printerCalibrationRoutes } from './routes/v1/printer-calibration.routes.js';
import { printAcceptanceRoutes } from './routes/v1/print-acceptance.routes.js';
import { printIntakeConfigFromEnv, type PrintIntakeConfig } from './infra/nats/print-intake.js';
import {
  NatsConnectionManager,
  type NatsRuntimeStatus,
} from './infra/nats/nats-connection-manager.js';
import {
  DEFAULT_NATS_SETTINGS,
  createNatsSettingsStore,
  natsSettingsFromConfig,
  printIntakeConfigFromSettings,
  validateNatsSettings,
} from './infra/nats/nats-settings.js';
import {
  controlPlaneTransportConfigFromEnv,
  startControlPlaneTransport,
  type ControlPlaneTransport,
} from './infra/nats/control-plane-transport.js';
import { v1PrintFlowRoutes } from './routes/v1/print-flow.routes.js';
import { join, dirname } from 'node:path';
import { initDatabase, getDb, probeDatabase } from './infra/db/sqlite.js';
import { pruneOldRecords, retentionArchiveDirFromEnv, retentionDaysFromEnv, retentionMaxRowsFromEnv } from './infra/db/retention.js';
import { ReprintJobService } from './services/reprint-job.service.js';
import { JobPreviewService } from './services/job-preview.service.js';
import { IntakeOutcomeCallbackService } from './services/intake-outcome-callback.service.js';
import { runtimeArchitectureFromEnv } from './infra/runtime-architecture.js';
import { hashPassword } from './infra/auth/password.js';
import { serviceAccountRoutes } from './routes/v1/service-accounts.routes.js';
import { databaseBackupRoutes } from './routes/v1/database-backup.routes.js';
import { readinessRoutes } from './routes/v1/readiness.routes.js';
import { otaRoutes } from './routes/v1/ota.routes.js';
import { emitPrintJobTerminal } from './services/emit-terminal-event.js';
import { LocalPrintScheduler } from './services/local-print-scheduler.js';
import { OtaUpdateService, otaConfigFromEnv } from './services/ota-update.service.js';
import { PrintAdmissionGate } from './services/print-admission-gate.js';
import { FileOtaArtifactStateStore } from './services/ota-artifact-state.js';
import { ExternalUpdaterInstaller, externalUpdaterConfigured, type ExternalUpdaterConfig } from './services/external-updater-installer.js';
import { FileOtaPolicyStateStore, OtaUpdatePolicyWorker } from './services/ota-update-policy.js';
import { controlRoutes } from './routes/v1/control.routes.js';
import { jobToControlSyncedJob } from './routes/job-redaction.js';
import { requirePermission } from './routes/v1/permission-guard.js';
import { WebControlRegistryService } from './services/web-control-registry.service.js';
import { ReleaseCatalogService } from './services/release-catalog.service.js';
import { ControlCommandService } from './services/control-command.service.js';
import { ReleaseStorageService } from './services/release-storage.service.js';
import { SqliteStorageSettingsRepository } from './infra/repos/sqlite/sqlite-storage-settings.repo.js';
import { InMemoryStorageSettingsRepository } from './infra/repos/in-memory-storage-settings.repo.js';
import { HEARTBEAT_JOB_SOURCE_LIMIT, PrintOpsControlAgent } from './services/control-agent.service.js';
import { DeviceIdentityStore } from './services/device-identity.js';
import { signControlMessageWithToken, verifyControlMessageWithToken } from './services/control-message-auth.js';
import { CURRENT_SCHEMA_VERSION } from './infra/db/sqlite.schema.js';

/** Dev-only API key — override via PRINTOPS_DEV_API_KEY env var */
export const DEV_API_KEY =
  process.env['PRINTOPS_DEV_API_KEY'] ?? 'printops-dev-apikey-2026';

// Webhook HTTP callback sender (best-effort). Used by WebhookCallbackService
// to POST a JSON payload to a caller-supplied URL after a job is accepted.
async function httpCallbackSender(url: string, body: unknown): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`webhook callback HTTP ${res.status} to ${url}`);
  }
}

/**
 * HTTP sender for TERMINAL result callbacks.
 *
 * Deliberately different from `httpCallbackSender` above: it resolves for any
 * response, including 5xx, and hands back the status code. The retry policy has
 * to distinguish "receiver is down, try again" (5xx/408/429) from "receiver
 * rejected this request, stop" (most 4xx), and a sender that throws a string on
 * every non-2xx cannot carry that distinction. It also enforces a request
 * timeout, so one hung receiver cannot pin a delivery slot forever.
 */
const resultCallbackHttpSender: CallbackHttpSender = async (url, body, opts) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: opts.headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    let bodyExcerpt: string | undefined;
    try {
      // Bounded: a receiver returning a megabyte of HTML must not end up in the
      // delivery record an operator reads.
      bodyExcerpt = (await res.text()).slice(0, 500) || undefined;
    } catch {
      bodyExcerpt = undefined;
    }
    return { status: res.status, bodyExcerpt };
  } finally {
    clearTimeout(timer);
  }
};

function parseSignedControlMessage(
  value: Record<string, unknown>,
): { payload: Record<string, unknown>; signature: string } | undefined {
  const payload = value['payload'];
  const signature = value['signature'];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || typeof signature !== 'string') {
    return undefined;
  }
  return { payload: payload as Record<string, unknown>, signature };
}

function deviceIdFromControlSubject(subject: string, kind: 'event' | 'heartbeat'): string | undefined {
  const prefix = `printops.control.${kind}.`;
  if (!subject.startsWith(prefix)) return undefined;
  const deviceId = subject.slice(prefix.length);
  return deviceId && !deviceId.includes('.') ? deviceId : undefined;
}

// __dirname is available in the CJS bundle produced by esbuild/pkg
declare var __dirname: string;

export async function buildApp(opts: { jwtSecret?: string } = {}) {
  const runtimeArchitecture = runtimeArchitectureFromEnv();
  const app = Fastify({
    logger: {
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.x-api-key',
          'req.headers.x-printops-ota-token',
          'req.body.password',
          'req.body.passwordConfirmation',
          'req.body.newPassword',
          'req.body.recoveryCode',
          'req.body.authorizationPassword',
          'req.body.secret',
          'req.body.apiKey',
          'req.body.callbackSecret',
          'req.body.payload',
          'res.body.apiKey',
          'res.body.recoveryCode',
        ],
        censor: '[REDACTED]',
      },
    },
  });
  // A thrown paper-profile geometry error (job intake resolves geometry outside
  // its render try) must reach the caller as a readable 422, not a bare 500.
  registerApiErrorHandler(app);

  // The packaged API also serves the built SPA. Retain root legacy API routes
  // for runners, but let real browser document navigations such as /jobs load
  // React instead of entering the JWT-protected JSON handler.
  const staticRoots = [
    join(dirname(process.execPath), 'static'),          // next to .exe
    join(process.cwd(), '..', 'web', 'dist'),          // dev mode (tsx)
  ];
  if (typeof __dirname === 'string') {
    staticRoots.unshift(join(__dirname, 'static'));    // pkg snapshot
  }
  // Header policy, ETag/304 revalidation, range support and the build stamp all
  // live in one module so the SPA document is never served bare (see
  // infra/http/static-assets.ts for why: an uncached index.html pins the browser
  // to the previous release's hashed chunks).
  const spaStatic = createSpaStaticServer(staticRoots);

  app.addHook('onRequest', async (req, reply) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const isDashboardDeepLink = /^\/(jobs|printers|runners|audit-logs)(\/|$)/.test(path);
    const acceptsHtml = req.headers.accept?.split(',').some((value) => value.trim().startsWith('text/html')) ?? false;
    if ((req.method === 'GET' || req.method === 'HEAD') && isDashboardDeepLink && acceptsHtml) {
      if (spaStatic.sendIndex(req, reply)) return reply;
    }
  });

  // CORS origin is reflect-any by default (`origin: true`) because this is a
  // LAN-only print gateway authenticated by bearer JWT / X-Api-Key header,
  // not cookies, so reflecting the origin does not by itself grant a
  // cross-site attacker anything a same-site request couldn't already do.
  // Set CORS_ALLOWED_ORIGINS (comma-separated) to lock it down once the
  // gateway is reachable from anywhere less trusted than a local network.
  const corsAllowedOriginsEnv = process.env['CORS_ALLOWED_ORIGINS'];
  const corsOrigin = corsAllowedOriginsEnv
    ? corsAllowedOriginsEnv.split(',').map((origin) => origin.trim()).filter(Boolean)
    : runtimeArchitecture.runtimeMode === 'packaged-windows-desktop'
      ? ['http://127.0.0.1:31415', 'http://localhost:31415', 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']
      : true;
  await app.register(cors, { origin: corsOrigin });

  const jwtSecret = opts.jwtSecret ?? process.env['JWT_SECRET'];
  if (!jwtSecret) {
    // The desktop shell (apps/desktop/src-tauri) generates and injects a real
    // per-installation JWT_SECRET for server.exe, so a properly packaged
    // desktop build never hits this branch. Any other deployment path
    // (Docker, bare `node`, CI) that reaches production without setting
    // JWT_SECRET would otherwise sign every login with a secret that is
    // public in source control — refuse to start rather than do that quietly.
    if (process.env['NODE_ENV'] === 'production') {
      throw new Error(
        'JWT_SECRET must be set when NODE_ENV=production. Refusing to start with the public dev-only fallback secret.',
      );
    }
    app.log.warn(
      'JWT_SECRET is not set; using an insecure development-only fallback. ' +
        'Set JWT_SECRET (or NODE_ENV=production, which will refuse to start without it) before deploying.',
    );
  }
  await app.register(jwt, {
    secret: jwtSecret ?? 'dev-secret-change-in-production',
  });

  app.decorate('authenticate', async function (req: FastifyRequest, reply: FastifyReply) {
    try {
      await req.jwtVerify();
      const identity = req.user as { kind?: string };
      if (identity.kind === 'runner') {
        const path = new URL(req.url, 'http://localhost').pathname;
        const allowed =
          (req.method === 'POST' && path === '/runners/register')
          || (req.method === 'POST' && /^\/runners\/[^/]+\/heartbeat$/.test(path))
          || (req.method === 'POST' && /^\/api\/v1\/runners\/[^/]+\/printers\/discovery$/.test(path));
        if (!allowed) {
          return reply.status(403).send({ error: 'Runner credentials are restricted to discovery and heartbeat operations' });
        }
      }
    } catch (err) {
      reply.send(err);
    }
  });

  // Infra — use SQLite when DB_MODE=sqlite, otherwise in-memory.
  // Repositories rely on the sql.js singleton, so initialise it before any
  // repository is constructed or seeded.
  const dbMode = process.env['DB_MODE'] ?? 'memory';
  const useSqlite = dbMode === 'sqlite';
  if (useSqlite) await initDatabase();

  const printerRepo = useSqlite ? new SqlitePrinterRepository() : new InMemoryPrinterRepository();
  const jobRepo = useSqlite ? new SqliteJobRepository() : new InMemoryJobRepository();
  const traceRepo = useSqlite ? new SqliteTraceRepository() : new InMemoryTraceRepository();
  const runnerRepo = useSqlite ? new SqliteRunnerRepository() : new InMemoryRunnerRepository();
  const auditRepo = useSqlite ? new SqliteAuditRepository() : new InMemoryAuditRepository();
  const userRepo = useSqlite ? new SqliteUserRepository() : new InMemoryUserRepository();
  app.addHook('onRequest', async (req, reply) => {
    const authorization = req.headers.authorization;
    if (typeof authorization !== 'string' || !/^Bearer\s+/i.test(authorization)) return;

    try {
      await req.jwtVerify();
    } catch {
      // Public routes such as login and recovery must still run; protected
      // routes perform their normal verification and return the auth error.
      return;
    }

    const identity = req.user as { sub?: unknown; authVersion?: unknown };
    if (typeof identity.sub !== 'string') return;
    const user = await userRepo.findById(identity.sub);
    if (!user) return;
    const authVersion = await userRepo.getAuthVersion(user.id);
    if (!user.isActive || Number(identity.authVersion ?? 0) !== authVersion) {
      return reply.status(401).send({ error: 'Session expired. Sign in again.' });
    }
  });
  const serviceAccountRepo = useSqlite ? new SqliteServiceAccountRepository() : new InMemoryServiceAccountRepository();
  const discoveredPrinterRepo = useSqlite ? new SqliteDiscoveredPrinterRepository() : new InMemoryDiscoveredPrinterRepository();
  const templateRepo = useSqlite ? new SqlitePrintTemplateRepository() : new InMemoryPrintTemplateRepository();
  const paperRepo = useSqlite ? new SqlitePaperProfileRepository() : new InMemoryPaperProfileRepository();
  const controlContentSyncService = new ControlContentSyncService(paperRepo, templateRepo);
  const calibrationRepo = useSqlite ? new SqlitePrinterPaperCalibrationRepository() : new InMemoryPrinterPaperCalibrationRepository();
  const bindingRepo = useSqlite ? new SqlitePrinterTemplateBindingRepository() : new InMemoryPrinterTemplateBindingRepository();
  const locationBindingRepo = useSqlite ? new SqliteLocationPrinterBindingRepository() : new InMemoryLocationPrinterBindingRepository();
  const locationPrinters = new LocationPrinterService(locationBindingRepo, printerRepo, discoveredPrinterRepo);
  const webhookEndpointRepo = useSqlite ? new SqliteWebhookEndpointRepository() : new InMemoryWebhookEndpointRepository();
  const webhookPolicyRepo = useSqlite ? new SqliteWebhookRoutePolicyRepository() : new InMemoryWebhookRoutePolicyRepository();
  const importedDesignRepo = useSqlite ? new SqliteImportedDesignRepository() : new InMemoryImportedDesignRepository();
  const otaStateRepo = useSqlite
    ? new SqliteOtaUpdateStateRepository()
    : new InMemoryOtaUpdateStateRepository();
  // Diagnostic ring buffer of print-flow intake attempts (NATS + HTTP), capped
  // at 500 entries — deliberately in-memory only in both DB modes, since this
  // is an operational log for "what just happened", not durable business data.
  const intakeAttemptRepo = new InMemoryIntakeAttemptRepository();
  // Diagnostic ring buffer of webhook callback delivery attempts (HTTP/NATS,
  // live + sandbox test fires), capped at 500 entries — same "in-memory only,
  // both DB modes" rule as intakeAttemptRepo, since this is an operational
  // log of "did it actually deliver?", not durable business data.
  const webhookCallbackAttemptRepo = new InMemoryWebhookCallbackAttemptRepository();
  // Terminal result-callback deliveries. Durable in SQLite mode — unlike the
  // attempt ring buffer above, a pending delivery is work still owed to a
  // caller, and the retry worker has to find it again after a restart.
  const callbackDeliveryRepo = useSqlite
    ? new SqliteCallbackDeliveryRepository()
    : new InMemoryCallbackDeliveryRepository();
  const controlDeviceRepo = useSqlite ? new SqliteDeviceRegistryRepository() : new InMemoryDeviceRegistryRepository();
  const controlTokenRepo = useSqlite ? new SqliteEnrollmentTokenRepository() : new InMemoryEnrollmentTokenRepository();
  const controlCommandRepo = useSqlite ? new SqliteControlCommandRepository() : new InMemoryControlCommandRepository();
  const controlReleaseRepo = useSqlite ? new SqliteReleaseCatalogRepository() : new InMemoryReleaseCatalogRepository();
  const controlAuditRepo = useSqlite ? new SqliteControlAuditRepository() : new InMemoryControlAuditRepository();
  const eventBus = new InMemoryEventBus({
    onHandlerError: (event, err) => app.log.error({ err, eventType: event.eventType }, 'event subscriber failed'),
  });
  const queue = new InMemoryJobQueue();
  const initialOtaState = await otaStateRepo.get();
  const printAdmissionGate = new PrintAdmissionGate();
  const otaMaintenanceStates = new Set([
    'INSTALLING',
    'INSTALLING_COMPLETE',
    'HEALTH_CHECK',
    'ROLLING_BACK',
    'RESTART_PENDING',
    'ROLLBACK_FAILED',
  ]);
  if (otaMaintenanceStates.has(initialOtaState.state)) {
    // A process restart during an external handoff must fail closed: the new
    // API cannot accept a print until the updater reports a terminal outcome.
    printAdmissionGate.pauseMaintenance();
  }
  let localPrintScheduler: LocalPrintScheduler | undefined;
  const otaConfig = otaConfigFromEnv();
  const desktopShutdownEventName = process.env['PRINTOPS_DESKTOP_SHUTDOWN_EVENT']?.trim();
  const externalUpdaterConfig: ExternalUpdaterConfig | undefined = otaConfig.updaterPath
    && otaConfig.updaterRequestDirectory
    && otaConfig.updaterStatePath
    && otaConfig.installRoot
    && otaConfig.desktopPath
    && otaConfig.desktopPid
    && desktopShutdownEventName
    && otaConfig.healthToken
    ? {
        executablePath: otaConfig.updaterPath,
        requestDirectory: otaConfig.updaterRequestDirectory,
        statePath: otaConfig.updaterStatePath,
        installRoot: otaConfig.installRoot,
        desktopPath: otaConfig.desktopPath,
        desktopPid: otaConfig.desktopPid,
        desktopShutdownEventName,
        apiUrl: otaConfig.apiUrl ?? 'http://127.0.0.1:31415',
        healthToken: otaConfig.healthToken,
        publicKey: otaConfig.publicKey,
        requireSignature: otaConfig.requireSignature === true,
         healthCheckTimeoutMs: otaConfig.healthCheckTimeoutMs ?? 20_000,
         shutdownTimeoutMs: otaConfig.updaterShutdownTimeoutMs ?? 30_000,
         handoffDelayMs: otaConfig.updaterHandoffDelayMs ?? 500,
         databasePath: otaConfig.databasePath,
         currentSchemaVersion: otaConfig.currentSchemaVersion,
       }
    : undefined;
  const externalUpdater = externalUpdaterConfig && externalUpdaterConfigured(externalUpdaterConfig)
    ? new ExternalUpdaterInstaller(externalUpdaterConfig)
    : undefined;
  const otaUpdateService = new OtaUpdateService({
    state: otaStateRepo,
    config: otaConfig,
    queue,
    jobs: jobRepo,
    admission: printAdmissionGate,
    schedulerSettled: () => localPrintScheduler?.settled() ?? Promise.resolve(),
    eventBusSettled: () => eventBus.settled(),
    artifactState: otaConfig.artifactStatePath
      ? new FileOtaArtifactStateStore(otaConfig.artifactStatePath)
      : undefined,
    installer: externalUpdater,
  });
  const otaPolicyWorker = new OtaUpdatePolicyWorker({
    service: otaUpdateService,
    config: {
      enabled: otaConfig.enabled && otaConfig.autoUpdateEnabled === true && Boolean(externalUpdater),
      checkIntervalMs: otaConfig.autoUpdateCheckIntervalMs ?? 6 * 60 * 60 * 1_000,
      jitterMs: otaConfig.autoUpdateJitterMs ?? 5 * 60 * 1_000,
      retryBaseMs: otaConfig.autoUpdateRetryBaseMs ?? 60 * 1_000,
      retryMaxMs: otaConfig.autoUpdateRetryMaxMs ?? 6 * 60 * 60 * 1_000,
      maxFailures: otaConfig.autoUpdateMaxFailures ?? 5,
    },
    stateStore: otaConfig.policyStatePath
      ? new FileOtaPolicyStateStore(otaConfig.policyStatePath)
      : undefined,
    logger: {
      info: (context, message) => app.log.info(context, message),
      warn: (context, message) => app.log.warn(context, message),
      error: (context, message) => app.log.error(context, message),
    },
  });

  // Reconcile a terminal native-updater result before the first request can
  // arrive. The gate is initially fail-closed for an interrupted handoff;
  // a successful/rolled-back callback may have been delivered while the API
  // was restarting, so startup must consume the persisted outcome itself too.
  try {
    await otaUpdateService.getStatus();
  } catch (error) {
    app.log.warn({ error }, 'OTA startup reconciliation could not complete');
  }

  // Bound the growth of jobs/traces/audit_logs on long-running installs (see
  // infra/db/retention.ts) — this gateway is not the system of record for
  // print/job history, so a hot window (default 14 days, age-based only) is
  // enough; pruned rows are archived to <db dir>/archive first. Runs once at
  // boot (queue is empty here — rehydration happens later) and then daily,
  // deferring while the queue is busy. Disable with PRINTOPS_RETENTION_DAYS=0
  // and PRINTOPS_RETENTION_MAX_ROWS=0.
  let retentionTimer: ReturnType<typeof setInterval> | undefined;
  let retentionRetryTimer: ReturnType<typeof setTimeout> | undefined;
  if (useSqlite) {
    const retentionDays = retentionDaysFromEnv();
    const retentionMaxRows = retentionMaxRowsFromEnv();
    const retentionArchiveDir = retentionArchiveDirFromEnv();
    const runRetentionSweep = async () => {
      // Idle-only: the sweep rewrites the whole sql.js file, so it must not
      // compete with active printing. A busy queue defers to a short retry
      // instead of skipping a whole day (product decision, 2026-08-03).
      try {
        if ((await queue.size()) > 0) {
          app.log.info('retention sweep deferred: print queue is not idle; retrying in 10 minutes');
          retentionRetryTimer = setTimeout(() => { void runRetentionSweep(); }, 10 * 60 * 1000);
          retentionRetryTimer.unref?.();
          return;
        }
        const result = pruneOldRecords(getDb(), {
          retentionDays,
          maxRows: retentionMaxRows,
          archiveDir: retentionArchiveDir,
        });
        if (
          result.jobsDeleted > 0
          || result.auditLogsDeleted > 0
          || result.controlJobsDeleted > 0
          || result.controlAuditLogsDeleted > 0
          || result.discoveredPrintersDeleted > 0
          || result.archivesDeleted > 0
        ) {
          app.log.info(
            { retentionDays, retentionMaxRows, retentionArchiveDir, ...result },
            'retention sweep: archived and pruned rows past the retention window',
          );
        }
      } catch (err) {
        app.log.error({ err }, 'retention sweep failed (nothing was pruned if archiving failed)');
      }
    };
    void runRetentionSweep();
    if (retentionDays > 0 || retentionMaxRows > 0) {
      retentionTimer = setInterval(() => { void runRetentionSweep(); }, 24 * 60 * 60 * 1000);
      retentionTimer.unref?.();
      app.addHook('onClose', async () => {
        if (retentionTimer) clearInterval(retentionTimer);
        if (retentionRetryTimer) clearTimeout(retentionRetryTimer);
      });
    }
  }

  // Discovery rows outlive their runner row unless something deletes them: they are
  // keyed by runnerId and upserted by the runner's own sync, so a runner that was
  // deleted (by an older build, a crash mid-delete, or a hand-edited database) leaves
  // printers that nothing can ever match to live hardware. Reconcile once at boot so
  // the Discovery page starts clean; the daily retention sweep applies the same rule
  // at the SQL level for sqlite installs, and each discovery sync collapses the
  // duplicates left by a re-registered runner.
  try {
    const reconciled = await new ReconcileDiscoveredPrintersService(discoveredPrinterRepo, runnerRepo).execute();
    if (reconciled.deleted > 0) {
      app.log.info(
        reconciled,
        'removed discovered printers whose runner registration no longer exists or was a duplicate record',
      );
    }
  } catch (error) {
    app.log.warn({ error }, 'discovered-printer reconciliation could not complete');
  }

  const exporter = new InMemoryExportAdapter();
  const permissionPolicy = new RbacPermissionPolicy();
  const templateRenderer = new SimpleTemplateRenderer();

  // Adapter registry
  const registry = new AdapterRegistry();
  registry.registerAdapter(new FakePrinterAdapter());
  registry.registerAdapter(new WindowsSpoolerAdapter());
  // Direct-to-printer TCP 9100 (label/receipt printers with a network card).
  // Discovered printers arrive with protocol `raw_tcp_9100`; without this
  // registration every test print and job failed with "No adapter registered".
  registry.registerAdapter(new RawTcp9100Adapter());
  const cupsSettings = process.env['PRINTOPS_RUNTIME_MODE'] === 'linux-server' ? cupsServerSettings() : undefined;
  const cupsAdmin = cupsSettings ? cupsAdminSettings() : undefined;
  const cups = cupsSettings
    ? new CupsPrinterAdapter({
        server: await cupsSettings.read(),
        credentials: cupsAdmin ? await cupsAdmin.read() : undefined,
      })
    : undefined;
  if (cups) registry.registerAdapter(cups);

  // Services
  const createPrinter = new CreatePrinterService(printerRepo, eventBus, auditRepo);
  const getPrinterStatus = new GetPrinterStatusService(printerRepo, registry, eventBus);
  const cupsProvisioning = cups
    ? new CupsProvisioningService(cups, printerRepo, createPrinter, auditRepo)
    : undefined;
  const createJob = new CreatePrintJobService(jobRepo, printerRepo, queue, traceRepo, auditRepo, eventBus, calibrationRepo, paperRepo, printAdmissionGate);
  const jobPreview = new JobPreviewService(templateRepo, paperRepo, templateRenderer);
  const reprintJob = new ReprintJobService(
    jobRepo,
    createJob,
    auditRepo,
    templateRepo,
    paperRepo,
    templateRenderer,
  );
  const acceptExternalJob = new AcceptExternalJobService(
    jobRepo, printerRepo, queue, traceRepo, auditRepo, eventBus,
    // Template repo only — NOT the paper repo or the renderer. That combination
    // turns on template VALIDATION (an explicitly named template that does not
    // exist is now a 422 instead of a silently unrendered print) without
    // switching on server-side rendering for this route, which has never done
    // it and whose callers do not expect it.
    templateRepo, undefined, undefined, intakeAttemptRepo,
    // Lets POST /api/v1/print-jobs accept an optional `endpoint_code` and
    // snapshot that endpoint's callback configuration onto the job.
    webhookEndpointRepo,
    calibrationRepo,
    printAdmissionGate,
  );
  // Dynamic printing (the template/profile HTTP route and NATS intake) is a
  // rendered-document flow. Keep its service separate from the legacy
  // /print-jobs intake above: that route may submit an already-rendered/raw
  // document, while dynamic intake must turn template + payload into printable
  // content before the adapter sees the job.
  const acceptDynamicPrintJob = new AcceptExternalJobService(
    jobRepo, printerRepo, queue, traceRepo, auditRepo, eventBus,
    templateRepo, paperRepo, templateRenderer, intakeAttemptRepo,
    webhookEndpointRepo,
    calibrationRepo,
    printAdmissionGate,
  );
  const cancelJob = new CancelJobService(jobRepo, traceRepo, auditRepo, eventBus);
  const executeJob = new ExecuteJobService(jobRepo, printerRepo, traceRepo, auditRepo, queue, eventBus, registry);
  const registerRunner = new RegisterRunnerService(runnerRepo, auditRepo, eventBus);
  const runnerHeartbeat = new RunnerHeartbeatService(runnerRepo, eventBus);
  const runnerLifecycle = new RunnerLifecycleService(runnerRepo, auditRepo, eventBus, discoveredPrinterRepo);
  const exportJobs = new ExportJobsService(jobRepo, exporter);
  const checkPermission = new CheckPermissionService(permissionPolicy, eventBus);
  const syncDiscovery = new SyncPrinterDiscoveryService(discoveredPrinterRepo, runnerRepo);
  const networkSearches = new NetworkPrinterSearchService(
    useSqlite ? new SqliteNetworkPrinterSearchRepository() : new InMemoryNetworkPrinterSearchRepository(),
    runnerRepo, discoveredPrinterRepo, auditRepo,
  );
  const registerDiscovered = new RegisterDiscoveredPrinterService(discoveredPrinterRepo, printerRepo, auditRepo, checkPermission);
  const dynamicIntake = new DynamicIntakeService(
    webhookEndpointRepo,
    webhookPolicyRepo,
    templateRepo,
    paperRepo,
    bindingRepo,
    jobRepo,
    printerRepo,
    queue,
    traceRepo,
    auditRepo,
    eventBus,
    templateRenderer,
    // Wire an HTTP-capable callback service eagerly: pure-HTTP webhook
    // endpoints (callbackTransport 'HTTP') must fire regardless of whether
    // the optional NATS print-intake consumer ever connects. Previously this
    // was left `undefined` until NATS connected below, which meant HTTP-only
    // callbacks silently never fired at all when NATS wasn't configured. If
    // NATS does connect, this is replaced with a NATS-capable instance below.
    new WebhookCallbackService(app.log, httpCallbackSender, undefined, webhookCallbackAttemptRepo),
    app.log,
    calibrationRepo,
    printAdmissionGate,
    locationPrinters,
  );

  const resolvePrinterBinding = new ResolvePrinterBindingService(paperRepo, bindingRepo, templateRepo);
  const dynamicPrint = new DynamicPrintService(
    resolvePrinterBinding,
    acceptDynamicPrintJob,
    intakeAttemptRepo,
    // `endpoint_code` on the dynamic HTTP body and the NATS envelope resolves
    // through here; the template repo closes the hole where an explicit
    // printer_code skipped binding resolution and left code_template unchecked.
    webhookEndpointRepo,
    templateRepo,
    // Same reasoning as DynamicIntakeService above: an HTTP-capable service
    // eagerly, so a pure-HTTP endpoint's acceptance callback fires whether or
    // not the optional NATS consumer ever connects. Replaced with a
    // NATS-capable instance below when it does.
    new WebhookCallbackService(app.log, httpCallbackSender, undefined, webhookCallbackAttemptRepo),
    app.log,
    locationPrinters,
  );

  // --- Terminal result callbacks -----------------------------------------
  // The production subscriber. Before this, InMemoryEventBus.subscribe() had no
  // non-test caller: every domain event went nowhere, and the only callback
  // that ever fired did so at acceptance time carrying status "QUEUED".
  //
  // The NATS publisher is resolved lazily through a closure because the
  // connection is owned by the optional print-intake consumer, which starts
  // AFTER the routes are registered.
  let resultCallbackNats: CallbackNatsSender | undefined;
  const resultCallbackDispatcher = new ResultCallbackDispatcher({
    jobs: jobRepo,
    deliveries: callbackDeliveryRepo,
    http: resultCallbackHttpSender,
    nats: (subject, body, opts) => {
      if (!resultCallbackNats) throw new Error('NATS transport is not connected');
      return resultCallbackNats(subject, body, opts);
    },
    attemptLog: webhookCallbackAttemptRepo,
    logger: app.log,
    policy: retryPolicyFromEnv(),
  });
  resultCallbackDispatcher.register(eventBus);
  // Re-arm anything a previous process left mid-flight before the sweep starts,
  // otherwise a DELIVERING row is invisible to both the subscriber and the
  // retry query and would never be delivered at all.
  await resultCallbackDispatcher.recoverInFlight();
  resultCallbackDispatcher.startRetryWorker();
  app.addHook('onClose', async () => {
    resultCallbackDispatcher.stopRetryWorker();
  });

  const importPaperProfile = new ImportPaperProfileService(
    paperRepo,
    importedDesignRepo,
    auditRepo,
  );

  const sandboxSvc = new SandboxService(templateRepo, paperRepo, templateRenderer, createJob, executeJob);
  const connectivitySvc = new PrinterConnectivityService(printerRepo, registry);

  // Desktop mode owns a local, in-process worker so every queued job uses the
  // same driver-rendered Windows adapter as Sandbox. The Go runner remains the
  // discovery agent; it must not RAW-send HTML/JSON to an IPP office printer.
  if (process.env['PRINTOPS_LOCAL_WORKER'] === 'true') {
    // ACCEPTED/VALIDATED are pre-dispatch states. A crash in job creation can
    // leave them behind before the durable QUEUED transition; no page can have
    // been submitted yet, so completing that transition is safe.
    for (const safeRecoveryStatus of ['ACCEPTED', 'VALIDATED'] as const) {
      const recoverableJobs = await jobRepo.findAll({ status: safeRecoveryStatus });
      for (const recoverableJob of recoverableJobs) {
        const currentJob = await jobRepo.findById(recoverableJob.id);
        if (!currentJob || currentJob.status !== safeRecoveryStatus) continue;
        await jobRepo.update(currentJob.id, {
          status: 'QUEUED',
          queuedAt: currentJob.queuedAt ?? new Date(),
          metadata: {
            ...currentJob.metadata,
            recovery: {
              previousStatus: safeRecoveryStatus,
              recoveredAt: new Date().toISOString(),
              safePreDispatchRecovery: true,
            },
          },
        });
      }
    }

    // A previous desktop process may have stopped after dispatching a document
    // but before recording the device verdict. Replaying such a job can print a
    // duplicate; leaving it eternally DISPATCHED/PRINTING is also misleading.
    // Close the ambiguity honestly and require an intentional operator action.
    for (const staleStatus of ['DISPATCHED', 'PRINTING'] as const) {
      const staleJobs = await jobRepo.findAll({ status: staleStatus });
      for (const staleJob of staleJobs) {
        const currentJob = await jobRepo.findById(staleJob.id);
        if (!currentJob || currentJob.status !== staleStatus) continue;
        const recoveredAt = new Date();
        const recoveredJob = await jobRepo.update(currentJob.id, {
          status: 'UNVERIFIED',
          finishedAt: recoveredAt,
          completedAt: recoveredAt,
          errorCode: 'RECOVERY_PRINT_STATUS_UNKNOWN',
          errorMessage:
            `Desktop restarted while the job was ${staleStatus}; a page may have printed. ` +
            'The job was not replayed to prevent a duplicate.',
          metadata: {
            ...currentJob.metadata,
            recovery: {
              previousStatus: staleStatus,
              recoveredAt: recoveredAt.toISOString(),
              autoReplaySuppressed: true,
            },
          },
        });
        // This persisted transition is just as terminal as a live runner
        // verdict. Without the event, callers wait forever specifically for
        // the restart-recovery UNVERIFIED case.
        emitPrintJobTerminal(eventBus, recoveredJob, {
          status: 'UNVERIFIED',
          runnerId: currentJob.runnerId,
          errorCode: 'RECOVERY_PRINT_STATUS_UNKNOWN',
          errorMessage: recoveredJob.errorMessage,
          finishedAt: recoveredAt,
        });
      }
    }

    // The queue itself is intentionally in-memory, while jobs are persisted in
    // desktop mode. Rebuild only the safe-to-dispatch portion after a restart.
    // Jobs that reached DISPATCHED/PRINTING/UNVERIFIED may already have put a
    // physical page on the wire, so automatically replaying those is unsafe.
    const persistedQueuedJobs = await jobRepo.findAll({ status: 'QUEUED' });
    persistedQueuedJobs.sort((left, right) => {
      const leftQueuedAt = left.queuedAt ?? left.createdAt;
      const rightQueuedAt = right.queuedAt ?? right.createdAt;
      return leftQueuedAt.getTime() - rightQueuedAt.getTime();
    });

    let rehydratedJobCount = 0;
    for (const persistedJob of persistedQueuedJobs) {
      // Re-read immediately before enqueueing. This keeps a job that was
      // claimed between the list query and this loop out of the rebuilt queue.
      const currentJob = await jobRepo.findById(persistedJob.id);
      if (!currentJob || currentJob.status !== 'QUEUED') continue;

      await queue.enqueue({
        jobId: currentJob.id,
        printerId: currentJob.printerId,
        traceId: currentJob.traceId,
        correlationId: currentJob.correlationId,
        priority: currentJob.priority,
        enqueuedAt: currentJob.queuedAt ?? currentJob.createdAt,
      });
      rehydratedJobCount += 1;
    }
    if (rehydratedJobCount > 0) {
      app.log.info({ rehydratedJobCount }, 'rehydrated persisted queued print jobs');
    }

    localPrintScheduler = new LocalPrintScheduler({
      jobs: jobRepo,
      queue,
      executor: executeJob,
      logger: app.log,
    });
    localPrintScheduler.start(500);
    app.addHook('onClose', async () => {
      localPrintScheduler?.stop();
      await localPrintScheduler?.settled();
    });
  }

  // External intake is authenticated by service-account credentials, not by
  // dashboard account state. OWNER bootstrap protects administration only and
  // must not pause an already provisioned integration after a restart.
  const apiKeyHook = buildApiKeyAuth(serviceAccountRepo);

  // The default role accounts are the initial sign-in path for both local
  // development and packaged installations. Keep the existing environment
  // variable as an explicit opt-out so a deployment can still require owner
  // setup instead. A persistent store must never be re-seeded as a new
  // instance on every desktop start; doing so duplicates sample data and can
  // overwrite records.
  const defaultAccountsEnabled = process.env['PRINTOPS_DEV_SEED'] !== 'false';
  const devFixturesEnabled = process.env['PRINTOPS_DEV_SEED'] === 'true';
  const shouldSeedDemoData = devFixturesEnabled && (!useSqlite || (await userRepo.findAll({ limit: 1 })).length === 0);

  const defaultPasswordHash = defaultAccountsEnabled ? await hashPassword('Dev-password1!') : undefined;
  if (defaultAccountsEnabled) {
    for (const user of [
      { email: 'sysadmin@printerops.local', name: 'Sysadmin', role: 'OWNER' as const },
      { email: 'admin@printerops.local', name: 'Admin', role: 'ADMIN' as const },
      { email: 'user@printerops.local', name: 'User', role: 'OPERATOR' as const },
      { email: 'viewer@printerops.local', name: 'Viewer', role: 'VIEWER' as const },
    ]) {
      const existing = await userRepo.findByEmail(user.email);
      if (!existing) {
        userRepo.seed({
          id: generateId(),
          email: user.email,
          name: user.name,
          passwordHash: defaultPasswordHash,
          role: user.role,
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        continue;
      }
      // Legacy databases from before credential hardening stored a placeholder
      // hash ("123456") that verifyPassword rejects, and owner bootstrap may
      // have deactivated the non-owner default accounts. Re-hash and reactivate so
      // the documented default credentials keep working after an upgrade instead of
      // stranding the dev accounts in an unloggable state.
      if (!existing.passwordHash?.startsWith('scrypt$') || !existing.isActive) {
        await userRepo.update(existing.id, { passwordHash: defaultPasswordHash, isActive: true });
      }
    }
  }

  // Seed dev service account
  const devKey = DEV_API_KEY;
  if (devFixturesEnabled && !(await serviceAccountRepo.findBySourceSystem('integration-service'))) {
    serviceAccountRepo.seed({
      id: generateId(),
      name: 'Dev Integration Service',
      sourceSystem: 'integration-service',
      apiKeyHash: hashApiKey(devKey),
      apiKeyPrefix: apiKeyPrefix(devKey),
      isActive: true,
      allowedPrinterCodes: [],
      allowedTemplateCodes: [],
      maxCopiesPerJob: 100,
      maxPayloadBytes: 65536,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  // Seed sample printers for dev
  if (shouldSeedDemoData) {
  await printerRepo.create({
    code: 'LAB_LABEL_01',
    name: "Lab Label Printer (Datamax-O'Neil I-4208)",
    location: 'Lab Room A',
    protocol: 'windows_spooler',
    connectionUri: 'spooler://sandbox-runner/' + encodeURIComponent("Datamax-O'Neil I-4208"),
    isActive: true,
    allowedTemplates: ['default-label', 'barcode-label', 'patient-label', 'LAB_LABEL_DEFAULT', 'BARCODE_LABEL_DEFAULT', 'TEST_LABEL'],
    maxCopiesPerJob: 10,
    metadata: { model: "Datamax-O'Neil I-4208", dpi: 203, mediaSensor: 'gap' },
  });

  await printerRepo.create({
    code: 'OFFICE_LASER_01',
    name: 'Office Laser Printer (Fake)',
    location: 'Admin Office',
    protocol: 'fake',
    connectionUri: 'fake://office-laser-01',
    isActive: true,
    maxCopiesPerJob: 50,
    metadata: { model: 'FakeLaser' },
  });

  const label100x50 = await paperRepo.create({
    code: 'LABEL_100X50',
    name: 'Label 100 x 50 mm',
    widthMm: 100,
    heightMm: 50,
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
    dpi: 203,
    orientation: 'landscape',
    unit: 'mm',
  });

  await paperRepo.create({
    code: 'LABEL_80X50',
    name: 'Label 80 x 50 mm',
    widthMm: 80,
    heightMm: 50,
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
    dpi: 203,
    orientation: 'landscape',
    unit: 'mm',
  });

  await templateRepo.create({
    templateCode: 'LAB_LABEL_DEFAULT',
    name: 'Lab Label Default',
    description: 'Default lab label template',
    engine: 'RAW_TEXT',
    content: 'LAB {{label}}\nBARCODE {{barcode}}\nHN {{hn_masked}}',
    paperProfileId: label100x50.id,
    status: 'PUBLISHED',
    createdBy: 'seed',
  });

  await templateRepo.create({
    templateCode: 'BARCODE_LABEL_DEFAULT',
    name: 'Barcode Label Default',
    engine: 'ZPL',
    content: '^XA\n^FO40,40^FD{{label}}^FS\n^FO40,80^BCN,80,Y,N,N^FD{{barcode}}^FS\n^XZ',
    paperProfileId: label100x50.id,
    status: 'PUBLISHED',
    createdBy: 'seed',
  });

  await templateRepo.create({
    templateCode: 'TEST_LABEL',
    name: 'Test Label',
    engine: 'RAW_TEXT',
    content: 'TEST {{label}}\n{{barcode}}',
    paperProfileId: label100x50.id,
    status: 'PUBLISHED',
    createdBy: 'seed',
  });

  await bindingRepo.create({
    printerCode: 'LAB_LABEL_01',
    templateCode: 'LAB_LABEL_DEFAULT',
    paperProfileId: label100x50.id,
    isDefault: true,
    enabled: true,
  });

  // Dynamic print-invocation flow (medisync sticker path). The medisync printing
  // consumer submits code_template=prescription-sticker + code_profile=sticker-profile;
  // this printer/profile/template/binding make that pair resolve to a real printer.
  await printerRepo.create({
    code: 'sticker-printer',
    name: 'Prescription Sticker Printer (Fake)',
    location: 'Pharmacy',
    protocol: 'fake',
    connectionUri: 'fake://sticker-printer',
    isActive: true,
    allowedTemplates: ['prescription-sticker'],
    maxCopiesPerJob: 10,
    metadata: { model: 'FakeSticker' },
  });

  const stickerProfile = await paperRepo.create({
    code: 'sticker-profile',
    name: 'Prescription Sticker 100 x 50 mm',
    widthMm: 100,
    heightMm: 50,
    marginTopMm: 2,
    marginRightMm: 2,
    marginBottomMm: 2,
    marginLeftMm: 2,
    dpi: 203,
    orientation: 'landscape',
    unit: 'mm',
  });

  await templateRepo.create({
    templateCode: 'prescription-sticker',
    name: 'Prescription Sticker',
    description: 'Prescription sticker template for medisync',
    engine: 'RAW_TEXT',
    content: 'RX {{prescription_id}}\n{{patient_name}}\nHN {{hn}}',
    paperProfileId: stickerProfile.id,
    status: 'PUBLISHED',
    createdBy: 'seed',
  });

  await bindingRepo.create({
    printerCode: 'sticker-printer',
    templateCode: 'prescription-sticker',
    paperProfileId: stickerProfile.id,
    isDefault: true,
    enabled: true,
  });

  const labPolicy = await webhookPolicyRepo.create({
    policyCode: 'lab-label-static',
    name: 'Lab Label Static',
    matchRules: { when: [{ field: 'type', op: 'eq', value: 'lab_label' }] },
    printerMapping: { strategy: 'static', printer_code: 'LAB_LABEL_01' },
    templateMapping: { strategy: 'static', template_code: 'LAB_LABEL_DEFAULT' },
    payloadMapping: { barcode: '$.barcode', label: '$.label', hn_masked: '$.hn' },
    priorityMapping: { strategy: 'static', priority: 'normal' },
    enabled: true,
  });

  await webhookEndpointRepo.create({
    endpointCode: 'dev-intake',
    name: 'Development Intake',
    sourceSystem: 'integration-service',
    authMode: 'NONE',
    enabled: true,
    routePolicyId: labPolicy.id,
    callbackTransport: 'NONE',
    callbackOnPrintResult: false,
  });
  }

  // Optional NATS JetStream print-intake transport. Enabled only when NATS_URL
  // (or PRINTOPS_NATS_URL) is set; the HTTP API works identically without it.
  // Read here (before routes) so the print-flow config endpoint can report it.
  let printIntakeCfg: PrintIntakeConfig | undefined;
  // NATS publisher for webhook callbacks; assigned if the print-intake
  // consumer (which owns the connection) successfully starts.

  // True once startPrintIntakeConsumer actually succeeds — printIntakeCfg
  // alone only means the env config was valid, not that the consumer is live.

  try {
    printIntakeCfg = printIntakeConfigFromEnv();
  } catch (err) {
    // A shared/unscoped NATS consumer can send a patient's label to a different
    // workstation. Disable only that optional transport on bad configuration;
    // the authenticated HTTP API must remain available for recovery.
    app.log.error({ err }, 'print-intake disabled: invalid client-scoped NATS configuration');
  }

  // Operator-saved settings win over the environment. A server install has no
  // desktop shell to relaunch it with PRINTOPS_NATS_* variables, so the
  // dashboard writes this file (data/nats-settings.json) and it must still be
  // honoured after a restart — otherwise "disable NATS" would silently come
  // back on the next boot. The desktop shell keeps the same file in its
  // app-data directory and mirrors it into the child's environment, so both
  // builds read one source of truth.
  const natsSettingsStore = createNatsSettingsStore();
  const persistedNatsSettings = await natsSettingsStore.read().catch((err: unknown) => {
    app.log.warn({ err, file: natsSettingsStore.file }, 'ignoring unreadable NATS settings file');
    return undefined;
  });
  if (persistedNatsSettings) {
    if (!persistedNatsSettings.enabled) {
      printIntakeCfg = undefined;
    } else {
      try {
        printIntakeCfg = printIntakeConfigFromSettings(persistedNatsSettings);
      } catch (err) {
        app.log.error(
          { err, file: natsSettingsStore.file },
          'print-intake disabled: invalid saved NATS settings',
        );
        printIntakeCfg = undefined;
      }
    }
  }

  const natsManager = new NatsConnectionManager(printIntakeCfg, {
    dynamicPrint,
    logger: app.log,
    intakeLog: intakeAttemptRepo,
  });
  // Boot-time capability for the webhook "test delivery" endpoint. The live
  // senders (acceptance and terminal result callbacks) are re-pointed at NATS
  // whenever settings are applied, including at boot, by applyNatsCallbackWiring.
  const routeNatsPublisher: NatsPublisher | undefined = printIntakeCfg
    ? (subject, payload) => natsManager.publish(subject, payload)
    : undefined;
  const intakeOutcomeCallbacks = new IntakeOutcomeCallbackService(
    webhookEndpointRepo,
    new WebhookCallbackService(
      app.log,
      httpCallbackSender,
      undefined,
      webhookCallbackAttemptRepo,
    ),
  );
  natsManager.setIntakeCallbacks(intakeOutcomeCallbacks);

  // A NATS-capable acceptance/result callback sender. It is installed only while
  // print intake is configured: `!this.nats` is how WebhookCallbackService
  // reports "skipped — NATS transport not connected" instead of a failing
  // delivery, so handing it over while NATS is off would turn a clean skip into
  // a retried failure for every endpoint that targets NATS.
  const natsCapableCallbacks = new WebhookCallbackService(
    app.log,
    httpCallbackSender,
    (subject, payload) => natsManager.publish(subject, payload),
    webhookCallbackAttemptRepo,
  );
  const httpOnlyCallbacks = new WebhookCallbackService(
    app.log,
    httpCallbackSender,
    undefined,
    webhookCallbackAttemptRepo,
  );

  /**
   * Points every live callback sender at the NATS transport while print intake
   * is configured. Called at boot and after an operator saves NATS settings, so
   * a server install enabled through the dashboard behaves like the desktop
   * build that restarts its server with the new environment.
   */
  const applyNatsCallbackWiring = (enabled: boolean): void => {
    const callbacks = enabled ? natsCapableCallbacks : httpOnlyCallbacks;
    dynamicIntake.setCallbackService(callbacks);
    dynamicPrint.setCallbackService(callbacks);
    intakeOutcomeCallbacks.setCallbackService(callbacks);
    // Terminal RESULT callbacks are the ones with a durable delivery record and
    // a retry worker, so they use JetStream and report the guarantee they
    // actually obtained.
    resultCallbackNats = enabled
      ? async (subject, payload, opts) => {
          if (opts.mode === 'CORE') {
            natsManager.publish(subject, payload);
            return { acknowledged: false };
          }
          return natsManager.publishJetStream(subject, payload, { msgId: opts.msgId });
        }
      : undefined;
  };

  /**
   * Applies a NATS intake configuration to the running process: the connection
   * manager restarts intake in place (no API restart), the env-derived readers
   * such as the callback envelope's `client_id` stay in step, and the callback
   * senders follow. Returns the manager's status so a caller can report what
   * actually happened.
   */
  const applyNatsSettings = async (
    cfg: PrintIntakeConfig | undefined,
    subjectPrefix?: string,
  ): Promise<NatsRuntimeStatus> => {
    const status = await natsManager.applyConfig(cfg);
    if (cfg) {
      process.env['PRINTOPS_NATS_URL'] = cfg.url;
      process.env['PRINTOPS_NATS_CLIENT_ID'] = cfg.clientId;
      process.env['PRINTOPS_NATS_SUBJECT_PREFIX'] = subjectPrefix
        ?? cfg.subject.slice(0, Math.max(0, cfg.subject.length - cfg.clientId.length - 1));
    } else {
      delete process.env['PRINTOPS_NATS_URL'];
      delete process.env['PRINTOPS_NATS_CLIENT_ID'];
      delete process.env['PRINTOPS_NATS_SUBJECT_PREFIX'];
    }
    applyNatsCallbackWiring(Boolean(cfg));
    return status;
  };

  const deviceIdentityStore = new DeviceIdentityStore({
    appVersion: process.env['PRINTOPS_APP_VERSION'] ?? '0.1.32',
    schemaVersion: CURRENT_SCHEMA_VERSION,
  });
  const enrolledIdentity = deviceIdentityStore.getIdentity();
  const controlRole = process.env['PRINTOPS_CONTROL_ROLE']
    ?? (deviceIdentityStore.isEnrolled() ? 'device' : 'control-plane');
  if (controlRole !== 'device' && controlRole !== 'control-plane') {
    throw new Error('PRINTOPS_CONTROL_ROLE must be "device" or "control-plane"');
  }
  if (controlRole === 'device' && !deviceIdentityStore.isEnrolled()) {
    throw new Error('PRINTOPS_CONTROL_ROLE=device requires an enrolled device identity');
  }
  const effectiveControlEnv = controlRole === 'device'
    ? deviceIdentityStore.controlPlaneEnv(process.env)
    : process.env;
  const controlTransportConfig = effectiveControlEnv['PRINTOPS_CONTROL_NATS_URL']
    ? controlRole === 'device'
      ? controlPlaneTransportConfigFromEnv({ role: 'device', deviceId: enrolledIdentity.deviceId! }, effectiveControlEnv)
      : controlPlaneTransportConfigFromEnv({ role: 'control-plane' }, effectiveControlEnv)
    : undefined;
  let controlPlaneTransport: ControlPlaneTransport | undefined;
  let deviceControlTransport: ControlPlaneTransport | undefined;
  let activeControlAgent: PrintOpsControlAgent | undefined;
  let lastAuthenticatedControlHeartbeatAt = 0;

  const webControlRegistry = new WebControlRegistryService({
    deviceRegistry: controlDeviceRepo,
    enrollmentTokens: controlTokenRepo,
    audit: controlAuditRepo,
    useSqlite,
    logger: app.log,
    config: {
      natsUrl: process.env['PRINTOPS_CONTROL_PUBLIC_NATS_URL'] ?? process.env['PRINTOPS_CONTROL_NATS_URL'],
      natsStream: process.env['PRINTOPS_CONTROL_NATS_STREAM'],
    },
  });
  const releaseCatalogService = new ReleaseCatalogService({
    releases: controlReleaseRepo,
  });
  const storageSettingsRepo = useSqlite
    ? new SqliteStorageSettingsRepository()
    : new InMemoryStorageSettingsRepository();
  const releaseStorageService = new ReleaseStorageService(storageSettingsRepo);
  await releaseStorageService.initialize();
  const controlCommandService = new ControlCommandService({
    commands: controlCommandRepo,
    devices: controlDeviceRepo,
    audit: controlAuditRepo,
    natsPublisher: controlRole === 'control-plane' && controlTransportConfig
      ? async (subject, payload, opts) => {
          if (!controlPlaneTransport || !opts?.msgId) {
            throw new Error('control JetStream transport is not ready for command publication');
          }
          await controlPlaneTransport.publishCommand(subject, payload, opts.msgId);
          return { acknowledged: true };
        }
      : undefined,
  });
  const stopDeviceControlConnection = async () => {
    activeControlAgent?.stopHeartbeat();
    activeControlAgent = undefined;
    const prevTransport = deviceControlTransport;
    deviceControlTransport = undefined;
    if (prevTransport) {
      await prevTransport.stop();
    }
    lastAuthenticatedControlHeartbeatAt = 0;
  };

  const startDeviceControlConnection = async () => {
    await stopDeviceControlConnection();
    if (!deviceIdentityStore.isEnrolled()) return;
    const deviceId = deviceIdentityStore.getDeviceId();
    if (!deviceId) return;
    const envWithStored = deviceIdentityStore.controlPlaneEnv(process.env);
    const deviceCfg = envWithStored['PRINTOPS_CONTROL_NATS_URL']
      ? controlPlaneTransportConfigFromEnv({ role: 'device', deviceId }, envWithStored)
      : undefined;
    if (!deviceCfg || deviceCfg.role !== 'device') {
      app.log.info('control agent is offline: PRINTOPS_CONTROL_NATS_URL is not configured');
      return;
    }
    const agent = new PrintOpsControlAgent({
      identityStore: deviceIdentityStore,
      otaService: otaUpdateService,
      getPrintStatus: () => otaUpdateService.getPrintSystemStatus(),
      applyContentBundle: (bundle, onProgress) => controlContentSyncService.applyBundle(bundle, onProgress),
      getClientContentIndex: () => controlContentSyncService.createClientContentIndex(),
      exportClientContent: (kind, code) => controlContentSyncService.createClientContentBundle(kind, code),
      // Web Control mirrors this station's job history from the heartbeat, since
      // a control plane on another network cannot open an inbound HTTP connection
      // to the station. Redaction happens here, before anything leaves the host.
      getRecentSyncedJobs: async () => {
        const jobs = await jobRepo.findAll({ limit: HEARTBEAT_JOB_SOURCE_LIMIT });
        return jobs.map((job) => jobToControlSyncedJob(job, deviceId));
      },
      eventPublisher: async (subject, event) => {
        const deviceToken = deviceIdentityStore.getDeviceToken();
        if (!deviceControlTransport || !deviceToken) {
          throw new Error('control JetStream transport is not ready for device event publication');
        }
        const signed = signControlMessageWithToken(deviceToken, event);
        await deviceControlTransport.publishEvent(
          subject,
          signed as unknown as Record<string, unknown>,
          event.eventId,
        );
      },
      heartbeatPublisher: async (subject, heartbeat) => {
        const deviceToken = deviceIdentityStore.getDeviceToken();
        if (!deviceControlTransport || !deviceToken) {
          throw new Error('control JetStream transport is not ready for heartbeat publication');
        }
        const signed = signControlMessageWithToken(deviceToken, heartbeat);
        await deviceControlTransport.publishHeartbeat(
          subject,
          signed as unknown as Record<string, unknown>,
          `heartbeat-${heartbeat.deviceId}-${heartbeat.timestamp}`,
        );
      },
      onHeartbeatAcknowledged: () => { lastAuthenticatedControlHeartbeatAt = Date.now(); },
      logger: app.log,
    });
    activeControlAgent = agent;
    deviceControlTransport = await startControlPlaneTransport(deviceCfg, {
      onCommand: async (message, subject) => {
        if (subject !== `printops.control.command.${deviceId}`) {
          app.log.warn({ subject }, 'discarding command delivered on an unexpected subject');
          return;
        }
        const signed = parseSignedControlMessage(message);
        const deviceToken = deviceIdentityStore.getDeviceToken();
        if (!signed || !deviceToken || !verifyControlMessageWithToken(
          deviceToken,
          signed.payload,
          signed.signature,
        )) {
          app.log.warn({ subject }, 'discarding unauthenticated control command');
          return;
        }
        const command = signed.payload as unknown as ControlCommandEnvelope;
        await agent.handleCommand(command, { waitForCompletion: true });
      },
    }, { logger: app.log, allowOfflineStartup: true });
    agent.startHeartbeat();
  };

  if (controlTransportConfig && controlRole === 'control-plane') {
    controlPlaneTransport = await startControlPlaneTransport(controlTransportConfig, {
      onEvent: async (message, subject) => {
        const signed = parseSignedControlMessage(message);
        const deviceId = deviceIdFromControlSubject(subject, 'event');
        if (!signed || !deviceId) {
          app.log.warn({ subject }, 'discarding malformed control event');
          return;
        }
        const authenticated = await webControlRegistry.authenticateDeviceMessage(
          deviceId,
          signed.payload,
          signed.signature,
        );
        if (!authenticated) {
          app.log.warn({ subject }, 'discarding unauthenticated control event');
          return;
        }
        await controlCommandService.handleDeviceEvent(signed.payload as unknown as ControlOtaTransitionEvent);
      },
      onHeartbeat: async (message, subject) => {
        const signed = parseSignedControlMessage(message);
        const deviceId = deviceIdFromControlSubject(subject, 'heartbeat');
        if (!signed || !deviceId) {
          app.log.warn({ subject }, 'discarding malformed control heartbeat');
          return;
        }
        const authenticated = await webControlRegistry.authenticateDeviceMessage(
          deviceId,
          signed.payload,
          signed.signature,
        );
        if (!authenticated) {
          app.log.warn({ subject }, 'discarding unauthenticated control heartbeat');
          return;
        }
        await webControlRegistry.recordHeartbeat(signed.payload as unknown as DeviceHeartbeatPayload);
      },
    }, { logger: app.log, allowOfflineStartup: true });
  } else if (controlTransportConfig && controlRole === 'device') {
    await startDeviceControlConnection();
  } else if (deviceIdentityStore.isEnrolled()) {
    app.log.info('control agent is offline: PRINTOPS_CONTROL_NATS_URL is not configured');
  }

  // Web Control's incoming-jobs view mirrors every station the control plane knows.
  // The sweep keeps that mirror current without a manual Sync press, and it covers any
  // station that appears by enrollment, announce or discovery — no per-station setup.
  // Not started under the unit-test environment, where it would only issue unawaited
  // network calls between assertions.
  const stopJobSyncLoop = controlRole === 'control-plane' && process.env['NODE_ENV'] !== 'test'
    ? webControlRegistry.startJobSyncLoop()
    : undefined;

  app.addHook('onClose', async () => {
    stopJobSyncLoop?.();
    await stopDeviceControlConnection();
    await controlPlaneTransport?.stop();
  });

  // Health check (no auth). /api is the canonical dashboard namespace; the
  // root alias remains for runner/deployment compatibility.
  const health = async () => ({
    status: 'ok',
    uptime: process.uptime(),
    version: process.env['PRINTOPS_APP_VERSION'] ?? 'development',
  });
  app.get('/health', health);
  app.get('/api/health', health);

  // Readiness is the probe a supervisor must use. Unlike /health it fails when
  // the store is unusable, so a task whose database died is replaced instead of
  // staying "healthy" while every database request returns 500. It also reports
  // 503 as soon as graceful shutdown starts, which is the signal Swarm needs to
  // stop routing to this task.
  // A failing readiness probe makes the orchestrator stop the task, so record
  // *why* it answered 503 (throttled) instead of leaving the log silent.
  let lastUnreadyLogAt = 0;
  const readiness = async (_req: FastifyRequest, reply: FastifyReply) => {
    const database = probeDatabase();
    const ready = !useSqlite || database.ok;
    if (!ready && Date.now() - lastUnreadyLogAt > 30_000) {
      lastUnreadyLogAt = Date.now();
      // eslint-disable-next-line no-console
      console.warn(`[health] /health/ready 503: database ${database.state}${database.error ? ` (${database.error})` : ''}`);
    }
    return reply
      .status(ready ? 200 : 503)
      .header('Cache-Control', 'no-store')
      .send({
        status: ready ? 'ready' : 'unavailable',
        uptime: process.uptime(),
        version: process.env['PRINTOPS_APP_VERSION'] ?? 'development',
        database: useSqlite ? database : { ok: true, state: 'ready', mode: 'memory' },
        // What operator UI this process actually serves, so a deployed revision
        // can be matched against the repo without opening a browser.
        web: spaStatic.buildInfo() ?? null,
      });
  };
  app.get('/health/ready', readiness);
  app.get('/api/health/ready', readiness);
  // Deployment provenance for the SPA bundle. Read-only and cache-bypassing: it
  // is how a "the fix is deployed but the UI still drags wrong" report is
  // settled — compare `web.entry` here with apps/web/dist/index.html.
  const appBuild = async (_req: FastifyRequest, reply: FastifyReply) => {
    const web = spaStatic.buildInfo();
    if (!web) {
      return reply.status(503).header('Cache-Control', 'no-store').send({
        error: 'No built SPA is being served by this process',
        version: process.env['PRINTOPS_APP_VERSION'] ?? 'development',
        staticRoots,
      });
    }
    return reply.header('Cache-Control', 'no-store').send({
      version: process.env['PRINTOPS_APP_VERSION'] ?? 'development',
      web,
    });
  };
  app.get('/api/v1/app-build', appBuild);

  // Routes — internal dashboard API. Keep the root registration temporarily
  // for existing runners/integrations, while the dashboard exclusively uses
  // /api so its client-side /jobs, /printers and /runners routes cannot collide.
  const registerDashboardRoutes = async (api: import('fastify').FastifyInstance) => {
    await authRoutes(api, {
      users: userRepo,
      runnerBootstrapSecret: process.env['PRINTOPS_RUNNER_BOOTSTRAP_SECRET'],
    });
    await printerRoutes(api, { printers: printerRepo, createPrinter, updatePrinterMetadata: new UpdatePrinterMetadataService(printerRepo, auditRepo), getPrinterStatus, registry, cups, cupsSettings, cupsAdmin, cupsProvisioning });
    await jobRoutes(api, { jobs: jobRepo, traces: traceRepo, createJob, executeJob, reprintJob, cancelJob, jobPreview });
    await runnerRoutes(api, { runners: runnerRepo, jobs: jobRepo, registerRunner, runnerHeartbeat, runnerLifecycle });
    await auditRoutes(api, { audit: auditRepo });
    await exportRoutes(api, { exportJobs, audit: auditRepo, printers: printerRepo, exporter });
  };
  await app.register(registerDashboardRoutes);
  await app.register(registerDashboardRoutes, { prefix: '/api' });

  // Routes — external API v1
  await app.register(async (v1) => {
    await v1PrintJobRoutes(v1, { jobs: jobRepo, traces: traceRepo, dynamicPrint, cancelJob, executeJob, apiKeyHook, intakeLog: intakeAttemptRepo, intakeCallbacks: intakeOutcomeCallbacks });
    await v1PrinterPrintRoutes(v1, { dynamicPrint, apiKeyHook, intakeLog: intakeAttemptRepo, intakeCallbacks: intakeOutcomeCallbacks });
    await v1PrintFlowRoutes(v1, {
      printIntake: () => natsManager.getConfig(),
      natsStatus: () => natsManager.getStatus(),
      natsTest: () => natsManager.testConnection(),
      natsSettingsRead: async () => {
        const stored = await natsSettingsStore.read();
        if (stored) return { settings: stored, source: 'file' as const };
        const active = natsManager.getConfig();
        if (active) return { settings: natsSettingsFromConfig(active), source: 'env' as const };
        return { settings: DEFAULT_NATS_SETTINGS, source: 'default' as const };
      },
      natsSettingsSave: async (input: unknown) => {
        const settings = validateNatsSettings(input);
        let cfg: PrintIntakeConfig | undefined;
        if (settings.enabled) {
          try {
            cfg = printIntakeConfigFromSettings(settings);
          } catch (error) {
            // printIntakeConfigFor enforces the client-scoped durable/subject
            // rules; surface its message as the 400 the dashboard shows.
            throw new ValidationError(error instanceof Error ? error.message : String(error));
          }
        }
        await natsSettingsStore.save(settings);
        const status = await applyNatsSettings(cfg, settings.subjectPrefix);
        app.log.info(
          { file: natsSettingsStore.file, enabled: settings.enabled, state: status.state },
          'NATS print-intake settings applied at runtime',
        );
        return { settings, source: 'file' as const, status };
      },
      intakeLog: intakeAttemptRepo,
      audit: auditRepo,
      runtimeArchitecture,
    });
    await v1PrinterRoutes(v1, { printers: printerRepo, getPrinterStatus, apiKeyHook });
    await v1EventsRoutes(v1, { eventBus, apiKeyHook, corsOrigin });
    await v1ExportRoutes(v1, { exportJobs, audit: auditRepo, exporter, apiKeyHook });
    await v1RunnerPrinterRoutes(v1, { discoveredPrinters: discoveredPrinterRepo, syncDiscovery, registerDiscovered });
    await v1NetworkPrinterSearchRoutes(v1, { searches: networkSearches });
    await v1LocationBindingRoutes(v1, { bindings: locationBindingRepo, locations: locationPrinters });
    await v1RunnerJobRoutes(v1, { jobs: jobRepo, printers: printerRepo, traces: traceRepo, audit: auditRepo, events: eventBus, runners: runnerRepo });
    await templateRoutes(v1, { templates: templateRepo, papers: paperRepo, bindings: bindingRepo, printers: printerRepo, renderer: templateRenderer, audit: auditRepo });
    await printerCalibrationRoutes(v1, { calibrations: calibrationRepo, printers: printerRepo, papers: paperRepo, audit: auditRepo, createJob, executeJob });
    await printAcceptanceRoutes(v1, { calibrations: calibrationRepo, printers: printerRepo, papers: paperRepo, audit: auditRepo });
    await sandboxRoutes(v1, { sandbox: sandboxSvc, connectivity: connectivitySvc, audit: auditRepo });
    await webhookRoutes(v1, { endpoints: webhookEndpointRepo, policies: webhookPolicyRepo, templates: templateRepo, papers: paperRepo, renderer: templateRenderer, intake: dynamicIntake, audit: auditRepo, createJob, executeJob, getPrinterStatus, logger: app.log, callbackSender: httpCallbackSender, callbackNats: routeNatsPublisher, callbackAttemptLog: webhookCallbackAttemptRepo, callbackDeliveries: callbackDeliveryRepo });
    await paperProfileImportRoutes(v1, { importService: importPaperProfile });
    await v1UserRoutes(v1, { users: userRepo });
    await serviceAccountRoutes(v1, { serviceAccounts: serviceAccountRepo, audit: auditRepo });
    await databaseBackupRoutes(v1, { audit: auditRepo, sqliteEnabled: useSqlite });
    await readinessRoutes(v1, {
      runtimeArchitecture,
      natsStatus: () => natsManager.getStatus(),
      sqliteEnabled: useSqlite,
      printers: printerRepo,
      runners: runnerRepo,
      discoveredPrinters: discoveredPrinterRepo,
      webhookEndpoints: webhookEndpointRepo,
      intakeAttempts: intakeAttemptRepo,
      callbackAttempts: webhookCallbackAttemptRepo,
      callbackDeliveries: callbackDeliveryRepo,
      audit: auditRepo,
      internalToken: otaConfig.healthToken,
    });
    await otaRoutes(v1, {
      service: otaUpdateService,
      internalToken: otaConfig.healthToken,
      contentSync: controlContentSyncService,
      deviceInfo: getLocalControlDeviceInfo,
      onControlAgentHeartbeat: () => { lastAuthenticatedControlHeartbeatAt = Date.now(); },
    });
    v1.get('/control/device-info', async (_req, reply) => {
      const identity = deviceIdentityStore.getIdentity();
      return reply.send({
        installationId: identity.installationId,
        deviceId: identity.deviceId,
        hostname: os.hostname(),
        platform: process.platform === 'win32' ? 'windows-x64' : process.platform,
        architecture: process.arch,
        appVersion: process.env['PRINTOPS_APP_VERSION'] || '0.1.32',
        schemaVersion: CURRENT_SCHEMA_VERSION,
        capabilities: LOCAL_CONTROL_CAPABILITIES,
        status: 'READY',
      });
    });

    v1.get('/control/client-status', async (_req, reply) => {
      const identity = deviceIdentityStore.getIdentity();
      const latestRemoteCommand = deviceIdentityStore.getLatestControlCommand();
      const isEnrolled = deviceIdentityStore.isEnrolled();
      let otaState = 'IDLE';
      try {
        const otaStatus = await otaUpdateService.getStatus();
        otaState = otaStatus.state.state;
      } catch {
        // ignore
      }
      const isRecoveryBlocked = ['ROLLBACK_FAILED', 'RECOVERY_REQUIRED'].includes(otaState);
      const recentlyContacted = (Date.now() - lastAuthenticatedControlHeartbeatAt) < 90_000;
      // Enrollment is identity, not liveness. Presence requires an acknowledged
      // NATS heartbeat reported by the in-process agent or authenticated sidecar.
      const visibleToControlPlane = isEnrolled && recentlyContacted;
      const otaReady = visibleToControlPlane && !isRecoveryBlocked;

      return reply.send({
        deviceId: identity.deviceId,
        installationId: identity.installationId,
        hostname: identity.hostname,
        isEnrolled,
        visibleToControlPlane,
        otaReady,
        otaState,
        remoteCommand: latestRemoteCommand ? {
          commandType: latestRemoteCommand.commandType,
          targetVersion: latestRemoteCommand.targetVersion,
          state: latestRemoteCommand.lastCommandState,
          replayStatus: latestRemoteCommand.replayStatus,
          progress: latestRemoteCommand.progress,
          updatedAt: latestRemoteCommand.lastCommandAt,
        } : null,
        // Endpoints this installation was issued at enrollment; null until it
        // is enrolled. Lets the UI show what the client is connecting to.
        controlPlane: deviceIdentityStore.getControlPlane() ?? null,
        connectionState: visibleToControlPlane ? 'ONLINE' : 'DISCONNECTED',
      });
    });

    v1.post(
      '/control/client-enroll',
      { onRequest: [requirePermission('control:manage')] },
      async (req, reply) => {
        const body = (req.body ?? {}) as { controlPlaneUrl?: string; enrollmentToken?: string };
        const rawUrl = body.controlPlaneUrl?.trim() ?? '';
        const token = body.enrollmentToken?.trim() ?? '';
        if (!rawUrl || !token) {
          return reply.status(400).send({ error: 'controlPlaneUrl and enrollmentToken are required' });
        }
        let baseUrl: string;
        try {
          const parsed = new URL(rawUrl);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new Error('URL must start with http:// or https://');
          }
          baseUrl = parsed.toString().replace(/\/+$/, '');
        } catch (err) {
          return reply.status(400).send({
            error: err instanceof Error ? err.message : 'Invalid Web Control URL',
          });
        }

        const current = deviceIdentityStore.getIdentity();
        let enrollResponse: Response;
        try {
          enrollResponse = await fetch(`${baseUrl}/api/v1/control/enroll`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              enrollmentToken: token,
              installationId: current.installationId,
              hostname: os.hostname(),
              platform: process.platform,
              architecture: process.arch,
              appVersion: process.env['PRINTOPS_APP_VERSION'] ?? current.appVersion,
              schemaVersion: CURRENT_SCHEMA_VERSION,
              runnerVersion: current.runnerVersion,
            }),
          });
        } catch (err) {
          return reply.status(502).send({
            error: `Could not reach Web Control at ${baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
          });
        }

        if (!enrollResponse.ok) {
          const detail = (await enrollResponse.text()).slice(0, 300);
          return reply.status(enrollResponse.status).send({
            error: `Web Control rejected enrollment (HTTP ${enrollResponse.status}): ${detail}`,
          });
        }

        const enrollment = (await enrollResponse.json()) as {
          deviceId?: string;
          deviceToken?: string;
          siteId?: string;
          controlPlane?: { natsUrl?: string; stream?: string };
        };
        if (
          !enrollment.deviceId?.trim()
          || !enrollment.deviceToken?.trim()
          || !enrollment.controlPlane?.natsUrl?.trim()
          || !enrollment.controlPlane?.stream?.trim()
        ) {
          return reply.status(502).send({ error: 'Web Control returned incomplete device credentials' });
        }

        await stopDeviceControlConnection();
        deviceIdentityStore.recordEnrollment(
          enrollment.deviceId.trim(),
          enrollment.deviceToken.trim(),
          enrollment.siteId?.trim() || undefined,
          {
            natsUrl: enrollment.controlPlane.natsUrl.trim(),
            stream: enrollment.controlPlane.stream.trim(),
          },
        );
        await startDeviceControlConnection();

        return reply.send({
          deviceId: enrollment.deviceId.trim(),
          natsUrl: enrollment.controlPlane.natsUrl.trim(),
          stream: enrollment.controlPlane.stream.trim(),
        });
      },
    );

    v1.post(
      '/control/client-disconnect',
      { onRequest: [requirePermission('control:manage')] },
      async (_req, reply) => {
        await stopDeviceControlConnection();
        deviceIdentityStore.clearEnrollment();
        return reply.send({ disconnected: true });
      },
    );
    await controlRoutes(v1, {
      registry: webControlRegistry,
      commands: controlCommandService,
      releases: releaseCatalogService,
      audit: controlAuditRepo,
      content: controlContentSyncService,
      storage: releaseStorageService,
      jobs: jobRepo,
      reprintJob,
      jobPreview,
      localDeviceId: () => deviceIdentityStore.getIdentity().deviceId,
      localInstallationId: () => deviceIdentityStore.getIdentity().installationId,
      localDeviceToken: () => deviceIdentityStore.getDeviceToken(),
      internalToken: otaConfig.healthToken,
    });
  }, { prefix: '/api/v1', bodyLimit: 12 * 1024 * 1024 });

  // Point the acceptance/result callback senders at NATS only when the intake
  // transport is actually configured for this process.
  applyNatsCallbackWiring(Boolean(printIntakeCfg));
  natsManager.start();
  app.addHook('onClose', async () => { await natsManager.stop(); });
  otaPolicyWorker.start();
  app.addHook('onClose', async () => { otaPolicyWorker.stop(); });

  // Landing page — serve Vite index.html if available, otherwise inline UI
  app.get('/', async (req, reply) => {
    if (spaStatic.sendIndex(req, reply)) return reply;
    // Fallback inline UI
    return reply.type('text/html').send(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PrintOps</title><style>body{font-family:system-ui;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#1e1e2e;color:#cdd6f4}a{color:#89b4fa}</style></head><body><div style="text-align:center;max-width:400px"><h1 style="font-size:2rem;margin-bottom:.5rem">🖨️ PrintOps</h1><p style="color:#9ca3af">Print Gateway — API + Dashboard</p><div style="margin:2rem 0"><p>✅ API running on port ${process.env['PORT'] ?? 3001}</p><p>📋 <a href="/api/v1/templates">Templates</a> · <a href="/api/v1/sandbox/run">Sandbox</a></p><p>🔌 <a href="/api/v1/connectivity/report">Connectivity Report</a></p></div></div></body></html>`);
  });

  // Serve static files (JS, CSS, assets) for unmatched GET/HEAD. Hashed files
  // are immutable; index.html and other unhashed files revalidate (304).
  app.setNotFoundHandler(async (req, reply) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return reply.status(404).send({ error: 'Not found' });
    }
    const urlPath = new URL(req.url, 'http://x').pathname;
    if (spaStatic.sendFile(req, reply, urlPath)) return reply;
    // SPA fallback
    if (spaStatic.sendIndex(req, reply)) return reply;
    return reply.status(404).send({ error: 'Not found' });
  });

  return {
    app,
    executeJob,
    queue,
    jobRepo,
    printerRepo,
    serviceAccountRepo,
    eventBus,
    callbackDeliveryRepo,
    resultCallbackDispatcher,
    DEV_API_KEY: devKey,
  };
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>;
  }
}
