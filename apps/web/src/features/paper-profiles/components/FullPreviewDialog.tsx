import { memo, useCallback, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { normalizeFieldRotation, rotateFieldClockwise } from '@printerops/shared';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import type { PaperProfilePopups } from '../hooks/usePaperProfilePopups.js';
import type { useCanvasInteraction } from '../hooks/useCanvasInteraction.js';
import { CANVAS_ZOOM_STEP, useCanvasViewport } from '../hooks/useCanvasViewport.js';
import { canvasViewSizeMm } from '../model/fieldGeometry.js';
import { actualSizePercent, clampGridSpacing, CSS_PX_PER_MM, getDesignPaperGeometry } from '../model/geometry.js';
import { displayValue } from '../model/units.js';
import { getFieldInspectorState } from '../state/selectors.js';
import { type CanvasOptions } from './CanvasToolbar.js';
import {
  CanvasViewRotator,
  FieldBarcodePreview,
  FieldTypeControls,
  measureSelectionBoundsMm,
  PaperCanvas,
  RULER_THICKNESS_PX,
  RulerSheet,
} from './PaperCanvas.js';
import { Button, IconButton as SharedIconButton, Input, Textarea } from '../../../components/ui/index.js';
import { applySampleData } from '../model/sampleData.js';
import type { DynamicField } from '../model/types.js';
import { IconButton } from './editorPrimitives.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';
import type { Translate } from './types.js';
import { DraftNumberInput } from './DraftNumberInput.js';

/**
 * Expanded canvas: the same sheet, the same viewport, on a modal stage.
 *
 * The dialog used to carry its own zoom model — a private `zoom` state, its own
 * `stepPreviewZoom` detents and a scrolling stage. So the same gesture and the
 * same keys behaved differently here than in the studio, the drag maths had a
 * second scale to divide by, and a fixed 100%-physical stage could not show a
 * whole label. It now mounts the studio's own `useCanvasViewport`: one zoom/pan
 * model, so cursor-centred ctrl+wheel zoom, space/middle-drag pan, fit page, fit
 * selection, `+`/`-`/`0`/`Shift+1`/`Shift+2`, the `data-canvas-scale` /
 * `data-canvas-base-scale` publishing and the pointer→document conversion are
 * literally the same code. The base scale is true physical size
 * (`CSS_PX_PER_MM`), so the readout percentage still means "how close to 1:1".
 *
 * While the dialog is open the studio's viewport is disabled (see `PreviewPanel`):
 * two window-level key listeners would otherwise both act on one keystroke.
 *
 * Field drags still commit exact document millimetres: the transformed sheet's
 * `getBoundingClientRect()` already includes `zoom`, so the drag divides the
 * screen delta by the viewport's effective scale.
 */
export function FullPreviewDialog({ editor, popups, interaction, options, setOptions, artwork, onNotice, t }: {
  editor: PaperProfileEditor;
  popups: PaperProfilePopups;
  interaction: ReturnType<typeof useCanvasInteraction>;
  options: CanvasOptions;
  setOptions: (patch: Partial<CanvasOptions>) => void;
  artwork?: { objectUrl: string; fitMode: 'contain' | 'cover' | 'stretch' };
  onNotice: (message: string) => void;
  t: Translate;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const paper = getDesignPaperGeometry(editor.form);
  const viewRotation = normalizeFieldRotation(options.viewRotation);
  const viewSize = canvasViewSizeMm(paper.widthMm, paper.heightMm, viewRotation);
  // Preview-only: a pasted job payload replaces the sample values; nothing is saved.
  const [sampleJson, setSampleJson] = useState('');
  const sample = useMemo(() => applySampleData(editor.ux.dynamicFields, sampleJson), [editor.ux.dynamicFields, sampleJson]);
  // True physical scale is the viewport's base scale: at 100% one millimetre on
  // the sheet is one millimetre on screen, and first paint fits the page when the
  // paper is larger than the stage.
  const viewport = useCanvasViewport({
    baseScale: CSS_PX_PER_MM,
    widthMm: viewSize.widthMm,
    heightMm: viewSize.heightMm,
    viewRotation,
    viewportRef: stageRef,
    sheetOffsetPx: options.rulers ? RULER_THICKNESS_PX : 0,
    getSelectionBounds: () => measureSelectionBoundsMm(
      sheetRef.current,
      viewport.effectiveScale,
      paper,
      editor.selectedFieldIds,
    ),
    // The studio status bar belongs to the canvas behind the modal.
    reportReadout: false,
  });
  const inspector = getFieldInspectorState(editor.ux.dynamicFields.length, Boolean(editor.selectedField));
  const selectedFieldId = editor.state.selectedFieldId;

  // One stable identity per editor method, so the memoised field rows only
  // re-render when their own field or its selection flag moves.
  const handlersRef = useRef({
    selectField: editor.selectField,
    updateField: editor.updateField,
    deleteField: editor.deleteField,
  });
  handlersRef.current = {
    selectField: editor.selectField,
    updateField: editor.updateField,
    deleteField: editor.deleteField,
  };
  const onSelectField = useCallback((id: string) => handlersRef.current.selectField(id), []);
  const onUpdateField = useCallback((id: string, patch: Partial<DynamicField>) => handlersRef.current.updateField(id, patch), []);
  const onDeleteField = useCallback((id: string) => handlersRef.current.deleteField(id), []);

  return (
    <div className="paper-preview-modal" role="dialog" aria-modal="true" aria-labelledby="paper-preview-title"
      onMouseDown={(event) => { if (event.target === event.currentTarget) popups.closeFullPreview(); }}>
      <div ref={popups.previewPanelRef} className="paper-preview-modal__panel">
        <header className="paper-preview-modal__header">
          <div><h2 id="paper-preview-title">{t('page.paperProfiles.fullPreviewTitle')}</h2>
            <p>{t('page.paperProfiles.dragHint')}</p></div>
          <div className="paper-preview-modal__toolstrip" role="toolbar" aria-label="Preview tools">
            {/* The same navigation controls as the studio's canvas header, bound to
                the same viewport object. */}
            <div className="paper-preview-modal__zoom-control" role="group" aria-label={t('page.paperProfiles.zoomControls')}>
              <IconButton icon={<PaperProfileIcon name="minus" />} label={t('page.paperProfiles.zoomOut')} onClick={() => viewport.zoomBy(1 / CANVAS_ZOOM_STEP)} />
              <Button variant="ghost" size="sm" className="paper-preview-modal__zoom-readout"
                onClick={() => viewport.reset()} title={t('page.paperProfiles.resetZoom')}
                aria-label={`${t('page.paperProfiles.zoomLevel')}: ${viewport.zoomPercent}%`}>{actualSizePercent(viewport.effectiveScale)}%</Button>
              <IconButton icon={<PaperProfileIcon name="plus" />} label={t('page.paperProfiles.zoomIn')} onClick={() => viewport.zoomBy(CANVAS_ZOOM_STEP)} />
              <IconButton icon={<PaperProfileIcon name="expand" />} label={t('page.paperProfiles.resetZoom')}
                onClick={() => viewport.zoomToFit()} />
              <IconButton icon={<PaperProfileIcon name="margins" />}
                label={`${t('page.paperProfiles.zoomIn')} · ${t('studio.status.selection')}`}
                disabled={editor.selectedFieldIds.length === 0}
                disabledReason={t('studio.status.selectionNone')}
                onClick={() => viewport.zoomToSelection()} />
            </div>
            <div className="pp-canvas-view-rotate" role="group" aria-label={t('page.paperProfiles.canvasViewControls')}>
              <IconButton icon={<PaperProfileIcon name="rotate-ccw" />}
                label={t('page.paperProfiles.rotateViewCcw')}
                onClick={() => setOptions({ viewRotation: rotateFieldClockwise(viewRotation, -1) })} />
              <button type="button"
                className={`pp-canvas-view-rotate__value${viewRotation !== 0 ? ' is-rotated' : ''}`}
                title={t('page.paperProfiles.resetViewRotation')}
                aria-label={`${t('page.paperProfiles.canvasViewControls')}: ${viewRotation}°`}
                onClick={() => setOptions({ viewRotation: 0 })}>{viewRotation}°</button>
              <IconButton icon={<PaperProfileIcon name="rotate-cw" />}
                label={t('page.paperProfiles.rotateViewCw')}
                onClick={() => setOptions({ viewRotation: rotateFieldClockwise(viewRotation, 1) })} />
            </div>
            <IconButton icon={<PaperProfileIcon name="vertical-grid" />} label={t('page.paperProfiles.toggleVerticalGrid')}
              onClick={() => setOptions({ verticalGrid: !options.verticalGrid })} active={options.verticalGrid} />
            <IconButton icon={<PaperProfileIcon name="horizontal-grid" />} label={t('page.paperProfiles.toggleHorizontalGrid')}
              onClick={() => setOptions({ horizontalGrid: !options.horizontalGrid })} active={options.horizontalGrid} />
            <IconButton icon={<PaperProfileIcon name="ruler" />} label={t('page.paperProfiles.toggleRulers')}
              onClick={() => setOptions({ rulers: !options.rulers })} active={options.rulers} />
            <IconButton icon={<PaperProfileIcon name="guides" />} label={t('page.paperProfiles.toggleAlignmentGuides')}
              onClick={() => setOptions({ alignmentGuides: !options.alignmentGuides })} active={options.alignmentGuides} />
            <label className="paper-preview-modal__spacing-label" title={t('page.paperProfiles.gridSpacing')}>
              <PaperProfileIcon name="grid" />
              <DraftNumberInput controlSize="sm" className="paper-preview-modal__spacing-input"
                value={options.gridSpacingMm} min={1} max={100}
                normalize={clampGridSpacing}
                onValueChange={(value) => setOptions({ gridSpacingMm: value })}
                aria-label={t('page.paperProfiles.gridSpacing')} /><span>mm</span>
            </label>
          </div>
          <Button ref={popups.previewCloseButtonRef} variant="secondary" onClick={popups.closeFullPreview}>
            {t('page.paperProfiles.closePreview')}
          </Button>
        </header>
        <div className="paper-preview-modal__body">
          <section className="paper-preview-modal__canvas" aria-label={t('page.paperProfiles.previewCanvas')}>
            <div className="paper-preview-modal__canvas-label">
              <span>{t('page.paperProfiles.previewCanvas')}</span>
              <span>{displayValue(paper.widthMm, editor.ux.displayUnit, editor.form.dpi)} × {displayValue(paper.heightMm, editor.ux.displayUnit, editor.form.dpi)} {editor.ux.displayUnit} · {editor.form.dpi} DPI</span>
            </div>
            {/* The stage clips; the transform inside it moves and magnifies the
                sheet. Nothing scrolls, so the sheet never reflows when the
                viewport resizes — exactly like the studio's canvas. */}
            <div className={`paper-preview-modal__sheet-stage pp-canvas-stage${viewport.spaceDown ? ' is-pan-ready' : ''}${viewport.isPanning ? ' is-panning' : ''}`}
              ref={stageRef}
              onPointerDown={(event) => { viewport.startPan(event); }}>
              <div className="pp-canvas-viewport__content"
                data-canvas-scale={viewport.effectiveScale}
                data-canvas-base-scale={CSS_PX_PER_MM}
                data-canvas-zoom={viewport.zoom}
                style={{ transform: `translate(${viewport.pan.x}px, ${viewport.pan.y}px) scale(${viewport.zoom})` }}>
                <RulerSheet form={editor.form} scale={CSS_PX_PER_MM} zoom={viewport.zoom}
                  showRulers={options.rulers} unit={editor.ux.displayUnit} viewRotation={viewRotation}>
                  <CanvasViewRotator widthMm={paper.widthMm} heightMm={paper.heightMm}
                    scale={CSS_PX_PER_MM} viewRotation={viewRotation}>
                    <PaperCanvas form={editor.form} ux={{ ...editor.ux, dynamicFields: sample.fields }} scale={CSS_PX_PER_MM} sheetRef={sheetRef}
                      viewRotation={viewRotation}
                      selectedFieldId={selectedFieldId}
                      selectedFieldIds={editor.selectedFieldIds}
                      onFieldPointerDown={(event, id) => interaction.startDrag(event, id, sheetRef.current, viewport.effectiveScale, viewRotation)}
                      onFieldResizePointerDown={(event, id) => interaction.startResize(event, id, viewport.effectiveScale, viewRotation)}
                      onFieldRotate={(id) => editor.rotateField(id, 90)}
                      onFieldSelect={editor.selectField} onFieldNudge={editor.nudgeField}
                      showVerticalGrid={options.verticalGrid} showHorizontalGrid={options.horizontalGrid}
                      showAlignmentGuides={options.alignmentGuides} showDimensions={options.dimensions}
                      gridIntervalMm={options.gridSpacingMm} artworkUrl={artwork?.objectUrl} artworkFitMode={artwork?.fitMode} />
                  </CanvasViewRotator>
                </RulerSheet>
              </div>
            </div>
          </section>
          <aside className="paper-preview-modal__controls">
            <div className="paper-preview-modal__controls-heading">
              <div><h3>{t('page.paperProfiles.positionFields')}</h3><p>{t('page.paperProfiles.positionFieldsHint')}</p></div>
              <SharedIconButton variant="primary" className="pp-tool-btn"
                label={t('page.paperProfiles.addField')} onClick={() => editor.addField()}>
                <PaperProfileIcon name="plus" />
              </SharedIconButton>
            </div>
            {inspector !== 'empty' && (
              <div className={`paper-preview-modal__alignment${inspector === 'selection-required' ? ' is-disabled' : ''}`}
                role="toolbar" aria-label={t('page.paperProfiles.positionFields')}>
                <IconButton icon={<PaperProfileIcon name="align-horizontal" />} label={t('page.paperProfiles.centerHorizontally')}
                  onClick={() => { if (editor.selectedField) { editor.centerField(editor.selectedField.id, 'horizontal'); onNotice(t('page.paperProfiles.centerHorizontally')); } }}
                  disabled={!editor.selectedField} disabledReason={t('page.paperProfiles.centerDisabledNoField')} />
                <IconButton icon={<PaperProfileIcon name="align-vertical" />} label={t('page.paperProfiles.centerVertically')}
                  onClick={() => { if (editor.selectedField) { editor.centerField(editor.selectedField.id, 'vertical'); onNotice(t('page.paperProfiles.centerVertically')); } }}
                  disabled={!editor.selectedField} disabledReason={t('page.paperProfiles.centerDisabledNoField')} />
              </div>
            )}
            <label className="paper-preview-modal__sample">
              {t('page.paperProfiles.sampleData')}
              <Textarea controlSize="sm" mono rows={3} value={sampleJson} placeholder='{"hn": "12345"}'
                invalid={sample.error}
                onChange={(event) => setSampleJson(event.target.value)} />
              <small style={{ color: sample.error ? 'var(--state-danger-text)' : 'var(--neutral-text-muted)' }}>
                {t(sample.error ? 'page.paperProfiles.sampleDataInvalid' : 'page.paperProfiles.sampleDataHint')}
              </small>
            </label>
            {inspector === 'empty' && <div className="paper-preview-modal__empty"><p>{t('page.paperProfiles.noCustomFields')}</p></div>}
            <div className="paper-preview-modal__field-list">
              {editor.ux.dynamicFields.map((field) => (
                <PreviewFieldRow
                  key={field.id}
                  field={field}
                  selected={selectedFieldId === field.id}
                  t={t}
                  onSelectField={onSelectField}
                  onUpdateField={onUpdateField}
                  onDeleteField={onDeleteField}
                />
              ))}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

/**
 * One row of the dialog's field list.
 *
 * Memoised on the field, its selected flag and stable callbacks: with hundreds of
 * fields a selection change used to re-render every row (three inputs, a type
 * control and a barcode preview each) inside the modal.
 */
const PreviewFieldRow = memo(function PreviewFieldRow({
  field,
  selected,
  t,
  onSelectField,
  onUpdateField,
  onDeleteField,
}: {
  field: DynamicField;
  selected: boolean;
  t: Translate;
  onSelectField: (id: string) => void;
  onUpdateField: (id: string, patch: Partial<DynamicField>) => void;
  onDeleteField: (id: string) => void;
}) {
  return (
    <div className={`paper-preview-modal__field${selected ? ' is-selected' : ''}`}
      role="group"
      tabIndex={0}
      aria-label={`${field.label || field.key || t('page.paperProfiles.untitledField')}. ${t('page.paperProfiles.selectFieldHint')}`}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelectField(field.id)}
      onFocusCapture={() => onSelectField(field.id)}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        onSelectField(field.id);
      }}>
      <div className="paper-preview-modal__field-heading"><code>{field.key || t('page.paperProfiles.noKey')}</code>
        <Button variant="ghost" size="sm" className="pp-field-delete"
          onClick={(event) => { event.stopPropagation(); onDeleteField(field.id); }}>{t('page.paperProfiles.remove')}</Button></div>
      <div className="paper-preview-modal__field-grid">
        <label>{t('page.paperProfiles.fieldKey')}<Input controlSize="sm" mono value={field.key} onChange={(event) => onUpdateField(field.id, { key: event.target.value })} /></label>
        <label>{t('page.paperProfiles.fieldLabel')}<Input controlSize="sm" value={field.label} onChange={(event) => onUpdateField(field.id, { label: event.target.value })} /></label>
        <label>{t('page.paperProfiles.fieldType')}<FieldTypeControls field={field} onUpdate={(patch) => onUpdateField(field.id, patch)} /></label>
      </div>
      <FieldBarcodePreview field={field} />
    </div>
  );
}, (prev, next) => (
  prev.field === next.field
  && prev.selected === next.selected
  && prev.t === next.t
  && prev.onSelectField === next.onSelectField
  && prev.onUpdateField === next.onUpdateField
  && prev.onDeleteField === next.onDeleteField
));
