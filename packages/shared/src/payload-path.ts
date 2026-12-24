/**
 * Dotted payload paths with optional array indexes.
 *
 * Integrations send JSON objects containing nested objects and/or arrays of
 * objects (`patient.name`, `prescriptions[0].drug_name`, `prescriptions.0.drug_name`).
 * The same path grammar is used by template rendering, sandbox reporting and
 * the callbacks' `$.field` resolution, so they all read the same payload value.
 */

export type PayloadPathSegment = string | number;

const NUMERIC_SEGMENT = /^(?:0|[1-9]\d*)$/;

/** Split a payload path into object keys and numeric array indexes. */
export function parsePayloadPath(path: string): PayloadPathSegment[] {
  let source = path.trim();
  if (source.startsWith('$.')) source = source.slice(2);
  else if (source === '$') return [];

  const segments: PayloadPathSegment[] = [];
  let token = '';
  const flush = () => {
    if (!token) return;
    segments.push(NUMERIC_SEGMENT.test(token) ? Number(token) : token);
    token = '';
  };

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;
    if (char === '.') {
      flush();
      continue;
    }
    if (char === '[') {
      flush();
      const close = source.indexOf(']', index + 1);
      if (close === -1) {
        token += source.slice(index);
        break;
      }
      const raw = source.slice(index + 1, close).trim();
      const quoted = raw.length >= 2
        && ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")));
      const key = quoted ? raw.slice(1, -1) : raw;
      if (key) segments.push(NUMERIC_SEGMENT.test(key) ? Number(key) : key);
      index = close;
      continue;
    }
    token += char;
  }
  flush();
  return segments;
}

/** Read a dotted/bracketed path without throwing on missing parents. */
export function readPayloadPath(payload: unknown, path: string): unknown {
  let current: unknown = payload;
  for (const segment of parsePayloadPath(path)) {
    if (current === null || typeof current !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(current, segment)) return undefined;
    current = (current as Record<PropertyKey, unknown>)[segment as PropertyKey];
  }
  return current;
}

/**
 * Copy-on-write write at a dotted/bracketed path.
 *
 * Arrays are rebuilt as arrays and objects as objects. A scalar encountered
 * mid-path is never replaced: the payload the template may print on its own
 * (`{{patient}}`) stays intact even when a more specific nested field is absent.
 */
export function writePayloadPath<T>(payload: T, path: string, value: unknown): T {
  const segments = parsePayloadPath(path);
  if (segments.length === 0) return payload;

  const update = (container: unknown, index: number): unknown => {
    if (container === null || typeof container !== 'object') return container;
    const segment = segments[index]!;
    const last = index === segments.length - 1;

    if (Array.isArray(container)) {
      if (typeof segment !== 'number') return container;
      if (last) {
        const copy = container.slice();
        copy[segment] = value;
        return copy;
      }
      const existing = container[segment];
      let child: unknown;
      if (Array.isArray(existing) || isRecord(existing)) child = existing;
      else if (existing == null) child = typeof segments[index + 1] === 'number' ? [] : {};
      else return container;
      const updated = update(child, index + 1);
      if (updated === existing) return container;
      const copy = container.slice();
      copy[segment] = updated;
      return copy;
    }

    const record = container as Record<string, unknown>;
    const key = String(segment);
    if (last) return { ...record, [key]: value };
    const existing = record[key];
    let child: unknown;
    if (Array.isArray(existing) || isRecord(existing)) child = existing;
    else if (existing == null) child = typeof segments[index + 1] === 'number' ? [] : {};
    else return container;
    const updated = update(child, index + 1);
    if (updated === existing) return container;
    return { ...record, [key]: updated };
  };

  return update(payload, 0) as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
