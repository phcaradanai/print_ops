import { useRef } from 'react';
import { NavLink } from 'react-router-dom';
import { useLocale } from '../i18n/index.js';
import { ActionIcon } from './ActionIcon.js';
import { NavIcon } from './NavIcon.js';
import { useModalFocusTrap } from './ui/index.js';

export interface ItDrawerGroup {
  id: string;
  title: string;
  items: Array<{
    to: string;
    label: string;
  }>;
}

export interface ItAdminDrawerProps {
  open: boolean;
  onClose: () => void;
  groups: ItDrawerGroup[];
}

export function ItAdminDrawer({ open, onClose, groups }: ItAdminDrawerProps) {
  const { t } = useLocale();
  const panelRef = useRef<HTMLDivElement>(null);

  useModalFocusTrap(open, panelRef, onClose);

  if (!open) return null;

  return (
    <div
      className="it-drawer__backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="it-drawer__panel"
        role="dialog"
        aria-modal="true"
        aria-label={t('nav.itDrawerTitle')}
        tabIndex={-1}
      >
        <div className="it-drawer__head">
          <div>
            <h2 className="it-drawer__title">{t('nav.itDrawerTitle')}</h2>
            <p className="it-drawer__subtitle">{t('nav.itDrawerSubtitle')}</p>
          </div>
          <button
            type="button"
            className="ui-icon-button ui-icon-button--ghost ui-icon-button--sm"
            aria-label={t('common.close')}
            onClick={onClose}
          >
            <ActionIcon name="close" />
          </button>
        </div>

        <div className="it-drawer__body">
          {groups.map((group) => (
            <section key={group.id}>
              <h3 className="it-drawer__group-title">{group.title}</h3>
              <div className="it-drawer__grid">
                {group.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `it-drawer__item${isActive ? ' it-drawer__item--active' : ''}`
                    }
                    onClick={onClose}
                  >
                    <NavIcon route={item.to} />
                    <span>{item.label}</span>
                  </NavLink>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
