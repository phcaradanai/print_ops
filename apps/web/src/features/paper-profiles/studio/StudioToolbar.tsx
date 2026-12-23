/**
 * One primary toolbar for the whole studio.
 *
 * The old editor stacked a page header, a profile header, a canvas toolbar per
 * pane and a status bar, so four bars competed with the canvas. Everything that
 * operates on the document now lives here (or in the floating zoom pill over the
 * canvas), and everything that operates on the *selection* lives in the
 * inspector. Nothing else is allowed to grow a header.
 */

import type { ReactNode } from 'react';
import { useLocale } from '../../../i18n/index.js';
import { Button, IconButton, Text } from '../../../components/ui/index.js';
import { PaperProfileIcon } from '../components/PaperProfileIcon.js';
import type { StudioMode } from './studioTypes.js';

export interface StudioToolbarProps {
  /** Profile name shown as the document title. */
  title: string;
  /** "100 × 75 mm · 203 DPI" */
  meta: string;
  mode: StudioMode;
  onModeChange: (mode: StudioMode) => void;
  saveStatus: 'clean' | 'dirty' | 'saving' | 'saved' | 'error';
  onBack: () => void;
  onSave: () => void;
  canSave: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onOpenCalibration: () => void;
  onOpenAcceptance: () => void;
  /** Fields / appearance / design-import drawers, previously in the page header. */
  onOpenDrawer: (drawer: 'fields' | 'appearance' | 'import') => void;
  /** Full-preview dialog; the canvas toolbar that used to open it is hidden here. */
  onOpenFullPreview: () => void;
  onExport: () => void;
  /** Hide both side panels: maximum canvas without leaving the page. */
  focusMode: boolean;
  onToggleFocus: () => void;
  /** Right-hand slot for anything the host wants beside Save. */
  actions?: ReactNode;
}

const MODES: readonly StudioMode[] = ['design', 'output', 'split'];

export function StudioToolbar({
  title, meta, mode, onModeChange, saveStatus, onBack, onSave, canSave,
  onUndo, onRedo, canUndo, canRedo, onOpenCalibration, onOpenAcceptance, onOpenDrawer, onOpenFullPreview,
  onExport, focusMode, onToggleFocus, actions,
}: StudioToolbarProps) {
  const { t } = useLocale();
  const modeLabel = (value: StudioMode) => (value === 'design'
    ? t('studio.mode.design')
    : value === 'output' ? t('studio.mode.preview') : t('studio.mode.split'));
  // The button is the action; "saved" belongs in the status bar, not on a primary
  // control that would then look like a receipt.
  const saveLabel = saveStatus === 'saving'
    ? t('page.paperProfiles.saving')
    : t('page.paperProfiles.save');
  return (
    <header className="pp-studio__bar" role="toolbar" aria-label={t('studio.titleBar')}>
      <div className="pp-studio__bar-start">
        <button type="button" className="pp-studio__back" onClick={onBack}>
          <PaperProfileIcon name="chevron" />
          <span>{t('page.paperProfiles.backToLibrary')}</span>
        </button>
        <div className="pp-studio__doc">
          <span className="pp-studio__doc-name" title={title}>{title}</span>
          <span className="pp-studio__doc-meta" title={meta}>{meta}</span>
        </div>
      </div>

      <div className="pp-studio__modes" role="tablist" aria-label={t('studio.mode.label')}>
        {MODES.map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            data-mode={value}
            tabIndex={mode === value ? 0 : -1}
            className="pp-studio__mode"
            onClick={() => onModeChange(value)}
          >
            {modeLabel(value)}
          </button>
        ))}
      </div>

      <div className="pp-studio__bar-end">
        <IconButton
          variant="ghost" size="sm" label={t('page.paperProfiles.undo')}
          onClick={onUndo} disabled={!canUndo}
        >
          <PaperProfileIcon name="undo" />
        </IconButton>
        <IconButton
          variant="ghost" size="sm" label={t('page.paperProfiles.redo')}
          onClick={onRedo} disabled={!canRedo}
        >
          <PaperProfileIcon name="redo" />
        </IconButton>
        <span className="pp-studio__sep" aria-hidden="true" />
        <IconButton
          variant="ghost" size="sm"
          label={focusMode ? t('studio.focus.exit') : t('studio.focus.enter')}
          pressed={focusMode}
          onClick={onToggleFocus}
        >
          <PaperProfileIcon name="expand" />
        </IconButton>
        <details className="pp-studio__menu">
          <summary aria-label={t('studio.menu.label')} title={t('studio.menu.label')}>
            <PaperProfileIcon name="grid" />
          </summary>
          <div className="pp-studio__menu-sheet" role="menu">
            <button type="button" role="menuitem" onClick={() => onOpenDrawer('fields')}>
              {t('page.paperProfiles.fieldsTitle')}
            </button>
            <button type="button" role="menuitem" onClick={() => onOpenDrawer('appearance')}>
              {t('page.paperProfiles.appearanceTitle')}
            </button>
            <button type="button" role="menuitem" onClick={() => onOpenDrawer('import')}>
              {t('page.paperProfiles.importDesign')}
            </button>
            <span className="pp-studio__menu-sep" aria-hidden="true" />
            <button type="button" role="menuitem" onClick={onOpenFullPreview}>
              {t('page.paperProfiles.expandCanvas')}
            </button>
            <button type="button" role="menuitem" onClick={onOpenCalibration}>
              {t('page.paperProfiles.calibrationTitle')}
            </button>
            <button type="button" role="menuitem" onClick={onOpenAcceptance}>
              {t('studio.inspector.acceptance')}
            </button>
            <button type="button" role="menuitem" onClick={onExport}>
              {t('page.paperProfiles.exportAllProfiles')}
            </button>
          </div>
        </details>
        {actions}
        <Button
          variant="primary" size="sm" onClick={onSave}
          disabled={!canSave || saveStatus === 'saving'}
          data-save-status={saveStatus}
        >
          {saveLabel}
        </Button>
      </div>
    </header>
  );
}

/** The floating zoom pill: viewport scale only, never the physical output scale. */
export function StudioZoomPill({ zoom, onZoom, onFitPage, onFitSelection }: {
  zoom: number;
  onZoom: (direction: -1 | 1) => void;
  onFitPage: () => void;
  onFitSelection: () => void;
}) {
  const { t } = useLocale();
  return (
    <div className="pp-studio__zoom" role="group" aria-label={t('page.paperProfiles.zoomControls')}>
      <button type="button" aria-label={t('page.paperProfiles.zoomOut')} onClick={() => onZoom(-1)}>
        <PaperProfileIcon name="minus" />
      </button>
      <span className="pp-studio__zoom-value" aria-label={t('studio.status.zoom')}>{zoom}%</span>
      <button type="button" aria-label={t('page.paperProfiles.zoomIn')} onClick={() => onZoom(1)}>
        <PaperProfileIcon name="plus" />
      </button>
      <span className="pp-studio__zoom-sep" aria-hidden="true" />
      <button type="button" className="pp-studio__zoom-text" onClick={onFitPage} title={t('page.paperProfiles.fitPage')}>
        <Text as="span" size="label">{t('page.paperProfiles.fitPageShort')}</Text>
      </button>
      <button type="button" className="pp-studio__zoom-text" onClick={onFitSelection} title={t('page.paperProfiles.fitSelection')}>
        <Text as="span" size="label">{t('page.paperProfiles.fitSelectionShort')}</Text>
      </button>
    </div>
  );
}
