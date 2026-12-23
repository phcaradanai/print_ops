/**
 * Save-time validation, phrased for the editor instead of for a banner.
 *
 * `validatePaperForm` / `validateDynamicFields` already return every issue with
 * the `field` it belongs to, but the save path used to flatten all of them into
 * one `'; '`-joined Error string. This module keeps that structure: it collects
 * the issues a save would hit, maps each one onto the editor control that owns
 * it, and formats one message per control so the form can mark the field, focus
 * the first offender and show a single compact summary.
 *
 * The validation rules themselves are untouched — this only routes their
 * results to the UI.
 */

import { paperProfileCodeIssues } from './profileCode.js';
import type { DynamicField, PaperForm, ValidationIssue } from './types.js';
import { validateDynamicFields, validatePaperForm } from './validation.js';

/** Form controls that can carry an inline save error, named like the
 * `ValidationIssue.field` each one answers to. Group-level issues
 * (`margins`, `layout`) are mapped onto the first control of their group. */
export type PaperProfileFormField =
  | 'code'
  | 'name'
  | 'widthMm'
  | 'heightMm'
  | 'gapMm'
  | 'dpi'
  | 'rotation'
  | 'marginTopMm'
  | 'marginRightMm'
  | 'marginBottomMm'
  | 'marginLeftMm'
  | 'layout.enabled'
  | 'layout.columns'
  | 'layout.cellWidthMm'
  | 'layout.cellHeightMm'
  | 'layout.columnGapMm'
  | 'layout.rowPitchMm';

const FORM_FIELDS: readonly PaperProfileFormField[] = [
  'code',
  'name',
  'widthMm',
  'heightMm',
  'gapMm',
  'dpi',
  'rotation',
  'marginTopMm',
  'marginRightMm',
  'marginBottomMm',
  'marginLeftMm',
  'layout.enabled',
  'layout.columns',
  'layout.cellWidthMm',
  'layout.cellHeightMm',
  'layout.columnGapMm',
  'layout.rowPitchMm',
];

export function isPaperProfileFormField(value: string): value is PaperProfileFormField {
  return (FORM_FIELDS as readonly string[]).includes(value);
}

/** One formatted message per control; the first issue for a control wins. */
export type PaperProfileFieldMessages = Partial<Record<PaperProfileFormField, string>>;

/** The control a save issue should mark, focus and scroll to. */
export type PaperProfileSaveTarget =
  | { kind: 'formField'; field: PaperProfileFormField }
  | { kind: 'dynamicField'; id: string };

/**
 * `name` attribute the editor puts on every control, so a field can be found
 * without depending on the id `FormField` generates (`useId`).
 */
export function formFieldControlName(field: PaperProfileFormField): string {
  return `pp-field-${field.replace(/\./g, '-')}`;
}

/** Which editor control (or field card) an issue belongs to, if any. */
export function saveTargetForIssue(issue: ValidationIssue): PaperProfileSaveTarget | null {
  const field = issue.field;
  if (field.startsWith('fields.')) {
    const id = field.slice('fields.'.length);
    return id ? { kind: 'dynamicField', id } : null;
  }
  if (field === 'margins') {
    // Both margin rules are reported on the margin pair as a whole; point them
    // at the side the rule is about (left/right for width, top/bottom for
    // height) so the message lands on a control the operator can change.
    return {
      kind: 'formField',
      field: issue.messageKey === 'validation.marginsExceedHeight' ? 'marginTopMm' : 'marginLeftMm',
    };
  }
  if (field === 'layout') return { kind: 'formField', field: 'layout.columns' };
  // `flipHorizontal` / `flipVertical` / `orientation` / `unit` are switches and
  // selects that no FormField reports an error under, so they stay in the
  // summary only.
  if (isPaperProfileFormField(field)) return { kind: 'formField', field };
  return null;
}

/** Everything a save checks, in the order the editor should present it. */
export function collectPaperProfileSaveIssues(
  form: PaperForm,
  fields: DynamicField[],
): ValidationIssue[] {
  return [
    ...paperProfileCodeIssues(form.code, form.name),
    ...validatePaperForm(form),
    ...validateDynamicFields(form, fields),
  ];
}

export interface PaperProfileSaveValidation {
  /** Every issue that blocked the save, in presentation order. */
  issues: ValidationIssue[];
  /** Formatted message per control, for the inline `<FormField error>`. */
  fieldMessages: PaperProfileFieldMessages;
  /** First issue that has a control or field card to focus. */
  firstTarget: PaperProfileSaveTarget | null;
  /** Increments on every failed save so a repeat failure refocuses. */
  attempt: number;
}

export function buildPaperProfileSaveValidation(
  issues: ValidationIssue[],
  formatIssue: (issue: ValidationIssue) => string,
  attempt: number,
): PaperProfileSaveValidation {
  const fieldMessages: PaperProfileFieldMessages = {};
  let firstTarget: PaperProfileSaveTarget | null = null;
  for (const issue of issues) {
    const target = saveTargetForIssue(issue);
    if (target?.kind === 'formField' && fieldMessages[target.field] === undefined) {
      fieldMessages[target.field] = formatIssue(issue);
    }
    if (!firstTarget && target) firstTarget = target;
  }
  return { issues, fieldMessages, firstTarget, attempt };
}
