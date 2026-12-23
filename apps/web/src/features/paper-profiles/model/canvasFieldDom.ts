/**
 * The canvas field's DOM contract, shared by the canvas and everything that
 * measures it.
 *
 * One field renders as two layers: the button (`.pp-canvas-field`) is the
 * unturned, aligned wrapper, and its inner content layer
 * (`.pp-canvas-field__content`) is the printed element itself. Measurement, the
 * marquee, align/distribute and fit-selection all read the printed layer, because
 * that is the box the paper will carry: an unturned field's inner rect is the
 * aligned field box, and a turned field's inner rect is its turned footprint (a
 * quarter turn is axis-aligned, so the rect is exact).
 */
import type { FieldBox } from './align.js';
import { getVisualPaperGeometry } from './geometry.js';

export const PRINTED_FIELD_LAYER_CLASS = 'pp-canvas-field__content';

/** The element that paints the printed field, falling back to the field itself. */
export function printedFieldElement(fieldElement: HTMLElement): HTMLElement {
  return fieldElement.querySelector<HTMLElement>('.' + PRINTED_FIELD_LAYER_CLASS) ?? fieldElement;
}

/**
 * Measures fields as rendered on the design canvas, in mm from the
 * printable-area origin.
 *
 * The canvas uses the print's own units and font, so these boxes are the printed
 * ones: align, distribute, the nine-position presets and snapping all work on
 * the box the paper will carry, rotated fields included. Shared by the canvas
 * panels and by the pointer pipeline, which needs the footprint before a drag
 * starts.
 */
export function measureFieldBoxes(
  sheet: HTMLElement | null,
  scale: number,
  geometry: { marginLeftMm: number; marginTopMm: number },
  ids: string[],
): FieldBox[] {
  if (!sheet || scale <= 0) return [];
  const origin = sheet.getBoundingClientRect();
  return ids.flatMap((id) => {
    const element = sheet.querySelector<HTMLElement>(`[data-field-id="${CSS.escape(id)}"]`);
    if (!element) return [];
    const rect = printedFieldElement(element).getBoundingClientRect();
    return [{
      id,
      left: (rect.left - origin.left) / scale - geometry.marginLeftMm,
      top: (rect.top - origin.top) / scale - geometry.marginTopMm,
      width: rect.width / scale,
      height: rect.height / scale,
    }];
  });
}

/**
 * The measured boxes of `ids`, in the design-canvas millimetres a field's
 * anchor is stored in.
 *
 * Rendered rectangles are measured against the *sheet* (the media), so the
 * conversion has to subtract the sheet's own margins. In a tiled profile the
 * design surface is one label cell whose geometry has zero margins: passing
 * that geometry's margins left the media margin in every box, which offset
 * every snap target and every align/distribute by the margin. Callers therefore
 * never pass a geometry; they pass the form and this reads the one visual
 * geometry the canvas draws with.
 */
export function measureFieldBoxesOnSheet(
  sheet: HTMLElement | null,
  scale: number,
  form: Parameters<typeof getVisualPaperGeometry>[0],
  ids: string[],
): FieldBox[] {
  const visual = getVisualPaperGeometry(form);
  return measureFieldBoxes(sheet, scale, { marginLeftMm: visual.marginLeftMm, marginTopMm: visual.marginTopMm }, ids);
}
