/**
 * SQLite database singleton using sql.js (pure WASM — zero native deps).
 *
 * On first access, initialises the WASM runtime, opens/creates `printops.db`,
 * runs the schema migration, and auto-saves on process exit.
 */
import initSqlJs, { type Database } from 'sql.js';
import { AppError } from '@printerops/shared';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { CURRENT_SCHEMA_VERSION, runSchemaMigration, schemaVersion } from './sqlite.schema.js';

/**
 * Lifecycle states exposed to readiness/health probes and to the HTTP error
 * layer. `closing`/`closed` must never surface as a 500 with an engine string:
 * a supervisor (Docker/Swarm `stop_grace_period`, systemd, Tauri) is allowed to
 * terminate the process, and a request that arrives in that window has to get a
 * retryable 503 so the caller can retry against the replacement task.
 */
export type DatabaseLifecycleState =
  | 'uninitialised'
  | 'initialising'
  | 'ready'
  | 'closing'
  | 'closed'
  | 'failed';

/**
 * Thrown when the database is deliberately unavailable (shutdown in progress or
 * the store never opened). `statusCode` 503 is honoured by Fastify's default
 * error handler, so callers see a retryable response instead of a 500.
 */
export class DatabaseUnavailableError extends AppError {
  constructor(state: DatabaseLifecycleState, message: string, details?: Record<string, unknown>) {
    super('PRINTOPS_DB_UNAVAILABLE', message, 503, { state, ...details });
    this.name = 'DatabaseUnavailableError';
  }
}

let _db: Database | undefined;
let _persistentDb: Database | undefined;
let _initialised = false;
let _initialising: { generation: number; promise: Promise<void> } | undefined;
let _lifecycleGeneration = 0;
let _activeGeneration: number | undefined;
let _saveQueued = false;
let _activeDbPath: string | undefined;
let _dbLockServer: Server | undefined;
let _dbLockEndpoint: string | undefined;
let _dbLockRelease: Promise<void> = Promise.resolve();
let _cleanupHandlersInstalled = false;
let _state: DatabaseLifecycleState = 'uninitialised';
let _shuttingDown = false;
let _lastSaveAt: string | undefined;
let _lastSaveError: string | undefined;
let _shutdownHandler: ((signal: NodeJS.Signals | 'shutdown') => void) | undefined;

export function databaseBackupDirectory(target = dbPath()): string {
  return `${resolve(target)}.backups`;
}

function backupTimestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/** Create a byte-for-byte copy before any migration mutates the in-memory DB. */
export function createPreMigrationBackup(target: string, fromVersion: number): string {
  const directory = databaseBackupDirectory(target);
  mkdirSync(directory, { recursive: true });
  const backup = join(
    directory,
    `printops-before-v${fromVersion}-to-v${CURRENT_SCHEMA_VERSION}-${backupTimestamp()}.db`,
  );
  copyFileSync(target, backup);
  return backup;
}

function queueSave(): void {
  if (_saveQueued) return;
  _saveQueued = true;
  queueMicrotask(() => {
    _saveQueued = false;
    try {
      saveDb();
    } catch (error) {
      // A background flush must never become an uncaught exception: on Swarm a
      // transient EIO/ENOSPC/EROFS on /data would otherwise kill the task
      // mid-write instead of letting it keep serving reads and report DEGRADED
      // through /health/ready.
      _lastSaveError = error instanceof Error ? error.message : String(error);
      // eslint-disable-next-line no-console
      console.error(`[sqlite] background save failed: ${_lastSaveError}`);
    }
  });
}

/**
 * Prove the data directory can be written before the store is opened.
 *
 * A control plane commonly mounts /data from NFS or SMB. When that mount is
 * read-only, full, or stale, the failure otherwise surfaces later as a SQLite
 * "disk I/O error" in the middle of a normal request. One probe file turns it
 * into a single startup error that names the directory, the errno and the mount
 * checks to perform.
 */
function assertStorageWritable(target: string): void {
  const directory = dirname(target);
  // A missing or non-directory parent is left to saveDb(), which already reports
  // PRINTOPS_DB_WRITE_FAILED for it.
  if (!existsSync(directory) || !statSync(directory).isDirectory()) return;
  const probe = join(directory, `.printops-write-probe-${process.pid}`);
  const renamed = `${probe}.renamed`;
  try {
    writeFileSync(probe, 'ok');
    renameSync(probe, renamed);
    unlinkSync(renamed);
  } catch (error) {
    try {
      if (existsSync(probe)) unlinkSync(probe);
      if (existsSync(renamed)) unlinkSync(renamed);
    } catch { /* best effort */ }
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown';
    throw new Error(
      `PRINTOPS_DB_STORAGE_UNAVAILABLE: cannot write to ${directory} (${code}). `
      + 'The SQLite store needs a writable directory that allows rename. Check: mount is rw, free space, '
      + 'and for NFS/SMB that the export is healthy (ESTALE/EIO/EROFS are network-filesystem faults). '
      + `A local volume is the safest place for this file. ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** DB file path — override via PRINTOPS_DB_PATH env var. */
export function dbPath(): string {
  const envPath = process.env['PRINTOPS_DB_PATH'];
  if (envPath) return resolve(envPath);
  return resolve(process.cwd(), 'printops.db');
}

/**
 * OS-owned endpoint used as an exclusive lock for one sql.js database file.
 *
 * A Windows named pipe disappears automatically when its owning process exits,
 * including crashes and forced termination. This avoids the stale-file problem
 * of conventional `.lock` files while still preventing two packaged API
 * processes from loading and later overwriting the same database snapshot.
 */
export function databaseLockEndpoint(target = dbPath()): string {
  const absolute = resolve(target);
  const canonical = process.platform === 'win32' ? absolute.toLowerCase() : absolute;
  const digest = createHash('sha256').update(canonical).digest('hex').slice(0, 32);

  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\printerops-sqljs-${digest}`;
  }
  if (process.platform === 'linux') {
    // Linux abstract sockets are kernel-owned and, like Windows named pipes,
    // cannot leave a stale filesystem entry after a crash.
    return `\0printerops-sqljs-${digest}`;
  }
  return join(tmpdir(), `printerops-sqljs-${digest}.sock`);
}

async function acquireDatabaseLock(target: string): Promise<void> {
  await _dbLockRelease;

  const endpoint = databaseLockEndpoint(target);
  const server = createServer((socket) => socket.destroy());

  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (error: NodeJS.ErrnoException) => {
      server.removeListener('listening', onListening);
      if (error.code === 'EADDRINUSE') {
        rejectListen(new Error(
          `PRINTOPS_DB_LOCKED: another PrintOps API instance is already using ${target}. `
          + 'Close the duplicate application before starting it again.',
        ));
        return;
      }
      rejectListen(new Error(`Unable to lock PrintOps database ${target}: ${error.message}`));
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolveListen();
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(endpoint);
  });

  // The API listener, not this guard, owns process lifetime. The server object
  // remains live and therefore retains the exclusive OS lock until close/crash.
  server.unref();
  _dbLockServer = server;
  _dbLockEndpoint = endpoint;
}

function beginReleaseDatabaseLock(): Promise<void> {
  const server = _dbLockServer;
  const endpoint = _dbLockEndpoint;
  _dbLockServer = undefined;
  _dbLockEndpoint = undefined;
  const previousRelease = _dbLockRelease;
  const currentRelease = server
    ? new Promise<void>((resolveClose) => {
        try {
          server.close(() => {
            // Node normally removes Unix socket files itself. This is a defensive
            // cleanup for macOS; never applies to Windows named pipes.
            if (process.platform !== 'win32' && process.platform !== 'linux'
              && endpoint && existsSync(endpoint)) {
              try { unlinkSync(endpoint); } catch { /* best effort */ }
            }
            resolveClose();
          });
        } catch {
          resolveClose();
        }
      })
    : Promise.resolve();

  // A close may race an earlier close whose callback has not fired yet. Keep
  // both in the barrier so a replacement init never binds while cleanup from
  // an older lifecycle is still pending.
  _dbLockRelease = Promise.all([previousRelease, currentRelease]).then(() => undefined);
  return _dbLockRelease;
}

function assertCurrentGeneration(generation: number): void {
  if (_lifecycleGeneration !== generation) {
    throw new Error('PRINTOPS_DB_INIT_CANCELLED: database was closed while initialisation was in progress');
  }
}

/**
 * Return the shared database through a small persistence facade.
 *
 * sql.js keeps its database in memory, so its file is only updated when
 * `export()` is called. Persisting after every direct `run()` makes writes
 * durable even when the desktop shell terminates its sidecar on close.
 */
export function getDb(): Database {
  if (_shuttingDown || _state === 'closing' || _state === 'closed') {
    throw new DatabaseUnavailableError(
      _state,
      'PRINTOPS_DB_CLOSING: the API is shutting down; retry against the replacement instance.',
    );
  }
  if (!_db) throw new Error('SQLite not initialised — call initDatabase() first');
  if (!_persistentDb) {
    _persistentDb = new Proxy(_db, {
      get(target, property) {
        const value = Reflect.get(target, property, target);
        if (property === 'run') {
          return (...args: unknown[]) => {
            const result = (value as (...runArgs: unknown[]) => unknown).apply(target, args);
            // sql.js resets getRowsModified() when exporting. Deferring the
            // export by one microtask preserves the result for callers that
            // inspect it immediately after an UPDATE/claim.
            queueSave();
            return result;
          };
        }
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as Database;
  }
  return _persistentDb;
}

/** Persist the in-memory DB buffer to disk. */
export function saveDb(): void {
  const db = _db;
  if (!db) return;
  const target = _activeDbPath ?? dbPath();
  // Never overwrite the durable copy in-place. A crash during a direct write
  // can truncate the database and erase saved profiles; rename keeps either
  // the previous or the complete new snapshot at the canonical path.
  const temporary = `${target}.${process.pid}.tmp`;
  let byteLength = 0;
  let attempt = 0;
  try {
    // export() is inside the try: a failure there is still a persistence
    // failure and must not escape the PRINTOPS_DB_WRITE_FAILED contract as a
    // bare engine error.
    const data = db.export();
    const buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    byteLength = buffer.length;
    mkdirSync(dirname(target), { recursive: true });
    // Network filesystems (NFS/SMB/GlusterFS, the usual `/data` backing for a
    // control plane) return transient EIO/ESTALE/EBUSY on rename and write. A
    // single hiccup used to surface as "disk I/O error" everywhere, so retry a
    // few times before giving up.
    for (attempt = 1; ; attempt++) {
      try {
        writeFileSync(temporary, buffer);
        renameSync(temporary, target);
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? '';
        const transient = new Set(['EIO', 'EAGAIN', 'ESTALE', 'EBUSY', 'ETIMEDOUT', 'ENOTSUP', 'EINTR']);
        if (attempt >= 3 || !transient.has(code)) throw error;
        // eslint-disable-next-line no-console
        console.warn(`[sqlite] transient ${code} while writing ${target}; retry ${attempt}/3`);
        const until = Date.now() + attempt * 150;
        while (Date.now() < until) { /* short, bounded backoff before the retry */ }
      }
    }
  } catch (error) {
    _lastSaveError = error instanceof Error ? error.message : String(error);
    throw new Error(
      `PRINTOPS_DB_WRITE_FAILED: cannot persist ${target} after ${attempt} attempt(s). `
      + 'Check free space, that the directory is writable by the printops user, and — when /data is on '
      + `NFS/SMB — that the mount is healthy and allows rename (ESTALE/EIO are network-filesystem faults). ${_lastSaveError}`,
    );
  } finally {
    if (existsSync(temporary)) {
      try { unlinkSync(temporary); } catch { /* preserve the primary DB */ }
    }
  }
  _lastSaveAt = new Date().toISOString();
  _lastSaveError = undefined;
  // eslint-disable-next-line no-console
  console.log(`[sqlite] saved ${byteLength.toLocaleString()} bytes → ${target}`);
}

/** Start the WASM runtime, create/open the DB, run migrations. */
export async function initDatabase(): Promise<void> {
  const requestedGeneration = _lifecycleGeneration;
  if (_initialised && _activeGeneration === requestedGeneration) return;

  // Concurrent buildApp()/test callers in one process share the same startup
  // operation; cross-process exclusion is provided by the OS lock below.
  const running = _initialising;
  if (running) {
    if (running.generation === requestedGeneration) return running.promise;

    // This request began after closeDatabase() cancelled an older init. Wait
    // for that task to release any lock it acquired, then start the requested
    // generation. Errors from the cancelled generation are intentionally not
    // inherited by the new lifecycle.
    try { await running.promise; } catch { /* cancelled/failed older lifecycle */ }
    assertCurrentGeneration(requestedGeneration);
    if (_initialised && _activeGeneration === requestedGeneration) return;

    // Multiple callers can wait on the same cancelled generation. The first
    // continuation starts the replacement; all later continuations must join
    // it instead of creating two lock acquisitions for the new generation.
    const replacement = _initialising;
    if (replacement?.generation === requestedGeneration) return replacement.promise;
  }

  return startDatabaseInitialisation(requestedGeneration);
}

function startDatabaseInitialisation(generation: number): Promise<void> {
  const promise = runDatabaseInitialisation(generation);
  _initialising = { generation, promise };
  return promise;
}

async function runDatabaseInitialisation(generation: number): Promise<void> {
  try {
    await initialiseDatabase(generation);
  } finally {
    if (_initialising?.generation === generation) _initialising = undefined;
  }
}

async function initialiseDatabase(generation: number): Promise<void> {
  const target = dbPath();
  _state = 'initialising';
  _shuttingDown = false;
  _lastSaveError = undefined;
  await acquireDatabaseLock(target);

  try {
    assertCurrentGeneration(generation);
    assertStorageWritable(target);
    _activeDbPath = target;

    const SQL = await initSqlJs({
      // When bundled, locate the WASM file relative to the bundle.
      // Falls back to default behaviour (node_modules) for dev.
      locateFile: (file: string) => {
        const envPath = process.env['SQL_WASM_PATH'];
        if (envPath && existsSync(envPath)) return envPath;
        const candidatePaths = [
          join(process.cwd(), file),
          join(process.cwd(), 'node_modules/sql.js/dist', file),
          join(dirname(process.execPath), file),
        ];
        for (const candidate of candidatePaths) {
          if (existsSync(candidate)) return candidate;
        }
        return file;
      },
    });

    // closeDatabase() may have run while WASM was loading. Do not read or
    // recreate the DB after that close, and do not retain the acquired lock.
    assertCurrentGeneration(generation);

    let openedExisting = false;
    if (existsSync(target)) {
      let buffer: Buffer;
      try {
        buffer = readFileSync(target);
      } catch (error) {
        throw new Error(
          `PRINTOPS_DB_READ_FAILED: cannot read ${target}. Check permissions and ensure the path is a database file. `
          + `${error instanceof Error ? error.message : String(error)}`,
        );
      }
      try {
        _db = new SQL.Database(new Uint8Array(buffer));
        const integrity = _db.exec('PRAGMA integrity_check');
        if (integrity[0]?.values[0]?.[0] !== 'ok') {
          throw new Error(`integrity_check returned ${String(integrity[0]?.values[0]?.[0] ?? 'no result')}`);
        }
      } catch (error) {
        throw new Error(
          `PRINTOPS_DB_CORRUPT: unable to open ${target}. Preserve the file and restore a verified backup. `
          + `${error instanceof Error ? error.message : String(error)}`,
        );
      }
      openedExisting = true;
      // eslint-disable-next-line no-console
      console.log(`[sqlite] opened ${target} (${buffer.length.toLocaleString()} bytes)`);
    } else {
      _db = new SQL.Database();
      // eslint-disable-next-line no-console
      console.log(`[sqlite] created new database (will save to ${target})`);
    }

    const fromVersion = schemaVersion(_db);
    let backupPath: string | undefined;
    if (openedExisting && fromVersion < CURRENT_SCHEMA_VERSION) {
      backupPath = createPreMigrationBackup(target, fromVersion);
      // eslint-disable-next-line no-console
      console.log(`[sqlite] pre-migration backup → ${backupPath}`);
    }
    try {
      runSchemaMigration(_db);
    } catch (error) {
      throw new Error(
        `PRINTOPS_DB_MIGRATION_FAILED: schema ${fromVersion} → ${CURRENT_SCHEMA_VERSION} failed. `
        + `Original database preserved${backupPath ? `; backup: ${backupPath}` : ''}. `
        + `${error instanceof Error ? error.message : String(error)}`,
      );
    }
    saveDb(); // persist initial schema

    if (!_cleanupHandlersInstalled) {
      // The signal handler exists so an unsupervised deployment (bare `node`,
      // desktop sidecar) still flushes the last snapshot. When a supervisor
      // installs its own coordinator through registerShutdownHandler(), this
      // handler delegates instead of closing the store underneath the listener
      // — that delegation is what removes the Swarm SIGTERM race where a task
      // kept accepting requests after its database had been closed.
      const cleanup = (signal: NodeJS.Signals) => {
        const handler = _shutdownHandler;
        if (handler) {
          try { handler(signal); } catch (error) {
            // eslint-disable-next-line no-console
            console.error(`[sqlite] shutdown handler failed: ${error instanceof Error ? error.message : String(error)}`);
            closeDatabase();
          }
          return;
        }
        closeDatabase();
      };
      process.once('SIGINT', () => cleanup('SIGINT'));
      process.once('SIGTERM', () => cleanup('SIGTERM'));
      process.once('beforeExit', () => closeDatabase());
      // Last-chance flush for a clean exit that never went through the
      // coordinator (tests, short-lived CLI paths).
      process.on('exit', () => {
        try { saveDb(); } catch { /* the process is already exiting */ }
      });
      _cleanupHandlersInstalled = true;
    }

    _activeGeneration = generation;
    _initialised = true;
    _state = 'ready';
  } catch (error) {
    _db?.close();
    _db = undefined;
    _persistentDb = undefined;
    _activeGeneration = undefined;
    _activeDbPath = undefined;
    _state = _shuttingDown ? 'closed' : 'failed';
    await beginReleaseDatabaseLock();
    throw error;
  }
}

/**
 * Mark the store as shutting down.
 *
 * A supervisor (Docker/Swarm, systemd, Tauri) allows a grace window between
 * SIGTERM and SIGKILL. During that window the HTTP listener may still accept a
 * request, so the database must answer with a retryable 503 instead of a raw
 * engine error (or a hang) while the process drains.
 */
export function beginShutdown(): void {
  _shuttingDown = true;
  if (_state === 'ready') _state = 'closing';
}

/**
 * Install the single process-wide shutdown coordinator.
 *
 * The API server owns the ordering (stop serving → close store → exit). The
 * DB-level SIGTERM/SIGINT handler delegates to this coordinator when present so
 * a store is never closed while the listener is still up.
 */
export function registerShutdownHandler(handler: (signal: NodeJS.Signals | 'shutdown') => void): void {
  _shutdownHandler = handler;
}

export interface DatabaseStatus {
  state: DatabaseLifecycleState;
  mode: 'sqlite';
  dbPath: string;
  schemaVersion?: number;
  lastSaveAt?: string;
  lastSaveError?: string;
}

export interface DatabaseProbe extends DatabaseStatus {
  ok: boolean;
  error?: string;
}

/** Snapshot of the store state for readiness/support output. Never throws. */
export function databaseStatus(): DatabaseStatus {
  let version: number | undefined;
  if (_db) {
    try { version = schemaVersion(_db); } catch { version = undefined; }
  }
  return {
    state: _state,
    mode: 'sqlite',
    dbPath: _activeDbPath ?? dbPath(),
    ...(version !== undefined ? { schemaVersion: version } : {}),
    ...(_lastSaveAt ? { lastSaveAt: _lastSaveAt } : {}),
    ...(_lastSaveError ? { lastSaveError: _lastSaveError } : {}),
  };
}

/**
 * Active probe used by `/health/ready`.
 *
 * sql.js keeps the whole database in WASM memory, so a closed or corrupted
 * handle fails on the first statement rather than at startup. Running one
 * trivial statement here is what turns "container reports healthy while every
 * database request 500s" into "container is unhealthy and gets replaced".
 */
export function probeDatabase(): DatabaseProbe {
  const status = databaseStatus();
  if (!_db || _shuttingDown || _state !== 'ready') {
    return { ...status, ok: false, error: `database is ${_state}` };
  }
  try {
    _db.exec('SELECT 1');
    return { ...status, ok: true };
  } catch (error) {
    return { ...status, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Close and save (explicit call for tests and the shutdown coordinator). */
export function closeDatabase(opts: { save?: boolean } = {}): void {
  _lifecycleGeneration += 1;
  _shuttingDown = true;
  if (opts.save !== false) {
    try {
      saveDb();
    } catch (error) {
      // A failed final flush must not crash the shutdown path: the previous
      // atomic snapshot is still on disk.
      _lastSaveError = error instanceof Error ? error.message : String(error);
      // eslint-disable-next-line no-console
      console.error(`[sqlite] final save failed: ${_lastSaveError}`);
    }
  }
  try { _db?.close(); } catch { /* the handle is already unusable */ }
  _db = undefined;
  _persistentDb = undefined;
  _initialised = false;
  _activeGeneration = undefined;
  _saveQueued = false;
  _activeDbPath = undefined;
  _state = 'closed';
  void beginReleaseDatabaseLock();
}
