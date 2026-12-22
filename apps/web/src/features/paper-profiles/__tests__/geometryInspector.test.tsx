// @vitest-environment jsdom

/**
 * The geometry inspector exists to make a print explainable, so these tests pin
 * the three things that would make it decorative:
 *
 *   1. the five sections render the resolved design, output, dot, transform and
 *      status numbers;
 *   2. a null selection is an empty state, not a blank panel;
 *   3. a field clipped by a quarter turn under the actual policy is marked as
 *      clipped with a warning alert, while the same field under rotate-media is
 *      not - because that policy prints every element.
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocaleProvider } from '../../../i18n/index.js';
import { GeometryInspector } from '../components/GeometryInspector.js';
import { DEFAULT_FORM } from '../model/defaults.js';
import type { DynamicField, PaperForm } from '../model/types.js';

const FORM: PaperForm = {
  ...DEFAULT_FORM,
  code: 'GEO_100X75',
  name: 'Geometry test label',
  widthMm: 100,
  heightMm: 75,
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  dpi: 203,
  orientation: 'landscape',
  unit: 'mm',
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
  layout: undefined,
};

const BARCODE: DynamicField = {
  id: 'field-sku',
  key: 'sku',
  label: 'SKU',
  defaultValue: 'ABC-123',
  type: 'barcode',
  barcodeSymbology: 'code128',
  barcodeWidthMm: 30,
  barcodeHeightMm: 12,
  xMm: 10,
  yMm: 5,
  fontSize: 12,
  bold: false,
  color: '#000000',
  align: 'left',
};

let container: HTMLDivElement | undefined;
let root: Root | undefined;

/** Installs an English locale store before LocaleProvider reads it. */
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

interface RenderOptions {
  field?: DynamicField | null;
  form?: PaperForm;
  policy?: 'actual' | 'rotate-media' | 'fit' | 'crop';
}

function renderInspector({ field = BARCODE, form = FORM, policy }: RenderOptions = {}): HTMLDivElement {
  act(() => {
    root?.render(
      <LocaleProvider>
        <GeometryInspector form={form} field={field} policy={policy} />
      </LocaleProvider>,
    );
  });
  if (!container) throw new Error('test container is not mounted');
  return container;
}

/** The text of the section owned by one h3 heading. */
function sectionText(view: HTMLElement, title: string): string {
  const heading = [...view.querySelectorAll('h3')].find((node) => node.textContent === title);
  if (!heading || !heading.parentElement) throw new Error('no section titled "' + title + '"');
  return heading.parentElement.textContent ?? '';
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
});

describe('geometry inspector', () => {
  it('renders the five resolved-geometry sections for the selected field', () => {
    const view = renderInspector();
    expect([...view.querySelectorAll('h3')].map((node) => node.textContent)).toEqual([
      'Design (document mm)',
      'Output (paper mm)',
      'Printer dots',
      'Transform',
      'Status',
    ]);
    expect(view.textContent).toContain('SKU');

    const design = sectionText(view, 'Design (document mm)');
    expect(design).toContain('10.00');
    expect(design).toContain('5.00');
    expect(design).toContain('30.00');
    expect(design).toContain('12.00');

    const output = sectionText(view, 'Output (paper mm)');
    expect(output).toContain('12.00'); // 2 mm margin + 10 mm of document offset
    expect(output).toContain('7.00');
    expect(output).toContain('100%');

    const dots = sectionText(view, 'Printer dots');
    expect(dots).toContain('96');
    expect(dots).toContain('56');
    expect(dots).toContain('240');

    const transform = sectionText(view, 'Transform');
    expect(transform).toContain('0°');
    expect(transform).toContain('Off');

    const status = sectionText(view, 'Status');
    expect(status).toContain('Inside printable area');
    expect(status).toContain('Not clipped');
    expect(view.querySelector('.ui-alert--warning')).toBeNull();
  });

  it('shows the empty state and no sections when no field is selected', () => {
    const view = renderInspector({ field: null });
    expect(view.textContent).toContain('Select a field to inspect');
    expect(view.querySelectorAll('h3')).toHaveLength(0);
    expect(view.textContent).not.toContain('Design (document mm)');
    expect(view.textContent).not.toContain('Printer dots');
  });

  it('marks a quarter-turned actual print as clipped and warns', () => {
    const view = renderInspector({
      form: { ...FORM, rotation: 90 },
      field: { ...BARCODE, xMm: 0, yMm: 5 },
    });

    const output = sectionText(view, 'Output (paper mm)');
    expect(output).toContain('68.50');
    expect(output).toContain('-10.50');
    expect(output).toContain('12.00');
    expect(output).toContain('30.00');

    const status = sectionText(view, 'Status');
    expect(status).toContain('Outside the paper');
    expect(status).toContain('Clipped');
    expect(status).toContain('Top');
    expect(status).toContain('10.50 mm');

    const warning = view.querySelector('.ui-alert--warning');
    expect(warning).not.toBeNull();
    expect(warning?.getAttribute('role')).toBe('alert');
    expect(warning?.textContent).toContain('This field will not print as designed.');
    expect(warning?.textContent).toContain('extends past the paper edge');
  });

  it('does not warn for the same quarter turn when rotate-media keeps every element', () => {
    const view = renderInspector({
      form: { ...FORM, rotation: 90 },
      field: { ...BARCODE, xMm: 0, yMm: 5 },
      policy: 'rotate-media',
    });
    const status = sectionText(view, 'Status');
    expect(status).toContain('Inside printable area');
    expect(status).toContain('Not clipped');
    expect(view.querySelector('.ui-alert--warning')).toBeNull();
  });
});
