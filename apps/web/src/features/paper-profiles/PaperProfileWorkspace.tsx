import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from '../../i18n/index.js';
import { CanvasToolbar, type CanvasOptions } from './components/CanvasToolbar.js';
import { DeleteProfileDialog } from './components/DeleteProfileDialog.js';
import { DEFAULT_SNAP_OPTIONS, SNAP_KEYS, loadSnapOptions, saveSnapOptions } from './model/snapping.js';
import { EditorDrawer } from './components/EditorDrawers.js';
import { FullPreviewDialog } from './components/FullPreviewDialog.js';
import { ImportDesignDrawer } from './components/ImportDesignDrawer.js';
import { PreviewPanel } from './components/PreviewPanel.js';
import { QuickStartMediaShelf, type QuickStartMediaPreset } from './components/QuickStartMediaShelf.js';
import { GeometryInspector } from './components/GeometryInspector.js';
import { ProfileFormPanel } from './components/ProfileFormPanel.js';
import { SavedProfilesTable } from './components/SavedProfilesTable.js';
import { useCanvasInteraction } from './hooks/useCanvasInteraction.js';
import { useStudioZoomReadout } from './hooks/useCanvasViewport.js';
import { useImportDesign } from './hooks/useImportDesign.js';
import { usePaperProfileEditor } from './hooks/usePaperProfileEditor.js';
import { usePaperProfilePersistence } from './hooks/usePaperProfilePersistence.js';
import { usePaperProfilePopups } from './hooks/usePaperProfilePopups.js';
import { PaperProfileIcon } from './components/PaperProfileIcon.js';
import { UnsavedChangesDialog } from './components/UnsavedChangesDialog.js';
import type { PaperOutputPolicy, PaperProfile } from './model/types.js';
import { PaperStudio } from './PaperStudio.js';
import { CalibrationSection } from './components/CalibrationSection.js';
import { EditorViewModes, OutputPolicyControl } from './components/EditorViewModes.js';
import { StudioLayersPanel } from './components/StudioLayersPanel.js';
import { StudioShell, type StudioMode } from './components/StudioShell.js';
import { resolveFormGeometry } from './model/labelGeometry.js';
import { statusDotsLabel, statusSizeLabel } from './model/statusLabels.js';
import { countAffectedElements, effectiveScalePercent } from './model/outputPolicy.js';
import { PageLayout } from '../../components/PageLayout.js';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard.js';
import { Button, Inline, useModalFocusTrap } from '../../components/ui/index.js';
import { TransferIcon } from '../../components/TransferIcon.js';

const DEFAULT_CANVAS_OPTIONS: CanvasOptions = {
  verticalGrid: false,
  horizontalGrid: false,
  rulers: false,
  alignmentGuides: false,
  dimensions: true,
  gridSpacingMm: 10,
  viewRotation: 0,
  // Alignment and snapping are on by default, except the grid: a 10 mm grid line
  // is a design aid, not a constraint a label should start with.
  ...DEFAULT_SNAP_OPTIONS,
};

export default function PaperProfileWorkspace() {
  const { t } = useLocale();
  const editor = usePaperProfileEditor();
  const [stage, setStage] = useState<'library' | 'editor'>('library');
  // Design, Live Output and Split are three views of one document: the output
  // renders the exact HTML an HTML transport receives, not a lookalike.
  const [mode, setMode] = useState<StudioMode>('design');
  // Output policy is a view setting (persisting it per profile is a separate
  // workstream). It is resolved by the same model the transports use, so the
  // preview and the diagnostics never disagree about the page.
  const [outputPolicy, setOutputPolicy] = useState<PaperOutputPolicy>('actual');
  // A saved profile's policy seeds the view when a profile is opened. The
  // control itself is view state here: turning the selector must not silently
  // rewrite the document the operator is editing (persisting it per profile is
  // the policy workstream's job).
  useEffect(() => {
    setOutputPolicy(editor.form.outputPolicy ?? 'actual');
    // Only a profile change reseeds the view, never a keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor.state.editingProfileId]);
  // Below 1025 px the rail and inspector are overlay drawers, so they start
  // collapsed: an operator opening the editor must see the sheet first.
  // Both drawers start open (the pre-Studio default the operator already knows);
  // below 1025 px they overlay the canvas and are collapsed by the toggle.
  const drawerStart = useCallback((): boolean => false, []);
  const [railCollapsed, setRailCollapsed] = useState(drawerStart);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(drawerStart);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Calibration and physical acceptance are destinations, not inspector sections.
  const [secondaryPanel, setSecondaryPanel] = useState<'calibration' | 'acceptance' | null>(null);
  const [discardPromptOpen, setDiscardPromptOpen] = useState(false);
  const popups = usePaperProfilePopups(editor.state.editingProfileId);
  const interaction = useCanvasInteraction(editor);
  // Calibration / physical acceptance is a modal destination, not a section in
  // the inspector column. It shares the product's focus-trap primitive so Escape,
  // Tab containment and focus restoration behave like every other dialog; the
  // backdrop close is the outer surface's own handler below.
  const secondaryPanelRef = useRef<HTMLDivElement>(null);
  const closeSecondaryPanel = useCallback(() => setSecondaryPanel(null), []);
  useModalFocusTrap(secondaryPanel !== null, secondaryPanelRef, closeSecondaryPanel);
  const secondaryTitle = secondaryPanel === 'acceptance'
    ? t('studio.inspector.acceptance')
    : t('page.paperProfiles.calibrationTitle');
  // The canvas viewport owns zoom; the status bar reads it through a tiny store so
  // zooming never re-renders the document tree.
  const zoomReadout = useStudioZoomReadout();
  // The snap switches survive a reload: turning guides off must mean off next
  // time too. Missing or unreadable storage simply keeps the defaults.
  const [canvasOptions, setCanvasOptionsState] = useState<CanvasOptions>(
    () => ({ ...DEFAULT_CANVAS_OPTIONS, ...loadSnapOptions() }),
  );
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const showNotice = useCallback((message: string) => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    setNotice(message);
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice(null);
    }, 3000);
  }, []);
  useEffect(() => () => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
  }, []);
  const setCanvasOptions = useCallback((patch: Partial<CanvasOptions>) => {
    setCanvasOptionsState((current) => {
      const next = { ...current, ...patch };
      if (SNAP_KEYS.some((key) => key in patch)) saveSnapOptions(next);
      return next;
    });
  }, []);

  // The numbers the view-mode chrome states: one geometry resolution shared by
  // the status bar, the policy readout and the live output. `editor.form` gets a
  // new object only when a value changes, and the preview memoises on a
  // serialized signature, so every edit re-renders the document immediately.
  const outputGeometry = useMemo(
    () => resolveFormGeometry(editor.form, { outputPolicy }),
    [editor.form, outputPolicy],
  );
  const affectedCount = useMemo(
    () => countAffectedElements(outputGeometry, editor.ux.dynamicFields),
    [outputGeometry, editor.ux.dynamicFields],
  );

  const persistence = usePaperProfilePersistence(editor, {
    saveFailed: t('page.paperProfiles.saveFailed'),
    deleteFailed: t('page.paperProfiles.deleteFailed'),
    exportFailed: t('page.paperProfiles.exportFailed'),
    importFailed: t('page.paperProfiles.importJsonFailed'),
    importedCount: (count) => t('page.paperProfiles.importedCount').replace('{n}', String(count)),
    fixFields: t('page.paperProfiles.fixFields'),
    validationMessage: t,
  });
  const onArtworkFeedback = useCallback((message: string) => {
    persistence.setFeedback({ tone: 'error', text: message });
  }, [persistence.setFeedback]);
  const onImported = useCallback(async (profile: Parameters<typeof editor.startEditing>[0], duplicate: boolean) => {
    persistence.refresh();
    editor.startEditing(profile);
    setCanvasOptions({ viewRotation: 0 });
    setStage('editor');
    popups.closeDrawer();
    showNotice(duplicate ? t('page.paperProfiles.importDuplicate') : t('page.paperProfiles.importSuccess'));
  }, [editor.startEditing, persistence.refresh, popups.closeDrawer, setCanvasOptions, showNotice, t]);
  const importDesign = useImportDesign(
    editor.state.editingProfileId,
    {
      invalidType: t('page.paperProfiles.importInvalidFileType'),
      tooLarge: t('page.paperProfiles.importFileTooLarge'),
      analyzeFailed: t('page.paperProfiles.importError'),
      importFailed: t('page.paperProfiles.importError'),
      artworkLoadFailed: t('page.paperProfiles.artworkLoadFailed'),
    },
    onImported,
    onArtworkFeedback,
  );
  const mainSheetRef = useRef<HTMLDivElement>(null);
  const hasUnsavedChanges = editor.state.saveStatus === 'dirty' || editor.state.saveStatus === 'error';
  // The shell owns the prompt (native beforeunload + the shared navigation
  // dialog); this page only states its dirty predicate. `saving` is progress,
  // not a loss, so it is not dirty. The page keeps its own discard dialog for
  // Close / back-to-library below.
  useUnsavedChangesGuard(hasUnsavedChanges);

  // Figma shortcuts. Text inputs keep their own native undo.
  useEffect(() => {
    if (stage !== 'editor') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) editor.undo();
      else if ((key === 'z' && event.shiftKey) || key === 'y') editor.redo();
      else if (key === 'd' && editor.state.selectedFieldId) editor.duplicateField(editor.state.selectedFieldId);
      else if (key === 'c' && editor.state.selectedFieldId) editor.copySelection();
      else if (key === 'v') editor.pasteFields();
      else if (key === 'l' && event.shiftKey && editor.state.selectedFieldId) editor.toggleLock(editor.state.selectedFieldId);
      else if ((key === ']' || key === '[') && editor.state.selectedFieldId) editor.reorderFields(editor.state.selectedFieldId, key === ']' ? 'front' : 'back');
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, editor.undo, editor.redo, editor.duplicateField, editor.copySelection, editor.pasteFields, editor.toggleLock, editor.reorderFields, editor.state.selectedFieldId]);

  const openCreate = useCallback(() => {
    editor.resetEditor();
    setCanvasOptions({ viewRotation: 0 });
    setStage('editor');
  }, [editor.resetEditor, setCanvasOptions]);
  const openCreateWithPreset = useCallback((preset: QuickStartMediaPreset) => {
    editor.resetEditor();
    editor.applyPreset({
      widthMm: preset.widthMm,
      heightMm: preset.heightMm,
      dpi: preset.dpi,
    });
    editor.patchForm('gapMm', preset.gapMm);
    editor.patchForm('orientation', preset.orientation);
    editor.patchForm('marginTopMm', preset.marginTopMm);
    editor.patchForm('marginRightMm', preset.marginRightMm);
    editor.patchForm('marginBottomMm', preset.marginBottomMm);
    editor.patchForm('marginLeftMm', preset.marginLeftMm);
    editor.patchForm('name', t(preset.nameKey));
    setCanvasOptions({ viewRotation: 0 });
    setStage('editor');
  }, [editor.resetEditor, editor.applyPreset, editor.patchForm, setCanvasOptions, t]);
  const openProfile = useCallback((profile: PaperProfile) => {
    editor.startEditing(profile);
    setCanvasOptions({ viewRotation: 0 });
    setStage('editor');
  }, [editor.startEditing, setCanvasOptions]);
  const returnToLibrary = useCallback(() => {
    if (hasUnsavedChanges) {
      setDiscardPromptOpen(true);
      return;
    }
    popups.closeDrawer();
    editor.resetEditor();
    setStage('library');
  }, [editor.resetEditor, hasUnsavedChanges, popups.closeDrawer]);
  const discardAndReturn = useCallback(() => {
    setDiscardPromptOpen(false);
    popups.closeDrawer();
    editor.resetEditor();
    setStage('library');
  }, [editor.resetEditor, popups.closeDrawer]);
  const finishSave = useCallback(() => {
    editor.resetEditor();
    popups.closeDrawer();
    setStage('library');
  }, [editor.resetEditor, popups.closeDrawer]);

  return (
    <PageLayout
      className="paper-profiles-page"
      width="full"
      title={stage === 'library' ? t('page.paperProfiles.title') : undefined}
      description={stage === 'library' ? t('page.paperProfiles.libraryDescription') : undefined}
      actions={
        stage === 'library' ? (
          <Inline gap="sm">
            <Button
              variant="secondary"
              onClick={() => {
                const input = document.getElementById('pp-import-json-input') as HTMLInputElement | null;
                input?.click();
              }}
            >
              <TransferIcon action="import" /> {t('page.paperProfiles.importJsonProfile')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => persistence.exportAll()}
              disabled={persistence.profiles.length === 0}
            >
              <TransferIcon action="export" /> {t('page.paperProfiles.exportAllProfiles')}
            </Button>
            <Button onClick={openCreate}>
              <PaperProfileIcon name="plus" /> {t('page.paperProfiles.createProfile')}
            </Button>
          </Inline>
        ) : undefined
      }
      contentPadding={stage === 'editor' ? 'none' : 'default'}
    >
      {notice && <div className="pp-sticky-note" role="status"><PaperProfileIcon name="info" />{notice}</div>}
      {stage === 'library' && (
        <>
          <QuickStartMediaShelf onSelectPreset={openCreateWithPreset} t={t} />
          <SavedProfilesTable onEdit={openProfile} onCreate={openCreate} persistence={persistence} t={t} />
        </>
      )}
      {stage === 'editor' && (
        <PaperStudio
          editor={editor}
          persistence={persistence}
          popups={popups}
          interaction={interaction}
          options={canvasOptions}
          setOptions={setCanvasOptions}
          sheetRef={mainSheetRef}
          artwork={importDesign.currentArtwork}
          outputPolicy={outputPolicy}
          onOutputPolicyChange={setOutputPolicy}
          onBack={returnToLibrary}
          onSaved={finishSave}
          onOpenCalibration={() => setSecondaryPanel('calibration')}
          onOpenAcceptance={() => setSecondaryPanel('acceptance')}
          onNotice={showNotice}
          t={t}
        />
      )}
      {stage === 'editor' && secondaryPanel && (
        <div
          className="pp-studio-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={secondaryTitle}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeSecondaryPanel();
          }}
        >
          <div ref={secondaryPanelRef} className="pp-studio-dialog__panel" tabIndex={-1}>
            <div className="pp-studio-dialog__head">
              <span>{secondaryTitle}</span>
              <button type="button" onClick={closeSecondaryPanel} aria-label={t('common.close')}>
                <PaperProfileIcon name="close" />
              </button>
            </div>
            <div className="pp-studio-dialog__body">
              <CalibrationSection profiles={persistence.profiles} defaultProfileId={editor.state.editingProfileId} anchorRef={mainSheetRef} t={t} />
            </div>
          </div>
        </div>
      )}
      {popups.fullPreviewOpen && (
        <FullPreviewDialog editor={editor} popups={popups} interaction={interaction}
          options={canvasOptions} setOptions={setCanvasOptions}
          artwork={importDesign.currentArtwork} onNotice={showNotice} t={t} />
      )}
      {(popups.drawer === 'fields' || popups.drawer === 'appearance') && (
        <EditorDrawer editor={editor} popups={popups} t={t} />
      )}
      {popups.drawer === 'import' && (
        <ImportDesignDrawer controller={importDesign} popups={popups} t={t} />
      )}
      <DeleteProfileDialog persistence={persistence} t={t} />
      <UnsavedChangesDialog open={discardPromptOpen} profileCode={editor.form.code || t('page.paperProfiles.newProfile')}
        onContinue={() => setDiscardPromptOpen(false)} onDiscard={discardAndReturn} t={t} />
    </PageLayout>
  );
}


/** Sample values so the print preview shows content rather than placeholders. */
function sampleValues(fields: { key: string; defaultValue: string; label: string; id: string }[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of fields) {
    const key = field.key.trim();
    if (!key) continue;
    values[key] = field.defaultValue || field.label || key;
  }
  return values;
}

/** The physical facts the status bar states, resolved through the shared model. */
function statusFor(
  editor: ReturnType<typeof usePaperProfileEditor>,
  t: (key: never) => string,
  outputPolicy: PaperOutputPolicy,
  zoomPercent = 100,
) {
  const geometry = resolveFormGeometry(editor.form, { outputPolicy });
  const selected = editor.state.selectedFieldId;
  return {
    sizeLabel: statusSizeLabel(geometry),
    dpiLabel: statusDotsLabel(geometry),
    zoomLabel: `${zoomPercent}%`,
    selectionLabel: selected
      ? t('studio.status.selectionOne' as never)
      : t('studio.status.selectionNone' as never),
    warnings: geometry.issues.map((issue) => t(issue.messageKey as never)),
  };
}

export { CanvasToolbar };
