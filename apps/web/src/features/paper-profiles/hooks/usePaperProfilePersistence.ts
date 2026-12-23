import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../../api/errors.js';
import { useApiAction } from '../../../hooks/useApiAction.js';
import { useApiResource } from '../../../hooks/useApiResource.js';
import { exportJsonFile } from '../../../tauri.js';
import {
  createPaperProfile,
  deletePaperProfile,
  importPaperProfiles,
  listPaperProfiles,
  updatePaperProfile,
} from '../api/paperProfilesApi.js';
import { resolvePaperProfileCode } from '../model/profileCode.js';
import {
  buildPaperProfileSaveValidation,
  collectPaperProfileSaveIssues,
  type PaperProfileSaveValidation,
} from '../model/saveValidation.js';
import { buildPaperProfileSavePayload, stringifyProfiles } from '../model/serialization.js';
import { formatMessage } from '../model/validation.js';
import type { PaperProfile } from '../model/types.js';
import type { PaperProfileEditor } from './usePaperProfileEditor.js';

export interface PersistenceMessages {
  saveFailed: string;
  deleteFailed: string;
  exportFailed: string;
  importFailed: string;
  importedCount: (count: number) => string;
  /** One-line summary shown when a save is blocked by validation. */
  fixFields: string;
  validationMessage: (key: string) => string;
}

export function usePaperProfilePersistence(
  editor: PaperProfileEditor,
  messages: PersistenceMessages,
) {
  const fetchProfiles = useCallback(listPaperProfiles, []);
  const profilesResource = useApiResource(fetchProfiles);
  const profiles = profilesResource.data ?? [];
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [pendingDeleteProfile, setPendingDeleteProfile] = useState<PaperProfile | null>(null);
  const deleteReturnFocusRef = useRef<HTMLElement | null>(null);
  /**
   * Last blocked save, shaped for the editor: one message per field, plus the
   * control to focus. `null` means the form currently has nothing to complain
   * about (never saved, or saved successfully).
   */
  const [saveValidation, setSaveValidation] = useState<PaperProfileSaveValidation | null>(null);
  const saveAttemptRef = useRef(0);
  const clearSaveValidation = useCallback(() => setSaveValidation(null), []);

  const saveAction = useApiAction(async () => {
    const form = editor.form;
    // A blank code becomes an ASCII slug of the name; validation above has
    // already blocked the save when not even that is possible.
    const code = resolvePaperProfileCode(form.code, form.name) ?? form.code;
    const payload = buildPaperProfileSavePayload(form, editor.ux.dynamicFields, code);
    return editor.state.editingProfileId
      ? updatePaperProfile(editor.state.editingProfileId, payload)
      : createPaperProfile(payload);
  });
  const deleteAction = useApiAction(deletePaperProfile);

  const save = useCallback(async () => {
    if (saveAction.pending) return false;
    const issues = collectPaperProfileSaveIssues(editor.form, editor.ux.dynamicFields);
    if (issues.length > 0) {
      // Keep the form exactly as entered: mark the offending controls, ask for
      // a retry in one short line, and let the caller focus the first field.
      const attempt = saveAttemptRef.current + 1;
      saveAttemptRef.current = attempt;
      setSaveValidation(buildPaperProfileSaveValidation(
        issues,
        (issue) => formatMessage(messages.validationMessage(issue.messageKey), issue.params ?? {}),
        attempt,
      ));
      editor.saveFailed(messages.fixFields);
      return false;
    }
    setSaveValidation(null);
    editor.saveStarted();
    const profile = await saveAction.run();
    const err = saveAction.getError();
    if (err) {
      // The studio shows persistence failures through the shared feedback banner;
      // a rejected save without its reason leaves the operator with no next step.
      setFeedback({ tone: 'error', text: errorMessage(err, messages.saveFailed) });
      editor.saveFailed(errorMessage(err, messages.saveFailed));
      return false;
    }
    editor.saveSucceeded(profile?.id);
    profilesResource.refresh();
    return true;
  }, [editor, messages.fixFields, messages.saveFailed, messages.validationMessage, profilesResource, saveAction]);

  // A different profile, a fresh editor ("New profile"), or a form that has
  // since saved successfully has different problems: never carry the previous
  // blocked save's highlights across. "error" and "dirty" keep them on purpose,
  // so the operator can still see what a failed save complained about.
  const editingProfileId = editor.state.editingProfileId;
  const saveStatus = editor.state.saveStatus;
  useEffect(() => {
    if (saveStatus === 'idle' || saveStatus === 'saved') setSaveValidation(null);
  }, [editingProfileId, saveStatus]);

  const requestDelete = useCallback((profile: PaperProfile, returnFocus?: HTMLElement | null) => {
    deleteReturnFocusRef.current = returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setPendingDeleteProfile(profile);
  }, []);
  const cancelDelete = useCallback(() => {
    if (deleteAction.pending) return;
    setPendingDeleteProfile(null);
    requestAnimationFrame(() => deleteReturnFocusRef.current?.focus());
  }, [deleteAction.pending]);
  const confirmDelete = useCallback(async () => {
    const profile = pendingDeleteProfile;
    if (!profile || deleteAction.pending) return;
    const result = await deleteAction.run(profile.id);
    const err = deleteAction.getError();
    if (err) {
      setFeedback({ tone: 'error', text: errorMessage(err, messages.deleteFailed) });
      setPendingDeleteProfile(null);
      requestAnimationFrame(() => deleteReturnFocusRef.current?.focus());
      return;
    }
    void result;
    setPendingDeleteProfile(null);
    if (editor.state.editingProfileId === profile.id) editor.resetEditor();
    profilesResource.refresh();
    requestAnimationFrame(() => deleteReturnFocusRef.current?.focus());
  }, [deleteAction, editor, messages.deleteFailed, pendingDeleteProfile, profilesResource]);

  const exportProfiles = useCallback(async (selected: PaperProfile[], fileName: string) => {
    if (selected.length === 0) return;
    const workspacePath = localStorage.getItem('printops-workspace-path') ?? '';
    const result = await exportJsonFile(fileName, stringifyProfiles(selected), workspacePath || undefined);
    if (!result.cancelled && !result.success) {
      setFeedback({ tone: 'error', text: result.message || messages.exportFailed });
    }
  }, [messages.exportFailed]);
  const importJson = useCallback(async (file: File) => {
    try {
      const result = await importPaperProfiles(JSON.parse(await file.text()));
      profilesResource.refresh();
      setFeedback({ tone: 'success', text: messages.importedCount(result.count) });
    } catch (err: unknown) {
      setFeedback({ tone: 'error', text: errorMessage(err, messages.importFailed) });
    }
  }, [messages, profilesResource]);

  return {
    profilesResource,
    profiles,
    feedback,
    dismissFeedback: () => setFeedback(null),
    setFeedback,
    save,
    savePending: saveAction.pending,
    saveValidation,
    clearSaveValidation,
    pendingDeleteProfile,
    deletePending: deleteAction.pending,
    requestDelete,
    cancelDelete,
    confirmDelete,
    exportProfile: (profile: PaperProfile) => exportProfiles([profile], `paper-profile-${profile.code}.json`),
    exportAll: () => exportProfiles(profiles, 'paper-profiles-export.json'),
    importJson,
    refresh: profilesResource.refresh,
  };
}

export type PaperProfilePersistence = ReturnType<typeof usePaperProfilePersistence>;
