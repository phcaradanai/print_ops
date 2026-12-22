import { describe, expect, it } from 'vitest';
import {
  designToOutputPoint,
  resolveLabelGeometry,
  type LabelOutputPolicy,
  type QuarterTurn,
} from '@printerops/shared';
import {
  buildFidelityLabSheet,
  FIDELITY_LAB_MARKS,
  FIDELITY_LAB_MARK_IDS,
  FIDELITY_LAB_REFERENCE_PROFILE,
  FIDELITY_LAB_TEXT_SAMPLES,
  fidelityLabExpectations,
  fidelityLabGeometry,
  fidelityLabMarks,
  type FidelityLabProfile,
} from '../services/print-fidelity-lab.service.js';

/** The reported case: 100 × 75 mm label stock at 203 dpi, zero margins. */
function reference(overrides: Partial<FidelityLabProfile> = {}): FidelityLabProfile {
  return { ...FIDELITY_LAB_REFERENCE_PROFILE, ...overrides };
}

function markDots(id: string, marks = fidelityLabMarks(reference())) {
  const mark = marks.find((candidate) => candidate.id === id);
  if (!mark) throw new Error(`missing mark ${id}`);
  return mark.dots;
}

describe('print fidelity lab sheet', () => {
  it('draws every required mark in the design coordinate system', () => {
    const { html, diagnostics } = buildFidelityLabSheet({ paperProfile: reference() });

    // Every declared mark is in the document, addressed by its stable id.
    for (const id of FIDELITY_LAB_MARK_IDS) {
      expect(html).toContain(`data-fidelity-mark="${id}"`);
    }

    // Four different corner glyphs: a rotation or a mirror cannot be mistaken
    // for a correct print.
    for (const glyph of ['▛', '▜', '▙', '▟']) expect(html).toContain(glyph);

    // Thai and English samples, a Code128 placeholder and a QR placeholder with
    // their nominal sizes printed.
    expect(html).toContain(FIDELITY_LAB_TEXT_SAMPLES.thai);
    expect(html).toContain(FIDELITY_LAB_TEXT_SAMPLES.english);
    expect(html).toContain('Code128 34 × 10 mm');
    expect(html).toContain('QR 10 × 10 mm');

    // The three known-size references are labelled with their exact size.
    expect(html).toContain('40 × 20 mm');
    expect(html).toContain('20 × 10 mm');
    expect(html).toContain('10 × 10 mm');

    // A mm ruler on both edges, numbered every 10 mm.
    expect(html).toContain('>10</span>');
    expect(html).toContain('>70</span>');

    // The applied transform is printed on the sheet itself.
    expect(html).toContain('rot 0°');
    expect(html).toContain('no flip');
    expect(html).toContain('scale 100%');
    expect(html).toContain('policy actual');
    expect(html).toContain('100 × 75 mm media');

    // The pattern is authored once, inside one transformed page layer.
    expect(html.split('data-printops-label-layer="true"').length - 1).toBe(1);
    expect(html).toContain('data-printops-label-page="true"');
    expect(html).toContain('data-printops-fidelity-lab="true"');
    expect(html).toContain('@page{size:100mm 75mm;margin:0}');

    expect(diagnostics).toMatchObject({
      dpi: 203,
      outputPolicy: 'actual',
      rotation: 0,
      flipHorizontal: false,
      flipVertical: false,
      fitScale: 1,
      columns: 1,
      variants: [],
      design: { widthMm: 100, heightMm: 75, widthDots: 799, heightDots: 599 },
      media: { widthMm: 100, heightMm: 75, widthDots: 799, heightDots: 599 },
      page: { widthMm: 100, heightMm: 75, widthDots: 799, heightDots: 599 },
      calibration: { xOffsetDots: 0, yOffsetDots: 0 },
      issues: [],
    });
    expect(diagnostics.marks).toHaveLength(FIDELITY_LAB_MARK_IDS.length);
  });

  it('prints the applied rotation, mirror, scale and policy', () => {
    const sheet = buildFidelityLabSheet({
      paperProfile: reference({ rotation: 90, flipHorizontal: true }),
      policy: 'fit',
    });

    // The one transform the page layer carries is also the one printed on it.
    expect(sheet.html).toContain('rotate(90deg)');
    expect(sheet.html).toContain('scaleX(-0.75)');
    expect(sheet.html).toContain('rot 90°');
    expect(sheet.html).toContain('flipH');
    expect(sheet.html).toContain('scale 75%');
    expect(sheet.html).toContain('policy fit');
    expect(sheet.diagnostics.fitScale).toBe(0.75);
    expect(sheet.diagnostics.effectiveDpi).toEqual({ x: 152.25, y: 152.25 });
  });

  it('gives every output policy the @page the printer is actually fed', () => {
    const actual = buildFidelityLabSheet({ paperProfile: reference({ rotation: 90 }), policy: 'actual' });
    expect(actual.html).toContain('@page{size:100mm 75mm;margin:0}');
    expect(actual.diagnostics.page).toMatchObject({ widthMm: 100, heightMm: 75, widthDots: 799, heightDots: 599 });
    expect(actual.diagnostics.issues.map((issue) => issue.code)).toContain('OUTPUT_OVERFLOW');

    const rotateMedia = buildFidelityLabSheet({ paperProfile: reference({ rotation: 90 }), policy: 'rotate-media' });
    expect(rotateMedia.html).toContain('@page{size:75mm 100mm;margin:0}');
    expect(rotateMedia.diagnostics.page).toMatchObject({ widthMm: 75, heightMm: 100, widthDots: 599, heightDots: 799 });
    expect(rotateMedia.diagnostics.overflow).toEqual({ leftMm: 0, rightMm: 0, topMm: 0, bottomMm: 0 });

    const fit = buildFidelityLabSheet({ paperProfile: reference({ rotation: 90 }), policy: 'fit' });
    expect(fit.html).toContain('@page{size:100mm 75mm;margin:0}');
    expect(fit.diagnostics.page).toMatchObject({ widthMm: 100, heightMm: 75 });
    expect(fit.diagnostics.fitScale).toBe(0.75);

    const crop = buildFidelityLabSheet({ paperProfile: reference({ rotation: 90 }), policy: 'crop' });
    expect(crop.html).toContain('@page{size:100mm 75mm;margin:0}');
    expect(crop.diagnostics.issues.map((issue) => issue.code)).toContain('OUTPUT_CROP');
  });

  it('adds a variant label per column for a multi-column profile', () => {
    // A 3-column 30 × 20 mm cell profile: the page is one cell, not the sheet.
    const profile = reference({
      widthMm: 100,
      heightMm: 50,
      layout: { columns: 3, cellWidthMm: 30, cellHeightMm: 20, columnGapMm: 2, rowPitchMm: 22 },
    });
    const { html, diagnostics } = buildFidelityLabSheet({ paperProfile: profile });

    expect(html).toContain('data-fidelity-mark="variant-c1"');
    expect(html).toContain('data-fidelity-mark="variant-c2"');
    expect(html).toContain('data-fidelity-mark="variant-c3"');
    expect(html).toContain('>C1<');
    expect(html).toContain('>C2<');
    expect(html).toContain('>C3<');
    expect(diagnostics.columns).toBe(3);
    expect(diagnostics.variants).toEqual(['C1', 'C2', 'C3']);
    expect(diagnostics.media).toMatchObject({ widthMm: 30, heightMm: 20, widthDots: 240, heightDots: 160 });
    expect(diagnostics.design).toMatchObject({ widthMm: 30, heightMm: 20 });
  });

  it('keeps a profile with no usable media printable instead of throwing', () => {
    const sheet = buildFidelityLabSheet({ paperProfile: reference({ heightMm: 0 }) });
    expect(sheet.html).toContain('data-printops-label-page="true"');
    expect(sheet.diagnostics.issues.map((issue) => issue.code)).toEqual(['MEDIA_INVALID', 'PRINTABLE_EMPTY']);
  });
});

describe('print fidelity lab fixtures', () => {
  it('matches the handwritten mark geometry for the 100 × 75 reference profile', () => {
    expect(fidelityLabMarks(reference())).toEqual(FIDELITY_LAB_MARKS);
    // Hand-computed dots at 203 dpi: round(mm × 203 / 25.4).
    expect(markDots('marker-tl')).toEqual({ x: 32, y: 32 });
    expect(markDots('marker-tr')).toEqual({ x: 719, y: 32 });
    expect(markDots('marker-bl')).toEqual({ x: 32, y: 519 });
    expect(markDots('marker-br')).toEqual({ x: 719, y: 519 });
    expect(markDots('crosshair-horizontal')).toEqual({ x: 368, y: 299 });
    expect(markDots('rectangle-40x20')).toEqual({ x: 64, y: 48 });
    expect(markDots('qrcode')).toEqual({ x: 703, y: 224 });
    expect(markDots('page-indicator')).toEqual({ x: 368, y: 320 });
  });

  /**
   * The reported case. Expected values are written out here, not produced by
   * the transform: the design's top-left, the header at (2, 2), the footer at
   * (60, 60) and the page dimensions for every quarter turn under both policies.
   */
  const REPORTED_CASES: ReadonlyArray<{
    rotation: QuarterTurn;
    policy: LabelOutputPolicy;
    pageMm: readonly [number, number];
    pageDots: readonly [number, number];
    topLeft: readonly [number, number];
    header: readonly [number, number];
    footer: readonly [number, number];
  }> = [
    { rotation: 0, policy: 'actual', pageMm: [100, 75], pageDots: [799, 599], topLeft: [0, 0], header: [2, 2], footer: [60, 60] },
    { rotation: 0, policy: 'rotate-media', pageMm: [100, 75], pageDots: [799, 599], topLeft: [0, 0], header: [2, 2], footer: [60, 60] },
    { rotation: 90, policy: 'actual', pageMm: [100, 75], pageDots: [799, 599], topLeft: [87.5, -12.5], header: [85.5, -10.5], footer: [27.5, 47.5] },
    { rotation: 90, policy: 'rotate-media', pageMm: [75, 100], pageDots: [599, 799], topLeft: [75, 0], header: [73, 2], footer: [15, 60] },
    { rotation: 180, policy: 'actual', pageMm: [100, 75], pageDots: [799, 599], topLeft: [100, 75], header: [98, 73], footer: [40, 15] },
    { rotation: 180, policy: 'rotate-media', pageMm: [100, 75], pageDots: [799, 599], topLeft: [100, 75], header: [98, 73], footer: [40, 15] },
    { rotation: 270, policy: 'actual', pageMm: [100, 75], pageDots: [799, 599], topLeft: [12.5, 87.5], header: [14.5, 85.5], footer: [72.5, 27.5] },
    { rotation: 270, policy: 'rotate-media', pageMm: [75, 100], pageDots: [599, 799], topLeft: [0, 100], header: [2, 98], footer: [60, 40] },
  ];

  for (const reported of REPORTED_CASES) {
    it(`expects the reported output geometry at ${reported.rotation}° with policy ${reported.policy}`, () => {
      const profile = reference({ rotation: reported.rotation });
      const expectation = fidelityLabExpectations(profile, { policy: reported.policy });

      expect(expectation.rotation).toBe(reported.rotation);
      expect(expectation.policy).toBe(reported.policy);
      expect(expectation.flipHorizontal).toBe(false);
      expect(expectation.flipVertical).toBe(false);
      expect([expectation.page.widthMm, expectation.page.heightMm]).toEqual(reported.pageMm);
      expect([expectation.page.widthDots, expectation.page.heightDots]).toEqual(reported.pageDots);
      expect([expectation.media.widthMm, expectation.media.heightMm]).toEqual([100, 75]);

      const header = expectation.points.find((point) => point.id === 'header');
      const footer = expectation.points.find((point) => point.id === 'footer');
      expect([header?.output.xMm, header?.output.yMm]).toEqual(reported.header);
      expect([footer?.output.xMm, footer?.output.yMm]).toEqual(reported.footer);
      expect([expectation.designTopLeft.output.xMm, expectation.designTopLeft.output.yMm])
        .toEqual(reported.topLeft);

      // The same numbers through the production geometry: the handwritten fixture
      // and the transform must agree, or the fixture has stopped describing the app.
      const geometry = resolveLabelGeometry({
        widthMm: 100,
        heightMm: 75,
        dpi: 203,
        orientation: 'landscape',
        marginTopMm: 0,
        marginRightMm: 0,
        marginBottomMm: 0,
        marginLeftMm: 0,
        rotation: reported.rotation,
        outputPolicy: reported.policy,
      });
      expect([geometry.page.widthMm, geometry.page.heightMm]).toEqual(reported.pageMm);
      expect([geometry.page.widthDots, geometry.page.heightDots]).toEqual(reported.pageDots);
      const printedHeader = designToOutputPoint(geometry, 2, 2);
      const printedFooter = designToOutputPoint(geometry, 60, 60);
      expect(printedHeader.xMm).toBeCloseTo(reported.header[0], 6);
      expect(printedHeader.yMm).toBeCloseTo(reported.header[1], 6);
      expect(printedFooter.xMm).toBeCloseTo(reported.footer[0], 6);
      expect(printedFooter.yMm).toBeCloseTo(reported.footer[1], 6);

      // The lab's own page resolver agrees with the fixture too.
      const labGeometry = fidelityLabGeometry(profile, { policy: reported.policy });
      expect([labGeometry.page.widthMm, labGeometry.page.heightMm]).toEqual(reported.pageMm);
    });
  }

  it('computes whole-dot expected positions from millimetres', () => {
    const expectation = fidelityLabExpectations(reference({ rotation: 90 }), { policy: 'rotate-media' });
    const header = expectation.points.find((point) => point.id === 'header');
    // 73 mm and 2 mm at 203 dpi: round(73 × 203 / 25.4) = 583, round(2 × 203 / 25.4) = 16.
    expect(header?.dots).toEqual({ x: 583, y: 16 });
    expect(expectation.designTopLeft.dots).toEqual({ x: 599, y: 0 });

    const markerTopLeft = expectation.marks.find((mark) => mark.id === 'marker-tl');
    // Design (4, 4) under a rotate-media quarter turn prints at (71, 4).
    expect([markerTopLeft?.output.xMm, markerTopLeft?.output.yMm]).toEqual([71, 4]);
  });

  it('adds whole calibration dots after the transform', () => {
    const expectation = fidelityLabExpectations(reference(), {
      calibration: { xOffsetDots: 20, yOffsetDots: -10 },
    });
    const header = expectation.points.find((point) => point.id === 'header');
    const dotsToMm = 25.4 / 203;
    expect(header?.output.xMm).toBeCloseTo(2 + 20 * dotsToMm, 6);
    expect(header?.output.yMm).toBeCloseTo(2 - 10 * dotsToMm, 6);
  });
});
