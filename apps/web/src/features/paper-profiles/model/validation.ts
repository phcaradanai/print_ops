import {
  fieldContentBounds,
  fieldContentFitsPaper,
  isMultiColumnEnabled,
  isTilingLayout,
  LAYOUT_EPSILON_MM,
  maxFieldContentMm,
  maxFieldSymbolSizeMm,
  MAX_LAYOUT_COLUMNS,
  MAX_REPEAT_GROUPS_PER_PROFILE,
  MAX_REPEAT_ROWS_PER_PAGE,
  normaliseFieldRotation,
  offsetFieldForRow,
  PRINT_LINE_HEIGHT,
  qrQuietZoneUpperBoundMm,
  resolvePaperLayoutDiagnostic,
  resolveRenderTransform,
  resolveRepeatStepMm,
  type PaperLayoutFieldBox,
  resolveRenderTransformFrame,
  type FieldContentBounds,
  type FieldContentBox,
  type PaperLayoutDiagnostic,
  formatFieldValue,
  isStaticFieldType,
  staticBoxMm,
} from '@printerops/shared';
import { isRepeatRowDirection, PAPER_OUTPUT_POLICIES } from '@printerops/domain';
import type { DynamicField, PaperForm, ValidationIssue } from './types.js';
import { DEFAULT_BARCODE_HEIGHT_MM, DEFAULT_BARCODE_WIDTH_MM, DEFAULT_QR_SIZE_MM } from './defaults.js';
import { getDesignPaperGeometry } from './geometry.js';
import { measureFieldBoxMm } from './outputGeometry.js';

type PaperFormForValidation = Pick<
  PaperForm,
  | 'name'
  | 'widthMm'
  | 'heightMm'
  | 'gapMm'
  | 'dpi'
  | 'marginTopMm'
  | 'marginRightMm'
  | 'marginBottomMm'
  | 'marginLeftMm'
  | 'layout'
> & Partial<Pick<PaperForm, 'orientation' | 'rotation' | 'flipHorizontal' | 'flipVertical' | 'outputPolicy'>>;

/**
 * The output policy is one of four stored values. A form can only carry one of
 * them (the type says so), but a restored version, an imported file or a stale
 * draft is just data — so the editor refuses anything else instead of saving a
 * policy no transport can print.
 */
function validateOutputPolicy(form: PaperFormForValidation): ValidationIssue[] {
  const policy = form.outputPolicy;
  if (policy === undefined) return [];
  if ((PAPER_OUTPUT_POLICIES as readonly string[]).includes(policy)) return [];
  return [{ field: 'outputPolicy', messageKey: 'validation.outputPolicy' }];
}

/** The orientation a form prints in; the natural one when the form has none. */
function formOrientation(form: PaperFormForValidation): 'portrait' | 'landscape' {
  if (form.orientation === 'portrait' || form.orientation === 'landscape') return form.orientation;
  return form.widthMm > form.heightMm ? 'landscape' : 'portrait';
}

/**
 * The structured layout diagnostic for a form, or `null` when the layout is
 * valid (or absent, or a single label). The editor's diagnostics card and the
 * save validator both read this one object, so what the operator is told and
 * what blocks a save cannot drift apart.
 */
/** One field's physical box in the stored printable frame, for the diagnostic. */
function fieldLayoutBox(field: DynamicField): PaperLayoutFieldBox {
  const box = measureFieldBoxMm(field);
  return {
    id: field.id,
    name: field.label || field.key || field.id,
    xMm: Number.isFinite(field.xMm) ? field.xMm : 0,
    yMm: Number.isFinite(field.yMm) ? field.yMm : 0,
    widthMm: box.widthMm,
    heightMm: box.heightMm,
    align: field.align,
    ...(field.rotation !== undefined ? { rotationDeg: field.rotation } : {}),
  };
}

/**
 * The structured layout diagnostic for a form, or `null` when the layout is
 * valid (or absent, or a single label). The editor's diagnostics card and the
 * save validator both read this one object, so what the operator is told and
 * what blocks a save cannot drift apart.
 *
 * Pass the fields when the caller can measure them: with a tiling active, a
 * field whose footprint leaves cell 1 is clipped by the printed cell, and the
 * diagnostic reports it (category `field-outside-cell`).
 */
export function paperLayoutDiagnostic(
  form: PaperFormForValidation,
  fields?: readonly DynamicField[],
): PaperLayoutDiagnostic | null {
  if (!form.layout) return null;
  return resolvePaperLayoutDiagnostic({
    widthMm: form.widthMm,
    heightMm: form.heightMm,
    marginTopMm: form.marginTopMm,
    marginRightMm: form.marginRightMm,
    marginBottomMm: form.marginBottomMm,
    marginLeftMm: form.marginLeftMm,
    orientation: formOrientation(form),
    dpi: form.dpi,
    ...(form.gapMm !== undefined ? { gapMm: form.gapMm } : {}),
    ...(fields && fields.length > 0 ? { fields: fields.map(fieldLayoutBox) } : {}),
    layout: form.layout,
  });
}

function validateLayout(form: PaperFormForValidation): ValidationIssue[] {
  const layout = form.layout;
  if (!layout) return [];
  // The persisted switch decides whether the block is live. OFF is the
  // single-label workflow: the cell, gap and row pitch are preserved but inert,
  // so none of them may block a save.
  if (!isMultiColumnEnabled(layout)) return [];
  // With the switch ON, `columns` is what makes the block a tiling descriptor, so
  // it is the one field that is always meaningful. The other cell fields are
  // inert for a single label and are normalised at resolve time, never refused.
  if (!Number.isInteger(layout.columns) || layout.columns < 1 || layout.columns > MAX_LAYOUT_COLUMNS) {
    return [{ field: 'layout.columns', messageKey: 'validation.layoutColumns', params: { max: MAX_LAYOUT_COLUMNS } }];
  }
  // A single label is valid by definition: the sheet is the label and the
  // printable area is the design surface. The stored cell is inert.
  if (!isTilingLayout(layout)) return [];
  const issues: ValidationIssue[] = [];
  const finitePositive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0;
  // A legacy partial block (columns/cellWidthMm/cellHeightMm only) is accepted:
  // the missing gap and row pitch default to 0 and the cell height, exactly as
  // the shared normaliser and the domain resolver do, so nothing sees NaN.
  if (layout.cellWidthMm !== undefined && !finitePositive(layout.cellWidthMm)) issues.push({ field: 'layout.cellWidthMm', messageKey: 'validation.layoutPositive' });
  if (layout.cellHeightMm !== undefined && !finitePositive(layout.cellHeightMm)) issues.push({ field: 'layout.cellHeightMm', messageKey: 'validation.layoutPositive' });
  if (layout.columnGapMm !== undefined && (typeof layout.columnGapMm !== 'number' || !Number.isFinite(layout.columnGapMm) || layout.columnGapMm < 0)) issues.push({ field: 'layout.columnGapMm', messageKey: 'validation.layoutGap' });
  if (layout.rowPitchMm !== undefined && !finitePositive(layout.rowPitchMm)) issues.push({ field: 'layout.rowPitchMm', messageKey: 'validation.layoutPositive' });
  if (issues.length > 0) return issues;
  const diagnostic = paperLayoutDiagnostic(form);
  if (!diagnostic || diagnostic.severity !== 'error') return issues;
  if (diagnostic.messageKey === 'layout.diagnostic.pitch') {
    // The row-pitch rule is a real tiling rule: rows would overlap.
    issues.push({
      field: 'layout.rowPitchMm',
      messageKey: 'validation.layoutPitch',
      params: {
        pitchMm: diagnostic.messageParams['pitchMm'] ?? 0,
        cellHeightMm: diagnostic.messageParams['cellHeightMm'] ?? 0,
        overlapMm: diagnostic.messageParams['overlapMm'] ?? 0,
      },
    });
    return issues;
  }
  if (diagnostic.category === 'invalid-setting') {
    // A stored value cannot describe a tiling at all.
    const field = diagnostic.responsibleSetting === 'layout.cellWidthMm'
      ? 'layout.cellWidthMm'
      : diagnostic.responsibleSetting === 'layout.columnGapMm' ? 'layout.columnGapMm' : 'layout.rowPitchMm';
    issues.push({ field, messageKey: 'validation.layoutPositive' });
    return issues;
  }
  const widthBroken = diagnostic.overflow.widthMm > LAYOUT_EPSILON_MM;
  const heightBroken = diagnostic.overflow.heightMm > LAYOUT_EPSILON_MM;
  if (widthBroken) {
    issues.push({
      // A width overflow is the columns/gaps setting; only when the cells
      // individually cannot fit is the cell width itself the offender.
      field: diagnostic.required.usedWidthMm > diagnostic.maxCellWidthMm + LAYOUT_EPSILON_MM
        ? 'layout'
        : 'layout.cellWidthMm',
      messageKey: 'validation.layoutDoesNotFitWidth',
      params: {
        requiredMm: diagnostic.required.widthMm,
        requiredDots: diagnostic.required.widthDots,
        printableMm: diagnostic.printable.widthMm,
        printableDots: diagnostic.printable.widthDots,
        overflowMm: diagnostic.overflow.widthMm,
        overflowDots: diagnostic.overflow.widthDots,
      },
    });
  }
  if (heightBroken) {
    issues.push({
      field: 'layout.cellHeightMm',
      messageKey: 'validation.layoutDoesNotFitHeight',
      params: {
        requiredMm: diagnostic.required.heightMm,
        requiredDots: diagnostic.required.heightDots,
        printableMm: diagnostic.printable.heightMm,
        printableDots: diagnostic.printable.heightDots,
        overflowMm: diagnostic.overflow.heightMm,
        overflowDots: diagnostic.overflow.heightDots,
      },
    });
  }
  return issues;
}

export function validatePaperForm(form: PaperFormForValidation): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!form.name.trim()) issues.push({ field: 'name', messageKey: 'validation.nameRequired' });
  if (form.widthMm <= 0) issues.push({ field: 'widthMm', messageKey: 'validation.dimensionsPositive' });
  if (form.heightMm <= 0) issues.push({ field: 'heightMm', messageKey: 'validation.dimensionsPositive' });
  if (form.dpi <= 0) issues.push({ field: 'dpi', messageKey: 'validation.dpiPositive' });
  if (form.rotation !== undefined && (!Number.isFinite(form.rotation) || form.rotation < 0 || form.rotation >= 360)) {
    issues.push({ field: 'rotation', messageKey: 'validation.rotationRange' });
  }
  if (form.flipHorizontal !== undefined && typeof form.flipHorizontal !== 'boolean') {
    issues.push({ field: 'flipHorizontal', messageKey: 'validation.boolean' });
  }
  if (form.flipVertical !== undefined && typeof form.flipVertical !== 'boolean') {
    issues.push({ field: 'flipVertical', messageKey: 'validation.boolean' });
  }
  if (form.gapMm !== undefined && (!Number.isFinite(form.gapMm) || form.gapMm < 0)) issues.push({ field: 'gapMm', messageKey: 'validation.gapNonNegative' });
  issues.push(...validateOutputPolicy(form));
  if (form.marginTopMm < 0) issues.push({ field: 'marginTopMm', messageKey: 'validation.marginsNonNegative' });
  if (form.marginRightMm < 0) issues.push({ field: 'marginRightMm', messageKey: 'validation.marginsNonNegative' });
  if (form.marginBottomMm < 0) issues.push({ field: 'marginBottomMm', messageKey: 'validation.marginsNonNegative' });
  if (form.marginLeftMm < 0) issues.push({ field: 'marginLeftMm', messageKey: 'validation.marginsNonNegative' });
  if (form.marginLeftMm + form.marginRightMm >= form.widthMm) {
    issues.push({ field: 'margins', messageKey: 'validation.marginsExceedWidth' });
  }
  if (form.marginTopMm + form.marginBottomMm >= form.heightMm) {
    issues.push({ field: 'margins', messageKey: 'validation.marginsExceedHeight' });
  }
  issues.push(...validateLayout(form));
  return issues;
}

/**
 * Text advance estimate, deliberately crude and shared with nothing else: a
 * glyph is `TEXT_GLYPH_ADVANCE_EM` of the font size wide and a line is
 * `TEXT_LINE_HEIGHT_EM` tall. It over-estimates proportional lowercase and
 * under-estimates wide scripts, so it only ever quotes a character budget or
 * warns an operator — it never moves a field on its own.
 */
const TEXT_GLYPH_ADVANCE_EM = 0.6;
const TEXT_LINE_HEIGHT_EM = 1.2;

/** Advance width of one glyph at `fontSizePt`, in millimetres. */
export function textGlyphWidthMm(fontSizePt: number): number {
  if (!Number.isFinite(fontSizePt) || fontSizePt <= 0) return 0;
  return (fontSizePt * 25.4 * TEXT_GLYPH_ADVANCE_EM) / 72;
}

/** One-line text box estimate: `text.length` glyphs wide, one line high. */
export function estimateTextFieldSizeMm(text: string, fontSizePt: number): { widthMm: number; heightMm: number } {
  const glyphWidthMm = textGlyphWidthMm(fontSizePt);
  return {
    widthMm: Math.max(glyphWidthMm, text.length * glyphWidthMm),
    heightMm: (fontSizePt * 25.4 * TEXT_LINE_HEIGHT_EM) / 72,
  };
}

/**
 * Characters that still fit on one line in `availableWidthMm` at `fontSizePt`,
 * floored so the quoted budget never names a count that itself overflows.
 */
export function textFieldMaxCharacters(availableWidthMm: number, fontSizePt: number): number {
  const glyphWidthMm = textGlyphWidthMm(fontSizePt);
  if (glyphWidthMm <= 0 || !Number.isFinite(availableWidthMm) || availableWidthMm <= 0) return 0;
  return Math.floor((availableWidthMm - 1e-9) / glyphWidthMm);
}

/** Fixed-size boxes (barcodes, QR, shapes, images): their size, not text, decides the fit. */
function isMachineReadableField(field: DynamicField): boolean {
  return field.type === 'barcode' || field.type === 'qrcode' || isStaticFieldType(field.type);
}

/** Text a field is measured with while nothing has been printed yet. */
function sampleTextForField(field: DynamicField): string {
  return formatFieldValue(field, field.defaultValue || field.label || field.key || 'field');
}

export function getDynamicFieldSize(field: DynamicField): { widthMm: number; heightMm: number } {
  if (field.type === 'qrcode') {
    const sizeMm = field.qrSizeMm ?? DEFAULT_QR_SIZE_MM;
    const quietZoneMm = qrQuietZoneUpperBoundMm(sizeMm);
    return { widthMm: sizeMm + quietZoneMm * 2, heightMm: sizeMm + quietZoneMm * 2 };
  }
  if (isStaticFieldType(field.type)) return staticBoxMm(field);
  if (field.type === 'barcode') {
    return {
      widthMm: field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM,
      heightMm: field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM,
    };
  }
  const size = estimateTextFieldSizeMm(sampleTextForField(field), field.fontSize);
  if (!field.displayWidthMm) return size;
  const lines = field.maxLines && field.maxLines > 1 ? field.maxLines : 1;
  return { widthMm: field.displayWidthMm, heightMm: size.heightMm * lines };
}

export function getDynamicFieldContentBox(field: DynamicField): FieldContentBox {
  const size = getDynamicFieldSize(field);
  return {
    xMm: field.xMm,
    yMm: field.yMm,
    widthMm: size.widthMm,
    heightMm: size.heightMm,
    align: field.align,
    // The field's own quarter turn, normalised by the shared rule. Diagnostics,
    // the size limits and the overflow checks all judge the *turned* footprint,
    // i.e. the same four corners the renderer draws and every transport prints.
    rotationDeg: normaliseFieldRotation(field.rotation),
  };
}

/** Frame-relative bounds of the field's printed content, in millimetres. */
export function getDynamicFieldTransformedBounds(form: PaperForm, field: DynamicField): FieldContentBounds {
  return fieldContentBounds(getDesignPaperGeometry(form), resolveRenderTransform(form), getDynamicFieldContentBox(field));
}

export interface DynamicFieldLimits {
  maxWidthMm: number;
  maxHeightMm: number;
  /** Characters that fit on one line, or null for barcode/QR codes, whose
   * limits are the box itself. */
  maxChars: number | null;
  charWidthMm: number | null;
  /** Whether the anchor itself — not just the content — is on the paper. */
  anchorInsidePaper: boolean;
}

/** What this field can still hold at its position, rotation and font size. */
export function getDynamicFieldLimits(form: PaperForm, field: DynamicField): DynamicFieldLimits | null {
  const geometry = getDesignPaperGeometry(form);
  const transform = resolveRenderTransform(form);
  const frame = resolveRenderTransformFrame(geometry.widthMm, geometry.heightMm, transform);
  if (![geometry.widthMm, geometry.heightMm, frame.width, frame.height].every(Number.isFinite)) return null;
  const box = getDynamicFieldContentBox(field);
  const isText = !isMachineReadableField(field);
  // Text keeps its font size, so only the width can grow; a symbol keeps its
  // shape, so both sides grow together.
  const limits = isText
    ? maxFieldContentMm(geometry, transform, box)
    : maxFieldSymbolSizeMm(geometry, transform, box);
  return {
    maxWidthMm: limits.maxWidthMm,
    maxHeightMm: limits.maxHeightMm,
    charWidthMm: isText ? textGlyphWidthMm(field.fontSize) : null,
    maxChars: isText ? textFieldMaxCharacters(limits.maxWidthMm, field.fontSize) : null,
    anchorInsidePaper: fieldContentFitsPaper(geometry, transform, { ...box, widthMm: 0, heightMm: 0 }),
  };
}

export interface DynamicFieldDiagnostics {
  /** Blocking: the profile cannot print this field where it is configured. */
  errors: ValidationIssue[];
  /** Content that prints clipped. The payload decides the real width, so this
   * warns instead of blocking a save. */
  warnings: ValidationIssue[];
}

export function validateDynamicFieldDiagnostics(form: PaperForm, fields: DynamicField[]): DynamicFieldDiagnostics {
  const geometry = getDesignPaperGeometry(form);
  const transform = resolveRenderTransform(form);
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  for (const field of fields) {
    const box = getDynamicFieldContentBox(field);
    const name = field.label.trim() || field.key.trim() || field.id;
    if (!fieldContentFitsPaper(geometry, transform, { ...box, widthMm: 0, heightMm: 0 })) {
      errors.push({
        field: `fields.${field.id}`,
        messageKey: 'validation.fieldAnchorOutsidePaper',
        params: { name, xMm: Number(field.xMm.toFixed(1)), yMm: Number(field.yMm.toFixed(1)) },
      });
      continue;
    }
    if (fieldContentFitsPaper(geometry, transform, box)) continue;
    if (isMachineReadableField(field)) {
      const limits = maxFieldSymbolSizeMm(geometry, transform, box);
      errors.push({
        field: `fields.${field.id}`,
        messageKey: 'validation.fieldOutsidePaper',
        params: {
          name,
          widthMm: Number(box.widthMm.toFixed(1)),
          heightMm: Number(box.heightMm.toFixed(1)),
          maxWidthMm: limits.maxWidthMm,
          maxHeightMm: limits.maxHeightMm,
        },
      });
      continue;
    }
    const limits = maxFieldContentMm(geometry, transform, box);
    warnings.push({
      field: `fields.${field.id}`,
      messageKey: 'validation.fieldTextOverflow',
      params: {
        name,
        chars: sampleTextForField(field).length,
        maxChars: textFieldMaxCharacters(limits.maxWidthMm, field.fontSize),
        fontSize: field.fontSize,
      },
    });
  }
  errors.push(...validateRepeatGroups(form, fields));
  return { errors, warnings };
}

/** Validates repeating row groups and checks the final row (`rowsPerPage - 1`) fits the paper. */
export function validateRepeatGroups(form: PaperForm, fields: DynamicField[]): ValidationIssue[] {
  const groups = form.repeatGroups ?? [];
  const issues: ValidationIssue[] = [];
  if (groups.length === 0) {
    for (const field of fields) {
      if (field.repeatGroupId) {
        issues.push({
          field: `fields.${field.id}`,
          messageKey: 'validation.repeatGroupDanglingField',
          params: { name: field.label || field.key || field.id },
        });
      }
    }
    return issues;
  }
  if (groups.length > MAX_REPEAT_GROUPS_PER_PROFILE) {
    issues.push({
      field: 'repeatGroups',
      messageKey: 'validation.repeatGroupMaxCount',
      params: { max: MAX_REPEAT_GROUPS_PER_PROFILE },
    });
  }
  const validIds = new Set(groups.map((g) => g.id));
  for (const field of fields) {
    if (field.repeatGroupId && !validIds.has(field.repeatGroupId)) {
      issues.push({
        field: `fields.${field.id}`,
        messageKey: 'validation.repeatGroupDanglingField',
        params: { name: field.label || field.key || field.id },
      });
    }
  }

  const geometry = getDesignPaperGeometry(form);
  const transform = resolveRenderTransform(form);
  for (const group of groups) {
    if (!group.name.trim()) {
      issues.push({ field: `repeatGroups.${group.id}.name`, messageKey: 'validation.repeatGroupNameRequired' });
    }
    if (!group.arrayKey.trim()) {
      issues.push({ field: `repeatGroups.${group.id}.arrayKey`, messageKey: 'validation.repeatGroupArrayKeyRequired' });
    }
    if (!Number.isFinite(group.rowPitchMm) || group.rowPitchMm <= 0) {
      issues.push({ field: `repeatGroups.${group.id}.rowPitchMm`, messageKey: 'validation.repeatGroupPitchPositive' });
      continue;
    }
    if (!Number.isInteger(group.rowsPerPage) || group.rowsPerPage < 1 || group.rowsPerPage > MAX_REPEAT_ROWS_PER_PAGE) {
      issues.push({
        field: `repeatGroups.${group.id}.rowsPerPage`,
        messageKey: 'validation.repeatGroupRowsRange',
        params: { max: MAX_REPEAT_ROWS_PER_PAGE },
      });
      continue;
    }
    if (group.direction !== undefined && !isRepeatRowDirection(group.direction)) {
      issues.push({ field: `repeatGroups.${group.id}.direction`, messageKey: 'validation.repeatGroupDirection' });
    }

    const members = fields.filter((field) => field.repeatGroupId === group.id);
    if (members.length === 0 || group.rowsPerPage <= 1) continue;
    const step = resolveRepeatStepMm(group, members);
    const lastRowIndex = group.rowsPerPage - 1;
    for (const member of members) {
      const shifted = offsetFieldForRow(member, step, lastRowIndex);
      const isText = !isMachineReadableField(member);
      const lines = isText && member.displayWidthMm && member.maxLines && member.maxLines > 1 ? member.maxLines : 1;
      const baseSize = isText
        ? {
          widthMm: member.displayWidthMm ?? 0,
          heightMm: ((member.fontSize * 25.4 * PRINT_LINE_HEIGHT) / 72) * lines,
        }
        : getDynamicFieldSize(member);
      const box: FieldContentBox = {
        xMm: shifted.xMm,
        yMm: shifted.yMm,
        widthMm: baseSize.widthMm,
        heightMm: baseSize.heightMm,
        align: member.align,
        rotationDeg: normaliseFieldRotation(member.rotation),
      };
      if (!fieldContentFitsPaper(geometry, transform, { ...box, widthMm: 0, heightMm: 0 })
        || !fieldContentFitsPaper(geometry, transform, box)) {
        issues.push({
          field: `repeatGroups.${group.id}.rowsPerPage`,
          messageKey: 'validation.repeatGroupLastRowOverflow',
          params: {
            group: group.name || group.id,
            name: member.label || member.key || member.id,
            row: group.rowsPerPage,
          },
        });
        break;
      }
    }
  }
  return issues;
}

/** Blocking field problems only. */
export function validateDynamicFields(form: PaperForm, fields: DynamicField[]): ValidationIssue[] {
  return validateDynamicFieldDiagnostics(form, fields).errors;
}

/**
 * Fill `{name}` placeholders, the shape the dictionaries already use. The one
 * implementation lives in `lib/formatMessage.ts`; this name is kept because the
 * paper-profile model has exported it for longer.
 */
import { formatMessage } from '../../../lib/formatMessage.js';
export { formatMessage };

export function formatValidationIssue(translate: (key: string) => string, issue: ValidationIssue): string {
  return formatMessage(translate(issue.messageKey), issue.params ?? {});
}

export interface ImportDraftForValidation extends PaperFormForValidation {
  code: string;
}

export function validateImportDraft(draft: ImportDraftForValidation): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!draft.name.trim()) issues.push({ field: 'name', messageKey: 'validation.nameRequired' });
  if (!draft.code.trim()) issues.push({ field: 'code', messageKey: 'validation.nameRequired' });
  if (draft.rotation !== undefined && (!Number.isFinite(draft.rotation) || draft.rotation < 0 || draft.rotation >= 360)) {
    issues.push({ field: 'rotation', messageKey: 'validation.rotationRange' });
  }
  if (draft.flipHorizontal !== undefined && typeof draft.flipHorizontal !== 'boolean') {
    issues.push({ field: 'flipHorizontal', messageKey: 'validation.boolean' });
  }
  if (draft.flipVertical !== undefined && typeof draft.flipVertical !== 'boolean') {
    issues.push({ field: 'flipVertical', messageKey: 'validation.boolean' });
  }
  if (!Number.isFinite(draft.widthMm) || draft.widthMm <= 0) {
    issues.push({ field: 'widthMm', messageKey: 'validation.dimensionsPositive' });
  }
  if (!Number.isFinite(draft.heightMm) || draft.heightMm <= 0) {
    issues.push({ field: 'heightMm', messageKey: 'validation.dimensionsPositive' });
  }
  if (draft.gapMm !== undefined && (!Number.isFinite(draft.gapMm) || draft.gapMm < 0)) issues.push({ field: 'gapMm', messageKey: 'validation.gapNonNegative' });
  issues.push(...validateOutputPolicy(draft));
  if (!Number.isFinite(draft.dpi) || draft.dpi <= 0) {
    issues.push({ field: 'dpi', messageKey: 'validation.dpiPositive' });
  }
  if (draft.marginTopMm < 0) issues.push({ field: 'marginTopMm', messageKey: 'validation.marginsNonNegative' });
  if (draft.marginRightMm < 0) issues.push({ field: 'marginRightMm', messageKey: 'validation.marginsNonNegative' });
  if (draft.marginBottomMm < 0) issues.push({ field: 'marginBottomMm', messageKey: 'validation.marginsNonNegative' });
  if (draft.marginLeftMm < 0) issues.push({ field: 'marginLeftMm', messageKey: 'validation.marginsNonNegative' });
  if (draft.marginLeftMm + draft.marginRightMm >= draft.widthMm) {
    issues.push({ field: 'margins', messageKey: 'validation.marginsExceedWidth' });
  }
  if (draft.marginTopMm + draft.marginBottomMm >= draft.heightMm) {
    issues.push({ field: 'margins', messageKey: 'validation.marginsExceedHeight' });
  }
  issues.push(...validateLayout(draft));
  return issues;
}
