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

export type PayloadKeyLabels = Record<string, string>;

export const PAYLOAD_KEY_LABELS_STORAGE_KEY = 'printops-job-payload-key-labels';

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
