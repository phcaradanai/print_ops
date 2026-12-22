/**
 * Studio title bar.
 *
 * One row that answers four questions before the operator touches the canvas:
 * which profile is open (`title`, supplied by the host), which view is active
 * (the Design | Live Output | Split View switch), what they can do next
 * (`actions`), and which columns of chrome are on screen (the rail, inspector
 * and fullscreen toggles).
 *
 * The mode switch is a segmented `tablist`, not the shared underline `TabList`:
 * a three-state mode switch is still one control, and the system reserves
 * underline tabs for in-page sections. It keeps the ARIA tabs contract — roving
 * `tabindex`, `aria-selected`, `aria-controls` back to the canvas panel, and
 * Left/Right/Home/End — so it is a real tablist to assistive tech while reading
 * as a switch.
 *
 * Shortcuts live in tooltips (`title`) and in `aria-keyshortcuts`; the two
 * chords are i18n strings so they can never drift from the shell's handler.
 */

import type { KeyboardEvent, ReactNode } from 'react';
import { IconButton } from '../../../components/ui/index.js';
import { useLocale } from '../../../i18n/index.js';

/** The three faces of the studio: the editable canvas, the live output, or both. */
export type StudioMode = 'design' | 'preview' | 'split';

/** Display order of the mode switch and of the Ctrl/Cmd+Shift+P cycle. */
export const STUDIO_MODES: readonly StudioMode[] = ['design', 'preview', 'split'];

/** The mode the shortcut advances to: design → live output → split → design. */
export function nextStudioMode(mode: StudioMode): StudioMode {
  const index = STUDIO_MODES.indexOf(mode);
  return STUDIO_MODES[(index + 1) % STUDIO_MODES.length];
}

export interface StudioToolbarProps {
  /** Profile identity line, e.g. name plus its physical dimensions. */
  title: ReactNode;
  mode: StudioMode;
  onModeChange: (mode: StudioMode) => void;
  /** Toolbar actions, rendered between the mode switch and the view toggles. */
  actions?: ReactNode;
  railCollapsed: boolean;
  onToggleRail: () => void;
  inspectorCollapsed: boolean;
  onToggleInspector: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  /** Id of the canvas panel the mode tabs control (kept in the shell). */
  panelId?: string;
}

type ToolbarGlyphName = 'rail' | 'inspector' | 'expand' | 'contract';

/** 16px line glyphs drawn in `currentColor`; decorative, so `aria-hidden`. */
function ToolbarGlyph({ name }: { name: ToolbarGlyphName }) {
  const paths: Record<ToolbarGlyphName, ReactNode> = {
    rail: (
      <>
        <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
        <path d="M6 2.5v11" />
      </>
    ),
    inspector: (
      <>
        <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
        <path d="M10 2.5v11" />
      </>
    ),
    expand: <path d="M2.5 6V2.5H6M13.5 6V2.5H10M2.5 10v3.5H6M13.5 10v3.5H10" />,
    contract: <path d="M6 2.5V6H2.5M10 2.5V6h3.5M6 13.5V10H2.5M10 13.5V10h3.5" />,
  };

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
      {paths[name]}
    </svg>
  );
}

export function StudioToolbar({
  title,
  mode,
  onModeChange,
  actions,
  railCollapsed,
  onToggleRail,
  inspectorCollapsed,
  onToggleInspector,
  isFullscreen = false,
  onToggleFullscreen,
  panelId,
}: StudioToolbarProps): JSX.Element {
  const { t } = useLocale();
  const previewHint = t('studio.shortcut.preview');
  const railHint = t('studio.shortcut.rail');

  const tabs: { value: StudioMode; label: string }[] = [
    { value: 'design', label: t('studio.mode.design') },
    { value: 'preview', label: t('studio.mode.preview') },
    { value: 'split', label: t('studio.mode.split') },
  ];

  /** Roving-tab keyboard: arrows flip the mode, Home/End jump to an end. */
  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const { key } = event;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
    event.preventDefault();
    const index = STUDIO_MODES.indexOf(mode);
    const last = STUDIO_MODES.length - 1;
    const next: StudioMode =
      key === 'Home' ? STUDIO_MODES[0]
        : key === 'End' ? STUDIO_MODES[last]
          : key === 'ArrowRight' ? STUDIO_MODES[(index + 1) % STUDIO_MODES.length]
            : STUDIO_MODES[(index - 1 + STUDIO_MODES.length) % STUDIO_MODES.length];
    if (next === mode) return;
    onModeChange(next);
    const siblings = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    siblings?.forEach((tab) => {
      if (tab.dataset.mode === next) tab.focus();
    });
  };

  const railLabel = t('studio.rail.toggle');
  const inspectorLabel = t('studio.inspector.toggle');
  const fullscreenLabel = isFullscreen ? t('studio.fullscreen.exit') : t('studio.fullscreen.enter');

  return (
    <div className="studio-shell__bar" role="group" aria-label={t('studio.titleBar')}>
      <div className="studio-shell__title">{title}</div>

      <div className="studio-shell__mode">
        <div
          className="studio-mode-switch"
          role="tablist"
          aria-label={t('studio.mode.label')}
          title={`${t('studio.mode.label')} · ${previewHint}`}
        >
          {tabs.map((tab) => {
            const selected = mode === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                data-mode={tab.value}
                className="studio-mode-switch__tab"
                aria-selected={selected}
                aria-controls={panelId}
                aria-keyshortcuts={tab.value === 'preview' ? 'Control+Shift+P Meta+Shift+P' : undefined}
                tabIndex={selected ? 0 : -1}
                title={tab.value === 'preview' ? `${tab.label} · ${previewHint}` : tab.label}
                onClick={() => onModeChange(tab.value)}
                onKeyDown={handleTabKeyDown}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {actions != null && <div className="studio-shell__actions">{actions}</div>}

      <div className="studio-shell__tools">
        <IconButton
          size="sm"
          label={railLabel}
          title={`${railLabel} · ${railHint}`}
          aria-expanded={!railCollapsed}
          onClick={onToggleRail}
        >
          <ToolbarGlyph name="rail" />
        </IconButton>
        <IconButton
          size="sm"
          label={inspectorLabel}
          aria-expanded={!inspectorCollapsed}
          onClick={onToggleInspector}
        >
          <ToolbarGlyph name="inspector" />
        </IconButton>
        {onToggleFullscreen != null && (
          <IconButton
            size="sm"
            label={fullscreenLabel}
            pressed={isFullscreen}
            onClick={onToggleFullscreen}
          >
            <ToolbarGlyph name={isFullscreen ? 'contract' : 'expand'} />
          </IconButton>
        )}
      </div>
    </div>
  );
}
