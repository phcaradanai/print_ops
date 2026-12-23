/**
 * Field placement: the nine-position pad and persistent anchoring.
 *
 * The point of these tests is that the maths uses the field's *transformed*
 * footprint - the rectangle a quarter-turned field actually draws - and that the
 * two positioning promises stay distinct: an anchored field is re-projected when
 * its surface changes size, a free field's saved coordinates never move.
 */

import { describe, expect, it } from 'vitest';
import {
  anchoredFieldPatches,
  anchoredPrintablePosition,
  anchoredVisualPointMm,
  captureFieldAnchor,
  fieldFootprintMm,
  isUsableFieldAnchor,
  POSITION_PRESET_FRACTIONS,
  POSITION_PRESETS,
  positionTargetRectMm,
  presetMovesForBoxes,
  presetMoveMm,
  printableRectMm,
  paperRectMm,
} from '../model/fieldPlacement.js';
import { editorReducer } from '../state/editorReducer.js';
import { createEditorState, type EditorState } from '../state/editorState.js';
import type { DynamicField, PaperForm } from '../model/types.js';

const FORM: PaperForm = {
  code: 'T',
  name: 'Test',
  widthMm: 100,
  heightMm: 50,
  marginTopMm: 0,
  marginRightMm: 0,
  marginBottomMm: 0,
  marginLeftMm: 0,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
};

const TILED: PaperForm = {
  ...FORM,
  widthMm: 104,
  heightMm: 30,
  layout: {
    columns: 2,
    cellWidthMm: 48,
    cellHeightMm: 25,
    columnGapMm: 4,
    rowPitchMm: 28,
    enabled: true,
    sizing: 'auto',
  },
};

const target = { xMm: 0, yMm: 0, widthMm: 100, heightMm: 50 };

function field(overrides: Partial<DynamicField> = {}): DynamicField {
  return {
    id: 'f1',
    key: 'hn',
    label: 'HN',
    defaultValue: '',
    type: 'text',
    xMm: 20,
    yMm: 10,
    fontSize: 10,
    bold: false,
    color: '#000000',
    align: 'left',
    ...overrides,
  };
}

function stateWith(fields: DynamicField[], form: PaperForm) {
  const base = createEditorState();
  return {
    ...base,
    form,
    ux: { ...base.ux, dynamicFields: fields },
    selectedFieldIds: fields.map((entry) => entry.id),
    selectedFieldId: fields[0]?.id ?? null,
  };
}

describe('nine-position presets use the transformed footprint', () => {
  it.each([0, 90, 180, 270] as const)(
    'places the %d° footprint at every preset point of the target',
    (rotation) => {
      const start = field({ rotation });
      const before = fieldFootprintMm({ ...start, widthMm: 10, heightMm: 4 }, FORM);
      for (const preset of POSITION_PRESETS) {
        const [move] = presetMovesForBoxes(
          [{ id: start.id, left: before.xMm, top: before.yMm, width: before.widthMm, height: before.heightMm }],
          target,
          preset,
        );
        expect(move, `${preset} produced no move`).toBeTruthy();
        // The form is upright, so a visual millimetre is a stored millimetre here.
        const moved = field({ rotation, xMm: start.xMm + move!.dxMm, yMm: start.yMm + move!.dyMm });
        const after = fieldFootprintMm({ ...moved, widthMm: 10, heightMm: 4 }, FORM);
        const fractions = POSITION_PRESET_FRACTIONS[preset];
        expect(after.xMm, `${preset} at ${rotation}° (left)`).toBeCloseTo(
          target.xMm + fractions.xMm * (target.widthMm - after.widthMm), 6,
        );
        expect(after.yMm, `${preset} at ${rotation}° (top)`).toBeCloseTo(
          target.yMm + fractions.yMm * (target.heightMm - after.heightMm), 6,
        );
      }
    },
  );

  it('moves a turned field by its footprint, not by its unturned anchor', () => {
    // A 90° turn about the anchor on the box's top edge swings a 10 × 4 mm box
    // four millimetres to the left of the anchor, so "top left" must place the
    // anchor at x = 4, never x = 0.
    const start = field({ rotation: 90, xMm: 20, yMm: 10 });
    const before = fieldFootprintMm({ ...start, widthMm: 10, heightMm: 4 }, FORM);
    expect(before).toMatchObject({ xMm: 16, yMm: 10, widthMm: 4, heightMm: 10 });
    const [move] = presetMovesForBoxes(
      [{ id: start.id, left: before.xMm, top: before.yMm, width: before.widthMm, height: before.heightMm }],
      target,
      'top-left',
    );
    expect(start.xMm + move!.dxMm).toBe(4);
    expect(start.yMm + move!.dyMm).toBe(0);
  });

  it('keeps an alignment anchor on the footprint edge for centred and right-aligned fields', () => {
    for (const align of ['center', 'right'] as const) {
      const start = field({ align });
      const before = fieldFootprintMm({ ...start, widthMm: 10, heightMm: 4 }, FORM);
      expect(before.xMm).toBe(align === 'center' ? 15 : 10);
      const [move] = presetMovesForBoxes(
        [{ id: start.id, left: before.xMm, top: before.yMm, width: before.widthMm, height: before.heightMm }],
        target,
        'right',
      );
      const moved = field({ align, xMm: start.xMm + move!.dxMm, yMm: start.yMm + move!.dyMm });
      const after = fieldFootprintMm({ ...moved, widthMm: 10, heightMm: 4 }, FORM);
      expect(after.xMm + after.widthMm, `${align} right edge`).toBeCloseTo(100, 6);
    }
  });

  it('stops at the target origin when the content is wider than the target', () => {
    const move = presetMoveMm({ xMm: -5, yMm: 0, widthMm: 200, heightMm: 4 }, target, 'center');
    expect(move.dxMm).toBe(5);
    expect(move.dyMm).toBe(25 - 2);
  });
});

describe('paper versus label-cell targets', () => {
  it('offers the label cell only while the tiling is on', () => {
    expect(positionTargetRectMm(FORM, 'cell')).toBeNull();
    expect(positionTargetRectMm(FORM, 'printable')).toEqual({ xMm: 0, yMm: 0, widthMm: 100, heightMm: 50 });
    expect(positionTargetRectMm(TILED, 'cell')).toEqual({ xMm: 0, yMm: 0, widthMm: 48, heightMm: 25 });
    expect(positionTargetRectMm(TILED, 'printable')).toEqual({ xMm: 0, yMm: 0, widthMm: 104, heightMm: 30 });
  });

  it('places a field in the cell or the printable area, as chosen', () => {
    const start = field();
    const box = { id: start.id, left: 20, top: 10, width: 10, height: 4 };
    const inCell = presetMovesForBoxes([box], positionTargetRectMm(TILED, 'cell')!, 'bottom-right')[0]!;
    const inPrintable = presetMovesForBoxes([box], positionTargetRectMm(TILED, 'printable')!, 'bottom-right')[0]!;
    expect(start.xMm + inCell.dxMm).toBe(38);
    expect(start.yMm + inCell.dyMm).toBe(21);
    expect(start.xMm + inPrintable.dxMm).toBe(94);
    expect(start.yMm + inPrintable.dyMm).toBe(26);
  });

  it('keeps the sheet and printable rectangles on the printable origin', () => {
    expect(paperRectMm({ ...FORM, marginLeftMm: 3, marginTopMm: 2 })).toEqual({
      xMm: -3, yMm: -2, widthMm: 100, heightMm: 50,
    });
    expect(printableRectMm({ ...FORM, marginLeftMm: 3, marginTopMm: 2 })).toEqual({
      xMm: 0, yMm: 0, widthMm: 97, heightMm: 48,
    });
  });
});

describe('persistent anchoring', () => {
  const anchored = captureFieldAnchor(
    { id: 'f1', left: 10, top: 5, width: 10, height: 4 },
    { xMm: 10, yMm: 5 },
    'bottom-right',
    'printable',
  );

  it('captures the footprint point as an offset from the field anchor', () => {
    expect(anchored).toEqual({ preset: 'bottom-right', target: 'printable', offsetXMm: 10, offsetYMm: 4 });
  });

  it('projects the relationship onto the current surface', () => {
    expect(anchoredPrintablePosition(anchored, FORM)).toEqual({ xMm: 90, yMm: 46 });
    expect(anchoredVisualPointMm(anchored, FORM)).toEqual({ xMm: 90, yMm: 46 });
  });

  it('re-projects an anchored field when the paper size changes', () => {
    let state: EditorState = stateWith([field({ xMm: 10, yMm: 5 })], FORM);
    state = editorReducer(state, {
      type: 'SET_FIELD_ANCHOR',
      placements: [{ id: 'f1', anchor: anchored, xMm: 90, yMm: 46 }],
    });
    expect(state.ux.dynamicFields[0]).toMatchObject({ xMm: 90, yMm: 46, anchor: anchored });

    const grown = editorReducer(state, { type: 'PATCH_FORM', patch: { widthMm: 120 } });
    expect(grown.ux.dynamicFields[0]).toMatchObject({ xMm: 110, yMm: 46 });

    const back = editorReducer(grown, { type: 'UNDO' });
    expect(back.ux.dynamicFields[0]).toMatchObject({ xMm: 90, yMm: 46 });
  });

  it('re-projects a cell anchor when the cell itself changes size', () => {
    const cellAnchor = captureFieldAnchor(
      { id: 'f1', left: 10, top: 5, width: 10, height: 4 },
      { xMm: 10, yMm: 5 },
      'right',
      'cell',
    );
    const projected = anchoredPrintablePosition(cellAnchor, TILED);
    expect(projected).toEqual({ xMm: 38, yMm: 10.5 });

    let state: EditorState = stateWith([field({ xMm: 10, yMm: 5 })], TILED);
    state = editorReducer(state, {
      type: 'SET_FIELD_ANCHOR',
      placements: [{ id: 'f1', anchor: cellAnchor, xMm: projected.xMm, yMm: projected.yMm }],
    });
    const edited = editorReducer(state, {
      type: 'PATCH_FORM',
      patch: { layout: { ...TILED.layout!, cellWidthMm: 60 } },
    });
    expect(edited.ux.dynamicFields[0]).toMatchObject({ xMm: 50, yMm: 10.5 });
  });

  it('never moves a free field when the paper is resized', () => {
    let state: EditorState = stateWith([field({ xMm: 10, yMm: 5 })], FORM);
    state = editorReducer(state, { type: 'PATCH_FORM', patch: { widthMm: 120 } });
    expect(state.ux.dynamicFields[0]).toMatchObject({ xMm: 10, yMm: 5 });
    expect(anchoredFieldPatches(state.ux.dynamicFields, { ...FORM, widthMm: 120 })).toEqual([]);
  });

  it('reports a patch for every anchored field only', () => {
    const patches = anchoredFieldPatches(
      [field({ id: 'a', anchor: anchored }), field({ id: 'b' })],
      { ...FORM, widthMm: 120 },
    );
    expect(patches).toEqual([{ id: 'a', patch: { xMm: 110, yMm: 46 } }]);
  });

  it('returns to free positioning without moving the field', () => {
    let state: EditorState = stateWith([field({ xMm: 90, yMm: 46, anchor: anchored })], FORM);
    state = editorReducer(state, { type: 'CLEAR_FIELD_ANCHOR', ids: ['f1'] });
    expect(state.ux.dynamicFields[0]!.anchor).toBeUndefined();
    expect(state.ux.dynamicFields[0]).toMatchObject({ xMm: 90, yMm: 46 });

    // Free again: a resize leaves the saved coordinates alone.
    const resized = editorReducer(state, { type: 'PATCH_FORM', patch: { widthMm: 120 } });
    expect(resized.ux.dynamicFields[0]).toMatchObject({ xMm: 90, yMm: 46 });
  });

  it('ignores a malformed anchor instead of moving the field to NaN', () => {
    const broken = { preset: 'top-left', target: 'printable', offsetXMm: Number.NaN, offsetYMm: 0 } as const;
    expect(isUsableFieldAnchor(anchored)).toBe(true);
    expect(isUsableFieldAnchor(broken)).toBe(false);
    expect(isUsableFieldAnchor({ preset: 'middle', target: 'printable', offsetXMm: 0, offsetYMm: 0 })).toBe(false);
    expect(isUsableFieldAnchor(undefined)).toBe(false);
    expect(anchoredFieldPatches([field({ id: 'x', anchor: broken as never })], FORM)).toEqual([]);

    let state: EditorState = stateWith([field({ xMm: 10, yMm: 5, anchor: broken as never })], FORM);
    state = editorReducer(state, { type: 'PATCH_FORM', patch: { widthMm: 120 } });
    expect(state.ux.dynamicFields[0]).toMatchObject({ xMm: 10, yMm: 5 });
  });
});
