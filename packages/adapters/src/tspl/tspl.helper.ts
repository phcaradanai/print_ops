/**
 * TSPL (TSC Programming Language) helper utilities.
 * Used for TSC / POSTEK and compatible label printers.
 * Skeleton — expand with full TSPL command set.
 */

import { toQuarterTurn } from '@printerops/shared';

/** The four object rotations a TSPL `TEXT` / `BARCODE` command can carry. */
export type TsplRotation = 0 | 90 | 180 | 270;

export interface TsplLabelOptions {
  widthMm: number;
  heightMm: number;
  speedMmSec?: number;
  densityPercent?: number;
  copies?: number;
}

export interface TsplTextField {
  x: number;
  y: number;
  fontName?: string;
  rotation?: TsplRotation;
  xMul?: number;
  yMul?: number;
  text: string;
}

export interface TsplBarcodeField {
  x: number;
  y: number;
  codeType?: string;
  height?: number;
  readable?: 0 | 1 | 2;
  rotation?: TsplRotation;
  data: string;
}

export class TsplBuilder {
  private lines: string[] = [];

  startLabel(opts: TsplLabelOptions): this {
    this.lines.push(`SIZE ${opts.widthMm} mm, ${opts.heightMm} mm`);
    this.lines.push(`GAP 2 mm, 0 mm`);
    this.lines.push(`SPEED ${opts.speedMmSec ?? 4}`);
    this.lines.push(`DENSITY ${opts.densityPercent ?? 8}`);
    if (opts.copies && opts.copies > 1) this.lines.push(`SET PEEL OFF`);
    this.lines.push('CLS');
    return this;
  }

  addText(field: TsplTextField): this {
    const font = field.fontName ?? '3';
    const rot = field.rotation ?? 0;
    const xm = field.xMul ?? 1;
    const ym = field.yMul ?? 1;
    this.lines.push(`TEXT ${field.x},${field.y},"${font}",${rot},${xm},${ym},"${field.text}"`);
    return this;
  }

  addBarcode(field: TsplBarcodeField): this {
    const type = field.codeType ?? '128';
    const h = field.height ?? 60;
    const readable = field.readable ?? 1;
    const rot = field.rotation ?? 0;
    this.lines.push(`BARCODE ${field.x},${field.y},"${type}",${h},${readable},${rot},2,2,"${field.data}"`);
    return this;
  }

  print(copies = 1): this {
    this.lines.push(`PRINT ${copies},1`);
    return this;
  }

  build(): string {
    return this.lines.join('\r\n');
  }
}

/** Build a minimal TSPL test label. */
export function buildTsplTestLabel(printerCode: string): string {
  return new TsplBuilder()
    .startLabel({ widthMm: 60, heightMm: 30 })
    .addText({ x: 10, y: 5, text: 'PrintOps Test' })
    .addText({ x: 10, y: 35, text: `Printer: ${printerCode}` })
    .addBarcode({ x: 10, y: 65, data: 'PRINTOPS-TEST' })
    .print(1)
    .build();
}

/** TSPL coordinates are printer dots; the profile stores millimetres. */
function millimetersToTsplDots(millimeters: number, dpi: number): number {
  if (!Number.isFinite(millimeters) || !Number.isFinite(dpi) || dpi <= 0) return 0;
  return Math.round((millimeters * dpi) / 25.4);
}

/**
 * The object rotation a stored paper-profile field should be emitted with.
 *
 * TSPL carries rotation as an integer operand on every TEXT/BARCODE object and
 * understands quarter turns only — the same vocabulary the stored field
 * rotation uses — so the value passes through the one shared quarter-turn
 * normalisation. Nothing here re-derives the rule.
 */
export function tsplRotationForField(field: { rotation?: unknown }): TsplRotation {
  return toQuarterTurn(field.rotation);
}

/** The printed fields a profile-driven TSPL label can express. */
export interface TsplProfileField {
  key: string;
  type: string;
  xMm: number;
  yMm: number;
  /** Stored quarter turn of the field, about its own anchor. */
  rotation?: number;
  /** Only meaningful when type === 'barcode'. */
  barcodeSymbology?: string;
  /** Only meaningful when type === 'barcode'; bar height in mm. */
  barcodeHeightMm?: number;
}

const TSPL_BARCODE_TYPES: Record<string, string> = {
  code128: '128',
  code39: '39',
  ean13: 'EAN13',
};

/**
 * Add one paper-profile field to a TSPL label, feeding the builder's existing
 * `rotation` operand from the field's stored quarter turn.
 *
 * This is the one place a field rotation becomes a TSPL primitive: TSPL can
 * honour a quarter turn natively. Text-like fields and the Code 128/39/EAN-13
 * barcodes are expressible. A QR code, a Datamatrix, a shape or an image is not
 * — TSPL needs a separate QRCODE/BITMAP command this skeleton does not build —
 * so those return false and the caller must report that it could not print the
 * field rather than silently dropping the turn. Coordinates are converted once,
 * mm → printer dots, at the profile's own resolution.
 */
export function addTsplProfileField(
  builder: TsplBuilder,
  field: TsplProfileField,
  value: string,
  dpi = 203,
): boolean {
  const x = millimetersToTsplDots(field.xMm, dpi);
  const y = millimetersToTsplDots(field.yMm, dpi);
  const rotation = tsplRotationForField(field);
  if (field.type === 'barcode') {
    const codeType = TSPL_BARCODE_TYPES[field.barcodeSymbology ?? 'code128'];
    if (!codeType) return false;
    const height = millimetersToTsplDots(field.barcodeHeightMm ?? 12, dpi);
    builder.addBarcode({ x, y, codeType, height, readable: 1, rotation, data: tsplEscape(value) });
    return true;
  }
  if (field.type === 'text' || field.type === 'date' || field.type === 'number') {
    builder.addText({ x, y, fontName: '3', rotation, text: tsplEscape(value) });
    return true;
  }
  return false;
}

/** TSPL string arguments are double-quoted: a quote or a line break would end the argument. */
function tsplEscape(value: string): string {
  return value.replace(/[\r\n]/g, ' ').replace(/"/g, "'");
}
