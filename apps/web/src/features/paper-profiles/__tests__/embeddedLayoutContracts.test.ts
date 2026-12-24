// @vitest-environment node

/**
 * The embedded-layout defects the review measured, pinned as contracts.
 *
 * jsdom does not lay out text, so the geometric half of each fix is asserted
 * against the stylesheet that owns it (the pattern `studioSurfaceContracts` and
 * `layoutContract` already use) and the pure maths is exercised directly. The
 * measured before/after numbers live in the fix's report and in
 * `artifacts/browser/embed-fix/measure-*.json`; these tests are what fails if a
 * later change quietly puts the paper back in a small box, widens the rail back
 * onto the canvas, or lets the status line and the Thai inspector clip again.
 *
 *   D2  the fit gutter is 8–12 px per side and the sheet dominates the pane;
 *   D3  the status line never squeezes size/dots/DPI/zoom/selection, and the
 *       print-scale wording shortens to a tooltip below 1140 px;
 *   D4  every inspector badge wraps instead of widening the panel;
 *   D5  the rail's minimum and its two-line layer names show ordinary names whole.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { CSS_PX_PER_MM } from '../model/geometry.js';
import { CANVAS_FIT_PADDING_PX, fitCanvasView } from '../hooks/useCanvasViewport.js';
import { RAIL_MAX_PX, RAIL_MIN_PX } from '../studio/studioTypes.js';
import { t } from '../../../i18n/translations.js';
import { outputPolicyLabel } from '../model/outputPolicy.js';

/** Reads a source file from the repo root or from the `apps/web` workspace root. */
function source(path: string): string {
  const candidates = [path, path.replace(/^apps\/web\//, '')];
  for (const candidate of candidates) {
    try {
      return readFileSync(resolve(process.cwd(), candidate), 'utf8').replace(/\r\n/g, '\n');
    } catch {
      // Try the next root: `npm test -w apps/web` runs with cwd = apps/web.
    }
  }
  throw new Error(`cannot read ${path} from ${process.cwd()}`);
}

const STUDIO_CSS = source('apps/web/src/features/paper-profiles/studio/studio-workspace.css');
const PAPER_STUDIO_TSX = source('apps/web/src/features/paper-profiles/PaperStudio.tsx');
const PRINT_PREVIEW_TSX = source('apps/web/src/features/paper-profiles/components/PrintPreview.tsx');
const STUDIO_RAIL_TSX = source('apps/web/src/features/paper-profiles/studio/StudioRail.tsx');

/** Every `{ ... }` block whose selector line is exactly `selector {`. */
function blocks(css: string, selector: string): string[] {
  const found: string[] = [];
  const marker = `\n${selector} {`;
  let from = css.indexOf(marker);
  while (from >= 0) {
    const open = from + marker.length - 1;
    let depth = 0;
    let index = open;
    for (; index < css.length; index += 1) {
      if (css[index] === '{') depth += 1;
      else if (css[index] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    found.push(css.slice(open, index + 1));
    from = css.indexOf(marker, index);
  }
  return found;
}

function block(css: string, selector: string): string {
  const found = blocks(css, selector);
  expect(found.length, `${selector} missing from the studio stylesheet`).toBeGreaterThan(0);
  return found.join('\n');
}

/** A 100 x 75 mm sheet at the editor's never-larger-than-life fit scale. */
const SHEET = { widthMm: 100, heightMm: 75, baseScale: CSS_PX_PER_MM };
/**
 * Two gutters, both 8 px, both tokens: the stage keeps `--spacing-sm` around the
 * canvas viewport (`inset: var(--spacing-sm)`) and the fit keeps the same 8 px
 * inside it, so the paper sits 16 px from the pane edge. Before the fix the pane
 * gave the viewport 30 px less than its own width (the fullscreen stage's reserved
 * scrollbar gutter), the fit kept 16 px more per side, and the first fit measured a
 * transient 563 x 626 box instead of 642 x 674 — the paper ended up at 22.9 % of a
 * 1024 px pane and 46.7 % of a 1280 px one.
 */
const FIT_GUTTER_PX = 8;
const STAGE_GUTTER_PX = 8;

describe('D2 — the paper dominates its pane in Fit mode', () => {
  it('keeps the fit gutter a small consistent token-sized value', () => {
    expect(CANVAS_FIT_PADDING_PX).toBeGreaterThanOrEqual(8);
    expect(CANVAS_FIT_PADDING_PX).toBeLessThanOrEqual(12);
  });

  /** The panes measured after the fix (rail 136 at >= 1280, 152 below). */
  const PANES = [
    { name: '1024 design', pane: { w: 432, h: 642 }, floor: 0.43 },
    { name: '1280 design', pane: { w: 656, h: 674 }, floor: 0.66 },
    { name: '1440 design', pane: { w: 816, h: 774 }, floor: 0.72 },
    { name: '1920 design', pane: { w: 1296, h: 954 }, floor: 0.91 },
    { name: '1920 split pane', pane: { w: 643.5, h: 954 }, floor: 0.45 },
    { name: '1024 split pane', pane: { w: 211.5, h: 642 }, floor: 0.17 },
  ] as const;

  it('frames the whole sheet with at least the gutter on every side, then fills the axis', () => {
    for (const { name, pane, floor } of PANES) {
      const viewport = { width: pane.w - STAGE_GUTTER_PX * 2, height: pane.h - STAGE_GUTTER_PX * 2 };
      const fit = fitCanvasView(
        { xMm: 0, yMm: 0, widthMm: SHEET.widthMm, heightMm: SHEET.heightMm },
        viewport,
        SHEET.baseScale,
      );
      const sheetW = SHEET.widthMm * SHEET.baseScale * fit.zoom;
      const sheetH = SHEET.heightMm * SHEET.baseScale * fit.zoom;
      // Whole sheet, with the gutter kept on both sides of both axes.
      expect(CANVAS_FIT_PADDING_PX).toBe(FIT_GUTTER_PX);
      expect(sheetW, `${name} width`).toBeLessThanOrEqual(viewport.width - CANVAS_FIT_PADDING_PX * 2 + 1);
      expect(sheetH, `${name} height`).toBeLessThanOrEqual(viewport.height - CANVAS_FIT_PADDING_PX * 2 + 1);
      // `fitCanvasView` fits, so the limiting axis sits on the gutter to within the
      // three-decimal zoom the viewport stores (at most a few tenths of a pixel).
      const slackX = viewport.width - CANVAS_FIT_PADDING_PX * 2 - sheetW;
      const slackY = viewport.height - CANVAS_FIT_PADDING_PX * 2 - sheetH;
      expect(Math.min(slackX, slackY), `${name} gutter`).toBeGreaterThanOrEqual(-1);
      expect(Math.min(slackX, slackY), `${name} gutter`).toBeLessThan(1);
      // Aspect ratio is the paper's, untouched: the fit never distorts the sheet.
      expect(sheetW / sheetH).toBeCloseTo(4 / 3, 6);
      // The sheet dominates the pane it lives in.
      const fraction = (sheetW * sheetH) / (pane.w * pane.h);
      expect(fraction, `${name} paper/pane area`).toBeGreaterThanOrEqual(floor);
    }
  });

  it('drops the fullscreen stage gutter and padding that used to shrink the viewport', () => {
    const stage = block(STUDIO_CSS, ".pp-studio .pp-preview-stage.pp-preview-stage");
    expect(stage).toContain('scrollbar-gutter: auto');
    expect(stage).toContain('overflow: hidden');
    expect(stage).toContain('padding: var(--spacing-sm)');
    expect(stage).not.toContain('padding: var(--spacing-xs)');
    // The viewport keeps the stage's own token gutter rather than bleeding over it.
    expect(block(STUDIO_CSS, '.pp-studio .pp-canvas-viewport')).toContain('inset: var(--spacing-sm)');
  });

  it('uses the same fit gutter in the production preview fit', () => {
    expect(PRINT_PREVIEW_TSX).toContain("import { CANVAS_FIT_PADDING_PX } from '../hooks/useCanvasViewport.js'");
    expect(PRINT_PREVIEW_TSX).toContain('box.width - CANVAS_FIT_PADDING_PX * 2');
    expect(PRINT_PREVIEW_TSX).toContain('box.height - CANVAS_FIT_PADDING_PX * 2');
    // The old fixed 56 px inset is what held the output sheet at 23.6 % of its pane.
    expect(PRINT_PREVIEW_TSX).not.toMatch(/box\.(width|height) - 56/);
  });
});

describe('D3 — the status line never clips a read-out an operator needs', () => {
  it('lets size/dots/DPI/zoom/selection keep their intrinsic width', () => {
    const selection = block(STUDIO_CSS, ".pp-studio__status [data-status='selection']");
    expect(selection).toContain('flex: 0 0 auto');
    // Only the print-scale read-out may shrink, and only as a last resort.
    const policy = block(STUDIO_CSS, ".pp-studio__status [data-status='policy']");
    expect(policy).toContain('flex: 0 1 auto');
    expect(policy).toContain('min-width: 0');
    expect(policy).toContain('text-overflow: ellipsis');
  });

  it('switches the wording on one media query, so the text is never duplicated in the DOM', () => {
    expect(PAPER_STUDIO_TSX).toContain("const NARROW_STATUS_QUERY = '(max-width: 1140px)'");
    // One text node: the sentence, or the policy's own name, plus the sentence in the
    // tooltip. Two spans would read as "Print scale: Actual sizeActual size".
    expect(PAPER_STUDIO_TSX).toContain('<span data-status="policy" title={printScaleSentence}>');
    expect(PAPER_STUDIO_TSX).toContain('{narrowStatus ? policyLabel : printScaleSentence}');
    expect(PAPER_STUDIO_TSX).not.toContain('pp-studio__status-policy-full');
    expect(PAPER_STUDIO_TSX).not.toContain('pp-studio__status-policy-short');
  });

  it('has a shorter short form in both locales, so the swap can only save space', () => {
    for (const locale of ['en', 'th'] as const) {
      const label = outputPolicyLabel((key) => t(locale, key), 'actual');
      const sentence = t(locale, 'studio.status.printScale').replace('{scale}', label);
      expect(label.length).toBeGreaterThan(0);
      // The sentence is the label plus the "Print scale: " prefix, which is exactly
      // the text the 1024 px bar could not fit (EN 155 > 149, TH 186 > 184).
      expect(sentence.length).toBeGreaterThan(label.length);
      expect(sentence.replace(label, '').length).toBeGreaterThan(0);
    }
  });
});

describe('D4 — the Thai inspector wraps instead of overflowing', () => {
  it('lets every badge inside the inspector wrap', () => {
    const badge = block(STUDIO_CSS, '.pp-studio .pp-studio__inspector-body .ui-badge');
    expect(badge).toContain('white-space: normal');
    expect(badge).toContain('max-width: 100%');
    expect(badge).toContain('min-width: 0');
    expect(badge).toContain('overflow-wrap: anywhere');
  });

  it('keeps the inspector grids single-column so no cell can force the panel wider', () => {
    // `.ui-grid,` and `.pp-props__grid {` share one rule; a single-column grid is
    // what keeps a two-up cell from claiming the panel's minimum width.
    expect(STUDIO_CSS).toContain('.pp-studio__inspector-body .ui-grid,');
    const from = STUDIO_CSS.indexOf('.pp-studio__inspector-body .ui-grid,');
    const rule = STUDIO_CSS.slice(from, STUDIO_CSS.indexOf('}', from));
    expect(rule).toContain('grid-template-columns: minmax(0, 1fr) !important');
  });
});

describe('D5 — the rail shows ordinary layer names whole', () => {
  it('gives the rail enough width for a one-line ordinary name', () => {
    // "Specimen QR" is 100 px of text and a layer row spends 34 px on glyph, gap
    // and padding, so 136 px shows it on one line; a 120 px rail cut it to 86 px.
    expect(RAIL_MIN_PX).toBeGreaterThanOrEqual(136);
    expect(RAIL_MIN_PX).toBeLessThanOrEqual(160);
    expect(RAIL_MIN_PX).toBeLessThan(RAIL_MAX_PX);
  });

  it('wraps a longer name without clamping or ellipsizing it', () => {
    const names = blocks(STUDIO_CSS, '.pp-studio__layer-name');
    expect(names.length).toBeGreaterThan(0);
    // A layer name is operator-authored data, so it may take as many lines as
    // it needs: the two-line clamp cut the end of realistic long names (and the
    // Thai string in the audit fixture) with no way to read it.
    expect(names.join('\n')).not.toContain('-webkit-line-clamp');
    expect(names.join('\n')).toContain('overflow: visible');
    expect(names.join('\n')).toContain('white-space: normal');
    expect(names.join('\n')).toContain('overflow-wrap: anywhere');
    expect(names.join('\n')).toContain('text-overflow: clip');
  });

  it('keeps the full name in the tooltip', () => {
    expect(STUDIO_RAIL_TSX).toContain('className="pp-studio__layer-name" title={layer.name}');
  });

  it('keeps the canvas its share: the rail grows by 16 px at most', () => {
    expect(RAIL_MIN_PX - 120).toBeLessThanOrEqual(16);
  });
});
