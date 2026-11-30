# Findings — SQLite lifecycle, `/data` persistence and health semantics under Docker Swarm

**Scope:** evidence-based diagnosis only. No production code, schema, database or CUPS file was
modified. The only artifact produced by this investigation is this report.

**Reported symptoms**

1. `SQLite not initialised — call initDatabase() first`
2. `disk I/O error`
3. `/api/health` → HTTP 200 while database-dependent requests failed
4. `printops.db` file size changed substantially after the App service moved between Swarm nodes

**Deployment under test:** App image from `infra/docker/Dockerfile.app`, `DB_MODE=sqlite`,
`PRINTOPS_DATA_DIR=/data`, `PRINTOPS_DB_PATH=/data/printops.db`, App + Runner + CUPS on separate
nodes, overlay network `printops_net`.

Legend: **[V]** = verified by reading code / running a local experiment. **[H]** = hypothesis that
could not be verified at runtime here (no access to the live cluster or its logs).

---

## 1. SQLite lifecycle and the concrete races

### 1.1 What the lifecycle actually is **[V]**

| Step | Location | Behaviour |
|---|---|---|
| Init on boot | `apps/api/src/app.ts:362` | `if (useSqlite) await initDatabase();` — before any repository is constructed (`app.ts:357-359` comment). |
| Server start | `apps/api/src/server.ts:6-10` | `buildApp()` then `app.listen(...)`. **No** `app.close()`, no signal handling of its own. |
| Close | `apps/api/src/infra/db/sqlite.ts:342-348` | The *only* production caller of `closeDatabase()`: `process.once('SIGINT' / 'SIGTERM' / 'beforeExit')`. Installed after the first successful init. |
| Close body | `apps/api/src/infra/db/sqlite.ts:364-378` | `_lifecycleGeneration += 1`; `saveDb()`; `_db = undefined`; `_persistentDb = undefined`; `_initialised = false`; release OS lock. |
| `getDb()` guard | `apps/api/src/infra/db/sqlite.ts:167-168` | `if (!_db) throw new Error('SQLite not initialised — call initDatabase() first');` |

Two facts follow directly:

* **`app.close()` never closes the database.** The `onClose` hooks (e.g. `app.ts:571-574`,
  `742-744`, `861-864`, `1437-1441`, `1718-1720`) only stop timers/loops. `closeDatabase` is not
  reachable from Fastify's lifecycle, so ordering between "stop serving" and "close DB" does not exist.
* **`server.ts` never calls `app.close()`.** A SIGTERM therefore does not shut the HTTP server down
  at all.

### 1.2 Race A (primary): SIGTERM closes the DB while the API keeps serving **[V]**

Failure mechanism:

1. Swarm sends SIGTERM (`docker stop`/`service update`/node drain). Because `sqlite.ts:344` installs a
   listener, Node's default termination is **disabled**; the handler runs `closeDatabase()` immediately
   and synchronously.
2. `_db` becomes `undefined` (`sqlite.ts:371`), but nothing stops the Fastify listener (`server.ts` has
   no `close()`), so the process keeps accepting requests for the whole stop-grace window.
3. Every request that touches a repository now throws at `sqlite.ts:168` — this is precisely the
   `SQLite not initialised — call initDatabase() first` log line. Fastify returns it as a 500 with the
   message in the body, so callers see "database-dependent requests failed".
4. `/api/health` is a constant object (`app.ts:1445-1451`) and keeps returning **200** during that same
   window — symptom 3.
5. The container is eventually SIGKILLed after `stop_grace_period` (10 s by default; none of the stack
   files override it), and the task is replaced — a restart loop if the trigger repeats.

This single mechanism explains symptoms 1 and 3 with no storage fault at all, and it is the cheapest
thing to reproduce (`docker kill -s TERM <app>` then `curl` health and any DB route within 10 s).

Background work that can hit `getDb()` inside that window **[V]**:

| Producer | Interval | DB touch |
|---|---|---|
| Local print scheduler (active in the shipped image: `Dockerfile.app:53` sets `PRINTOPS_LOCAL_WORKER=true`) | 500 ms (`services/local-print-scheduler.ts:49-53`, started at `app.ts:860`) | `jobs.findById` → `getDb()` (`local-print-scheduler.ts:107`) |
| Result-callback retry sweep | 5 s (`services/result-callback-dispatcher.ts:146-154`, started `app.ts:741`) | `deliveries.findDue` → `getDb()` (`infra/repos/sqlite/sqlite-callback-delivery.repo.ts:109`) |
| Retention sweep + 10-minute retry timer | boot, then 24 h (`app.ts:534-575`) | `getDb()` at `app.ts:545`, plus archive writes (`infra/db/retention.ts:525-527`) |
| Web Control job-sync loop | `JOB_SYNC_INTERVAL_MS` (`services/web-control-registry.service.ts:752-761`) | `getDb()` at `:481`, `:598`, `:628` — only when `PRINTOPS_CONTROL_ROLE=control-plane` (`app.ts:1433`), i.e. not on the App node |
| Fastify in-flight requests | — | every SQLite repo |
| OTA policy worker | timer (`services/ota-update-policy.ts:205`, started `app.ts:1719`) | via OTA state repo → `getDb()` (`infra/repos/sqlite/sqlite-ota-state.repo.ts:23,47`) |

Note the retention sweep is the only one that swallows the error (`app.ts:563-565`) — the others either
log per-job failures or bubble a 500. None of them is told to stop before `closeDatabase()` runs.

### 1.3 Race B: `getDb()` before `initDatabase()` resolves **[V]** — narrower than it looks

In the HTTP server the ordering is safe: `initDatabase()` is awaited at `app.ts:362`, repositories are
constructed after it, and routes are registered after that. The real pre-init/init-interrupted paths are:

* **`closeDatabase()` racing init** → `assertCurrentGeneration` throws `PRINTOPS_DB_INIT_CANCELLED`
  (`sqlite.ts:154-158`, called at `:267` and `:290`). A SIGTERM during startup (container stopped while
  WASM loads) produces exactly this.
* **`buildApp()` rejection is unhandled.** `server.ts:7` (`const { app } = await buildApp();`) sits
  *outside* the `try` block, which only starts at `:8`. Any `initDatabase` failure
  (`PRINTOPS_DB_LOCKED` `sqlite.ts:98-102`, `PRINTOPS_DB_READ_FAILED` `:299`, `PRINTOPS_DB_CORRUPT`
  `:311`, `PRINTOPS_DB_MIGRATION_FAILED` `:335`, `PRINTOPS_DB_WRITE_FAILED` via `saveDb()` at `:340`)
  becomes an unhandled rejection with no `app.log.error`, no exit-code discipline and no readiness
  story. Operators only see a crash-looping task.

### 1.4 Race C: a `saveDb()` failure kills the process **[V]**

`getDb()`'s persistence facade schedules the export in a bare microtask (`sqlite.ts:48-55`) and
`queueSave()` is invoked from the proxied `run()` (`:174-181`). `saveDb()` deliberately **rethrows** a
wrapped error (`sqlite.ts:205-209`), and nothing catches it inside the microtask.

Verified semantics (Node, this machine): a throw inside `queueMicrotask` is an uncaught exception —
observed exit code 1, subsequent timer never ran. So a transient `EIO`/`EROFS`/`ENOSPC` on `/data`
does not degrade the API, it **terminates** it mid-write. The same rethrow inside the SIGTERM handler
(`sqlite.ts:369`) and inside the `onClose`-less shutdown path crashes the process during shutdown too.

### 1.5 Race D: `export()` is outside the error wrapper **[V]**

`sqlite.ts:194` (`const data = db.export();`) is before the `try` at `:201`. Any throw from sql.js
itself escapes `PRINTOPS_DB_WRITE_FAILED` and, per 1.4, is fatal. Low probability, but it makes the
failure mode indistinguishable from "no error at all" in the wrapper.

---

## 2. What can actually produce a SQLite `disk I/O error` here

### 2.1 The DB engine performs no file I/O at all **[V]**

`sql.js` 1.14.1 (`apps/api/package.json:30`) is pure WASM: `new SQL.Database()` lives in an Emscripten
in-memory FS, and all durability comes from Node's `fs` in `saveDb()` (`sqlite.ts:191-217`: `export()` →
`writeFileSync(target.pid.tmp)` → `renameSync`). The only SQLite file access is
`readFileSync` at init (`sqlite.ts:296`) and `PRAGMA integrity_check` (`:305`).

Local experiment (repo's own `node_modules/sql.js`, script run outside the repo):

```
OK   journal_mode=WAL          -> [[ "wal" ]]
OK   export                    -> 12288 bytes, header bytes 18/19 = 2 2
OK   reopen integrity_check    -> ok
OK   reopen select/insert      -> ok           (no SQLITE_IOERR at any step)
```

Conclusion: **a literal `SQLITE_IOERR` / `disk I/O error` string cannot be emitted by this build on the
`/data/printops.db` path.** The observed "disk I/O error" is therefore one of the following:

* **[V] most plausible** — the wrapper at `sqlite.ts:205-209`:
  `PRINTOPS_DB_WRITE_FAILED: cannot persist /data/printops.db. Check disk space, folder permissions, and file locks. <underlying>`.
  A Node `EIO` renders as `EIO: i/o error, write` in that same line; a reader parsing "disk … error"
  would report "disk I/O error". Same line appears for `EROFS` (read-only volume) and `ENOSPC`.
* **[H]** another SQLite client opened `/data/printops.db` (backup script, `sqlite3` CLI, DB browser,
  monitoring agent) and hit IOERR because the file **is WAL-flagged**: `PRAGMA journal_mode=WAL`
  (`apps/api/src/infra/db/sqlite.schema.ts:54`) runs on every fresh/migrating DB, and the experiment
  confirms the persisted header keeps `journal_mode=wal`. A native client then needs `-wal`/`-shm`
  creation, which fails read-only.
* **[H]** the log line was on a different component/host (runner, CUPS, updater) and got attributed to
  the API.

Not consistent with the code: `PRINTOPS_DB_READ_FAILED` (`:299`) or `PRINTOPS_DB_CORRUPT` (`:311`) would
be the messages for a truncated/foreign file.

### 2.2 The specific I/O failure modes on this path **[V for code, H for occurrence]**

| Trigger | Where it surfaces | Consequence today |
|---|---|---|
| `/data` unwritable (read-only mount, root-owned dir vs `USER printops` `Dockerfile.app:33,56`) | `PRINTOPS_DB_WRITE_FAILED` at `sqlite.ts:205-209` | boot fails (via `:340`) or **process dies** (via microtask, §1.4) |
| Volume absent → DB written into container layer | `mkdirSync(dirname(target), recursive)` `sqlite.ts:202`; default path is `process.cwd()/printops.db` (`:57-62`) | data lost on every recreate; size changes |
| Volume full / quota | `ENOSPC` in the same wrapper | same as above |
| Concurrent writer, same host | OS lock, `PRINTOPS_DB_LOCKED` (`sqlite.ts:88-121`, Linux abstract socket `:80-83`) | duplicate instance refused ✅ |
| Concurrent writer, **different node** | not detected — the lock is host-local | two divergent DBs, no error at all (§4.2) |

---

## 3. Health vs readiness

### 3.1 `/api/health` cannot fail **[V]**

```ts
// apps/api/src/app.ts:1445-1451
const health = async () => ({ status: 'ok', uptime: process.uptime(), version: ... });
app.get('/health', health);
app.get('/api/health', health);
```

No DB access, no dependency check. It returns 200 with `_db === undefined`, with `/data` read-only, and
with a closed WAL handle. This is the endpoint every healthcheck in the repo probes:

* `infra/docker/Dockerfile.app:58-59` (`HEALTHCHECK ... /api/health`)
* `infra/docker/docker-compose.app.stack.yml:35-36`
* `infra/docker/docker-compose.server.stack.yml:70`
* `infra/docker/docker-compose.control-plane.stack.yml:83-84`

Consequence: a task whose database is dead is reported **healthy**, is never restarted by Docker, and
(orchestrator-dependent) keeps receiving traffic.

### 3.2 Readiness exists but does not probe the DB, and fails open/closed badly **[V]**

* `apps/api/src/routes/v1/readiness.routes.ts:148-150` — the `database` component is a **constant**
  `READY` whose only dynamic value is `schemaVersion(getDb())`. No `SELECT 1`, no write probe, no
  last-save status.
* If the DB *is* closed, `getDb()` at `:149` throws and the whole snapshot throws — the client gets a
  generic **HTTP 500**, not `database: UNAVAILABLE` with `status: DEGRADED`. There is no 503 path at all
  (`:235-250`, `:308-310`).
* The route requires `template:read` or the internal OTA token
  (`readiness.routes.ts:309`, `permission-guard.ts:42-46`), so a container healthcheck would need
  `PRINTOPS_OTA_HEALTH_TOKEN` (`services/ota-update.service.ts:605`, wired at `app.ts:1535`) supplied as
  the `x-printops-ota-token` header.
* The OTA updater **already** consumes the stronger contract — it requires `/health` *and*
  `/api/v1/system/readiness` with `ota.status === "READY"` and every required component `READY`
  (`apps/updater-go/internal/updater/probe.go:28-29`, `:56`, `:89-104`). Docker health just does not use
  what the updater already trusts.

### 3.3 Recommended readiness signal (additive, no rewrite)

1. Replace the constant `database` component with a probe executed inside `try/catch`:
   `SELECT 1` (or `PRAGMA user_version`) + `schemaVersion` + `dbPath` + `lastSaveAt` + `lastSaveError`.
   On throw → `component('UNAVAILABLE', …)` instead of propagating.
2. Have `createReadinessSnapshot` never throw: keep repository reads, but degrade the affected
   components (`database`, `callbackRetryQueue`, …) instead of failing the snapshot.
3. Return **HTTP 503** from `/api/v1/system/readiness` when `components.database.state !== 'READY'`
   (keep 200 for other DEGRADED reasons so OTA semantics do not change unexpectedly).
4. Add an unauthenticated, loopback-only `GET /health/ready` returning `{status, database}` with
   503/200, and point `Dockerfile.app:58-59` + the compose healthchecks at it (or, cheaper: keep the
   path but add `-H "x-printops-ota-token: ${PRINTOPS_OTA_HEALTH_TOKEN}"` against readiness).
5. Surface `database.lastSaveError` in the support bundle (`readiness.routes.ts:331` already reports
   `schemaVersion`; add the save state there).

---

## 4. Swarm persistence: is `/data` shared?

### 4.1 It is a node-local named volume; the docs say the app must not run on Swarm at all **[V]**

| Evidence | Content |
|---|---|
| `infra/docker/docker-compose.app.stack.yml:28-29,48-49` | `volumes: - app_data:/data`, `volumes: app_data:` — **no `driver_opts`, no `external`, no NFS/Gluster** → Docker `local` driver, i.e. node-local. |
| `infra/docker/docker-compose.app.yml:14-15,22-23` | same. |
| `infra/docker/docker-compose.server.stack.yml:129-130,174-176` | App service uses `app_data` (node-local) as well. |
| `infra/docker/docker-compose.app.stack.yml:3-4` | "Not intended for `docker stack deploy` (Swarm): Swarm ignores host_ip binding and cannot enforce create_host_path: false…" |
| `push-registry.md:1264-1265` | "(Docker Compose v2 or Portainer Standalone; **not `docker stack deploy`/Swarm**)" |
| `docs/operations/deploy-web-control-plane.md:254` | same statement for the control-plane stack. |
| `infra/docker/Dockerfile.app:33` | `mkdir -p /data/releases && chown -R printops:printops /data` — `/data` exists **inside the image**, so a missing volume silently becomes ephemeral container storage (no `VOLUME` directive). |

Docs that read as if storage were shared/durable (likely the source of the team's expectation):

* `docs/operations/deploy-web-control-plane.md:3` — "SQLite, device identity, release artifacts, and
  NATS data use **persistent** Docker volumes"; `:272` — "Back up all three volumes".
  Persistent, yes — **per node**, which the wording never states.
* `push-registry.md:1283` — "Never use `down -v`; it deletes `app_data`";
  `:1286-1287` — "Retain and back up the `app_data` volume across upgrades. It is separate from Web
  Control storage." Nothing about node affinity.
* `push-registry.md:1294` — the publish workflow smoke-tests "SQLite persistence **across container
  recreation**". Recreation reattaches the same node-local volume; **relocation** does not. That test
  cannot catch this failure class.
* `infra/docker/docker-compose.server.stack.yml:9` and `:62-63` — in the *same file*, the control-plane
  `api` service binds `/data` to GlusterFS (`/mnt/gluster-shared/apps/hapy/printops/api:/data`) while
  the `app` service uses `app_data`. Mixed message: one service clearly has shared, replicated storage;
  the App does not.

**Conclusion (symptom 4):** yes — relocating the App task to another node gives it a **fresh, empty
`/data`**, so `existsSync(target)` is false and `initDatabase` creates a brand-new database
(`sqlite.ts:318-322`, log `[sqlite] created new database (will save to …)`). The new file starts at
schema-only size, then grows with new traffic and the retention window
(`PRINTOPS_RETENTION_DAYS=7`, `MAX_ROWS=1000` — `docker-compose.app.stack.yml:17-18`). That is exactly
"size changed substantially" **plus** apparent data loss, with no corruption and no I/O error involved.

### 4.2 Single-writer requirements **[V]**

* Guard: one OS-owned endpoint per DB path (`sqlite.ts:72-121`). On Linux it is an **abstract unix
  socket** (`:80-83`) → scoped to one kernel/host. It cannot see a writer on another node.
* No `deploy:` block anywhere in the stack files → `docker stack deploy` uses its defaults
  (`replicas: 1`, `restart_policy: any`, **no placement constraint**); Compose-only keys such as
  `restart: unless-stopped` (`app.stack.yml:46`) and `init: true` (`:13`) are ignored by Swarm.
* Therefore, during a rolling update or a node drain, old and new tasks can overlap on **two different
  nodes with two different databases** **[H]**: requests routed to the "other" task see empty/recent-only
  data, which looks like random data loss; health is 200 on both. On the *same* node, both tasks share
  the named volume and the second fails init with `PRINTOPS_DB_LOCKED` (`sqlite.ts:98-102`) → crash loop
  → reschedule elsewhere → fresh volume.
* `PRINTOPS_DATA_DIR` is **dead configuration**: it is set in `Dockerfile.app:49` and every compose file,
  but no application code reads it — `dbPath()` only reads `PRINTOPS_DB_PATH` (`sqlite.ts:57-62`). A
  deployment that "sets the data dir" without `PRINTOPS_DB_PATH` writes the DB to
  `process.cwd()/printops.db`, i.e. the image's writable layer (`WORKDIR /app/apps/api`,
  `Dockerfile.app:34`).

---

## 5. Existing test coverage and gaps

**Covered [V]**

| Area | Test |
|---|---|
| Exclusive OS lock across "processes", coalesced init, close-vs-init race, lock release | `apps/api/src/tests/sqlite-exclusive-lock.test.ts:54-121` (`describe.sequential` — required because the lock is process-global) |
| Migration, pre-migration backup, corrupt file, write-stage error (`PRINTOPS_DB_WRITE_FAILED`) | `apps/api/src/tests/sqlite-migration-safety.test.ts:44-222` (write-stage case at `:215-222`) |
| Durability before shutdown save | `apps/api/src/tests/sqlite-persistence.test.ts:26` |
| Retention archive write/delete/no-delete-on-failure | `apps/api/src/tests/retention.test.ts:275-360` |
| Readiness component shape, support bundle | `apps/api/src/tests/readiness-support-bundle.test.ts:76-98` |
| Authenticated DB snapshot endpoint | `apps/api/src/tests/database-backup.test.ts:29` |

**Gaps that map 1:1 onto these failures**

1. **No shutdown/DB-lifecycle test.** `grep` finds zero `SIGTERM`/`SIGINT`/`beforeExit`/`graceful`
   assertions in `apps/api/src/tests/*.test.ts`. The ordering bug in §1.2 is untested by construction:
   `closeDatabase()` is only ever called directly by a test, never through the real signal path, and
   nothing asserts that `getDb()` after close yields a controlled 503 rather than a 500 string.
2. **No test that a failed `saveDb()` leaves the process alive.** `retention.test.ts:339` covers the
   archive write failing, not the DB write. §1.4 would pass every existing test and still kill production.
3. **No test asserts a *degraded* database in readiness** (`readiness-support-bundle.test.ts:94-98` only
   asserts `READY`/`NOT_CONFIGURED` states), so §3.2's 500-instead-of-DEGRADED behaviour is unfenced.
4. **No test for `buildApp()` failing on DB init** (the `server.ts:7` unhandled-rejection path).
5. **No multi-instance/relocation scenario**: every persistence test uses a fresh `mkdtempSync` directory
   plus `closeDatabase()` in teardown, so "second task on another node gets an empty volume" — the
   production failure — is structurally outside the suite. `sqlite-exclusive-lock.test.ts:16-52`
   simulates the *same-host* collision only.

---

## 6. Prioritized follow-up recommendations (stay in the current architecture)

### P1 — fix the failure modes that actually bite

1. **Graceful shutdown ordering (fixes symptom 1 + 3).**
   In `apps/api/src/server.ts`, install one owner of shutdown:

   ```
   SIGTERM/SIGINT → mark shutting down (getDb() throws a distinct PRINTOPS_DB_CLOSING → 503)
                  → stop background loops (localPrintScheduler.stop()/settled(),
                    stopRetryWorker, retention timers, otaPolicyWorker, NATS)
                  → await app.close() → closeDatabase() → process.exit(0)
   ```

   Remove/neutralise the `SIGINT`/`SIGTERM` handlers inside `sqlite.ts:342-348` (or make them no-ops once
   the app installed its own) so the DB can never close while the listener is up. Add
   `deploy.stop_grace_period` ≥ 30 s to the stack file so Swarm waits for the exit.
   *Verify:* `docker kill -s TERM <app>`; for the whole grace window `/api/health` may be 200 but
   `/health/ready` must be 503 and no request may log `SQLite not initialised`.
2. **Make health depend on the DB (fixes symptom 3).** Implement §3.3: DB probe in the readiness
   snapshot, 503 when `database !== READY`, and repoint the `Dockerfile.app:58-59` HEALTHCHECK at it
   (using the existing `x-printops-ota-token` / `PRINTOPS_OTA_HEALTH_TOKEN`, or the new loopback
   `/health/ready`). Keep `/health` as liveness only and document the split.
3. **Never crash on a persistence error (§1.4/§1.5).** Wrap the body of the `queueSave` microtask
   (`sqlite.ts:51-54`) in `try/catch`; move `db.export()` inside `saveDb`'s `try` (`:194`); on failure
   record `lastSaveError`/`lastSaveAt`, log at `error`, flip the readiness `database` component to
   `DEGRADED`, and keep serving reads. Also wrap the shutdown `saveDb()` call (`:369`).
4. **Stop the DB from moving between nodes (fixes symptom 4).** Choose one, explicitly:
   * **pin** — add `deploy.placement.constraints: [node.labels.printops.data == true]` and
     `deploy.replicas: 1` to the app service, label one node, keep `app_data`; **or**
   * **share** — give the app the same GlusterFS bind the control-plane API already uses
     (`docker-compose.server.stack.yml:62-63`), with placement constraints and one replica, because
     sql.js is a single-writer engine and the OS lock is host-local (`sqlite.ts:72-121`).
   Do not run the app service on Swarm with a bare `app_data` volume and no placement policy.
5. **Relocation / upgrade runbook (cheap insurance).** Before draining or updating: `GET
   /api/v1/system/database-backup` (`apps/api/src/routes/v1/database-backup.routes.ts:12-33`) **and**
   copy the volume + `/data/printops.db.backups/` off-node; after the task settles, confirm in the log
   `[sqlite] opened /data/printops.db (N bytes)` — **not** `[sqlite] created new database`
   (`sqlite.ts:317` vs `:321`) — and compare `components.database.details.schemaVersion` plus a row
   count (`/api/v1/system/readiness`). Add this to `push-registry.md` next to `:1283-1287`.
6. **Kill the dead `PRINTOPS_DATA_DIR` illusion.** Set `PRINTOPS_DB_PATH` explicitly in the stack env
   (not only inside the image) and delete or honour `PRINTOPS_DATA_DIR`; today it silently does nothing
   (`sqlite.ts:57-62`).

### P2 — make the failure observable next time

7. **Log a *new* database as a warning with context.** `sqlite.ts:318-322` currently logs at the same
   level as a normal open. Include `dbPath`, whether the volume directory was pre-existing, and
   `_activeDbPath`; escalate to `error` when a marker file (e.g. `/data/.printops-initialised`) exists,
   meaning "the file vanished under us".
8. **Detect cross-node duplicate writers.** The abstract-socket lock is host-local. Write a writer row
   (`hostname`, container id, boot id, first-seen) on init and report it in readiness/support bundle; log
   when it changes unexpectedly within a short window.
9. **Fill the test gaps of §5**, in this order: shutdown ordering (fake signal → assert loops stopped
   before close, requests 503), save-failure survival (mock a throwing `writeFileSync`), readiness
   degradation (closed DB → `database: UNAVAILABLE`, HTTP 503), `buildApp` rejection path.
10. **Reconcile the deploy docs** with reality: `docs/operations/deploy-web-control-plane.md:3,272` and
    `push-registry.md:1264-1287` must say "node-local named volume; not shared between Swarm nodes;
    not supported on `docker stack deploy`", and the GlusterFS/`app_data` mismatch inside
    `docker-compose.server.stack.yml` needs one authoritative statement.

### P3 — structural, optional

11. Replace the "one DB file per node" assumption only if the topology must stay multi-node: a single
    writer process exposing the API (one node, replicas 1, placement constraint) is the smallest change.
12. Long-term (explicitly out of scope, listed for completeness): a client/server database (PostgreSQL /
    libSQL) removes the whole class of problems — single-writer lock, whole-file rewrites on every
    `run()`, file-size churn, and node-local volume semantics. Do not do this as the fix for this incident.

---

## 7. How to verify these hypotheses on the live cluster (no code changes needed)

1. **SIGTERM window:** `docker kill -s TERM <app-container>`; within the grace period
   `curl -s -o /dev/null -w '%{http_code}' :8081/api/health` → expect 200, and
   `curl -s :8081/api/v1/printers` → expect the `SQLite not initialised` body. Confirms §1.2.
2. **Volume locality:** `docker service ps printops-app` before/after a drain; then
   `docker run --rm -v printops-app_app_data:/data alpine ls -la /data` **on each node** — the emptied
   node still holds the old file, the new node has a fresh one. Confirms §4.1.
3. **Size timeline:** correlate the `printops.db` size step with `[sqlite] created new database` vs
   `[sqlite] opened … (N bytes)` lines (`sqlite.ts:317,321`) and with Swarm task/`UpdatedAt` history.
4. **Write-path health:** remount `/data` read-only (or fill it) and observe whether the container dies
   (expect yes today, per §1.4) and whether Docker still reports `healthy` (expect yes, per §3.1).
5. **Duplicate writers:** if two tasks ever ran on different nodes, their job/audit row counts diverge —
   compare `SELECT COUNT(*) FROM jobs` from both nodes' `/data/printops.db` copies.

---

## 8. What is verified vs. what is not

**Verified by code citation:** the lifecycle and its ordering bug (§1.1-1.3), the uncaught-save crash
(§1.4, plus a Node experiment on microtask throws), `export()` outside the wrapper (§1.5), the static
`/health` and every healthcheck that consumes it (§3.1), readiness never probing the DB and returning 500
(§3.2), the OTA probe contract (§3.2), all volume/persistence declarations and doc claims (§4.1), the
host-local lock (§4.2), and the test inventory/gaps (§5).

**Verified by local experiment (repo's sql.js 1.14.1, script outside the repo):** WAL is accepted, the
persisted header stays `journal_mode=wal`, `export()` → re-open → `integrity_check` succeeds, and no
SQLITE_IOERR is raised — i.e. sql.js does no file I/O, so a literal `disk I/O error` cannot originate
from the engine on this path (§2.1).

**Not verified (no cluster/log access):** that the task actually relocated (§4.1/§4.2 is the mechanism,
not the observed history); the origin of the exact "disk I/O error" string (§2.1 offers the ranked
possibilities); whether two tasks ever overlapped on different nodes; and any claim about the live
cluster's storage backend. These need the checks in §7 before any code change is chosen.

---

## 9. Resolution (shipped in 0.1.66)

The P1 items from §6 are implemented; runbook: [deploy-swarm.md](operations/deploy-swarm.md).

| P1 item | Where it landed |
|---|---|
| Graceful shutdown ordering (§1.2) | `apps/api/src/server.ts` owns the order (SIGTERM → `app.close()` → `beginShutdown()` → `closeDatabase()` → `exit 0`, hard timeout `PRINTOPS_SHUTDOWN_TIMEOUT_MS`). The DB signal handler in `apps/api/src/infra/db/sqlite.ts` now *delegates* to a registered coordinator instead of closing the store underneath the listener. |
| DB-closed requests must not be a 500 (§1.2) | `getDb()` throws `DatabaseUnavailableError` (`PRINTOPS_DB_UNAVAILABLE`, HTTP 503) once shutdown started. |
| Health must depend on the DB (§3.1) | Unauthenticated `GET /health/ready` (`/api/health/ready`) probes SQLite; image `HEALTHCHECK` and every stack healthcheck use it. `/health` stays liveness. |
| Readiness must degrade, not throw (§3.2) | `apps/api/src/routes/v1/readiness.routes.ts` probes the store, marks `database` UNAVAILABLE, keeps the snapshot non-throwing, and returns 503 when the store is unusable. |
| Never crash on a persistence error (§1.4/§1.5) | `queueSave()` catches and records `lastSaveError`; `db.export()` moved inside the `saveDb()` try; the shutdown flush is wrapped. |
| Do not let the App move between nodes (§4.1) | `deploy` blocks: `replicas: 1`, `placement` on `node.labels.printops.station == true`, `update_config.order: stop-first`, service-level `stop_grace_period: 30s`. |
| Dead `PRINTOPS_DATA_DIR` illusion (§4.2) | `DB_MODE`, `PRINTOPS_DB_PATH` and `PRINTOPS_DATA_DIR` are set explicitly in every stack file, not only inside the image. |
| Shared-network name collision (§4.2) | Stable aliases `printops-app` / `printops-cups` / `printops-runner`; the runner targets the alias, not `app:3001`. |

Open items that remain out of scope: cross-node duplicate-writer detection (§P2.8), the
support-bundle `lastSaveError` surface (§P2.7 — `readiness.components.database.details`
already carries it), and replacing the single-writer engine (§P3.12).
