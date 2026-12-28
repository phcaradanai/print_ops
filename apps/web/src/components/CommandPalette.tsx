import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLocale } from '../i18n/index.js';
import { NavIcon } from './NavIcon.js';
import { ActionIcon } from './ActionIcon.js';
import { useModalFocusTrap } from './ui/index.js';
import './CommandPalette.css';

export interface CommandPaletteRoute {
  to: string;
  label: string;
  altLabel?: string;
  groupLabel: string;
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  routes: CommandPaletteRoute[];
}

export function CommandPalette({ open, onClose, routes }: CommandPaletteProps) {
  const { t } = useLocale();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useModalFocusTrap(open, dialogRef, onClose);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return routes;
    return routes.filter((item) =>
      `${item.label} ${item.altLabel ?? ''} ${item.groupLabel} ${item.to}`.toLowerCase().includes(q),
    );
  }, [query, routes]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const choose = (route: CommandPaletteRoute) => {
    onClose();
    navigate(route.to);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (filtered.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelectedIndex((idx) => (idx + 1) % filtered.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelectedIndex((idx) => (idx - 1 + filtered.length) % filtered.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = filtered[selectedIndex];
      if (target) choose(target);
    }
  };

  return (
    <div
      className="cmd-palette__backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="cmd-palette__dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('nav.commandPalette')}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="cmd-palette__search">
          <ActionIcon name="search" />
          <input
            ref={inputRef}
            type="search"
            className="cmd-palette__input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('nav.commandPlaceholder')}
            aria-label={t('nav.commandPlaceholder')}
          />
          <button
            type="button"
            className="ui-icon-button ui-icon-button--ghost ui-icon-button--sm"
            aria-label={t('common.close')}
            onClick={onClose}
          >
            <ActionIcon name="close" />
          </button>
        </div>

        <div className="cmd-palette__list" role="listbox" aria-label={t('nav.commandPalette')}>
          {filtered.length === 0 ? (
            <div className="cmd-palette__empty">{t('nav.commandEmpty')}</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.to}
                type="button"
                role="option"
                aria-selected={idx === selectedIndex}
                className={`cmd-palette__option${idx === selectedIndex ? ' cmd-palette__option--selected' : ''}`}
                onClick={() => choose(item)}
              >
                <span className="cmd-palette__option-main">
                  <NavIcon route={item.to} />
                  <span>{item.label}</span>
                </span>
                <span className="cmd-palette__option-group">{item.groupLabel}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
