// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusSaveTarget, sectionForFormField, sectionForSaveTarget } from '../components/saveValidationFocus.js';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

/** Minimal stand-in for the editor form: the controls carry the `name`
 * attribute the sections render, and record what the focus helper did. */
function mountFormField(name: string, tag: 'input' | 'select' = 'input'): HTMLElement {
  document.body.innerHTML = `<div class="pp-form-scroll"><${tag} name="${name}" /></div>`;
  const element = document.querySelector<HTMLElement>(`[name="${name}"]`)!;
  const scrollIntoView = vi.fn();
  Object.defineProperty(element, 'scrollIntoView', { configurable: true, value: scrollIntoView });
  return element;
}

describe('save target focus', () => {
  it('scrolls to and focuses the form control named for the field', () => {
    const control = mountFormField('pp-field-name');

    expect(focusSaveTarget({ kind: 'formField', field: 'name' })).toBe(true);
    expect(document.activeElement).toBe(control);
    expect(control.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
  });

  it('finds layout and margin controls by their rendered names', () => {
    const cell = mountFormField('pp-field-layout-cellWidthMm', 'select');
    expect(focusSaveTarget({ kind: 'formField', field: 'layout.cellWidthMm' })).toBe(true);
    expect(document.activeElement).toBe(cell);

    const margin = mountFormField('pp-field-marginTopMm');
    expect(focusSaveTarget({ kind: 'formField', field: 'marginTopMm' })).toBe(true);
    expect(document.activeElement).toBe(margin);
  });

  it('focuses a dynamic field card so selecting it follows focus', () => {
    document.body.innerHTML = '<div id="paper-field-f1" tabindex="0"></div>';

    expect(focusSaveTarget({ kind: 'dynamicField', id: 'f1' })).toBe(true);
    expect(document.activeElement?.id).toBe('paper-field-f1');
  });

  it('reports a missing control instead of throwing', () => {
    expect(focusSaveTarget({ kind: 'formField', field: 'widthMm' })).toBe(false);
    expect(focusSaveTarget({ kind: 'dynamicField', id: 'gone' })).toBe(false);
  });
});

describe('save target sections', () => {
  it('opens the section that owns each control', () => {
    expect(sectionForFormField('code')).toBe('basicInfo');
    expect(sectionForFormField('name')).toBe('basicInfo');
    expect(sectionForFormField('widthMm')).toBe('dimensions');
    expect(sectionForFormField('rotation')).toBe('dimensions');
    expect(sectionForFormField('layout.rowPitchMm')).toBe('dimensions');
    expect(sectionForFormField('marginLeftMm')).toBe('margins');
    expect(sectionForFormField('marginBottomMm')).toBe('margins');
  });

  it('opens the fields section for a dynamic field issue', () => {
    expect(sectionForSaveTarget({ kind: 'formField', field: 'dpi' })).toBe('dimensions');
    expect(sectionForSaveTarget({ kind: 'dynamicField', id: 'f1' })).toBe('fields');
  });
});
