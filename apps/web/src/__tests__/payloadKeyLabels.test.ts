import { describe, expect, it } from 'vitest';
import {
  COLUMN_LABELS_STORAGE_KEY,
  PAYLOAD_KEY_LABELS_EXPORT_SCHEMA,
  PAYLOAD_KEY_LABELS_EXPORT_VERSION,
  PAYLOAD_KEY_LABELS_STORAGE_KEY,
  buildPayloadKeyLabelsExport,
  findPayloadKeyLabel,
  formatBuiltinColumnLabel,
  formatPayloadKeyLabel,
  hasMappedPayloadLabel,
  mergeAvailablePayloadKeys,
  mergeBuiltinColumnLabels,
  mergePayloadKeyLabels,
  normalizeBuiltinColumnLabels,
  normalizePayloadKeyLabels,
  parseImportedPayloadKeyLabels,
  parsePayloadKeyLabelPair,
  parseStoredColumnLabels,
  parseStoredPayloadKeyLabels,
  readStoredColumnLabels,
  readStoredPayloadKeyLabels,
  resolveFilterKeysForTerm,
  resolvePayloadValueForKey,
  serializeColumnLabels,
  serializePayloadKeyLabels,
  writeStoredColumnLabels,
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

  it('builds a portable export document and imports JSON envelopes, plain objects, arrays, and key=label text files', () => {
    const doc = buildPayloadKeyLabelsExport(
      { drug_name: 'ชื่อยาภาษาไทย', hn: 'รหัสผู้ป่วย' },
      {
        exportedAt: '2026-11-24T09:00:00.000Z',
        columnLabels: { job: 'เลขที่ใบสั่งยา', destination: 'จุดพิมพ์' },
        columns: ['job', 'destination', 'received', 'payload:drug_name'],
      },
    );
    expect(doc).toEqual({
      schema: PAYLOAD_KEY_LABELS_EXPORT_SCHEMA,
      version: PAYLOAD_KEY_LABELS_EXPORT_VERSION,
      exportedAt: '2026-11-24T09:00:00.000Z',
      labels: {
        drug_name: 'ชื่อยาภาษาไทย',
        hn: 'รหัสผู้ป่วย',
      },
      columnLabels: {
        job: 'เลขที่ใบสั่งยา',
        destination: 'จุดพิมพ์',
      },
      columns: ['job', 'destination', 'received', 'payload:drug_name'],
    });

    // Versioned v2 export JSON round-trip (including UTF-8 BOM tolerance)
    expect(parseImportedPayloadKeyLabels(`\uFEFF${JSON.stringify(doc, null, 2)}`)).toEqual({
      ok: true,
      count: 4,
      labels: {
        drug_name: 'ชื่อยาภาษาไทย',
        hn: 'รหัสผู้ป่วย',
      },
      columnLabels: {
        job: 'เลขที่ใบสั่งยา',
        destination: 'จุดพิมพ์',
      },
      columns: ['job', 'destination', 'received', 'payload:drug_name'],
    });

    // Plain JSON map
    expect(parseImportedPayloadKeyLabels('{"patient_name":"ชื่อผู้ป่วย","ward":"หอผู้ป่วย"}')).toEqual({
      ok: true,
      count: 2,
      labels: { patient_name: 'ชื่อผู้ป่วย', ward: 'หอผู้ป่วย' },
      columnLabels: {},
    });

    // Array of { key, label }
    expect(
      parseImportedPayloadKeyLabels('[{"key":"drug_name","label":"ชื่อยาภาษาไทย"}]'),
    ).toEqual({
      ok: true,
      count: 1,
      labels: { drug_name: 'ชื่อยาภาษาไทย' },
      columnLabels: {},
    });

    // Plain-text key = label and column:<id> = label lines with comments
    expect(
      parseImportedPayloadKeyLabels(
        '# Hospital field mappings\ndrug_name = ชื่อยาภาษาไทย\nward: หอผู้ป่วย\ncolumn:job = เลขที่ใบสั่งยา\n',
      ),
    ).toEqual({
      ok: true,
      count: 3,
      labels: { drug_name: 'ชื่อยาภาษาไทย', ward: 'หอผู้ป่วย' },
      columnLabels: { job: 'เลขที่ใบสั่งยา' },
    });

    // Merging imported mappings overrides matching keys case-insensitively
    expect(
      mergePayloadKeyLabels(
        { drug_name: 'ชื่อยาเดิม', hn: 'HN เดิม' },
        { DRUG_NAME: 'ชื่อยาภาษาไทย', ward: 'หอผู้ป่วย' },
      ),
    ).toEqual({
      DRUG_NAME: 'ชื่อยาภาษาไทย',
      hn: 'HN เดิม',
      ward: 'หอผู้ป่วย',
    });

    // Built-in column header storage and formatting
    const storage = memoryStorage();
    const cleaned = normalizeBuiltinColumnLabels({ JOB: ' เลขที่ใบสั่งยา ', invalid: 'x', status: '' });
    expect(cleaned).toEqual({ job: 'เลขที่ใบสั่งยา' });
    expect(formatBuiltinColumnLabel('job', 'งาน', cleaned)).toBe('เลขที่ใบสั่งยา');
    expect(formatBuiltinColumnLabel('status', 'สถานะ', cleaned)).toBe('สถานะ');
    expect(mergeBuiltinColumnLabels(cleaned, { destination: 'จุดพิมพ์' })).toEqual({
      job: 'เลขที่ใบสั่งยา',
      destination: 'จุดพิมพ์',
    });
    writeStoredColumnLabels({ job: 'เลขที่ใบสั่งยา' }, storage);
    expect(storage.read(COLUMN_LABELS_STORAGE_KEY)).toBe(
      serializeColumnLabels({ job: 'เลขที่ใบสั่งยา' }),
    );
    expect(readStoredColumnLabels(storage)).toEqual({ job: 'เลขที่ใบสั่งยา' });
    expect(parseStoredColumnLabels('bad-json')).toEqual({});

    // Error handling
    expect(parseImportedPayloadKeyLabels('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(parseImportedPayloadKeyLabels('{"labels":{}}')).toEqual({ ok: false, reason: 'empty' });
    expect(parseImportedPayloadKeyLabels('{broken json')).toEqual({
      ok: false,
      reason: 'invalid-format',
    });
    expect(parseImportedPayloadKeyLabels('not a valid pair line')).toEqual({
      ok: false,
      reason: 'invalid-format',
    });
  });
});
