/**
 * Left Studio Rail: Canva-style Quick Elements insert grid above the Figma
 * Layers stack. Collapsible and resizable; the header's last button stays the
 * collapse control for Playwright & responsive tests.
 */

import { useCallback, useRef } from 'react';
import { useLocale } from '../../../i18n/index.js';
import { IconButton } from '../../../components/ui/index.js';
import { PaperProfileIcon, type PaperProfileIconName } from '../components/PaperProfileIcon.js';
import type { DynamicFieldType } from '../model/types.js';
import { RAIL_MAX_PX, RAIL_MIN_PX, clampPanelWidth } from './studioTypes.js';

export interface StudioLayerItem {
  id: string;
  name: string;
  type: DynamicFieldType | string;
  selected: boolean;
  locked?: boolean;
}

const ELEMENT_PALETTE: ReadonlyArray<{ type: DynamicFieldType; icon: PaperProfileIconName; labelKey: string }> = [
  { type: 'text', icon: 'type', labelKey: 'studio.elements.text' },
  { type: 'barcode', icon: 'barcode', labelKey: 'studio.elements.barcode' },
  { type: 'qrcode', icon: 'qrcode', labelKey: 'studio.elements.qrcode' },
  { type: 'date', icon: 'calendar', labelKey: 'studio.elements.date' },
  { type: 'number', icon: 'hash', labelKey: 'studio.elements.number' },
  { type: 'shape', icon: 'square', labelKey: 'studio.elements.shape' },
  { type: 'image', icon: 'image', labelKey: 'studio.elements.image' },
];

const LAYER_ICON_BY_TYPE: Record<string, PaperProfileIconName> = {
  text: 'type',
  barcode: 'barcode',
  qrcode: 'qrcode',
  date: 'calendar',
  number: 'hash',
  shape: 'square',
  image: 'image',
};

export function StudioRail({
  layers, onSelect, onAdd, onAddTyped, width, onWidthChange, onClose,
}: {
  layers: StudioLayerItem[];
  onSelect: (id: string) => void;
  onAdd: () => void;
  onAddTyped?: (type: DynamicFieldType) => void;
  width: number;
  onWidthChange: (width: number) => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const railRef = useRef<HTMLElement>(null);

  const startResize = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const onMove = (move: PointerEvent) => {
      onWidthChange(clampPanelWidth(startWidth + (move.clientX - startX), RAIL_MIN_PX, RAIL_MAX_PX));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [onWidthChange, width]);

  return (
    <aside className="pp-studio__rail" aria-label={t('studio.layers.title')} ref={railRef} style={{ width }}>
      <div className="pp-studio__panel-head">
        <span>{t('studio.layers.title')}</span>
        <span className="pp-studio__panel-count">{layers.length}</span>
        <span className="pp-studio__grow" />
        <IconButton variant="ghost" size="sm" label={t('page.paperProfiles.addField')} onClick={onAdd}>
          <PaperProfileIcon name="plus" />
        </IconButton>
        <IconButton variant="ghost" size="sm" label={t('studio.rail.toggle')} onClick={onClose}>
          <PaperProfileIcon name="chevron" />
        </IconButton>
      </div>

      {onAddTyped && (
        <section className="pp-studio__elements-wrap" aria-label={t('studio.elements.title')}>
          <div className="pp-studio__subhead">{t('studio.elements.title')}</div>
          <div className="pp-studio__elements">
            {ELEMENT_PALETTE.map((item) => (
              <button
                key={item.type}
                type="button"
                className="pp-studio__element-btn"
                data-element-type={item.type}
                title={t(item.labelKey)}
                onClick={() => onAddTyped(item.type)}
              >
                <span className="pp-studio__layer-glyph" data-field-type={item.type} aria-hidden="true">
                  <PaperProfileIcon name={item.icon} />
                </span>
                <span className="pp-studio__element-label">{t(item.labelKey)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="pp-studio__layers-section">
        {layers.length === 0 ? (
          <p className="pp-studio__empty">{t('studio.layers.empty')}</p>
        ) : (
          <ul className="pp-studio__layers" role="listbox" aria-label={t('studio.layers.title')}>
            {layers.map((layer) => {
              const iconName = LAYER_ICON_BY_TYPE[layer.type] ?? 'type';
              return (
                <li key={layer.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={layer.selected}
                    className="pp-studio__layer"
                    data-layer-id={layer.id}
                    onClick={() => onSelect(layer.id)}
                  >
                    <span className="pp-studio__layer-glyph" data-field-type={layer.type} aria-hidden="true">
                      <PaperProfileIcon name={iconName} />
                    </span>
                    <span className="pp-studio__layer-name" title={layer.name}>{layer.name}</span>
                    {layer.locked && (
                      <span className="pp-studio__layer-lock" aria-label={t('studio.layers.lock')}>
                        <PaperProfileIcon name="lock" />
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div
        className="pp-studio__resize"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('studio.rail.resize')}
        onPointerDown={startResize}
        onDoubleClick={onClose}
      />
    </aside>
  );
}
