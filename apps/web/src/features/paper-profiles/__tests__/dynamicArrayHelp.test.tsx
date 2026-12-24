import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LocaleProvider } from '../../../i18n/index.js';
import { translations } from '../../../i18n/translations.js';
import { DynamicArrayHelp } from '../studio/DynamicArrayHelp.js';
import type { DynamicField } from '../model/types.js';

const field = (overrides: Partial<DynamicField> = {}): DynamicField => ({
  id: 'drugs',
  key: 'prescriptions[].drug_name',
  label: 'Drugs',
  defaultValue: 'Paracetamol\nAmoxicillin\nORS',
  type: 'text',
  xMm: 5,
  yMm: 5,
  fontSize: 10,
  bold: false,
  color: '#000000',
  align: 'left',
  displayWidthMm: 60,
  maxLines: 4,
  ...overrides,
});

function render(selected: DynamicField | null, fields: DynamicField[] = selected ? [selected] : []): string {
  return renderToStaticMarkup(
    <LocaleProvider>
      <DynamicArrayHelp
        fields={fields}
        selectedFieldId={selected?.id ?? null}
        onOpenFields={() => {}}
        t={((key: string) => translations.en[key] ?? key) as never}
      />
    </LocaleProvider>,
  );
}

describe('DynamicArrayHelp', () => {
  it('shows the step-by-step key, box and result instructions on the profile page', () => {
    const markup = render(null);
    expect(markup).toContain('Dynamic array values');
    expect(markup).toContain('Open Fields, then add or select a text, number or date field.');
    expect(markup).toContain('Set Key to the array path plus the property:');
    expect(markup).toContain('Set W (display width) and ≡ Max lines above 1');
    expect(markup).toContain('prescriptions[].drug_name');
    expect(markup).toContain('prescriptions[*].drug_name');
    expect(markup).toContain('prescriptions[0].drug_name');
    expect(markup).toContain('Paracetamol');
    expect(markup).toContain('Amoxicillin');
    expect(markup).toContain('Barcode / QR fields accept one value');
  });

  it('confirms when a wildcard field is configured for multiple printed lines', () => {
    const markup = render(field());
    expect(markup).toContain('prescriptions[].drug_name');
    expect(markup).toContain('is-ready');
    expect(markup).toContain('“Drugs” is ready: every array item prints on its own line, up to 4 lines.');
  });

  it('stays compact on an existing profile until a wildcard field is selected', () => {
    const normal = field({ id: 'name', key: 'patient.name', label: 'Name' });
    const closed = render(null, [normal]);
    expect(closed).toContain('Dynamic array values');
    expect(closed).not.toContain('<details class="pp-studio__array-help" open');

    const selectedWildcard = render(field(), [normal, field()]);
    expect(selectedWildcard).toContain('<details class="pp-studio__array-help" open');
  });

  it('explains exactly what is missing for a one-line or barcode wildcard field', () => {
    const single = render(field({ displayWidthMm: undefined, maxLines: undefined }));
    expect(single).toContain('“Drugs” is bound to a dynamic array but still prints one line.');
    expect(single).not.toContain('is-ready');

    const barcode = render(field({ type: 'barcode', key: 'prescriptions[].code' }));
    expect(barcode).toContain('is-warning');
    expect(barcode).toContain('Barcode / QR field “prescriptions[].code” cannot use a multi-value array key.');
    expect(barcode).not.toContain('{field}');
  });
});
