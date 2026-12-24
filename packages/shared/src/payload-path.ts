/**
 * Dotted payload paths with optional array indexes.
 *
 * Integrations send JSON objects containing nested objects and/or arrays of
 * objects (`patient.name`, `prescriptions[0].drug_name`, `prescriptions.0.drug_name`).
 * A wildcard segment (`prescriptions[].drug_name`, `prescriptions[*].drug_name`
 * or `prescriptions.*.drug_name`) projects every matching scalar from a
 * dynamically sized array into one list. The same path grammar is used by
 * template rendering, the Studio canvas, sandbox reporting and callbacks.
 */

export type PayloadPathSegment = string | number;
export const PAYLOAD_PATH_WILDCARD = '*';

const NUMERIC_SEGMENT = /^(?:0|[1-9]\d*)$/;

/** True when a path projects every element of a dynamic array through `[]`, `[*]` or `.*.`. */
export function hasPayloadPathWildcard(path: string): boolean {
  return parsePayloadPath(path).includes(PAYLOAD_PATH_WILDCARD);
}

/** Split a payload path into object keys and numeric array indexes. */
export function parsePayloadPath(path: string): PayloadPathSegment[] {
  let source = path.trim();
  if (source.startsWith('$.')) source = source.slice(2);
  else if (source === '$') return [];

  const segments: PayloadPathSegment[] = [];
  let token = '';
  const flush = () => {
    if (!token) return;
    segments.push(
      token === PAYLOAD_PATH_WILDCARD
        ? PAYLOAD_PATH_WILDCARD
        : NUMERIC_SEGMENT.test(token) ? Number(token) : token,
    );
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
      if (key === '' || key === PAYLOAD_PATH_WILDCARD) segments.push(PAYLOAD_PATH_WILDCARD);
      else if (key) segments.push(NUMERIC_SEGMENT.test(key) ? Number(key) : key);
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
  return readSegments(payload, parsePayloadPath(path), 0);
}

function readSegments(current: unknown, segments: readonly PayloadPathSegment[], index: number): unknown {
  if (index >= segments.length) return current;
  if (current === null || typeof current !== 'object') return undefined;
  const segment = segments[index]!;
  if (segment === PAYLOAD_PATH_WILDCARD) {
    if (!Array.isArray(current)) return undefined;
    const collected: unknown[] = [];
    for (const item of current) {
      const matched = readSegments(item, segments, index + 1);
      if (matched === undefined) continue;
      if (Array.isArray(matched)) collected.push(...matched);
      else collected.push(matched);
    }
    return collected;
  }
  if (!Object.prototype.hasOwnProperty.call(current, segment)) return undefined;
  return readSegments((current as Record<PropertyKey, unknown>)[segment as PropertyKey], segments, index + 1);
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

/**
 * Copy-on-write map of every value matched by a path. Works for indexed and
 * wildcard paths, including nested arrays, so formatting can run per array
 * element without flattening away the original indices.
 */
export function mapPayloadPath<T>(payload: T, path: string, mapper: (value: unknown) => unknown): T {
  const segments = parsePayloadPath(path);
  if (segments.length === 0) return payload;

  const update = (current: unknown, index: number): unknown => {
    if (index >= segments.length) return mapper(current);
    if (current === null || typeof current !== 'object') return current;
    const segment = segments[index]!;
    if (segment === PAYLOAD_PATH_WILDCARD) {
      if (!Array.isArray(current)) return current;
      let changed = false;
      const copy = current.map((item) => {
        const next = update(item, index + 1);
        if (next !== item) changed = true;
        return next;
      });
      return changed ? copy : current;
    }
    if (Array.isArray(current)) {
      if (typeof segment !== 'number' || !Object.prototype.hasOwnProperty.call(current, segment)) return current;
      const existing = current[segment];
      const next = update(existing, index + 1);
      if (next === existing) return current;
      const copy = current.slice();
      copy[segment] = next;
      return copy;
    }
    const record = current as Record<string, unknown>;
    const key = String(segment);
    if (!Object.prototype.hasOwnProperty.call(record, key)) return current;
    const existing = record[key];
    const next = update(existing, index + 1);
    if (next === existing) return current;
    return { ...record, [key]: next };
  };

  return update(payload, 0) as T;
}

/**
 * Text a dynamic field prints for a resolved value. Projected arrays become
 * one value per line; empty/object-only arrays are missing, letting a field's
 * default take over exactly like an absent scalar key.
 */
export function formatPayloadValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) {
    const lines: string[] = [];
    const visit = (entry: unknown) => {
      if (Array.isArray(entry)) {
        for (const nested of entry) visit(nested);
        return;
      }
      if (entry === undefined || entry === null || typeof entry === 'object') return;
      lines.push(String(entry));
    };
    visit(value);
    return lines.length > 0 ? lines.join('\n') : undefined;
  }
  return typeof value === 'object' ? undefined : String(value);
}

/** Resolve a path and format its scalar / dynamic-array result for display. */
export function readPayloadText(payload: unknown, path: string): string | undefined {
  return formatPayloadValue(readPayloadPath(payload, path));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
