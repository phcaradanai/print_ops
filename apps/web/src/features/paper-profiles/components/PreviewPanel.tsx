import { useLayoutEffect, useRef, type RefObject, useState, useEffect } from 'react';
import { normalizeFieldRotation, rotateFieldClockwise } from '@printerops/shared';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import type { PaperProfilePopups } from '../hooks/usePaperProfilePopups.js';
import type { useCanvasInteraction } from '../hooks/useCanvasInteraction.js';
import { CANVAS_ZOOM_STEP, useCanvasViewport } from '../hooks/useCanvasViewport.js';
import { canvasViewSizeMm } from '../model/fieldGeometry.js';
import { actualSizePercent, CSS_PX_PER_MM, getDesignPaperGeometry } from '../model/geometry.js';
import { displayValue, toPixels } from '../model/units.js';
import { useMarqueeSelection } from '../hooks/useMarqueeSelection.js';
import { CanvasToolbar, type CanvasOptions } from './CanvasToolbar.js';
import { CanvasViewRotator, RULER_THICKNESS_PX, measureFieldBoxes, measureSelectionBoundsMm, PaperCanvas, RulerSheet } from './PaperCanvas.js';
import { PropertiesPanel } from './PropertiesPanel.js';
import { IconButton } from './editorPrimitives.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';
import type { Translate } from './types.js';
import { perfBegin, perfEnd, perfEndCycle, perfSpan } from '../model/perfTrace.js';

export function PreviewPanel({ editor, popups, interaction, options, setOptions, sheetRef, artwork, t }: {
  editor: PaperProfileEditor;
  popups: PaperProfilePopups;
  interaction: ReturnType<typeof useCanvasInteraction>;
  options: CanvasOptions;
  setOptions: (patch: Partial<CanvasOptions>) => void;
  sheetRef: RefObject<HTMLDivElement>;
  artwork?: { objectUrl: string; fitMode: 'contain' | 'cover' | 'stretch' };
  t: Translate;
}) {
  const __ppRenderStart = perfBegin('PreviewPanel');
  const { form, ux } = editor;
  const geometry = getDesignPaperGeometry(form);
  const viewRotation = normalizeFieldRotation(options.viewRotation);
  const viewSize = canvasViewSizeMm(geometry.widthMm, geometry.heightMm, viewRotation);
  const marquee = useMarqueeSelection(sheetRef, editor.selectedFieldIds, editor.setSelection);
  // Right-click menu: pointer position plus the field it belongs to.
  const [fieldMenu, setFieldMenu] = useState<{ x: number; y: number; fieldId: string } | null>(null);
  useEffect(() => {
    if (!fieldMenu) return;
    const close = () => setFieldMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [fieldMenu]);
  // Fit within the panel's ~560px box, but never scale past true physical
  // size — see CSS_PX_PER_MM for why an uncapped auto-fit isn't safe to use
  // as a print-size reference.
  const scale = Math.min(560 / geometry.widthMm, 560 / geometry.heightMm, CSS_PX_PER_MM);

  // Real viewport navigation (zoom/pan) layered over that fit scale. The sheet
  // keeps its document geometry and mm→px scale; only a CSS transform wraps it.
  const viewportRef = useRef<HTMLDivElement>(null);
  // The transformed sheet's getBoundingClientRect() already reflects the CSS
  // scale, so every screen-space measurement divides by scale * zoom. The ref
  // keeps the selection-bounds callback reading the current multiplier (the
  // hook holds the callback by reference, not the closure captured here).
  const effectiveScaleRef = useRef(scale);
  const viewport = useCanvasViewport({
    baseScale: scale,
    widthMm: viewSize.widthMm,
    heightMm: viewSize.heightMm,
    viewRotation,
    viewportRef,
    sheetOffsetPx: options.rulers ? RULER_THICKNESS_PX : 0,
    getSelectionBounds: () => measureSelectionBoundsMm(
      sheetRef.current,
      effectiveScaleRef.current,
      geometry,
      editor.selectedFieldIds,
    ),
    // The expanded dialog mounts its own viewport on the same sheet; two window
    // key listeners would both act on a single '+' / '0' / 'Shift+1' press.
    enabled: !popups.fullPreviewOpen,
  });
  const effectiveScale = scale * viewport.zoom;
  effectiveScaleRef.current = effectiveScale;
  // Profiling hook: React commits every mutation before layout effects run, so
  // this closes the selection cycle after the last DOM write of the commit.
  useLayoutEffect(() => {
    perfEndCycle();
  });

  // Not a PageLayout `detail` region: this canvas is the surface the operator
  // edits against (drag, nudge, select a field), so it is half of the primary
  // task rather than supporting evidence. Kept as a plain div — a page's only
  // complementary landmark is the scaffold's `detail` slot.
  // See docs/frontend/LAYOUT_COMPONENT_STANDARD.md.
  const __ppTree = (
    <div className="pp-preview-panel">
      <div className="pp-preview-panel__body">
        <div className="pp-preview-header">
          <div><span className="pp-preview-header__title">{t('page.paperProfiles.labelCanvas')}</span>
            <span className="pp-preview-header__subtitle">{t('page.paperProfiles.canvasDragHint')}</span></div>
          <div className="pp-preview-header__zoom">
            <span className="pp-preview-header__size">
              {displayValue(geometry.widthMm, ux.displayUnit, form.dpi)} × {displayValue(geometry.heightMm, ux.displayUnit, form.dpi)} {ux.displayUnit}
            </span>
            {/* Zoom % plus Fit page / Fit selection. Zoom is a multiplier on the
                fit scale, so 100% is the same view the canvas has always shown. */}
            <div className="pp-canvas-zoom" role="group" aria-label={t('page.paperProfiles.zoomControls')}>
              <IconButton icon={<PaperProfileIcon name="minus" />} label={t('page.paperProfiles.zoomOut')}
                onClick={() => viewport.zoomBy(1 / CANVAS_ZOOM_STEP)} />
              <button type="button" className="pp-canvas-zoom__value"
                title={t('page.paperProfiles.zoomLevel')}
                aria-label={`${t('page.paperProfiles.zoomLevel')}: ${viewport.zoomPercent}%`}
                onClick={() => viewport.reset()}>{viewport.zoomPercent}%</button>
              <IconButton icon={<PaperProfileIcon name="plus" />} label={t('page.paperProfiles.zoomIn')}
                onClick={() => viewport.zoomBy(CANVAS_ZOOM_STEP)} />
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
          </div>
        </div>
        <CanvasToolbar
          editor={editor}
          options={options}
          setOptions={setOptions}
          onExpand={popups.openFullPreview}
          selectedField={editor.selectedField}
          onRotateField={() => {
            if (editor.state.selectedFieldId) editor.rotateField(editor.state.selectedFieldId, 90);
          }}
          t={t}
        />
        <div className="pp-preview-stage"
          onContextMenu={(event) => {
            const target = event.target as HTMLElement | null;
            const fieldElement = target?.closest('[data-field-id]');
            const fieldId = fieldElement?.getAttribute('data-field-id');
            if (!fieldId) return;
            event.preventDefault();
            editor.selectField(fieldId);
            setFieldMenu({ x: event.clientX, y: event.clientY, fieldId });
          }}
          // Figma/Canva canvas habits: click empty space to deselect, Esc to
          // deselect, Delete/Backspace removes the focused field. Space or the
          // middle button drags the viewport instead of the document.
          onPointerDown={(event) => {
            if (viewport.startPan(event)) return;
            // Empty space: start a marquee (a plain click just clears the selection).
            if (!(event.target as HTMLElement).closest('.pp-canvas-field')) marquee.start(event);
          }}
          onKeyDown={(event) => {
            const id = editor.state.selectedFieldId;
            if (!id || !(event.target as HTMLElement).closest('.pp-canvas-field')) return;
            if (event.key === 'Escape') { editor.selectField(null); (event.target as HTMLElement).blur(); }
            if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); editor.deleteFields(editor.selectedFieldIds); }
          }}>
          <div className="pp-preview-stage__meta">
            <span>{t('page.paperProfiles.previewCanvas')}</span>
            <span>{form.orientation === 'portrait' ? t('page.paperProfiles.portrait') : t('page.paperProfiles.landscape')}</span>
            {viewRotation !== 0 && (
              <span>{t('page.paperProfiles.viewRotationBadge').replace('{deg}', String(viewRotation))}</span>
            )}
          </div>
          {ux.dynamicFields.length === 0 && <p className="pp-canvas-empty">{t('page.paperProfiles.canvasEmptyHint')}</p>}
          <div ref={viewportRef}
            className={`pp-canvas-viewport${viewport.spaceDown ? ' is-pan-ready' : ''}${viewport.isPanning ? ' is-panning' : ''}`}>
            {/* The viewport transform is the only thing zoom/pan change:
                document geometry, left/top and the mm→px scale stay put. */}
            <div
              className="pp-canvas-viewport__content"
              data-canvas-scale={effectiveScale}
              data-canvas-base-scale={scale}
              data-canvas-zoom={viewport.zoom}
              style={{ transform: `translate(${viewport.pan.x}px, ${viewport.pan.y}px) scale(${viewport.zoom})` }}>
              <RulerSheet form={form} scale={scale} zoom={viewport.zoom}
                showRulers={options.rulers} unit={ux.displayUnit} viewRotation={viewRotation}>
                <CanvasViewRotator widthMm={geometry.widthMm} heightMm={geometry.heightMm}
                  scale={scale} viewRotation={viewRotation}>
                  <PaperCanvas form={form} ux={ux} scale={scale} sheetRef={sheetRef}
                    viewRotation={viewRotation}
                    selectedFieldId={editor.state.selectedFieldId}
                    selectedFieldIds={editor.selectedFieldIds}
                    onFieldPointerDown={(event, id) => interaction.startDrag(event, id, sheetRef.current, effectiveScale, viewRotation)}
                    onFieldResizePointerDown={(event, id) => interaction.startResize(event, id, effectiveScale, viewRotation)}
                    onFieldRotate={(id) => editor.rotateField(id, 90)}
                    onFieldSelect={(id, event) => {
                      // Modifier clicks already toggled the selection on pointerdown; a
                      // plain click on a member of a group keeps the group, as in Figma.
                      if (event && (event.shiftKey || event.metaKey || event.ctrlKey)) return;
                      if (editor.selectedFieldIds.length > 1 && editor.selectedFieldIds.includes(id)) return;
                      if (editor.state.selectedFieldId !== id || editor.selectedFieldIds.length !== 1) editor.selectField(id);
                      // Reveal the field's inspector card only when it is actually out
                      // of view, and only after React has committed the selection. The
                      // unguarded smooth scrollIntoView forced a synchronous layout of
                      // the whole 250-card inspector inside the pointer event, on every
                      // click, even when the card was already visible.
                      requestAnimationFrame(() => {
                        const __ppRevealStart = perfBegin('scrollIntoView');
                        const card = document.getElementById(`paper-field-${id}`);
                        if (card) {
                          const scroller = card.closest<HTMLElement>('.studio-shell__inspector') ?? card.closest<HTMLElement>('.pp-form-scroll');
                          const cardRect = card.getBoundingClientRect();
                          const viewRect = scroller ? scroller.getBoundingClientRect() : null;
                          const visible = viewRect !== null
                            && cardRect.top >= viewRect.top
                            && cardRect.bottom <= viewRect.bottom;
                          if (!visible) card.scrollIntoView({ block: 'nearest' });
                        }
                        perfSpan('scrollIntoView', __ppRevealStart);
                      });
                    }}
                    onFieldNudge={editor.nudgeField}
                    showVerticalGrid={options.verticalGrid} showHorizontalGrid={options.horizontalGrid}
                    showAlignmentGuides={Boolean(editor.state.selectedFieldId)}
                    showDimensions={options.dimensions} gridIntervalMm={options.gridSpacingMm}
                    artworkUrl={artwork?.objectUrl} artworkFitMode={artwork?.fitMode} />
                </CanvasViewRotator>
              </RulerSheet>
            </div>
          </div>
          {marquee.rect && (
            <div className="pp-marquee" aria-hidden="true" style={{
              position: 'fixed', left: marquee.rect.left, top: marquee.rect.top,
              width: marquee.rect.width, height: marquee.rect.height,
            }} />
          )}
        </div>
        <div className="pp-preview-quick-info">
          <span>{t('page.paperProfiles.quickSize')}: {geometry.widthMm} × {geometry.heightMm} mm</span>
          <span>{t('page.paperProfiles.quickDpi')}: {form.dpi}</span>
          <span>{t('page.paperProfiles.quickPrintable')}: {geometry.printableWidthMm.toFixed(1)} × {geometry.printableHeightMm.toFixed(1)} mm</span>
          <span>{t('page.paperProfiles.quickPixels')}: {Math.round(toPixels(geometry.widthMm, form.dpi))} × {Math.round(toPixels(geometry.heightMm, form.dpi))} px</span>
          <span>{t('page.paperProfiles.quickScale')}: {effectiveScale.toFixed(2)}x ({actualSizePercent(effectiveScale)}% {t('page.paperProfiles.actualSize')})</span>
          <span>{t('page.paperProfiles.quickFields')}: {ux.dynamicFields.length}</span>
        </div>
        <PropertiesPanel editor={editor} t={t}
          measureSelection={() => measureFieldBoxes(sheetRef.current, effectiveScale, geometry, editor.selectedFieldIds, viewRotation)} />
      </div>

      {fieldMenu && (
        <div
          className="pp-field-menu"
          role="menu"
          aria-label={t('page.paperProfiles.fieldMenu')}
          style={{ left: fieldMenu.x, top: fieldMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {[
            { key: 'page.paperProfiles.rotateFieldCw', action: () => editor.rotateField(fieldMenu.fieldId, 90) },
            { key: 'page.paperProfiles.duplicateField', action: () => editor.duplicateField(fieldMenu.fieldId) },
            { key: 'page.paperProfiles.bringToFront', action: () => editor.reorderFields(fieldMenu.fieldId, 'front') },
            { key: 'page.paperProfiles.sendToBack', action: () => editor.reorderFields(fieldMenu.fieldId, 'back') },
            {
              key: 'page.paperProfiles.lockField',
              action: () => editor.toggleLock(fieldMenu.fieldId),
            },
            { key: 'page.paperProfiles.remove', action: () => editor.deleteField(fieldMenu.fieldId), danger: true },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className={`pp-field-menu__item${item.danger ? ' pp-field-menu__item--danger' : ''}`}
              onClick={() => {
                item.action();
                setFieldMenu(null);
              }}
            >
              {t(item.key)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
  perfEnd('PreviewPanel', __ppRenderStart);
  return __ppTree;
}

