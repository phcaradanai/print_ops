import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { BasicInfoSection } from '../components/BasicInfoSection.js';
import { DEFAULT_FORM, DEFAULT_UX, type PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import type { PaperProfileFieldMessages } from '../model/saveValidation.js';

function render(fieldErrors?: PaperProfileFieldMessages) {
  const editor = {
    form: DEFAULT_FORM,
    ux: DEFAULT_UX,
    state: { sectionsOpen: { basicInfo: true, dimensions: true, margins: false, fields: true } },
    patchForm: () => {},
    setSection: () => {},
  } as unknown as PaperProfileEditor;
  return renderToStaticMarkup(
    <BasicInfoSection
      editor={editor}
      t={(key) => key}
      anchorRef={{ current: null }}
      fieldErrors={fieldErrors}
    />,
  );
}

describe('basic info save errors', () => {
  it('renders the blocked-save message inline under its own field', () => {
    const html = render({ code: 'common.required' });

    expect(html).toContain('common.required');
    expect(html).toContain('ui-field--invalid');
    expect(html).toMatch(/name="pp-field-code"[^>]*aria-invalid="true"|aria-invalid="true"[^>]*name="pp-field-code"/);
    // The name field is not blocked, so it stays out of the error styling.
    expect(html.match(/ui-field--invalid/g)).toHaveLength(1);
  });

  it('marks each blocked control independently', () => {
    const html = render({ code: 'common.required', name: 'validation.nameRequired' });

    expect(html.match(/ui-field--invalid/g)).toHaveLength(2);
    expect(html).toContain('validation.nameRequired');
  });

  it('shows no error styling before a save has been blocked', () => {
    const html = render();

    expect(html).not.toContain('ui-field--invalid');
    expect(html).not.toContain('ui-field-error');
  });
});
