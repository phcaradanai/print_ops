import type { PaperProfile } from '@printerops/domain';
import { isFieldRotation, isRepeatRowDirection, PAPER_OUTPUT_POLICIES } from '@printerops/domain';
import {
  fieldContentFitsPaper,
  getOrientedPaperGeometry,
  IMAGE_DATA_URI_PATTERN,
  isMultiColumnEnabled,
  isStaticFieldType,
  isTilingLayout,
  LAYOUT_EPSILON_MM,
  MAX_IMAGE_DATA_URI_CHARS,
  MAX_LAYOUT_COLUMNS,
  MAX_REPEAT_GROUPS_PER_PROFILE,
  MAX_REPEAT_ROWS_PER_PAGE,
  maxFieldContentMm,
  maxFieldSymbolSizeMm,
  normaliseFieldRotation,
  offsetFieldForRow,
  PRINT_LINE_HEIGHT,
  qrQuietZoneUpperBoundMm,
  resolvePaperLayoutDiagnostic,
  resolveRenderTransform,
  resolveRepeatStepMm,
  type FieldContentBox,
} from '@printerops/shared';

export interface PaperProfileIssue {
  field: string;
  message: string;
}

/** The numeric/geometry subset every stored profile must satisfy. Mirrors the
 * dashboard editor's client-side rules (apps/web/src/features/paper-profiles/
 * model/validation.ts) so a direct API caller cannot store a profile the
 * editor itself would refuse — the print chain (template rendering, physical
 * previews, the WebView2 helper's page geometry) consumes these values as
 * trusted physical dimensions. */
type PaperProfileGeometry = Pick<
  PaperProfile,
  | 'widthMm'
  | 'heightMm'
  | 'dpi'
  | 'marginTopMm'
  | 'marginRightMm'
  | 'marginBottomMm'
  | 'marginLeftMm'
> & Partial<Pick<PaperProfile, 'orientation' | 'gapMm'>>;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function checkGeometry(profile: PaperProfileGeometry): PaperProfileIssue[] {
  const issues: PaperProfileIssue[] = [];
  const positive: Array<[keyof PaperProfileGeometry, string]> = [
    ['widthMm', 'widthMm must be a finite number greater than zero'],
    ['heightMm', 'heightMm must be a finite number greater than zero'],
    ['dpi', 'dpi must be a finite number greater than zero'],
  ];
  for (const [field, message] of positive) {
    if (!isFiniteNumber(profile[field]) || profile[field] <= 0) {
      issues.push({ field, message });
    }
  }
  const nonNegative: Array<keyof PaperProfileGeometry> = [
    'marginTopMm',
    'marginRightMm',
    'marginBottomMm',
    'marginLeftMm',
  ];
  for (const field of nonNegative) {
    if (!isFiniteNumber(profile[field]) || profile[field] < 0) {
      issues.push({ field, message: `${field} must be a finite number of at least zero` });
    }
  }
  if (issues.length > 0) return issues;

  if (profile.marginLeftMm + profile.marginRightMm >= profile.widthMm) {
    issues.push({
      field: 'margins',
      message: 'Left and right margins must leave a printable width greater than zero',
    });
  }
  if (profile.marginTopMm + profile.marginBottomMm >= profile.heightMm) {
    issues.push({
      field: 'margins',
      message: 'Top and bottom margins must leave a printable height greater than zero',
    });
  }
  return issues;
}

function checkTransformFields(body: Record<string, unknown>): PaperProfileIssue[] {
  const issues: PaperProfileIssue[] = [];
  if (
    'rotation' in body &&
    (typeof body['rotation'] !== 'number' || !Number.isFinite(body['rotation']) ||
      body['rotation'] < 0 || body['rotation'] >= 360)
  ) {
    issues.push({ field: 'rotation', message: 'rotation must be a finite number from 0 to less than 360' });
  }
  for (const field of ['flipHorizontal', 'flipVertical']) {
    if (field in body && typeof body[field] !== 'boolean') {
      issues.push({ field, message: `${field} must be a boolean` });
    }
  }
  return issues;
}
/**
 * The output policy decides whether an over-sized page prints at 100%, turns
 * the media, fits or crops. Four stored values are the whole vocabulary; a
 * typo must be a 400 at the door, not a silently ignored field that prints
 * something other than the operator chose.
 */
function checkOutputPolicy(body: Record<string, unknown>): PaperProfileIssue[] {
  const value = body['outputPolicy'];
  if (value === undefined) return [];
  if (typeof value === 'string' && (PAPER_OUTPUT_POLICIES as readonly string[]).includes(value)) return [];
  return [{
    field: 'outputPolicy',
    message: `outputPolicy must be one of ${PAPER_OUTPUT_POLICIES.map((policy) => `'${policy}'`).join(', ')}`,
  }];
}

function checkGapMm(body: Record<string, unknown>): PaperProfileIssue[] {
  const value = body['gapMm'];
  if (value !== undefined && (!isFiniteNumber(value) || value < 0)) {
    return [{ field: 'gapMm', message: 'gapMm must be a finite number of at least zero' }];
  }
  return [];
}

function checkLayout(
  body: Record<string, unknown>,
  profile: PaperProfileGeometry,
): PaperProfileIssue[] {
  if (!('layout' in body) || body['layout'] === undefined) return [];
  const raw = body['layout'];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return [{ field: 'layout', message: 'layout must be an object' }];
  }
  const layout = raw as Record<string, unknown>;
  // The persisted switch travels with the block: a non-boolean value must be a
  // 400, not silently read as "legacy" (which would change the print surface).
  if ('enabled' in layout && layout['enabled'] !== undefined && typeof layout['enabled'] !== 'boolean') {
    return [{ field: 'layout.enabled', message: 'layout.enabled must be a boolean' }];
  }
  if ('sizing' in layout && layout['sizing'] !== undefined
    && layout['sizing'] !== 'auto' && layout['sizing'] !== 'manual') {
    return [{ field: 'layout.sizing', message: "layout.sizing must be 'auto' or 'manual'" }];
  }
  // Switched off (or a legacy single label): the single-label workflow. The
  // stored cell, gap and row pitch are preserved but inert, so they cannot
  // block a save, and the tiling fit rule below does not apply.
  if (!isMultiColumnEnabled(layout as { enabled?: boolean; columns?: number })) return [];
  const columns = layout['columns'];
  // With the switch ON, `columns` is what makes the block a tiling descriptor, so
  // it is the only layout field that always has to be meaningful. Every other
  // cell field is inert for a single label: it is normalised at resolve time.
  if (!Number.isInteger(columns) || (columns as number) < 1 || (columns as number) > MAX_LAYOUT_COLUMNS) {
    return [{
      field: 'layout.columns',
      message: `layout.columns must be a whole number from 1 to ${MAX_LAYOUT_COLUMNS}`,
    }];
  }
  // A single label is valid by definition: the sheet is the label and the
  // printable area is the design surface.
  if (!isTilingLayout(layout)) return [];
  const issues: PaperProfileIssue[] = [];
  const positive: Array<[string, string]> = [
    ['cellWidthMm', 'layout.cellWidthMm must be a finite number greater than zero'],
    ['cellHeightMm', 'layout.cellHeightMm must be a finite number greater than zero'],
  ];
  for (const [field, message] of positive) {
    if (!isFiniteNumber(layout[field]) || (layout[field] as number) <= 0) {
      issues.push({ field: `layout.${field}`, message });
    }
  }
  // A legacy partial block (columns/cellWidthMm/cellHeightMm only) is accepted:
  // the missing gap and row pitch default to 0 and the cell height, exactly as
  // the shared normaliser does, so no comparison can ever see NaN.
  if ('rowPitchMm' in layout && layout['rowPitchMm'] !== undefined
    && (!isFiniteNumber(layout['rowPitchMm']) || (layout['rowPitchMm'] as number) <= 0)) {
    issues.push({ field: 'layout.rowPitchMm', message: 'layout.rowPitchMm must be a finite number greater than zero' });
  }
  if ('columnGapMm' in layout && layout['columnGapMm'] !== undefined
    && (!isFiniteNumber(layout['columnGapMm']) || (layout['columnGapMm'] as number) < 0)) {
    issues.push({
      field: 'layout.columnGapMm',
      message: 'layout.columnGapMm must be a finite number of at least zero',
    });
  }
  if (issues.length > 0) return issues;

  // One implementation of the fit rule, shared with the editor and the render
  // path: the oriented frame, one epsilon and the same numbers in every layer.
  const diagnostic = resolvePaperLayoutDiagnostic({
    widthMm: profile.widthMm,
    heightMm: profile.heightMm,
    marginTopMm: profile.marginTopMm,
    marginRightMm: profile.marginRightMm,
    marginBottomMm: profile.marginBottomMm,
    marginLeftMm: profile.marginLeftMm,
    orientation: profile.orientation === 'portrait' || profile.orientation === 'landscape'
      ? profile.orientation
      : profile.widthMm > profile.heightMm ? 'landscape' : 'portrait',
    dpi: profile.dpi,
    ...(profile.gapMm !== undefined ? { gapMm: profile.gapMm } : {}),
    layout: layout as {
      columns: number;
      cellWidthMm: number;
      cellHeightMm: number;
      columnGapMm: number;
      rowPitchMm: number;
    },
  });
  if (!diagnostic) return [];
  if (diagnostic.messageKey === 'layout.diagnostic.pitch') {
    const pitchMm = diagnostic.messageParams['pitchMm'];
    const pitchDots = diagnostic.messageParams['pitchDots'];
    const cellHeightMm = diagnostic.messageParams['cellHeightMm'];
    const cellHeightDots = diagnostic.messageParams['cellHeightDots'];
    const overlapMm = diagnostic.messageParams['overlapMm'];
    const overlapDots = diagnostic.messageParams['overlapDots'];
    issues.push({
      field: 'layout.rowPitchMm',
      message: `layout.rowPitchMm must be at least layout.cellHeightMm: the pitch is ${pitchMm} mm `
        + `(${pitchDots} dots) but each cell is ${cellHeightMm} mm (${cellHeightDots} dots) tall, `
        + `so consecutive rows overlap by ${overlapMm} mm (${overlapDots} dots)`,
    });
    return issues;
  }
  if (diagnostic.category === 'invalid-setting') {
    issues.push({ field: diagnostic.responsibleSetting, message: diagnostic.message });
    return issues;
  }
  // The stored cell frame is where the numbers an operator edits live, so the
  // two rules are reported against it; the printed sheet is named as printed.
  const widthBroken = diagnostic.required.usedWidthMm > diagnostic.maxCellWidthMm + LAYOUT_EPSILON_MM;
  const heightBroken = diagnostic.required.cellHeightMm > diagnostic.maxCellHeightMm + LAYOUT_EPSILON_MM;
  const sheet = `${diagnostic.sheet.widthMm.toFixed(2)} × ${diagnostic.sheet.heightMm.toFixed(2)} mm `
    + `(${diagnostic.sheet.widthDots} × ${diagnostic.sheet.heightDots} dots)`;
  if (widthBroken) {
    issues.push({
      field: 'layout',
      message: `layout cells and column gaps must fit the printable width: ${diagnostic.required.columns} × `
        + `${diagnostic.required.cellWidthMm.toFixed(2)} mm cells with ${diagnostic.required.columnGapMm.toFixed(2)} mm gaps need `
        + `${diagnostic.required.usedWidthMm.toFixed(2)} mm (${diagnostic.required.usedWidthDots} dots), but only `
        + `${diagnostic.maxCellWidthMm.toFixed(2)} mm (${diagnostic.maxCellWidthDots} dots) of the ${sheet} sheet is printable — `
        + `${(diagnostic.required.usedWidthMm - diagnostic.maxCellWidthMm).toFixed(2)} mm too wide`,
    });
  }
  if (heightBroken) {
    issues.push({
      field: 'layout.cellHeightMm',
      message: `layout.cellHeightMm must fit the printable height: the cell is `
        + `${diagnostic.required.cellHeightMm.toFixed(2)} mm (${diagnostic.required.cellHeightDots} dots) tall, but only `
        + `${diagnostic.maxCellHeightMm.toFixed(2)} mm (${diagnostic.maxCellHeightDots} dots) of the ${sheet} sheet is printable — `
        + `${(diagnostic.required.cellHeightMm - diagnostic.maxCellHeightMm).toFixed(2)} mm too tall`,
    });
  }
  return issues;
}

function checkFields(body: Record<string, unknown>): PaperProfileIssue[] {
  const rawFields = body['fields'];
  if (rawFields === undefined) return [];
  if (!Array.isArray(rawFields)) return [{ field: 'fields', message: 'fields must be an array' }];

  const widthMm = body['widthMm'];
  const heightMm = body['heightMm'];
  const marginTopMm = body['marginTopMm'];
  const marginRightMm = body['marginRightMm'];
  const marginBottomMm = body['marginBottomMm'];
  const marginLeftMm = body['marginLeftMm'];
  if (!isFiniteNumber(widthMm) || !isFiniteNumber(heightMm) ||
    !isFiniteNumber(marginTopMm) || !isFiniteNumber(marginRightMm) ||
    !isFiniteNumber(marginBottomMm) || !isFiniteNumber(marginLeftMm)) return [];

  const orientation = body['orientation'] === 'landscape'
    ? 'landscape'
    : body['orientation'] === 'portrait'
      ? 'portrait'
      : widthMm > heightMm ? 'landscape' : 'portrait';
  // Fields live in one printed cell when an active tiling repeats labels across
  // the media (paperProfileForCell), so check them against that cell. A profile
  // switched off keeps its columns but designs on the whole printable area.
  const layout = body['layout'] as Record<string, unknown> | undefined;
  const isGrid = isTilingLayout(layout)
    && isFiniteNumber(layout['cellWidthMm']) && isFiniteNumber(layout['cellHeightMm']);
  const geometry = getOrientedPaperGeometry(isGrid
    ? {
      widthMm: layout['cellWidthMm'] as number,
      heightMm: layout['cellHeightMm'] as number,
      marginTopMm: 0, marginRightMm: 0, marginBottomMm: 0, marginLeftMm: 0,
      orientation,
    }
    : { widthMm, heightMm, marginTopMm, marginRightMm, marginBottomMm, marginLeftMm, orientation });
  const transform = resolveRenderTransform({
    rotation: isFiniteNumber(body['rotation']) ? body['rotation'] : 0,
    flipHorizontal: typeof body['flipHorizontal'] === 'boolean' ? body['flipHorizontal'] : false,
    flipVertical: typeof body['flipVertical'] === 'boolean' ? body['flipVertical'] : false,
  });
  const issues: PaperProfileIssue[] = [];

  rawFields.forEach((rawField, index) => {
    if (!rawField || typeof rawField !== 'object' || Array.isArray(rawField)) {
      issues.push({ field: `fields.${index}`, message: 'field must be an object' });
      return;
    }
    const field = rawField as Record<string, unknown>;
    const fieldId = typeof field['id'] === 'string' && field['id'].trim() ? field['id'] : String(index);
    const type = String(field['type'] ?? '');
    const xMm = field['xMm'];
    const yMm = field['yMm'];
    if (!isFiniteNumber(xMm) || !isFiniteNumber(yMm)) {
      issues.push({ field: `fields.${fieldId}.position`, message: 'field position must be finite numbers' });
      return;
    }

    // bgColor lands inside a CSS style attribute: accept only #rrggbb.
    if (field['bgColor'] !== undefined && !(typeof field['bgColor'] === 'string' && /^#[0-9a-f]{6}$/i.test(field['bgColor']))) {
      issues.push({ field: `fields.${fieldId}.bgColor`, message: 'bgColor must be a #rrggbb hex color' });
      return;
    }
    if (field['shrinkToFit'] !== undefined && typeof field['shrinkToFit'] !== 'boolean') {
      issues.push({ field: `fields.${fieldId}.shrinkToFit`, message: 'shrinkToFit must be a boolean' });
      return;
    }
    for (const key of ['prefix', 'suffix', 'dateFormat'] as const) {
      const v = field[key];
      if (v !== undefined && !(typeof v === 'string' && v.length <= 40)) {
        issues.push({ field: `fields.${fieldId}.${key}`, message: `${key} must be a string of at most 40 characters` });
      }
    }
    const decimals = field['decimals'];
    if (decimals !== undefined && !(Number.isInteger(decimals) && (decimals as number) >= 0 && (decimals as number) <= 6)) {
      issues.push({ field: `fields.${fieldId}.decimals`, message: 'decimals must be an integer from 0 to 6' });
    }
    if (type === 'image') {
      const uri = field['imageDataUri'];
      // Lands in an <img src>: raster data URIs only, and bounded so a profile stays small.
      if (uri !== undefined && !(typeof uri === 'string' && uri.length <= MAX_IMAGE_DATA_URI_CHARS && IMAGE_DATA_URI_PATTERN.test(uri))) {
        issues.push({ field: `fields.${fieldId}.imageDataUri`, message: `imageDataUri must be a PNG or JPEG base64 data URI under ${MAX_IMAGE_DATA_URI_CHARS} characters` });
        return;
      }
    }
    const borderMm = field['borderMm'];
    if (borderMm !== undefined && !(isFiniteNumber(borderMm) && borderMm >= 0 && borderMm <= 10)) {
      issues.push({ field: `fields.${fieldId}.borderMm`, message: 'borderMm must be a number from 0 to 10' });
    }
    const maxLines = field['maxLines'];
    if (maxLines !== undefined && !(Number.isInteger(maxLines) && (maxLines as number) >= 1 && (maxLines as number) <= 20)) {
      issues.push({ field: `fields.${fieldId}.maxLines`, message: 'maxLines must be an integer from 1 to 20' });
    }
    if (field['thousands'] !== undefined && typeof field['thousands'] !== 'boolean') {
      issues.push({ field: `fields.${fieldId}.thousands`, message: 'thousands must be a boolean' });
    }
    const displayWidthMm = field['displayWidthMm'];
    if (displayWidthMm !== undefined && !(isFiniteNumber(displayWidthMm) && displayWidthMm > 0)) {
      issues.push({ field: `fields.${fieldId}.displayWidthMm`, message: 'displayWidthMm must be a finite number greater than zero' });
      return;
    }
    // A field rotation is a stored quarter turn, the only vocabulary every
    // transport can honour. An arbitrary angle (or a number-like string) is
    // refused here rather than snapped behind the caller's back: the model
    // must not carry an angle the native engines cannot print.
    const rotation = field['rotation'];
    if (rotation !== undefined && !isFieldRotation(rotation)) {
      issues.push({ field: `fields.${fieldId}.rotation`, message: 'rotation must be one of 0, 90, 180 or 270 degrees' });
      return;
    }

    const size = fieldSizeMm(field, type);
    if (!size) {
      issues.push({ field: `fields.${fieldId}.size`, message: fieldSizeRule(type) });
      return;
    }
    const box: FieldContentBox = {
      xMm,
      yMm,
      widthMm: size.widthMm,
      heightMm: size.heightMm,
      align: field['align'] === 'center' ? 'center' : field['align'] === 'right' ? 'right' : 'left',
      // The shared footprint maths turns the box about its anchor, so this
      // validator, the editor and the renderer all judge the same rectangle.
      rotationDeg: normaliseFieldRotation(rotation),
    };
    if (!fieldContentFitsPaper(geometry, transform, { ...box, widthMm: 0, heightMm: 0 })) {
      issues.push({
        field: `fields.${fieldId}`,
        message: `field anchor at X ${xMm.toFixed(1)} mm / Y ${yMm.toFixed(1)} mm is outside the transformed paper boundary`,
      });
      return;
    }
    // A text-like field prints one line of whatever the job payload carries, so
    // its stored size says nothing about the paper: only barcode and QR symbols
    // carry a physical size the paper must accept — plus a text box given a
    // fixed display width, which prints that wide whatever the value.
    const isTextLike = type !== 'barcode' && type !== 'qrcode' && !isStaticFieldType(type);
    if (isTextLike && box.widthMm === 0) return;
    if (fieldContentFitsPaper(geometry, transform, box)) return;
    if (isTextLike) {
      const { maxWidthMm } = maxFieldContentMm(geometry, transform, box);
      issues.push({
        field: `fields.${fieldId}.displayWidthMm`,
        message: `text box of ${box.widthMm.toFixed(1)} mm extends beyond the transformed paper boundary; at most ${maxWidthMm} mm fits at this anchor`,
      });
      return;
    }
    const limits = maxFieldSymbolSizeMm(geometry, transform, box);
    issues.push({
      field: `fields.${fieldId}`,
      message: `field of ${box.widthMm.toFixed(1)} × ${box.heightMm.toFixed(1)} mm extends beyond the transformed paper boundary; `
        + `at most ${limits.maxWidthMm} × ${limits.maxHeightMm} mm fits at this anchor after rotation`,
    });
  });
  return issues;
}

/** The numeric rule the explicit content size of a field must satisfy. */
function fieldSizeRule(type: string): string {
  if (type === 'qrcode') return 'qrSizeMm must be a finite number greater than zero';
  if (type === 'barcode') return 'barcodeWidthMm and barcodeHeightMm must be finite numbers greater than zero';
  if (isStaticFieldType(type)) return 'boxWidthMm and boxHeightMm must be finite numbers greater than zero';
  return 'fontSize must be a finite number greater than zero';
}

/** Printed content box of a field: the symbol's physical size, or a degenerate
 * box for text-like fields, whose printed width only exists at print time. */
function fieldSizeMm(field: Record<string, unknown>, type: string): { widthMm: number; heightMm: number } | undefined {
  if (type === 'qrcode') {
    const sizeMm = field['qrSizeMm'] ?? 20;
    if (!isFiniteNumber(sizeMm) || sizeMm <= 0) return undefined;
    const quietZoneMm = qrQuietZoneUpperBoundMm(sizeMm);
    return { widthMm: sizeMm + quietZoneMm * 2, heightMm: sizeMm + quietZoneMm * 2 };
  }
  if (isStaticFieldType(type)) {
    const widthMm = field['boxWidthMm'] ?? 20;
    const heightMm = field['boxHeightMm'] ?? 10;
    return isFiniteNumber(widthMm) && widthMm > 0 && isFiniteNumber(heightMm) && heightMm > 0
      ? { widthMm, heightMm }
      : undefined;
  }
  if (type === 'barcode') {
    const widthMm = field['barcodeWidthMm'] ?? 28;
    const heightMm = field['barcodeHeightMm'] ?? 12;
    return isFiniteNumber(widthMm) && widthMm > 0 && isFiniteNumber(heightMm) && heightMm > 0
      ? { widthMm, heightMm }
      : undefined;
  }
  const fontSize = field['fontSize'];
  const displayWidthMm = isFiniteNumber(field['displayWidthMm']) ? field['displayWidthMm'] : 0;
  return isFiniteNumber(fontSize) && fontSize > 0 ? { widthMm: displayWidthMm, heightMm: 0 } : undefined;
}

function resolveValidationGeometry(body: Record<string, unknown>) {
  const widthMm = body['widthMm'];
  const heightMm = body['heightMm'];
  const marginTopMm = body['marginTopMm'];
  const marginRightMm = body['marginRightMm'];
  const marginBottomMm = body['marginBottomMm'];
  const marginLeftMm = body['marginLeftMm'];
  if (!isFiniteNumber(widthMm) || !isFiniteNumber(heightMm) ||
    !isFiniteNumber(marginTopMm) || !isFiniteNumber(marginRightMm) ||
    !isFiniteNumber(marginBottomMm) || !isFiniteNumber(marginLeftMm)) return undefined;

  const orientation = body['orientation'] === 'landscape'
    ? 'landscape'
    : body['orientation'] === 'portrait'
      ? 'portrait'
      : widthMm > heightMm ? 'landscape' : 'portrait';
  const layout = body['layout'] as Record<string, unknown> | undefined;
  const isGrid = isTilingLayout(layout)
    && isFiniteNumber(layout['cellWidthMm']) && isFiniteNumber(layout['cellHeightMm']);
  const geometry = getOrientedPaperGeometry(isGrid
    ? {
      widthMm: layout['cellWidthMm'] as number,
      heightMm: layout['cellHeightMm'] as number,
      marginTopMm: 0, marginRightMm: 0, marginBottomMm: 0, marginLeftMm: 0,
      orientation,
    }
    : { widthMm, heightMm, marginTopMm, marginRightMm, marginBottomMm, marginLeftMm, orientation });
  const transform = resolveRenderTransform({
    rotation: isFiniteNumber(body['rotation']) ? body['rotation'] : 0,
    flipHorizontal: typeof body['flipHorizontal'] === 'boolean' ? body['flipHorizontal'] : false,
    flipVertical: typeof body['flipVertical'] === 'boolean' ? body['flipVertical'] : false,
  });
  return { geometry, transform };
}

function checkRepeatGroups(body: Record<string, unknown>): PaperProfileIssue[] {
  const rawGroups = body['repeatGroups'];
  const rawFields = Array.isArray(body['fields']) ? body['fields'] : [];
  const issues: PaperProfileIssue[] = [];

  if (rawGroups === undefined) {
    rawFields.forEach((rawField, index) => {
      if (!rawField || typeof rawField !== 'object' || Array.isArray(rawField)) return;
      const field = rawField as Record<string, unknown>;
      const ref = field['repeatGroupId'];
      if (ref !== undefined && ref !== '') {
        const fieldId = typeof field['id'] === 'string' && field['id'].trim() ? field['id'] : String(index);
        issues.push({
          field: `fields.${fieldId}.repeatGroupId`,
          message: `repeatGroupId '${String(ref)}' does not match any group in repeatGroups`,
        });
      }
    });
    return issues;
  }

  if (!Array.isArray(rawGroups)) {
    return [{ field: 'repeatGroups', message: 'repeatGroups must be an array' }];
  }
  if (rawGroups.length > MAX_REPEAT_GROUPS_PER_PROFILE) {
    issues.push({
      field: 'repeatGroups',
      message: `At most ${MAX_REPEAT_GROUPS_PER_PROFILE} repeating row group is allowed per paper profile`,
    });
  }

  const validGroupIds = new Set<string>();
  type ValidGroup = { id: string; name: string; rowPitchMm: number; rowsPerPage: number; direction?: string };
  const validGroups: ValidGroup[] = [];

  rawGroups.forEach((rawGroup, index) => {
    if (!rawGroup || typeof rawGroup !== 'object' || Array.isArray(rawGroup)) {
      issues.push({ field: `repeatGroups.${index}`, message: 'repeatGroup must be an object' });
      return;
    }
    const group = rawGroup as Record<string, unknown>;
    const rawId = typeof group['id'] === 'string' ? group['id'].trim() : '';
    const groupKey = rawId || String(index);
    if (!rawId || rawId.length > 64) {
      issues.push({ field: `repeatGroups.${groupKey}.id`, message: 'repeatGroup id must be a non-empty string up to 64 characters' });
      return;
    }
    if (validGroupIds.has(rawId)) {
      issues.push({ field: `repeatGroups.${rawId}.id`, message: `duplicate repeatGroup id '${rawId}'` });
      return;
    }
    const name = typeof group['name'] === 'string' ? group['name'].trim() : '';
    if (!name || name.length > 100) {
      issues.push({ field: `repeatGroups.${rawId}.name`, message: 'repeatGroup name must be a non-empty string up to 100 characters' });
    }
    const arrayKey = typeof group['arrayKey'] === 'string' ? group['arrayKey'].trim() : '';
    if (!arrayKey || arrayKey.length > 120) {
      issues.push({ field: `repeatGroups.${rawId}.arrayKey`, message: 'repeatGroup arrayKey must be a non-empty string up to 120 characters' });
    }
    const rowPitchMm = group['rowPitchMm'];
    const validPitch = isFiniteNumber(rowPitchMm) && rowPitchMm > 0;
    if (!validPitch) {
      issues.push({ field: `repeatGroups.${rawId}.rowPitchMm`, message: 'rowPitchMm must be a finite number greater than zero' });
    }
    const rowsPerPage = group['rowsPerPage'];
    const validRows = Number.isInteger(rowsPerPage) && (rowsPerPage as number) >= 1 && (rowsPerPage as number) <= MAX_REPEAT_ROWS_PER_PAGE;
    if (!validRows) {
      issues.push({
        field: `repeatGroups.${rawId}.rowsPerPage`,
        message: `rowsPerPage must be an integer between 1 and ${MAX_REPEAT_ROWS_PER_PAGE}`,
      });
    }
    const direction = group['direction'];
    if (direction !== undefined && !isRepeatRowDirection(direction)) {
      issues.push({
        field: `repeatGroups.${rawId}.direction`,
        message: "direction must be one of 'auto', 'down', 'right', 'left', or 'up'",
      });
    }
    validGroupIds.add(rawId);
    if (validPitch && validRows) {
      validGroups.push({
        id: rawId,
        name: name || rawId,
        rowPitchMm: rowPitchMm as number,
        rowsPerPage: rowsPerPage as number,
        ...(typeof direction === 'string' ? { direction } : {}),
      });
    }
  });

  rawFields.forEach((rawField, index) => {
    if (!rawField || typeof rawField !== 'object' || Array.isArray(rawField)) return;
    const field = rawField as Record<string, unknown>;
    const ref = field['repeatGroupId'];
    if (ref === undefined) return;
    const fieldId = typeof field['id'] === 'string' && field['id'].trim() ? field['id'] : String(index);
    if (typeof ref !== 'string' || !ref.trim() || !validGroupIds.has(ref.trim())) {
      issues.push({
        field: `fields.${fieldId}.repeatGroupId`,
        message: `repeatGroupId '${String(ref)}' does not match any group in repeatGroups`,
      });
    }
  });

  const resolved = resolveValidationGeometry(body);
  if (!resolved) return issues;
  const { geometry, transform } = resolved;

  for (const group of validGroups) {
    const members = rawFields.filter((rawField): rawField is Record<string, unknown> => (
      Boolean(rawField && typeof rawField === 'object' && !Array.isArray(rawField))
      && (rawField as Record<string, unknown>)['repeatGroupId'] === group.id
      && isFiniteNumber((rawField as Record<string, unknown>)['xMm'])
      && isFiniteNumber((rawField as Record<string, unknown>)['yMm'])
    ));
    if (members.length === 0 || group.rowsPerPage <= 1) continue;
    const step = resolveRepeatStepMm(
      { rowPitchMm: group.rowPitchMm, ...(group.direction ? { direction: group.direction as 'auto' | 'down' | 'right' | 'left' | 'up' } : {}) },
      members.map((m) => ({ rotation: isFiniteNumber(m['rotation']) ? m['rotation'] : 0 })),
    );
    const lastRowIndex = group.rowsPerPage - 1;
    for (const member of members) {
      const type = String(member['type'] ?? '');
      const shifted = offsetFieldForRow(
        { xMm: member['xMm'] as number, yMm: member['yMm'] as number },
        step,
        lastRowIndex,
      );
      const size = fieldSizeMm(member, type);
      if (!size) continue;
      const isTextLike = type !== 'barcode' && type !== 'qrcode' && !isStaticFieldType(type);
      const fontSize = isFiniteNumber(member['fontSize']) ? member['fontSize'] : 0;
      const lines = isTextLike && isFiniteNumber(member['displayWidthMm']) && Number.isInteger(member['maxLines']) && (member['maxLines'] as number) > 1
        ? (member['maxLines'] as number)
        : 1;
      const heightMm = isTextLike ? ((fontSize * 25.4 * PRINT_LINE_HEIGHT) / 72) * lines : size.heightMm;
      const box: FieldContentBox = {
        xMm: shifted.xMm,
        yMm: shifted.yMm,
        widthMm: size.widthMm,
        heightMm,
        align: member['align'] === 'center' ? 'center' : member['align'] === 'right' ? 'right' : 'left',
        rotationDeg: normaliseFieldRotation(member['rotation']),
      };
      if (!fieldContentFitsPaper(geometry, transform, { ...box, widthMm: 0, heightMm: 0 })
        || !fieldContentFitsPaper(geometry, transform, box)) {
        const label = String(member['label'] || member['key'] || member['id'] || 'field');
        issues.push({
          field: `repeatGroups.${group.id}.rowsPerPage`,
          message: `repeatGroup '${group.name}' row ${group.rowsPerPage} for field '${label}' extends beyond the paper boundary`,
        });
        break;
      }
    }
  }

  return issues;
}

/** Validates a complete profile body for creation. */
export function validatePaperProfileCreate(body: Record<string, unknown>): PaperProfileIssue[] {
  const issues: PaperProfileIssue[] = [];
  if (typeof body['code'] !== 'string' || !body['code'].trim()) {
    issues.push({ field: 'code', message: 'code is required' });
  }
  if (typeof body['name'] !== 'string' || !body['name'].trim()) {
    issues.push({ field: 'name', message: 'name is required' });
  }
  if (body['orientation'] !== undefined && body['orientation'] !== 'portrait' && body['orientation'] !== 'landscape') {
    issues.push({ field: 'orientation', message: "orientation must be 'portrait' or 'landscape'" });
  }
  if (body['unit'] !== undefined && body['unit'] !== 'mm' && body['unit'] !== 'inch') {
    issues.push({ field: 'unit', message: "unit must be 'mm' or 'inch'" });
  }
  issues.push(...checkTransformFields(body));
  issues.push(...checkGapMm(body));
  issues.push(...checkOutputPolicy(body));
  issues.push(...checkGeometry(body as unknown as PaperProfileGeometry));
  if (issues.length === 0) {
    issues.push(...checkLayout(body, body as unknown as PaperProfileGeometry));
    issues.push(...checkFields(body));
    issues.push(...checkRepeatGroups(body));
  }
  return issues;
}

/** Validates a partial update by checking the merged result — a patch that
 * only touches margins can still make an existing profile unprintable. */
export function validatePaperProfileUpdate(
  current: PaperProfile,
  patch: Record<string, unknown>,
): PaperProfileIssue[] {
  const issues: PaperProfileIssue[] = [];
  if ('code' in patch && (typeof patch['code'] !== 'string' || !patch['code'].trim())) {
    issues.push({ field: 'code', message: 'code cannot be empty' });
  }
  if ('name' in patch && (typeof patch['name'] !== 'string' || !patch['name'].trim())) {
    issues.push({ field: 'name', message: 'name cannot be empty' });
  }
  if ('orientation' in patch && patch['orientation'] !== 'portrait' && patch['orientation'] !== 'landscape') {
    issues.push({ field: 'orientation', message: "orientation must be 'portrait' or 'landscape'" });
  }
  if ('unit' in patch && patch['unit'] !== 'mm' && patch['unit'] !== 'inch') {
    issues.push({ field: 'unit', message: "unit must be 'mm' or 'inch'" });
  }
  issues.push(...checkTransformFields(patch));
  issues.push(...checkGapMm(patch));
  issues.push(...checkOutputPolicy(patch));
  const merged: PaperProfileGeometry = {
    widthMm: current.widthMm,
    heightMm: current.heightMm,
    dpi: current.dpi,
    marginTopMm: current.marginTopMm,
    marginRightMm: current.marginRightMm,
    marginBottomMm: current.marginBottomMm,
    marginLeftMm: current.marginLeftMm,
    orientation: current.orientation,
    gapMm: current.gapMm ?? 0,
    ...(Object.fromEntries(
      Object.entries(patch).filter(([key]) =>
        ['widthMm', 'heightMm', 'dpi', 'marginTopMm', 'marginRightMm', 'marginBottomMm', 'marginLeftMm'].includes(key),
      ),
    ) as Partial<PaperProfileGeometry>),
  };
  issues.push(...checkGeometry(merged));
  if (issues.length === 0) {
    const layoutBody: Record<string, unknown> = {
      layout: 'layout' in patch ? patch['layout'] : current.layout,
      ...(patch['orientation'] !== undefined ? { orientation: patch['orientation'] } : {}),
      ...(patch['gapMm'] !== undefined ? { gapMm: patch['gapMm'] } : {}),
    };
    const mergedForFields = {
      ...current,
      ...patch,
      fields: 'fields' in patch ? patch['fields'] : current.fields,
      repeatGroups: 'repeatGroups' in patch ? patch['repeatGroups'] : current.repeatGroups,
      ...merged,
    };
    issues.push(...checkLayout(layoutBody, merged));
    issues.push(...checkFields(mergedForFields));
    issues.push(...checkRepeatGroups(mergedForFields));
  }
  return issues;
}

/** Coerces an import row's numeric field: absent/empty keeps the legacy
 * default, but a present value that is not a valid number is an error rather
 * than being silently replaced. */
export function coerceImportNumber(
  value: unknown,
  fallback: number,
): { value: number } | { invalid: true } {
  if (value === undefined || value === null || value === '') return { value: fallback };
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return { invalid: true };
  return { value: parsed };
}
