import { describe, expect, it } from 'vitest';
import { DEFAULT_FORM } from '../model/defaults.js';
import {
  buildPaperProfileSaveValidation,
  collectPaperProfileSaveIssues,
  formFieldControlName,
  isPaperProfileFormField,
  saveTargetForIssue,
} from '../model/saveValidation.js';
import type { DynamicField, PaperForm, ValidationIssue } from '../model/types.js';

const form: PaperForm = { ...DEFAULT_FORM, code: '', name: 'Label 100 × 50' };

function field(overrides: Partial<DynamicField> = {}): DynamicField {
  return {
    id: 'field-1',
    key: 'value',
    label: 'Value',
    defaultValue: 'Sample',
    type: 'text',
    xMm: 10,
    yMm: 10,
    fontSize: 12,
    bold: false,
    color: '#111827',
    align: 'left',
    ...overrides,
  };
}

describe('save issue collection', () => {
  it('accepts a named profile whose code can be derived', () => {
    expect(collectPaperProfileSaveIssues(form, [])).toEqual([]);
  });

  it('blocks a Thai-named profile that has no explicit code', () => {
    expect(collectPaperProfileSaveIssues({ ...form, name: 'ป้ายชื่อ' }, [])).toEqual([
      { field: 'code', messageKey: 'common.required' },
    ]);
  });

  it('keeps the existing form and field rules untouched', () => {
    const issues = collectPaperProfileSaveIssues({ ...form, name: '', widthMm: 0 }, []);
    expect(issues.map((issue) => issue.messageKey)).toEqual([
      'validation.nameRequired',
      'validation.dimensionsPositive',
      'validation.marginsExceedWidth',
    ]);

    const outside = collectPaperProfileSaveIssues(form, [field({ xMm: 200 })]);
    expect(outside).toEqual([
      expect.objectContaining({ field: 'fields.field-1', messageKey: 'validation.fieldAnchorOutsidePaper' }),
    ]);
  });
});

describe('save issue mapping', () => {
  it.each([
    ['name', { kind: 'formField', field: 'name' }],
    ['code', { kind: 'formField', field: 'code' }],
    ['widthMm', { kind: 'formField', field: 'widthMm' }],
    ['heightMm', { kind: 'formField', field: 'heightMm' }],
    ['gapMm', { kind: 'formField', field: 'gapMm' }],
    ['dpi', { kind: 'formField', field: 'dpi' }],
    ['rotation', { kind: 'formField', field: 'rotation' }],
    ['marginTopMm', { kind: 'formField', field: 'marginTopMm' }],
    ['marginRightMm', { kind: 'formField', field: 'marginRightMm' }],
    ['marginBottomMm', { kind: 'formField', field: 'marginBottomMm' }],
    ['marginLeftMm', { kind: 'formField', field: 'marginLeftMm' }],
    ['layout.columns', { kind: 'formField', field: 'layout.columns' }],
    ['layout.cellHeightMm', { kind: 'formField', field: 'layout.cellHeightMm' }],
    ['fields.abc123', { kind: 'dynamicField', id: 'abc123' }],
  ])('maps %s onto a focusable control', (issueField, expected) => {
    expect(saveTargetForIssue({ field: issueField, messageKey: 'validation.boolean' })).toEqual(expected);
  });

  it('points each margin pair rule at the side it is about', () => {
    expect(saveTargetForIssue({ field: 'margins', messageKey: 'validation.marginsExceedWidth' })).toEqual(
      { kind: 'formField', field: 'marginLeftMm' },
    );
    expect(saveTargetForIssue({ field: 'margins', messageKey: 'validation.marginsExceedHeight' })).toEqual(
      { kind: 'formField', field: 'marginTopMm' },
    );
  });

  it('points the layout group rule at the first layout control', () => {
    expect(saveTargetForIssue({ field: 'layout', messageKey: 'validation.layoutDoesNotFitWidth' })).toEqual(
      { kind: 'formField', field: 'layout.columns' },
    );
  });

  it('leaves controls without an inline error slot unmapped', () => {
    for (const issueField of ['flipHorizontal', 'flipVertical', 'orientation', 'unit', 'fields.']) {
      expect(saveTargetForIssue({ field: issueField, messageKey: 'validation.boolean' })).toBeNull();
    }
  });

  it('names controls the way the editor renders them', () => {
    expect(formFieldControlName('name')).toBe('pp-field-name');
    expect(formFieldControlName('marginTopMm')).toBe('pp-field-marginTopMm');
    expect(formFieldControlName('layout.cellWidthMm')).toBe('pp-field-layout-cellWidthMm');
    expect(isPaperProfileFormField('layout')).toBe(false);
    expect(isPaperProfileFormField('gapMm')).toBe(true);
  });
});

describe('save validation state', () => {
  const issues: ValidationIssue[] = [
    { field: 'name', messageKey: 'validation.nameRequired' },
    { field: 'flipHorizontal', messageKey: 'validation.boolean' },
    { field: 'name', messageKey: 'validation.boolean' },
    { field: 'fields.f1', messageKey: 'validation.fieldAnchorOutsidePaper', params: { name: 'Value', xMm: 1, yMm: 1 } },
  ];
  const format = (issue: ValidationIssue) => issue.messageKey;

  it('formats one message per control and focuses the first mapped issue', () => {
    const validation = buildPaperProfileSaveValidation(issues, format, 3);

    expect(validation.attempt).toBe(3);
    // Two issues on the same control: the first one owns the inline message.
    expect(validation.fieldMessages).toEqual({ name: 'validation.nameRequired' });
    expect(validation.firstTarget).toEqual({ kind: 'formField', field: 'name' });
    expect(validation.issues).toHaveLength(4);
  });

  it('focuses a dynamic field card when that is the first locatable issue', () => {
    const validation = buildPaperProfileSaveValidation(
      [issues[1], issues[3]],
      format,
      1,
    );
    expect(validation.firstTarget).toEqual({ kind: 'dynamicField', id: 'f1' });
    expect(validation.fieldMessages).toEqual({});
  });

  it('formats every control message with the supplied translator', () => {
    const validation = buildPaperProfileSaveValidation(
      [
        { field: 'widthMm', messageKey: 'validation.dimensionsPositive' },
        { field: 'heightMm', messageKey: 'validation.dimensionsPositive' },
      ],
      (issue) => `formatted:${issue.messageKey}`,
      2,
    );
    expect(validation.fieldMessages).toEqual({
      widthMm: 'formatted:validation.dimensionsPositive',
      heightMm: 'formatted:validation.dimensionsPositive',
    });
    expect(validation.firstTarget).toEqual({ kind: 'formField', field: 'widthMm' });
  });
});

describe('output policy', () => {
  it('accepts the four stored policies and the omitted default', () => {
    for (const outputPolicy of ['actual', 'rotate-media', 'fit', 'crop'] as const) {
      expect(collectPaperProfileSaveIssues({ ...form, outputPolicy }, [])).toEqual([]);
    }
    expect(collectPaperProfileSaveIssues({ ...form, outputPolicy: undefined }, [])).toEqual([]);
  });

  it('rejects a policy no transport can interpret', () => {
    // A restored version, an imported file or a stale draft is just data, so the
    // editor has to refuse a value outside the four — not save it and print
    // something the operator never chose.
    const issues = collectPaperProfileSaveIssues(
      { ...form, outputPolicy: 'stretch-to-fit' as unknown as PaperForm['outputPolicy'] },
      [],
    );
    expect(issues).toEqual([{ field: 'outputPolicy', messageKey: 'validation.outputPolicy' }]);
  });
});
