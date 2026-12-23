/**
 * The layout diagnostics card.
 *
 * One compact block instead of a red error strip: it shows the numbers the
 * shared diagnostic computed (paper, printable area, what the cells need, how
 * far they overflow per side in mm and dots), the calculation, the setting to
 * change, and the fixes as explicit buttons. Applying a fix patches the form
 * through the editor reducer, so it is a normal undoable edit and the operator
 * never has their physical dimensions changed behind their back.
 *
 * It is deliberately a plain card inside the Dimensions section, not another
 * toolbar: the operator is already looking at the layout fields.
 */

import type { PaperLayoutDiagnostic, PaperLayoutFix, PaperLayoutSetting } from '@printerops/shared';
import { Button } from '../../../components/ui/index.js';
import { formatMessage } from '../../../lib/formatMessage.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import type { PaperProfileLayout } from '../model/types.js';
import { formFieldControlName, type PaperProfileFormField } from '../model/saveValidation.js';
import type { Translate } from './types.js';

/** CSS class the "go to setting" link puts on the responsible control. */
export const LAYOUT_TARGET_CLASS = 'is-layout-diagnostic-target';

const CATEGORY_KEYS: Record<PaperLayoutDiagnostic['category'], string> = {
  'layout-overflow': 'layout.diagnostic.category.layoutOverflow',
  'field-outside-cell': 'layout.diagnostic.category.fieldOutsideCell',
  'physical-limit': 'layout.diagnostic.category.physicalLimit',
  'invalid-setting': 'layout.diagnostic.category.invalidSetting',
  'internal-calculation-error': 'layout.diagnostic.category.internal',
  'layout-disabled': 'layout.diagnostic.category.layoutDisabled',
};

/** The editor control that owns a setting key. */
function formFieldForSetting(setting: PaperLayoutSetting): PaperProfileFormField | null {
  switch (setting) {
    case 'layout':
      return 'layout.columns';
    case 'widthMm':
    case 'heightMm':
    case 'marginTopMm':
    case 'marginRightMm':
    case 'marginBottomMm':
    case 'marginLeftMm':
    case 'layout.enabled':
    case 'layout.columns':
    case 'layout.cellWidthMm':
    case 'layout.cellHeightMm':
    case 'layout.columnGapMm':
    case 'layout.rowPitchMm':
      return setting;
    default:
      return null;
  }
}

/** Focus, scroll to and briefly highlight the setting a diagnostic blames. */
export function focusLayoutSetting(setting: PaperLayoutSetting): boolean {
  const field = formFieldForSetting(setting);
  if (!field) return false;
  return focusLayoutField(field);
}

function focusLayoutField(field: PaperProfileFormField): boolean {
  const name = formFieldControlName(field);
  const element = document.querySelector<HTMLElement>(`[name="${name}"]`);
  if (!element) return false;
  if (typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'nearest' });
  element.focus();
  element.classList.add(LAYOUT_TARGET_CLASS);
  window.setTimeout(() => element.classList.remove(LAYOUT_TARGET_CLASS), 1600);
  return true;
}

function currentLayout(editor: PaperProfileEditor): PaperProfileLayout {
  const form = editor.form;
  return form.layout ?? {
    columns: 1,
    cellWidthMm: Math.max(0, form.widthMm - form.marginLeftMm - form.marginRightMm),
    cellHeightMm: Math.max(0, form.heightMm - form.marginTopMm - form.marginBottomMm),
    columnGapMm: 0,
    rowPitchMm: Math.max(0, form.heightMm - form.marginTopMm - form.marginBottomMm + (form.gapMm ?? 0)),
  };
}

/**
 * Apply one offered fix through the reducer. Every branch is a normal form
 * patch, so Ctrl+Z undoes it and the dirty/save flow is unchanged.
 */
export function applyLayoutFix(editor: PaperProfileEditor, fix: PaperLayoutFix): void {
  const patchLayout = (patch: Partial<PaperProfileLayout>) => {
    editor.patchForm('layout', { ...currentLayout(editor), ...patch });
  };
  switch (fix.action) {
    case 'set-cell-width':
      patchLayout({ cellWidthMm: fix.valueMm ?? 0 });
      return;
    case 'set-cell-height':
      patchLayout({ cellHeightMm: fix.valueMm ?? 0 });
      return;
    case 'set-column-gap':
      patchLayout({ columnGapMm: fix.valueMm ?? 0 });
      return;
    case 'set-row-pitch':
      patchLayout({ rowPitchMm: fix.valueMm ?? 0 });
      return;
    case 'set-columns':
      if (fix.columns === undefined) return;
      if (fix.columns <= 1) {
        // One column is the single-label workflow: switch multi-column off but
        // keep the operator's numbers for a later reactivation.
        editor.patchForm('layout', { ...currentLayout(editor), columns: 1, enabled: false });
        return;
      }
      patchLayout({ columns: fix.columns });
      return;
    case 'enable-multi-column':
      // The fix really flips the persisted switch (and gives a one-column block
      // a tiling); it is a normal reducer patch, so it is undoable.
      editor.setMultiColumn(true, fix.columns);
      return;
    case 'set-margins': {
      const settings = fix.settings ?? [fix.setting];
      for (const setting of settings) {
        if (setting === 'marginTopMm' || setting === 'marginRightMm'
          || setting === 'marginBottomMm' || setting === 'marginLeftMm') {
          editor.patchForm(setting, fix.valueMm ?? 0);
        }
      }
      return;
    }
    case 'reset-cell':
      patchLayout({
        cellWidthMm: fix.valueMm ?? 0,
        cellHeightMm: fix.value2Mm ?? 0,
        columnGapMm: 0,
        rowPitchMm: (fix.value2Mm ?? 0) + Math.max(0, editor.form.gapMm ?? 0),
      });
      return;
    case 'focus-field':
      // Navigation only: the operator moves the field, never the card.
      if (fix.fieldId) editor.selectField(fix.fieldId);
      return;
    case 'remove-layout':
      editor.patchForm('layout', undefined);
      return;
    default:
      return;
  }
}

function sizeText(size: { widthMm: number; heightMm: number; widthDots: number; heightDots: number }, t: Translate): string {
  return formatMessage(t('layout.diagnostic.value.size'), {
    widthMm: size.widthMm.toFixed(2),
    heightMm: size.heightMm.toFixed(2),
    widthDots: size.widthDots,
    heightDots: size.heightDots,
  });
}

function diagnosticSentence(diagnostic: PaperLayoutDiagnostic, t: Translate): string {
  const params: Record<string, string | number> = { ...diagnostic.messageParams };
  if (diagnostic.messageKey === 'layout.diagnostic.overflow') {
    const widthBroken = diagnostic.overflow.widthMm > 0;
    const heightBroken = diagnostic.overflow.heightMm > 0;
    // The stored message is written for one axis; when both overflow, name the
    // width first and rely on the per-axis rows below for the second number.
    params['requiredMm'] = (widthBroken ? diagnostic.required.widthMm : diagnostic.required.heightMm).toFixed(2);
    params['requiredDots'] = widthBroken ? diagnostic.required.widthDots : diagnostic.required.heightDots;
    params['printableMm'] = (widthBroken ? diagnostic.printable.widthMm : diagnostic.printable.heightMm).toFixed(2);
    params['printableDots'] = widthBroken ? diagnostic.printable.widthDots : diagnostic.printable.heightDots;
    params['overflowMm'] = (widthBroken ? diagnostic.overflow.widthMm : diagnostic.overflow.heightMm).toFixed(2);
    params['overflowDots'] = widthBroken ? diagnostic.overflow.widthDots : diagnostic.overflow.heightDots;
    params['axis'] = widthBroken && heightBroken
      ? `${t('layout.diagnostic.axis.width')} + ${t('layout.diagnostic.axis.height')}`
      : widthBroken
        ? t('layout.diagnostic.axis.width')
        : t('layout.diagnostic.axis.height');
  }
  if (diagnostic.messageKey === 'layout.diagnostic.invalid.cell') {
    const field = String(diagnostic.messageParams['field'] ?? '');
    const fieldLabels: Record<string, string> = {
      cellWidthMm: 'page.paperProfiles.layoutCellWidth',
      cellHeightMm: 'page.paperProfiles.layoutCellHeight',
      columnGapMm: 'page.paperProfiles.layoutColumnGap',
      rowPitchMm: 'page.paperProfiles.layoutRowPitch',
    };
    params['field'] = fieldLabels[field] ? t(fieldLabels[field]!) : field;
  }
  return formatMessage(t(diagnostic.messageKey), params);
}

const OVERFLOW_SIDE_KEYS: Record<'left' | 'right' | 'top' | 'bottom', string> = {
  left: 'page.paperProfiles.left',
  right: 'page.paperProfiles.right',
  top: 'page.paperProfiles.top',
  bottom: 'page.paperProfiles.bottom',
};

function overflowText(
  axis: 'width' | 'height',
  overflow: { mm: number; dots: number },
  t: Translate,
): string {
  if (overflow.mm <= 0) return t('layout.diagnostic.value.none');
  return formatMessage(
    t(axis === 'width' ? 'layout.diagnostic.value.overflowWidth' : 'layout.diagnostic.value.overflowHeight'),
    { mm: overflow.mm.toFixed(2), dots: overflow.dots },
  );
}

export function LayoutDiagnosticsCard({ editor, diagnostic, t }: {
  editor: PaperProfileEditor;
  diagnostic: PaperLayoutDiagnostic | null;
  t: Translate;
}) {
  if (!diagnostic) return null;
  const isError = diagnostic.severity === 'error';
  const responsibleLabel = {
    'layout': 'page.paperProfiles.layoutTitle',
    'layout.columns': 'page.paperProfiles.layoutColumns',
    'layout.cellWidthMm': 'page.paperProfiles.layoutCellWidth',
    'layout.cellHeightMm': 'page.paperProfiles.layoutCellHeight',
    'layout.columnGapMm': 'page.paperProfiles.layoutColumnGap',
    'layout.rowPitchMm': 'page.paperProfiles.layoutRowPitch',
    'layout.enabled': 'page.paperProfiles.layoutEnable',
    'fields': 'layout.diagnostic.label.fields',
    'widthMm': 'page.paperProfiles.width',
    'heightMm': 'page.paperProfiles.height',
    'marginTopMm': 'page.paperProfiles.top',
    'marginRightMm': 'page.paperProfiles.right',
    'marginBottomMm': 'page.paperProfiles.bottom',
    'marginLeftMm': 'page.paperProfiles.left',
  }[diagnostic.responsibleSetting];
  const isTiling = diagnostic.mode === 'tiling';
  const fieldOnly = diagnostic.category === 'field-outside-cell';
  return (
    <section
      className={fieldOnly ? 'pp-field-overflow' : 'pp-layout-diagnostics'}
      data-severity={diagnostic.severity}
      data-category={diagnostic.category}
      data-axis={diagnostic.axis}
      role={isError ? 'alert' : 'status'}
      aria-live="polite"
    >
      <header className="pp-layout-diagnostics__head">
        <strong className="pp-layout-diagnostics__title">{t('layout.diagnostic.title')}</strong>
        <span className="pp-layout-diagnostics__badge">
          {isTiling
            ? formatMessage(t('layout.diagnostic.mode.tiling'), { columns: diagnostic.required.columns })
            : t('layout.diagnostic.mode.single')}
        </span>
        <span className="pp-layout-diagnostics__category">{t(CATEGORY_KEYS[diagnostic.category])}</span>
      </header>
      <p className="pp-layout-diagnostics__message">{diagnosticSentence(diagnostic, t)}</p>
      <dl className="pp-layout-diagnostics__values">
        <div className="pp-layout-diagnostics__row">
          <dt>{t('layout.diagnostic.label.sheet')}</dt>
          <dd>{sizeText(diagnostic.sheet, t)}</dd>
        </div>
        <div className="pp-layout-diagnostics__row">
          <dt>{t('layout.diagnostic.label.printable')}</dt>
          <dd>{sizeText(diagnostic.printable, t)}</dd>
        </div>
        {isTiling && (
          <div className="pp-layout-diagnostics__row">
            <dt>{t('layout.diagnostic.label.required')}</dt>
            <dd>{sizeText({
              widthMm: diagnostic.required.widthMm,
              heightMm: diagnostic.required.heightMm,
              widthDots: diagnostic.required.widthDots,
              heightDots: diagnostic.required.heightDots,
            }, t)}</dd>
          </div>
        )}
        {isTiling && (
          <div className="pp-layout-diagnostics__row" data-axis="width">
            <dt>
              {t('layout.diagnostic.label.overflow')}
              {' · '}
              {t('layout.diagnostic.axis.width')}
            </dt>
            <dd>{overflowText('width', { mm: diagnostic.overflow.widthMm, dots: diagnostic.overflow.widthDots }, t)}</dd>
          </div>
        )}
        {isTiling && (
          <div className="pp-layout-diagnostics__row" data-axis="height">
            <dt>
              {t('layout.diagnostic.label.overflow')}
              {' · '}
              {t('layout.diagnostic.axis.height')}
            </dt>
            <dd>{overflowText('height', { mm: diagnostic.overflow.heightMm, dots: diagnostic.overflow.heightDots }, t)}</dd>
          </div>
        )}
        <div className="pp-layout-diagnostics__row">
          <dt>{t('layout.diagnostic.label.maxCell')}</dt>
          <dd>
            {formatMessage(t('layout.diagnostic.value.size'), {
              widthMm: diagnostic.largestCellWidthMm.toFixed(2),
              heightMm: diagnostic.maxCellHeightMm.toFixed(2),
              widthDots: diagnostic.largestCellWidthDots,
              heightDots: diagnostic.maxCellHeightDots,
            })}
          </dd>
        </div>
        {diagnostic.calculation && (
          <div className="pp-layout-diagnostics__row pp-layout-diagnostics__row--wide">
            <dt>{t('layout.diagnostic.label.calculation')}</dt>
            <dd><code className="pp-layout-diagnostics__calculation">{diagnostic.calculation}</code></dd>
          </div>
        )}
      </dl>
      {diagnostic.fieldOverflows.length > 0 && (
        <div className="pp-layout-diagnostics__fields">
          <span className="pp-layout-diagnostics__fixes-title">{t('layout.diagnostic.label.outsideCell')}</span>
          {diagnostic.fieldOverflows.map((overflow) => (
            <button
              key={overflow.fieldId}
              type="button"
              className="pp-layout-diagnostics__field"
              data-field-id={overflow.fieldId}
              title={formatMessage(t('layout.diagnostic.fix.focusField'), { field: overflow.fieldName })}
              onClick={() => editor.selectField(overflow.fieldId)}
            >
              <span className="pp-layout-diagnostics__field-name">{overflow.fieldName}</span>
              <span className="pp-layout-diagnostics__field-overflow">
                {overflow.sides.map((side) => formatMessage(
                  t('layout.diagnostic.value.fieldSideOverflow'),
                  {
                    side: t(OVERFLOW_SIDE_KEYS[side]),
                    mm: (side === 'left' ? overflow.leftMm
                      : side === 'right' ? overflow.rightMm
                        : side === 'top' ? overflow.topMm : overflow.bottomMm).toFixed(2),
                    dots: side === 'left' ? overflow.leftDots
                      : side === 'right' ? overflow.rightDots
                        : side === 'top' ? overflow.topDots : overflow.bottomDots,
                  },
                )).join(' · ')}
              </span>
              <span className="pp-layout-diagnostics__fix-apply">{t('layout.diagnostic.open')}</span>
            </button>
          ))}
        </div>
      )}
      <div className="pp-layout-diagnostics__actions">
        {/* A field-only result has no setting to focus: the per-field rows above
            are the action (select the field; the operator moves it). */}
        {diagnostic.responsibleSetting !== 'fields' && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => focusLayoutSetting(diagnostic.responsibleSetting)}
          >
            {t('layout.diagnostic.goToSetting')}
          </Button>
        )}
        <span className="pp-layout-diagnostics__responsible">
          {t('layout.diagnostic.label.change')}
          {': '}
          {t(responsibleLabel)}
        </span>
      </div>
      {diagnostic.fixes.some((fix) => fix.action !== 'focus-field') && (
        <div className="pp-layout-diagnostics__fixes">
          <span className="pp-layout-diagnostics__fixes-title">{t('layout.diagnostic.label.fixes')}</span>
          {diagnostic.fixes.filter((fix) => fix.action !== 'focus-field').map((fix, index) => (
            <button
              key={`${fix.action}-${index}`}
              type="button"
              className="pp-layout-diagnostics__fix"
              onClick={() => applyLayoutFix(editor, fix)}
            >
              <span className="pp-layout-diagnostics__fix-label">{formatMessage(t(fix.labelKey), fix.params)}</span>
              <span className="pp-layout-diagnostics__fix-apply">{t('layout.diagnostic.apply')}</span>
            </button>
          ))}
          <p className="pp-layout-diagnostics__hint">{t('layout.diagnostic.undoable')}</p>
        </div>
      )}
    </section>
  );
}
