# Print without CUPS: which printers work directly, and how to check

PrintOps can write an already-rendered native document (ZPL, TSPL, ESC/POS)
straight to a printer's TCP port 9100 — no CUPS scheduler, no PPD, no driver
process. Only byte-stream devices qualify. Anything that has to be described as a
page (PDF, HTML, PCL through a vendor PPD) still needs CUPS on a Linux station, or
the Windows spooler on a Windows station.

There is one exception, and it is narrow: since **0.1.75** the app's local
executor on a Linux app image rasterises an HTML/text/PDF job into native printer
commands before writing it to the socket (§5). A raw 9100 path with no rasteriser
in front of it — the Go runner, or a raw queue on a Windows station — cannot do
that, so it **rejects** a non-native payload with `NATIVE_PAYLOAD_REQUIRED`
instead of printing an unreadable page or reporting a false success.

The Printers page now answers both questions itself: a **Print without CUPS**
card lists the device classes with a short "why", and a check inspects one
printer address and states the verdict.

## 1. Device classes

Guidance by device class — not a guarantee. A device can behave differently from
its class (raw port disabled, vendor dialect, ZPL emulation instead of native
ZPL), which is exactly why the in-app check exists.

| Device class | Typical brands | Native language | CUPS needed? | How PrintOps sends it |
| --- | --- | --- | --- | --- |
| Label printer, ZPL | Zebra, SATO, GoDEX, TSC in ZPL mode | ZPL (`^XA…^XZ`) | **No** | `raw_tcp_9100` → rendered ZPL |
| Label printer, TSPL | TSC, GPrinter, POSTEK, Argox, HPRT, Xprinter | TSPL (`SIZE`, `PRINT`) | **No** | `raw_tcp_9100` → rendered TSPL |
| Receipt printer, ESC/POS | Epson TM, Star, Bixolon, Xprinter, Rongta, Citizen | ESC/POS bytes | **No** | `raw_tcp_9100` → ESC/POS |
| Office laser / MFP | HP, Canon, Brother, Ricoh, … | PCL/PDF through a PPD | **Yes** | `cups` queue with a PPD |
| IPP-only or IPP Everywhere office device | any driverless IPP device | IPP / PWG raster | **Yes** | `cups` queue (`everywhere` PPD) |
| USB-attached printer | any | varies | **Yes** | `cups` (`usb://`) or `windows_spooler` |
| Anything printing PDF or HTML | — | PDF/HTML | **Yes, unless the app rasterises it** | `cups` (Chromium → PDF), `windows_spooler`, or `raw_tcp_9100` through the app image's raster fallback (§5) |

### Transports PrintOps implements today

| Protocol | State | Role |
| --- | --- | --- |
| `raw_tcp_9100` | **Works** | Direct printing. Accepts `tcp://host:9100`, `socket://host:9100`, `raw_tcp_9100://host:9100`, `host:port` and bare `host` (port 9100 by default). |
| `cups` | **Works on a Linux station** | PPD/USB/PDF/HTML queues; delivery confirmation from the device's IPP job state, or per-job acknowledgement on `escposack://` queues. |
| `ipp` | **Stub — every method throws** | Not a print path today. A device that only speaks IPP must be reached through CUPS. |
| `windows_spooler` | **Works on Windows only** | Installed Windows queues, HTML printing through the WebView2 helper, SNMP/IPP hardware verification. |

## 2. Check a printer inside PrintOps

**Printers → Print without CUPS → Check a printer address.**

1. Type the printer IP address or host name (`192.168.10.50`, `printer.lan`,
   or `192.168.10.50:9100`).
2. Press **Check printer**.
3. Read the verdict. The **What was probed** lines underneath state exactly what
   was tried and what answered.

### What the check sends — and what it never sends

The check talks to the device itself, so it works on a station with no CUPS
configured (and no CUPS adapter at all). It sends **identification and status
queries only**:

| Step | Bytes | Purpose |
| --- | --- | --- |
| 1 | ZPL `~HI` (`0x7E 0x48 0x49`) | Host identification; a ZPL device answers with its model, e.g. `ZTC ZD230-203dpi ZPL`. |
| 2 | ESC/POS `ESC @` + `GS I` (`0x1B 0x40 0x1D 0x49`), only if step 1 got no ZPL identity | Printer identification; an ESC/POS device answers with its model/ID bytes. |
| 3 | ZPL `~HS` (`0x7E 0x48 0x53`), only when the device identified itself as ZPL | Host status: paper out, head open, pause, ribbon, buffer. Non-printing. |
| 4 | ESC/POS `DLE EOT 1` … `4` (`0x10 0x04 0x01` … `0x10 0x04 0x04`) | Real-time status bytes: online/offline, cover, paper sensors, cutter errors. Non-printing. |
| 5 | TCP connect to port 631, only if port 9100 refused or timed out | Proves an IPP service exists, i.e. the device belongs behind CUPS. |

It **never** sends `~!T`, `~JA`, `^XA…^XZ`, or any test print: a wrong guess
would put paper on the floor. `~HS` is only sent after the device answered the
ZPL identity query (or the printer is registered as ZPL), so its printable bytes
are not pushed into an unknown receipt printer's text buffer. Every step is
time-bounded (about 1.2 s per connection, about 700 ms for a reply) and an
unreachable address is a result, not an error.

### Verdict rules

| TCP 9100 | Reply identified | Status channel | TCP 631 | `recommendedPath` | `verificationAdvice` | Meaning in the UI |
| --- | --- | --- | --- | --- | --- | --- |
| accepts | ZPL | `zpl-host-status` | not probed | `DIRECT` | `VERIFIED` | Prints directly and its state is readable over `~HS`. |
| accepts | ESC/POS | `escpos-realtime` | not probed | `DIRECT` | `VERIFIED` | Prints directly and its state is readable over `DLE EOT`. |
| accepts | ZPL / ESC/POS / nothing | `none` | not probed | `DIRECT` | `ENABLE_SNMP` | Delivery works, but nothing answered a status query. Enable SNMP on the printer (or add it through CUPS) to read the state. |
| refuses / times out | — | `none` | accepts | `CUPS_OR_IPP` | `USE_CUPS` | Only IPP answered. Add the printer through CUPS; the spooler state is then readable. |
| refuses / times out | — | `none` | refuses / times out | `UNREACHABLE` | `NOT_APPLICABLE` | Check cable, IP address and firewall first. |

`language` is `zpl`, `escpos`, or `unknown`. `tspl` is part of the result type for
future use: no TSPL identification command is sent, because the TSPL queries
(`~!I`, `~!T`) are not reliably non-printing, so a TSPL printer that answers
nothing is reported as `unknown` (still `DIRECT`).

### API

```http
POST /api/printers/direct-check
Authorization: Bearer <operator JWT>
Content-Type: application/json

{ "host": "192.168.10.50", "port": 9100 }
```

`host` is required (max 260 characters); `port` is optional (1–65535, default
9100). A `host:port` value is accepted. `socket://…` / `tcp://…` URIs are
rejected with `400 VALIDATION_ERROR` — pass the bare host.

```json
{
  "host": "192.168.10.50",
  "port": 9100,
  "reachable": true,
  "language": "zpl",
  "model": "ZTC ZD230-203dpi ZPL",
  "evidence": [
    "TCP 9100 accepted a connection and received the ZPL ~HI identification",
    "ZPL identification reply: \"ZTC ZD230-203dpi ZPL\""
  ],
  "ippReachable": false,
  "recommendedPath": "DIRECT",
  "statusChannel": "zpl-host-status",
  "statusSample": { "code": "online", "message": "ZPL ~HS: ready" },
  "verificationAdvice": {
    "code": "VERIFIED",
    "message": "PrintOps can verify this printer's state after each job over ZPL ~HS (paper out, head open, pause and buffer state), not just that the bytes were sent."
  }
}
```

`statusChannel` is `snmp`, `zpl-host-status`, `escpos-realtime` or `none`.
`verificationAdvice.code` is one of:

| Code | Meaning |
| --- | --- |
| `VERIFIED` | A status channel answered. Printed jobs are verified against the device state. |
| `ENABLE_SNMP` | The device accepts jobs but exposes no status channel. Enable SNMP on it and set `snmpHost` / `snmpCommunity` on the printer, or add it through CUPS. |
| `USE_CUPS` | Only IPP answered; a CUPS queue is required and its spooler state is the verifiable source. |
| `NOT_APPLICABLE` | Nothing answered, so there is no verdict to verify yet. |

The route needs `printer:read` and no CUPS configuration; it does not depend on
`PRINTOPS_RUNTIME_MODE` or a CUPS adapter being present.

## 3. Register a printer that answered `DIRECT`

- **On a CUPS station**: the verdict's **Use this address** button opens the CUPS
  add form with `socket://<host>:9100` and a queue name prefilled (raw queue).
  This is the same flow the network scan offers for raw-TCP-only hosts.
- **As a native PrintOps printer** (no CUPS involved):

  ```http
  POST /api/printers
  { "name": "Ward A labels", "protocol": "raw_tcp_9100",
    "connectionUri": "socket://192.168.10.50:9100", "metadata": {} }
  ```

  The rendered ZPL/TSPL payload, or ESC/POS bytes, is written to the socket.
  A document payload (HTML/text/PDF) only prints here when the app's local
  executor rasterises it first (§5); the Go runner and a Windows raw queue
  refuse it with `NATIVE_PAYLOAD_REQUIRED`.
  Devices found by the runner's network scan can also be registered from the
  Discovered printers page.

## 4. Delivery is not device confirmation — how each status channel works

Raw TCP 9100 has no job protocol, so a flushed write proves delivery, not paper.
The adapter now asks the device for its state over whichever channel it answers,
right after the write, and records the channel in `raw.verification`:

| Channel | How PrintOps asks | What it proves | Job evidence |
| --- | --- | --- | --- |
| ZPL `~HS` | `0x7E 0x48 0x53` (non-printing), once the printer is known to speak ZPL | Paper out, paused, head open, ribbon out, buffer full, temperature — the label printer's own state at that moment | `verification: device-confirmed`, `statusChannel: zpl-host-status` |
| ESC/POS `DLE EOT 1–4` | `0x10 0x04 0x01` … `0x04` (real-time status bytes) | Online/offline bit, cover open, paper end and near-end sensors, cutter and unrecoverable errors | `device-confirmed`, `statusChannel: escpos-realtime` |
| SNMP v2c | GET of `hrPrinterStatus`, `hrDeviceStatus`, `hrPrinterDetectedErrorState` and supplies, only when the printer metadata supplies `snmpHost` (or `snmpEnabled: true`) plus `snmpCommunity` | Device status, detected error bits (no paper, door open, jam, offline) and supply level | `device-confirmed`, `statusChannel: snmp` |
| none | TCP reachability only | That the printer accepted the connection and the bytes | `socket-only` |

`deviceConfirmation: raw-tcp-socket-delivery` still describes the transport; the
new `verification` field describes what the device said:

- **`device-confirmed`** — a status channel answered after the write. The job is
  `SUCCESS` when that state is healthy.
- **`device-fault`** — the channel answered with a hard fault right after the
  write (paper out, head open, cover open, or the device reported itself
  offline). The adapter returns `PRINT_NOT_VERIFIABLE`, so the job becomes
  `UNVERIFIED`: it is never re-executed automatically, because part of the page
  may already exist.
- **`socket-only`** — no channel answered, or none is known for the device (a
  printer with no declared language and no SNMP hint is not polled on the
  delivery path). This is honest "delivery only", stated in the evidence and in
  the job message, not a silent success.

None of these channels is a per-job acknowledgement: they describe the device
state around the job, and a printer can still jam afterwards.

- For per-job device confirmation on Epson TM receipt printers, use a CUPS
  `escposack://` queue — it completes only after the printer's ESC/POS
  process-ID response.
- For `windows_spooler` printers, hardware verification uses SNMP page counters
  (`snmpHost` / `snmpCommunity` printer metadata) or the device's IPP job state.

### When the device exposes no status channel

This is expected on some devices (budget ESC/POS clones that never implement
`DLE EOT`, ZPL emulations, raw ports served by a print box), and the in-app check
says so instead of reporting nothing:

1. The check shows `statusChannel: none` plus `verificationAdvice.code` =
   `ENABLE_SNMP` (or `USE_CUPS` when only IPP answered, or `NOT_APPLICABLE` when
   nothing answered).
2. Enable SNMP v2c on the printer — it is in the printer's web UI, its
   configuration label or its vendor tool; the community is `public` by default
   and is usually left unchanged on a private print VLAN.
3. In PrintOps, set on that printer's metadata: `snmpHost` = the printer's IP,
   `snmpCommunity` = the community (or `snmpEnabled: true` to reuse the print
   address with community `public`). `POST /printers` accepts these in
   `metadata`, and the printer detail page exposes them.
4. `GET /printers/:id/status` then reports the new channel in `rawStatus` (for
   example `snmp,online,errors=none`) and subsequent raw-TCP jobs carry
   `verification: device-confirmed` with `statusChannel: snmp`.
5. Alternative: add the device through CUPS. The `cups` adapter reports the
   spooler job state, and an `escposack://` queue adds a per-job device ack.

## 5. HTML/text templates on a direct printer

A raw 9100 socket prints whatever bytes it is given. It has no page layout
engine and no idea what an HTML page, a PDF or a plain-text string is, so a job
only belongs on that path when its payload is **already native printer
commands**: ZPL (`application/zpl`), TSPL, EPL, PCL, DPL, or ESC/POS.

HTML, plain text and PDF are *documents*, not printer commands. Getting one to a
direct printer takes a rasteriser in front of the socket.

### The app-side raster fallback (0.1.75)

Since **0.1.75** the app's local executor on a **Linux app image** can rasterise a
document into native commands before it writes to port 9100:

1. HTML/text → PDF, using the Chromium that ships in the Linux app image (plain
   text is promoted to a simple print page first).
2. PDF → a 1-bit raster at the paper profile's DPI, using poppler's `pdftoppm`.
3. Raster → the target language: ZPL image commands (`^GFA`, copies in `^PQ`) for
   a ZPL label printer, ESC/POS raster graphics (`GS v 0`) for a receipt printer.
   The whole bitmap stream is written once, not one write per copy.

The renderer is deliberately constrained: the document is printed with
JavaScript blocked by a `Content-Security-Policy` meta (the Chromium CLI switch
is not dependable across builds), Chromium runs with background networking
disabled and all HTTP requests proxied to a dead local port, so a template
cannot execute scripts or make remote requests from the print station (`data:`
images still render). A document that renders to more than one page is refused
instead of silently printing page one.

The fallback is deliberately conditional — it fails with a named error code
instead of guessing when one of its inputs is missing:

| Requirement | Source | Error code when absent |
| --- | --- | --- |
| A printer language to encode into | `metadata.language` (`zpl` / `escpos`) on the printer. Automatic identification is **off by default** because its ZPL `~HI` query can print stray text on an undeclared ESC/POS device; set `metadata.languageProbe: true` on the printer to opt in (result cached per host for 10 minutes) | `NATIVE_LANGUAGE_UNKNOWN` |
| A language the raster encoder implements | ZPL and ESC/POS today; TSPL bitmaps are not implemented yet | `NATIVE_LANGUAGE_UNSUPPORTED` |
| A paper profile for size, margins and DPI | The template's bound paper profile (DPI must be within 72–600) | `NATIVE_PROFILE_MISSING` |
| A renderer in the running app image | `chromium` + `pdftoppm` (poppler), present in the Linux app image only | `NATIVE_RENDER_UNAVAILABLE` |
| A conversion that produced output | The runtime's own Chromium/poppler run | `NATIVE_RENDER_FAILED` |

These codes reach Job Detail as the job's `errorCode`, next to the underlying
message. They mean **nothing was sent to the printer** — they are render/refusal
failures, not paper or device faults — so a fix and a retry is safe. A job that
uses them did not print, which is why they are `FAILED`, not `UNVERIFIED`.

### The Go runner and Windows raw queues reject non-native payloads

The standalone Go runner has no Chromium and no poppler, and neither does a raw
queue on a Windows station. Rather than writing an unreadable document to the
socket (or reporting a success for bytes the printer ignored), the Go runner's
raw TCP executor checks the payload's media type **before it connects** and
returns a `FAILED` result with error code `NATIVE_PAYLOAD_REQUIRED` and this
message:

> Direct printing requires a native printer language (ZPL, TSPL, EPL, PCL, DPL or
> ESC/POS). This job's payload is HTML (text/html), which a raw TCP printer cannot
> interpret. Use the app local executor (which can rasterise it), a native
> template, or a CUPS/Windows spooler queue.

The payload is never dialled, never written, and never closed over a socket. The
evidence carried back to the API states `bytes_written: 0`, the rejected
`mime_type`, and the list of accepted media types, so the operator can tell a
refused document from a transport failure.

### What to do instead

| Situation | Use |
| --- | --- |
| The job is a label or receipt that can be produced by a native template | A ZPL / TSPL / DPL / EPL template (see the Templates page). No rasteriser needed; prints from any executor. |
| The job is an HTML or text template and must print on a direct printer | The app's local executor on the Linux app image (it rasterises), with `metadata.language` set on the printer and a paper profile bound to the template. |
| The job is an HTML, text or PDF document and the station is Windows | A `windows_spooler` queue (HTML through the WebView2 helper), not `raw_tcp_9100`. |
| The job must print a document without any app-side rendering | A `cups` queue on a Linux station (Chromium → PDF via the queue), not `raw_tcp_9100`. |

A printer registered as `raw_tcp_9100` is still the right choice for labels and
receipts; it is the wrong transport for a document that has not been rendered
yet.

## 6. Troubleshooting

| Verdict | What to do |
| --- | --- |
| `UNREACHABLE` | Ping the printer, confirm the IP, confirm the cable/Wi-Fi, and check that the firewall lets the app reach TCP 9100 (and 631). Many label printers ship with the raw port disabled or on a different port. |
| `CUPS_OR_IPP` | The device only answered IPP. Add it with **Add CUPS printer** (or `POST /printers/cups-queues`). |
| `DIRECT`, language `unknown` | The socket is usable but the device stayed silent (common for printers that only answer in their own command language). Set `metadata.language` (`zpl` / `tspl` / `escpos`) on the printer so a test page is rendered in the right language. |
| `DIRECT`, wrong language | The reply may have come from a different emulation mode (e.g. a TSPL device in ZPL emulation). Send a job with the payload rendered in the reported language first, or correct `metadata.language`. |
| `statusChannel: none`, `verificationAdvice: ENABLE_SNMP` | The printer takes jobs but answers no status query. Enable SNMP v2c on it and set `snmpHost` / `snmpCommunity` in the printer metadata, or add it through CUPS (see §4). |
| `verificationAdvice: USE_CUPS` | Only IPP answered. A CUPS queue is the only way to read this device's state. |
| Job becomes `UNVERIFIED` with `verification: device-fault` | The printer reported paper out / head open / cover open / offline immediately after the job was sent. Fix the printer first, then reprint deliberately (PrintOps never auto-reprints an unverified job). |
| `NATIVE_PAYLOAD_REQUIRED` | The job never reached the printer: its payload was HTML/text/PDF/JSON rather than ZPL/TSPL/EPL/PCL/DPL/ESC-POS, and it ran on an executor with no rasteriser (the Go runner, or a Windows raw queue). Use a native template, route the job to a CUPS/Windows spooler queue, or run it on the app's local executor on the Linux app image (§5). |
| `NATIVE_LANGUAGE_UNKNOWN` | The document could be rasterised, but nothing said which language the printer speaks. Set `metadata.language` (`zpl` / `escpos`) on the printer, or opt in to the identification probe with `metadata.languageProbe: true` (§5). |
| `NATIVE_LANGUAGE_UNSUPPORTED` | The printer speaks TSPL, and the raster fallback does not implement TSPL bitmaps yet. Use a native TSPL template, a CUPS queue or a Windows spooler for this job. |
| `NATIVE_PROFILE_MISSING` | The template has no paper profile (or its DPI is outside 72–600), so a raster has no target size or resolution. Assign a usable paper profile to the template, then send the job again. |
| `NATIVE_RENDER_UNAVAILABLE` | The running app image has no rasteriser for this document type: `chromium` or `pdftoppm` is missing (the Windows app image ships neither). Print through a native template, a Windows spooler queue or a CUPS queue instead (§5). |
| `NATIVE_RENDER_FAILED` | The conversion ran but produced no usable output. A multi-page document is refused (`multi-page-unsupported`: raw 9100 printing is single-page). Test the template with the job's payload in the Sandbox, correct it, then retry; if it repeats, collect the app logs with the job id. |
