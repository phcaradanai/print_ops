import { describe, expect, it } from 'vitest';
import { parsePayloadPath, readPayloadPath, writePayloadPath } from './payload-path.js';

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
});
