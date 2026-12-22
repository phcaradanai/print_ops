import { inflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';
import {
  designToOutputPoint,
  resolveLabelGeometry,
  type LabelOutputPolicy,
  type QuarterTurn,
} from '@printerops/shared';
import { renderBarcodeDataUriSync } from '../infra/template/barcode-renderer.js';
import {
  buildFidelityLabSheet,
  FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES,
  FIDELITY_LAB_MARKS,
  FIDELITY_LAB_MARK_IDS,
  FIDELITY_LAB_QR_QUIET_ZONE_MODULES,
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

    // Thai and English samples, and a real Code128 and QR (rendered by the
    // production vector renderer) with their nominal sizes printed.
    expect(html).toContain(FIDELITY_LAB_TEXT_SAMPLES.thai);
    expect(html).toContain(FIDELITY_LAB_TEXT_SAMPLES.english);
    expect(html).toContain('Code128 34 × 10 mm');
    expect(html).toContain('QR 10 × 10 mm');
    expect(html).toContain('data-fidelity-symbology="code128"');
    expect(html).toContain('data-fidelity-modules="189"');
    expect(html).toContain('data-fidelity-modules="29"');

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
    // The machine-readable marks moved into the clear band under the
    // known-size references; the dots are round(mm x 203 / 25.4) as above.
    expect(markDots('barcode-code128')).toEqual({ x: 64, y: 409 });
    expect(markDots('qrcode')).toEqual({ x: 464, y: 409 });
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

// ── Reading the printed symbols back ───────────────────────────────────────
//
// Everything below is written from the symbology specifications, not from the
// renderer. "Verified" in these tests means: the vector the sheet prints is
// parsed back into modules, bits and pixels, and an independent implementation
// recovers the exact sample value —
//   · Code 128 → bar/space runs → element widths → symbol values → checksum → text
//   · QR → module matrix → format information (BCH) → mask → codewords →
//     Reed-Solomon syndromes + recomputed EC codewords → segments → text
//   · PNG → chunks (each CRC32 checked) → inflate → pixels → the documented grid
// A decoder that merely does not throw proves nothing, so each one asserts the
// redundancy the format carries as well as the recovered value.

function dataUriBytes(uri: string): Buffer {
  const comma = uri.indexOf(',');
  if (!uri.startsWith('data:') || comma < 0) throw new Error('not a data URI');
  return Buffer.from(uri.slice(comma + 1), 'base64');
}

function decodeDataUri(uri: string): string {
  return dataUriBytes(uri).toString('utf8');
}

function attribute(element: string, name: string): string {
  const found = new RegExp(`${name}="([^"]*)"`).exec(element);
  if (!found) throw new Error(`missing attribute ${name}`);
  return found[1] ?? '';
}

function styleLengthMm(element: string, property: string): number {
  const found = new RegExp(`${property}:([\\d.]+)mm`).exec(element);
  if (!found) throw new Error(`missing ${property} in millimetres`);
  return Number(found[1]);
}

/** The element a mark prints, sliced out of the document by its stable id. */
function markElement(html: string, markId: string): string {
  const marker = `data-fidelity-mark="${markId}"`;
  const markerIndex = html.indexOf(marker);
  if (markerIndex < 0) throw new Error(`missing mark ${markId}`);
  const elementStart = html.lastIndexOf('<', markerIndex);
  const nextStop = [
    html.indexOf('data-fidelity-mark="', markerIndex + 1),
    html.indexOf('data-fidelity-sample="', markerIndex + 1),
  ].filter((index) => index >= 0).sort((left, right) => left - right)[0];
  const elementEnd = nextStop === undefined ? html.length : html.lastIndexOf('<', nextStop);
  return html.slice(elementStart, elementEnd);
}

/** The `<img>` a mark prints, with its data URI and declared media type. */
function markImage(html: string, markId: string): { element: string; uri: string; mime: string } {
  const element = markElement(html, markId);
  const found = /<img\b[^>]*\bsrc="data:([^;"]+);base64,([^"]+)"/.exec(element);
  if (!found) throw new Error(`mark ${markId} prints no image`);
  return { element, uri: `data:${found[1]};base64,${found[2]}`, mime: found[1] ?? '' };
}

function gcdOf(values: readonly number[]): number {
  const gcd = (first: number, second: number): number => {
    let left = Math.abs(first);
    let right = Math.abs(second);
    while (right > 1e-6) {
      const remainder = left % right;
      left = right;
      right = remainder;
    }
    return left;
  };
  return values.reduce((accumulator, value) => gcd(accumulator, value), 0);
}

/** Code 128 element widths for symbol values 0-106 (ISO/IEC 15417). */
const CODE128_ELEMENT_WIDTHS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

interface DecodedCode128 {
  viewWidth: number;
  moduleWidth: number;
  modules: number;
  values: number[];
  checksum: number;
  stopPattern: string;
  text: string;
}

/** Reads a rendered Code 128 vector back into text and checks its checksum. */
function decodeCode128(svg: string): DecodedCode128 {
  const viewBox = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  if (!viewBox) throw new Error('Code128 SVG has no viewBox');
  const viewWidth = Number(viewBox[1]);
  const bars: Array<{ left: number; right: number }> = [];
  for (const path of svg.matchAll(/<path\b[^>]*stroke-width="([\d.]+)"[^>]*\bd="([^"]+)"/g)) {
    const stroke = Number(path[1]);
    for (const segment of (path[2] ?? '').matchAll(/M([\d.]+)\s+[\d.]+L([\d.]+)\s+[\d.]+/g)) {
      const centre = Number(segment[1]);
      bars.push({ left: centre - stroke / 2, right: centre + stroke / 2 });
    }
  }
  if (bars.length === 0) throw new Error('Code128 SVG has no bars');
  bars.sort((left, right) => left.left - right.left);
  // Bars alternate with the spaces between them, and the symbol starts at 0.
  const runs: number[] = [];
  let cursor = 0;
  for (const bar of bars) {
    const gap = bar.left - cursor;
    if (gap > 1e-6) runs.push(gap);
    runs.push(bar.right - bar.left);
    cursor = bar.right;
  }
  const moduleWidth = gcdOf(runs);
  if (!(moduleWidth > 0)) throw new Error('Code128 has no module width');
  const widths = runs.map((run) => Math.round(run / moduleWidth));
  const modules = Math.round(viewWidth / moduleWidth);
  const filled = widths.reduce((sum, width) => sum + width, 0);
  if (filled !== modules) throw new Error(`Code128 runs fill ${filled} of ${modules} modules`);
  // Six elements per symbol, and the seven-element stop pattern at the end.
  const symbols: number[][] = [];
  let index = 0;
  while (widths.length - index > 7) {
    symbols.push(widths.slice(index, index + 6));
    index += 6;
  }
  const stopPattern = widths.slice(index).join('');
  const values = symbols.map((pattern) => CODE128_ELEMENT_WIDTHS.indexOf(pattern.join('')));
  if (values.some((value) => value < 0)) throw new Error('Code128 symbol outside the element-width table');
  const start = values[0];
  const checksum = values[values.length - 1];
  if (start === undefined || checksum === undefined) throw new Error('Code128 symbol is too short');
  const payload = values.slice(1, -1);
  const expected = payload.reduce((sum, value, position) => sum + value * (position + 1), start) % 103;
  if (expected !== checksum) throw new Error(`Code128 checksum ${checksum} does not match ${expected}`);
  return {
    viewWidth,
    moduleWidth,
    modules,
    values,
    checksum,
    stopPattern,
    text: code128Text(start, payload),
  };
}

/** Decodes Code 128 A/B/C payloads by following the subset switches in the data. */
function code128Text(start: number, payload: readonly number[]): string {
  let subset: 'A' | 'B' | 'C' = start === 105 ? 'C' : start === 103 ? 'A' : 'B';
  let text = '';
  for (const value of payload) {
    if (value === 99) { subset = 'C'; continue; }
    if (value === 100) { subset = 'B'; continue; }
    if (value === 101) { subset = 'A'; continue; }
    if (value > 95) throw new Error(`unexpected Code128 function code ${value}`);
    if (subset === 'C') text += String(value).padStart(2, '0');
    else if (subset === 'B') text += String.fromCharCode(value + 32);
    else text += String.fromCharCode(value < 64 ? value + 32 : value - 64);
  }
  return text;
}

// ── QR reader ─────────────────────────────────────────────────────────────

const QR_ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
/** ISO/IEC 18004 table 12: the two bits the format information carries per level. */
const QR_FORMAT_EC_BITS: Record<'L' | 'M' | 'Q' | 'H', number> = { L: 1, M: 0, Q: 3, H: 2 };
/** Version → [data codewords, EC codewords] for the single-block sizes a sheet can need. */
const QR_BLOCKS: Record<number, Record<'L' | 'M' | 'Q' | 'H', readonly [number, number]>> = {
  1: { L: [19, 7], M: [16, 10], Q: [13, 13], H: [9, 17] },
  2: { L: [34, 10], M: [28, 16], Q: [22, 22], H: [16, 28] },
  3: { L: [55, 15], M: [44, 26], Q: [34, 18], H: [26, 22] },
};
const QR_ALIGNMENT_CENTRES: Record<number, readonly number[]> = { 1: [], 2: [6, 18], 3: [6, 22] };
/** The eight data-mask predicates (ISO/IEC 18004 table 10). */
const QR_MASKS: ReadonlyArray<(row: number, col: number) => boolean> = [
  (row, col) => (row + col) % 2 === 0,
  (row) => row % 2 === 0,
  (_row, col) => col % 3 === 0,
  (row, col) => (row + col) % 3 === 0,
  (row, col) => (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0,
  (row, col) => ((row * col) % 2) + ((row * col) % 3) === 0,
  (row, col) => (((row * col) % 2) + ((row * col) % 3)) % 2 === 0,
  (row, col) => (((row + col) % 2) + ((row * col) % 3)) % 2 === 0,
];

/** GF(256) with the QR primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d). */
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let value = 1;
  for (let index = 0; index < 255; index += 1) {
    GF_EXP[index] = value;
    GF_LOG[value] = index;
    value <<= 1;
    if (value & 0x100) value ^= 0x11d;
  }
  for (let index = 255; index < 512; index += 1) GF_EXP[index] = GF_EXP[index - 255] ?? 0;
}

function gfMultiply(first: number, second: number): number {
  if (first === 0 || second === 0) return 0;
  return GF_EXP[((GF_LOG[first] ?? 0) + (GF_LOG[second] ?? 0)) % 255] ?? 0;
}

/** Rasterises the QR vector into modules: `viewBox / pitch` square, y down like the symbol. */
function qrRasterise(svg: string): { matrix: boolean[][]; modules: number; pitch: number; version: number } {
  const viewBox = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  if (!viewBox) throw new Error('QR SVG has no viewBox');
  const viewWidth = Number(viewBox[1]);
  const viewHeight = Number(viewBox[2]);
  if (viewWidth !== viewHeight) throw new Error('QR SVG is not square');
  const path = /<path d="([^"]+)"/.exec(svg);
  if (!path) throw new Error('QR SVG has no module path');
  const pathData = path[1] ?? '';
  const coordinates = [...pathData.matchAll(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)]
    .flatMap((pair) => [Math.abs(Number(pair[1])), Math.abs(Number(pair[2]))])
    .filter((value) => value > 0);
  const pitch = gcdOf(coordinates);
  if (!(pitch > 0)) throw new Error('QR has no module pitch');
  const modules = Math.round(viewWidth / pitch);
  const version = (modules - 17) / 4;
  if (!Number.isInteger(version)) throw new Error(`QR is ${modules} modules, which is not a version size`);
  // The path paints closed sub-paths with the even-odd rule.
  const polygons: Array<Array<readonly [number, number]>> = [];
  for (const segment of pathData.split('M').slice(1)) {
    const points = [...segment.matchAll(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)]
      .map((pair) => [Number(pair[1]), Number(pair[2])] as const);
    if (points.length >= 3) polygons.push(points);
  }
  if (polygons.length === 0) throw new Error('QR path has no polygons');
  const inside = (polygon: ReadonlyArray<readonly [number, number]>, x: number, y: number): boolean => {
    let hit = false;
    for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
      const [x1, y1] = polygon[index] ?? [0, 0];
      const [x2, y2] = polygon[previous] ?? [0, 0];
      if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) hit = !hit;
    }
    return hit;
  };
  const matrix: boolean[][] = [];
  for (let row = 0; row < modules; row += 1) {
    const line: boolean[] = [];
    for (let column = 0; column < modules; column += 1) {
      const x = (column + 0.5) * pitch;
      const y = (row + 0.5) * pitch;
      let dark = false;
      for (const polygon of polygons) if (inside(polygon, x, y)) dark = !dark;
      line.push(dark);
    }
    matrix.push(line);
  }
  return { matrix, modules, pitch, version };
}

/** Which modules are not data: finders, separators, timing, alignment, format, dark module. */
function qrFunctionMap(version: number): boolean[][] {
  const size = version * 4 + 17;
  const map = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (row: number, col: number) => {
    if (row >= 0 && row < size && col >= 0 && col < size) map[row]![col] = true;
  };
  for (let row = 0; row <= 8; row += 1) for (let col = 0; col <= 8; col += 1) mark(row, col);
  for (let row = 0; row <= 8; row += 1) for (let col = 0; col < 8; col += 1) mark(row, size - 1 - col);
  for (let row = size - 8; row < size; row += 1) for (let col = 0; col <= 8; col += 1) mark(row, col);
  for (let index = 0; index < size; index += 1) { mark(6, index); mark(index, 6); }
  for (const centreRow of QR_ALIGNMENT_CENTRES[version] ?? []) {
    for (const centreCol of QR_ALIGNMENT_CENTRES[version] ?? []) {
      // The three alignment patterns that would collide with a finder are absent.
      if (centreRow < 9 && centreCol < 9) continue;
      if (centreRow < 9 && centreCol > size - 10) continue;
      if (centreRow > size - 10 && centreCol < 9) continue;
      for (let row = -2; row <= 2; row += 1) for (let col = -2; col <= 2; col += 1) mark(centreRow + row, centreCol + col);
    }
  }
  return map;
}

/** The 15-bit format information word: BCH(15,5) remainder XOR 0x5412. */
function qrFormatWord(ecBits: number, mask: number): number {
  const value = (ecBits << 3) | mask;
  let bits = value << 10;
  for (let index = 14; index >= 10; index -= 1) if ((bits >> index) & 1) bits ^= 0x537 << (index - 10);
  return (((value << 10) | bits) ^ 0x5412) & 0x7fff;
}

function qrReadFormat(matrix: readonly boolean[][]): { level: 'L' | 'M' | 'Q' | 'H'; mask: number; word: number } {
  const places: ReadonlyArray<readonly [number, number]> = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8],
    [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  let word = 0;
  for (const [row, col] of places) word = (word << 1) | (matrix[row]![col] ? 1 : 0);
  for (const level of ['L', 'M', 'Q', 'H'] as const) {
    for (let mask = 0; mask < 8; mask += 1) {
      if (qrFormatWord(QR_FORMAT_EC_BITS[level], mask) === word) return { level, mask, word };
    }
  }
  throw new Error(`QR format bits ${word.toString(2).padStart(15, '0')} match no valid level/mask pair`);
}

/** Reads the codeword stream out of the matrix in the zigzag order the spec defines. */
function qrReadCodewords(matrix: readonly boolean[][], version: number, mask: number): number[] {
  const size = version * 4 + 17;
  const isFunction = qrFunctionMap(version);
  const maskFn = QR_MASKS[mask];
  if (!maskFn) throw new Error(`QR mask ${mask} is outside 0-7`);
  const bits: number[] = [];
  let upward = true;
  for (let right = size - 1; right > 0; right -= 2) {
    // Column 6 is the vertical timing pattern and is skipped entirely.
    if (right === 6) right -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (const col of [right, right - 1]) {
        if (isFunction[row]![col]) continue;
        bits.push((matrix[row]![col] ? 1 : 0) ^ (maskFn(row, col) ? 1 : 0));
      }
    }
    upward = !upward;
  }
  const codewords: number[] = [];
  for (let index = 0; index + 8 <= bits.length; index += 8) {
    codewords.push(bits.slice(index, index + 8).reduce((word, bit) => (word << 1) | bit, 0));
  }
  return codewords;
}

/** Every Reed-Solomon syndrome must be zero for the codeword to be a valid one. */
function qrSyndromesZero(codewords: readonly number[], ecCount: number): boolean {
  for (let root = 0; root < ecCount; root += 1) {
    let sum = 0;
    for (let index = 0; index < codewords.length; index += 1) {
      sum ^= gfMultiply(codewords[index] ?? 0, GF_EXP[(root * (codewords.length - 1 - index)) % 255] ?? 0);
    }
    if (sum !== 0) return false;
  }
  return true;
}

/** Recomputes the EC codewords from the data codewords (QR uses roots alpha^0 … alpha^(ec-1)). */
function qrEncodeEc(dataCodewords: readonly number[], ecCount: number): number[] {
  let generator = [1];
  for (let root = 0; root < ecCount; root += 1) {
    const next = new Array<number>(generator.length + 1).fill(0);
    for (let index = 0; index < generator.length; index += 1) {
      const coefficient = generator[index] ?? 0;
      next[index] = (next[index] ?? 0) ^ coefficient;
      next[index + 1] = (next[index + 1] ?? 0) ^ gfMultiply(coefficient, GF_EXP[root] ?? 0);
    }
    generator = next;
  }
  const remainder = new Array<number>(ecCount).fill(0);
  for (const byte of dataCodewords) {
    const factor = byte ^ (remainder[0] ?? 0);
    remainder.shift();
    remainder.push(0);
    for (let index = 0; index < ecCount; index += 1) {
      remainder[index] = (remainder[index] ?? 0) ^ gfMultiply(factor, generator[index + 1] ?? 0);
    }
  }
  return remainder;
}

/** Decodes the segmented bit stream back into text (numeric, alphanumeric and byte modes). */
function qrSegments(bitString: string): { text: string; segments: Array<{ mode: string; count: number; value: string }> } {
  let cursor = 0;
  const read = (length: number): number => {
    if (cursor + length > bitString.length) throw new Error('QR bit stream ended inside a segment');
    const chunk = bitString.slice(cursor, cursor + length);
    cursor += length;
    return Number.parseInt(chunk, 2);
  };
  const segments: Array<{ mode: string; count: number; value: string }> = [];
  let text = '';
  for (;;) {
    if (bitString.length - cursor < 4) break;
    const mode = read(4);
    if (mode === 0) break; // terminator
    if (mode === 1) {
      const count = read(10);
      let value = '';
      for (let left = count; left > 0; left -= 3) {
        if (left >= 3) value += String(read(10)).padStart(3, '0');
        else if (left === 2) value += String(read(7)).padStart(2, '0');
        else value += String(read(4));
      }
      segments.push({ mode: 'numeric', count, value });
      text += value;
      continue;
    }
    if (mode === 2) {
      const count = read(9);
      let value = '';
      for (let index = 0; index < count; index += 2) {
        if (index + 1 === count) {
          value += QR_ALNUM[read(6)] ?? '';
          continue;
        }
        const pair = read(11);
        value += (QR_ALNUM[Math.floor(pair / 45)] ?? '') + (QR_ALNUM[pair % 45] ?? '');
      }
      segments.push({ mode: 'alphanumeric', count, value });
      text += value;
      continue;
    }
    if (mode === 4) {
      const count = read(8);
      let value = '';
      for (let index = 0; index < count; index += 1) value += String.fromCharCode(read(8));
      segments.push({ mode: 'byte', count, value });
      text += value;
      continue;
    }
    throw new Error(`QR segment mode ${mode.toString(2).padStart(4, '0')} is outside this reader`);
  }
  return { text, segments };
}

interface DecodedQr {
  modules: number;
  version: number;
  level: 'L' | 'M' | 'Q' | 'H';
  mask: number;
  codewords: number;
  dataCodewords: number;
  ecCodewords: number;
  syndromesOk: boolean;
  ecCodewordsMatch: boolean;
  text: string;
  segments: Array<{ mode: string; count: number; value: string }>;
  bitsUsed: number;
}

/** Reads a rendered QR vector back into text, checking format bits, RS syndromes and EC codewords. */
function decodeQr(svg: string): DecodedQr {
  const { matrix, modules, version } = qrRasterise(svg);
  const format = qrReadFormat(matrix);
  const table = QR_BLOCKS[version];
  if (!table) throw new Error(`QR version ${version} is outside this reader's table`);
  const [dataCodewords, ecCodewords] = table[format.level];
  const codewords = qrReadCodewords(matrix, version, format.mask);
  const total = dataCodewords + ecCodewords;
  if (codewords.length < total) throw new Error('QR holds fewer codewords than its version declares');
  const received = codewords.slice(0, total);
  const data = received.slice(0, dataCodewords);
  const ecRead = received.slice(dataCodewords);
  const bitString = data.map((word) => word.toString(2).padStart(8, '0')).join('');
  const { text, segments } = qrSegments(bitString);
  return {
    modules,
    version,
    level: format.level,
    mask: format.mask,
    codewords: codewords.length,
    dataCodewords,
    ecCodewords,
    syndromesOk: qrSyndromesZero(received, ecCodewords),
    ecCodewordsMatch: qrEncodeEc(data, ecCodewords).every((word, index) => word === ecRead[index]),
    text,
    segments,
    bitsUsed: bitString.length,
  };
}

// ── PNG reader ─────────────────────────────────────────────────────────────

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function pngCrc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface DecodedPng {
  width: number;
  height: number;
  bitDepth: number;
  colourType: number;
  chunks: string[];
  rows: boolean[][];
}

function decodePng(bytes: Buffer): DecodedPng {
  if (!PNG_SIGNATURE.every((value, index) => bytes[index] === value)) throw new Error('PNG signature is missing');
  let offset = 8;
  const chunks: string[] = [];
  let header: Buffer | null = null;
  const idat: Buffer[] = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const storedCrc = bytes.readUInt32BE(offset + 8 + length);
    const computedCrc = pngCrc32(bytes.subarray(offset + 4, offset + 8 + length));
    if (storedCrc !== computedCrc) throw new Error(`PNG chunk ${type} has a bad CRC`);
    chunks.push(type);
    if (type === 'IHDR') header = data;
    if (type === 'IDAT') idat.push(data);
    offset += 12 + length;
  }
  if (!header) throw new Error('PNG has no IHDR chunk');
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const bitDepth = header[8] ?? 0;
  const colourType = header[9] ?? 0;
  const raw = inflateSync(Buffer.concat(idat));
  const rows: boolean[][] = [];
  for (let row = 0; row < height; row += 1) {
    const start = row * (width + 1);
    const filter = raw[start];
    if (filter !== 0) throw new Error(`PNG row ${row} uses filter ${filter}`);
    const line: boolean[] = [];
    for (let column = 0; column < width; column += 1) line.push((raw[start + 1 + column] ?? 255) < 128);
    rows.push(line);
  }
  return { width, height, bitDepth, colourType, chunks, rows };
}

/**
 * The logo as it must print, written out pixel by pixel: a two-pixel spine on
 * the left and top, a 2 x 2-block checkerboard, and a white notch in the
 * bottom-right corner so no rotation or mirror of it prints the same.
 */
const EXPECTED_LOGO_ROWS = [
  '################',
  '################',
  '####..##..##..##',
  '####..##..##..##',
  '##..##..##..##..',
  '##..##..##..##..',
  '####..##..##....',
  '####..##..##....',
];

// ── Printed boxes ─────────────────────────────────────────────────────────

interface PrintedBox {
  leftMm: number;
  topMm: number;
  widthMm: number;
  heightMm: number;
}

/**
 * Every absolutely positioned box the sheet prints, in document order.
 *
 * Text fields carry no CSS height, so their line box is bounded generously at
 * 1.5 em: a quiet-zone check has to err towards *finding* an intrusion. Ruler
 * ticks are nested inside the two ruler marks and carry no millimetre `top`;
 * they cannot reach the code band.
 */
function printedBoxes(html: string): PrintedBox[] {
  const boxes: PrintedBox[] = [];
  for (const match of html.matchAll(/<(\w+)([^>]*?)style="([^"]*position:absolute;[^"]*)"/g)) {
    const style = match[3] ?? '';
    const length = (property: string): number | null => {
      const found = new RegExp(`${property}:([\\d.]+)mm`).exec(style);
      return found ? Number(found[1]) : null;
    };
    const left = length('left');
    const top = length('top');
    const width = length('width');
    if (left === null || top === null || width === null) continue;
    const height = length('height');
    const fontSize = /font-size:([\d.]+)pt/.exec(style);
    const boxHeight = height ?? (fontSize ? (Number(fontSize[1]) * 1.5 * 25.4) / 72 : 0);
    // Centre and right aligned fields are anchored on a point, not on their left edge.
    const boxLeft = /translateX\(-50%\)/.test(style)
      ? left - width / 2
      : /translateX\(-100%\)/.test(style) ? left - width : left;
    boxes.push({ leftMm: boxLeft, topMm: top, widthMm: width, heightMm: boxHeight });
  }
  return boxes;
}

function boxesOverlap(first: PrintedBox, second: PrintedBox): boolean {
  const tolerance = 1e-6;
  return first.leftMm < second.leftMm + second.widthMm - tolerance
    && second.leftMm < first.leftMm + first.widthMm - tolerance
    && first.topMm < second.topMm + second.heightMm - tolerance
    && second.topMm < first.topMm + first.heightMm - tolerance;
}

/** The printed (quiet-zone) box of a machine-readable mark, measured from the document itself. */
function printedCodeZone(html: string, markId: string): PrintedBox & { element: string; paddingMm: number } {
  const { element } = markImage(html, markId);
  return {
    element,
    leftMm: styleLengthMm(element, 'left'),
    topMm: styleLengthMm(element, 'top'),
    widthMm: styleLengthMm(element, 'width'),
    heightMm: styleLengthMm(element, 'height'),
    paddingMm: styleLengthMm(element, 'padding'),
  };
}

// ── The tests ─────────────────────────────────────────────────────────────

const REFERENCE_SHEET = buildFidelityLabSheet({ paperProfile: FIDELITY_LAB_REFERENCE_PROFILE });
const REFERENCE_HTML = REFERENCE_SHEET.html;

describe('print fidelity lab machine-readable marks', () => {
  it('prints a Code128 an independent reader decodes as its value (189 modules, Start B, checksum verified)', () => {
    const { element, uri, mime } = markImage(REFERENCE_HTML, 'barcode-code128');
    expect(mime).toBe('image/svg+xml');
    const svg = decodeDataUri(uri);
    expect(svg.length).toBeGreaterThan(400);
    // The production renderer's 1D idiom: fill the configured box, keep bars crisp.
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain('preserveAspectRatio="none"');

    const decoded = decodeCode128(svg);
    expect(decoded.modules).toBe(189);
    expect(decoded.stopPattern).toBe('2331112');
    expect(decoded.values[0]).toBe(104); // Start B
    expect(decoded.text).toBe(FIDELITY_LAB_TEXT_SAMPLES.barcode);

    // The sheet prints the same measurement it rendered at.
    expect(attribute(element, 'data-fidelity-symbology')).toBe('code128');
    expect(attribute(element, 'data-fidelity-value')).toBe(FIDELITY_LAB_TEXT_SAMPLES.barcode);
    expect(attribute(element, 'data-fidelity-modules')).toBe(String(decoded.modules));
    expect(Number(attribute(element, 'data-fidelity-module-mm'))).toBeCloseTo(34 / decoded.modules, 6);
    expect(REFERENCE_SHEET.diagnostics.codes.find((code) => code.id === 'barcode-code128')).toMatchObject({
      kind: 'barcode',
      symbology: 'code128',
      value: FIDELITY_LAB_TEXT_SAMPLES.barcode,
      modules: 189,
      error: null,
    });
  });

  it('prints a QR an independent decoder reconstructs (29 modules, format BCH, RS syndromes zero, payload read back)', () => {
    const { element, uri, mime } = markImage(REFERENCE_HTML, 'qrcode');
    expect(mime).toBe('image/svg+xml');
    const svg = decodeDataUri(uri);
    expect(svg.length).toBeGreaterThan(1000);

    const decoded = decodeQr(svg);
    expect(decoded.modules).toBe(29);
    expect(decoded.version).toBe(3);
    expect(['L', 'M']).toContain(decoded.level);
    // Both redundancy checks a scanner performs: syndromes zero, EC codewords
    // equal to what the data codewords regenerate.
    expect(decoded.syndromesOk).toBe(true);
    expect(decoded.ecCodewordsMatch).toBe(true);
    expect(decoded.text).toBe(FIDELITY_LAB_TEXT_SAMPLES.qrcode);
    expect(decoded.segments.length).toBeGreaterThan(0);
    expect(decoded.bitsUsed).toBeLessThanOrEqual(decoded.dataCodewords * 8);

    expect(attribute(element, 'data-fidelity-symbology')).toBe('qrcode');
    expect(attribute(element, 'data-fidelity-value')).toBe(FIDELITY_LAB_TEXT_SAMPLES.qrcode);
    expect(attribute(element, 'data-fidelity-modules')).toBe(String(decoded.modules));
    expect(Number(attribute(element, 'data-fidelity-module-mm'))).toBeCloseTo(10 / decoded.modules, 6);
  });

  it('prints a real PNG logo whose chunks, CRC and pixels decode to the documented pattern', () => {
    const { element, uri, mime } = markImage(REFERENCE_HTML, 'image-placeholder');
    expect(mime).toBe('image/png');
    const bytes = dataUriBytes(uri);
    expect(bytes.length).toBeGreaterThan(80);

    const png = decodePng(bytes);
    expect(png.width).toBe(16);
    expect(png.height).toBe(8);
    expect(png.bitDepth).toBe(8);
    expect(png.colourType).toBe(0); // greyscale
    expect(png.chunks[0]).toBe('IHDR');
    expect(png.chunks).toContain('IDAT');
    expect(png.chunks[png.chunks.length - 1]).toBe('IEND');
    expect(png.rows.map((row) => row.map((dark) => (dark ? '#' : '.')).join(''))).toEqual(EXPECTED_LOGO_ROWS);

    // Printed through the production image field: exact box, contain-fit.
    expect(element).toContain('object-fit:contain');
    expect(styleLengthMm(element, 'width')).toBe(20);
    expect(styleLengthMm(element, 'height')).toBe(8);
  });

  it('prints Thai and English at 8, 10 and 12 pt in bold and regular, left, centre and right', () => {
    const samples = [...REFERENCE_HTML.matchAll(/<span data-printops-field="(type-[^"]+)" style="([^"]+)"/g)]
      .map((match) => ({ id: match[1] ?? '', style: match[2] ?? '' }));
    expect(samples.map((sample) => sample.id)).toEqual([
      'type-12pt-thai', 'type-12pt-english',
      'type-10pt-thai', 'type-10pt-english',
      'type-8pt-thai', 'type-8pt-english',
    ]);
    for (const sample of samples) {
      const pointSize = /font-size:([\d.]+)pt/.exec(sample.style)?.[1];
      // 'type-12pt-thai' is printed at 12 pt: the id and the CSS agree.
      const expectedPt = Number(sample.id.slice('type-'.length, sample.id.indexOf('pt')));
      expect(Number(pointSize)).toBe(expectedPt);
      expect([12, 10, 8]).toContain(expectedPt);
      const weight = /font-weight:(\d+)/.exec(sample.style)?.[1];
      expect(['400', '700']).toContain(weight);
      const text = sample.id.endsWith('-thai')
        ? FIDELITY_LAB_TEXT_SAMPLES.thaiShort
        : FIDELITY_LAB_TEXT_SAMPLES.englishShort;
      expect(REFERENCE_HTML).toContain(text);
    }
    // Every alignment a label can set appears, and so do both weights.
    const alignments = samples.map((sample) => /text-align:(\w+)/.exec(sample.style)?.[1]);
    expect(new Set(alignments)).toEqual(new Set(['left', 'center', 'right']));
    expect(samples.filter((sample) => sample.style.includes('font-weight:700')).length).toBeGreaterThan(0);
    expect(samples.filter((sample) => sample.style.includes('font-weight:400')).length).toBeGreaterThan(0);
    // Thai and English samples are the ones printed, in the embedded print font.
    expect(REFERENCE_HTML).toContain(FIDELITY_LAB_TEXT_SAMPLES.thaiShort);
    expect(REFERENCE_HTML).toContain(FIDELITY_LAB_TEXT_SAMPLES.englishShort);
    expect(REFERENCE_HTML).toContain('data-printops-font');
    expect(REFERENCE_HTML).toContain('PrintOps Label Sans');
  });

  it('draws the filled and outlined shapes through the production static-field path', () => {
    const filled = markElement(REFERENCE_HTML, 'filled-shape');
    expect(filled).toContain('display:block');
    expect(filled).toContain('box-sizing:border-box');
    expect(filled).toContain('border:0.3mm solid #000');
    expect(filled).toContain('background-color:#000');

    const outlinedIndex = REFERENCE_HTML.indexOf('data-fidelity-sample="outlined-shape"');
    expect(outlinedIndex).toBeGreaterThanOrEqual(0);
    const outlined = REFERENCE_HTML.slice(outlinedIndex, outlinedIndex + 400);
    expect(outlined).toContain('border:0.4mm solid #000');
    expect(outlined).not.toContain('background-color');
  });

  it('prints no placeholder or pending content for the barcode, QR or image', () => {
    // The published mark id `image-placeholder` is frozen (the fixtures and the
    // acceptance workflow reference it), so strip the ids and then check that
    // no placeholder *content* survives anywhere on the sheet.
    const withoutMarkIds = REFERENCE_HTML.replace(/data-fidelity-mark="[^"]*"/g, 'data-fidelity-mark=""');
    expect(withoutMarkIds).not.toMatch(/placeholder/i);
    expect(withoutMarkIds).not.toMatch(/pending/i);
    // Neither of the two drawings the placeholders used.
    expect(REFERENCE_HTML).not.toContain('repeating-linear-gradient');
    expect(REFERENCE_HTML).not.toContain('dashed');
    for (const id of ['barcode-code128', 'qrcode']) {
      expect(dataUriBytes(markImage(REFERENCE_HTML, id).uri).length).toBeGreaterThan(300);
    }
  });
});

describe('print fidelity lab printed quiet zones', () => {
  it('prints at least 10 Code128 modules of quiet zone on every side, measured from the rendered SVG', () => {
    const { element, uri } = markImage(REFERENCE_HTML, 'barcode-code128');
    const decoded = decodeCode128(decodeDataUri(uri));
    const mark = FIDELITY_LAB_MARKS.find((candidate) => candidate.id === 'barcode-code128');
    if (!mark) throw new Error('missing handwritten fixture for the Code128 mark');

    // Independent arithmetic: module width from the vector, quiet zone from the page.
    const moduleMm = mark.widthMm / decoded.modules;
    const printedPaddingMm = styleLengthMm(element, 'padding');
    expect(printedPaddingMm).toBeGreaterThanOrEqual(FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES * moduleMm);
    expect(Number(attribute(element, 'data-fidelity-quiet-zone-modules')))
      .toBe(FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES);

    // The printed element is the symbol plus one quiet zone on each side.
    expect(styleLengthMm(element, 'width')).toBeCloseTo(mark.widthMm + 2 * printedPaddingMm, 6);
    expect(styleLengthMm(element, 'height')).toBeCloseTo(mark.heightMm + 2 * printedPaddingMm, 6);
    expect(styleLengthMm(element, 'left')).toBeCloseTo(mark.xMm - printedPaddingMm, 6);
    expect(styleLengthMm(element, 'top')).toBeCloseTo(mark.yMm - printedPaddingMm, 6);

    // ...and it all fits on the sheet.
    expect(mark.xMm - printedPaddingMm).toBeGreaterThanOrEqual(0);
    expect(mark.yMm - printedPaddingMm).toBeGreaterThanOrEqual(0);
    expect(mark.xMm + mark.widthMm + printedPaddingMm).toBeLessThanOrEqual(100);
    expect(mark.yMm + mark.heightMm + printedPaddingMm).toBeLessThanOrEqual(75);
  });

  it('prints at least 4 QR modules of quiet zone on every side, measured from the rendered SVG', () => {
    const { element, uri } = markImage(REFERENCE_HTML, 'qrcode');
    const decoded = decodeQr(decodeDataUri(uri));
    const mark = FIDELITY_LAB_MARKS.find((candidate) => candidate.id === 'qrcode');
    if (!mark) throw new Error('missing handwritten fixture for the QR mark');

    const moduleMm = mark.widthMm / decoded.modules;
    const printedPaddingMm = styleLengthMm(element, 'padding');
    expect(printedPaddingMm).toBeGreaterThanOrEqual(FIDELITY_LAB_QR_QUIET_ZONE_MODULES * moduleMm);
    expect(Number(attribute(element, 'data-fidelity-quiet-zone-modules'))).toBe(FIDELITY_LAB_QR_QUIET_ZONE_MODULES);

    expect(styleLengthMm(element, 'width')).toBeCloseTo(mark.widthMm + 2 * printedPaddingMm, 6);
    expect(styleLengthMm(element, 'height')).toBeCloseTo(mark.heightMm + 2 * printedPaddingMm, 6);
    expect(styleLengthMm(element, 'left')).toBeCloseTo(mark.xMm - printedPaddingMm, 6);
    expect(styleLengthMm(element, 'top')).toBeCloseTo(mark.yMm - printedPaddingMm, 6);

    expect(mark.xMm - printedPaddingMm).toBeGreaterThanOrEqual(0);
    expect(mark.yMm - printedPaddingMm).toBeGreaterThanOrEqual(0);
    expect(mark.xMm + mark.widthMm + printedPaddingMm).toBeLessThanOrEqual(100);
    expect(mark.yMm + mark.heightMm + printedPaddingMm).toBeLessThanOrEqual(75);
  });

  it('keeps both printed quiet zones clear of every other printed box and every fixture mark', () => {
    const boxes = printedBoxes(REFERENCE_HTML);
    expect(boxes.length).toBeGreaterThan(20);

    for (const markId of ['barcode-code128', 'qrcode']) {
      const zone = printedCodeZone(REFERENCE_HTML, markId);
      // Every other box the page paints, including the samples, stays outside.
      const printedIntruders = boxes.filter((box) => (
        box.leftMm !== zone.leftMm
        || box.topMm !== zone.topMm
        || box.widthMm !== zone.widthMm
        || box.heightMm !== zone.heightMm
      ) && boxesOverlap(box, zone));
      expect(printedIntruders).toEqual([]);

      // The same property against the handwritten mark fixture, which is the
      // pattern the acceptance workflow measures from.
      const fixtureIntruders = FIDELITY_LAB_MARKS.filter((mark) => mark.id !== markId && boxesOverlap({
        leftMm: mark.xMm,
        topMm: mark.yMm,
        widthMm: mark.widthMm,
        heightMm: mark.heightMm,
      }, zone));
      expect(fixtureIntruders.map((mark) => mark.id)).toEqual([]);
    }
  });
});

describe('print fidelity lab decoder evidence', () => {
  it('is not vacuous: another value decodes to itself and a damaged symbol is rejected', () => {
    // Same production renderer, a different payload: the readers must report
    // that payload, so they cannot be echoing a constant.
    const otherBarcode = decodeDataUri(renderBarcodeDataUriSync('FID-OTHER-0001', 'barcode', 'code128', { heightMm: 10 }));
    expect(decodeCode128(otherBarcode).text).toBe('FID-OTHER-0001');
    const otherQr = decodeDataUri(renderBarcodeDataUriSync('ALT-100X75-999', 'qrcode'));
    expect(decodeQr(otherQr).text).toBe('ALT-100X75-999');

    // A Code128 with one bar widened is no longer a valid symbol: the run
    // lengths no longer fill the module count, so the reader rejects it.
    const tamperedBarcode = otherBarcode.replace('stroke-width="1"', 'stroke-width="3"');
    expect(() => decodeCode128(tamperedBarcode)).toThrow();

    // A QR with one data module flipped still has a valid format word, but its
    // Reed-Solomon syndromes are no longer zero — exactly what a scanner
    // checks before it trusts the payload.
    const raster = qrRasterise(otherQr);
    const isFunction = qrFunctionMap(raster.version);
    const flipped = raster.matrix.map((row) => [...row]);
    let flippedCell = false;
    for (let row = 0; row < raster.modules && !flippedCell; row += 1) {
      for (let col = 0; col < raster.modules && !flippedCell; col += 1) {
        if (isFunction[row]?.[col]) continue;
        flipped[row]![col] = !flipped[row]![col];
        flippedCell = true;
      }
    }
    expect(flippedCell).toBe(true);
    const format = qrReadFormat(flipped);
    const table = QR_BLOCKS[raster.version];
    if (!table) throw new Error(`missing QR block table for version ${raster.version}`);
    const [dataCodewords, ecCodewords] = table[format.level];
    const codewords = qrReadCodewords(flipped, raster.version, format.mask);
    expect(codewords.length).toBeGreaterThanOrEqual(dataCodewords + ecCodewords);
    expect(qrSyndromesZero(codewords.slice(0, dataCodewords + ecCodewords), ecCodewords)).toBe(false);
  });
});
