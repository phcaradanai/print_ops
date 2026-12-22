import { afterAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from '@playwright/test';
import {
  designToOutputPoint,
  renderLabelPageHtml,
  resolveLabelPageGeometry,
  type LabelDesignField,
  type LabelDesignProfile,
  type LabelGeometry,
  type LabelOutputPolicy,
  type QuarterTurn,
} from '@printerops/shared';

/**
 * Proof that the page Chromium paints is the page `designToOutputPoint` describes.
 *
 * The label geometry model and the HTML page composer are two expressions of one
 * composition: the media frame is turned about its own centre, scaled about that
 * same centre and placed on the print page (then calibration is added last). The
 * matrix is what the geometry inspector, the print-acceptance targets and every
 * dot-coordinate consumer read; the CSS is what the printer actually paints.
 *
 * This test renders the real print page (`renderLabelPageHtml`, the string every
 * HTML transport and the raw-9100 raster receive) for the reported 100 x 75 mm,
 * 203 dpi profile in headless Chromium, measures where two known marks actually
 * land, and compares that with the matrix. A regression on either side — a
 * matrix that turns about the wrong centre, or a page wrapper that rotates a
 * differently sized frame — shows up here as millimetres, not as a label that
 * prints somewhere else.
 */

const CSS_PX_PER_MM = 96 / 25.4;
/** 0.05 mm is under a fifth of a printer dot at 203 dpi: far below what can matter physically. */
const TOLERANCE_MM = 0.05;

// The evaluate() callbacks run inside Chromium; the API tsconfig has no DOM types.
/* eslint-disable @typescript-eslint/no-explicit-any */
declare const document: any;
declare const getComputedStyle: any;
type DomElement = any;

const browser: Browser | null = await chromium.launch().catch(() => null);
afterAll(async () => {
  await browser?.close();
});

/**
 * Two text fields at known *design* millimetres. `displayWidthMm` pins the box
 * width; the line box height is whatever Chromium computes and is read back from
 * the element, so the expected box never depends on a font assumption here.
 */
const DESIGN_MARKS = [
  { id: 'align-marker-a', xMm: 2, yMm: 2 },
  { id: 'align-marker-b', xMm: 60, yMm: 60 },
] as const;
const MARK_WIDTH_MM = 1;

/**
 * The reported failure profile: 100 x 75 mm at 203 dpi, no margins, so design
 * millimetres and media millimetres coincide and a measurement in the browser is
 * directly comparable with a design coordinate.
 */
function alignProfile(overrides: {
  rotation?: QuarterTurn;
  outputPolicy?: LabelOutputPolicy;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
  calibration?: { xOffsetDots: number; yOffsetDots: number };
} = {}): LabelDesignProfile {
  const fields: LabelDesignField[] = DESIGN_MARKS.map((mark) => ({
    id: mark.id,
    key: mark.id,
    type: 'text',
    xMm: mark.xMm,
    yMm: mark.yMm,
    fontSize: 2,
    bold: false,
    color: '#000000',
    align: 'left',
    displayWidthMm: MARK_WIDTH_MM,
    defaultValue: 'M',
  }));
  return {
    code: 'ALIGN_100X75',
    name: 'Alignment 100x75',
    widthMm: 100,
    heightMm: 75,
    dpi: 203,
    orientation: 'landscape',
    marginTopMm: 0,
    marginRightMm: 0,
    marginBottomMm: 0,
    marginLeftMm: 0,
    ...(overrides.rotation !== undefined ? { rotation: overrides.rotation } : {}),
    ...(overrides.outputPolicy !== undefined ? { outputPolicy: overrides.outputPolicy } : {}),
    ...(overrides.flipHorizontal !== undefined ? { flipHorizontal: overrides.flipHorizontal } : {}),
    ...(overrides.flipVertical !== undefined ? { flipVertical: overrides.flipVertical } : {}),
    ...(overrides.calibration !== undefined ? { calibration: overrides.calibration } : {}),
    fields,
  };
}

interface PaintedMarkPx {
  leftPx: number;
  topPx: number;
  widthPx: number;
  heightPx: number;
  /** The element's untransformed content box, which is the design-space box. */
  boxWidthPx: number;
  boxHeightPx: number;
}

interface Measurement {
  pagePx: { widthPx: number; heightPx: number };
  marks: Record<string, PaintedMarkPx>;
}

/** Every mark's painted box, in CSS pixels relative to the label page's own box. */
async function measurePaintedBoxes(page: Page): Promise<Measurement> {
  return page.evaluate(() => {
    const pageElement: DomElement = document.querySelector('[data-printops-label-page]');
    if (!pageElement) throw new Error('the rendered document has no label page');
    const pageRect = pageElement.getBoundingClientRect();
    const marks: Record<string, {
      leftPx: number; topPx: number; widthPx: number; heightPx: number;
      boxWidthPx: number; boxHeightPx: number;
    }> = {};
    const elements: DomElement[] = Array.from(document.querySelectorAll('[data-printops-field]'));
    for (const element of elements) {
      const id = String(element.getAttribute('data-printops-field'));
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      marks[id] = {
        leftPx: rect.left - pageRect.left,
        topPx: rect.top - pageRect.top,
        widthPx: rect.width,
        heightPx: rect.height,
        boxWidthPx: Number.parseFloat(style.width),
        boxHeightPx: Number.parseFloat(style.height),
      };
    }
    return { pagePx: { widthPx: pageRect.width, heightPx: pageRect.height }, marks };
  });
}

interface BoxMm {
  leftMm: number;
  topMm: number;
  widthMm: number;
  heightMm: number;
}

/** The axis-aligned box the matrix predicts for a design-space rectangle. */
function matrixBox(geometry: LabelGeometry, mark: { xMm: number; yMm: number }, box: { widthMm: number; heightMm: number }): BoxMm {
  const corners = [
    designToOutputPoint(geometry, mark.xMm, mark.yMm),
    designToOutputPoint(geometry, mark.xMm + box.widthMm, mark.yMm),
    designToOutputPoint(geometry, mark.xMm, mark.yMm + box.heightMm),
    designToOutputPoint(geometry, mark.xMm + box.widthMm, mark.yMm + box.heightMm),
  ];
  const xs = corners.map((point) => point.xMm);
  const ys = corners.map((point) => point.yMm);
  return {
    leftMm: Math.min(...xs),
    topMm: Math.min(...ys),
    widthMm: Math.max(...xs) - Math.min(...xs),
    heightMm: Math.max(...ys) - Math.min(...ys),
  };
}

interface CompositionRow {
  policy: LabelOutputPolicy;
  rotation: QuarterTurn;
  flipHorizontal: boolean;
  flipVertical: boolean;
  markId: string;
  painted: BoxMm;
  expected: BoxMm;
  /** Painted centre minus the matrix centre: the number that was 12.5 mm before the fix. */
  deltaXMm: number;
  deltaYMm: number;
  insidePage: boolean;
}

function label(row: Pick<CompositionRow, 'policy' | 'rotation' | 'flipHorizontal' | 'flipVertical' | 'markId'>): string {
  return row.policy + ' at ' + String(row.rotation) + 'deg flipH=' + String(row.flipHorizontal)
    + ' flipV=' + String(row.flipVertical) + ' ' + row.markId;
}

function mm(value: number): string {
  return value.toFixed(2);
}

function boxTable(rows: readonly CompositionRow[]): string {
  const lines = ['policy | rot | flipH | flipV | mark | painted (x, y, w, h) mm | matrix (x, y, w, h) mm | delta (dx, dy) mm'];
  for (const row of rows) {
    lines.push([
      row.policy,
      String(row.rotation),
      String(row.flipHorizontal),
      String(row.flipVertical),
      row.markId,
      `(${mm(row.painted.leftMm)}, ${mm(row.painted.topMm)}, ${mm(row.painted.widthMm)}, ${mm(row.painted.heightMm)})`,
      `(${mm(row.expected.leftMm)}, ${mm(row.expected.topMm)}, ${mm(row.expected.widthMm)}, ${mm(row.expected.heightMm)})`,
      `(${mm(row.deltaXMm)}, ${mm(row.deltaYMm)})`,
    ].join(' | '));
  }
  return lines.join('\n');
}

describe.skipIf(!browser)('label composition: Chromium paints what designToOutputPoint says', () => {
  it('measures every rotation, policy and mirror against the geometry matrix', async () => {
    const page = await browser!.newPage({ viewport: { width: 1400, height: 1400 } });
    const rows: CompositionRow[] = [];
    const pageFailures: string[] = [];
    try {
      for (const policy of ['actual', 'rotate-media'] as const) {
        for (const rotation of [0, 90, 180, 270] as const) {
          for (const flipHorizontal of [false, true]) {
            for (const flipVertical of [false, true]) {
              const profile = alignProfile({ rotation, outputPolicy: policy, flipHorizontal, flipVertical });
              // The same resolver the page composer calls, so this is the geometry
              // the printed page was built from — not a re-derivation.
              const geometry = resolveLabelPageGeometry(profile);
              await page.setContent(renderLabelPageHtml(profile));
              await page.evaluate(() => document.fonts.ready);
              const measured = await measurePaintedBoxes(page);
              const pageWidthMm = measured.pagePx.widthPx / CSS_PX_PER_MM;
              const pageHeightMm = measured.pagePx.heightPx / CSS_PX_PER_MM;
              if (Math.abs(pageWidthMm - geometry.page.widthMm) > TOLERANCE_MM
                || Math.abs(pageHeightMm - geometry.page.heightMm) > TOLERANCE_MM) {
                pageFailures.push(`${policy} at ${String(rotation)}deg: page paints ${mm(pageWidthMm)} x ${mm(pageHeightMm)} mm, `
                  + `geometry says ${mm(geometry.page.widthMm)} x ${mm(geometry.page.heightMm)} mm`);
              }
              for (const mark of DESIGN_MARKS) {
                const paintedPx = measured.marks[mark.id];
                expect(paintedPx, 'mark ' + mark.id + ' is missing').toBeDefined();
                const box = {
                  widthMm: paintedPx!.boxWidthPx / CSS_PX_PER_MM,
                  heightMm: paintedPx!.boxHeightPx / CSS_PX_PER_MM,
                };
                const painted: BoxMm = {
                  leftMm: paintedPx!.leftPx / CSS_PX_PER_MM,
                  topMm: paintedPx!.topPx / CSS_PX_PER_MM,
                  widthMm: paintedPx!.widthPx / CSS_PX_PER_MM,
                  heightMm: paintedPx!.heightPx / CSS_PX_PER_MM,
                };
                const expected = matrixBox(geometry, mark, box);
                rows.push({
                  policy,
                  rotation,
                  flipHorizontal,
                  flipVertical,
                  markId: mark.id,
                  painted,
                  expected,
                  deltaXMm: (painted.leftMm + painted.widthMm / 2) - (expected.leftMm + expected.widthMm / 2),
                  deltaYMm: (painted.topMm + painted.heightMm / 2) - (expected.topMm + expected.heightMm / 2),
                  insidePage: painted.leftMm >= -TOLERANCE_MM
                    && painted.topMm >= -TOLERANCE_MM
                    && painted.leftMm + painted.widthMm <= geometry.page.widthMm + TOLERANCE_MM
                    && painted.topMm + painted.heightMm <= geometry.page.heightMm + TOLERANCE_MM,
                });
              }
            }
          }
        }
      }
    } finally {
      await page.close();
    }

    // eslint-disable-next-line no-console
    console.log(boxTable(rows));

    const failures = rows.flatMap((row) => {
      const problems: string[] = [];
      const name = label(row);
      if (Math.abs(row.deltaXMm) > TOLERANCE_MM || Math.abs(row.deltaYMm) > TOLERANCE_MM) {
        problems.push(`${name}: painted centre is (${mm(row.deltaXMm)}, ${mm(row.deltaYMm)}) mm from the matrix position`);
      }
      if (Math.abs(row.painted.leftMm - row.expected.leftMm) > TOLERANCE_MM
        || Math.abs(row.painted.topMm - row.expected.topMm) > TOLERANCE_MM
        || Math.abs(row.painted.widthMm - row.expected.widthMm) > TOLERANCE_MM
        || Math.abs(row.painted.heightMm - row.expected.heightMm) > TOLERANCE_MM) {
        problems.push(`${name}: painted box (${mm(row.painted.leftMm)}, ${mm(row.painted.topMm)}, `
          + `${mm(row.painted.widthMm)}, ${mm(row.painted.heightMm)}) mm is not the matrix box `
          + `(${mm(row.expected.leftMm)}, ${mm(row.expected.topMm)}, `
          + `${mm(row.expected.widthMm)}, ${mm(row.expected.heightMm)}) mm`);
      }
      return problems;
    });
    expect(failures, 'Chromium and designToOutputPoint disagree:\n' + failures.join('\n')).toEqual([]);
    expect(pageFailures, 'the painted page is not the geometry page:\n' + pageFailures.join('\n')).toEqual([]);

    // `rotate-media` exists so a quarter turn prints at 100% on the turned sheet:
    // nothing may leave that page, or the printer clips the design.
    const clipped = rows.filter((row) => row.policy === 'rotate-media' && !row.insidePage).map((row) => label(row));
    expect(clipped, 'rotate-media paints content off the printed page:\n' + clipped.join('\n')).toEqual([]);
  }, 180_000);

  it('puts the calibration offset last, on the page rather than in the design', async () => {
    const page = await browser!.newPage({ viewport: { width: 1400, height: 1400 } });
    try {
      for (const rotation of [0, 90, 180, 270] as const) {
        for (const policy of ['actual', 'rotate-media'] as const) {
          const profile = alignProfile({
            rotation,
            outputPolicy: policy,
            calibration: { xOffsetDots: 5, yOffsetDots: -3 },
          });
          const geometry = resolveLabelPageGeometry(profile);
          await page.setContent(renderLabelPageHtml(profile));
          await page.evaluate(() => document.fonts.ready);
          const measured = await measurePaintedBoxes(page);
          for (const mark of DESIGN_MARKS) {
            const paintedPx = measured.marks[mark.id]!;
            const painted = {
              xMm: (paintedPx.leftPx + paintedPx.widthPx / 2) / CSS_PX_PER_MM,
              yMm: (paintedPx.topPx + paintedPx.heightPx / 2) / CSS_PX_PER_MM,
            };
            const expected = designToOutputPoint(
              geometry,
              mark.xMm + paintedPx.boxWidthPx / CSS_PX_PER_MM / 2,
              mark.yMm + paintedPx.boxHeightPx / CSS_PX_PER_MM / 2,
            );
            expect(Math.abs(painted.xMm - expected.xMm), `${policy} ${String(rotation)}deg ${mark.id} x with calibration`)
              .toBeLessThan(TOLERANCE_MM);
            expect(Math.abs(painted.yMm - expected.yMm), `${policy} ${String(rotation)}deg ${mark.id} y with calibration`)
              .toBeLessThan(TOLERANCE_MM);
          }
        }
      }
    } finally {
      await page.close();
    }
  }, 60_000);
});
