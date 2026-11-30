import { buildApp } from './app.js';
import { beginShutdown, closeDatabase, registerShutdownHandler } from './infra/db/sqlite.js';

const PORT = Number(process.env['PORT'] ?? 31415);
const HOST = process.env['HOST'] ?? '0.0.0.0';

/**
 * How long the process may take to drain before it is killed anyway.
 *
 * Must stay below the supervisor's kill deadline: Docker's `stop_grace_period`
 * (Swarm `deploy.stop_grace_period`, default 10 s) is the reference. Exiting
 * before it is what prevents SIGKILL mid-write and a restart loop.
 */
const SHUTDOWN_TIMEOUT_MS = Number(process.env['PRINTOPS_SHUTDOWN_TIMEOUT_MS'] ?? 20_000);

type App = Awaited<ReturnType<typeof buildApp>>['app'];

let shuttingDown = false;

/**
 * Single owner of the shutdown order: stop accepting work, let in-flight
 * requests finish against a live database, then close the store and exit.
 *
 * Closing the store first (the previous behaviour) left the Fastify listener
 * accepting requests for the whole Docker grace window, so every request that
 * arrived after SIGTERM failed with a raw database error — the "dev login HTTP
 * 500" seen on Swarm when the runner started next to a replaced app task.
 */
async function shutdown(app: App, reason: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  // Name what was running when the signal arrived: a supervisor restart loop
  // looks like "the app shuts itself down" unless the log carries the uptime and
  // whether requests were still being served.
  // eslint-disable-next-line no-console
  console.log(
    `[server] ${reason} received after ${Math.round(process.uptime())}s uptime; draining (timeout ${SHUTDOWN_TIMEOUT_MS}ms)`,
  );
  const forceExit = setTimeout(() => {
    // eslint-disable-next-line no-console
    console.error('[server] graceful shutdown timed out; exiting before the supervisor kills the task');
    process.exit(exitCode === 0 ? 1 : exitCode);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  try {
    // 1. Stop accepting new connections and wait for in-flight requests. The
    //    database is still open here, so a request that is already running can
    //    complete instead of failing halfway through.
    await app.close();
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(`[server] error while closing the HTTP listener: ${error instanceof Error ? error.message : String(error)}`);
  }

  try {
    // 2. Flip the store to 503 mode for anything still holding a reference,
    //    then flush and close it exactly once.
    beginShutdown();
    closeDatabase();
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(`[server] error while closing the database: ${error instanceof Error ? error.message : String(error)}`);
  }

  clearTimeout(forceExit);
  // eslint-disable-next-line no-console
  console.log('[server] shutdown complete');
  process.exit(exitCode);
}

async function main() {
  let app: App;
  try {
    ({ app } = await buildApp());
  } catch (error) {
    // An unhandled rejection here used to leave no log, no exit-code
    // discipline and no readiness story — only a crash-looping task.
    // eslint-disable-next-line no-console
    console.error(
      '[server] buildApp() failed; refusing to serve without a usable database. '
      + `${error instanceof Error ? error.message : String(error)}`,
    );
    try { closeDatabase({ save: false }); } catch { /* nothing to persist */ }
    process.exit(1);
    return;
  }

  // The database signal handlers delegate to this coordinator so the store can
  // never be closed while the listener is still up.
  registerShutdownHandler((signal) => { void shutdown(app, String(signal)); });

  try {
    await app.listen({ port: PORT, host: HOST });
    // eslint-disable-next-line no-console
    console.log(`API server running at http://${HOST}:${PORT}`);
  } catch (err) {
    app.log.error(err);
    await shutdown(app, 'listen failure', 1);
  }
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(`[server] fatal startup error: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  try { closeDatabase({ save: false }); } catch { /* nothing to persist */ }
  process.exit(1);
});
