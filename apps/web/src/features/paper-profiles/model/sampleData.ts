import type { DynamicField } from './types.js';
import { readPayloadText } from '@printerops/shared';

/**
 * Preview-only: shows each field with the value a real job payload would give
 * it. A dynamically sized array resolves through an indexed or wildcard key
 * (`prescriptions[].drug_name`, `[*]`, `.*.`) into one value per line. Fields
 * the payload doesn't match keep their own sample value.
 */
export function applySampleData(fields: DynamicField[], json: string): { fields: DynamicField[]; error: boolean } {
  if (!json.trim()) return { fields, error: false };
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { fields, error: true };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { fields, error: true };
  return {
    fields: fields.map((field) => {
      const text = readPayloadText(data, field.key);
      return text === undefined || text === field.defaultValue ? field : { ...field, defaultValue: text };
    }),
    error: false,
  };
}
