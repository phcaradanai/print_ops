/**
 * Output geometry with a turned field.
 *
 * The geometry inspector and the Live Output dimensions have to agree with the
 * paper. A field carries its own quarter turn *inside* the page transform, so its
 * printed footprint is the turned box - a 20 x 5 mm symbol turned 90° occupies
 * 5 x 20 mm - and the four corners come from the shared `fieldContentCornersMm`
 * rule rather than from the unrotated rectangle this module used to map.
 */

import { describe, expect, it } from 'vitest';
import { designToOutputPoint, fieldContentCornersMm, normaliseFieldRotation, printableToDesignPoint } from '@printerops/shared';
import { resolveFieldOutputGeometry } from '../model/outputGeometry.js';
import { resolveFormGeometry } from '../model/labelGeometry.js';
import { DEFAULT_FORM } from '../model/defaults.js';
import type { DynamicField, PaperForm } from '../model/types.js';

const FORM: PaperForm = { ...DEFAULT_FORM, code: 'LABEL_100X50', name: 'Label 100 x 50 mm' };

function barcode(patch: Partial<DynamicField> = {}): DynamicField {
  return {
    id: 'f1',
    key: 'barcode',
    label: 'Barcode',
    defaultValue: '123456',
    type: 'barcode',
    barcodeWidthMm: 20,
    barcodeHeightMm: 5,
    xMm: 20,
    yMm: 10,
    fontSize: 10,
    bold: false,
    color: '#000000',
    align: 'left',
    ...patch,
  };
}

describe('output geometry of a turned field', () => {
  it('reports the turned footprint, not the upright rectangle', () => {
    const upright = resolveFieldOutputGeometry(FORM, barcode());
    const turned = resolveFieldOutputGeometry(FORM, barcode({ rotation: 90 }));

    expect(upright.output.widthMm).toBeCloseTo(20, 6);
    expect(upright.output.heightMm).toBeCloseTo(5, 6);
    expect(turned.output.widthMm).toBeCloseTo(5, 6);
    expect(turned.output.heightMm).toBeCloseTo(20, 6);
    // The same swap in whole printer dots, rounded once from the millimetres.
    expect(turned.dots.widthDots).toBe(upright.dots.heightDots);
    expect(turned.dots.heightDots).toBe(upright.dots.widthDots);
  });

  it('says the field itself turned, and names its angle', () => {
    const upright = resolveFieldOutputGeometry(FORM, barcode());
    const turned = resolveFieldOutputGeometry(FORM, barcode({ rotation: 270 }));

    expect(upright.fieldRotation).toBe(0);
    expect(upright.notes).not.toContain('field-turn');
    expect(turned.fieldRotation).toBe(270);
    expect(turned.notes).toContain('field-turn');
    // The paper itself is upright in this profile, so this note can only be the field.
    expect(turned.notes).not.toContain('quarter-turn');
  });

  it('normalises a loose angle before resolving anything', () => {
    expect(resolveFieldOutputGeometry(FORM, barcode({ rotation: 45 as DynamicField['rotation'] })).fieldRotation)
      .toBe(normaliseFieldRotation(45));
    expect(resolveFieldOutputGeometry(FORM, barcode({ rotation: 45 as DynamicField['rotation'] })).output)
      .toEqual(resolveFieldOutputGeometry(FORM, barcode({ rotation: 90 })).output);
  });

  it('maps the shared corner rule through the print matrix, one source of truth', () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      for (const align of ['left', 'center', 'right'] as const) {
        const field = barcode({ rotation, align });
        const geometry = resolveFormGeometry(FORM);
        const anchor = printableToDesignPoint(geometry, field.xMm, field.yMm);
        const corners = fieldContentCornersMm(
          {
            xMm: field.xMm,
            yMm: field.yMm,
            widthMm: 20,
            heightMm: 5,
            align,
            rotationDeg: rotation,
          },
          anchor.xMm,
          anchor.yMm,
        ).map((corner) => designToOutputPoint(geometry, corner.xMm, corner.yMm));

        const resolved = resolveFieldOutputGeometry(FORM, field);
        expect(resolved.output.xMm).toBeCloseTo(Math.min(...corners.map((corner) => corner.xMm)), 6);
        expect(resolved.output.yMm).toBeCloseTo(Math.min(...corners.map((corner) => corner.yMm)), 6);
        expect(resolved.output.widthMm).toBeCloseTo(
          Math.max(...corners.map((corner) => corner.xMm)) - Math.min(...corners.map((corner) => corner.xMm)),
          6,
        );
        expect(resolved.output.heightMm).toBeCloseTo(
          Math.max(...corners.map((corner) => corner.yMm)) - Math.min(...corners.map((corner) => corner.yMm)),
          6,
        );
      }
    }
  });

  it('judges the printable area on the turned footprint', () => {
    // 40 mm wide, 5 mm high, anchored 50 mm across a 96 x 46 mm printable area:
    // the upright symbol fits, the turned one hangs 40 mm down from its anchor,
    // landing past the bottom margin but still on the paper.
    const upright = resolveFieldOutputGeometry(FORM, barcode({ barcodeWidthMm: 40, xMm: 50, yMm: 8 }));
    const turned = resolveFieldOutputGeometry(FORM, barcode({ barcodeWidthMm: 40, xMm: 50, yMm: 8, rotation: 90 }));

    expect(upright.printableStatus).toBe('inside');
    expect(turned.printableStatus).toBe('outside-printable');
    expect(turned.clipping.clipped).toBe(false);
  });

  it('leaves an unturned field byte-for-byte where it was', () => {
    const absent = resolveFieldOutputGeometry(FORM, barcode());
    const explicitZero = resolveFieldOutputGeometry(FORM, barcode({ rotation: 0 }));
    expect(explicitZero.output).toEqual(absent.output);
    expect(explicitZero.dots).toEqual(absent.dots);
    expect(explicitZero.notes).toEqual(absent.notes);
  });
});
