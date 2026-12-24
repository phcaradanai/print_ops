import { describe, expect, it } from 'vitest';
import { renderLabelFieldsHtml, type LabelDesignProfile } from './label-design.js';

const profile: LabelDesignProfile = {
  code: 'DYNAMIC_LIST',
  name: 'Dynamic prescription list',
  widthMm: 100,
  heightMm: 50,
  dpi: 203,
  orientation: 'landscape',
  marginTopMm: 2,
  marginRightMm: 2,
  marginBottomMm: 2,
  marginLeftMm: 2,
  fields: [{
    id: 'drugs',
    key: 'prescriptions[].drug_name',
    label: 'Drugs',
    type: 'text',
    defaultValue: 'NO DRUGS',
    xMm: 5,
    yMm: 5,
    fontSize: 10,
    bold: false,
    color: '#000000',
    align: 'left',
    displayWidthMm: 80,
    maxLines: 5,
  }],
};

describe('label fields bound to dynamic arrays', () => {
  it('renders every projected array item on its own printed line', () => {
    const html = renderLabelFieldsHtml(profile, {
      prescriptions: [
        { drug_name: 'Paracetamol' },
        { drug_name: 'Amoxicillin' },
        { drug_name: 'ORS' },
      ],
    });
    expect(html).toContain('Paracetamol<br>Amoxicillin<br>ORS');
    expect(html).toContain('white-space:normal');
  });

  it('keeps the stored wildcard placeholder for companion templates and falls back when empty', () => {
    expect(renderLabelFieldsHtml(profile)).toContain('{{prescriptions[].drug_name}}');
    expect(renderLabelFieldsHtml(profile, { prescriptions: [] })).toContain('NO DRUGS');
  });
});
