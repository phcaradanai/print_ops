import { describe, expect, it } from 'vitest';

import {
  designToOutputPoint,
  invertMatrix,
  labelTransformCss,
  mmToDots,
  outputToDesignPoint,
  printableToDesignPoint,
  resolveLabelGeometry,
  summarizeLabelOutput,
  toQuarterTurn,
  type LabelGeometryInput,
} from './label-geometry.js';
import { renderLabelDocumentHtml, renderLabelPageHtml } from './label-design.js';

/** The profile from the field report: 100 x 75 mm at 203 dpi, rotation 270. */
function reportedProfile(overrides: Partial<LabelGeometryInput> = {}): LabelGeometryInput {
  return {
    widthMm: 100,
    heightMm: 75,
    dpi: 203,
    orientation: 'landscape',
    marginTopMm: 0,
    marginRightMm: 0,
    marginBottomMm: 0,
    marginLeftMm: 0,
    rotation: 0,
    flipHorizontal: false,
    flipVertical: false,
    ...overrides,
  };
}

const FIELDS = [
  {
    id: 'f-header', key: 'header', label: 'Header', type: 'text' as const,
    xMm: 2, yMm: 2, fontSize: 12, bold: true, color: '#111111', align: 'left' as const,
  },
  {
    id: 'f-footer', key: 'footer', label: 'Footer', type: 'text' as const,
    xMm: 60, yMm: 60, fontSize: 12, bold: false, color: '#111111', align: 'left' as const,
  },
];

describe('label geometry: the page is the media', () => {
  it('resolves the reported 100 x 75 mm, 203 dpi profile to 799 x 599 dots', () => {
    const geometry = resolveLabelGeometry(reportedProfile());
    expect(geometry.media).toMatchObject({ widthMm: 100, heightMm: 75, widthDots: 799, heightDots: 599 });
    expect(geometry.output).toMatchObject({ widthMm: 100, heightMm: 75, widthDots: 799, heightDots: 599 });
    expect(mmToDots(100, 203)).toBe(799);
    expect(mmToDots(75, 203)).toBe(599);
  });

  it.each([0, 90, 180, 270])('keeps the output page at the media size at %d degrees', (rotation) => {
    const geometry = resolveLabelGeometry(reportedProfile({ rotation }));
    // The page a printer receives never changes shape because the design is turned.
    expect(geometry.output.widthDots).toBe(799);
    expect(geometry.output.heightDots).toBe(599);
    expect(geometry.media.widthMm).toBe(100);
    expect(geometry.media.heightMm).toBe(75);
  });

  it('fits a quarter turn into the sheet instead of clipping it', () => {
    const turned = resolveLabelGeometry(reportedProfile({ rotation: 90 }));
    expect(turned.transformedBox).toEqual({ widthMm: 75, heightMm: 100 });
    // Physical dimensions are authoritative: the default policy never scales.
    expect(turned.fitScale).toBe(1);
    expect(turned.output).toMatchObject({ widthMm: 100, heightMm: 75, widthDots: 799, heightDots: 599 });
    expect(turned.issues.map((issue) => issue.code)).toContain('OUTPUT_OVERFLOW');
    expect(turned.overflow.topMm + turned.overflow.bottomMm).toBeCloseTo(25, 6);
  });

  it('rotates the media as an explicit policy, keeping 100% and swapping the page', () => {
    const turned = resolveLabelGeometry(reportedProfile({ rotation: 90, outputPolicy: 'rotate-media' }));
    expect(turned.output).toMatchObject({ widthMm: 75, heightMm: 100, widthDots: 599, heightDots: 799 });
    expect(turned.fitScale).toBe(1);
    expect(turned.issues.map((issue) => issue.code)).not.toContain('OUTPUT_OVERFLOW');
    for (const [x, y] of [[0, 0], [100, 0], [100, 75], [0, 75]]) {
      const point = designToOutputPoint(turned, x!, y!);
      expect(point.xMm).toBeGreaterThanOrEqual(-1e-6);
      expect(point.xMm).toBeLessThanOrEqual(75 + 1e-6);
      expect(point.yMm).toBeGreaterThanOrEqual(-1e-6);
      expect(point.yMm).toBeLessThanOrEqual(100 + 1e-6);
    }
  });

  it('scales only when fit is explicitly chosen', () => {
    const fitted = resolveLabelGeometry(reportedProfile({ rotation: 90, outputPolicy: 'fit' }));
    expect(fitted.fitScale).toBeCloseTo(0.75, 10);
    expect(fitted.issues.map((issue) => issue.code)).toContain('OUTPUT_FIT_SCALED');
    expect(fitted.output.widthDots).toBe(799);
  });

  it('crops only when crop is explicitly chosen', () => {
    const cropped = resolveLabelGeometry(reportedProfile({ rotation: 90, outputPolicy: 'crop' }));
    expect(cropped.fitScale).toBe(1);
    expect(cropped.issues.map((issue) => issue.code)).toContain('OUTPUT_CROP');
  });

  it('does not scale a half turn or a mirror of a non-square sheet', () => {
    for (const transform of [
      { rotation: 180 },
      { flipHorizontal: true },
      { flipVertical: true },
      { rotation: 180, flipHorizontal: true, flipVertical: true },
    ]) {
      const geometry = resolveLabelGeometry(reportedProfile(transform));
      expect(geometry.fitScale).toBe(1);
      expect(geometry.issues.filter((issue) => issue.code === 'OUTPUT_OVERFLOW')).toHaveLength(0);
    }
  });

  it('mirrors about the page centre', () => {
    const mirrored = resolveLabelGeometry(reportedProfile({ flipHorizontal: true }));
    const topLeft = designToOutputPoint(mirrored, 0, 0);
    const bottomRight = designToOutputPoint(mirrored, 100, 75);
    expect(topLeft.xMm).toBeCloseTo(100, 6);
    expect(topLeft.yMm).toBeCloseTo(0, 6);
    expect(bottomRight.xMm).toBeCloseTo(0, 6);
    expect(bottomRight.yMm).toBeCloseTo(75, 6);
  });

  it('applies calibration in whole dots after the transform', () => {
    const calibrated = resolveLabelGeometry(reportedProfile({ calibration: { xOffsetDots: 4, yOffsetDots: -2 } }));
    const corner = designToOutputPoint(calibrated, 0, 0);
    expect(corner.xMm).toBeCloseTo((4 * 25.4) / 203, 6);
    expect(corner.yMm).toBeCloseTo((-2 * 25.4) / 203, 6);
    // Calibration is reported, not baked into the design geometry.
    expect(calibrated.calibration).toEqual({ xOffsetDots: 4, yOffsetDots: -2 });
    expect(calibrated.design).toMatchObject({ xMm: 0, yMm: 0, widthMm: 100, heightMm: 75 });
  });

  it('round-trips a design point through the output transform in every combination', () => {
    for (const rotation of [0, 90, 180, 270]) {
      for (const flipHorizontal of [false, true]) {
        for (const flipVertical of [false, true]) {
          const geometry = resolveLabelGeometry(reportedProfile({
            rotation, flipHorizontal, flipVertical, calibration: { xOffsetDots: 3, yOffsetDots: -5 },
          }));
          const printed = designToOutputPoint(geometry, 37.5, 21.25);
          const restored = outputToDesignPoint(geometry, printed.xMm, printed.yMm);
          expect(restored.xMm).toBeCloseTo(37.5, 4);
          expect(restored.yMm).toBeCloseTo(21.25, 4);
          // The matrix is invertible, which is what a point picker needs.
          expect(invertMatrix(geometry.matrix)).toBeDefined();
        }
      }
    }
  });

  it('carries the stored printable coordinates through an orientation swap once', () => {
    // Stored 70 x 30 landscape, printed portrait: the design is the stored page
    // turned a quarter clockwise, so the printable mapping must follow it.
    const geometry = resolveLabelGeometry({
      widthMm: 70, heightMm: 30, dpi: 203, orientation: 'portrait',
      marginTopMm: 2, marginRightMm: 2, marginBottomMm: 2, marginLeftMm: 2,
    });
    expect(geometry.swapOrientation).toBe(true);
    expect(geometry.media).toMatchObject({ widthMm: 30, heightMm: 70 });
    const mapped = printableToDesignPoint(geometry, 10, 5.5);
    expect(mapped).toEqual({ xMm: 20.5, yMm: 10 });
    // Identity when no swap happened.
    const upright = resolveLabelGeometry({ ...reportedProfile(), orientation: 'landscape' });
    expect(printableToDesignPoint(upright, 10, 5.5)).toEqual({ xMm: 10, yMm: 5.5 });
  });

  it('describes the effective resolution after fitting', () => {
    const summary = summarizeLabelOutput(resolveLabelGeometry(reportedProfile({ rotation: 90 })));
    expect(summary.widthDots).toBe(799);
    expect(summary.fitScale).toBe(1);
    expect(summary.effectiveDpiX).toBe(203);
    const fitted = summarizeLabelOutput(resolveLabelGeometry(reportedProfile({ rotation: 90, outputPolicy: 'fit' })));
    expect(fitted.fitScale).toBeCloseTo(0.75, 10);
    expect(fitted.effectiveDpiX).toBeCloseTo(152.25, 6);
    expect(summary.matrix.a).toBeCloseTo(0, 6);
  });

  it('normalises every angle to a supported quarter turn', () => {
    expect(toQuarterTurn(270)).toBe(270);
    expect(toQuarterTurn(-90)).toBe(270);
    expect(toQuarterTurn(450)).toBe(90);
    expect(toQuarterTurn(17)).toBe(0);
    expect(toQuarterTurn(Number.NaN)).toBe(0);
  });

  it('reports an unusable profile instead of throwing', () => {
    const broken = resolveLabelGeometry(reportedProfile({ widthMm: 0, heightMm: 0 }));
    expect(broken.issues.map((issue) => issue.code)).toContain('MEDIA_INVALID');
    const empty = resolveLabelGeometry(reportedProfile({ marginLeftMm: 60, marginRightMm: 60 }));
    expect(empty.issues.map((issue) => issue.code)).toContain('PRINTABLE_EMPTY');
    expect(empty.fitScale).toBe(1);
  });

  it('never emits a transform for an identity page', () => {
    expect(labelTransformCss(resolveLabelGeometry(reportedProfile()))).toBe('none');
    expect(labelTransformCss(resolveLabelGeometry(reportedProfile({ rotation: 180 })))).toBe('rotate(180deg)');
  });
});

describe('label page html: one composer for every transport', () => {
  const profile = { ...reportedProfile({ rotation: 0 }), code: 'LABEL_100X75', name: 'Label 100x75', fields: FIELDS };

  it('wraps the fields in a media-sized page and applies the transform once', () => {
    const html = renderLabelPageHtml(profile);
    expect(html).toContain('data-printops-label-page="true"');
    expect(html).toContain('width:100mm;height:75mm');
    // The identity case adds no transform at all — no double scaling anywhere.
    expect(html).not.toContain('transform:rotate');
    expect(html).toContain('data-printops-field="header"');
    expect(html).toContain('data-printops-field="footer"');
  });

  it('keeps the field positions of the reported design at the sheet corners', () => {
    const html = renderLabelPageHtml(profile);
    expect(html).toContain('left:2mm;top:2mm');
    expect(html).toContain('left:60mm;top:60mm');
  });

  it('stores {{key}} placeholders for a template and renders values for a preview', () => {
    const template = renderLabelPageHtml(profile);
    expect(template).toContain('>{{header}}<');
    expect(template).toContain('>{{footer}}<');
    const preview = renderLabelPageHtml(profile, { values: { header: 'HN 0001', footer: '12/11/2569' } });
    expect(preview).toContain('>HN 0001<');
    expect(preview).toContain('>12/11/2569<');
    expect(preview).not.toContain('{{header}}');
  });

  it('turns the whole page, not the fields, so corners stay relative to each other', () => {
    const turned = renderLabelPageHtml({ ...profile, rotation: 90 });
    // Page stays the media; the transform lives on the single layer.
    expect(turned).toContain('width:100mm;height:75mm');
    expect(turned).toContain('data-printops-label-layer="true"');
    expect(turned).toContain('transform:rotate(90deg)');
    // Field coordinates are untouched by the turn.
    expect(turned).toContain('left:2mm;top:2mm');
  });

  it('gives the HTML engine a document whose @page is the media', () => {
    const document = renderLabelDocumentHtml(profile);
    expect(document).toContain('@page{size:100mm 75mm;margin:0}');
    expect(document).toContain('<meta charset="utf-8">');
  });

  it('prints a multi-column job on one cell, matching the printer payload', () => {
    const multi = {
      ...reportedProfile(),
      code: 'GRID',
      name: 'Grid',
      layout: { columns: 2, cellWidthMm: 46, cellHeightMm: 20, columnGapMm: 4, rowPitchMm: 28 },
      fields: FIELDS,
    };
    const html = renderLabelPageHtml(multi);
    expect(html).toContain('width:46mm;height:20mm');
  });

  it('escapes field content so a payload cannot inject markup', () => {
    const html = renderLabelPageHtml(profile, { values: { header: '<img src=x onerror=alert(1)>' } });
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
  });
});
