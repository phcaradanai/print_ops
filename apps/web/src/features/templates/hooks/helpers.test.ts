import { describe, expect, it } from 'vitest';
import { buildSample, localPreview } from './helpers.js';

describe('local template preview transform frame', () => {
  it('uses the shared transformed bounds for a rectangular quarter turn', () => {
    const preview = localPreview(
      '<span>label</span>',
      'HTML',
      {},
      {
        id: 'paper-1',
        code: 'LABEL_100X50',
        name: 'Label 100x50',
        widthMm: 100,
        heightMm: 50,
        orientation: 'landscape',
        rotation: 90,
        fields: [],
      },
    );

    expect(preview).toContain('width:50mm;height:100mm;background:#fff');
    expect(preview).toContain('left:-25mm;top:25mm;width:100mm;height:50mm');
  });

  it('frames one cell of a multi-column profile, the size each job prints', () => {
    const preview = localPreview('<span>label</span>', 'HTML', {}, {
      id: 'paper-2', code: 'GRID', name: 'Grid', widthMm: 104, heightMm: 30, orientation: 'landscape',
      marginLeftMm: 2, layout: { columns: 2, cellWidthMm: 48, cellHeightMm: 25 }, fields: [],
    });
    expect(preview).toContain('width:48mm;height:25mm;background:#fff');
  });

  it('escapes sample values in an HTML preview, like the print render', () => {
    expect(localPreview('<p>{{name}}</p>', 'HTML', { name: 'A&B <b>x</b>' })).toBe('<p>A&amp;B &lt;b&gt;x&lt;/b&gt;</p>');
  });

  it('previews nested objects and object arrays with dot or bracket indexes', () => {
    const sample = {
      patient: { name: 'Somchai' },
      prescriptions: [{ drug_name: 'Paracetamol' }, { drug_name: 'Amoxicillin' }],
    };
    expect(localPreview(
      '<p>{{patient.name}}|{{prescriptions[0].drug_name}}|{{prescriptions.1.drug_name}}</p>',
      'HTML',
      sample,
    )).toContain('<p>Somchai|Paracetamol|Amoxicillin</p>');
  });

  it('builds nested profile samples where dotted field keys are read', () => {
    const sample = buildSample('profile', '{{patient.name}}', {
      id: 'p', code: 'P', name: 'P',
      fields: [{ key: 'patient.name', label: 'Name', defaultValue: 'Somchai', type: 'text' }],
    });
    expect(sample).toEqual({ patient: { name: 'Somchai' } });
  });

  it('resolves wildcard array projections into printable lines in the local preview', () => {
    const preview = localPreview(
      '<p>{{prescriptions[].drug_name}}</p>',
      'HTML',
      { prescriptions: [{ drug_name: 'Paracetamol' }, { drug_name: 'Amoxicillin' }] },
    );
    expect(preview).toContain('<p>Paracetamol<br>Amoxicillin</p>');
  });
});
