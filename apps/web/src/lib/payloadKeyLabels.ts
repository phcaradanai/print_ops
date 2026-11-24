/**
 * Operator-defined display labels (e.g. Thai names) for incoming payload keys.
 *
 * Incoming print payloads carry technical keys such as `drug_name`, `hn`, or
 * `patient_name`. Operators can map any detected key — or pre-register a key
 * before data arrives — to a human-readable label (for example
 * `drug_name = ชื่อยาภาษาไทย`). Every queue surface (filters, search queries,
 * grouping, table columns, detail drawer, and cinema picker) binds that label
 * automatically to matching incoming data.
 *
 * Stored in localStorage alongside `jobColumns.ts` so both PrintOps (`/jobs`)
 * and Web Control (`/control/jobs`) share the same workstation preference
 * without requiring backend schema changes or elevated permissions.
 */

import { normalizeJobColumns, type JobColumnId } from './jobColumns.js';

export type PayloadKeyLabels = Record<string, string>;
export type BuiltinColumnLabels = Partial<Record<JobColumnId, string>>;

export const PAYLOAD_KEY_LABELS_STORAGE_KEY = 'printops-job-payload-key-labels';
export const COLUMN_LABELS_STORAGE_KEY = 'printops-job-column-labels';
export const PAYLOAD_KEY_LABELS_EXPORT_SCHEMA = 'printops.payload-key-labels';
export const PAYLOAD_KEY_LABELS_EXPORT_VERSION = 2;
export const PAYLOAD_KEY_LABELS_EXPORT_FILENAME = 'printops-field-labels.json';

const VALID_BUILTIN_COLUMN_IDS = new Set<JobColumnId>([
  'job',
  'destination',
  'station',
  'status',
  'received',
  'copies',
  'template',
  'source',
  'runner',
  'error',
  'actions',
]);

export interface PayloadKeyLabelsExportDocument {
  schema: typeof PAYLOAD_KEY_LABELS_EXPORT_SCHEMA;
  version: typeof PAYLOAD_KEY_LABELS_EXPORT_VERSION;
  exportedAt: string;
  labels: PayloadKeyLabels;
  columnLabels?: BuiltinColumnLabels;
  columns?: string[];
}

export type PayloadKeyLabelsImportResult =
  | {
      ok: true;
      labels: PayloadKeyLabels;
      columnLabels: BuiltinColumnLabels;
      columns?: string[];
      count: number;
    }
  | { ok: false; reason: 'empty' | 'invalid-format' };

/**
 * Clean and deduplicate a key-to-label map.
 * Empty keys or empty labels are dropped; case-insensitive duplicates keep the
 * latest entry so editing an existing mapping never leaves two conflicting keys.
 */
export function normalizePayloadKeyLabels(input: unknown): PayloadKeyLabels {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};

  const entries: Array<[string, string]> = [];
  const indexByLower = new Map<string, number>();

  for (const [rawKey, rawLabel] of Object.entries(input as Record<string, unknown>)) {
    if (typeof rawLabel !== 'string') continue;
    const key = rawKey.trim();
    const label = rawLabel.trim();
    if (!key || !label) continue;

    const lower = key.toLocaleLowerCase();
    const existingIndex = indexByLower.get(lower);
    if (existingIndex !== undefined) {
      entries[existingIndex] = [key, label];
    } else {
      indexByLower.set(lower, entries.length);
      entries.push([key, label]);
    }
  }

  return Object.fromEntries(entries);
}

/**
 * Parse a `key = label` or `key: label` shorthand (e.g. `drug_name = ชื่อยาภาษาไทย`).
 * Returns null when the text does not contain a non-empty key/label pair.
 */
export function parsePayloadKeyLabelPair(raw: string): { key: string; label: string } | null {
  const match = /^([^:=]+?)\s*[:=]\s*(.+)$/.exec(raw.trim());
  if (!match) return null;
  const key = match[1]?.trim() ?? '';
  const label = match[2]?.trim() ?? '';
  if (!key || !label) return null;
  return { key, label };
}

/**
 * Resolve one incoming payload value by key, matching exact key first, then
 * case-insensitive key, then nested dot-path leaf (`rx.drug_name` matches `drug_name`).
 */
export function resolvePayloadValueForKey(
  payload: Record<string, string>,
  key: string,
): string | undefined {
  const trimmed = key.trim();
  if (!trimmed) return undefined;
  if (Object.prototype.hasOwnProperty.call(payload, trimmed)) {
    return payload[trimmed];
  }
  const targetLower = trimmed.toLocaleLowerCase();
  let leafValue: string | undefined;
  for (const [candidateKey, candidateValue] of Object.entries(payload)) {
    const candidateLower = candidateKey.toLocaleLowerCase();
    if (candidateLower === targetLower) return candidateValue;
    if (leafValue === undefined && candidateLower.endsWith(`.${targetLower}`)) {
      leafValue = candidateValue;
    }
  }
  return leafValue;
}

/**
 * Look up the operator-defined label for a payload key.
 * Matches exact key first, then case-insensitive key, then nested leaf key
 * (so mapping `drug_name` also labels `rx.drug_name`).
 */
export function findPayloadKeyLabel(
  key: string,
  labels?: PayloadKeyLabels,
): string | undefined {
  if (!labels) return undefined;
  const trimmed = key.trim();
  if (!trimmed) return undefined;

  const exact = labels[trimmed]?.trim();
  if (exact) return exact;

  const targetLower = trimmed.toLocaleLowerCase();
  let leafLabel: string | undefined;
  for (const [mappedKey, mappedLabel] of Object.entries(labels)) {
    const cleanLabel = mappedLabel.trim();
    if (!cleanLabel) continue;
    const mappedLower = mappedKey.trim().toLocaleLowerCase();
    if (!mappedLower) continue;
    if (mappedLower === targetLower) return cleanLabel;
    if (leafLabel === undefined && targetLower.endsWith(`.${mappedLower}`)) {
      leafLabel = cleanLabel;
    }
  }
  return leafLabel;
}

/**
 * Format a payload key for display.
 * Without a custom label, returns the raw key unchanged so existing surfaces
 * keep their exact wording. With a custom label:
 * - `includeRawKey: false` (default) -> `"ชื่อยาภาษาไทย"`
 * - `includeRawKey: true` -> `"ชื่อยาภาษาไทย (drug_name)"` (unless identical)
 */
export function formatPayloadKeyLabel(
  key: string,
  labels?: PayloadKeyLabels,
  options: { includeRawKey?: boolean } = {},
): string {
  const custom = findPayloadKeyLabel(key, labels);
  if (!custom) return key;
  if (!options.includeRawKey) return custom;
  if (custom.toLocaleLowerCase() === key.trim().toLocaleLowerCase()) return custom;
  return `${custom} (${key})`;
}

/**
 * Return every canonical payload key bound to a label or key token.
 * When a user searches `ชื่อยาภาษาไทย = พารา`, this resolves `ชื่อยาภาษาไทย`
 * to `['drug_name', 'ชื่อยาภาษาไทย']`, allowing both mapped keys and literal
 * Thai payload keys to match seamlessly.
 */
export function resolveFilterKeysForTerm(
  rawKeyOrLabel: string,
  labels?: PayloadKeyLabels,
): string[] {
  const trimmed = rawKeyOrLabel.trim();
  if (!trimmed) return [];
  const lower = trimmed.toLocaleLowerCase();

  const resolved: string[] = [];
  const seen = new Set<string>();
  const add = (candidate: string) => {
    const clean = candidate.trim();
    if (!clean) return;
    const keyLower = clean.toLocaleLowerCase();
    if (seen.has(keyLower)) return;
    seen.add(keyLower);
    resolved.push(clean);
  };

  if (labels) {
    for (const [mappedKey, mappedLabel] of Object.entries(labels)) {
      if (mappedLabel.trim().toLocaleLowerCase() === lower) {
        add(mappedKey);
      }
    }
  }

  add(trimmed);
  return resolved;
}

/** True when `term` matches any mapped display label (case-insensitive). */
export function hasMappedPayloadLabel(
  term: string,
  labels?: PayloadKeyLabels,
): boolean {
  if (!labels) return false;
  const lower = term.trim().toLocaleLowerCase();
  if (!lower) return false;
  for (const mappedLabel of Object.values(labels)) {
    if (mappedLabel.trim().toLocaleLowerCase() === lower) return true;
  }
  return false;
}

/**
 * Combine incoming detected payload keys with pre-added / mapped keys.
 * Deduplicates case-insensitively while preferring the incoming key's exact
 * casing when data has already arrived, so pre-added keys bind immediately
 * as soon as matching jobs arrive.
 */
export function mergeAvailablePayloadKeys(
  detectedKeys: readonly string[],
  labels?: PayloadKeyLabels,
): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const key = raw.trim();
    if (!key) return;
    const lower = key.toLocaleLowerCase();
    if (seen.has(lower)) return;
    seen.add(lower);
    merged.push(key);
  };

  for (const key of detectedKeys) add(key);
  if (labels) {
    for (const key of Object.keys(labels)) add(key);
  }
  return merged;
}

export function parseStoredPayloadKeyLabels(raw: string | null): PayloadKeyLabels {
  if (raw === null || raw === '') return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return normalizePayloadKeyLabels(parsed);
  } catch {
    return {};
  }
}

export function serializePayloadKeyLabels(labels: PayloadKeyLabels): string {
  return JSON.stringify(normalizePayloadKeyLabels(labels));
}

/**
 * Clean a map of custom labels for built-in queue table columns (`job`,
 * `destination`, `status`, etc.). Unknown column ids or blank labels are dropped.
 */
export function normalizeBuiltinColumnLabels(input: unknown): BuiltinColumnLabels {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out: BuiltinColumnLabels = {};
  for (const [rawId, rawLabel] of Object.entries(input as Record<string, unknown>)) {
    if (typeof rawLabel !== 'string') continue;
    const id = rawId.trim().toLocaleLowerCase() as JobColumnId;
    const label = rawLabel.trim();
    if (!label || !VALID_BUILTIN_COLUMN_IDS.has(id)) continue;
    out[id] = label;
  }
  return out;
}

export function formatBuiltinColumnLabel(
  id: JobColumnId,
  defaultLabel: string,
  columnLabels?: BuiltinColumnLabels,
): string {
  const custom = columnLabels?.[id]?.trim();
  return custom || defaultLabel;
}

export function mergeBuiltinColumnLabels(
  existing: BuiltinColumnLabels,
  imported: BuiltinColumnLabels,
): BuiltinColumnLabels {
  return normalizeBuiltinColumnLabels({ ...existing, ...imported });
}

export function parseStoredColumnLabels(raw: string | null): BuiltinColumnLabels {
  if (raw === null || raw === '') return {};
  try {
    return normalizeBuiltinColumnLabels(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function serializeColumnLabels(labels: BuiltinColumnLabels): string {
  return JSON.stringify(normalizeBuiltinColumnLabels(labels));
}

export function readStoredColumnLabels(
  storage: ReadableStorage | null = safeLocalStorage(),
): BuiltinColumnLabels {
  if (!storage) return {};
  try {
    return parseStoredColumnLabels(storage.getItem(COLUMN_LABELS_STORAGE_KEY));
  } catch {
    return {};
  }
}

export function writeStoredColumnLabels(
  labels: BuiltinColumnLabels,
  storage: WritableStorage | null = safeLocalStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(COLUMN_LABELS_STORAGE_KEY, serializeColumnLabels(labels));
  } catch {
    // A full or blocked localStorage must not break the queue page.
  }
}

/**
 * Build a portable, self-describing JSON document for sharing field labels,
 * custom built-in column headers, and selected table columns across PrintOps
 * stations and Web Control workstations.
 */
export function buildPayloadKeyLabelsExport(
  labels: PayloadKeyLabels,
  exportedAtOrOptions?:
    | string
    | {
        exportedAt?: string;
        columnLabels?: BuiltinColumnLabels;
        columns?: readonly string[];
      },
): PayloadKeyLabelsExportDocument {
  const opts =
    typeof exportedAtOrOptions === 'string'
      ? { exportedAt: exportedAtOrOptions }
      : (exportedAtOrOptions ?? {});
  const normalizedColumnLabels = normalizeBuiltinColumnLabels(opts.columnLabels);
  const normalizedColumns = opts.columns ? normalizeJobColumns(opts.columns) : undefined;

  return {
    schema: PAYLOAD_KEY_LABELS_EXPORT_SCHEMA,
    version: PAYLOAD_KEY_LABELS_EXPORT_VERSION,
    exportedAt: opts.exportedAt ?? new Date().toISOString(),
    labels: normalizePayloadKeyLabels(labels),
    ...(Object.keys(normalizedColumnLabels).length > 0
      ? { columnLabels: normalizedColumnLabels }
      : {}),
    ...(normalizedColumns !== undefined ? { columns: normalizedColumns } : {}),
  };
}

/**
 * Merge imported mappings on top of existing ones, deduplicating keys
 * case-insensitively so imported labels cleanly override matching keys.
 */
export function mergePayloadKeyLabels(
  existing: PayloadKeyLabels,
  imported: PayloadKeyLabels,
): PayloadKeyLabels {
  return normalizePayloadKeyLabels({
    ...existing,
    ...imported,
  });
}

function extractLabelsFromParsedJson(parsed: unknown): PayloadKeyLabels | null {
  if (!parsed || typeof parsed !== 'object') return null;

  // Array form: [{ key: 'drug_name', label: 'ชื่อยาภาษาไทย' }, ...]
  if (Array.isArray(parsed)) {
    const map: Record<string, unknown> = {};
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const record = item as Record<string, unknown>;
      if (typeof record['key'] === 'string' && typeof record['label'] === 'string') {
        map[record['key']] = record['label'];
      }
    }
    return normalizePayloadKeyLabels(map);
  }

  const record = parsed as Record<string, unknown>;

  // Versioned export envelope: { schema: 'printops.payload-key-labels', version: 1|2, labels: { ... } }
  if ('labels' in record && record['labels'] && typeof record['labels'] === 'object') {
    return extractLabelsFromParsedJson(record['labels']);
  }

  // Plain key -> label object: { drug_name: 'ชื่อยาภาษาไทย', ... }
  return normalizePayloadKeyLabels(record);
}

/**
 * Parse an imported file's UTF-8 text into normalized payload key labels,
 * optional built-in column header labels, and optional selected table columns.
 * Accepts:
 * - PrintOps export JSON (v1 or v2)
 * - Plain JSON map (`{ "drug_name": "ชื่อยาภาษาไทย" }`)
 * - JSON array of `{ key, label }` entries
 * - Line-based plain text (`drug_name = ชื่อยาภาษาไทย` or `column:job = เลขที่ใบสั่งยา`,
 *   ignoring blank lines and `#` comments)
 */
export function parseImportedPayloadKeyLabels(raw: string): PayloadKeyLabelsImportResult {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return { ok: false, reason: 'empty' };

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== 'object') return { ok: false, reason: 'invalid-format' };

      const record = Array.isArray(parsed) ? null : (parsed as Record<string, unknown>);
      const isEnvelope =
        record !== null &&
        ('labels' in record || 'columnLabels' in record || 'columns' in record);

      const labels = isEnvelope
        ? record['labels']
          ? (extractLabelsFromParsedJson(record['labels']) ?? {})
          : {}
        : (extractLabelsFromParsedJson(parsed) ?? {});
      const columnLabels =
        record && 'columnLabels' in record
          ? normalizeBuiltinColumnLabels(record['columnLabels'])
          : {};
      const columns =
        record && Array.isArray(record['columns'])
          ? normalizeJobColumns(record['columns'].map((entry) => String(entry)))
          : undefined;

      const count =
        Object.keys(labels).length +
        Object.keys(columnLabels).length +
        (columns && columns.length > 0 && Object.keys(labels).length === 0 && Object.keys(columnLabels).length === 0
          ? columns.length
          : 0);
      if (count === 0) return { ok: false, reason: 'empty' };
      return {
        ok: true,
        labels,
        columnLabels,
        ...(columns !== undefined ? { columns } : {}),
        count: Object.keys(labels).length + Object.keys(columnLabels).length || (columns?.length ?? 0),
      };
    } catch {
      return { ok: false, reason: 'invalid-format' };
    }
  }

  // Fallback: line-based `key = label` or `column:job = เลขที่ใบสั่งยา` text file
  const payloadMap: Record<string, string> = {};
  const columnMap: Record<string, string> = {};
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const columnMatch = /^column:([^:=]+?)\s*[:=]\s*(.+)$/i.exec(line);
    if (columnMatch) {
      const colId = columnMatch[1]?.trim() ?? '';
      const colLabel = columnMatch[2]?.trim() ?? '';
      if (!colId || !colLabel) return { ok: false, reason: 'invalid-format' };
      columnMap[colId] = colLabel;
      continue;
    }
    const pair = parsePayloadKeyLabelPair(line);
    if (!pair) return { ok: false, reason: 'invalid-format' };
    payloadMap[pair.key] = pair.label;
  }
  const labels = normalizePayloadKeyLabels(payloadMap);
  const columnLabels = normalizeBuiltinColumnLabels(columnMap);
  const count = Object.keys(labels).length + Object.keys(columnLabels).length;
  if (count === 0) return { ok: false, reason: 'empty' };
  return { ok: true, labels, columnLabels, count };
}

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem'>;

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readStoredPayloadKeyLabels(
  storage: ReadableStorage | null = safeLocalStorage(),
): PayloadKeyLabels {
  if (!storage) return {};
  try {
    return parseStoredPayloadKeyLabels(storage.getItem(PAYLOAD_KEY_LABELS_STORAGE_KEY));
  } catch {
    return {};
  }
}

export function writeStoredPayloadKeyLabels(
  labels: PayloadKeyLabels,
  storage: WritableStorage | null = safeLocalStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(PAYLOAD_KEY_LABELS_STORAGE_KEY, serializePayloadKeyLabels(labels));
  } catch {
    // A full or blocked localStorage must not break the queue page.
  }
}
