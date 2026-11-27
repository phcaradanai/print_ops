# CUPS connectivity fix — empty scheduler reported as `CUPS_UNREACHABLE`

**Status:** fixed in source, regression-tested, verified against the production image.
**Scope:** CUPS adapter connectivity semantics only. No change to the overlay network,
service aliases, container IPs, CUPS configuration, or authentication model.

## Symptom

`PUT /printers/cups-server` against a healthy, reachable CUPS that had **no printer queues**
returned:

```
HTTP 422
{ "code": "CUPS_UNREACHABLE", "message": "Cannot connect to CUPS at printops-cups:631" }
```

`GET /printers/cups-queues` failed with HTTP 500 instead of returning `[]`, which also blocked
discovering/creating the first queue.

## Root cause (reproduced)

`CupsPrinterAdapter.assertServerReachable()` ran `lpstat -r -p` and treated any failure to resolve
that command as a connection error. CUPS uses **exit code 1** for a reachable scheduler that has no
destinations, and `promisify(execFile)` rejects on a non-zero exit, so the stdout check never ran:

```
$ CUPS_SERVER=printops-cups:631 lpstat -r -p
scheduler is running                      # stdout
lpstat: No destinations added.            # stderr
$ echo $?
1
```

The route's bare `catch { throw new AppError('CUPS_UNREACHABLE', ...) }` converted that rejection into
`422 CUPS_UNREACHABLE` and discarded the original exception. The same defect in `listPrinters()` /
`listQueueDevices()` (both `lpstat -p` / `-v`, same exit code 1) produced the 500.

Reproduced end-to-end in `registry.pg.xenex.io/printops-app:0.1.61` against a real CUPS container with
zero queues: `PUT` → 422, `GET /printers/cups-queues` → 500. The compiled image already contained the
correct adapter implementation (`assertServerReachable` present in
`/app/node_modules/@printerops/adapters/dist`), so this was not a stale-build issue — the compiled route
and adapter were in sync.

## What changed

- **Connectivity vs. scheduler vs. queues are separate checks.**
  `assertServerReachable()` now probes the CUPS scheduler with an IPP `Get-Printer-Attributes` on the
  server root (a queue-less CUPS answers `0x0406`, which proves the scheduler is alive) and then confirms
  the CUPS client tools can reach it with `lpstat -r`. The check never enumerates printers.
- **Empty queue is success.** `lpstat -p` / `lpstat -v` exit code 1 with `lpstat: No destinations added.`
  is the successful empty result; `listPrinters()` returns `[]` and `listQueueDevices()` returns `{}`.
  Any other non-zero result still fails, classified by its stderr.
- **Typed failures instead of one generic error.** `CupsError` carries a category
  (`CUPS_DNS_FAILED`, `CUPS_UNREACHABLE`, `CUPS_TIMEOUT`, `CUPS_AUTH_FAILED`, `CUPS_PERMISSION_DENIED`,
  `CUPS_SCHEDULER_UNAVAILABLE`, `CUPS_CLIENT_MISSING`, `CUPS_CLIENT_NOT_EXECUTABLE`,
  `CUPS_OPERATION_FAILED`) plus secret-free diagnostics (operation, endpoint, exit code, timeout flag,
  sanitized stdout/stderr, IPP/HTTP status).
- **HTTP mapping** per category (422 DNS/unreachable, 504 timeout, 502 auth/scheduler, 403 permission,
  500 missing/not-executable client and contract mismatch, 500 unexpected internal error). Responses keep
  the original `code`/`message` shape and add `diagnostics`.
- **No silent exception swallowing.** Every handled failure is logged with structured fields at
  `warn`/`error`; unexpected exceptions keep their stack (sanitized) and are reported as
  `CUPS_INTERNAL_ERROR`, never as `CUPS_UNREACHABLE`.
- **Runtime contract check.** The routes verify the injected adapter actually implements
  `getServer`/`setServer`/`assertServerReachable`/`listPrinters`/`listQueueDevices`; a mismatched build
  reports `CUPS_ADAPTER_CONTRACT_MISMATCH` instead of a network error.
- **Image build gate.** `infra/docker/Dockerfile.app` runs
  `scripts/verify-compiled-cups-adapter.mjs` after compiling the workspaces, so an image with a stale or
  incomplete compiled adapter/route cannot be shipped.

## Files

- `packages/adapters/src/cups/cups-printer.adapter.ts` — connectivity check, empty-queue handling.
- `packages/adapters/src/cups/cups-errors.ts` — failure taxonomy, diagnostics, redaction.
- `packages/adapters/src/cups/cups-command.ts` — structured `execFile` capture and classification.
- `packages/adapters/src/cups/cups-server-contract.ts` — runtime adapter contract.
- `packages/adapters/src/cups/cups-admin-client.ts` — scheduler IPP probe.
- `packages/adapters/src/windows/ipp-printer-client.ts` — `ETIMEDOUT` tagging for IPP timeouts.
- `apps/api/src/routes/printer.routes.ts` — contract guard, error mapping, structured logging.
- `apps/api/src/infra/http/cups-failure.ts` — CUPS error → HTTP mapping and log payload.
- `infra/docker/Dockerfile.app`, `scripts/verify-compiled-cups-adapter.mjs` — build gate.
- Tests: `packages/adapters/src/cups/cups-server-reachability.test.ts`,
  `apps/api/src/tests/printer-cups-server.test.ts`, `scripts/cups-image-contract.test.mjs`,
  `scripts/cups-integration-check.mjs`.

## Verification

```bash
npm run build -w packages/adapters && npm run build -w apps/api
npm run verify:cups-image                 # compiled adapter <-> compiled route
npm run test -w packages/adapters         # includes the 21 new reachability tests
npm run test -w apps/api                  # includes the 16 new route tests
npm run test:release-verifier             # includes the image-contract test

# Real CUPS with zero queues + the actual production image
docker build -f infra/docker/Dockerfile.app -t printops-app:cups-hotfix .
npm run test:cups-integration -- --image printops-app:cups-hotfix
```

The integration check asserts: `PUT /printers/cups-server` → 200 against an empty real CUPS,
`GET /printers/cups-queues` → `[]`, the server is persisted, an existing queue is still listed, a truly
unreachable endpoint → `422 CUPS_UNREACHABLE`, a bad host name → `422 CUPS_DNS_FAILED`, and a rejected
server is not saved over the working one.

## Deploy

```bash
# 1. Build and publish the app image from the fixed commit
docker build -f infra/docker/Dockerfile.app \
  -t registry.pg.xenex.io/printops-app:<new-version> \
  --build-arg APP_VERSION=<new-version> \
  --build-arg SOURCE_REVISION=$(git rev-parse HEAD) .
docker push registry.pg.xenex.io/printops-app:<new-version>

# 2. Roll the Swarm service (no network/alias/IP change)
docker service update --image registry.pg.xenex.io/printops-app:<new-version> printops_app
docker service ps printops_app            # wait for the new task to be Running

# 3. Verify from an operator session
curl -s -X PUT http://<app-host>:8081/api/printers/cups-server \
  -H "Authorization: Bearer <token>" -H 'content-type: application/json' \
  -d '{"server":"printops-cups:631"}'
curl -s http://<app-host>:8081/api/printers/cups-queues -H "Authorization: Bearer <token>"
```

Expected on a healthy empty CUPS: `PUT` → `200 {"server":"printops-cups:631"}` and `cups-queues` → `[]`.
The UI shows the CUPS configuration saved; scanning and adding a printer then works.

## Rollback

```bash
docker service update --image registry.pg.xenex.io/printops-app:<previous-version> printops_app
```

The change is source-only (no schema, no data migration, no network change), so rollback is an image
rollback. A server value saved under the new build is accepted by the previous build. If the old image
still reports `CUPS_UNREACHABLE`, that is the known bug, not a regression from this fix.

## Notes / limits

- `lpstat -r` alone is **not** a scheduler check: an arbitrary HTTP service on port 631 makes it print
  `scheduler is running`. The IPP root probe is what distinguishes CUPS from "something listening".
- A CUPS configured with `DefaultEncryption Required` answers plaintext IPP with HTTP 426; the CUPS
  client negotiates TLS, so that case is accepted and decided by `lpstat -r`.
- Queue management (`CUPS-Add-Modify-Printer`) still requires the administrator credentials configured on
  the Printers page (`403 CUPS_ADMIN_REQUIRED` otherwise). Connectivity never implies that permission.
- The SQLite / Swarm persistence symptoms seen in the same incident are a separate issue; see
  `docs/cups-hotfix-sqlite-swarm-findings.md`.

- Adding a queue from the app (including Epson TM with the vendor PPD and `escposack://`) is documented in [cups-add-printer-from-app.md](cups-add-printer-from-app.md).
