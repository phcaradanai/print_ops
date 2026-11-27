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
2. The **CUPS administrator account** is saved once on the Printers page
   (`PUT /printers/cups-admin`). CUPS requires `@SYSTEM` credentials for queue
   management, so without it the API answers `403 CUPS_ADMIN_REQUIRED`.
3. The CUPS server has the driver you want. For Epson TM thermal printers the
   `registry.pg.xenex.io/cups:epson-thermal-*` image ships
   `EPSON/tm-ba-thermal-rastertotmtr-203.ppd` (203 dpi) and the `escposack://`
   backend. `GET /printers/cups-ppds` lists what the scheduler actually has.

## Operator flow (Printers page)

1. Open **Printers → Add CUPS printer**.
2. Save/reuse the CUPS server address and the CUPS administrator account.
3. Use **Find a printer and add it to CUPS** for IPP devices, or
   **Add a printer by address** for devices the scan cannot see:
   - **Device URI**: `escposack://192.168.10.164:9100` (Epson TM preferred),
     or `socket://192.168.10.164:9100`
   - **Queue name**: e.g. `epsonTM-L100`
   - **Driver**: `Automatic`, `Raw queue`, `IPP Everywhere`, or search the
     installed drivers (`EPSON TM`) and pick the PPD.
4. **Create queue and printer** — PrintOps creates the CUPS queue, resumes it,
   accepts jobs, reads its readiness and registers it as a PrintOps printer.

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
