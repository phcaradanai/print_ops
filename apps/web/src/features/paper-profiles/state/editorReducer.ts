import { DEFAULT_FORM, DEFAULT_UX } from '../model/defaults.js';
import { resolveSelectionAfterDelete } from '../model/fieldGeometry.js';
import { anchoredPrintablePosition, isUsableFieldAnchor } from '../model/fieldPlacement.js';
import { getDesignPaperGeometry, mapPrintablePointToVisual, mapVisualPointToPrintable } from '../model/geometry.js';
import { disableMultiColumnLayout, enableMultiColumnLayout } from '../model/layout.js';
import type { DynamicField, FieldAnchor, PaperForm, PaperProfile, PaperProfileRepeatGroup, PaperProfileUx, SaveStatus } from '../model/types.js';
import type { EditorSnapshot, EditorState, SectionKey } from './editorState.js';

export function nextSaveStatus(
  current: SaveStatus,
  action: 'dirty' | 'save' | 'success' | 'fail' | 'reset',
): SaveStatus {
  switch (action) {
    case 'dirty':
      return current === 'idle' || current === 'saved' || current === 'error' ? 'dirty' : current;
    case 'save':
      return current !== 'saving' ? 'saving' : current;
    case 'success':
      return 'saved';
    case 'fail':
      return 'error';
    case 'reset':
      return 'idle';
  }
}

export type EditorAction =
  | { type: 'RESET_EDITOR' }
  | { type: 'LOAD_PROFILE'; profile: PaperProfile }
  | { type: 'PATCH_FORM'; patch: Partial<PaperForm> }
  | { type: 'PATCH_UX'; patch: Partial<Omit<PaperProfileUx, 'dynamicFields'>> }
  | { type: 'ADD_FIELD'; field: DynamicField }
  | { type: 'ADD_FIELDS'; fields: DynamicField[] }
  | { type: 'UPDATE_FIELD'; id: string; patch: Partial<DynamicField> }
  | { type: 'UPDATE_FIELDS'; patches: { id: string; patch: Partial<DynamicField> }[] }
  | { type: 'DELETE_FIELD'; id: string }
  | { type: 'DELETE_FIELDS'; ids: string[] }
  /** Z-order: later fields print on top. */
  | { type: 'REORDER_FIELDS'; ids: string[]; to: 'front' | 'back' }
  | { type: 'SELECT_FIELD'; id: string | null }
  /** Shift/Cmd/Ctrl-click: add the field to the selection, or take it out. */
  | { type: 'TOGGLE_FIELD_SELECTION'; id: string }
  /** Marquee: replace the selection with exactly these fields. */
  | { type: 'SET_SELECTION'; ids: string[] }
  | { type: 'SET_SECTION'; section: SectionKey; open: boolean }
  | { type: 'SET_SECTIONS'; open: boolean }
  | { type: 'APPLY_PRESET'; widthMm: number; heightMm: number; dpi: number }
  /**
   * The multi-column printing switch. OFF preserves every stored cell number;
   * ON re-activates the block, or gives a one-column block a real tiling.
   */
  | { type: 'SET_LAYOUT_ENABLED'; enabled: boolean; columns?: number }
  /**
   * Turn persistent anchoring on for a field (or change its preset): the
   * placement is the one the anchor projects to, so the change of state and the
   * move that keeps the document truthful are one undo step.
   */
  | { type: 'SET_FIELD_ANCHOR'; placements: { id: string; anchor: FieldAnchor; xMm: number; yMm: number }[] }
  /** Back to free positioning: the stored X/Y stay exactly where the field is. */
  | { type: 'CLEAR_FIELD_ANCHOR'; ids: string[] }
  /** Repeating row group management (v1 allows at most 1 group per profile). */
  | { type: 'CREATE_REPEAT_GROUP'; group: PaperProfileRepeatGroup; fieldIds: string[] }
  | { type: 'UPDATE_REPEAT_GROUP'; id: string; patch: Partial<Omit<PaperProfileRepeatGroup, 'id'>> }
  | { type: 'DELETE_REPEAT_GROUP'; id: string }
  | { type: 'ASSIGN_FIELDS_TO_REPEAT_GROUP'; groupId: string; fieldIds: string[] }
  | { type: 'REMOVE_FIELDS_FROM_REPEAT_GROUP'; fieldIds: string[] }
  | { type: 'MARK_DIRTY' }
  | { type: 'SAVE_STARTED' }
  | { type: 'SAVE_SUCCEEDED'; profileId?: string }
  | { type: 'SAVE_FAILED'; error: string }
  | { type: 'DISMISS_SAVE_ERROR' }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  /** Ends the current merged edit, e.g. when a drag is released. */
  | { type: 'BREAK_HISTORY' };

const HISTORY_LIMIT = 100;

/** Undo-step key for an edit action; null for actions that are not edits. */
function historyKeyFor(action: EditorAction): string | null | undefined {
  switch (action.type) {
    case 'UPDATE_FIELD': return `field:${action.id}:${Object.keys(action.patch).sort().join(',')}`;
    case 'UPDATE_REPEAT_GROUP': return `repeatGroup:${action.id}:${Object.keys(action.patch).sort().join(',')}`;
    case 'UPDATE_FIELDS': return `fields:${action.patches.map((p) => `${p.id}=${Object.keys(p.patch).sort().join(',')}`).join(';')}`;
    case 'ADD_FIELDS': case 'DELETE_FIELDS': case 'REORDER_FIELDS': return null;
    case 'PATCH_FORM': return `form:${Object.keys(action.patch).sort().join(',')}`;
    case 'ADD_FIELD': case 'DELETE_FIELD': case 'APPLY_PRESET': case 'SET_LAYOUT_ENABLED':
    // Anchoring is a document change like any other: one press, one undo step.
    case 'SET_FIELD_ANCHOR': case 'CLEAR_FIELD_ANCHOR':
    case 'CREATE_REPEAT_GROUP': case 'DELETE_REPEAT_GROUP':
    case 'ASSIGN_FIELDS_TO_REPEAT_GROUP': case 'REMOVE_FIELDS_FROM_REPEAT_GROUP': return null;
    default: return undefined;
  }
}

/** Selection state for `ids`, keeping `preferred` as primary when it is still selected. */
function selection(ids: string[], preferred: string | null): Pick<EditorState, 'selectedFieldId' | 'selectedFieldIds'> {
  return { selectedFieldIds: ids, selectedFieldId: preferred && ids.includes(preferred) ? preferred : ids.at(-1) ?? null };
}

const snapshot = (state: EditorState): EditorSnapshot => ({ form: state.form, fields: state.ux.dynamicFields });

function restore(state: EditorState, target: EditorSnapshot, past: EditorSnapshot[], future: EditorSnapshot[]): EditorState {
  return {
    ...state,
    form: target.form,
    ux: { ...state.ux, dynamicFields: target.fields },
    ...selection(state.selectedFieldIds.filter((id) => target.fields.some((field) => field.id === id)), state.selectedFieldId),
    past,
    future,
    historyKey: null,
    saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
  };
}

/** Figma-style undo/redo around the plain editor reducer. */
export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  if (action.type === 'UNDO') {
    const previous = state.past.at(-1);
    return previous ? restore(state, previous, state.past.slice(0, -1), [snapshot(state), ...state.future]) : state;
  }
  if (action.type === 'REDO') {
    const [next, ...future] = state.future;
    return next ? restore(state, next, [...state.past, snapshot(state)], future) : state;
  }
  if (action.type === 'BREAK_HISTORY' || action.type === 'SELECT_FIELD' || action.type === 'TOGGLE_FIELD_SELECTION' || action.type === 'SET_SELECTION') {
    const next = action.type === 'BREAK_HISTORY' ? state : baseReducer(state, action);
    return next.historyKey === null ? next : { ...next, historyKey: null };
  }
  if (action.type === 'RESET_EDITOR' || action.type === 'LOAD_PROFILE') {
    return { ...baseReducer(state, action), past: [], future: [], historyKey: null };
  }
  const key = historyKeyFor(action);
  const next = baseReducer(state, action);
  if (key === undefined || (next.form === state.form && next.ux.dynamicFields === state.ux.dynamicFields)) return next;
  const merge = key !== null && key === state.historyKey;
  return {
    ...next,
    past: merge ? state.past : [...state.past, snapshot(state)].slice(-HISTORY_LIMIT),
    future: [],
    historyKey: key,
  };
}

function baseReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'RESET_EDITOR':
      return {
        ...state,
        form: { ...DEFAULT_FORM },
        ux: { ...DEFAULT_UX, dynamicFields: [] },
        selectedFieldId: null,
        selectedFieldIds: [],
        editingProfileId: null,
        saveStatus: 'idle',
        saveError: null,
      };
    case 'LOAD_PROFILE':
      return {
        ...state,
        form: {
          code: action.profile.code,
          name: action.profile.name,
          widthMm: action.profile.widthMm,
          gapMm: action.profile.gapMm ?? 0,
          heightMm: action.profile.heightMm,
          marginTopMm: action.profile.marginTopMm,
          marginRightMm: action.profile.marginRightMm,
          marginBottomMm: action.profile.marginBottomMm,
          marginLeftMm: action.profile.marginLeftMm,
          dpi: action.profile.dpi,
          orientation: action.profile.orientation,
          unit: action.profile.unit,
          rotation: action.profile.rotation ?? 0,
          flipHorizontal: action.profile.flipHorizontal ?? false,
          flipVertical: action.profile.flipVertical ?? false,
          // A saved policy is part of the profile: dropping it here would save
          // `actual` back over a profile the operator set to rotate-media/fit.
          outputPolicy: action.profile.outputPolicy ?? 'actual',
          layout: action.profile.layout ? { ...action.profile.layout } : undefined,
          repeatGroups: action.profile.repeatGroups ? action.profile.repeatGroups.map((group) => ({ ...group })) : [],
        },
        ux: { ...state.ux, dynamicFields: [...(action.profile.fields ?? [])] },
        selectedFieldId: null,
        selectedFieldIds: [],
        editingProfileId: action.profile.id,
        saveStatus: 'idle',
        saveError: null,
      };
    case 'PATCH_FORM': {
      const form = { ...state.form, ...action.patch };
      const resizing = 'widthMm' in action.patch || 'heightMm' in action.patch;
      if (resizing && !('orientation' in action.patch)) {
        // The entered sides are authoritative. Crossing a square must not
        // silently rotate the sheet and every printable-relative anchor.
        // For multi-column media the design surface is the unchanged cell;
        // changing the roll dimensions must not rotate that cell.
        if (!form.layout || form.layout.columns <= 1) {
          form.orientation = form.widthMm > form.heightMm ? 'landscape' : 'portrait';
        }
      } else if ('orientation' in action.patch && !resizing) {
        const natural = form.widthMm > form.heightMm ? 'landscape' : 'portrait';
        if (natural !== form.orientation) [form.widthMm, form.heightMm] = [form.heightMm, form.widthMm];
      }
      const before = getDesignPaperGeometry(state.form);
      const after = getDesignPaperGeometry(form);
      // A free field keeps its saved coordinates (the point map below only
      // rewrites them when the stored media turns). An anchored field is
      // re-projected onto the surface it is pinned to, so the relationship the
      // operator asked for survives the resize — the two promises are distinct
      // and are stated distinctly in the inspector.
      const surfaceChanged = resizing || 'orientation' in action.patch || 'layout' in action.patch;
      const anchored = state.ux.dynamicFields.some((field) => isUsableFieldAnchor(field.anchor));
      const dynamicFields = resizing || (surfaceChanged && anchored)
        ? state.ux.dynamicFields.map((field) => {
          const visual = resizing ? mapPrintablePointToVisual(field.xMm, field.yMm, before) : null;
          const next = visual
            ? { ...field, ...mapVisualPointToPrintable(visual.xMm, visual.yMm, after) }
            : field;
          // A malformed anchor (an import, an old snapshot) is treated as free:
          // the field is never moved by numbers that cannot be trusted.
          return isUsableFieldAnchor(field.anchor)
            ? { ...next, ...anchoredPrintablePosition(field.anchor, form) }
            : next;
        })
        : state.ux.dynamicFields;
      return { ...state, form, ux: { ...state.ux, dynamicFields }, saveStatus: nextSaveStatus(state.saveStatus, 'dirty') };
    }
    case 'PATCH_UX':
      return { ...state, ux: { ...state.ux, ...action.patch } };
    case 'ADD_FIELD':
      return {
        ...state,
        ux: { ...state.ux, dynamicFields: [...state.ux.dynamicFields, action.field] },
        selectedFieldId: action.field.id,
        selectedFieldIds: [action.field.id],
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    case 'ADD_FIELDS':
      if (action.fields.length === 0) return state;
      return {
        ...state,
        ux: { ...state.ux, dynamicFields: [...state.ux.dynamicFields, ...action.fields] },
        ...selection(action.fields.map((field) => field.id), null),
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    case 'UPDATE_FIELDS': {
      const patches = new Map(action.patches.map((p) => [p.id, p.patch]));
      return {
        ...state,
        ux: {
          ...state.ux,
          dynamicFields: state.ux.dynamicFields.map((field) =>
            patches.has(field.id) ? { ...field, ...patches.get(field.id) } : field,
          ),
        },
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    }
    case 'REORDER_FIELDS': {
      const moving = new Set(action.ids);
      const picked = state.ux.dynamicFields.filter((field) => moving.has(field.id));
      const rest = state.ux.dynamicFields.filter((field) => !moving.has(field.id));
      const dynamicFields = action.to === 'front' ? [...rest, ...picked] : [...picked, ...rest];
      if (dynamicFields.every((field, i) => field === state.ux.dynamicFields[i])) return state;
      return { ...state, ux: { ...state.ux, dynamicFields }, saveStatus: nextSaveStatus(state.saveStatus, 'dirty') };
    }
    case 'DELETE_FIELDS': {
      const doomed = new Set(action.ids);
      if (!state.ux.dynamicFields.some((field) => doomed.has(field.id))) return state;
      return {
        ...state,
        ux: { ...state.ux, dynamicFields: state.ux.dynamicFields.filter((field) => !doomed.has(field.id)) },
        ...selection(state.selectedFieldIds.filter((id) => !doomed.has(id)), state.selectedFieldId),
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    }
    case 'UPDATE_FIELD':
      return {
        ...state,
        ux: {
          ...state.ux,
          dynamicFields: state.ux.dynamicFields.map((field) =>
            field.id === action.id ? { ...field, ...action.patch } : field,
          ),
        },
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    case 'DELETE_FIELD': {
      const remaining = state.selectedFieldIds.filter((id) => id !== action.id);
      const fallback = resolveSelectionAfterDelete(state.ux.dynamicFields, action.id, state.selectedFieldId);
      return {
        ...state,
        ux: {
          ...state.ux,
          dynamicFields: state.ux.dynamicFields.filter((field) => field.id !== action.id),
        },
        ...(remaining.length > 0 ? selection(remaining, state.selectedFieldId) : selection(fallback ? [fallback] : [], fallback)),
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    }
    case 'SELECT_FIELD': {
      const unchanged = action.id
        ? state.selectedFieldIds.length === 1 && state.selectedFieldIds[0] === action.id
        : state.selectedFieldIds.length === 0;
      return unchanged ? state : { ...state, ...selection(action.id ? [action.id] : [], action.id) };
    }
    case 'SET_SELECTION': {
      const ids = action.ids.filter((id) => state.ux.dynamicFields.some((field) => field.id === id));
      const same = ids.length === state.selectedFieldIds.length && ids.every((id, i) => id === state.selectedFieldIds[i]);
      return same ? state : { ...state, ...selection(ids, state.selectedFieldId) };
    }
    case 'TOGGLE_FIELD_SELECTION':
      return state.selectedFieldIds.includes(action.id)
        ? { ...state, ...selection(state.selectedFieldIds.filter((id) => id !== action.id), state.selectedFieldId) }
        : { ...state, ...selection([...state.selectedFieldIds, action.id], action.id) };
    case 'SET_SECTION':
      return { ...state, sectionsOpen: { ...state.sectionsOpen, [action.section]: action.open } };
    case 'SET_SECTIONS':
      return {
        ...state,
        sectionsOpen: Object.fromEntries(
          Object.keys(state.sectionsOpen).map((section) => [section, action.open]),
        ) as EditorState['sectionsOpen'],
      };
    case 'APPLY_PRESET':
      return {
        ...state,
        form: {
          ...state.form,
          widthMm: action.widthMm,
          heightMm: action.heightMm,
          dpi: action.dpi,
          orientation: action.widthMm > action.heightMm ? 'landscape' : 'portrait',
        },
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    case 'SET_LAYOUT_ENABLED': {
      const layout = action.enabled
        ? enableMultiColumnLayout(state.form, action.columns ?? state.form.layout?.columns ?? 2)
        : disableMultiColumnLayout(state.form.layout);
      // OFF on a profile that stores no block is already the single-label
      // workflow: nothing to write, nothing to undo.
      if (layout === state.form.layout) return state;
      return { ...state, form: { ...state.form, layout }, saveStatus: nextSaveStatus(state.saveStatus, 'dirty') };
    }
    case 'SET_FIELD_ANCHOR': {
      const placements = new Map(action.placements.map((placement) => [placement.id, placement]));
      if (placements.size === 0) return state;
      return {
        ...state,
        ux: {
          ...state.ux,
          dynamicFields: state.ux.dynamicFields.map((field) => {
            const placement = placements.get(field.id);
            return placement
              ? { ...field, anchor: placement.anchor, xMm: placement.xMm, yMm: placement.yMm }
              : field;
          }),
        },
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    }
    case 'CLEAR_FIELD_ANCHOR': {
      const ids = new Set(action.ids);
      if (!state.ux.dynamicFields.some((field) => ids.has(field.id) && field.anchor)) return state;
      return {
        ...state,
        ux: {
          ...state.ux,
          dynamicFields: state.ux.dynamicFields.map((field) => (
            ids.has(field.id) && field.anchor ? { ...field, anchor: undefined } : field
          )),
        },
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    }
    case 'CREATE_REPEAT_GROUP': {
      if ((state.form.repeatGroups ?? []).length >= 1) return state;
      const ids = new Set(action.fieldIds);
      return {
        ...state,
        form: {
          ...state.form,
          repeatGroups: [{ ...action.group }],
        },
        ux: {
          ...state.ux,
          dynamicFields: ids.size === 0
            ? state.ux.dynamicFields
            : state.ux.dynamicFields.map((field) => (
              ids.has(field.id) ? { ...field, repeatGroupId: action.group.id } : field
            )),
        },
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    }
    case 'UPDATE_REPEAT_GROUP': {
      const current = state.form.repeatGroups ?? [];
      if (!current.some((group) => group.id === action.id)) return state;
      return {
        ...state,
        form: {
          ...state.form,
          repeatGroups: current.map((group) => (
            group.id === action.id ? { ...group, ...action.patch, id: group.id } : group
          )),
        },
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    }
    case 'DELETE_REPEAT_GROUP': {
      const current = state.form.repeatGroups ?? [];
      if (!current.some((group) => group.id === action.id)) return state;
      // Deleting the group restores member fields to ordinary static fields (never deletes them).
      return {
        ...state,
        form: {
          ...state.form,
          repeatGroups: current.filter((group) => group.id !== action.id),
        },
        ux: {
          ...state.ux,
          dynamicFields: state.ux.dynamicFields.map((field) => {
            if (field.repeatGroupId !== action.id) return field;
            const { repeatGroupId: _removed, ...rest } = field;
            return rest;
          }),
        },
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    }
    case 'ASSIGN_FIELDS_TO_REPEAT_GROUP': {
      if (!(state.form.repeatGroups ?? []).some((group) => group.id === action.groupId)) return state;
      const ids = new Set(action.fieldIds);
      if (!state.ux.dynamicFields.some((field) => ids.has(field.id) && field.repeatGroupId !== action.groupId)) {
        return state;
      }
      return {
        ...state,
        ux: {
          ...state.ux,
          dynamicFields: state.ux.dynamicFields.map((field) => (
            ids.has(field.id) ? { ...field, repeatGroupId: action.groupId } : field
          )),
        },
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    }
    case 'REMOVE_FIELDS_FROM_REPEAT_GROUP': {
      const ids = new Set(action.fieldIds);
      if (!state.ux.dynamicFields.some((field) => ids.has(field.id) && field.repeatGroupId)) return state;
      return {
        ...state,
        ux: {
          ...state.ux,
          dynamicFields: state.ux.dynamicFields.map((field) => {
            if (!ids.has(field.id) || !field.repeatGroupId) return field;
            const { repeatGroupId: _removed, ...rest } = field;
            return rest;
          }),
        },
        saveStatus: nextSaveStatus(state.saveStatus, 'dirty'),
      };
    }
    case 'MARK_DIRTY':
      return { ...state, saveStatus: nextSaveStatus(state.saveStatus, 'dirty') };
    case 'SAVE_STARTED':
      return { ...state, saveStatus: 'saving', saveError: null };
    case 'SAVE_SUCCEEDED':
      return {
        ...state,
        editingProfileId: action.profileId ?? state.editingProfileId,
        saveStatus: 'saved',
        saveError: null,
      };
    case 'SAVE_FAILED':
      return { ...state, saveStatus: 'error', saveError: action.error };
    case 'DISMISS_SAVE_ERROR':
      return { ...state, saveStatus: 'idle', saveError: null };
    default:
      return state;
  }
}
