import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@printerops/shared';
import { buildApp } from '../app.js';
import {
  beginShutdown,
  closeDatabase,
  databaseStatus,
  getDb,
  initDatabase,
  probeDatabase,
  registerShutdownHandler,
} from '../infra/db/sqlite.js';

const SQL_WASM_PATH = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm');

const originalDbMode = process.env['DB_MODE'];
const originalDbPath = process.env['PRINTOPS_DB_PATH'];
const originalWasmPath = process.env['SQL_WASM_PATH'];
const originalDevSeed = process.env['PRINTOPS_DEV_SEED'];

let tempDir: string;

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'printops-db-lifecycle-'));
  process.env['DB_MODE'] = 'sqlite';
  process.env['PRINTOPS_DB_PATH'] = join(tempDir, 'printops.db');
  process.env['SQL_WASM_PATH'] = SQL_WASM_PATH;
  process.env['PRINTOPS_DEV_SEED'] = 'false';
  await initDatabase();
});

afterEach(async () => {
  await closeDatabase({ save: false });
  process.env['DB_MODE'] = originalDbMode;
  process.env['PRINTOPS_DB_PATH'] = originalDbPath;
  process.env['SQL_WASM_PATH'] = originalWasmPath;
  process.env['PRINTOPS_DEV_SEED'] = originalDevSeed;
  rmSync(tempDir, { recursive: true, force: true });
});

describe.sequential('database lifecycle under a supervisor', () => {
  it('reports ready and answers a probe after initialisation', () => {
    const probe = probeDatabase();
    expect(probe.ok).toBe(true);
    expect(probe.state).toBe('ready');
    expect(probe.dbPath).toBe(join(tempDir, 'printops.db'));
    expect(probe.schemaVersion).toBeGreaterThan(0);
  });

  it('turns a request during shutdown into a retryable 503 instead of an engine error', () => {
    beginShutdown();

    expect(() => getDb()).toThrowError(/PRINTOPS_DB_CLOSING/);

    let captured: unknown;
    try {
      getDb();
    } catch (error) {
      captured = error;
    }
    expect(captured).toBeInstanceOf(AppError);
    expect((captured as AppError).code).toBe('PRINTOPS_DB_UNAVAILABLE');
    expect((captured as AppError).statusCode).toBe(503);
    expect(probeDatabase().ok).toBe(false);
    expect(databaseStatus().state).toBe('closing');
  });

  it('reopens after a close so a supervisor restart is not poisoned by stale state', async () => {
    closeDatabase({ save: false });
    expect(databaseStatus().state).toBe('closed');
    expect(probeDatabase().ok).toBe(false);

    await initDatabase();

    expect(probeDatabase().ok).toBe(true);
    expect(databaseStatus().state).toBe('ready');
  });

  it('persists in DELETE journal mode so other SQLite clients can read the file', () => {
    // WAL marks the persisted header, so the sqlite3 CLI / backup scripts on a
    // network filesystem need -wal and -shm and fail with `disk I/O error`.
    // sql.js is in-memory, so WAL bought nothing in the first place.
    const mode = getDb().exec('PRAGMA journal_mode')[0]?.values[0]?.[0];
    expect(String(mode).toLowerCase()).toBe('delete');

    const header = readFileSync(databaseStatus().dbPath);
    expect([header[18], header[19]]).toEqual([1, 1]);
  });

  it('answers /health/ready with 200 while the store is usable', async () => {
    const { app } = await buildApp({ jwtSecret: 'db-lifecycle-health-secret' });
    try {
      const response = await app.inject({ method: 'GET', url: '/health/ready' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ status: 'ready', database: { ok: true, state: 'ready' } });
    } finally {
      await app.close();
    }
  });

  it('answers /health/ready with 503 when the store is closed', async () => {
    const { app } = await buildApp({ jwtSecret: 'db-lifecycle-unready-secret' });
    try {
      closeDatabase({ save: false });
      const response = await app.inject({ method: 'GET', url: '/health/ready' });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ status: 'unavailable', database: { ok: false } });
    } finally {
      await app.close();
    }
  });

  // Must stay last: the signal hook is installed once per process and consumed
  // by the first emitted signal.
  it('delegates SIGTERM to the coordinator instead of closing the store', () => {
    const coordinator = vi.fn();
    registerShutdownHandler(coordinator);

    process.emit('SIGTERM', 'SIGTERM');

    expect(coordinator).toHaveBeenCalledWith('SIGTERM');
    // The store must still be usable: the coordinator owns the ordering and
    // closes it only after the listener stopped.
    expect(probeDatabase().ok).toBe(true);
  });
});
