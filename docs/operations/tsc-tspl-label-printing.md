# TSC (TSPL) label printing

Applies to the Linux app image (`PRINTOPS_RUNTIME_MODE=linux-server`, the
`printops-app` container) and to any Windows/desktop install that talks to a
TSC-style label printer over TCP 9100.

## Why a TSC job could report SUCCESS with no paper

Two silent-by-construction gaps made the 0.1.96 server image unable to print an
authored TSPL label, and both were fixed in the renderer/adapter:

1. **An authored TSPL body is not a label.** A TSPL device buffers objects and
   feeds a label only on `PRINT`. The template editor accepted a body of
   `TEXT …` / `BARCODE …` lines (the same content every other engine tolerates),
   so the stream was buffered forever while the socket write succeeded.
   `frameTsplLabel` (`apps/api/src/infra/template/tspl-label-framing.ts`) now adds
   only the framing a template is missing (`SIZE` from the paper profile cell,
   `CLS`, `PRINT 1,1`, and `GAP` only when the profile states one). A template
   that already frames itself is byte-identical apart from CRLF normalisation; an
   empty template is never framed into a blank label.
2. **A payload in the wrong language is accepted and ignored.** `RawTcp9100Adapter`
   now refuses a native payload whose language contradicts an explicit
   *Native language* declaration on Printer Detail (`NATIVE_LANGUAGE_MISMATCH`)
   before the socket is opened. Only the operator's explicit setting is trusted —
   the model/name guess still picks the test page but never vetoes a job. Every
   native delivery also records `payloadLanguage` / `declaredLanguage` /
   `inferredLanguage` in its job evidence.

## What a TSPL job needs to print

A TSPL printer buffers the objects it receives and feeds one label per `PRINT`
command. A stream that is only content (`TEXT …`, `BARCODE …`) is accepted and
never printed. A complete label is:

```
SIZE 100 mm, 50 mm
CLS
TEXT 10,10,"3",0,1,1,"HN 68001234"
BARCODE 10,50,"128",60,1,0,2,2,"68001234"
PRINT 1,1
```

`SIZE` (media), `CLS` (clear the image buffer) and `PRINT` (feed) are framing, not
content. Since 0.1.9x PrintOps adds whichever of `SIZE`, `GAP` (only when the
paper profile states one), `CLS` and `PRINT` an authored TSPL template is
missing, using the paper profile the job prints on. A template that frames
itself is left byte-identical, so existing working labels do not change.

## Symptoms and their cause

| Job result | Real cause | Fix |
|---|---|---|
| `SUCCESS` / `UNVERIFIED`, no paper | The payload is another printer language (ZPL/EPL/DPL) for a TSPL unit, or the TSPL stream had no `PRINT` | Set the template engine to `TSPL`, or change the printer's native language (Printer Detail → *Native language*) if the unit really runs that emulation. Body-only TSPL templates now print. |
| `FAILED` `NATIVE_LANGUAGE_MISMATCH` | Printer is declared (Printer Detail) as one language and the job payload is another | Use a template in the declared language, or correct the declaration |
| `FAILED` `NATIVE_LANGUAGE_UNSUPPORTED` | An HTML/text/PDF job ran against a printer declared as TSPL — TSPL raster is not implemented | Use a native `TSPL` template, or switch the unit to ZPL emulation and declare `zpl` |
| `FAILED` `NATIVE_LANGUAGE_UNKNOWN` | Nothing declares the language and the job is not native | Set *Native language* on Printer Detail |
| `SUCCESS`, only part of the label | The TSPL template builder cannot express QR/Datamatrix/images/shapes; profile fields of those types are skipped | Draw those as text/barcode commands, or use an HTML template on a raster-capable language (ZPL) |

## Server setup checklist (LAN printer, direct TCP)

1. **Network**: give the TE210 a fixed IP (or DHCP reservation) and check that
   `curl -m 2 telnet://<ip>:9100` connects from the `printops-app` container's
   host. The container needs a route to the printer's network.
2. **Register as a direct TCP printer** (Printers → add network printer,
   `protocol raw_tcp_9100`, `tcp://<ip>:9100`). Do not register it twice through
   CUPS.
3. **Declare the language**: Printer Detail → *Native language* → `TSPL` → Save.
   With TSPL declared, the test page is a real TSPL label.
4. **Test print** (Printer Detail). This one is authored by PrintOps and is
   always framed — if it prints, the path, IP and language are right and any
   remaining problem is the template.
5. **Template**: engine `TSPL`, bind the printer + paper profile. Content is the
   label body; framing is added automatically. Keep one label per job.
6. **Paper profile**: real label size (e.g. 100 × 50 mm) and `203` dpi. The
   framing `SIZE` comes from this profile.

## Known limits

- TSPL has no raster encoder: HTML/Studio/PDF jobs cannot be printed on a
  TSPL-declared printer. Native `TSPL` templates only (or ZPL emulation).
- TSPL templates express `TEXT` and `BARCODE` (Code 128/39/EAN-13). QR,
  Datamatrix, images and shapes are not emitted by the profile-driven TSPL
  builder.
- A native TSPL payload prints one label per job; multi-copy TSPL jobs are a
  template concern (`PRINT n,1`), not an adapter one.
- Port 9100 gives no acknowledgement. A completed socket write is not proof the
  label came out; only SNMP page-count evidence (when `snmpEnabled` is set on
  the printer) upgrades the job beyond `UNVERIFIED`.
