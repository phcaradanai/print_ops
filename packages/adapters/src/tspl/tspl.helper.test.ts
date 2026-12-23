import { describe, expect, it } from 'vitest';

import {
  addTsplProfileField,
  buildTsplTestLabel,
  TsplBuilder,
  tsplRotationForField,
} from './tspl.helper.js';

/**
 * TSPL is the one native transport in this repo whose object commands carry a
 * rotation operand. A paper-profile field's stored quarter turn has to reach
 * that operand — never be silently dropped — because the printed label is the
 * only place the operator can see the turn was honoured.
 */

describe('TSPL field rotation', () => {
  it('maps a stored quarter turn straight onto the TSPL rotation operand', () => {
    expect(tsplRotationForField({ rotation: 0 })).toBe(0);
    expect(tsplRotationForField({ rotation: 90 })).toBe(90);
    expect(tsplRotationForField({ rotation: 180 })).toBe(180);
    expect(tsplRotationForField({ rotation: 270 })).toBe(270);
    // A free angle snaps to the nearest quarter turn through the one shared rule;
    // garbage is upright, never an illegal TSPL operand.
    expect(tsplRotationForField({ rotation: 45 })).toBe(90);
    expect(tsplRotationForField({ rotation: -90 })).toBe(270);
    expect(tsplRotationForField({})).toBe(0);
    expect(tsplRotationForField({ rotation: 'not-a-number' })).toBe(0);
  });

  it('feeds the builder rotation operand from the field, converting mm to dots once', () => {
    const builder = new TsplBuilder().startLabel({ widthMm: 100, heightMm: 75 });
    expect(addTsplProfileField(
      builder,
      { key: 'patient_name', type: 'text', xMm: 5, yMm: 5, rotation: 90 },
      'นางสาวสมศรี ใจดี',
    )).toBe(true);
    expect(addTsplProfileField(
      builder,
      { key: 'hn', type: 'barcode', xMm: 5, yMm: 20, rotation: 180, barcodeSymbology: 'code128', barcodeHeightMm: 12 },
      'HN-0001',
    )).toBe(true);

    const label = builder.build();
    // 5 mm and 20 mm at 203 dpi, 12 mm bar height: rounded once, in dots.
    expect(label).toContain('TEXT 40,40,"3",90,1,1,"นางสาวสมศรี ใจดี"');
    expect(label).toContain('BARCODE 40,160,"128",96,1,180,2,2,"HN-0001"');
  });

  it('reports a field it cannot express instead of dropping the turn', () => {
    const builder = new TsplBuilder().startLabel({ widthMm: 100, heightMm: 75 });
    // A QR code needs a separate QRCODE command this builder does not emit; a
    // shape or image needs BITMAP. Returning false is the caller's signal to
    // warn, exactly as the render result does for ZPL/TSPL templates.
    expect(addTsplProfileField(builder, { key: 'vn', type: 'qrcode', xMm: 70, yMm: 5, rotation: 90 }, 'VN-1')).toBe(false);
    expect(addTsplProfileField(builder, { key: 'rule', type: 'shape', xMm: 5, yMm: 60, rotation: 270 }, '')).toBe(false);
    expect(addTsplProfileField(builder, { key: 'logo', type: 'image', xMm: 80, yMm: 5, rotation: 90 }, '')).toBe(false);
    // A symbology TSPL cannot name natively is not guessed.
    expect(addTsplProfileField(
      builder,
      { key: 'dm', type: 'barcode', xMm: 5, yMm: 5, barcodeSymbology: 'datamatrix' },
      'DM-1',
    )).toBe(false);
    // Nothing was emitted for any of them.
    expect(builder.build()).not.toContain('TEXT');
    expect(builder.build()).not.toContain('BARCODE');
  });

  it('escapes a value that would otherwise end the TSPL argument', () => {
    const builder = new TsplBuilder();
    expect(addTsplProfileField(builder, { key: 'text', type: 'text', xMm: 0, yMm: 0 }, 'a"b\r\nc')).toBe(true);
    expect(builder.build()).toContain('"a\'b  c"');
    expect(builder.build()).not.toContain('\r\n,"');
  });

  it('keeps the printer self-test label byte-for-byte unchanged', () => {
    const label = buildTsplTestLabel('LAB_LABEL_01');
    expect(label).toContain('SIZE 60 mm, 30 mm');
    expect(label).toContain('TEXT 10,5,"3",0,1,1,"PrintOps Test"');
    expect(label).toContain('BARCODE 10,65,"128",60,1,0,2,2,"PRINTOPS-TEST"');
  });
});
