---
name: PrintOps
description: Hospital print operations — Spatial Hardware Hub & Bento. Calm alabaster canvas, crisp white ceramic cards, frosted floating dock, obsidian controls, and Ocean Teal focus accents.
colors:
  primary: "#13161b"
  primary-strong: "#0d1014"
  primary-hover: "#262b34"
  primary-pressed: "#090b0f"
  accent: "#0e7490"
  neutral-deep: "#101828"
  neutral-page: "#f1f2ee"
  neutral-surface: "#ffffff"
  neutral-paper: "#f8f9f6"
  neutral-subtle: "#ebede8"
  neutral-border: "#e7e9f0"
  neutral-border-strong: "#d0d5dd"
  neutral-text: "#344054"
  neutral-text-muted: "#525b6c"
  neutral-inverse: "#101828"
  canvas-ink: "#111827"
  canvas-gutter: "#0f172a"
  canvas-edge: "#334155"
  canvas-line: "#94a3b8"
  canvas-text: "#e5e7eb"
  canvas-caret: "#a5b4fc"
  semantic-success: "#a6e3a1"
  semantic-warning: "#f9e2af"
  semantic-error: "#f38ba8"
  semantic-info: "#89b4fa"
  semantic-neutral: "#9399b2"
  semantic-progress: "#fab387"
  state-danger-surface: "#fee2e2"
  state-danger-text: "#991b1b"
  state-warning-surface: "#fef3c7"
  state-warning-text: "#92400e"
  state-success-surface: "#e6f7e6"
  state-success-text: "#2d6a2d"
  state-info-surface: "#e8f4f8"
  state-info-text: "#0e7490"
  danger-action: "#9f1239"
  danger-action-hover: "#830e2e"
  device-ok: "#2d6a2d"
  device-busy: "#c2410c"
  device-down: "#9f1239"
  device-unknown: "#6b7280"
  nav-bg: "rgba(255, 255, 255, 0.80)"
  nav-text: "#475467"
  nav-active: "#13161b"
  nav-button: "#ebede8"
  status-accepted: "#0e7490"
  status-validated: "#0891b2"
  status-queued: "#1d4ed8"
  status-dispatched: "#6d28d9"
  status-printing: "#c2410c"
  status-success: "#166534"
  status-unverified: "#92400e"
  status-failed: "#9f1239"
  status-timeout: "#78350f"
  status-cancelled: "#374151"
  status-duplicate: "#4b5563"
typography:
  headline:
    fontFamily: "system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.3
  title:
    fontFamily: "system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.05em"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
    fontSize: "0.8rem"
    fontWeight: 400
    lineHeight: 1.35
  stat:
    fontFamily: "system-ui, sans-serif"
    fontSize: "2rem"
    fontWeight: 700
    lineHeight: 1.2
  action:
    fontFamily: "system-ui, sans-serif"
    fontSize: "0.825rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.012em"
rounded:
  sm: "6px"
  md: "10px"
  lg: "16px"
  xl: "16px"
  hero: "20px"
  pill: "9999px"
spacing:
  xs: "0.35rem"
  sm: "0.5rem"
  md: "0.75rem"
  lg: "1rem"
  xl: "1.25rem"
  "2xl": "1.5rem"
  "3xl": "2rem"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.neutral-surface}"
    typography: "{typography.action}"
    rounded: "{rounded.md}"
    padding: "0.48rem 1.15rem"
    height: "38px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.neutral-surface}"
  button-secondary:
    backgroundColor: "{colors.neutral-surface}"
    textColor: "{colors.neutral-text}"
    typography: "{typography.action}"
    rounded: "{rounded.md}"
    padding: "0.48rem 1.15rem"
    height: "38px"
  button-danger:
    backgroundColor: "{colors.danger-action}"
    textColor: "{colors.neutral-surface}"
    typography: "{typography.action}"
    rounded: "{rounded.md}"
    padding: "0.48rem 1.15rem"
    height: "38px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.neutral-text-muted}"
    typography: "{typography.action}"
    rounded: "{rounded.md}"
    padding: "0.48rem 1.15rem"
    height: "38px"
  button-disabled:
    backgroundColor: "{colors.neutral-subtle}"
    textColor: "{colors.neutral-text-muted}"
    rounded: "{rounded.md}"
    height: "38px"
  button-touch:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.neutral-surface}"
    rounded: "{rounded.md}"
    padding: "0.65rem 1.45rem"
    height: "44px"
  card-panel:
    backgroundColor: "{colors.neutral-surface}"
    textColor: "{colors.neutral-text}"
    rounded: "{rounded.lg}"
    padding: "{spacing.xl}"
  input-standard:
    backgroundColor: "{colors.neutral-surface}"
    textColor: "{colors.neutral-text}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0.5rem 0.7rem"
    height: "38px"
  input-compact:
    backgroundColor: "{colors.neutral-surface}"
    textColor: "{colors.neutral-text}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0.38rem 0.6rem"
    height: "34px"
  filter-chip:
    backgroundColor: "{colors.neutral-surface}"
    textColor: "{colors.neutral-text-muted}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0.25rem 0.7rem"
    height: "34px"
  filter-chip-selected:
    backgroundColor: "{colors.state-info-surface}"
    textColor: "{colors.primary-hover}"
    rounded: "{rounded.pill}"
  status-badge:
    backgroundColor: "transparent"
    textColor: "{colors.status-success}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "3px 9px"
    height: "24px"
  metric-tile:
    backgroundColor: "{colors.neutral-surface}"
    textColor: "{colors.neutral-deep}"
    typography: "{typography.stat}"
    rounded: "0px"
    padding: "{spacing.lg}"
  metric-tile-attention:
    backgroundColor: "{colors.state-warning-surface}"
    textColor: "{colors.state-warning-text}"
    rounded: "0px"
    padding: "{spacing.lg}"
  table-head:
    backgroundColor: "{colors.neutral-subtle}"
    textColor: "{colors.neutral-text}"
    typography: "{typography.label}"
    padding: "0.62rem 0.75rem"
    height: "42px"
  table-cell:
    backgroundColor: "{colors.neutral-surface}"
    textColor: "{colors.neutral-text}"
    typography: "{typography.body}"
    padding: "0.68rem 0.75rem"
  code-canvas:
    backgroundColor: "{colors.canvas-ink}"
    textColor: "{colors.canvas-text}"
    typography: "{typography.mono}"
    rounded: "{rounded.lg}"
    padding: "{spacing.md}"
  code-canvas-gutter:
    backgroundColor: "{colors.canvas-gutter}"
    textColor: "{colors.canvas-line}"
    typography: "{typography.mono}"
    width: "2.75rem"
  code-block:
    backgroundColor: "{colors.neutral-subtle}"
    textColor: "{colors.neutral-text}"
    typography: "{typography.mono}"
    rounded: "{rounded.md}"
    padding: "{spacing.md}"
  dialog-panel:
    backgroundColor: "{colors.neutral-surface}"
    textColor: "{colors.neutral-text}"
    rounded: "{rounded.xl}"
    padding: "{spacing.2xl}"
    width: "620px"
  drawer-panel:
    backgroundColor: "{colors.neutral-surface}"
    textColor: "{colors.neutral-text}"
    padding: "{spacing.lg}"
    width: "31rem"
  nav-link:
    backgroundColor: "transparent"
    textColor: "{colors.nav-text}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "0.38rem 0.6rem 0.38rem 0.85rem"
    height: "38px"
  nav-link-active:
    backgroundColor: "rgba(30, 102, 245, 0.15)"
    textColor: "{colors.neutral-surface}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "0.38rem 0.6rem 0.38rem 0.85rem"
    height: "38px"
---

# Design System: PrintOps

## 2026-12 Spatial Hardware Hub (supersedes conflicting rules below)

PrintOps upgrades from a persistent left-hand rail to the **2026 Spatial Hardware Hub & Bento** design approved from the Dribbble benchmark and interactive prototype:

- **Palette**: Warm Alabaster canvas (`#f1f2ee`), crisp white ceramic cards (`#ffffff`), frosted-glass floating dock (`rgba(255, 255, 255, 0.80)` with 20px backdrop blur), high-contrast Obsidian primary controls (`#13161b`), and Ocean Teal (`#0e7490`) for keyboard focus rings, links, and active operational callouts.
- **Navigation Shell**: On desktop (`min-width: 861px`), the 200px left sidebar is retired in favor of a top Floating Frosted-Glass Pill Dock holding the 5 daily operator routes (localized into plain everyday Thai as `ภาพรวม`, `งานพิมพ์`, `เครื่องพิมพ์`, `โปรไฟล์กระดาษ`, `แบบพิมพ์`), paired with a live SSE status pill (`LiveStreamPill`), global `Ctrl+K` `CommandPalette`, and an `IT & Admin` slide-over drawer (`ItAdminDrawer`) housing device discovery, routing/sandbox, webhooks, and administration routes. Mobile viewports (`<= 860px`) keep the accessible focus-trapped off-canvas drawer. All 26 routes and `allowedPages` permission checks remain intact.
- **Truthful Live Events & Hardware Twins**: Printer and job activity visuals (`PrinterHardwareVisual` and `JobFlowTrack`) consume real `LiveEventsProvider` updates (`GET /api/v1/events/stream`, plus fallback polling) and never fabricate motion or idle animations when idle. Hardware LEDs bind strictly to `--device-*` tokens; job stage pills bind strictly to `--status-*` tokens.
- **Radii & Accessibility**: Controls stay `10px`, cards `16px`, hero/drawer panels `20px`, and dock/pills `9999px`, while `--neutral-text-muted` (`#525b6c`) maintains WCAG AA contrast (>= 5.80:1 across all light surfaces) and the seven-rung typography scale remains unchanged.

## 2026-11-12 retheme (supersedes conflicting rules below)

The owner supplied a concept board (light sidebar, indigo primary, soft cards) and it outranks the earlier "Lab Notebook" look under the authority order in `docs/design/visual-direction.md`. The tokens above already carry the new values; where the prose below still describes the old world, this section wins:

- **Primary is indigo** `#4f46e5` (hover `#4338ca`, pressed `#3730a3`). The board's `#6366f1` gives white text only 4.47:1, so it is used only as a tint, never as a text-bearing fill.
- **The navigation rail is light**: white surface, slate `#475467` labels, a 1px right rule, and the active route shown as a 10% indigo pill with indigo text. The 3px leading bar is retired. Focus on the rail uses the ordinary `--primary` outline.
- **Page canvas is cool gray** `#f6f7fb`; text is `#101828` / `#344054` / muted `#5d6679` (≥5:1 on every light surface, enforced by `designTokens.test.ts`).
- **Corners**: 6px compact, 8px controls, 12px cards, panels, tables and metric cards. Dialogs stay at 12px.
- **Depth**: top-level surfaces (panel, card, table card, metric card) carry `--shadow-card`, a hairline two-layer lift. Anything nested inside a surface stays flat; depth never stacks. Overlays keep the floating shadows.
- **Metrics** are separate cards in a gapped grid, label above value, values sharing a bottom line. The joined strip is retired.
- **Tabs** are underline tabs: a ruled strip, the selected tab marked by a 2px indigo underline and indigo text.
- **Job status badges** are soft pills: a 10% tint of the status color, a 35% border, the verdict icon and the literal label. Color is still never the only signal.
- **Row actions** are one line of 32px bordered icon buttons, overflow in a ⋯ menu. A row-level danger trigger is outlined rose; filled rose is only for the final confirmation.
- **Page header actions** are 44px tall; the freshness stamp leads and the primary command ends the row.
- **Fonts** stay system-native: Inter (shown on the board) has no Thai glyphs and the product must install offline.

## Overview

**Creative North Star: "The Lab Notebook"**

PrintOps feels like a well-kept clinical notebook: precise, calm, and trustworthy. Every element is a deliberate record, placed for rapid scanning rather than decoration. The interface recedes behind the operator's task while keeping physical-output consequences unmistakable.

The system is light-first and restrained. Familiar system typography, compact controls, quiet borders, and flat reading surfaces suit long shifts under fluorescent hospital lighting. Brand character comes from disciplined blue accents, exact spacing, bilingual resilience, and honest operational states — not visual spectacle. Every route is built from the same anatomy: a bounded measure, a ruled header, a body of surfaces, and an optional detail and footer region beneath it. Two pages of the same kind should differ in content, never in skeleton.

The notebook has two papers. Most of the product is light: white surfaces on page gray, read at a glance. Where the operator authors or inspects exact machine text — a template body, a webhook payload — the surface flips to the **Evidence Canvas**, a dark, line-numbered field that says *this is literal, and whitespace counts*. Motion is limited to short state feedback and spatial transitions that explain where an overlay or drawer came from, with a global reduced-motion fallback. The visual system rejects flashy SaaS gradients, terminal-dense data walls, generic component-library styling, and dark application chrome.

**Key Characteristics:**

- Light-first surfaces tuned for clinical workstations, with one sanctioned dark canvas for authored code
- A single route anatomy — bounded measure, ruled header, body, detail, footer — shared by every page
- Flat-by-default depth with elevation reserved for overlays and drawers
- System-native sans-serif typography with monospace reserved for technical evidence
- One action-blue family, plus separate axes for job status and device condition
- Restrained surface corners with pills reserved for compact status and filtering
- Keyboard-complete controls, 44px touch targets, forced-colors support, and equal English/Thai support

## Colors

The palette is clinical and low-noise: cool neutrals carry structure, action blue carries interaction, and semantic colors communicate operational meaning with text or shape as a second channel. Tints and mixes are derived from the accent with `color-mix()` rather than added as new literals — the palette grows by dilution, not by invention.

### Primary

- **Action Blue** (#1e66f5): The sole interactive accent for primary actions, links, focus indicators, selected controls, and active navigation markers.
- **Action Blue Strong / Hover / Pressed** (#2563eb / #1654d1 / #1d4ed8): A compact state family for interactive emphasis. Use the observed state token that matches the component; do not improvise another blue.
- **Derived tints**: selection and hover washes are `color-mix(in srgb, var(--primary) N%, var(--neutral-surface))` — 3% for row hover, 4% for tinted heads, 15–40% for selected borders. Never hand-pick a pale blue when a mix expresses the same relationship.

### Semantic

- **Soft Green, Pale Amber, Muted Rose, Powder Blue, Warm Peach, and Slate** (#a6e3a1 / #f9e2af / #f38ba8 / #89b4fa / #fab387 / #9399b2): Broad success, warning, error, information, in-progress, and neutral families for surfaces, device state, and supportive feedback.
- **State Surface / Text Pairs** (#fee2e2 / #991b1b, #fef3c7 / #92400e, #e6f7e6 / #2d6a2d, #eff6ff / #1e40af): Accessible pale backgrounds with dark semantic text for alerts, inline validation, tinted metric tiles, and explanatory safety messages.
- **Consequence Rose** (#9f1239, hover #830e2e): Reserved for destructive actions and actions that may produce irreversible or physical consequences.

### Job Status

Eleven outlined statuses, each carrying its literal server string as text. Border and text share one contrast-safe color on white; the fill stays transparent.

- **Outlined Job Status Colors** (#0e7490 accepted / #0891b2 validated / #1d4ed8 queued / #6d28d9 dispatched / #c2410c printing / #166534 success / #92400e unverified / #9f1239 failed / #78350f timeout / #374151 cancelled / #4b5563 duplicate): every one clears 6:1 against white; the map in `statusColors.ts` records the measured ratio per status so a future swap is re-verified rather than assumed. `UNVERIFIED` is amber caution, never failure rose, because a page may already exist.

### Device Condition

A **separate axis** from job status, and deliberately so: a job status is a record of what happened to one print, a device condition is the live state of hardware or a service.

- **Device OK / Busy / Down / Unknown** (#2d6a2d / #c2410c / #9f1239 / #6b7280): rendered as a dot plus the condition as text. An unrecognised condition resolves to Unknown rather than being guessed.

### Evidence Canvas

The dark authoring surface, used only inside a code or payload editor.

- **Canvas Ink** (#111827): the editable field. Shares its value with Almost Black, the tooltip surface — the darkest plane in the system is one color.
- **Canvas Gutter** (#0f172a): the line-number rail, one step deeper than the field so the numbers read as furniture, not content.
- **Canvas Edge** (#334155): the rail divider and resting border.
- **Canvas Line** (#94a3b8): line numerals and placeholder text.
- **Canvas Text / Caret** (#e5e7eb / #93c5fd): authored content, and a blue caret that ties the canvas back to Action Blue.

### Neutral

- **Deep Navy** (#1e1e2e): Primary dark anchor for navigation, headings, and selected high-emphasis controls.
- **Page Gray** (#f5f5f5): Application canvas behind reading surfaces.
- **White Surface** (#ffffff): Cards, dialogs, fields, tables, and proof paper.
- **Paper White** (#f8fafc): Recessed working surfaces inside a white panel — sticky variable palettes, editor sidebars, inset reference regions. Use it where a region belongs to a panel but should not read as another card.
- **Warm Subtle Gray** (#f0f0f0): Table heads, gutters, secondary regions, disabled controls, and selected neutral bands.
- **Border Gray / Strong Border Gray** (#e5e7eb / #d1d5db): Structural separation and editable-control boundaries.
- **Body Gray / Muted Gray** (#374151 / #5f6673): Default and secondary text. Muted Gray is the lightest gray that clears 4.5:1 on every light surface, including Page Gray and Warm Subtle Gray (the earlier #6b7280 failed both; `designTokens.test.ts` now enforces this). Muted text must remain readable; never use placeholder contrast for operational information.
- **Almost Black** (#111827): Tooltips and other maximum-contrast floating surfaces.
- **Lavender Navigation Text / Dark Slate Navigation Button** (#cdd6f4 / #313244): Secondary content and controls on the dark navigation rail.

### Named Rules

**The One Accent Rule.** Action Blue is the only non-semantic accent. Its restraint makes focus, selection, and the next safe action immediately recognizable.

**The Dilution Rule.** New shades of an existing role are produced with `color-mix()` against `--primary`, `--neutral-surface`, or a state token — never typed as a fresh hex. A literal color in a stylesheet is a claim that no existing token could express it, and that claim is almost always false.

**The Literal Status Rule.** Never merge, rename, or imply a server status through color alone. Preserve the literal label, pair it with a contrast-safe outline or explicit text, and keep `UNVERIFIED` visually distinct from `FAILED`.

**The Two Axes Rule.** Job status and device condition are different vocabularies and must never borrow each other's colors or components. `StatusBadge` is for jobs; `StatusIndicator` and `StatusDot` are for devices and services.

**The Consequence Color Rule.** Rose signals destructive or physically consequential action, not ordinary emphasis. Routine primary actions remain blue or neutral.

## Typography

**Display Font:** System-native sans-serif with platform fallback.
**Body Font:** System-native sans-serif with platform fallback.
**Label/Mono Font:** System-native sans-serif for labels; system monospace for identifiers, code, payloads, and trace evidence.

**Character:** Neutral, immediate, and fatigue-resistant. A single sans-serif family keeps the interface familiar in English and Thai; monospace creates a distinct evidence layer without turning the whole product into a developer console. Body text sets `font-synthesis: none` and `text-rendering: optimizeLegibility` so neither script gets a faked weight.

### Hierarchy

- **Headline** (600, 1.5rem, 1.3): One page title per surface. Page titles carry `-0.015em` tracking and `text-wrap: pretty` so a two-line bilingual title breaks on sense, not on width.
- **Title** (600, 1rem, 1.4): Card, panel, dialog, and focused-workspace headings.
- **Stat** (700, 2rem, 1.2, tabular numerals): At-a-glance dashboard values only. A secondary metric row steps down to Headline size rather than inventing a rung between the two.
- **Body** (400, 0.875rem, 1.5): Forms, tables, descriptions, and operational copy. Prose measures cap at 72ch.
- **Action** (600, 0.825rem, 1.4, 0.012em, token `--font-action-size`): Button and control labels, and secondary meta text that needs one step above Label. The tracking is barely-there optical correction, not a style.
- **Label** (600, 0.75rem, 1.4): Compact metadata, table headers, field labels, and column names.
- **Mono** (400, 0.8rem, 1.35): Job IDs, template identifiers, URIs, payloads, printer addresses, and trace values. Inside the Evidence Canvas, line-height opens to 1.65 so line numbers stay legible against long wrapped rows.

### Named Rules

**The Seven Rung Rule.** Text sizes come only from the scale tokens — `--font-label-size` 0.75rem, `--font-mono-size` 0.8rem (monospace only), `--font-action-size` 0.825rem, `--font-body-size` 0.875rem, `--font-subheading-size` 1rem, `--font-heading-size` 1.5rem, `--font-stat-size` 2rem. The one sanctioned exception is the job verdict headline, a fluid `clamp(1.5rem, …, 1.875rem)`, because it is the single statement the Job Detail page exists to make. A literal sub-1rem `font-size` in a stylesheet fails `designTokens.test.ts`.

**The Single Family Rule.** Use system fonts only. Do not load display fonts or create a decorative headline layer.

**The Evidence Layer Rule.** Use monospace only where the exact string matters operationally; ordinary prose and labels stay sans-serif.

**The Thai Integrity Rule.** Uppercase and letter-spacing are Latin-only treatments and are **opt-in, never structural.** Table headers, field labels, fieldset legends, and nav group headings all render at `text-transform: none; letter-spacing: 0` — the earlier uppercase treatment was removed because it does nothing for Thai and breaks its glyph clusters. The `caps` prop on `Text` exists for Latin strings the product controls; it must never be applied to localized copy.

**The Wrapping Rule.** Operational strings wrap; they do not disappear. Cells, descriptions, and labels use `overflow-wrap: anywhere` and `text-overflow: clip` rather than an ellipsis, so a truncated identifier can never be mistaken for a complete one.

## Layout

### Route anatomy

Every page is the same skeleton, expressed by `PageScaffold` and the `.ops-page` contract. The scaffold is a grid of four named regions — **header, body, detail, footer** — separated by `--page-region-gap` (2rem, tightening to 1.25rem below 1024px). Within the body, sections are separated by `--page-section-gap` (1.25rem, tightening to 1rem). The detail and footer regions are introduced by a 1px top rule, so a page reads as ruled sheets rather than floating fragments.

Measure is bounded, not fluid. `--page-content-standard` (72rem) is the default reading width for forms, settings, and record pages; `--page-content-wide` (96rem) is for dense operational tables and split workspaces; a `full` variant exists for surfaces that genuinely own the viewport. All three center with `margin-inline: auto`. Prose inside a header, section description, or panel description caps at 72ch independently of the container.

The shell is a fixed 200px navigation rail beside a scrolling main canvas at 1025px and above. A 56px topbar carries breadcrumb, language controls, user identity and the separate Web Control connection indicator. Browser and Tauri reuse this shell; native window controls remain outside the React content.

### Responsive behavior

**1024px is the primary transition.** At and below it: multi-column grids collapse to one column, page headers and section headings stack their copy above their actions, resource toolbars go vertical, panels stack their header rows, drawers go full width, main padding drops to 1rem, and responsive tables become labelled record cards. Coarse pointers get the same treatment through `(pointer: coarse)`, independent of width.

At 1024px and below navigation becomes an off-canvas drawer at `min(20rem, 88vw)` with a persistent 44px trigger. The closed drawer is inert; opening traps keyboard focus, dismissal restores the trigger, and choosing a route focuses main content. Other breakpoints retain the editor/preview and responsive-table adaptations: 1100px reduces dense forms, 860px stacks editing workspaces, 760px tightens main padding to 0.75rem, and 520px stacks record-card cells while keeping that 0.75rem inline gutter (never tighter — text against the screen edge reads as a bug). Webhooks also adapts to its container width.

### Overflow discipline

Every flex and grid child sets `min-width: 0`; every grid track uses `minmax(0, 1fr)`. Tables scroll inside their own frame with `scrollbar-gutter: stable both-edges` and `overscroll-behavior-inline: contain`, so a horizontal table never drags the page with it. Action rows and bilingual labels wrap rather than compress.

**The One Task Per Mobile View Rule.** On narrow screens, show the list or the focused maintenance task — not both side by side. Navigation back to the parent context must remain explicit.

**The Touch Floor Rule.** Interactive targets are at least 44px on coarse pointers and below 1024px, even when their desktop visual footprint remains compact. Text inputs additionally take `font-size: max(1rem, 16px)` there, because iOS zooms anything smaller.

**The One Skeleton Rule.** A new page composes `PageScaffold`, `PageHeader`, `PageSection`, and `PageFooter`. It does not invent a competing page frame, and it does not add another global stylesheet to correct one.

## Elevation & Depth

The system is flat by default, and the shared experience layer enforces it: panels, cards, and record cards are explicitly reset to `box-shadow: none`. Page Gray behind White surfaces, quiet borders, and selected-state tints carry nearly all hierarchy. Shadows appear only when a surface truly floats above the current plane, moves over it, or must be found immediately.

### Shadow Vocabulary

- **Subtle Surface** (`box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05)`): Rare separation for a sticky action bar or preview paper when a border alone is insufficient.
- **Floating Panel** (`box-shadow: 0 8px 24px rgba(0, 0, 0, 0.08)`): Login panels and drawers.
- **Popover** (`box-shadow: 0 8px 24px rgba(17, 24, 39, 0.14)`): Dialogs, menus, and anchored floating content that must remain distinct over white surfaces.
- **Drawer** (`box-shadow: -4px 0 24px rgba(0, 0, 0, 0.12)`): Side drawers with directional depth.

Backdrops are dark translucent neutrals, not blurs: `rgba(30, 30, 46, 0.45)` for dialogs, `rgba(17, 24, 39, 0.42)` for drawers, `rgba(17, 24, 39, 0.72)` for the full-screen paper preview, which is darker because the artifact behind it is the point.

### Named Rules

**The Flat-By-Default Rule.** Cards and page regions are border-defined at rest. Add a shadow only when the element floats above, moves over, or must be distinguished from the current plane.

**The Directional Depth Rule.** Drawers cast depth away from their attached edge; centered overlays use ambient depth. Shadow direction must explain spatial origin.

**The Rule Line Rule.** Within a page, separation is a 1px border in Border Gray — under the header, above the detail and footer regions, between table rows, around every panel. Depth is for things that leave the page; rules are for things that structure it.

## Shapes

The dominant form language is gently squared: 4px for compact internal elements, 6px for controls, and 8px for cards, panels, tables, and the Evidence Canvas. Borders are thin and quiet, becoming stronger only for fields, selected controls, and focus. Circular geometry is reserved for avatars, condition dots, metric dots, and iconography.

12px is reserved for floating dialogs. Sign-in and connection-recovery panels use the same restrained 8px corners as the reference boards; ordinary reading surfaces stay at 4–8px.

Full pills are a functional exception for filter chips, outlined status badges, and count bubbles. They distinguish compact categorical state from rectangular actions.

The active navigation item is marked by a 3px Action Blue bar with a 0 2px 2px 0 radius, pinned to the rail edge and scaling in on the Y axis — the one piece of decorative geometry in the system, and it is load-bearing for orientation.

**The Restrained Corner Rule.** Use 4–8px corners for ordinary surfaces and controls, 12px for floating overlays, and full pills only for status or filtering — never for primary buttons or large containers.

## Components

Components feel precise and operator-grade: compact on desktop, comfortably targetable on touch devices, visibly focusable, and explicit about disabled or busy state.

### Shared Component Architecture

The implementation follows a composition ladder. Atoms, molecules, and composites live in `apps/web/src/components/ui`; page-frame molecules and organisms (`PageHeader`, `PageSection`, `PageFooter`, `SectionHeading`, `Pagination`, `SearchField`, `SelectFilter`, `PageScaffold`, `ResourceToolbar`) live in `components/molecules` and `components/organisms`. Everything public is re-exported from `components/ui/index.ts`; pages import from there and keep only feature-specific behavior locally.

Repeated layout uses `Stack`, `Inline`, and `Grid` token gaps rather than page-local margin chains. A responsive `DataTable` keeps one semantic DOM tree and becomes labelled record cards on narrow screens; desktop and mobile must not mount duplicate interactive forms. New shared patterns require typed props, accessible semantics, token-based styling, a representative migration, and a semantic test. The maintenance guide and component inventory live in `apps/web/src/components/ui/README.md`.

### Focus

Three idioms, chosen by surface rather than by component:

- **Controls on light surfaces** (buttons, chips, tabs, links, icon buttons, table frames): `outline: 2px solid var(--primary)` at `outline-offset: 2px`.
- **Editable fields**: the border shifts to Action Blue and a translucent halo appears — `outline: 2px solid color-mix(in srgb, var(--primary) 38%, transparent)` at `outline-offset: 1px`. The halo reads as a state change on the field itself rather than a ring around it.
- **Controls on the dark rail**: `outline: 2px solid #89b4fa`, because Action Blue does not separate from Deep Navy.

Never remove focus without replacing it. The skip link is the first focusable element and translates into view on focus.

### Buttons

- **Sizes:** Size is set by the size variant, never by the color variant: `sm` = `--control-height-compact` (34px), `md` = `--control-height-standard` (38px), `lg` = `--control-height-touch` (44px). A primary button sits at the same height as the secondary buttons, inputs and selects beside it. Every control keeps the 44px touch floor below 1024px and on coarse pointers.

### Control dimensions

Buttons, icon buttons, inputs, selects and search groups share three height tokens defined in `styles.css`: `--control-height-compact` (34px), `--control-height-standard` (38px), `--control-height-touch` (44px).

- Controls that share a row use the same size variant. `apps/web/e2e/control-dimensions.spec.ts` fails when controls in one flex row differ in height, when a desktop field is off 34/38px, or when a mobile field is under 16px text or off the 44px touch height.
- Field text is `--font-body-size`; vertical padding stays under the token so `min-height` alone sets the outer height. Below 1024px fields use 16px text so iOS does not zoom on focus.
- `.ui-input-group` draws the border, so its inner input gives back 2px and the group matches a bare field.
- Never set a height or padding on a control from a page stylesheet or by tag (`.ui-field input`). Pick a size variant instead.
- Intentional exceptions: filter chips are 34px pills next to 38px fields; multi-row listboxes and textareas grow with their content; tab and segmented items follow their own component.
- **Primary:** Flat Action Blue with white text. Hover deepens the blue without adding elevation; danger actions follow the same flat hover rule.
- **Secondary:** White surface, strong neutral border, and body text color; hover fills with Warm Subtle Gray.
- **Danger:** Consequence Rose fill with white text for destructive or physically consequential confirmation.
- **Ghost:** Transparent and quiet for dismissal, tertiary navigation, and low-emphasis actions; hover fills with the pale info surface.
- **Disabled:** Full opacity with a Warm Subtle Gray fill, quiet border, and muted text — a disabled control stays readable, because *why* it is disabled is often the operator's next question. It never dims to a translucent ghost.
- **Busy:** Disables repeat activation, exposes `aria-busy`, and shows the inline spinner.
- **Touch feedback:** Under `(hover: none)`, the active state drops to 0.76 opacity, since there is no hover to acknowledge the press.

### Chips and Badges

- **Filter chips:** White outlined pills with muted text, 34px tall. Selected chips take the pale info surface, deeper blue text, a mixed blue border, and `aria-pressed`.
- **Status badges:** Owned solely by `components/StatusBadge.css` (two older `.status-badge` blocks in `styles.css` were deleted because their `inline-block` glued the icon to the label). Transparent outlined pills pair a verdict-shaped SVG with the literal server status at three sizes (24 / 26 / 30px). Border and text retain the audited status color. `UNVERIFIED` stays amber and distinct from `SUCCESS` and `FAILED`.
- **Metadata badges:** 6px rectangles on Warm Subtle Gray with tone variants tied to the state pairs. Use these when the item is metadata rather than an interactive filter or job status.

### Cards, Panels, and Sections

- **Corner Style:** 8px with a 1px Border Gray edge.
- **Background:** White on Page Gray; `Panel subtle` recesses to a mix of Warm Subtle Gray and white; Paper White is for inset working regions.
- **Shadow Strategy:** Flat at rest, enforced globally. Use the shadow vocabulary only for genuine elevation.
- **Internal Padding:** 1.25rem by default, dropping to 1rem below 760px. Panel footers are separated by a rule and pushed to the end.
- **`SectionHeading`** keeps a title, its optional scope control, and its description on one wrapping baseline, with actions at the far end — the title and scope read as one phrase and wrap together rather than being pushed apart.

### Data Tables

- **Head:** 42px, Warm Subtle Gray, Label typography at natural case with no tracking, closed by a Strong Border Gray rule. Header text does not hyphenate or break mid-word.
- **Cells:** 0.68rem vertical padding, wrapping text, `max-width: 28rem`, separated by Border Gray rules. Action cells shrink to content and stay on one line.
- **States:** Hover and `:focus-within` wash rows at 3% Action Blue; selected rows take the pale info surface. Layout is `auto`, so columns follow content rather than a fixed grid.
- **Responsive:** With `responsive`, at 1024px and below the head is visually hidden and each row becomes a bordered 8px card whose cells become label/value pairs from `data-label`, at a 35% / 1fr split that widens to 42% at 760px and stacks entirely at 520px. An empty table drops the card chrome so the state panel speaks for itself.

### Inputs and Fields

- **Style:** White background, 6px corners, Strong Border Gray edge, body typography, 38px standard or 34px compact.
- **Hover:** Border deepens to Muted Gray.
- **Focus:** The field focus idiom above.
- **Error:** Consequence Rose border, with help and error text connected through `aria-describedby` and `aria-invalid`.
- **Disabled:** Warm Subtle Gray fill with muted text.
- **Mobile:** At least 16px text and 44px height to prevent browser zoom and missed taps; checkboxes and radios grow to 1.25rem.
- **`FormField`** owns the label / hint / error wiring. `Input` with `leading` or `trailing` content forms an input group whose focus ring surrounds the whole group.

### Metrics

`MetricTile` segments compose a single border-defined `MetricGrid` strip, not a grid of floating cards. Secondary tracks start at 8rem and wrap on narrow screens; 1px separators and tabular 24px values keep the summary low-height. The dashboard leads with actionable unknown/failed outcomes before this summary, recent jobs and printer health. Health filters use observed status; enabling a printer is not evidence that it is ready.

### The Evidence Canvas

The dark, line-numbered editor shared by the Templates workspace and the Webhooks payload editor. A `2.75rem` gutter column sits beside a monospace field on the Canvas Ink plane, divided by Canvas Edge, with numerals in Canvas Line, authored text in Canvas Text, and a blue caret. Line-height opens to 1.65 and the gutter is `user-select: none`, so copying the content never picks up the numbers. Focus moves the border to Action Blue; invalid content moves it to the danger text color, and the two states must remain distinguishable when both apply. Selection uses a 42% Action Blue mix.

Use it only for content the operator authors or inspects literally — template bodies, JSON payloads. Read-only evidence that is merely displayed uses `CodeBlock`, which stays light: Warm Subtle Gray, 6px corners, wrapping, and an optional 22rem scroll cap.

### Cinema mode (Incoming Jobs)

A presentation mode, not a second application shell. `/control/jobs` can hand the whole viewport to a live board for a screen that stays on (reception desk, control room, wall TV): no nav rail, no page header, no filters, no tabs. It is the one sanctioned exception to three rules here, and only while it is open:

- **Surface.** It reads the Evidence Canvas shades (Canvas Gutter/Ink/Edge/Line/Text/Caret) and derives every lighter tone with `color-mix()`. It adds no hex.
- **Type.** Display sizes above the seven-rung scale exist only here (`--cinema-*` in `cinemaBoard.css`); the page around it keeps the scale.
- **Motion.** Count-up figures, a breathing live dot, a new-row entrance, a 30-minute throughput ladder and a ticker. All of it is scoped to the board, all of it stops under `prefers-reduced-motion: reduce`, and none of it carries meaning the text does not also state.

Entry is a labelled button in the station bar plus the `?cinema=1` URL flag, so a wall display survives a reload and can be opened at `/control/jobs?deviceId=<id>&cinema=1`. Exit is any key, a tap or click that did not drag, or leaving fullscreen (a drag is a scroll, so the narrow layouts stay scrollable). The board portals to `document.body` and makes `#root` inert while it is up, so the shell behind it is unreachable by focus and screen reader. Job status keeps its literal server string and its status colour family, lifted in lightness for the dark surface; the text roles were contrast-audited against it.

### Navigation

- **Style:** Deep Navy fixed rail with Lavender text, 16px line icons, and grouped sections. Group headings are full-strength Lavender at 700 with a hairline rule running out to the rail edge — a header, not a caption. The collapsible admin group rotates its chevron 90°.
- **Active:** White text at 600, a 15% Action Blue band, and the 3px leading marker. Color is reinforced by weight and shape.
- **Focus:** Powder Blue outline, since Action Blue disappears into the rail.
- **Mobile:** Off-canvas drawer at `min(20rem, 88vw)` with overlay, Escape and close behavior, safe-area spacing, and a persistent 44px trigger.
- **Connectivity:** The shell's cloud indicator reports Web Control visibility/OTA only, not printer or runner readiness. Pending and stale states are explicit; stale command progress is not presented as current.


### Overlays

- **Dialogs:** White 12px panel at up to 620px, 1.5rem padding, over a `rgba(30, 30, 46, 0.45)` backdrop. Use the native `<dialog>` primitive for focus trapping, inert background, and Escape semantics.
- **Drawers:** `min(31rem, 100vw - 2rem)`, edge-anchored, with a ruled header and footer and a scrolling body; full width at 1024px and below.
- **Consequential actions:** Restate the target and outcome before the final action. Physical printing requires a separate confirmation that identifies printer, template, and copy count and explicitly acknowledges physical output.
- **Mobile:** Overlays anchor toward the bottom edge with safe-area padding, cap at `min(88dvh, 760px)`, and their actions wrap into targets that fill from 10rem.

### Alerts and States

- **Alerts:** Pale semantic surface, semantic border, and dark semantic text at 8px corners. Errors and warnings are assertive; success and information are polite status regions. Retry and dismissal stay keyboard reachable with explicit accessible names.
- **Sticky action bars:** A live selection or unsaved editor state pins to the bottom on a pale info surface with a mixed blue border and the Subtle Surface shadow, offset by `env(safe-area-inset-bottom)` so it never covers the last row or sits under a home indicator.
- **Loading, empty, and error:** Reusable localized state panels with a clear title, a concise next step, and an optional action. Loading uses a polite live status; errors expose recovery and technical detail without overwhelming routine operators; empty states distinguish "nothing exists yet" from "no match for these filters."

### Auth surfaces

Sign-in uses a focused white panel on a flat page-gray canvas, with no decorative grid. `ServiceConnectionScreen` provides shared startup/recovery UI: indeterminate connection checking, a truthful failure state, Retry, and an expandable diagnostic address/result with the physical-printing safety note. It does not invent lifecycle stages, percentages, timestamps, readiness, or repair controls. Tauri embeds this UI so it remains visible before its local API starts, then returns to the existing HTTP origin after a successful health check.

## Do's and Don'ts

### Do

- **Do** compose new pages from `PageScaffold`, `PageHeader`, `PageSection`, and `PageFooter`, and new surfaces from the primitives exported by `components/ui/index.ts`.
- **Do** reference tokens as `var(--token)` and derive new shades with `color-mix()` against an existing token.
- **Do** use White reading surfaces on Page Gray, with 1px rules for in-page structure and shadows only for surfaces that leave the page.
- **Do** keep job status and device condition on separate components and separate color axes.
- **Do** preserve literal operational states, especially `UNVERIFIED`, and pair every status color with text, outline, shape, or icon.
- **Do** keep proof generation and physical printing visibly separate; generating or refreshing a proof must never trigger output.
- **Do** require a distinct confirmation for every physical print and block printing while printer readiness is offline or unknown.
- **Do** set `min-width: 0` on flex and grid children and `minmax(0, 1fr)` on grid tracks, and let operational strings wrap instead of truncating.
- **Do** maintain visible focus, keyboard operation, 44px touch targets, reduced-motion behavior, forced-colors support, and bilingual EN/TH resilience.
- **Do** use mobile cards or focused next-step views when a dense desktop table or split workspace would compete for attention.

### Don't

- **Don't** write a literal hex, rem, or shadow value into a stylesheet when a token expresses it. `#1e66f5` is `var(--primary)`.
- **Don't** add another global override stylesheet to correct a page. Fix the shared component, or scope the fix to the feature that owns it.
- **Don't** invent a competing page frame, a fifth breakpoint for one surface, or a one-off font size.
- **Don't** use color gradients, decorative glows, oversized display type, or animation as decoration. Authentication and recovery use the same flat visual language. The Incoming Jobs cinema board is the scoped exception (see *Cinema mode* above); nowhere else.
- **Don't** extend the Evidence Canvas beyond authored code and payload editing. Application chrome, dashboards, tables, and forms stay light. The cinema board borrows the same shades for a presentation-only surface; it does not lighten or darken any other page.
- **Don't** create terminal-dense dashboards or expose expert payload controls as the default operator workflow.
- **Don't** uppercase or letter-space anything that can hold localized copy — table headers, field labels, legends, nav headings, or badge text.
- **Don't** use color as the only communicator, or lower contrast for secondary operational text.
- **Don't** place shadows on ordinary table rows, section headings, or static cards.
- **Don't** use pill-shaped primary buttons or large rounded containers; pills belong to compact status and filtering.
- **Don't** dim a disabled control until its label is unreadable — a disabled state still has to explain itself.
- **Don't** truncate critical identifiers or safety copy without a discoverable full value.
