/**
 * Live Obsidian floating HUD displaying exact millimetre coordinates, box size,
 * or rotation angle while dragging, resizing, or turning an element on canvas.
 * Never uses `role="status"` so the workspace keeps a single live status footer.
 */

import { isStaticFieldType, staticBoxMm } from '@printerops/shared';
import type { useCanvasInteraction } from '../hooks/useCanvasInteraction.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { DEFAULT_BARCODE_HEIGHT_MM, DEFAULT_BARCODE_WIDTH_MM, DEFAULT_QR_SIZE_MM } from '../model/defaults.js';
import type { Translate } from '../components/types.js';

export function CanvasTransformHud({
  editor,
  interaction,
  t,
}: {
  editor: PaperProfileEditor;
  interaction: ReturnType<typeof useCanvasInteraction>;
  t: Translate;
}) {
  const activeId =
    interaction.rotationPreview?.id ??
    interaction.resizingFieldId ??
    interaction.draggingFieldId;
  if (!activeId) return null;

  const field = editor.ux.dynamicFields.find((candidate) => candidate.id === activeId);
  if (!field) return null;

  const snapped = interaction.snapGuides.length > 0;
  let metric = '';
  if (interaction.rotationPreview) {
    metric = `⟳ ${Math.round(interaction.rotationPreview.degrees)}°`;
  } else if (interaction.resizingFieldId) {
    if (field.type === 'barcode') {
      const w = (field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM).toFixed(1);
      const h = (field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM).toFixed(1);
      metric = `W ${w} × H ${h} mm`;
    } else if (field.type === 'qrcode') {
      const qr = (field.qrSizeMm ?? DEFAULT_QR_SIZE_MM).toFixed(1);
      metric = `${qr} × ${qr} mm`;
    } else if (isStaticFieldType(field.type)) {
      const box = staticBoxMm(field);
      metric = `W ${box.widthMm.toFixed(1)} × H ${box.heightMm.toFixed(1)} mm`;
    } else {
      metric = field.displayWidthMm
        ? `${field.fontSize} pt · W ${field.displayWidthMm.toFixed(1)} mm`
        : `${field.fontSize} pt`;
    }
  } else {
    metric = `X ${field.xMm.toFixed(1)} · Y ${field.yMm.toFixed(1)} mm`;
  }

  return (
    <div className="pp-studio__hud" aria-hidden="true">
      <span className="pp-studio__hud-metric">{metric}</span>
      {snapped && (
        <span className="pp-studio__hud-snap">
          <span className="pp-studio__hud-dot" />
          <span>{t('studio.hud.snapped')}</span>
        </span>
      )}
    </div>
  );
}
