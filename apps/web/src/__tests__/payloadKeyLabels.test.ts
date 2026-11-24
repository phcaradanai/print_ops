import { describe, expect, it } from 'vitest';
import {
  PAYLOAD_KEY_LABELS_STORAGE_KEY,
  findPayloadKeyLabel,
  formatPayloadKeyLabel,
  hasMappedPayloadLabel,
  mergeAvailablePayloadKeys,
  normalizePayloadKeyLabels,
  parsePayloadKeyLabelPair,
  parseStoredPayloadKeyLabels,
  readStoredPayloadKeyLabels,
  resolveFilterKeysForTerm,
  resolvePayloadValueForKey,
  serializePayloadKeyLabels,
  writeStoredPayloadKeyLabels,
} from '../lib/payloadKeyLabels.js';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    read: (key: string) => data.get(key),
  };
}

describe('payloadKeyLabels utilities', () => {
  it('normalizes, trims, drops empty entries, and deduplicates keys case-insensitively', () => {
    expect(
      normalizePayloadKeyLabels({
        ' drug_name ': ' ชื่อยาภาษาไทย ',
        DRUG_NAME: 'ชื่อยา',
        empty_label: '   ',
        '   ': 'ignored',
        patient_name: 'ชื่อผู้ป่วย',
        invalid: 123,
      }),
    ).toEqual({
      DRUG_NAME: 'ชื่อยา',
      patient_name: 'ชื่อผู้ป่วย',
    });
  });

  it('parses shorthand `key = label` and `key: label` pairs with Thai text', () => {
    expect(parsePayloadKeyLabelPair('drug_name = ชื่อยาภาษาไทย')).toEqual({
      key: 'drug_name',
      label: 'ชื่อยาภาษาไทย',
    });
    expect(parsePayloadKeyLabelPair('patient.hn : รหัสผู้ป่วย (HN)')).toEqual({
      key: 'patient.hn',
      label: 'รหัสผู้ป่วย (HN)',
    });
    expect(parsePayloadKeyLabelPair('drug_name =   ')).toBeNull();
    expect(parsePayloadKeyLabelPair('just_a_key')).toBeNull();
  });

  it('resolves labels and values by exact, case-insensitive, and nested leaf key', () => {
    const labels = {
      drug_name: 'ชื่อยาภาษาไทย',
      hn: 'รหัสผู้ป่วย',
    };

    expect(findPayloadKeyLabel('drug_name', labels)).toBe('ชื่อยาภาษาไทย');
    expect(findPayloadKeyLabel('DRUG_NAME', labels)).toBe('ชื่อยาภาษาไทย');
    expect(findPayloadKeyLabel('rx.drug_name', labels)).toBe('ชื่อยาภาษาไทย');
    expect(findPayloadKeyLabel('ward', labels)).toBeUndefined();

    expect(formatPayloadKeyLabel('drug_name', labels)).toBe('ชื่อยาภาษาไทย');
    expect(formatPayloadKeyLabel('drug_name', labels, { includeRawKey: true })).toBe(
      'ชื่อยาภาษาไทย (drug_name)',
    );
    expect(formatPayloadKeyLabel('ward', labels)).toBe('ward');
    expect(formatPayloadKeyLabel('ward', labels, { includeRawKey: true })).toBe('ward');

    const payload = { 'rx.drug_name': 'พาราเซตามอล 500 มก.', HN: 'HN-001' };
    expect(resolvePayloadValueForKey(payload, 'drug_name')).toBe('พาราเซตามอล 500 มก.');
    expect(resolvePayloadValueForKey(payload, 'hn')).toBe('HN-001');
    expect(resolvePayloadValueForKey(payload, 'missing')).toBeUndefined();
  });

  it('resolves Thai display labels back to their bound payload keys for filtering', () => {
    const labels = {
      drug_name: 'ชื่อยาภาษาไทย',
      patient_name: 'ชื่อผู้ป่วย',
    };
    expect(hasMappedPayloadLabel('ชื่อยาภาษาไทย', labels)).toBe(true);
    expect(hasMappedPayloadLabel('ward', labels)).toBe(false);
    expect(resolveFilterKeysForTerm('ชื่อยาภาษาไทย', labels)).toEqual([
      'drug_name',
      'ชื่อยาภาษาไทย',
    ]);
    expect(resolveFilterKeysForTerm('drug_name', labels)).toEqual(['drug_name']);
  });

  it('merges incoming keys with pre-added mapped keys while preserving incoming casing', () => {
    const labels = {
      DRUG_NAME: 'ชื่อยาภาษาไทย',
      custom_ward: 'หอผู้ป่วย',
    };
    expect(mergeAvailablePayloadKeys(['hn', 'drug_name'], labels)).toEqual([
      'hn',
      'drug_name',
      'custom_ward',
    ]);
  });

  it('round-trips through localStorage safely and tolerates broken storage', () => {
    const storage = memoryStorage();
    writeStoredPayloadKeyLabels({ drug_name: 'ชื่อยาภาษาไทย', hn: 'รหัสผู้ป่วย' }, storage);
    expect(storage.read(PAYLOAD_KEY_LABELS_STORAGE_KEY)).toBe(
      serializePayloadKeyLabels({ drug_name: 'ชื่อยาภาษาไทย', hn: 'รหัสผู้ป่วย' }),
    );
    expect(readStoredPayloadKeyLabels(storage)).toEqual({
      drug_name: 'ชื่อยาภาษาไทย',
      hn: 'รหัสผู้ป่วย',
    });

    expect(parseStoredPayloadKeyLabels('not-json')).toEqual({});
    expect(readStoredPayloadKeyLabels(null)).toEqual({});
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(readStoredPayloadKeyLabels(throwing)).toEqual({});
    expect(() => writeStoredPayloadKeyLabels({ drug_name: 'ชื่อยา' }, throwing)).not.toThrow();
  });
});
