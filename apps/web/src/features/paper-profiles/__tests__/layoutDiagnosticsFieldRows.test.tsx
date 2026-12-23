// @vitest-environment jsdom

import fs from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translations } from '../../../i18n/translations.js';
import { LayoutDiagnosticsCard } from '../components/LayoutDiagnosticsCard.js';
import { DEFAULT_FORM, DEFAULT_UX } from '../model/defaults.js';
import { paperLayoutDiagnostic } from '../model/validation.js';
import type { DynamicField, PaperForm } from '../model/types.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';

/**
 * D5/D7: the layout card reports fields outside cell 1 (with a navigation-only
 * action) and quotes the largest cell from the same equal-width equation the
 * "reduce cell width" fix writes.
 */
const FIELD: DynamicField = {
  id: 'f-wide', key: 'specimen_barcode', label: 'Specimen barcode', defaultValue: '1234567890',
  type: 'text', xMm: 50, yMm: 20, fontSize: 10, bold: false, color: '#000000', align: 'left',
  displayWidthMm: 20,
};

const FITTING_FORM: PaperForm = {
  ...DEFAULT_FORM,
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  orientation: 'landscape',
  layout: { columns: 2, cellWidthMm: 47, cellHeightMm: 71, columnGapMm: 2, rowPitchMm: 73, enabled: true },
};

const OVERFLOW_FORM: PaperForm = {
  ...FITTING_FORM,
  layout: { columns: 2, cellWidthMm: 60, cellHeightMm: 71, columnGapMm: 2, rowPitchMm: 73, enabled: true },
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => undefined, configurable: true });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
});

function renderCard(form: PaperForm, fields: DynamicField[], locale: 'en' | 'th' = 'en') {
  const selectField = vi.fn();
  const editor = {
    form,
    ux: { ...DEFAULT_UX, dynamicFields: fields },
    state: { selectedFieldId: null },
    selectedFieldIds: [],
    patchForm: vi.fn(),
    selectField,
  } as unknown as PaperProfileEditor;
  act(() => {
    root.render(
      <LayoutDiagnosticsCard
        editor={editor}
        diagnostic={paperLayoutDiagnostic(form, fields)}
        t={(key) => translations[locale][key] ?? key}
      />,
    );
  });
  return { selectField, text: () => container.textContent ?? '' };
}

describe('layout diagnostics — fields outside cell 1', () => {
  it('reports the field with its per-side overflow and a navigation-only action', () => {
    const { selectField, text } = renderCard(FITTING_FORM, [FIELD]);
    expect(text()).toContain('Fields outside the cell');
    expect(text()).toContain('outside cell 1');
    expect(text()).toContain('Specimen barcode');
    expect(text()).toContain('Right 23.00 mm (184 dots)');
    const row = container.querySelector<HTMLButtonElement>('.pp-layout-diagnostics__field')!;
    expect(row.getAttribute('data-field-id')).toBe('f-wide');
    act(() => row.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(selectField).toHaveBeenCalledWith('f-wide');
  });

  it('keeps the layout-overflow card class free for the layout rule it belongs to', () => {
    // The field-only notice uses its own class so the layout overflow card the
    // evidence suite reads is still exactly the layout overflow card.
    renderCard(FITTING_FORM, [FIELD]);
    expect(container.querySelector('.pp-field-overflow')).not.toBeNull();
    expect(container.querySelector('.pp-layout-diagnostics')).toBeNull();
  });

  it('quotes the largest cell from the equal-width equation, matching the fix', () => {
    const { text } = renderCard(OVERFLOW_FORM, []);
    expect(text()).toContain('Largest cell (equal-width)');
    expect(text()).toContain('47.00 × 71.00 mm (376 × 567 dots)');
    expect(text()).toContain('Reduce cell width to 47.00 mm');
  });
});

describe('stylesheet contracts for the field-overflow notice', () => {
  const css = [
    'src/paperProfilesCompletion.css',
    'apps/web/src/paperProfilesCompletion.css',
  ].map((candidate) => {
    try {
      return fs.readFileSync(resolve(process.cwd(), candidate), 'utf8');
    } catch {
      return '';
    }
  }).find((source) => source.length > 0) ?? '';

  it('gives the field notice the diagnostics surface without the layout class', () => {
    expect(css).toContain('.paper-profiles-page .pp-field-overflow');
    expect(css).toContain('.pp-layout-diagnostics__field');
  });
});
