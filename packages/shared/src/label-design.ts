/**
 * The exact HTML a label produces, shared by the design canvas, the print
 * preview and every HTML print transport (CUPS `lp`, IPP `ipptool`, the Windows
 * spooler, and Chromium rasterisation for a raw 9100 device).
 *
 * There is one renderer. A preview that re-implemented the layout in React would
 * inevitably disagree with the print — which is the whole class of bug this
 * module exists to prevent — so the editor's print preview renders *this*
 * string in an iframe instead of drawing a lookalike.
 *
 * The page is the media (see `label-geometry.ts`). Field coordinates are
 * millimetres inside the design surface; the whole page layer, fields included,
 * carries the profile transform once — never twice.
 */

import {
  DEFAULT_STATIC_BOX_MM,
  isStaticFieldType,
  staticBoxMm,
} from './field-format.js';
import {
  printableToDesignPoint,
  resolveLabelGeometry,
  wrapInLabelPage,
  type LabelCalibrationDots,
  type LabelGeometry,
  type LabelGeometryInput,
  type LabelOutputPolicy,
  type LabelRectMm,
} from './label-geometry.js';
import { PRINT_FONT_FAMILY, PRINT_LINE_HEIGHT, withPrintFontFace } from './rendering.js';

export type LabelFieldType =
  | 'text' | 'date' | 'number' | 'barcode' | 'qrcode' | 'shape' | 'image';

/** The structural subset of a paper-profile field this renderer needs. */
export interface LabelDesignField {
  id: string;
  key: string;
  label?: string;
  type: LabelFieldType | string;
  xMm: number;
  yMm: number;
  fontSize: number;
  bold: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  defaultValue?: string;
  displayWidthMm?: number;
  maxLines?: number;
  shrinkToFit?: boolean;
  bgColor?: string;
  barcodeWidthMm?: number;
  barcodeHeightMm?: number;
  barcodeSymbology?: string;
  qrSizeMm?: number;
  imageDataUri?: string;
  borderMm?: number;
  boxWidthMm?: number;
  boxHeightMm?: number;
  /** Rotation of this element about its own anchor, in degrees. */
  rotation?: number;
}

/** The structural subset of a paper profile this renderer needs. */
export interface LabelDesignProfile extends LabelGeometryInput {
  code?: string;
  name?: string;
  fields?: LabelDesignField[];
}

export interface LabelPageOptions {
  /** Replace `{{key}}` tokens with real values; omitted means the defaults. */
  values?: Record<string, unknown> | undefined;
  /** Calibration override, so a job can print with the printer's stored offsets. */
  calibration?: Partial<LabelCalibrationDots> | undefined;
  /** Per-job transform override (rotate/flip applied on top of the profile). */
  transform?: { rotation?: number; flipHorizontal?: boolean; flipVertical?: boolean } | undefined;
  /**
   * Explicit output policy for this render. Omitted means the profile's own
   * policy, and a profile without one prints `actual` (100%, overflow reported).
   */
  outputPolicy?: LabelOutputPolicy | undefined;
  /** Draw the calibration marks instead of the design (used by the sheet route). */
  calibrationSheet?: boolean | undefined;
  /** Extra class on the page element, so a host page can style the sheet. */
  className?: string | undefined;
}

const DEFAULT_BARCODE_WIDTH_MM = 28;
const DEFAULT_BARCODE_HEIGHT_MM = 12;

function escapeHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function cssMm(value: number): string {
  return `${Number(value.toFixed(6))}mm`;
}

function valueAt(values: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((current, part) => (
    current && typeof current === 'object' && part in current
      ? (current as Record<string, unknown>)[part]
      : undefined
  ), values);
}

/** The value a field prints when the job supplies none. */
function fieldText(field: LabelDesignField, values: Record<string, unknown>): string {
  const supplied = field.key ? valueAt(values, field.key) : undefined;
  if (supplied !== undefined && supplied !== null) return String(supplied);
  if (field.defaultValue) return field.defaultValue;
  const label = field.label || field.key || field.id;
  return field.type === 'qrcode' || field.type === 'barcode' ? label : label;
}

/**
 * Resolve the profile into the geometry the *page* uses.
 *
 * A multi-column profile prints one cell per job (the printer repeats it), so
 * the page for that job is the cell, with no margins of its own — exactly the
 * reduction `paperProfileForCell` performs in the domain layer. Keeping the
 * reduction here means the editor canvas, the preview and the printer all agree
 * on which surface a label is designed on.
 */
export function resolveLabelPageGeometry(
  profile: LabelDesignProfile,
  options: Pick<LabelPageOptions, 'calibration' | 'transform' | 'outputPolicy'> = {},
): LabelGeometry {
  const columns = Math.max(1, Math.round(profile.layout?.columns ?? 1));
  // The profile's own policy is authoritative; a per-render override only
  // exists so a preview can show what another policy would do. Omitting both
  // means `actual`: 100%, with an over-sized output reported, never shrunk.
  const outputPolicy = options.outputPolicy ?? profile.outputPolicy;
  const base: LabelGeometryInput = columns > 1
    ? {
        widthMm: profile.layout?.cellWidthMm ?? profile.widthMm,
        heightMm: profile.layout?.cellHeightMm ?? profile.heightMm,
        dpi: profile.dpi,
        orientation: profile.orientation,
        marginTopMm: 0,
        marginRightMm: 0,
        marginBottomMm: 0,
        marginLeftMm: 0,
        ...(profile.gapMm !== undefined ? { gapMm: profile.gapMm } : {}),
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
        ...(profile.gapMm !== undefined ? { gapMm: profile.gapMm } : {}),
      };
  return resolveLabelGeometry({
    ...base,
    ...(options.transform?.rotation !== undefined
      ? { rotation: options.transform.rotation }
      : profile.rotation !== undefined ? { rotation: profile.rotation } : {}),
    ...(options.transform?.flipHorizontal !== undefined
      ? { flipHorizontal: options.transform.flipHorizontal }
      : profile.flipHorizontal !== undefined ? { flipHorizontal: profile.flipHorizontal } : {}),
    ...(options.transform?.flipVertical !== undefined
      ? { flipVertical: options.transform.flipVertical }
      : profile.flipVertical !== undefined ? { flipVertical: profile.flipVertical } : {}),
    calibration: options.calibration ?? profile.calibration,
    ...(outputPolicy !== undefined ? { outputPolicy } : {}),
  });
}

function fieldStyle(field: LabelDesignField, origin: LabelRectMm, mapped: { xMm: number; yMm: number }): string {
  const left = cssMm(origin.xMm + mapped.xMm);
  const top = cssMm(origin.yMm + mapped.yMm);
  // One `transform` per element: the anchor offset and the element's own turn
  // both live in it, so they can never overwrite each other.
  const parts: string[] = [];
  if (field.align === 'center') parts.push('translateX(-50%)');
  else if (field.align === 'right') parts.push('translateX(-100%)');
  if (field.rotation) parts.push(`rotate(${Number(field.rotation)}deg)`);
  const transform = parts.length > 0 ? `transform:${parts.join(' ')};` : '';
  if (parts.length === 0) return `position:absolute;left:${left};top:${top}`;
  const transformOrigin = field.align === 'center'
    ? 'transform-origin:center top;'
    : field.align === 'right' ? 'transform-origin:right top;' : 'transform-origin:left top;';
  return `position:absolute;left:${left};top:${top};${transformOrigin}${transform}`;
}

/**
 * Render one page of a label: a fixed media-sized page whose content layer
 * carries the profile transform exactly once.
 */
export function renderLabelPageHtml(profile: LabelDesignProfile, options: LabelPageOptions = {}): string {
  const geometry = resolveLabelPageGeometry(profile, options);
  const body = options.calibrationSheet
    ? calibrationSheetMarks(geometry)
    : renderLabelFieldsHtml(profile, options.values);
  // One composer for every transport: the page is the media, and the profile
  // transform is applied to it exactly once (see wrapInLabelPage).
  return withPrintFontFace(wrapInLabelPage(body, geometry, {
    className: options.className ?? 'printops-label-page',
    fontFamilyCss: PRINT_FONT_FAMILY,
    dataAttributes: { 'label-code': profile.code ?? '' },
  }));
}

/**
 * Every field of a profile as one HTML fragment, positioned inside the design
 * surface but **without** the page element or the transform.
 *
 * This is what a profile's companion template stores: the renderer that wraps
 * templates composes the page once (`wrapInLabelPage`), so a fragment cannot
 * apply the transform a second time.
 */
export function renderLabelFieldsHtml(
  profile: LabelDesignProfile,
  values: Record<string, unknown> | undefined = undefined,
): string {
  const geometry = resolveLabelPageGeometry(profile);
  const mapPoint = (xMm: number, yMm: number) => printableToDesignPoint(geometry, xMm, yMm);
  return (profile.fields ?? [])
    .map((field) => renderFieldHtml(field, geometry.design, values, mapPoint))
    .filter(Boolean)
    .join('\n');
}

/** One field's HTML, positioned inside the design surface `origin`. */
export function renderFieldHtml(
  field: LabelDesignField,
  origin: LabelRectMm,
  /** `undefined` emits the {{key}} placeholder a template stores; a map renders sample values. */
  values: Record<string, unknown> | undefined = undefined,
  /** Maps stored printable millimetres into the design surface. */
  mapPoint?: (xMm: number, yMm: number) => { xMm: number; yMm: number },
): string {
  const mapped = mapPoint ? mapPoint(field.xMm, field.yMm) : { xMm: field.xMm, yMm: field.yMm };
  const position = fieldStyle(field, origin, mapped);
  const placeholder = `{{${field.key.trim() || field.id}}}`;
  if (isStaticFieldType(field.type)) {
    const box = staticBoxMm(field);
    const style = `${position};width:${cssMm(box.widthMm)};height:${cssMm(box.heightMm)};box-sizing:border-box;`;
    if (field.type === 'image') {
      return field.imageDataUri
        ? `<img alt="" src="${escapeHtml(field.imageDataUri)}" style="${style}object-fit:contain;display:block;" />`
        : '';
    }
    const borderMm = field.borderMm ?? DEFAULT_STATIC_BOX_MM.borderMm;
    return `<span style="${style}display:block;`
      + (borderMm > 0 ? `border:${cssMm(borderMm)} solid ${escapeHtml(field.color)};` : '')
      + (field.bgColor ? `background-color:${escapeHtml(field.bgColor)};` : '')
      + '"></span>';
  }

  const machineReadable = field.type === 'barcode' || field.type === 'qrcode';
  const lines = !machineReadable && field.displayWidthMm && field.maxLines && field.maxLines > 1
    ? field.maxLines
    : 1;
  const barcodeBox = field.type === 'barcode'
    ? `display:inline-block;width:${cssMm(field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM)};`
      + `height:${cssMm(field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM)};overflow:hidden;`
    : '';
  const style = `${position};`
    + (machineReadable
      ? `${barcodeBox}font-size:0;line-height:0;`
      : `font-size:${Number(field.fontSize)}pt;font-weight:${field.bold ? 700 : 400};`
        + `color:${escapeHtml(field.color)};`
        + (field.displayWidthMm
          ? `display:inline-block;width:${cssMm(field.displayWidthMm)};overflow:hidden;text-align:${field.align};`
          : '')
        + (field.bgColor ? `background-color:${escapeHtml(field.bgColor)};` : ''))
    + (lines > 1
      ? `white-space:normal;overflow-wrap:anywhere;max-height:${lines * PRINT_LINE_HEIGHT}em;`
      : 'white-space:nowrap;');
  const fit = !machineReadable && field.displayWidthMm && field.shrinkToFit && lines === 1
    ? `data-printops-fit="${field.displayWidthMm}" data-printops-pt="${field.fontSize}" data-printops-bold="${field.bold ? 1 : 0}" `
    : '';
  const text = values === undefined ? placeholder : escapeHtml(fieldText(field, values));
  return `<span ${fit}data-printops-field="${escapeHtml(field.key || field.id)}" style="${style}">${text}</span>`;
}

/**
 * Corner markers, centre crosshair, measured rulers and rotation/mirror
 * indicators for the calibration sheet.
 *
 * The marks are drawn in *design* space and therefore go through the same page
 * transform as a real label: if the sheet comes out turned or mirrored, the
 * transform is the reason, and the printed indicators say which way it went.
 */
export function calibrationSheetMarks(geometry: LabelGeometry): string {
  const { design } = geometry;
  const mark = 6;
  const corner = (x: number, y: number) => `<span style="position:absolute;left:${cssMm(x)};top:${cssMm(y)};`
    + `width:${cssMm(mark)};height:${cssMm(mark)};border:0.35mm solid #000;box-sizing:border-box"></span>`;
  const ruler = (horizontal: boolean) => {
    const ticks: string[] = [];
    const lengthMm = horizontal ? design.widthMm : design.heightMm;
    for (let mm = 0; mm <= Math.floor(lengthMm); mm += 1) {
      const major = mm % 10 === 0;
      const size = major ? 3 : mm % 5 === 0 ? 2 : 1.2;
      ticks.push(horizontal
        ? `<span style="position:absolute;left:${cssMm(mm)};top:0;width:0.15mm;height:${cssMm(size)};background:#000"></span>`
        : `<span style="position:absolute;left:0;top:${cssMm(mm)};height:0.15mm;width:${cssMm(size)};background:#000"></span>`);
      if (major) {
        ticks.push(horizontal
          ? `<span style="position:absolute;left:${cssMm(mm)};top:${cssMm(size)};font:1.4mm Arial;transform:translateX(-50%)">${mm}</span>`
          : `<span style="position:absolute;top:${cssMm(mm)};left:${cssMm(size)};font:1.4mm Arial;transform:translateY(-50%)">${mm}</span>`);
      }
    }
    return ticks.join('');
  };
  return [
    corner(0, 0),
    corner(design.widthMm - mark, 0),
    corner(0, design.heightMm - mark),
    corner(design.widthMm - mark, design.heightMm - mark),
    `<span style="position:absolute;left:50%;top:50%;width:8mm;height:0.2mm;background:#000;transform:translate(-50%,-50%)"></span>`,
    `<span style="position:absolute;left:50%;top:50%;width:0.2mm;height:8mm;background:#000;transform:translate(-50%,-50%)"></span>`,
    `<div style="position:absolute;left:0;top:0;width:100%;height:3mm">${ruler(true)}</div>`,
    `<div style="position:absolute;left:0;top:0;height:100%;width:3mm">${ruler(false)}</div>`,
    // 20 x 10 mm known-size reference: measure it with a ruler to find the
    // printer's true scale error (it must read exactly 20.0 x 10.0 mm).
    `<span style="position:absolute;left:${cssMm(design.widthMm / 2 - 10)};top:${cssMm(4)};`
      + `width:20mm;height:10mm;border:0.3mm solid #000;box-sizing:border-box"></span>`,
    `<span style="position:absolute;left:${cssMm(design.widthMm / 2 - 10)};top:${cssMm(15)};`
      + 'font:2mm Arial;white-space:nowrap">20 x 10 mm</span>',
    `<span style="position:absolute;right:1mm;bottom:1mm;font:2mm Arial;white-space:nowrap">`
      + `rot ${geometry.transform.rotation}°${geometry.transform.flipHorizontal ? ' flipH' : ''}`
      + `${geometry.transform.flipVertical ? ' flipV' : ''} · ${geometry.dpi} dpi</span>`,
    `<span style="position:absolute;left:1mm;bottom:1mm;font:2mm Arial;white-space:nowrap">`
      + `${Number(geometry.media.widthMm.toFixed(1))} x ${Number(geometry.media.heightMm.toFixed(1))} mm · `
      + `${geometry.output.widthDots} x ${geometry.output.heightDots} dots</span>`,
  ].join('');
}

/**
 * A complete standalone document for the HTML engine, in the profile's own
 * physical units: `@page` is the media, so the page the printer receives and
 * the page the preview draws are the same size.
 */
export function renderLabelDocumentHtml(profile: LabelDesignProfile, options: LabelPageOptions = {}): string {
  const geometry = resolveLabelPageGeometry(profile, options);
  return '<!doctype html><html><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<title>${escapeHtml(profile.name ?? profile.code ?? 'label')}</title>`
    + `<style>@page{size:${cssMm(geometry.page.widthMm)} ${cssMm(geometry.page.heightMm)};margin:0}`
    + 'html,body{margin:0;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
    + '</style></head><body>'
    + renderLabelPageHtml(profile, options)
    + '</body></html>';
}
