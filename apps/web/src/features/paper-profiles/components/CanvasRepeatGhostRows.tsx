import {
  fieldTransformCss,
  fieldTransformOrigin,
  fitFontSizePt,
  formatFieldValue,
  isStaticFieldType,
  PRINT_FONT_FAMILY,
  PRINT_LINE_HEIGHT,
  readPayloadPath,
  readPayloadText,
  resolveRepeatStepMm,
  offsetFieldForRow,
} from '@printerops/shared';
import { fontPointSizeToPreviewPixels } from '../model/geometry.js';
import type { DynamicField, PaperForm } from '../model/types.js';
import '../studio/repeat-group.css';

function ghostCellText(
  field: DynamicField,
  rowIndex: number,
  sampleItem: unknown,
): string {
  const rowContext: Record<string, unknown> =
    sampleItem !== null && typeof sampleItem === 'object' && !Array.isArray(sampleItem)
      ? { ...(sampleItem as Record<string, unknown>), $row_index: rowIndex + 1 }
      : { $row_index: rowIndex + 1 };
  if (sampleItem !== undefined) {
    const resolved = field.key ? readPayloadText(rowContext, field.key) : undefined;
    if (resolved !== undefined) return formatFieldValue(field, resolved);
    if (field.key === '$row_index') return String(rowIndex + 1);
    return field.defaultValue ? formatFieldValue(field, field.defaultValue) : '';
  }
  if (field.key === '$row_index') return String(rowIndex + 1);
  const raw = field.defaultValue || field.label || field.key || '';
  return raw ? formatFieldValue(field, raw) : '';
}

/**
 * Non-interactive ghost rows (`rowIdx = 1 .. rowsPerPage - 1`) showing the full
 * repeating-row footprint directly on the Paper Studio canvas.
 */
export function CanvasRepeatGhostRows({
  form,
  fields,
  scale,
  pointFor,
  samplePayload,
}: {
  form: PaperForm;
  fields: DynamicField[];
  scale: number;
  pointFor: (field: DynamicField) => { xMm: number; yMm: number };
  samplePayload?: Record<string, unknown> | null;
}) {
  const group = form.repeatGroups?.[0];
  if (!group || !Number.isFinite(group.rowPitchMm) || group.rowPitchMm <= 0) return null;
  const rowsPerPage = Math.max(1, Math.floor(group.rowsPerPage));
  if (rowsPerPage <= 1) return null;

  const memberFields = fields.filter((field) => field.repeatGroupId === group.id);
  if (memberFields.length === 0) return null;

  const step = resolveRepeatStepMm(group, memberFields);
  const rawItems = samplePayload && group.arrayKey ? readPayloadPath(samplePayload, group.arrayKey) : undefined;
  const items = Array.isArray(rawItems) ? rawItems : undefined;

  const ghostNodes = [];
  for (let rowIdx = 1; rowIdx < rowsPerPage; rowIdx += 1) {
    const sampleItem = items ? items[rowIdx] : undefined;
    for (const field of memberFields) {
      if (isStaticFieldType(field.type)) continue;
      const shifted = offsetFieldForRow(field, step, rowIdx);
      const pt = pointFor(shifted);
      const machine = field.type === 'barcode' || field.type === 'qrcode';
      const text = machine
        ? `[${field.type === 'qrcode' ? 'QR' : 'BC'}]`
        : ghostCellText(field, rowIdx, sampleItem);
      const lines = !machine && field.displayWidthMm && field.maxLines && field.maxLines > 1 ? field.maxLines : 1;
      const fontSizePt = !machine && field.shrinkToFit && field.displayWidthMm && lines === 1 && text
        ? fitFontSizePt(text, field.fontSize, field.bold, field.displayWidthMm)
        : field.fontSize;
      const transform = fieldTransformCss({ align: field.align, rotation: field.rotation });
      const transformOrigin = fieldTransformOrigin({ align: field.align, rotation: field.rotation });
      ghostNodes.push(
        <span
          key={`${group.id}-${rowIdx}-${field.id}`}
          className="pp-repeat-ghost-field"
          data-repeat-group-id={group.id}
          data-repeat-ghost-row={rowIdx}
          data-repeat-source-field={field.id}
          aria-hidden="true"
          style={{
            left: pt.xMm * scale,
            top: pt.yMm * scale,
            fontSize: machine ? fontPointSizeToPreviewPixels(7, scale) : fontPointSizeToPreviewPixels(fontSizePt, scale),
            fontWeight: field.bold ? 700 : 400,
            lineHeight: PRINT_LINE_HEIGHT,
            fontFamily: PRINT_FONT_FAMILY,
            color: field.color,
            ...(field.displayWidthMm ? { width: field.displayWidthMm * scale, overflow: 'hidden', textAlign: field.align } : {}),
            ...(machine ? {
              width: (field.type === 'qrcode' ? (field.qrSizeMm ?? 20) : (field.barcodeWidthMm ?? 28)) * scale,
              height: (field.type === 'qrcode' ? (field.qrSizeMm ?? 20) : (field.barcodeHeightMm ?? 12)) * scale,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            } : {}),
            ...(lines > 1 ? { whiteSpace: 'normal', overflowWrap: 'anywhere', maxHeight: `${lines * PRINT_LINE_HEIGHT}em` } : {}),
            ...(transform ? { transform } : {}),
            ...(transformOrigin ? { transformOrigin } : {}),
          }}
        >
          {text}
        </span>,
      );
    }
  }

  return <>{ghostNodes}</>;
}
