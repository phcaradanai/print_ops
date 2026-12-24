import { describe, expect, it } from 'vitest';
import {
  formatPayloadValue,
  hasPayloadPathWildcard,
  mapPayloadPath,
  parsePayloadPath,
  readPayloadPath,
  readPayloadText,
  writePayloadPath,
} from './payload-path.js';

describe('payload paths', () => {
  const payload = {
    patient: { hn: 'HN-001', name: 'Somchai' },
    prescriptions: [
      { drug_name: 'Paracetamol', items: [{ code: 'A' }, { code: 'B' }] },
    ],
  };

  it('parses nested objects, dot indexes and bracket indexes', () => {
    expect(parsePayloadPath('patient.name')).toEqual(['patient', 'name']);
    expect(parsePayloadPath('prescriptions.0.drug_name')).toEqual(['prescriptions', 0, 'drug_name']);
    expect(parsePayloadPath('prescriptions[0].items[1].code')).toEqual(['prescriptions', 0, 'items', 1, 'code']);
    expect(parsePayloadPath('$.prescriptions["0"].drug_name')).toEqual(['prescriptions', 0, 'drug_name']);
    expect(parsePayloadPath('prescriptions[].drug_name')).toEqual(['prescriptions', '*', 'drug_name']);
    expect(parsePayloadPath('prescriptions[*].drug_name')).toEqual(['prescriptions', '*', 'drug_name']);
    expect(parsePayloadPath('prescriptions.*.drug_name')).toEqual(['prescriptions', '*', 'drug_name']);
  });

  it('reads values through objects and arrays', () => {
    expect(readPayloadPath(payload, 'prescriptions[0].drug_name')).toBe('Paracetamol');
    expect(readPayloadPath(payload, 'prescriptions.0.items.1.code')).toBe('B');
    expect(readPayloadPath(payload, '$.prescriptions[0].items[0].code')).toBe('A');
    expect(readPayloadPath(payload, 'prescriptions[1].drug_name')).toBeUndefined();
    expect(readPayloadPath(payload, 'patient.name.first')).toBeUndefined();
    expect(readPayloadPath(payload, 'toString')).toBeUndefined();
  });

  it('writes inside arrays without mutating the original payload', () => {
    const updated = writePayloadPath(payload, 'prescriptions[0].items[1].code', 'Z');
    expect(updated.prescriptions[0]!.items[1]!.code).toBe('Z');
    expect(payload.prescriptions[0]!.items[1]!.code).toBe('B');
    expect(updated.patient).toBe(payload.patient);
  });

  it('fills missing objects and array elements, but never clobbers a scalar', () => {
    const source: { prescriptions: Array<{ items: Array<{ code?: string }> }>; patient: string } = {
      prescriptions: [{ items: [] }],
      patient: 'unchanged',
    };
    const filled = writePayloadPath(
      source,
      'prescriptions[0].items[0].code',
      'NEW',
    );
    expect(filled.prescriptions[0]!.items[0]!.code).toBe('NEW');

    const blocked = writePayloadPath({ patient: 'unchanged' }, 'patient.name', 'ignored');
    expect(blocked).toEqual({ patient: 'unchanged' });

    const created = writePayloadPath({}, 'prescriptions[0].drug_name', 'Default drug');
    expect(created).toEqual({ prescriptions: [{ drug_name: 'Default drug' }] });
  });

  it('projects every element of a dynamic-length array through wildcard paths', () => {
    const dynamic = {
      patient: { name: 'Somchai' },
      prescriptions: [
        { drug_name: 'Paracetamol', dose: 500 },
        { drug_name: 'Amoxicillin', dose: 250 },
        { drug_name: 'ORS', dose: 1 },
      ],
      orders: [
        { items: [{ sku: 'A1' }, { sku: 'A2' }] },
        { items: [{ sku: 'B1' }] },
      ],
    };
    expect(readPayloadPath(dynamic, 'prescriptions[].drug_name'))
      .toEqual(['Paracetamol', 'Amoxicillin', 'ORS']);
    expect(readPayloadPath(dynamic, 'prescriptions[*].dose')).toEqual([500, 250, 1]);
    expect(readPayloadPath(dynamic, 'prescriptions.*.drug_name'))
      .toEqual(['Paracetamol', 'Amoxicillin', 'ORS']);
    expect(readPayloadPath(dynamic, 'orders[].items[].sku')).toEqual(['A1', 'A2', 'B1']);
    expect(readPayloadPath(dynamic, 'prescriptions[].missing')).toEqual([]);
    expect(readPayloadText(dynamic, 'prescriptions[].drug_name'))
      .toBe('Paracetamol\nAmoxicillin\nORS');
    expect(readPayloadText(dynamic, 'prescriptions[].missing')).toBeUndefined();
    expect(hasPayloadPathWildcard('prescriptions[].drug_name')).toBe(true);
    expect(hasPayloadPathWildcard('prescriptions[*].drug_name')).toBe(true);
    expect(hasPayloadPathWildcard('prescriptions.*.drug_name')).toBe(true);
    expect(hasPayloadPathWildcard('prescriptions[0].drug_name')).toBe(false);
    expect(hasPayloadPathWildcard('patient.name')).toBe(false);
  });

  it('grows and shrinks with the array without changing the path', () => {
    const path = 'prescriptions[].drug_name';
    const one = { prescriptions: [{ drug_name: 'Paracetamol' }] };
    const four = {
      prescriptions: [
        ...one.prescriptions,
        { drug_name: 'Amoxicillin' },
        { drug_name: 'ORS' },
        { drug_name: 'Zinc' },
      ],
    };
    expect(readPayloadText(one, path)).toBe('Paracetamol');
    expect(readPayloadText(four, path)).toBe('Paracetamol\nAmoxicillin\nORS\nZinc');
    expect(readPayloadText({ prescriptions: [] }, path)).toBeUndefined();
    expect(readPayloadText({}, path)).toBeUndefined();
  });

  it('maps formatting over every matched element without mutating the payload', () => {
    const input = { prescriptions: [{ total: 1000 }, { total: 2500 }] };
    const mapped = mapPayloadPath(input, 'prescriptions[].total', (value) => `฿${String(value)}`);
    expect(readPayloadText(mapped, 'prescriptions[].total')).toBe('฿1000\n฿2500');
    expect(input.prescriptions[0]!.total).toBe(1000);
    expect(formatPayloadValue(['A', ['B', null, { skip: true }], 3])).toBe('A\nB\n3');
  });
});
