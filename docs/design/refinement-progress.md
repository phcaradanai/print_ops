# Refinement progress

## 2026-12-28 — Repeating Row / Table Group & Multi-Page Pagination (Paper Studio & Preview)

Implemented repeating row groups and multi-page pagination UI across Paper Studio, Template Preview, and Job Paper Preview while keeping all new CSS token-pure in a single dedicated stylesheet:

- **Repeat Group Inspector & Selection Actions (`RepeatGroupInspector.tsx`, `repeat-group.css`, `PaperStudio.tsx`, `PropertiesPanel.tsx`)** — Added create/edit/remove repeating row group controls (v1 max 1 group, preserving member fields when removing a group), `name`, `arrayKey`, `rowPitchMm`, `rowsPerPage`, `direction` (`auto`/`down`/`right`/`left`/`up`), built-in token quick-chips (`$row_index`, `$page`, `$total_pages`), last-row paper-bounds validation feedback, and a collapsible Sample JSON preview box for instant multi-page testing.
- **Canvas Ghost Rows & Layer Badges (`CanvasRepeatGhostRows.tsx`, `PaperCanvas.tsx`, `PreviewPanel.tsx`, `FullPreviewDialog.tsx`, `StudioRail.tsx`, `FieldCard.tsx`)** — Draws non-interactive ghost rows (`rowsPerPage - 1`) following the exact rotation-derived step vector (`+xMm` for `270°`, `+yMm` for `0°`) with numbered `$row_index` cells and sample payload values; tags repeating fields in Layers and FieldCard.
- **Multi-Page Preview Pagination (`PrintPreview.tsx`, `JobPaperPreviewDialog.tsx`, `previewHtml.ts`, `templates/hooks/helpers.ts`)** — Uses the shared `Pagination` component to step through `1..N` rendered pages (`Page X / N` / `หน้า X / N`), surfaces a warning when a sample exceeds `MAX_LABEL_PAGES` (8 pages), and preserves `data-printops-page` / `data-printops-label-page` through `sanitizePreviewHtml`.

## 2026-12-28 — Paper Profile Studio UX Pass (Inline Canvas Editing, Transform HUD, Quick Colors, Layer Actions & Shortcuts)

Deepened operator ergonomics across the Paper Profile Studio (`apps/web/src/features/paper-profiles/`) while preserving all layout contracts:

- **Double-Click Inline Canvas Editing (`CanvasInlineEditor.tsx`, `PaperCanvas.tsx`, `PreviewPanel.tsx`, `CanvasSelectionBar.tsx`)** — Double-clicking any unlocked text/date/number field (or clicking Edit in the floating Canva bar) opens a focused live input that updates the canvas in real time, confirms on `Enter`, and restores the original text on `Escape`.
- **Live Obsidian Transform HUD (`CanvasTransformHud.tsx`, `PaperStudio.tsx`)** — Displays live millimetre `X / Y`, `W × H` / `pt`, or `⟳ deg°` feedback plus a `Snapped` badge during canvas drag/resize/rotate gestures without duplicating the status footer.
- **Operator-First Inspector & 1-Click Color Dots (`PropertiesPanel.tsx`, `StudioInspector.tsx`, `studio-workspace.css`)** — Moved Content, Typography, Text Alignment, and Appearance (with 6 one-click quick ink swatches alongside 24×24 px hex chips) above Position/Rotation/Anchor; relocated `DynamicArrayHelp` below primary controls; fixed `"p\nt"` prefix wrapping; and upgraded Center-H / Center-V to full-label pill buttons.
- **Layer Hover Actions, Empty Onboarding & Shortcuts (`StudioRail.tsx`, `StudioToolbar.tsx`, `PaperStudio.tsx`)** — Added hover/selected Lock, Duplicate, and Delete quick buttons per layer row (collapsed cleanly under narrow rails), an empty-canvas quick-start strip (`+ Text`, `+ Barcode`, `+ QR`), and a toolbar `?` Keyboard Shortcuts cheatsheet popover.

## 2026-12-28 — Paper Profile Studio: Figma/Canva Overhaul (Inverse-Scaled Handles, Elements Rail, Floating Bar & Inspector)

Redesigned Paper Profile Studio (`apps/web/src/features/paper-profiles/`) using Figma and Canva patterns while preserving all unit/E2E contracts:

- **Constant Screen-Size Handles & Artboard Chrome (`gesture.ts`, `PaperCanvas.tsx`, `PreviewPanel.tsx`, `canvas.css`, `styles.css`)** — Inverse-scaled resize grips (`9×9 px` corners, `15×6 px` edge pills), rotate handle (`14×14 px` with rotate glyph clear of corner/edge grips), selection outlines, printable outline, and snap guides via `viewport.zoom`; replaced raw pink margin borders with subtle Ocean Teal tint and Figma elevation shadow.
- **Canva Elements Palette & Friendly Layers (`StudioRail.tsx`, `usePaperProfileEditor.ts`, `PaperStudio.tsx`)** — Added a 7-type Elements quick-insert grid above Layers, replaced single-letter badges with color-tinted SVG icons, and replaced raw internal field IDs (`gseypq17`) with localized fallback layer names (`Untitled field {n}` / `ข้อความ {n}`).
- **Canva Floating Selection Bar & Toolbar Toggles (`CanvasSelectionBar.tsx`, `PaperStudio.tsx`)** — Added frosted-glass floating action pill (`role="group"`) with type pill, font-size stepper, bold/align toggles, circular text color picker, rotate `+90°`, duplicate, lock, and delete; exposed Rulers & Grid toggles in the top toolbar.
- **Figma Contextual Inspector (`PropertiesPanel.tsx`, `studio-workspace.css`)** — Fixed `input:not([type='color']):not([type='file'])` rule so color swatches no longer stretch to 100% width; surfaced Content & Type (field type selector, live display sample text, layer name, data key), paired `X/Y` & `W/H` inputs, 2-row rotation controls, clean typography rows, and compact `24×24 px` hex color chips.

## 2026-12-28 — Phase 10: Admin, Webhooks, Settings, Audit, Export & Account Security (26/26 Pages Complete)

Completed the final 6 pages, achieving 100% Spatial Hub design system coverage across all 26 PrintOps & Web Control views:

- **Webhooks & Settings (`WebhookWorkspace.tsx`, `Settings.tsx`)** — Added `SpatialStatStrip` live counts for webhook endpoints/policies/deliveries (above the tab switcher, keeping `webhooks-redesign.spec.ts` / `webhooks-final-visual.spec.ts` untouched) and system readiness + active language tiles above settings controls (preserving `collapsible-sections.spec.ts` and `settings-linux.spec.ts`).
- **Audit Logs, Users & Roles (`AuditLogs.tsx`, `UsersRoles.tsx`)** — Added recorded event/actor/resource KPI strips on `AuditLogs` and directory/role/status summary cards on `UsersRoles` while keeping the `users-roles-locale.spec.ts` access dialog contract intact.
- **Export Center & Account Security (`ExportCenter.tsx`, `AccountSecurity.tsx`)** — Added local export pipeline visualization (`Select dataset → Snapshot SQLite → Save file`) on `ExportCenter` and an Obsidian session/role card on `AccountSecurity`.

## 2026-12-28 — Phase 9: Spatial Overview Kit Across Routing, Sandbox, Runners & Local Diagnostics

Completed visual & hierarchy upgrades across all 6 routing/IT operations pages:

- **Bindings & Route Policies (`PrinterBindings.tsx`, `LocationBindings.tsx`, `RoutePolicies.tsx`)** — Added `SpatialStatStrip` KPIs and 3-step `SpatialPipelineBanner` flow diagrams explaining template/paper resolution, room/location IP mapping, and webhook JSON routing conditions without disturbing existing edit/delete forms or tables.
- **Template Sandbox (`TemplateSandbox.tsx`)** — Added an Obsidian `SpatialHeroCard` paired with `PrinterHardwareVisual` when a printer is chosen (falling back to a 3-step safe-testing `SpatialPipelineBanner` before selection), keeping `sandbox-print-result.spec.ts` warning banners and buttons intact.
- **Runners & Local Diagnostics (`Runners.tsx`, `LocalDiagnostics.tsx`)** — Added `SpatialStatStrip` fleet health KPIs above the single semantic `Runners` table and added both `SpatialStatStrip` + `SpatialPipelineBanner` above the runner filter in `LocalDiagnostics` (rendered strictly from live runner data).

## 2026-12-28 — Phase 8: Web Control Jobs Live Strip, Content Distribution Pipeline & OTA Release Governance

Extended the Spatial Overview Kit across the remaining Web Control surfaces (`VITE_CONTROL_APP=true`):

- **Web Control Incoming Jobs (`apps/web/src/pages/WebControlJobs.tsx`, `webControlJobsLive.css`)** — Added a single-band live fleet activity spotlight (`JobFlowTrack` + status pill + station/request meta + quick drawer trigger) above status filter chips while keeping the first table row strictly above the fold at `1024×768` (`web-control-jobs.spec.ts`).
- **Central Content Distribution (`apps/web/src/pages/WebControlContent.tsx`)** — Added a 3-tile catalog readiness summary (`SpatialStatStrip`) and a 3-step distribution pipeline banner (`Central catalog → Target stations → Atomic sync & pull`) without altering sibling select/button row alignment (`web-control-content-layout.spec.ts`).
- **OTA Release Governance (`apps/web/src/pages/WebControlReleases.tsx`)** — Added Obsidian latest-version KPI, available/online/revoked counts, and a 3-step Ed25519-verified breakaway OTA rollout diagram above the release table.

## 2026-12-28 — Phase 7: Reusable Spatial Overview Kit, Templates Starter Shelf, Job Detail Live Twin & Discovered Printer Cards

Continued full-app UX/UI coverage across the primary operator routes:

- **Reusable Spatial Overview Kit (`apps/web/src/components/spatial/SpatialOverview.tsx`, `SpatialOverview.css`)** — Added token-strict `SpatialStatStrip`, `SpatialPipelineBanner` (3-node flow banner), and `SpatialHeroCard` (Obsidian & Ceramic surfaces) using `<div role="region">` landmarks so every operator screen shares one visual language without colliding with page `<section>` landmark contracts.
- **Templates Quick-Start Shelf (`apps/web/src/features/templates/components/TemplateStarterShelf.tsx`, `hooks/useTemplateWorkspace.tsx`, `TemplateWorkspace.tsx`)** — Added template status summary KPIs plus 3 visual starter cards (Hospital Pharmacy HTML Label, ZPL Specimen/Asset Barcode Sticker, and 80 mm Thermal Receipt) that open the editor pre-filled via `newTemplateFromPreset`.
- **Job Detail Live Pipeline & Hardware Twin (`apps/web/src/pages/JobDetail.tsx`, `jobDetailHero.css`)** — Connected `JobDetail` to `useLivePrintEvents()` for SSE-triggered status refreshes and added an Obsidian live pipeline hero with `PrinterHardwareVisual` + `JobFlowTrack` below `JobVerdictBand`.
- **Discovered Printers Hardware Visuals (`apps/web/src/pages/DiscoveredPrinters.tsx`, `discoveredPrinters.css`)** — Added summary metrics and hardware twin preview cards with 1-click quick registration above the candidate table while keeping strict table selector labels intact (`network-printer-search.spec.ts`).

## 2026-12-25 — Phases 4–6: Spatial Bento Hub, Live Job Pipeline, Guided Printer Wizard & Web Control Spatial Fleet

Completed the final three phases of the PrintOps 2026 UX/UI revamp across both Station and Web Control applications:

- **Phase 4 — Spatial Bento Dashboard & Live JobQueue (`apps/web/src/pages/Dashboard.tsx`, `dashboard.css`, `JobQueue.tsx`, `jobQueueLive.css`, `features/job-list/JobDetailDrawer.tsx`)** — Added an Obsidian Live Station Pipeline card backed by `LiveEventsProvider` + `JobFlowTrack`, a connected hardware twin deck showcasing active printers with real LED states and live motion on active jobs, a Live Print Pipeline spotlight strip above JobQueue filters with quick drawer inspection, and embedded `JobFlowTrack` inside `JobDetailDrawer`.
- **Phase 5 — Printer Visual Deck, Guided 3-Step Setup Wizard, Printer Detail Twin & Visual Routing (`components/printers/PrinterVisualDeck.tsx`, `GuidedPrinterWizard.tsx`, `pages/Printers.tsx`, `PrinterDetail.tsx`, `printerDetailTwin.css`, `PrintFlowBindings.tsx`, `printFlowVisual.css`)** — Added the physical hardware showcase deck above the Printers table, a 3-step guided setup modal (choose printer kind → connection URI & auto code + live SVG hardware preview → confirm & test-print), live hardware twin hero on `PrinterDetail`, and a 3-node visual print routing pipeline banner on `PrintFlowBindings`.
- **Phase 6 — Web Control Spatial Fleet (`components/control/StationFleetSummary.tsx`, `StationFleetSummary.css`, `pages/WebControlDevices.tsx`, `WebControlDeviceDetail.tsx`)** — Added a 4-tile Spatial Fleet summary strip (Total, Online, Printing Now, Needs Attention) plus clickable visual station cards on `WebControlDevices` and an Obsidian live station overview hero on `WebControlDeviceDetail`.

## 2026-12-25 — Phase 3: Paper Profile Studio 2.0 (Quick-Start Media Shelf, Precision HUD & Visual Calibrator)

Completed Phase 3 focused on dot-to-mm precision and first-time usability in Paper Profiles:

- **Quick-Start Physical Media Shelf (`apps/web/src/features/paper-profiles/components/QuickStartMediaShelf.tsx`, `QuickStartMediaShelf.css`, `PaperProfileWorkspace.tsx`)** — Added 5 visual ceramic media cards directly above the saved profile library (Pharmacy Label `80×50 mm · 203 DPI · 3mm gap`, Shipping/Specimen Label `100×75 mm`, Barcode Tag `60×40 mm`, Continuous Thermal Slip Roll `80×200 mm`, and A4 Cut Sheet `210×297 mm · 300 DPI`) with proportional SVG media illustrations, gap/continuous/cut-sheet visual cues, and computed printer head dots (`dots` + `dots/mm`). Enabled `mm` rulers (`rulers: true`) by default when entering the studio.
- **Interactive Visual Offset Calibrator (`apps/web/src/features/paper-profiles/components/VisualOffsetCalibrator.tsx`, `VisualOffsetCalibrator.css`, `CalibrationSection.tsx`)** — Added a live directional nudge pad (`1 dot`, `0.5 mm`, `1 mm` steps + `0,0` reset), real-time `dots ↔ mm` readout, physical alignment mini-twin SVG comparing the original `(0,0)` print area with the shifted frame, and margin boundary clip warnings.
- **Paper Studio Precision HUD & Drafting Surface (`apps/web/src/features/paper-profiles/PaperStudio.tsx`, `studio/studio-workspace.css`)** — Added a compact Print-head Precision summary card (`mm`, `dots`, `dots/mm`, safe area, feed axis, and 1-click calibrate trigger) inside the Studio inspector, switched the mode bar to a pill toggle with Obsidian active highlight, and upgraded `.pp-studio__canvas` to an architectural dot-grid drafting mat.

**Remaining phases (scheduled next):** Phase 4 (Spatial Bento Dashboard & Live JobQueue), Phase 5 (3-Step Printer Wizard & Visual Routing), Phase 6 (Web Control Spatial Fleet).

## 2026-12-25 — Phase 1 & Phase 2: Spatial Hardware Hub Shell, Real-Time SSE Stream, and Hardware Twins

Implemented Phases 1 and 2 of the PrintOps 2026 UX/UI revamp (Station and Web Control):

- **Design Tokens & Frosted Floating Dock (`apps/web/src/styles.css`, `experienceSystem.css`, `components/SpatialShell.css`, `DESIGN.md`)** — Shifted the canvas palette to Warm Alabaster (`#f1f2ee`), Ceramic White surfaces (`#ffffff`), Obsidian primary controls (`#13161b`), and Ocean Teal (`#0e7490`) focus/link accents while preserving all `--status-*` and `--device-*` two-axis tokens verbatim. Retired the fixed left navigation rail on desktop (`>= 861px`) in favor of a top Floating Frosted-Glass Pill Dock with 5 daily operator routes (including plain everyday Thai labels via `nav.spatial.*`), keeping the focus-trapped off-canvas drawer on `<= 860px`.
- **IT & Admin Slide-Over Drawer & `Ctrl+K` Command Palette (`apps/web/src/components/ItAdminDrawer.tsx`, `CommandPalette.tsx`, `App.tsx`)** — Moved system administration, runner topology, printer discovery, routing/sandbox, and webhook pages into the categorized `ItAdminDrawer` and global `Ctrl+K` / `Cmd+K` `CommandPalette`, keeping all 26 `<Route>` targets and `allowedPages` enforcement intact. Removed obsolete `appNavCollapse.css`.
- **Real-Time Live Event Stream (`packages/domain/src/events/index.ts`, `apps/api/src/infra/eventbus/in-memory-eventbus.ts`, `services/get-printer-status.service.ts`, `routes/v1/events.routes.ts`, `apps/web/src/hooks/useLivePrintEvents.tsx`)** — Added `PrinterStatusObserved` domain event, `subscribeAll` wildcard hook on `InMemoryEventBus`, and `GET /api/v1/events/stream` SSE endpoint (JWT/API key authenticated, runner tokens rejected with 403, secret fields redacted via `toSafeLiveEvent`, active stream cleanup on close) consumed by `LiveEventsProvider` and `LiveStreamPill`.
- **Realistic Hardware Twin SVG & Live 3-Stage Job Track (`apps/web/src/components/hardware/PrinterHardwareVisual.tsx`, `JobFlowTrack.tsx`)** — Added hardware-faithful thermal/document/laser printer illustrations with LED indicators bound strictly to `--device-*` and active job motion driven solely by live `activeJobsByPrinter` state, alongside light/obsidian `JobFlowTrack` progress steps.

**Remaining phases (scheduled next):** Phase 3 (Paper Profile Studio 2.0), Phase 4 (Spatial Bento Dashboard & JobQueue), Phase 5 (3-Step Printer Wizard & Visual Routing), Phase 6 (Web Control Spatial Fleet).

**Second follow-up (published as 0.1.82): one label means one label.** The
multi-page behaviour printed a document-shaped HTML template as two labels (a
`footer` label and a `header` label) on a 100 × 75 mm profile, when the operator
expected one. Dropping content or refusing the job are both worse, so the
renderer now **fits the document onto one label first**:

- **Fit-to-one-label (`packages/adapters/src/raw-tcp-9100/native-fallback.ts`)** —
  after the first render, a document that lays out over more than one page is
  re-rendered with `body{zoom: scale}` (zoom, not transform: only zoom re-flows
  pagination) using `scale = 1/pages`, up to three attempts and never below
  `MIN_FIT_SCALE = 0.35`. The success result carries `scale`, the adapter records
  `raw.nativeFallback.fitScale` and the job message says e.g. "scaled to 50% so it
  fits one label". Only when the shrink floor still cannot fit does the job print
  one label per page (0.1.81 behaviour, capped at 8).
- **Copy (`apps/web/src/i18n/translations.ts`, EN + TH)** — the render-failure
  advice now describes the fit pass and tells the operator to switch to a
  label-sized template when the fitted text is too small, instead of implying the
  document is always split.
- **Validation** — `packages/adapters` 109 raw-tcp tests pass, including the new
  "shrinks an HTML template that overflows the label onto one label" case (two
  chromium renders, one raster); `npm run typecheck` clean.

## 2026-12-21 — The app says what each print path can print (and stops Thai text from overflowing)

An operator printed to a Honeywell PC42E-T both through CUPS and straight from
PrintOps: both reported success, only the direct path produced paper, and nothing
in the UI explained the difference. Two more problems showed up in the same
screenshots: the command-language description and the switch copy ran out of
their panel, and the switch's label was invisible, leaving a bare "on/off" pill.

- **Raw-queue warning before the queue exists (`pages/Printers.tsx`, EN + TH)** —
  the address form now shows a warning when a `socket://` / `escposack://` /
  `lpd://` / `usb://` device would get a `raw` queue (no PPD chosen, none
  uploaded): CUPS forwards those bytes untouched, so the HTML and text templates
  PrintOps turns into a PDF reach the printer as `%PDF-…`, print nothing, and the
  job still reports completed. The copy names the two working routes (direct TCP
  printer path, or a manufacturer PPD). Choosing or uploading a real PPD clears
  the warning.
- **Per-language capability text (`pages/PrinterDetail.tsx`)** — the native
  language panel now states what the current choice can print: ZPL (native
  templates + HTML/text rasterised to ZPL, verified with `~HS`), ESC/POS (same for
  receipts), TSPL (native only — HTML/text fail with
  `NATIVE_LANGUAGE_UNSUPPORTED`), unset (HTML/text fail with
  `NATIVE_LANGUAGE_UNKNOWN` because the `~HI` probe is off), and a CUPS printer
  (this setting does not apply; a raw queue only prints native ZPL/EPL/DPL).
  Warning tone only where the choice cannot print the station's templates.
- **Thai text overflow (`components/ui/inputs.css`, `styles.css`)** — Thai has no
  inter-word spaces, so the switch description, the switch label and the field
  hint/error now set `overflow-wrap: anywhere`; `white-space: nowrap` was removed
  from `.ui-switch` (kept on the state label) so the description wraps inside its
  panel instead of bleeding out of it. The switch label is visible again
  (`display: block`), since it is the only text that names the toggle on screens
  without a Fieldset legend.
- **Guards** — `switchLayout.test.ts` now fails if the description loses its wrap
  rules, if the label is hidden again, or if `.ui-field-hint` stops wrapping;
  `printerDetailLanguage.test.tsx` covers unset/ZPL/TSPL/CUPS capability copy and
  `cupsPpdUpload.test.tsx` covers the raw-queue warning appearing and clearing.

**Follow-up (same day, published as 0.1.81): a document that does not fit one
label now prints instead of failing.** An HTML template rendered to two pages on
a 100 × 75 mm label profile was refused with `NATIVE_RENDER_FAILED`, and the job
advice sent the operator to the runner daemon and the spooler queue — both of
which were healthy. Changes:

- **One label per document page (`packages/adapters/src/raw-tcp-9100/native-fallback.ts`,
  `raw-tcp-9100.adapter.ts`)** — the renderer rasterises every page and the
  adapter concatenates them into one native stream, so a 2-page document prints
  2 labels with no template edit and nothing silently dropped. The job message
  says how many labels were sent, and `raw.nativeFallback.labels` records it. A
  cap (`MAX_LABEL_PAGES = 8`) refuses a page-sized document that would otherwise
  feed most of a roll, pointing at a label template or CUPS instead.
- **Job advice matches the cause (`apps/web/src/lib/jobErrorAdvice.ts`, EN + TH)**
  — `NATIVE_*` codes used to collapse into the spooler group ("check runner daemon
  and spooler queue"). They now split three ways: unknown/unsupported command
  language → set ZPL/ESC-POS on the printer; missing paper profile → attach the
  real label size; render failure → how multi-page behaves and what the cap means.
- **Validation** — `packages/adapters` 308 tests pass (new: multi-page renders one
  label per page, and the cap refuses), `apps/web` 1048 tests pass including the
  new `jobErrorAdvice.test.ts` and the updated native-payload advice case,
  `npm run typecheck` clean.

## 2026-12-21 — The CUPS account of a station is provisioned by its deployment (no terminal, no password typing)

Adding a printer failed with `403 CUPS_ADMIN_REQUIRED` ("CUPS rejected the
administrator account") on a station whose operator was signed in as `OWNER`,
because the CUPS dialog had been filled with the PrintOps dashboard login
(`sysadmin@printerops.local`) — and CUPS authorizes queue management with a
*system* user in its administrator group (`SystemGroup lpadmin` / `@SYSTEM`),
never with an application account. The app also promised "no command on the CUPS
host" while that host account could only be created by running `useradd` there.

- **Provisioning instead of instructions (`infra/docker/cups/bootstrap.sh`,
  `docker-compose.server.stack.yml`, `docker-compose.swarm.yml`)** — the CUPS
  service now starts through a bootstrap entrypoint that creates or repairs the
  administrator account from `CUPS_ADMIN_USER`/`CUPS_ADMIN_PASSWORD`
  (`CUPS_ADMIN_GROUP`, default `lpadmin`; `CUPS_ADMIN_PASSWORD_FILE` for a
  secret), then hands over to the image's own entrypoint. It is idempotent,
  never blocks CUPS from starting, and ships as a compose `config` so
  `docker stack deploy` needs no checkout on the station node. The file is
  mounted at `/opt/printops/cups-bootstrap`.
- **Deployment-managed credentials (`apps/api/src/infra/cups-server-settings.ts`)**
  — the environment now wins over `data/cups-admin.json`. A stale file left by an
  earlier build (for example the dashboard login above) can no longer shadow the
  account the station provisions; `status()` gained `managed` next to `source`,
  and `CUPS_ADMIN_PASSWORD_FILE` is read when the password is not in the
  environment.
- **Honest API (`apps/api/src/routes/printer.routes.ts`)** — `PUT`/`DELETE
  /printers/cups-admin` answer `409 CUPS_ADMIN_MANAGED` on a station whose
  deployment owns the account instead of silently saving a value that would be
  ignored, and the new `POST /printers/cups-admin/verify` proves the account
  against CUPS' `@SYSTEM`-protected `/admin/conf/cupsd.conf` without changing
  anything.
- **Dialog (`apps/web/src/pages/Printers.tsx`, `i18n/translations.ts` EN + TH)** —
  a managed station shows "บัญชี CUPS จัดเตรียมโดยระบบของสถานี" with the account
  name and hides the user/password form, and **ทดสอบบัญชี / Test the account**
  reports "CUPS accepts this account" or CUPS' own rejection message plus the
  deployment hint. Stations that still manage the account by hand keep the form.
- **Docs** — `docs/cups-add-printer-from-app.md` gained "The account comes from
  the deployment" (with the compose snippet, the 409/verify contract, and the
  host-CUPS exception) and the troubleshooting list now names the dashboard-login
  mistake first.
- **Validation** — `npm run typecheck` (TypeScript + Go) passed; `apps/api`
  46 tests in `printer-cups-server.test.ts` (6 new managed/verify cases) plus the
  new `cups-admin-settings.test.ts` (6 source-precedence cases) passed;
  `apps/web` gained `cupsAdminManaged.test.tsx` (4 cases: managed read-only,
  successful check, rejected account, hand-managed form stays).

## 2026-11-24 — Localized calendar picker replaces the native date inputs (`/jobs` and `/control/jobs`)

The custom **From / To** date fields in the Advanced filters panel were native `<input type="date">` controls. A native date input paints its calendar, month names, weekday names and `mm/dd/yyyy`-style order in the *browser* locale, so on a workstation whose Windows locale disagreed with the page language the control contradicted the rest of the UI: English month names on a Thai page, no localized format hint, and no explanation of what the field does. Operators could also type a value the calendar itself never offered. Both queues now share one localized picker.

- **Shared picker (`apps/web/src/components/ui/DatePicker.tsx`, `DatePicker.css`, exported from `components/ui/index.ts`)**: The trigger is a labelled button with a calendar glyph — there is no text field to type into, so a value can only come from the calendar. The panel is a labelled non-modal `dialog` holding a real `grid` with Monday-first weekday headings, `aria-selected` on the chosen cell, `aria-current="date"` on today, a roving tab index, arrow-key day movement, Home/End week movement, Page Up/Down month movement (Shift for a year), Escape to close, a visible close action, Tab containment while open, and focus restored to the trigger on close. Days outside an optional `min`/`max` range are disabled rather than validated afterwards. Fixed placement (with viewport clamping and flip-above) keeps the panel out of the Advanced panel's clipping context and inside a 390px screen.
- **Localized date model (`apps/web/src/lib/datePickerModel.ts`)**: One source for the six-row Monday-first month grid, day/month stepping with short-month clamping (`2026-01-31` + 1 month = `2026-02-28`), impossible-day rejection (`2026-02-30`), and the `Intl` formatting the picker reads. Month, weekday, day and full spoken-day labels use the **page** locale: English is `en-GB` Gregorian (`24 Nov 2026`), Thai is `th-TH` with Thai month names and the Buddhist era (`24 พ.ย. 2569`), which is what the rest of the Thai UI shows. The stored value stays ISO `YYYY-MM-DD`, so the filter pipeline is untouched.
- **Copy and guidance (`apps/web/src/i18n/controlTranslations.ts`, EN + TH)**: Added the trigger placeholder, previous/next month, close, today, clear, the panel's keyboard guidance line, the spoken "selected date" prefix, and a field hint under each picker (`dateFromHint` / `dateToHint`) explaining that the From day starts the range and picking a date clears the quick preset. `jobDatePickerLabels(t, fieldLabel)` builds the label bundle once for both pages, so the two queues cannot drift.
- **Pages (`pages/JobQueue.tsx`, `pages/WebControlJobs.tsx`)**: Both replace the two native inputs with `DatePicker` (From gets `max={dateTo}`, To gets `min={dateFrom}`, so an inverted range is not selectable), keep the existing preset-clearing behavior, and now render the active `Date:` condition chip with the same localized date instead of the raw ISO string. The picker's locale comes from `useLocale()`.
- **Docs/tests**: `components/ui/README.md` and `docs/design/component-inventory.md` document the component and its stylesheet ownership; `web-control-jobs-redesign.md` and `job-queue-redesign.md` describe the pickers and list the new copy keys.
- **Validation**: `npm run typecheck -w apps/web` and `npm run build -w apps/web` passed; all 87 `apps/web` Vitest files (865 tests, including the new `datePickerModel.test.ts` and `DatePicker.test.tsx`, plus `designTokens.test.ts` / `layoutContract.test.ts`) passed. Playwright on the dashboard build: 187 passed, 75 skipped — the two runs each surfaced one *unrelated* pre-existing flake (`mobile-interactions` sandbox select and `delete-flows` template list) that passes when its spec is run alone. `job-queue-layout.spec.ts` gained three guards (English picker + localized chip, Thai calendar and guidance, 390px fit) and passes 15/15; the Web Control build (`VITE_CONTROL_APP=true`) passed 64/64, including the picker-driven custom-date flow.

## 2026-11-24 — Thai / custom display labels for incoming payload filters on Job Queue (`/jobs`) and Web Control (`/control/jobs`)

Operators can now map incoming payload keys — both automatically detected keys and pre-added keys — to Thai or custom display names (for example `drug_name = ชื่อยาภาษาไทย`) directly from both queue pages, with automatic binding across every queue surface.

- **Shared label mapping & binding (`apps/web/src/lib/payloadKeyLabels.ts`)**: Stores normalized key-to-label mappings in `localStorage` (`printops-job-payload-key-labels`, synced across tabs via `storage` events), parses `key = label` / `key: label` shorthand, merges incoming keys with pre-added keys, and binds keys case-insensitively and by nested dot-path leaf (`rx.drug_name` matches `drug_name`).
- **Unicode/Thai search & filtering (`apps/web/src/lib/jobPayload.ts`, `features/cinema/cinemaModel.ts`)**: `parseJobSearchQuery` now accepts Unicode/Thai key tokens (`[\p{L}\p{M}\p{N}_.-]+`) as well as multi-word mapped labels on the left-hand side of `=`/`:`; `matchesKeyFilter` and `collectJobSearchCandidates` resolve mapped Thai labels back to their bound payload keys so searching `ชื่อยาภาษาไทย = พาราเซตามอล` or `ชื่อยาภาษาไทย` works immediately.
- **Shared mapping dialog & surfaces (`features/job-list/PayloadKeyLabelsDialog.tsx`, `payloadKeyLabelsDialog.css`, `JobTable.tsx`, `JobColumnsDialog.tsx`, `JobDetailDrawer.tsx`, `CinemaDisplayDialog.tsx`, `JobQueue.tsx`, `WebControlJobs.tsx`, `JobDetail.tsx`)**: Added an accessible bilingual dialog reachable from Advanced Filters (always visible, even before data arrives) and from the Columns picker. Operators can rename both incoming payload keys (`drug_name = ชื่อยาภาษาไทย`) with a 1-click **Show column** toggle and built-in table column headers (`job`, `destination`, `station`, `status`, `received`, etc.); mapped payload column headers render in system sans font (`title={column.key}`) instead of monospace. Portable **Export JSON** (`printops-field-labels.json` v2 via `saveOrDownloadJsonFile`) exports `labels`, `columnLabels`, and visible `columns` together, and **Import file** accepts v1/v2 PrintOps JSON, plain JSON maps, `{ key, label }` arrays, or `.txt` files (`drug_name = ชื่อยาภาษาไทย` and `column:job = เลขที่ใบสั่งยา`). Mapped labels bind automatically across table column headers/cells, key filter dropdown, group-by dropdown, active filter chips, row search-match hints, detail drawer/page, and cinema field picker.
- **Validation**: `npm run typecheck -w apps/web` and `npm run build -w apps/web` passed; all 85 `apps/web` Vitest files (846 tests, including `designTokens.test.ts`, `layoutContract.test.ts`, `payloadKeyLabels.test.ts`, `payloadKeyLabelsDialog.test.tsx`, and Thai cases in `jobPayload.test.ts`) passed; Playwright E2E passed on both PrintOps (`payload-key-labels.spec.ts` + 184/185 tests, only pre-existing `control-dimensions` chip-vs-button height on `1440 /jobs`) and Web Control (`VITE_CONTROL_APP=true`: 65 passed, 0 failed across `payload-key-labels.spec.ts` and `web-control-jobs.spec.ts` at 1440px, 1024px, and 390px).

## 2026-11-24 — Printed paper preview on Job Queue (`/jobs`) and Web Control (`/control/jobs`)

Operators can now inspect a read-only visual proof of what a job printed directly from both queue lists (`JobQueue` and `WebControlJobs`), without triggering physical output.

- **Shared dialog (`features/job-list/JobPaperPreviewDialog.tsx`, `jobPaperPreviewDialog.css`)**: Added a wide inspection dialog (`Dialog` gained an optional `className` prop) showing job metadata (`requestId || id`, `StatusBadge`, printer and station when applicable, template/engine badges, copy count), an explicit read-only proof statement, paper dimensions (`W × H mm · DPI`), zoom controls (`−`, `100%`, `+`, `Fit` with `ResizeObserver`-based auto-fit for large media), and a recessed proof stage rendering sanitized HTML (`sanitizePreviewHtml` preserving the bundled print font and barcode/QR images). Deliberately omits any print/reprint action so proof inspection and physical printing stay separate.
- **Entry points**: Each queue row adds a read-only `Preview paper` / `ตัวอย่างกระดาษ` button beside `View job` / `ดูงาน` (zero `reprint` actions on the row), and `JobDetailDrawer` adds an optional `onPreviewPaper` footer action so previewing never triggers unrequested network fetches when merely opening the drawer.
- **Backend (`JobPreviewService`, `GET /jobs/:id/preview`, `GET /api/v1/control/local-jobs/:jobId/preview`, `GET /api/v1/control/devices/:id/jobs/:jobId/preview`)**: Serves the exact stored HTML snapshot for HTML jobs (while keeping `GET /jobs` and `GET /jobs/:id` redacted), renders visual barcode/QR proofs via `SimpleTemplateRenderer.renderPreview` for ZPL/TSPL/DPL/etc. template jobs, frames stored images/raw text safely, returns an honest unavailable state for binary PDFs, and on Web Control pulls live from reachable stations with automatic fallback to Web Control's template catalog + synced job payload (labeled transparently in the UI).
- **Validation**: Monorepo `npm run typecheck` (including Go) passed; `apps/api` build and `job-preview.test.ts` + `control-jobs.test.ts` passed; all 83 `apps/web` unit test files (837 tests, including `designTokens.test.ts`, `layoutContract.test.ts`, and `jobPaperPreviewDialog.test.tsx`) passed; full Playwright suite on the dashboard build passed (184 passed, 0 failed); Web Control build Playwright (`job-paper-preview.spec.ts` + `web-control-jobs.spec.ts`) passed across 1440px, 1024px, and 390px in both TH and EN with zero horizontal overflow.

## 2026-11-19 — Silent background polling (no Freshness/toolbar bounce on intervals)

Scheduled background polling ticks in `apps/web/src/lib/pollController.ts` previously emitted `refreshing: true` (and `loading: true` on retries after an initial load failure) on every tick across all polling pages (`JobQueue`, `JobDetail`, `WebControlJobs`, `WebControlDevices`, `WebControlDeviceDetail`, `WebControlReleases`, `WebControlContent`, `Runners`, `LocalDiagnostics`, `CinemaBoard`, `CallbackDeliveryLog`). In `<Freshness>`, that mounted/unmounted `<span className="freshness-refreshing">` and toggled `<Button busy={refreshing}>` with a spinner every 1–30 seconds, shoving sibling buttons (`Export CSV`, `Columns`, `Cinema`, `Sync`, header actions) sideways and back on every interval.

- `pollController.ts`: scheduled background attempts (`foreground = false`) stay silent — `refreshing` is only set for explicit foreground refreshes (`controller.refresh()`), and `loading` is not re-triggered on background retries after an initial failure (`error != null`).
- `styles.css`: added `font-variant-numeric: tabular-nums` on `.freshness` so ticking relative timestamps keep constant digit widths.
- Validation: `pollController.test.ts` updated with silent-background-tick and failed-load-retry guards; `job-queue-layout.spec.ts` adds a Playwright guard verifying `Export CSV` keeps its exact `x` position and `Refresh` stays idle during an active 1.5s background poll.

## 2026-11-19 — Job Queue rebuilt on the Incoming Jobs layout, station scope only

The station Job Queue (`/jobs`) no longer has its own list. It now reads the same
page as Web Control's Incoming Jobs, scoped to this station's own jobs, so the two
views cannot drift into two definitions of a row, a verdict or a status bucket.

**Shared list, extracted.** `features/control-jobs/` became `features/job-list/`
(`JobTable`, `SelectionBar`, `JobDetailDrawer`, `JobColumnsDialog`) and
`features/cinema/` (`CinemaBoard`, `CinemaDisplayDialog`, `cinemaModel`,
`cinemaBoard.css`). Each list component now owns its stylesheet —
`jobTable.css`, `selectionBar.css`, `jobDetailDrawer.css` — carved out of the
deleted `pages/WebControlJobs.css`, so a page no longer owns another component's
rules. Class names were deliberately left alone (`wcj-*`, `cinema-*`) so the
existing Web Control Playwright suite keeps matching; the `wcj-` prefix is now
historical rather than positional, which is the debt this entry accepts.

**Generalized rather than forked.** `JobDetailDrawer` takes an optional
`stationName`, `canReview` (the station passes `false`: acknowledging an outcome is
a control-plane triage column, not a station record), optional review callbacks and
an `onOpenFullDetail` action, and is generic over the job type so each page keeps
its own row type. `JobColumnsDialog` takes an `options` list, `CinemaDisplayDialog`
takes `panelChoices`, `SelectionBar`'s review props became optional, and
`visibleJobColumns(selection, excluded)` withdraws a column from the render **and**
from a stored selection. `STATUS_BUCKET_LABEL_KEYS` moved into
`lib/controlJobsView.ts` so both pages name a bucket from one mapping.

**Station page.** Same frame as Incoming Jobs: no header actions, one scope bar
(count, `Freshness`, Export CSV, Columns, framed cinema group), status count chips,
sort selector, search + date presets, an Advanced panel (exact status, custom
dates, grouping, technical-search switch, incoming-key filters), a removable
condition toolbar, a pinned selection bar, column picker + resize + incoming-value
columns, grouped rendering, pagination at 50 rows, and the summary drawer. The
fleet concepts are gone: no station selector, station column, Manage devices, Sync
stations, reviewed-only filter or outcome filter.

**Kept because they are the station's own.** `?status=` deep links from the
dashboard's attention strip (an exact status arrives as a removable chip; the URL
is written back so the view stays shareable), CSV export, the `/jobs/:id` detail
page (now reachable from the drawer), reprint through `POST /jobs/:id/reprint`
with the runner/request safety gates, the 1,000-row truncation warning, the
physical-output warning, and 1.5 s polling. Per-row reprint is gone, matching
Incoming Jobs: reprint lives behind the row's View action, the drawer and one
confirmation that still demands a reason and an explicit duplicate-risk
acknowledgement.

**Removed.** `components/JobQueueControls.tsx` and its test, `pages/jobQueue.css`
(nothing was left in it), and `buildJobQueueView` — its three responsibilities now
live in `filterAndGroupJobs` (filters), `controlJobsView.ts` (buckets, sort) and the
page (paging), one module each.

**Copy.** The reused list vocabulary is read straight from the `control.jobs.*`
keys, deliberately: it is one surface with one vocabulary. Six new
`page.jobQueue.*` keys cover what only a station says (`scopeBarLabel`,
`scopeCount`, `tableLabel`, `emptyNoJobsHint`, `cinemaScope`, `reprintBlockedHint`)
and `subtitle` was reworded to state the scope. All exist in EN and TH.

Validation: web typecheck clean; 830 web unit tests pass (including
`designTokens.test.ts`, `layoutContract.test.ts`, the rewritten
`jobQueueFilter.test.ts` and the new excluded-column case in `jobColumns.test.ts`);
the production web build succeeds; full Playwright on the dashboard build ran 177
tests (68 skipped by the control-build gate): 176 passed, and one load-dependent
failure in `delete-flows.spec.ts` (Templates deletion, unrelated to this change)
that passed on an isolated rerun and in the previous full run. The rebuilt
`job-queue-layout.spec.ts` guards one action region, the absent station selector,
bucket count = rows shown, the `?status=` deep link, the withdrawn Station column,
keyboard resize and reset, the pinned batch bar, and no overflow at 1440/1024/390
in **both** languages; `reprint-safety.spec.ts` and `mobile-interactions.spec.ts`
were repointed at the drawer and bucket paths. Measured at 1024x768: the counts row
lands at y=407 and the first job row at y=614, inside a 768px viewport, with zero
horizontal overflow in TH and EN.

Remaining debt: the `wcj-` class prefix no longer matches its folder;
`CinemaBoard` still requires a `deviceId` per job, so the station passes a
synthetic `'local'` id; and the station queue has no equivalent of the control
plane's reviewed-outcome history by design, so the two pages differ in that one
region.

## 2026-11-19 — Sandbox unverified delivery feedback

`TemplateSandbox` now presents `UNVERIFIED` as a persistent, dismissible warning
using the shared `Alert` primitive. Thai and English copy explain that output may
already exist and ask the operator to inspect the printer before printing again.
Adapter diagnostics remain available in job details rather than being appended
to the operator banner. Confirmed success and actual failures keep their existing
feedback. The recorded job status and submission behavior are unchanged.

Browser regression coverage uses synthetic jobs, checks a single submission and
Thai/English layouts at 1440px, 1024px and 390px. Remaining debt: the existing
physical-output confirmation dialog and submitted-job link still have English
copy in Thai mode; this patch does not expand their scope.

Validation: 824 web unit tests and the production build passed. Playwright
reported 157 passed, 68 skipped and one Job Detail dimension-test timeout;
that timeout passed on an isolated rerun. All six new warning-layout cases
passed, including a screenshot pass with the warning scrolled into view.
The built frontend was copied into the running local `printops-app` container;
the served index returned HTTP 200 with the updated bundle. No additional
physical print jobs were submitted during this UI fix.

## 2026-11-19 — Job Queue layout symmetry and row-action spacing

The Job Queue (`/jobs`) had several visual alignment and spacing issues: the row
action buttons (view details icon button and Reprint button) sat directly inside
`DataCell` with no flex wrapper or gap so they touched/overlapped, table headers
used `12px` inline padding while data cells used `16px` (shifting every header
4px left of its column), the top search toolbar left half the card width empty
while the key-filter toolbar below spanned 100%, a redundant border doubled the
rule between the two toolbars, and at `1024px` `<Select>` controls stayed 38px
tall beside 44px `<Input>` and `<Button>` controls.

- `JobQueue.tsx` / `jobQueue.css`: wrapped row actions in `<Inline gap="sm" className="job-queue-row-actions">` (right-aligned non-wrapping on desktop, left-aligned wrapping `<= 1024px`), widened `.job-queue-toolbar__search` to fill the top toolbar symmetrically with `.job-queue-keyfilters`, removed the duplicate `border-top` on `.job-queue-keyfilters`, centered the `copies` column header/cell, and widened payload chip gaps (`gap="sm"`).
- `experienceSystem.css`: aligned `.ui-data-head` and first/last table cell inline padding to `var(--spacing-lg)` (`1rem`) so column headers line up with cells and table edges align with the card's `1rem` toolbar inset.
- `inputs.css`: enforced `var(--control-height-touch)` (`44px`) on `.ui-input--sm/md`, `.ui-select--sm/md`, and `.ui-input-group .ui-input--sm/md` at `<= 1024px` / coarse pointers so selects, inputs, and buttons share one height on tablet viewports.
- `layout.tsx` / `WebControlContent.tsx`: added optional `align` prop (`'stretch' | 'start' | 'center' | 'end'`) to `Inline` and applied `align="end"` on the labelled field+button rows in Web Control Distribute Content (`Read catalog`, `Import copy`, and `Manage profiles`/`Manage templates`) so buttons sit flush with their sibling inputs/selects instead of floating vertically centered.
- Verified across 1440px, 1024px (TH/EN), and 390px (TH) screenshots, `apps/web` unit tests (824 tests including `designTokens.test.ts` and `layoutContract.test.ts`), Playwright `job-queue-layout.spec.ts` + `control-dimensions.spec.ts` (dashboard build), and `web-control-content-layout.spec.ts` (`VITE_CONTROL_APP=true` build).

## 2026-11-19 — One runner card per logical runner, and its printers once

Deleting a runner no longer leaves its discovered printers behind, but the
duplicates came back on every restart: registration matched on
`name + hostname`, and a Docker runner's hostname is its container id. Every
redeploy therefore created another runner record, another copy of every
discovered printer, and a second runner card — and the display dedupe could not
collapse the printer rows because their `computerName` also changed with the
container.

- The runner **name** is the identity. `RegisterRunnerService` reuses the
  most recently active record with that name and updates its hostname; a
  terminated tombstone still blocks re-registration. Two machines must use
  different `PRINTOPS_RUNNER_NAME` values.
- `latestRunnersByIdentity()` lists one card per name, preferring the record
  with the newest heartbeat, so records created by older builds stay in storage
  (audit) without being shown.
- Reconciliation (boot and the retention sweep) deletes discovery rows held by
  a duplicate record of a runner name that has a newer record, in addition to
  rows whose runner is gone. The runner list and the Discovery page therefore
  stop accumulating copies after every deploy.
- Tests: runner-registration (hostname change reuses the record, one card per
  name, terminated tombstone still refuses), discovery cleanup (shadowed-record
  rows removed in both storage modes, SQL sweep deletes only the older copy).

## 2026-11-19 — A runner can no longer report a print it never made

The Go runner accepted `PRINTOPS_EXECUTOR_MODE=cups`, but it has no CUPS
executor: the dispatcher registered only fake/raw-tcp/zpl/tspl/windows-spooler
and used the fake executor as its fallback. A `cups://` job claimed by such a
runner therefore came back SUCCESS with "fake print completed" while nothing
reached paper — a false positive, which is worse than UNVERIFIED because an
operator is invited to trust it.

- `buildDispatcher()` no longer uses the fake executor as the fallback; the
  fallback is the dispatcher's own refusing executor, so an unknown protocol
  fails with `no executor for protocol "..."`. Fake printing still works for
  printers that are explicitly declared with the `fake` protocol.
- `validateExecutorSupport()` refuses to start a job-executing runner configured
  with `PRINTOPS_EXECUTOR_MODE=cups` and states what to do instead. A
  discovery-only runner (`PRINTOPS_JOBS_ENABLED=false`, the station's normal
  CUPS configuration) still starts and logs that cups execution is absent.
- Tests: `cmd/printops-runner/executor_guard_test.go` proves the refusal, the
  loud failure for `cups`/`ipp`/unknown protocols, that the fake protocol still
  runs when it is explicit, and that a discovery-only runner advertises no
  protocols. Verified by running the binary: `cups` + jobs enabled exits 1 with
  the explanatory message before any login attempt.
- Still open by design: implementing a real CUPS executor (submit through `lp`
  and verify through the IPP job history) is a separate feature; until then the
  station's API executes CUPS jobs and the runner must stay discovery-only.

## 2026-11-19 — NATS settings are configurable in the server build too

The Linux server build could only reach NATS through `PRINTOPS_NATS_*`
environment variables: the Settings panel called `isTauriAvailable()` and told
every browser user that NATS was desktop-only, so a Docker station could not be
pointed at a broker without editing Compose. Both builds now behave the same.

- `apps/api/src/infra/nats/nats-settings.ts` mirrors the desktop shell's schema
  and validation (`nats://` URL, token-safe client id, dotted subject prefix)
  and persists `nats-settings.json` (0600) in the data directory, resolving the
  same path the desktop shell uses.
- `GET`/`PUT /api/v1/print-flow/nats-settings` read and apply the settings at
  runtime: `NatsConnectionManager` gained `applyConfig()` (serialised, drains
  the previous connection and consume loop before reconnecting, `undefined`
  disables intake) plus `getConfig()`, and `start()`/`stop()` are idempotent.
  Retry sleeps are interruptible, so saving during backoff returns in
  milliseconds. Callback senders are re-pointed on apply, and a saved file wins
  over environment variables at boot so "disabled" survives a restart.
- The panel is shown whenever the local API answers (server, Docker and desktop
  alike) and falls back to the Tauri bridge only for a desktop shell; save
  failures surface the API's own message and the source (file/env/default).
- Also fixed on the way: `connect()` no longer retries forever, which used to
  hang API shutdown and the connection-test request while the broker was down.
- Tests: `nats-connection-manager-config.test.ts` (4), `nats-settings-api.test.ts`
  (5, including VIEWER 403 and a redacted audit row) and web
  `natsSettings.test.ts` (8). Verified live against a real `dist/server.js` in
  `linux-server` mode: PUT applied at runtime (status went `CONNECTING` →
  `DEGRADED/CONNECTION_REFUSED` with a retry timestamp, no process restart).

## 2026-11-19 — Stop reporting a completed print as UNVERIFIED

A sandbox test print on the station's EPSON L6580 reached the device and printed,
yet the job was stored `UNVERIFIED` with `PRINT_NOT_VERIFIABLE`. The evidence
recorded by the old image showed the verification read happening once
(`runnerExecMs` 1208 ms against a 40 s window), so the loop gave up instead of
polling.

- `matchAttempt()` correlates device records by physical job (job-id, else the
  id inside job-uri, else uuid) and keeps the most advanced state, so one job
  listed in both the active and the completed set is one job. Only genuinely
  distinct device jobs stay ambiguous (and stay UNVERIFIED).
- `completedOutput()` accepts whichever counter the device publishes
  (`job-impressions-completed` or `job-media-sheets-completed`) instead of
  requiring an attribute this printer never sends.
- `confirmDeviceDelivery()` polls honestly: a failed read or an unsettled
  counter keeps polling, and it returns early only for a real reason (no IPP
  device URI, distinct duplicate jobs, terminal state 7/8) or when the window
  expires. The submission is never repeated.
- Tests: the CUPS adapter suite grew 19 → 27 cases, and the two new regression
  cases fail on the pre-fix adapter. Live proof: one sandbox print through the
  station path came back `SUCCESS` with `ippJobId 13`, `impressionsCompleted 1`;
  read-only checks against the real device confirm the matching job and still
  reject an unknown attempt and an overstated copy count.
- Known gaps reported, not changed: the Go runner has no CUPS executor at all
  (`apps/runner-go/cmd/printops-runner/main.go` registers only
  fake/raw-tcp/zpl/tspl/windows-spooler, so `PRINTOPS_EXECUTOR_MODE=cups` is
  accepted but resolves to the fake executor, which reports SUCCESS without
  printing), and the Epson keeps only the two most recent completed jobs in its
  IPP history.

## 2026-11-19 — Discovered printers of deleted runners are removed

Printer Discovery kept listing printers whose runner had been deleted, and the
same physical printer could appear several times. `discovered_printers` rows are
keyed by `runner_id`, but the repository port had no delete and
`RunnerLifecycleService.remove()` only deleted the runner record, so every row
survived forever; a runner that re-registered under a new id produced a second
copy, and the global-view dedupe could not collapse rows with a blank
`computerName` (their host key falls back to `runnerId`).

- The port gained `deleteByRunner()`/`deleteById()`, implemented in both the
  in-memory and SQLite repositories (schema unchanged).
- `remove()` deletes the runner's discovery rows and records
  `discoveredPrintersRemoved` in the existing `runner.deleted` audit row.
- New `ReconcileDiscoveredPrintersService` deletes rows whose runner no longer
  exists; it runs at boot and in the retention sweep
  (`pruneOrphanedDiscoveredPrinters`, reported as `discoveredPrintersDeleted`),
  independent of the age/count retention settings because it is referential
  cleanup. No age rule is applied on purpose: a registered runner may be
  powered off for longer than any window and still own meaningful printers.
- `SyncPrinterDiscoveryService` collapses duplicates left by a re-registered
  runner (same normalised host + printer name, dead runner only) and never
  merges rows of two live runners.
- Tests: `discovered-printer-cleanup.test.ts` (16, both storage modes, route
  level `GET /v1/discovered-printers` after a delete, reconcile, re-registration
  collapse, retention sweep) plus extended lifecycle/retention suites.

## 2026-11-19 — Zero-command CUPS provisioning (station spooler parity)

Setting up a Linux station used to end in a terminal: CUPS had to be installed,
a driver chosen and `lpadmin` run on the host before PrintOps could import the
queue. Network scanning did not help, because it only probes raw JetDirect
port 9100 and a printer that answers IPP on 631 stayed invisible. CUPS is the
Linux equivalent of the Windows spooler, so PrintOps now manages it directly.

- **Discovery without CUPS.** `packages/adapters/src/windows/ipp-printer-client.ts`
  gained a generic IPP encoder/decoder and `getPrinterAttributes()`
  (operation `0x000B`). `CupsPrinterAdapter.probeHost()/probeHosts()` asks the
  device itself over IPPS first, then plain IPP, and reports make/model, state,
  advertised `printer-uri-supported` and whether the device is driverless.
- **Queue creation over IPP.** New `packages/adapters/src/cups/cups-admin-client.ts`
  sends `CUPS-Add-Modify-Printer` (`ppd-name=everywhere`), `Resume-Printer`,
  `CUPS-Accept-Jobs` and `CUPS-Delete-Printer` either over the local CUPS
  domain socket or to a TCP endpoint with HTTP Basic credentials. CUPS stops a
  destination while it first probes the device, so creation ends by resuming
  and accepting jobs; without that step a new queue reads as `disabled`.
- **Credentials stay on the station.** `apps/api/src/infra/cups-server-settings.ts`
  stores the CUPS administrator account in `data/cups-admin.json` (mode 0600)
  with `CUPS_ADMIN_USER`/`CUPS_ADMIN_PASSWORD` as an environment fallback. The
  status endpoint never returns the password.
- **API.** `CupsProvisioningService` (`apps/api/src/services/cups-provisioning.service.ts`)
  scans hosts, creates the queue, registers the printer (`cups://<queue>`),
  audits `printer.cups_queue_created`, and reports readiness
  (state stopped, missing/insecure filter, raw device reasons).
  New routes on `apps/api/src/routes/printer.routes.ts`:
  `POST /printers/cups-scan`, `POST /printers/cups-queues`,
  `GET|PUT|DELETE /printers/cups-admin`, and `GET /printers/cups-queues` now
  carries each queue's device URI.
- **Printers page.** The CUPS dialog is now three explicit steps — server,
  administrator account, and *Find a printer and add it to CUPS* — followed by
  the existing "register a queue that already exists" path for printers set up
  with a vendor tool. Creating a queue is one click; a stopped queue, a missing
  cup-filters package or a raw device reason is surfaced as a warning instead of
  a silent failure.
- **Fixed a latent IPP bug found while testing against the station CUPS.**
  Repeated `requested-attributes` carried the attribute name on every value;
  RFC 8011 requires an empty name on repeats and CUPS silently kept only the
  first, so a queue appeared to have no state. `requestedAttributeList()` now
  encodes the empty-name form, and `queueAttributes()` polls briefly because a
  freshly created destination answers before it finishes loading.
- Verified live against the station CUPS 2.4 and an EPSON L6580 Series:
  discovery returned `ipps://192.168.10.11:631/ipp/print`, queue creation via
  IPP returned `0x0000`, `Resume-Printer` moved the queue from state 5
  (stopped) to state 3 (idle, accepting), and `CUPS-Delete-Printer` removed it.
  The probe queue was deleted afterwards.
- Tests: `packages/adapters/src/cups/cups-discovery.test.ts` (10),
  `apps/api/src/tests/cups-provisioning.test.ts` (7), and the extended
  `apps/web/e2e/cups-printers.spec.ts` (7, including a full discover → create →
  warning → save-account run). Adapters 149, API 747, web 816 unit tests pass.
- Still manual, by design: a printer that exposes no IPP endpoint at all (raw
  9100-only or USB without a CUPS backend) needs a vendor driver/PPD, which
  PrintOps cannot choose for the operator. The manual `lpadmin` path stays
  documented in `push-registry.md`.

## 2026-11-18 — Import Linux CUPS queues from Printers

The Printers page on Linux offers **Add CUPS printer**. It tests and saves
the CUPS server address, then lists queues for registration. A registered
queue can be selected in Sandbox and printer bindings. The dialog reuses
shared form controls. Queues must already be configured and shared in CUPS.
The setup dialog links to a Thai and English guide for sharing a queue and
choosing the server address, with the connection form preserved on return.

## 2026-11-18 — Web Control job-mirror retention and paging

The Incoming Jobs mirror (`control_device_jobs`) had no cleanup. The station's
14-day history was pruned, but every copy the control plane received stayed in
SQLite forever; the page only ever reads the newest 1,000 rows per station, so
older rows were pure database growth (and every sql.js write rewrites the whole
file).

- Extended `pruneOldRecords` to prune **terminal** mirror rows by the same
  `PRINTOPS_RETENTION_DAYS` window and, when `PRINTOPS_RETENTION_MAX_ROWS` is
  positive, cap retention **per station** at that many rows. In-flight mirror
  rows are kept, matching the core job rule. `DUPLICATE_RETURNED` is treated as
  terminal for mirror rows.
- The same sweep now prunes `control_audit_logs` (command/OTA audit) by the same
  age/count rules, and removes `retention-*.json` archive files older than the
  age window after a successful sweep, so the archive is a recovery window
  rather than a permanent second database.
- Pruned mirror/audit rows are included in the archive-before-delete JSON
  (`controlDeviceJobs`, `controlAuditLogs`) and counted as
  `controlJobsDeleted` / `controlAuditLogsDeleted` / `archivesDeleted` in the
  sweep log.
- Corrected the stale "7 days / 1000 rows" comments in `retention.ts` and
  `CLAUDE.md` to the real defaults: 14 days, row cap disabled (0). Docker's
  `docker-compose.app.stack.yml` overrides to 7 days / 1,000 rows; the
  control-plane compose files set 14 days / 1,000 rows per station explicitly.
- The Incoming Jobs list is paged at 50 rows per page (`Pagination`), so a full
  1,000-row station window no longer creates a 1,000-row DOM at once. Filters
  reset to page 1; a shrinking feed clamps an open page.
- The job-details drawer uses **50vw** on desktop (720px at 1440px) so wide
  payload/evidence values have room; at 1024px and below it stays full width.
- Tests: `apps/api/src/tests/retention.test.ts` covers age cleanup across
  stations, per-station cap, control audit cleanup, archive content, archive
  file expiry, and "no delete when archiving fails"; web unit tests cover the
  page helpers.

**Verification:** API and web typecheck; `npm run test -w apps/web` — 745
passed; `npm run test -w apps/api` — 733 passed, 1 skipped (86 files);
`npx playwright test apps/web/e2e/web-control-jobs.spec.ts` — 24 passed after a
Web Control build; serial full Playwright — 141 passed, 24 skipped, 0 failed.

**Remaining gap:** the 1,000-rows-per-station API limit is still a single
payload for the list; paging only reduces the rendered DOM. Server-side list
paging/summary is the next step if a station's full 1,000-job payload becomes
the bottleneck.

## 2026-11-17 (later) — Incoming Jobs: four questions, one compact list

The Web Control `/control/jobs` page was a fleet dashboard followed by a payload
explorer. An operator had to read metric tiles, station cards, a wide table and a
wall of filters before answering what came in, where it went, whether it printed,
and what to do next. Redesigned around those four questions:

- **One list, not two modes.** All stations is the default and merges every
  station's mirrored jobs; selecting a station filters the same list through
  `?deviceId`. The metric tiles, fleet error table, station-directory cards and
  per-row payload chips are gone.
- **Compact station bar** with the station selector, device-condition summary,
  version, freshness, Sync and Manage devices in one region. Status counts are
  34px clickable chips (All, Needs review, In progress, Printed, Other) whose
  numbers come from the same filtered set as the rows. Attention jobs sort first,
  then newest.
- **Rows show only** the job reference, destination printer (plus station in All
  stations), literal status with a plain-language verdict for attention states,
  received time and one `View job` action. Mobile uses the responsive table's
  record cards; long references, station names, errors and payload values wrap.
- **Search and date presets above the list**; custom dates, grouping and payload
  key/value filters live behind `Advanced filters`. Every active condition is a
  removable chip, with Clear all.
- **Summary-first details drawer**: destination, status, received, copies; what
  happened and the next step reuse the existing `jobVerdict` copy (SUCCESS reads
  as reported-complete, never device-confirmed). Incoming data and technical
  details (full IDs, error code/message, timestamps, raw JSON, mirrored error
  log) are collapsed and copyable; `CodeBlock scroll={false}` keeps the drawer
  body the only vertical scroller.
- **Reprint safety preserved**: `job:retry` gates selection, the drawer action
  and the dialog; the destination comes from each job's station; an unknown
  outcome shows the "may already have printed / check the destination printer"
  warning and the final action is danger. `control:manage` is no longer used on
  this page — rename stays on Manage devices.
- **New helpers/tests**: `apps/web/src/lib/controlJobsView.ts` (bucket matching,
  counts, attention-first sort) with `controlJobsView.test.ts`; 67 new
  `control.jobs.*` keys in both locales; `web-control-jobs.spec.ts` (23 rendered
  tests, skips on the dashboard build because `/control/*` only exists when
  `VITE_CONTROL_APP=true`).

**Verification:** 745 web unit tests; web build; 23/23 control-build e2e; serial
full Playwright 141 passed / 23 skipped (the new control spec, dashboard build);
no horizontal overflow at 390px TH/EN; first row y 434 (1440) / 502 (1024) /
683 (390); no nested table or raw-JSON scrollbar. Detailed evidence:
`artifacts/browser/web-control-jobs/verification.md`.

**Remaining gaps:** the mirrored control feed carries no job trace/log, so the
drawer can show only an error log derived from `errorCode`/`errorMessage` and says
when none is present. Batch reprint, unknown `?deviceId`, sync success/failure and
background-refresh staleness are implemented but not exercised by the new e2e
spec. The full suite is load-flaky with default parallel workers on this machine;
serial is green.

## 2026-11-17 (release 0.1.48 / 1.0.11) — Runner terminate & delete

The Runners page had no way to stop or remove a job receiver. Added:

- **`POST /api/runners/:id/terminate`** stops a runner taking work and keeps its record
  as a tombstone (`metadata.terminated`, `terminatedAt`, `terminatedBy`, status
  `offline`); **`DELETE /api/runners/:id`** removes the registration. Both are guarded by
  `runner:manage`, audited (`runner.terminated` / `runner.deleted`) and publish
  `RunnerTerminated` / `RunnerDeleted`.
- **At least one runner must remain.** Removing the last runner able to claim work is
  refused with `409 CONFLICT` and an explanation, because the queue would silently stop
  draining. The rule counts raw records, so legacy duplicate rows still count; the page
  applies the same rule to the deduplicated list and disables the button with a reason.
- **A terminated runner cannot come back on its own**: heartbeat, the legacy poll, the
  `jobs/next` claim and re-registration under the same host+name all return `409`. It can
  still report results for jobs it already claimed, so in-flight work is not stranded.
- **UI:** an Actions column with Terminate/Delete, a confirmation `Dialog` (backdrop
  click disabled for the destructive case), a `Terminated` badge, an inline `Alert` on
  the API's 409 message, and a success notice. Reuses existing primitives; new strings in
  both locales; no new stylesheet or literal colour.
- **Tests:** `apps/api/src/tests/runner-lifecycle.test.ts` (9) and
  `apps/web/src/__tests__/runnerLifecycle.test.ts` (4).

## 2026-11-17 (later) — Web Control shows no data: job mirror, blank-screen gates

The Incoming Jobs hub shipped in `b01dae9` read a mirror that nothing ever filled,
and two page-level gates could blank the whole shell. Fixed:

- **Job mirror producer.** `PrintOpsControlAgent.buildHeartbeat()` now attaches
  up to 50 changed, redacted jobs (`HEARTBEAT_MAX_JOBS`), bounded to a 192 KiB
  serialized budget and resent in full every five minutes. The in-process agent
  reads `jobRepo`; the standalone agent reads it over loopback through the new
  `ControlTargetHttp.getLocalControlJobs()`. Nothing in the product had ever
  produced `recentJobs` or called `POST /control/devices/:id/jobs`, so the hub was
  empty for every station the control plane could not dial.
- **Discovery address.** Discovery stores `host:port` instead of `hostname`, so a
  station on a non-default port is no longer pulled from `:31415` (which filed one
  station's jobs under another device). Pulls also discard a mirror whose reported
  installation identity disagrees with the device record, and SQLite `create()`
  now persists `ip_addresses_json`/`capabilities_json` (a discovered device had no
  pull address until a second discovery pass).
- **Co-located and multi-station discovery.** Discovery is a list
  (`PRINTOPS_CONTROL_DISCOVERY_TARGETS`), not one pinned station, and a background
  sweep now pulls the job mirror of *every* station the control plane knows — enrolled,
  announced or discovered — every 30 seconds, so a customer that appears once shows up
  without pressing Sync. No deployment names a specific station in a required variable.
- **Pull authentication.** `/control/local-jobs` (job payloads) and its reprint trigger
  were unauthenticated. An enrolled station is now read with a credential both sides
  derive from the device token hash (no configuration per customer); a station that
  never enrolled uses the optional `PRINTOPS_CONTROL_PULL_TOKEN`; an operator session
  or the loopback updater token also works. A station with neither warns at startup.
- **Blank Web Control shell.** An empty `allowedPages` array denied every page and
  emptied the sidebar (RBAC parity made this reachable); a legacy page list saved by
  the dashboard build locked the control build out; unknown `/control/*` URLs
  rendered an empty `<main>` because there was no catch-all route; and the Jobs hub
  read `currentVersion`, which the API never sends. All four are fixed, with tests
  in `apps/web/src/__tests__/` and `apps/api/src/tests/`.
- **Web container followed a stale API address.** `apps/web/nginx.conf` resolved the
  API upstream once at startup, so recreating only the API container left the running
  web container proxying to the old address — the dashboard then showed nothing while
  the API was healthy. It now resolves per request via Docker's resolver.
- **Verified in Docker Desktop** with a control plane, two separate stations and the
  web image built from source: both stations were discovered from the generic target
  list, their jobs appeared without pressing Sync, the payload explorer received the
  keys, the web container served the Web Control bundle and returned the same data,
  and unauthenticated station pulls were refused once the shared token was set.

## 2026-11-12 (later) — real-data review and concept retheme

The first pass used a mocked API and missed problems that only appear with records. This pass rendered all 18 routes against the running dev API (real data, Thai and English, 1440 and 390px) and applied the owner's concept board.

**Visual system:** indigo primary, light rail, cool page canvas, 8/12px corners, soft card lift on top-level surfaces only, separate metric cards, underline tabs, soft status pills (all through tokens; ~110 hard-coded blue/navy literals converted to tokens first).

**Consistency fixes:** one row-action pattern (bordered icon buttons, outlined danger) on Templates, Paper Profiles, Webhooks and Printer Bindings; Users moved the active switch into the Status column and put actions on one line; header actions share 44px with the freshness stamp first; table empty states are quiet; one table-head colour (feature overrides removed); the Web Control indicator joined the right-hand topbar tools; panel footers in a grid pin to the bottom (Export Center).

**Page fixes:** Route Policies subtitle (EN/TH, checked against the API's actual matching), Evidence Canvas editor, list first; Printer Bindings dropdowns instead of typing a profile UUID, no demo pre-fill, profile codes instead of ID hashes, Edit now scrolls `<main>`; Print Flow aligned copy rows, duplicate URL removed, 3-column bind form, a Default badge instead of "Enabled"; Sandbox literal `<strong>` tags; Webhooks pager and phone page-size select; Settings Reset demoted.

**Verification:** typecheck clean; 674/674 unit tests; production build OK; axe 0 violations and no overflow on 36 real-data renders; Playwright 55 pass / 25 fail, the same 25 as unmodified `main`.

**Follow-up in the same session:**
- Confirmations added: deleting a printer binding restates printer/template/paper first; Settings Reset (which clears this device's stored X-Api-Key) restates that consequence first, using the previously unused `settings.resetConfirm` string.
- Printer Bindings English form labels were raw keys (`printerCode`, …) — now "Printer / Template / Paper profile".
- Settings readiness: problems sorted first (unavailable → degraded → not configured → ready) and rendered as one ruled list instead of 13 cards.
- 1024px (the desktop window width): row actions no longer wrap into 218px-tall rows; when a table is wider than its frame, the actions column is pinned to the right edge (the legacy `.data-table { overflow: hidden }` that defeated this is now `visible`).
- Final check: 108/108 real-data renders (18 routes × 1440/1024/390 × TH/EN) with 0 axe violations, 0 overflow, 0 raw keys; typecheck clean; 674/674 unit; build OK; Playwright fails the same 25 tests as `main`.

**Second follow-up:**
- Settings readiness messages now render in Thai: `i18n/readinessMessages.ts` maps every sentence the API emits (a test reads `readiness.routes.ts` and fails if a new literal sentence is added without a translation); unknown text still shows verbatim.
- Sandbox copies stepper: the − and + buttons both announced as "Copies"; now "Decrease/Increase copies", and − is disabled at 1.
- Paper-profile field cards: the Key input gets its own row (was ~150px, under the 160px readability floor).
- E2E suite repaired: the 25 long-standing failures were stale selectors from earlier refactors (removed `.pp-icon-btn`, `.ds-modal`, `.job-queue-cards`, mobile nav now a dialog), outdated copy, a fixture that client validation correctly blocks, and a QR test that measured the quiet-zone box instead of the symbol. Selectors moved to roles/names. Result: 80/80, twice in a row; 677/677 unit.
- Two renders that failed during the 108-render sweep were 30s timeouts under 4-worker load; both passed on re-run with no findings.

**Owner decision (2026-11-12): Printer Bindings owns binding management.** Print Flow no longer has its own create form or default/enabled toggles; it shows the bindings read-only beside the API they drive, with a "Manage bindings" link. Users granted only Print Flow access can still see bindings but must be given Printer Bindings access to change them.

Also verified at 1920, 1280 and 768px (54 more renders, 0 issues), and edge-to-edge panels now inset their title row.

**Still needs the owner (not changed):**
- Native-speaker review of the Thai copy (including the new readiness translations); a Windows build to see the desktop shell.


## 2026-11-12 — cross-page audit and token pass

**Done** (details and evidence in `ux-audit.md`):

- Muted text token `#6b7280` → `#5f6673`; pastel error text → `--state-danger-text`. axe contrast violations: 20/20 routes → 0.
- 134 literal font sizes mapped onto the seven-rung scale; added `--font-action-size`. Rendered sizes outside the scale: 4 → 0 (apart from the sanctioned verdict headline).
- `StatusBadge.css` made the sole owner of `.status-badge` (two competing blocks deleted from `styles.css`).
- Job Detail: missing `page.jobDetail.printer` label (EN/TH); Copy Debug JSON moved out of `<summary>`.
- Webhooks: labelled the hidden import file input.
- Route error screen rebuilt from the shared `Button`; gradient/glow button CSS removed.
- 390px gutter 8px → 12px; selection, accent and scrollbar colours themed.
- Guards: `apps/web/src/__tests__/designTokens.test.ts` (contrast, type scale, ownership ratchet, no new hotfix sheets).
- Docs: this folder, DESIGN.md token/rule updates, `.impeccable/design.json` sidecar, AGENTS.md frontend rules.

**Verification:**

- `npm run typecheck -w apps/web`: clean. `vitest`: 674/674. Production build: OK.
- Rendered sweep, 20 routes × 1440/1024/390: 0 axe violations, 0 horizontal overflow.
- Playwright e2e: 55 pass / 25 fail, identical failing set on unmodified `main` (stash, rebuild, rerun, diff).
- Not verified: Tauri native window, physical screen reader, Thai copy review by a native speaker.

## 2026-11-12 — network printer discovery

- Added a network search form to Discovered Printers: select a Runner, enter IPv4 addresses/CIDR/ranges, then review search state and register reachable TCP 9100 candidates.
- Reused `Panel`, `Stack`, `FormField`, `Input`, `Select`, `Button`, `Alert`, and existing typography exports. No stylesheet, token, or global override was added.
- Added English/Thai copy for queued, running, completed, incomplete, expired, validation, and retry states. Search remains unavailable for viewers and explains when a Runner update is required.
- Rendered English and Thai at 1440px, 1024px, and 390px: labels and help text wrap, controls remain usable, and no horizontal page overflow was observed. Captures: `artifacts/browser/commit-network-{en,th}-{1440,1024,390}.png`.
- Unit tests: 677 web tests passed; production web build passed. The full Playwright suite passed 130 tests, including registration, newer searches from another operator, invalid inputs, status retry, permissions, and restored terminal states.
- Remaining verification: actual VPN/printer access and native Windows packaging. No additional styling debt introduced.

## 2026-11-18 — Incoming Jobs cinema mode

- Added a fullscreen presentation mode to `/control/jobs`: `CinemaBoard`
  (`apps/web/src/features/control-jobs/`), a scoped `cinemaBoard.css`, and a
  pure `cinemaModel.ts` with 16 unit tests plus 5 server-rendered board
  contracts. Entry is a station-bar button plus `?cinema=1`; exit is any key, a
  tap/click that did not drag, or leaving fullscreen.
- The board projects the feed the page already reads: counts come from
  `countStatusBuckets` (no second status list), plus a 30-minute flow ladder, a
  station ladder, a newest-first feed and a ticker, and a live indicator that
  states the age of the last successful poll.
- Design delta, recorded in `DESIGN.md` ("Cinema mode") and
  `docs/design/incoming-jobs-cinema-mode.md`: the board borrows the Evidence
  Canvas shades, adds a display type ladder and scoped motion. All three are
  confined to `.cinema`; every other surface stays light and still. Motion stops
  under `prefers-reduced-motion`.
- Verified: 766 web unit tests pass, typecheck passes, Control build passes,
  35/35 Incoming Jobs Playwright tests pass (9 cinema cases + 6 screenshots at
  1440/1024/390 in EN/TH), and an in-browser contrast audit found no text role
  below 4.5:1 on the board. The dashboard build then ran the full suite:
  141 passed, 34 skipped (the Control-only spec), 0 failed.
- No new API, no token renamed, no shared component restyled. Remaining work:
  a real wall-display check on the target screen and an operator pass on the
  copy in Thai.
- Interval budget kept small: the board ticks at the feed cadence (5 s) instead
  of every second, only the header clock keeps its own 1 s timer, and both
  timers pause while the tab is hidden.
- Independent review (design/a11y, React correctness, tests/i18n) found four
  majors and six minors. Fixed before landing: fullscreen ownership under React
  StrictMode (the board closed itself on entry in dev), the pulsing "New" label
  dropping below AA mid-animation, pointer-down exit blocking touch scrolling,
  flow-ladder columns remounting every second, a cold start claiming "Live",
  colour-only offline state, a vacuous document-scroll assertion, and
  non-discriminating test fixtures. Kept deliberately: the single-line reference
  on the board (full value in the title attribute and on the page behind it),
  and "any key exits" including Tab (the owner's exit requirement).

## 2026-11-18 — Incoming Jobs cinema: choose the row label

- The cinema feed used the job reference as its only row label, and operators do
  not recognise `REQ-...`. Added a **Display data** dialog in the station bar that
  projects up to three incoming payload keys onto the board, in the order chosen,
  with a sample value and a job count behind each key.
- The choice lives in `?cinemaFields=hn,patient_name`, so a wall display can be
  configured once and survive a reload. Rows show the values as the main label and
  keep the reference in muted mono, falling back to the reference when a job has
  none of the chosen values.
- Reused `extractJobPayload`, so the picker can only offer keys the drawer and the
  payload filters already show. New model functions `describeCinemaFields` and
  `cinemaJobLabel`; no new stylesheet.
- Verified: 776 web unit tests (10 new), typecheck, Control build, 36/36 Incoming
  Jobs Playwright tests (1 new display-field case).

## 2026-11-18 — Incoming Jobs list columns

- The list's five columns were fixed. A **Columns** picker now toggles Destination,
  Station, Received, Copies, Template, Source, Runner, Error code **and any
  incoming payload key** (up to three, in click order). Job, Status and Actions
  stay fixed. Job fields keep a canonical order, an empty value renders an em
  dash, and adding the Station column stops the destination cell from repeating
  the station.
- Incoming-value columns are offered by key with a sample value and job count from
  the same `extractJobPayload` projection the drawer uses; a selected key that
  leaves the scope stays listed and renders em dashes rather than disappearing.
  Long values clamp to two lines with the full value in the title.
- New pure module `lib/jobColumns.ts` with 10 unit tests. The row and the head now
  render from one column list, so the two cannot drift.
- The choice is a workstation preference in `localStorage`
  (`printops-control-jobs-columns`), like the locale - not URL state, because it
  is presentation rather than a filter. Unreadable stored ids fall back to the
  shipped default (Destination + Received); valid payload ids survive.
- Verified: 786 web unit tests, typecheck, Control build, 38/38 Incoming Jobs
  Playwright tests (2 new column cases: job fields and incoming payload keys).

## 2026-11-18 — Station bar: cinema controls are one group

- "Display data" and "Cinema mode" now sit in one hairline-framed, lightly tinted
  group (`role="group"`, "Cinema display"): they configure the fullscreen board
  and never change this page's list. "Columns" stays outside the group because it
  does change the list.
- Page-scoped CSS only (`wcj-cinema-group` in `WebControlJobs.css`), tokens plus
  `color-mix`, no new shared component and no global override.
- Verified: typecheck, 786 web unit tests, Control build, 39/39 Incoming Jobs
  Playwright tests (1 new check for the frame, radius, tint and group role), full
  suite 141 passed with the Control-only spec skipped.

## 2026-11-18 — Incoming Jobs: removable reference and live column widths

- The job reference is no longer a fixed column: the Columns picker can remove it
  (Status and Actions stay). Column dividers are draggable, with arrow-key nudges
  and double-click/Home resets; a column grows by taking width from its right
  neighbour, so the table keeps its total width and never overflows. Widths are
  session state and reset on reload, per the "arrange it live" rule; the column
  choice stays a stored workstation preference.
- Cinema rows gained "Show job reference" (drop the trailing reference when a
  value is chosen) and a Narrow/Balanced/Wide value column. Both are session
  state applied to the board, which stays passive.
- Verified: 787 web unit tests, typecheck, Control build, 41/41 Incoming Jobs
  Playwright tests (2 new: hide-reference + drag/keyboard resize + session-only
  reset; cinema hide-reference/width), full suite 141 passed.

## 2026-11-18 — Incoming Jobs: cross-station selection and a pinned reprint bar

- Selection no longer requires a single-station scope: every row carries a
  checkbox in All stations too, because each job carries its own device and the
  batch submit already posts per job. The reprint dialog names the distinct
  destinations.
- The batch bar is fixed to the bottom of the viewport (rail offset, safe-area
  padding, floating shadow, z-index under dialogs), with a spacer so it cannot
  hide the last row. It appears the moment a row is checked and stays on screen
  while the list scrolls.
- Verified: 787 web unit tests, typecheck, Control build, 42/42 Incoming Jobs
  Playwright tests (1 new: cross-station select, fixed position, scroll, dialog
  destinations, clear), full suite 141 passed.

## 2026-11-18 — Incoming Jobs: acknowledge an UNVERIFIED outcome

- Operators can mark a `FAILED`/`UNVERIFIED`/`TIMEOUT`/unknown job as reviewed
  from its drawer. The control plane stores the acknowledgement
  (`control_device_jobs.reviewed_at` / `reviewed_by`, additive `ensureColumn`, no
  schema bump); the station's status, payload and error text are never rewritten.
  A reviewed job leaves Needs review, counts as Other, sorts after the pending
  ones, and shows a muted "Reviewed" line with the status unchanged. "Undo
  review" restores it.
- The mirror upsert moved from `INSERT OR REPLACE` to `ON CONFLICT DO UPDATE`, so
  a station re-sync refreshes the job body without deleting the acknowledgement.
  `POST /api/v1/control/devices/:id/jobs/:jobId/review` (`job:retry`) also
  excludes reviewed jobs from the server-side attention stat.
- Verified: 790 web unit tests, 27 control API tests (3 new for the
  acknowledgement), typecheck for both workspaces, Control build, 43/43 Incoming
  Jobs Playwright tests (1 new: reviewed job leaves Needs review with its status
  intact), full suite 141 passed.

## 2026-11-18 — Job Queue: the rows finally line up

Reported: uneven padding on the queue page, inputs flush against the card edge,
and buttons that were not on the same line as the fields they belonged to.

Measured before touching anything (Playwright, computed boxes at 1440/1024/390):

- the search row inset its content by 16px, the key-filter row below it inset by
  **0** - so the two toolbars inside one card started at different x positions and
  the second one's inputs touched the border;
- the key filter used a four-column `Grid`, and `.ui-grid--4` collapses to one
  column at 1024px, so on a laptop the three fields stacked full width and the
  action buttons dropped onto a line of their own;
- the two header actions were 44px and 29px tall (freshness used a `sm` button),
  leaving the pair visibly ragged.

Fixes, all scoped and measured:

- `.job-queue-keyfilters` now insets `0.75rem 1rem` and carries a top divider, so
  both rows of the card align to the same 16px grid.
- the fields became a wrapping flex row (`flex: 1 1 10rem; min-width: 9rem`) with
  the actions in their own bottom-aligned box, so fields and buttons share one
  line at 1440 and 1024 and wrap cleanly at 390 instead of splitting the row.
- the freshness refresh button is a normal-size button now, so every page header
  with a page action beside it has one honest line.

New guard: `apps/web/e2e/job-queue-layout.spec.ts` asserts both toolbars inset
their content identically and symmetrically, that the action group's bottom edge
matches the inputs' in the key-filter row, that the two header actions share a
centre line from 1024 up, and that the card never scrolls sideways - at 1440,
1024 and 390. Verified: 816 web unit tests, the affected dashboard specs 25/25,
full suite in the release log.

## 2026-11-18 — Incoming Jobs: confirm what happened, and filter by it

Reported: an UNVERIFIED row only offered a bare "reviewed" mark, the "printed -
cannot be confirmed" note kept showing after somebody had actually checked, and
there was no way to filter by status at all - the buckets answer "what needs me?",
never "show me UNVERIFIED".

- **The drawer asks the real question.** Two buttons, *Confirm: it printed* and
  *Confirm: it did not print*, store `reviewed_outcome` (`PRINTED` /
  `NOT_PRINTED`) beside the acknowledgement. Additive column, no schema bump, and
  the station status is still never rewritten.
- **The row states the move.** `UNVERIFIED → it printed` under the status badge
  instead of relabelling the job; the drawer says the same plus who confirmed it.
- **The unconfirmed warning is shown only while it is still unconfirmed.**
- **Exact status filter** (any single server status) and **Confirmed outcome
  filter** (any / not confirmed yet / printed / did not print) in the advanced
  panel, both applied to the base set so count chips and rows agree, both visible
  and removable in the active-filters row, both reset by Clear all.
- **Undo clears both**, and the API ignores an outcome on an un-acknowledgement.
- API: `POST /control/devices/:id/jobs/:jobId/review` accepts an optional
  `outcome`, validates it against the two answers, audits it, and reads it back in
  the fleet payload.
- Verified: 740 API tests (2 new: outcome stored/replaced/cleared, audited with
  the review) and 816 web unit tests; 64/64 Incoming Jobs Playwright tests (the
  review test now proves the transition, the cleared warning and the undo; one new
  test proves both filters and their chips).

## 2026-11-18 — Incoming Jobs: the technical details can leave the search

Searching matched the fields the drawer keeps under "Technical details", which is
how support finds a job from a log line but also why a short word can return rows
that look unrelated. The fix is a switch, not a narrower search:

- `collectJobSearchCandidates` now tags each candidate `primary` or `technical`
  (internal job id, source reference, error code and message, raw snapshot). One
  list, so the filter and the "Matched: ..." explanation drop them together.
- A checkbox in the advanced panel (**Search technical details too**) turns them
  off for the session; default stays on so nothing existing changes.
- While it is off it behaves like any other condition: a removable
  **Technical details excluded** chip in the active-filters row, and Clear all
  restores it.
- Verified: 816 web unit tests (4 new), 63/63 Incoming Jobs Playwright tests
  (1 new: 'cable' finds the failed job, switching the details off empties the
  list, a template hit still works, the chip restores it), typecheck, Control
  build.

## 2026-11-18 — Incoming Jobs: the caps that rationed space are gone

The report: a wide screen sat half empty while the operator could not show the
fourth value they needed, on either surface, and the ID could not be dropped
everywhere.

- **Cinema row values: three -> eight.** Each value is its own span inside a flex
  row, so they share the width equally and truncate individually (full value in the
  row title) instead of one joined string that clipped as a whole. A fourth value
  now costs nothing but a narrower share.
- **Incoming list columns: three -> eight.** Same reasoning: the ceiling exists to
  stop "select everything", not to ration width the table already has.
- **The cinema reference is now the operator's call.** "Show job reference" no
  longer depends on having chosen values, so a site that never uses references can
  hide them outright. Only the reference and Status/Actions stay optional/fixed on
  the list as before, so the ID column can be removed on both surfaces.
- **One overflow bug found by the new measured test:** with four values, the feed
  header's unbreakable key list pushed the 390px board 30px sideways (then 338px
  once the label change landed). `.cinema-card-meta` had no `min-width: 0`, so it
  sized to content; it now shrinks and `.cinema-feed-fields` clips with an
  ellipsis.
- Verified: 812 web unit tests (2 new: five-value rows, the ceiling itself), 62/62
  Incoming Jobs Playwright tests (3 new capability tests, 2 measured across
  TH at 1440 and 390), typecheck, Control build.

## 2026-11-18 — Incoming Jobs: search explains itself (reported bug)

Typing `do` returned rows whose references began `ab`, with nothing on them
containing the query. The filter was working; it was matching fields the table
does not show - `ab` is inside `PATIENT_LABEL` (template code), and a short term
like `do` was also matching payload *keys* such as `dob`.

- **Incoming keys now match the whole term** (`dob` finds them, `do` does not);
  values still match anywhere inside them, and the advanced panel's `key = value`
  filter is the way to browse by key. The phantom class is gone.
- **Every row can say why it is there.** `collectJobSearchCandidates` /
  `describeJobSearchMatches` / `hiddenSearchMatches` name the field that matched
  and the column that would show it; the reference cell gains one muted line
  (`Matched: Template · PATIENT_LABEL`) only for hits no visible column shows, and
  one line above the list counts those rows. Turning the column on removes the
  hint, because the row now shows the value.
- The filter and the explanation read the same candidate list, so they cannot
  disagree about what matched.
- Verified: 810 web unit tests (10 new), 57/57 Incoming Jobs Playwright tests
  (1 new behaviour test, 6 measured layout tests across EN/TH at 1440/1024/390).

## 2026-11-18 — Incoming Jobs: the page sheds its three biggest regions

`WebControlJobs.tsx` had grown to 2.6k lines, one feature at a time. Three
regions moved into `features/control-jobs/`, each with the state that only it
needs:

- **`SelectionBar.tsx`** - the pinned batch bar. It now measures itself and
  reports its height to the page instead of the page measuring a DOM node it does
  not own, and it decides which of the four actions exist from three counts.
- **`JobDetailDrawer.tsx`** - the whole summary drawer: verdict copy, incoming
  data, technical fields, raw JSON, logs, and its own copy-to-clipboard feedback
  (the page no longer holds `copiedField` or the two-second timer).
- **`JobTable.tsx`** - header, group select-all, body rows, column widths and the
  resize handles, as a `colgroup` + `thead` + `tbody` fragment so the page keeps
  `<DataTable>` (which is what makes record cards below 768px). Cell *meaning*
  stays in the page as `renderCell`, and the width limits moved here so the
  handle's announced range and the clamp cannot disagree.

Supporting moves: `copyTextToClipboard` to `lib/clipboard.ts`, and the three
copies of `{name}` interpolation (`fill`, `formatMsg`, the paper-profile
`formatMessage`) now resolve to `lib/formatMessage.ts`.

Result: 2,631 -> 2,117 lines, with 800 unit tests, typecheck, Control build and
49/49 Incoming Jobs Playwright tests green. What is left in the page is the page's
own job - URL state, filters, selection and the reprint handshake - plus the
filters panel and the station bar, which the same split should take next.

## 2026-11-18 — Repository hygiene: three traps that cost real time

- **The publish workflow had a `push` trigger on its own file.** Editing it
  republished whatever version its default held, which invalidates the digests
  recorded in `push-registry.md`. It is `workflow_dispatch` only now, the version
  has no default, and a guard refuses to publish a tag that already exists.
- **`.delta/` holds the agent harness's throwaway worktrees** - full copies of this
  repo. A path-filtered `vitest` run matched the stale copy and reported its
  failures as ours. It is ignored by git and excluded from the web test run.
- **The API image shipped its compiled tests**, and then its `.d.ts`/`.map` build
  outputs as well. Both never leave the build stage now.

## 2026-11-18 — Incoming Jobs: two filters that could only ever be empty

- "Needs review" and "Reviewed only" are disjoint by definition, so having both on
  produced a guaranteed empty list. They are now mutually exclusive: turning the
  reviewed view on drops the triage filter, and picking Needs review leaves the
  reviewed view. Verified in the same test that proves the reviewed rows.

## 2026-11-18 — Incoming Jobs: the selection bar no longer covers the list on a phone

- Four actions (clear, mark, undo, reprint) wrap to four lines at 390px: the bar
  measured 146px against a flat 72px spacer, so it sat on top of the pagination and
  the last rows. The spacer now takes the measured bar height (ResizeObserver, plus
  the 4.5rem fallback for first paint), and a new measured test holds the line:
  bar inside the viewport, no sideways scroll, four reachable actions, spacer at
  least as tall as the bar.

Verified: 800 web unit tests, 49/49 Incoming Jobs Playwright tests (1 new).

## 2026-11-18 — Incoming Jobs: the acknowledgement, from the operator's side

Five decisions taken by looking at who is actually standing in front of the page:

- **The Reviewed chip moved out of the status toolbar.** Acknowledgements cut
  across the status buckets, so a chip inside a toolbar labelled "Filter by
  status" read as a fifth bucket. It now sits with sort/search/dates as
  **Reviewed only (N)**.
- **Bulk undo exists.** A mis-clicked batch used to have to be repaired one
  drawer at a time; selecting acknowledged rows now offers **Undo review (N)** in
  the same pinned bar, through the same sequential handler.
- **The reviewed-only view cannot outlive its rows.** Undo the last
  acknowledgement in scope and it switches itself off, instead of leaving an empty
  list behind a hidden-but-active filter.
- **Reading keys no longer close the cinema board.** Tab, arrows, Home/End/PageUp/
  PageDown and a bare modifier are ignored; Escape, any click and every other key
  still exit. "Press anything to get out" holds for a person at the wall, and a
  screen-reader user can finally read the board instead of closing it on the first
  arrow press.
- **The API image no longer ships its compiled tests** (`rm -rf apps/api/dist/tests`
  in the build stage): no test runner or test code belongs on the server.

Verified: 800 web unit tests, 48/48 Incoming Jobs Playwright tests (1 new keyboard
test, the bulk test now covers undo), typecheck, Control build.

## 2026-11-18 — Incoming Jobs: the cinema board honours the acknowledgement

- The board derived its "Needs review" tile, the attention segment of the
  throughput stack, the per-station review count and the row tone from the raw
  status, so an acknowledged job still glowed amber on the wall while the list had
  already filed it under Other. `cinemaNeedsReview` / `cinemaJobTone` in
  `cinemaModel.ts` now apply the same `reviewedAt` rule as `matchesStatusBucket`,
  and `CinemaJob` carries `reviewedAt`.
- Verified: 32 `cinemaModel` tests (6 new covering tiles, throughput, station rows
  and both tone helpers), 7 cinema board tests.

## 2026-11-18 — Control plane: acknowledge is audited

- `setJobReviewed` was the only mutation in `WebControlRegistryService` that wrote
  no `control/audit` record, so "who cleared this UNVERIFIED job, and when?" had
  no answer beyond the current `reviewed_by` column. It now records
  `job.reviewed` / `job.unreviewed` with the actor, the job id and the status the
  job carried (read from the mirror, falling back to the row after a restart).
- Verified: 5 API tests (2 new: the audited pair, and that a refused
  acknowledgement writes nothing).

## 2026-11-18 — Incoming Jobs: find what was acknowledged, and clear it in bulk

- Added a **Reviewed (N)** chip to the count toolbar (only when the scope carries
  acknowledgements) that narrows the list to those rows; Clear all filters drops
  it. Without it an acknowledged job was indistinguishable from the rest of Other.
- Added **Mark N as reviewed** to the pinned selection bar, counting only the
  selected rows that still need a human; sequential requests, selection cleared on
  success, first failure reported and the run stopped.
- Added **Reset widths**, which appears next to Advanced filters only once a column
  has been dragged.
- Changing the sort order now returns to page 1, like any other filter change.
- Verified: 800 web unit tests, 47/47 Incoming Jobs Playwright tests (3 new).

## 2026-11-18 — Incoming Jobs: cinema panels, and the page starts shedding weight

- The **Display data** dialog now also chooses which optional panels the board
  carries - throughput chart, station list, scrolling ticker - stored in the URL as
  `cinemaPanels`. The job list is never optional; missing, empty or unknown values
  keep the full board, the last panel cannot be unchecked, and the layout reflows
  (flow full width without the ladder, the ladder full width without the flow, the
  feed owning the board when neither is on).
- Extracted `JobColumnsDialog` and `CinemaDisplayDialog` into
  `features/control-jobs/`, and the `{name}` interpolation into
  `lib/formatMessage.ts`. `WebControlJobs.tsx` is still large (~2.5k lines): the
  job table, the station bar and the drawer are the next extraction, deferred so
  this round could ship.

## 2026-11-18 — Incoming Jobs: sort by received time

- Added a compact sort selector above the list: Needs review first (the existing
  triage order, still the default), Newest first and Oldest first. The time sorts
  are pure `createdAt` orders with a stable tail for unparseable timestamps and
  the same `id` tie-break; group rows use the same order. Session state, like the
  filters.
- `needsReviewFirstHint` now only renders while the triage order is active, so the
  page cannot claim an order it is not using.
- Verified: 792 web unit tests (2 new for `sortJobs`), typecheck, Control build,
  44/44 Incoming Jobs Playwright tests (1 new), full suite 141 passed.

## Next, in order

1. **Fold the paper-profile hotfix layers** (`paperProfilesLayoutHotfix`, `Closure`, `Completion`, `LibraryGeometryHotfix`) into `paperProfilesLibrary.css` / `paperProfilesEditor.css`, deleting `!important` as you go. Gate: `paper-profile-ux` and `paper-profile-layout-regression` e2e, which first need their pre-existing failures fixed so they can detect a regression. Then delete the entries from the hotfix list in `designTokens.test.ts`.
2. **Retire `experienceSystem.css` as an override layer**: move each rule into the component stylesheet that owns the class (see `component-inventory.md`), one family per change, lowering the ratchet ceiling each time.
3. Fix the 25 pre-existing e2e failures (mostly paper-profile editor selectors and 30s timeouts).
4. Guard `Settings.tsx` against a missing `executor` in the runtime-architecture response.
5. Consider placing `RouteErrorBoundary` inside the shell so navigation survives a route crash.

## 2026-11-12 — Linux CUPS runtime diagnostics

- Settings now names the Linux CUPS executor in both English and Thai. Existing
  CardDetail primitives, typography and styles are reused; no CSS changed.
- Rendered and checked at 1440px, 1024px and 390px in both locales; no page
  overflow. Captures: `artifacts/browser/settings-linux-{en,th}-{1440,1024,390}.png`.
- Web unit tests: 677 passed. Production web build passed. Full Playwright: 136
  passed, including the six Linux diagnostics viewport/locale cases.
- Remaining operational work: validate the installed Linux driver and physical
  G2000 output against the existing template/profile. No new styling debt.

## 2026-11-17 — Incoming Job Payload Visibility & Web Control Incoming Jobs Hub

- **Incoming payload visibility (`/jobs` & `/jobs/:id`)**:
  - Added shared payload helper (`apps/web/src/lib/jobPayload.ts`) and indexed incoming payload keys/values in `buildJobQueueView` (`apps/web/src/lib/jobQueueView.ts`).
  - `JobQueue` now displays up to 4 extracted incoming `key: value` `<Badge>`s (+ overflow) in the queue table and a full incoming `key: value` `CardDetail` block inside the quick-triage `Drawer`, falling back to `payloadHint` only when no key/value fields exist.
  - `JobDetail` now displays incoming payload `CardDetail` fields and formatted JSON for non-sandbox jobs (`JobConfigurationPanel`), and `ReprintJobService` preserves `payload`, `mappedPayload`, `intakePayload`, and `code_profile` on reprints.
- **Web Control Incoming Jobs Hub (`/control/jobs`) & Station Management**:
  - New route/nav item `/control/jobs` (`WebControlJobs.tsx`) reusing existing `PageLayout`, `Panel`, `Grid`, `MetricGrid`/`MetricTile`, `DataTable`, `FormField`, `Chip`, `CardDetail`, `Drawer`, `Dialog`, `CodeBlock`, `Alert`, `EmptyState` primitives with zero custom CSS files or inline hex literals.
  - Fleet overview shows 6 summary metrics, a fleet error breakdown panel with direct error drill-down, station filters, and station cards with custom `displayName` editing (`PATCH /api/v1/control/devices/:id`).
  - Station drill-down supports free-text payload/metadata search, status filter (`ALL`, `NEEDS_ATTENTION`, `JOB_STATUSES`), date presets & custom date range, dynamic `key: value` filter builder with autocomplete values and clickable `Chip`s on job rows, grouping (`none | date | status | template | printer | source | key:<field>`), full payload `Drawer`, and single/batch remote re-print confirmation `Dialog` (`POST /api/v1/control/devices/:id/jobs/:jobId/reprint`).
  - Added `View Jobs` and `Edit Display Name` actions on `WebControlDevices.tsx` and `WebControlDeviceDetail.tsx` with 100% EN/TH translation parity.
- **Verification**:
  - `npm run build -w packages/domain` passed.
  - `npm run typecheck --workspaces` passed across all TypeScript workspaces (`@printerops/adapters`, `@printerops/domain`, `@printerops/shared`, `@printerops/api`, `@printerops/mcp`, `@printerops/web`); `typecheck:runner-go` skipped because `go` is not on the Windows shell PATH.
  - `apps/api`: `control-jobs.test.ts` (3/3) and `control-api.test.ts` (19/19) passed; 80/83 test files (685/688 tests, 2 skipped) passed, with 1 pre-existing Windows-only path failure in `src/tests/retention.test.ts` (`/dev/null/impossible-archive`).
  - `apps/web`: `jobPayload.test.ts` (5/5), `layoutContract.test.ts` (12/12), `i18n.test.ts` (55/55), `jobQueueFilter.test.tsx` (5/5), `jobDetailEvidence.test.tsx` passed (710/711 tests, 72/73 files); 1 pre-existing Windows backslash failure in `designTokens.test.ts` (`components\ui\ui.css`). Production web build (`npm run build -w apps/web`) passed.
  - Playwright E2E could not launch on this host because Playwright Chromium executable (`headless_shell.exe`) is not installed.


## 2026-11-19 — Resize geometry and preview fidelity

- Explicit width/height edits now determine sheet orientation without silently swapping sides when crossing a square. Visual field anchors stay fixed, including imported rotated geometry. Orientation selection swaps both dimensions atomically for undo.
- HTML previews retain renderer-generated SVG image QR/barcodes and restore only the trusted bundled print font after sanitizing authored HTML. Sandbox paper chrome no longer adds 20px padding plus a border to the physical page; narrow screens scroll the full sheet inside the workbench. Existing stylesheet ownership and tokens are retained.
- Verification: 829 web unit tests passed; production build passed; final complete Playwright suite: 170 passed, 68 intentionally skipped. Resize and renderer-to-Sandbox geometry/font/QR cases are included. Resize and Sandbox checks cover Thai/English at 1440, 1024 and 390px.
- Live HAPY inspection confirmed CHG profile and auto-template positions match. Editor label fallbacks differ from actual data: most defaults are empty; the authorized job payload omits some keys and uses drug_unit where the profile expects unit. No patient defaults or remote profiles were changed. Physical TM-L100 cut length remains unmeasured; confirmed local driver setting and remedy are in docs/tm-l100-fixed-length.md. Changes are in the source workspace, not deployed to the running app.

## 2026-11-27 — CUPS printer dialog: task tabs instead of one long form

- The **Add CUPS printer** dialog was a single scrolling form with six sections and
  twelve fields, which operators found hard to scan, especially on mobile. It is now
  three task tabs built from existing primitives (`TabList`/`Tab`/`TabPanel`,
  `Panel`, `Fieldset`, `StatusIndicator`, `Alert`): **Add printer** (primary),
  **Existing queues**, and **Connection**. No new stylesheet or literal token was
  introduced.
- A compact status strip shows the saved CUPS server and administrator account with
  one **Edit** action. The dialog opens on **Connection** when either is missing and
  the Add tab explains what is missing (with a direct button) instead of rendering
  dead fields; saving both settings returns to **Add printer**.
- The add task now offers a single **Add method** choice (search automatically vs
  enter address) so only the fields that matter are visible. Primary actions are
  full-width `size="lg"` buttons with a short next-step hint under the disabled
  Search button ("Enter an IP range or CIDR first").
- Copy was rewritten for first-time operators and kept EN/TH at parity: shorter
  section titles, explicit Epson TM guidance (`escposack://IP:9100`), and the
  driver group explains when a vendor PPD is needed. Two obsolete keys
  (`cupsFindHint`, `cupsDeviceUriHint`) were removed.
- Rendered and checked EN/TH at 1440px, 1024px and 390px; the tab row and fieldsets
  fit without page overflow or clipping, and the setup-guide action now sits in the
  body with one alignment instead of stretching inside the dialog footer.
  Captures: `artifacts/browser/cups-dialog-{en,th}-{1440,390}.png`.
- Verification: `apps/web` unit 865 passed; production web build passed; CUPS
  Playwright spec 8/8 (six locale/viewport registration cases plus find and
  add-by-address); full Playwright 188 passed, 75 intentionally skipped, with one
  settings-linux timeout that passes in isolation (flaky under full-suite load).
- Remaining debt: `FormField` hints remain on the label-size rung system-wide, so the
  dialog relies on `Fieldset` descriptions for longer guidance; the vision endpoint
  timed out during the final screenshot pass, so the last visual check used the DOM
  snapshot and the 390/1440 captures directly.

## 2026-11-30 — First-print guide and error explanations

- The Dashboard now carries a dismissible **Get to your first print** card. It reads four facts from the live API (printers, paper profiles, templates, printer/template bindings), marks each step done or pending, and gives exactly one button per pending step. It is gated on the three permissions that can create those records, so a VIEWER or OPERATOR never sees setup buttons that end in a 403. The card disappears by itself when all four are true.
- Every shared `ErrorState` / `ErrorBanner` now answers two questions an operator actually asks: **Likely cause** and **What you can do**, both localized, mapped from the HTTP status family and the physical print error codes already used by Job Detail. Internal permission tokens (`Missing permission: …`) no longer reach the operator screen; the raw detail remains under Technical details. Job Detail now leads its failure alert with the cause before the operator action.
- Empty Audit Logs and Printer Bindings states now explain what will appear there and link to the next setup step instead of dead-ending.
- EN/TH keys were added at parity; layout uses existing primitives and tokens only (`firstPrintGuide.css` is feature-scoped, `.state-panel-explain` lives in the shared page-state block). No new global override and no `!important`.
- Verification: 889 web unit tests passed; production web build passed; typecheck clean; first-print guide Playwright spec 3/3 (Thai at 1440 and 390, English hidden-when-complete); full Playwright suite 193 passed / 75 skipped. Captures: `test-results/first-print-guide-{1440,390}-th.png`.
- Remaining debt: inline form validation still collapses to one banner in the paper-profile editor, and Web Control keeps its own reprint reason/copies behaviour; both are P1/P2 items from the 2026-11-30 audit.

## 2026-11-30 - Operator-safety sprint

- **Operator cancel shipped end-to-end.** `POST /jobs/:id/cancel` (and `/api` prefix) is guarded by `job:cancel`; 200 returns `CANCELLED` for a pre-dispatch job, 202 returns `CANCEL_REQUESTED` after dispatch so the printer's real verdict still wins. Job Detail shows a permission- and status-aware Cancel action with a confirmation dialog, a success notice for 200 and an informational (not error) notice for 202.
- **Web Control reprint now matches the dashboard.** Batch results are per job, partial failures keep the dialog and failed targets, copies default to the original per job (originals above 20 display truthfully; only the plan is capped), deviations require explicit confirmation, and the reason starts empty and is required.
- **Paper-profile saves explain themselves.** Field-level errors, focus/scroll to the first invalid control, a compact summary, and a blocking reason rendered on the offending dynamic-field card. Blank codes become ASCII slugs; a pure-Thai name with no ASCII blocks the save instead of storing Thai text as the integration code.
- **Permission-aware controls** on Templates and Webhooks: create/save/publish/delete/import/test are disabled with a localized reason when the role lacks the exact permission the API route checks; read-only surfaces stay usable. Remaining ungated surfaces (paper profiles, bindings, Settings) are recorded as debt.
- Verification: web unit 100 files / 990 tests; API 849 passed / 1 skipped; Playwright 198 passed / 75 skipped (workers capped at 4 for the screenshot-heavy suite); API/web typecheck and production web build pass. Independent review PASS after three defects were fixed.
- Remaining: S-11 on paper profiles/bindings/Settings, router-level unsaved-changes guard, DPI/unit cross-check, and a persistent "cancellation requested" indicator after the 202 notice is dismissed.

## 2026-11-30 - Sidebar collapse, unsaved guard, foldable guidance, table alignment

- **Collapsible desktop sidebar.** A persisted toggle collapses the rail to ~76px of icons on screens ≥861px; labels/group headings hide, accessible names and focus rings remain, the session card stays usable, and the mobile drawer is untouched. State lives in `printops-nav-collapsed`.
- **Global unsaved-changes guard.** `UnsavedChangesProvider` owns the single `beforeunload` listener and intercepts internal link navigation while a paper profile or template has unsaved edits, showing a Keep editing / Leave and discard dialog. External/new-tab/download/hash/modified clicks are ignored; page-owned discard dialogs still work. Browser back/forward remains unguarded (documented gap).
- **Foldable guidance.** The Printers "print without CUPS" device guide is now a closed-by-default `CollapsibleSection`; the Settings readiness records fold under a header that keeps the aggregate state, freshness and refresh visible, and a failed check force-opens the records with its error banner outside the panel. Template Sandbox, Local Diagnostics and Discovered Printers were audited and left open because their content is primary.
- **Table alignment contract.** `DataHead`/`DataCell` now take `start|end|center`, emit `data-align` on header and body, and `DataGrid` propagates the column alignment. Fixed the doubled table border, pinned-action hover/selected/focus fill, responsive card-cell geometry and labels, Dashboard printer-health responsiveness, webhook numeric alignment, and long-text column push; a geometry e2e asserts header/body column edges within 1px at 1024/390.
- Verification: web unit 104 files / 1028 tests; Playwright 221 passed / 75 skipped; typecheck and production web build pass; independent review PASS after seven P3 fixes were verified.
- Remaining: browser back/forward + programmatic navigation guard, CollapsibleSection heading semantics, `data-display.tsx` EOL normalization, and extending the unsaved guard to any future dirty-state pages.

## 2026-12-04 - Native language editor on Printer Detail

- A rendered text/HTML/PDF job to a `raw_tcp_9100` printer failed with `NATIVE_LANGUAGE_UNKNOWN` whenever the printer (typical case: registered from network discovery) carried no `metadata.language`, and the app gave the operator no supported way to follow the error's instruction — there was no metadata update route and Printer Detail was read-only. PrintOps now has `PUT /printers/:id/metadata` (`printer:update`, whitelisted to `language` zpl/tspl/escpos-or-null and `languageProbe` boolean, discovery-owned keys merged server-side, audited as `printer.updated`) and a third panel on Printer Detail with a language select, the probe opt-in switch (with the ~HI stray-text warning) and a dirty-gated Save button, disabled for callers without `printer:update` (`useHasPermission`).
- EN/TH keys added at parity (`page.printerDetail.language.*`). Layout uses existing primitives (`Panel`/`FormField`/`Select`/`Switch`/`Button`); no new stylesheet, tokens only.
- Verification: API suite green; web unit suite green (new `printerDetailLanguage.test.tsx` covers save, clear-to-unset and the VIEWER read-only treatment); typecheck + production web build + Playwright pass.
- Remaining: registration-time language capture (the language a Printers-page direct check detects is still not persisted into the registered printer's metadata) is deliberate follow-up debt.

## 2026-12-22 - Paper Profile Studio: canvas == paper

- **Root cause fixed.** The print page was framed at the rotated bounding box (75 x 100 mm for a quarter turn on a 100 x 75 mm label) while the printer's page stayed the media, so a turned label clipped and shifted - the reported symptom of corner elements printing elsewhere and at another scale. wrapHtmlWithRenderTransform's frame is gone: every path now composes a media-sized page and applies the profile transform to it once (packages/shared/src/label-geometry.ts, wrapInLabelPage).
- **One renderer, one geometry.** esolveLabelGeometry owns media, printable area, design cell, mirror/rotate/fit, calibration (applied last, in dots) and the affine matrix; enderLabelDocumentHtml is what the API sends and what the preview renders, so the two cannot diverge. Canvas, status bar, calibration sheet and both print transports resolve through it.
- **Studio chrome.** The editor is now a canvas-first workspace: top bar with Design / Print Preview, collapsible layer rail, contextual properties inspector, status bar stating physical size, dots, DPI, zoom and selection, plus fullscreen and Ctrl/Cmd+Shift+P / Ctrl+\ shortcuts. Print Preview is an iframe of the production document at true physical scale with output diagnostics and geometry warnings.
- **Calibration workflow.** A printable sheet (corner markers, centre crosshair, mm rulers, 20 x 10 mm reference box, rotation/mirror indicators, size footer) generated through the same page model, stored offsets applied last, and a diagnostics block that names media, dots, effective DPI, fit scale, matrix and every geometry issue.
- **Verification.** Shared 73 tests; API 880 passed / 1 skipped (includes the Chromium print-fidelity measurement); web 110 files / 1083 tests; typecheck and production build pass. Physical print verification on the station printer is pending.
- **Debt.** Thai copy of the older form panel still needs a pass (truncations noted in the audit); the canvas shows the design surface upright and relies on Print Preview for the transformed result rather than drawing a rotated sheet inline.

## 2026-12-23 - Paper profile layout: single label is not a tiling

- **False positive removed.** A 100 x 75 mm profile with a stored `layout` cell of 100 x 75 mm and 1 mm top/bottom margins (printable 100 x 73 mm) was rejected as "layout exceeds the printable height" even though a single label prints across the whole sheet. The cell-fit rule is now gated on `columns > 1`: with one column the stored cell is inert, normalised to the printable area at resolve time and never blocks a save, a print, calibration or intake. The domain resolver no longer throws for that state (it used to 500 every intake job); genuine tiling overflows still throw, and a thrown geometry error now reaches the caller as a structured 422 instead of a bare 500.
- **One rule, one epsilon.** `packages/shared/src/paper-layout.ts` owns the fit comparison, the `1e-6 mm` epsilon, the oriented-frame numbers and the fix list; the web validator, the diagnostics card, the API create/patch/import validators and the shared label model all call it. Legacy partial layouts are completed with defaults instead of producing NaN.
- **Diagnostics card.** The Dimensions section's number-less red strip became a compact card showing paper/printable/required sizes in mm and dots, per-axis/per-side overflow, largest cell, the calculation string, the responsible setting with a "go to setting" focus ring, and Apply buttons that patch through the undoable editor reducer. The canvas draws the crossed printable boundary. Copy is en + th and wraps inside the inspector's 288 px minimum.
- **Verification.** Shared 114 tests, domain 18, API 944 passed / 1 skipped (3 hook-timeout suites pass alone), web 1243 passed in isolation; typecheck and production web build pass. Browser e2e selectors for the old `.pp-layout-error` strip still need updating by the harness owner.

## 2026-12-23 - Paper profile Studio: alignment, text alignment and snapping

- **Field alignment.** The contextual inspector gains a 3 x 3 position pad (moved through the existing reducer, one undo step) with a target selector (printable area always; the current label cell only while the tiling is on). Placement works on the transformed footprint - the shared ieldContentCornersMm rectangle a quarter-turned field actually draws - never on the unturned anchor, so a turned field lands where it looks like it lands.
- **Persistent anchoring.** A per-field optional nchor (preset + 	arget + footprint offsets) can be switched on: the field then keeps that relationship when the paper or cell changes size, re-projected by the reducer with pure maths (no second transform path, no DOM measurement). Off means free: a size change never moves saved coordinates. The two states are written differently in the copy, and a malformed stored anchor (import/snapshot) is treated as free instead of producing NaN.
- **Text alignment inside a field.** Independent horizontal (left/centre/right, already supported) and vertical (top/middle/bottom) alignment for text and dynamic text fields, persisted as erticalAlign, emitted by the shared renderer so Design, Live Output and the raster path print identically, and drawn on the canvas. The field box and its anchor do not move; only the lines sit differently inside the whole-line block. Default (	op/unset) emits the identical document as before.
- **Smart alignment and snapping.** Six independent toggles live in the canvas options (and survive a reload): smart guides, sheet edges, printable edges, other fields, grid, quarter-turn rotation detents. One snapPoint in model/snapping.ts serves drag, resize, nudge and the rotation grip; guides are drawn from the snap result (kind + span), never from the selection anchor, and every switch that is off contributes nothing - a drag to 10.37 mm stores 10.37 mm.
- **Verification.** Web unit: 132 files / 1379 tests, including 104 new alignment tests (placement maths at 0/90/180/270, paper vs cell target, anchor re-projection vs free mode, reducer undo/redo, production HTML for vertical alignment, each snap toggle on/off, guide presence, sub-millimetre preservation). Shared 124 tests; repo typecheck and the production web build pass. Playwright was not run (owned by the e2e harness).


## 2026-12-24 - Paper Profile Studio: layering contract and UI cleanup

- **One layering scale.** Added the \`--layer-*\` contract to the design tokens in \`apps/web/src/styles.css\` and removed the page-local \`--pp-z-*\` values. Canvas sub-layers (content, guides, fields, handles, overlays, marquee), panel, sticky, popover, tooltip, dialog, dialog content and toast now have one documented order in \`docs/design/layering.md\`. Shared Dialog, Drawer and RowActionMenu consume the same tokens; no z-index in the editor is a literal any more.
- **Overlay behaviour.** The studio overflow menu is now controlled: action, Escape, outside pointer and mode change close it (native \`<details>\` stayed open forever). Presets is anchored to its trigger at every width instead of becoming a detached bottom sheet at 390. Field context menus clamp to the viewport and close on scroll/resize. Calibration/acceptance gained Escape, backdrop close, a focus trap, restored body scroll and the correct title for acceptance.
- **Measured UI defects fixed.** Status bar no longer overflows or clips at 390/768/1024 (44 px touch controls inside a 26 px row; now status-bar scale and wrapping). Toolbar wraps into three rows at 390 instead of clipping Presets/Save. Document title, layer names and the selected-field header wrap fully (the 34ch/18ch caps and two-line clamps removed, and the studio stylesheet was using non-existent \`--font-size-*\` tokens, which had silently rendered 16 px text). Narrow rail and inspector share the width instead of stacking, removing the 7 px canvas sliver. Reopen controls lost their UA padding. Expanded canvas controls scroll as one column; preview stage scrolls and keeps the physical aspect ratio at an extreme linked-scale split.
- **Duplicates/dead rules.** Removed the canvas's hidden duplicate properties panel and its hide rule, the studio-only overlay token, the page-local z scale and the paper drawer z override. The hidden canvas toolbar stays only because the e2e suites read its feed/rotation read-out; it carries no interactive duplicate.
- **Verification.** Temporary probe: 170 states (6 widths x 2 locales + 8 overlay states x 4 widths x 2 locales), zero unexpected click blockers, zero chrome clipping, zero invisible full-size elements; only the documented intentional overlaps. Screenshots in \`artifacts/browser/uiaudit/screens/\`, report in \`artifacts/browser/uiaudit/probe-report.json\`. Typecheck passes; web unit 143 files / 1495 tests; production build passes; required Playwright 75/75.
- **Deliberately left.** Extreme Split View with linked scale is scrollable rather than fitted (the sheet keeps its aspect ratio); hidden canvas toolbar retained for the tested feed read-out; form input values scroll horizontally by design.

## 2026-12-24 - Paper Profile Studio: display-only canvas view rotation

- **Ported from nippon/fix-canvas onto the redesigned Studio.** The single Studio toolbar now carries a labelled quarter-turn viewport control (counter-clockwise, the current angle as a reset-to-0° button, clockwise). It turns only the presentation frame of the sheet; stored field positions, profile rotation, print output and snap preferences are untouched, and opening or importing a profile starts upright again.
- **Same control everywhere the canvas appears.** The legacy preview header and expanded preview dialog reuse the shared control; CanvasViewRotator sizes the rotated frame and keeps ruler/viewport fitting centred on its swapped footprint. The responsive Studio toolbar keeps compact 28 px view controls next to Presets/Save.
- **Input stays in document millimetres.** Pointer grabs/drags, resize deltas, rotation pivots, arrow-key nudges, snapping targets and selection-fit bounds map through the inverse quarter turn (screenSheetPointToDocMm, screenDeltaToDocDelta, docBoundsToViewBounds), so a screen-right drag still edits the intended document axis and snapshot output never depends on the viewing angle.
- **Verification.** Web unit suite green (new helper/pointer-round-trip tests included), typecheck and production web build pass; manually exercised 0° -> 90° -> reset in the local 0.1.94 Studio. No new design-system exception or literal colour/sub-1rem font size added; Playwright visual regression for this control is follow-up debt.

## 2026-12-24 - Dynamic array values on the canvas and previews

- **Wildcard field keys.** In addition to fixed indexes (items[0].name), payload paths now accept items[].name, items[*].name and items.*.name to project every matching value from an array whose length changes per request. Nested projections flatten in source order; non-array parents and missing fields resolve as missing so the field default still applies.
- **Canvas and previews.** pplySampleData now feeds dynamic arrays into the Paper Profile Studio canvas and Expanded Preview, rendering each projected value on its own line (use displayWidthMm + maxLines to allow multiple lines). Field formats apply per projected item, and HTML output emits line breaks while RAW_TEXT keeps \n; direct native DPL text collapses to one spaced line.
- **Consistent consumers.** Shared path resolution is reused by template rendering, paper-profile companion HTML, sandbox diagnostics and local editor preview. Indexed paths and pinned legacy output bytes are unchanged.
- **Verification.** Shared 142 tests (wildcard read/map/format and direct label rendering), targeted API 54 tests (HTML formatting/default fallback, DPL, sandbox, template system), targeted web canvas/helper/design-token tests pass; API and web typecheck pass. Print-loop semantics (one label per array item) remain separate work.

### Dynamic array onboarding on the Profile page (v0.1.96)

- Added an in-product operator guide at the top of the Paper Profile Studio inspector. It states the three actions — add a text/number/date field in Fields, set a wildcard Key, set W plus Max lines above 1 — and shows a real payload-to-lines example.
- The guide opens automatically on an empty/new profile, stays compact on an existing profile, and auto-opens for a selected wildcard field with a live status: ready (with the max line count), missing width/multiline setting, or a barcode/QR misuse warning. A shortcut button opens the Fields drawer.
- Fields drawer cards now show a localized key hint directly under the editable Key: every item via prescriptions[].drug_name vs one indexed item via prescriptions[0].drug_name, with separate one-value wording for barcode/QR.
- The helper uses design tokens only, wraps at the 288 px inspector (223 px at 1024, 240 px at 390) with no horizontal page overflow. The Fields drawer hint wraps cleanly beside the existing fields. Verified Thai at 1440 and 390, English at 1024, plus ready/warning states in a real rendered profile; the temporary check profile was removed.
