# Label geometry contract: one model from canvas to paper

Status: implemented 2026-12-22. Companion to `docs/design/…` (visual) and the
print-transport docs (delivery).

## The bug this replaces

A 100 × 75 mm, 203 dpi label with a field in the top-left corner and another in
the bottom-right printed them clustered in the upper-right of the sheet, at a
different scale from the canvas, with the lower and left thirds blank.

Root cause, in two parts:

1. **The print page was framed at the rotated bounding box.** `resolveRenderTransformFrame`
   returned 75 × 100 mm for a quarter turn on a 100 × 75 mm label, and
   `wrapHtmlWithRenderTransform` emitted that as the outer
   `overflow:hidden` frame. The printer's page, however, is the media
   (100 × 75 mm), so a quarter turn clipped one axis and shifted the content —
   exactly what the photograph showed.
2. **There was no print preview.** The editor drew an upright design surface
   and nothing ever rendered the string the printer receives, so the mismatch
   was invisible until paper came out.

A third, smaller defect: the field layout was produced by a private function in
`apps/api/src/routes/v1/template.routes.ts` while the canvas had its own math, so
any change had to be made twice.

## The model

`packages/shared/src/label-geometry.ts` — `resolveLabelGeometry(input)` returns
every number a label needs, and is the only place those numbers are computed.

1. **Media** is the physical sheet as fed, `orientation` applied (a swap that
   carries the margins with it). Media is the page: output dots are
   `round(mm × dpi / 25.4)`.
2. **Printable area** = media minus margins; it is the origin of field
   coordinates.
3. **Design surface** = one label cell (the printable area for a single-column
   profile, one column cell for a multi-column one). Every cell prints the same
   content at its own origin.
4. **Transform**: mirror (`flipHorizontal`, `flipVertical`) then rotate
   (`rotation`) the page about **the page centre**. A mirror or half turn keeps
   the page's bounding box. A quarter turn swaps it, which cannot fit a
   non-square sheet, so the page is scaled down uniformly (`fitScale`) and
   centred — the only lossless placement. Nothing is clipped, no axis is ever
   scaled alone, and the fit is reported as a `ROTATION_FIT_SCALED` issue with a
   "swap the paper width and height" fix.
5. **Calibration** is an integer printer-dot offset applied **last**, after
   everything else. It lives in `printer_paper_calibrations`, never in the
   profile's design geometry.

`geometry.matrix` is that composition as an affine matrix
(`x' = a·x + c·y + e`), with `designToOutputPoint`, `outputToDesignPoint`,
`designToOutputDots`, `invertMatrix` and `summarizeLabelOutput` built on it.
`labelTransformCss(geometry)` renders the same matrix for a CSS page layer, so
the browser and the rasteriser agree.

## One renderer

`packages/shared/src/label-design.ts` renders the label:

- `renderLabelFieldsHtml(profile)` — the field fragment a companion template
  stores. It emits `{{key}}` placeholders, or real values when passed `values`.
- `renderLabelPageHtml(profile, options)` — the media-sized page with the
  transform applied **once**.
- `renderLabelDocumentHtml(profile, options)` — the same page as a standalone
  document whose `@page` is the media, i.e. byte-for-byte what an HTML transport
  receives.

Call sites, all of which now share it: the companion-template builder
(`template.routes.ts`), the template renderer for both print payload and preview
(`simple-template-renderer.ts`), the raw-9100 raster path
(`native-fallback.ts`), the calibration sheet service, and the web print preview
(an iframe whose `srcDoc` is `renderLabelDocumentHtml`'s output).

## Rules that follow

- **Do not** size a print frame from a rotated bounding box; the page is always
  the media.
- **Do not** rotate a finished bitmap for a document source — the page layer
  already carries the transform. Only a PDF (which cannot be CSS-transformed) is
  turned as a raster.
- **Do not** add per-printer offsets outside the calibration table.
- The canvas zoom is a view property; it never enters the model.

## Verification

- `packages/shared/src/label-geometry.test.ts` — the reported profile, every
  rotation × flip combination, orientation swaps, calibration, round-trips,
  multi-column cells and the rendered HTML contract (22 tests).
- `apps/api/src/tests/print-fidelity.browser.test.ts` — renders the real print
  payload in headless Chromium and measures every field in mm, including the
  embedded Thai font (passes again after the page rewrite).
- `apps/web/src/features/paper-profiles/__tests__/printPreviewFidelity.test.ts`
  — the preview document is the production document for all four rotations.
- Physical verification on the station's Honeywell PC42E-T is **pending**; see
  the report in the work summary.
