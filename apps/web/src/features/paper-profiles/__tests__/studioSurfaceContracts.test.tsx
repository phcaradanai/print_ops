import fs from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

import { PropertiesPanel } from '../components/PropertiesPanel.js';
import { PaperCanvas } from '../components/PaperCanvas.js';
import { LocaleProvider } from '../../../i18n/index.js';
import { DEFAULT_FORM, DEFAULT_UX } from '../model/defaults.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import type { DynamicField } from '../model/types.js';

/**
 * The inspector/canvas contracts the product-owner review measured:
 *
 *   D2  a field is not printed on the browser's default button face,
 *   D3  the selected field's name gets room beside five icon actions,
 *   D4  the rotation grip sits on the turned layer's corner,
 *   D8  the paper-rotation presets fit "180°"/"270°".
 *
 * jsdom cannot lay out text, so the geometric half of each fix is pinned in the
 * stylesheet it is written in; the DOM half (classes, action grouping) is
 * rendered here.
 */
const CSS = {
  editor: ['src/paperProfilesEditor.css', 'apps/web/src/paperProfilesEditor.css'],
  canvas: ['src/features/paper-profiles/components/canvas.css', 'apps/web/src/features/paper-profiles/components/canvas.css'],
  studio: ['src/features/paper-profiles/studio/studio-workspace.css', 'apps/web/src/features/paper-profiles/studio/studio-workspace.css'],
};

function source(paths: string[]): string {
  return paths.map((candidate) => {
    try {
      return fs.readFileSync(resolve(process.cwd(), candidate), 'utf8');
    } catch {
      return '';
    }
  }).find((text) => text.length > 0) ?? '';
}

function block(css: string, selector: string): string {
  const at = css.indexOf('\n' + selector);
  expect(at, selector + ' missing from its stylesheet').toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
}

const editorCss = source(CSS.editor);
const canvasCss = source(CSS.canvas);
const studioCss = source(CSS.studio);

const FIELD = {
  id: 'f1', key: 'hn', label: 'Specimen barcode', type: 'text', xMm: 4, yMm: 6,
  fontSize: 12, bold: true, color: '#000000', align: 'center', defaultValue: '',
} as DynamicField;

function renderPanel(field: DynamicField): string {
  const editor = {
    form: DEFAULT_FORM,
    ux: { ...DEFAULT_UX, displayUnit: 'mm' },
    selectedField: field,
    selectedFieldIds: [field.id],
    state: { selectedFieldId: field.id },
  } as unknown as PaperProfileEditor;
  return renderToStaticMarkup(<PropertiesPanel editor={editor} t={(key) => key} />);
}

describe('D2 — the field surface is not a button', () => {
  it('resets the UA button face, border and padding on the canvas field', () => {
    const rule = block(editorCss, '.paper-profiles-page .pp-canvas-field {');
    expect(rule).toContain('appearance: none');
    expect(rule).toContain('background: transparent');
    expect(rule).toContain('padding: 0');
    expect(rule).toContain('border: 0');
    expect(rule).toContain('overflow: visible');
  });

  it('lets the printed box follow the rendered text instead of a fixed line box', () => {
    expect(block(canvasCss, '.paper-profiles-page .pp-canvas-field__content {')).toContain('height: auto');
    expect(block(canvasCss, '.paper-profiles-page .pp-canvas-field__ink {')).toContain('height: auto');
    expect(block(canvasCss, '.paper-profiles-page .pp-canvas-field__ink {')).toContain('overflow: visible');
  });
});

describe('D3 — the field name gets room beside five actions', () => {
  it('puts the name on its own wrapping row and the actions in a group', () => {
    const html = renderPanel(FIELD);
    expect(html).toContain('class="pp-props__header pp-props__header--field"');
    expect(html).toContain('class="pp-props__actions"');
    const header = /<header class="pp-props__header pp-props__header--field">([\s\S]*?)<\/header>/.exec(html);
    expect(header).not.toBeNull();
    const nameAt = header![1]!.indexOf('<strong>');
    const actionsAt = header![1]!.indexOf('pp-props__actions');
    expect(nameAt).toBeGreaterThanOrEqual(0);
    expect(actionsAt).toBeGreaterThan(nameAt);
    // Five icon actions, all inside the actions group.
    expect((header![1]!.match(/<button/g) ?? []).length).toBe(5);
    for (const label of [
      'page.paperProfiles.lockField',
      'page.paperProfiles.bringToFront',
      'page.paperProfiles.sendToBack',
      'page.paperProfiles.duplicateField',
      'page.paperProfiles.remove',
    ]) {
      expect(header![1]!).toContain('aria-label="' + label + '"');
    }
  });

  it('wraps the full name in the 288 px inspector without clamping it', () => {
    const rule = block(editorCss, '.paper-profiles-page .pp-props__header--field strong {');
    // The old two-line clamp truncated a three-line field name by 20 px. The
    // header wraps to as many lines as the name needs and the actions follow.
    expect(rule).not.toContain('-webkit-line-clamp');
    expect(rule).toContain('overflow: visible');
    expect(rule).toContain('flex: 1 1 100%');
    expect(rule).toContain('white-space: normal');
    expect(block(editorCss, '.paper-profiles-page .pp-props__header--field {')).toContain('flex-wrap: wrap');
  });
});

describe('D4 — the rotation grip follows the turned layer, clear of the printed box', () => {
  it('draws the grip through a 12 px handle wholly outside the field', () => {
    const markup = renderToStaticMarkup(
      <LocaleProvider>
        <PaperCanvas
          form={DEFAULT_FORM}
          ux={{ ...DEFAULT_UX, dynamicFields: [FIELD] }}
          scale={1}
          sheetRef={{ current: null }}
          selectedFieldId={FIELD.id}
          selectedFieldIds={[FIELD.id]}
          onFieldPointerDown={() => undefined}
          onFieldSelect={() => undefined}
          onFieldResizePointerDown={() => undefined}
          onFieldRotatePointerDown={() => undefined}
        />
      </LocaleProvider>,
    );
    const grip = /<span[^>]*class="pp-rotate-handle"[^>]*style="([^"]*)"/.exec(markup);
    expect(grip, 'rotation grip').not.toBeNull();
    // The geometry is inline (model/gesture.ts), so a stylesheet cannot silently
    // move it back over the field: 12 px handle, 6 px of air, translated outward.
    expect(grip![1]).toContain('width:12px');
    expect(grip![1]).toContain('height:12px');
    expect(grip![1]).toContain('transform:translate(calc(100% + 6px), -50%)');
    // The stylesheet keeps the paint (the old 22 px hit box is gone).
    const rule = block(canvasCss, '.paper-profiles-page .pp-rotate-handle {');
    expect(rule).toContain('border: 1.5px solid var(--primary)');
    expect(canvasCss).not.toContain('.pp-rotate-handle::before');
  });
});

describe('D8 — paper-rotation presets fit their content', () => {
  it('lets the chips size to their label and own a full inspector row', () => {
    const rule = block(editorCss, '.paper-profiles-page .pp-rotation-preset {');
    expect(rule).toContain('min-width: max-content');
    expect(rule).toContain('white-space: nowrap');
    expect(block(studioCss, '.pp-studio .pp-rotation-presets {')).toContain('grid-column: 1 / -1');
  });
});
