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
 *
 * The pattern is not a drawing exercise. The Code128 and QR marks are produced
 * by the same vector renderer the print path uses (`renderBarcodeDataUriSync`),
 * embedded at the field model's exact physical size, with the quiet zone a
 * scanner needs printed *outside* the symbol box. The logo is a real PNG encoded
 * in-process, and the typography ladder, the filled/outlined reference shapes
 * and the logo itself are emitted by the shared static-field renderer
 * (`renderFieldHtml`) — the same function a paper profile prints through. A test
 * decodes both symbols and the PNG back out of the document it produces.
 */

import { deflateSync } from 'node:zlib';

import type { BarcodeSymbology } from '@printerops/domain';
import {
  PRINT_FONT_FAMILY,
  qrQuietZoneUpperBoundMm,
  renderFieldHtml,
  resolveLabelGeometry,
  toLabelOutputPolicy,
  toQuarterTurn,
  withPrintFontFace,
  wrapInLabelPage,
  type LabelCalibrationDots,
  type LabelDesignField,
  type LabelDesignProfile,
  type LabelGeometry,
  type LabelGeometryIssue,
  type LabelMatrix,
  type LabelOutputPolicy,
  type QuarterTurn,
} from '@printerops/shared';
import {
  linearBarcodeModules,
  qrGeometry,
  renderBarcodeDataUriSync,
} from '../infra/template/barcode-renderer.js';

/** The one length conversion this module needs; kept local so the fixture is independent. */
export const FIDELITY_LAB_MM_PER_INCH = 25.4;

/** The fixed sample strings a profile's own values cannot influence. */
export const FIDELITY_LAB_TEXT_SAMPLES = {
  thai: 'ทดสอบ ๑๒๓ ABC xyz',
  english: 'ABC xyz 0123456789 English sample',
  /**
   * A known value, not a checksum and not a timestamp: the same sheet has to
   * scan to the same string on every print, so a mismatch is the printer's
   * fault and never the data's.
   */
  barcode: 'FID-100X75-203',
  qrcode: 'https://printops.local/fidelity/100x75/203',
  /** Short samples for the 8 / 10 / 12 pt typography ladder. */
  thaiShort: 'ทดสอบ ๑๒๓',
  englishShort: 'ABC 123',
} as const;

/**
 * Quiet zone each symbology needs on every side, in modules: ten narrow
 * elements for Code128 (ISO/IEC 15417) and four for QR (ISO/IEC 18004). The
 * zone is printed outside the configured symbol box, never inside it.
 */
export const FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES = 10;
export const FIDELITY_LAB_QR_QUIET_ZONE_MODULES = 4;

/** The two columns of the typography ladder, in design millimetres. */
const FIDELITY_LAB_TYPE_COLUMNS = {
  thai: { xMm: 54, widthMm: 24 },
  english: { xMm: 79, widthMm: 18 },
} as const;

/**
 * Boxes for the printed samples that are *not* measured marks: the captions
 * under each symbol and the outlined reference shape.
 */
const FIDELITY_LAB_SAMPLE_BOXES = {
  barcodeCaption: { xMm: 12, yMm: 63.4, widthMm: 40, heightMm: 5.6 },
  qrcodeCaption: { xMm: 54, yMm: 63.4, widthMm: 34, heightMm: 5.6 },
  outlinedShape: { xMm: 72, yMm: 51.2, widthMm: 10, heightMm: 8 },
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
  /** Production text field: point size, weight and alignment of a type sample. */
  fontPt?: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  /** Production static shape: filled (black fill and border) or outlined. */
  filled?: boolean;
  /** Production machine-readable mark: the field model's symbology. */
  symbology?: BarcodeSymbology;
}

export interface FidelityLabMedia {
  widthMm: number;
  heightMm: number;
  widthDots: number;
  heightDots: number;
}

/**
 * One machine-readable mark as it prints: the symbol box from the field model,
 * the module geometry measured off the vector that will print, and the quiet
 * zone that is printed outside that box.
 */
export interface FidelityLabCodeGeometry {
  id: string;
  kind: 'barcode' | 'qrcode';
  symbology: string;
  /** The value the symbol encodes; a scanner must return exactly this string. */
  value: string;
  /** The field model's symbol box, in design millimetres. */
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  /** Modules across the symbol. */
  modules: number;
  /** `widthMm / modules`: the printed width of one module. */
  moduleMm: number;
  /** Quiet zone required on every side, in modules. */
  quietZoneModules: number;
  /** That same quiet zone in printed millimetres. */
  quietZoneMm: number;
  /** The element actually printed: the symbol plus one quiet zone on each side. */
  element: { xMm: number; yMm: number; widthMm: number; heightMm: number };
  /** The vector the production renderer produced, or null when it could not encode. */
  dataUri: string | null;
  /** Why the value could not be encoded; the sheet still prints the reason. */
  error: string | null;
}

/** How likely a printed module is to survive the thermal head's whole-dot grid. */
export type FidelityLabDecodingRisk = 'ok' | 'marginal' | 'unsafe';

/** Printer dots per module a symbol needs so that every narrow element prints as at least two dots. */
export const FIDELITY_LAB_SAFE_MODULE_DOTS = 2;
/** Below ~1.5 dots per module a narrow element survives only if the rasteriser keeps a half-covered edge pixel. */
export const FIDELITY_LAB_MARGINAL_MODULE_DOTS = 1.5;
/** Below one dot per module a module can fall inside a white half-dot and disappear from the print. */
export const FIDELITY_LAB_UNSAFE_MODULE_DOTS = 1;

/**
 * One machine-readable mark measured in the printer's own dots rather than in the
 * design millimetres the field model stores.
 *
 * A thermal head can only burn whole dots, so the module width a paper profile
 * stores is never exactly what prints: 0.1799 mm per Code128 module at 203 dpi is
 * 1.438 dots, and the rasteriser must quantise every element to one or two dots.
 * The vector still encodes the value perfectly; the raster is what a scanner sees,
 * and a 34 mm Code128 that no scanner will read is still a valid vector.
 *
 * This entry makes that measurable instead of discoverable on a label that will
 * not scan. `widthMm` / `heightMm` are the configured mark; `moduleMm`,
 * `quietZoneMm` and the two `…Dots` fields are what actually prints after any
 * `fit` scale. `recommendation` is advice text only: it never resizes the mark.
 */
export interface FidelityLabSymbolDiagnostic {
  id: string;
  symbology: string;
  value: string;
  /** Configured symbol width from the field model, in design millimetres. */
  widthMm: number;
  /** Configured symbol height from the field model, in design millimetres. */
  heightMm: number;
  /** Modules across the symbol; 0 when the value could not be encoded. */
  moduleCount: number;
  /** Printed width of one module in millimetres, after any `fit` scale. */
  moduleMm: number;
  /** Printer dots per module: fractional, and the number that decides whether it scans. */
  moduleDots: number;
  /** Printed quiet zone on each side, in millimetres. */
  quietZoneMm: number;
  /** That quiet zone in whole printer dots. */
  quietZoneDots: number;
  decodingRisk: FidelityLabDecodingRisk;
  /** Why the mark is at risk, and the width that would reach safe dots per module. */
  recommendation?: string;
}

/** Inputs to the dot-domain risk calculation; all lengths in the mark's own units. */
export interface FidelityLabSymbolRiskInput {
  id: string;
  symbology: string;
  /** Configured symbol width in design millimetres. */
  widthMm: number;
  /** Modules across the symbol, as measured off the printed vector. */
  moduleCount: number;
  /** Printed quiet zone from the field model, in design millimetres. */
  quietZoneMm: number;
  /** Printer resolution in dots per inch. */
  dpi: number;
  /** Uniform scale a `fit` page is printed at; a fitted mark prints smaller. */
  fitScale?: number | undefined;
}

export interface FidelityLabSymbolRisk {
  moduleMm: number;
  moduleDots: number;
  quietZoneMm: number;
  quietZoneDots: number;
  decodingRisk: FidelityLabDecodingRisk;
  recommendation?: string;
}

/**
 * Measure one symbol on the printer's dot grid and say whether it can still scan.
 *
 * The calculation is pure and side-effect free: it reports the risk and, when the
 * mark is below two dots per module, the width that would reach it. Changing the
 * mark is the operator's decision, so nothing here touches the printed size.
 */
export function fidelitySymbolRisk(input: FidelityLabSymbolRiskInput): FidelityLabSymbolRisk {
  const moduleCount = Math.round(input.moduleCount);
  const fitScale = Number.isFinite(input.fitScale) && (input.fitScale ?? 0) > 0
    ? Math.min(1, input.fitScale as number)
    : 1;
  const dotsPerMm = input.dpi > 0 ? (input.dpi * fitScale) / FIDELITY_LAB_MM_PER_INCH : 0;
  const printedQuietZoneMm = clean(input.quietZoneMm * fitScale);
  const quietZoneDots = clean(printedQuietZoneMm * (input.dpi > 0 ? input.dpi / FIDELITY_LAB_MM_PER_INCH : 0));
  if (!(moduleCount > 0) || !(input.widthMm > 0) || !(dotsPerMm > 0)) {
    return {
      moduleMm: 0,
      moduleDots: 0,
      quietZoneMm: printedQuietZoneMm,
      quietZoneDots,
      decodingRisk: 'unsafe',
      recommendation: `The ${input.symbology} mark has no measurable module grid; check the value before printing it.`,
    };
  }
  const moduleMm = clean((input.widthMm / moduleCount) * fitScale);
  const moduleDots = clean(moduleMm * (input.dpi / FIDELITY_LAB_MM_PER_INCH));
  const decodingRisk: FidelityLabDecodingRisk = moduleDots < FIDELITY_LAB_UNSAFE_MODULE_DOTS
    ? 'unsafe'
    : moduleDots < FIDELITY_LAB_MARGINAL_MODULE_DOTS ? 'marginal' : 'ok';
  if (decodingRisk === 'ok') {
    return { moduleMm, moduleDots, quietZoneMm: printedQuietZoneMm, quietZoneDots, decodingRisk };
  }
  // The smallest symbol width that puts FIDELITY_LAB_SAFE_MODULE_DOTS under every module,
  // rounded up to 0.1 mm so the recommendation itself is never short.
  const safeWidthMm = Math.ceil(((FIDELITY_LAB_SAFE_MODULE_DOTS * moduleCount * FIDELITY_LAB_MM_PER_INCH)
    / (input.dpi * fitScale)) * 10) / 10;
  const fitNote = fitScale < 1 ? ` with the page fitted to ${Math.round(fitScale * 100)}%` : '';
  const recommendation = `${clean(moduleDots)} dots per module at ${clean(input.dpi)} dpi${fitNote}: `
    + `print this ${input.symbology} at least ${clean(safeWidthMm)} mm wide instead of ${clean(input.widthMm)} mm `
    + `so every module prints with at least ${FIDELITY_LAB_SAFE_MODULE_DOTS} dots. `
    + 'The mark\'s configured size is left unchanged.';
  return { moduleMm, moduleDots, quietZoneMm: printedQuietZoneMm, quietZoneDots, decodingRisk, recommendation };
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
  /** The barcode and QR as printed, with their measured module width and quiet zone. */
  codes: FidelityLabCodeGeometry[];
  /** Every machine-readable mark measured in the printer's own dots, with its decoding risk. */
  symbols: FidelityLabSymbolDiagnostic[];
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
  { id: 'barcode-code128', xMm: 8, yMm: 51.2, widthMm: 34, heightMm: 10, dots: { x: 64, y: 409 } },
  { id: 'qrcode', xMm: 58, yMm: 51.2, widthMm: 10, heightMm: 10, dots: { x: 464, y: 409 } },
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

/** Rounded up to micrometres: a printed quiet zone may be wider than required, never narrower. */
function cleanUp(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.ceil(value * 1e6) / 1e6;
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
    { id: 'text-thai', kind: 'text', xMm: 8, yMm: 28, widthMm: 44, heightMm: 4, fontPt: 7, bold: false, align: 'left', text: FIDELITY_LAB_TEXT_SAMPLES.thai },
    {
      id: 'text-english', kind: 'text', xMm: 8, yMm: 33, widthMm: 44, heightMm: 4,
      fontPt: 7, bold: false, align: 'left', text: FIDELITY_LAB_TEXT_SAMPLES.english,
    },
    // The machine-readable marks live in the clear band under the known-size
    // references: a Code128 needs ten narrow elements of quiet zone on each
    // side, which the row they used to share with the text samples could not
    // give them (2 mm between neighbours is under 1.8 mm of bars).
    {
      id: 'barcode-code128', kind: 'barcode', xMm: 8, yMm: 51.2, widthMm: 34, heightMm: 10,
      symbology: 'code128', text: FIDELITY_LAB_TEXT_SAMPLES.barcode,
    },
    {
      id: 'qrcode', kind: 'qrcode', xMm: 58, yMm: 51.2, widthMm: 10, heightMm: 10,
      text: FIDELITY_LAB_TEXT_SAMPLES.qrcode,
    },
    { id: 'filled-shape', kind: 'shape', xMm: 12, yMm: 40, widthMm: 10, heightMm: 8, filled: true },
    { id: 'image-placeholder', kind: 'image', xMm: 24, yMm: 40, widthMm: FIDELITY_LAB_LOGO.widthMm, heightMm: FIDELITY_LAB_LOGO.heightMm },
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

/** Typography, captions and the outlined reference shape are addressable, but they are not measured marks. */
function sampleAttrs(id: string): string {
  return ` data-fidelity-sample="${escapeHtml(id)}"`;
}

/** Every mark is authored in design millimetres, so a production field needs no printable-space mapping. */
function designSpacePoint(xMm: number, yMm: number): { xMm: number; yMm: number } {
  return { xMm, yMm };
}

interface FidelityLabTextBox {
  id: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  text: string;
  fontPt?: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  maxLines?: number;
}

/**
 * One field printed by the production text renderer.
 *
 * `renderFieldHtml` anchors centre/right aligned fields on their anchor point,
 * so the box's left edge is translated into the field's own `xMm`; everything
 * else — point sizing, weight, alignment, the embedded print font inherited
 * from the page — is exactly what a paper profile field prints.
 */
function textFieldHtml(geometry: LabelGeometry, box: FidelityLabTextBox, attributes: string): string {
  const align = box.align ?? 'left';
  const anchorX = align === 'center'
    ? box.xMm + box.widthMm / 2
    : align === 'right' ? box.xMm + box.widthMm : box.xMm;
  const field: LabelDesignField = {
    id: box.id,
    key: box.id,
    type: 'text',
    xMm: clean(anchorX),
    yMm: box.yMm,
    fontSize: box.fontPt ?? 7,
    bold: box.bold ?? false,
    color: '#000',
    align,
    displayWidthMm: box.widthMm,
    ...(box.maxLines !== undefined ? { maxLines: box.maxLines } : {}),
    defaultValue: box.text,
  };
  return `<div${attributes}>${renderFieldHtml(field, geometry.design, {}, designSpacePoint)}</div>`;
}

/** A production static shape field: filled (black fill and border) or outlined. */
function shapeFieldHtml(
  geometry: LabelGeometry,
  box: { id: string; xMm: number; yMm: number; widthMm: number; heightMm: number; filled: boolean },
  attributes: string,
): string {
  const field: LabelDesignField = {
    id: box.id,
    key: box.id,
    type: 'shape',
    xMm: box.xMm,
    yMm: box.yMm,
    fontSize: 8,
    bold: false,
    color: '#000',
    align: 'left',
    boxWidthMm: box.widthMm,
    boxHeightMm: box.heightMm,
    borderMm: box.filled ? 0.3 : 0.4,
    ...(box.filled ? { bgColor: '#000' } : {}),
  };
  return `<div${attributes}>${renderFieldHtml(field, geometry.design, undefined, designSpacePoint)}</div>`;
}

/** A production image field, printing a real raster logo at the field model's box size. */
function imageFieldHtml(geometry: LabelGeometry, spec: FidelityLabMarkSpec, attributes: string): string {
  const field: LabelDesignField = {
    id: spec.id,
    key: spec.id,
    type: 'image',
    xMm: spec.xMm,
    yMm: spec.yMm,
    fontSize: 8,
    bold: false,
    color: '#000',
    align: 'left',
    boxWidthMm: spec.widthMm,
    boxHeightMm: spec.heightMm,
    imageDataUri: fidelityLabLogoDataUri(),
  };
  // `image-rendering` is inherited, so the raster prints as hard pixels instead
  // of being resampled by the browser's smoothing filter.
  return `<div${attributes} style="image-rendering:pixelated">${renderFieldHtml(field, geometry.design, undefined, designSpacePoint)}</div>`;
}

// ── The generated logo ───────────────────────────────────────────────────

/** Raster logo: the printed box, and the pixels it is generated at. */
export const FIDELITY_LAB_LOGO = { widthMm: 20, heightMm: 8, pixelWidth: 16, pixelHeight: 8 } as const;

/**
 * The logo pixels: a deliberately asymmetric pattern — a solid spine on the
 * left and top, a 2 × 2-block checkerboard, and a white notch in the
 * bottom-right corner. No rotation and no mirror of it prints the same, which
 * is the point of a fidelity mark. Generated here so the sheet needs neither a
 * network fetch nor an image asset on disk.
 */
export function fidelityLabLogoPixels(
  width: number = FIDELITY_LAB_LOGO.pixelWidth,
  height: number = FIDELITY_LAB_LOGO.pixelHeight,
): boolean[] {
  const pixels: boolean[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const spine = x < 2 || y < 2;
      const checker = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0;
      const notch = x >= width - 2 && y >= height - 2;
      pixels.push(notch ? false : spine || checker);
    }
  }
  return pixels;
}

const PNG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

function pngCrc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (PNG_CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(pngCrc32(typed), 0);
  return Buffer.concat([length, typed, crc]);
}

/**
 * A minimal PNG encoder: greyscale, 8 bit, one `IDAT` — no dependency, no
 * network, and byte-for-byte deterministic so the printed image and the test
 * that decodes it cannot drift apart.
 */
export function pngDataUri(width: number, height: number, pixels: readonly boolean[]): string {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 0; // colour type: greyscale
  header[10] = 0; // compression: deflate
  header[11] = 0; // filter method: adaptive
  header[12] = 0; // interlace: none
  const raw = Buffer.alloc(height * (width + 1));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width + 1);
    raw[rowStart] = 0; // per-row filter type: none
    for (let x = 0; x < width; x += 1) raw[rowStart + 1 + x] = pixels[y * width + x] === true ? 0 : 255;
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const png = Buffer.concat([
    signature,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

let fidelityLabLogoCache: string | undefined;

/** The generated logo as a `data:image/png` URI, encoded once per process. */
export function fidelityLabLogoDataUri(): string {
  fidelityLabLogoCache ??= pngDataUri(
    FIDELITY_LAB_LOGO.pixelWidth,
    FIDELITY_LAB_LOGO.pixelHeight,
    fidelityLabLogoPixels(),
  );
  return fidelityLabLogoCache;
}

// ── The machine-readable marks ───────────────────────────────────────────

const SYMBOLOGY_LABELS: Record<string, string> = {
  code128: 'Code128',
  code39: 'Code39',
  ean13: 'EAN-13',
  datamatrix: 'DataMatrix',
};

/**
 * One machine-readable mark, rendered by the production vector renderer and
 * measured off the very vector that will print.
 *
 * The quiet zone is *added*, never scaled in: a field model's width is the dark
 * symbol, and a scanner needs the white margin outside it (the production HTML
 * renderer does the same with a padding span around the QR).
 */
function renderFidelityCode(spec: FidelityLabMarkSpec, values: Record<string, unknown> | undefined): FidelityLabCodeGeometry {
  const kind: 'barcode' | 'qrcode' = spec.kind === 'qrcode' ? 'qrcode' : 'barcode';
  const fallback = spec.text ?? (kind === 'qrcode'
    ? FIDELITY_LAB_TEXT_SAMPLES.qrcode
    : FIDELITY_LAB_TEXT_SAMPLES.barcode);
  const value = sampleText(values, kind === 'qrcode' ? 'qrPayload' : 'barcodePayload', fallback);
  const symbology: BarcodeSymbology = spec.symbology ?? 'code128';
  const quietZoneModules = kind === 'qrcode'
    ? FIDELITY_LAB_QR_QUIET_ZONE_MODULES
    : FIDELITY_LAB_BARCODE_QUIET_ZONE_MODULES;
  const elementOf = (quietZoneMm: number) => ({
    xMm: clean(spec.xMm - quietZoneMm),
    yMm: clean(spec.yMm - quietZoneMm),
    widthMm: clean(spec.widthMm + quietZoneMm * 2),
    heightMm: clean(spec.heightMm + quietZoneMm * 2),
  });
  const base = {
    id: spec.id,
    kind,
    symbology: kind === 'qrcode' ? 'qrcode' : String(symbology),
    value,
    xMm: spec.xMm,
    yMm: spec.yMm,
    widthMm: spec.widthMm,
    heightMm: spec.heightMm,
    quietZoneModules,
  };
  try {
    const dataUri = renderBarcodeDataUriSync(value, kind, symbology, {
      heightMm: spec.heightMm,
      qrSizeMm: spec.widthMm,
    });
    const modules = kind === 'qrcode'
      ? qrGeometry(value, spec.widthMm).modules
      : linearBarcodeModules(dataUri);
    if (!Number.isFinite(modules) || modules <= 0) throw new Error('renderer reported no modules');
    const moduleMm = clean(spec.widthMm / modules);
    const quietZoneMm = cleanUp((spec.widthMm / modules) * quietZoneModules);
    return {
      ...base,
      modules,
      moduleMm,
      quietZoneMm,
      element: elementOf(quietZoneMm),
      dataUri,
      error: null,
    };
  } catch (error) {
    // The lab never throws: a value the symbology cannot encode still prints,
    // with the reason on the sheet instead of an empty box.
    const quietZoneMm = kind === 'qrcode' ? clean(qrQuietZoneUpperBoundMm(spec.widthMm)) : 0;
    return {
      ...base,
      modules: 0,
      moduleMm: 0,
      quietZoneMm,
      element: elementOf(quietZoneMm),
      dataUri: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** What an operator reads under a symbol: the value, the symbology, the nominal size, the module width. */
function fidelityLabCodeCaption(code: FidelityLabCodeGeometry): string {
  const label = code.kind === 'qrcode' ? 'QR' : SYMBOLOGY_LABELS[code.symbology] ?? code.symbology;
  const size = `${clean(code.widthMm)} × ${clean(code.heightMm)} mm`;
  if (code.error !== null) return `${code.value} · ${label} ${size} — unrenderable: ${code.error}`;
  return `${code.value} · ${label} ${size} · ${code.moduleMm} mm/module · ${code.modules} modules`;
}

/**
 * The printed symbol: the production `<img>` (bars fill the field width, QR is
 * square) inside a white span whose padding is the quiet zone, so the symbol
 * lands on the field model's exact box and the margin is printed around it.
 */
function renderCodeMarkHtml(spec: FidelityLabMarkSpec, code: FidelityLabCodeGeometry): string {
  const attributes = fidelityAttrs(spec)
    + ` data-fidelity-symbology="${escapeHtml(code.symbology)}"`
    + ` data-fidelity-value="${escapeHtml(code.value)}"`
    + ` data-fidelity-symbol-mm="${clean(code.widthMm)}x${clean(code.heightMm)}"`
    + ` data-fidelity-modules="${code.modules}"`
    + ` data-fidelity-module-mm="${code.moduleMm}"`
    + ` data-fidelity-quiet-zone-modules="${code.quietZoneModules}"`
    + ` data-fidelity-quiet-zone-mm="${code.quietZoneMm}"`;
  const { element } = code;
  const box = `position:absolute;left:${cssMm(element.xMm)};top:${cssMm(element.yMm)};`
    + `width:${cssMm(element.widthMm)};height:${cssMm(element.heightMm)};`
    + `padding:${cssMm(code.quietZoneMm)};box-sizing:border-box;background:#fff;line-height:0;display:block;overflow:hidden`;
  if (code.dataUri === null) {
    return `<span${attributes} data-fidelity-state="unrenderable" style="${box};`
      + 'border:0.2mm dashed #000;padding:0.5mm;font:1.3mm Arial,sans-serif;line-height:1.3">'
      + `${escapeHtml(code.value)} — ${escapeHtml(code.error ?? 'not renderable')}</span>`;
  }
  const image = spec.kind === 'qrcode'
    ? `<img src="${code.dataUri}" alt="qrcode" style="display:block;height:${cssMm(spec.heightMm)};width:${cssMm(spec.widthMm)};max-width:none" />`
    : `<img src="${code.dataUri}" alt="barcode" style="display:block;height:${cssMm(spec.heightMm)};width:${cssMm(spec.widthMm)};max-width:none;object-fit:fill;image-rendering:crisp-edges" />`;
  return `<span${attributes} style="${box}">${image}</span>`;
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
  codes: readonly FidelityLabCodeGeometry[],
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
      return `<span${fidelityAttrs(spec)} style="${style};background:#000"></span>`;
    case 'rectangle':
      return `<div${fidelityAttrs(spec)} data-nominal-size="${escapeHtml(spec.sizeLabel ?? '')}" style="${style};`
        + 'border:0.3mm solid #000;display:flex;align-items:center;justify-content:center;'
        + `font:2.2mm Arial,sans-serif;text-align:center">${escapeHtml(spec.sizeLabel ?? '')}</div>`;
    case 'text': {
      const text = spec.id === 'text-thai'
        ? sampleText(values, 'thaiSample', spec.text ?? FIDELITY_LAB_TEXT_SAMPLES.thai)
        : sampleText(values, 'englishSample', spec.text ?? FIDELITY_LAB_TEXT_SAMPLES.english);
      return textFieldHtml(geometry, { ...spec, text }, fidelityAttrs(spec));
    }
    case 'barcode':
    case 'qrcode': {
      const code = codes.find((candidate) => candidate.id === spec.id);
      return code ? renderCodeMarkHtml(spec, code) : '';
    }
    case 'shape':
      return shapeFieldHtml(geometry, {
        id: spec.id,
        xMm: spec.xMm,
        yMm: spec.yMm,
        widthMm: spec.widthMm,
        heightMm: spec.heightMm,
        filled: spec.filled ?? false,
      }, fidelityAttrs(spec));
    case 'image':
      return imageFieldHtml(geometry, spec, fidelityAttrs(spec));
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

// ── Printed samples (not measured marks) ─────────────────────────────────

function renderCodeCaptionHtml(
  geometry: LabelGeometry,
  code: FidelityLabCodeGeometry,
  box: { xMm: number; yMm: number; widthMm: number; heightMm: number },
): string {
  return textFieldHtml(geometry, {
    id: 'caption-' + code.id,
    xMm: box.xMm,
    yMm: box.yMm,
    widthMm: box.widthMm,
    heightMm: box.heightMm,
    fontPt: 4,
    bold: false,
    align: 'left',
    maxLines: 3,
    text: fidelityLabCodeCaption(code),
  }, sampleAttrs('caption-' + code.id));
}

/**
 * Thai and English at 8, 10 and 12 pt, bold and regular, left, centre and
 * right — all through the production text-field renderer, so the ladder shows
 * the embedded print font at the sizes a profile actually asks for.
 */
function renderTypographySamplesHtml(geometry: LabelGeometry): string {
  const ladder: ReadonlyArray<{
    id: string;
    pt: number;
    yMm: number;
    thaiAlign: 'left' | 'center' | 'right';
    thaiBold: boolean;
    englishAlign: 'left' | 'center' | 'right';
    englishBold: boolean;
  }> = [
    { id: '12pt', pt: 12, yMm: 26.6, thaiAlign: 'left', thaiBold: true, englishAlign: 'center', englishBold: false },
    { id: '10pt', pt: 10, yMm: 32.0, thaiAlign: 'center', thaiBold: false, englishAlign: 'right', englishBold: true },
    { id: '8pt', pt: 8, yMm: 36.4, thaiAlign: 'right', thaiBold: true, englishAlign: 'left', englishBold: false },
  ];
  return ladder.map((row) => {
    const heightMm = clean((row.pt * 25.4 * 1.2) / 72);
    const thaiId = 'type-' + row.id + '-thai';
    const englishId = 'type-' + row.id + '-english';
    return textFieldHtml(geometry, {
      id: thaiId,
      xMm: FIDELITY_LAB_TYPE_COLUMNS.thai.xMm,
      yMm: row.yMm,
      widthMm: FIDELITY_LAB_TYPE_COLUMNS.thai.widthMm,
      heightMm,
      fontPt: row.pt,
      bold: row.thaiBold,
      align: row.thaiAlign,
      text: FIDELITY_LAB_TEXT_SAMPLES.thaiShort,
    }, sampleAttrs(thaiId)) + textFieldHtml(geometry, {
      id: englishId,
      xMm: FIDELITY_LAB_TYPE_COLUMNS.english.xMm,
      yMm: row.yMm,
      widthMm: FIDELITY_LAB_TYPE_COLUMNS.english.widthMm,
      heightMm,
      fontPt: row.pt,
      bold: row.englishBold,
      align: row.englishAlign,
      text: FIDELITY_LAB_TEXT_SAMPLES.englishShort,
    }, sampleAttrs(englishId));
  }).join('');
}

/** Everything under the marks: the two captions, the outlined reference shape and the type ladder. */
function renderSamplesHtml(geometry: LabelGeometry, codes: readonly FidelityLabCodeGeometry[]): string {
  const captions = codes.map((code) => {
    const box = code.id === 'barcode-code128'
      ? FIDELITY_LAB_SAMPLE_BOXES.barcodeCaption
      : code.id === 'qrcode' ? FIDELITY_LAB_SAMPLE_BOXES.qrcodeCaption : undefined;
    return box ? renderCodeCaptionHtml(geometry, code, box) : '';
  }).join('');
  const outlined = FIDELITY_LAB_SAMPLE_BOXES.outlinedShape;
  // The outlined twin of the filled reference shape, with its own caption so an
  // empty frame on the sheet cannot be mistaken for an unfilled placeholder.
  const outlinedCaption = textFieldHtml(geometry, {
    id: 'caption-outlined-shape',
    xMm: outlined.xMm,
    yMm: clean(outlined.yMm + outlined.heightMm + 0.8),
    widthMm: 16,
    heightMm: 3.2,
    fontPt: 4,
    bold: false,
    align: 'left',
    maxLines: 2,
    text: `outlined ${clean(outlined.widthMm)} × ${clean(outlined.heightMm)} mm`,
  }, sampleAttrs('caption-outlined-shape'));
  return captions
    + shapeFieldHtml(geometry, {
      id: 'outlined-shape',
      xMm: outlined.xMm,
      yMm: outlined.yMm,
      widthMm: outlined.widthMm,
      heightMm: outlined.heightMm,
      filled: false,
    }, sampleAttrs('outlined-shape'))
    + outlinedCaption
    + renderTypographySamplesHtml(geometry);
}

function renderMarksHtml(
  specs: FidelityLabMarkSpec[],
  geometry: LabelGeometry,
  values: Record<string, unknown> | undefined,
  codes: readonly FidelityLabCodeGeometry[],
): string {
  return specs.map((spec) => renderMark(spec, geometry, values, codes)).join('');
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
  codes: FidelityLabCodeGeometry[],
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
  // The vector is measured once; this is the same measurement expressed in the
  // dots the head will burn, which is the only version a scanner can see.
  const symbols: FidelityLabSymbolDiagnostic[] = codes.map((code) => {
    const risk = fidelitySymbolRisk({
      id: code.id,
      symbology: code.symbology,
      widthMm: code.widthMm,
      moduleCount: code.modules,
      quietZoneMm: code.quietZoneMm,
      dpi: geometry.dpi,
      fitScale: geometry.fitScale,
    });
    return {
      id: code.id,
      symbology: code.symbology,
      value: code.value,
      widthMm: code.widthMm,
      heightMm: code.heightMm,
      moduleCount: code.modules,
      ...risk,
    };
  });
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
    codes,
    symbols,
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
  // The machine-readable marks are rendered once: the printed symbol, the
  // caption under it and the diagnostics all quote the same measurement.
  const codes = specs
    .filter((spec) => spec.kind === 'barcode' || spec.kind === 'qrcode')
    .map((spec) => renderFidelityCode(spec, input.values));
  const body = renderMarksHtml(specs, geometry, input.values, codes) + renderSamplesHtml(geometry, codes);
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
    diagnostics: diagnosticsOf(input.paperProfile, geometry, specs, columns, codes),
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
