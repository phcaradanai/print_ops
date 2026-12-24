import { describe, expect, it } from 'vitest';
import { applySampleData } from '../model/sampleData.js';
import type { DynamicField } from '../model/types.js';

const field = (key: string): DynamicField => ({
  id: key, key, label: key, defaultValue: 'sample', type: 'text',
  xMm: 0, yMm: 0, fontSize: 10, bold: false, color: '#000000', align: 'left',
});

describe('applySampleData', () => {
  it('fills fields from a payload, including dotted keys, and keeps the rest', () => {
    const { fields, error } = applySampleData([field('name'), field('patient.hn'), field('missing')],
      '{"name":"สมชาย ใจดี","patient":{"hn":12345}}');
    expect(error).toBe(false);
    expect(fields.map((f) => f.defaultValue)).toEqual(['สมชาย ใจดี', '12345', 'sample']);
  });

  it('flags invalid JSON or a non-object without changing fields', () => {
    const original = [field('name')];
    expect(applySampleData(original, '{oops')).toEqual({ fields: original, error: true });
    expect(applySampleData(original, '[1]')).toEqual({ fields: original, error: true });
    expect(applySampleData(original, '  ')).toEqual({ fields: original, error: false });
  });

  it('feeds dynamically sized object arrays into canvas fields as printable lines', () => {
    const fields = [
      field('patient.name'),
      field('prescriptions[].drug_name'),
      field('prescriptions[*].dose'),
      field('prescriptions.*.drug_name'),
      field('prescriptions[0].drug_name'),
      field('prescriptions[].missing'),
    ];
    const json = JSON.stringify({
      patient: { name: 'Somchai' },
      prescriptions: [
        { drug_name: 'Paracetamol', dose: '500 mg' },
        { drug_name: 'Amoxicillin', dose: '250 mg' },
        { drug_name: 'ORS', dose: '1 sachet' },
      ],
    });
    const { fields: applied, error } = applySampleData(fields, json);
    expect(error).toBe(false);
    expect(applied.map((entry) => entry.defaultValue)).toEqual([
      'Somchai',
      'Paracetamol\nAmoxicillin\nORS',
      '500 mg\n250 mg\n1 sachet',
      'Paracetamol\nAmoxicillin\nORS',
      'Paracetamol',
      'sample',
    ]);

    const shorter = applySampleData(fields, JSON.stringify({
      patient: { name: 'Somchai' },
      prescriptions: [{ drug_name: 'Paracetamol', dose: '500 mg' }],
    }));
    expect(shorter.fields[1]!.defaultValue).toBe('Paracetamol');
    expect(shorter.fields[2]!.defaultValue).toBe('500 mg');
    const empty = applySampleData(fields, JSON.stringify({ prescriptions: [] }));
    expect(empty.fields[1]!.defaultValue).toBe('sample');
  });
});
