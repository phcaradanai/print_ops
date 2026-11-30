import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DynamicFieldsSection } from '../components/DynamicFieldsSection.js';
import { DEFAULT_FORM, DEFAULT_UX, type PaperProfileEditor } from '../hooks/usePaperProfileEditor.js';
import { LocaleProvider, t } from '../../../i18n/index.js';
import { collectPaperProfileSaveIssues } from '../model/saveValidation.js';
import { formatValidationIssue, validateDynamicFieldDiagnostics } from '../model/validation.js';
import type { DynamicField, PaperForm } from '../model/types.js';

/**
 * A save blocked by a dynamic field has to say why. The command bar only
 * carries the compact "check the highlighted fields" summary, so the specific
 * reason (anchor outside the paper, symbol too large) belongs on the field card
 * the operator is sent to — not in a list detached from it.
 */

const FORM: PaperForm = { ...DEFAULT_FORM, name: 'Label 100 × 50' };
const translate = (key: string) => t('en', key);

function field(overrides: Partial<DynamicField> = {}): DynamicField {
  return {
    id: 'f1',
    key: 'hn',
    label: 'HN',
    defaultValue: 'Sample',
    type: 'text',
    xMm: 10,
    yMm: 10,
    fontSize: 12,
    bold: false,
    color: '#111827',
    align: 'left',
    ...overrides,
  };
}

function renderSection(candidate: DynamicField, form: PaperForm = FORM): string {
  const editor = {
    form,
    ux: { ...DEFAULT_UX, dynamicFields: [candidate] },
    state: { sectionsOpen: { basicInfo: true, dimensions: true, margins: false, fields: true } },
    addField: () => {},
    setSection: () => {},
    updateField: () => {},
    selectField: () => {},
    toggleFieldSelection: () => {},
    deleteField: () => {},
  } as unknown as PaperProfileEditor;
  return renderToStaticMarkup(
    <LocaleProvider>
      <DynamicFieldsSection
        editor={editor}
        t={translate}
        anchorRef={{ current: null }}
        onNotice={() => {}}
      />
    </LocaleProvider>,
  );
}

function blockingMessage(candidate: DynamicField, form: PaperForm = FORM): string {
  const [issue] = validateDynamicFieldDiagnostics(form, [candidate]).errors;
  expect(issue, 'fixture must produce a blocking field issue').toBeDefined();
  return formatValidationIssue(translate, issue);
}

/** React escapes the message when it renders it as markup; compare like with like. */
function asRenderedText(message: string): string {
  return message
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

describe('dynamic field blocking reasons on the card', () => {
  it('states why an anchor outside the paper blocks the save', () => {
    const outside = field({ id: 'f2', label: 'Boundary', xMm: 150, yMm: 20 });
    const message = blockingMessage(outside);
    const html = renderSection(outside);

    // The save really is blocked by this field, with this specific issue...
    expect(collectPaperProfileSaveIssues(FORM, [outside])).toEqual([
      expect.objectContaining({ field: 'fields.f2', messageKey: 'validation.fieldAnchorOutsidePaper' }),
    ]);
    // ...and the real copy with the real numbers is what the operator reads on
    // the card, not only the generic "check the highlighted fields" summary.
    expect(message).toContain('Boundary');
    expect(message).toContain('150');
    expect(html).toContain(asRenderedText(message));
    expect(html).toContain('role="alert"');
  });

  it('marks the offending card invalid and links the reason to it', () => {
    const outside = field({ id: 'f2', xMm: 150, yMm: 20 });
    const html = renderSection(outside);

    expect(html).toContain('pp-field-row is-invalid');
    expect(html).toContain('aria-describedby="paper-field-error-f2"');
    expect(html).toContain('id="paper-field-error-f2"');
    expect(html).toContain('ui-alert--error');
  });

  it('states why a symbol that does not fit blocks the save', () => {
    // Anchored on the paper, but 60 mm of barcode from x = 60 mm runs off the edge.
    const wide = field({ id: 'f3', type: 'barcode', xMm: 60, yMm: 5, barcodeWidthMm: 60, barcodeHeightMm: 10 });
    const message = blockingMessage(wide);
    const html = renderSection(wide);

    expect(message).toContain('60');
    expect(html).toContain(asRenderedText(message));
    expect(html).toContain('is-invalid');
  });

  it('leaves a field that fits unmarked and unexplained', () => {
    const html = renderSection(field());

    expect(html).not.toContain('is-invalid');
    expect(html).not.toContain('ui-alert--error');
    expect(html).not.toContain('aria-describedby="paper-field-error-f1"');
  });
});
