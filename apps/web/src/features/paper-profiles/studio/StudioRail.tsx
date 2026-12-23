/**
 * The layers rail: one compact list, no card, no nested scrollbar. The rail is
 * resizable by dragging its edge and collapsible from the toolbar or by
 * double-clicking that edge.
 */

import { useCallback, useRef } from 'react';
import { useLocale } from '../../../i18n/index.js';
import { IconButton } from '../../../components/ui/index.js';
import { PaperProfileIcon } from '../components/PaperProfileIcon.js';
import { RAIL_MAX_PX, RAIL_MIN_PX, clampPanelWidth } from './studioTypes.js';

export interface StudioLayerItem {
  id: string;
  name: string;
  type: string;
  selected: boolean;
  locked?: boolean;
}

export function StudioRail({
  layers, onSelect, onAdd, width, onWidthChange, onClose,
}: {
  layers: StudioLayerItem[];
  onSelect: (id: string) => void;
  onAdd: () => void;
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
      {layers.length === 0 ? (
        <p className="pp-studio__empty">{t('studio.layers.empty')}</p>
      ) : (
        <ul className="pp-studio__layers" role="listbox" aria-label={t('studio.layers.title')}>
          {layers.map((layer) => (
            <li key={layer.id}>
              <button
                type="button"
                role="option"
                aria-selected={layer.selected}
                className="pp-studio__layer"
                data-layer-id={layer.id}
                onClick={() => onSelect(layer.id)}
              >
                <span className="pp-studio__layer-glyph" aria-hidden="true">
                  {layer.type.slice(0, 1).toUpperCase()}
                </span>
                <span className="pp-studio__layer-name" title={layer.name}>{layer.name}</span>
                {layer.locked && (
                  <span className="pp-studio__layer-lock" aria-label={t('studio.layers.lock')}>
                    <PaperProfileIcon name="profile" />
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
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
