/**
 * Contextual inspector.
 *
 * The old editor put one giant form in this column: identity, paper, margins,
 * fields, calibration and diagnostics, all visible at once, scrolled. Here the
 * panel shows only what the current selection needs:
 *
 *   nothing selected  → paper + output settings
 *   one element       → that element's position, size, typography, appearance
 *   several elements  → shared actions (align, distribute, delete, lock)
 *
 * Advanced geometry and the calibration / physical-acceptance workflow are
 * separate destinations, not sections competing for the same column.
 */

import type { ReactNode } from 'react';
import { useLocale } from '../../../i18n/index.js';
import { IconButton, Text } from '../../../components/ui/index.js';
import { PaperProfileIcon } from '../components/PaperProfileIcon.js';
import { INSPECTOR_MAX_PX, INSPECTOR_MIN_PX, clampPanelWidth } from './studioTypes.js';
import { useCallback } from 'react';

export interface StudioInspectorProps {
  width: number;
  onWidthChange: (width: number) => void;
  onClose: () => void;
  /** "Paper / Selection / Multi-selection" heading line. */
  contextLabel: string;
  /** Rendered sections for the current context. */
  children: ReactNode;
  /** Persistent operator guide shown above the contextual sections. */
  help?: ReactNode;
  /** Advanced diagnostics (geometry read-out), collapsed by default. */
  advanced?: ReactNode;
  /** Entry points to the dedicated workflows. */
  onOpenCalibration?: () => void;
  onOpenAcceptance?: () => void;
}

export function StudioInspector({
  width, onWidthChange, onClose, contextLabel, children, help, advanced,
  onOpenCalibration, onOpenAcceptance,
}: StudioInspectorProps) {
  const { t } = useLocale();

  const startResize = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const onMove = (move: PointerEvent) => {
      onWidthChange(clampPanelWidth(startWidth - (move.clientX - startX), INSPECTOR_MIN_PX, INSPECTOR_MAX_PX));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [onWidthChange, width]);

  return (
    <aside className="pp-studio__inspector" aria-label={t('studio.inspector.label')} style={{ width }}>
      <div
        className="pp-studio__resize pp-studio__resize--start"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('studio.inspector.resize')}
        onPointerDown={startResize}
        onDoubleClick={onClose}
      />
      <div className="pp-studio__panel-head">
        <Text as="span" size="label" weight="semibold">{contextLabel}</Text>
        <span className="pp-studio__grow" />
        <IconButton variant="ghost" size="sm" label={t('studio.inspector.toggle')} onClick={onClose}>
          <PaperProfileIcon name="chevron" />
        </IconButton>
      </div>
      <div className="pp-studio__inspector-body">
        {help}
        {children}
        {advanced && (
          <details className="pp-studio__disclosure">
            <summary>{t('studio.inspector.advanced')}</summary>
            <div className="pp-studio__disclosure-body">{advanced}</div>
          </details>
        )}
        {(onOpenCalibration || onOpenAcceptance) && (
          <div className="pp-studio__inspector-links">
            {onOpenCalibration && (
              <button type="button" className="pp-studio__link" onClick={onOpenCalibration}>
                <PaperProfileIcon name="grid" />
                <Text as="span" size="label">{t('page.paperProfiles.calibrationTitle')}</Text>
              </button>
            )}
            {onOpenAcceptance && (
              <button type="button" className="pp-studio__link" onClick={onOpenAcceptance}>
                <PaperProfileIcon name="info" />
                <Text as="span" size="label">{t('studio.inspector.acceptance')}</Text>
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
