import { useState, type ReactNode } from 'react';
import { FIELD_ROTATIONS } from '@printerops/domain';
import { DEFAULT_STATIC_BOX_MM, normaliseFieldRotation } from '@printerops/shared';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { DEFAULT_BARCODE_HEIGHT_MM, DEFAULT_BARCODE_WIDTH_MM, DEFAULT_QR_SIZE_MM } from '../model/defaults.js';
import { alignBoxes, distributeBoxes, type AlignMode, type DistributeAxis, type FieldBox, type FieldMove } from '../model/align.js';
import {
  anchoredPrintablePosition,
  captureFieldAnchor,
  POSITION_PRESET_FRACTIONS,
  POSITION_PRESETS,
  positionTargetRectMm,
  presetMovesForBoxes,
} from '../model/fieldPlacement.js';
import { clampFontSize, getDesignPaperGeometry, mapPrintablePointToVisual } from '../model/geometry.js';
import { isTilingLayout } from '../model/layout.js';
import { snapOptionsOf, type SnapOptions } from '../model/snapping.js';
import { displayValue, toMillimeters } from '../model/units.js';
import type {
  DynamicField,
  FieldPositionPreset,
  FieldPositionTarget,
  PaperForm,
  TextVerticalAlign,
} from '../model/types.js';
import { DraftNumberInput } from './DraftNumberInput.js';
import { IconButton } from './editorPrimitives.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';
import type { Translate } from './types.js';
import { perfBegin, perfEnd } from '../model/perfTrace.js';

/**
 * Figma/Canva-style contextual inspector beside the canvas: the selected
 * field's properties, or the paper's when nothing is selected.
 *
 * The panel is organised in the order an operator fixes a label: where the field
 * is (Position & Size), how it is turned (Rotation), how it is placed on the
 * paper or cell (Field alignment), the explicit relationship that survives a
 * resize (Persistent anchor), what it says and how the text lines up inside its
 * own box (Text, Text alignment), how it looks (Appearance), and the canvas-wide
 * snapping switches.
 *
 * The four alignment systems are deliberately separate, titled groups: field
 * placement, text alignment, persistent anchoring and snapping. They look
 * similar (3 × 3 pads, segmented toggles) but do different things, so the panel
 * never mixes them into one block. Snapping is a paper-wide preference that
 * lives in the paper context; the field context keeps a single collapsed row so
 * it stays reachable without pushing the field's own controls down the column.
 * Explanations live in tooltips/`title` attributes, not in permanently visible
 * paragraphs, because the inspector column is only 288 px wide in both
 * languages.
 */
export function PropertiesPanel({ editor, t, measureSelection, snapOptions, onSnapOptionsChange }: {
  editor: PaperProfileEditor;
  t: Translate;
  /** Rendered boxes of the selected fields; align/distribute/presets need it. */
  measureSelection?: () => FieldBox[];
  /** The canvas snap switches, persisted with the canvas options. */
  snapOptions?: Partial<SnapOptions> | undefined;
  onSnapOptionsChange?: ((patch: Partial<SnapOptions>) => void) | undefined;
}) {
  const __ppRenderStart = perfBegin('PropertiesPanel');
  const field = editor.selectedField;
  const multi = editor.selectedFieldIds.length > 1;
  const snapping = (
    <SnappingControls variant="field" options={snapOptions} onChange={onSnapOptionsChange} t={t} />
  );
  // The paper context is the snapping switches' home: open, not hidden behind a
  // row that competes with a selected field's own controls.
  const paperSnapping = (
    <SnappingControls variant="paper" options={snapOptions} onChange={onSnapOptionsChange} t={t} />
  );
  const __ppTree = (
    <section className="pp-props" aria-label={t('page.paperProfiles.propertiesTitle')} aria-live="polite">
      {multi ? <SelectionProperties editor={editor} t={t} measureSelection={measureSelection} snapping={snapping} />
        : field ? <FieldProperties field={field} editor={editor} t={t} measureSelection={measureSelection} snapping={snapping} />
          : <PaperProperties editor={editor} t={t} snapping={paperSnapping} />}
    </section>
  );
  perfEnd('PropertiesPanel', __ppRenderStart);
  return __ppTree;
}

const ALIGN_ACTIONS: { mode: AlignMode; label: string; path: string }[] = [
  { mode: 'left', label: 'page.paperProfiles.alignSelectionLeft', path: 'M3 2v12M6 5h8M6 11h5' },
  { mode: 'hcenter', label: 'page.paperProfiles.alignSelectionHCenter', path: 'M8 2v12M3 5h10M5 11h6' },
  { mode: 'right', label: 'page.paperProfiles.alignSelectionRight', path: 'M13 2v12M2 5h8M5 11h5' },
  { mode: 'top', label: 'page.paperProfiles.alignSelectionTop', path: 'M2 3h12M5 6v8M11 6v5' },
  { mode: 'vmiddle', label: 'page.paperProfiles.alignSelectionVMiddle', path: 'M2 8h12M5 3v10M11 5v6' },
  { mode: 'bottom', label: 'page.paperProfiles.alignSelectionBottom', path: 'M2 13h12M5 2v8M11 5v5' },
];

const DISTRIBUTE_ACTIONS: { axis: DistributeAxis; label: string; path: string }[] = [
  { axis: 'horizontal', label: 'page.paperProfiles.distributeHorizontal', path: 'M2 2v12M14 2v12M6 5h4v6H6z' },
  { axis: 'vertical', label: 'page.paperProfiles.distributeVertical', path: 'M2 2h12M2 14h12M5 6h6v4H5z' },
];

/** The nine presets' operator-facing labels, in the pad's reading order. */
const PRESET_LABELS: Record<FieldPositionPreset, string> = {
  'top-left': 'page.paperProfiles.positionPresetTopLeft',
  top: 'page.paperProfiles.positionPresetTop',
  'top-right': 'page.paperProfiles.positionPresetTopRight',
  left: 'page.paperProfiles.positionPresetLeft',
  center: 'page.paperProfiles.positionPresetCenter',
  right: 'page.paperProfiles.positionPresetRight',
  'bottom-left': 'page.paperProfiles.positionPresetBottomLeft',
  bottom: 'page.paperProfiles.positionPresetBottom',
  'bottom-right': 'page.paperProfiles.positionPresetBottomRight',
};

const VERTICAL_ACTION: { align: TextVerticalAlign; label: string; path: string }[] = [
  { align: 'top', label: 'page.paperProfiles.textAlignTop', path: 'M3 3h10M4 6h8M6 9h4' },
  { align: 'middle', label: 'page.paperProfiles.textAlignMiddle', path: 'M3 8h10M4 5h8M6 11h4' },
  { align: 'bottom', label: 'page.paperProfiles.textAlignBottom', path: 'M3 13h10M4 10h8M6 7h4' },
];

/** Figma-style inspector for a multi-selection: presets, align, distribute, delete. */
function SelectionProperties({ editor, t, measureSelection, snapping }: {
  editor: PaperProfileEditor;
  t: Translate;
  measureSelection?: () => FieldBox[];
  snapping: ReactNode;
}) {
  const count = editor.selectedFieldIds.length;
  const positionTarget = usePositionTarget(editor.form);
  const apply = (plan: (boxes: FieldBox[]) => FieldMove[]) => {
    const boxes = measureSelection?.() ?? [];
    editor.moveFields(plan(boxes));
  };
  const applyPreset = (preset: FieldPositionPreset) => {
    const boxes = measureSelection?.() ?? [];
    const targetRect = positionTargetRectMm(editor.form, positionTarget.target);
    if (!targetRect || boxes.length === 0) return;
    editor.moveFields(presetMovesForBoxes(boxes, targetRect, preset));
  };
  return (
    <>
      <header className="pp-props__header">
        <strong>{t('page.paperProfiles.selectedCount').replace('{n}', String(count))}</strong>
        <IconButton icon={<PaperProfileIcon name="copy" />} label={t('page.paperProfiles.duplicateField')}
          onClick={() => editor.state.selectedFieldId && editor.duplicateField(editor.state.selectedFieldId)} />
        <IconButton icon={<PaperProfileIcon name="trash" />} label={t('page.paperProfiles.remove')}
          onClick={() => editor.deleteFields(editor.selectedFieldIds)} />
      </header>
      <PanelSection title={t('page.paperProfiles.fieldAlignmentSection')}>
        <PropRow>
          <div className="pp-props__segmented" role="group" aria-label={t('page.paperProfiles.alignSelection')}>
            {ALIGN_ACTIONS.map((action) => (
              <button key={action.mode} type="button" aria-label={t(action.label)} title={t(action.label)}
                disabled={!measureSelection} onClick={() => apply((boxes) => alignBoxes(boxes, action.mode))}>
                <Glyph path={action.path} />
              </button>
            ))}
          </div>
          <div className="pp-props__segmented" role="group" aria-label={t('page.paperProfiles.distributeSelection')}>
            {DISTRIBUTE_ACTIONS.map((action) => (
              <button key={action.axis} type="button" aria-label={t(action.label)} title={t(action.label)}
                disabled={!measureSelection || count < 3} onClick={() => apply((boxes) => distributeBoxes(boxes, action.axis))}>
                <Glyph path={action.path} />
              </button>
            ))}
          </div>
        </PropRow>
        <PositionTargetControl form={editor.form} target={positionTarget.target} onChange={positionTarget.setTarget} t={t} />
        <PresetPad presetsLabel="page.paperProfiles.fieldAlignmentSection"
          hint={t('page.paperProfiles.positionPresetHint')}
          disabled={!measureSelection} onPreset={applyPreset} t={t} />
      </PanelSection>
      {snapping}
    </>
  );
}

function Glyph({ path }: { path: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d={path} />
    </svg>
  );
}

/** A titled group inside the inspector; the pad and rows live under it. */
function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="pp-props__section">
      <h4 className="pp-props__section-title">{title}</h4>
      {children}
    </section>
  );
}

/**
 * Which surface the nine-position pad measures against.
 *
 * `printable` is always offered; the current label cell only exists while the
 * tiling is on, so a single-label profile is never shown a choice that would mean
 * the same rectangle twice.
 */
function usePositionTarget(form: PaperForm) {
  const tiling = isTilingLayout(form.layout);
  const [requested, setRequested] = useState<FieldPositionTarget>('printable');
  const target: FieldPositionTarget = requested === 'cell' && tiling ? 'cell' : 'printable';
  return { target, setTarget: setRequested, tiling };
}

function PositionTargetControl({ form, target, onChange, t }: {
  form: PaperForm;
  target: FieldPositionTarget;
  onChange: (target: FieldPositionTarget) => void;
  t: Translate;
}) {
  if (!isTilingLayout(form.layout)) return null;
  return (
    <div className="pp-props__row">
      <span className="pp-props__label">{t('page.paperProfiles.positionPresetTarget')}</span>
      <div className="pp-props__segmented" role="group" aria-label={t('page.paperProfiles.positionPresetTarget')}>
        {(['printable', 'cell'] as const).map((option) => (
          <button key={option} type="button" aria-pressed={target === option}
            aria-label={t(option === 'printable' ? 'page.paperProfiles.positionTargetPrintable' : 'page.paperProfiles.positionTargetCell')}
            title={t(option === 'printable' ? 'page.paperProfiles.positionTargetPrintable' : 'page.paperProfiles.positionTargetCell')}
            onClick={() => onChange(option)}>
            {option === 'printable' ? <Glyph path="M2 2h12v12H2z" /> : <Glyph path="M5 2h9v12H5zM2 2v12" />}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The 3 × 3 pad: a one-time move of the selection into the chosen position. */
function PresetPad({ presetsLabel, hint, disabled, onPreset, t, activePreset }: {
  presetsLabel: string;
  /** Tooltip explaining that the pad moves once; never a permanently visible paragraph. */
  hint?: string;
  disabled: boolean;
  onPreset: (preset: FieldPositionPreset) => void;
  t: Translate;
  activePreset?: FieldPositionPreset | undefined;
}) {
  return (
    <div className="pp-props__preset-grid" role="group" aria-label={t(presetsLabel)} title={hint}>
      {POSITION_PRESETS.map((preset) => {
        const label = t(PRESET_LABELS[preset]);
        return (
          <button key={preset} type="button" aria-label={label} title={label}
            aria-pressed={activePreset === preset}
            disabled={disabled} onClick={() => onPreset(preset)}>
            <PresetGlyph preset={preset} />
          </button>
        );
      })}
    </div>
  );
}

/** A 3 × 3 square with the preset's point marked: the pad reads like the paper. */
function PresetGlyph({ preset }: { preset: FieldPositionPreset }) {
  const fractions = POSITION_PRESET_FRACTIONS[preset];
  const x = 3 + fractions.xMm * 8;
  const y = 3 + fractions.yMm * 8;
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3">
      <rect x="3" y="3" width="10" height="10" rx="0.5" />
      <rect x={x - 1.2} y={y - 1.2} width="2.4" height="2.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

function FieldProperties({ field, editor, t, measureSelection, snapping }: {
  field: DynamicField;
  editor: PaperProfileEditor;
  t: Translate;
  measureSelection?: () => FieldBox[];
  snapping: ReactNode;
}) {
  const update = (patch: Partial<DynamicField>) => editor.updateField(field.id, patch);
  const isStatic = field.type === 'shape' || field.type === 'image';
  const isText = field.type !== 'barcode' && field.type !== 'qrcode' && !isStatic;
  const positionTarget = usePositionTarget(editor.form);
  // The pad's current position comes from the persistent anchor when there is
  // one: it is the only preset the document actually remembers.
  const activePreset = field.anchor && field.anchor.target === positionTarget.target ? field.anchor.preset : undefined;
  const targetRect = positionTargetRectMm(editor.form, positionTarget.target);

  const applyAnchor = (preset: FieldPositionPreset, target: FieldPositionTarget) => {
    const boxes = measureSelection?.() ?? [];
    const rect = positionTargetRectMm(editor.form, target);
    if (!rect || boxes.length !== 1 || field.locked) return;
    const geometry = getDesignPaperGeometry(editor.form);
    const anchorVisual = mapPrintablePointToVisual(field.xMm, field.yMm, geometry);
    const anchor = captureFieldAnchor(boxes[0]!, anchorVisual, preset, target);
    const projected = anchoredPrintablePosition(anchor, editor.form);
    editor.setFieldAnchors([{ id: field.id, anchor, xMm: projected.xMm, yMm: projected.yMm }]);
  };

  const applyPreset = (preset: FieldPositionPreset) => {
    const boxes = measureSelection?.() ?? [];
    if (!targetRect || boxes.length === 0) return;
    editor.moveFields(presetMovesForBoxes(boxes, targetRect, preset));
    // A field that is anchored keeps the relationship it was told to keep: the
    // pad becomes "move there and stay there", in the same undo step.
    if (field.anchor) applyAnchor(preset, positionTarget.target);
  };

  const toggleAnchor = () => {
    if (field.anchor) {
      editor.clearFieldAnchors([field.id]);
      return;
    }
    // Turning anchoring on applies the pad's current choice: the control says
    // "keep this", so the first thing it does is put the field there.
    applyAnchor(activePreset ?? 'top-left', positionTarget.target);
  };

  const changeTarget = (next: FieldPositionTarget) => {
    positionTarget.setTarget(next);
    if (!field.anchor) return;
    applyAnchor(field.anchor.preset, next);
  };

  return (
    <>
      {/* The name owns a full row and may wrap to two lines; the five icon
          actions share the row below. In one 288 px row they left the name 33 px
          ("S…", "Patie…") for a 138–148 px string. */}
      <header className="pp-props__header pp-props__header--field">
        <span className="pp-field-type-badge">{field.type === 'qrcode' ? 'QR' : field.type}</span>
        <strong>{field.label || field.key || t('page.paperProfiles.untitledField')}</strong>
        <span className="pp-props__actions">
          <IconButton icon={<span aria-hidden="true">{field.locked ? '🔒' : '🔓'}</span>}
            label={t(field.locked ? 'page.paperProfiles.unlockField' : 'page.paperProfiles.lockField')}
            active={Boolean(field.locked)} onClick={() => editor.toggleLock(field.id)} />
          <IconButton icon={<span aria-hidden="true">⤒</span>} label={t('page.paperProfiles.bringToFront')}
            onClick={() => editor.reorderFields(field.id, 'front')} />
          <IconButton icon={<span aria-hidden="true">⤓</span>} label={t('page.paperProfiles.sendToBack')}
            onClick={() => editor.reorderFields(field.id, 'back')} />
          <IconButton icon={<PaperProfileIcon name="copy" />} label={t('page.paperProfiles.duplicateField')}
            onClick={() => editor.duplicateField(field.id)} />
          <IconButton icon={<PaperProfileIcon name="trash" />} label={t('page.paperProfiles.remove')}
            onClick={() => editor.deleteField(field.id)} />
        </span>
      </header>

      <PanelSection title={t('page.paperProfiles.positionAndSize')}>
        <PropRow>
          <Num prefix="X" label={t('page.paperProfiles.fieldXmm')} value={field.xMm} onChange={(xMm) => update({ xMm })} />
          <Num prefix="Y" label={t('page.paperProfiles.fieldYmm')} value={field.yMm} onChange={(yMm) => update({ yMm })} />
          <IconButton icon={<PaperProfileIcon name="align-horizontal" />} label={t('page.paperProfiles.centerHorizontally')}
            onClick={() => editor.centerField(field.id, 'horizontal')} />
          <IconButton icon={<PaperProfileIcon name="align-vertical" />} label={t('page.paperProfiles.centerVertically')}
            onClick={() => editor.centerField(field.id, 'vertical')} />
        </PropRow>
        {field.type === 'barcode' && (
          <PropRow>
            <Num prefix="W" label={t('page.paperProfiles.barcodeWidthMm')} value={field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM}
              normalize={(v) => Math.max(4, Math.min(100, v))} onChange={(barcodeWidthMm) => update({ barcodeWidthMm })} />
            <Num prefix="H" label={t('page.paperProfiles.barcodeHeightMm')} value={field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM}
              normalize={(v) => Math.max(4, Math.min(60, v))} onChange={(barcodeHeightMm) => update({ barcodeHeightMm })} />
          </PropRow>
        )}
        {field.type === 'qrcode' && (
          <PropRow>
            <Num prefix="↔" label={t('page.paperProfiles.qrSizeMm')} value={field.qrSizeMm ?? DEFAULT_QR_SIZE_MM}
              normalize={(v) => Math.max(4, Math.min(100, v))} onChange={(qrSizeMm) => update({ qrSizeMm })} />
          </PropRow>
        )}
        {isStatic && (
          <PropRow>
            <Num prefix="W" label={t('page.paperProfiles.boxWidthMm')} value={field.boxWidthMm ?? DEFAULT_STATIC_BOX_MM.widthMm}
              normalize={(v) => Math.max(0.2, Math.min(500, v))} onChange={(boxWidthMm) => update({ boxWidthMm })} />
            <Num prefix="H" label={t('page.paperProfiles.boxHeightMm')} value={field.boxHeightMm ?? DEFAULT_STATIC_BOX_MM.heightMm}
              normalize={(v) => Math.max(0.2, Math.min(500, v))} onChange={(boxHeightMm) => update({ boxHeightMm })} />
          </PropRow>
        )}
      </PanelSection>

      <PanelSection title={t('page.paperProfiles.fieldRotation')}>
        <RotationRow field={field} update={update} t={t} />
      </PanelSection>

      <PanelSection title={t('page.paperProfiles.fieldAlignmentSection')}>
        <PositionTargetControl form={editor.form} target={positionTarget.target}
          onChange={changeTarget} t={t} />
        <PresetPad presetsLabel="page.paperProfiles.fieldAlignmentSection"
          hint={t('page.paperProfiles.positionPresetHint')}
          disabled={!measureSelection || Boolean(field.locked)}
          onPreset={applyPreset} t={t} activePreset={activePreset} />
      </PanelSection>

      {/* Anchoring is an explicit, per-field relationship — off by default and
          never implied by a preset press — so it owns a titled group of its own
          instead of sharing the placement pad's block. */}
      <PanelSection title={t('page.paperProfiles.anchorSection')}>
        <AnchorControl field={field} t={t} onToggle={toggleAnchor}
          disabled={!measureSelection || Boolean(field.locked)} />
      </PanelSection>

      {isText && (
        <PanelSection title={t('page.paperProfiles.textSection')}>
          <PropRow>
            <Num prefix="pt" label={t('page.paperProfiles.fieldFontSizePt')} value={field.fontSize}
              normalize={clampFontSize} onChange={(fontSize) => update({ fontSize })} />
            <button type="button" className="pp-props__toggle" aria-pressed={field.bold}
              aria-label={t('page.paperProfiles.bold')} title={t('page.paperProfiles.bold')}
              onClick={() => update({ bold: !field.bold })}><strong>B</strong></button>
            <Num prefix="W" label={t('page.paperProfiles.fieldDisplayWidthMm')} value={field.displayWidthMm ?? 0}
              normalize={(v) => Math.max(0, Math.min(500, v))}
              onChange={(v) => update({ displayWidthMm: v > 0 ? v : undefined })} />
            <Num prefix="≡" label={t('page.paperProfiles.fieldMaxLines')} value={field.maxLines ?? 1}
              normalize={(v) => Math.max(1, Math.min(20, Math.round(v)))}
              onChange={(v) => update({ maxLines: v > 1 ? v : undefined })} />
            {/* Shrink-to-fit needs a box to fit into; without W the text keeps its size. */}
            <button type="button" className="pp-props__toggle" aria-pressed={Boolean(field.shrinkToFit)}
              disabled={!field.displayWidthMm || (field.maxLines ?? 1) > 1}
              aria-label={t('page.paperProfiles.shrinkToFit')} title={t('page.paperProfiles.shrinkToFit')}
              onClick={() => update({ shrinkToFit: !field.shrinkToFit })}>
              <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M2 8h4M10 8h4M4 6l2 2-2 2M12 6l-2 2 2 2" />
              </svg>
            </button>
          </PropRow>
        </PanelSection>
      )}

      {/* Text alignment is a different system from field alignment: it moves the
          lines *inside* the field's own box, never the box on the paper. */}
      {isText && (
        <PanelSection title={t('page.paperProfiles.textAlignmentSection')}>
          <PropRow>
            <div className="pp-props__segmented" role="group" aria-label={t('page.paperProfiles.align')}>
              {(['left', 'center', 'right'] as const).map((align) => (
                <button key={align} type="button" aria-pressed={field.align === align}
                  aria-label={t(`page.paperProfiles.align${align[0].toUpperCase()}${align.slice(1)}`)}
                  title={t(`page.paperProfiles.align${align[0].toUpperCase()}${align.slice(1)}`)}
                  onClick={() => update({ align })}>
                  <AlignGlyph align={align} />
                </button>
              ))}
            </div>
            <div className="pp-props__segmented" role="group" aria-label={t('page.paperProfiles.textVerticalAlign')}
              title={t('page.paperProfiles.textVerticalAlignHint')}>
              {VERTICAL_ACTION.map((action) => (
                <button key={action.align} type="button" aria-pressed={(field.verticalAlign ?? 'top') === action.align}
                  aria-label={t(action.label)} title={t(action.label)}
                  onClick={() => update({ verticalAlign: action.align })}>
                  <Glyph path={action.path} />
                </button>
              ))}
            </div>
          </PropRow>
        </PanelSection>
      )}

      <PanelSection title={t('page.paperProfiles.appearanceSection')}>
        <PropRow>
          <input type="color" className="ui-color-field__swatch" value={field.color}
            aria-label={t('page.paperProfiles.fieldColor')} title={t('page.paperProfiles.fieldColor')}
            onChange={(event) => update({ color: event.target.value })} />
          <input type="color" className="ui-color-field__swatch" value={field.bgColor ?? '#ffffff'}
            aria-label={t('page.paperProfiles.fieldBgColor')} title={t('page.paperProfiles.fieldBgColor')}
            onChange={(event) => update({ bgColor: event.target.value })} />
          {field.bgColor && (
            <IconButton icon={<span aria-hidden="true">×</span>} label={t('page.paperProfiles.clearBgColor')}
              onClick={() => update({ bgColor: undefined })} />
          )}
          {field.type === 'shape' && (
            <Num prefix="▢" label={t('page.paperProfiles.borderMm')} value={field.borderMm ?? DEFAULT_STATIC_BOX_MM.borderMm}
              normalize={(v) => Math.max(0, Math.min(10, v))} onChange={(borderMm) => update({ borderMm })} />
          )}
        </PropRow>
      </PanelSection>

      {snapping}
    </>
  );
}

/**
 * Persistent anchoring: the switch that turns a one-time preset into a
 * relationship the document keeps.
 *
 * The two states are written differently on purpose. ON names the corner and the
 * surface and says the field is re-projected when that surface changes size; OFF
 * says the saved coordinates never move - the promise free positioning makes.
 */
function AnchorControl({ field, t, onToggle, disabled }: {
  field: DynamicField;
  t: Translate;
  onToggle: () => void;
  disabled: boolean;
}) {
  const label = t('page.paperProfiles.anchorToggle');
  const target = field.anchor
    ? t(field.anchor.target === 'cell' ? 'page.paperProfiles.positionTargetCell' : 'page.paperProfiles.positionTargetPrintable')
    : '';
  return (
    <>
      <div className="pp-props__row">
        <button type="button" className="pp-props__toggle" aria-pressed={Boolean(field.anchor)}
          aria-label={label} title={label} disabled={disabled} onClick={onToggle}>
          <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M8 2v8M5 7l3 3 3-3M3 13h10" />
          </svg>
        </button>
        <span className="pp-props__label">{label}</span>
      </div>
      <p className="pp-props__label" data-field-anchor={field.anchor ? 'on' : 'off'}
        title={t(field.anchor ? 'page.paperProfiles.anchorOnHint' : 'page.paperProfiles.anchorFreeHint')}>
        {field.anchor
          ? t('page.paperProfiles.anchorOn')
            .replace('{preset}', t(PRESET_LABELS[field.anchor.preset]))
            .replace('{target}', target)
          : t('page.paperProfiles.anchorFree')}
      </p>
    </>
  );
}

/**
 * The six snap switches, persisted in the canvas options.
 *
 * Snapping is canvas-wide behaviour, so the paper context — where nothing else
 * competes for the column — shows the switches as a titled group. The field and
 * multi-selection contexts keep a single collapsed row, so the switches stay
 * reachable without pushing the field's own controls down a 288 px column.
 * Each switch is an icon button with its name as the tooltip, and a disabled
 * switch (no canvas wired up) stays neutral instead of disappearing.
 */
export function SnappingControls({ options, onChange, t, variant = 'field' }: {
  options: Partial<SnapOptions> | undefined;
  onChange: ((patch: Partial<SnapOptions>) => void) | undefined;
  t: Translate;
  /** `paper` renders the group expanded; `field` keeps it behind one summary row. */
  variant?: 'paper' | 'field';
}) {
  const current = snapOptionsOf(options);
  const items: { key: keyof SnapOptions; label: string; hint: string; path: string }[] = [
    { key: 'smartGuides', label: 'page.paperProfiles.snapSmartGuides', hint: 'page.paperProfiles.snapSmartGuidesHint', path: 'M8 2v12M2 8h12' },
    { key: 'snapToPaper', label: 'page.paperProfiles.snapToPaper', hint: 'page.paperProfiles.snapToPaperHint', path: 'M2 3h12v10H2z' },
    { key: 'snapToPrintable', label: 'page.paperProfiles.snapToPrintable', hint: 'page.paperProfiles.snapToPrintableHint', path: 'M4 5h8v6H4z' },
    { key: 'snapToFields', label: 'page.paperProfiles.snapToFields', hint: 'page.paperProfiles.snapToFieldsHint', path: 'M2 3h5v5H2zM9 8h5v5H9z' },
    { key: 'snapToGrid', label: 'page.paperProfiles.snapToGrid', hint: 'page.paperProfiles.snapToGridHint', path: 'M2 6h12M2 10h12M6 2v12M10 2v12' },
    { key: 'rotationSnapping', label: 'page.paperProfiles.snapRotation', hint: 'page.paperProfiles.snapRotationHint', path: 'M3 8a5 5 0 1 0 2-4M3 2v4h4' },
  ];
  const switches = (
    <div className="pp-props__toggle-grid" role="group" aria-label={t('page.paperProfiles.snappingTitle')}
      title={t('page.paperProfiles.snappingHint')}>
      {items.map((item) => {
        const label = t(item.label);
        const hint = t(item.hint);
        return (
          <button key={item.key} type="button"
            aria-pressed={current[item.key]}
            aria-label={label}
            title={`${label}: ${hint}`}
            disabled={!onChange}
            onClick={() => onChange?.({ [item.key]: !current[item.key] } as Partial<SnapOptions>)}>
            <Glyph path={item.path} />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
  if (variant === 'paper') {
    return (
      <PanelSection title={t('page.paperProfiles.snappingTitle')}>
        {switches}
      </PanelSection>
    );
  }
  return (
    <details className="pp-props__details">
      <summary className="pp-props__summary">{t('page.paperProfiles.snappingTitle')}</summary>
      {switches}
    </details>
  );
}

/**
 * One field's own quarter turn, independent of the paper's rotation.
 *
 * Contextual and compact, like the rest of this inspector: it exists only while a
 * field is selected, so no permanent toolbar grows. The angle box accepts any
 * number and normalises on commit; the presets are the four angles the model can
 * store, and the pivot note says which point the field turns about, because a
 * turned field that lands somewhere unexpected is the one thing an operator cannot
 * see from the canvas alone.
 */
function RotationRow({ field, update, t }: {
  field: DynamicField;
  update: (patch: Partial<DynamicField>) => void;
  t: Translate;
}) {
  const rotation = normaliseFieldRotation(field.rotation);
  const pivotHint = `${t('page.paperProfiles.fieldRotationPivot')} ${t('page.paperProfiles.fieldRotationQuarterTurnOnly')}`;
  return (
    <PropRow>
      <label className="pp-props__num" title={`${t('page.paperProfiles.fieldRotationAngle')} · ${pivotHint}`}>
        <span aria-hidden="true">⟳</span>
        <DraftNumberInput
          controlSize="sm"
          step="90"
          aria-label={t('page.paperProfiles.fieldRotationAngle')}
          value={rotation}
          // Any angle is accepted; every edit and the commit snap it through the
          // shared normaliser, so the document only ever holds a quarter turn and
          // one typing burst is one undo step.
          normalize={normaliseFieldRotation}
          onValueChange={(value) => update({ rotation: normaliseFieldRotation(value) })}
        />
      </label>
      <div className="pp-props__segmented" role="group" aria-label={t('page.paperProfiles.fieldRotationPresets')}
        title={pivotHint}>
        {FIELD_ROTATIONS.map((angle) => (
          <button key={angle} type="button" aria-pressed={rotation === angle}
            aria-label={`${angle}°`} title={`${angle}°`}
            onClick={() => update({ rotation: angle })}>
            {angle}°
          </button>
        ))}
      </div>
      <IconButton icon={<span aria-hidden="true">↺</span>} label={t('common.reset')}
        disabled={rotation === 0} onClick={() => update({ rotation: 0 })} />
    </PropRow>
  );
}

function PaperProperties({ editor, t, snapping }: { editor: PaperProfileEditor; t: Translate; snapping: ReactNode }) {
  const { form, ux } = editor;
  const unit = ux.displayUnit;
  const dim = (key: keyof Pick<PaperForm, 'widthMm' | 'heightMm' | 'marginTopMm' | 'marginRightMm' | 'marginBottomMm' | 'marginLeftMm'>, prefix: string, label: string) => (
    <Num prefix={prefix} label={`${t(label)} (${unit})`}
      value={Number(displayValue(form[key], unit, form.dpi))}
      onChange={(value) => editor.patchForm(key, toMillimeters(value, unit, form.dpi))} />
  );
  return (
    <>
      <header className="pp-props__header">
        <PaperProfileIcon name="profile" />
        <strong>{t('page.paperProfiles.paperProperties')}</strong>
        <span className="pp-props__unit">{unit}</span>
      </header>
      <PropRow>
        {dim('widthMm', 'W', 'page.paperProfiles.width')}
        {dim('heightMm', 'H', 'page.paperProfiles.height')}
      </PropRow>
      <div className="pp-props__label">{t('page.paperProfiles.margins')}</div>
      <PropRow>
        {dim('marginTopMm', '↑', 'page.paperProfiles.top')}
        {dim('marginRightMm', '→', 'page.paperProfiles.right')}
        {dim('marginBottomMm', '↓', 'page.paperProfiles.bottom')}
        {dim('marginLeftMm', '←', 'page.paperProfiles.left')}
      </PropRow>
      {snapping}
    </>
  );
}

function PropRow({ children }: { children: ReactNode }) {
  return <div className="pp-props__row">{children}</div>;
}

/** Compact number box with a short prefix, like Figma's "X 12". */
function Num({ prefix, label, value, normalize, onChange }: {
  prefix: string;
  label: string;
  value: number;
  normalize?: (value: number) => number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="pp-props__num" title={label}>
      <span aria-hidden="true">{prefix}</span>
      <DraftNumberInput controlSize="sm" step="0.1" aria-label={label} value={value} normalize={normalize} onValueChange={onChange} />
    </label>
  );
}

const ALIGN_GLYPH = {
  left: 'M2 4h12M2 8h8M2 12h10',
  center: 'M2 4h12M4 8h8M3 12h10',
  right: 'M2 4h12M6 8h8M4 12h10',
} as const;

function AlignGlyph({ align }: { align: keyof typeof ALIGN_GLYPH }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d={ALIGN_GLYPH[align]} />
    </svg>
  );
}
