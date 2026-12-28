import { memo, useCallback, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { PaperGeometry } from '@printerops/shared';
import './canvas.css';
import { qrQuietZoneMm, renderBarcodeSvg } from '../../../lib/barcode.js';
import { DEFAULT_STATIC_BOX_MM, fieldTransformCss, fieldTransformOrigin, fitFontSizePt, formatFieldValue, IMAGE_DATA_URI_PATTERN, isStaticFieldType, MAX_IMAGE_DATA_URI_CHARS, normaliseFieldRotation, PRINT_FONT_FAMILY, PRINT_LINE_HEIGHT, staticBoxMm, type PaperLayoutDiagnostic, type QuarterTurn } from '@printerops/shared';
import { useLocale } from '../../../i18n/index.js';
import { alignAnchorOffsetPercent, canvasViewSizeMm, canvasViewTransformCss, screenDeltaToDocDelta } from '../model/fieldGeometry.js';
import { PRINTED_FIELD_LAYER_CLASS, measureFieldBoxes } from '../model/canvasFieldDom.js';
import {
  gripStyle,
  legacyResizeGrip,
  pressIsFieldInterior,
  RESIZE_GRIPS,
  resizeGripCursor,
  resizeGripStyle,
  ROTATE_GRIP_CORNER,
  scaledResizeGripStyle,
  scaledRotateGripStyle,
} from '../model/gesture.js';
import type { SnapGuideMm } from '../model/snapping.js';
import { fontPointSizeToPreviewPixels, getVisualPaperGeometry, mapPrintablePointToVisual } from '../model/geometry.js';
import { layoutCellRectsMm, layoutGapRectsMm } from '../model/layout.js';
import { DEFAULT_BARCODE_HEIGHT_MM, DEFAULT_BARCODE_WIDTH_MM, DEFAULT_QR_SIZE_MM } from '../model/defaults.js';
import type {
  DynamicField,
  DynamicFieldBarcodeSymbology,
  DynamicFieldType,
  ImportFitMode,
  PaperForm,
  PaperProfileUx as UxOptions,
} from '../model/types.js';
import type { FieldBox } from '../model/align.js';
import type { CanvasViewportBounds } from '../hooks/useCanvasViewport.js';

import { IconButton } from './editorPrimitives.js';
import { DraftNumberInput } from './DraftNumberInput.js';
import { CanvasRepeatGhostRows } from './CanvasRepeatGhostRows.js';
import { perfBegin, perfBump, perfEnd } from '../model/perfTrace.js';

/** On-screen thickness of the ruler strips, kept constant at every zoom. */
export const RULER_THICKNESS_PX = 24;

/** Tick intervals in mm, smallest first; the ruler picks from this ladder. */
const RULER_TICK_STEPS_MM = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000] as const;
/** Labelled ticks are never drawn closer than this many on-screen px. */
const RULER_LABEL_SPACING_PX = 36;
/** Tick marks are never drawn closer than this many on-screen px. */
const RULER_TICK_SPACING_PX = 4;

/** Smallest ladder step that keeps `minPx` between ticks at the effective scale. */
function rulerStepMm(effectiveScale: number, minPx: number): number {
  for (const step of RULER_TICK_STEPS_MM) {
    if (step * effectiveScale >= minPx) return step;
  }
  return RULER_TICK_STEPS_MM[RULER_TICK_STEPS_MM.length - 1]!;
}

/** Unlabelled ticks between labels, or null when they would be denser than 4px. */
function rulerMinorStepMm(majorStepMm: number, effectiveScale: number): number | null {
  for (const divisor of [5, 2]) {
    const step = majorStepMm / divisor;
    if (Number.isInteger(step) && step * effectiveScale >= RULER_TICK_SPACING_PX) return step;
  }
  return null;
}

/**
 * Tick intervals the ruler draws at a given on-screen px-per-mm. Decimated from
 * a millimetre ladder so labels never collide and tick marks never crowd:
 * labels keep at least 36px, marks at least 4px, at 25% and 400% zoom alike.
 */
export function canvasRulerTickPlan(effectiveScale: number): { majorMm: number; minorMm: number | null } {
  const safeScale = effectiveScale > 0 ? effectiveScale : 1;
  const majorMm = rulerStepMm(safeScale, RULER_LABEL_SPACING_PX);
  return { majorMm, minorMm: rulerMinorStepMm(majorMm, safeScale) };
}

/**
 * Display-only viewport turn for the live sheet.
 *
 * The inner sheet keeps its native width/height, document millimetres and
 * printed output; only its CSS presentation is turned inside a frame sized to
 * the swapped viewport footprint. At 0° no wrapper is rendered at all.
 */
export function CanvasViewRotator({
  widthMm,
  heightMm,
  scale,
  viewRotation = 0,
  children,
}: {
  widthMm: number;
  heightMm: number;
  scale: number;
  viewRotation?: QuarterTurn;
  children: ReactNode;
}) {
  const rotation = normaliseFieldRotation(viewRotation);
  if (rotation === 0) return <>{children}</>;
  const view = canvasViewSizeMm(widthMm, heightMm, rotation);
  return (
    <div
      className="pp-canvas-view-frame"
      data-canvas-view-rotation={rotation}
      style={{
        position: 'relative',
        width: view.widthMm * scale,
        height: view.heightMm * scale,
        flexShrink: 0,
      }}
    >
      <div
        className="pp-canvas-view-rotator"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: widthMm * scale,
          height: heightMm * scale,
          transformOrigin: 'left top',
          transform: canvasViewTransformCss(rotation),
        }}
      >
        {children}
      </div>
    </div>
  );
}

export function RulerSheet({
  form,
  scale,
  showRulers,
  unit,
  zoom = 1,
  viewRotation = 0,
  children,
}: {
  form: PaperForm;
  scale: number;
  showRulers: boolean;
  unit: 'mm' | 'cm' | 'px';
  viewRotation?: QuarterTurn;
  /**
   * Viewport multiplier the containing CSS transform applies to everything
   * inside the canvas. Ruler chrome divides by it, so the strip stays the
   * same on-screen size while its tick positions follow the paper.
   */
  zoom?: number;
  children: ReactNode;
}) {
  if (!showRulers) return <>{children}</>;

  // The design view is always upright; rotation/flip apply only at print time.
  // The ruler frames the SHEET (the media), so a tiling's cells line up with it.
  const { widthMm, heightMm } = getVisualPaperGeometry(form);
  const view = canvasViewSizeMm(widthMm, heightMm, viewRotation);
  const frame = { width: view.widthMm, height: view.heightMm };
  const pvW = frame.width * scale;
  const pvH = frame.height * scale;
  const safeZoom = zoom > 0 ? zoom : 1;
  const effectiveScale = scale * safeZoom;
  // Inverse-scaled chrome: 24px thick and 7–10px labels at 25%, 100% and 400%.
  const rulerThickness = RULER_THICKNESS_PX / safeZoom;
  const labelFontPx = Math.min(10, Math.max(7, effectiveScale * 2));
  const fontSize = labelFontPx / safeZoom;
  const subFontSize = Math.max(7, labelFontPx - 1) / safeZoom;
  // Decimate the ladder when a step would draw ticks closer than their label.
  const { majorMm: majorTickMm, minorMm: minorTickMm } = canvasRulerTickPlan(effectiveScale);

  function tickLabel(vMm: number): string {
    if (unit === 'cm') return `${(vMm / 10).toFixed(1)} cm`;
    if (unit === 'px') return `${Math.round((vMm * form.dpi) / 25.4)} px`;
    return `${Math.round(vMm)} mm`;
  }

  function renderTicks(totalMm: number, vertical: boolean): ReactNode[] {
    const ticks: ReactNode[] = [];
    const totalPx = totalMm * scale;
    for (let mmJ = 0; mmJ <= totalMm; mmJ += majorTickMm) {
      const pos = mmJ * scale;
      if (pos > totalPx) break;
      ticks.push(
        <div key={`major-${mmJ}`} style={{
          position: 'absolute',
          ...(vertical
            ? { top: pos, left: 0, height: 0, width: '100%', borderBottom: '1px solid #6b7280' }
            : { left: pos, top: 0, width: 0, height: '100%', borderLeft: '1px solid #6b7280' }
          ),
        }}>
          <span style={{
            position: 'absolute',
            fontSize: `${fontSize}px`,
            color: '#374151',
            ...(vertical
              ? {
                top: mmJ === 0 ? 2 : mmJ >= totalMm ? -2 : 0,
                right: 4,
                transform: mmJ === 0 ? undefined : mmJ >= totalMm ? 'translateY(-100%)' : 'translateY(-50%)',
                textAlign: 'right' as const,
                whiteSpace: 'nowrap',
              }
              : {
                left: mmJ === 0 ? 2 : mmJ >= totalMm ? -2 : 0,
                top: 2,
                transform: mmJ === 0 ? undefined : mmJ >= totalMm ? 'translateX(-100%)' : 'translateX(-50%)',
                whiteSpace: 'nowrap',
              }
            ),
          }}>{tickLabel(mmJ)}</span>
        </div>
      );
    }
    if (minorTickMm !== null && minorTickMm < majorTickMm) {
      for (let mmJ = minorTickMm; mmJ <= totalMm; mmJ += minorTickMm) {
        if (mmJ % majorTickMm === 0) continue;
        const pos = mmJ * scale;
        if (pos > totalPx) break;
        ticks.push(
          <div key={`minor-${mmJ}`} style={{
            position: 'absolute',
            ...(vertical
              ? { top: pos, left: 0, height: 0, width: '40%', borderBottom: '1px solid #d1d5db' }
              : { left: pos, top: 0, width: 0, height: '40%', borderLeft: '1px solid #d1d5db' }
            ),
          }} />
        );
      }
    }
    return ticks;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column' as const, gap: 0, width: rulerThickness + pvW, flexShrink: 0 }}>
      {/* Top row: corner cell + horizontal ruler */}
      <div style={{ display: 'flex', flexDirection: 'row' as const, gap: 0 }}>
        {/* Corner cell: zero origin intersection */}
        <div style={{
          width: rulerThickness,
          height: rulerThickness,
          borderRight: '1px solid #d1d5db',
          borderBottom: '1px solid #d1d5db',
          background: '#f9fafb',
          flexShrink: 0,
          display: 'grid',
          placeItems: 'center',
          color: '#374151',
          fontSize: `${fontSize}px`,
          fontWeight: 600,
        }}>
          <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', lineHeight: 1 }}>
            <span>0</span>
            <span style={{ fontSize: `${subFontSize}px`, fontWeight: 500 }}>{unit}</span>
          </span>
        </div>
        {/* Horizontal ruler */}
        <div style={{
          height: rulerThickness,
          flex: 1,
          width: pvW,
          flexShrink: 0,
          borderBottom: '1px solid #d1d5db',
          position: 'relative' as const,
          overflow: 'hidden',
          background: '#f9fafb',
        }}>
          <div style={{ width: pvW, height: rulerThickness, position: 'relative' as const }}>
            {renderTicks(frame.width, false)}
          </div>
        </div>
      </div>
      {/* Bottom row: vertical ruler + paper */}
      <div style={{ display: 'flex', flexDirection: 'row' as const, gap: 0 }}>
        <div style={{
          width: rulerThickness,
          borderRight: '1px solid #d1d5db',
          position: 'relative' as const,
          background: '#f9fafb',
          overflow: 'hidden',
          height: pvH,
          flexShrink: 0,
        }}>
          <div style={{ width: rulerThickness, height: pvH, position: 'relative' as const }}>
            {renderTicks(frame.height, true)}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * Type (+ symbology, when type === 'barcode') selector shared by all three
 * field-editing panels (desktop compact row, mobile modal, drawer).
 */
/** Reads a PNG/JPEG logo into the data URI the profile stores; the API enforces the same limits. */
function ImageFileInput({ onUpdate }: { onUpdate: (patch: Partial<DynamicField>) => void }) {
  const { t } = useLocale();
  const [error, setError] = useState(false);
  return (
    <span>
      <input type="file" accept="image/png,image/jpeg" aria-label={t('page.paperProfiles.imageFile')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => {
            const uri = String(reader.result);
            const ok = IMAGE_DATA_URI_PATTERN.test(uri) && uri.length <= MAX_IMAGE_DATA_URI_CHARS;
            setError(!ok);
            if (ok) onUpdate({ imageDataUri: uri });
          };
          reader.readAsDataURL(file);
        }} />
      {error && <small role="alert" style={{ color: 'var(--state-danger-text)' }}>{t('page.paperProfiles.imageTooLarge')}</small>}
    </span>
  );
}

export function FieldTypeControls({
  field,
  onUpdate,
  selectClassName = 'ui-select ui-select--sm',
  numberClassName = 'ui-input ui-input--sm',
}: {
  field: DynamicField;
  onUpdate: (patch: Partial<DynamicField>) => void;
  /** Control classes, so every panel gets the same states without duplicating them. */
  selectClassName?: string;
  numberClassName?: string;
}) {
  // Defaulted, not optional-and-forgotten: the full-preview inspector rendered
  // these with no class at all, so the same control looked unstyled there and
  // styled in the field drawer.
  const { t } = useLocale();
  return (
    <>
      <select
        aria-label={t('page.paperProfiles.fieldType')}
        value={field.type}
        onChange={(e) => {
          const nextType = e.target.value as DynamicFieldType;
          const patch: Partial<DynamicField> = { type: nextType };
          // Pre-fill a sensible real-world size the first time a field becomes
          // a barcode/QR, so the size input never starts out blank/undefined.
          if (nextType === 'barcode' && field.barcodeHeightMm == null) patch.barcodeHeightMm = DEFAULT_BARCODE_HEIGHT_MM;
          if (nextType === 'barcode' && field.barcodeWidthMm == null) patch.barcodeWidthMm = DEFAULT_BARCODE_WIDTH_MM;
          if (nextType === 'qrcode' && field.qrSizeMm == null) patch.qrSizeMm = DEFAULT_QR_SIZE_MM;
          if (isStaticFieldType(nextType) && field.boxWidthMm == null) Object.assign(patch, { boxWidthMm: DEFAULT_STATIC_BOX_MM.widthMm, boxHeightMm: DEFAULT_STATIC_BOX_MM.heightMm });
          onUpdate(patch);
        }}
        className={selectClassName}
      >
        <option value="text">{t('page.paperProfiles.fieldTypeText')}</option>
        <option value="barcode">{t('page.paperProfiles.fieldTypeBarcode')}</option>
        <option value="qrcode">{t('page.paperProfiles.fieldTypeQrcode')}</option>
        <option value="date">{t('page.paperProfiles.fieldTypeDate')}</option>
        <option value="number">{t('page.paperProfiles.fieldTypeNumber')}</option>
        <option value="shape">{t('page.paperProfiles.fieldTypeShape')}</option>
        <option value="image">{t('page.paperProfiles.fieldTypeImage')}</option>
      </select>
      {isStaticFieldType(field.type) && (
        <>
          {(['boxWidthMm', 'boxHeightMm'] as const).map((key) => (
            <DraftNumberInput key={key}
              aria-label={t(key === 'boxWidthMm' ? 'page.paperProfiles.boxWidthMm' : 'page.paperProfiles.boxHeightMm')}
              title={t(key === 'boxWidthMm' ? 'page.paperProfiles.boxWidthMm' : 'page.paperProfiles.boxHeightMm')}
              min={0.2} max={500} step={0.1}
              value={staticBoxMm(field)[key === 'boxWidthMm' ? 'widthMm' : 'heightMm']}
              normalize={(value) => Math.max(0.2, Math.min(500, value))}
              onValueChange={(value) => onUpdate({ [key]: value })}
              className={numberClassName}
            />
          ))}
          {field.type === 'shape' && (
            <DraftNumberInput
              aria-label={t('page.paperProfiles.borderMm')} title={t('page.paperProfiles.borderMm')}
              min={0} max={10} step={0.1}
              value={field.borderMm ?? DEFAULT_STATIC_BOX_MM.borderMm}
              normalize={(value) => Math.max(0, Math.min(10, value))}
              onValueChange={(value) => onUpdate({ borderMm: value })}
              className={numberClassName}
            />
          )}
          {field.type === 'image' && <ImageFileInput onUpdate={onUpdate} />}
        </>
      )}
      {field.type === 'barcode' && (
        <>
          <select
            aria-label={t('page.paperProfiles.barcodeSymbology')}
            value={field.barcodeSymbology ?? 'code128'}
            onChange={(e) => onUpdate({ barcodeSymbology: e.target.value as DynamicFieldBarcodeSymbology })}
            className={selectClassName}
          >
            <option value="code128">{t('page.paperProfiles.symbologyCode128')}</option>
            <option value="code39">{t('page.paperProfiles.symbologyCode39')}</option>
            <option value="ean13">{t('page.paperProfiles.symbologyEan13')}</option>
            <option value="datamatrix">{t('page.paperProfiles.symbologyDatamatrix')}</option>
          </select>
          <DraftNumberInput
            aria-label={t('page.paperProfiles.barcodeHeightMm')}
            title={t('page.paperProfiles.barcodeHeightMm')}
            min={4}
            max={60}
            step={0.5}
            value={field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM}
            normalize={(value) => Math.max(4, Math.min(60, value))}
            onValueChange={(value) => onUpdate({ barcodeHeightMm: value })}
            className={numberClassName}
          />
          <DraftNumberInput
            aria-label={t('page.paperProfiles.barcodeWidthMm')}
            title={t('page.paperProfiles.barcodeWidthMm')}
            min={4}
            max={100}
            step={0.5}
            value={field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM}
            normalize={(value) => Math.max(4, Math.min(100, value))}
            onValueChange={(value) => onUpdate({ barcodeWidthMm: value })}
            className={numberClassName}
          />
        </>
      )}
      {field.type === 'qrcode' && (
        <DraftNumberInput
          aria-label={t('page.paperProfiles.qrSizeMm')}
          title={t('page.paperProfiles.qrSizeMm')}
          min={4}
          max={100}
          step={0.5}
          value={field.qrSizeMm ?? DEFAULT_QR_SIZE_MM}
          normalize={(value) => Math.max(4, Math.min(100, value))}
          onValueChange={(value) => onUpdate({ qrSizeMm: value })}
          className={numberClassName}
        />
      )}
    </>
  );
}

/**
 * Real-size live preview shown directly beside the settings controls (not
 * just on the far-away design canvas), so adjusting symbology/size/default
 * value gives immediate visual feedback about what will actually print.
 * Rendered at true physical scale using CSS mm units — SVG has no fixed
 * width/height (only a viewBox), so it scales cleanly to any box size.
 */
export function FieldBarcodePreview({ field }: { field: DynamicField }) {
  const { t } = useLocale();
  if (field.type !== 'barcode' && field.type !== 'qrcode') return null;
  const sample = field.defaultValue || field.label || field.key || (field.type === 'qrcode' ? 'QR-SAMPLE' : '123456');
  const svg = renderBarcodeSvg(sample, field.type, field.barcodeSymbology);
  const heightMm = field.type === 'qrcode' ? (field.qrSizeMm ?? DEFAULT_QR_SIZE_MM) : (field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM);
  const widthMm = field.type === 'qrcode' ? (field.qrSizeMm ?? DEFAULT_QR_SIZE_MM) : (field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM);
  const quietMm = field.type === 'qrcode' ? (qrQuietZoneMm(sample, heightMm) ?? 0) : 0;
  return (
    <div className="pp-barcode-preview">
      {svg ? (
        <span
          aria-label={`${field.type} preview for ${sample}`}
          style={{
            display: 'inline-block',
            maxWidth: '100%',
            height: `${heightMm}mm`,
            width: `${widthMm}mm`,
            padding: quietMm ? `${quietMm}mm` : undefined,
            boxSizing: 'content-box',
            background: quietMm ? 'var(--neutral-surface)' : undefined,
            lineHeight: 0,
          }}
          dangerouslySetInnerHTML={{ __html: svg.replace('<svg ', `<svg style="display:block;height:100%;width:100%;object-fit:contain" `) }}
        />
      ) : (
        <span style={{ fontSize: 'var(--font-label-size)', color: 'var(--neutral-text-muted)' }}>[{field.type}: {sample || '?'}]</span>
      )}
      <span style={{ fontSize: 'var(--font-label-size)', color: 'var(--neutral-text-muted)' }}>
        {t('page.paperProfiles.barcodeApproxSize')
          .replace('{w}', widthMm ? widthMm.toFixed(1) : '—')
          .replace('{h}', heightMm.toFixed(1))}
      </span>
    </div>
  );
}

/**
 * Renders a field's content on the design canvas: a real barcode/QR graphic
 * for 'barcode'/'qrcode' fields (using the sample defaultValue, since that's
 * the only data available at design time), plain text otherwise.
 */
function FieldPreviewContent({ field, scale }: { field: DynamicField; scale: number }) {
  if (isStaticFieldType(field.type)) {
    // Mirrors the static markup in buildFieldsTemplateHtml (template.routes.ts).
    const box = staticBoxMm(field);
    const size = { display: 'block', width: box.widthMm * scale, height: box.heightMm * scale, boxSizing: 'border-box' } as const;
    if (field.type === 'image') {
      return field.imageDataUri
        ? <img alt="" src={field.imageDataUri} style={{ ...size, objectFit: 'contain' }} />
        : <span style={{ ...size, outline: '1px dashed var(--neutral-border)' }} />;
    }
    const borderMm = field.borderMm ?? DEFAULT_STATIC_BOX_MM.borderMm;
    return <span style={{ ...size, border: borderMm > 0 ? `${borderMm * scale}px solid ${field.color}` : undefined, background: field.bgColor }} />;
  }
  if (field.type === 'barcode' || field.type === 'qrcode') {
    const sample = field.defaultValue || field.label || field.key || (field.type === 'qrcode' ? 'QR-SAMPLE' : '123456');
    const svg = renderBarcodeSvg(sample, field.type, field.barcodeSymbology);
    if (svg) {
      const realHeightMm = field.type === 'qrcode' ? (field.qrSizeMm ?? DEFAULT_QR_SIZE_MM) : (field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM);
      const realWidthMm = field.type === 'qrcode' ? realHeightMm : (field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM);
      // True scale, no minimum: a floor here would draw a symbol bigger than it prints.
      const heightPx = realHeightMm * scale;
      const widthPx = realWidthMm * scale;
      const square = field.type === 'qrcode';
      const quietPx = square ? (qrQuietZoneMm(sample, realHeightMm) ?? 0) * scale : 0;
      if (!square) {
        // Mirrors imgTag() in simple-template-renderer.ts: the printed 1D symbol
        // always carries a human-readable line inside the same box.
        const hriMm = Math.min(2, Math.max(1.6, realHeightMm * 0.25));
        return (
          <span aria-label={`${field.type} preview for ${sample}`} style={{
            display: 'inline-flex', flexDirection: 'column', alignItems: 'center',
            width: widthPx, height: heightPx, overflow: 'hidden', lineHeight: 0, verticalAlign: 'top',
          }}>
            <span style={{ display: 'block', width: '100%', height: Math.max(1, realHeightMm - hriMm) * scale, lineHeight: 0 }}
              dangerouslySetInnerHTML={{ __html: svg.replace('<svg ', '<svg style="display:block;height:100%;width:100%" ') }} />
            <span style={{
              display: 'block', width: '100%', height: hriMm * scale, lineHeight: `${hriMm * scale}px`,
              fontFamily: 'Arial,sans-serif', fontSize: 1.5 * scale, fontWeight: 400, textAlign: 'center',
              whiteSpace: 'nowrap', overflow: 'hidden', color: '#000',
            }}>{sample}</span>
          </span>
        );
      }
      return (
        <span
          aria-label={`${field.type} preview for ${sample}`}
          style={{
            display: 'inline-block',
            height: heightPx,
            width: widthPx,
            padding: quietPx || undefined,
            // Print adds the quiet zone outside the symbol; the global
            // border-box rule would otherwise shrink the QR on the canvas.
            boxSizing: 'content-box',
            background: quietPx ? '#fff' : undefined,
            lineHeight: 0,
          }}
          dangerouslySetInnerHTML={{ __html: svg.replace('<svg ', `<svg style="display:block;height:100%;width:100%;object-fit:contain" `) }}
        />
      );
    }
    // Unencodable sample: nothing prints, but keep the field findable (the button's font-size is 0).
    return <span style={{ fontSize: 10, lineHeight: 1.2, color: 'var(--state-danger-text, #b91c1c)' }}>[{field.type}: {sample || '?'}]</span>;
  }
  const lines = maxLines(field);
  // The button is the one-line box; wrapping happens in this inner block, so
  // an overflowing value clips at the bottom like the printed span.
  const sampleText = textSample(field);
  const sampleContent = lines > 1
    ? sampleText.split(/\r\n|\r|\n/).flatMap((line, index) => (
        index === 0 ? [line] : [<br key={index} />, line]
      ))
    : sampleText;
  return lines > 1
    ? <span style={{ display: 'block', whiteSpace: 'normal', overflowWrap: 'anywhere', maxHeight: `${lines * PRINT_LINE_HEIGHT}em`, overflow: 'hidden' }}>{sampleContent}</span>
    : <>{sampleContent}</>;
}

/** Wrapped lines a text field prints with; mirrors buildFieldsTemplateHtml. */
function maxLines(field: DynamicField): number {
  return !isSymbol(field) && field.displayWidthMm && field.maxLines && field.maxLines > 1 ? field.maxLines : 1;
}

function textSample(field: DynamicField): string {
  // Same format the server applies to the payload, so the canvas shows the
  // printed text. A dynamic-array value arrives one item per line: format each
  // item independently or a numeric/date format would see the whole list as one
  // malformed scalar.
  const sample = field.defaultValue || field.label || field.key || 'field';
  return sample
    .split(/\r\n|\r|\n/)
    .map((item) => (item === '' ? '' : formatFieldValue(field, item)))
    .join('\n');
}

/** The size the printer will use for the sample: shrink-to-fit runs the same shared fit as the server. */
function previewFontSizePt(field: DynamicField): number {
  return field.shrinkToFit && field.displayWidthMm && maxLines(field) === 1
    ? fitFontSizePt(textSample(field), field.fontSize, field.bold, field.displayWidthMm)
    : field.fontSize;
}

export interface CanvasFieldProps {
  field: DynamicField;
  /** Field anchor mapped onto the upright sheet, in mm from its top-left. */
  pointMm: { xMm: number; yMm: number };
  scale: number;
  selected: boolean;
  /** Selected and alone: the only case that shows the pointer resize grip. */
  singleSelected: boolean;
  interactive: boolean;
  locked: boolean;
  canResize: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>, id: string) => void;
  onSelect: (id: string, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => void;
  onDoubleClick?: (id: string) => void;
  onNudge?: (id: string, deltaVisualXmm: number, deltaVisualYmm: number) => void;
  onResizeStart?: (event: ReactPointerEvent<HTMLElement>, id: string) => void;
  /**
   * Quarter turn being dragged on the rotation grip. It overrides the stored
   * angle for the duration of the drag only, so the preview never reaches the
   * document and Escape leaves nothing to undo.
   */
  /** Degrees; a free preview angle is possible while rotation snapping is off. */
  rotationPreview?: number | undefined;
  onRotateStart?: (event: ReactPointerEvent<HTMLElement>, id: string) => void;
  /** Tooltip of the rotation grip, translated by the canvas. */
  rotateHandleLabel?: string;
  /** Tooltip of the lock badge, translated by the canvas. */
  lockLabel?: string;
  /** Display-only canvas viewport turn, used to map arrow-key nudges to the document. */
  viewRotation?: QuarterTurn;
  /** Viewport zoom multiplier used to inverse-scale Figma/Canva grips and guides. */
  zoom?: number;
}

/**
 * Test-only render counter, one entry per field id.
 *
 * The canvas re-renders on every animation frame of a drag while exactly one
 * field moved, so `CanvasField` is memoised. This counter is how a test proves
 * that the untouched fields did not re-render. It is null outside the test
 * runtime (no DOM output, no production bookkeeping), and tests clear it
 * between cases.
 */
const canvasFieldRenderCounts: Map<string, number> | null = (
  typeof process !== 'undefined' && process.env?.['NODE_ENV'] === 'test'
) ? new Map<string, number>() : null;

export function __getCanvasFieldRenderCounts(): ReadonlyMap<string, number> {
  return canvasFieldRenderCounts ?? new Map<string, number>();
}

export function __resetCanvasFieldRenderCounts(): void {
  canvasFieldRenderCounts?.clear();
}

/**
 * One paper field on the design canvas.
 *
 * Memoised because a drag re-renders the canvas every animation frame while
 * exactly one field moved: untouched fields keep the same field object, point,
 * geometry, scale, flags and callbacks, so their buttons are not re-rendered.
 * The DOM contract — class names, `data-field-id`, aria attributes, and the
 * inline box styles that make this element the printed field — is unchanged
 * from the inline version it replaced.
 */
export const CanvasField = memo(function CanvasField({
  field,
  pointMm,
  scale,
  selected,
  singleSelected,
  interactive,
  locked,
  canResize,
  onPointerDown,
  onSelect,
  onDoubleClick,
  onNudge,
  onResizeStart,
  rotationPreview,
  onRotateStart,
  rotateHandleLabel,
  lockLabel,
  viewRotation = 0,
  zoom,
}: CanvasFieldProps) {
  perfBump('CanvasField');
  const safeZoom = zoom !== undefined && zoom > 0 ? zoom : 1;
  const useStudioScale = zoom !== undefined;
  if (canvasFieldRenderCounts) {
    canvasFieldRenderCounts.set(field.id, (canvasFieldRenderCounts.get(field.id) ?? 0) + 1);
  }
  const symbol = isSymbol(field);
  // The stored angle is a quarter turn; a rotation drag may preview one of the
  // four (rotation snapping on) or a free angle (snapping off). Either way the
  // canvas draws exactly the angle the grip reports, and a free angle never
  // reaches the document - the release normalises it.
  const rotation = rotationPreview !== undefined
    ? normaliseFieldRotation(rotationPreview)
    : normaliseFieldRotation(field.rotation);
  // The printed field's own CSS, emitted by the same helpers the HTML transport
  // uses: one transform string and the pivot that pairs with it. The canvas only
  // decides *which element* carries it (see the inner layer below).
  const alignTransform = fieldTransformCss({ align: field.align });
  const contentTransform = rotationPreview !== undefined && normaliseFieldRotation(rotationPreview) !== rotationPreview
    ? [alignTransform, `rotate(${Number(rotationPreview.toFixed(3))}deg)`].filter(Boolean).join(' ')
    : fieldTransformCss({ align: field.align, rotation });
  const contentOrigin = contentTransform === undefined
    ? undefined
    : fieldTransformOrigin({ align: field.align, rotation })
      // A free-angle preview has no storable transform to borrow its pivot from,
      // so it uses the one the shared pair would emit for this alignment.
      ?? (field.align === 'center' ? 'center top' : field.align === 'right' ? 'right top' : 'left top');
  // The measured wrapper carries the alignment half only. Its box therefore stays
  // the unrotated, aligned field box, which is what getBoundingClientRect-based
  // measurement, hit testing, dragging and the resize's physical height rely on.
  const wrapperTransform = alignTransform;
  const wrapperOrigin = fieldTransformOrigin({ align: field.align });
  const lines = maxLines(field);
  // Symbols print their own box, not lines: vertical alignment is a text-only
  // rule in the renderer, so the canvas does not apply it to a barcode's ink.
  const verticalAlign = symbol ? 'top' : field.verticalAlign ?? 'top';
  // The grips are drawn wholly outside the printed box. Their own press handler
  // still checks the point against the content box, so even a stylesheet (or a
  // turned box's bounding rect) that put a handle back over the field could not
  // steal a press from it: the interior always means move.
  //
  // The corner the single-grip canvas drew keeps the original `pp-resize-handle`
  // class (the other seven are `pp-resize-grip--<name>`), so the shipped selectors
  // that locate "the" resize corner still resolve to exactly one element.
  const legacyGrip = legacyResizeGrip(field.align);
  const legacyCornerClass = field.align === 'right' ? 'pp-resize-handle--left' : 'pp-resize-handle--right';
  const pressStartedOnField = (event: ReactPointerEvent<HTMLElement>): boolean => {
    const layer = event.currentTarget.parentElement;
    if (!layer) return false;
    return pressIsFieldInterior(
      { clientX: event.clientX, clientY: event.clientY },
      layer.getBoundingClientRect(),
    );
  };
  return (
    <button
      type="button"
      aria-label={`${field.key || field.label || 'field'} at ${field.xMm}, ${field.yMm} mm`}
      data-field-id={field.id}
      data-locked={locked ? 'true' : undefined}
      aria-pressed={selected}
      // A locked field stays focusable and selectable — it just cannot move. The
      // disabled *attribute* would remove it from the keyboard and from the
      // selection entirely, so the lock is an aria state plus a badge instead.
      aria-disabled={locked ? true : undefined}
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
      disabled={!interactive}
      onPointerDown={interactive ? (event) => onPointerDown(event, field.id) : undefined}
      onClick={interactive ? (event) => onSelect(field.id, event) : undefined}
      onDoubleClick={interactive && !locked && !symbol && onDoubleClick ? (event) => {
        event.stopPropagation();
        onDoubleClick(field.id);
      } : undefined}
      onKeyDown={onNudge ? (event) => {
        const stepMm = event.shiftKey ? 1 : 0.1;
        const delta = event.key === 'ArrowLeft' ? [-stepMm, 0]
          : event.key === 'ArrowRight' ? [stepMm, 0]
            : event.key === 'ArrowUp' ? [0, -stepMm]
              : event.key === 'ArrowDown' ? [0, stepMm]
                : null;
        if (!delta) return;
        event.preventDefault();
        const documentDelta = screenDeltaToDocDelta(delta[0], delta[1], viewRotation);
        onNudge(field.id, documentDelta.dxMm, documentDelta.dyMm);
      } : undefined}
      className="pp-canvas-field"
      style={{
        position: 'absolute', left: pointMm.xMm * scale, top: pointMm.yMm * scale,
        // Barcode/QR spans print with font-size:0;line-height:0, so no text
        // strut can push the symbol down; text uses the print line height.
        fontSize: symbol ? 0 : fontPointSizeToPreviewPixels(previewFontSizePt(field), scale), fontWeight: field.bold ? 700 : 400,
        lineHeight: symbol ? 0 : PRINT_LINE_HEIGHT,
        color: field.color, whiteSpace: 'nowrap',
        // The app's global button max-width:100% would cap long text at the
        // printable width; the printed span has no cap, and a capped box
        // shifts centre/right anchors and misleads align/distribute.
        maxWidth: 'none',
        ...(field.displayWidthMm ? { width: field.displayWidthMm * scale, textAlign: field.align } : {}),
        fontFamily: PRINT_FONT_FAMILY, pointerEvents: interactive ? 'auto' : 'none',
        // A locked field says so with the cursor and the badge; it is still a
        // selectable object, so the promise is "not allowed to move", not
        // "disabled".
        cursor: locked ? 'not-allowed' : interactive ? 'grab' : 'default',
        // `touch-action: none` belongs on the field itself: the old rule matched
        // the inline `cursor: grab` string, which a locked field no longer
        // carries, and browser touch gestures would otherwise steal a drag.
        touchAction: interactive ? 'none' : undefined,
        // No padding and no border: this wrapper positions the printed field
        // and its boxes must not move the content off `left`/`top` — the exact
        // anchor the printer uses. Both are layout-affecting, and fixed px
        // represent more millimetres the smaller the canvas gets. The affordance
        // moved to `outline` and a `::before` hit area in paperProfilesEditor.css,
        // neither of which takes part in layout. See __tests__/fieldPreviewFidelity.
        padding: 0,
        border: 'none',
        // The selection ring is drawn on the inner content layer: an outline here
        // would frame the unturned box while the field itself points elsewhere.
        outline: 'none',
        transform: wrapperTransform,
        transformOrigin: wrapperOrigin,
        zIndex: 'var(--layer-canvas-field)',
      }}
    >
      <span
        className={PRINTED_FIELD_LAYER_CLASS}
        style={{
          position: 'relative',
          display: 'block',
          // The renderer's element starts at the anchor (`left:<anchor>`) and then
          // translates itself by its alignment; this layer starts there too, so the
          // identical transform pair lands the content exactly where the paper does.
          left: `${alignAnchorOffsetPercent(field.align)}%`,
          // The field's own clipping and fill belong to the printed box; they stay off
          // this layer so the pointer grips below are not clipped by them.
          ...(selected ? {
            outline: `${useStudioScale ? 1.5 / safeZoom : 1}px solid ${useStudioScale ? 'var(--accent)' : 'var(--primary)'}`,
            outlineOffset: useStudioScale ? 1 / safeZoom : 2,
          } : {}),
          transform: contentTransform,
          transformOrigin: contentOrigin,
        }}
      >
        <span
          className="pp-canvas-field__ink"
          style={{
            // Vertical alignment lives inside the field's own box: the element
            // still starts at the anchor (the box's top edge), and the lines are
            // positioned within the whole-line block the print clips to. A
            // single-line field (or `top`, the default) emits exactly the markup
            // it always did.
            display: verticalAlign === 'top' ? 'block' : 'flex',
            ...(verticalAlign === 'top' ? {} : {
              flexDirection: 'column' as const,
              justifyContent: verticalAlign === 'middle' ? 'center' : 'flex-end',
              ...(lines > 1 ? { height: `${lines * PRINT_LINE_HEIGHT}em`, overflow: 'hidden' } : {}),
            }),
            ...(field.displayWidthMm ? { width: '100%', overflow: 'hidden', textAlign: field.align } : {}),
            background: field.bgColor ?? (selected ? 'var(--state-info-surface)' : 'transparent'),
          }}
        >
          <FieldPreviewContent field={field} scale={scale} />
        </span>
        {/* Locked fields say why they will not move: a badge on the field itself,
            outside the printed corner and inert, so it cannot intercept a press. */}
        {locked && (
          <span className="pp-canvas-field__lock" aria-hidden="true" title={lockLabel} data-field-lock-badge="true">
            <svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <rect x="3.5" y="7" width="9" height="6.5" rx="1" />
              <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
            </svg>
          </span>
        )}
        {/* Pointer-only resize grips: the four corners and the four edge midpoints,
            each drawn wholly outside the printed box with 6 px of air (see
            `resizeGripStyle`) and inside this turned layer, so the field's own
            rotation carries them: on a 90°-turned field the `n` grip is drawn on the
            right and still edits the field's height. Only the *cursor* is resolved
            per rotation, because a CSS transform does not turn the pointer cursor
            the browser picks for an element. Keyboard users resize from the
            Properties panel. */}
        {canResize && singleSelected && !locked && onResizeStart && RESIZE_GRIPS.map((grip) => (
          <span key={grip} aria-hidden="true"
            className={`pp-resize-grip pp-resize-grip--${grip}${grip === legacyGrip ? ` pp-resize-handle ${legacyCornerClass}` : ''}`}
            style={{
              ...(useStudioScale ? scaledResizeGripStyle(grip, safeZoom) : resizeGripStyle(grip)),
              cursor: resizeGripCursor(grip, rotation),
              ...(useStudioScale ? {
                borderColor: 'var(--accent)',
                boxShadow: `0 ${1 / safeZoom}px ${3 / safeZoom}px rgba(15, 23, 42, 0.22)`,
              } : {}),
            }}
            data-grip={grip}
            onPointerDown={(event) => {
              // A press that lands on the field itself is always a move; let it
              // bubble to the field's own handler instead of stopping it here.
              if (pressStartedOnField(event)) return;
              onResizeStart(event, field.id);
            }}
            onClick={(event) => event.stopPropagation()} />
        ))}
        {/* Pointer-only rotation grip: drag it round the anchor. Only quarter turns
            are storable, so the preview snaps to them while the pointer moves. */}
        {singleSelected && !locked && interactive && onRotateStart && (
          <span aria-hidden="true" className="pp-rotate-handle" title={rotateHandleLabel}
            style={{
              ...(useStudioScale ? scaledRotateGripStyle(ROTATE_GRIP_CORNER, safeZoom) : gripStyle(ROTATE_GRIP_CORNER)),
              ...(useStudioScale ? {
                borderColor: 'var(--accent)',
                color: 'var(--accent)',
                boxShadow: `0 ${1 / safeZoom}px ${3 / safeZoom}px rgba(15, 23, 42, 0.22)`,
              } : {}),
            }}
            data-grip="rotate"
            onPointerDown={(event) => {
              if (pressStartedOnField(event)) return;
              onRotateStart(event, field.id);
            }}
            onClick={(event) => event.stopPropagation()}>
            {useStudioScale && (
              <svg viewBox="0 0 12 12" style={{ width: 8 / safeZoom, height: 8 / safeZoom, display: 'block' }} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9.5 6a3.5 3.5 0 1 1-1-2.45" />
                <path d="M8.5 1.8v2.2h2.2" />
              </svg>
            )}
          </span>
        )}
      </span>
    </button>
  );
});

export function PaperCanvas({
  form,
  ux,
  scale,
  sheetRef,
  selectedFieldId,
  selectedFieldIds,
  onFieldPointerDown,
  onFieldSelect,
  onFieldDoubleClick,
  onFieldNudge,
  onFieldResizePointerDown,
  onFieldRotatePointerDown,
  rotationPreview = null,
  showVerticalGrid = false,
  showHorizontalGrid = false,
  showAlignmentGuides = false,
  snapGuides = [],
  gridIntervalMm = 10,
  artworkUrl,
  artworkFitMode,
  showDimensions = false,
  layoutDiagnostic = null,
  viewRotation = 0,
  zoom,
  samplePayload = null,
}: {
  form: PaperForm;
  ux: UxOptions;
  scale: number;
  sheetRef?: React.RefObject<HTMLDivElement>;
  selectedFieldId?: string | null;
  /** Whole selection for multi-select; defaults to just `selectedFieldId`. */
  selectedFieldIds?: string[];
  onFieldPointerDown?: (event: ReactPointerEvent<HTMLButtonElement>, id: string) => void;
  onFieldSelect?: (id: string, event?: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => void;
  onFieldDoubleClick?: (id: string) => void;
  onFieldNudge?: (id: string, deltaVisualXmm: number, deltaVisualYmm: number) => void;
  onFieldResizePointerDown?: (event: ReactPointerEvent<HTMLElement>, id: string) => void;
  onFieldRotatePointerDown?: (event: ReactPointerEvent<HTMLElement>, id: string) => void;
  /** Quarter turn being dragged on the rotation grip; display only. */
  /** Angle being dragged on the rotation grip, in degrees; display only. */
  rotationPreview?: { id: string; degrees: number } | null;
  showVerticalGrid?: boolean;
  showHorizontalGrid?: boolean;
  showAlignmentGuides?: boolean;
  /**
   * Guides from the last snap, drawn exactly where the snap result says and only
   * while it lasts: each line explains which boundary the field caught on.
   */
  snapGuides?: readonly SnapGuideMm[];
  gridIntervalMm?: number;
  artworkUrl?: string;
  artworkFitMode?: ImportFitMode;
  showDimensions?: boolean;
  /**
   * The shared layout diagnostic. Its `error` severity draws the printable
   * boundary the tiling crosses, so the operator sees *where* the overflow is
   * and not only a number in the inspector.
   */
  layoutDiagnostic?: PaperLayoutDiagnostic | null;
  /** Display-only canvas viewport turn; does not change the stored field or print output. */
  viewRotation?: QuarterTurn;
  /** Viewport zoom multiplier used to keep canvas grips and hairlines screen-crisp. */
  zoom?: number;
  /** Optional parsed sample JSON payload so repeating-row ghost rows show real preview rows. */
  samplePayload?: Record<string, unknown> | null;
}) {
  const __ppRenderStart = perfBegin('PaperCanvas');
  const safeZoom = zoom !== undefined && zoom > 0 ? zoom : 1;
  const useStudioScale = zoom !== undefined;
  const { t } = useLocale();
  // Like Figma/Canva the design stays upright: the profile's rotation/flip
  // describe how the paper sits in the printer and are applied only at print.
  // Memoised so the field buttons' `geometry` prop keeps its identity across
  // the canvas's per-frame drag re-renders; it only changes with the form.
  // The sheet is the media: a tiling is drawn on it as individual label cells,
  // so the operator sees the real sheet, the gaps and any overflow. A single
  // label's media and design surface are the same surface, so nothing changes.
  const geometry = useMemo(() => getVisualPaperGeometry(form), [form]);
  // Field anchors are relative to the printable origin, which is also cell 0's
  // origin, so they do not move when the sheet gains the tiling around them.
  const cells = useMemo(() => layoutCellRectsMm(form), [form]);
  const gaps = useMemo(() => layoutGapRectsMm(form), [form]);
  const pvW = geometry.widthMm * scale;
  const pvH = geometry.heightMm * scale;
  const pvMT = geometry.marginTopMm * scale;
  const pvMR = geometry.marginRightMm * scale;
  const pvMB = geometry.marginBottomMm * scale;
  const pvML = geometry.marginLeftMm * scale;
  const pvPrintW = geometry.printableWidthMm * scale;
  const pvPrintH = geometry.printableHeightMm * scale;
  const interactive = Boolean(onFieldPointerDown || onFieldSelect || onFieldNudge);
  const selectedIds = new Set(selectedFieldIds ?? (selectedFieldId ? [selectedFieldId] : []));

  // Stable handler identities: the buttons are memoised, so a parent render
  // must not hand every field a fresh closure. The ref always carries the
  // current callbacks (they close over editor state that changes often).
  const fieldHandlersRef = useRef({
    onFieldPointerDown,
    onFieldSelect,
    onFieldDoubleClick,
    onFieldNudge,
    onFieldResizePointerDown,
    onFieldRotatePointerDown,
  });
  fieldHandlersRef.current = {
    onFieldPointerDown,
    onFieldSelect,
    onFieldDoubleClick,
    onFieldNudge,
    onFieldResizePointerDown,
    onFieldRotatePointerDown,
  };
  const handleFieldPointerDown = useCallback((event: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    fieldHandlersRef.current.onFieldPointerDown?.(event, id);
  }, []);
  const handleFieldSelect = useCallback((id: string, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => {
    fieldHandlersRef.current.onFieldSelect?.(id, event);
  }, []);
  const handleFieldDoubleClick = useCallback((id: string) => {
    fieldHandlersRef.current.onFieldDoubleClick?.(id);
  }, []);
  const handleFieldNudge = useCallback((id: string, deltaVisualXmm: number, deltaVisualYmm: number) => {
    fieldHandlersRef.current.onFieldNudge?.(id, deltaVisualXmm, deltaVisualYmm);
  }, []);
  const handleFieldResizeStart = useCallback((event: ReactPointerEvent<HTMLElement>, id: string) => {
    fieldHandlersRef.current.onFieldResizePointerDown?.(event, id);
  }, []);
  const handleFieldRotateStart = useCallback((event: ReactPointerEvent<HTMLElement>, id: string) => {
    fieldHandlersRef.current.onFieldRotatePointerDown?.(event, id);
  }, []);
  const canResize = Boolean(onFieldResizePointerDown);
  // A field's mapped anchor changes only when that field (or the geometry)
  // changes. The WeakMap keeps the object identity stable for untouched
  // fields, which is what lets their memoised buttons bail out of a drag frame.
  const pointCacheRef = useRef(new WeakMap<DynamicField, { geometry: PaperGeometry; point: { xMm: number; yMm: number } }>());
  const pointFor = (field: DynamicField) => {
    const cached = pointCacheRef.current.get(field);
    if (cached && cached.geometry === geometry) return cached.point;
    const point = mapPrintablePointToVisual(field.xMm, field.yMm, geometry);
    pointCacheRef.current.set(field, { geometry, point });
    return point;
  };
  const singleSelectedId = selectedIds.size === 1 ? selectedFieldId ?? null : null;

  // The cut-away part of every field whose footprint leaves cell 1. The canvas
  // draws all fields once on the sheet, so without this mark a field sits
  // visibly inside cell 2 while the printed cell (the page) clips it entirely.
  // The region is computed in the stored printable frame and mapped through the
  // same sheet quarter turn the fields are placed with.
  const fieldOverflowMarks = useMemo(() => {
    if (!layoutDiagnostic || layoutDiagnostic.fieldOverflows.length === 0) return [];
    const cellWidthMm = layoutDiagnostic.required.cellWidthMm;
    const cellHeightMm = layoutDiagnostic.required.cellHeightMm;
    const visualRect = (x0: number, y0: number, x1: number, y1: number) => {
      const first = mapPrintablePointToVisual(x0, y0, geometry);
      const second = mapPrintablePointToVisual(x1, y1, geometry);
      return {
        leftMm: Math.min(first.xMm, second.xMm),
        topMm: Math.min(first.yMm, second.yMm),
        widthMm: Math.abs(second.xMm - first.xMm),
        heightMm: Math.abs(second.yMm - first.yMm),
      };
    };
    const marks: Array<{
      key: string; fieldId: string; leftMm: number; topMm: number; widthMm: number; heightMm: number;
    }> = [];
    for (const overflow of layoutDiagnostic.fieldOverflows) {
      const { bounds } = overflow;
      const spanY0 = Math.max(bounds.minYMm, 0);
      const spanY1 = Math.min(bounds.maxYMm, cellHeightMm);
      if (spanY1 > spanY0) {
        if (overflow.rightMm > 0 && bounds.maxXMm > cellWidthMm) {
          marks.push({
            key: `${overflow.fieldId}-right`, fieldId: overflow.fieldId,
            ...visualRect(cellWidthMm, spanY0, bounds.maxXMm, spanY1),
          });
        }
        if (overflow.leftMm > 0 && bounds.minXMm < 0) {
          marks.push({
            key: `${overflow.fieldId}-left`, fieldId: overflow.fieldId,
            ...visualRect(bounds.minXMm, spanY0, 0, spanY1),
          });
        }
      }
      const spanX0 = Math.max(bounds.minXMm, 0);
      const spanX1 = Math.min(bounds.maxXMm, cellWidthMm);
      if (spanX1 > spanX0) {
        if (overflow.bottomMm > 0 && bounds.maxYMm > cellHeightMm) {
          marks.push({
            key: `${overflow.fieldId}-bottom`, fieldId: overflow.fieldId,
            ...visualRect(spanX0, cellHeightMm, spanX1, bounds.maxYMm),
          });
        }
        if (overflow.topMm > 0 && bounds.minYMm < 0) {
          marks.push({
            key: `${overflow.fieldId}-top`, fieldId: overflow.fieldId,
            ...visualRect(spanX0, bounds.minYMm, spanX1, 0),
          });
        }
      }
    }
    return marks;
  }, [layoutDiagnostic, geometry]);

  // Compute grid lines
  const gridLinesVertical: number[] = [];
  const gridLinesHorizontal: number[] = [];
  if (showVerticalGrid || showHorizontalGrid) {
    for (let x = gridIntervalMm; x < geometry.printableWidthMm; x += gridIntervalMm) {
      if (showVerticalGrid) gridLinesVertical.push(x);
    }
    for (let y = gridIntervalMm; y < geometry.printableHeightMm; y += gridIntervalMm) {
      if (showHorizontalGrid) gridLinesHorizontal.push(y);
    }
  }

  // Alignment guide positions
  const selectedField = selectedFieldId
    ? ux.dynamicFields.find((f) => f.id === selectedFieldId)
    : null;
  const selectedPoint = selectedField
    ? mapPrintablePointToVisual(selectedField.xMm, selectedField.yMm, geometry)
    : null;
  const guideX = selectedPoint ? selectedPoint.xMm * scale : null;
  const guideY = selectedPoint ? selectedPoint.yMm * scale : null;

  const __ppTree = (
    <div
      ref={sheetRef}
      style={{
        width: pvW,
        height: pvH,
        minWidth: pvW,
        minHeight: pvH,
        flexShrink: 0,
        background: ux.bgColor,
        borderRadius: 2,
        boxShadow: '0 10px 30px rgba(15, 23, 42, 0.10), 0 1px 3px rgba(15, 23, 42, 0.08), 0 0 0 1px rgba(15, 23, 42, 0.07)',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {ux.watermarkText && (
        <div style={{
          position: 'absolute', inset: 0, display: 'grid', placeItems: 'center',
          fontSize: geometry.widthMm * scale * 0.08, color: ux.fontColor,
          opacity: ux.watermarkOpacity / 100, transform: 'rotate(-30deg)',
          fontWeight: 700, pointerEvents: 'none', zIndex: 'var(--layer-canvas)',
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        }}>
          {ux.watermarkText}
        </div>
      )}

      <div style={{
        position: 'absolute', left: pvML, top: pvMT, width: pvPrintW, height: pvPrintH,
        // Outline, not border: a border moves every absolutely placed field 1px
        // off the anchor the printer uses.
        outline: `${1 / safeZoom}px dashed ${useStudioScale ? 'color-mix(in srgb, var(--accent) 34%, transparent)' : 'var(--pp-canvas-outline)'}`,
        outlineOffset: -(1 / safeZoom),
        zIndex: 'var(--layer-canvas-guide)',
      }}>
        {/* Tiling overlay: one outline per label cell and one band per gap, so
            the repeats, the die-cut gaps and the printable boundary are visible. */}
        {cells.map((cell) => (
          <div
            key={`cell-${cell.column}`}
            className="pp-canvas-layout-cell"
            data-layout-cell={cell.column}
            data-design-cell={cell.column === 0 ? 'true' : 'false'}
            aria-hidden="true"
            style={{
              left: (cell.xMm - geometry.marginLeftMm) * scale,
              top: (cell.yMm - geometry.marginTopMm) * scale,
              width: cell.widthMm * scale,
              height: cell.heightMm * scale,
            }}
          />
        ))}
        {gaps.map((gap) => (
          <div
            key={`gap-${gap.column}`}
            className="pp-canvas-layout-gap"
            data-layout-gap={gap.column}
            aria-hidden="true"
            style={{
              left: (gap.xMm - geometry.marginLeftMm) * scale,
              top: (gap.yMm - geometry.marginTopMm) * scale,
              width: gap.widthMm * scale,
              height: gap.heightMm * scale,
            }}
          />
        ))}

        {/* Grid lines */}
        {gridLinesVertical.map((x) => (
          <div key={`vg-${x}`} style={{
            position: 'absolute', left: x * scale, top: 0,
            width: 0, height: '100%',
            borderLeft: `${1 / safeZoom}px solid var(--pp-canvas-grid)`,
            pointerEvents: 'none', zIndex: 'var(--layer-canvas)',
          }} />
        ))}
        {gridLinesHorizontal.map((y) => (
          <div key={`hg-${y}`} style={{
            position: 'absolute', left: 0, top: y * scale,
            height: 0, width: '100%',
            borderTop: `${1 / safeZoom}px solid var(--pp-canvas-grid)`,
            pointerEvents: 'none', zIndex: 'var(--layer-canvas)',
          }} />
        ))}

        {/* Alignment guides */}
        {showAlignmentGuides && guideX !== null && (
          <div style={{
            position: 'absolute', left: guideX, top: 0,
            width: 0, height: '100%',
            borderLeft: `${1 / safeZoom}px dashed var(--pp-canvas-guide)`,
            pointerEvents: 'none', zIndex: 'var(--layer-canvas-guide)',
          }} />
        )}
        {showAlignmentGuides && guideY !== null && (
          <div style={{
            position: 'absolute', left: 0, top: guideY,
            height: 0, width: '100%',
            borderTop: `${1 / safeZoom}px dashed var(--pp-canvas-guide)`,
            pointerEvents: 'none', zIndex: 'var(--layer-canvas-guide)',
          }} />
        )}

        {/* Snap guides. Each line is drawn where the snap result says, over the
            span that relates the field to what it caught on, so the operator sees
            *why* the position changed instead of a line through the anchor. */}
        {snapGuides.map((guide, index) => (
          <div
            key={`snap-${guide.axis}-${guide.kind}-${guide.positionMm}-${index}`}
            className="pp-canvas-snap-guide"
            data-snap-guide={guide.kind}
            data-snap-axis={guide.axis}
            data-snap-position-mm={guide.positionMm}
            aria-hidden="true"
            style={guide.axis === 'x'
              ? { left: guide.positionMm * scale, top: guide.fromMm * scale, height: (guide.toMm - guide.fromMm) * scale }
              : { top: guide.positionMm * scale, left: guide.fromMm * scale, width: (guide.toMm - guide.fromMm) * scale }}
          />
        ))}

        <CanvasRepeatGhostRows
          form={form}
          fields={ux.dynamicFields}
          scale={scale}
          pointFor={pointFor}
          samplePayload={samplePayload}
        />

        {ux.dynamicFields.map((f) => (
          <CanvasField
            key={f.id}
            field={f}
            pointMm={pointFor(f)}
            scale={scale}
            selected={selectedIds.has(f.id)}
            singleSelected={singleSelectedId === f.id}
            interactive={interactive}
            locked={Boolean(f.locked)}
            canResize={canResize}
            onPointerDown={handleFieldPointerDown}
            onSelect={handleFieldSelect}
            onDoubleClick={onFieldDoubleClick ? handleFieldDoubleClick : undefined}
            rotationPreview={rotationPreview && rotationPreview.id === f.id ? rotationPreview.degrees : undefined}
            onNudge={onFieldNudge ? handleFieldNudge : undefined}
            onResizeStart={canResize ? handleFieldResizeStart : undefined}
            onRotateStart={onFieldRotatePointerDown ? handleFieldRotateStart : undefined}
            rotateHandleLabel={t('page.paperProfiles.rotateFieldHint')}
            lockLabel={t('page.paperProfiles.fieldLockedHint')}
            viewRotation={normaliseFieldRotation(viewRotation)}
            zoom={zoom}
          />
        ))}

        {/* The overflow region of every field outside cell 1: a hatched band
            attached to the cell edge it crosses, over the fields it clips. */}
        {fieldOverflowMarks.map((mark) => (
          <div
            key={mark.key}
            className="pp-canvas-field-overflow"
            data-field-id={mark.fieldId}
            aria-hidden="true"
            style={{
              left: mark.leftMm * scale,
              top: mark.topMm * scale,
              width: Math.max(2, mark.widthMm * scale),
              height: Math.max(2, mark.heightMm * scale),
            }}
          />
        ))}
      </div>

      {layoutDiagnostic?.severity === 'error' && (
        <>
          {layoutDiagnostic.overflow.widthMm > 0 && (
            <div
              className="pp-canvas-layout-warning pp-canvas-layout-warning--width"
              data-overflow-mm={layoutDiagnostic.overflow.widthMm}
              style={{
                left: pvML + pvPrintW,
                top: pvMT,
                height: pvPrintH,
                // The overflow *region*, not a boundary line: as wide as the
                // amount that leaves the printable area (clipped by the sheet,
                // which is all the canvas can show), labelled with the full value.
                width: Math.max(3, Math.min(
                  layoutDiagnostic.overflow.widthMm * scale,
                  Math.max(3, pvW - (pvML + pvPrintW)),
                )),
              }}
              aria-hidden="true"
            >
              <span className="pp-canvas-layout-warning__tag">
                {Number(layoutDiagnostic.overflow.widthMm.toFixed(1))} mm
              </span>
            </div>
          )}
          {layoutDiagnostic.overflow.heightMm > 0 && (
            <div
              className="pp-canvas-layout-warning pp-canvas-layout-warning--height"
              data-overflow-mm={layoutDiagnostic.overflow.heightMm}
              style={{
                top: pvMT + pvPrintH,
                left: pvML,
                width: pvPrintW,
                height: Math.max(3, Math.min(
                  layoutDiagnostic.overflow.heightMm * scale,
                  Math.max(3, pvH - (pvMT + pvPrintH)),
                )),
              }}
              aria-hidden="true"
            >
              <span className="pp-canvas-layout-warning__tag">
                {Number(layoutDiagnostic.overflow.heightMm.toFixed(1))} mm
              </span>
            </div>
          )}
        </>
      )}

      {/* Imported artwork layer — below grid/guides/fields, no interaction */}
      {artworkUrl && (
        <>
          <img
            src={artworkUrl}
            alt={t('page.paperProfiles.referenceArtwork')}
            style={{
              position: 'absolute',
              left: pvML,
              top: pvMT,
              width: pvPrintW,
              height: pvPrintH,
              objectFit: artworkFitMode === 'stretch' ? 'fill' : artworkFitMode === 'cover' ? 'cover' : 'contain',
              pointerEvents: 'none' as const,
              zIndex: 'var(--layer-canvas)',
              opacity: 0.35,
            }}
          />
          <div style={{
            position: 'absolute',
            left: pvML,
            top: pvMT + pvPrintH - 14,
            padding: '1px 4px',
            background: 'var(--pp-canvas-scrim)',
            color: 'var(--neutral-surface)',
            fontSize: '0.75rem',
            pointerEvents: 'none',
            zIndex: 'var(--layer-canvas-guide)',
            borderBottomRightRadius: 2,
          }}>
            {t('page.paperProfiles.referenceArtworkOnly')}
          </div>
        </>
      )}

      {[{ d: pvMT, side: 'top' as const }, { d: pvMR, side: 'right' as const }, { d: pvMB, side: 'bottom' as const }, { d: pvML, side: 'left' as const }].map((m) => (
        <div key={m.side} style={{
          position: 'absolute',
          ...(m.side === 'top' ? { top: 0, left: 0, right: 0, height: m.d } : {}),
          ...(m.side === 'bottom' ? { bottom: 0, left: 0, right: 0, height: m.d } : {}),
          ...(m.side === 'left' ? { left: 0, top: 0, bottom: 0, width: m.d } : {}),
          ...(m.side === 'right' ? { right: 0, top: 0, bottom: 0, width: m.d } : {}),
          background: 'color-mix(in srgb, var(--accent) 7%, transparent)',
          opacity: 1,
          pointerEvents: 'none', zIndex: 'var(--layer-canvas-guide)',
        }} />
      ))}
    </div>
  );
  perfEnd('PaperCanvas', __ppRenderStart);
  return __ppTree;
}

/**
 * Barcodes/QR take width from a horizontal drag, so their grip sits on the
 * free side of the anchor. Text only scales with vertical drag, so its grip
 * sits at the anchor, which is always on the paper even when long text is
 * clipped past the edge.
 */
/**
 * Measures selected fields as rendered on the design canvas, in mm from the
 * printable-area origin. The canvas uses the print's own units and font, so
 * this box is the printed one; align/distribute works on it like Figma does.
 */
export { measureFieldBoxes } from '../model/canvasFieldDom.js';

/**
 * Union of the selected fields' rendered boxes, in millimetres from the sheet's
 * top-left — the bounds `Shift+2` / "fit selection" frames.
 *
 * Rendered boxes are measured at the effective scale, so the result is
 * zoom-independent: the studio canvas and the expanded dialog both frame the same
 * millimetres even though one is fit-scaled and the other starts at true size.
 */
export function measureSelectionBoundsMm(
  sheet: HTMLElement | null,
  scale: number,
  geometry: { marginLeftMm: number; marginTopMm: number; widthMm?: number; heightMm?: number },
  ids: string[],
  viewRotation = 0,
): CanvasViewportBounds | null {
  const boxes = measureFieldBoxes(
    sheet,
    scale,
    geometry,
    ids,
    viewRotation,
    geometry.widthMm,
    geometry.heightMm,
  );
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.left)) + geometry.marginLeftMm;
  const top = Math.min(...boxes.map((box) => box.top)) + geometry.marginTopMm;
  const right = Math.max(...boxes.map((box) => box.left + box.width)) + geometry.marginLeftMm;
  const bottom = Math.max(...boxes.map((box) => box.top + box.height)) + geometry.marginTopMm;
  return {
    xMm: left,
    yMm: top,
    widthMm: Math.max(0.1, right - left),
    heightMm: Math.max(0.1, bottom - top),
  };
}

/** Fixed-size boxes that print with font-size:0 (no text strut). */
function isSymbol(field: DynamicField): boolean {
  return field.type === 'barcode' || field.type === 'qrcode' || isStaticFieldType(field.type);
}

// ── Main Page ──────────────────────────────────────────────────────
