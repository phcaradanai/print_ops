/**
 * Studio status bar.
 *
 * The four facts that decide whether a label prints correctly — physical size,
 * resolution, zoom and the current selection — plus any warnings the profile
 * carries. It is a polite `status` region with an accessible name, so a screen
 * reader can return to the same place after each edit instead of hunting for the
 * numbers in the canvas.
 *
 * Warnings use the shared warning tone (`Badge`, i.e. the `--state-warning-*`
 * pair `Alert` also draws) at badge density, because a full alert inside a
 * compact strip would out-shout the canvas. The wrapper is an `alert` so the tone
 * is still announced assertively, as DESIGN.md requires of warnings.
 */

import { Badge, Text } from '../../../components/ui/index.js';
import { useLocale } from '../../../i18n/index.js';

export interface StudioStatus {
  sizeLabel: string;
  dpiLabel: string;
  zoomLabel: string;
  selectionLabel: string;
  warnings?: string[];
}

export interface StudioStatusBarProps {
  status: StudioStatus;
}

export function StudioStatusBar({ status }: StudioStatusBarProps): JSX.Element {
  const { t } = useLocale();

  const items = [
    { key: 'size', label: t('studio.status.size'), value: status.sizeLabel },
    { key: 'dpi', label: t('studio.status.dpi'), value: status.dpiLabel },
    { key: 'zoom', label: t('studio.status.zoom'), value: status.zoomLabel },
    { key: 'selection', label: t('studio.status.selection'), value: status.selectionLabel },
  ];
  const warnings = status.warnings ?? [];

  return (
    <div className="studio-status-bar" role="status" aria-label={t('studio.status.label')}>
      <div className="studio-status-bar__items">
        {items.map((item) => (
          <span key={item.key} className="studio-status-bar__item" data-status={item.key}>
            <Text as="span" size="label" tone="muted" className="studio-status-bar__label">
              {item.label}
            </Text>
            <Text as="span" size="label" weight="semibold" mono className="studio-status-bar__value">
              {item.value}
            </Text>
          </span>
        ))}
      </div>

      {warnings.length > 0 && (
        <div className="studio-status-bar__warnings" role="alert">
          <Text as="span" size="label" weight="semibold" tone="warning" className="studio-status-bar__warnings-title">
            {t('studio.status.warnings')}
          </Text>
          {warnings.map((warning, index) => (
            <Badge key={`${index}:${warning}`} tone="warning" className="studio-status-bar__warning">
              {warning}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
