// @vitest-environment jsdom

/**
 * Design | Live Output | Split View — the behaviour contract.
 *
 * The operator asked for three synchronized views of one document: the editable
 * canvas, the production output the printer receives, and both side by side.
 * These tests pin what makes that trustworthy:
 *
 *   1. each mode renders exactly the panels it names (and split renders both);
 *   2. switching modes does not reset the editor's selection — the view changes,
 *      the document does not;
 *   3. the live output re-renders when a printed setting changes, because it is
 *      built from the serialized form, not from object identity;
 *   4. the output policy control shows the scale and the affected-elements count
 *      whenever the policy is not "actual", and the preview states the warnings
 *      and the printer feed direction;
 *   5. split stacks vertically below the 1024px breakpoint (studio.css).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LocaleProvider, useLocale } from '../../../i18n/index.js';
import { t } from '../../../i18n/translations.js';
import { EditorViewModes, OutputPolicyControl } from '../components/EditorViewModes.js';
import { PrintPreview } from '../components/PrintPreview.js';
import { StudioShell, type StudioMode } from '../components/StudioShell.js';
import { usePaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { resolveFormGeometry } from '../model/labelGeometry.js';
import { countAffectedElements, effectiveScalePercent } from '../model/outputPolicy.js';
import type { DynamicField, PaperOutputPolicy } from '../model/types.js';

let container: HTMLDivElement | undefined;
let root: Root | undefined;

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

const STATUS = {
  sizeLabel: '100 × 75 mm',
  dpiLabel: '203 DPI · 799 × 599',
  zoomLabel: '100%',
  selectionLabel: '1 selected',
};

/**
 * The real editor state, driven the way the workspace drives it: one field on a
 * 100 × 75 mm sheet that is turned a quarter for print — the case where the
 * default "actual" policy cannot fit and must say so.
 */
function ViewModesHost({ initialMode = 'design' }: { initialMode?: StudioMode }) {
  const editor = usePaperProfileEditor();
  const [mode, setMode] = useState<StudioMode>(initialMode);
  const [policy, setPolicy] = useState<PaperOutputPolicy>('actual');

  useEffect(() => {
    const initial = editor;
    initial.patchForm('heightMm', 75);
    initial.patchForm('rotation', 90);
    initial.addField();
    // The editor is seeded once, exactly as opening a profile does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const geometry = resolveFormGeometry(editor.form, { outputPolicy: policy });

  return (
    <StudioShell
      title={<span>View modes</span>}
      layers={<div>layers</div>}
      canvas={
        <EditorViewModes
          mode={mode}
          design={
            <div data-testid="design-pane">
              <span data-testid="selected-field">{editor.state.selectedFieldId ?? 'none'}</span>
            </div>
          }
          output={
            <PrintPreview
              form={editor.form}
              fields={editor.ux.dynamicFields}
              outputPolicy={policy}
            />
          }
        />
      }
      inspector={<div>inspector</div>}
      actions={
        <>
          <button
            type="button"
            onClick={() => editor.patchForm('rotation', ((editor.form.rotation ?? 0) + 90) % 360)}
          >
            rotate
          </button>
          <OutputPolicyControl
            value={policy}
            onChange={setPolicy}
            scalePercent={effectiveScalePercent(geometry)}
            affectedCount={countAffectedElements(geometry, editor.ux.dynamicFields)}
          />
        </>
      }
      status={STATUS}
      mode={mode}
      onModeChange={setMode}
    />
  );
}

async function flush(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => { await Promise.resolve(); });
  }
}

async function renderHost(initialMode: StudioMode = 'design'): Promise<void> {
  await act(async () => {
    root?.render(
      <LocaleProvider>
        <ViewModesHost initialMode={initialMode} />
      </LocaleProvider>,
    );
  });
  await flush();
}

function tabs(): HTMLButtonElement[] {
  return [...(container?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])];
}

function tab(mode: string): HTMLButtonElement {
  const found = tabs().find((candidate) => candidate.dataset['mode'] === mode);
  if (!found) throw new Error(`mode tab not found: ${mode}`);
  return found;
}

async function chooseMode(mode: string): Promise<void> {
  await act(async () => { tab(mode).click(); });
}

function designPane(): HTMLElement | null {
  return container?.querySelector<HTMLElement>('[data-testid="design-pane"]') ?? null;
}

function selectedFieldId(): string {
  return container?.querySelector<HTMLElement>('[data-testid="selected-field"]')?.textContent ?? 'missing';
}

function iframe(): HTMLIFrameElement | null {
  return container?.querySelector<HTMLIFrameElement>('iframe') ?? null;
}

function preview(): HTMLElement | null {
  return container?.querySelector<HTMLElement>('.print-preview') ?? null;
}

function previewText(): string {
  return preview()?.textContent ?? '';
}

function policyControl(): HTMLElement {
  const found = container?.querySelector<HTMLElement>('.studio-output-policy');
  if (!found) throw new Error('output policy control not rendered');
  return found;
}

async function choosePolicy(policy: PaperOutputPolicy): Promise<void> {
  const select = policyControl().querySelector('select');
  if (!select) throw new Error('output policy select not rendered');
  await act(async () => {
    select.value = policy;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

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

describe('view modes', () => {
  it('offers three modes in one tablist', async () => {
    await renderHost();
    expect(tabs()).toHaveLength(3);
    expect(tabs().map((element) => element.textContent)).toEqual([
      t('en', 'studio.mode.design'),
      t('en', 'studio.mode.preview'),
      t('en', 'studio.mode.split'),
    ]);
  });

  it('renders the design canvas, the live output, or both', async () => {
    await renderHost();
    expect(designPane()).not.toBeNull();
    expect(iframe()).toBeNull();

    await chooseMode('preview');
    expect(designPane()).toBeNull();
    expect(iframe()).not.toBeNull();
    expect(preview()?.getAttribute('data-output-policy')).toBe('actual');

    await chooseMode('split');
    expect(container?.querySelector('[data-view="split"]')).not.toBeNull();
    expect(container?.querySelector('[data-pane="design"] [data-testid="design-pane"]')).not.toBeNull();
    expect(container?.querySelector('[data-pane="output"] iframe')).not.toBeNull();
  });

  it('cycles the three modes with Ctrl/Cmd+Shift+P', async () => {
    await renderHost();
    await pressKey({ key: 'P', ctrlKey: true, shiftKey: true });
    expect(tab('preview').getAttribute('aria-selected')).toBe('true');
    await pressKey({ key: 'P', metaKey: true, shiftKey: true });
    expect(tab('split').getAttribute('aria-selected')).toBe('true');
    await pressKey({ key: 'P', ctrlKey: true, shiftKey: true });
    expect(tab('design').getAttribute('aria-selected')).toBe('true');
  });

  it('keeps the selected field when the mode changes', async () => {
    await renderHost();
    const before = selectedFieldId();
    expect(before).not.toBe('none');

    await chooseMode('preview');
    expect(designPane()).toBeNull();
    await chooseMode('split');
    const inSplit = container?.querySelector('[data-pane="design"] [data-testid="selected-field"]')?.textContent;
    expect(inSplit).toBe(before);

    await chooseMode('design');
    expect(selectedFieldId()).toBe(before);
  });
});

describe('live output reactivity', () => {
  it('re-renders the production document when the rotation changes', async () => {
    await renderHost('preview');
    const first = iframe()?.getAttribute('srcdoc') ?? '';
    expect(first).toContain('rotate(90deg)');

    const rotate = [...(container?.querySelectorAll('button') ?? [])]
      .find((button) => button.textContent === 'rotate');
    expect(rotate).toBeTruthy();
    await act(async () => { rotate!.click(); });

    const second = iframe()?.getAttribute('srcdoc') ?? '';
    expect(second).toContain('rotate(180deg)');
    expect(second).not.toBe(first);
  });
});

describe('output policy', () => {
  it('shows the scale and the affected-elements count whenever the policy is not actual', async () => {
    await renderHost('preview');
    expect(container?.querySelector('.studio-output-policy__readout')).toBeNull();

    await choosePolicy('crop');
    expect(container?.querySelector('.studio-output-policy__readout')).not.toBeNull();
    expect(policyControl().textContent).toContain('100%');
    expect(policyControl().textContent).toContain(
      t('en', 'studio.outputPolicy.affected').replace('{count}', '1'),
    );
  });

  it('warns that fit scales the label and states the effective scale', async () => {
    await renderHost('preview');
    await choosePolicy('fit');

    expect(previewText()).toContain(t('en', 'geometry.issue.outputFitScaled'));
    // 75 x 100 mm turned on a 100 x 75 mm sheet: 75%.
    expect(policyControl().textContent).toContain('75%');
    expect(policyControl().textContent).toContain(
      t('en', 'studio.outputPolicy.affected').replace('{count}', '1'),
    );
  });

  it('swaps the displayed output dimensions for rotate-media', async () => {
    await renderHost('preview');
    expect(previewText()).toContain('100 mm × 75 mm');
    expect(previewText()).not.toContain('75 mm × 100 mm');

    await choosePolicy('rotate-media');
    expect(previewText()).toContain('75 mm × 100 mm');
    expect(preview()?.getAttribute('data-output-policy')).toBe('rotate-media');
  });

  it('states the printer feed direction and the policy next to the diagnostics', async () => {
    await renderHost('preview');
    const feed = container?.querySelector('.print-preview__feed');
    expect(feed?.textContent).toBe(`${t('en', 'studio.feed.landscape')} · 90°`);
    expect(feed?.getAttribute('title')).toBe(t('en', 'studio.feed.label'));

    const policyBadge = container?.querySelector('.print-preview__policy');
    expect(policyBadge?.textContent).toBe(
      t('en', 'page.paperProfiles.previewPolicy').replace('{policy}', t('en', 'studio.outputPolicy.actual')),
    );
  });

  it('counts clipped elements at actual size and none when the page turns', () => {
    const field: DynamicField = {
      id: 'f1',
      key: 'hn',
      label: 'HN',
      defaultValue: 'HN',
      type: 'text',
      xMm: 5,
      yMm: 5,
      fontSize: 12,
      bold: false,
      color: '#111111',
      align: 'left',
    };
    const form = {
      widthMm: 100,
      heightMm: 75,
      marginTopMm: 0,
      marginRightMm: 0,
      marginBottomMm: 0,
      marginLeftMm: 0,
      dpi: 203,
      orientation: 'landscape' as const,
      rotation: 90,
    };

    // A quarter turn puts the top-left field off the 100 x 75 sheet at 100%.
    expect(countAffectedElements(resolveFormGeometry(form), [field])).toBe(1);
    // Turning the page is how it prints at full size, so nothing is clipped.
    expect(countAffectedElements(resolveFormGeometry(form, { outputPolicy: 'rotate-media' }), [field])).toBe(0);
    // Fit is the only policy that changes every element's size.
    const fitted = resolveFormGeometry(form, { outputPolicy: 'fit' });
    expect(effectiveScalePercent(fitted)).toBe(75);
    expect(countAffectedElements(fitted, [field])).toBe(1);
  });
});

describe('the operator-facing names', () => {
  it('names the three modes Design, Live Output and Split View', () => {
    expect(t('en', 'studio.mode.design')).toBe('Design');
    expect(t('en', 'studio.mode.preview')).toBe('Live Output');
    expect(t('en', 'studio.mode.split')).toBe('Split View');
    expect(t('th', 'studio.mode.preview')).toBe('ผลลัพธ์สด');
    expect(t('th', 'studio.mode.split')).toBe('มุมมองแยก');
  });

  it('offers the four output policies in order, with the asked-for names', async () => {
    await renderHost();
    const options = [...(policyControl().querySelectorAll('option') ?? [])]
      .map((option) => option.textContent);
    expect(options).toEqual([
      'Actual size',
      'Rotate media',
      'Fit to media',
      'Crop to media',
    ]);
  });
});

describe('split view is responsive', () => {
  const css = [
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

  function block(selector: string): string {
    const at = css.indexOf(selector);
    expect(at, `${selector} missing from studio.css`).toBeGreaterThanOrEqual(0);
    return css.slice(at, css.indexOf('}', at));
  }

  it('places the two panes side by side above the breakpoint', () => {
    expect(block('.studio-view-split {')).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
  });

  it('stacks the panes below 1024px', () => {
    const media = css.slice(css.indexOf('@media (max-width: 1024px)'));
    expect(media).toContain('.studio-view-split');
    expect(media).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(media).toContain('grid-template-rows: repeat(2, minmax(0, 1fr))');
  });
});
