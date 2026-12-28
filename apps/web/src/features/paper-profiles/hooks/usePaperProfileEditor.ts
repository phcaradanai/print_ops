import { DEFAULT_STATIC_BOX_MM } from '@printerops/shared';
import { copyFieldsToClipboard, readFieldsFromClipboard } from '../model/clipboard.js';
import { useCallback, useMemo, useReducer, useRef } from 'react';
import {
  DEFAULT_BARCODE_HEIGHT_MM,
  DEFAULT_BARCODE_WIDTH_MM,
  DEFAULT_FORM,
  DEFAULT_QR_SIZE_MM,
  DEFAULT_UX,
} from '../model/defaults.js';
import {
  centerFieldAnchorHorizontal,
  centerFieldAnchorVertical,
} from '../model/fieldGeometry.js';
import { clampGroupDelta, getDesignPaperGeometry, mapPrintablePointToVisual, nudgePrintablePoint } from '../model/geometry.js';
import { isUsableFieldAnchor, rebaseAnchorAfterMove } from '../model/fieldPlacement.js';
import { snapFootprintForBoxes, snapPoint, type SnapOptions } from '../model/snapping.js';
import type { PlacementRectMm } from '../model/fieldPlacement.js';
import type { FieldMove } from '../model/align.js';
import type { DynamicField, DynamicFieldType, FieldAnchor, PaperForm, PaperProfile, PaperProfileRepeatGroup, PaperProfileUx } from '../model/types.js';
import { editorReducer } from '../state/editorReducer.js';
import { createEditorState, type SectionKey } from '../state/editorState.js';
import { selectSelectedField } from '../state/selectors.js';

/**
 * The snapping configuration the keyboard nudge reads.
 *
 * Pointer drags call `snapPoint` themselves (they own the footprint they
 * measured at drag start); a keyboard nudge has no pointer and no sheet rect, so
 * the canvas registers this small runtime instead of the hook reaching into the
 * DOM. Absent means "no snapping is configured yet", and the nudge stays exact.
 */
export interface EditorSnapRuntime {
  options: Partial<SnapOptions> | undefined;
  /** Every field's measured footprint on the design canvas, mm from the printable origin. */
  measure: () => { id: string; rect: PlacementRectMm }[];
  paper: PlacementRectMm;
  printable: PlacementRectMm;
  gridMm: number;
}

function fieldId() {
  return Math.random().toString(36).slice(2, 10);
}

/**
 * Scroll the actual application scroll owner back to the editor after selecting
 * a saved profile. The app shell owns scrolling; `window.scrollTo()` alone does
 * not move `.app-main` in the desktop layout.
 */
export function scrollPaperProfileEditorIntoView(): void {
  const shell = document.querySelector<HTMLElement>('.app-main');
  if (shell && typeof shell.scrollTo === 'function') {
    shell.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function usePaperProfileEditor() {
  const [state, dispatch] = useReducer(editorReducer, undefined, createEditorState);
  // Registered by the canvas; see EditorSnapRuntime. A ref, not state, because
  // moving the pointer must never re-render the document.
  const snapRuntimeRef = useRef<EditorSnapRuntime | null>(null);
  const setSnapRuntime = useCallback((runtime: EditorSnapRuntime | null) => {
    snapRuntimeRef.current = runtime;
  }, []);

  /**
   * A manual move re-captures an anchored field's anchor.
   *
   * The stored anchor describes a fixed relationship to a corner of the paper
   * or cell, so dragging, nudging, aligning or typing a new X/Y and leaving the
   * anchor untouched lets the next resize pull the field back to the old corner.
   * Every move path therefore folds the re-captured anchor into its own patch —
   * one edit, one undo step — and uses the box the canvas measured when it is
   * mounted.
   */
  const anchorPatchForMove = useCallback((field: DynamicField, nextXMm: number, nextYMm: number): Partial<DynamicField> => {
    if (!isUsableFieldAnchor(field.anchor)) return {};
    const geometry = getDesignPaperGeometry(state.form);
    const before = mapPrintablePointToVisual(field.xMm, field.yMm, geometry);
    const measured = snapRuntimeRef.current?.measure?.() ?? [];
    const footprintMm = measured.find((entry) => entry.id === field.id)?.rect
      ?? { xMm: before.xMm, yMm: before.yMm, widthMm: 0, heightMm: 0 };
    return {
      anchor: rebaseAnchorAfterMove({
        anchor: field.anchor,
        footprintMm,
        anchorVisualBefore: before,
        anchorVisualAfter: mapPrintablePointToVisual(nextXMm, nextYMm, geometry),
        form: state.form,
      }),
    };
  }, [state.form, state.ux.dynamicFields]);

  const patchForm = useCallback(<K extends keyof PaperForm>(key: K, value: PaperForm[K]) => {
    dispatch({ type: 'PATCH_FORM', patch: { [key]: value } });
  }, []);
  const patchUx = useCallback(<K extends keyof Omit<PaperProfileUx, 'dynamicFields'>>(
    key: K,
    value: PaperProfileUx[K],
  ) => {
    // UX presentation preferences are deliberately preview-local: they are not
    // part of the profile payload and therefore do not make the editor dirty.
    dispatch({ type: 'PATCH_UX', patch: { [key]: value } });
  }, []);
  const addField = useCallback((presetType?: DynamicFieldType) => {
    if (!presetType) {
      const field: DynamicField = {
        id: fieldId(),
        key: '',
        label: '',
        defaultValue: '',
        type: 'text',
        xMm: 5,
        yMm: 5,
        fontSize: state.ux.fontSize,
        bold: state.ux.fontWeight === 'bold',
        color: state.ux.fontColor,
        align: 'left',
      };
      dispatch({ type: 'ADD_FIELD', field });
      return field;
    }

    const geometry = getDesignPaperGeometry(state.form);
    const stagger = (state.ux.dynamicFields.length % 5) * 3;
    const xMm = Math.min(Math.max(2, 4 + stagger), Math.max(2, geometry.printableWidthMm - 16));
    const yMm = Math.min(Math.max(2, 4 + stagger), Math.max(2, geometry.printableHeightMm - 10));
    const usedKeys = new Set(state.ux.dynamicFields.map((f) => f.key));
    const baseKeyMap: Record<DynamicFieldType, string> = {
      text: 'text',
      barcode: 'barcode',
      qrcode: 'qr',
      date: 'date',
      number: 'qty',
      shape: 'frame',
      image: 'logo',
    };
    const prefix = baseKeyMap[presetType];
    let counter = state.ux.dynamicFields.filter((f) => f.type === presetType).length + 1;
    while (usedKeys.has(`${prefix}_${counter}`)) counter += 1;

    const typeDefaults: Record<DynamicFieldType, Partial<DynamicField>> = {
      text: { label: `Text ${counter}`, defaultValue: 'Sample text' },
      barcode: {
        label: `Barcode ${counter}`,
        defaultValue: 'SPEC-2026-001',
        barcodeSymbology: 'code128',
        barcodeWidthMm: DEFAULT_BARCODE_WIDTH_MM,
        barcodeHeightMm: DEFAULT_BARCODE_HEIGHT_MM,
        fontSize: 9,
      },
      qrcode: {
        label: `QR ${counter}`,
        defaultValue: 'https://printops.local/item/1',
        qrSizeMm: DEFAULT_QR_SIZE_MM,
        fontSize: 9,
      },
      date: { label: `Date ${counter}`, defaultValue: '2026-12-28', dateFormat: 'DD/MM/BBBB', fontSize: 10 },
      number: { label: `Qty ${counter}`, defaultValue: '12', decimals: 0, fontSize: 11 },
      shape: {
        label: `Frame ${counter}`,
        defaultValue: '',
        boxWidthMm: DEFAULT_STATIC_BOX_MM.widthMm,
        boxHeightMm: DEFAULT_STATIC_BOX_MM.heightMm,
        borderMm: DEFAULT_STATIC_BOX_MM.borderMm,
      },
      image: {
        label: `Image ${counter}`,
        defaultValue: '',
        boxWidthMm: DEFAULT_STATIC_BOX_MM.widthMm,
        boxHeightMm: DEFAULT_STATIC_BOX_MM.heightMm,
      },
    };

    const field: DynamicField = {
      id: fieldId(),
      key: `${prefix}_${counter}`,
      label: '',
      defaultValue: '',
      type: presetType,
      xMm,
      yMm,
      fontSize: state.ux.fontSize,
      bold: state.ux.fontWeight === 'bold',
      color: state.ux.fontColor,
      align: 'left',
      ...typeDefaults[presetType],
    };
    dispatch({ type: 'ADD_FIELD', field });
    return field;
  }, [state.form, state.ux.dynamicFields, state.ux.fontColor, state.ux.fontSize, state.ux.fontWeight]);
  const updateField = useCallback((id: string, patch: Partial<DynamicField>) => {
    // A typed X/Y (or any explicit move) wins over the anchor: keep the
    // relationship the field ends up in, so a later resize cannot undo the edit.
    const field = state.ux.dynamicFields.find((candidate) => candidate.id === id);
    const anchoredPatch = field && patch.anchor === undefined && ('xMm' in patch || 'yMm' in patch)
      ? anchorPatchForMove(field, patch.xMm ?? field.xMm, patch.yMm ?? field.yMm)
      : {};
    dispatch({ type: 'UPDATE_FIELD', id, patch: { ...patch, ...anchoredPatch } });
  }, [anchorPatchForMove, state.ux.dynamicFields]);
  const deleteField = useCallback((id: string) => dispatch({ type: 'DELETE_FIELD', id }), []);
  /** The field plus the rest of the selection when it is part of one. */
  const groupOf = useCallback((id: string) => (
    state.selectedFieldIds.includes(id) ? state.selectedFieldIds : [id]
  ), [state.selectedFieldIds]);
  /** Copies of the field (or its whole selection) 2 mm down-right, selected — like Figma's Ctrl/Cmd+D. */
  const duplicateField = useCallback((id: string) => {
    const geometry = getDesignPaperGeometry(state.form);
    const ids = groupOf(id);
    const fields = state.ux.dynamicFields.filter((candidate) => ids.includes(candidate.id));
    dispatch({ type: 'ADD_FIELDS', fields: fields.map((field) => ({
      ...field,
      id: fieldId(),
      key: field.key ? `${field.key}_copy` : '',
      ...nudgePrintablePoint(field.xMm, field.yMm, 2, 2, geometry),
    })) });
  }, [groupOf, state.form, state.ux.dynamicFields]);
  const deleteFields = useCallback((ids: string[]) => dispatch({ type: 'DELETE_FIELDS', ids }), []);
  const setSelection = useCallback((ids: string[]) => dispatch({ type: 'SET_SELECTION', ids }), []);
  const toggleFieldSelection = useCallback((id: string) => dispatch({ type: 'TOGGLE_FIELD_SELECTION', id }), []);
  const updateFields = useCallback((patches: { id: string; patch: Partial<DynamicField> }[]) => {
    dispatch({ type: 'UPDATE_FIELDS', patches });
  }, []);
  /** Moves each field by its own visual delta (align/distribute) as one undo step. */
  const moveFields = useCallback((moves: FieldMove[]) => {
    const geometry = getDesignPaperGeometry(state.form);
    const patches = moves.flatMap((move) => {
      const field = state.ux.dynamicFields.find((candidate) => candidate.id === move.id);
      if (!field || field.locked || (Math.abs(move.dxMm) < 0.05 && Math.abs(move.dyMm) < 0.05)) return [];
      const next = nudgePrintablePoint(field.xMm, field.yMm, move.dxMm, move.dyMm, geometry);
      return [{
        id: move.id,
        patch: { ...next, ...anchorPatchForMove(field, next.xMm, next.yMm) },
      }];
    });
    if (patches.length === 0) return;
    dispatch({ type: 'UPDATE_FIELDS', patches });
    dispatch({ type: 'BREAK_HISTORY' });
  }, [anchorPatchForMove, state.form, state.ux.dynamicFields]);
  /** Locks or unlocks the field (or its selection): locked fields can't be moved or resized. */
  const toggleLock = useCallback((id: string) => {
    const ids = groupOf(id);
    const lock = !state.ux.dynamicFields.find((field) => field.id === id)?.locked;
    dispatch({ type: 'UPDATE_FIELDS', patches: ids.map((fid) => ({ id: fid, patch: { locked: lock || undefined } })) });
    dispatch({ type: 'BREAK_HISTORY' });
  }, [groupOf, state.ux.dynamicFields]);
  /** Brings the field (or its selection) to the front or sends it to the back. */
  const reorderFields = useCallback((id: string, to: 'front' | 'back') => {
    dispatch({ type: 'REORDER_FIELDS', ids: groupOf(id), to });
  }, [groupOf]);
  const copySelection = useCallback(() => {
    copyFieldsToClipboard(state.ux.dynamicFields.filter((field) => state.selectedFieldIds.includes(field.id)));
  }, [state.selectedFieldIds, state.ux.dynamicFields]);
  /** Pastes fields copied from any profile, 2 mm down-right with fresh ids; keys kept so they bind to the same data. */
  const pasteFields = useCallback(() => {
    const fields = readFieldsFromClipboard();
    const geometry = getDesignPaperGeometry(state.form);
    dispatch({ type: 'ADD_FIELDS', fields: fields.map((field) => ({
      ...field,
      id: fieldId(),
      ...nudgePrintablePoint(field.xMm, field.yMm, 2, 2, geometry),
    })) });
  }, [state.form]);
  const undo = useCallback(() => dispatch({ type: 'UNDO' }), []);
  const redo = useCallback(() => dispatch({ type: 'REDO' }), []);
  const breakHistory = useCallback(() => dispatch({ type: 'BREAK_HISTORY' }), []);
  const selectField = useCallback((id: string | null) => dispatch({ type: 'SELECT_FIELD', id }), []);
  const setSection = useCallback((section: SectionKey, open: boolean) => {
    dispatch({ type: 'SET_SECTION', section, open });
  }, []);
  const setAllSections = useCallback((open: boolean) => dispatch({ type: 'SET_SECTIONS', open }), []);
  const applyPreset = useCallback((preset: { widthMm: number; heightMm: number; dpi: number }) => {
    dispatch({ type: 'APPLY_PRESET', ...preset });
  }, []);
  /**
   * The multi-column printing switch. `columns` is only used when switching ON
   * a block that has no tiling yet; every existing number is preserved.
   */
  const setMultiColumn = useCallback((enabled: boolean, columns?: number) => {
    dispatch({
      type: 'SET_LAYOUT_ENABLED',
      enabled,
      ...(columns !== undefined ? { columns } : {}),
    });
  }, []);
  const startEditing = useCallback((profile: PaperProfile) => {
    dispatch({ type: 'LOAD_PROFILE', profile });
    scrollPaperProfileEditorIntoView();
  }, []);
  const resetEditor = useCallback(() => dispatch({ type: 'RESET_EDITOR' }), []);

  const centerField = useCallback((id: string, axis: 'horizontal' | 'vertical') => {
    const field = state.ux.dynamicFields.find((candidate) => candidate.id === id);
    if (!field || field.locked) return;
    const geometry = getDesignPaperGeometry(state.form);
    const patch = axis === 'horizontal'
      ? centerFieldAnchorHorizontal(field, geometry)
      : centerFieldAnchorVertical(field, geometry);
    dispatch({ type: 'UPDATE_FIELD', id, patch });
  }, [state.form, state.ux.dynamicFields]);
  /** Arrow-key nudge of the field, or of its whole selection as one piece. */
  const nudgeField = useCallback((id: string, deltaXmm: number, deltaYmm: number) => {
    const ids = groupOf(id);
    const fields = state.ux.dynamicFields.filter((candidate) => ids.includes(candidate.id) && !candidate.locked);
    if (fields.length === 0) return;
    const geometry = getDesignPaperGeometry(state.form);
    let { dxMm, dyMm } = clampGroupDelta(fields, deltaXmm, deltaYmm, geometry);
    // The keyboard path asks the same `snapPoint` the pointer uses, through the
    // runtime the canvas registered: one snapping rule, whichever input moved
    // the field. Without a registered runtime the nudge is exact.
    // Keyboard nudges are precise steps: snapping is a pointer-gesture aid, so an
  // arrow key always moves exactly the requested amount and never teleports the
  // field, which also means it needs no guide to explain itself.
  const runtime = null as typeof snapRuntimeRef.current;
    const primary = fields.find((candidate) => candidate.id === id) ?? fields[0]!;
    if (runtime) {
      const anchor = mapPrintablePointToVisual(primary.xMm, primary.yMm, geometry);
      const target = { xMm: anchor.xMm + dxMm, yMm: anchor.yMm + dyMm };
      const measured = runtime.measure();
      const moving = new Set(fields.map((field) => field.id));
      const footprint = snapFootprintForBoxes(
        measured.filter((entry) => moving.has(entry.id)).map((entry) => entry.rect),
        anchor,
      );
      const snapped = snapPoint(target, {
        options: runtime.options,
        footprint,
        paper: runtime.paper,
        printable: runtime.printable,
        fields: measured.filter((entry) => !moving.has(entry.id)),
        gridMm: runtime.gridMm,
      });
      dxMm += snapped.xMm - target.xMm;
      dyMm += snapped.yMm - target.yMm;
      ({ dxMm, dyMm } = clampGroupDelta(fields, dxMm, dyMm, geometry));
    }
    dispatch({
      type: 'UPDATE_FIELDS',
      patches: fields.map((field) => {
        const next = nudgePrintablePoint(field.xMm, field.yMm, dxMm, dyMm, geometry);
        return {
          id: field.id,
          patch: { ...next, ...anchorPatchForMove(field, next.xMm, next.yMm) },
        };
      }),
    });
  }, [anchorPatchForMove, groupOf, state.form, state.ux.dynamicFields]);

  /** Turn persistent anchoring on, or change the preset it keeps. */
  const setFieldAnchors = useCallback((placements: { id: string; anchor: FieldAnchor; xMm: number; yMm: number }[]) => {
    dispatch({ type: 'SET_FIELD_ANCHOR', placements });
  }, []);
  /** Back to free positioning; the stored coordinates are left untouched. */
  const clearFieldAnchors = useCallback((ids: string[]) => {
    dispatch({ type: 'CLEAR_FIELD_ANCHOR', ids });
  }, []);
  const createRepeatGroup = useCallback((group: PaperProfileRepeatGroup, fieldIds: string[]) => {
    dispatch({ type: 'CREATE_REPEAT_GROUP', group, fieldIds });
  }, []);
  const updateRepeatGroup = useCallback((id: string, patch: Partial<Omit<PaperProfileRepeatGroup, 'id'>>) => {
    dispatch({ type: 'UPDATE_REPEAT_GROUP', id, patch });
  }, []);
  const deleteRepeatGroup = useCallback((id: string) => {
    dispatch({ type: 'DELETE_REPEAT_GROUP', id });
  }, []);
  const assignFieldsToRepeatGroup = useCallback((groupId: string, fieldIds: string[]) => {
    dispatch({ type: 'ASSIGN_FIELDS_TO_REPEAT_GROUP', groupId, fieldIds });
  }, []);
  const removeFieldsFromRepeatGroup = useCallback((fieldIds: string[]) => {
    dispatch({ type: 'REMOVE_FIELDS_FROM_REPEAT_GROUP', fieldIds });
  }, []);

  return useMemo(() => ({
    state,
    form: state.form,
    ux: state.ux,
    selectedField: selectSelectedField(state),
    patchForm,
    patchUx,
    addField,
    updateField,
    deleteField,
    duplicateField,
    copySelection,
    pasteFields,
    reorderFields,
    toggleLock,
    deleteFields,
    toggleFieldSelection,
    setSelection,
    updateFields,
    moveFields,
    selectedFieldIds: state.selectedFieldIds,
    undo,
    redo,
    breakHistory,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    selectField,
    setSection,
    setAllSections,
    applyPreset,
    setMultiColumn,
    centerField,
    nudgeField,
    setFieldAnchors,
    clearFieldAnchors,
    createRepeatGroup,
    updateRepeatGroup,
    deleteRepeatGroup,
    assignFieldsToRepeatGroup,
    removeFieldsFromRepeatGroup,
    setSnapRuntime,
    startEditing,
    resetEditor,
    saveStarted: () => dispatch({ type: 'SAVE_STARTED' }),
    saveSucceeded: (profileId?: string) => dispatch({ type: 'SAVE_SUCCEEDED', profileId }),
    saveFailed: (error: string) => dispatch({ type: 'SAVE_FAILED', error }),
    dismissSaveError: () => dispatch({ type: 'DISMISS_SAVE_ERROR' }),
  }), [
    addField, anchorPatchForMove, applyPreset, assignFieldsToRepeatGroup, breakHistory, centerField, clearFieldAnchors, copySelection, createRepeatGroup, deleteField, deleteFields, deleteRepeatGroup, duplicateField, moveFields, pasteFields, removeFieldsFromRepeatGroup, reorderFields, setFieldAnchors, setSnapRuntime, toggleLock, nudgeField, redo, setSelection, toggleFieldSelection, undo, updateFields, updateRepeatGroup, patchForm, patchUx,
    resetEditor, selectField, setAllSections, setSection, setMultiColumn, startEditing, state, updateField,
  ]);
}

export type PaperProfileEditor = ReturnType<typeof usePaperProfileEditor>;
export { DEFAULT_FORM, DEFAULT_UX };
