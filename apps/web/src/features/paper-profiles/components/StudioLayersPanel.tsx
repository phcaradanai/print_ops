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
 * Rows are memoised on primitives. A selection change moves `selected` and
 * `tabbable` on at most two rows; the inline version re-rendered all 250 rows
 * (two nested icon buttons each) and re-registered 250 ref callbacks on every
 * click, which made the rail a measurable share of the selection cost at 250
 * fields. The panel keeps one stable identity per host callback and hands each row
 * a ref callback created once, so unaffected rows neither render nor detach.
 *
 * Thai and long field names wrap instead of clipping (`overflow-wrap: anywhere`
 * in `studio.css`); a layer name that vanishes is a layer the operator cannot
 * find again.
 */

import { memo, useCallback, useId, useRef, type KeyboardEvent } from 'react';
import { ActionIcon } from '../../../components/ActionIcon.js';
import { IconButton, Text } from '../../../components/ui/index.js';
import { useLocale } from '../../../i18n/index.js';
import { perfBegin, perfBump, perfEnd } from '../model/perfTrace.js';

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

interface LayerRowProps {
  id: string;
  name: string;
  type: string;
  selected: boolean;
  hidden: boolean;
  locked: boolean;
  /** Roving tab index: exactly one row is in the tab order. */
  tabbable: boolean;
  /** Whether the host offered the toggle at all. */
  showHidden: boolean;
  showLocked: boolean;
  hideLabel: string;
  showLabel: string;
  lockLabel: string;
  unlockLabel: string;
  onSelect: (id: string) => void;
  onToggleHidden: (id: string) => void;
  onToggleLocked: (id: string) => void;
  onRegisterRef: (id: string, node: HTMLButtonElement | null) => void;
}

/**
 * One row of the layer list.
 *
 * The ref callback is memoised per row (`useCallback` on stable inputs), so an
 * unaffected row keeps the same callback identity across renders and React never
 * detaches/re-attaches its DOM node.
 */
const LayerRow = memo(function LayerRow({
  id,
  name,
  type,
  selected,
  hidden,
  locked,
  tabbable,
  showHidden,
  showLocked,
  hideLabel,
  showLabel,
  lockLabel,
  unlockLabel,
  onSelect,
  onToggleHidden,
  onToggleLocked,
  onRegisterRef,
}: LayerRowProps) {
  perfBump('LayerRow');
  const setButtonRef = useCallback((node: HTMLButtonElement | null) => onRegisterRef(id, node), [id, onRegisterRef]);
  return (
    <div
      className="studio-layers__row"
      role="presentation"
      data-selected={selected || undefined}
      data-hidden={hidden || undefined}
      data-locked={locked || undefined}
    >
      <button
        type="button"
        role="option"
        aria-selected={selected}
        tabIndex={tabbable ? 0 : -1}
        className="studio-layers__select"
        data-layer-id={id}
        onClick={() => onSelect(id)}
        ref={setButtonRef}
      >
        <span className="studio-layers__glyph" aria-hidden="true">
          {typeGlyph(type)}
        </span>
        <span className="studio-layers__name">{name}</span>
      </button>

      {showHidden && (
        <IconButton
          size="sm"
          variant="ghost"
          pressed={hidden}
          label={hidden ? showLabel : hideLabel}
          onClick={() => onToggleHidden(id)}
        >
          <ActionIcon name={hidden ? 'eyeOff' : 'eye'} />
        </IconButton>
      )}

      {showLocked && (
        <IconButton
          size="sm"
          variant="ghost"
          pressed={locked}
          label={locked ? unlockLabel : lockLabel}
          onClick={() => onToggleLocked(id)}
        >
          <LockGlyph locked={locked} />
        </IconButton>
      )}
    </div>
  );
}, areLayerRowsEqual);

/** Every prop is a primitive or a stable callback, so this is a flat comparison. */
function areLayerRowsEqual(prev: LayerRowProps, next: LayerRowProps): boolean {
  return prev.id === next.id
    && prev.name === next.name
    && prev.type === next.type
    && prev.selected === next.selected
    && prev.hidden === next.hidden
    && prev.locked === next.locked
    && prev.tabbable === next.tabbable
    && prev.showHidden === next.showHidden
    && prev.showLocked === next.showLocked
    && prev.hideLabel === next.hideLabel
    && prev.showLabel === next.showLabel
    && prev.lockLabel === next.lockLabel
    && prev.unlockLabel === next.unlockLabel
    && prev.onSelect === next.onSelect
    && prev.onToggleHidden === next.onToggleHidden
    && prev.onToggleLocked === next.onToggleLocked
    && prev.onRegisterRef === next.onRegisterRef;
}

export function StudioLayersPanel({
  layers,
  onSelect,
  onToggleHidden,
  onToggleLocked,
  emptyLabel,
}: StudioLayersPanelProps): JSX.Element {
  const __ppRenderStart = perfBegin('StudioLayersPanel');
  const { t } = useLocale();
  const titleId = useId();
  const selectRefs = useRef(new Map<string, HTMLButtonElement>());

  // The host passes fresh closures on every render (it rebuilds the layer array
  // on every state change). Mirror them through a ref so the rows keep one
  // callback identity and stay memoised.
  const handlersRef = useRef({ onSelect, onToggleHidden, onToggleLocked });
  handlersRef.current = { onSelect, onToggleHidden, onToggleLocked };
  const handleSelect = useCallback((id: string) => handlersRef.current.onSelect(id), []);
  const handleToggleHidden = useCallback((id: string) => handlersRef.current.onToggleHidden?.(id), []);
  const handleToggleLocked = useCallback((id: string) => handlersRef.current.onToggleLocked?.(id), []);
  const registerRow = useCallback((id: string, node: HTMLButtonElement | null) => {
    if (node) selectRefs.current.set(id, node);
    else selectRefs.current.delete(id);
  }, []);

  const selectedIndex = layers.findIndex((layer) => layer.selected);
  // A roving tab index needs exactly one stop even when the host has no selection yet.
  const tabbableIndex = selectedIndex >= 0 ? selectedIndex : 0;
  const emptyText = emptyLabel || t('studio.layers.empty');
  const hideLabel = t('studio.layers.hide');
  const showLabel = t('studio.layers.show');
  const lockLabel = t('studio.layers.lock');
  const unlockLabel = t('studio.layers.unlock');
  const showHidden = onToggleHidden != null;
  const showLocked = onToggleLocked != null;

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
    if (nextIndex !== from) handleSelect(next.id);
    selectRefs.current.get(next.id)?.focus();
  };

  const __ppTree = (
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
            <LayerRow
              key={layer.id}
              id={layer.id}
              name={layer.name}
              type={layer.type}
              selected={layer.selected}
              hidden={Boolean(layer.hidden)}
              locked={Boolean(layer.locked)}
              tabbable={index === tabbableIndex}
              showHidden={showHidden}
              showLocked={showLocked}
              hideLabel={hideLabel}
              showLabel={showLabel}
              lockLabel={lockLabel}
              unlockLabel={unlockLabel}
              onSelect={handleSelect}
              onToggleHidden={handleToggleHidden}
              onToggleLocked={handleToggleLocked}
              onRegisterRef={registerRow}
            />
          ))}
        </div>
      )}
    </section>
  );
  perfEnd('StudioLayersPanel', __ppRenderStart);
  return __ppTree;
}
