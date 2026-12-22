/**
 * Compact layer list for the studio's left rail.
 *
 * A layer row is a selection button plus its hidden/locked toggles as siblings —
 * never a button inside a button, which is invalid HTML and traps both focus and
 * the click target. The selection button carries `role="option"` and
 * `aria-selected` inside a labelled `listbox`, so a screen reader hears the
 * current layer and the roving `tabindex` keeps exactly one row in the tab order.
 *
 * Up/Down/Home/End move the selection from the keyboard: the shared listbox
 * contract — selection follows focus — and focus is moved explicitly because the
 * selected row is the only tabbable one.
 *
 * Thai and long field names wrap instead of clipping (`overflow-wrap: anywhere`
 * in `studio.css`); a layer name that vanishes is a layer the operator cannot
 * find again.
 */

import { useId, useRef, type KeyboardEvent } from 'react';
import { ActionIcon } from '../../../components/ActionIcon.js';
import { IconButton, Text } from '../../../components/ui/index.js';
import { useLocale } from '../../../i18n/index.js';

export interface StudioLayer {
  id: string;
  name: string;
  /** Document object kind: text, field, barcode, line, image… Drives the glyph. */
  type: string;
  selected: boolean;
  hidden?: boolean;
  locked?: boolean;
}

export interface StudioLayersPanelProps {
  layers: StudioLayer[];
  onSelect: (id: string) => void;
  onToggleHidden?: (id: string) => void;
  onToggleLocked?: (id: string) => void;
  /** Localized empty state; falls back to `studio.layers.empty`. */
  emptyLabel: string;
}

/** One-character identity per object kind; unknown kinds fall back to their initial. */
function typeGlyph(type: string): string {
  const kind = type.trim().toLowerCase();
  if (!kind) return '·';
  if (kind === 'barcode') return '|||';
  if (kind === 'qr' || kind === 'qrcode') return '▦';
  if (kind === 'image' || kind === 'logo' || kind === 'artwork') return '▣';
  if (kind === 'line') return '—';
  if (kind === 'rect' || kind === 'box' || kind === 'shape') return '▭';
  return kind.charAt(0).toUpperCase();
}

/** Padlock, open or closed. `currentColor`, so it inherits the control's tone. */
function LockGlyph({ locked }: { locked: boolean }) {
  return (
    <svg
      className="studio-icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.25" />
      {locked ? (
        <path d="M5.75 7V5.25a2.25 2.25 0 0 1 4.5 0V7" />
      ) : (
        <path d="M5.75 7V5.25a2.25 2.25 0 0 1 4.25-1.1" />
      )}
    </svg>
  );
}

export function StudioLayersPanel({
  layers,
  onSelect,
  onToggleHidden,
  onToggleLocked,
  emptyLabel,
}: StudioLayersPanelProps): JSX.Element {
  const { t } = useLocale();
  const titleId = useId();
  const selectRefs = useRef(new Map<string, HTMLButtonElement>());

  const selectedIndex = layers.findIndex((layer) => layer.selected);
  // A roving tab index needs exactly one stop even when the host has no selection yet.
  const tabbableIndex = selectedIndex >= 0 ? selectedIndex : 0;
  const emptyText = emptyLabel || t('studio.layers.empty');

  const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = selectedIndex >= 0 ? selectedIndex : 0;
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowDown':
        nextIndex = Math.min(layers.length - 1, from + 1);
        break;
      case 'ArrowUp':
        nextIndex = Math.max(0, from - 1);
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = layers.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = layers[nextIndex];
    if (!next) return;
    if (nextIndex !== from) onSelect(next.id);
    selectRefs.current.get(next.id)?.focus();
  };

  return (
    <section className="studio-layers" aria-labelledby={titleId}>
      <Text as="h2" id={titleId} size="label" tone="muted" className="studio-layers__title">
        {t('studio.layers.title')}
      </Text>

      {layers.length === 0 ? (
        <Text as="p" size="body" tone="muted" className="studio-layers__empty">
          {emptyText}
        </Text>
      ) : (
        <div className="studio-layers__list" role="listbox" aria-labelledby={titleId} onKeyDown={handleListKeyDown}>
          {layers.map((layer, index) => (
            <div
              key={layer.id}
              className="studio-layers__row"
              role="presentation"
              data-selected={layer.selected || undefined}
              data-hidden={layer.hidden || undefined}
              data-locked={layer.locked || undefined}
            >
              <button
                type="button"
                role="option"
                aria-selected={layer.selected}
                tabIndex={index === tabbableIndex ? 0 : -1}
                className="studio-layers__select"
                data-layer-id={layer.id}
                onClick={() => onSelect(layer.id)}
                ref={(node) => {
                  if (node) selectRefs.current.set(layer.id, node);
                  else selectRefs.current.delete(layer.id);
                }}
              >
                <span className="studio-layers__glyph" aria-hidden="true">
                  {typeGlyph(layer.type)}
                </span>
                <span className="studio-layers__name">{layer.name}</span>
              </button>

              {onToggleHidden != null && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  pressed={Boolean(layer.hidden)}
                  label={layer.hidden ? t('studio.layers.show') : t('studio.layers.hide')}
                  onClick={() => onToggleHidden(layer.id)}
                >
                  <ActionIcon name={layer.hidden ? 'eyeOff' : 'eye'} />
                </IconButton>
              )}

              {onToggleLocked != null && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  pressed={Boolean(layer.locked)}
                  label={layer.locked ? t('studio.layers.unlock') : t('studio.layers.lock')}
                  onClick={() => onToggleLocked(layer.id)}
                >
                  <LockGlyph locked={Boolean(layer.locked)} />
                </IconButton>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
