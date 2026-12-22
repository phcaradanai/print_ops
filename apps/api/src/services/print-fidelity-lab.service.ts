/**
 * The Print Fidelity Lab: a printable test pattern that proves what the print
 * pipeline does to a label, not just where it lands.
 *
 * A calibration sheet answers "is the label aligned?"; the fidelity lab answers
 * the rest of the question: is the page turned, mirrored, scaled, cropped, or
 * printed at a different policy than the operator chose? Rotation and mirroring
 * are the classic silent failures on thermal transports — text prints upside
 * down or backwards and every number on the calibration ruler still looks
 * plausible — so the pattern carries four different corner glyphs (TL ▛, TR ▜,
 * BL ▙, BR ▟) that cannot survive a rotation or a mirror unnoticed.
 *
 * Three rules keep this trustworthy:
 *
 *  1. **Every mark is authored in the design surface** (millimetres from the
 *     printable origin), exactly like a profile field. The page composer
 *     (`wrapInLabelPage`) applies the profile transform to that layer once, so a
 *     mark that prints turned means the transform turned the page — never that
 *     the pattern was drawn rotated. A test asserts the page layer appears
 *     exactly once.
 *  2. **The expected geometry is handwritten.** `FIDELITY_LAB_MARKS` and
 *     `fidelityLabExpectations` re-derive the arithmetic on purpose instead of
 *     calling the production matrix, so a regression in the transform shows up
 *     as a fixture mismatch rather than two implementations agreeing with each
 *     other.
 *  3. **The document's `@page` is the output page.** For every policy except
 *     `rotate-media` that is the media; under `rotate-media` the page swaps
 *     dimensions. The shared renderer pins `@page` to the media, so this module
 *     composes the document shell itself while still using the shared page
 *     composer for the transformed layer.
 */

import {
  PRINT_FONT_FAMILY,
  resolveLabelGeometry,
  toLabelOutputPolicy,
  toQuarterTurn,
  withPrintFontFace,
  wrapInLabelPage,
  type LabelCalibrationDots,
  type LabelDesignProfile,
  type LabelGeometry,
  type LabelGeometryIssue,
  type LabelMatrix,
  type LabelOutputPolicy,
  type QuarterTurn,
} from '@printerops/shared';

/** The one length conversion this module needs; kept local so the fixture is independent. */
export const FIDELITY_LAB_MM_PER_INCH = 25.4;

/** The fixed sample strings a profile's own values cannot influence. */
export const FIDELITY_LAB_TEXT_SAMPLES = {
  thai: 'ทดสอบ ๑๒๓ ABC xyz',
  english: 'ABC xyz 0123456789 English sample',
  barcode: 'FIDELITY-203',
} as const;

/** A mark's geometry in the *design* coordinate system (millimetres from the design origin). */
export interface FidelityLabMarkGeometry {
  id: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  /**
   * Whole-dot position of the mark's top-left in the design surface, computed
   * here with `Math.round(mm * dpi / 25.4)` — the same rounding rule as
   * `mmToDots`, duplicated so the fixture never imports the production path.
   */
  dots: { x: number; y: number };
}

export type FidelityLabMarkKind =
  | 'corner'
  | 'crosshair'
  | 'ruler'
  | 'rectangle'
  | 'text'
  | 'barcode'
  | 'qrcode'
  | 'shape'
  | 'image'
  | 'indicator'
  | 'variant';

/** A mark plus how it is drawn. `FidelityLabMarkGeometry` is the public, plain subset. */
interface FidelityLabMarkSpec extends Omit<FidelityLabMarkGeometry, 'dots'> {
  kind: FidelityLabMarkKind;
  /** Glyph or sample text drawn on the mark. */
  text?: string;
  /** Exact size printed on the mark, e.g. `20 × 10 mm`. */
  sizeLabel?: string;
}

export interface FidelityLabMedia {
  widthMm: number;
  heightMm: number;
  widthDots: number;
  heightDots: number;
}

/** What the printed page physically is, and what the pattern expects from it. */
export interface FidelityLabDiagnostics {
  paperProfileId: string;
  paperProfileCode: string;
  dpi: number;
  outputPolicy: LabelOutputPolicy;
  media: FidelityLabMedia;
  /** The page the printer receives; differs from the media only under `rotate-media`. */
  page: FidelityLabMedia;
  /** One label cell — the surface the pattern is authored on. */
  design: FidelityLabMedia;
  effectiveDpi: { x: number; y: number };
  rotation: QuarterTurn;
  flipHorizontal: boolean;
  flipVertical: boolean;
  fitScale: number;
  calibration: LabelCalibrationDots;
  /** Design millimetres → output millimetres, flattened for display. */
  matrix: LabelMatrix;
  overflow: { leftMm: number; rightMm: number; topMm: number; bottomMm: number };
  issues: LabelGeometryIssue[];
  columns: number;
  /** Labels for the printed column variants (`C1`, `C2`, …); empty for a single cell. */
  variants: string[];
  /** Expected geometry of every mark, in design millimetres and whole dots. */
  marks: FidelityLabMarkGeometry[];
}

export interface FidelityLabInput {
  paperProfile: FidelityLabProfile;
  calibration?: Partial<LabelCalibrationDots> | undefined;
  /** How an over-sized transform is resolved; defaults to the profile's policy or `actual`. */
  policy?: LabelOutputPolicy | undefined;
  /** Optional overrides for the printed samples (`thaiSample`, `englishSample`, `barcodePayload`). */
  values?: Record<string, unknown> | undefined;
}

/** A paper profile, with the identity fields a printed sheet wants to report when present. */
export type FidelityLabProfile = LabelDesignProfile & { id?: string };

export interface FidelityLabSheet {
  html: string;
  diagnostics: FidelityLabDiagnostics;
}

/** Marks the sheet is required to carry, in print order. Used by the tests and the acceptance workflow. */
export const FIDELITY_LAB_MARK_IDS = [
  'marker-tl',
  'marker-tr',
  'marker-bl',
  'marker-br',
  'crosshair-horizontal',
  'crosshair-vertical',
  'ruler-top',
  'ruler-left',
  'rectangle-40x20',
  'rectangle-20x10',
  'rectangle-10x10',
  'text-thai',
  'text-english',
  'barcode-code128',
  'qrcode',
  'filled-shape',
  'image-placeholder',
  'transform-indicator',
  'page-indicator',
] as const;

const CORNER_GLYPHS = { tl: '▛', tr: '▜', bl: '▙', br: '▟' } as const;

const RULER_MM = 3;
const GLYPH_MM = 6;
const GLYPH_INSET_MM = 4;

/** The 100 × 75 mm / 203 dpi reference label the fixtures are written for. */
export const FIDELITY_LAB_REFERENCE_PROFILE: FidelityLabProfile = {
  id: 'paper-fidelity-100x75',
  code: 'FIDELITY_LAB_100X75',
  name: 'Print Fidelity Lab 100 x 75',
  widthMm: 100,
  heightMm: 75,
  dpi: 203,
  orientation: 'landscape',
  marginTopMm: 0,
  marginRightMm: 0,
  marginBottomMm: 0,
  marginLeftMm: 0,
  fields: [],
};

/**
 * The reported case: a 100 × 75 mm label whose operator measured the header at
 * (2, 2) and the footer at (60, 60). Kept as plain data so a test can pin the
 * expected output positions for every rotation without rebuilding a profile.
 */
export const FIDELITY_LAB_REFERENCE_POINTS = [
  { id: 'header', xMm: 2, yMm: 2 },
  { id: 'footer', xMm: 60, yMm: 60 },
] as const;

/**
 * Handwritten expected mark geometry for `FIDELITY_LAB_REFERENCE_PROFILE`.
 *
 * This is deliberately a literal array: if the layout formula changes, the
 * fixture changes with it and a reviewer reads both. Dots are
 * `round(mm × 203 / 25.4)`, written out by hand for the same reason.
 */
export const FIDELITY_LAB_MARKS: readonly FidelityLabMarkGeometry[] = Object.freeze([
  { id: 'marker-tl', xMm: 4, yMm: 4, widthMm: 6, heightMm: 6, dots: { x: 32, y: 32 } },
  { id: 'marker-tr', xMm: 90, yMm: 4, widthMm: 6, heightMm: 6, dots: { x: 719, y: 32 } },
  { id: 'marker-bl', xMm: 4, yMm: 65, widthMm: 6, heightMm: 6, dots: { x: 32, y: 519 } },
  { id: 'marker-br', xMm: 90, yMm: 65, widthMm: 6, heightMm: 6, dots: { x: 719, y: 519 } },
  { id: 'crosshair-horizontal', xMm: 46, yMm: 37.4, widthMm: 8, heightMm: 0.2, dots: { x: 368, y: 299 } },
  { id: 'crosshair-vertical', xMm: 49.9, yMm: 33.5, widthMm: 0.2, heightMm: 8, dots: { x: 399, y: 268 } },
  { id: 'ruler-top', xMm: 0, yMm: 0, widthMm: 100, heightMm: 3, dots: { x: 0, y: 0 } },
  { id: 'ruler-left', xMm: 0, yMm: 0, widthMm: 3, heightMm: 75, dots: { x: 0, y: 0 } },
  { id: 'rectangle-40x20', xMm: 8, yMm: 6, widthMm: 40, heightMm: 20, dots: { x: 64, y: 48 } },
  { id: 'rectangle-20x10', xMm: 52, yMm: 6, widthMm: 20, heightMm: 10, dots: { x: 416, y: 48 } },
  { id: 'rectangle-10x10', xMm: 76, yMm: 6, widthMm: 10, heightMm: 10, dots: { x: 607, y: 48 } },
  { id: 'transform-indicator', xMm: 52, yMm: 18, widthMm: 44, heightMm: 6, dots: { x: 416, y: 144 } },
  { id: 'text-thai', xMm: 8, yMm: 28, widthMm: 44, heightMm: 4, dots: { x: 64, y: 224 } },
  { id: 'text-english', xMm: 8, yMm: 33, widthMm: 44, heightMm: 4, dots: { x: 64, y: 264 } },
  { id: 'barcode-code128', xMm: 52, yMm: 28, widthMm: 34, heightMm: 10, dots: { x: 416, y: 224 } },
  { id: 'qrcode', xMm: 88, yMm: 28, widthMm: 10, heightMm: 10, dots: { x: 703, y: 224 } },
  { id: 'filled-shape', xMm: 12, yMm: 40, widthMm: 10, heightMm: 8, dots: { x: 96, y: 320 } },
  { id: 'image-placeholder', xMm: 24, yMm: 40, widthMm: 20, heightMm: 8, dots: { x: 192, y: 320 } },
  { id: 'page-indicator', xMm: 46, yMm: 40, widthMm: 42, heightMm: 6, dots: { x: 368, y: 320 } },
]);

/** Rounded to micrometres so floating-point noise never reaches a CSS string or a fixture. */
function clean(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Handwritten dot conversion: the fixture must not round through the production helper. */
function expectedDots(millimeters: number, dpi: number): number {
  if (!Number.isFinite(millimeters) || !Number.isFinite(dpi) || dpi <= 0) return 0;
  return Math.round((millimeters * dpi) / FIDELITY_LAB_MM_PER_INCH);
}

/**
 * The page geometry the pattern is printed on.
 *
 * `resolveLabelPageGeometry` has no policy argument, and the policy changes the
 * *output page* (not the design surface), so the reduction it performs is
 * repeated here with `outputPolicy` attached. Keep the two in step: both reduce
 * a multi-column profile to one cell before resolving.
 */
export function fidelityLabGeometry(
  profile: FidelityLabProfile,
  options: { policy?: LabelOutputPolicy | undefined; calibration?: Partial<LabelCalibrationDots> | undefined } = {},
): LabelGeometry {
  const columns = Math.max(1, Math.round(profile.layout?.columns ?? 1));
  const base = columns > 1
    ? {
        widthMm: profile.layout?.cellWidthMm ?? profile.widthMm,
        heightMm: profile.layout?.cellHeightMm ?? profile.heightMm,
        dpi: profile.dpi,
        orientation: profile.orientation,
        marginTopMm: 0,
        marginRightMm: 0,
        marginBottomMm: 0,
        marginLeftMm: 0,
      }
    : {
        widthMm: profile.widthMm,
        heightMm: profile.heightMm,
        dpi: profile.dpi,
        orientation: profile.orientation,
        marginTopMm: profile.marginTopMm,
        marginRightMm: profile.marginRightMm,
        marginBottomMm: profile.marginBottomMm,
        marginLeftMm: profile.marginLeftMm,
      };
  return resolveLabelGeometry({
    ...base,
    ...(profile.gapMm !== undefined ? { gapMm: profile.gapMm } : {}),
    rotation: profile.rotation ?? 0,
    flipHorizontal: profile.flipHorizontal ?? false,
    flipVertical: profile.flipVertical ?? false,
    calibration: options.calibration ?? profile.calibration,
    outputPolicy: options.policy ?? profile.outputPolicy ?? 'actual',
  });
}

/**
 * The pattern layout, in design millimetres.
 *
 * Exact physical sizes are the whole point of the known-size rectangles and the
 * barcode/QR boxes, so they are never scaled to the sheet; on a very small cell
 * they overlap, which is reported by the printed page indicator rather than
 * hidden behind a silently shrunk pattern.
 */
function labMarkSpecs(designWidthMm: number, designHeightMm: number, columns: number): FidelityLabMarkSpec[] {
  const width = clean(designWidthMm);
  const height = clean(designHeightMm);
  const specs: FidelityLabMarkSpec[] = [
    {
      id: 'marker-tl', kind: 'corner', xMm: GLYPH_INSET_MM, yMm: GLYPH_INSET_MM,
      widthMm: GLYPH_MM, heightMm: GLYPH_MM, text: CORNER_GLYPHS.tl,
    },
    {
      id: 'marker-tr', kind: 'corner', xMm: width - GLYPH_MM - GLYPH_INSET_MM, yMm: GLYPH_INSET_MM,
      widthMm: GLYPH_MM, heightMm: GLYPH_MM, text: CORNER_GLYPHS.tr,
    },
    {
      id: 'marker-bl', kind: 'corner', xMm: GLYPH_INSET_MM, yMm: height - GLYPH_MM - GLYPH_INSET_MM,
      widthMm: GLYPH_MM, heightMm: GLYPH_MM, text: CORNER_GLYPHS.bl,
    },
    {
      id: 'marker-br', kind: 'corner', xMm: width - GLYPH_MM - GLYPH_INSET_MM,
      yMm: height - GLYPH_MM - GLYPH_INSET_MM, widthMm: GLYPH_MM, heightMm: GLYPH_MM, text: CORNER_GLYPHS.br,
    },
    {
      id: 'crosshair-horizontal', kind: 'crosshair', xMm: width / 2 - 4, yMm: height / 2 - 0.1,
      widthMm: 8, heightMm: 0.2,
    },
    {
      id: 'crosshair-vertical', kind: 'crosshair', xMm: width / 2 - 0.1, yMm: height / 2 - 4,
      widthMm: 0.2, heightMm: 8,
    },
    { id: 'ruler-top', kind: 'ruler', xMm: 0, yMm: 0, widthMm: width, heightMm: RULER_MM },
    { id: 'ruler-left', kind: 'ruler', xMm: 0, yMm: 0, widthMm: RULER_MM, heightMm: height },
    {
      id: 'rectangle-40x20', kind: 'rectangle', xMm: 8, yMm: 6, widthMm: 40, heightMm: 20,
      sizeLabel: '40 × 20 mm',
    },
    {
      id: 'rectangle-20x10', kind: 'rectangle', xMm: 52, yMm: 6, widthMm: 20, heightMm: 10,
      sizeLabel: '20 × 10 mm',
    },
    {
      id: 'rectangle-10x10', kind: 'rectangle', xMm: 76, yMm: 6, widthMm: 10, heightMm: 10,
      sizeLabel: '10 × 10 mm',
    },
    {
      id: 'transform-indicator', kind: 'indicator', xMm: 52, yMm: 18, widthMm: 44, heightMm: 6,
    },
    { id: 'text-thai', kind: 'text', xMm: 8, yMm: 28, widthMm: 44, heightMm: 4, text: FIDELITY_LAB_TEXT_SAMPLES.thai },
    {
      id: 'text-english', kind: 'text', xMm: 8, yMm: 33, widthMm: 44, heightMm: 4,
      text: FIDELITY_LAB_TEXT_SAMPLES.english,
    },
    {
      id: 'barcode-code128', kind: 'barcode', xMm: 52, yMm: 28, widthMm: 34, heightMm: 10,
      sizeLabel: 'Code128 34 × 10 mm',
    },
    {
      id: 'qrcode', kind: 'qrcode', xMm: 88, yMm: 28, widthMm: 10, heightMm: 10,
      sizeLabel: 'QR 10 × 10 mm',
    },
    { id: 'filled-shape', kind: 'shape', xMm: 12, yMm: 40, widthMm: 10, heightMm: 8 },
    {
      id: 'image-placeholder', kind: 'image', xMm: 24, yMm: 40, widthMm: 20, heightMm: 8,
      sizeLabel: 'IMAGE 20 × 8 mm',
    },
    { id: 'page-indicator', kind: 'indicator', xMm: 46, yMm: 40, widthMm: 42, heightMm: 6 },
  ];
  if (columns > 1) {
    for (let index = 0; index < columns; index += 1) {
      specs.push({
        id: 'variant-c' + String(index + 1),
        kind: 'variant',
        xMm: 8 + index * 12,
        yMm: 58,
        widthMm: 10,
        heightMm: 5,
        text: 'C' + String(index + 1),
      });
    }
  }
  return specs.map((spec) => ({
    ...spec,
    xMm: clean(spec.xMm),
    yMm: clean(spec.yMm),
    widthMm: clean(spec.widthMm),
    heightMm: clean(spec.heightMm),
  }));
}

/**
 * How many label cells the profile prints side by side.
 *
 * `resolveLabelPageGeometry` reduces a multi-column profile to one cell by
 * swapping the media, but its resolved `layout.columns` stays 1 because the
 * cell reduction does not forward the layout. The pattern still needs the real
 * column count for its variant labels, so it reads it from the profile here.
 */
function fidelityLabColumns(profile: FidelityLabProfile): number {
  return Math.max(1, Math.round(profile.layout?.columns ?? 1));
}

/** The plain geometry fixture for any profile: the same layout, without drawing metadata. */
export function fidelityLabMarks(profile: FidelityLabProfile): FidelityLabMarkGeometry[] {
  const geometry = fidelityLabGeometry(profile);
  return labMarkSpecs(geometry.design.widthMm, geometry.design.heightMm, fidelityLabColumns(profile)).map((spec) => ({
    id: spec.id,
    xMm: spec.xMm,
    yMm: spec.yMm,
    widthMm: spec.widthMm,
    heightMm: spec.heightMm,
    dots: { x: expectedDots(spec.xMm, geometry.dpi), y: expectedDots(spec.yMm, geometry.dpi) },
  }));
}

// ── Rendering ────────────────────────────────────────────────────────────

function escapeHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function cssMm(value: number): string {
  return `${Number(clean(value))}mm`;
}

function sampleText(values: Record<string, unknown> | undefined, key: string, fallback: string): string {
  const supplied = values?.[key];
  return typeof supplied === 'string' && supplied.trim() !== '' ? supplied : fallback;
}

function boxStyle(xMm: number, yMm: number, widthMm: number, heightMm: number): string {
  return `position:absolute;left:${cssMm(xMm)};top:${cssMm(yMm)};width:${cssMm(widthMm)};height:${cssMm(heightMm)};box-sizing:border-box`;
}

function fidelityAttrs(spec: FidelityLabMarkSpec): string {
  return ` data-fidelity-mark="${escapeHtml(spec.id)}" data-fidelity-kind="${spec.kind}"`;
}

function renderRuler(spec: FidelityLabMarkSpec, originX: number, originY: number): string {
  const horizontal = spec.widthMm > spec.heightMm;
  const lengthMm = horizontal ? spec.widthMm : spec.heightMm;
  const ticks: string[] = [];
  // A numbered major tick every 10 mm is what an operator reads against a steel
  // rule; 1 mm minor ticks make a 0.5 mm shift visible without a loupe.
  for (let millimetres = 0; millimetres <= Math.floor(lengthMm); millimetres += 1) {
    const major = millimetres % 10 === 0;
    const size = major ? 2.2 : millimetres % 5 === 0 ? 1.6 : 1;
    ticks.push(horizontal
      ? `<span style="position:absolute;left:${cssMm(millimetres)};top:0;width:0.15mm;height:${cssMm(size)};background:#000"></span>`
      : `<span style="position:absolute;left:0;top:${cssMm(millimetres)};height:0.15mm;width:${cssMm(size)};background:#000"></span>`);
    if (major) {
      ticks.push(horizontal
        ? `<span style="position:absolute;left:${cssMm(millimetres)};top:${cssMm(size)};font:1.5mm Arial,sans-serif;transform:translateX(-50%)">${millimetres}</span>`
        : `<span style="position:absolute;top:${cssMm(millimetres)};left:${cssMm(size)};font:1.5mm Arial,sans-serif;transform:translateY(-50%)">${millimetres}</span>`);
    }
  }
  return `<div${fidelityAttrs(spec)} style="${boxStyle(originX + spec.xMm, originY + spec.yMm, spec.widthMm, spec.heightMm)}">`
    + ticks.join('') + '</div>';
}

function renderMark(
  spec: FidelityLabMarkSpec,
  geometry: LabelGeometry,
  values: Record<string, unknown> | undefined,
): string {
  const originX = geometry.design.xMm;
  const originY = geometry.design.yMm;
  if (spec.kind === 'ruler') return renderRuler(spec, originX, originY);
  const style = boxStyle(originX + spec.xMm, originY + spec.yMm, spec.widthMm, spec.heightMm);

  switch (spec.kind) {
    case 'corner':
      return `<span${fidelityAttrs(spec)} style="${style};font-family:Arial,sans-serif;font-size:${cssMm(spec.heightMm * 0.9)};`
        + `line-height:${cssMm(spec.heightMm)};text-align:center;color:#000">${escapeHtml(spec.text ?? '')}</span>`;
    case 'crosshair':
    case 'shape':
      return `<span${fidelityAttrs(spec)} style="${style};background:#000"></span>`;
    case 'rectangle':
      return `<div${fidelityAttrs(spec)} data-nominal-size="${escapeHtml(spec.sizeLabel ?? '')}" style="${style};`
        + 'border:0.3mm solid #000;display:flex;align-items:center;justify-content:center;'
        + `font:2.2mm Arial,sans-serif;text-align:center">${escapeHtml(spec.sizeLabel ?? '')}</div>`;
    case 'text': {
      const sample = spec.id === 'text-thai'
        ? sampleText(values, 'thaiSample', spec.text ?? FIDELITY_LAB_TEXT_SAMPLES.thai)
        : sampleText(values, 'englishSample', spec.text ?? FIDELITY_LAB_TEXT_SAMPLES.english);
      return `<div${fidelityAttrs(spec)} style="${style};font-size:${cssMm(spec.heightMm * 0.8)};`
        + 'line-height:1.2;color:#000;white-space:nowrap;overflow:hidden">'
        + `${escapeHtml(sample)}</div>`;
    }
    case 'barcode':
      return `<div${fidelityAttrs(spec)} data-nominal-size="${escapeHtml(spec.sizeLabel ?? '')}" style="${style};`
        + 'border:0.2mm solid #000;background:repeating-linear-gradient(90deg,#000 0 0.35mm,#fff 0.35mm 0.7mm)">'
        + '<span style="position:absolute;left:0;right:0;bottom:0;background:#fff;font:1.4mm Arial,sans-serif;'
        + `text-align:center">${escapeHtml(spec.sizeLabel ?? '')}</span></div>`;
    case 'qrcode':
      return `<div${fidelityAttrs(spec)} data-nominal-size="${escapeHtml(spec.sizeLabel ?? '')}" style="${style};`
        + 'border:0.3mm solid #000">'
        + `<span style="position:absolute;left:0.7mm;top:0.7mm;width:2.4mm;height:2.4mm;border:0.5mm solid #000;box-sizing:border-box"></span>`
        + `<span style="position:absolute;right:0.7mm;top:0.7mm;width:2.4mm;height:2.4mm;border:0.5mm solid #000;box-sizing:border-box"></span>`
        + `<span style="position:absolute;left:0.7mm;bottom:0.7mm;width:2.4mm;height:2.4mm;border:0.5mm solid #000;box-sizing:border-box"></span>`
        + '<span style="position:absolute;left:0;right:0;bottom:0;background:#fff;font:1.2mm Arial,sans-serif;'
        + `text-align:center">${escapeHtml(spec.sizeLabel ?? '')}</span></div>`;
    case 'image':
      return `<div${fidelityAttrs(spec)} data-nominal-size="${escapeHtml(spec.sizeLabel ?? '')}" style="${style};`
        + 'border:0.3mm dashed #000;display:flex;align-items:center;justify-content:center;'
        + `font:1.7mm Arial,sans-serif;text-align:center">${escapeHtml(spec.sizeLabel ?? '')}</div>`;
    case 'variant':
      return `<div${fidelityAttrs(spec)} style="${style};border:0.3mm solid #000;display:flex;align-items:center;`
        + `justify-content:center;font:2mm Arial,sans-serif">${escapeHtml(spec.text ?? '')}</div>`;
    case 'indicator': {
      const text = spec.id === 'transform-indicator'
        ? transformIndicatorText(geometry)
        : pageIndicatorText(geometry);
      return `<div${fidelityAttrs(spec)} style="${style};font:1.6mm Arial,sans-serif;line-height:1.2;`
        + `overflow:hidden;white-space:normal">${escapeHtml(text)}</div>`;
    }
    default:
      return '';
  }
}

/** The applied transform, printed on the sheet so a turned or mirrored print explains itself. */
function transformIndicatorText(geometry: LabelGeometry): string {
  const { rotation, flipHorizontal, flipVertical } = geometry.transform;
  const flip = flipHorizontal && flipVertical ? 'flipH+flipV' : flipHorizontal ? 'flipH' : flipVertical ? 'flipV' : 'no flip';
  return `rot ${rotation}° · ${flip} · scale ${Math.round(geometry.fitScale * 100)}% · policy ${geometry.outputPolicy}`;
}

function pageIndicatorText(geometry: LabelGeometry): string {
  return `${clean(geometry.media.widthMm)} × ${clean(geometry.media.heightMm)} mm media · `
    + `page ${clean(geometry.page.widthMm)} × ${clean(geometry.page.heightMm)} mm · `
    + `${geometry.output.widthDots} × ${geometry.output.heightDots} dots · ${geometry.dpi} dpi`;
}

function renderMarksHtml(
  specs: FidelityLabMarkSpec[],
  geometry: LabelGeometry,
  values: Record<string, unknown> | undefined,
): string {
  return specs.map((spec) => renderMark(spec, geometry, values)).join('');
}

/**
 * The standalone print document.
 *
 * `@page` is the *output* page. The shared label document composer pins it to
 * the media, which is right for a label but wrong for a `rotate-media` sheet:
 * the document would be laid out on a page the printer never turns.
 */
function fidelityLabDocumentHtml(geometry: LabelGeometry, pageHtml: string, profile: FidelityLabProfile): string {
  const title = profile.name ?? profile.code ?? 'Print fidelity sheet';
  return '<!doctype html><html><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<title>${escapeHtml(title)}</title>`
    + `<style>@page{size:${cssMm(geometry.output.widthMm)} ${cssMm(geometry.output.heightMm)};margin:0}`
    + 'html,body{margin:0;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
    + '</style></head><body>'
    + pageHtml
    + '</body></html>';
}

function diagnosticsOf(
  profile: FidelityLabProfile,
  geometry: LabelGeometry,
  specs: FidelityLabMarkSpec[],
  columns: number,
): FidelityLabDiagnostics {
  const marks = specs.map((spec) => ({
    id: spec.id,
    xMm: spec.xMm,
    yMm: spec.yMm,
    widthMm: spec.widthMm,
    heightMm: spec.heightMm,
    dots: { x: expectedDots(spec.xMm, geometry.dpi), y: expectedDots(spec.yMm, geometry.dpi) },
  }));
  const media = {
    widthMm: geometry.media.widthMm,
    heightMm: geometry.media.heightMm,
    widthDots: geometry.media.widthDots,
    heightDots: geometry.media.heightDots,
  };
  return {
    paperProfileId: profile.id ?? '',
    paperProfileCode: profile.code ?? '',
    dpi: geometry.dpi,
    outputPolicy: geometry.outputPolicy,
    media,
    page: {
      widthMm: geometry.page.widthMm,
      heightMm: geometry.page.heightMm,
      widthDots: geometry.page.widthDots,
      heightDots: geometry.page.heightDots,
    },
    design: {
      widthMm: geometry.design.widthMm,
      heightMm: geometry.design.heightMm,
      widthDots: geometry.design.widthDots,
      heightDots: geometry.design.heightDots,
    },
    effectiveDpi: { x: clean(geometry.dpi * geometry.fitScale), y: clean(geometry.dpi * geometry.fitScale) },
    rotation: geometry.transform.rotation,
    flipHorizontal: geometry.transform.flipHorizontal,
    flipVertical: geometry.transform.flipVertical,
    fitScale: geometry.fitScale,
    calibration: geometry.calibration,
    matrix: geometry.matrix,
    overflow: geometry.overflow,
    issues: geometry.issues,
    columns,
    variants: specs.filter((spec) => spec.kind === 'variant').map((spec) => spec.text ?? ''),
    marks,
  };
}

/**
 * A complete fidelity-sheet document plus the geometry it was drawn from.
 *
 * The renderer never throws: an unusable profile still produces a document, and
 * the geometry issues explain why the pattern will not print.
 */
export function buildFidelityLabSheet(input: FidelityLabInput): FidelityLabSheet {
  const policy = input.policy ?? input.paperProfile.outputPolicy ?? 'actual';
  const geometry = fidelityLabGeometry(input.paperProfile, { policy, calibration: input.calibration });
  const columns = fidelityLabColumns(input.paperProfile);
  const specs = labMarkSpecs(geometry.design.widthMm, geometry.design.heightMm, columns);
  const body = renderMarksHtml(specs, geometry, input.values);
  // One composer applies the profile transform to the mark layer, exactly once.
  const pageHtml = withPrintFontFace(wrapInLabelPage(body, geometry, {
    className: 'printops-fidelity-sheet',
    fontFamilyCss: PRINT_FONT_FAMILY,
    dataAttributes: {
      'fidelity-lab': 'true',
      'label-code': input.paperProfile.code ?? '',
    },
  }));
  return {
    html: fidelityLabDocumentHtml(geometry, pageHtml, input.paperProfile),
    diagnostics: diagnosticsOf(input.paperProfile, geometry, specs, columns),
  };
}

// ── Handwritten expected output geometry ──────────────────────────────────

/**
 * The physical facts the expectation is computed from, derived by hand from the
 * profile. This is intentionally a second implementation of the reduction the
 * production path performs — see the module header.
 */
interface ExpectedLabState {
  dpi: number;
  mediaWidthMm: number;
  mediaHeightMm: number;
  pageWidthMm: number;
  pageHeightMm: number;
  designWidthMm: number;
  designHeightMm: number;
  designOriginX: number;
  designOriginY: number;
  rotation: QuarterTurn;
  flipHorizontal: boolean;
  flipVertical: boolean;
  fitScale: number;
  policy: LabelOutputPolicy;
  calibrationMm: { x: number; y: number };
}

export interface FidelityLabPoint {
  id: string;
  xMm: number;
  yMm: number;
}

export interface FidelityLabExpectedPoint {
  id: string;
  design: { xMm: number; yMm: number };
  output: { xMm: number; yMm: number };
  dots: { x: number; y: number };
}

export interface FidelityLabExpectedMark extends FidelityLabMarkGeometry {
  output: { xMm: number; yMm: number };
  outputDots: { x: number; y: number };
}

export interface FidelityLabExpectation {
  paperProfileId: string;
  paperProfileCode: string;
  dpi: number;
  policy: LabelOutputPolicy;
  rotation: QuarterTurn;
  flipHorizontal: boolean;
  flipVertical: boolean;
  fitScale: number;
  media: FidelityLabMedia;
  page: FidelityLabMedia;
  design: { widthMm: number; heightMm: number };
  /** Expected printed geometry of every pattern mark. */
  marks: FidelityLabExpectedMark[];
  /** Expected output positions for the named design points (defaults to header/footer). */
  points: FidelityLabExpectedPoint[];
  /** Where the design surface's own top-left corner is expected to print. */
  designTopLeft: FidelityLabExpectedPoint;
}

function expectedLabState(
  profile: FidelityLabProfile,
  options: { policy?: LabelOutputPolicy | undefined; calibration?: Partial<LabelCalibrationDots> | undefined },
): ExpectedLabState {
  const dpi = Number.isFinite(profile.dpi) && profile.dpi > 0 ? profile.dpi : 0;
  const policy = toLabelOutputPolicy(options.policy ?? profile.outputPolicy ?? 'actual');
  const columns = Math.max(1, Math.round(profile.layout?.columns ?? 1));
  const baseWidthMm = columns > 1
    ? (profile.layout?.cellWidthMm ?? profile.widthMm)
    : profile.widthMm;
  const baseHeightMm = columns > 1
    ? (profile.layout?.cellHeightMm ?? profile.heightMm)
    : profile.heightMm;
  const rawMargins = columns > 1
    ? { topMm: 0, rightMm: 0, bottomMm: 0, leftMm: 0 }
    : {
        topMm: Math.max(0, Number.isFinite(profile.marginTopMm) ? profile.marginTopMm : 0),
        rightMm: Math.max(0, Number.isFinite(profile.marginRightMm) ? profile.marginRightMm : 0),
        bottomMm: Math.max(0, Number.isFinite(profile.marginBottomMm) ? profile.marginBottomMm : 0),
        leftMm: Math.max(0, Number.isFinite(profile.marginLeftMm) ? profile.marginLeftMm : 0),
      };
  const orientation = profile.orientation === 'portrait' ? 'portrait' : 'landscape';
  const natural = baseWidthMm > baseHeightMm ? 'landscape' : 'portrait';
  const swapped = natural !== orientation;
  const mediaWidthMm = swapped ? baseHeightMm : baseWidthMm;
  const mediaHeightMm = swapped ? baseWidthMm : baseHeightMm;
  const margins = swapped
    ? {
        topMm: rawMargins.leftMm,
        rightMm: rawMargins.topMm,
        bottomMm: rawMargins.rightMm,
        leftMm: rawMargins.bottomMm,
      }
    : rawMargins;
  const designOriginX = columns > 1 ? 0 : margins.leftMm;
  const designOriginY = columns > 1 ? 0 : margins.topMm;
  const designWidthMm = columns > 1
    ? mediaWidthMm
    : Math.max(0, mediaWidthMm - margins.leftMm - margins.rightMm);
  const designHeightMm = columns > 1
    ? mediaHeightMm
    : Math.max(0, mediaHeightMm - margins.topMm - margins.bottomMm);
  const rotation = toQuarterTurn(profile.rotation ?? 0);
  const quarterTurn = rotation === 90 || rotation === 270;
  const boxWidthMm = quarterTurn ? mediaHeightMm : mediaWidthMm;
  const boxHeightMm = quarterTurn ? mediaWidthMm : mediaHeightMm;
  const pageWidthMm = policy === 'rotate-media' ? boxWidthMm : mediaWidthMm;
  const pageHeightMm = policy === 'rotate-media' ? boxHeightMm : mediaHeightMm;
  const fitScale = policy === 'fit' && boxWidthMm > 0 && boxHeightMm > 0
    ? clean(Math.min(1, pageWidthMm / boxWidthMm, pageHeightMm / boxHeightMm))
    : 1;
  const calibration = options.calibration ?? profile.calibration;
  // Calibration is whole printer dots, applied last as a millimetre offset.
  const calibrationMm = {
    x: dpi > 0 ? (Math.round(calibration?.xOffsetDots ?? 0) * FIDELITY_LAB_MM_PER_INCH) / dpi : 0,
    y: dpi > 0 ? (Math.round(calibration?.yOffsetDots ?? 0) * FIDELITY_LAB_MM_PER_INCH) / dpi : 0,
  };
  return {
    dpi,
    mediaWidthMm,
    mediaHeightMm,
    pageWidthMm,
    pageHeightMm,
    designWidthMm,
    designHeightMm,
    designOriginX,
    designOriginY,
    rotation,
    flipHorizontal: Boolean(profile.flipHorizontal),
    flipVertical: Boolean(profile.flipVertical),
    fitScale,
    policy,
    calibrationMm: { x: clean(calibrationMm.x), y: clean(calibrationMm.y) },
  };
}

/**
 * Map one design point to the printed page, written out step by step:
 * mirror about the media centre, rotate about it, scale about the page centre,
 * centre on the page, then add the calibration offset.
 */
function expectedOutputPoint(state: ExpectedLabState, designX: number, designY: number): { xMm: number; yMm: number } {
  let localX = state.designOriginX + designX - state.mediaWidthMm / 2;
  let localY = state.designOriginY + designY - state.mediaHeightMm / 2;
  if (state.flipHorizontal) localX = -localX;
  if (state.flipVertical) localY = -localY;
  let rotatedX: number;
  let rotatedY: number;
  switch (state.rotation) {
    case 90:
      rotatedX = -localY;
      rotatedY = localX;
      break;
    case 180:
      rotatedX = -localX;
      rotatedY = -localY;
      break;
    case 270:
      rotatedX = localY;
      rotatedY = -localX;
      break;
    default:
      rotatedX = localX;
      rotatedY = localY;
  }
  return {
    xMm: clean(state.pageWidthMm / 2 + rotatedX * state.fitScale + state.calibrationMm.x),
    yMm: clean(state.pageHeightMm / 2 + rotatedY * state.fitScale + state.calibrationMm.y),
  };
}

function mediaOf(widthMm: number, heightMm: number, dpi: number): FidelityLabMedia {
  return {
    widthMm: clean(widthMm),
    heightMm: clean(heightMm),
    widthDots: expectedDots(widthMm, dpi),
    heightDots: expectedDots(heightMm, dpi),
  };
}

/**
 * Expected *output* geometry for every pattern mark and for the named design
 * points, computed without calling the production transform.
 *
 * The reported case defaults to the 100 × 75 mm header at (2, 2) and footer at
 * (60, 60) (`FIDELITY_LAB_REFERENCE_POINTS`), so a caller can verify the
 * hand-computed fixture for any rotation and policy.
 */
export function fidelityLabExpectations(
  paperProfile: FidelityLabProfile,
  options: {
    policy?: LabelOutputPolicy | undefined;
    calibration?: Partial<LabelCalibrationDots> | undefined;
    points?: readonly FidelityLabPoint[] | undefined;
  } = {},
): FidelityLabExpectation {
  const state = expectedLabState(paperProfile, options);
  const marks = fidelityLabMarks(paperProfile).map((mark) => {
    const output = expectedOutputPoint(state, mark.xMm, mark.yMm);
    return {
      ...mark,
      output,
      outputDots: { x: expectedDots(output.xMm, state.dpi), y: expectedDots(output.yMm, state.dpi) },
    };
  });
  const points = (options.points ?? FIDELITY_LAB_REFERENCE_POINTS).map((point) => {
    const output = expectedOutputPoint(state, point.xMm, point.yMm);
    return {
      id: point.id,
      design: { xMm: point.xMm, yMm: point.yMm },
      output,
      dots: { x: expectedDots(output.xMm, state.dpi), y: expectedDots(output.yMm, state.dpi) },
    };
  });
  const topLeft = expectedOutputPoint(state, 0, 0);
  return {
    paperProfileId: paperProfile.id ?? '',
    paperProfileCode: paperProfile.code ?? '',
    dpi: state.dpi,
    policy: state.policy,
    rotation: state.rotation,
    flipHorizontal: state.flipHorizontal,
    flipVertical: state.flipVertical,
    fitScale: state.fitScale,
    media: mediaOf(state.mediaWidthMm, state.mediaHeightMm, state.dpi),
    page: mediaOf(state.pageWidthMm, state.pageHeightMm, state.dpi),
    design: { widthMm: clean(state.designWidthMm), heightMm: clean(state.designHeightMm) },
    marks,
    points,
    designTopLeft: {
      id: 'design-top-left',
      design: { xMm: 0, yMm: 0 },
      output: topLeft,
      dots: { x: expectedDots(topLeft.xMm, state.dpi), y: expectedDots(topLeft.yMm, state.dpi) },
    },
  };
}
