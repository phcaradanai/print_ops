import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale } from '../../i18n/index.js';
import { CanvasToolbar, type CanvasOptions } from './components/CanvasToolbar.js';
import { DeleteProfileDialog } from './components/DeleteProfileDialog.js';
import { EditorDrawer } from './components/EditorDrawers.js';
import { FullPreviewDialog } from './components/FullPreviewDialog.js';
import { ImportDesignDrawer } from './components/ImportDesignDrawer.js';
import { PaperProfilePageHeader } from './components/PaperProfilePageHeader.js';
import { PreviewPanel } from './components/PreviewPanel.js';
import { ProfileFormPanel } from './components/ProfileFormPanel.js';
import { SavedProfilesTable } from './components/SavedProfilesTable.js';
import { useCanvasInteraction } from './hooks/useCanvasInteraction.js';
import { useImportDesign } from './hooks/useImportDesign.js';
import { usePaperProfileEditor } from './hooks/usePaperProfileEditor.js';
import { usePaperProfilePersistence } from './hooks/usePaperProfilePersistence.js';
import { usePaperProfilePopups } from './hooks/usePaperProfilePopups.js';
import { PaperProfileIcon } from './components/PaperProfileIcon.js';
import { UnsavedChangesDialog } from './components/UnsavedChangesDialog.js';
import type { PaperProfile } from './model/types.js';
import { PrintPreview } from './components/PrintPreview.js';
import { StudioLayersPanel } from './components/StudioLayersPanel.js';
import { StudioShell, type StudioMode } from './components/StudioShell.js';
import { resolveFormGeometry } from './model/labelGeometry.js';
import { PageLayout } from '../../components/PageLayout.js';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard.js';
import { Button, Inline } from '../../components/ui/index.js';
import { TransferIcon } from '../../components/TransferIcon.js';

const DEFAULT_CANVAS_OPTIONS: CanvasOptions = {
  verticalGrid: false,
  horizontalGrid: false,
  rulers: false,
  alignmentGuides: false,
  dimensions: true,
  gridSpacingMm: 10,
};

export default function PaperProfileWorkspace() {
  const { t } = useLocale();
  const editor = usePaperProfileEditor();
  const [stage, setStage] = useState<'library' | 'editor'>('library');
  // Design and Print Preview are two views of one document: the preview renders
  // the exact HTML an HTML transport receives, not a lookalike.
  const [mode, setMode] = useState<StudioMode>('design');
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [discardPromptOpen, setDiscardPromptOpen] = useState(false);
  const popups = usePaperProfilePopups(editor.state.editingProfileId);
  const interaction = useCanvasInteraction(editor);
  const [canvasOptions, setCanvasOptionsState] = useState(DEFAULT_CANVAS_OPTIONS);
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
    setCanvasOptionsState((current) => ({ ...current, ...patch }));
  }, []);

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
    setStage('editor');
    popups.closeDrawer();
    showNotice(duplicate ? t('page.paperProfiles.importDuplicate') : t('page.paperProfiles.importSuccess'));
  }, [editor.startEditing, persistence.refresh, popups.closeDrawer, showNotice, t]);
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
    setStage('editor');
  }, [editor.resetEditor]);
  const openProfile = useCallback((profile: PaperProfile) => {
    editor.startEditing(profile);
    setStage('editor');
  }, [editor.startEditing]);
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
      header={
        stage === 'editor' ? (
          <PaperProfilePageHeader
            editor={editor}
            popups={popups}
            stage={stage}
            onCreate={openCreate}
            onBack={returnToLibrary}
            t={t}
          />
        ) : undefined
      }
    >
      {notice && <div className="pp-sticky-note" role="status"><PaperProfileIcon name="info" />{notice}</div>}
      {stage === 'library' ? (
        <SavedProfilesTable onEdit={openProfile} onCreate={openCreate} persistence={persistence} t={t} />
      ) : (
        // Two panes, one task: the form and the canvas edit the same profile
        // and both are primary work, so this stays in `children` rather than
        // moving the canvas into PageLayout's `detail` slot.
        // See docs/frontend/LAYOUT_COMPONENT_STANDARD.md.
        <StudioShell
          mode={mode}
          onModeChange={setMode}
          railCollapsed={railCollapsed}
          inspectorCollapsed={inspectorCollapsed}
          onToggleRail={() => setRailCollapsed((value) => !value)}
          onToggleInspector={() => setInspectorCollapsed((value) => !value)}
          isFullscreen={isFullscreen}
          onToggleFullscreen={() => setIsFullscreen((value) => !value)}
          title={
            <Inline gap="sm" align="center">
              <span className="pp-studio-title">{editor.form.name || t('page.paperProfiles.newProfile')}</span>
              <span className="pp-studio-subtitle">
                {editor.form.widthMm} × {editor.form.heightMm} mm · {editor.form.dpi} DPI
              </span>
            </Inline>
          }
          layers={
            <StudioLayersPanel
              layers={editor.ux.dynamicFields.map((field) => ({
                id: field.id,
                name: field.label || field.key || field.id,
                type: field.type,
                selected: editor.state.selectedFieldId === field.id,
                ...(field.locked ? { locked: true } : {}),
              }))}
              onSelect={(id) => editor.selectField(id)}
              onToggleLocked={(id) => editor.toggleLock(id)}
              emptyLabel={t('studio.layers.empty' as never)}
            />
          }
          canvas={mode === 'design' ? (
            <PreviewPanel editor={editor} popups={popups} interaction={interaction}
              options={canvasOptions} setOptions={setCanvasOptions} sheetRef={mainSheetRef}
              artwork={importDesign.currentArtwork} t={t} />
          ) : (
            <PrintPreview form={editor.form} fields={editor.ux.dynamicFields}
              values={sampleValues(editor.ux.dynamicFields)} />
          )}
          inspector={
            <ProfileFormPanel editor={editor} persistence={persistence} popups={popups} t={t}
              onNotice={showNotice} onSaved={finishSave} onCancel={returnToLibrary} profiles={persistence.profiles} />
          }
          status={statusFor(editor, t)}
        />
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
) {
  const geometry = resolveFormGeometry(editor.form);
  const selected = editor.state.selectedFieldId;
  return {
    sizeLabel: `${Number(geometry.output.widthMm.toFixed(1))} × ${Number(geometry.output.heightMm.toFixed(1))} mm`,
    dpiLabel: `${geometry.dpi} DPI · ${geometry.output.widthDots} × ${geometry.output.heightDots}`,
    zoomLabel: '100%',
    selectionLabel: selected
      ? t('studio.status.selectionOne' as never)
      : t('studio.status.selectionNone' as never),
    warnings: geometry.issues.map((issue) => t(issue.messageKey as never)),
  };
}

export { CanvasToolbar };
