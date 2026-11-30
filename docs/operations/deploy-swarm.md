# Deploying PrintOps on Docker Swarm (and on Compose from the same file)

**Status:** supported as of 0.1.67. The App service is a *single-writer* SQLite
node: it runs one replica on one pinned node, and it now drains correctly on
SIGTERM instead of being killed with its database closed.

Related: [SQLite/Swarm findings](../cups-hotfix-sqlite-swarm-findings.md) (the
incident this implements the fixes for).

---

## 1. What changed so Swarm works

| Problem in Swarm before | Fix in 0.1.67 |
|---|---|
| `SIGTERM` closed SQLite immediately but the Fastify listener kept accepting requests for the whole grace window → callers got HTTP 500 with a raw engine message (`disk I/O error`, `SQLite not initialised`, …) | `apps/api/src/server.ts` is the single shutdown owner: SIGTERM → stop listening (`app.close()`) → `beginShutdown()` (503 instead of 500) → `closeDatabase()` → `exit 0`, with a hard timer at `PRINTOPS_SHUTDOWN_TIMEOUT_MS` (default 20 s) |
| A background save failure (EIO/ENOSPC/EROFS on `/data`) threw inside a microtask and killed the process | `queueSave()` catches, records `lastSaveError`, logs, keeps serving reads; the final flush on shutdown is also wrapped |
| `/api/health` is a constant 200, so a task with a dead database stayed "healthy" and kept receiving traffic | new unauthenticated `GET /health/ready` (and `/api/health/ready`) probes SQLite with `SELECT 1` and returns **503** when the store is closing/closed/broken; image `HEALTHCHECK` now uses it |
| Readiness reported `database: READY` unconditionally and threw a 500 when the store was closed | readiness probes the store, degrades instead of throwing, and returns **503** only when the database is unusable |
| Nothing constrained a task to the node that owns `app_data`, and two tasks could overlap during a rolling update | every stack file carries a `deploy:` block: `replicas: 1`, `placement` on a node label, `update_config.order: stop-first`, `stop_grace_period: 30s` |
| Runner used `http://app:3001`, but `app` is a generic name on a shared external network | stable network aliases (`printops-app`, `printops-cups`, `printops-runner`) and the runner targets the alias |
| A runner task that started before its API exited with `dev login: ... connection refused` / `HTTP 500` and relied on the supervisor to restart it (crash loop; a dead task whenever `restart_policy.max_attempts > 0`) | the runner retries its initial login + registration for up to 2 minutes with exponential backoff (1 s → 5 s); transient failures (connection refused, timeout, 5xx/408/429) are retried, a rejected credential (401/403) is not |
| `driver: overlay` on the stack network made the file unusable outside Swarm ("This node is not a swarm manager") | the network declares no driver (Swarm → overlay, Compose → bridge), and fixed `container_name`s were dropped so a second project cannot collide with an existing deployment |

`stop_grace_period` is a **service-level** key on purpose: Swarm's compose schema
rejects `deploy.stop_grace_period` ("additional property not allowed"), while the
service-level value is converted into the Swarm service's `StopGracePeriod`.

---

## 2. Files

| File | Mode | Topology |
|---|---|---|
| `infra/docker/docker-compose.app.stack.yml` | Compose **and** Swarm | App only, host CUPS socket |
| `infra/docker/docker-compose.server.stack.yml` | Compose **and** Swarm | Control plane + Web + CUPS + App + Runner |
| `infra/docker/docker-compose.swarm.yml` | Swarm **and** Compose | App + Runner + CUPS on one node, `nginx_net` + `printops_net` (overlay in Swarm, bridge in Compose) |

All three validate in both modes:

```bash
docker compose -p printops-app -f infra/docker/docker-compose.app.stack.yml config -q
docker stack config -c infra/docker/docker-compose.app.stack.yml
```

`depends_on` is written in the **list** form in every stack file. Portainer's
stack parser (and the legacy v3 schema) reject the mapping form with
`services.<name>.depends_on must be a list`. The mapping form's
`condition: service_healthy` is therefore not used: Compose still orders container
start, and the runner's own startup retry is what actually waits for the API to
be ready (Swarm ignores `depends_on` entirely).

`docker stack config` prints two warnings and they are expected: Swarm has no
per-port `host_ip` (the `127.0.0.1:` prefix is ignored and the port is published
on `0.0.0.0`), and `depends_on`/`init`/`container_name`/`restart` are ignored in
Swarm mode.

---

## 3. Prerequisites (once per node)

```bash
# The node that holds the App's SQLite volume. Every App/Runner/CUPS task is
# pinned to it, because app_data is a node-local volume.
docker node update --label-add printops.station=true <node>

# Shared ingress network (already used by the other stacks on this host).
docker network create --driver overlay --attachable nginx_net   # only if missing
```

Do not deploy the App with `replicas > 1`. sql.js is an in-process WASM SQLite:
the OS lock that protects the file (`PRINTOPS_DB_LOCKED`) is host-local, so two
tasks on two nodes would silently diverge and two tasks on one node would crash
into a `PRINTOPS_DB_LOCKED` restart loop.

---

## 4. Deploy

### Swarm

```bash
docker stack deploy -c infra/docker/docker-compose.swarm.yml printops
docker service ps printops_app --no-trunc        # one task, node labelled, no restart loop
docker service logs -f --tail 100 printops_app
```

### Compose / Portainer standalone

```bash
docker compose -p printops-app -f infra/docker/docker-compose.app.stack.yml up -d
docker compose -p printops-app ps
```

Both modes accept the same environment: `PRINTOPS_APP_VERSION` (pin it explicitly
— a floating default makes "which build is running" unknowable),
`PRINTOPS_APP_JWT_SECRET`, `PRINTOPS_RUNNER_BOOTSTRAP_SECRET`,
`PRINTOPS_RETENTION_DAYS`, `PRINTOPS_RETENTION_MAX_ROWS`,
`PRINTOPS_SHUTDOWN_TIMEOUT_MS`.

---

## 5. Health semantics

| Endpoint | Auth | Meaning | Used by |
|---|---|---|---|
| `GET /health`, `/api/health` | none | liveness only — process is up, no dependency check | manual checks |
| `GET /health/ready`, `/api/health/ready` | none | readiness — SQLite answered `SELECT 1`; **503** while closing/closed/broken | Docker/Swarm `HEALTHCHECK` |
| `GET /api/v1/system/readiness` | `template:read` or OTA token | full readiness snapshot; **503** when `components.database.state !== READY` | OTA updater, Web Control, support bundle |

Because the image healthcheck now targets `/health/ready`, a task whose volume
went read-only or whose store failed to open becomes `unhealthy` and Swarm
replaces it, instead of staying green while every API call returns 500.

---

## 6. Upgrade runbook (zero 500s)

1. **Back up the store** (both files travel together):
   ```bash
   curl -fsS -H "Authorization: Bearer $TOKEN" \
     http://127.0.0.1:8081/api/v1/system/database-backup -o printops-$(date +%F).db
   docker run --rm -v printops_app_data:/data -v "$PWD":/backup alpine \
     tar czf /backup/app_data-$(date +%F).tgz -C /data .
   ```
2. `docker stack deploy -c ... printops` (or `docker service update --image ... printops_app`).
3. With `update_config.order: stop-first`, the old task receives SIGTERM, drains
   (listener closed → store closed → exit 0) and only then does the new task
   start. `stop_grace_period: 30s` > `PRINTOPS_SHUTDOWN_TIMEOUT_MS: 20s` keeps
   Swarm from SIGKILLing it mid-drain.
4. Confirm in the log:
   - `[server] SIGTERM received; draining` then `[server] shutdown complete`
   - `[sqlite] opened /data/printops.db (N bytes)` (a **new** database would print
     `[sqlite] created new database`, which means the volume did not follow the task)
5. `curl -s http://127.0.0.1:8081/health/ready | jq .database.schemaVersion` must
   match the previous value.
6. Rollback: `docker service rollback printops_app` (or redeploy the previous
   `PRINTOPS_APP_VERSION`). The pre-migration backup written by the API is at
   `/data/printops.db.backups/`.

---

## 7. Node maintenance / drain

`app_data` is **node-local**. Draining the node without moving the data means the
new task starts with an empty volume and creates a fresh database — this is the
"printops.db size changed and data vanished" symptom, not corruption.

```bash
# 1. Back up (section 6, step 1) and copy the tarball off-node.
# 2. Stop accepting work on the node without killing the task mid-write:
docker node update --availability drain <node>
# 3. After maintenance, restore /data on the node that carries the label:
docker run --rm -v printops_app_data:/data -v "$PWD":/backup alpine \
  sh -lc 'cd /data && tar xzf /backup/app_data-<date>.tgz'
docker node update --availability active <node>
```

Then verify `[sqlite] opened …` again before re-enabling traffic.

---

## 8. Verification checklist after any deploy

```bash
docker service ps printops_app --no-trunc | head          # 1/1, no "Restarting"
curl -s http://<host>:8081/health/ready | jq             # 200 + database.ok=true
curl -s -o /dev/null -w '%{http_code}\n' http://<host>:8081/health   # 200 (liveness)
docker service logs --tail 50 printops_runner | grep -i "dev login"  # must not be 500
```

What a healthy cold start looks like on the runner (Swarm starts both tasks at
the same time, so a short wait is normal):

```text
startup: API is not ready yet; retrying  attempt=1 error="dev login: ... connection refused" retry_in_ms=1000
auth: dev login succeeded
registered with API  runner_id=... status=online
runner ready
```

- `retrying` for a few seconds: expected.
- `Restarting` in `docker service ps printops_runner`: **not** expected — that was
  the pre-0.1.67 behaviour and means the retry loop is missing or the deadline
  expired. Check `PRINTOPS_API_BASE_URL` and that the app task is healthy.
- If `dev login` fails with `401`: the dev credentials are wrong (or the seeded
  owner is missing); the runner deliberately does **not** retry that.
- If `dev login` fails with `HTTP 500`/`503` for longer than two minutes, the API
  task itself is broken: check its `/health/ready` and the `/data` volume
  (`docker exec` into the task, `ls -ln /data`, write test).

`container_name` is not set in the stack files: Swarm ignores it, and in Compose
a fixed name collides with a previous deployment. Use `docker compose -p <project>
logs app` / `docker service logs <stack>_app` instead of `docker logs printops-app`.
