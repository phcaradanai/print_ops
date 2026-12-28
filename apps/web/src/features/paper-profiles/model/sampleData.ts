import type { DynamicField } from './types.js';
import { readPayloadText } from '@printerops/shared';

/** Parses pasted sample JSON into a plain object payload (or reports invalid JSON). */
export function parseSamplePayload(json: string): { payload: Record<string, unknown> | null; error: boolean } {
  if (!json.trim()) return { payload: null, error: false };
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { payload: null, error: true };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { payload: null, error: true };
  return { payload: data as Record<string, unknown>, error: false };
}

/**
 * Preview-only: shows each field with the value a real job payload would give
 * it. A dynamically sized array resolves through an indexed or wildcard key
 * (`prescriptions[].drug_name`, `[*]`, `.*.`) into one value per line. Fields
 * the payload doesn't match keep their own sample value.
 */
export function applySampleData(fields: DynamicField[], json: string): { fields: DynamicField[]; error: boolean } {
  const parsed = parseSamplePayload(json);
  if (parsed.error || !parsed.payload) return { fields, error: parsed.error };
  const data = parsed.payload;
  return {
    fields: fields.map((field) => {
      const text = readPayloadText(data, field.key);
      return text === undefined || text === field.defaultValue ? field : { ...field, defaultValue: text };
    }),
    error: false,
  };
}
