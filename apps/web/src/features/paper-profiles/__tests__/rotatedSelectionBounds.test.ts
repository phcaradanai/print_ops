// @vitest-environment jsdom

/**
 * Selection bounds of a turned field.
 *
 * The canvas measures the field's printed layer, not its wrapper, so a turned
 * field reports the box it actually draws. These tests pin that: the printed layer
 * is what `printedFieldElement` finds, its rect is reported in millimetres of the
 * printable area, and the numbers are the shared footprint rule's numbers - the
 * same four corners `fieldContentCornersMm` gives, which the paper, the validation
 * and the output inspector all use.
 */

import { describe, expect, it } from 'vitest';
import { fieldContentCornersMm } from '@printerops/shared';
import { measureFieldBoxes, measureSelectionBoundsMm } from '../components/PaperCanvas.js';
import { printedFieldElement } from '../model/canvasFieldDom.js';
import type { DynamicField } from '../model/types.js';

const SCALE = 2; // px per mm
const GEOMETRY = { marginLeftMm: 2, marginTopMm: 2 };

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left, top, width, height, right: left + width, bottom: top + height, x: left, y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

/** A field button with (or without) its printed layer, with rects in screen px. */
function fieldElement(id: string, printed?: DOMRect, wrapper?: DOMRect): HTMLElement {
  const button = document.createElement('button');
  button.dataset.fieldId = id;
  if (wrapper) button.getBoundingClientRect = () => wrapper;
  if (printed) {
    const layer = document.createElement('span');
    layer.className = 'pp-canvas-field__content';
    layer.getBoundingClientRect = () => printed;
    button.appendChild(layer);
  }
  return button;
}

function sheetWith(...fields: HTMLElement[]): HTMLElement {
  const sheet = document.createElement('div');
  for (const field of fields) sheet.appendChild(field);
  sheet.getBoundingClientRect = () => rect(0, 0, 200, 100);
  return sheet;
}

/** Screen rect of a field box after `rotation`, from the shared footprint rule. */
function turnedScreenRect(field: DynamicField, widthMm: number, heightMm: number): DOMRect {
  const corners = fieldContentCornersMm(
    {
      xMm: field.xMm,
      yMm: field.yMm,
      widthMm,
      heightMm,
      align: field.align,
      rotationDeg: field.rotation ?? 0,
    },
    field.xMm,
    field.yMm,
  );
  const left = Math.min(...corners.map((corner) => corner.xMm)) + GEOMETRY.marginLeftMm;
  const top = Math.min(...corners.map((corner) => corner.yMm)) + GEOMETRY.marginTopMm;
  const right = Math.max(...corners.map((corner) => corner.xMm)) + GEOMETRY.marginLeftMm;
  const bottom = Math.max(...corners.map((corner) => corner.yMm)) + GEOMETRY.marginTopMm;
  return rect(left * SCALE, top * SCALE, (right - left) * SCALE, (bottom - top) * SCALE);
}

const TURNED: DynamicField = {
  id: 'f1', key: 'barcode', label: 'Barcode', defaultValue: '',
  type: 'barcode', barcodeWidthMm: 20, barcodeHeightMm: 5,
  xMm: 20, yMm: 10, fontSize: 10, bold: false, color: '#000000', align: 'left',
  rotation: 90,
};

describe('printed field layer', () => {
  it('is the inner content layer when the field is rendered', () => {
    const button = fieldElement('f1', rect(0, 0, 10, 40));
    expect(printedFieldElement(button)).toBe(button.firstElementChild);
  });

  it('falls back to the field element when there is no inner layer', () => {
    const button = fieldElement('f1');
    expect(printedFieldElement(button)).toBe(button);
  });
});

describe('measuring a turned field', () => {
  it('reports the turned footprint in millimetres of the printable area', () => {
    const sheet = sheetWith(fieldElement('f1', turnedScreenRect(TURNED, 20, 5)));
    const [box] = measureFieldBoxes(sheet, SCALE, GEOMETRY, ['f1']);

    // 20 x 5 mm turned 90° about its top-left anchor covers 5 x 20 mm.
    expect(box).toMatchObject({ id: 'f1' });
    expect(box!.left).toBeCloseTo(15, 6);
    expect(box!.top).toBeCloseTo(10, 6);
    expect(box!.width).toBeCloseTo(5, 6);
    expect(box!.height).toBeCloseTo(20, 6);
  });

  it('keeps an unturned field on the box the canvas has always measured', () => {
    const upright: DynamicField = { ...TURNED, rotation: 0 };
    const sheet = sheetWith(fieldElement('f1', turnedScreenRect(upright, 20, 5)));
    const [box] = measureFieldBoxes(sheet, SCALE, GEOMETRY, ['f1']);
    expect(box!.left).toBeCloseTo(20, 6);
    expect(box!.top).toBeCloseTo(10, 6);
    expect(box!.width).toBeCloseTo(20, 6);
    expect(box!.height).toBeCloseTo(5, 6);
  });

  it('frames the union of a turned and an upright field', () => {
    const upright: DynamicField = { ...TURNED, id: 'f2', rotation: 0, xMm: 40, yMm: 30 };
    const sheet = sheetWith(
      fieldElement('f1', turnedScreenRect(TURNED, 20, 5)),
      fieldElement('f2', turnedScreenRect(upright, 20, 5)),
    );
    const bounds = measureSelectionBoundsMm(sheet, SCALE, GEOMETRY, ['f1', 'f2']);
    // Sheet-relative, so the printable-area margins are added back.
    expect(bounds).toEqual({
      xMm: 17,
      yMm: 12,
      widthMm: 45,
      heightMm: 25,
    });
  });

  it('measures nothing when the sheet is gone or the scale is not usable', () => {
    expect(measureFieldBoxes(null, SCALE, GEOMETRY, ['f1'])).toEqual([]);
    expect(measureFieldBoxes(sheetWith(fieldElement('f1', rect(0, 0, 10, 10))), 0, GEOMETRY, ['f1'])).toEqual([]);
  });
});
