# PrintOps App 0.1.96

Published for `linux/amd64` from `8613d68` on 2026-12-24. This image carries the
dynamic-array work for Paper Profile Studio and its operator onboarding:

- **Dynamic array values on the canvas** — payload paths accept the wildcard
  forms `prescriptions[].drug_name`, `prescriptions[*].drug_name` and
  `prescriptions.*.drug_name`. Every matching scalar in an array of any length is
  projected into the field as one printed line; nested projections flatten in
  source order and an empty/missing array falls back to the field Default. Field
  formats (number/date) apply per item. The same resolver is used by the Studio
  canvas, Expanded Preview, template preview, sandbox and API renderer; HTML emits
  line breaks, RAW_TEXT keeps newlines and native DPL collapses to one spaced line.
- **Profile-page guidance** — the Studio inspector opens a bilingual
  "รับค่าจาก Array แบบ dynamic" guide on an empty profile and auto-opens it for a
  selected wildcard field. It shows the three steps (Fields → wildcard Key → W and
  Max lines > 1), a payload-to-lines example, a shortcut to open Fields, and a live
  status that distinguishes ready, missing multiline width/lines, and barcode/QR
  misuse. Each Fields card also states the key pattern for every-item vs single-item
  binding. Indexed paths and legacy pinned output bytes are unchanged.
- Carries 0.1.95 unchanged otherwise: Canvas view rotation, per-field rotation,
  paper-profile viewport controls and the existing API/web behaviour.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.96` | `sha256:137b0d6d290959d5a86c56459288fe26c6f3a23bbbff26e6f410420830526074` | `sha256:e4b374ea1f927808d0816a4729191491901b41b1516b2c3b043c0b1c7a7431e9` |

Verified for this publish:

- Built with `--platform linux/amd64 -f infra/docker/Dockerfile.app --build-arg
  APP_VERSION=0.1.96 --build-arg SOURCE_REVISION=8613d68`; the in-image gate passed
  (`verify-compiled-cups-adapter.mjs`: adapter contract and route build match), and
  the image reports `amd64/linux`, `APP_VERSION=0.1.96`, revision `8613d68`.
- `docker push` reported `0.1.96: digest: sha256:e4b374ea…` (856 B index).
- `docker buildx imagetools inspect registry.pg.xenex.io/printops-app:0.1.96`
  confirms the OCI index and `linux/amd64` manifest digests above.
- The local tag was removed and the published image was pulled back from the
  registry; `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.96`
  → **PASS** (health/version, SPA/assets/deep links, owner/login, SQLite persistence
  across container recreation, runner binary, single API worker).
- Tests for the carried changes: `apps/web` 144 files / **1514 tests** passed;
  `packages/shared` 14 files / **142 tests** passed; targeted Playwright Paper
  Profile UX + Studio responsive **57 passed**; API and web typechecks passed and
  the production web build passed.
- Not verified here: physical label output on a printer (none attached to the build
  host). Web Control and the control-plane images are unchanged from 1.0.33.

Upgrade:

```bash
export PRINTOPS_APP_VERSION=0.1.96
docker stack deploy -c <stack file> <stack name>   # or: docker compose ... up -d
```

---

# PrintOps App 0.1.61 (desktop bundle)
Desktop installers built from `5aa2c5a` on 2026-11-25 with `npm run desktop:bundle`
(Tauri v2, signed stable OTA envelope). The app version moved 0.1.59 → 0.1.61 across
root/API/web/desktop/Cargo/Tauri with no application code change; Web Control stays
**1.0.28** and the container images were not rebuilt in this step.
| Installer | Size | SHA-256 |
| --- | --- | --- |
| `PrintOps_0.1.61_x64_en-US.msi` | 49,762,304 B | `0a17e97b268aa816aefeb07213a30904467f1a606b8b989ab5487d3f23518871` |
| `PrintOps_0.1.61_x64-setup.exe` (NSIS) | 38,724,491 B | `86e34871743a097c152efac104783acfa93a0bb5339b40a98f1e71919c36d326` |
`release:verify --post-bundle` passed and confirmed each installer contains the
current resource build. `artifacts/prod-01/release-manifest.json` records the checks,
and the signed stable envelope (min supported 0.1.31, schema v11) is in
`artifacts/prod-01/ota-manifest.json`; that envelope has not been uploaded to a
release host.
Build note: the bundle host needs the .NET SDK 8 `dotnet` on `PATH` for the WebView2
print helper; on this machine it lives in `%LOCALAPPDATA%\Microsoft\dotnet` and is not
on `PATH` by default, so `release:verify` reports `tool:dotnet` FAIL until it is added.

# PrintOps App 0.1.85

Published for `linux/amd64` from `c8db2ca` plus the working tree on 2026-12-21.
0.1.84 still printed two labels for a design that fits one: the HTML template lays
out over two pages at the 100 × 75 mm media, and the renderer printed one label per
page. A label job must produce one label that shows the whole design.

- **Pages are combined onto one label** (`packages/adapters/src/raw-tcp-9100/native-fallback.ts`)
  — when the layout needs more than one page (up to the 8-page cap) every page is
  downscaled and stacked into one media-sized label, centred horizontally and spread
  over its full height. Nothing is dropped and no CSS is re-flowed (the `zoom` pass
  that clipped a header is gone). The job message and `raw.nativeFallback` report
  `combinedPages`, e.g. "the document was 2 pages and was combined onto one label".
- **Downscale keeps thin strokes** — `scalePbm` OR-s each source box into one
  destination dot instead of point sampling, which at 50% dropped every second
  source column and broke small text.
- Carries 0.1.84 unchanged otherwise: the turned layout (turned page, bitmap turned
  back to media size), native-failure advice groups, raw-queue warning,
  per-language capability copy and the Thai layout fixes.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.85` | `sha256:0410dae09758396c65ede0f12a040886f5173dec3f852bd8f9f630a71dc87de0` | `sha256:ab96a1b42d7f73c91952964e64b4c120dcc71f6b6c8185e15f2e0e994020b6b4` |

Verified for this publish:

- Built with `--platform linux/amd64 --build-arg APP_VERSION=0.1.85
  --build-arg SOURCE_REVISION=c8db2ca-dirty`; the in-image gate passed.
- `docker push` reported `0.1.85: digest: sha256:ab96a1b4…`; the OCI index lists
  `linux/amd64` at `sha256:0410dae0…`.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.85` →
  **PASS**.
- `packages/adapters` native-fallback 60 tests pass, including "combines a
  multi-page document onto the one label a label job prints" and "stacks the pages
  of a document onto one media-sized label"; `npm run typecheck` (TypeScript + Go)
  is clean.
- Not verified here: the label on paper. The combined label should carry both
  header and footer, turned like the design.
- Trade-off to know: a document-sized template combined onto a 100 × 75 mm label is
  ~50% smaller per page. Laying the template out for the label itself prints it at
  full size.

Upgrade:

```bash
export PRINTOPS_APP_VERSION=0.1.85
docker stack deploy -c <stack file> <stack name>   # or: docker compose ... up -d
```

Still pending: the guard that refuses a PDF/HTML job submitted to a raw CUPS
queue, a language-aware test print, and a clearer `socket-only` status line.

---

# PrintOps App 0.1.84

Published for `linux/amd64` from `c8db2ca` plus the working tree on 2026-12-21.
With 0.1.83, the same job printed **three** labels where it used to print two.

- **A turned design is now laid out on the turned page** — 0.1.83 applied the
  profile rotation to the finished bitmap, which swapped its dimensions: the media
  is 100 × 75 mm (800 × 600 dots), but the encoded label became 600 × 800 dots, so
  it ran past the end of the label and the printer fed extra stock (two pages × the
  overrun = three labels). The renderer now lays the document out on the turned page
  (75 × 100 mm for a 90/270 degree design — `@page{size:25mm 50mm}` in the written
  HTML for the test profile) and then turns the raster back to media orientation, so
  the encoded label is exactly media-sized again.
- Carries 0.1.83 unchanged otherwise: rotation honoured at all, document printed
  exactly as laid out (one label per page, capped at 8, trailing blank page
  dropped), native-failure advice groups, raw-queue warning, per-language
  capability copy and the Thai layout fixes.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.84` | `sha256:df462ae84aa4a8e427286da679a14e103a8b244bf4dcf4859f1478ed93aa151f` | `sha256:c5ba8883b9b906ebaabccb4bbb5d3ae2e84f72d5520155905e83ce5ca22be14f` |

Verified for this publish:

- Built with `--platform linux/amd64 --build-arg APP_VERSION=0.1.84
  --build-arg SOURCE_REVISION=c8db2ca-dirty`; the in-image gate passed.
- `docker push` reported `0.1.84: digest: sha256:c5ba8883…`; the OCI index lists
  `linux/amd64` at `sha256:df462ae8…`.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.84` →
  **PASS**.
- `packages/adapters` native-fallback 59 tests pass, including the new "lays a
  turned design out on the turned page, then turns the bitmap back" (asserts the
  turned `@page` size and the media-oriented raster); `npm run typecheck`
  (TypeScript + Go) is clean.
- Not verified here: the label on paper. After deploy the job message should report
  one label per page again, and the printed content must be turned like the design.

Upgrade:

```bash
export PRINTOPS_APP_VERSION=0.1.84
docker stack deploy -c <stack file> <stack name>   # or: docker compose ... up -d
```

Still pending: the guard that refuses a PDF/HTML job submitted to a raw CUPS
queue, a language-aware test print, and a clearer `socket-only` status line.

---

# PrintOps App 0.1.83

Published for `linux/amd64` from `c8db2ca` plus the working tree on 2026-12-21.
The label printed on a station did not match the paper profile shown in the app:
the design says 100 × 75 mm **rotated 270°** with `header`/`footer` fields, while
the paper carried only the word `footer`. Two real defects were behind it.

- **The 9100 raster path ignored the profile rotation** — the CUPS and Windows
  HTML paths apply `profile.rotation` to the document, but the direct raster path
  never did, so a rotated design printed upright. `resolveNativePageGeometry` now
  carries `rotationDeg` (`normalizeRotation`, quarter turns only) and the renderer
  turns the finished bitmap with `rotatePbm` (90/270 swap the dimensions).
- **0.1.82's fit-to-one-label was removed again** — CSS `zoom` re-flows the page,
  and an absolutely positioned template then lands outside it and is clipped: the
  printed photo showed only `footer` because the fitted label had lost the header.
  The renderer now prints the document **exactly as laid out**, one label per page
  (still capped at 8), and drops only a trailing blank page. Losing half a label is
  never acceptable; a template that must fit one label has to be laid out for that
  media. The job advice says so.
- Carries 0.1.82 unchanged otherwise (native-failure advice groups, raw-queue
  warning, per-language capability copy, Thai layout fixes).

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.83` | `sha256:0be9ad94a26a3b2bdc9161ae2558ffb205c85dc58c59b1f470f1a0eb0a1264fc` | `sha256:56e5e439d7d17d5a36195c3d1567faef7844590f8d725634dcc493fd6ea0c560` |

Verified for this publish:

- Built with `--platform linux/amd64 --build-arg APP_VERSION=0.1.83
  --build-arg SOURCE_REVISION=c8db2ca-dirty`; the in-image gate passed.
- `docker push` reported `0.1.83: digest: sha256:56e5e439…`; the OCI index lists
  `linux/amd64` at `sha256:0be9ad94…`.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.83` →
  **PASS**.
- `packages/adapters` raw-tcp suites 112 tests pass, including rotation
  (`rotates a design by whole quarter turns`, `ignores a rotation that is not a
  quarter turn`, `carries the profile rotation into the page geometry`) and the
  "layout is never shrunk" case; `npm run typecheck` (TypeScript + Go) is clean.
- Not verified here: the actual turned label on paper (no printer attached to the
  build host).

Upgrade:

```bash
export PRINTOPS_APP_VERSION=0.1.83
docker stack deploy -c <stack file> <stack name>   # or: docker compose ... up -d
```

Still pending: the guard that refuses a PDF/HTML job submitted to a raw CUPS
queue, a language-aware test print, and a clearer `socket-only` status line.

---
# PrintOps App 0.1.82

Published for `linux/amd64` from `c8db2ca` plus the working tree on 2026-12-21.
0.1.81 printed a document-shaped HTML template as two labels (the printed photos
read `footer` on one and `header` on the other) on a 100 × 75 mm label, when the
operator expected one. Refusing the job or dropping a page are both worse, so the
renderer now fits the document onto one label first.

- **Fit-to-one-label** (`packages/adapters/src/raw-tcp-9100/native-fallback.ts`,
  `raw-tcp-9100.adapter.ts`) — an HTML/text document that lays out over more than
  one page is re-rendered with `body{zoom: scale}` (`zoom`, not `transform`: only
  zoom re-flows pagination) using `scale = 1/pages`, up to three attempts and
  never below `MIN_FIT_SCALE = 0.35`. The result carries `scale`, the adapter
  records `raw.nativeFallback.fitScale`, and the job message says e.g. "scaled to
  50% so it fits one label". Only when the floor still cannot fit does the job
  print one label per page (0.1.81 behaviour, capped at `MAX_LABEL_PAGES = 8`).
- **Copy** (`apps/web/src/i18n/translations.ts`, EN + TH) — the render-failure
  advice describes the fit pass and tells the operator to switch to a label-sized
  template when the fitted text is too small, instead of implying every document
  is split.
- Carries 0.1.81/0.1.80 unchanged: one-label-per-page fallback with the 8-label
  cap, native-failure advice groups, raw-queue warning, per-language capability
  copy, and the Thai wrap/switch-label layout fixes.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.82` | `sha256:c3316ed7e23b9b57165e0fa6ab7c4c023f75bb1ccc19e602cc52f201db589573` | `sha256:daf32bf99b9d56ad4b6b740d6d7661a107ba6fece8adde4c2ae5b16c0afcfa69` |

Verified for this publish:

- Built with `--platform linux/amd64 --build-arg APP_VERSION=0.1.82
  --build-arg SOURCE_REVISION=c8db2ca-dirty`; the in-image gate passed.
- `docker push` reported `0.1.82: digest: sha256:daf32bf9…`; the OCI index lists
  `linux/amd64` at `sha256:c3316ed7…`.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.82` →
  **PASS**.
- `packages/adapters` raw-tcp suites 109 tests pass, including the new
  fit-to-one-label case (two chromium renders, one raster) and the 8-page cap;
  `apps/web` advice tests pass; `npm run typecheck` (TypeScript + Go) is clean.
- Not verified here: a real Chromium fit run against the station's template (the
  build host has no Chromium/CUPS round trip). Watch the first fitted job's
  message for the reported scale.

Upgrade:

```bash
export PRINTOPS_APP_VERSION=0.1.82
docker stack deploy -c <stack file> <stack name>   # or: docker compose ... up -d
```

Still pending: the guard that refuses a PDF/HTML job submitted to a raw CUPS
queue, a language-aware test print, and a clearer `socket-only` status line.

---
# PrintOps App 0.1.81

Published for `linux/amd64` from `c8db2ca` plus the working tree on 2026-12-21.
A label job for an HTML template failed with `NATIVE_RENDER_FAILED` ("renders to 2
pages, but raw 9100 label printing is single-page") on a 100 × 75 mm profile, and
the job advice blamed the runner daemon and the spooler queue — both healthy. This
release makes the document print, and makes the advice match the real cause.

- **One label per document page** (`packages/adapters/src/raw-tcp-9100/`) — the
  native raster renderer now rasterises every page (`pdftoppm -f N -l N`) and
  returns `pages[]`; the adapter concatenates one encoded label per page into a
  single stream. A 2-page document prints 2 labels with no template edit and
  nothing silently dropped. The job message says how many labels were sent and
  `raw.nativeFallback.labels` records the count. `MAX_LABEL_PAGES = 8` refuses a
  page-sized document that would otherwise feed most of the roll, naming the
  label-template and CUPS alternatives.
- **Job advice groups the native failures by cause** (`apps/web/src/lib/jobErrorAdvice.ts`,
  EN + TH) — every `NATIVE_*` code used to map to the spooler group ("check runner
  daemon connectivity and spooler queue"). They now split into unknown command
  language → set ZPL/ESC-POS on the printer, missing paper profile → attach the
  real label size, and render failure → how multi-page behaves and what the cap
  means. `socket-only` delivery wording is unchanged.
- Carries 0.1.80 unchanged: raw-queue warning in the CUPS dialog, per-language
  capability copy on Printer Detail, and the Thai wrap/switch-label layout fixes.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.81` | `sha256:77ce8f692e0351fe2182ad748d429c9d2113aa9ca7a0b38c0859b455f7f55359` | `sha256:36c7bb53bb8d08175f80bfa954f1de940477976ebfd13873c0fb220567ad71f2` |

Verified for this publish:

- Built with `--platform linux/amd64 --build-arg APP_VERSION=0.1.81
  --build-arg SOURCE_REVISION=c8db2ca-dirty`; the in-image gate passed.
- `docker push` reported `0.1.81: digest: sha256:36c7bb53…`; the OCI index lists
  `linux/amd64` at `sha256:77ce8f69…`.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.81` →
  **PASS**.
- `packages/adapters` 308 tests pass, including the new multi-page render and the
  label-cap refusal; `apps/web` 1048 tests pass (`jobErrorAdvice.test.ts` is new,
  the native-payload advice case was updated); `npm run typecheck` is clean.
- Not run for this publish: `scripts/cups-integration-check.mjs` (no CUPS-side
  code changed) and Playwright.

Upgrade:

```bash
export PRINTOPS_APP_VERSION=0.1.81
docker stack deploy -c <stack file> <stack name>   # or: docker compose ... up -d
```

Still pending: the guard that refuses a PDF/HTML job submitted to a raw CUPS
queue, a language-aware test print, and a clearer `socket-only` status line.

---
# PrintOps App 0.1.80

Published for `linux/amd64` from `c8db2ca` plus the working tree on 2026-12-21.
A station printed the same job two ways on a Honeywell PC42E-T: through a raw
CUPS queue and straight to TCP 9100. Both reported success, only the direct path
produced paper, and nothing in the UI explained why. The same screenshots showed
Thai copy running out of its panel and a switch whose label was invisible.

- **The app now states what each path can print.** The CUPS add-printer dialog
  warns, before the queue exists, when a `socket://` / `escposack://` / `lpd://` /
  `usb://` address would create a **raw** queue (no PPD chosen or uploaded): CUPS
  forwards those bytes untouched, so the HTML/text templates PrintOps turns into a
  PDF reach the printer as `%PDF-…`, print nothing and the job still reports
  completed. The warning names the two working routes — the direct TCP printer
  path, or a manufacturer PPD — and disappears once a real PPD is selected.
- **Printer Detail states the capability of the selected command language**: ZPL
  (native templates + HTML/text rasterised to ZPL, state verified with `~HS`),
  ESC/POS (same for receipts), TSPL (native only; HTML/text fail with
  `NATIVE_LANGUAGE_UNSUPPORTED`), unset (HTML/text fail with
  `NATIVE_LANGUAGE_UNKNOWN` and the `~HI` probe stays off), and CUPS printers
  (this setting does not apply; a raw queue prints native ZPL/EPL/DPL only). The
  warning tone is used only where the current choice cannot print the station's
  templates.
- **Thai layout fixes** — Thai has no inter-word spaces, so `.ui-field-hint`,
  `.ui-field-error` and `.ui-switch__description` now set `overflow-wrap: anywhere`;
  `white-space: nowrap` is gone from `.ui-switch` (kept on the state label) so the
  description wraps inside its panel instead of bleeding out of it, and the switch
  label is visible again (`display: block`) so a toggle is not a bare on/off pill.
- Carries 0.1.79 unchanged: deployment-provisioned CUPS administrator account,
  `409 CUPS_ADMIN_MANAGED`, `POST /printers/cups-admin/verify`, env-over-file
  credentials.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.80` | `sha256:557340da2fe32430f97b31b0309a7374403cee1394dfe93a8036cc438cdb6cf3` | `sha256:9fb965b0d0d81425cb817ec3bdacc0d3b1070e1398b1583c0b32a2a1fbbbabf0` |

Verified for this publish:

- Built with `--platform linux/amd64 --build-arg APP_VERSION=0.1.80
  --build-arg SOURCE_REVISION=c8db2ca-dirty` from `infra/docker/Dockerfile.app`;
  the in-image gate (`scripts/verify-compiled-cups-adapter.mjs`) passed.
- `docker push` reported `0.1.80: digest: sha256:9fb965b0…`; `docker buildx
  imagetools inspect` returns the amd64 manifest and OCI index digests above.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.80` →
  **PASS** (health/version, SPA + deep links, owner/login, SQLite persistence,
  runner binary, single API worker).
- `apps/web` 106 files / **1043 tests** pass, including the new capability copy
  (`printerDetailLanguage.test.tsx`), the raw-queue warning
  (`cupsPpdUpload.test.tsx`) and the CSS guards in `switchLayout.test.ts`;
  `npm run typecheck` (TypeScript + Go) and `npm run build -w apps/web` pass.
- Not re-run for this publish: `scripts/cups-integration-check.mjs` (0.1.79 was
  20/20 and no CUPS-side code changed) and Playwright (no browser run here).

Upgrade:

```bash
export PRINTOPS_APP_VERSION=0.1.80
docker stack deploy -c <stack file> <stack name>   # or: docker compose ... up -d
```

Still pending (not in this image): the guard that refuses a PDF/HTML job submitted
to a raw CUPS queue, a language-aware test print, and a clearer `socket-only`
delivery status. That was deliberately kept out of this publish.

---
# PrintOps App 0.1.79

Published for `linux/amd64` from `c8db2ca` plus the uncommitted CUPS-account
working tree on 2026-12-21. Adding a CUPS printer on a station whose operator was
signed in as `OWNER` still failed with `403 CUPS_ADMIN_REQUIRED`, because the CUPS
dialog had been filled with the PrintOps dashboard login
(`sysadmin@printerops.local`) — and CUPS authorizes queue management with a
**system user on the CUPS host** in its administrator group (`lpadmin` / `@SYSTEM`),
never with an application account. No UI action can create that user: it lives in
the CUPS container's `/etc/passwd`, not in a volume. The station's deployment now
provisions it, so the dialog asks for nothing at all, while the manual path stays
unchanged for stations whose account is managed by hand.

- **The CUPS account is provisioned by the deployment** —
  `infra/docker/cups/bootstrap.sh` is the CUPS service entrypoint in
  `docker-compose.server.stack.yml` and `docker-compose.swarm.yml`. It creates or
  repairs `CUPS_ADMIN_USER` in `CUPS_ADMIN_GROUP` (default `lpadmin`) from
  `CUPS_ADMIN_PASSWORD` (or `CUPS_ADMIN_PASSWORD_FILE`), idempotently and without
  ever keeping CUPS from starting, then hands over to the image's own entrypoint.
  It ships as a compose `config` (a bind mount is left commented for
  `docker-compose` v1 / older Portainer) and `.gitattributes` pins it to LF.
- **Deployment-managed credentials** — `CUPS_ADMIN_USER` / `CUPS_ADMIN_PASSWORD`
  now win over `data/cups-admin.json`, so a stale file (exactly the dashboard login
  above) cannot shadow the provisioned account. `GET /printers/cups-admin` reports
  `source: "env", managed: true`; `PUT` / `DELETE` answer
  `409 CUPS_ADMIN_MANAGED` instead of saving a value that would be ignored, and the
  new `POST /printers/cups-admin/verify` proves the account against CUPS'
  `@SYSTEM`-protected `/admin/conf/cupsd.conf` without changing anything.
- **Dialog** — a managed station renders the account read-only with
  **ทดสอบบัญชี / Test the account** (acceptance, CUPS' rejection message, or the
  deployment hint). Stations without the deployment account keep the existing
  user/password form and the `lpadmin` guidance, and are otherwise untouched.
- Unchanged: discovery, queue creation, driver/PPD selection, the uploaded-PPD
  path and readiness warnings.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.79` | `sha256:3a2b7718cca56cdbfa60abfc13976e30d0bee4055d3cb158e719fef3846fd9bf` | `sha256:d83046ef6a09a4b68eaf5bce28a20fa06121bb7164cacea66cda4067d024452e` |

Verified for this publish:

- Built with `--platform linux/amd64 --build-arg APP_VERSION=0.1.79
  --build-arg SOURCE_REVISION=c8db2ca-dirty` from `infra/docker/Dockerfile.app`;
  the in-image gate (`scripts/verify-compiled-cups-adapter.mjs`) passed, so the
  compiled adapter and the route build agree on the CUPS control contract.
- `docker push` reported `0.1.79: digest: sha256:d83046ef…`; `docker buildx
  imagetools inspect` returns the amd64 manifest and OCI index digests above.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.79` →
  **PASS** (health/version, SPA + deep links, owner/login, SQLite persistence,
  runner binary, single API worker); the image reports `0.1.79 c8db2ca-dirty`.
- `node scripts/cups-integration-check.mjs --image
  registry.pg.xenex.io/printops-app:0.1.79` → **20/20 PASS** against a real CUPS
  with zero queues, including the hand-managed account path that must keep
  working: a wrong account is refused with `403 CUPS_ADMIN_REQUIRED` before any
  queue work, a valid account verifies `verified: true`, and the Epson TM queue
  lands on `escposack://` with the vendor PPD.
- Tests: `npm run typecheck` (TypeScript + Go); `apps/api` 872 passed / 1 skipped
  (`printer-cups-server.test.ts` 46, new `cups-admin-settings.test.ts` 6);
  `apps/web` 1037 passed across 106 files (new `cupsAdminManaged.test.tsx`) plus a
  production web build. The bootstrap script passes `dash -n` and was simulated
  for four station shapes (new user, existing user missing the group, secret
  file, no password).

Upgrade:

```bash
export PRINTOPS_APP_VERSION=0.1.79
# station stack: also take the compose update (CUPS entrypoint/configs + app env)
export CUPS_ADMIN_USER=printops                     # optional, this is the default
export CUPS_ADMIN_PASSWORD='<a real password>'      # do not keep the default
docker stack deploy -c <stack file> <stack name>
docker logs printops-cups 2>&1 | grep cups-bootstrap   # account provisioned
```

The CUPS service restarts once to run the bootstrap; printing resumes with it. A
station that manages the CUPS account by hand needs nothing beyond the image bump.

---
# PrintOps App 0.1.78 & Control Plane 1.0.33

Published for `linux/amd64` from `35079f3` on 2026-12-04. Follow-up to 0.1.77 /
1.0.32: a rendered text/HTML/PDF job to a raw TCP 9100 printer registered from
network discovery failed with `NATIVE_LANGUAGE_UNKNOWN`, and every remediation
the error message suggested (`metadata.language`, `metadata.languageProbe`)
required direct database surgery — the app had no printer-metadata route and
Printer Detail was read-only.

- **New `PUT /printers/:id/metadata`** (`printer:update`): accepts only
  `language` (`zpl` / `tspl` / `escpos`, or `null` to clear) and
  `languageProbe` (boolean). Merged server-side against the stored metadata, so
  discovery-owned keys (`runnerId`, `discoveryAttributes`, …) survive; audited
  as `printer.updated` with the changed metadata keys. Fastify's schema strips
  any other field the caller sends.
- **Printer Detail gained a "native language" panel** (EN/TH): language select,
  probe opt-in switch with the `~HI` stray-text warning, dirty-gated save,
  disabled for callers without `printer:update`.
- Behaviour is otherwise unchanged: the job-time identification probe stays
  off by default and must still be opted in per printer.

**Operators unblocking a failing printer now**: open the printer in the
dashboard → Native language → pick ZPL / TSPL / ESC-POS → Save → reprint the
`FAILED` job.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.78` | `sha256:b627a9655b0dd9ac648dcb172de7cd3cf45ce3aae213d4bcb3d4546c5ec4a52c` | `sha256:47f16ecb1a6a3602667ea5156e88c7f5f003b3a1bc3b0bcd7a8eac71dca384e3` |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.33` | `sha256:777f384aef2299ee045cf51d68529a21574b10f819c46e884892be771b171a7a` | `sha256:cd96f17f86f7a2393bc657da388d5c7f6257c401d380fadffd1951779797efd7` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.33` | `sha256:8c8e71c4c1ec71483c5cbaed1f350080f0bfc87e493e92a0f800b0eb1607e868` | `sha256:fdee1ef0a16fc6c7e4e9d170fe82e7bc019b887c4c5013ec97ca8a6cf0976a11` |

Verified for this publish:

- App built from `35079f3`; `docker push` reported `0.1.78: digest: sha256:47f16ecb…`.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.78` → **PASS**
  (health/version, SPA deep links, owner/login, SQLite persistence, single worker).
- Control plane pushed with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.33`
  (`scripts/publish-control-plane-images.mjs`).
- Tests: API/web unit suites, web production build, typecheck and the full
  Playwright suite pass, including the new printer-metadata and
  printerDetailLanguage suites.

Upgrade:

```bash
export PRINTOPS_APP_VERSION=0.1.78                    # station stack
export PRINTOPS_CONTROL_PLANE_VERSION=1.0.33         # control-plane stack
docker stack deploy -c <stack file> <stack name>     # no other change needed
```

---
# PrintOps App 0.1.77 & Control Plane 1.0.32

Published for `linux/amd64` from `e5171fa` on 2026-12-03. Follow-up to 0.1.76 /
1.0.31: the DELETE journal mode was only applied on the migration path, so a
database already at the current schema version — exactly the case of a running
control plane — kept its WAL-flagged header, and other SQLite clients on the NFS
mount kept failing with `disk I/O error`.

- The journal mode is now normalised on **every** open, before the
  "already current schema" early return.
- A regression test builds a WAL-flagged database, reopens it through that path
  and asserts the exported header is not WAL (`bytes 18/19 = 1,1`).

**Upgrade is version-only:** both stacks already read their image tags from
environment variables, so no stack edit is required.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.77` | `sha256:168c60b57a957602aba9e458a33d0e25927aea7cce650cc80eff72cecf3aeab5` | `sha256:70eb9683e1960c58bdb29ba437dc4e48e48fccea016a59cfb3e2997b06a19dad` |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.32` | `sha256:18b2807a9d1bd39bcff6856c670044974e6f762c76a06ef44aca4cc98620894c` | `sha256:63e1544b686ffae4199f3d2678a0216f6ac71467e729e5ee35bf7555aef03775` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.32` | `sha256:d8a12e447a6dc5de279d9f8c6d951c83fb97f5cb3a968ef6ad0cb7d3269fa134` | `sha256:aa12bca5ffaaa0aa07e5217586aab1ca97de3028e5f6083367cdcf1c03489888` |

Verified for this publish:

- App built from `e5171fa`; `docker push` reported `0.1.77: digest: sha256:70eb9683…`.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.77` → **PASS**.
- Control plane pushed with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.32`.
- Tests: schema/lifecycle/migration suites pass, including the new
  WAL-normalisation regression.

Upgrade:

```bash
export PRINTOPS_APP_VERSION=0.1.77                    # station stack
export PRINTOPS_CONTROL_PLANE_VERSION=1.0.32         # control-plane stack
docker stack deploy -c <stack file> <stack name>     # no other change needed
```

---
# PrintOps App 0.1.76 & Control Plane 1.0.31

Published for `linux/amd64` from `bf8c345` on 2026-12-03. The control plane stores
`/data` on NFS and reported `disk I/O error`; these changes make that failure
explainable and usually survivable, in both the app image and the control-plane
`-api` image:

- **The database is no longer WAL-flagged.** sql.js keeps everything in WASM
  memory and persists by exporting the file, so WAL bought nothing — but it wrote
  a WAL flag into the persisted header, so any other client (sqlite3 CLI, a backup
  script, a monitoring agent, or a second tool on the NFS mount) needed `-wal` /
  `-shm` and failed with `disk I/O error`. The schema now uses
  `journal_mode=DELETE`, so the file stays readable by any SQLite client on any
  filesystem.
- **Transient network-filesystem faults are retried.** A snapshot write retries
  `EIO`/`ESTALE`/`EBUSY`/`EAGAIN`/`ETIMEDOUT`/`ENOTSUP`/`EINTR` up to three times
  with a short backoff, and `PRINTOPS_DB_WRITE_FAILED` now names the attempt count
  and the NFS/SMB checks to perform.
- **A writable-mount preflight runs at startup.** Before the store is opened the
  data directory is probed (write + rename + unlink). A read-only, full or stale
  mount now fails once with `PRINTOPS_DB_STORAGE_UNAVAILABLE`, naming the
  directory and errno, instead of turning into a mid-request 500.

Both release lines ship together so a station and its control plane stay on the
same storage behaviour.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.76` | `sha256:0a567db1dec3f9432a8b7d4523c6850304dc487809842dbc90cedb34b19ca192` | `sha256:2e5caf7c78cd26535b9ef9c2c2d7cd9d4b504e3cb0fd2190106cd106e8f3eb19` |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.31` | `sha256:fd585494415c36fe912bdf061ffa00367588a2b1c77c8bb887ff0f885a23e114` | `sha256:0702ea598de6671d3ec6f8fa98d9bb312e32d68c158f3637de0930ab0d111920` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.31` | `sha256:ada94c6622376fa7d324d73381557b04cf790e530cc4fb2db4e643ddeed26e18` | `sha256:322da79371e560b482260609b1aadc163e833ff8da3830c8e2921a2cb9490f69` |

Verified for this publish:

- App built from `bf8c345`; `docker push` reported `0.1.76: digest: sha256:2e5caf7c…`.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.76` →
  **PASS**.
- Control plane built and pushed with
  `node scripts/publish-control-plane-images.mjs` (`PRINTOPS_CONTROL_PLANE_VERSION=1.0.31`).
- Tests: `apps/api` typecheck plus the storage suites (18 + 7 passed, including a
  new assertion that a fresh database is DELETE-mode with header bytes 18/19 =
  1,1).

Upgrade the control plane by bumping the version it deploys:

```bash
export PRINTOPS_CONTROL_PLANE_VERSION=1.0.31
docker stack deploy -c <control-plane stack>.yml printops-control
```

**Operational advice:** SQLite on NFS is the root risk, not the message. The
scheduler rewrites the whole file and renames it; replicated mounts add stale
handles (`ESTALE`), lock semantics and latency. If the mount is only there for
durability, a node-local Docker volume (the `app_data` pattern) is both faster and
safer, and the control plane runs `replicas: 1` on a pinned node anyway.

---
# PrintOps App 0.1.75

Published for `linux/amd64` from `a8ea135` on 2026-12-02. App-only release
(Web Control stays on 1.0.30). Fixes direct raw-TCP printing of non-native
templates:

- **Direct printing now rasterises HTML/text/PDF instead of printing markup.**
  A `raw_tcp_9100` job whose payload is HTML, plain text or PDF is rendered by
  Chromium to a PDF, rasterised with `pdftoppm` at the paper profile's DPI, and
  encoded as ZPL `^GFA` (`^PQ` copies) or ESC/POS `GS v 0`. Native ZPL/TSPL/EPL/
  PCL/DPL/ESC-POS payloads are still written verbatim.
- **Language is explicit and safe.** The printer's `metadata.language` (`zpl` /
  `escpos`) is required for the raster path; an opt-in `metadata.languageProbe`
  runs the non-printing identification probe. Unreachable printers fail as
  `PRINT_TRANSPORT_FAILED`; reachable-but-unknown fail as
  `NATIVE_LANGUAGE_UNKNOWN`. TSPL raster is deliberately unsupported.
- **Hard limits:** copies must be 1–100; multi-page PDFs are refused; Chromium
  runs with a script-blocking CSP, no JavaScript, and a dead proxy (no SSRF);
  payload/HTML bytes are never written to the printer socket on failure.
- **Go runner:** rejects non-native MIME before dialling, with
  `NATIVE_PAYLOAD_REQUIRED` (`bytes_written: 0`) and a message to use the app
  local executor, a native template, CUPS, or the Windows spooler.
- Also fixes a stale CUPS PPD API test (the production media type is
  `application/ipp` since 0.1.73) and clock-dependent DatePicker unit tests.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.75` | `sha256:bfbea751d560a80889fc03abacfc3b0ab2f868b74323e70643e5aab84b11886a` | `sha256:3a9d65f69e8444db666c892e8b9f34895ebaea25e7bcc0aaeb9840e02987bb66` |

Verified for this publish:

- Build from `a8ea135`; labels report `0.1.75`.
- `docker push` reported `0.1.75: digest: sha256:3a9d65f6...` (856 B index).
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.75` ->
  **PASS**: health/version, SPA/assets/deep links, owner/login, SQLite
  persistence, runner binary, single API worker.
- Real-image raster check in this image: HTML script page and static page
  produce identical PBM hashes (CSP blocks scripts); text/plain renders; a
  sample 100x50 mm HTML label encoded to a 798x401 ZPL `^GFA`.
- Tests: adapters 20 files / 307 tests, API 849 passed / 1 skipped, web 1029,
  full `npm test` PASS.

Deploy (app stack):

```bash
export PRINTOPS_APP_VERSION=0.1.75
docker stack deploy -c infra/docker/docker-compose.swarm.yml printops
```

# PrintOps App 0.1.74

Published for `linux/amd64` from `b067d40` on 2026-11-30. App-only release
(Web Control stays on 1.0.30). Includes the operator-safety and UX-2 work:

- **Operator cancel end-to-end** — `POST /jobs/:id/cancel` (200 CANCELLED /
  202 CANCEL_REQUESTED), Job Detail dialog, 202 shown as an informational state.
- **Web Control reprint safety** — per-job outcomes on partial failure, original
  copies kept per job (>20 displayed truthfully), explicit copy-deviation
  confirmation, reprint reason starts empty and is required.
- **Paper-profile validation** — field-level errors, focus/scroll to the first
  invalid control, blocking reason rendered on the offending dynamic-field card,
  ASCII code slugging (pure-Thai names are refused rather than stored).
- **Permission-aware Templates/Webhooks** — mutating controls disabled with a
  localized reason when the role lacks the exact route permission.
- **First-print guide + error explanations** — Dashboard setup checklist and
  cause/next-step copy on every shared error surface.
- **UX-2** — collapsible persisted sidebar, unsaved-changes navigation guard,
  foldable Printers guidance and Settings readiness, and a table row/column
  alignment contract with responsive card cells.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.74` | `sha256:8f1d02dcbddff35b8cf5ed3fda38853a7098e372dc7d5cf8e06dd70fb6b424a4` | `sha256:9010a6579b94802cd0ee20bbc50e5df953eba3494eef79e7770b90182988d7b4` |

Verified for this publish:

- Build from `b067d40`; labels report `0.1.74`.
- `docker push` reported `0.1.74: digest: sha256:9010a657...` (856 B index).
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.74` ->
  **PASS**: health/version, SPA/assets/deep links, owner/login, SQLite
  persistence, runner binary, single API worker.

Deploy (app stack):

```bash
export PRINTOPS_APP_VERSION=0.1.74
docker stack deploy -c infra/docker/docker-compose.swarm.yml printops
```

# PrintOps App 0.1.73

Published for `linux/amd64` from `1da074e` on 2026-11-30. App-only release
(Web Control stays on 1.0.30). Fixes adding a CUPS queue with an uploaded PPD:

- **Root cause** — the PPD upload labelled its request body
  `application/vnd.cups-ppd`. CUPS routes a POST by Content-Type: only
  `application/ipp` reaches its IPP handler, everything else is handed to the web
  UI, which answers HTTP 200 with an HTML page or an empty body. PrintOps
  therefore reported `CUPS answered CUPS-Add-Modify-Printer with HTTP 200 but no
  IPP response body` and the driver was never installed. The request keeps its
  IPP message + appended PPD; only the media type changed back to
  `application/ipp`.
- **Verified against a real CUPS** (the `cups:epson-thermal-3.1.0` image with an
  `lpadmin` user): the same request now returns `successful-ok` and writes
  `/etc/cups/ppd/<queue>.ppd` with the uploaded Epson TM-L90 PPD
  (`tm-ba-thermal-rastertotmtr-203.ppd`, `*PPD-Adobe: "4.3"`), byte for byte.
- **Better error** — a CUPS-like server that answers without an IPP body now
  produces a message that explains the request reached the web interface and to
  check `CUPS_SERVER`, instead of blaming the PPD file.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.73` | `sha256:c752352710f23936fcbc95096c381dea449aa551f72b48246e246790d6cee34a` | `sha256:85caf0733e45a9c79a5066c2b7c56175edcbb07fdfc0ad8f9c76438491b52ae2` |

Verified for this publish:

- Build from `1da074e`; labels report `0.1.73`.
- `docker push` reported `0.1.73: digest: sha256:85caf073…` (856 B index).
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.73` →
  **PASS**.
- `packages/adapters` `src/cups` 78 passed (the PPD-upload case now asserts the
  default media type and documents why).

Deploy (queue creation for an Epson TM on the network):

```bash
export PRINTOPS_APP_VERSION=0.1.73
docker stack deploy -c infra/docker/docker-compose.swarm.yml printops
```

Then Printers → Add a printer by address → `escposack://192.168.10.192:9100`,
queue `epsonTM-L90` → Driver (PPD) → **Upload PPD file** →
`tm-ba-thermal-rastertotmtr-203.ppd` → Add printer to CUPS.

---
# PrintOps App 0.1.72

Published for `linux/amd64` from `b331503` on 2026-11-30. App-only release
(Web Control stays on 1.0.30). Fixes the deploy that looked like the app
shutting itself down on Swarm:

- **Station placement** — the stack required `node.labels.printops.station ==
  true`. On a node without that label every task is unschedulable, so a
  stop-first update stopped the running app and could not start the replacement;
  app, cups and runner all disappeared. Placement now pins the hostname the
  existing deployment already uses (`node.hostname == ${PRINTOPS_STATION_NODE}`
  with `dev-master-01` as the default) and documents the label form for fleets
  that prefer it.
- **Healthcheck budget** — 3 s timeout with a 20 s start period could mark a task
  unhealthy while a synchronous sql.js snapshot plus a busy runner blocked the
  event loop, and the orchestrator then stops the task (SIGTERM, which the app
  handles as a clean shutdown). Now 10 s timeout, 60 s start period, 6 retries,
  and `update_config.monitor: 120s` so one slow probe cannot force a rollback.
  `start_interval` was removed because older engines reject it in stack files.
- **Diagnostics** — the shutdown log line now carries the uptime the signal
  arrived at, and `/health/ready` logs a throttled reason whenever it answers
  503, so "who stopped the task" is answerable from the app log alone.
- No persistence semantics changed: crash durability still saves on every write
  (a debounce was prototyped and rejected because it broke that guarantee).

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.72` | `sha256:c21d33c985b1b2d86a2f8fbf82638b6a1cb41f862c423e9ec9401dba87a57478` | `sha256:ef7363ea9d9b6328240947802104d644803caf6d4579e195e0dd0d44b0280e5d` |

Verified for this publish:

- Build from `b331503`; labels report `0.1.72`; `HEALTHCHECK` → `/health/ready`
  with the widened budget.
- `docker push` reported `0.1.72: digest: sha256:ef7363ea…` (856 B index).
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.72` →
  **PASS**.
- `docker compose config` and `docker stack config` pass for all three stack
  files; the placement resolves to `dev-master-01` by default and follows
  `PRINTOPS_STATION_NODE` when set.
- Tests: `apps/api` typecheck plus 47 DB/CUPS cases (including the
  crash-durability test that a save-debounce prototype failed).

Deploy:

```bash
export PRINTOPS_APP_VERSION=0.1.72
# node name differs? export PRINTOPS_STATION_NODE=<node hostname>
docker stack deploy -c infra/docker/docker-compose.swarm.yml printops
docker service ps printops_app --no-trunc   # must be Running on the pinned node
```

If a task is still stuck, `docker service ps --no-trunc` prints the scheduling
error (wrong node name, unschedulable label) instead of leaving it silent.

---
# PrintOps App 0.1.71

Published for `linux/amd64` from `4a662c8` on 2026-11-30. App-only release
(Web Control stays on 1.0.30). Makes device verification real, and makes the
remaining gaps explicit in the product:

- **Real status channels** — a raw TCP printer is no longer reported online from
  a TCP connect alone. `getStatus()` queries the device's own channel with
  non-printing commands: ZPL `~HS` (paper out, paused, head/ribbon, buffer,
  temperature), ESC/POS `DLE EOT 1-4` (online bit, cover, paper end/near-end,
  cutter/unrecoverable), and SNMP v2c when the printer metadata opts in
  (`snmpHost`/`snmpCommunity`). `rawStatus` carries which channel answered, and a
  silent device says `none` instead of inventing a state.
- **Job verification** — `raw.verification` records `device-confirmed` when the
  device reported its state, `socket-only` when no channel answered, and
  `device-fault` on paper out / cover open / offline right after the write. The
  last one returns `PRINT_NOT_VERIFIABLE`, which the executor maps to UNVERIFIED
  so the job is not silently treated as printed paper and is never auto-reprinted.
- **Advice instead of a dead end** — the direct-print check and the "Print without
  CUPS" panel now show the status channel plus what to do when there is none:
  enable SNMP v2c on the printer and set `snmpHost`/`snmpCommunity` in PrintOps,
  or add the device through CUPS to read the spooler state. `VERIFIED`,
  `ENABLE_SNMP`, `USE_CUPS` and `NOT_APPLICABLE` are rendered in EN/TH, so a
  missing channel reads as "a step is missing", not as a product bug.
- Domain port `getStatus(connectionUri, metadata?)` gained optional printer
  metadata (additive; all adapters stay compatible) so SNMP hints and the
  declared language reach the adapter.
- `docs/operations/direct-printing-without-cups.md` documents what each channel
  proves and the exact operator steps when none exists.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.71` | `sha256:1910656ddb172ef2802b910c4d0f9b2c8fc4083e9c47d8dbb132581105a98c5d` | `sha256:ed109ba6a4a2688b7e4a82f858a3f7ee0075f9b588b2ec2daf491fb5626a78f0` |

Verified for this publish:

- Build from `4a662c8`; labels report `0.1.71`; `HEALTHCHECK` → `/health/ready`.
- `docker push` reported `0.1.71: digest: sha256:ed109ba6…` (856 B index).
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.71` →
  **PASS**: health/version, SPA/assets/deep links, owner/login, SQLite
  persistence, runner binary, single API worker.
- Test suites: `packages/adapters` 237 passed (13 status-channel cases against
  fake `~HS` / `DLE EOT` servers incl. paper-out, head-open, cover-open, silent,
  closed port and an SNMP mock; 8 adapter verification cases), `apps/api`
  targeted 41 passed (direct-check channel/advice, `GET /printers/:id/status`
  carrying `rawStatus`, plus the previously flaky
  `local-worker-rehydration` passing in isolation), `apps/web` 875 passed.

Not re-run for this publish (no change in those areas): full `apps/api` suite,
CUPS 20/20 E2E, Playwright, the Go suites and the Windows installers.

Deploy:

```bash
export PRINTOPS_APP_VERSION=0.1.71
docker stack deploy -c infra/docker/docker-compose.swarm.yml printops
```

Then: Printers → **Print without CUPS** → check `192.168.10.192`; the verdict now
states whether status verification is available and, if not, the exact setting to
add.

---
# PrintOps App 0.1.70

Published for `linux/amd64` from `23e4ce7` on 2026-11-30. App-only release
(Web Control stays on 1.0.30). Answers "which printers do not need CUPS, and how
do I check this one?" inside the product:

- **"Print without CUPS" panel** (Printers page) — a bilingual, device-class
  guide: direct printing works for label printers speaking ZPL (Zebra,
  SATO/GoDEX in ZPL mode, TSC in ZPL mode) and TSPL (TSC, GPrinter, POSTEK,
  Argox, HPRT, Xprinter) plus ESC/POS receipt printers (Epson TM, Star, Bixolon,
  Citizen, Xprinter, Rongta); a CUPS queue is still required for PPD-driven
  office laser/MFP devices, USB-attached printers, IPP-only devices (the IPP
  adapter is still a stub) and any job that prints PDF/HTML.
- **In-app check** — `POST /printers/direct-check` (`printer:read`, works on a
  station without any CUPS adapter) probes the address and identifies the device
  with **non-printing queries only**: ZPL `~HI` and ESC/POS `ESC @ + GS I`. It
  reports reachability, detected language, model (when the device answers),
  the evidence, whether 631 answers IPP, and a verdict: `DIRECT` (9100 accepted →
  no CUPS needed), `CUPS_OR_IPP` (only IPP answered), `UNREACHABLE`. A `DIRECT`
  verdict offers "Use this address", which opens the add form with
  `socket://<host>:9100` and a queue name prefilled.
- **Docs** — `docs/operations/direct-printing-without-cups.md` carries the
  class/brand table, the current transport status, the verdict rules, API
  examples and the physical-verification limitation (raw TCP confirms
  `raw-tcp-socket-delivery` only; enable SNMP where device confirmation is
  required).

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.70` | `sha256:db04a20ce855e2172d80ae1477da1e7021064a9672daffdf401f4c745beb6eed` | `sha256:13deadbfb1877883151d872c47ec0c1797e88dcc1c46686d4dcb089561cb8490` |

Verified for this publish:

- Build from `23e4ce7`; labels report `0.1.70`; `HEALTHCHECK` → `/health/ready`;
  `USER printops`; `STOPSIGNAL SIGTERM`.
- `docker buildx imagetools inspect` returns the digests above; `docker push`
  reported `0.1.70: digest: sha256:13deadbf…` (856 B index).
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.70` →
  **PASS**: health/version, SPA/assets/deep links, owner/login, SQLite
  persistence, runner binary, single API worker.
- Test suites: `packages/adapters` 93 passed in `src/raw-tcp-9100` + `src/cups`
  (8 probe cases incl. the no-printing guarantee against fake ZPL/ESC-POS/silent
  servers), `apps/api` 37 passed in `printer-cups-server.test.ts` (6 new
  direct-check cases: shape, port passthrough, IPv6, invalid/URI host, station
  without CUPS, permissions), `apps/web` 874 passed (4 jsdom cases for the panel,
  the DIRECT verdict, the prefilled address switch and the no-action verdict).

Not re-run for this publish (no change in those areas): full `apps/api` suite,
CUPS 20/20 E2E, Playwright, the Go suites and the Windows installers.

Deploy:

```bash
export PRINTOPS_APP_VERSION=0.1.70
docker stack deploy -c infra/docker/docker-compose.swarm.yml printops
```

Then: Printers → **Print without CUPS** → enter `192.168.10.192` → **Check** →
`DIRECT` → **Use this address**.

---
# PrintOps App 0.1.69

Published for `linux/amd64` from `c7c959e` on 2026-11-30. App-only release
(Web Control stays on 1.0.30). Removes the dead end an operator hit when typing
a single printer address into the CUPS scan field:

- **Scan recognises raw TCP 9100 printers** — the "Ip range or CIDR" search only
  probes IPP (port 631), so a label/receipt printer that speaks ZPL/TSPL/ESC-POS
  could only ever answer "No IPP printer answered in that range". The probe now
  also opens a plain TCP connection to the host's 9100 port (bounded 1200 ms,
  never turns into a probe error) and `POST /printers/cups-scan` reports
  `rawTcpCandidates: [{ host, deviceUri, port }]` alongside the existing
  `devices` / `failures`.
- **One-click path from the result** — when nothing answered IPP but a host
  accepted a connection on 9100, the dialog lists it with a "Use as TCP 9100
  printer" button that switches to the address form with
  `socket://<host>:9100` and a queue name (`tcp_192_168_10_192_9100`) prefilled.
  The PPD can then be picked from the CUPS list or uploaded as a file (0.1.68).
  The old message stays for the true-negative case. EN/TH strings added.
- Carries 0.1.68 unchanged: PPD upload, Thai readiness strings, raw TCP 9100
  printing, supervisor-safe shutdown and DB-aware `/health/ready`, runner
  startup retry, dual-mode (Compose + Swarm) stack files.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.69` | `sha256:7e301110b5841db07653e6c305e7a6cb9c9323ddb57326e46be3332b29b37c46` | `sha256:6672984b015484ad0ba450b496aa6e49384b32f77ea9a4729fd52326c8734ae3` |

Verified for this publish:

- Build from `c7c959e` with
  `--build-arg APP_VERSION=0.1.69 --build-arg SOURCE_REVISION=c7c959e…`; labels
  report `0.1.69`; `HEALTHCHECK` → `/health/ready`; `USER printops`;
  `STOPSIGNAL SIGTERM`.
- `docker buildx imagetools inspect` returns the digests above; `docker push`
  reported `0.1.69: digest: sha256:6672984b…` (856 B index).
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.69` →
  **PASS**: health/version, SPA/assets/deep links, owner/login, SQLite
  persistence, runner binary, single API worker.
- Test suites: `packages/adapters` 78 passed in `src/cups` (raw-TCP probe against
  a real local listener, reachable and closed port), `apps/api` targeted 47
  passed (two scan cases: raw-only host, IPP host still listed beside a raw
  candidate), `apps/web` 870 passed (button switches mode, prefills URI/queue,
  no re-scan).

Not re-run for this publish (no change in those areas): full `apps/api` suite,
CUPS 20/20 E2E, Playwright, the Go suites and the Windows installers.

Deploy:

```bash
export PRINTOPS_APP_VERSION=0.1.69
docker stack deploy -c infra/docker/docker-compose.swarm.yml printops
```

Then: Printers → add a CUPS printer → scan `192.168.10.192` → press
**Use as TCP 9100 printer** (or enter `socket://192.168.10.192:9100` directly in
the address mode) and choose/upload the PPD.

---
# PrintOps App 0.1.68

Published for `linux/amd64` from `6afc97c` on 2026-11-30. App-only release
(Web Control stays on 1.0.30). Adds the missing piece of the "add a printer to
CUPS" flow, on top of everything published in 0.1.67:

- **Upload a PPD when adding a CUPS printer** — the add-printer dialog's
  Driver (PPD) section now offers "Upload PPD file" next to the scheduler's own
  driver list. `POST /printers/cups-queues` accepts
  `ppdFile: { fileName, contentBase64 }` (wins over `ppdName`); the API
  validates it before touching the device or CUPS (≤ 2 MiB, `*PPD-Adobe:`
  within the first 4 KiB, `.ppd` basename, ≤ 128 chars, canonical base64) and
  answers `422 CUPS_PPD_INVALID` with guidance otherwise. The driver is
  installed through `CUPS-Add-Modify-Printer` with the PPD bytes appended to the
  IPP message and `Content-Type: application/vnd.cups-ppd`, so no shared
  filesystem between the app container and the CUPS container is required.
  The route's body limit is 4 MiB because a 2 MiB PPD is ~2.8 MB of base64.
- **Thai readiness strings** — the database readiness sentences introduced in
  0.1.67 now have their `th` mappings, so the readiness page is fully bilingual
  again.
- Carries 0.1.67 unchanged: supervisor-safe SIGTERM drain, DB-aware
  `/health/ready`, background-save hardening, runner startup retry, working raw
  TCP 9100 printing, dual-mode (Compose + Swarm) stack files with list-form
  `depends_on`.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.68` | `sha256:9cde057e441cc1ee841acafa72073ca1075f5d31179013bfca22e3d996b8804e` | `sha256:c72c72c7ed7c44f64dc20f60a17e22c249cfcfba4c26a14166f69be579486e41` |

Verified for this publish:

- Build from `6afc97c` with
  `--build-arg APP_VERSION=0.1.68 --build-arg SOURCE_REVISION=6afc97c…`; labels
  report `0.1.68`, `HEALTHCHECK` uses `/health/ready`, `USER printops`,
  `STOPSIGNAL SIGTERM`.
- `docker buildx imagetools inspect` returns the digests above;
  `docker push` reported `0.1.68: digest: sha256:c72c72c7…` (856 B index).
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.68` →
  **PASS**: health/version, SPA/assets/deep links, owner/login, SQLite
  persistence, runner binary, single API worker.
- Test suites: `packages/adapters` 205 passed (PPD-upload request shape: bytes
  after the end-of-attributes tag, `application/vnd.cups-ppd`, sanitised
  `ppd-name`), `apps/api` 831 passed / 1 skipped (5 route cases incl. corrupt
  base64 and oversize → 422, 5 service rejections, end-to-end to the adapter),
  `apps/web` 869 passed (4 jsdom dialog tests: exact base64 payload, 2 MiB
  limit, non-`.ppd` rejection, server-PPD clears the upload).

Not re-run for this publish (no change in those areas): CUPS 20/20 E2E, the
Playwright suite, the Go suites, and the Windows desktop installers — no new
MSI/NSIS is produced by this release, so the 0.1.66 installer hashes remain the
desktop reference.

Deploy:

```bash
export PRINTOPS_APP_VERSION=0.1.68
docker stack deploy -c infra/docker/docker-compose.swarm.yml printops
curl -s http://127.0.0.1:8081/health/ready   # 200 + database.ok=true
```

Then: Printers → add a CUPS printer → Driver (PPD) → **Upload PPD file**.

---
# PrintOps App 0.1.67

Published for `linux/amd64` from `90f9fe7` on 2026-11-30. App-only release
(Web Control stays on 1.0.30). Makes a Swarm/Compose station behave under a
supervisor, and makes a discovered network printer actually printable:

- **Supervisor-safe shutdown** — `server.ts` owns SIGTERM ordering: stop
  listening (`app.close()`), let in-flight requests finish against a live store,
  `beginShutdown()` (503 instead of 500), `closeDatabase()`, `exit 0`, capped by
  `PRINTOPS_SHUTDOWN_TIMEOUT_MS` (20 s). This removes the window where a replaced
  task kept answering with a closed database (`HTTP 500 disk I/O error`,
  `SQLite not initialised`).
- **DB-aware health** — new unauthenticated `GET /health/ready`
  (`/api/health/ready`) probes SQLite with `SELECT 1` and returns 503 while
  closing/closed/broken; the image `HEALTHCHECK` targets it, so an unusable task
  is replaced instead of staying green. Readiness degrades instead of throwing
  and returns 503 only when the store is unusable.
- **Resilience** — a background save failure (EIO/ENOSPC/EROFS) is recorded as
  `lastSaveError` and no longer kills the process; `export()` moved inside the
  write wrapper; `server.ts` logs and exits 1 when `buildApp()` cannot open the
  store.
- **Runner startup retry** — the Go runner no longer exits when the API is not
  listening yet: login + registration retry with exponential backoff (1 s → 5 s)
  for up to two minutes, retrying only transient failures (connection refused,
  timeout, 5xx/408/429). A rejected credential still fails fast. This removes the
  Swarm cold-start crash loop (`dev login: ... connection refused`).
- **Raw TCP 9100 printing works** — `RawTcp9100Adapter` was never registered and
  was a throwing stub, so a discovered `raw_tcp_9100` printer failed every test
  print with `No adapter registered for protocol: raw_tcp_9100`. It is now
  registered and implemented (connect/write timeouts, rendered-payload or native
  base64 delivery, `raw-tcp-socket-delivery` evidence, `PRINT_NOT_VERIFIABLE` on
  a mid-write drop, reachability-based status). The test page is written in the
  printer's language (ZPL default, TSPL for TSC/Gprinter-style, ESC/POS for
  Epson TM/receipt), and a PDF/HTML document with no rendered payload is refused
  with `PAYLOAD_MISSING` instead of being dumped raw onto port 9100. The registry
  normalises protocol spellings (`raw-tcp-9100` / `raw_tcp_9100` / `rawtcp` /
  `tcp` / `socket://…`).
- **Stack files deploy in both modes** — `docker compose` and
  `docker stack deploy` from the same file: `replicas: 1`, node-label placement,
  `update_config.order: stop-first`, service-level `stop_grace_period: 30s`,
  stable aliases `printops-app`/`printops-cups`/`printops-runner`, explicit
  `DB_MODE`/`PRINTOPS_DB_PATH`. `depends_on` uses the list form everywhere
  (Portainer's parser rejects the mapping form), the stack network declares no
  driver (Swarm → overlay, Compose → bridge) and fixed `container_name`s are
  gone. New `infra/docker/docker-compose.swarm.yml` for the app+runner+cups
  station; runbook in `docs/operations/deploy-swarm.md`.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.67` | `sha256:27e072b4ed72ad8d48e62b60056cad9c3250a979703c6c76cf5015a3889a009e` | `sha256:e7c3848ff2c2e327321fde5496a23c2553adc2ab3ddd1067a375037193664133` |

Verified for this publish:

- Build from `90f9fe7` with
  `--build-arg APP_VERSION=0.1.67 --build-arg SOURCE_REVISION=90f9fe778ed0bd72b7f034e6ae1dfa92783f8839`;
  labels report `0.1.67` / `90f9fe7`; `HEALTHCHECK` uses `/health/ready`;
  `USER printops`, `STOPSIGNAL SIGTERM`.
- `docker buildx imagetools inspect` returns the manifests above and `docker
  push` reported `0.1.67: digest: sha256:e7c3848f…` (856 B index).
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.67` →
  **PASS**: health/version, SPA/assets/deep links, owner/login, SQLite
  persistence, runner binary, single API worker.
- Runtime checks on the built image: `/health/ready` → 200 with
  `database.state=ready`, `schemaVersion=11`; admin login → 200; `docker stop`
  → 0.5 s, exit code 0, logs `[server] SIGTERM received; draining` →
  `[server] shutdown complete`; `docker compose up` of the station stack brings
  app + cups + runner up with the runner logging one
  `startup: API is not ready yet; retrying` line and then connecting — no
  restart.
- Test suites: `packages/adapters` 202 passed (7 new raw-TCP cases against a real
  local TCP collector, 3 registry alias cases), `apps/api` 824 passed / 1 skipped
  (includes the shutdown/`/health/ready` lifecycle suite), Go runner
  `go test ./...` passed (startup retry + `IsRetryable` coverage),
  `npm run test:release-verifier` 31 passed / 1 skipped.

Not re-run for this publish (no change in those areas): CUPS 20/20 E2E, the
`apps/web` unit/Playwright suites, and the Windows desktop installers — no new
MSI/NSIS is produced by this release, so the 0.1.66 installer hashes below stay
the reference for the desktop channel.

Deploy:

```bash
export PRINTOPS_APP_VERSION=0.1.67
docker stack deploy -c infra/docker/docker-compose.swarm.yml printops
# or: docker service update --image registry.pg.xenex.io/printops-app:0.1.67 printops_app
curl -s http://127.0.0.1:8081/health/ready   # 200 + database.ok=true
```

---

# PrintOps App 0.1.66

Published for `linux/amd64` from `3e85070` on 2026-11-27. App-only release
(Web Control stays on 1.0.30). Fixes the CUPS administrator-account failure
operators hit when adding a printer (`403 CUPS_ADMIN_REQUIRED`, "CUPS needs
administrator credentials … HTTP 401") and keeps the 0.1.65 task-tabbed dialog:

- **Verify the CUPS account when it is saved** — `PUT /printers/cups-admin` now
  proves the account against CUPS' @SYSTEM-protected
  `/admin/conf/cupsd.conf` (side-effect-free Basic-auth probe over TCP or the
  local CUPS socket). A rejected account answers `403 CUPS_ADMIN_REQUIRED` with
  lpadmin guidance and is **not saved**; a temporarily unreachable scheduler
  still saves it as `verified: false` so offline setup keeps working.
- **Actionable UI** — when adding a printer fails with that code, the dialog
  explains that the user must exist on the CUPS host and belong to `lpadmin`,
  and offers a direct **Go to connection settings** action instead of a bare
  error. EN/TH copy updated.
- Carries 0.1.65 unchanged: task-tabbed CUPS dialog, in-app queue creation with
  PPD selection, empty-queue connectivity fix, localized calendar picker.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.66` | `sha256:dd2d13d6395172b20637cd4a57f4ee14e9dbf87120401ed8059cc7389d0fda26` | `sha256:e4f0dbba86e15293c9197890c052b6984c2cd1f80097956a3c8213f4e466bc6e` |

Verified for this publish:

- Build from a pristine worktree of `3e85070` with
  `--build-arg APP_VERSION=0.1.66 --build-arg SOURCE_REVISION=3e85070ccf651705e04d833f74d9dab02771128e`;
  the in-image gate printed
  `Compiled CUPS integration check passed: adapter contract and route build match.`
- `docker buildx imagetools inspect` returns the digests above; `docker pull`
  confirms the tag resolves to the same index digest; labels report 0.1.66 /
  `3e85070`.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.66` →
  PASS: health/version, SPA/assets/deep links, owner/login, SQLite persistence,
  runner binary, single API worker.
- `node scripts/cups-integration-check.mjs --image registry.pg.xenex.io/printops-app:0.1.66`
  → **20/20 PASS** against a real CUPS with zero queues, including: a wrong
  administrator password is rejected with `403 CUPS_ADMIN_REQUIRED` before any
  queue work; a valid account is verified (`verified: true`); Epson TM queue
  creation with vendor PPD + `escposack://` (201, confirmed on the CUPS side);
  raw default for socket devices; unsafe PPD rejection; unreachable/DNS
  separation; server persistence.
- Test suites: `packages/adapters` 192 passed (new real-HTTP credential probe),
  `apps/api` 818 passed (save/refuse/offline cases), `apps/web` unit 865
  passed, CUPS Playwright spec 9/9 (including the rejected-account guidance),
  full Playwright 189 passed / 75 skipped with one `settings-linux` timeout that
  passes in isolation (flaky under full-suite load).
- Version consistency: `0.1.66` across root/API/web/desktop/Cargo/Tauri and the
  Compose/env-default app image tags. Web Control version remains `1.0.30`.

Desktop installers (`npm run desktop:bundle` from `3e85070`, Tauri v2, signed
stable OTA envelope; `release:verify --post-bundle` passed and confirmed each
installer contains the current resource build):

| Installer | Size | SHA-256 |
| --- | --- | --- |
| `PrintOps_0.1.66_x64_en-US.msi` | 48,783,360 B | `c396d2f1e4d86086a092709dc6392bfcad8cde4bf36cd16fb5aba4d5c17f8684` |
| `PrintOps_0.1.66_x64-setup.exe` (NSIS) | 37,566,779 B | `9a53ef5ccb39e29c3995a8c369b059dc7e19039c9d115e3fbb5ea4cabdae7d01` |

`artifacts/prod-01/release-manifest.json` records the bundle checks and
`artifacts/prod-01/ota-manifest.json` the signed stable envelope (schema v11).
The OTA manifest has not been uploaded to a release host.

Deploy using `PRINTOPS_APP_VERSION=0.1.66`
(`docker service update --image registry.pg.xenex.io/printops-app:0.1.66 <app-service>`).
Rollback: redeploy `0.1.65` — no schema, data or network change is involved.
The CUPS host must still have a user in its administrator group (`lpadmin`);
this release only makes a rejected account impossible to save silently and
points the operator at the fix.
Services have not been redeployed by this publish.

# PrintOps App 0.1.65

Published for `linux/amd64` from `173b979` on 2026-11-27. App-only release
(Web Control stays on 1.0.30). Simplifies the CUPS printer dialog that shipped
in 0.1.63/0.1.64; printing, discovery and queue provisioning are unchanged:

- **Task-tabbed CUPS dialog** — the single long form is now three task tabs built
  from existing primitives: **Add printer** (primary), **Existing queues** and
  **Connection**. A status strip shows the saved CUPS server and administrator
  account with one Edit action.
- **Clear starting point** — the dialog opens on **Connection** while either
  setting is missing; the Add tab explains what is missing and links straight to
  it, then saving both settings returns to the primary task. The add form shows a
  single method (network search or explicit address) with one full-width primary
  action and a next-step hint under the disabled Search button.
- **Readable copy** — shorter EN/TH titles, body-size guidance in fieldset
  descriptions, and explicit Epson TM guidance (`escposack://IP:9100`). Two
  obsolete string keys were removed; EN/TH parity is enforced by the i18n test.
- Carries the 0.1.63/0.1.64 CUPS features and fixes unchanged (in-app queue
  creation with PPD selection, empty-queue connectivity fix, admin-credential
  fix, localized calendar picker).

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.65` | `sha256:05addc1e14910c79db73335b40c9af75de44c8352051e7aed80f6f530512b403` | `sha256:698b6f84379877868433fa2982eb6211738105d1fb54e02a8b5d0058a05b7cbf` |

Verified for this publish:

- Build from a pristine worktree of `173b979` with
  `--build-arg APP_VERSION=0.1.65 --build-arg SOURCE_REVISION=173b9790499c702aa84f0ee9fbfa2688cc0f802f`;
  the in-image gate printed
  `Compiled CUPS integration check passed: adapter contract and route build match.`
- `docker buildx imagetools inspect` returns the digests above; `docker pull`
  confirms the tag resolves to the same index digest; labels report 0.1.65 /
  `173b979`.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.65` →
  PASS: health/version, SPA/assets/deep links, owner/login, SQLite persistence,
  runner binary, single API worker.
- `node scripts/cups-integration-check.mjs --image registry.pg.xenex.io/printops-app:0.1.65`
  → 18/18 PASS against a real CUPS with zero queues, including Epson TM queue
  creation from the app (201, verified on the CUPS side), raw default for socket
  devices, unsafe PPD rejection, unreachable/DNS separation and server
  persistence.
- Test suites: `apps/web` unit 865 passed; CUPS Playwright spec 8/8 (EN/TH at
  1440/1024/390 plus network search and add-by-address); full Playwright 188
  passed, 75 intentionally skipped, one `settings-linux` timeout that passes in
  isolation; `packages/adapters` 189 passed; `apps/api` 815 passed with one
  pre-existing 5s-timeout flake (`local-worker-rehydration`).
- Version consistency: `0.1.65` across root/API/web/desktop/Cargo/Tauri and the
  Compose/env-default app image tags. Web Control version remains `1.0.30`.

Desktop installers (`npm run desktop:bundle` from `173b979`, Tauri v2, signed
stable OTA envelope; `release:verify --post-bundle` passed and confirmed each
installer contains the current resource build):

| Installer | Size | SHA-256 |
| --- | --- | --- |
| `PrintOps_0.1.65_x64_en-US.msi` | 48,771,072 B | `467f88b8855465bd3e0971746558ab43f317e21ec1d0fe88bf66a672a263e12f` |
| `PrintOps_0.1.65_x64-setup.exe` (NSIS) | 37,564,624 B | `9aec013758b881fdf33e26bf1f25958599fd0ea0620b0c2d56a38d1164bea927` |

`artifacts/prod-01/release-manifest.json` records the bundle checks and
`artifacts/prod-01/ota-manifest.json` the signed stable envelope (schema v11).
The OTA manifest has not been uploaded to a release host.

Deploy using `PRINTOPS_APP_VERSION=0.1.65`
(`docker service update --image registry.pg.xenex.io/printops-app:0.1.65 <app-service>`).
Rollback: redeploy `0.1.64` — no schema, data or network change is involved.
Services have not been redeployed by this publish.

# PrintOps App 0.1.64

Published for `linux/amd64` from `6eafa25` on 2026-11-27. App-only release
(Web Control stays on 1.0.30). Adds the localized calendar date picker on the
job queue pages; the 0.1.63 in-app CUPS printer creation and admin-credential
fix are included unchanged:

- **Localized calendar date picker** (`f0e7089`) — the job-queue date inputs on
  PrintOps (`/jobs`) and Web Control (`/control/jobs`) now open a Thai/English
  aware calendar (`DatePicker` primitive + `datePickerModel`) instead of raw
  text/native date fields, with keyboard navigation, range/clear behaviour and
  responsive layout on 1440/1024/390px.
- Carries 0.1.63: **add a printer to CUPS from the Printers page** (device URI,
  driver/PPD search, Epson TM via vendor PPD + `escposack://`, raw default for
  byte-stream devices, unsafe PPD rejected) and the per-request CUPS
  administrator credential validation fix.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.64` | `sha256:2f68167bb7cf5f2ae6f730dac1e4c7e41b4ba61e5d9281017012e546304e4b93` | `sha256:003f69d5610322daea27541186da4de5d2be1bd1102e69cbc2c64a2a62ef0ac6` |

Verified for this publish:

- Build from a pristine worktree of `6eafa25` with
  `--build-arg APP_VERSION=0.1.64 --build-arg SOURCE_REVISION=6eafa2569b4f98d5f581b5e3ccc5abd2607e8c5f`;
  the in-image gate printed
  `Compiled CUPS integration check passed: adapter contract and route build match.`
- `docker buildx imagetools inspect` returns the digests above; `docker pull`
  confirms the tag resolves to the same index digest.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.64` →
  PASS: health/version, SPA/assets/deep links, owner/login, SQLite persistence,
  runner binary, single API worker.
- `node scripts/cups-integration-check.mjs --image registry.pg.xenex.io/printops-app:0.1.64`
  → 18/18 PASS against a real CUPS with zero queues, including Epson TM queue
  creation from the app (`ppdName` + `escposack://`, HTTP 201 verified on the
  CUPS side), raw default for socket devices, and rejection of unsafe PPD names.
- Test suites: `apps/web` unit 865 passed; **full Playwright 189 passed,
  75 skipped, 0 failed** against a web build of this commit; `packages/adapters`
  189 passed; `apps/api` 815 passed with one pre-existing 5s-timeout flake
  (`local-worker-rehydration`, passes in isolation).
- Version consistency: `0.1.64` across root/API/web/desktop/Cargo/Tauri and the
  Compose/env-default app image tags. Web Control version remains `1.0.30`.

Deploy using `PRINTOPS_APP_VERSION=0.1.64`
(`docker service update --image registry.pg.xenex.io/printops-app:0.1.64 <app-service>`).
Rollback: redeploy `0.1.63` — no schema, data or network change is involved.
Services have not been redeployed by this publish.

Desktop installers (`npm run desktop:bundle` from `77720d7`, Tauri v2, signed
stable OTA envelope; `release:verify --post-bundle` passed and confirmed each
installer contains the current resource build):

| Installer | Size | SHA-256 |
| --- | --- | --- |
| `PrintOps_0.1.64_x64_en-US.msi` | 48,775,168 B | `47071fa7ed433436de0531156c4c47b749cd5dd3b9f87bc0fe9324983370e584` |
| `PrintOps_0.1.64_x64-setup.exe` (NSIS) | 37,565,262 B | `4baa731e9069c9d600a9528db4040c08a02ce1d226d0c4a504b4df839e449b13` |

`artifacts/prod-01/release-manifest.json` records the bundle checks and
`artifacts/prod-01/ota-manifest.json` the signed stable envelope (schema v11).
The OTA manifest has not been uploaded to a release host.

# PrintOps App 0.1.63

Published for `linux/amd64` from `0773108` on 2026-11-27. App-only release
(Web Control stays on 1.0.30). Adds the in-app CUPS printer creation flow and
fixes the per-request CUPS administrator credential handling:

- **Add a printer to CUPS from the Printers page** — new "Add a printer by
  address" section takes a device URI (`escposack://IP:9100`, `socket://`,
  `ipp://`, `ipps://`), a queue name and a driver (Automatic, Raw, IPP
  Everywhere, or any PPD installed on the CUPS server via the new
  `GET /printers/cups-ppds` driver search). PrintOps creates the queue, resumes
  it, accepts jobs, reads readiness and registers the printer in one call — no
  `lpadmin` and no CUPS web UI.
- **Epson TM queues** — `ppdName` is passed through CUPS-Add-Modify-Printer, so
  the vendor PPD (`EPSON/tm-ba-thermal-rastertotmtr-203.ppd`) works with the
  `escposack://` backend. Omitted drivers default to IPP Everywhere for
  `ipp/ipps` and a raw queue for `socket/escposack/lpd/usb`. Unsafe PPD names
  are rejected with `400 VALIDATION_ERROR` before CUPS is contacted.
- **CUPS administrator account fix** — per-request `adminUser/adminPassword`
  were validated with the wrong field names, so a queue was created in CUPS but
  the API answered 400 before saving the account. The validator now receives
  `user/password` explicitly.
- **CUPS admin channel** — a 401 HTML login page is reported as
  `CUPS_ADMIN_REQUIRED` instead of an IPP parse error, and `lpinfo -m` supplies
  the scheduler's driver list (cached for 60s).

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.63` | `sha256:c4c2a53adfb4264432f4ead78988183b9876e8bca77a7096cba8ef1dcf5fb1d6` | `sha256:ca6603cc158a1cafc08bf0311e4b13cf676152578d28666833e9310d399c9596` |

Verified for this publish:

- Build: `docker build -f infra/docker/Dockerfile.app --build-arg
  APP_VERSION=0.1.63 --build-arg SOURCE_REVISION=07731081ef459950d448e501eb10ce2102d4771c`
  from a pristine worktree of `0773108`; the in-image gate printed
  `Compiled CUPS integration check passed: adapter contract and route build match.`
- `docker buildx imagetools inspect registry.pg.xenex.io/printops-app:0.1.63`
  returns the digests above (attestation manifest attached to the index);
  `docker pull` confirms the tag resolves to the same index digest.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.63` →
  PASS: health/version, SPA/assets/deep links, owner/login, SQLite persistence,
  runner binary, single API worker.
- `node scripts/cups-integration-check.mjs --image registry.pg.xenex.io/printops-app:0.1.63`
  → 18/18 PASS against a real CUPS container with zero queues, including:
  PUT server 200, `cups-queues` `[]`, Epson TM driver listed,
  `POST /printers/cups-queues` creates `epsonTM-L100` with
  `escposack://192.168.10.164:9100` + vendor PPD (201, verified on the CUPS
  side), a socket device defaults to a raw queue, an unsafe PPD name is rejected
  before CUPS, unreachable → 422 `CUPS_UNREACHABLE`, DNS → 422
  `CUPS_DNS_FAILED`, rejected servers are not saved.
- Test suites: `packages/adapters` 189 passed, `apps/api` 815 passed with one
  pre-existing 5s-timeout flake (`local-worker-rehydration` passes in
  isolation), `apps/web` unit 865 passed, Playwright `cups-printers` 8/8.
- Version consistency: `0.1.63` across root/API/web/desktop/Cargo/Tauri and the
  Compose/env-default app image tags. Web Control version remains `1.0.30`.

Deploy using `PRINTOPS_APP_VERSION=0.1.63`
(`docker service update --image registry.pg.xenex.io/printops-app:0.1.63 <app-service>`).
Rollback: redeploy `0.1.62` — no schema, data or network change is involved.
Services have not been redeployed by this publish, and the desktop bundle has
not been rebuilt for 0.1.63 (installers remain the 0.1.62 builds). The
uncommitted web WIP in the working tree is not part of this image.

# PrintOps App 0.1.62

Published for `linux/amd64` from `26b9327` on 2026-11-27. App-only release
(Web Control stays on 1.0.30). Carries the CUPS connectivity fix from
`81453f0` plus its tests and image build gate:

- **Empty CUPS is connected, not unreachable**: `PUT /printers/cups-server`
  validates the scheduler with an IPP root probe (no printer queue required)
  and `lpstat -r`, so a reachable CUPS with zero queues saves successfully
  instead of returning `422 CUPS_UNREACHABLE`.
- **Queue enumeration returns `[]`**: `lpstat -p` / `-v` exit code 1 with
  `No destinations added.` is the successful empty result, so
  `GET /printers/cups-queues` returns an empty array and the operator can
  discover and add the first printer.
- **Typed CUPS failures + diagnostics**: DNS, unreachable, timeout, auth,
  permission, scheduler unavailable, missing/not-executable client and
  unexpected internal errors now have separate API codes/statuses and
  structured, secret-free diagnostics; the original exception is logged
  instead of being swallowed.
- **Runtime + build contract checks**: routes refuse an adapter build missing
  the CUPS control methods (`CUPS_ADAPTER_CONTRACT_MISMATCH`), and
  `infra/docker/Dockerfile.app` fails the build when the compiled adapter and
  route disagree.

| Image | Verified registry digest (`linux/amd64`) | OCI index digest |
| --- | --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.62` | `sha256:f290bb33145b0293bbdce8b3f0d3cdce7d21617091e5492df44544a844b204fd` | `sha256:94a7be102075ff915e8fa47cfbf7994687d60e248fe22ebe7d3e83c69ed1b270` |

Verified for this publish:

- Build: `docker build -f infra/docker/Dockerfile.app --build-arg
  APP_VERSION=0.1.62 --build-arg SOURCE_REVISION=26b9327ace49c78f082e93281be83e2adf553eb9`
  from a pristine worktree of `26b9327`; the in-image gate printed
  `Compiled CUPS integration check passed: adapter contract and route build match.`
- `docker buildx imagetools inspect registry.pg.xenex.io/printops-app:0.1.62`
  returns the digests above; the `linux/amd64` manifest is
  `sha256:f290bb33…` and an attestation manifest is attached to the index.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.62` →
  PASS: health/version `0.1.62`, SPA/assets/deep links, owner/login, SQLite
  persistence, runner binary, single API worker.
- `node scripts/cups-integration-check.mjs --image registry.pg.xenex.io/printops-app:0.1.62`
  → 12/12 PASS against a real CUPS container with zero queues: PUT `200`,
  `cups-queues` `[]`, server persisted, existing queue listed, unreachable
  endpoint `422 CUPS_UNREACHABLE`, DNS failure `422 CUPS_DNS_FAILED`, rejected
  server not saved, image contract intact.
- Test suites: `packages/adapters` 183 passed (21 new), `apps/api` 803 passed
  / 1 skipped (16 new), release verifier 31 passed / 1 skipped.
- Version consistency: `0.1.62` across root/API/web/desktop/Cargo/Tauri and the
  Compose/env-default app image tags. Web Control version remains `1.0.30`.

Desktop installers (`npm run desktop:bundle` from `2f5c7f8`, Tauri v2, signed
stable OTA envelope; `release:verify --post-bundle` passed and confirmed each
installer contains the current resource build):

| Installer | Size | SHA-256 |
| --- | --- | --- |
| `PrintOps_0.1.62_x64_en-US.msi` | 48,762,880 B | `fe7da74ba856911e8aea31dc8093f8c1521f4b4f1de2159688df5fe635470475` |
| `PrintOps_0.1.62_x64-setup.exe` (NSIS) | 37,562,286 B | `41a281a856a924afa44183f40e4eefc5ce0c3675fb99b68271e232f9d4e13fa7` |

`artifacts/prod-01/release-manifest.json` records the bundle checks and
`artifacts/prod-01/ota-manifest.json` the signed stable envelope (schema v11).
The OTA manifest has not been uploaded to a release host. Installers were built
from commit `2f5c7f8` while the unrelated web WIP in the working tree was
stashed, so neither the image nor the installers contain uncommitted changes.

Deploy using `PRINTOPS_APP_VERSION=0.1.62`
(`docker service update --image registry.pg.xenex.io/printops-app:0.1.62 <app-service>`).
Rollback: redeploy `0.1.61` — no schema, data or network change is involved.
Services have not been redeployed by this publish. The SQLite/Swarm persistence
symptoms seen in the same incident are a separate issue documented in
`docs/cups-hotfix-sqlite-swarm-findings.md`.

# PrintOps App 0.1.61 & Web Control 1.0.30

Published for `linux/amd64` from `e66da25` on 2026-11-24. Supersedes PrintOps App
0.1.60 and Web Control 1.0.29. This release carries the portable field-label
export/import and custom table column header mapping committed in `cac4174`:

- **Portable Export / Import (`printops-field-labels.json` v2)**: exports
  incoming payload field labels (`labels`), custom built-in table column
  headers (`columnLabels`), and visible column selections (`columns`) together
  via `saveOrDownloadJsonFile` (Tauri save dialog, File System Access API, or
  browser download). Imports v1/v2 PrintOps JSON, plain JSON maps,
  `{ key, label }` arrays, or line-based `.txt` files (`drug_name = ชื่อยาภาษาไทย`
  and `column:job = เลขที่ใบสั่งยา`) so one setup can be reused across stations
  without reconfiguring.
- **Custom table column headers & 1-click show-as-column**: operators can
  rename built-in queue table headers (`job`, `destination`, `station`, `status`,
  `received`, `copies`, `template`, `source`, `runner`, `error`, `actions`) and
  toggle any incoming key to appear as a table column directly inside the
  mapping dialog on both PrintOps (`/jobs`) and Web Control (`/control/jobs`).
  Mapped payload column headers render in system sans font (`title={column.key}`)
  instead of monospace.

Web Control 1.0.30 rebuilds both images so the shared web bundle and API version
stay aligned. Version defaults move together across root/API/web/desktop/Cargo/
Tauri, the Compose files and the env examples.

| Image | Verified registry digest (`linux/amd64`) |
| --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.61` | `sha256:79aa6978266ab7ae40ba877669f4ebeb14402a94a47527508fb1924de1ec7528` |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.30` | `sha256:c5cb2eb2580ce580c9a93822f07b319621a3c469677aa4e8678cc4dbfba966f2` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.30` | `sha256:df7567775f53f22661759863b872ae4fed1c6d730f0e2b7a917e4cdcb7e48ab8` |

Verified for this publish:

- `docker buildx imagetools inspect` returns those digests for the
  `linux/amd64` manifest of each OCI index (`printops-app` built with
  `--build-arg APP_VERSION=0.1.61 --build-arg SOURCE_REVISION=e66da25`;
  Web Control built via `scripts/publish-control-plane-images.mjs` with
  `PRINTOPS_CONTROL_PLANE_VERSION=1.0.30`).
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.61` →
  PASS: health/version, SPA/assets/deep links, owner/login, SQLite persistence,
  runner binary, single API worker.
- Typecheck & build: monorepo `npm run typecheck` (TS workspaces + Go runner and
  updater) and `npm run build` passed.
- Web unit tests: 85 files / 847 tests passed (including `designTokens.test.ts`,
  `layoutContract.test.ts`, `payloadKeyLabels.test.ts`, and
  `payloadKeyLabelsDialog.test.tsx`).
- Browser suite: `payload-key-labels.spec.ts` passed on PrintOps (`/jobs`,
  verifying built-in & payload column header customization and v2 JSON
  export → clear → import round-trip) and on Web Control (`VITE_CONTROL_APP=true`,
  verifying `.txt` import with `column:job`, 1-click show column, and zero
  horizontal overflow at 1440px, 1024px, and 390px).
- Version consistency: `0.1.61` across root/API/web/desktop/Cargo/Tauri.

Desktop installers (`npm run desktop:bundle` from `e66da25`, Tauri v2, signed
stable OTA envelope; `release:verify --post-bundle` passed and confirmed each
installer contains the current resource build):

| Installer | Size | SHA-256 |
| --- | --- | --- |
| `PrintOps_0.1.61_x64_en-US.msi` | 48,750,592 B | `1ee38146b0c22513d56f8f16b0c02871d336500bc17ee908faad9f0e1ac53058` |
| `PrintOps_0.1.61_x64-setup.exe` (NSIS) | 37,543,654 B | `600e84693bc033e0b77190002cc6eb9ec9b8a3a21d271b35da516ec0114be24e` |

`artifacts/prod-01/release-manifest.json` records the post-bundle checks and
`artifacts/prod-01/ota-manifest.json` the signed stable envelope (min supported
0.1.31, schema v11); the OTA manifest has not been uploaded to a release host.

Deploy using `PRINTOPS_APP_VERSION=0.1.61` and
`PRINTOPS_CONTROL_PLANE_VERSION=1.0.30`. Services have not been redeployed.

# PrintOps App 0.1.60 & Web Control 1.0.29

Published for `linux/amd64` from `ef94b79` on 2026-11-24. Supersedes PrintOps App
0.1.59 and Web Control 1.0.28. This release carries all changes committed after
`54a7f38` (`12f58ef`, `ebfacf3`, `c4e23bc`):

- **Fixed responsive paper canvas**: keeps paper-profile canvas dimensions stable
  across responsive layouts (`12f58ef`).
- **Printed paper preview on both queues**: read-only paper proof dialog
  (`JobPaperPreviewDialog`) plus `/jobs/:id/preview` and
  `/api/v1/control/devices/:id/jobs/:jobId/preview` endpoints for PrintOps App
  and Web Control (`ebfacf3`).
- **Thai display labels for incoming payload filters**: operators can map
  detected or pre-added incoming payload keys to Thai display labels (such as
  `drug_name = ชื่อยาภาษาไทย`) across both PrintOps (`/jobs`) and Web Control
  (`/control/jobs`), with case-insensitive and nested dot-path leaf binding
  across filters, Unicode/Thai `key = value` search queries, grouping, table
  columns, detail drawer/page, and cinema field picker (`c4e23bc`).

Web Control 1.0.29 rebuilds both images because the API preview endpoints and
the shared web bundle changed. Version defaults move together across
root/API/web/desktop/Cargo/Tauri, the Compose files and the env examples.

| Image | Verified registry digest (`linux/amd64`) |
| --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.60` | `sha256:5abf58b764c78e381c788dfd2feb348b7ba51197cb3a06463df197fef60ca19f` |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.29` | `sha256:94abf327873a4de9b5dd68e47ff816a45231aaea9abc38ea48d1f85d50a759ea` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.29` | `sha256:eaf15cdc70155efab00ee4cd2686df8de7182c0facf3ab90b14b8db21af4f893` |

Verified for this publish:

- `docker buildx imagetools inspect` returns those digests for the
  `linux/amd64` manifest of each OCI index (`printops-app` built with
  `--build-arg APP_VERSION=0.1.60 --build-arg SOURCE_REVISION=ef94b79`;
  Web Control built via `scripts/publish-control-plane-images.mjs` with
  `PRINTOPS_CONTROL_PLANE_VERSION=1.0.29`).
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.60` →
  PASS: health/version, SPA/assets/deep links, owner/login, SQLite persistence,
  runner binary, single API worker.
- Typecheck & build: monorepo `npm run typecheck` (TS workspaces + Go runner and
  updater) and `npm run build` passed.
- Web unit tests: 85 files / 846 tests passed (including `designTokens.test.ts`,
  `layoutContract.test.ts`, `payloadKeyLabels.test.ts`,
  `payloadKeyLabelsDialog.test.tsx`, and Thai cases in `jobPayload.test.ts`).
- Browser suite: `payload-key-labels.spec.ts` passed on PrintOps (`/jobs`);
  Web Control (`VITE_CONTROL_APP=true`) passed 65/65 across
  `payload-key-labels.spec.ts` and `web-control-jobs.spec.ts` at 1440px, 1024px,
  and 390px.
- Version consistency: `0.1.60` across root/API/web/desktop/Cargo/Tauri.

Desktop installers (`npm run desktop:bundle` from `ef94b79`, Tauri v2, signed
stable OTA envelope; `release:verify --post-bundle` passed and confirmed each
installer contains the current resource build):

| Installer | Size | SHA-256 |
| --- | --- | --- |
| `PrintOps_0.1.60_x64_en-US.msi` | 48,742,400 B | `c30be877fa0fe53d382a205aa70474baa94f05197c3f4b47c7389fe54c1e7456` |
| `PrintOps_0.1.60_x64-setup.exe` (NSIS) | 37,538,554 B | `c582ab971880250a07a34bccad7f9a9251e377c874bda6247cb68b2b68ba2e39` |

`artifacts/prod-01/release-manifest.json` records the post-bundle checks and
`artifacts/prod-01/ota-manifest.json` the signed stable envelope (min supported
0.1.31, schema v11); the OTA manifest has not been uploaded to a release host.

Deploy using `PRINTOPS_APP_VERSION=0.1.60` and
`PRINTOPS_CONTROL_PLANE_VERSION=1.0.29`. Services have not been redeployed.

# PrintOps App 0.1.59 & Web Control 1.0.28

Published for `linux/amd64` from `bae2104` on 2026-11-24. Supersedes PrintOps App
0.1.58 and Web Control 1.0.27. This is the first release whose source contains
both fixes committed after the 0.1.58 image was built (`70edc72`, `eeca903`):

- **CUPS delivery confirmation**: a receipt job through the vendored ESC/POS
  filter now ends `SUCCESS` only when the filter reports the printed job's
  process-ID acknowledgement; a CUPS receipt without that acknowledgement stays
  `UNVERIFIED`. The filter, PPDs and backend live in `cups-epson/`; the adapter
  change is in `packages/adapters/src/cups/cups-printer.adapter.ts`.
- **Silent background polling**: `apps/web/src/lib/pollController.ts` no longer
  reports background refreshes, so toolbars stop shifting during the 1.5 s
  polling. The station pages and the control-plane pages both use it through
  `useApiResource`.

Web Control 1.0.28 rebuilds both images because the shared web bundle changed;
the control-plane page still renders the same DOM. Version defaults move
together across root/API/web/desktop/Cargo/Tauri, the Compose files and the env
examples.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.59` | `sha256:f0520d06873130d233c62275d660fb4ae74f64e3b1aef9040ab49e3b4503cc6f` |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.28` | `sha256:47283c4fc719d475442eecc453153eeccce355f49a24b9041403da67c9a24c8c` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.28` | `sha256:678b97db32f2242ac18ed774984846cdd4daf2fda4adab7e626b5b4268d57f33` |

Verified for this publish:

- `docker buildx imagetools inspect` returns those digests for the
  `linux/amd64` manifest of each OCI index; the app build used
  `--build-arg APP_VERSION=0.1.59 --build-arg SOURCE_REVISION=bae2104`.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.59` →
  PASS: health/version, SPA/assets/deep links, owner/login, SQLite persistence,
  runner binary, single API worker.
- Control API: startup with `PORT=3001` and `DB_MODE=sqlite`, healthy
  `/api/health`, bootstrap `READY`, `/data/printops.db` created, and
  `/app/apps/api/package.json` reports `0.1.59`.
- Control Web: nginx serves the SPA and the built bundle embeds `1.0.28`.
- Unit tests: API 784 passed / 1 skipped (92 files); web 832 passed (82 files);
  packages 223 passed (domain 10, shared 51, adapters 162); Go runner and
  updater suites pass.
- Browser suite on the dashboard build: 175 passed, 68 skipped by the
  control-build gate; 3 tests failed only under the parallel load of the full
  run (`network-printer-search`, `paper-profile-layout-regression`,
  `webhooks-final-visual`) and all 13 tests in those specs pass on an isolated
  rerun with `--workers=1`.
- Version consistency: `0.1.59` across root/API/web/desktop/Cargo/Tauri.

Desktop installers (`npm run desktop:bundle` from `8c3cac3`, Tauri v2, signed
stable OTA envelope; `release:verify --post-bundle` passed and confirmed each
installer contains the current resource build):

| Installer | Size | SHA-256 |
| --- | --- | --- |
| `PrintOps_0.1.59_x64_en-US.msi` | 48,721,920 B | `848250bd82976ef38c81443e1db55234e50acbdae9cb06443159f8d433d96db0` |
| `PrintOps_0.1.59_x64-setup.exe` (NSIS) | 37,519,156 B | `ec80abb89bddb6ba174867d56986825e49cf159e84f438610bdbb5065f6d27f1` |

`artifacts/prod-01/release-manifest.json` records the post-bundle checks and
`artifacts/prod-01/ota-manifest.json` the signed stable envelope (min supported
0.1.31, schema v11); the OTA manifest has not been uploaded to a release host.

Deploy using `PRINTOPS_APP_VERSION=0.1.59` and
`PRINTOPS_CONTROL_PLANE_VERSION=1.0.28`. Services have not been redeployed.

# PrintOps App 0.1.58 & Web Control 1.0.27

Published for `linux/amd64` from `bb5e437` on 2026-11-19. Supersedes PrintOps App
0.1.57. This time the source is committed: the 0.1.57 image was built from a dirty
working tree and its source is in `653205d`, `f8d34e7` and `4fd43e6`. Web Control
stays **1.0.27** and its images were not rebuilt: the two job pages now share one
list implementation, but the control-plane page renders the same DOM (checked by
`web-control-jobs.spec.ts`, all sections green).

- **Job Queue (คิวงาน)**: rebuilt on the Web Control Incoming Jobs layout and scoped
  to this station's own jobs. The page keeps no list of its own and gains the
  scope bar (job count, freshness, Export CSV, Columns, cinema group), status
  count chips, the sort selector, search with `key = value` and date presets, the
  Advanced filters panel, removable condition chips, the pinned batch bar, the
  column picker with drag/keyboard resizing, incoming-value columns, grouped
  rendering, pagination and cinema mode. The fleet concepts are gone: station
  selector, All stations, station column, Manage devices, Sync stations,
  reviewed-only and outcome filters.
- **Shared list**: `features/control-jobs` became `features/job-list` plus
  `features/cinema`, each component owns its stylesheet, `JobDetailDrawer` gained
  optional station/review/full-detail props (the station passes `canReview=false`:
  acknowledging an outcome is a control-plane triage column, not a station
  record), `JobColumnsDialog` takes an options list, `SelectionBar`'s review props
  became optional, and `visibleJobColumns(selection, excluded)` withdraws a column
  from the render and from a stored selection alike.
- **Kept because they are the station's own**: `?status=` deep links from the
  dashboard attention strip (an exact status arrives as a removable chip and the
  URL stays shareable), CSV export, the `/jobs/:id` detail page reached from the
  drawer, reprint through `POST /jobs/:id/reprint` behind one confirmation that
  demands a reason and an explicit duplicate-risk acknowledgement and refuses when
  `runnerId`/`requestId` are missing, the 1,000-row truncation warning, the
  physical-output warning, and 1.5 s polling.
- **Cleanup**: `JobQueueControls`, `jobQueue.css` and `buildJobQueueView` removed;
  their three responsibilities now live in `filterAndGroupJobs`,
  `controlJobsView.ts` and the page.
- Paper-profile anchor and sandbox preview fidelity fixes that shipped inside the
  0.1.57 image from the dirty tree are now committed in this history; no behaviour
  changes with them.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.58` | `sha256:311ca199fdeb30035626074cd0f6b1cf589ef7f8634464da39c916c395e24f12` |

Verified for this publish:

- `docker buildx imagetools inspect` returns that digest for the
  `linux/amd64` manifest of the OCI index; the build used
  `--build-arg APP_VERSION=0.1.58 --build-arg SOURCE_REVISION=bb5e437`.
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.58` →
  PASS: health/version, SPA/assets/deep links, owner/login, SQLite persistence,
  runner binary, single API worker.
- Checked from the inside: `/app/apps/web/dist/assets/JobQueue-DOKI6ztU.js`
  carries `page.jobQueue.scopeBarLabel`, no stylesheet in the image still carries
  `job-queue-keyfilters`, and `/app/apps/api/package.json` reports `0.1.58`.
- Web unit tests: 830 passed (82 files), including `designTokens.test.ts` and
  `layoutContract.test.ts`. Browser suite on the dashboard build: 176 passed, 68
  skipped by the control-build gate, with one load-dependent failure in
  `delete-flows.spec.ts` (Templates deletion) that passes on an isolated rerun.
- Rendered evidence: `artifacts/browser/job-queue/{1440,1024,390}-{th,en}.png`;
  at 1024x768 the counts row lands at y=407 and the first job row at y=614 inside
  the viewport, with no horizontal overflow in either language.

Deploy using `PRINTOPS_APP_VERSION=0.1.58`; Web Control stays
`PRINTOPS_CONTROL_PLANE_VERSION=1.0.27`. Services have not been redeployed.
# PrintOps App 0.1.57 & Web Control 1.0.27

Published for `linux/amd64` on 2026-11-19. Supersedes App 0.1.56 and Web
Control 1.0.26. Built locally from the working tree based on
`fdac986f200a12d0ec10d708f444634d98f6f10e`, including the uncommitted
paper-profile/preview fixes and version updates. The App OCI revision is
marked `-dirty`; this publish did not commit, push Git, or deploy services.

- Explicit paper size edits preserve visual field anchors across square sizes;
  orientation changes swap dimensions atomically and retain undo behavior.
- Sandbox retains renderer-generated SVG QR images and the bundled print font.
  Its sheet has no extra 20px padding and preserves intrinsic physical width
  on narrow screens.
- CHG payload mapping and the TM-L100 CUPS Paper Reduction setting remain
  operator configuration work; this release does not change live profiles,
  printer queues, or print patient data.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.57` | `sha256:0b859c34feb7e074e1c27f3ad53cb7507428af523b54acd33212718bac1c11d0` |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.27` | `sha256:ecc1ff8a45310268a5c2bf048aaa3b7c85c39a4b859bbc6f57e9b165c77c758a` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.27` | `sha256:8d01a3e6a64142caf4de2a9a3a12605609ea93c706184aecaff9da482cb51b3e` |

Verified for this publish:
- All three Docker builds and pushes succeeded; registry manifests inspected.
- App image smoke: health/version, SPA/assets/deep links, owner/login,
  SQLite persistence after recreation, runner binary and single API worker.
- Real Linux Chromium label rendering: Thai text, 60x30mm pages, margins,
  one/two-label page counts and mocked spooler boundary; no physical printing.
- Control API: startup, SQLite, healthy response and package version 0.1.57.
  Its existing health endpoint reports `development` without an app-version
  environment override; the independent Control release tag is 1.0.27.
- Control Web: nginx configuration and embedded UI version 1.0.27.
- Web unit tests rerun: 829 passed; App Compose config and version consistency
  checks passed. The preceding fix verification passed 170 browser tests with
  68 skipped; browser tests were not rerun for this version-only publish step.
- Trail check: no conflicts; whitespace check passed.

Deploy using `PRINTOPS_APP_VERSION=0.1.57` and
`PRINTOPS_CONTROL_PLANE_VERSION=1.0.27`. Services have not been redeployed.

# PrintOps App 0.1.56 & Web Control 1.0.26

Published for `linux/amd64` from `fa46296` (2026-11-19). Supersedes PrintOps App
0.1.55 and Web Control 1.0.25.

- **Job Queue layout & row-action spacing**: wrapped row action controls (view
  icon button + Reprint button) in `<Inline gap="sm">` so buttons no longer
  touch or overlap; aligned `.ui-data-head` and first/last cell padding to
  `var(--spacing-lg)` (`1rem`) so headers align vertically with cells and table
  edges match the toolbar inset; expanded the top search bar symmetrically with
  the key-filter toolbar below; removed the duplicate rule between the two
  toolbars; centered the Copies column; widened payload chip spacing; and
  enforced `44px` touch height on `<Select>` at `<= 1024px`.
- **Web Control Distribute Content (`/control/content`) button alignment**:
  added `align="end"` support to `Inline` and applied it to the labelled
  field+button rows (`Read catalog`, `Import copy`, `Manage profiles`/`Manage
  templates`) so buttons align with the bottom of sibling inputs/selects instead
  of floating vertically centered.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.56` | `sha256:bf8747b8ffd5027ed5f5a1956efb5275279a81831f2745ee12cda32fec5df403` |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.26` | `sha256:e6bbe94116705f4ac4276b2982425d9bbe32790cb2f0a4ff89413bd87199566f` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.26` | `sha256:dcd1628c93e0bdf322e88d71ec31bca44318bab0dc6508f04f0ed2d1162e347c` |

Verified:
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.56` →
  PASS (health/version, SPA/assets/deep links, owner/login, SQLite persistence,
  runner binary, single API worker).
- `docker buildx imagetools inspect` verified all three pushed manifests.
- Unit tests: `apps/web` 824 passed (including `designTokens.test.ts` and
  `layoutContract.test.ts`).
- Playwright E2E: `job-queue-layout.spec.ts` + `control-dimensions.spec.ts` (45
  passed on dashboard build) and `web-control-content-layout.spec.ts` (4 passed
  on `VITE_CONTROL_APP=true` build), plus visual inspection at 1440px, 1024px
  (TH/EN), and 390px (TH).

Deploy with `PRINTOPS_APP_VERSION=0.1.56` and `PRINTOPS_CONTROL_PLANE_VERSION=1.0.26`.

# PrintOps App 0.1.55

Published for `linux/amd64` from `e4db5cb` (2026-11-19). Current app release; it
supersedes 0.1.54 (`sha256:2accdd94…`, the runner CUPS guard) and 0.1.53.

- **A runner can no longer report a print it never made**: the Go runner
  accepted `PRINTOPS_EXECUTOR_MODE=cups` although it has no CUPS executor and
  used the fake executor as its dispatcher fallback, so a `cups://` job was
  recorded SUCCESS with "fake print completed" while nothing printed. The
  fallback now refuses unknown protocols, and a job-executing runner configured
  with `cups` refuses to start with an explanatory message. Fake printing still
  works for printers declared with the `fake` protocol. A discovery-only runner
  (`PRINTOPS_JOBS_ENABLED=false`, the station's normal CUPS setup) still starts.
- **One runner card and one copy of each discovered printer**: registration
  matched on `name + hostname`, and a Docker runner's hostname is its container
  id, so every restart/redeploy created another runner record and another copy
  of every discovered printer. The runner name is now the logical identity
  (hostname is updated on re-registration), the runner list shows one card per
  name, and reconciliation deletes discovery rows held by a duplicate record of
  a name that has a newer record.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.55` | `sha256:1b388d08228fc8d8b318ccb0dec0b091431accfc60018235fc906035bf4dcd49` |
| `registry.pg.xenex.io/printops-app:0.1.54` (superseded) | `sha256:2accdd94d7de88c9698ef719f1770abae5be01cf1161ff458ad863227ef7d157` |

Verified:
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.55` →
  PASS, and the same image's runner refuses `cups` + jobs enabled with exit 1
  ("PRINTOPS_EXECUTOR_MODE=cups has no runner implementation…").
- `npm run release:verify` → `version:consistency: 0.1.55 across
  root/API/web/desktop/Cargo/Tauri` (no desktop installer was built for 0.1.55;
  the run stops at `ota:secret` in this shell).
- Unit tests: API 779 passed / 1 skipped (runner identity, shadowed-record
  cleanup in both storage modes and in the SQL sweep), Go runner suites pass
  including the new `executor_guard_test.go`.
- Deployed to the station: `/api/health` reports `0.1.55`; `/api/runners` shows a
  single card for `printops-runner-vm1` with the recreated container hostname;
  `/api/v1/discovered-printers` shows 3 rows and 0 stale — the duplicate rows
  left by earlier restarts were pruned at boot.

# PrintOps App 0.1.53

Published for `linux/amd64` from `e37c5bd` (2026-11-19), with the `0.1.53` version
defaults in the accompanying release commit. 0.1.52 (`sha256:35d036d0…`, built
from `d6b7694`) was an intermediate build of the CUPS provisioning work that was
never deployed; treat 0.1.53 as the current app release.

- **Zero-command CUPS provisioning**: the Printers page discovers an IPP printer
  over IPPS, creates the CUPS queue with the driverless IPP Everywhere PPD,
  resumes and accepts it, and registers it as `cups://<queue>`. A CUPS
  administrator account is stored once (`data/cups-admin.json`, 0600, with
  `CUPS_ADMIN_USER`/`CUPS_ADMIN_PASSWORD` as fallback). New routes:
  `POST /api/printers/cups-scan`, `POST /api/printers/cups-queues`,
  `GET|PUT|DELETE /api/printers/cups-admin`.
- **CUPS verification no longer reports a completed print as UNVERIFIED**: device
  records are correlated by physical job, the output rule accepts
  `job-impressions-completed` or `job-media-sheets-completed`, and the polling
  window is honoured instead of returning after one read. The submission is
  never repeated.
- **NATS settings in the server build**: `GET|PUT /api/v1/print-flow/nats-settings`
  persist `data/nats-settings.json` and apply at runtime through
  `NatsConnectionManager.applyConfig()`; the Settings panel is available whenever
  the local API answers, not only inside the desktop shell. A saved file wins
  over `PRINTOPS_NATS_*` at boot so "disabled" survives a restart.
- **Discovery cleanup**: deleting a runner removes its discovered printers,
  boot and retention reconcile rows whose runner no longer exists
  (`discoveredPrintersDeleted`), and a re-registered runner collapses duplicates
  instead of adding a second copy of the same printer.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.53` | `sha256:b8d533619a5e27debac9e662cd4ba3ed623d430629e183d0d3ceb2ee5cffe6a9` |
| `registry.pg.xenex.io/printops-app:0.1.52` (superseded) | `sha256:35d036d03493a932a8bea24a739af8d4c6d4cd8558d6f9701dcffc3b6fe7479e` |

Verified:
- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.53` →
  PASS (health/version, SPA/assets/deep links, owner/login, SQLite persistence,
  runner binary, single API worker).
- `npm run release:verify` → `version:consistency: 0.1.53 across
  root/API/web/desktop/Cargo/Tauri` (the run stops at `ota:secret` because this
  shell has no `PRINTOPS_OTA_SECRET`; no desktop installer was built for 0.1.53).
- Unit tests: API 774 passed / 1 skipped, web 824, adapters 156, domain 10.
- Playwright: 152 passed against the dashboard bundle.
- Deployed to the station and re-checked live on 0.1.53: `GET
  /api/v1/print-flow/nats-settings` → `{enabled:false, source:"default"}`,
  `nats-status` → `DISABLED`, `GET /api/printers/cups-queues` →
  `[{name:"epsonL6580", registered:true, deviceUri:"ipp://192.168.10.11/ipp/print"}]`,
  and `/api/v1/discovered-printers` now holds 4 rows with 0 whose runner no
  longer exists.

Known gaps in this release:
- The Go runner has **no** CUPS executor: `PRINTOPS_EXECUTOR_MODE=cups` is
  accepted but resolves to the fake executor, which reports SUCCESS without
  printing (`apps/runner-go/cmd/printops-runner/main.go`,
  `internal/printer/multi/multi.go:107-114`). Keep `PRINTOPS_JOBS_ENABLED=false`
  on the runner for CUPS stations until that is implemented.
- Network-scan discovery rows (`TCP <ip>:9100`) carry no `computerName`, so the
  global-view dedupe falls back to the runner id for them; a station that is
  re-registered will show that scan row again until the next reconcile.
- The Epson keeps only the two most recent completed IPP jobs, so verification
  evidence must be read inside that window.

# PrintOps App 0.1.51

Published for `linux/amd64` from `2566162` (2026-11-18), with the `0.1.51` version
defaults in the accompanying release commit.

This is the app-side release for the work that landed since 0.1.50. The Job Queue
fixes and the CUPS/IPP work live in the **app** image (they are dashboard and
station features), which is why the control-plane tags 1.0.17-1.0.25 could not
show them.

- **Job Queue layout (reported)**: the key-filter row now insets `0.75rem 1rem`
  like the search row above it instead of sitting flush against the card edge, its
  fields and buttons share one line at 1440 and 1024 instead of the buttons
  dropping below when the four-column grid collapsed, and the freshness refresh
  button matches the page-action height so every header row reads as one line.
- **CUPS/IPP printers**: remote CUPS server setting (`PRINTOPS_CUPS_SERVER`), queue
  listing and remote queue submission with device delivery confirmation, wired
  into the Printers page with bilingual copy.
- **Confirmed outcomes**: the API stores `reviewed_outcome` (`PRINTED` /
  `NOT_PRINTED`) beside the review acknowledgement, exposed through
  `POST /control/devices/:id/jobs/:jobId/review`.
- **Search and list**: the Incoming Jobs list search explains which field matched,
  incoming keys match whole terms, up to eight incoming columns and eight cinema
  values, and the technical-details fields can be left out of the search.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.51` | `sha256:6ded41ea68c990dac61c076eab7380b3101fef543840ab7e41faf2e685dc3b9d` |

Verified:

- `node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.51` -
  health/version, SPA/assets/deep links, owner/login, SQLite persistence, runner
  binary, single API worker: **PASS**.
- real Linux label rendering inside the image (real Chromium, Thai text, 60x30 mm
  pages, manual/generated profile margins, no extra pages, one submission per job,
  UNVERIFIED): **PASS**.
  Run it the way CI does, with a byte-preserving redirect:
  `cmd /c "docker run --rm -i --entrypoint node <image> --input-type=module < scripts\smoke-cups-render.mjs"`.
  Piping the script through PowerShell mangles its Thai literal and produces a
  false failure.
- `docker compose -f infra/docker/docker-compose.app.yml config --quiet` with
  `PRINTOPS_APP_JWT_SECRET` set: **PASS**.
- image contents: `PRINTOPS_APP_VERSION=0.1.51`, `JobQueue-*.css` carries
  `job-queue-keyfilters`, `apps/api/dist` carries `reviewed_outcome` and
  `infra/cups-server-settings.js`, and both the API and the Printers bundle carry
  `printers/cups-queues`.

Deploy with `PRINTOPS_APP_VERSION=0.1.51` and
`PRINTOPS_CONTROL_PLANE_VERSION=1.0.25`.

Windows desktop installers, built with `npm run desktop:bundle` on a Windows x64
host; release verification (including resource freshness and the zero-byte scan of
81 files) passed and the OTA manifest is `artifacts/prod-01/ota-manifest.json`
(`applicationVersion 0.1.51`):

| Installer | Size | SHA-256 |
| --- | --- | --- |
| `PrintOps_0.1.51_x64_en-US.msi` | 48,660,480 B | `359048ffbc96df9fcbb964ef86da295e3189d9762896c4cf9ede36b592eb3807` |
| `PrintOps_0.1.51_x64-setup.exe` (NSIS) | 37,478,832 B | `2be7eae61771f58308d26680f81d9334f7af8f0c39f0c87f0906236d72e08f28` |

The first attempt failed preflight with
`version:consistency {"root":"0.1.51", ..., "cargo":"0.1.50"}`: the Rust crate
version in `apps/desktop/src-tauri/Cargo.toml` (and its `Cargo.lock` entry) has to
move with `package.json`, `tauri.conf.json` and the workspace packages. Fixed in
`5463941`; preflight now reports `version:consistency: 0.1.51 across
root/API/web/desktop/Cargo/Tauri`.

```powershell
docker buildx build --platform linux/amd64 --load `
  --file infra/docker/Dockerfile.app `
  --build-arg APP_VERSION=0.1.51 `
  --build-arg SOURCE_REVISION=$(git rev-parse --short HEAD) `
  --tag registry.pg.xenex.io/printops-app:0.1.51 .
node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.51
docker push registry.pg.xenex.io/printops-app:0.1.51
```

# Web Control 1.0.25

Published for `linux/amd64` from `c6cab54` (2026-11-18), with the `1.0.25` version
defaults in the accompanying release commit. This is the first tag that carries
both the confirmed-outcome work and the finished CUPS/IPP work.

- **Web Control**: an UNVERIFIED outcome can be confirmed as *it printed* / *it did
  not print* (`reviewed_outcome`, additive column). The row shows the move
  (`UNVERIFIED → it printed`) instead of relabelling the job, the "unconfirmed"
  warning stops once an outcome is recorded, and undo clears both. Two new
  filters: **Exact status** (any single server status) and **Confirmed outcome**,
  both applied to the base set and both removable as conditions.
- **Job Queue**: fixed the reported layout - the key-filter row now insets
  `0.75rem 1rem` like the search row above it (it was flush against the card edge),
  its fields and buttons share one line at 1440 and 1024 instead of the buttons
  dropping below when the four-column grid collapsed, and the freshness refresh
  button matches the page-action height so every header row reads as one line.
- **Printers / API**: the finished CUPS/IPP work - remote CUPS server setting
  (`PRINTOPS_CUPS_SERVER`), queue listing and remote queue submission with device
  delivery confirmation, wired into the Printers page with bilingual copy.
- **API**: `POST /control/devices/:id/jobs/:jobId/review` accepts an optional
  `outcome` (`PRINTED` / `NOT_PRINTED`), audits it, and reads it back in the fleet
  payload.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.25` | `sha256:efa0492b8c70ffefdb8277dea46ccc48ede7ec0f8f4b51df36d3baaa6e090995` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.25` | `sha256:d0c9ec02ecb7b209dd0eaa0af843b307f6c16a6427d9c7d9ee9acaf0b8d29ede` |

`docker buildx imagetools inspect` returns those digests. Checked from the inside:
the web entry bundle carries `1.0.25`, the queue stylesheet carries
`job-queue-keyfilters`, its 63 asset names match a local Control build with
`VITE_CONTROL_APP=true VITE_CONTROL_PLANE_VERSION=1.0.25` exactly, and the API
image carries `reviewed_outcome` (registry service) and
`infra/cups-server-settings.js`.

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.25`; the PrintOps app image stays
`0.1.50`. The control-plane mirrors a station's jobs, so the CUPS work only reaches
a station when the app image is rebuilt - it ships here because both halves are
built from the same source tree.

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.25"
node scripts/publish-control-plane-images.mjs
```

# Web Control 1.0.24

Published for `linux/amd64` from `eae831a` (2026-11-18), with the `1.0.24` version
defaults in the accompanying release commit.

- **Web Control**: the fields the drawer keeps under "Technical details" (internal
  job id, source reference, error code and message, raw snapshot) can now be left
  out of the search. They stay searchable by default - that is how support finds a
  job from a log line - and a checkbox in the advanced panel, **Search technical
  details too**, turns them off for the session. While it is off it behaves like
  any other condition: a removable **Technical details excluded** chip, and Clear
  all restores it. The filter and the "Matched: ..." row explanation read the same
  tagged candidate list, so they drop those fields together.
- **API**: rebuilt for version parity; its source is unchanged since 1.0.18.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.24` | `sha256:6c1be1135446ff93a0162a8f821793e1d861055193f75de9a357ab27b7dcaa57` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.24` | `sha256:ad54f3b3dd449997a8113ebeff3bc67c12f3c6ff12db40c8eb3999ced1e9f4fc` |

`docker buildx imagetools inspect` returns those digests. The web image was checked
from the inside: the entry bundle carries `1.0.24` and the `Search technical
details too` copy, and its 63 asset names match a local Control build with
`VITE_CONTROL_APP=true VITE_CONTROL_PLANE_VERSION=1.0.24` exactly.

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.24`; the PrintOps app image stays
`0.1.50`. Search scope only - no station update, database migration, or
configuration change is involved.

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.24"
node scripts/publish-control-plane-images.mjs
```

# Web Control 1.0.23

Published for `linux/amd64` from `09ded34` (2026-11-18), with the `1.0.23` version
defaults in the accompanying release commit.

- **Web Control**: the caps that rationed screen space are gone. A cinema row
  carries up to **eight** incoming values (was three) and the list allows up to
  **eight** incoming columns (was three); each cinema value is its own span, so
  they share the row's width equally and truncate individually with the full value
  in the row title. "Show job reference" no longer depends on having chosen values,
  so the ID can be dropped on the cinema board as well as in the list (only Status
  and Actions are fixed there).
- **Layout fix found while testing it**: with four values the feed header's
  unbreakable key list pushed a 390px board sideways; `.cinema-card-meta` now
  shrinks and `.cinema-feed-fields` clips with an ellipsis.
- **API**: rebuilt for version parity; its source is unchanged since 1.0.18.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.23` | `sha256:323f4966231988054d2fcaf36916de4f3140e3214ee4bc801f12fbc4d4d11609` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.23` | `sha256:724480bd3d1c6bc52eaa494b48b765120456bdd1cf90936ee5d7feacea7e2400` |

`docker buildx imagetools inspect` returns those digests. The web image was checked
from the inside: the entry bundle carries `1.0.23`, the page chunk carries
`cinema-feed-value`, and its 63 asset names match a local Control build with
`VITE_CONTROL_APP=true VITE_CONTROL_PLANE_VERSION=1.0.23` exactly.

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.23`; the PrintOps app image stays
`0.1.50`. Presentation limits only - no station update, database migration, or
configuration change is involved.

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.23"
node scripts/publish-control-plane-images.mjs
```

# Web Control 1.0.22

Published for `linux/amd64` from `7116b3e` (2026-11-18), with the `1.0.22` version
defaults in the accompanying release commit.

- **Web Control fix (reported bug)**: searching a short word returned rows that
  appeared to have nothing to do with it. The filter was matching fields the table
  does not show - `ab` is inside the template code `PATIENT_LABEL`, and `do` was
  also matching payload keys such as `dob`. Two changes: an incoming key now has
  to match the whole term (`dob` finds those jobs, `do` does not), and any row
  whose match is not visible on it names the field that matched
  (`Matched: Template · PATIENT_LABEL`) with a one-line count above the list.
  Turning the relevant column on removes the explanation, because the row shows
  the value itself then.
- **API**: rebuilt for version parity; its source is unchanged since 1.0.18.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.22` | `sha256:07892809bc9b485a59e36f3cb11edaec1cc531dc0a7a2850c89fd4902dc3e699` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.22` | `sha256:1afc17b71f1f6978b8d9f6cc76b00a4b702bb1b943fe7a989881720751435ccd` |

`docker buildx imagetools inspect` returns those digests. The web image was checked
from the inside: the entry bundle carries `1.0.22` and the new `Matched: ` copy, and
its 63 asset names match a local Control build with
`VITE_CONTROL_APP=true VITE_CONTROL_PLANE_VERSION=1.0.22` exactly.

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.22`; the PrintOps app image stays
`0.1.50`. Search logic and one row hint only - no station update, database
migration, or configuration change is involved.

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.22"
node scripts/publish-control-plane-images.mjs
```

# Web Control 1.0.21

Published for `linux/amd64` from `5e243ea` (2026-11-18), with the `1.0.21` version
defaults in the accompanying release commit.

- **Web Control**: the Incoming Jobs page was split into `SelectionBar`,
  `JobDetailDrawer` and `JobTable` under `features/control-jobs/` (2,631 -> 2,117
  lines), with no behaviour change: the batch bar still measures itself, the drawer
  still owns its copy feedback, and the table still becomes record cards below
  768px. The three copies of `{name}` interpolation collapsed into
  `lib/formatMessage.ts`, and `copyTextToClipboard` into `lib/clipboard.ts`.
- **API**: image slimming only. The build stage now drops `dist/tests`, every
  `.d.ts` and every `.map`, so the image carries the JavaScript the server
  executes and nothing else. Runtime source is unchanged since 1.0.17.
- **Release tooling**: the publish workflow is `workflow_dispatch` only (it no
  longer republishes a default tag when its own file changes), takes the version
  with no default, and refuses to publish a tag that already exists.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.21` | `sha256:9b162390da254da46d7e9c45b94e31c9bcded3649a2fc0a6a138efe6aecbe962` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.21` | `sha256:d444caafb27f8d00abb1d64f5c6e3d2f1a46b09c1daf815601227d1371db2830` |

`docker buildx imagetools inspect` returns those digests. Checked from the inside:
the web entry bundle carries `1.0.21` and its 63 asset names match a local Control
build with `VITE_CONTROL_APP=true VITE_CONTROL_PLANE_VERSION=1.0.21` exactly; the
API image's `apps/api/dist` holds only `.js` files - zero `.d.ts`, zero `.map`, no
`tests/`.

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.21`; the PrintOps app image stays
`0.1.50`. No station update, database migration, or configuration change is
involved.

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.21"
node scripts/publish-control-plane-images.mjs
```

# Web Control 1.0.20

Published for `linux/amd64` from `0b6f44d` (2026-11-18), with the `1.0.20` version
defaults in the accompanying release commit.

- **Web Control**: **Reviewed only** and **Needs review** are mutually exclusive.
  The two filters are disjoint by definition - a reviewed row is never waiting for
  a human - so having both on could only ever produce an empty list. Turning the
  reviewed view on now drops the triage filter, and picking Needs review leaves the
  reviewed view.
- **API**: rebuilt for version parity; its source is unchanged since 1.0.18.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.20` | `sha256:a9ed20234d52efed08c0be1a0967775b413362abff59f73ee4fee22ca864bf2d` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.20` | `sha256:dc514d5e15e0d141715cb9835a0c3afa0e14d72cf592e024da30f54851422ace` |

`docker buildx imagetools inspect` returns those digests. The web image was checked
from the inside: the entry bundle carries `1.0.20`, and its 62 asset names match a
local Control build with
`VITE_CONTROL_APP=true VITE_CONTROL_PLANE_VERSION=1.0.20` exactly.

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.20`; the PrintOps app image stays
`0.1.50`. Filter logic only - no station update, database migration, or
configuration change is involved.

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.20"
node scripts/publish-control-plane-images.mjs
```

# Web Control 1.0.19

Published for `linux/amd64` from `390b5d5` (2026-11-18), with the `1.0.19` version
defaults in the accompanying release commit.

- **Web Control**: one layout fix, on the screen where it hurt. The pinned
  selection bar carries up to four actions (clear, mark, undo, reprint); at 390px
  they wrap to four lines, so the bar measured 146px against a fixed 72px spacer
  and covered the pagination and the last rows. The spacer now takes the measured
  bar height (`ResizeObserver`, 4.5rem fallback for first paint), so the list ends
  where the bar begins on every width.
- **API**: rebuilt for version parity; its source is unchanged since 1.0.18 (which
  dropped the compiled tests from the image).

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.19` | `sha256:420f8c9593d745eca558cd529b33cf35f1cdc3d7325944cfef5bf218b8bfbb30` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.19` | `sha256:10c7eeb2f2157de725aad47f7d58bc8041de33aea417575baf59b39b7c80d4ea` |

`docker buildx imagetools inspect` returns those digests. The web image was checked
from the inside: the entry bundle carries `1.0.19`, the `Reviewed only` copy and
`wcj-selection-spacer`, and its 62 asset names match a local Control build with
`VITE_CONTROL_APP=true VITE_CONTROL_PLANE_VERSION=1.0.19` exactly.

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.19`; the PrintOps app image stays
`0.1.50`. CSS/layout only - no station update, database migration, or
configuration change is involved.

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.19"
node scripts/publish-control-plane-images.mjs
```

# Web Control 1.0.18

Published for `linux/amd64` from `343fad3` (2026-11-18), with the `1.0.18` version
defaults in the accompanying release commit.

- **Web Control**: the acknowledgement now works from both sides. The reviewed
  filter moved out of the "filter by status" toolbar - acknowledgements cut across
  the buckets - and sits with sort/search as **Reviewed only (N)**; the pinned
  selection bar offers **Undo review (N)** for selected rows that already carry the
  mark, so a mis-clicked batch no longer has to be repaired one drawer at a time;
  and the reviewed-only view clears itself when the scope has no acknowledgements
  left instead of filtering invisibly behind a hidden chip.
- **Cinema**: Tab, the arrow keys, Home/End/PageUp/PageDown and a bare
  Shift/Ctrl/Alt/Meta no longer close the board. They are the keys a screen reader
  uses to read the summary, and the board used to close on the first arrow press.
  Escape, any click and every other key still exit, so "press anything to get out"
  holds for a person at the wall.
- **API**: rebuilt for version parity with one image change - the build stage now
  drops `apps/api/dist/tests`, so no compiled test code ships to the server. Its
  runtime source is unchanged since 1.0.17.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.18` | `sha256:5c75edb4f89c46d2d5a37a500863e362341cbda6c4219ece48cffbe29c1c4050` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.18` | `sha256:0ac34edb937aa73c7bc28e31bbededf1d5cecd2832e7d789776404084bb0a776` |

`docker buildx imagetools inspect` returns those digests. The web image was also
checked from the inside: the entry bundle carries the `1.0.18` version and the
`Reviewed only` / `Undo review` copy, and its 62 asset names match a local Control
build with `VITE_CONTROL_APP=true VITE_CONTROL_PLANE_VERSION=1.0.18` exactly. The
API image's `dist/tests` directory is absent and `dist/services/` is intact.

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.18`; the PrintOps app image stays
`0.1.50`. Web Control UI changes only - no station update, database migration, or
configuration change is involved.

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.18"
node scripts/publish-control-plane-images.mjs
```

# Web Control 1.0.17

Published for `linux/amd64` from `9aa6b5f` (2026-11-18), with the `1.0.17` version
defaults in the accompanying release commit.

- **Web Control**: the Incoming Jobs page can now find what was acknowledged
  (a **Reviewed (N)** chip), clear a batch in one go (**Mark N as reviewed** in the
  pinned selection bar), and choose which panels the cinema board carries
  (throughput chart, station list, ticker - stored in the URL as `cinemaPanels`).
  A **Reset widths** button appears once a column has been dragged, and changing
  the sort order returns to page 1.
- **Cinema fix**: the board now honours the acknowledgement, so an outcome an
  operator already checked leaves the Needs review tile, the throughput stack, its
  station's review count and its row tone, exactly as the list does. Before this,
  the wall and the list disagreed about the same jobs.
- **API**: `POST /control/devices/:id/jobs/:jobId/review` now writes a
  `control/audit` record (`job.reviewed` / `job.unreviewed`) with the actor, the
  job id and the job's status. The acknowledgement columns (`reviewed_at`,
  `reviewed_by`) are additive and created with `ensureColumn`, so an existing
  control-plane database needs no migration and no configuration change.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.17` | `sha256:8b3aaf548279215d0e0a6327fe49742526cee915fd87bf527c3bcdf6249eb311` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.17` | `sha256:5fca77bd2b433556987eedfe0362baddf6bf2553b90660bf5b894b8f5624738c` |

`docker buildx imagetools inspect` returns those digests. The web image was also
checked from the inside: the entry bundle carries the `1.0.17` version, the
`Mark {count} as reviewed` and `Throughput chart` copy, and the page chunk carries
`cinemaPanels`; the API image's
`dist/services/web-control-registry.service.js` carries `job.unreviewed`. Its 62
asset names match a local Control build with
`VITE_CONTROL_APP=true VITE_CONTROL_PLANE_VERSION=1.0.17` exactly, so the tag
contains the pushed source.

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.17`; the PrintOps app image stays
`0.1.50`. This is a Web Control UI release plus one API-side audit write - no
station update, database migration, or configuration change is involved.

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.17"
node scripts/publish-control-plane-images.mjs
```

# Web Control 1.0.16

Published for `linux/amd64` from `8e1326e` (2026-11-18), with the `1.0.16` version
defaults in the accompanying release commit.

- **Web Control**: the Incoming Jobs column picker now also offers the incoming
  payload keys as list columns (up to three, in click order), and the two cinema
  controls sit in one framed group so they read as a set that does not change the
  page's own list. No API contract change.
- **API**: rebuilt for version parity; its source is unchanged since 1.0.13.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.16` | `sha256:3e092af538fa7d036d321eff6c87091923e4e28f01fd295206d415917bd1dae4` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.16` | `sha256:784ff231822615d9eb260c045dbbc285d333678500bc902291674553c61b112f` |

`docker buildx imagetools inspect` returns those digests. The web image was also
checked from the inside: the entry bundle carries the `1.0.16` version and the
`Incoming values` copy, the Web Control stylesheet carries `wcj-cinema-group`, and
the asset names (`index-BCLNwA8D.js`, `WebControlJobs-CpfsI10-.js`,
`WebControlJobs-dPj5RzKX.css`) match a local Control build with
`VITE_CONTROL_APP=true VITE_CONTROL_PLANE_VERSION=1.0.16`. So the tag contains the
pushed source.

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.16`; the PrintOps app image stays
`0.1.50`. These are Web Control UI features - no station update, database
migration, or configuration change is involved.

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.16"
node scripts/publish-control-plane-images.mjs
```

# Web Control 1.0.15

Published for `linux/amd64` from `8c67b34` (2026-11-18), with the `1.0.15` version
defaults in the accompanying release commit.

- **Web Control**: the Incoming Jobs page can now decide what its rows show.
  A **Columns** picker toggles Destination, Station, Received, Copies, Template,
  Source, Runner and Error code (Job, Status and Actions stay fixed; the choice is
  a workstation preference), and the cinema board's **Display data** picker puts
  up to three incoming payload values on each row instead of a bare job
  reference. No API contract change.
- **API**: rebuilt for version parity; its source is unchanged since 1.0.13.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.15` | `sha256:a5f3ce4844fcce2937aebffcafcdc54391030835b7653ffc3dfda1fe4f57ceab` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.15` | `sha256:76312e510726c33e89d21ec2994a5ab43924abc832e3d376674219d3e309669a` |

`docker buildx imagetools inspect` returns those digests. The web image was also
checked from the inside: the entry bundle carries the `1.0.15` version and the
`Data shown in cinema mode` copy, the Web Control stylesheet carries
`cinema-feed-label`, and the asset names (`index-DbhieNrJ.js`,
`WebControlJobs-CpCV3e4F.js`, `WebControlJobs-DCChtXJ7.css`) match a local Control
build with `VITE_CONTROL_APP=true VITE_CONTROL_PLANE_VERSION=1.0.15`. So the tag
contains the pushed source.

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.15`; the PrintOps app image stays
`0.1.50`. These are Web Control UI features - no station update, database
migration, or configuration change is involved.

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.15"
node scripts/publish-control-plane-images.mjs
```

# Web Control 1.0.14

Published for `linux/amd64` from `0167ea2` (2026-11-18), with the `1.0.14` version
defaults in the accompanying release commit.

- **Web Control**: Incoming Jobs gains **cinema mode** - a fullscreen wall board
  with live totals, a 30-minute inflow ladder, station health, the newest jobs and
  a ticker. Entry is the station-bar button or `?cinema=1`; exit is any key, a tap
  that did not drag, or leaving fullscreen. The board also ticks at the feed
  cadence instead of every second, and its timers pause while the tab is hidden.
  No API contract change.
- **API**: rebuilt for version parity; its source is unchanged since 1.0.13
  (retention and control routes are identical).

The tag was rebuilt once: the first publish was `65fa810`, then the board-tick
change landed immediately after and the same version was rebuilt from `0167ea2`
so the deployed tag matches the pushed source. No deployment had been recorded
against the earlier digest.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.14` | `sha256:5db22af3686c99e7934829ab4c001a454b5699620689f7fa97d381fbd74872e2` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.14` | `sha256:d81d6bc5e5adb2e2face6dee8aae0ae27b21e5eb60411f01fa3b4e2f76446ca8` |

`docker buildx imagetools inspect` returns those digests. The web image was also
checked from the inside: `/usr/share/nginx/html` carries `Cinema board` in the
entry bundle and `cinema-kpi` in the Web Control stylesheet, and its asset names
(`index-DkVByf_t.js`, `WebControlJobs-DDqyaGaG.js`) match a local Control build of
`0167ea2` made with `VITE_CONTROL_APP=true VITE_CONTROL_PLANE_VERSION=1.0.14`. So
the tag really does contain the pushed source.

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.14`; the PrintOps app image stays
`0.1.50`. Cinema mode is a Web Control UI feature - no station update, database
migration, or configuration change is involved.

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.14"
node scripts/publish-control-plane-images.mjs
```

# Web Control 1.0.13 / PrintOps App 0.1.50

Published for `linux/amd64` from commit `6b000a1` (2026-11-18).

- **App**: the API carries Web Control retention for `control_device_jobs`
  (per-station cap), `control_audit_logs` retention and archive expiry; the
  normal operator web bundle is unchanged. The Incoming Jobs pagination and
  redesign are in the Web Control web bundle.
- **Web Control**: API retention + Web UI (pagination, four-question Incoming
  Jobs layout, bilingual copy).

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.50` | `sha256:9da005725de3ab45330f979fc0add1b4beef8ec3fe49a85dd3afd0241395d5b2` |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.13` | `sha256:935395686473587c76c8c4f259b3d6fa0539f5da11a68d1833dc5cb7a36488a9` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.13` | `sha256:356bc80b921363ab4ddf7f87bbbb0ebb1027f0928c189931d3181dc81d8ed09e` |

`node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.50`
passed: health/version, SPA/assets/deep links, owner/login, SQLite persistence,
runner binary, single API worker.

Windows desktop installers, built with `npm run desktop:bundle`; release
verification passed and the OTA manifest is
`artifacts/prod-01/ota-manifest.json`:

| Installer | Size | SHA-256 |
| --- | --- | --- |
| `PrintOps_0.1.50_x64_en-US.msi` | 48,615,424 B | `20379fee5ab1d02fa9a511136a5468f9111a7c2c7233e704bffa5d280e6c68d6` |
| `PrintOps_0.1.50_x64-setup.exe` (NSIS) | 37,435,965 B | `ccbba4bd32ae7efe25a98e1096783c862c15906890659e5d4548dcaf3838559b` |

Deploy with `PRINTOPS_APP_VERSION=0.1.50` and
`PRINTOPS_CONTROL_PLANE_VERSION=1.0.13`. Both images include the retention
changes; update stations if the station-local `control_device_jobs` mirror must
also be pruned.

# Web Control 1.0.12

Published for `linux/amd64` with `node scripts/publish-control-plane-images.mjs`
(`PRINTOPS_IMAGE_PREFIX=registry.pg.xenex.io/printops-control-plane`,
`PRINTOPS_CONTROL_PLANE_VERSION=1.0.12`, `VITE_CONTROL_PLANE_VERSION=1.0.12`).

Fixes permanent OTA schema version alignment:
- `POST /api/v1/control/releases/import` derives `schemaVersion` / `minSupportedVersion` from `signedManifest` when provided and defaults to `CURRENT_SCHEMA_VERSION` instead of `8`.
- `ReleaseCatalogService.isCompatible()` rejects releases whose `schemaVersion < device.schemaVersion` so incompatible releases cannot be targeted.
- `WebControlReleases.tsx` exposes `Schema Version` and optional `ota-manifest.json` import in Import App, plus `Schema Version` editing in Manage Release.
- `GET /api/v1/control/releases/defaults` supplies `CURRENT_SCHEMA_VERSION` to the UI.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.12` | `sha256:a09cacfa45c28147e495b5cc6d6fb72a50bd36d319414101e5049dfd4a877fe8` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.12` | `sha256:a328dad22cd783b698ad6c5559816302069dcda49e0f04f9e49ee4c14b49ff54` |

# Web App PrintOps 0.1.49

Image: `registry.pg.xenex.io/printops-app:0.1.49` (`linux/amd64`).

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.49` | `sha256:77e004a666e2dcefaf1c6d7fead2f4d87902b561c28c62d2c8c86967e56c8c51` |

`node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.49` passed: health/version, SPA/assets/deep links, owner/login, SQLite persistence, runner binary, single API worker.

Windows desktop installers, built with `npm run desktop:bundle` (`apps/desktop/src-tauri/build.rs` reads `CURRENT_SCHEMA_VERSION=11` directly from `sqlite.schema.ts`; OTA manifest written to `artifacts/prod-01/ota-manifest.json` with `compatibility.schema_version: 11`):

| Installer | Size | SHA-256 |
| --- | --- | --- |
| `PrintOps_0.1.49_x64_en-US.msi` | 48,603,136 B | `7a516a64dbdfafb65373903791b9bb4ee8c65df876bae5ce1b0fc1cb5f47e9d7` |
| `PrintOps_0.1.49_x64-setup.exe` (NSIS) | 37,432,819 B | `4c4b7c9b1993361e960c7ccd727fafbe4815236731c7ae119b67d47163897aaa` |

# Web Control 1.0.11

Published for `linux/amd64` with local `docker buildx build --load` and
`docker push` from the working tree on top of `5ec1a57`. Both images contain the
incoming-jobs fix (job mirror sweep, per-station pull credential, `host:port`
discovery, `control_device_jobs` identity check) and the `apps/web/nginx.conf`
change that resolves the API upstream per request. The Web image is built with
`VITE_CONTROL_PLANE_VERSION=1.0.11`.

This release also fixes the empty Web Control shell (empty/legacy `allowedPages`,
missing catch-all route, `currentVersion` vs `appVersion`), hardens
`/control/local-jobs`, and adds runner terminate/delete with the "at least one
runner must remain" rule.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.11` | `sha256:d29c468094aef9550b46d2681bee8cf66249038ec4548defa532c1a4275dc8a8` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.11` | `sha256:46d8f1d3e9452e391ee94d0b23cf087a00b6da1496ae2634ae78d2907dc24b4a` |

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.11"
node scripts/publish-control-plane-images.mjs   # builds and pushes
```

Deploy with `PRINTOPS_CONTROL_PLANE_VERSION=1.0.11` and
`PRINTOPS_APP_VERSION=0.1.48` in the server env file; both sides must move together
because the station is what sends `recentJobs` and reports its job-mirror port.

# Web App PrintOps 0.1.48

Image: `registry.pg.xenex.io/printops-app:0.1.48` (`linux/amd64`).

Must be deployed together with Web Control 1.0.11: the station side is what attaches
`recentJobs` to its heartbeat (the only job-history path that crosses NAT), reports
`address:port` so the control plane pulls from the right port, and enforces the new
job-mirror credential.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-app:0.1.48` | `sha256:3fd20eb98588ed86e4dddf12bbdbdecafb4cf1c933488b1c4d3c7fa025bdf77c` |

`scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.48` passed: health/version,
SPA assets and deep links, owner setup/login, SQLite persistence across container
recreation, runner binary, single API worker.

Windows desktop installers, built with `npm run desktop:bundle` (release verification
passed; OTA manifest written to `artifacts/prod-01/ota-manifest.json`):

| Installer | Size | SHA-256 |
| --- | --- | --- |
| `PrintOps_0.1.48_x64_en-US.msi` | 48,603,136 B | `9dc12fbb6a3556da2203113664b72cfbd671708bbea44b55a9e0e5fe0b194dc6` |
| `PrintOps_0.1.48_x64-setup.exe` (NSIS) | 37,425,468 B | `37c425711d45b878b6a06353049e01d93eec2b95ed5fa1376b48fcea61495303` |

```sh
docker buildx build --platform linux/amd64 --load \
  -f infra/docker/Dockerfile.app \
  --build-arg APP_VERSION=0.1.48 \
  --build-arg SOURCE_REVISION="$(git rev-parse HEAD)" \
  -t registry.pg.xenex.io/printops-app:0.1.48 .
node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.48
docker push registry.pg.xenex.io/printops-app:0.1.48
```

The Windows desktop installers are built from the same source with
`npm run desktop:bundle` and carry the same fixes.

# Web Control 1.0.8

Published for `linux/amd64` with local `docker build` and `docker push`.
The API and Web images use the source from commit `4d9aca0`, with
`VITE_CONTROL_PLANE_VERSION=1.0.8` for the Web image.

| Image | Verified registry digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.8` | `sha256:3008aea81311bdf3960e6d28208b7ff2a66b05eb485ebe26df37e334c907edca` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.8` | `sha256:431b91737f714a27bcaa3281cb2d72634204f4374841245cee58e1c21519ce8e` |

# Web Control 1.0.6

Published for `linux/amd64` from app release `0.1.45`, commit
`35ede634860ede45030cbffed1964ff0e56049be`.

[Successful GitHub Actions publish](https://github.com/phcaradanai/print_ops/actions/runs/43359859445)

| Image | Published digest |
| --- | --- |
| `registry.pg.xenex.io/printops-control-plane-api:1.0.6` | `sha256:4f9c610efa415c3c495fe9b1007e6bf71ce1710be6be4cded862341040c45659` |
| `registry.pg.xenex.io/printops-control-plane-web:1.0.6` | `sha256:d129f2dbdf1e75bab30433f024db5377850b5220d8c678ab38fd84bdbf3270a1` |

Previous: 1.0.5 (app `0.1.39`, commit `128d744`), api
`sha256:a1273c0ec0ea9240b323916c9f3cf3fb5ce101ea9822115bf2918e372feb5034`, web
`sha256:959cf03281105e98e88ec9129bbb0d78c724e9fe42e53ba2192ada8d990df273`.

Manual publish from a Docker build host:

```powershell
$env:PRINTOPS_IMAGE_PREFIX = "registry.pg.xenex.io/printops-control-plane"
$env:PRINTOPS_CONTROL_PLANE_VERSION = "1.0.6"
node scripts/publish-control-plane-images.mjs
```


# Web App PrintOps 0.1.45

Image: `registry.pg.xenex.io/printops-app:0.1.45` (`linux/amd64`).

Status: published. Registry digest
`sha256:c8056eecce1f55cf2de3ff607cdc08b43d5dda66228b2030a47f5e678be40bf8`.

Build source: `35ede634860ede45030cbffed1964ff0e56049be` on `main`. Built and
pushed from a local Docker Desktop host (not the GitHub workflow).

Verification: `scripts/smoke-app-image.mjs` passed (health/version, SPA
assets/deep links, owner setup/login, SQLite persistence after recreation,
runner binary, single API worker). The workflow-only checks (full test suite,
Compose validation, Chromium Thai-label rendering via `smoke-cups-render.mjs`)
were not run for this publish.

This image packages the normal PrintOps operator application (not Web Control),
the API, and an optional Linux Go runner. App versions are synchronized at
`0.1.45`; Web Control is `1.0.6`. The Windows desktop installers for `0.1.45`
were built from the same commit and passed `release:verify`.

## Linux printing flow

The normal operator UI and API run on Linux. The API is the sole print worker:
`template + paper profile -> existing HTML renderer -> Chromium PDF -> CUPS queue
+ Linux printer driver -> network printer`. Native ZPL/TSPL/EPL/DPL/PCL payloads
can be submitted explicitly as raw jobs through a configured CUPS queue.

- Template/profile geometry, rotation, flips and calibration use the existing
  rendering helpers. The HTML PDF uses the label face size, excluding feed gap.
- Chromium, Thai-capable Noto fonts, and CUPS client tools are included.
- Configure printer drivers and queues once on the Linux server; clients use the
  browser and need no PrintOps executable or printer driver.
- `PRINTOPS_LOCAL_WORKER=true`; the Go runner is included but is not started and
  its job loop defaults to disabled. Do not start a second worker for this queue.
- A CUPS job receipt is **UNVERIFIED**, not physical delivery proof. Submission
  errors after an attempt are also UNVERIFIED; no automatic submission retry.
- This is a general driver-based integration, **not a guarantee that every
  printer supports driverless PDF**. Each queue needs a compatible Linux driver
  or a compatible native command language. A Windows driver cannot run here.
- First physical acceptance target: POSTEK G2000 with the existing sticker
  template/profile. The vendor manual documents PPLE/PPLZ; do not assume TSPL.
  A compatible Linux CUPS driver/configuration and a physical output check are
  still required. No G2000 hardware was available in the build environment.

## Deploy the application UI/API

PrintOps manages the CUPS queues of a station itself, the same way it manages
the Windows spooler on a Windows station, so a fresh Linux station needs no
host-side `lpadmin` step:

1. Start CUPS on the station. The app Compose files mount
   `/run/cups/cups.sock`; the server stack sets `CUPS_SERVER=cups:631` for its
   bundled `printops-cups` service.
2. Open **Printers → Add CUPS printer**. Keep the default socket (or enter the
   CUPS address), then save the CUPS administrator account once if CUPS
   demands one. `CUPS_ADMIN_USER`/`CUPS_ADMIN_PASSWORD` are an environment
   alternative; otherwise the account is stored in `data/cups-admin.json`
   (mode 0600) on the station only.
3. Use **Find a printer and add it to CUPS**: enter the printer IP, a range or
   a CIDR, press **Search**, then **Create queue**. PrintOps reads the device
   over IPP, creates the queue with the driverless IPP Everywhere PPD, resumes
   and accepts the destination, and registers the printer as
   `cups://<queue>`. A stopped queue or a missing `cups-filters` package is
   reported as a warning on the same dialog.

A printer with no IPP endpoint (raw 9100 only, or USB without a CUPS backend)
still needs a vendor PPD that PrintOps cannot choose for the operator; the
manual path below remains supported for those devices.

Install and start CUPS on the Linux host, then install the compatible printer
driver and create its network queue (for example `POSTEK_G2000`). Verify that
`lpstat -p POSTEK_G2000` sees it and `/run/cups/cups.sock` exists. The Compose file
mounts that socket into the app and refuses to create a directory in its place.
CUPS drivers/filters are installed on the host, not in the application image.
Do not create a raw queue for HTML/PDF and expect the printer to interpret PDF.
Use a dedicated printer queue (not a class with automatic failover), and disable
CUPS job replay on backend errors during host setup:

```sh
sudo lpadmin -p POSTEK_G2000 -o printer-error-policy=abort-job
```

The application does not retry submissions; this host policy also prevents CUPS
from being configured to retry a partially delivered job. See the
[OpenPrinting error-policy reference](https://openprinting.github.io/cups/doc/admin.html).
Never manually restart a submitted job until its physical outcome is checked.

Register the configured queue via authenticated `POST /api/printers`, for example:

```json
{
  "code": "POSTEK_G2000",
  "name": "Postek G2000",
  "protocol": "cups",
  "connectionUri": "cups://POSTEK_G2000",
  "metadata": {},
  "isActive": true
}
```

Import/reuse the existing templates and profiles, then bind them to this printer.
Existing Windows `spooler://...` bindings must be changed to the new CUPS printer;
copying a Windows database alone does not migrate its driver or bindings.
During cutover, stop the old client executors before switching intake or
restoring a copy of their queue on the server.

Use the registry-only stack file `infra/docker/docker-compose.app.stack.yml`
(Docker Compose v2 or Portainer Standalone; not `docker stack deploy`/Swarm).
It pulls `registry.pg.xenex.io/printops-app:0.1.45`, binds the CUPS socket,
keeps data in the named volume `app_data`, and adds a healthcheck and log
rotation.

Copy the stack file and `infra/docker/app.env.example` to the Linux server, save
the env file as `/etc/printops/printops-app.env` (`chmod 600`), and set
`PRINTOPS_APP_JWT_SECRET` to the output of `openssl rand -hex 32`. Then:

```sh
docker compose --env-file /etc/printops/printops-app.env -f docker-compose.app.stack.yml config --quiet
docker compose --env-file /etc/printops/printops-app.env -f docker-compose.app.stack.yml pull
docker compose --env-file /etc/printops/printops-app.env -f docker-compose.app.stack.yml up -d
curl -fsS http://127.0.0.1:8081/api/health   # expect "version":"0.1.45"
```

In Portainer, create a Standalone stack from the file and enter the same
variables. To upgrade later, change `PRINTOPS_APP_VERSION` and run `pull` and
`up -d` again. Never use `down -v`; it deletes `app_data`.

Put the loopback listener behind the existing HTTPS reverse proxy. On first
access, complete owner setup. Retain and back up the `app_data` volume across
upgrades. It is separate from Web Control storage.
`infra/docker/docker-compose.app.yml` remains equivalent for plain Compose use.

## Build and publish

The `Publish PrintOps App image` GitHub Actions workflow tests the Go runner,
builds the Linux image, smoke-tests health/version, SPA assets and deep links,
owner setup/login and SQLite persistence across container recreation, validates
Compose and real Chromium rendering of a 60×30 mm Thai label, then pushes the
verified version tag. No physical printer is contacted.

Manual equivalent on a Docker build host, from the repository root:

```sh
docker buildx build --platform linux/amd64 --load \
  -f infra/docker/Dockerfile.app \
  --build-arg APP_VERSION=0.1.45 \
  --build-arg SOURCE_REVISION="$(git rev-parse HEAD)" \
  -t registry.pg.xenex.io/printops-app:0.1.45 .
node scripts/smoke-app-image.mjs registry.pg.xenex.io/printops-app:0.1.45
docker push registry.pg.xenex.io/printops-app:0.1.45
docker buildx imagetools inspect registry.pg.xenex.io/printops-app:0.1.45
```
