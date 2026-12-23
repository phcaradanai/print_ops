// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolvePaperLayoutDiagnostic, type PaperLayoutDiagnostic } from '@printerops/shared';

import { translations } from '../../../i18n/translations.js';
import { DEFAULT_FORM, DEFAULT_UX } from '../model/defaults.js';
import type { PaperForm } from '../model/types.js';
import { LayoutDiagnosticsCard } from '../components/LayoutDiagnosticsCard.js';
import type { PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';

const REPORT_FORM: PaperForm = {
  ...DEFAULT_FORM,
  code: 'REPORT_100X75',
  name: 'Report 100 x 75',
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 1,
  marginRightMm: 0,
  marginBottomMm: 1,
  marginLeftMm: 0,
  dpi: 203,
  orientation: 'landscape',
  layout: { columns: 1, cellWidthMm: 100, cellHeightMm: 75, columnGapMm: 0, rowPitchMm: 75 },
};

const TILING_FORM: PaperForm = {
  ...REPORT_FORM,
  layout: { columns: 2, cellWidthMm: 50, cellHeightMm: 75, columnGapMm: 0, rowPitchMm: 75 },
};

function diagnosticFor(form: PaperForm): PaperLayoutDiagnostic {
  return resolvePaperLayoutDiagnostic({
    widthMm: form.widthMm,
    heightMm: form.heightMm,
    marginTopMm: form.marginTopMm,
    marginRightMm: form.marginRightMm,
    marginBottomMm: form.marginBottomMm,
    marginLeftMm: form.marginLeftMm,
    orientation: form.orientation,
    dpi: form.dpi,
    gapMm: form.gapMm,
    layout: form.layout,
  })!;
}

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

function renderCard(form: PaperForm, locale: 'en' | 'th' = 'en') {
  const patchForm = vi.fn();
  const editor = {
    form,
    ux: { ...DEFAULT_UX },
    state: { selectedFieldId: null },
    selectedFieldIds: [],
    patchForm,
  } as unknown as PaperProfileEditor;
  act(() => {
    root.render(
      <LayoutDiagnosticsCard
        editor={editor}
        diagnostic={diagnosticFor(form)}
        t={(key) => translations[locale][key] ?? key}
      />,
    );
  });
  return { patchForm, text: () => container.textContent ?? '' };
}

function buttons(): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll<HTMLButtonElement>('button'));
}

function click(button: HTMLButtonElement) {
  act(() => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('layout diagnostics card — English', () => {
  it('shows the numbers, the calculation and the responsible setting', () => {
    const { text } = renderCard(TILING_FORM);
    expect(text()).toContain('Layout check');
    expect(text()).toContain('Tiling · 2 columns');
    expect(text()).toContain('Does not fit the printable area');
    expect(text()).toContain('100.00 × 75.00 mm (799 × 599 dots)');
    expect(text()).toContain('100.00 × 73.00 mm (799 × 583 dots)');
    expect(text()).toContain('2.00 mm (16 dots) too tall · bottom edge');
    expect(text()).toContain('75.00 mm (599 dots) > 75.00 − 1.00 − 1.00 = 73.00 mm (583 dots)');
    expect(text()).toContain('Change: Cell height (mm)');
    expect(text()).toContain('Go to setting');
    expect(text()).toContain('Reduce cell height to 73.00 mm');
    expect(text()).toContain('Set both vertical margins to 0 mm');
    expect(text()).toContain('Apply');
    expect(text()).toContain('Applying a fix is an undoable edit.');
  });

  it('explains that a single-label cell is not used, without offering a blocking error', () => {
    const { text } = renderCard(REPORT_FORM);
    expect(text()).toContain('Single label · the sheet is the label');
    expect(text()).toContain('A single label prints across the whole sheet');
    expect(text()).toContain('cannot block saving or printing');
    expect(container.querySelector('.pp-layout-diagnostics')?.getAttribute('data-severity')).toBe('info');
  });
});

describe('layout diagnostics card — Thai', () => {
  it('has Thai copy for every value, action and fix', () => {
    const { text } = renderCard(TILING_FORM, 'th');
    expect(text()).toContain('ตรวจสอบเลย์เอาต์');
    expect(text()).toContain('เรียงหลายช่อง · 2 คอลัมน์');
    expect(text()).toContain('ไม่พอดีกับพื้นที่พิมพ์');
    expect(text()).toContain('พื้นที่พิมพ์');
    expect(text()).toContain('สูงเกิน 2.00 มม. (16 ดอต)');
    expect(text()).toContain('ไปที่ค่าตั้ง');
    expect(text()).toContain('ลดความสูงช่องเป็น 73.00 มม.');
    expect(text()).toContain('ใช้');
    expect(text()).toContain('การแก้ไขย้อนกลับได้');
  });
});

describe('layout diagnostics card — actions', () => {
  it('applies "reduce cell height" through the editor reducer', () => {
    const { patchForm } = renderCard(TILING_FORM);
    const applyButton = buttons().find((button) => (button.textContent ?? '').includes('Reduce cell height'));
    expect(applyButton).toBeDefined();
    click(applyButton!);
    expect(patchForm).toHaveBeenCalledWith('layout', expect.objectContaining({
      columns: 2,
      cellWidthMm: 50,
      cellHeightMm: 73,
    }));
  });

  it('applies "set both vertical margins to 0 mm" as two form patches', () => {
    const { patchForm } = renderCard(TILING_FORM);
    const applyButton = buttons().find((button) => (button.textContent ?? '').includes('Set both vertical margins'));
    click(applyButton!);
    expect(patchForm).toHaveBeenCalledWith('marginTopMm', 0);
    expect(patchForm).toHaveBeenCalledWith('marginBottomMm', 0);
  });

  it('focuses and highlights the responsible setting', () => {
    const field = document.createElement('input');
    field.setAttribute('name', 'pp-field-layout-cellHeightMm');
    document.body.append(field);
    try {
      renderCard(TILING_FORM);
      const goTo = buttons().find((button) => (button.textContent ?? '').includes('Go to setting'));
      click(goTo!);
      expect(document.activeElement).toBe(field);
      expect(field.classList.contains('is-layout-diagnostic-target')).toBe(true);
    } finally {
      field.remove();
    }
  });
});
