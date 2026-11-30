import { DISPLAY_UNITS, DPI_OPTIONS } from '../model/defaults.js';
import { displayValue, toMillimeters } from '../model/units.js';
import type { PaperForm, PaperProfileLayout } from '../model/types.js';
import { formFieldControlName, type PaperProfileFieldMessages } from '../model/saveValidation.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { FormField, Grid, Select, Switch } from '../../../components/ui/index.js';
import { Section } from './editorPrimitives.js';
import type { Translate } from './types.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';
import { DraftNumberInput } from './DraftNumberInput.js';
import { normalizeRotation } from '@printerops/shared';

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

function LayoutInput({ editor, field, label, t, error }: {
  editor: PaperProfileEditor;
  field: keyof PaperProfileLayout;
  label: string;
  t: Translate;
  error?: string;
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
          normalize={field === 'columns' ? (next) => Math.max(1, Math.round(next)) : undefined}
          onValueChange={(next) => {
            const current = layout ?? {
              columns: 1,
              cellWidthMm: editor.form.widthMm - editor.form.marginLeftMm - editor.form.marginRightMm,
              cellHeightMm: editor.form.heightMm - editor.form.marginTopMm - editor.form.marginBottomMm,
              columnGapMm: editor.form.gapMm ?? 0,
              rowPitchMm: editor.form.heightMm - editor.form.marginTopMm - editor.form.marginBottomMm + (editor.form.gapMm ?? 0),
            };
            editor.patchForm('layout', {
              ...current,
              [field]: next,
            });
          }}
        />
      )}
    </FormField>
  );
}

function layoutIssues(form: PaperForm): string[] {
  const layout = form.layout;
  if (!layout) return [];
  const printableWidth = form.widthMm - form.marginLeftMm - form.marginRightMm;
  const printableHeight = form.heightMm - form.marginTopMm - form.marginBottomMm;
  const usedWidth = layout.columns * layout.cellWidthMm + Math.max(0, layout.columns - 1) * layout.columnGapMm;
  const issues: string[] = [];
  if (!Number.isInteger(layout.columns) || layout.columns < 1) issues.push('page.paperProfiles.layoutColumnsInvalid');
  if (layout.cellWidthMm <= 0 || layout.cellHeightMm <= 0 || layout.rowPitchMm <= 0) issues.push('page.paperProfiles.layoutValuesInvalid');
  if (layout.columnGapMm < 0) issues.push('page.paperProfiles.layoutGapInvalid');
  if (usedWidth > printableWidth + 0.0001) issues.push('page.paperProfiles.layoutWidthInvalid');
  if (layout.cellHeightMm > printableHeight + 0.0001) issues.push('page.paperProfiles.layoutHeightInvalid');
  if (layout.rowPitchMm < layout.cellHeightMm) issues.push('page.paperProfiles.layoutPitchInvalid');
  return issues;
}

export function DimensionsSection({ editor, t, anchorRef, fieldErrors }: {
  editor: PaperProfileEditor;
  t: Translate;
  anchorRef: React.RefObject<HTMLDivElement>;
  /** Inline messages from the last blocked save, keyed by form field. */
  fieldErrors?: PaperProfileFieldMessages;
}) {
  const { form, ux } = editor;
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
        <div className="pp-layout-controls">
          <div className="pp-layout-controls__heading">
            <strong>{t('page.paperProfiles.layoutTitle')}</strong>
            <span>{t('page.paperProfiles.layoutHint')}</span>
          </div>
          <Grid columns={3} gap="md">
            <LayoutInput editor={editor} field="columns" label="page.paperProfiles.layoutColumns" t={t}
              error={fieldErrors?.['layout.columns']} />
            <LayoutInput editor={editor} field="cellWidthMm" label="page.paperProfiles.layoutCellWidth" t={t}
              error={fieldErrors?.['layout.cellWidthMm']} />
            <LayoutInput editor={editor} field="cellHeightMm" label="page.paperProfiles.layoutCellHeight" t={t}
              error={fieldErrors?.['layout.cellHeightMm']} />
            <LayoutInput editor={editor} field="columnGapMm" label="page.paperProfiles.layoutColumnGap" t={t}
              error={fieldErrors?.['layout.columnGapMm']} />
            <LayoutInput editor={editor} field="rowPitchMm" label="page.paperProfiles.layoutRowPitch" t={t}
              error={fieldErrors?.['layout.rowPitchMm']} />
          </Grid>
          <div className="pp-layout-summary" role="status">
            {editor.form.layout
              ? `${t('page.paperProfiles.layoutUsedWidth')}: ${(editor.form.layout.columns * editor.form.layout.cellWidthMm + Math.max(0, editor.form.layout.columns - 1) * editor.form.layout.columnGapMm).toFixed(2)} / ${Math.max(0, editor.form.widthMm - editor.form.marginLeftMm - editor.form.marginRightMm).toFixed(2)} mm`
              : t('page.paperProfiles.layoutSingleColumn')}
          </div>
          {layoutIssues(editor.form).map((issue) => <div className="pp-layout-error" role="alert" key={issue}>{t(issue)}</div>)}
        </div>
      </Section>
    </div>
  );
}
