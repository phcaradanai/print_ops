/**
 * Paper Studio: a canvas-first editing workspace inside the application shell.
 *
 * It replaces the page-layout + profile-header + per-pane toolbars arrangement,
 * which left the paper at roughly a third of the window and stacked four bars
 * above it. The studio fills the shell's content region edge to edge — the
 * navigation rail, the global top bar and the mobile header stay visible around
 * it — and keeps exactly one toolbar, one status line, two optional side panels,
 * and gives the rest to the canvas. Nothing here computes geometry: the canvas,
 * the output document, the inspector and the status line all read the same
 * shared model.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from '../../i18n/index.js';
import { normalizeRotation } from '@printerops/shared';
import { Badge, Button, IconButton, Input, Text } from '../../components/ui/index.js';
import type { PaperProfileEditor } from './hooks/usePaperProfileEditor.js';
import type { PaperProfilePersistence } from './hooks/usePaperProfilePersistence.js';
import type { PaperProfilePopups } from './hooks/usePaperProfilePopups.js';
import type { useCanvasInteraction } from './hooks/useCanvasInteraction.js';
import type { CanvasOptions } from './components/CanvasToolbar.js';
import { PreviewPanel } from './components/PreviewPanel.js';
import { statusSizeLabel } from './model/statusLabels.js';
import { measureFieldBoxesOnSheet } from './model/canvasFieldDom.js';
import { getVisualPaperGeometry } from './model/geometry.js';
import { PrintPreview } from './components/PrintPreview.js';
import { PropertiesPanel, SnappingControls } from './components/PropertiesPanel.js';
import { DimensionsSection } from './components/DimensionsSection.js';
import { MarginsSection } from './components/MarginsSection.js';
import { GeometryInspector } from './components/GeometryInspector.js';
import { PaperProfileIcon } from './components/PaperProfileIcon.js';
import { StudioInspector } from './studio/StudioInspector.js';
import { RepeatGroupSection } from './studio/RepeatGroupInspector.js';
import { DynamicArrayHelp } from './studio/DynamicArrayHelp.js';
import { StudioRail } from './studio/StudioRail.js';
import { StudioToolbar } from './studio/StudioToolbar.js';
import { CanvasSelectionBar } from './studio/CanvasSelectionBar.js';
import { CanvasInlineEditor } from './studio/CanvasInlineEditor.js';
import { CanvasTransformHud } from './studio/CanvasTransformHud.js';
import { PresetMenu } from './components/PresetMenu.js';
import { CanvasViewControls } from './components/CanvasToolbar.js';
import { getStudioZoomCommands, canvasZoomLimits, useStudioZoomReadout } from './hooks/useCanvasViewport.js';
import {
  INSPECTOR_MIN_PX, RAIL_MIN_PX, clampSplit, type StudioMode,
} from './studio/studioTypes.js';
import { resolveFormGeometry } from './model/labelGeometry.js';
import { paperLayoutDiagnostic } from './model/validation.js';
import { outputPolicyLabel } from './model/outputPolicy.js';
import { parseSamplePayload } from './model/sampleData.js';
import { formatFieldValue, hasFieldFormat, readPayloadPath, writePayloadPath } from '@printerops/shared';
import { OUTPUT_POLICIES, isOutputPolicy } from './model/outputPolicy.js';
import type { PaperOutputPolicy } from './model/types.js';
import type { Translate } from './components/types.js';
import './studio/studio-workspace.css';

/**
 * The shell width below which the status line shortens its print-scale read-out.
 *
 * At 1024 px the shell leaves the editor 824 px and the full sentence does not fit:
 * EN "Print scale: Actual size" measured 155 px of text in a 149 px box and the Thai
 * "อัตราส่วนการพิมพ์: ขนาดจริง" 186 px in 184 px. The read-outs an operator acts on
 * (size, dots, DPI, zoom, selection) keep their intrinsic width; the sentence is the
 * least critical of the seven, so below this width the status line states the policy's
 * own name and keeps the sentence in its tooltip.
 *
 * A media query, not two spans: both strings inside one element would be read as one
 * run of text by assistive technology and by anything that reads `textContent`.
 */
const NARROW_STATUS_QUERY = '(max-width: 1140px)';

/** True while the shell is narrow enough that the short status read-outs are needed. */
function useNarrowStatusLine(): boolean {
  const read = (): boolean => {
    try {
      return typeof window !== 'undefined' && window.matchMedia(NARROW_STATUS_QUERY).matches;
    } catch {
      return false;
    }
  };
  const [narrow, setNarrow] = useState<boolean>(read);
  useEffect(() => {
    let query: MediaQueryList | null = null;
    try {
      query = window.matchMedia(NARROW_STATUS_QUERY);
    } catch {
      return undefined;
    }
    const onChange = () => setNarrow(query!.matches);
    onChange();
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange);
      return () => query!.removeEventListener('change', onChange);
    }
    // Older Safari reports a listener API without `addEventListener`.
    query.addListener(onChange);
    return () => query!.removeListener(onChange);
  }, []);
  return narrow;
}

export interface PaperStudioProps {
  editor: PaperProfileEditor;
  persistence: PaperProfilePersistence;
  popups: PaperProfilePopups;
  interaction: ReturnType<typeof useCanvasInteraction>;
  options: CanvasOptions;
  setOptions: (patch: Partial<CanvasOptions>) => void;
  sheetRef: React.RefObject<HTMLDivElement>;
  artwork?: { objectUrl: string; fitMode: 'contain' | 'cover' | 'stretch' };
  outputPolicy: PaperOutputPolicy;
  onOutputPolicyChange: (policy: PaperOutputPolicy) => void;
  onBack: () => void;
  onSaved: () => void;
  onOpenCalibration: () => void;
  onOpenAcceptance: () => void;
  onNotice: (message: string) => void;
  t: Translate;
}

/** Sample values so the Live Output pane shows content instead of placeholders. */
function sampleValues(fields: {
  key: string; defaultValue: string; label: string; id: string;
  type?: string; dateFormat?: string; decimals?: number; thousands?: boolean; prefix?: string; suffix?: string;
}[]) {
  const values: Record<string, string> = {};
  for (const field of fields) {
    const key = field.key.trim();
    if (!key) continue;
    const raw = field.defaultValue || field.label || key;
    // The canvas formats date/number values with the field's own format; the live
    // document must print the same string, not the stored raw value.
    values[key] = hasFieldFormat(field as never) ? formatFieldValue(field as never, raw) : raw;
  }
  return values;
}

export function PaperStudio({
  editor, persistence, popups, interaction, options, setOptions, sheetRef, artwork,
  outputPolicy, onOutputPolicyChange, onBack, onSaved, onOpenCalibration, onOpenAcceptance,
  onNotice, t,
}: PaperStudioProps) {
  const { t: translate } = useLocale();
  const [mode, setMode] = useState<StudioMode>('design');
  const [railOpen, setRailOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [railWidth, setRailWidth] = useState(() => (
    typeof window !== 'undefined' && window.innerWidth >= 1280 ? 192 : RAIL_MIN_PX
  ));
  const [inspectorWidth, setInspectorWidth] = useState(INSPECTOR_MIN_PX);
  const [split, setSplit] = useState(0.5);
  const [focusMode, setFocusMode] = useState(false);
  const [inlineEditFieldId, setInlineEditFieldId] = useState<string | null>(null);
  const [sampleJson, setSampleJson] = useState('');
  const parsedSample = useMemo(() => parseSamplePayload(sampleJson), [sampleJson]);
  const zoom = useStudioZoomReadout();
  // The production preview memo depends on this object's identity: rebuilding it per
  // render reloaded the sandboxed iframe on every pointer move (the flicker).
  const previewValues = useMemo<Record<string, unknown>>(() => {
    const base: Record<string, unknown> = sampleValues(editor.ux.dynamicFields);
    if (parsedSample.payload) {
      Object.assign(base, parsedSample.payload);
    }
    const group = editor.form.repeatGroups?.[0];
    if (group && group.arrayKey && readPayloadPath(base, group.arrayKey) === undefined) {
      const members = editor.ux.dynamicFields.filter((f) => f.repeatGroupId === group.id);
      if (members.length > 0) {
        const sampleRow = (n: number) => {
          const item: Record<string, unknown> = {};
          for (const member of members) {
            const key = member.key.trim();
            if (!key || key.startsWith('$')) continue;
            item[key] = member.defaultValue || member.label || `${key} ${n}`;
          }
          return item;
        };
        return writePayloadPath(base, group.arrayKey, [sampleRow(1), sampleRow(2)]);
      }
    }
    return base;
  }, [editor.ux.dynamicFields, editor.form.repeatGroups, parsedSample.payload]);
  const zoomLimits = canvasZoomLimits(zoom / 100);
  // Split View compares the design with the printed page, so both panes share one
  // display scale by default; an operator can still let the output pane fit itself.
  const [linkedScale, setLinkedScale] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('printops.studio.linkedScale') !== 'off';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem('printops.studio.linkedScale', linkedScale ? 'on' : 'off');
    } catch {
      // Storage is optional: a blocked localStorage must not break the editor.
    }
  }, [linkedScale]);
  const canvasAreaRef = useRef<HTMLDivElement>(null);

  // The studio owns the shell's content region: this attribute is the page-scoped
  // hook the stylesheet uses to drop the shell's own page gutter so the editor's
  // box *is* the content box. It hides no chrome — the navigation rail, the top
  // bar and the mobile header stay exactly as they are.
  useEffect(() => {
    document.documentElement.dataset['ppStudio'] = 'on';
    return () => { delete document.documentElement.dataset['ppStudio']; };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || editor.selectedFieldIds.length > 0) return;
      if (focusMode) { setFocusMode(false); return; }
      if (!railOpen && !inspectorOpen) { setRailOpen(true); setInspectorOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editor.selectedFieldIds.length, focusMode, inspectorOpen, railOpen]);

  const geometry = useMemo(() => resolveFormGeometry(editor.form, { outputPolicy }), [editor.form, outputPolicy]);
  // One shared layout diagnostic drives the inspector card, the canvas boundary
  // highlight and the save validator, so the three cannot disagree.
  const layoutDiagnostic = useMemo(
    () => paperLayoutDiagnostic(editor.form, editor.ux.dynamicFields),
    [editor.form, editor.ux.dynamicFields],
  );
  const selectionCount = editor.selectedFieldIds.length;
  const contextLabel = selectionCount === 0
    ? t('studio.inspector.paperContext')
    : selectionCount === 1 ? t('studio.inspector.elementContext') : t('studio.inspector.multiContext');

  const inlineEditField = useMemo(() => {
    if (!inlineEditFieldId) return null;
    const found = editor.ux.dynamicFields.find((f) => f.id === inlineEditFieldId);
    if (!found || found.locked) return null;
    if (found.type === 'barcode' || found.type === 'qrcode' || found.type === 'shape' || found.type === 'image') return null;
    return found;
  }, [editor.ux.dynamicFields, inlineEditFieldId]);

  useEffect(() => {
    if (inlineEditFieldId && (!inlineEditField || editor.state.selectedFieldId !== inlineEditFieldId)) {
      setInlineEditFieldId(null);
    }
  }, [editor.state.selectedFieldId, inlineEditFieldId, inlineEditField]);

  const repeatGroupNameById = useMemo(
    () => new Map((editor.form.repeatGroups ?? []).map((group) => [group.id, group.name])),
    [editor.form.repeatGroups],
  );
  const layers = useMemo(() => editor.ux.dynamicFields.map((field, index) => ({
    id: field.id,
    name: field.label || field.key || t('studio.layers.untitled').replace('{n}', String(index + 1)),
    type: field.type,
    selected: editor.selectedFieldIds.includes(field.id),
    ...(field.locked ? { locked: true } : {}),
    ...(field.repeatGroupId && repeatGroupNameById.has(field.repeatGroupId)
      ? { repeatGroupName: repeatGroupNameById.get(field.repeatGroupId)! }
      : {}),
  })), [editor.ux.dynamicFields, editor.selectedFieldIds, repeatGroupNameById, t]);

  const startSplitDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const area = canvasAreaRef.current;
    if (!area) return;
    const rect = area.getBoundingClientRect();
    // `--pp-split` is the share of the pane area (the canvas minus the divider),
    // so the pointer's distance from the canvas origin is divided by that same
    // usable width. Dividing by the full canvas width instead would leave the
    // divider a few pixels behind the pointer and the drag would stutter.
    const dividerWidth = Number.parseFloat(
      getComputedStyle(area).getPropertyValue('--pp-divider-width'),
    ) || 0;
    const usable = Math.max(1, rect.width - dividerWidth);
    const onMove = (move: PointerEvent) => setSplit(clampSplit((move.clientX - rect.left) / usable));
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, []);

  // SaveStatus is idle | dirty | saving | saved | error; the toolbar treats idle as clean.
  const saveStatus = editor.state.saveStatus === 'idle' ? 'clean' : editor.state.saveStatus;
  const canSave = saveStatus === 'dirty' || saveStatus === 'error';
  // The print-scale read-out: the sentence on a wide screen, the policy's own name
  // ("Actual size" / "ขนาดจริง") below the breakpoint, and the full sentence in the
  // tooltip either way. One text node, so the accessible name stays one sentence.
  const narrowStatus = useNarrowStatusLine();
  const policyLabel = outputPolicyLabel(translate, outputPolicy);
  const printScaleSentence = t('studio.status.printScale').replace('{scale}', policyLabel);

  return (
    <div className="pp-studio" data-mode={mode} data-focus={focusMode ? 'true' : undefined}>
      <StudioToolbar
        title={editor.form.name || t('page.paperProfiles.newProfile')}
        meta={`${editor.form.widthMm} × ${editor.form.heightMm} mm · ${editor.form.dpi} DPI`}
        mode={mode}
        onModeChange={setMode}
        saveStatus={saveStatus}
        onBack={onBack}
        onSave={() => void persistence.save().then((saved) => { if (saved) onSaved(); })}
        canSave={canSave}
        onUndo={editor.undo}
        onRedo={editor.redo}
        canUndo={editor.canUndo}
        canRedo={editor.canRedo}
        onOpenCalibration={onOpenCalibration}
        onOpenAcceptance={onOpenAcceptance}
        onOpenDrawer={popups.openDrawer}
        onOpenFullPreview={popups.openFullPreview}
        onExport={() => persistence.exportAll()}
        focusMode={focusMode}
        onToggleFocus={() => setFocusMode((value) => !value)}
        viewControls={(
          <>
            <IconButton
              variant="ghost"
              size="sm"
              label={t('studio.toolbar.rulers')}
              pressed={options.rulers}
              onClick={() => setOptions({ rulers: !options.rulers })}
            >
              <PaperProfileIcon name="ruler" />
            </IconButton>
            <IconButton
              variant="ghost"
              size="sm"
              label={t('studio.toolbar.grid')}
              pressed={options.verticalGrid || options.horizontalGrid}
              onClick={() => {
                const next = !(options.verticalGrid || options.horizontalGrid);
                setOptions({ verticalGrid: next, horizontalGrid: next });
              }}
            >
              <PaperProfileIcon name="grid" />
            </IconButton>
            <CanvasViewControls options={options} setOptions={setOptions} t={t} />
          </>
        )}
        actions={<PresetMenu editor={editor} popups={popups} t={t} />}
      />

      <div className="pp-studio__body">
        {railOpen && !focusMode && (
          <StudioRail
            layers={layers}
            onSelect={(id) => editor.selectField(id)}
            onAdd={() => editor.addField()}
            onAddTyped={(type) => editor.addField(type)}
            onToggleLock={(id) => editor.toggleLock(id)}
            onDuplicate={(id) => editor.duplicateField(id)}
            onDelete={(id) => editor.deleteField(id)}
            width={railWidth}
            onWidthChange={setRailWidth}
            onClose={() => setRailOpen(false)}
          />
        )}

        <div
          className="pp-studio__canvas"
          ref={canvasAreaRef}
          // A *fraction*, not a percentage: the stylesheet computes each pane as
          // `(100% - divider) * split`, so 0.5 is two exactly equal panes and the
          // 9 px divider never makes one pane 9 px wider than the other.
          style={{ ['--pp-split' as string]: String(split) }}
        >
          <section className="pp-studio__pane pp-studio__pane--design" aria-label={t('studio.mode.design')}>
            <PreviewPanel
              editor={editor} popups={popups} interaction={interaction}
              options={options} setOptions={setOptions} sheetRef={sheetRef}
              artwork={artwork} layoutDiagnostic={layoutDiagnostic}
              samplePayload={parsedSample.payload}
              onFieldDoubleClick={(id) => setInlineEditFieldId(id)}
              t={t}
            />
            {inlineEditField ? (
              <CanvasInlineEditor
                field={inlineEditField}
                onCommit={(id, defaultValue) => editor.updateField(id, { defaultValue })}
                onCancel={(id, defaultValue) => editor.updateField(id, { defaultValue })}
                onClose={() => setInlineEditFieldId(null)}
                t={t}
              />
            ) : (
              <CanvasSelectionBar
                editor={editor}
                onStartInlineEdit={(id) => setInlineEditFieldId(id)}
                t={t}
              />
            )}
            <CanvasTransformHud editor={editor} interaction={interaction} t={t} />
            {editor.ux.dynamicFields.length === 0 && mode !== 'output' && (
              <div className="pp-studio__empty-guide" onPointerDown={(event) => event.stopPropagation()}>
                <div className="pp-studio__empty-copy">
                  <strong>{t('studio.emptyCanvas.title')}</strong>
                  <span>{t('studio.emptyCanvas.hint')}</span>
                </div>
                <div className="pp-studio__empty-actions">
                  <button type="button" className="pp-studio__empty-btn" onClick={() => editor.addField('text')}>
                    <PaperProfileIcon name="type" />
                    <span>{t('studio.elements.text')}</span>
                  </button>
                  <button type="button" className="pp-studio__empty-btn" onClick={() => editor.addField('barcode')}>
                    <PaperProfileIcon name="barcode" />
                    <span>{t('studio.elements.barcode')}</span>
                  </button>
                  <button type="button" className="pp-studio__empty-btn" onClick={() => editor.addField('qrcode')}>
                    <PaperProfileIcon name="qrcode" />
                    <span>{t('studio.elements.qrcode')}</span>
                  </button>
                </div>
              </div>
            )}
          </section>
          {mode === 'split' && (
            <div
              className="pp-studio__divider"
              role="separator"
              aria-orientation="vertical"
              aria-label={t('studio.split.divider')}
              onPointerDown={startSplitDrag}
            >
              <span aria-hidden="true" />
            </div>
          )}
          <section className="pp-studio__pane pp-studio__pane--output" aria-label={t('studio.mode.preview')}>
            <PrintPreview
              form={editor.form}
              fields={editor.ux.dynamicFields}
              values={previewValues}
              outputPolicy={outputPolicy}
              layout={linkedScale ? 'linked' : 'fit'}
              linkedZoom={zoom / 100}
              chrome="bare"
            />
          </section>
          {!railOpen && !focusMode && (
            <button type="button" className="pp-studio__reopen pp-studio__reopen--start"
              onClick={() => setRailOpen(true)} aria-label={t('studio.rail.toggle')}>
              <PaperProfileIcon name="chevron" />
            </button>
          )}
          {!inspectorOpen && !focusMode && (
            <button type="button" className="pp-studio__reopen pp-studio__reopen--end"
              onClick={() => setInspectorOpen(true)} aria-label={t('studio.inspector.toggle')}>
              <PaperProfileIcon name="chevron" />
            </button>
          )}
        </div>

        {inspectorOpen && !focusMode && (
          <StudioInspector
            width={inspectorWidth}
            onWidthChange={setInspectorWidth}
            onClose={() => setInspectorOpen(false)}
            contextLabel={contextLabel}
            onOpenCalibration={onOpenCalibration}
            onOpenAcceptance={onOpenAcceptance}
            help={(
              <DynamicArrayHelp
                fields={editor.ux.dynamicFields}
                selectedFieldId={editor.state.selectedFieldId}
                onOpenFields={() => popups.openDrawer('fields')}
                t={t}
              />
            )}
            advanced={selectionCount === 1
              ? <GeometryInspector form={editor.form} field={editor.selectedField} policy={outputPolicy} />
              : undefined}
          >
            {selectionCount === 0 ? (
              <PaperSettings
                editor={editor} t={t}
                geometry={geometry}
                outputPolicy={outputPolicy}
                onOutputPolicyChange={onOutputPolicyChange}
                onOpenCalibration={onOpenCalibration}
                options={options}
                setOptions={setOptions}
                sampleJson={sampleJson}
                onSampleJsonChange={setSampleJson}
                sampleError={parsedSample.error}
              />
            ) : (
              <PropertiesPanel
                editor={editor}
                t={t}
                snapOptions={options}
                onSnapOptionsChange={setOptions}
                measureSelection={() => {
                  // Align/distribute need the rendered boxes. The studio inspector
                  // sits outside the canvas panel, so measure from the shared sheet
                  // ref and the canvas's own px-per-mm.
                  const sheet = sheetRef.current;
                  if (!sheet) return [];
                  // The sheet is the media — margins and the viewport scale included —
                  // so both the scale and the box conversion come from the visual
                  // geometry. Using the cell's zero margins put every align in a tiled
                  // profile millimetres off.
                  const visual = getVisualPaperGeometry(editor.form);
                  const scale = sheet.getBoundingClientRect().width / Math.max(1, visual.widthMm);
                  return measureFieldBoxesOnSheet(
                    sheet,
                    scale,
                    editor.form,
                    editor.selectedFieldIds,
                    options.viewRotation ?? 0,
                  );
                }}
              />
            )}
          </StudioInspector>
        )}
      </div>

      {persistence.feedback && (
        <div
          className={`pp-studio__feedback pp-studio__feedback--${persistence.feedback.tone}`}
          role="alert"
        >
          <span>{persistence.feedback.text}</span>
          <button type="button" onClick={persistence.dismissFeedback} aria-label={t('common.close')}>
            <PaperProfileIcon name="close" />
          </button>
        </div>
      )}

      <footer className="pp-studio__status" role="status">
        <span data-status="size">{statusSizeLabel(geometry)}</span>
        <span data-status="dots">{`${geometry.output.widthDots} × ${geometry.output.heightDots} dots`}</span>
        <span data-status="dpi">{`${geometry.dpi} DPI`}</span>
        <span
          className="pp-studio__zoom"
          data-status="zoom"
          role="group"
          aria-label={t('page.paperProfiles.zoomControls')}
        >
          {/* The studio's one zoom cluster. Every control is live: the read-out is
              the canvas's own percentage, and a direction that cannot move (at the
              25% / 800% clamp) is disabled with its reason instead of silently
              doing nothing. The canvas header's duplicate cluster is not rendered
              here — PreviewPanel gets `showZoomControls={false}`. */}
          <button
            type="button"
            aria-label={t('page.paperProfiles.zoomOut')}
            aria-keyshortcuts="-"
            disabled={!zoomLimits.canZoomOut}
            title={zoomLimits.canZoomOut ? t('page.paperProfiles.zoomOut') : t('studio.status.zoomOutLimit')}
            onClick={() => getStudioZoomCommands()?.zoomOut()}
          >
            <PaperProfileIcon name="minus" />
          </button>
          <span className="pp-studio__zoom-value" data-status="zoom-value">
            {t('studio.status.zoom').replace('{percent}', String(zoom))}
          </span>
          <button
            type="button"
            aria-label={t('page.paperProfiles.zoomIn')}
            aria-keyshortcuts="+"
            disabled={!zoomLimits.canZoomIn}
            title={zoomLimits.canZoomIn ? t('page.paperProfiles.zoomIn') : t('studio.status.zoomInLimit')}
            onClick={() => getStudioZoomCommands()?.zoomIn()}
          >
            <PaperProfileIcon name="plus" />
          </button>
          <button
            type="button"
            aria-label={t('page.paperProfiles.fitPage')}
            aria-keyshortcuts="Shift+1"
            title={t('page.paperProfiles.fitPage')}
            onClick={() => getStudioZoomCommands()?.fitPage()}
          >
            <PaperProfileIcon name="expand" />
          </button>
          <button
            type="button"
            aria-label={t('studio.status.actualSize')}
            aria-keyshortcuts="0"
            title={t('studio.status.actualSizeHint')}
            onClick={() => getStudioZoomCommands()?.actualSize()}
          >
            <PaperProfileIcon name="ruler" />
          </button>
        </span>
        <button
          type="button"
          className="pp-studio__status-toggle"
          data-status="linked-scale"
          aria-pressed={linkedScale}
          onClick={() => setLinkedScale((value) => !value)}
          title={t('studio.status.linkedScaleHint')}
        >
          {linkedScale ? t('studio.status.linkedScale') : t('studio.status.independentScale')}
        </button>
        <span data-status="selection">
          {selectionCount === 0 ? t('studio.status.selectionNone')
            : selectionCount === 1 ? t('studio.status.selectionOne')
              : t('studio.status.selectionMany').replace('{count}', String(selectionCount))}
        </span>
        <span data-status="policy" title={printScaleSentence}>
          {narrowStatus ? policyLabel : printScaleSentence}
        </span>
        <span className="pp-studio__grow" />
        {geometry.issues.length > 0 && (
          <span className="pp-studio__status-warn" role="alert" title={translate(geometry.issues[0]!.messageKey as never)}>
            {geometry.issues.length === 1
              ? translate(geometry.issues[0]!.messageKey as never)
              : t('studio.status.warnings').replace('{count}', String(geometry.issues.length))}
          </span>
        )}
      </footer>
    </div>
  );
}

/**
 * No selection: the paper itself is the document. Geometry first, then the
 * transform and the output policy that act on it, then identity last (it is
 * rarely the reason someone opened the panel).
 */
function PaperSettings({
  editor, t, geometry, outputPolicy, onOutputPolicyChange, onOpenCalibration, options, setOptions,
  sampleJson, onSampleJsonChange, sampleError,
}: {
  editor: PaperProfileEditor;
  t: Translate;
  geometry: ReturnType<typeof resolveFormGeometry>;
  outputPolicy: PaperOutputPolicy;
  onOutputPolicyChange: (policy: PaperOutputPolicy) => void;
  onOpenCalibration: () => void;
  /** The canvas switches; the snapping group writes to them. */
  options: CanvasOptions;
  setOptions: (patch: Partial<CanvasOptions>) => void;
  sampleJson: string;
  onSampleJsonChange: (value: string) => void;
  sampleError: boolean;
}) {
  const { t: translate } = useLocale();
  const anchorRef = useRef<HTMLDivElement>(null);
  const rotation = editor.form.rotation ?? 0;
  const rotateBy = (degrees: number) => editor.patchForm('rotation', normalizeRotation(rotation + degrees));
  const dotsPerMm = (geometry.dpi / 25.4).toFixed(1);
  return (
    <div className="pp-studio__sections">
      <section className="pp-studio__precision-card" aria-label={t('page.paperProfiles.precision.title')}>
        <div className="pp-studio__precision-head">
          <span className="pp-studio__group-title">{t('page.paperProfiles.precision.title')}</span>
          <span className="pp-studio__precision-feed">{`▲ ${geometry.dpi} DPI`}</span>
        </div>
        <div className="pp-studio__precision-grid">
          <div className="pp-studio__precision-stat">
            <span className="pp-studio__precision-label">{t('page.paperProfiles.precision.sheetSize')}</span>
            <strong className="pp-studio__precision-value">{`${geometry.media.widthMm} × ${geometry.media.heightMm} mm`}</strong>
          </div>
          <div className="pp-studio__precision-stat">
            <span className="pp-studio__precision-label">{t('page.paperProfiles.precision.headDots')}</span>
            <strong className="pp-studio__precision-value">{`${geometry.output.widthDots} × ${geometry.output.heightDots}`}</strong>
          </div>
          <div className="pp-studio__precision-stat">
            <span className="pp-studio__precision-label">{t('page.paperProfiles.precision.safeArea')}</span>
            <strong className="pp-studio__precision-value">{`${Number(geometry.printable.widthMm.toFixed(1))} × ${Number(geometry.printable.heightMm.toFixed(1))} mm`}</strong>
          </div>
          <div className="pp-studio__precision-stat">
            <span className="pp-studio__precision-label">{t('page.paperProfiles.precision.resolution')}</span>
            <strong className="pp-studio__precision-value">{`${dotsPerMm} dots/mm`}</strong>
          </div>
        </div>
        <Button variant="secondary" size="sm" onClick={onOpenCalibration}>
          <PaperProfileIcon name="guides" />
          <span>{t('page.paperProfiles.precision.calibrateNow')}</span>
        </Button>
      </section>
      <DimensionsSection editor={editor} t={t} anchorRef={anchorRef} />
      <MarginsSection editor={editor} t={t} anchorRef={anchorRef} />
      <RepeatGroupSection
        editor={editor}
        sampleJson={sampleJson}
        onSampleJsonChange={onSampleJsonChange}
        sampleError={sampleError}
        t={t}
      />
      <section className="pp-studio__group" aria-label={t('page.paperProfiles.rotation')}>
        <h3 className="pp-studio__group-title">{t('studio.inspector.transform')}</h3>
        <div className="pp-studio__row">
          <Button variant="secondary" size="sm" onClick={() => rotateBy(90)} title={t('page.paperProfiles.rotateClockwise')}>
            <PaperProfileIcon name="rotate-cw" />
          </Button>
          <Button variant="secondary" size="sm" onClick={() => rotateBy(-90)} title={t('page.paperProfiles.rotateCounterClockwise')}>
            <PaperProfileIcon name="rotate-ccw" />
          </Button>
          <Button
            variant="secondary" size="sm" aria-pressed={Boolean(editor.form.flipHorizontal)}
            onClick={() => editor.patchForm('flipHorizontal', !editor.form.flipHorizontal)}
            title={t('page.paperProfiles.flipHorizontal')}
          >
            <PaperProfileIcon name="flip-horizontal" />
          </Button>
          <Button
            variant="secondary" size="sm" aria-pressed={Boolean(editor.form.flipVertical)}
            onClick={() => editor.patchForm('flipVertical', !editor.form.flipVertical)}
            title={t('page.paperProfiles.flipVertical')}
          >
            <PaperProfileIcon name="flip-vertical" />
          </Button>
          <Badge tone={rotation === 0 ? 'neutral' : 'info'}>{`${rotation}°`}</Badge>
        </div>
      </section>
      <section className="pp-studio__group" aria-label={t('studio.inspector.output')}>
        <h3 className="pp-studio__group-title">{t('studio.inspector.output')}</h3>
        <label className="pp-studio__field">
          <Text as="span" size="label" tone="muted">{t('page.paperProfiles.outputPolicy')}</Text>
          <select
            className="pp-studio__select"
            value={outputPolicy}
            onChange={(event) => {
              const next = event.target.value;
              if (isOutputPolicy(next)) onOutputPolicyChange(next);
            }}
          >
            {OUTPUT_POLICIES.map((policy) => (
              <option key={policy} value={policy}>{outputPolicyLabel(translate, policy)}</option>
            ))}
          </select>
        </label>
      </section>
      <section className="pp-studio__group" aria-label={t('studio.inspector.profile')}>
        <h3 className="pp-studio__group-title">{t('studio.inspector.profile')}</h3>
        <label className="pp-studio__field">
          <Text as="span" size="label" tone="muted">{t('page.paperProfiles.profileName')}</Text>
          <Input controlSize="sm" value={editor.form.name} onChange={(event) => editor.patchForm('name', event.target.value)} />
        </label>
        <label className="pp-studio__field">
          <Text as="span" size="label" tone="muted">{t('page.paperProfiles.profileCode')}</Text>
          <Input controlSize="sm" mono value={editor.form.code} onChange={(event) => editor.patchForm('code', event.target.value)} />
        </label>
      </section>
      {/* Canvas-wide behaviour, disclosed rather than stacked: it is not part of
          the paper's identity, but it must be reachable with nothing selected.
          This is its home context, so the switches are open here. */}
      <SnappingControls variant="paper" options={options} onChange={setOptions} t={t} />
    </div>
  );
}
