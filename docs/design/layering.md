# Layering

This document is the authority for stacking every floating surface in PrintOps.
It exists because the Paper Profile editor had grown a dozen unrelated z-index
numbers (`6`, `8`, `12`, `15`, `20`, `30`, `35`, `60`, `70`, `99/100`, `1000/1001`)
and the Product Owner saw overlapping and clipped chrome. Raising a number when
two surfaces collide hides the real cause: a wrong stacking context, a clipped
ancestor, or two components that should not both be open.

The tokens are defined **once** in `apps/web/src/styles.css` (`:root`) and are the
only z-index values a component may use.

## The scale

| Token | Value | Role | Current consumers |
|---|---:|---|---|
| `--layer-canvas` | 0 | Document content on the sheet. | Watermark, imported artwork, layout cells/gaps, grid lines (`PaperCanvas.tsx`) |
| `--layer-canvas-guide` | 1 | Non-interactive design aids under the fields. | Printable-area outline, alignment guides, artwork caption, margin tint |
| `--layer-canvas-field` | 2 | One printed field. | `.pp-canvas-field` |
| `--layer-canvas-handle` | 3 | Pointer grips that must win over a field. | `.pp-resize-grip`, `.pp-rotate-handle`, legacy `.pp-resize-handle` |
| `--layer-canvas-overlay` | 4 | Read-only marks painted over fields. | Lock badge, layout overflow band/tag, field overflow hatch, snap guides, field measurement tag, stage meta, preview alignment strip, legacy canvas toolbar |
| `--layer-canvas-marquee` | 5 | The marquee rectangle while selecting. | `.pp-marquee` |
| `--layer-panel` | 20 | Editor panels and panel-edge chrome. | Rail, inspector (mobile absolute mode), resize strips, floating zoom pill, edge re-open buttons, `StudioShell` mobile panels |
| `--layer-sticky` | 25 | In-flow chrome that must stay above content when sticky. | Studio/legacy page toolbar, command bar |
| `--layer-popover` | 40 | Menus and contextual popovers. | Studio overflow menu sheet, Presets menu, field context menu, version history, row action menu |
| `--layer-tooltip` | 50 | Reserved for a real tooltip surface. | Native `title` tooltips do not create a layer; no editor code needs this token yet |
| `--layer-dialog` | 60 | Modal surfaces and their scrims. | Calibration/acceptance dialog, shared `Drawer`, expanded-canvas modal, Radix dialog overlay |
| `--layer-dialog-content` | 61 | The content of a Radix dialog above its own overlay. | `.ui-dialog` |
| `--layer-toast` | 70 | Transient feedback that must survive any surface. | `pp-sticky-note` import/export notice, `pp-studio__feedback` save/import result |
| `calc(var(--layer-toast) + 1)` | 71 | Escape hatch for the accessibility skip link. | `.skip-link` |

`--layer-tooltip` is deliberately reserved rather than guessed: when a custom
tooltip is introduced it uses 50 instead of borrowing a popover value.

## Rules

1. **One number, chosen by role.** A component consumes the token for the role
   it plays, never a literal. If no role fits, the component is probably not a
   new layer.
2. **Fix the stacking context, not the number.** A child cannot escape its
   parent's stacking context. `transform`, `filter`, `opacity < 1`, `contain`,
   `isolation`, and a positioned `z-index` all create one. The canvas viewport
   relies on this: its transform is what keeps the sheet's field/handle/guide
   layers scoped inside the paper.
3. **Clipping belongs to the scroll owner.** A panel that scrolls owns the
   clipping (`overflow: auto`); the frame around it must not also clip. The
   preset menu historically sat inside the form panel, which was `overflow:
   hidden`; the menu was invisible until the panel stopped clipping. Do not
   solve that class of bug with a larger z-index.
4. **Portal only when clipping is unavoidable.** A popover/dropdown rendered
   inside a scrolling panel or an `overflow: hidden` pane must render into a
   portal at `--layer-popover` (or `--layer-tooltip`). Escaping with
   `z-index: 9999` is not an alternative. No editor popover currently needs a
   portal: the toolbar, preset and field menus are rendered outside the
   scrolling rail/inspector; if one moves into them, portal it.
5. **Modal means modal.** A dialog/drawer owns a scrim, a focus trap, Escape,
   focus restoration and body-scroll lock. It layers at `--layer-dialog`; its
   own content sits at 61 when the primitive paints a separate overlay.
6. **A toast must never be hidden by the thing that caused it.** Notices and
   save/import results use `--layer-toast`; the import/export notice is also
   `pointer-events: none` so it cannot swallow a click while it fades out.
7. **Popovers close on action, Escape, outside pointer and selection change.**
   The studio overflow menu is a native `<details>` for markup stability, but
   its open state is controlled by `StudioToolbar`; the native behaviour (stay
   open forever) was itself a defect.

## Intentional overlaps

The audit's overlap matrix is expected to be non-empty only for these pairs:

- **A field and its own selection ring/handles.** The ring is drawn on the
  turned content layer; the eight resize grips and the rotate grip are placed
  wholly outside the printed box by `model/gesture.ts`. They must overlap the
  field's bounding box to be reachable, and must not intercept a press inside
  the box (the gesture handler ignores presses inside the printed box).
- **Canvas overlays over fields.** Guides, snap guides, overflow bands, lock
  badges and dimension tags are `pointer-events: none` and intentionally paint
  above fields; they are the explanation for the geometry, not targets.
- **A popover over the chrome it is attached to.** The overflow menu, presets
  menu and field context menu paint over the panel/canvas beneath them. They
  close on the documented dismissal paths and never open together.
- **Dialogs/drawers over the editor.** Modal surfaces cover the studio by
  design; their scrim is the hit target outside the panel.
- **Toasts over everything.** Transient and either inert or dismissible.
- **Rail and inspector at phone widths.** At `≤720px` they share the width
  (`min(8.5rem, 34vw)` + `min(20rem, calc(100% - that))`) instead of stacking:
  both remain readable, there is no sliver of canvas between them, and closing
  either gives its width back to the canvas.

## Clipping contract

- Chrome text wraps or has a deliberate ellipsis with a tooltip; it must not be
  cut by a fixed line clamp. The field inspector name and layer names used to
  be clamped to two lines; both now grow to the content (the rail and inspector
  are scroll ports).
- Form controls may scroll their own value horizontally (an `<input>` with a
  long value is not clipped chrome).
- The design canvas clips printed content at the media/printable boundary on
  purpose: it is a proof of what the printer receives. Those elements are
  excluded from the chrome-clipping result and documented as intentional.
- At `≤720px` the toolbar wraps rather than clipping controls: document title
  first, mode switch second, actions third. The status bar wraps its read-outs
  and keeps status-bar scale controls (not 44px touch-primary controls) so a
  26px row is never blown apart by the page-wide touch rule.

## How to verify

A temporary Playwright probe (outside `apps/web/e2e`) ran the production
bundle against the mocked API and recorded, for every state: the stacking
inventory by kind, the overlap matrix, `elementFromPoint` grid results over
toolbar/status/rail/inspector/canvas, clipped elements with the cut text, and
invisible full-size elements. It then drove the real pointer/keyboard dismissal
sequences. The probe scripts were removed after the audit; its result is
`artifacts/browser/uiaudit/probe-report.json` and its screenshots are in
`artifacts/browser/uiaudit/screens/` (170 measured states, both locales).

Final audit result: 170/170 states had zero unexpected click blockers, zero
chrome clipping and zero invisible full-size elements; every recorded overlap
is one of the intentional pairs listed above. All six dismissal paths (action,
Escape, outside click, selection change, backdrop, close button) closed their
surface, no surface remained visible afterwards, and the inspector retained
focus while typing and scrolled to its last control.


## Deliberately left

- **The canvas toolbar remains in the tree but is hidden in the studio.** The
  interaction/UX suites read its rotation/feed read-out (.pp-feed-preview),
  and it is inert (display:none), so removing it would delete a tested
  read-only contract without removing an interactive duplicate. The duplicate
  *properties panel* that the canvas used to carry was removed: it had real
  focusable controls and existed only to be hidden.
- **Linked scale at an extreme Split View divider.** When the operator drags the
  divider so one pane is narrower than the sheet at the linked zoom, the output
  pane scrolls. The sheet keeps its physical aspect ratio (it used to be squeezed
  by max-width: 100%); cropping a scrollable viewport is not a stacking or
  clipping defect, and forcing a fit would break the linked-scale comparison the
  control exists for.
- **Input values scroll horizontally.** A long profile name or field value in a
  text/number input is scrollable by the browser; that is form-control behaviour,
  not chrome clipping.
- **Canvas content clips at the media edge.** Fields that print outside the
  paper are deliberately clipped by the sheet proof and called out by the
  diagnostics card/overflow band.
