import { DISPLAY_UNITS, DPI_OPTIONS } from '../model/defaults.js';
import { displayValue, toMillimeters } from '../model/units.js';
import type { PaperForm, PaperProfileLayout } from '../model/types.js';

/** The five numeric tiling fields the layout grid edits. */
type LayoutNumberField = 'columns' | 'cellWidthMm' | 'cellHeightMm' | 'columnGapMm' | 'rowPitchMm';
import { paperLayoutDiagnostic } from '../model/validation.js';
import { formFieldControlName, type PaperProfileFieldMessages } from '../model/saveValidation.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { FormField, Grid, Select, Switch } from '../../../components/ui/index.js';
import { Section } from './editorPrimitives.js';
import { LayoutDiagnosticsCard } from './LayoutDiagnosticsCard.js';
import {
  isMultiColumnEnabled,
  isTilingLayout,
  layoutRemainingWidthMm,
  layoutTotalWidthMm,
  layoutWithAutoWidth,
  layoutWithSizing,
  printableWidthMm,
  resolveLayoutSizing,
} from '../model/layout.js';
import { formatMessage } from '../../../lib/formatMessage.js';
import type { Translate } from './types.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';
import { DraftNumberInput } from './DraftNumberInput.js';
import { normalizeRotation } from '@printerops/shared';
import { useMemo } from 'react';

export function DimensionInput({ editor, field, label, t, error }: {
  editor: PaperProfileEditor;
  field: keyof Pick<PaperForm, 'widthMm' | 'heightMm' | 'gapMm' | 'marginTopMm' | 'marginRightMm' | 'marginBottomMm' | 'marginLeftMm'>;
  label: string;
  t: Translate;
  /** Inline message from the last blocked save. */
  error?: string;
}) {
  const { displayUnit } = editor.ux;
  const valueMm = editor.form[field] ?? 0;
  return (
    <FormField label={`${t(label)} (${displayUnit})`} error={error}>
      {(control) => (
        <DraftNumberInput
          {...control}
          name={formFieldControlName(field)}
          step="any"
          value={Number(displayValue(valueMm, displayUnit, editor.form.dpi))}
          onValueChange={(value) => editor.patchForm(field, toMillimeters(value, displayUnit, editor.form.dpi))}
        />
      )}
    </FormField>
  );
}

function LayoutInput({ editor, field, label, t, error, disabled = false }: {
  editor: PaperProfileEditor;
  field: LayoutNumberField;
  label: string;
  t: Translate;
  error?: string;
  /** Auto sizing owns the cell width: the control shows it but cannot edit it. */
  disabled?: boolean;
}) {
  const layout = editor.form.layout;
  const value = layout?.[field] ?? (field === 'columns' ? 1 : field === 'cellWidthMm'
    ? Math.max(0, editor.form.widthMm - editor.form.marginLeftMm - editor.form.marginRightMm)
    : field === 'cellHeightMm'
      ? Math.max(0, editor.form.heightMm - editor.form.marginTopMm - editor.form.marginBottomMm)
      : field === 'rowPitchMm'
        ? Math.max(0, editor.form.heightMm - editor.form.marginTopMm - editor.form.marginBottomMm + (editor.form.gapMm ?? 0))
        : 0);
  return (
    <FormField label={t(label)} error={error}>
      {(control) => (
        <DraftNumberInput
          {...control}
          name={formFieldControlName(`layout.${field}`)}
          min={field === 'columns' ? 1 : 0}
          step={field === 'columns' ? 1 : 'any'}
          value={value}
          disabled={disabled}
          normalize={field === 'columns' ? (next) => Math.max(1, Math.round(next)) : undefined}
          onValueChange={(next) => {
            const current = layout ?? {
              columns: 1,
              cellWidthMm: printableWidthMm(editor.form),
              cellHeightMm: editor.form.heightMm - editor.form.marginTopMm - editor.form.marginBottomMm,
              columnGapMm: editor.form.gapMm ?? 0,
              rowPitchMm: editor.form.heightMm - editor.form.marginTopMm - editor.form.marginBottomMm + (editor.form.gapMm ?? 0),
            };
            // Auto sizing keeps the cell width equal as columns or the gap move;
            // the layout is still written through the reducer, so it is undoable
            // and it is the real saved document.
            editor.patchForm('layout', layoutWithAutoWidth(editor.form, { ...current, [field]: next }));
          }}
        />
      )}
    </FormField>
  );
}

export function DimensionsSection({ editor, t, anchorRef, fieldErrors }: {
  editor: PaperProfileEditor;
  t: Translate;
  anchorRef: React.RefObject<HTMLDivElement>;
  /** Inline messages from the last blocked save, keyed by form field. */
  fieldErrors?: PaperProfileFieldMessages;
}) {
  const { form, ux } = editor;
  // One shared diagnostic, recomputed on every keystroke, so the card and the
  // save validator can never disagree about whether the layout fits.
  // The fields are part of the layout check: with a tiling active, a field
  // beyond cell 1 is clipped by the printed cell and must be reported.
  const layoutDiagnostic = useMemo(
    () => paperLayoutDiagnostic(form, ux.dynamicFields),
    [form, ux.dynamicFields],
  );
  // The switch decides what the controls show; the totals below are the tiling
  // the printer will actually lay out (see model/layout.ts).
  const layoutEnabled = isMultiColumnEnabled(form.layout);
  const tiling = isTilingLayout(form.layout);
  const sizing = resolveLayoutSizing(form);
  const printableWidth = printableWidthMm(form);
  const totalWidthMm = tiling && form.layout ? layoutTotalWidthMm(form.layout) : 0;
  const remainingWidthMm = tiling && form.layout ? layoutRemainingWidthMm(form, form.layout) : printableWidth;
  return (
    <div ref={anchorRef} className="pp-section-anchor">
      <Section title={t('page.paperProfiles.dimensions')} icon={<PaperProfileIcon name="dimensions" />}
        open={editor.state.sectionsOpen.dimensions}
        onToggle={() => editor.setSection('dimensions', !editor.state.sectionsOpen.dimensions)}>
        <Grid columns={3} gap="md">
          <FormField label={t('page.paperProfiles.displayUnitLabel')}>
            {(control) => (
              <Select
                {...control}
                value={ux.displayUnit}
                onChange={(event) => editor.patchUx('displayUnit', event.target.value as typeof ux.displayUnit)}
              >
                {DISPLAY_UNITS.map((unit) => <option key={unit}>{unit}</option>)}
              </Select>
            )}
          </FormField>

          <DimensionInput editor={editor} field="widthMm" label="page.paperProfiles.width" t={t}
            error={fieldErrors?.widthMm} />
          <DimensionInput editor={editor} field="heightMm" label="page.paperProfiles.height" t={t}
            error={fieldErrors?.heightMm} />
          <DimensionInput editor={editor} field="gapMm" label="page.paperProfiles.gap" t={t}
            error={fieldErrors?.gapMm} />

          <FormField label={t('page.paperProfiles.orientation')}>
            {(control) => (
              <Select
                {...control}
                value={form.orientation}
                onChange={(event) => {
                  const orientation = event.target.value as typeof form.orientation;
                  if (orientation === form.orientation) return;
                  editor.patchForm('orientation', orientation);
                }}
              >
                <option value="portrait">{t('page.paperProfiles.portrait')}</option>
                <option value="landscape">{t('page.paperProfiles.landscape')}</option>
              </Select>
            )}
          </FormField>

          <FormField label={t('page.paperProfiles.dpi')} error={fieldErrors?.dpi}>
            {(control) => (
              <Select
                {...control}
                name={formFieldControlName('dpi')}
                value={form.dpi}
                onChange={(event) => editor.patchForm('dpi', Number(event.target.value))}
              >
                {DPI_OPTIONS.map((dpi) => <option key={dpi} value={dpi}>{dpi} dpi</option>)}
              </Select>
            )}
          </FormField>

          <FormField label={t('page.paperProfiles.unitStorageLabel')}>
            {(control) => (
              <Select
                {...control}
                value={form.unit}
                onChange={(event) => editor.patchForm('unit', event.target.value as typeof form.unit)}
              >
                <option value="mm">mm</option>
                <option value="inch">inch</option>
              </Select>
            )}
          </FormField>
          <FormField label={t('page.paperProfiles.rotation')} error={fieldErrors?.rotation}>
            {(control) => (
              <div className="pp-rotation-control">
                <DraftNumberInput
                  {...control}
                  name={formFieldControlName('rotation')}
                  min={0}
                  max={359.999}
                  step="any"
                  value={form.rotation ?? 0}
                  normalize={normalizeRotation}
                  onValueChange={(value) => editor.patchForm('rotation', value)}
                />
                <div className="pp-rotation-presets" role="group" aria-label={t('page.paperProfiles.rotationPresets')}>
                  {[0, 90, 180, 270].map((angle) => (
                    <button
                      key={angle}
                      type="button"
                      className={`pp-rotation-preset${(form.rotation ?? 0) === angle ? ' is-active' : ''}`}
                      aria-pressed={(form.rotation ?? 0) === angle}
                      onClick={() => editor.patchForm('rotation', angle)}
                    >
                      {angle}°
                    </button>
                  ))}
                </div>
              </div>
            )}
          </FormField>

          <Switch
            label={t('page.paperProfiles.flipHorizontal')}
            onLabel={t('status.on')}
            offLabel={t('status.off')}
            checked={Boolean(form.flipHorizontal)}
            onChange={(event) => editor.patchForm('flipHorizontal', event.target.checked)}
          />

          <Switch
            label={t('page.paperProfiles.flipVertical')}
            onLabel={t('status.on')}
            offLabel={t('status.off')}
            checked={Boolean(form.flipVertical)}
            onChange={(event) => editor.patchForm('flipVertical', event.target.checked)}
          />
        </Grid>
        <div className="pp-layout-controls" data-layout-enabled={layoutEnabled ? 'true' : 'false'}>
          <div className="pp-layout-controls__heading">
            <strong>{t('page.paperProfiles.layoutTitle')}</strong>
            <span>{t(layoutEnabled ? 'page.paperProfiles.layoutEnabledHint' : 'page.paperProfiles.layoutDisabledHint')}</span>
          </div>
          <Switch
            name={formFieldControlName('layout.enabled')}
            label={t('page.paperProfiles.layoutEnable')}
            description={t(layoutEnabled ? 'page.paperProfiles.layoutHint' : 'page.paperProfiles.layoutEnableHint')}
            onLabel={t('status.on')}
            offLabel={t('status.off')}
            checked={layoutEnabled}
            onChange={(event) => editor.setMultiColumn(event.target.checked)}
          />
          {layoutEnabled && (
            <>
              {/* Equal width vs manual sizing sits with the numbers it governs. */}
              <div className="pp-rotation-presets" role="group" aria-label={t('page.paperProfiles.layoutSizing')}>
                {(['auto', 'manual'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={`pp-rotation-preset${sizing === mode ? ' is-active' : ''}`}
                    aria-pressed={sizing === mode}
                    onClick={() => editor.patchForm('layout', layoutWithSizing(form, mode))}
                  >
                    {t(mode === 'auto' ? 'page.paperProfiles.layoutSizingAuto' : 'page.paperProfiles.layoutSizingManual')}
                  </button>
                ))}
              </div>
              <p className="pp-layout-summary">{t('page.paperProfiles.layoutSizingHint')}</p>
              <Grid columns={3} gap="md">
                <LayoutInput editor={editor} field="columns" label="page.paperProfiles.layoutColumns" t={t}
                  error={fieldErrors?.['layout.columns']} />
                <LayoutInput editor={editor} field="cellWidthMm" label="page.paperProfiles.layoutCellWidth" t={t}
                  error={fieldErrors?.['layout.cellWidthMm']} disabled={sizing === 'auto'} />
                <LayoutInput editor={editor} field="cellHeightMm" label="page.paperProfiles.layoutCellHeight" t={t}
                  error={fieldErrors?.['layout.cellHeightMm']} />
                <LayoutInput editor={editor} field="columnGapMm" label="page.paperProfiles.layoutColumnGap" t={t}
                  error={fieldErrors?.['layout.columnGapMm']} />
                <LayoutInput editor={editor} field="rowPitchMm" label="page.paperProfiles.layoutRowPitch" t={t}
                  error={fieldErrors?.['layout.rowPitchMm']} />
              </Grid>
              <div className="pp-layout-summary" role="status">
                <span>
                  {t('page.paperProfiles.layoutUsedWidth')}
                  {': '}
                  {totalWidthMm.toFixed(2)} / {printableWidth.toFixed(2)} mm
                </span>
                {' · '}
                <span data-layout-remaining-mm={remainingWidthMm.toFixed(2)}>
                  {remainingWidthMm >= 0
                    ? `${t('page.paperProfiles.layoutRemaining')}: ${remainingWidthMm.toFixed(2)} mm`
                    : formatMessage(t('page.paperProfiles.layoutOverflowWidth'), { mm: Math.abs(remainingWidthMm).toFixed(2) })}
                </span>
              </div>
            </>
          )}
          <LayoutDiagnosticsCard editor={editor} diagnostic={layoutDiagnostic} t={t} />
        </div>
      </Section>
    </div>
  );
}
