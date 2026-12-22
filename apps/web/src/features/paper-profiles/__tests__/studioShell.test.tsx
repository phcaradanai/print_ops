// @vitest-environment jsdom

/**
 * Paper Profile Studio chrome — behaviour contract.
 *
 * The shell exists so the canvas workstream can hand it three panes and a mode
 * without re-deriving the same furniture. These tests pin the parts the other
 * workstreams code against: the tablist contract, the rail/inspector toggles and
 * their keyboard chords, the labelled status region, the layer list's selection
 * model, and the Thai rendering. The last block is a static read of `studio.css`
 * — wrapping, the type scale, the breakpoints and the "no literal colour" rule
 * are all things jsdom cannot observe rendered, but they are exactly the rules
 * the design system enforces, so they are asserted against the source.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../../../i18n/index.js';
import { t } from '../../../i18n/translations.js';
import { StudioShell, type StudioMode, type StudioShellProps } from '../components/StudioShell.js';
import { StudioLayersPanel, type StudioLayer } from '../components/StudioLayersPanel.js';

let container: HTMLDivElement | undefined;
let root: Root | undefined;

/** Installs a browser-shaped locale store so `LocaleProvider` picks a language. */
function stubLocale(locale: 'en' | 'th'): void {
  const store = new Map<string, string>([['printops-locale', locale]]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => store.clear(),
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() { return store.size; },
  });
}

const STATUS: StudioShellProps['status'] = {
  sizeLabel: '50 × 30 mm',
  dpiLabel: '203 dpi',
  zoomLabel: '100%',
  selectionLabel: '2 layers',
  warnings: ['Margin 1.5 mm is inside the printable area.'],
};

interface HostOptions {
  mode?: StudioMode;
  railCollapsed?: boolean;
  inspectorCollapsed?: boolean;
  status?: StudioShellProps['status'];
  onModeChange?: (mode: StudioMode) => void;
  onToggleRail?: () => void;
  onToggleInspector?: () => void;
  onToggleFullscreen?: () => void;
}

/**
 * A host the way the real workspace will use the shell: it owns mode, the two
 * collapse preferences and fullscreen, and persists nothing here. That is what
 * makes the toggle assertions meaningful — the shell must drive the host's
 * state, not private replicas of it.
 */
function StudioHost({ options }: { options: HostOptions }) {
  const [mode, setMode] = useState<StudioMode>(options.mode ?? 'design');
  const [railCollapsed, setRailCollapsed] = useState(options.railCollapsed ?? false);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(options.inspectorCollapsed ?? false);
  const [fullscreen, setFullscreen] = useState(false);

  return (
    <StudioShell
      title={<span>Patient label · 50 × 30 mm</span>}
      layers={<div>layer-stub</div>}
      canvas={<div>{mode === 'design' ? 'design-surface' : 'preview-surface'}</div>}
      inspector={<div>inspector-stub</div>}
      mode={mode}
      onModeChange={(next) => {
        options.onModeChange?.(next);
        setMode(next);
      }}
      actions={<button type="button">Save</button>}
      insertTools={<button type="button">Insert text</button>}
      status={options.status ?? STATUS}
      railCollapsed={railCollapsed}
      inspectorCollapsed={inspectorCollapsed}
      onToggleRail={() => {
        options.onToggleRail?.();
        setRailCollapsed((collapsed) => !collapsed);
      }}
      onToggleInspector={() => {
        options.onToggleInspector?.();
        setInspectorCollapsed((collapsed) => !collapsed);
      }}
      isFullscreen={fullscreen}
      onToggleFullscreen={() => {
        options.onToggleFullscreen?.();
        setFullscreen((current) => !current);
      }}
    />
  );
}

function renderShell(options: HostOptions = {}): void {
  act(() => {
    root?.render(
      <LocaleProvider>
        <StudioHost options={options} />
      </LocaleProvider>,
    );
  });
}

function tabs(): HTMLButtonElement[] {
  return [...(container?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])];
}

function options(): HTMLButtonElement[] {
  return [...(container?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])];
}

function buttonByLabel(label: string, scope: ParentNode = container!): HTMLButtonElement {
  const found = [...scope.querySelectorAll('button')].find(
    (button) => button.getAttribute('aria-label') === label,
  );
  if (!found) throw new Error(`button not found: ${label}`);
  return found;
}

function rail(): HTMLElement {
  const found = container?.querySelector<HTMLElement>('.studio-shell__rail');
  if (!found) throw new Error('rail not rendered');
  return found;
}

function inspector(): HTMLElement {
  const found = container?.querySelector<HTMLElement>('.studio-shell__inspector');
  if (!found) throw new Error('inspector not rendered');
  return found;
}

function statusBar(): HTMLElement {
  const found = container?.querySelector<HTMLElement>('.studio-status-bar');
  if (!found) throw new Error('status bar not rendered');
  return found;
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.click();
  });
}

/** A window-level chord, the way the shell listens for one. */
async function pressKey(init: KeyboardEventInit): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', init));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  stubLocale('en');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  container?.remove();
  document.body.innerHTML = '';
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('StudioShell · mode switch', () => {
  it('renders all three modes as a labelled tablist with the active tab selected', () => {
    renderShell();
    const [design, preview, split] = tabs();

    expect(design?.textContent).toBe(t('en', 'studio.mode.design'));
    expect(preview?.textContent).toBe(t('en', 'studio.mode.preview'));
    expect(split?.textContent).toBe(t('en', 'studio.mode.split'));
    expect(tabs()).toHaveLength(3);
    expect(design?.getAttribute('aria-selected')).toBe('true');
    expect(preview?.getAttribute('aria-selected')).toBe('false');
    expect(split?.getAttribute('aria-selected')).toBe('false');
    expect(container?.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe(
      t('en', 'studio.mode.label'),
    );
  });

  it('reports a mode change and swaps the canvas when the other tab is chosen', async () => {
    const onModeChange = vi.fn();
    renderShell({ onModeChange });
    const [, preview] = tabs();

    await click(preview!);

    expect(onModeChange).toHaveBeenCalledWith('preview');
    expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs()[0]?.getAttribute('aria-selected')).toBe('false');
    expect(container?.querySelector('[role="tabpanel"]')?.textContent).toBe('preview-surface');
  });

  it('cycles design → live output → split with Ctrl/Cmd+Shift+P', async () => {
    const onModeChange = vi.fn();
    renderShell({ onModeChange });

    await pressKey({ key: 'P', ctrlKey: true, shiftKey: true });
    expect(onModeChange).toHaveBeenLastCalledWith('preview');

    await pressKey({ key: 'P', metaKey: true, shiftKey: true });
    expect(onModeChange).toHaveBeenLastCalledWith('split');

    await pressKey({ key: 'P', ctrlKey: true, shiftKey: true });
    expect(onModeChange).toHaveBeenLastCalledWith('design');
    expect(onModeChange).toHaveBeenCalledTimes(3);
  });

  it('wires the preview tab to the canvas panel and advertises the shortcut', () => {
    renderShell();
    const preview = tabs()[1]!;
    const panel = container?.querySelector<HTMLElement>('[role="tabpanel"]');

    expect(panel?.id).toBeTruthy();
    expect(preview.getAttribute('aria-controls')).toBe(panel?.id);
    expect(preview.getAttribute('aria-keyshortcuts')).toContain('Control+Shift+P');
    expect(preview.getAttribute('title')).toContain(t('en', 'studio.shortcut.preview'));
  });
});

describe('StudioShell · rail and inspector', () => {
  it('collapses and re-expands the rail from its labelled toggle', async () => {
    const onToggleRail = vi.fn();
    renderShell({ onToggleRail });
    const toggle = buttonByLabel(t('en', 'studio.rail.toggle'));

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(rail().hasAttribute('hidden')).toBe(false);

    await click(toggle);
    expect(onToggleRail).toHaveBeenCalledTimes(1);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(rail().hasAttribute('hidden')).toBe(true);

    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(rail().hasAttribute('hidden')).toBe(false);
  });

  it('collapses the inspector from its labelled toggle', async () => {
    const onToggleInspector = vi.fn();
    renderShell({ onToggleInspector });
    const toggle = buttonByLabel(t('en', 'studio.inspector.toggle'));

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await click(toggle);

    expect(onToggleInspector).toHaveBeenCalledTimes(1);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(inspector().hasAttribute('hidden')).toBe(true);
  });

  it('toggles the rail with Ctrl/Cmd+` and leaves the mode alone', async () => {
    const onToggleRail = vi.fn();
    const onModeChange = vi.fn();
    renderShell({ onToggleRail, onModeChange });

    await pressKey({ key: '`', code: 'Backquote', ctrlKey: true });
    expect(onToggleRail).toHaveBeenCalledTimes(1);
    expect(onModeChange).not.toHaveBeenCalled();
    expect(rail().hasAttribute('hidden')).toBe(true);

    await pressKey({ key: '`', code: 'Backquote', metaKey: true });
    expect(onToggleRail).toHaveBeenCalledTimes(2);
    expect(rail().hasAttribute('hidden')).toBe(false);
  });

  it('documents the rail chord in the toggle tooltip', () => {
    renderShell();
    const toggle = buttonByLabel(t('en', 'studio.rail.toggle'));
    expect(toggle.getAttribute('title')).toContain(t('en', 'studio.shortcut.rail'));
  });

  it('puts the insert tools above the layer list inside the rail', () => {
    renderShell();
    const header = rail().querySelector('.studio-shell__rail-header');

    expect(header?.textContent).toContain(t('en', 'studio.rail.insert'));
    expect(header?.textContent).toContain('Insert text');
    expect(header?.nextElementSibling?.textContent).toContain('layer-stub');
  });

  it('toggles fullscreen and exposes the exit label and pressed state', async () => {
    renderShell();
    const enter = buttonByLabel(t('en', 'studio.fullscreen.enter'));

    await click(enter);

    const exit = buttonByLabel(t('en', 'studio.fullscreen.exit'));
    expect(exit.getAttribute('aria-pressed')).toBe('true');
    expect(container?.querySelector('.studio-shell')?.getAttribute('data-fullscreen')).toBe('true');
  });
});

describe('StudioShell · status bar', () => {
  it('shows the four status labels and values in a named status region', () => {
    renderShell();
    const bar = statusBar();

    expect(bar.getAttribute('role')).toBe('status');
    expect(bar.getAttribute('aria-label')).toBe(t('en', 'studio.status.label'));
    for (const key of ['size', 'dpi', 'zoom', 'selection']) {
      expect(bar.textContent).toContain(t('en', `studio.status.${key}`));
    }
    expect(bar.textContent).toContain(STATUS.sizeLabel);
    expect(bar.textContent).toContain(STATUS.dpiLabel);
    expect(bar.textContent).toContain(STATUS.zoomLabel);
    expect(bar.textContent).toContain(STATUS.selectionLabel);
  });

  it('renders warnings compactly in the warning tone, announced assertively', () => {
    renderShell();
    const warning = container?.querySelector('.studio-status-bar__warning');

    expect(warning?.textContent).toBe(STATUS.warnings![0]);
    expect(warning?.className).toContain('ui-badge--warning');
    expect(container?.querySelector('.studio-status-bar__warnings')?.getAttribute('role')).toBe('alert');
    expect(statusBar().textContent).toContain(t('en', 'studio.status.warnings'));
  });
});

describe('StudioShell · narrow viewport', () => {
  it('starts with both panels collapsed when nothing controls them at ≤1024px', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width: 1024px'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));

    act(() => {
      root?.render(
        <LocaleProvider>
          <StudioShell
            title="Narrow"
            layers={<div>layers</div>}
            canvas={<div>canvas</div>}
            inspector={<div>inspector</div>}
            mode="design"
            onModeChange={() => {}}
            status={STATUS}
          />
        </LocaleProvider>,
      );
    });

    expect(rail().hasAttribute('hidden')).toBe(true);
    expect(inspector().hasAttribute('hidden')).toBe(true);
  });
});

const LAYERS: StudioLayer[] = [
  { id: 'l1', name: 'Patient name', type: 'text', selected: true },
  { id: 'l2', name: 'HN barcode', type: 'barcode', selected: false, hidden: true },
  { id: 'l3', name: 'Clinic logo', type: 'image', selected: false, locked: true },
];

interface LayersHostProps {
  onSelect: (id: string) => void;
  onToggleHidden?: (id: string) => void;
  onToggleLocked?: (id: string) => void;
  empty?: boolean;
  emptyLabel?: string;
}

/** Controlled host: selection lives in the parent, exactly as the editor will own it. */
function LayersHost({ onSelect, onToggleHidden, onToggleLocked, empty = false, emptyLabel = '' }: LayersHostProps) {
  const [selectedId, setSelectedId] = useState('l1');
  const layers = empty
    ? []
    : LAYERS.map((layer) => ({ ...layer, selected: layer.id === selectedId }));

  return (
    <StudioLayersPanel
      layers={layers}
      onSelect={(id) => {
        onSelect(id);
        setSelectedId(id);
      }}
      onToggleHidden={onToggleHidden}
      onToggleLocked={onToggleLocked}
      emptyLabel={emptyLabel}
    />
  );
}

function renderLayers(props: LayersHostProps): void {
  act(() => {
    root?.render(
      <LocaleProvider>
        <LayersHost {...props} />
      </LocaleProvider>,
    );
  });
}

describe('StudioLayersPanel', () => {
  it('renders a labelled listbox with a type glyph, the name and the toggles', () => {
    renderLayers({ onSelect: vi.fn(), onToggleHidden: vi.fn(), onToggleLocked: vi.fn() });

    const listbox = container?.querySelector('[role="listbox"]');
    const headingId = listbox?.getAttribute('aria-labelledby');
    expect(headingId).toBeTruthy();
    // React's useId emits colons, so the id is looked up as an attribute value.
    expect(container?.querySelector(`[id="${headingId}"]`)?.textContent).toBe(
      t('en', 'studio.layers.title'),
    );
    expect(container?.querySelector('.studio-layers__glyph')?.textContent).toBe('T');
    expect(options()).toHaveLength(3);
    expect(options()[0]?.textContent).toContain('Patient name');
    expect(buttonByLabel(t('en', 'studio.layers.hide'))).toBeTruthy();
    expect(buttonByLabel(t('en', 'studio.layers.unlock'))).toBeTruthy();
  });

  it('selects a layer by click and keeps exactly one row in the tab order', async () => {
    const onSelect = vi.fn();
    renderLayers({ onSelect, onToggleHidden: vi.fn(), onToggleLocked: vi.fn() });

    expect(options()[0]?.getAttribute('aria-selected')).toBe('true');
    expect(options()[0]?.tabIndex).toBe(0);
    expect(options()[1]?.tabIndex).toBe(-1);

    await click(options()[1]!);

    expect(onSelect).toHaveBeenCalledWith('l2');
    expect(options()[1]?.getAttribute('aria-selected')).toBe('true');
    expect(options()[0]?.getAttribute('aria-selected')).toBe('false');
    expect(options()[1]?.tabIndex).toBe(0);
  });

  it('moves the selection with ArrowDown and ArrowUp', async () => {
    const onSelect = vi.fn();
    renderLayers({ onSelect, onToggleHidden: vi.fn(), onToggleLocked: vi.fn() });

    const first = options()[0]!;
    first.focus();
    await act(async () => {
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });

    expect(onSelect).toHaveBeenCalledWith('l2');
    expect(options()[1]?.getAttribute('aria-selected')).toBe('true');

    await act(async () => {
      options()[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });

    expect(onSelect).toHaveBeenLastCalledWith('l1');
    expect(options()[0]?.getAttribute('aria-selected')).toBe('true');
  });

  it('reports the hidden and locked toggles with the row id and their pressed state', async () => {
    const onToggleHidden = vi.fn();
    const onToggleLocked = vi.fn();
    renderLayers({ onSelect: vi.fn(), onToggleHidden, onToggleLocked });

    const show = buttonByLabel(t('en', 'studio.layers.show'));
    expect(show.getAttribute('aria-pressed')).toBe('true');
    await click(show);
    expect(onToggleHidden).toHaveBeenCalledWith('l2');

    const unlock = buttonByLabel(t('en', 'studio.layers.unlock'));
    expect(unlock.getAttribute('aria-pressed')).toBe('true');
    await click(unlock);
    expect(onToggleLocked).toHaveBeenCalledWith('l3');
  });

  it('renders the supplied empty label, and the studio default when none is given', () => {
    renderLayers({ onSelect: vi.fn(), empty: true, emptyLabel: 'ยังไม่มีเลเยอร์' });
    expect(container?.textContent).toContain('ยังไม่มีเลเยอร์');
    expect(options()).toHaveLength(0);

    renderLayers({ onSelect: vi.fn(), empty: true, emptyLabel: '' });
    expect(container?.textContent).toContain(t('en', 'studio.layers.empty'));
  });
});

describe('StudioShell · Thai locale', () => {
  beforeEach(() => {
    stubLocale('th');
  });

  it('renders the studio chrome, rail and status bar in Thai', () => {
    renderShell();

    expect(tabs()[0]?.textContent).toBe(t('th', 'studio.mode.design'));
    expect(tabs()[1]?.textContent).toBe(t('th', 'studio.mode.preview'));
    expect(tabs()[2]?.textContent).toBe(t('th', 'studio.mode.split'));
    expect(buttonByLabel(t('th', 'studio.rail.toggle'))).toBeTruthy();
    expect(buttonByLabel(t('th', 'studio.inspector.toggle'))).toBeTruthy();
    expect(container?.textContent).toContain(t('th', 'studio.rail.insert'));
    expect(statusBar().textContent).toContain(t('th', 'studio.status.size'));
    expect(statusBar().getAttribute('aria-label')).toBe(t('th', 'studio.status.label'));
    expect(container?.textContent).not.toContain('Print Preview');
  });
});

describe('studio.css contract', () => {
  // The jsdom runner has no file:// `import.meta.url`, so the sheet is resolved
  // from the workspace directory and the repo root (whichever the runner used).
  const css =
    [
      resolve(process.cwd(), 'src/features/paper-profiles/components/studio.css'),
      resolve(process.cwd(), 'apps/web/src/features/paper-profiles/components/studio.css'),
    ]
      .map((path) => {
        try {
          return readFileSync(path, 'utf8');
        } catch {
          return '';
        }
      })
      .find((source) => source.length > 0) ?? '';

  /** The rule body that starts at `selector`, up to its closing brace. */
  function block(selector: string): string {
    const at = css.indexOf(selector);
    expect(at, `${selector} missing from studio.css`).toBeGreaterThanOrEqual(0);
    return css.slice(at, css.indexOf('}', at));
  }

  it('keeps every font size on the shared type scale', () => {
    expect(css).not.toMatch(/font-size:\s*(0?\.\d+rem|\d+px)/);
    expect(css).toContain('font-size: var(--font-action-size)');
    expect(css).toContain('font-size: var(--font-body-size)');
  });

  it('uses tokens only — no literal colours', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).toContain('color-mix(in srgb, var(--primary)');
  });

  it('wraps Thai copy everywhere it can appear', () => {
    for (const selector of [
      '.studio-shell {',
      '.studio-shell__bar {',
      '.studio-shell__rail,',
      '.studio-shell__inspector',
      '.studio-status-bar {',
      '.studio-layers {',
      '.studio-layers__select {',
      '.studio-mode-switch__tab {',
    ]) {
      expect(block(selector), `${selector} must wrap long Thai strings`).toContain(
        'overflow-wrap: anywhere',
      );
    }
  });

  it('fills the available height and collapses to one column at the 1024px breakpoint', () => {
    expect(block('.studio-shell {')).toContain('height: 100%');
    expect(css).toMatch(/min-height: 0/);
    expect(css).toContain('@media (max-width: 1024px)');
    expect(css).toContain('@media (max-width: 520px)');
    // Below the primary breakpoint the drawers float over a single canvas column.
    expect(css).toContain('position: absolute');
    expect(css).toContain('grid-template-columns: minmax(0, 1fr)');
  });

  it('stays inside the studio namespace and owns no shared primitive rule', () => {
    const classes = [...css.matchAll(/\.(studio-[\w-]+)/g)].map((match) => match[1]);
    expect(classes.length).toBeGreaterThan(20);
    expect(css).not.toMatch(/^\.ui-/m);
  });
});
