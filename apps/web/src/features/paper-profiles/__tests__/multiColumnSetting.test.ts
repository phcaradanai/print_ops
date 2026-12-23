import { describe, expect, it } from 'vitest';

import { isMultiColumnEnabled, isTilingLayout, resolvePaperLayoutMode } from '@printerops/shared';
import { DEFAULT_FORM } from '../model/defaults.js';
import {
  equalWidthCellWidthMm,
  enableMultiColumnLayout,
  layoutRemainingWidthMm,
  layoutTotalWidthMm,
  layoutWithAutoWidth,
  printableWidthMm,
  resolveLayoutSizing,
} from '../model/layout.js';
import { buildPaperProfileSavePayload, serializeProfiles } from '../model/serialization.js';
import { paperLayoutDiagnostic, validatePaperForm } from '../model/validation.js';
import type { PaperForm, PaperProfile, PaperProfileLayout } from '../model/types.js';
import { editorReducer } from '../state/editorReducer.js';
import { createEditorState } from '../state/editorState.js';

/**
 * The multi-column setting is the persisted boolean `layout.enabled`.
 *
 * These tests hold the editor's half of the contract: the switch is one reducer
 * action (undoable), OFF preserves the stored numbers untouched, the payload and
 * the export carry the flag, and nothing about an inert block blocks a save.
 */
const SINGLE_FORM: PaperForm = {
  ...DEFAULT_FORM,
  code: 'SINGLE',
  name: 'Single label',
  widthMm: 100,
  heightMm: 50,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
};

const SINGLE_LAYOUT: PaperProfileLayout = {
  columns: 1,
  cellWidthMm: 96,
  cellHeightMm: 46,
  columnGapMm: 0,
  rowPitchMm: 46,
};

const TILING_LAYOUT: PaperProfileLayout = {
  columns: 3,
  cellWidthMm: 30,
  cellHeightMm: 20,
  columnGapMm: 2,
  rowPitchMm: 22,
  enabled: true,
};

function profileWith(form: PaperForm): PaperProfile {
  return {
    ...form,
    id: 'p1',
    fields: [],
    createdAt: new Date(0),
    updatedAt: new Date(0),
  } as PaperProfile;
}

function loaded(form: PaperForm) {
  return editorReducer(createEditorState(), {
    type: 'LOAD_PROFILE',
    profile: profileWith(form),
  });
}

describe('multi-column setting — the switch is one undoable reducer action', () => {
  it('reads a legacy block with no flag as ON iff it has more than one column', () => {
    expect(isMultiColumnEnabled({ ...TILING_LAYOUT, enabled: undefined })).toBe(true);
    expect(isMultiColumnEnabled(SINGLE_LAYOUT)).toBe(false);
    expect(resolvePaperLayoutMode({ ...TILING_LAYOUT, enabled: undefined })).toBe('tiling');
    expect(isTilingLayout({ ...TILING_LAYOUT, enabled: false })).toBe(false);
  });

  it('switches OFF without touching a single stored number', () => {
    const state = loaded({ ...SINGLE_FORM, layout: TILING_LAYOUT });
    const off = editorReducer(state, { type: 'SET_LAYOUT_ENABLED', enabled: false });
    expect(off.form.layout).toEqual({ ...TILING_LAYOUT, enabled: false });
    // And the geometry immediately returns to the whole printable area.
    expect(isTilingLayout(off.form.layout)).toBe(false);
  });

  it('switches ON a one-column block into a real, equal-width tiling', () => {
    const state = loaded({ ...SINGLE_FORM, layout: SINGLE_LAYOUT });
    const on = editorReducer(state, { type: 'SET_LAYOUT_ENABLED', enabled: true });
    const widthMm = printableWidthMm(SINGLE_FORM);
    expect(on.form.layout).toMatchObject({
      enabled: true,
      columns: 2,
      cellWidthMm: equalWidthCellWidthMm(widthMm, 2, 0),
    });
    expect(isTilingLayout(on.form.layout)).toBe(true);
  });

  it('re-activates an existing tiling as a pure flag write', () => {
    const disabled: PaperProfileLayout = { ...TILING_LAYOUT, enabled: false };
    const on = editorReducer(loaded({ ...SINGLE_FORM, layout: disabled }), { type: 'SET_LAYOUT_ENABLED', enabled: true });
    expect(on.form.layout).toEqual({ ...TILING_LAYOUT, enabled: true });
  });

  it('is undoable and redoable, and each toggle is its own history step', () => {
    const state = loaded({ ...SINGLE_FORM, layout: TILING_LAYOUT });
    const off = editorReducer(state, { type: 'SET_LAYOUT_ENABLED', enabled: false });
    const undone = editorReducer(off, { type: 'UNDO' });
    expect(undone.form.layout).toEqual(TILING_LAYOUT);
    const redone = editorReducer(undone, { type: 'REDO' });
    expect(redone.form.layout).toEqual({ ...TILING_LAYOUT, enabled: false });

    // Toggling twice is two undo steps, not one merged edit.
    const again = editorReducer(redone, { type: 'SET_LAYOUT_ENABLED', enabled: true });
    expect(again.form.layout).toEqual({ ...TILING_LAYOUT, enabled: true });
    expect(editorReducer(again, { type: 'UNDO' }).form.layout).toEqual({ ...TILING_LAYOUT, enabled: false });
  });

  it('marks the document dirty when the switch changes', () => {
    const state = { ...loaded({ ...SINGLE_FORM, layout: TILING_LAYOUT }), saveStatus: 'saved' as const };
    expect(editorReducer(state, { type: 'SET_LAYOUT_ENABLED', enabled: false }).saveStatus).toBe('dirty');
    // OFF on a profile that stores no block is already single: a no-op, not an edit.
    const empty = loaded(SINGLE_FORM);
    expect(editorReducer(empty, { type: 'SET_LAYOUT_ENABLED', enabled: false })).toBe(empty);
  });

  it('lets the sizing option recompute the cell width and keeps its choice', () => {
    const state = loaded({ ...SINGLE_FORM, layout: { ...TILING_LAYOUT, sizing: 'manual', cellWidthMm: 28 } });
    expect(resolveLayoutSizing(state.form)).toBe('manual');
    const auto = editorReducer(state, { type: 'PATCH_FORM', patch: { layout: { ...state.form.layout!, sizing: 'auto', cellWidthMm: equalWidthCellWidthMm(96, 3, 2) } } });
    expect(resolveLayoutSizing(auto.form)).toBe('auto');
    expect(auto.form.layout!.cellWidthMm).toBeCloseTo((96 - 4) / 3, 6);
  });
});

describe('multi-column setting — the flag travels with the document', () => {
  it('sends the flag in the save payload', () => {
    const form: PaperForm = { ...SINGLE_FORM, layout: TILING_LAYOUT };
    const payload = buildPaperProfileSavePayload(form, [], 'MULTI');
    expect(payload.layout).toEqual(TILING_LAYOUT);
    const disabled = buildPaperProfileSavePayload({ ...form, layout: { ...TILING_LAYOUT, enabled: false } }, [], 'MULTI');
    expect(disabled.layout).toEqual({ ...TILING_LAYOUT, enabled: false });
  });

  it('round-trips the flag through an export', () => {
    const exported = serializeProfiles([profileWith({ ...SINGLE_FORM, layout: { ...TILING_LAYOUT, enabled: false } })]);
    expect(exported.profiles[0].layout).toEqual({ ...TILING_LAYOUT, enabled: false });
    // Legacy blocks still export without inventing a flag.
    const legacy = serializeProfiles([profileWith({ ...SINGLE_FORM, layout: { ...TILING_LAYOUT, enabled: undefined } })]);
    expect(legacy.profiles[0].layout).toEqual({ ...TILING_LAYOUT, enabled: undefined });
  });
});

describe('multi-column setting — OFF means nothing about the block is checked', () => {
  it('blocks an active tiling that cannot fit and accepts the same numbers switched off', () => {
    const impossible: PaperProfileLayout = {
      columns: 2,
      cellWidthMm: 90,
      cellHeightMm: 900,
      columnGapMm: 0,
      rowPitchMm: 900,
    };
    expect(validatePaperForm({ ...SINGLE_FORM, layout: { ...impossible, enabled: true } }).length)
      .toBeGreaterThan(0);
    expect(validatePaperForm({ ...SINGLE_FORM, layout: { ...impossible, enabled: false } })).toEqual([]);
  });

  it('reports the mode from the flag, not from columns', () => {
    const disabled = paperLayoutDiagnostic({ ...SINGLE_FORM, layout: { ...TILING_LAYOUT, enabled: false } });
    expect(disabled?.mode).toBe('single');
    expect(disabled?.category).toBe('layout-disabled');
    // An active tiling that overflows reports its mode as tiling.
    const overflowing = { columns: 2, cellWidthMm: 90, cellHeightMm: 20, columnGapMm: 0, rowPitchMm: 20, enabled: true };
    expect(paperLayoutDiagnostic({ ...SINGLE_FORM, layout: overflowing })?.mode).toBe('tiling');
  });
});

describe('multi-column setting — the numbers the inspector shows', () => {
  it('computes the total width, the remaining printable width and the equal width', () => {
    expect(layoutTotalWidthMm({ columns: 3, cellWidthMm: 30, columnGapMm: 2 })).toBe(94);
    expect(layoutRemainingWidthMm({ ...SINGLE_FORM, layout: TILING_LAYOUT }, TILING_LAYOUT)).toBe(2);
    expect(equalWidthCellWidthMm(96, 3, 2)).toBeCloseTo(92 / 3, 6);
    // Overflow is reported as a negative remainder, never silently clamped.
    const overflowing = { columns: 2, cellWidthMm: 60, cellHeightMm: 20, columnGapMm: 0, rowPitchMm: 20, enabled: true };
    expect(layoutRemainingWidthMm({ ...SINGLE_FORM, layout: overflowing }, overflowing)).toBe(-24);
  });

  it('keeps the switch a pure flag on an existing tiling when it is enabled again', () => {
    const form: PaperForm = { ...SINGLE_FORM, layout: { ...TILING_LAYOUT, enabled: false } };
    expect(enableMultiColumnLayout(form)).toEqual({ ...TILING_LAYOUT, enabled: true });
  });

  it('keeps a legacy equal-width tiling on the equal width when its columns change', () => {
    // No sizing option stored, but the width IS the equal width: the editor infers
    // auto and must carry it through the edit instead of silently demoting it.
    const legacy: PaperProfileLayout = {
      columns: 2,
      cellWidthMm: (96 - 4) / 2,
      cellHeightMm: 20,
      columnGapMm: 4,
      rowPitchMm: 22,
    };
    const form: PaperForm = { ...SINGLE_FORM, layout: legacy };
    expect(resolveLayoutSizing(form)).toBe('auto');
    const wider = layoutWithAutoWidth(form, { ...legacy, columns: 3 });
    expect(wider!.cellWidthMm).toBeCloseTo((96 - 8) / 3, 6);
    // A manual width is never rewritten behind the operator's back.
    const manual: PaperProfileLayout = { ...legacy, cellWidthMm: 30, sizing: 'manual' };
    expect(layoutWithAutoWidth({ ...SINGLE_FORM, layout: manual }, { ...manual, columns: 3 })!.cellWidthMm).toBe(30);
  });
});
