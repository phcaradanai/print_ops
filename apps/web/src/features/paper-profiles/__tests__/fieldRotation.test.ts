/**
 * Per-field quarter turns in the editor model.
 *
 * A field's own rotation is the one number the canvas, the diagnostics, the Live
 * Output and every transport have to agree on. These tests pin the model side of
 * that agreement: the content box the geometry rules judge carries the turn, the
 * drag axes a turned resize uses are the exact inverse of the shared quarter turn,
 * the rotate grip can only ever produce one of the four storable angles, and the
 * turn survives undo/redo, the save payload, export and the clipboard.
 */

import { describe, expect, it } from 'vitest';
import { fieldContentCornersMm, normaliseFieldRotation } from '@printerops/shared';
import { fieldLocalDelta } from '../model/fieldGeometry.js';
import { pointerAngleDeg, rotationAfterDrag } from '../hooks/useCanvasInteraction.js';
import { getDynamicFieldContentBox, getDynamicFieldTransformedBounds } from '../model/validation.js';
import { editorReducer } from '../state/editorReducer.js';
import { createEditorState } from '../state/editorState.js';
import { buildPaperProfileSavePayload, stringifyProfiles } from '../model/serialization.js';
import { copyFieldsToClipboard, readFieldsFromClipboard } from '../model/clipboard.js';
import { DEFAULT_FORM } from '../model/defaults.js';
import type { DynamicField } from '../model/types.js';

function field(patch: Partial<DynamicField> = {}): DynamicField {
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
    ...patch,
  };
}

/** A fixed-size symbol, so the box has known millimetres at any font. */
function barcode(patch: Partial<DynamicField> = {}): DynamicField {
  return field({ type: 'barcode', barcodeWidthMm: 20, barcodeHeightMm: 5, ...patch });
}

/** Minimal `Storage` for the clipboard, which uses localStorage in the app. */
function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => { values.delete(key); },
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

describe('dynamic field content box carries the field turn', () => {
  it.each([
    [0, 0],
    [90, 90],
    [180, 180],
    [270, 270],
    [45, 90],
    [-90, 270],
    [359, 0],
    [Number.NaN, 0],
    [undefined, 0],
  ])('rotation %s normalises to %s in the content box', (rotation, expected) => {
    const box = getDynamicFieldContentBox(field({ rotation: rotation as DynamicField['rotation'] }));
    expect(box.rotationDeg).toBe(expected);
    expect(box.rotationDeg).toBe(normaliseFieldRotation(rotation));
  });

  it('judges the turned footprint, not the upright rectangle', () => {
    const upright = getDynamicFieldTransformedBounds(DEFAULT_FORM, barcode());
    const turned = getDynamicFieldTransformedBounds(DEFAULT_FORM, barcode({ rotation: 90 }));

    // A 20 x 5 mm symbol turned a quarter about its anchor covers 5 x 20 mm.
    expect(upright.maxX - upright.minX).toBeCloseTo(20, 6);
    expect(upright.maxY - upright.minY).toBeCloseTo(5, 6);
    expect(turned.maxX - turned.minX).toBeCloseTo(5, 6);
    expect(turned.maxY - turned.minY).toBeCloseTo(20, 6);
    // It swings round the anchor on the box's top edge: the anchor stays put.
    // Bounds are frame-relative, so both coordinates carry the 2 mm margins.
    expect(turned.maxX).toBeCloseTo(22, 6);
    expect(turned.minY).toBeCloseTo(12, 6);
  });

  it('turns a centred box about its anchor, which is the box centre', () => {
    const upright = getDynamicFieldTransformedBounds(DEFAULT_FORM, barcode({ align: 'center' }));
    // Centre alignment puts the box from 10 to 30 mm, and the 2 mm margins shift
    // the frame-relative bounds by 2 mm.
    expect(upright.minX).toBeCloseTo(12, 6);
    expect(upright.maxX).toBeCloseTo(32, 6);
    const turned = getDynamicFieldTransformedBounds(DEFAULT_FORM, barcode({ align: 'center', rotation: 90 }));
    // The anchor (20 mm, the box's centre) does not move, so the turned box is
    // centred on the same point and hangs half its printed width either side.
    expect(turned.minX).toBeCloseTo(17, 6);
    expect(turned.maxX).toBeCloseTo(22, 6);
    expect(turned.minY).toBeCloseTo(2, 6);
    expect(turned.maxY).toBeCloseTo(22, 6);
  });
});

describe('a turned field resizes along its own axes', () => {
  const box = { width: 20, height: 5 };
  const anchors: Array<['left' | 'center' | 'right', number]> = [['left', 0], ['center', 10], ['right', 20]];

  it.each([0, 90, 180, 270] as const)('inverts the %d° turn applied by fieldContentCornersMm', (rotationDeg) => {
    for (const [align, left] of anchors) {
      const corners = fieldContentCornersMm(
        { xMm: left, yMm: 0, widthMm: box.width, heightMm: box.height, align, rotationDeg },
        left,
        0,
      );
      // Screen-space edges of the turned box, from the shared helper.
      const widthEdge = { dxMm: corners[1]!.xMm - corners[0]!.xMm, dyMm: corners[1]!.yMm - corners[0]!.yMm };
      const heightEdge = { dxMm: corners[3]!.xMm - corners[0]!.xMm, dyMm: corners[3]!.yMm - corners[0]!.yMm };

      const backToWidth = fieldLocalDelta(rotationDeg, widthEdge.dxMm, widthEdge.dyMm);
      const backToHeight = fieldLocalDelta(rotationDeg, heightEdge.dxMm, heightEdge.dyMm);
      // The printed width/height are exactly what a resize edits.
      expect(backToWidth.dxMm).toBeCloseTo(box.width, 6);
      expect(backToWidth.dyMm).toBeCloseTo(0, 6);
      expect(backToHeight.dxMm).toBeCloseTo(0, 6);
      expect(backToHeight.dyMm).toBeCloseTo(box.height, 6);
    }
  });

  it('normalises a loose angle before choosing an axis swap', () => {
    expect(fieldLocalDelta(undefined, 3, 4)).toEqual({ dxMm: 3, dyMm: 4 });
    expect(fieldLocalDelta(45, 3, 4)).toEqual(fieldLocalDelta(90, 3, 4));
    expect(fieldLocalDelta('270', 3, 4)).toEqual({ dxMm: -4, dyMm: 3 });
  });
});

describe('the rotation grip can only produce a quarter turn', () => {
  it('measures the pointer bearing from the field anchor', () => {
    expect(pointerAngleDeg(10, 0, 0, 0)).toBeCloseTo(0, 6);
    expect(pointerAngleDeg(0, 10, 0, 0)).toBeCloseTo(90, 6);
    expect(pointerAngleDeg(-10, 0, 0, 0)).toBeCloseTo(180, 6);
  });

  it.each([
    [undefined, 0, 30, 0],
    [0, 0, 46, 90],
    [0, 0, 134, 90],
    [0, 0, 136, 180],
    [0, 0, -46, 270],
    [90, 0, -90, 0],
    [270, 10, 20, 270],
    [0, 10, 370, 0],
    [180, 0, 180, 0],
  ])('turns %s by %s° → %s° of sweep into %s°', (start, from, to, expected) => {
    expect(rotationAfterDrag(start, from, to)).toBe(expected);
  });

  it('never leaves the four storable angles, whatever the sweep', () => {
    for (let sweep = -400; sweep <= 400; sweep += 7) {
      const turn = rotationAfterDrag(0, 0, sweep);
      expect([0, 90, 180, 270]).toContain(turn);
    }
  });
});

describe('a rotation is an ordinary editor patch', () => {
  function withField(): ReturnType<typeof createEditorState> {
    const initial = createEditorState();
    return editorReducer(initial, { type: 'ADD_FIELD', field: field() });
  }

  it('undoes and redoes through the reducer, one step per turn', () => {
    const added = withField();
    expect(added.ux.dynamicFields[0]!.rotation).toBeUndefined();

    const turned = editorReducer(added, { type: 'UPDATE_FIELD', id: 'f1', patch: { rotation: 90 } });
    expect(turned.ux.dynamicFields[0]!.rotation).toBe(90);
    expect(turned.saveStatus).toBe('dirty');

    const undone = editorReducer(turned, { type: 'UNDO' });
    expect(undone.ux.dynamicFields[0]!.rotation).toBeUndefined();

    const redone = editorReducer(undone, { type: 'REDO' });
    expect(redone.ux.dynamicFields[0]!.rotation).toBe(90);
  });

  it('merges a whole drag of quarter turns into one undo step', () => {
    const added = withField();
    let state = added;
    for (const rotation of [90, 180, 270] as const) {
      state = editorReducer(state, { type: 'UPDATE_FIELD', id: 'f1', patch: { rotation } });
    }
    state = editorReducer(state, { type: 'BREAK_HISTORY' });
    const undone = editorReducer(state, { type: 'UNDO' });
    // One undo takes the field all the way back: there was one rotation edit.
    expect(undone.ux.dynamicFields[0]!.rotation).toBeUndefined();
    expect(undone.past).toHaveLength(1);
  });
});

describe('a rotation survives save, export and the clipboard', () => {
  it('travels in the save payload', () => {
    const payload = buildPaperProfileSavePayload(
      { ...DEFAULT_FORM, code: 'LABEL_100X50' },
      [field({ rotation: 180 }), field({ id: 'f2', key: 'barcode', rotation: 90 })],
    );
    expect(payload.fields.map((entry) => entry.rotation)).toEqual([180, 90]);
    expect(JSON.parse(JSON.stringify(payload)).fields[1].rotation).toBe(90);
  });

  it('travels in an exported profile', () => {
    const profile = {
      ...DEFAULT_FORM,
      id: 'p1',
      code: 'LABEL_100X50',
      name: 'Label',
      fields: [field({ rotation: 270 })],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const json = stringifyProfiles([profile as never]);
    expect(json).toContain('"rotation": 270');
  });

  it('travels through copy and paste', () => {
    const storage = memoryStorage();
    copyFieldsToClipboard([field({ rotation: 90 })], storage);
    expect(readFieldsFromClipboard(storage)[0]!.rotation).toBe(90);
  });
});
