import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../app.js';
import type { JobRepositoryPort, JobStatus } from '@printerops/domain';

/**
 * Operator-facing cancel: POST /jobs/:id/cancel and POST /api/jobs/:id/cancel.
 *
 * These live on the dashboard `jobRoutes` (registered at both prefixes for the
 * runners' legacy root API and the dashboard's /api namespace), so the tests
 * drive the real app: real JWT, real requirePermission('job:cancel') guard and
 * the real CancelJobService with in-memory repositories (DB_MODE=memory).
 */
const ENV_KEYS = ['DB_MODE', 'PRINTOPS_DEV_SEED', 'PRINTOPS_RELEASES_DIR'] as const;

type SavedEnv = Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>;

describe('operator cancel endpoint', () => {
  let app: FastifyInstance;
  let jobRepo: JobRepositoryPort;
  let ownerToken: string;
  let operatorToken: string;
  let operatorId: string;
  let viewerToken: string;
  let viewerId: string;
  let releasesDirectory: string;
  let savedEnv: SavedEnv;
  let seq = 0;

  async function login(email: string) {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email, password: 'Dev-password1!' },
    });
    expect(response.statusCode).toBe(200);
    return response.json() as { token: string; user: { id: string; role: string } };
  }

  /** Seed a job in `status` directly through the repo — cancel semantics are
   *  about state transitions, not intake, so the intake path would only add noise. */
  async function seedJob(status: JobStatus, createdBy = 'intake-service') {
    seq += 1;
    const id = `operator-cancel-job-${seq}`;
    const job = await jobRepo.create({
      id,
      traceId: `operator-cancel-trace-${seq}`,
      correlationId: `operator-cancel-corr-${seq}`,
      printerId: 'printer-cancel-1',
      printerCode: 'PRINTER_CANCEL',
      createdBy,
      mimeType: 'text/html',
      copies: 1,
      duplex: false,
      colorMode: 'auto',
      // Redaction check: this must never appear in a response body.
      renderedPrintPayload: '<p>rendered-payload-must-not-leak</p>',
      metadata: {},
    });
    if (status !== 'ACCEPTED') {
      await jobRepo.update(id, { status });
    }
    return job;
  }

  beforeEach(async () => {
    savedEnv = {};
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
    releasesDirectory = mkdtempSync(join(tmpdir(), 'printops-operator-cancel-'));
    process.env['DB_MODE'] = 'memory';
    process.env['PRINTOPS_DEV_SEED'] = 'true';
    process.env['PRINTOPS_RELEASES_DIR'] = releasesDirectory;

    const built = await buildApp({ jwtSecret: 'operator-cancel-test-secret' });
    app = built.app;
    jobRepo = built.jobRepo;

    ownerToken = (await login('sysadmin@printerops.local')).token;
    const operator = await login('user@printerops.local');
    operatorToken = operator.token;
    operatorId = operator.user.id;
    const viewer = await login('viewer@printerops.local');
    viewerToken = viewer.token;
    viewerId = viewer.user.id;
  });

  afterEach(async () => {
    await app.close();
    for (const key of ENV_KEYS) {
      const value = savedEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(releasesDirectory, { recursive: true, force: true });
  });

  it('returns 403 for a VIEWER without job:cancel and leaves the job QUEUED', async () => {
    const job = await seedJob('QUEUED');

    const response = await app.inject({
      method: 'POST',
      url: `/api/jobs/${job.id}/cancel`,
      headers: { authorization: `Bearer ${viewerToken}` },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'Missing permission: job:cancel' });
    expect((await jobRepo.findById(job.id))?.status).toBe('QUEUED');
  });

  it('does not let a VIEWER cancel a job they happen to have created', async () => {
    const job = await seedJob('QUEUED', viewerId);

    const response = await app.inject({
      method: 'POST',
      url: `/jobs/${job.id}/cancel`,
      headers: { authorization: `Bearer ${viewerToken}` },
    });

    expect(response.statusCode).toBe(403);
    expect((await jobRepo.findById(job.id))?.status).toBe('QUEUED');
  });

  it('cancels a QUEUED (pre-dispatch) job with 200 and the documented body', async () => {
    const job = await seedJob('QUEUED');

    const response = await app.inject({
      method: 'POST',
      url: `/api/jobs/${job.id}/cancel`,
      headers: { authorization: `Bearer ${operatorToken}` },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      id: job.id,
      status: 'CANCELLED',
      cancel_outcome: 'CANCELLED',
    });
    // Same redaction as every other dashboard job payload.
    expect(body).not.toHaveProperty('renderedPrintPayload');
    expect(body['finishedAt']).toEqual(expect.any(String));

    const persisted = await jobRepo.findById(job.id);
    expect(persisted?.status).toBe('CANCELLED');
    expect(persisted?.finishedAt).toBeInstanceOf(Date);
  });

  it('returns 202 for a PRINTING (post-dispatch) job and records a best-effort request', async () => {
    const job = await seedJob('PRINTING');

    const response = await app.inject({
      method: 'POST',
      url: `/api/jobs/${job.id}/cancel`,
      headers: { authorization: `Bearer ${operatorToken}` },
    });

    expect(response.statusCode).toBe(202);
    const body = response.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      id: job.id,
      status: 'PRINTING',
      cancel_outcome: 'CANCEL_REQUESTED',
    });
    expect(body).not.toHaveProperty('renderedPrintPayload');

    // Best-effort: the executor's verdict still owns the status, the request is
    // only recorded on the job for the worker/operator to see.
    const persisted = await jobRepo.findById(job.id);
    expect(persisted?.status).toBe('PRINTING');
    expect(persisted?.metadata['cancelRequested']).toEqual({
      by: operatorId,
      at: expect.any(String),
    });
  });

  it('maps a terminal job to its AppError status and leaves it terminal', async () => {
    const job = await seedJob('SUCCESS');

    const response = await app.inject({
      method: 'POST',
      url: `/api/jobs/${job.id}/cancel`,
      headers: { authorization: `Bearer ${operatorToken}` },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json() as { error: string; message: string };
    expect(body.error).toBe('VALIDATION_ERROR');
    expect(body.message).toContain("Cannot cancel job in status 'SUCCESS'");
    expect((await jobRepo.findById(job.id))?.status).toBe('SUCCESS');
  });

  it('returns 404 NOT_FOUND for an unknown job id', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/jobs/does-not-exist/cancel',
      headers: { authorization: `Bearer ${operatorToken}` },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: 'NOT_FOUND',
      message: "Job with id 'does-not-exist' not found",
    });
  });

  it('is also served on the legacy root prefix (/jobs/:id/cancel)', async () => {
    const job = await seedJob('VALIDATED');

    const response = await app.inject({
      method: 'POST',
      url: `/jobs/${job.id}/cancel`,
      headers: { authorization: `Bearer ${operatorToken}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      id: job.id,
      status: 'CANCELLED',
      cancel_outcome: 'CANCELLED',
    });
  });

  it('attributes the cancel to the JWT subject, not to a body-supplied actor', async () => {
    const job = await seedJob('QUEUED');

    const response = await app.inject({
      method: 'POST',
      url: `/api/jobs/${job.id}/cancel`,
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: { actorId: 'user-admin', cancelledBy: 'spoofed-actor', id: 'some-other-job' },
    });

    expect(response.statusCode).toBe(200);
    // The route param wins over the body: a body cannot retarget the cancel.
    expect(response.json()).toMatchObject({ id: job.id, status: 'CANCELLED' });

    const audit = await app.inject({
      method: 'GET',
      url: `/api/audit-logs?resourceType=job&resourceId=${job.id}`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(audit.statusCode).toBe(200);
    const cancelled = (audit.json() as Array<{ action: string; actorId: string }>)
      .filter((entry) => entry.action === 'job.cancelled');
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]?.actorId).toBe(operatorId);
  });
});
