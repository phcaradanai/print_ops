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
  formatFieldValue,
  hasFieldFormat,
  isStaticFieldType,
  staticBoxMm,
} from './field-format.js';
import {
  normaliseFieldRotation,
  pageOrientationForCell,
  printableToDesignPoint,
  resolveLabelGeometry,
  wrapInLabelPage,
  type LabelCalibrationDots,
  type LabelGeometry,
  type LabelGeometryInput,
  type LabelOutputPolicy,
  type LabelRectMm,
} from './label-geometry.js';
import {
  MAX_LABEL_PAGES,
  offsetFieldForRow,
  REPEAT_GROUP_MARKER_ATTR,
  RenderPageLimitExceededError,
  resolveRepeatStepMm,
  type LabelRepeatGroup,
} from './label-repeat-group.js';
import { isMultiColumnEnabled } from './paper-layout.js';
import { readPayloadPath, readPayloadText } from './payload-path.js';
import { hoistPrintFontFace, PRINT_FONT_FAMILY, PRINT_LINE_HEIGHT, withPrintFontFace } from './rendering.js';
import { applyShrinkToFit } from './text-fit.js';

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
  /**
   * Text-like fields only: where the printed lines sit inside the field's own
   * box. Omitted means `top`, which is what every profile written before this
   * existed prints.
   */
  verticalAlign?: 'top' | 'middle' | 'bottom';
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
  /** Optional repeating row group id; when set, `key` resolves relative to each array item. */
  repeatGroupId?: string;
  /** Optional print-time formatting metadata (used by multi-page repeat rendering). */
  prefix?: string;
  suffix?: string;
  decimals?: number;
  thousands?: boolean;
  dateFormat?: string;
}

/** The structural subset of a paper profile this renderer needs. */
export interface LabelDesignProfile extends LabelGeometryInput {
  code?: string;
  name?: string;
  repeatGroups?: LabelRepeatGroup[];
  fields?: LabelDesignField[];
}

/**
 * One machine-readable field, as the host's symbol encoder receives it.
 *
 * The shared renderer deliberately knows nothing about barcodes: the server
 * encodes with Node's bwip-js build and the browser with the browser build, so
 * whichever side draws the symbol injects its encoder (see
 * `LabelPageOptions.renderSymbol`). What the shared renderer *does* own is the
 * physical box: the millimetres below are the ones the printed label uses, so a
 * preview cannot draw a symbol at a different size from the paper.
 */
export interface LabelSymbolRequest {
  /** The field being drawn, exactly as the profile stores it. */
  field: LabelDesignField;
  kind: 'barcode' | 'qrcode';
  /** The value the symbol encodes (payload value, default value or label). */
  value: string;
  /** Nominal symbol width in millimetres (the 1D bounding box, or the QR side). */
  widthMm: number;
  /** Nominal symbol height in millimetres (bar height, or the QR side). */
  heightMm: number;
  /** The 1D symbology the field is configured for, when it has one. */
  symbology?: string;
}

/** The image a host encoder returns: a vector data URI at no particular size. */
export interface LabelSymbolImage {
  /** `data:image/svg+xml;base64,` followed by the encoded SVG. */
  image: string;
  /**
   * QR only: the four-module quiet zone in millimetres. It is drawn *outside*
   * the nominal square, so the configured size stays the size of the dark
   * matrix (see `labelSymbolHtml`).
   */
  quietZoneMm?: number;
}

/**
 * Draws one symbol. A host that can encode barcodes injects this; the value is
 * data, never markup, and `undefined` means "this value cannot be encoded".
 */
export type LabelSymbolRenderer = (
  request: LabelSymbolRequest,
) => LabelSymbolImage | undefined;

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
  /**
   * Draws the real symbol for `barcode` / `qrcode` fields.
   *
   * The value mode of this renderer (preview, lab, sample data) has no encoder
   * of its own, so the host supplies one: the API backs it with
   * `renderBarcodeDataUriSync`, the web preview with the client-side SVG the
   * design canvas already draws. Omitting it keeps the field's text and marks
   * the box `data-printops-symbol-missing`, so a blank box is detectable
   * instead of silent.
   */
  renderSymbol?: LabelSymbolRenderer | undefined;
  /** Extra class on the page element, so a host page can style the sheet. */
  className?: string | undefined;
}

/** Options for multi-page label rendering (`renderLabelPagesHtml`). */
export interface LabelPagesOptions extends LabelPageOptions {
  /**
   * When true (studio preview), missing static fields fall back to their label/key.
   * When false (production print render), missing static fields render empty string
   * and push a `Missing field: <key>` warning. Defaults to false for repeat groups.
   */
  fallbackToLabel?: boolean | undefined;
  /** Apply field prefix/suffix/date/number formatting inside repeat-group rendering. Defaults to true. */
  applyFormat?: boolean | undefined;
}

export interface RenderedLabelPages {
  html: string;
  pages: string[];
  pageCount: number;
  warnings: string[];
}

export interface RenderedLabelPagesDocument {
  html: string;
  pageDocuments: string[];
  pageCount: number;
  warnings: string[];
}

const DEFAULT_BARCODE_WIDTH_MM = 28;
const DEFAULT_BARCODE_HEIGHT_MM = 12;
const DEFAULT_QR_SIZE_MM = 20;

function escapeHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function cssMm(value: number): string {
  return `${Number(value.toFixed(6))}mm`;
}

/** A field key the `{{kind:key}}` template token can carry. */
const TEMPLATE_TOKEN_KEY = /^[A-Za-z0-9_.$-]+$/;

/**
 * The template token the companion template stores for a machine-readable
 * field: `{{barcode:key}}`, `{{qrcode:key}}`, or `{{barcode:key:symbology}}`.
 *
 * A plain `{{key}}` only prints a symbol when the paper profile the renderer
 * happens to be handed still has a field with that key typed
 * `barcode`/`qrcode`. The token says what it is outright, so a box can never
 * print empty because the inference did not fire.
 */
export function labelSymbolToken(field: LabelDesignField, kind: 'barcode' | 'qrcode'): string {
  const key = field.key.trim() || field.id;
  if (!TEMPLATE_TOKEN_KEY.test(key)) return '{{' + key + '}}';
  const symbology = kind === 'barcode' ? field.barcodeSymbology?.trim() : undefined;
  return symbology && TEMPLATE_TOKEN_KEY.test(symbology)
    ? '{{' + kind + ':' + key + ':' + symbology + '}}'
    : '{{' + kind + ':' + key + '}}';
}

/** How a symbol sits in its configured box, in millimetres. */
export interface LabelSymbolPlacement {
  /** Bar height (1D) or side length (QR). */
  heightMm: number;
  /** Nominal width for a 1D symbol; omitted means the encoder's natural width. */
  widthMm?: number;
  /** QR only: four-module quiet zone in millimetres, drawn outside the symbol. */
  quietZoneMm?: number;
  /** 1D only: the human-readable line printed inside the same fixed box. */
  humanReadable?: string;
}

/**
 * One machine-readable symbol as markup, at the physical size the operator
 * configured on the field.
 *
 * This is the single composer for both documents this module feeds: the API's
 * `SimpleTemplateRenderer` swaps a template token for this markup (with the
 * symbol its Node encoder produced) and the value-mode preview calls it with
 * the browser's symbol, so the preview and the paper cannot disagree about the
 * symbol's size or its human-readable line. The image is sized in real
 * millimetres with `max-width:none`, so the bars fill the configured box
 * instead of collapsing to their natural inset, and `object-fit:fill` lets a
 * 1D symbol occupy that box exactly.
 */
export function labelSymbolHtml(
  image: string,
  kind: 'barcode' | 'qrcode',
  placement: LabelSymbolPlacement,
): string {
  const heightMm = placement.heightMm;
  const barcodeWidthMm = kind === 'barcode' ? placement.widthMm : undefined;
  const widthCss = kind === 'qrcode' ? heightMm + 'mm' : barcodeWidthMm != null ? barcodeWidthMm + 'mm' : 'auto';
  const humanReadable = kind === 'barcode' ? placement.humanReadable : undefined;
  const hriHeightMm = humanReadable != null ? Math.min(2, Math.max(1.6, heightMm * 0.25)) : 0;
  const barsHeightMm = humanReadable != null ? Math.max(1, heightMm - hriHeightMm) : heightMm;
  const fitCss = kind === 'barcode' && barcodeWidthMm != null ? ';object-fit:fill;image-rendering:crisp-edges' : '';
  const img = '<img src="' + image + '" alt="' + kind + '" style="display:block;height:' + barsHeightMm + 'mm;width:' + widthCss + ';max-width:none' + fitCss + '" />';
  if (humanReadable == null) {
    if (kind !== 'qrcode') return img;
    // Four-module quiet zone lives outside the requested symbol. Putting it
    // inside the configured square would recreate the measured undersize defect.
    const quietZoneMm = placement.quietZoneMm ?? 0;
    return '<span style="display:inline-block;padding:' + quietZoneMm + 'mm;background:#fff;line-height:0">' + img + '</span>';
  }
  const hri = '<span style="display:block;width:100%;height:' + hriHeightMm + 'mm;line-height:' + hriHeightMm + 'mm;font-family:Arial,sans-serif;font-size:1.5mm;font-weight:400;text-align:center;white-space:nowrap;overflow:hidden;color:#000">' + escapeHtml(humanReadable) + '</span>';
  return '<span style="display:inline-flex;flex-direction:column;align-items:center;justify-content:flex-start;width:' + widthCss + ';height:' + heightMm + 'mm;max-width:none;overflow:hidden;line-height:0;vertical-align:top">' + img + hri + '</span>';
}

/** One drawn field symbol, with the nominal box it was asked for. */
interface DrawnFieldSymbol extends LabelSymbolImage {
  widthMm: number;
  heightMm: number;
  value: string;
}

/** Asks the host's encoder for one field's symbol, honouring the field's size. */
function drawFieldSymbol(
  field: LabelDesignField,
  kind: 'barcode' | 'qrcode',
  values: Record<string, unknown>,
  renderSymbol: LabelSymbolRenderer | undefined,
): DrawnFieldSymbol | undefined {
  if (!renderSymbol) return undefined;
  const value = fieldText(field, values);
  const widthMm = kind === 'barcode'
    ? field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM
    : field.qrSizeMm ?? DEFAULT_QR_SIZE_MM;
  const heightMm = kind === 'barcode'
    ? field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM
    : field.qrSizeMm ?? DEFAULT_QR_SIZE_MM;
  try {
    const drawn = renderSymbol({
      field,
      kind,
      value,
      widthMm,
      heightMm,
      ...(field.barcodeSymbology ? { symbology: field.barcodeSymbology } : {}),
    });
    return drawn ? { ...drawn, widthMm, heightMm, value } : undefined;
  } catch {
    // An encoder that cannot represent this value is a missing symbol, not a
    // renderer crash: the field still prints its text, flagged as missing.
    return undefined;
  }
}

/**
 * The content of a machine-readable field's box: the template token it stores,
 * or the real symbol drawn through the host encoder.
 */
function machineReadableContent(
  field: LabelDesignField,
  kind: 'barcode' | 'qrcode',
  values: Record<string, unknown> | undefined,
  renderSymbol: LabelSymbolRenderer | undefined,
): { html: string; missing: boolean } {
  if (values === undefined) return { html: labelSymbolToken(field, kind), missing: false };
  const symbol = drawFieldSymbol(field, kind, values, renderSymbol);
  if (!symbol) return { html: escapeHtml(fieldText(field, values)), missing: true };
  return {
    html: labelSymbolHtml(symbol.image, kind, {
      heightMm: symbol.heightMm,
      ...(kind === 'barcode'
        ? { widthMm: symbol.widthMm, humanReadable: symbol.value }
        : {}),
      ...(symbol.quietZoneMm !== undefined ? { quietZoneMm: symbol.quietZoneMm } : {}),
    }),
    missing: false,
  };
}

/** The value a field prints when the job supplies none. */
function fieldText(field: LabelDesignField, values: Record<string, unknown>): string {
  const supplied = field.key ? readPayloadText(values, field.key) : undefined;
  if (supplied !== undefined) return supplied;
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
  // A profile switched off prints one label across the sheet even though it
  // still stores the tiling numbers: the switch decides the page surface.
  const multiColumn = columns > 1 && isMultiColumnEnabled(profile.layout);
  // The profile's own policy is authoritative; a per-render override only
  // exists so a preview can show what another policy would do. Omitting both
  // means `actual`: 100%, with an over-sized output reported, never shrunk.
  const outputPolicy = options.outputPolicy ?? profile.outputPolicy;
  // The page of a tiling job is one cell, and that cell is its own media: it
  // has its own orientation, derived from the sheet's turn and the cell's
  // proportions. Reusing the sheet's stored orientation here transposed a
  // portrait cell (47 x 71) into a landscape page (71 x 47), which mapped every
  // field through the wrong axis and clipped the printed label.
  const cellWidthMm = profile.layout?.cellWidthMm ?? profile.widthMm;
  const cellHeightMm = profile.layout?.cellHeightMm ?? profile.heightMm;
  const base: LabelGeometryInput = multiColumn
    ? {
        widthMm: cellWidthMm,
        heightMm: cellHeightMm,
        dpi: profile.dpi,
        orientation: pageOrientationForCell({
          widthMm: profile.widthMm,
          heightMm: profile.heightMm,
          orientation: profile.orientation,
          cellWidthMm,
          cellHeightMm,
        }),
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

/** The smallest shape a field transform needs: its alignment and its own turn. */
export interface FieldTransformInput {
  align: 'left' | 'center' | 'right';
  /** Quarter turn about the anchor; any value is normalised (see `normaliseFieldRotation`). */
  rotation?: number;
}

/**
 * The one CSS `transform` a field element carries: the alignment anchor offset
 * first, then the field's own quarter turn about that same anchor.
 *
 * `undefined` means the element needs no transform at all. The design canvas,
 * the preview and the printed page must all call this rather than rebuild the
 * string, or the moment a field is turned they disagree by exactly the
 * anchor-to-centre offset. `fieldTransformOrigin` is the matching pivot.
 */
export function fieldTransformCss(field: FieldTransformInput): string | undefined {
  const parts: string[] = [];
  if (field.align === 'center') parts.push('translateX(-50%)');
  else if (field.align === 'right') parts.push('translateX(-100%)');
  const rotation = normaliseFieldRotation(field.rotation);
  if (rotation !== 0) parts.push(`rotate(${rotation}deg)`);
  return parts.length > 0 ? parts.join(' ') : undefined;
}

/**
 * The `transform-origin` that pairs with `fieldTransformCss`: the anchor on the
 * field box's top edge — the point the box turns about. `undefined` when the
 * element carries no transform, so a caller can emit the pair together.
 */
export function fieldTransformOrigin(field: FieldTransformInput): string | undefined {
  if (fieldTransformCss(field) === undefined) return undefined;
  const align = field.align === 'center' ? 'center' : field.align === 'right' ? 'right' : 'left';
  return `${align} top`;
}

function fieldStyle(field: LabelDesignField, origin: LabelRectMm, mapped: { xMm: number; yMm: number }): string {
  const left = cssMm(origin.xMm + mapped.xMm);
  const top = cssMm(origin.yMm + mapped.yMm);
  // One `transform` per element: the anchor offset and the element's own turn
  // both live in it, so they can never overwrite each other. Both values come
  // from the shared helpers, so the canvas can emit the identical pair.
  const transform = fieldTransformCss(field);
  const transformOrigin = fieldTransformOrigin(field);
  if (transform === undefined || transformOrigin === undefined) {
    return `position:absolute;left:${left};top:${top}`;
  }
  return `position:absolute;left:${left};top:${top};transform-origin:${transformOrigin};transform:${transform}`;
}

/**
 * Render one page of a label: a fixed media-sized page whose content layer
 * carries the profile transform exactly once.
 */
export function renderLabelPageHtml(profile: LabelDesignProfile, options: LabelPageOptions = {}): string {
  const geometry = resolveLabelPageGeometry(profile, options);
  const body = options.calibrationSheet
    ? calibrationSheetMarks(geometry, profile.fields)
    : renderLabelFieldsHtml(profile, options.values, options.renderSymbol);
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
  /** Draws machine-readable fields' real symbols; see `LabelPageOptions`. */
  renderSymbol: LabelSymbolRenderer | undefined = undefined,
): string {
  const geometry = resolveLabelPageGeometry(profile);
  const mapPoint = (xMm: number, yMm: number) => printableToDesignPoint(geometry, xMm, yMm);
  const fields = profile.fields ?? [];
  const group = values === undefined ? profile.repeatGroups?.[0] : undefined;
  if (!group) {
    return fields
      .map((field) => renderFieldHtml(field, geometry.design, values, mapPoint, renderSymbol))
      .filter(Boolean)
      .join('\n');
  }
  const staticParts = fields
    .filter((field) => field.repeatGroupId !== group.id)
    .map((field) => renderFieldHtml(field, geometry.design, undefined, mapPoint, renderSymbol))
    .filter(Boolean);
  const rowParts = fields
    .filter((field) => field.repeatGroupId === group.id)
    .map((field) => renderFieldHtml(field, geometry.design, undefined, mapPoint, renderSymbol))
    .filter(Boolean);
  const direction = group.direction ?? 'auto';
  const marker = `<template ${REPEAT_GROUP_MARKER_ATTR}="${escapeHtml(group.id)}"`
    + ` data-array-key="${escapeHtml(group.arrayKey)}"`
    + ` data-row-pitch-mm="${Number(group.rowPitchMm)}"`
    + ` data-rows-per-page="${Math.max(1, Math.floor(group.rowsPerPage))}"`
    + ` data-direction="${escapeHtml(direction)}">\n`
    + rowParts.join('\n')
    + (rowParts.length > 0 ? '\n' : '')
    + '</template>';
  return [...staticParts, marker].join('\n');
}

function renderSymbolForText(
  field: LabelDesignField,
  kind: 'barcode' | 'qrcode',
  value: string,
  renderSymbol: LabelSymbolRenderer | undefined,
): { html: string; missing: boolean } {
  if (!value) return { html: '', missing: false };
  if (!renderSymbol) return { html: escapeHtml(value), missing: true };
  const widthMm = kind === 'barcode'
    ? field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM
    : field.qrSizeMm ?? DEFAULT_QR_SIZE_MM;
  const heightMm = kind === 'barcode'
    ? field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM
    : field.qrSizeMm ?? DEFAULT_QR_SIZE_MM;
  let drawn: LabelSymbolImage | undefined;
  try {
    drawn = renderSymbol({
      field,
      kind,
      value,
      widthMm,
      heightMm,
      ...(field.barcodeSymbology ? { symbology: field.barcodeSymbology } : {}),
    });
  } catch {
    drawn = undefined;
  }
  if (!drawn) return { html: escapeHtml(value), missing: true };
  return {
    html: labelSymbolHtml(drawn.image, kind, {
      heightMm,
      ...(kind === 'barcode' ? { widthMm, humanReadable: value } : {}),
      ...(drawn.quietZoneMm !== undefined ? { quietZoneMm: drawn.quietZoneMm } : {}),
    }),
    missing: false,
  };
}

/** One field's HTML, positioned inside the design surface `origin`. */
export function renderFieldHtml(
  field: LabelDesignField,
  origin: LabelRectMm,
  /** `undefined` emits the {{key}} placeholder a template stores; a map renders sample values. */
  values: Record<string, unknown> | undefined = undefined,
  /** Maps stored printable millimetres into the design surface. */
  mapPoint?: (xMm: number, yMm: number) => { xMm: number; yMm: number },
  /** Draws a machine-readable field's real symbol; see `LabelPageOptions`. */
  renderSymbol?: LabelSymbolRenderer,
  /** Optional pre-resolved value override (used by repeating row rendering). */
  resolvedText?: string,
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
  // Vertical alignment lives inside the field's own box: the element still starts
  // at its anchor (the box's top edge, which the printer positions), and the lines
  // are placed in the whole-line block the box allows. `top` - and every profile
  // written before this existed - emits nothing, so unchanged fields print the
  // identical document. The design canvas draws the same rule (see CanvasField).
  const verticalAlign = !machineReadable && (field.verticalAlign === 'middle' || field.verticalAlign === 'bottom')
    ? field.verticalAlign
    : undefined;
  const verticalCss = verticalAlign === undefined
    ? ''
    : `display:flex;flex-direction:column;justify-content:${verticalAlign === 'middle' ? 'center' : 'flex-end'};`
      + `height:${lines * PRINT_LINE_HEIGHT}em;`;
  const style = `${position};`
    + (machineReadable
      ? `${barcodeBox}font-size:0;line-height:0;`
      : `font-size:${Number(field.fontSize)}pt;font-weight:${field.bold ? 700 : 400};`
        + `color:${escapeHtml(field.color)};`
        + (field.displayWidthMm
          ? `display:inline-block;width:${cssMm(field.displayWidthMm)};overflow:hidden;text-align:${field.align};`
          : '')
        + (field.bgColor ? `background-color:${escapeHtml(field.bgColor)};` : ''))
    + verticalCss
    + (lines > 1
      ? `white-space:normal;overflow-wrap:anywhere;${field.repeatGroupId ? `line-height:${PRINT_LINE_HEIGHT};` : ''}max-height:${lines * PRINT_LINE_HEIGHT}em;`
      : 'white-space:nowrap;');
  const fit = !machineReadable && field.displayWidthMm && field.shrinkToFit && lines === 1
    ? `data-printops-fit="${field.displayWidthMm}" data-printops-pt="${field.fontSize}" data-printops-bold="${field.bold ? 1 : 0}" `
    : '';
  const machineContent = machineReadable
    ? (resolvedText !== undefined
      ? renderSymbolForText(field, field.type as 'barcode' | 'qrcode', resolvedText, renderSymbol)
      : machineReadableContent(field, field.type as 'barcode' | 'qrcode', values, renderSymbol))
    : undefined;
  const text = machineContent?.html
    ?? (resolvedText !== undefined
      ? escapeHtml(resolvedText).replace(/\r\n|\r|\n/g, '<br>')
      : values === undefined
        ? placeholder
        : escapeHtml(fieldText(field, values)).replace(/\r\n|\r|\n/g, '<br>'));
  const missing = machineContent?.missing
    ? ' data-printops-symbol-missing="' + field.type + '"'
    : '';
  return `<span ${fit}data-printops-field="${escapeHtml(field.key || field.id)}"${missing} style="${style}">${text}</span>`;
}

/**
 * Corner markers, centre crosshair, measured rulers and rotation/mirror
 * indicators for the calibration sheet.
 *
 * The marks are drawn in *design* space and therefore go through the same page
 * transform as a real label: if the sheet comes out turned or mirrored, the
 * transform is the reason, and the printed indicators say which way it went.
 */
export function calibrationSheetMarks(
  geometry: LabelGeometry,
  /** Profile fields, so each turned field prints its own angle beside its anchor. */
  fields: readonly LabelDesignField[] = [],
): string {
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
    // A field turned the wrong way looks exactly like a printer misalignment, so
    // every turned field flags its anchor and angle on the sheet: R90 says "this
    // field is rotated 90°", which no other mark on the sheet states. Upright
    // fields add nothing, so a rotation-free sheet is byte-for-byte unchanged.
    ...fields
      .filter((field) => normaliseFieldRotation(field.rotation) !== 0)
      .map((field) => {
        const mapped = printableToDesignPoint(geometry, field.xMm, field.yMm);
        return `<span style="position:absolute;left:${cssMm(design.xMm + mapped.xMm)};`
          + `top:${cssMm(design.yMm + mapped.yMm)};font:1.8mm Arial;`
          + 'transform:translate(-50%,-50%);white-space:nowrap">'
          + `R${normaliseFieldRotation(field.rotation)}</span>`;
      }),
  ].join('');
}

function formatResolvedValue(field: LabelDesignField, raw: string, applyFormat: boolean): string {
  if (!applyFormat || !raw || !hasFieldFormat(field)) return raw;
  return raw
    .split(/\r\n|\r|\n/)
    .map((line) => (line === '' ? '' : formatFieldValue(field, line)))
    .join('\n');
}

/**
 * Single renderer for both single-page labels and repeating-row multi-page labels.
 *
 * When a profile has no `repeatGroups`, the output is byte-for-byte identical to
 * `renderLabelPageHtml`. When `repeatGroups[0]` is present:
 *   - Page 1..N repeats all static fields with `$page` and `$total_pages`.
 *   - Each row advances by `resolveRepeatStepMm` (`rowPitchMm` perpendicular to text).
 *   - Missing/null row cells render blank (or `defaultValue`) without shifting rows.
 *   - `applyShrinkToFit` runs independently per page and per row.
 *   - A 1-page result has NO `<section data-printops-page="1">` wrapper; 2..MAX_LABEL_PAGES
 *     wraps each page in `<section data-printops-page="p">` with one hoisted print font.
 */
export function renderLabelPagesHtml(
  profile: LabelDesignProfile,
  options: LabelPagesOptions = {},
): RenderedLabelPages {
  const group = profile.repeatGroups?.[0];
  if (!group) {
    const single = renderLabelPageHtml(profile, options);
    return { html: single, pages: [single], pageCount: 1, warnings: [] };
  }

  const geometry = resolveLabelPageGeometry(profile, options);
  if (options.calibrationSheet) {
    const sheet = renderLabelPageHtml(profile, options);
    return { html: sheet, pages: [sheet], pageCount: 1, warnings: [] };
  }

  const mapPoint = (xMm: number, yMm: number) => printableToDesignPoint(geometry, xMm, yMm);
  const fields = profile.fields ?? [];
  const staticFields = fields.filter((field) => field.repeatGroupId !== group.id);
  const rowFields = fields.filter((field) => field.repeatGroupId === group.id);
  const payload = options.values ?? {};
  const warnings: string[] = [];

  const rawArray = group.arrayKey ? readPayloadPath(payload, group.arrayKey) : undefined;
  let items: unknown[] = [];
  if (rawArray === undefined) {
    if (group.arrayKey) warnings.push(`Missing field: ${group.arrayKey}`);
  } else if (!Array.isArray(rawArray)) {
    warnings.push(`Repeat group '${group.name}' expected an array at '${group.arrayKey}'`);
  } else {
    items = rawArray;
  }

  const rowsPerPage = Math.max(1, Math.floor(group.rowsPerPage));
  const totalPages = Math.max(1, Math.ceil(items.length / rowsPerPage));
  if (totalPages > MAX_LABEL_PAGES) {
    throw new RenderPageLimitExceededError(totalPages, MAX_LABEL_PAGES, items.length, rowsPerPage);
  }

  const step = resolveRepeatStepMm(group, rowFields);
  const applyFormat = options.applyFormat !== false;
  const fallbackToLabel = Boolean(options.fallbackToLabel);
  const missingStaticKeys = new Set<string>();
  const rawPages: string[] = [];

  for (let p = 0; p < totalPages; p += 1) {
    const pageNumber = p + 1;
    const pageItems = items.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
    const pageContext: Record<string, unknown> = {
      ...payload,
      $page: pageNumber,
      $total_pages: totalPages,
    };

    const parts: string[] = [];

    for (const field of staticFields) {
      if (isStaticFieldType(field.type)) {
        const html = renderFieldHtml(field, geometry.design, pageContext, mapPoint, options.renderSymbol);
        if (html) parts.push(html);
        continue;
      }
      const key = field.key.trim();
      const supplied = key ? readPayloadText(pageContext, key) : undefined;
      let resolved: string;
      if (supplied !== undefined && supplied !== '') {
        resolved = formatResolvedValue(field, supplied, applyFormat);
      } else if (field.defaultValue) {
        resolved = formatResolvedValue(field, field.defaultValue, applyFormat);
      } else if (fallbackToLabel) {
        resolved = field.label || key || field.id;
      } else {
        if (key && !missingStaticKeys.has(key)) {
          missingStaticKeys.add(key);
          warnings.push(`Missing field: ${key}`);
        }
        resolved = '';
      }
      const html = renderFieldHtml(field, geometry.design, pageContext, mapPoint, options.renderSymbol, resolved);
      if (html) parts.push(html);
    }

    for (let rowIdx = 0; rowIdx < pageItems.length; rowIdx += 1) {
      const globalRowIndex = p * rowsPerPage + rowIdx + 1;
      const item = pageItems[rowIdx];
      const rowContext: Record<string, unknown> = item !== null && typeof item === 'object' && !Array.isArray(item)
        ? { ...(item as Record<string, unknown>), $row_index: globalRowIndex, $page: pageNumber, $total_pages: totalPages }
        : { $value: item, $row_index: globalRowIndex, $page: pageNumber, $total_pages: totalPages };

      for (const field of rowFields) {
        if (isStaticFieldType(field.type)) {
          const shifted = offsetFieldForRow(field, step, rowIdx);
          const html = renderFieldHtml(shifted, geometry.design, rowContext, mapPoint, options.renderSymbol);
          if (html) parts.push(html);
          continue;
        }
        const shifted = offsetFieldForRow(field, step, rowIdx);
        const key = shifted.key.trim();
        const supplied = key ? readPayloadText(rowContext, key) : undefined;
        // Missing/null/empty cells stay blank (or use defaultValue) — never drop the row or fall back to label.
        const raw = supplied !== undefined && supplied !== ''
          ? supplied
          : (shifted.defaultValue || '');
        const resolved = formatResolvedValue(shifted, raw, applyFormat);
        const html = renderFieldHtml(shifted, geometry.design, rowContext, mapPoint, options.renderSymbol, resolved);
        if (html) parts.push(html);
      }
    }

    const fittedBody = applyShrinkToFit(parts.join('\n'));
    rawPages.push(wrapInLabelPage(fittedBody, geometry, {
      className: options.className ?? 'printops-label-page',
      fontFamilyCss: PRINT_FONT_FAMILY,
      dataAttributes: { 'label-code': profile.code ?? '' },
    }));
  }

  const pages = rawPages.map((pageHtml) => withPrintFontFace(pageHtml));
  if (rawPages.length === 1) {
    return { html: pages[0]!, pages, pageCount: 1, warnings };
  }

  const sections = rawPages.map((pageHtml, index) => {
    const notLast = index < rawPages.length - 1;
    return `<section data-printops-page="${index + 1}" style="position:relative;display:block;width:${cssMm(geometry.page.widthMm)};height:${cssMm(geometry.page.heightMm)};margin:0;padding:0;overflow:hidden;box-sizing:border-box;break-inside:avoid;page-break-inside:avoid;${notLast ? 'break-after:page;page-break-after:always;' : ''}">${pageHtml}</section>`;
  }).join('');

  return {
    html: hoistPrintFontFace(withPrintFontFace(sections)),
    pages,
    pageCount: rawPages.length,
    warnings,
  };
}

function wrapStandaloneDocument(
  bodyHtml: string,
  geometry: LabelGeometry,
  title: string,
  multiPage: boolean,
): string {
  return '<!doctype html><html><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<title>${escapeHtml(title)}</title>`
    + `<style>@page{size:${cssMm(geometry.page.widthMm)} ${cssMm(geometry.page.heightMm)};margin:0}`
    + 'html,body{margin:0;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
    + (multiPage ? '[data-printops-page]:not(:last-child){break-after:page;page-break-after:always}' : '')
    + '</style></head><body>'
    + bodyHtml
    + '</body></html>';
}

/**
 * A complete standalone document for the HTML engine, in the profile's own
 * physical units: `@page` is the media, so the page the printer receives and
 * the page the preview draws are the same size.
 */
export function renderLabelDocumentHtml(profile: LabelDesignProfile, options: LabelPageOptions = {}): string {
  const geometry = resolveLabelPageGeometry(profile, options);
  return wrapStandaloneDocument(
    renderLabelPageHtml(profile, options),
    geometry,
    profile.name ?? profile.code ?? 'label',
    false,
  );
}

/**
 * Standalone HTML document(s) for single-page and multi-page repeating-row profiles.
 */
export function renderLabelPagesDocumentHtml(
  profile: LabelDesignProfile,
  options: LabelPagesOptions = {},
): RenderedLabelPagesDocument {
  const geometry = resolveLabelPageGeometry(profile, options);
  const title = profile.name ?? profile.code ?? 'label';
  const rendered = renderLabelPagesHtml(profile, options);
  return {
    html: wrapStandaloneDocument(rendered.html, geometry, title, rendered.pageCount > 1),
    pageDocuments: rendered.pages.map((pageHtml) => wrapStandaloneDocument(pageHtml, geometry, title, false)),
    pageCount: rendered.pageCount,
    warnings: rendered.warnings,
  };
}
