/**
 * Paper Profile Studio — chrome for the canvas-first label workspace.
 *
 * The shell owns three things and nothing else: the columns (rail, canvas,
 * inspector), the mode and panel toggles, and the keyboard contract. The canvas,
 * the print preview and the geometry model are the host's; the shell only gives
 * them a bounded, scrollable box so the page never scrolls and the sheet never
 * pushes the chrome off screen.
 *
 * Sizing: the root is `height: 100%` with `min-height: 0` on every flex child, so
 * it fills whatever the page gives it without contributing page scroll. The only
 * scrolling regions are the rail body, the inspector and the canvas.
 *
 * Responsive: 1440px shows all three columns. At 1024px and below (the product's
 * primary breakpoint) the rail and inspector stop taking column space and become
 * edge drawers over the canvas, and the shell starts with both collapsed when the
 * host has not taken control of that state (props still win — the host persists
 * the preference). Nothing here can scroll the page sideways: every container is
 * `min-width: 0` and wraps long bilingual strings.
 *
 * Keyboard: Ctrl/Cmd+Shift+P cycles Design → Live Output → Split View;
 * Ctrl/Cmd+` flips the
 * rail. Both are advertised in the matching control's tooltip and the chords
 * themselves are i18n strings, so the copy cannot drift from the handler.
 */

import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { useLocale } from '../../../i18n/index.js';
import { StudioStatusBar, type StudioStatus } from './StudioStatusBar.js';
import { StudioToolbar, nextStudioMode, type StudioMode } from './StudioToolbar.js';
import './studio.css';

export type { StudioMode, StudioStatus };

export interface StudioShellProps {
  /** Profile title line, e.g. the profile name plus its dimensions. */
  title: ReactNode;
  /** Left rail: layer list. */
  layers: ReactNode;
  /** Centre: the active view — design canvas, live output, or both in split. */
  canvas: ReactNode;
  /** Right: the contextual properties inspector for the current selection. */
  inspector: ReactNode;
  mode: StudioMode;
  onModeChange: (mode: StudioMode) => void;
  /** Toolbar actions, rendered in the top bar. */
  actions?: ReactNode;
  /** Document tools shown in the left rail header (insert text/field/barcode…). */
  insertTools?: ReactNode;
  /** Bottom status bar content: physical size, DPI, zoom, selection. */
  status: StudioStatus;
  /** Collapse the rail / inspector (persisted by the host, not by the shell). */
  railCollapsed?: boolean;
  inspectorCollapsed?: boolean;
  onToggleRail?: () => void;
  onToggleInspector?: () => void;
  /** Fullscreen editing. */
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

/**
 * The product's primary breakpoint. Below it the columns become drawers; the
 * shell reads the same query so its uncontrolled default matches the CSS.
 */
const NARROW_QUERY = '(max-width: 1024px)';

function matchesNarrowViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia(NARROW_QUERY).matches;
  } catch {
    return false;
  }
}

export function StudioShell({
  title,
  layers,
  canvas,
  inspector,
  mode,
  onModeChange,
  actions,
  insertTools,
  status,
  railCollapsed,
  inspectorCollapsed,
  onToggleRail,
  onToggleInspector,
  isFullscreen = false,
  onToggleFullscreen,
}: StudioShellProps): JSX.Element {
  const { t } = useLocale();
  const baseId = useId();
  const canvasPanelId = `${baseId}-canvas`;
  const designTabId = `${baseId}-design`;
  const previewTabId = `${baseId}-preview`;
  const splitTabId = `${baseId}-split`;

  // Uncontrolled fallbacks. When the host supplies a prop it wins; when it does
  // not, the shell still toggles and still reads correctly at narrow widths.
  const [internalRailCollapsed, setInternalRailCollapsed] = useState(matchesNarrowViewport);
  const [internalInspectorCollapsed, setInternalInspectorCollapsed] = useState(matchesNarrowViewport);
  const [narrow, setNarrow] = useState(matchesNarrowViewport);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    let query: MediaQueryList;
    try {
      query = window.matchMedia(NARROW_QUERY);
    } catch {
      return;
    }
    const handleChange = (event: MediaQueryListEvent) => setNarrow(event.matches);
    if (typeof query.addEventListener !== 'function') return;
    query.addEventListener('change', handleChange);
    return () => query.removeEventListener('change', handleChange);
  }, []);

  // Narrow viewports start with the chrome out of the way: a 390px screen cannot
  // spare 16rem + 18rem for columns. Only the uncontrolled state is coerced.
  useEffect(() => {
    if (!narrow) return;
    if (railCollapsed === undefined) setInternalRailCollapsed(true);
    if (inspectorCollapsed === undefined) setInternalInspectorCollapsed(true);
  }, [narrow, railCollapsed, inspectorCollapsed]);

  const railIsCollapsed = railCollapsed ?? internalRailCollapsed;
  const inspectorIsCollapsed = inspectorCollapsed ?? internalInspectorCollapsed;

  const toggleRail = useCallback(() => {
    if (onToggleRail) {
      onToggleRail();
      return;
    }
    setInternalRailCollapsed((collapsed) => !collapsed);
  }, [onToggleRail]);

  const toggleInspector = useCallback(() => {
    if (onToggleInspector) {
      onToggleInspector();
      return;
    }
    setInternalInspectorCollapsed((collapsed) => !collapsed);
  }, [onToggleInspector]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'p' && event.shiftKey) {
        event.preventDefault();
        onModeChange(nextStudioMode(mode));
        return;
      }
      if (!event.shiftKey && (event.key === '`' || event.code === 'Backquote')) {
        event.preventDefault();
        toggleRail();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mode, onModeChange, toggleRail]);

  const activeTabId = mode === 'design' ? designTabId : mode === 'preview' ? previewTabId : splitTabId;

  return (
    <section
      className="studio-shell"
      aria-label={t('studio.title')}
      data-mode={mode}
      data-fullscreen={isFullscreen ? 'true' : undefined}
    >
      <StudioToolbar
        title={title}
        mode={mode}
        onModeChange={onModeChange}
        actions={actions}
        railCollapsed={railIsCollapsed}
        onToggleRail={toggleRail}
        inspectorCollapsed={inspectorIsCollapsed}
        onToggleInspector={toggleInspector}
        isFullscreen={isFullscreen}
        onToggleFullscreen={onToggleFullscreen}
        panelId={canvasPanelId}
      />

      <div
        className="studio-shell__body"
        data-rail={railIsCollapsed ? 'collapsed' : 'expanded'}
        data-inspector={inspectorIsCollapsed ? 'collapsed' : 'expanded'}
      >
        <aside
          className="studio-shell__rail"
          aria-label={t('studio.rail.label')}
          hidden={railIsCollapsed}
        >
          <div className="studio-shell__rail-header">
            <h2 className="studio-shell__rail-title">{t('studio.rail.insert')}</h2>
            <div className="studio-shell__insert-tools">{insertTools}</div>
          </div>
          <div className="studio-shell__rail-body">{layers}</div>
        </aside>

        <div
          className="studio-shell__canvas"
          id={canvasPanelId}
          role="tabpanel"
          aria-labelledby={activeTabId}
        >
          {canvas}
        </div>

        <aside
          className="studio-shell__inspector"
          aria-label={t('studio.inspector.label')}
          hidden={inspectorIsCollapsed}
        >
          {inspector}
        </aside>
      </div>

      <StudioStatusBar status={status} />
    </section>
  );
}
