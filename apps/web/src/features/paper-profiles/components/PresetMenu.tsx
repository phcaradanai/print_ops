import { useEffect, useRef } from 'react';
import { PAPER_PRESETS } from '../model/defaults.js';
import { IconButton } from '../../../components/ui/index.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import type { PaperProfilePopups } from '../hooks/usePaperProfilePopups.js';
import type { Translate } from './types.js';
import { PaperProfileIcon } from './PaperProfileIcon.js';

export function PresetMenu({ editor, popups, t }: {
  editor: PaperProfileEditor;
  popups: PaperProfilePopups;
  t: Translate;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!popups.presetsOpen) return;
    const menu = menuRef.current;
    if (!menu) return;
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    items[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (items.length === 0) return;
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        items[(index + delta + items.length) % items.length]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        items[items.length - 1]?.focus();
      }
    };
    menu.addEventListener('keydown', onKeyDown);
    return () => menu.removeEventListener('keydown', onKeyDown);
  }, [popups.presetsOpen]);
  return (
    <div className="pp-presets" ref={popups.presetsContainerRef}>
      <IconButton ref={popups.presetsTriggerRef}
        label={t('page.paperProfiles.presets')} onClick={popups.togglePresets}
        aria-expanded={popups.presetsOpen} aria-haspopup="menu" aria-controls="pp-presets-menu">
        <PaperProfileIcon name="presets" />
      </IconButton>
      {popups.presetsOpen && (
        <div ref={menuRef} id="pp-presets-menu" className="pp-presets-menu" role="menu">
          {PAPER_PRESETS.map((preset) => (
            <button type="button" key={preset.label} className="pp-preset-option" role="menuitem"
              onClick={() => { editor.applyPreset(preset); popups.closePresets(); }}>
              <PaperProfileIcon name="chevron" />{preset.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
