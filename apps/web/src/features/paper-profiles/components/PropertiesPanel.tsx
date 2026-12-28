import { useState, type ReactNode } from 'react';
import { FIELD_ROTATIONS } from '@printerops/domain';
import {
  DEFAULT_STATIC_BOX_MM,
  IMAGE_DATA_URI_PATTERN,
  isStaticFieldType,
  MAX_IMAGE_DATA_URI_CHARS,
  normaliseFieldRotation,
} from '@printerops/shared';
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
  DynamicFieldBarcodeSymbology,
  DynamicFieldType,
  FieldPositionPreset,
  FieldPositionTarget,
  PaperForm,
  TextVerticalAlign,
} from '../model/types.js';
import { DraftNumberInput } from './DraftNumberInput.js';
import { IconButton } from './editorPrimitives.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';
import { RepeatGroupSelectionAction } from '../studio/RepeatGroupInspector.js';
import type { Translate } from './types.js';
import { perfBegin, perfEnd } from '../model/perfTrace.js';

/**
 * Figma/Canva-style contextual inspector beside the canvas: the selected
 * field's properties, or the paper's when nothing is selected.
 *
 * Notice: all copy translates exclusively via the `t` prop (never `useLocale`)
 * so isolated SSR/unit renders work identically with or without `<LocaleProvider>`.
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

const QUICK_INK_COLORS = [
  '#000000',
  '#0f172a',
  '#0e7490',
  '#991b1b',
  '#166534',
  '#525b6c',
] as const;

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
      <RepeatGroupSelectionAction editor={editor} t={t} />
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

function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="pp-props__section">
      <h4 className="pp-props__section-title">{title}</h4>
      {children}
    </section>
  );
}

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

function PresetPad({ presetsLabel, hint, disabled, onPreset, t, activePreset }: {
  presetsLabel: string;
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

function InspectorImageInput({ onUpdate, t }: { onUpdate: (patch: Partial<DynamicField>) => void; t: Translate }) {
  const [error, setError] = useState(false);
  return (
    <div className="pp-props__field">
      <input
        type="file"
        accept="image/png,image/jpeg"
        aria-label={t('page.paperProfiles.imageFile')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => {
            const uri = String(reader.result);
            const ok = IMAGE_DATA_URI_PATTERN.test(uri) && uri.length <= MAX_IMAGE_DATA_URI_CHARS;
            setError(!ok);
            if (ok) onUpdate({ imageDataUri: uri });
          };
          reader.readAsDataURL(file);
        }}
      />
      {error && <small role="alert" style={{ color: 'var(--state-danger-text)' }}>{t('page.paperProfiles.imageTooLarge')}</small>}
    </div>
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
    if (field.anchor) applyAnchor(preset, positionTarget.target);
  };

  const toggleAnchor = () => {
    if (field.anchor) {
      editor.clearFieldAnchors([field.id]);
      return;
    }
    applyAnchor(activePreset ?? 'top-left', positionTarget.target);
  };

  const changeTarget = (next: FieldPositionTarget) => {
    positionTarget.setTarget(next);
    if (!field.anchor) return;
    applyAnchor(field.anchor.preset, next);
  };

  return (
    <>
      <header className="pp-props__header pp-props__header--field">
        <span className="pp-field-type-badge">{field.type === 'qrcode' ? 'QR' : field.type}</span>
        <strong>{field.label || field.key || t('page.paperProfiles.untitledField')}</strong>
        <span className="pp-props__actions">
          <IconButton
            icon={<PaperProfileIcon name={field.locked ? 'lock' : 'unlock'} />}
            label={t(field.locked ? 'page.paperProfiles.unlockField' : 'page.paperProfiles.lockField')}
            active={Boolean(field.locked)}
            onClick={() => editor.toggleLock(field.id)}
          />
          <IconButton
            icon={<PaperProfileIcon name="bring-front" />}
            label={t('page.paperProfiles.bringToFront')}
            onClick={() => editor.reorderFields(field.id, 'front')}
          />
          <IconButton
            icon={<PaperProfileIcon name="send-back" />}
            label={t('page.paperProfiles.sendToBack')}
            onClick={() => editor.reorderFields(field.id, 'back')}
          />
          <IconButton
            icon={<PaperProfileIcon name="copy" />}
            label={t('page.paperProfiles.duplicateField')}
            onClick={() => editor.duplicateField(field.id)}
          />
          <IconButton
            icon={<PaperProfileIcon name="trash" />}
            label={t('page.paperProfiles.remove')}
            onClick={() => editor.deleteField(field.id)}
          />
        </span>
      </header>

      <PanelSection title={t('studio.inspector.contentSection')}>
        <div className={field.type === 'barcode' ? 'pp-props__pair' : undefined}>
          <select
            aria-label={t('page.paperProfiles.fieldType')}
            value={field.type}
            onChange={(event) => {
              const nextType = event.target.value as DynamicFieldType;
              const patch: Partial<DynamicField> = { type: nextType };
              if (nextType === 'barcode' && field.barcodeHeightMm == null) patch.barcodeHeightMm = DEFAULT_BARCODE_HEIGHT_MM;
              if (nextType === 'barcode' && field.barcodeWidthMm == null) patch.barcodeWidthMm = DEFAULT_BARCODE_WIDTH_MM;
              if (nextType === 'qrcode' && field.qrSizeMm == null) patch.qrSizeMm = DEFAULT_QR_SIZE_MM;
              if (isStaticFieldType(nextType) && field.boxWidthMm == null) {
                Object.assign(patch, { boxWidthMm: DEFAULT_STATIC_BOX_MM.widthMm, boxHeightMm: DEFAULT_STATIC_BOX_MM.heightMm });
              }
              update(patch);
            }}
            className="ui-select ui-select--sm"
          >
            <option value="text">{t('page.paperProfiles.fieldTypeText')}</option>
            <option value="barcode">{t('page.paperProfiles.fieldTypeBarcode')}</option>
            <option value="qrcode">{t('page.paperProfiles.fieldTypeQrcode')}</option>
            <option value="date">{t('page.paperProfiles.fieldTypeDate')}</option>
            <option value="number">{t('page.paperProfiles.fieldTypeNumber')}</option>
            <option value="shape">{t('page.paperProfiles.fieldTypeShape')}</option>
            <option value="image">{t('page.paperProfiles.fieldTypeImage')}</option>
          </select>
          {field.type === 'barcode' && (
            <select
              aria-label={t('page.paperProfiles.barcodeSymbology')}
              value={field.barcodeSymbology ?? 'code128'}
              onChange={(event) => update({ barcodeSymbology: event.target.value as DynamicFieldBarcodeSymbology })}
              className="ui-select ui-select--sm"
            >
              <option value="code128">{t('page.paperProfiles.symbologyCode128')}</option>
              <option value="code39">{t('page.paperProfiles.symbologyCode39')}</option>
              <option value="ean13">{t('page.paperProfiles.symbologyEan13')}</option>
              <option value="datamatrix">{t('page.paperProfiles.symbologyDatamatrix')}</option>
            </select>
          )}
        </div>
        {field.type === 'image' && <InspectorImageInput onUpdate={update} t={t} />}
        {!isStatic && (
          <label className="pp-props__field">
            <span className="pp-props__field-label">{t('studio.inspector.sampleText')}</span>
            <input
              type="text"
              className="ui-input ui-input--sm"
              aria-label={t('studio.inspector.sampleText')}
              value={field.defaultValue}
              placeholder={field.label || field.key || t('page.paperProfiles.untitledField')}
              onChange={(event) => update({ defaultValue: event.target.value })}
            />
          </label>
        )}
        <div className="pp-props__pair">
          <label className="pp-props__field">
            <span className="pp-props__field-label">{t('studio.inspector.fieldName')}</span>
            <input
              type="text"
              className="ui-input ui-input--sm"
              aria-label={t('studio.inspector.fieldName')}
              value={field.label}
              onChange={(event) => update({ label: event.target.value })}
            />
          </label>
          <label className="pp-props__field">
            <span className="pp-props__field-label">{t('studio.inspector.dataKey')}</span>
            <input
              type="text"
              className="ui-input ui-input--sm pp-props__mono-input"
              aria-label={t('studio.inspector.dataKey')}
              value={field.key}
              onChange={(event) => update({ key: event.target.value })}
            />
          </label>
        </div>
      </PanelSection>

      {isText && (
        <PanelSection title={t('page.paperProfiles.textSection')}>
          <div className="pp-props__typo-row">
            <Num prefix="pt" label={t('page.paperProfiles.fieldFontSizePt')} value={field.fontSize}
              normalize={clampFontSize} onChange={(fontSize) => update({ fontSize })} />
            <button type="button" className="pp-props__toggle" aria-pressed={field.bold}
              aria-label={t('page.paperProfiles.bold')} title={t('page.paperProfiles.bold')}
              onClick={() => update({ bold: !field.bold })}><strong>B</strong></button>
          </div>
          <div className="pp-props__typo-row">
            <Num prefix="W" label={t('page.paperProfiles.fieldDisplayWidthMm')} value={field.displayWidthMm ?? 0}
              normalize={(v) => Math.max(0, Math.min(500, v))}
              onChange={(v) => update({ displayWidthMm: v > 0 ? v : undefined })} />
            <Num prefix="≡" label={t('page.paperProfiles.fieldMaxLines')} value={field.maxLines ?? 1}
              normalize={(v) => Math.max(1, Math.min(20, Math.round(v)))}
              onChange={(v) => update({ maxLines: v > 1 ? v : undefined })} />
            <button type="button" className="pp-props__toggle" aria-pressed={Boolean(field.shrinkToFit)}
              disabled={!field.displayWidthMm || (field.maxLines ?? 1) > 1}
              aria-label={t('page.paperProfiles.shrinkToFit')} title={t('page.paperProfiles.shrinkToFit')}
              onClick={() => update({ shrinkToFit: !field.shrinkToFit })}>
              <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M2 8h4M10 8h4M4 6l2 2-2 2M12 6l-2 2 2 2" />
              </svg>
            </button>
          </div>
        </PanelSection>
      )}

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
        <div className="pp-props__swatches" role="group" aria-label={t('studio.inspector.quickColors')}>
          {QUICK_INK_COLORS.map((hex) => {
            const active = field.color.toLowerCase() === hex;
            return (
              <button
                key={hex}
                type="button"
                className="pp-props__swatch-dot"
                aria-label={`${t('page.paperProfiles.fieldColor')} ${hex.toUpperCase()}`}
                aria-pressed={active}
                title={hex.toUpperCase()}
                style={{ backgroundColor: hex }}
                onClick={() => update({ color: hex })}
              />
            );
          })}
        </div>
        <div className="pp-props__color-list">
          <label className="pp-props__color-chip">
            <input type="color" className="ui-color-field__swatch pp-props__swatch" value={field.color}
              aria-label={t('page.paperProfiles.fieldColor')} title={t('page.paperProfiles.fieldColor')}
              onChange={(event) => update({ color: event.target.value })} />
            <span className="pp-props__color-meta">
              <span className="pp-props__color-name">{t('studio.inspector.textColor')}</span>
              <span className="pp-props__color-hex">{field.color.toUpperCase()}</span>
            </span>
          </label>
          <div className="pp-props__color-chip">
            <input type="color" className="ui-color-field__swatch pp-props__swatch" value={field.bgColor ?? '#ffffff'}
              aria-label={t('page.paperProfiles.fieldBgColor')} title={t('page.paperProfiles.fieldBgColor')}
              onChange={(event) => update({ bgColor: event.target.value })} />
            <span className="pp-props__color-meta">
              <span className="pp-props__color-name">{t('studio.inspector.bgColor')}</span>
              <span className="pp-props__color-hex">
                {field.bgColor ? field.bgColor.toUpperCase() : t('studio.inspector.transparent')}
              </span>
            </span>
            {field.bgColor && (
              <IconButton icon={<span aria-hidden="true">×</span>} label={t('page.paperProfiles.clearBgColor')}
                onClick={() => update({ bgColor: undefined })} />
            )}
          </div>
          {field.type === 'shape' && (
            <PropRow>
              <Num prefix="▢" label={t('page.paperProfiles.borderMm')} value={field.borderMm ?? DEFAULT_STATIC_BOX_MM.borderMm}
                normalize={(v) => Math.max(0, Math.min(10, v))} onChange={(borderMm) => update({ borderMm })} />
            </PropRow>
          )}
        </div>
      </PanelSection>

      <PanelSection title={t('page.paperProfiles.positionAndSize')}>
        <div className="pp-props__pair">
          <Num prefix="X" label={t('page.paperProfiles.fieldXmm')} value={field.xMm} onChange={(xMm) => update({ xMm })} />
          <Num prefix="Y" label={t('page.paperProfiles.fieldYmm')} value={field.yMm} onChange={(yMm) => update({ yMm })} />
        </div>
        {field.type === 'barcode' && (
          <div className="pp-props__pair">
            <Num prefix="W" label={t('page.paperProfiles.barcodeWidthMm')} value={field.barcodeWidthMm ?? DEFAULT_BARCODE_WIDTH_MM}
              normalize={(v) => Math.max(4, Math.min(100, v))} onChange={(barcodeWidthMm) => update({ barcodeWidthMm })} />
            <Num prefix="H" label={t('page.paperProfiles.barcodeHeightMm')} value={field.barcodeHeightMm ?? DEFAULT_BARCODE_HEIGHT_MM}
              normalize={(v) => Math.max(4, Math.min(60, v))} onChange={(barcodeHeightMm) => update({ barcodeHeightMm })} />
          </div>
        )}
        {field.type === 'qrcode' && (
          <PropRow>
            <Num prefix="↔" label={t('page.paperProfiles.qrSizeMm')} value={field.qrSizeMm ?? DEFAULT_QR_SIZE_MM}
              normalize={(v) => Math.max(4, Math.min(100, v))} onChange={(qrSizeMm) => update({ qrSizeMm })} />
          </PropRow>
        )}
        {isStatic && (
          <div className="pp-props__pair">
            <Num prefix="W" label={t('page.paperProfiles.boxWidthMm')} value={field.boxWidthMm ?? DEFAULT_STATIC_BOX_MM.widthMm}
              normalize={(v) => Math.max(0.2, Math.min(500, v))} onChange={(boxWidthMm) => update({ boxWidthMm })} />
            <Num prefix="H" label={t('page.paperProfiles.boxHeightMm')} value={field.boxHeightMm ?? DEFAULT_STATIC_BOX_MM.heightMm}
              normalize={(v) => Math.max(0.2, Math.min(500, v))} onChange={(boxHeightMm) => update({ boxHeightMm })} />
          </div>
        )}
        <div className="pp-props__center-row">
          <button
            type="button"
            className="pp-props__center-btn"
            aria-label={t('page.paperProfiles.centerHorizontally')}
            title={t('page.paperProfiles.centerHorizontally')}
            onClick={() => editor.centerField(field.id, 'horizontal')}
          >
            <PaperProfileIcon name="align-horizontal" />
            <span>{t('studio.inspector.centerH')}</span>
          </button>
          <button
            type="button"
            className="pp-props__center-btn"
            aria-label={t('page.paperProfiles.centerVertically')}
            title={t('page.paperProfiles.centerVertically')}
            onClick={() => editor.centerField(field.id, 'vertical')}
          >
            <PaperProfileIcon name="align-vertical" />
            <span>{t('studio.inspector.centerV')}</span>
          </button>
        </div>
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

      <PanelSection title={t('page.paperProfiles.anchorSection')}>
        <div className="pp-props__anchor-card">
          <AnchorControl field={field} t={t} onToggle={toggleAnchor}
            disabled={!measureSelection || Boolean(field.locked)} />
        </div>
      </PanelSection>

      <RepeatGroupSelectionAction editor={editor} field={field} t={t} />

      {snapping}
    </>
  );
}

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

export function SnappingControls({ options, onChange, t, variant = 'field' }: {
  options: Partial<SnapOptions> | undefined;
  onChange: ((patch: Partial<SnapOptions>) => void) | undefined;
  t: Translate;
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

function RotationRow({ field, update, t }: {
  field: DynamicField;
  update: (patch: Partial<DynamicField>) => void;
  t: Translate;
}) {
  const rotation = normaliseFieldRotation(field.rotation);
  const pivotHint = `${t('page.paperProfiles.fieldRotationPivot')} ${t('page.paperProfiles.fieldRotationQuarterTurnOnly')}`;
  return (
    <div className="pp-props__rotation-stack">
      <div className="pp-props__rotation-top">
        <label className="pp-props__num" title={`${t('page.paperProfiles.fieldRotationAngle')} · ${pivotHint}`}>
          <span aria-hidden="true">⟳</span>
          <DraftNumberInput
            controlSize="sm"
            step="90"
            aria-label={t('page.paperProfiles.fieldRotationAngle')}
            value={rotation}
            normalize={normaliseFieldRotation}
            onValueChange={(value) => update({ rotation: normaliseFieldRotation(value) })}
          />
        </label>
        <IconButton icon={<span aria-hidden="true">↺</span>} label={t('common.reset')}
          disabled={rotation === 0} onClick={() => update({ rotation: 0 })} />
      </div>
      <div className="pp-props__segmented pp-props__rotation-grid" role="group"
        aria-label={t('page.paperProfiles.fieldRotationPresets')} title={pivotHint}>
        {FIELD_ROTATIONS.map((angle) => (
          <button key={angle} type="button" aria-pressed={rotation === angle}
            aria-label={`${angle}°`} title={`${angle}°`}
            onClick={() => update({ rotation: angle })}>
            {angle}°
          </button>
        ))}
      </div>
    </div>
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
