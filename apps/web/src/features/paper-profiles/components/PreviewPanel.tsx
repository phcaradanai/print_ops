import { useLayoutEffect, useRef, type RefObject, useState, useEffect } from 'react';
import { normaliseFieldRotation, type PaperLayoutDiagnostic } from '@printerops/shared';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import type { PaperProfilePopups } from '../hooks/usePaperProfilePopups.js';
import type { useCanvasInteraction } from '../hooks/useCanvasInteraction.js';
import { CANVAS_ZOOM_STEP, useCanvasViewport } from '../hooks/useCanvasViewport.js';
import { actualSizePercent, CSS_PX_PER_MM, getDesignPaperGeometry, getVisualPaperGeometry } from '../model/geometry.js';
import { paperRectMm } from '../model/fieldPlacement.js';
import { displayValue, toPixels } from '../model/units.js';
import { useMarqueeSelection } from '../hooks/useMarqueeSelection.js';
import { CanvasToolbar, CanvasViewControls, type CanvasOptions } from './CanvasToolbar.js';
import { CanvasViewRotator, RULER_THICKNESS_PX, measureSelectionBoundsMm, PaperCanvas, RulerSheet } from './PaperCanvas.js';
import { measureFieldBoxesOnSheet } from '../model/canvasFieldDom.js';
import { canvasViewSizeMm, docBoundsToViewBounds } from '../model/fieldGeometry.js';
import { IconButton } from './editorPrimitives.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';
import type { Translate } from './types.js';
import { perfBegin, perfEnd, perfEndCycle, perfSpan } from '../model/perfTrace.js';

export function PreviewPanel({ editor, popups, interaction, options, setOptions, sheetRef, artwork, layoutDiagnostic = null, onFieldDoubleClick, samplePayload = null, t }: {
  editor: PaperProfileEditor;
  popups: PaperProfilePopups;
  interaction: ReturnType<typeof useCanvasInteraction>;
  options: CanvasOptions;
  setOptions: (patch: Partial<CanvasOptions>) => void;
  sheetRef: RefObject<HTMLDivElement>;
  artwork?: { objectUrl: string; fitMode: 'contain' | 'cover' | 'stretch' };
  /** Shared layout diagnostic, for the canvas boundary highlight. */
  layoutDiagnostic?: PaperLayoutDiagnostic | null;
  onFieldDoubleClick?: (id: string) => void;
  samplePayload?: Record<string, unknown> | null;
  t: Translate;
}) {
  const __ppRenderStart = perfBegin('PreviewPanel');
  const { form, ux } = editor;
  // The canvas, its rulers and the viewport fit frame the sheet (the media), so
  // an active tiling shows every cell with its gaps around the design surface.
  const geometry = getVisualPaperGeometry(form);
  const viewRotation = normaliseFieldRotation(options.viewRotation);
  const viewSize = canvasViewSizeMm(geometry.widthMm, geometry.heightMm, viewRotation);
  const marquee = useMarqueeSelection(sheetRef, editor.selectedFieldIds, editor.setSelection);
  // Right-click menu: pointer position plus the field it belongs to.
  const [fieldMenu, setFieldMenu] = useState<{ x: number; y: number; fieldId: string } | null>(null);
  const fieldMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!fieldMenu) return;
    const close = () => setFieldMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    // A viewport reflow or scroll invalidates a pointer-anchored menu: close it
    // rather than leave it hovering over a field that moved beneath it.
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [fieldMenu]);
  // Keep the fixed menu inside the viewport. The pointer can be at the last
  // pixel of a 390px screen, where an unclamped 12rem menu would be mostly cut
  // off; the adjusted position is measured from the rendered sheet.
  useLayoutEffect(() => {
    if (!fieldMenu || !fieldMenuRef.current) return;
    const rect = fieldMenuRef.current.getBoundingClientRect();
    const margin = 8;
    const x = Math.max(margin, Math.min(fieldMenu.x, window.innerWidth - rect.width - margin));
    const y = Math.max(margin, Math.min(fieldMenu.y, window.innerHeight - rect.height - margin));
    if (x !== fieldMenu.x || y !== fieldMenu.y) setFieldMenu({ ...fieldMenu, x, y });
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
    viewportRef,
    sheetOffsetPx: options.rulers ? RULER_THICKNESS_PX : 0,
    viewRotation,
    getSelectionBounds: () => {
      const bounds = measureSelectionBoundsMm(
        sheetRef.current,
        effectiveScaleRef.current,
        geometry,
        editor.selectedFieldIds,
        viewRotation,
      );
      return bounds
        ? docBoundsToViewBounds(bounds, geometry.widthMm, geometry.heightMm, viewRotation)
        : null;
    },
    // The expanded dialog mounts its own viewport on the same sheet; two window
    // key listeners would both act on a single '+' / '0' / 'Shift+1' press.
    enabled: !popups.fullPreviewOpen,
  });
  const effectiveScale = scale * viewport.zoom;
  effectiveScaleRef.current = effectiveScale;
  // What a pointer gesture snaps against: the six switches and the grid interval,
  // both owned by the canvas options, captured when the gesture starts.
  const snapGesture = { options, gridMm: options.gridSpacingMm };
  // The keyboard nudge snaps through the same `snapPoint` a pointer drag uses, so
  // the canvas registers what it snaps against (measured footprints and the six
  // switches) instead of the editor reaching into the DOM.
  useEffect(() => {
    const design = getDesignPaperGeometry(form);
    editor.setSnapRuntime({
      options,
      gridMm: options.gridSpacingMm,
      paper: paperRectMm(form),
      printable: { xMm: 0, yMm: 0, widthMm: design.printableWidthMm, heightMm: design.printableHeightMm },
      measure: () => {
        const sheet = sheetRef.current;
        if (!sheet) return [];
        const ids = Array.from(sheet.querySelectorAll<HTMLElement>('[data-field-id]'))
          .map((element) => element.dataset['fieldId'])
          .filter((id): id is string => Boolean(id));
        // The sheet is the media, so the rendered boxes are converted through its
        // own (visual) margins; a tiled profile's cell has zero margins and using
        // those shifted every measured box, snap and align by the sheet margin.
        return measureFieldBoxesOnSheet(sheet, effectiveScaleRef.current, form, ids, viewRotation)
          .map((box) => ({ id: box.id, rect: { xMm: box.left, yMm: box.top, widthMm: box.width, heightMm: box.height } }));
      },
    });
    return () => editor.setSnapRuntime(null);
  }, [editor, form, options, viewRotation]);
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
        <CanvasToolbar editor={editor} options={options} setOptions={setOptions} onExpand={popups.openFullPreview}
          selectedField={editor.selectedField}
          onRotateField={() => {
            const selected = editor.selectedField;
            if (!selected || selected.locked) return;
            editor.updateField(selected.id, {
              rotation: normaliseFieldRotation((selected.rotation ?? 0) + 90),
            });
          }}
          t={t} />
        <div className="pp-preview-header">
          <div><span className="pp-preview-header__title">{t('page.paperProfiles.labelCanvas')}</span>
            <span className="pp-preview-header__subtitle">{t('page.paperProfiles.canvasDragHint')}</span></div>
          <div className="pp-preview-header__zoom">
            <span className="pp-preview-header__size">
              {displayValue(geometry.widthMm, ux.displayUnit, form.dpi)} × {displayValue(geometry.heightMm, ux.displayUnit, form.dpi)} {ux.displayUnit}
            </span>
            {/* Zoom % plus Fit page / Fit selection. Zoom is a multiplier on the
                fit scale, so 100% is the same view the canvas has always shown.
                The Studio hides this cluster (`display: none`) and drives the
                same viewport from its status bar, which is the one zoom control
                reachable there — the canvas owns zoom, the chrome only asks. */}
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
            <CanvasViewControls options={options} setOptions={setOptions} t={t} />
          </div>
        </div>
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
          {/* `touch-action: none` on the viewport itself is the guarantee that a
              touch inside the canvas can never scroll or page-zoom instead of
              dragging: touch-action is not inherited, so a child element that
              reports `auto` (the printed span the finger actually lands on)
              would otherwise be enough for the browser to claim the gesture.
              Panning stays ours — wheel, Space/middle drag, and two fingers. */}
          <div ref={viewportRef}
            style={{ touchAction: 'none' }}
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
                    zoom={viewport.zoom}
                    samplePayload={samplePayload}
                    selectedFieldId={editor.state.selectedFieldId}
                    selectedFieldIds={editor.selectedFieldIds}
                    onFieldPointerDown={(event, id) => interaction.startDrag(event, id, sheetRef.current, effectiveScale, snapGesture, viewRotation)}
                    onFieldResizePointerDown={(event, id) => interaction.startResize(event, id, effectiveScale, sheetRef.current, snapGesture, viewRotation)}
                    onFieldRotatePointerDown={(event, id) => interaction.startRotate(event, id, sheetRef.current, effectiveScale, snapGesture, viewRotation)}
                    onFieldDoubleClick={onFieldDoubleClick}
                    rotationPreview={interaction.rotationPreview}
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
                        const scroller = card.closest<HTMLElement>('.pp-form-scroll');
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
                  snapGuides={interaction.snapGuides}
                  showDimensions={options.dimensions} gridIntervalMm={options.gridSpacingMm}
                  artworkUrl={artwork?.objectUrl} artworkFitMode={artwork?.fitMode}
                    layoutDiagnostic={layoutDiagnostic} />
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
      </div>

      {fieldMenu && (
        <div
          ref={fieldMenuRef}
          className="pp-field-menu"
          role="menu"
          aria-label={t('page.paperProfiles.fieldMenu')}
          style={{ left: fieldMenu.x, top: fieldMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {[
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
