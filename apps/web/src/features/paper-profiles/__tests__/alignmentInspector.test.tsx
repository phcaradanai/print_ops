// @vitest-environment jsdom

/**
 * The inspector's alignment controls.
 *
 * Three systems meet in one column, and the panel has to keep them apart: field
 * placement (the 3 × 3 pad and the persistent anchor), text alignment inside a
 * field, and the canvas snapping switches. The copy is asserted in both
 * languages, not only the keys, because a transliteration would destroy the
 * difference between "anchored" and "free" that the whole feature rests on.
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PropertiesPanel } from '../components/PropertiesPanel.js';
import { DEFAULT_FORM, DEFAULT_UX, type PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { createEditorState, type EditorState } from '../state/editorState.js';
import { editorReducer } from '../state/editorReducer.js';
import { translations } from '../../../i18n/translations.js';
import type { DynamicField, FieldAnchor, PaperForm } from '../model/types.js';
import type { FieldBox } from '../model/align.js';

const FORM: PaperForm = {
  ...DEFAULT_FORM,
  widthMm: 100,
  heightMm: 50,
  marginTopMm: 0,
  marginRightMm: 0,
  marginBottomMm: 0,
  marginLeftMm: 0,
  orientation: 'landscape',
  unit: 'mm',
};

const TILED: PaperForm = {
  ...FORM,
  widthMm: 104,
  heightMm: 30,
  layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 25, columnGapMm: 4, rowPitchMm: 28, enabled: true },
};

const FIELD: DynamicField = {
  id: 'f1',
  key: 'hn',
  label: 'HN',
  defaultValue: '',
  type: 'text',
  xMm: 20,
  yMm: 10,
  fontSize: 12,
  bold: true,
  color: '#000000',
  align: 'left',
};

const BOX: FieldBox = { id: 'f1', left: 20, top: 10, width: 10, height: 4 };

const ANCHOR: FieldAnchor = { preset: 'bottom-right', target: 'printable', offsetXMm: 10, offsetYMm: 4 };

function fakeEditor(overrides: {
  field?: DynamicField | null;
  form?: PaperForm;
} = {}): PaperProfileEditor {
  const field = overrides.field === undefined ? FIELD : overrides.field;
  return {
    form: overrides.form ?? FORM,
    ux: { ...DEFAULT_UX, displayUnit: 'mm' },
    selectedField: field,
    selectedFieldIds: field ? [field.id] : [],
    state: { ...createEditorState(), selectedFieldId: field?.id ?? null },
    updateField: vi.fn(),
    toggleLock: vi.fn(),
    reorderFields: vi.fn(),
    duplicateField: vi.fn(),
    deleteField: vi.fn(),
    deleteFields: vi.fn(),
    centerField: vi.fn(),
    moveFields: vi.fn(),
    setFieldAnchors: vi.fn(),
    clearFieldAnchors: vi.fn(),
  } as unknown as PaperProfileEditor;
}

function staticMarkup(overrides: {
  field?: DynamicField | null;
  form?: PaperForm;
  snapOptions?: Record<string, boolean>;
  onSnapOptionsChange?: (patch: Record<string, boolean>) => void;
  measure?: () => FieldBox[];
} = {}): string {
  const editor = fakeEditor(overrides);
  return renderToStaticMarkup(
    <PropertiesPanel
      editor={editor}
      t={(key) => key}
      measureSelection={overrides.measure}
      snapOptions={overrides.snapOptions}
      onSnapOptionsChange={overrides.onSnapOptionsChange as never}
    />,
  );
}

describe('nine-position presets in the inspector', () => {
  it('renders all nine positions in reading order', () => {
    const html = staticMarkup();
    const labels = [
      'positionPresetTopLeft', 'positionPresetTop', 'positionPresetTopRight',
      'positionPresetLeft', 'positionPresetCenter', 'positionPresetRight',
      'positionPresetBottomLeft', 'positionPresetBottom', 'positionPresetBottomRight',
    ];
    let cursor = -1;
    for (const label of labels) {
      const at = html.indexOf(`aria-label="page.paperProfiles.${label}"`);
      expect(at, `missing ${label}`).toBeGreaterThan(-1);
      expect(at, `${label} out of order`).toBeGreaterThan(cursor);
      cursor = at;
    }
  });

  it('disables the pad when the canvas cannot measure the selection', () => {
    expect(staticMarkup()).toContain(
      'aria-label="page.paperProfiles.positionPresetTopLeft" title="page.paperProfiles.positionPresetTopLeft" aria-pressed="false" disabled=""',
    );
  });

  it('marks the anchored preset only when the field actually keeps it', () => {
    const anchored = staticMarkup({ field: { ...FIELD, anchor: ANCHOR } });
    expect(anchored).toMatch(/aria-label="page\.paperProfiles\.positionPresetBottomRight"[^>]*aria-pressed="true"/);
    const otherTarget = staticMarkup({ field: { ...FIELD, anchor: { ...ANCHOR, target: 'cell' } } });
    // An anchor measuring the cell is not the pad's current position while the pad
    // measures the printable area, so the pad does not claim it.
    expect(otherTarget).toMatch(/aria-label="page\.paperProfiles\.positionPresetBottomRight"[^>]*aria-pressed="false"/);
  });

  it('offers the label cell as a target only while the tiling is on', () => {
    expect(staticMarkup()).not.toContain('aria-label="page.paperProfiles.positionPresetTarget"');
    const tiled = staticMarkup({ form: TILED });
    expect(tiled).toContain('aria-label="page.paperProfiles.positionPresetTarget"');
    expect(tiled).toContain('aria-label="page.paperProfiles.positionTargetPrintable"');
    expect(tiled).toContain('aria-label="page.paperProfiles.positionTargetCell"');
  });

  it('distinguishes the anchored and free states in the copy', () => {
    const anchored = staticMarkup({ field: { ...FIELD, anchor: ANCHOR } });
    expect(anchored).toContain('data-field-anchor="on"');
    expect(anchored).toContain('page.paperProfiles.anchorOn');
    expect(anchored).toContain('page.paperProfiles.anchorOnHint');
    const free = staticMarkup();
    expect(free).toContain('data-field-anchor="off"');
    expect(free).toContain('page.paperProfiles.anchorFree');
    expect(free).toContain('page.paperProfiles.anchorFreeHint');
  });
});

describe('text alignment controls', () => {
  it('offers horizontal and vertical alignment for text fields', () => {
    const html = staticMarkup();
    expect(html).toContain('aria-label="page.paperProfiles.align"');
    expect(html).toContain('aria-label="page.paperProfiles.textVerticalAlign"');
    for (const key of ['textAlignTop', 'textAlignMiddle', 'textAlignBottom']) {
      expect(html).toContain(`aria-label="page.paperProfiles.${key}"`);
    }
    // Top is the default, so a field without the property shows it pressed.
    expect(html).toContain('aria-pressed="true" aria-label="page.paperProfiles.textAlignTop"');
    const bottom = staticMarkup({ field: { ...FIELD, verticalAlign: 'bottom' } });
    expect(bottom).toContain('aria-pressed="true" aria-label="page.paperProfiles.textAlignBottom"');
  });

  it('does not offer vertical alignment for symbols', () => {
    const html = staticMarkup({ field: { ...FIELD, type: 'barcode' } });
    expect(html).not.toContain('page.paperProfiles.textVerticalAlign');
  });
});

describe('snapping switches', () => {
  it('renders the six switches with the canvas state', () => {
    const html = staticMarkup({ snapOptions: { snapToGrid: true, smartGuides: false } });
    for (const key of [
      'snapSmartGuides', 'snapToPaper', 'snapToPrintable', 'snapToFields', 'snapToGrid', 'snapRotation',
    ]) {
      expect(html).toContain(`aria-label="page.paperProfiles.${key}"`);
    }
    expect(html).toContain('aria-pressed="true" aria-label="page.paperProfiles.snapToGrid"');
    expect(html).toContain('aria-pressed="false" aria-label="page.paperProfiles.snapSmartGuides"');
  });

  it('stays disabled and neutral when no canvas is wired up', () => {
    const html = staticMarkup();
    expect(html).toContain(
      'aria-label="page.paperProfiles.snapToGrid" title="page.paperProfiles.snapToGrid: page.paperProfiles.snapToGridHint" disabled=""',
    );
  });
});

describe('four visually separate groups', () => {
  it('titles field alignment, text alignment and anchoring separately in the field context', () => {
    const html = staticMarkup();
    for (const key of ['fieldAlignmentSection', 'anchorSection', 'textSection', 'textAlignmentSection']) {
      expect(html, `missing group ${key}`).toContain(`<h4 class="pp-props__section-title">page.paperProfiles.${key}</h4>`);
    }
    // Snapping is canvas-wide: the field context keeps it behind one summary row.
    expect(html).toContain('<summary class="pp-props__summary">page.paperProfiles.snappingTitle</summary>');
  });

  it('shows the snapping switches open in the paper context, where they belong', () => {
    const paper = staticMarkup({ field: null });
    expect(paper).toContain('<h4 class="pp-props__section-title">page.paperProfiles.snappingTitle</h4>');
    expect(paper).not.toContain('<details class="pp-props__details">');
    const field = staticMarkup();
    expect(field).toContain('<details class="pp-props__details">');
    // Either way the six switches stay reachable.
    for (const key of ['snapSmartGuides', 'snapToPaper', 'snapToPrintable', 'snapToFields', 'snapToGrid', 'snapRotation']) {
      expect(paper).toContain(`aria-label="page.paperProfiles.${key}"`);
      expect(field).toContain(`aria-label="page.paperProfiles.${key}"`);
    }
  });
});

describe('the pad calls the reducer path', () => {
  let container: HTMLDivElement | undefined;
  let root: Root | undefined;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) act(() => root?.unmount());
    container?.remove();
    document.body.innerHTML = '';
    root = undefined;
    container = undefined;
  });

  const flush = async () => {
    for (let index = 0; index < 4; index += 1) await act(async () => { await Promise.resolve(); });
  };

  const renderEditor = async (editor: PaperProfileEditor) => {
    await act(async () => {
      root!.render(
        <PropertiesPanel editor={editor} t={(key) => key} measureSelection={() => [BOX]} />,
      );
    });
    await flush();
  };

  it('moves the measured selection to the chosen position', async () => {
    const editor = fakeEditor();
    await renderEditor(editor);
    const button = container!.querySelector<HTMLButtonElement>(
      'button[aria-label="page.paperProfiles.positionPresetBottomRight"]',
    );
    expect(button).toBeTruthy();
    await act(async () => { button!.click(); });
    // 100 - 10 wide box, 50 - 4 high box, both from the measured 20 / 10 anchor.
    expect(editor.moveFields).toHaveBeenCalledWith([{ id: 'f1', dxMm: 70, dyMm: 36 }]);
  });

  it('turns anchoring into one reducer action through the editor', async () => {
    const editor = fakeEditor();
    await renderEditor(editor);
    const toggle = container!.querySelector<HTMLButtonElement>(
      'button[aria-label="page.paperProfiles.anchorToggle"]',
    );
    expect(toggle).toBeTruthy();
    await act(async () => { toggle!.click(); });
    // Turning it on applies the pad's position (top left by default) and records the
    // relationship: position and anchor change together, in one undo step.
    expect(editor.setFieldAnchors).toHaveBeenCalledWith([
      {
        id: 'f1',
        anchor: { preset: 'top-left', target: 'printable', offsetXMm: 0, offsetYMm: 0 },
        xMm: 0,
        yMm: 0,
      },
    ]);
  });

  it('re-projects an anchored field when a new preset is chosen', async () => {
    const editor = fakeEditor({ field: { ...FIELD, anchor: ANCHOR } });
    await renderEditor(editor);
    const button = container!.querySelector<HTMLButtonElement>(
      'button[aria-label="page.paperProfiles.positionPresetTopLeft"]',
    );
    await act(async () => { button!.click(); });
    expect(editor.moveFields).toHaveBeenCalledWith([{ id: 'f1', dxMm: -20, dyMm: -10 }]);
    expect(editor.setFieldAnchors).toHaveBeenCalledWith([
      {
        id: 'f1',
        anchor: { preset: 'top-left', target: 'printable', offsetXMm: 0, offsetYMm: 0 },
        xMm: 0,
        yMm: 0,
      },
    ]);
  });

  it('clears the anchor without moving the field when anchoring is turned off', async () => {
    const editor = fakeEditor({ field: { ...FIELD, xMm: 90, yMm: 46, anchor: ANCHOR } });
    await renderEditor(editor);
    const toggle = container!.querySelector<HTMLButtonElement>(
      'button[aria-label="page.paperProfiles.anchorToggle"]',
    );
    await act(async () => { toggle!.click(); });
    expect(editor.clearFieldAnchors).toHaveBeenCalledWith(['f1']);
    expect(editor.setFieldAnchors).not.toHaveBeenCalled();
  });
});

describe('alignment history is undoable', () => {
  it('undoes and redoes a preset move as one step', () => {
    const base = createEditorState();
    let state: EditorState = {
      ...base,
      form: FORM,
      ux: { ...base.ux, dynamicFields: [FIELD] },
      selectedFieldIds: ['f1'],
      selectedFieldId: 'f1',
    };
    // What `editor.moveFields` dispatches for one preset press.
    state = editorReducer(state, { type: 'UPDATE_FIELDS', patches: [{ id: 'f1', patch: { xMm: 90, yMm: 46 } }] });
    state = editorReducer(state, { type: 'BREAK_HISTORY' });
    expect(state.ux.dynamicFields[0]).toMatchObject({ xMm: 90, yMm: 46 });
    expect(state.past).toHaveLength(1);

    state = editorReducer(state, { type: 'UNDO' });
    expect(state.ux.dynamicFields[0]).toMatchObject({ xMm: 20, yMm: 10 });
    state = editorReducer(state, { type: 'REDO' });
    expect(state.ux.dynamicFields[0]).toMatchObject({ xMm: 90, yMm: 46 });
  });

  it('undoes turning the anchor on, including the placement it applied', () => {
    const base = createEditorState();
    let state: EditorState = {
      ...base,
      form: FORM,
      ux: { ...base.ux, dynamicFields: [FIELD] },
      selectedFieldIds: ['f1'],
      selectedFieldId: 'f1',
    };
    state = editorReducer(state, {
      type: 'SET_FIELD_ANCHOR',
      placements: [{ id: 'f1', anchor: ANCHOR, xMm: 90, yMm: 46 }],
    });
    expect(state.ux.dynamicFields[0]!.anchor).toEqual(ANCHOR);
    state = editorReducer(state, { type: 'UNDO' });
    expect(state.ux.dynamicFields[0]!.anchor).toBeUndefined();
    expect(state.ux.dynamicFields[0]).toMatchObject({ xMm: 20, yMm: 10 });
  });
});

const COPY_KEYS = [
  'page.paperProfiles.positionAndSize',
  'page.paperProfiles.alignmentSection',
  'page.paperProfiles.textSection',
  'page.paperProfiles.appearanceSection',
  'page.paperProfiles.positionPresetTarget',
  'page.paperProfiles.positionTargetPrintable',
  'page.paperProfiles.positionTargetCell',
  'page.paperProfiles.positionPresetTopLeft',
  'page.paperProfiles.positionPresetTop',
  'page.paperProfiles.positionPresetTopRight',
  'page.paperProfiles.positionPresetLeft',
  'page.paperProfiles.positionPresetCenter',
  'page.paperProfiles.positionPresetRight',
  'page.paperProfiles.positionPresetBottomLeft',
  'page.paperProfiles.positionPresetBottom',
  'page.paperProfiles.positionPresetBottomRight',
  'page.paperProfiles.positionPresetHint',
  'page.paperProfiles.anchorToggle',
  'page.paperProfiles.anchorOn',
  'page.paperProfiles.anchorOnHint',
  'page.paperProfiles.anchorFree',
  'page.paperProfiles.anchorFreeHint',
  'page.paperProfiles.fieldLockedHint',
  'page.paperProfiles.textVerticalAlign',
  'page.paperProfiles.textVerticalAlignHint',
  'page.paperProfiles.textAlignTop',
  'page.paperProfiles.textAlignMiddle',
  'page.paperProfiles.textAlignBottom',
  'page.paperProfiles.snappingTitle',
  'page.paperProfiles.snappingHint',
  'page.paperProfiles.snapSmartGuides',
  'page.paperProfiles.snapSmartGuidesHint',
  'page.paperProfiles.snapToPaper',
  'page.paperProfiles.snapToPaperHint',
  'page.paperProfiles.snapToPrintable',
  'page.paperProfiles.snapToPrintableHint',
  'page.paperProfiles.snapToFields',
  'page.paperProfiles.snapToFieldsHint',
  'page.paperProfiles.snapToGrid',
  'page.paperProfiles.snapToGridHint',
  'page.paperProfiles.snapRotation',
  'page.paperProfiles.snapRotationHint',
] as const;

/** Thai script, so a transliteration or a pasted English string fails here. */
const THAI_SCRIPT = /[\u0E00-\u0E7F]/;

describe('alignment copy in both languages', () => {
  it.each(COPY_KEYS)('%s exists in en and th', (key) => {
    expect(translations.en[key], `missing English copy for ${key}`).toBeTruthy();
    expect(translations.th[key], `missing Thai copy for ${key}`).toBeTruthy();
  });

  it('is real Thai, not the English string', () => {
    for (const key of COPY_KEYS) {
      expect(translations.th[key], `${key} is not Thai`).toMatch(THAI_SCRIPT);
      expect(translations.th[key], `${key} is just the English string`).not.toBe(translations.en[key]);
    }
  });

  it('names both anchor states differently in both languages', () => {
    for (const locale of ['en', 'th'] as const) {
      expect(translations[locale]['page.paperProfiles.anchorOn']).not.toBe(
        translations[locale]['page.paperProfiles.anchorFree'],
      );
      expect(translations[locale]['page.paperProfiles.anchorOn']).toContain('{preset}');
      expect(translations[locale]['page.paperProfiles.anchorOn']).toContain('{target}');
    }
  });

  it('stays short enough to wrap in a 288 px inspector column', () => {
    const budgets: Array<[string, number]> = [
      ['page.paperProfiles.positionPresetHint', 70],
      ['page.paperProfiles.anchorToggle', 50],
      ['page.paperProfiles.anchorOn', 60],
      ['page.paperProfiles.anchorOnHint', 80],
      ['page.paperProfiles.anchorFree', 70],
      ['page.paperProfiles.anchorFreeHint', 80],
      ['page.paperProfiles.textVerticalAlignHint', 80],
      ['page.paperProfiles.snappingHint', 90],
      ['page.paperProfiles.snapSmartGuidesHint', 60],
      ['page.paperProfiles.snapToPaperHint', 50],
      ['page.paperProfiles.snapToPrintableHint', 50],
      ['page.paperProfiles.snapToFieldsHint', 60],
      ['page.paperProfiles.snapToGridHint', 50],
      ['page.paperProfiles.snapRotationHint', 60],
    ];
    for (const [key, budget] of budgets) {
      for (const locale of ['en', 'th'] as const) {
        const text = translations[locale][key]!;
        expect(text.length, `${locale} ${key} is ${text.length} chars`).toBeLessThanOrEqual(budget);
      }
    }
  });
});
