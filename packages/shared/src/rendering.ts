import { PRINT_FONT_FACE_CSS } from './print-font.generated.js';
export type PaperOrientation = 'portrait' | 'landscape';

export interface PaperGeometryInput {
  widthMm: number;
  heightMm: number;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  orientation: PaperOrientation;
}

/**
 * Physical paper geometry in the coordinate system fields are laid out in:
 * media size after `orientation`, its margins, and the printable area between
 * them.
 */
export interface PaperGeometry {
  /** True when the stored media dimensions were swapped to reach `orientation`. */
  rotated: boolean;
  widthMm: number;
  heightMm: number;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  sourcePrintableWidthMm: number;
  sourcePrintableHeightMm: number;
  printableWidthMm: number;
  printableHeightMm: number;
}

export function getOrientedPaperGeometry(input: PaperGeometryInput): PaperGeometry {
  const natural = input.widthMm > input.heightMm ? 'landscape' : 'portrait';
  const rotated = natural !== input.orientation;
  const marginTopMm = rotated ? input.marginLeftMm : input.marginTopMm;
  const marginRightMm = rotated ? input.marginTopMm : input.marginRightMm;
  const marginBottomMm = rotated ? input.marginRightMm : input.marginBottomMm;
  const marginLeftMm = rotated ? input.marginBottomMm : input.marginLeftMm;
  const widthMm = rotated ? input.heightMm : input.widthMm;
  const heightMm = rotated ? input.widthMm : input.heightMm;
  const sourcePrintableWidthMm = Math.max(0, input.widthMm - input.marginLeftMm - input.marginRightMm);
  const sourcePrintableHeightMm = Math.max(0, input.heightMm - input.marginTopMm - input.marginBottomMm);
  return {
    rotated,
    widthMm,
    heightMm,
    marginTopMm,
    marginRightMm,
    marginBottomMm,
    marginLeftMm,
    sourcePrintableWidthMm,
    sourcePrintableHeightMm,
    printableWidthMm: Math.max(0, widthMm - marginLeftMm - marginRightMm),
    printableHeightMm: Math.max(0, heightMm - marginTopMm - marginBottomMm),
  };
}

export interface RenderTransform {
  /** Clockwise degrees in the screen/print coordinate system, [0, 360). */
  rotation: number;
  flipHorizontal: boolean;
  flipVertical: boolean;
}

export type FieldRotation = 0 | 90 | 180 | 270;

export function isValidFieldRotation(value: unknown): value is FieldRotation {
  return value === 0 || value === 90 || value === 180 || value === 270;
}

export function normalizeFieldRotation(value: unknown): FieldRotation {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return 0;
  const normalized = ((Math.round(numeric / 90) * 90) % 360 + 360) % 360;
  return normalized === 90 || normalized === 180 || normalized === 270 ? normalized : 0;
}

export function rotateFieldClockwise(rotation: unknown, steps = 1): FieldRotation {
  return normalizeFieldRotation(normalizeFieldRotation(rotation) + steps * 90);
}

export function rotatedFieldBoxSize(
  widthMm: number,
  heightMm: number,
  rotation?: number,
): { widthMm: number; heightMm: number } {
  return normalizeFieldRotation(rotation) % 180 !== 0
    ? { widthMm: heightMm, heightMm: widthMm }
    : { widthMm, heightMm };
}

/**
 * Visual bounding box offset from anchor (xMm, yMm) for a rotated field whose
 * `align` (`left` / `center` / `right`) pins start / middle / end along the
 * text's reading direction — matching `fieldTransformCss` with
 * `transform-origin: left top`.
 */
export function rotatedFieldOffsetRect(
  widthMm: number,
  heightMm: number,
  align: 'left' | 'center' | 'right',
  rotation?: number,
): { offsetXMm: number; offsetYMm: number; widthMm: number; heightMm: number } {
  const rot = normalizeFieldRotation(rotation);
  const f = align === 'center' ? 0.5 : align === 'right' ? 1 : 0;
  if (rot === 90) {
    return { offsetXMm: 0, offsetYMm: -f * widthMm, widthMm: heightMm, heightMm: widthMm };
  }
  if (rot === 180) {
    return { offsetXMm: (f - 1) * widthMm, offsetYMm: 0, widthMm, heightMm };
  }
  if (rot === 270) {
    return { offsetXMm: 0, offsetYMm: (f - 1) * widthMm, widthMm: heightMm, heightMm: widthMm };
  }
  return { offsetXMm: -f * widthMm, offsetYMm: 0, widthMm, heightMm };
}

/**
 * CSS transform for a field anchored at (left, top) with `transform-origin: left top`
 * (for rotated fields) so `align` pins start / middle / end along reading direction:
 *   rot=90:  left -> grows down (+y), right -> grows up (-y)
 *   rot=180: left -> grows left (-x), right -> grows right (+x)
 *   rot=270: left -> grows up (-y),   right -> grows down (+y)
 * Works dynamically for any runtime text length without knowing W or H in mm.
 */
export function fieldTransformCss(
  align: 'left' | 'center' | 'right',
  rotation?: number,
): string | undefined {
  const rot = normalizeFieldRotation(rotation);
  if (rot === 0) {
    if (align === 'center') return 'translateX(-50%)';
    if (align === 'right') return 'translateX(-100%)';
    return undefined;
  }
  if (rot === 90) {
    if (align === 'center') return 'rotate(90deg) translate(-50%, -100%)';
    if (align === 'right') return 'rotate(90deg) translate(-100%, -100%)';
    return 'rotate(90deg) translateY(-100%)';
  }
  if (rot === 180) {
    if (align === 'center') return 'rotate(180deg) translate(-50%, -100%)';
    if (align === 'right') return 'rotate(180deg) translate(-100%, -100%)';
    return 'rotate(180deg) translateY(-100%)';
  }
  // rot === 270
  if (align === 'center') return 'rotate(270deg) translateX(-50%)';
  if (align === 'right') return 'rotate(270deg) translateX(-100%)';
  return 'rotate(270deg)';
}

export function fieldTransformOriginCss(
  align: 'left' | 'center' | 'right',
  rotation?: number,
): string {
  if (normalizeFieldRotation(rotation) !== 0) return 'left top';
  if (align === 'center') return 'center top';
  if (align === 'right') return 'right top';
  return 'left top';
}

export interface RenderTransformOverrides {
  /** Per-job override. `undefined` means use the profile value. */
  rotate?: number;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
}

export interface RenderTransformProfile {
  rotation?: number;
  /** Compatibility alias for imported/older profile data. */
  rotate?: number;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
}

export interface RenderTransformBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

/**
 * The normalized output frame for a transformed rectangle.
 *
 * The source rectangle is always transformed around its own center. The
 * offsets translate the resulting bounds back to a positive, top-left origin
 * without changing scale or silently cropping the corners.
 */
export interface RenderTransformFrame extends RenderTransformBounds {
  sourceWidth: number;
  sourceHeight: number;
  offsetX: number;
  offsetY: number;
}

export const IDENTITY_RENDER_TRANSFORM: RenderTransform = Object.freeze({
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
});

export const PRINT_TRANSFORM_METADATA_KEY = '_printTransform';

export function normalizeRotation(value: unknown, fallback = 0): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  const normalized = numeric % 360;
  return normalized < 0 ? normalized + 360 : normalized === 0 ? 0 : normalized;
}

export function isValidRotation(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 360;
}

/** Name of the font embedded in every print and in the canvas (see print-font.generated.ts). */
export const PRINT_FONT_NAME = 'PrintOps Label Sans';

/**
 * The one font stack used by both the design canvas and the printed HTML, so
 * text width matches. The first entry is Noto Sans Thai embedded as data, so
 * the canvas and the printing machine measure identical glyphs whatever fonts
 * that machine has installed. The rest only covers characters outside the
 * embedded Thai + Latin subsets.
 */
export const PRINT_FONT_FAMILY = `"${PRINT_FONT_NAME}", Tahoma, "Leelawadee UI", "Noto Sans Thai", sans-serif`;

const PRINT_FONT_STYLE_PATTERN = /<style data-printops-font>[\s\S]*?<\/style>/g;

/** Keeps one print-font block at the front when several rendered labels are stitched into one document. */
export function hoistPrintFontFace(html: string): string {
  const stripped = html.replace(PRINT_FONT_STYLE_PATTERN, '');
  return stripped === html ? html : withPrintFontFace(stripped);
}

/** Prefixes `html` with the embedded print font when it uses it (once). */
export function withPrintFontFace(html: string): string {
  if (!html.includes(PRINT_FONT_NAME) || html.includes('data-printops-font')) return html;
  return `<style data-printops-font>${PRINT_FONT_FACE_CSS}</style>${html}`;
}
export const PRINT_LINE_HEIGHT = 1.2;

export function resolveRenderTransform(
  profile: RenderTransformProfile = {},
  overrides: RenderTransformOverrides = {},
): RenderTransform {
  return {
    rotation: normalizeRotation(overrides.rotate ?? profile.rotation ?? profile.rotate ?? 0),
    flipHorizontal: overrides.flipHorizontal ?? Boolean(profile.flipHorizontal),
    flipVertical: overrides.flipVertical ?? Boolean(profile.flipVertical),
  };
}

export function renderTransformCss(transform: RenderTransform): string {
  const rotation = formatCssNumber(normalizeRotation(transform.rotation));
  const horizontal = transform.flipHorizontal ? -1 : 1;
  const vertical = transform.flipVertical ? -1 : 1;
  if (rotation === '0' && horizontal === 1 && vertical === 1) return 'none';
  // CSS applies the scale functions before rotate, yielding R * S. The point
  // helpers below intentionally use the same order.
  return `rotate(${rotation}deg) scaleX(${horizontal}) scaleY(${vertical})`;
}

export function transformPoint(
  x: number,
  y: number,
  width: number,
  height: number,
  transform: RenderTransform,
) {
  const cx = width / 2;
  const cy = height / 2;
  let dx = x - cx;
  let dy = y - cy;
  if (transform.flipHorizontal) dx = -dx;
  if (transform.flipVertical) dy = -dy;
  const radians = normalizeRotation(transform.rotation) * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    x: cx + cos * dx - sin * dy,
    y: cy + sin * dx + cos * dy,
  };
}

export function inverseTransformPoint(
  x: number,
  y: number,
  width: number,
  height: number,
  transform: RenderTransform,
) {
  const cx = width / 2;
  const cy = height / 2;
  const dx = x - cx;
  const dy = y - cy;
  const radians = normalizeRotation(transform.rotation) * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  let sourceX = cos * dx + sin * dy;
  let sourceY = -sin * dx + cos * dy;
  if (transform.flipHorizontal) sourceX = -sourceX;
  if (transform.flipVertical) sourceY = -sourceY;
  return { x: cx + sourceX, y: cy + sourceY };
}
export function inverseTransformVector(
  x: number,
  y: number,
  transform: RenderTransform,
) {
  const radians = normalizeRotation(transform.rotation) * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  let sourceX = cos * x + sin * y;
  let sourceY = -sin * x + cos * y;
  if (transform.flipHorizontal) sourceX = -sourceX;
  if (transform.flipVertical) sourceY = -sourceY;
  return { x: sourceX, y: sourceY };
}


export function transformedBounds(width: number, height: number, transform: RenderTransform) {
  const points = [
    transformPoint(0, 0, width, height, transform),
    transformPoint(width, 0, width, height, transform),
    transformPoint(width, height, width, height, transform),
    transformPoint(0, height, width, height, transform),
  ];
  const minX = Math.min(...points.map((point) => point.x));
  const maxX = Math.max(...points.map((point) => point.x));
  const minY = Math.min(...points.map((point) => point.y));
  const maxY = Math.max(...points.map((point) => point.y));
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function resolveRenderTransformFrame(
  width: number,
  height: number,
  transform: RenderTransform,
): RenderTransformFrame {
  const bounds = transformedBounds(width, height, transform);
  const minX = stabilizeTransformNumber(bounds.minX);
  const minY = stabilizeTransformNumber(bounds.minY);
  const maxX = stabilizeTransformNumber(bounds.maxX);
  const maxY = stabilizeTransformNumber(bounds.maxY);
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: stabilizeTransformNumber(maxX - minX),
    height: stabilizeTransformNumber(maxY - minY),
    sourceWidth: width,
    sourceHeight: height,
    offsetX: -minX,
    offsetY: -minY,
  };
}

function stabilizeTransformNumber(value: number): number {
  if (Math.abs(value) < 1e-10) return 0;
  const nearestInteger = Math.round(value);
  return Math.abs(value - nearestInteger) < 1e-10 ? nearestInteger : value;
}

export function mapPrintablePointToVisual(
  xMm: number,
  yMm: number,
  geometry: Pick<PaperGeometry, 'rotated' | 'sourcePrintableHeightMm'>,
) {
  if (!geometry.rotated) return { xMm, yMm };
  return { xMm: geometry.sourcePrintableHeightMm - yMm, yMm: xMm };
}

export function mapVisualPointToPrintable(
  xMm: number,
  yMm: number,
  geometry: Pick<PaperGeometry, 'rotated' | 'sourcePrintableHeightMm'>,
) {
  if (!geometry.rotated) return { xMm, yMm };
  return { xMm: yMm, yMm: geometry.sourcePrintableHeightMm - xMm };
}

export function transformedRectBounds(
  x: number,
  y: number,
  width: number,
  height: number,
  sourceWidth: number,
  sourceHeight: number,
  transform: RenderTransform,
): RenderTransformBounds {
  const points = [
    transformPoint(x, y, sourceWidth, sourceHeight, transform),
    transformPoint(x + width, y, sourceWidth, sourceHeight, transform),
    transformPoint(x + width, y + height, sourceWidth, sourceHeight, transform),
    transformPoint(x, y + height, sourceWidth, sourceHeight, transform),
  ];
  const minX = Math.min(...points.map((point) => point.x));
  const maxX = Math.max(...points.map((point) => point.x));
  const minY = Math.min(...points.map((point) => point.y));
  const maxY = Math.max(...points.map((point) => point.y));
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

/**
 * Conservative per-side QR quiet-zone allowance. The smallest QR symbol is
 * version 1 (21 modules), so four quiet-zone modules can never exceed this
 * ratio of the configured dark-symbol side. Callers use it for validation;
 * renderers can still use the exact module count for the final output.
 */
export function qrQuietZoneUpperBoundMm(symbolSizeMm: number): number {
  if (!Number.isFinite(symbolSizeMm) || symbolSizeMm <= 0) return 0;
  return (symbolSizeMm * 4) / 21;
}

export function wrapHtmlWithRenderTransform(
  html: string,
  widthMm: number,
  heightMm: number,
  transform: RenderTransform,
): string {
  if (renderTransformCss(transform) === 'none') return html;
  const frame = resolveRenderTransformFrame(widthMm, heightMm, transform);
  const width = formatCssNumber(widthMm);
  const height = formatCssNumber(heightMm);
  const frameWidth = formatCssNumber(frame.width);
  const frameHeight = formatCssNumber(frame.height);
  const offsetX = formatCssNumber(frame.offsetX);
  const offsetY = formatCssNumber(frame.offsetY);
  const frameStyle = `position:relative;width:${frameWidth}mm;height:${frameHeight}mm;overflow:hidden;box-sizing:border-box;`;
  const layerStyle = `position:absolute;left:${offsetX}mm;top:${offsetY}mm;width:${width}mm;height:${height}mm;overflow:visible;box-sizing:border-box;transform-origin:50% 50%;transform:${renderTransformCss(transform)};`;
  return `<div data-printops-transform-frame="true" style="${frameStyle}"><div data-printops-transform-layer="true" style="${layerStyle}">${html}</div></div>`;
}

export function readRenderTransformOverrides(
  metadata: Record<string, unknown> | undefined,
): RenderTransformOverrides {
  const value = metadata?.[PRINT_TRANSFORM_METADATA_KEY];
  if (!value || typeof value !== 'object') return {};
  const source = value as Record<string, unknown>;
  return {
    ...(isValidRotation(source.rotate) ? { rotate: source.rotate } : {}),
    ...(typeof source.flipHorizontal === 'boolean' ? { flipHorizontal: source.flipHorizontal } : {}),
    ...(typeof source.flipVertical === 'boolean' ? { flipVertical: source.flipVertical } : {}),
  };
}

export function withRenderTransformOverrides(
  metadata: Record<string, unknown> | undefined,
  overrides: RenderTransformOverrides,
): Record<string, unknown> {
  const hasOverride = overrides.rotate !== undefined
    || overrides.flipHorizontal !== undefined
    || overrides.flipVertical !== undefined;
  if (!hasOverride) return metadata ?? {};
  return {
    ...(metadata ?? {}),
    [PRINT_TRANSFORM_METADATA_KEY]: {
      ...(isValidRotation(overrides.rotate) ? { rotate: overrides.rotate } : {}),
      ...(typeof overrides.flipHorizontal === 'boolean' ? { flipHorizontal: overrides.flipHorizontal } : {}),
      ...(typeof overrides.flipVertical === 'boolean' ? { flipVertical: overrides.flipVertical } : {}),
    },
  };
}

function formatCssNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number(value.toFixed(6)).toString();
}
