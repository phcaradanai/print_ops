import type { DynamicField } from './types.js';
import { readPayloadPath } from '@printerops/shared';

/**
 * Preview-only: shows each field with the value a real job payload would give it.
 * Fields the payload doesn't mention keep their own sample value.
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
      const value = readPayloadPath(data, field.key);
      return value == null || typeof value === 'object' ? field : { ...field, defaultValue: String(value) };
    }),
    error: false,
  };
}
