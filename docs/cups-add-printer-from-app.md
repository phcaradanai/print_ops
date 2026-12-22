# Add a printer to CUPS from PrintOps (no `lpadmin`, no CUPS web UI)

PrintOps can create the CUPS queue **and** register the printer in one step from
the operator UI. The app talks to the CUPS scheduler over IPP
(`CUPS-Add-Modify-Printer`), so nothing has to be typed on the CUPS host and
the CUPS web interface is never needed.

This works for two kinds of device:

- **IPP / driverless printers** — PrintOps probes the device and installs the
  synthetic `everywhere` PPD.
- **Byte-stream devices** — `socket://IP:9100`, `usb://`, `lpd://`, and
  PrintOps' `escposack://` backend (Epson TM thermal printers with per-job
  delivery acknowledgement). These get a `raw` queue by default, or the vendor
  PPD you pick.

## Prerequisites

1. CUPS is reachable from the app and saved on the Printers page
   (`PUT /printers/cups-server`).
2. The **CUPS administrator account** exists on the CUPS host and is known to the
   app (see [The account comes from the deployment](#the-account-comes-from-the-deployment)
   for stations deployed from the stack file, or save it once on the Printers page
   (`PUT /printers/cups-admin`). CUPS requires `@SYSTEM` credentials for queue
   management, so without it the API answers `403 CUPS_ADMIN_REQUIRED`.
3. The CUPS server has the driver you want. For Epson TM thermal printers the
   `registry.pg.xenex.io/cups:epson-thermal-*` image ships
   `EPSON/tm-ba-thermal-rastertotmtr-203.ppd` (203 dpi) and the `escposack://`
   backend. `GET /printers/cups-ppds` lists what the scheduler actually has.

## The account comes from the deployment

`403 CUPS_ADMIN_REQUIRED` with *"CUPS rejected the administrator credentials
(HTTP 401)"* means CUPS does not recognise the account — and the PrintOps
dashboard login can never be that account. CUPS authorizes queue management with
a **system user on the CUPS host** that belongs to its administrator group
(`SystemGroup lpadmin`, referenced as `@SYSTEM` in `cupsd.conf`). A dashboard
account such as `sysadmin@printerops.local` is a row in PrintOps' own database;
CUPS answers 401 for it no matter which role the user has in the app. Nothing in
the web UI can create that system user, because it lives in the CUPS container's
`/etc/passwd`, not in a volume.

So the station's deployment provisions it. `infra/docker/cups/bootstrap.sh` runs
as the CUPS service's entrypoint (`docker-compose.server.stack.yml`,
`docker-compose.swarm.yml`), creates or repairs the account from the stack
environment, and then starts the image's normal command:

```yaml
  cups:
    entrypoint: ["/bin/sh", "/opt/printops/cups-bootstrap"]
    environment:
      CUPS_ADMIN_USER: "${CUPS_ADMIN_USER:-printops}"
      CUPS_ADMIN_PASSWORD: "${CUPS_ADMIN_PASSWORD:-printops-cups-2026}"
      CUPS_ADMIN_GROUP: "${CUPS_ADMIN_GROUP:-lpadmin}"
    configs:
      - source: cups_bootstrap
        target: /opt/printops/cups-bootstrap
        mode: 0555
```

The app service receives the **same two variables**, so the account becomes
*deployment managed*:

- `GET /printers/cups-admin` reports `{ configured: true, source: "env", managed: true }`.
- The CUPS dialog shows the account read-only ("CUPS account provided by this
  station") — no user name or password is typed anywhere.
- `PUT`/`DELETE /printers/cups-admin` answer `409 CUPS_ADMIN_MANAGED`: the
  environment wins, so a stale `data/cups-admin.json` from an earlier build can
  never shadow the deployment account.
- **Test the account** (`POST /printers/cups-admin/verify`) proves the account
  against CUPS' `@SYSTEM`-protected `/admin/conf/cupsd.conf` without saving
  anything, so an operator can tell a rejected account from a scheduler that is
  down — without a terminal on the CUPS host.

Change the password by editing `CUPS_ADMIN_PASSWORD` in the stack `.env` and
redeploying; the bootstrap is idempotent and repairs an existing user (group
membership and password included) on every start. Keep `CUPS_ADMIN_PASSWORD_FILE`
free for a Docker secret: the app reads the same file when
`CUPS_ADMIN_PASSWORD_FILE` is set.

The script is shipped as a compose `config`, which `docker stack deploy` and
Compose v2 both mount for you. A `docker-compose` v1 or an old Portainer release
cannot mount `configs` from a `file:` source; on those, use the bind mount the
compose file leaves commented right under the `configs` block.

**When this does not apply:** a station whose CUPS runs on the *host* rather than
in the stack (the desktop/app stack mounts `/run/cups/cups.sock`) still needs a
host user, because a unix-socket peer credential from the app container is not a
CUPS user. Create it once on that host
(`useradd -m -G lpadmin <user>`, then save it in the dialog) — that is the path
below.

## Operator flow (Printers page)

The dialog is split into three tabs: **Add printer**, **Existing queues**, and
**Connection**. The status strip at the top shows the saved CUPS server and
administrator account; the dialog opens on **Connection** until both exist.

1. Open **Printers → Add CUPS printer**.
2. On **Connection**, save the CUPS server address and the CUPS administrator
   account (once per station). Saving the account returns to **Add printer**.
3. On **Add printer**, choose the **Add method**:
   - **Search the network automatically** for an IPP printer, enter an IP range or
     CIDR, press **Search**, then **Create queue** on the discovered printer.
   - **Enter the printer address** for a device the scan cannot see:
     - **Device URI**: `escposack://192.168.10.164:9100` (Epson TM preferred),
       or `socket://192.168.10.164:9100`
     - **Queue name**: e.g. `epsonTM-L100`
     - **Driver**: `Automatic` (recommended), `Raw queue`, `IPP Everywhere`, or
       search the installed drivers (`EPSON TM`) and pick the PPD.
     - **Add printer to CUPS** creates the queue, resumes it, accepts jobs, reads
       readiness and registers the printer.
4. **Existing queues** registers a queue that CUPS already has.

If the queue is created but the driver/filter is missing, the dialog shows the
CUPS warning (`Missing filter`, `Stopped`, …) instead of failing silently.

## API

```http
GET  /api/printers/cups-ppds?search=EPSON&limit=50
     → { "ppds": [ { "name": "EPSON/tm-ba-thermal-rastertotmtr-203.ppd",
                     "makeModel": "EPSON TM Thermal (203dpi)" } ] }

POST /api/printers/cups-queues
     {
       "queue": "epsonTM-L100",
       "deviceUri": "escposack://192.168.10.164:9100",
       "ppdName": "EPSON/tm-ba-thermal-rastertotmtr-203.ppd",
       "adminUser": "printops",
       "adminPassword": "…"          // optional: falls back to the saved account
     }
     → 201 {
         "queue": "epsonTM-L100",
         "deviceUri": "escposack://192.168.10.164:9100",
         "ppdName": "EPSON/tm-ba-thermal-rastertotmtr-203.ppd",
         "created": true, "registered": true,
         "readiness": { "ready": true, "reasons": [] }
       }
```

`ppdName` accepts `raw`, `everywhere`, or an installed PPD name from
`GET /printers/cups-ppds`. Defaults when omitted:

| Device URI scheme | Default PPD |
| --- | --- |
| `ipp://`, `ipps://` | `everywhere` (IPP Everywhere) |
| `socket://`, `escposack://`, `lpd://`, `usb://` | `raw` |

Rejected PPD values (`../../etc/passwd`, absolute paths, spaces, >256 chars)
return `400 VALIDATION_ERROR` before CUPS is contacted.

The call is idempotent: an existing queue is not recreated, and the printer
registration converges if a previous call partially completed.

## Error mapping

| Situation | Response |
| --- | --- |
| CUPS account missing/wrong | `403 CUPS_ADMIN_REQUIRED` (from CUPS' 401) |
| CUPS rejected the queue (e.g. `everywhere` on a socket device) | `422 CUPS_QUEUE_CREATE_FAILED` with CUPS' own message |
| Server unreachable / scheduler stopped | `422 CUPS_UNREACHABLE` / `502 CUPS_SCHEDULER_UNAVAILABLE` |
| Driver list or admin call timed out | `504 CUPS_TIMEOUT` |
| CUPS client binary missing in the image | `500 CUPS_CLIENT_MISSING` |
| Stale adapter build | `500 CUPS_ADAPTER_CONTRACT_MISMATCH` |

## Verification

```bash
npm run test -w packages/adapters   # PPD listing, raw/vendor PPD passthrough, 401 handling
npm run test -w apps/api            # provisioning defaults/validation, route contracts
npm run test:cups-integration -- --image printops-app:<tag>
```

The Docker E2E installs the Epson PPD and `escposack` backend into a real CUPS
container, then creates the Epson queue through the API of the built image and
checks the queue's device URI on the CUPS side.

## Troubleshooting: `403 CUPS_ADMIN_REQUIRED`

`CUPS needs administrator credentials for CUPS-Add-Modify-Printer (HTTP 401)`
means the app sent the saved account and **CUPS rejected it**. The network and
the queue request are fine; the credential is not. Common causes:

1. The account is the **PrintOps dashboard login** (an email such as
   `sysadmin@printerops.local`) instead of a CUPS system user — the most common
   cause by far. See [The account comes from the deployment](#the-account-comes-from-the-deployment).
2. Wrong password, or the password was changed on the CUPS host after it was saved.
3. The user exists but is **not in the scheduler's administrator group**
   (`lpadmin`, referenced as `@SYSTEM` in `cupsd.conf`). CUPS answers 401, not 403.
4. The saved account belongs to a different CUPS server than the one now selected.
5. The account is locked/expired in the host's PAM configuration.

Check the credential from the App container (replace `<app>` and `printops-cups`):

```bash
docker exec <app> curl -s -o /dev/null -w '%{http_code}\n' \
  -u '<user>:<password>' http://printops-cups:631/admin/conf/cupsd.conf
# 200 -> the account can administer CUPS
# 401 -> wrong password, unknown user, or not in lpadmin
```

Fix it on the CUPS host, then save the account again on
**Printers → Add CUPS printer → Connection**:

```bash
docker exec -it printops-cups useradd -m -G lpadmin <user>
docker exec -it printops-cups sh -lc 'echo "<user>:<password>" | chpasswd'
# Alpine-based CUPS images: adduser -G lpadmin <user>
```

Builds that contain the credential check verify the account against
`/admin/conf/cupsd.conf` **before saving** and answer `403 CUPS_ADMIN_REQUIRED`
with the same guidance, so a rejected account is never stored. Older builds
store it silently and only fail when a printer is added. The dialog also shows
this guidance with a direct **Go to connection settings** action when an add
fails with that code.
