/**
 * Dialog for mapping incoming payload keys and built-in table column headers to
 * operator-friendly (e.g. Thai) display labels, such as `drug_name = ชื่อยาภาษาไทย`,
 * plus portable JSON/text Export & Import so one setup can be reused across
 * PrintOps stations and Web Control workstations.
 */

import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  CollapsibleSection,
  Dialog,
  FormField,
  Grid,
  Inline,
  Input,
  Mono,
  Stack,
  Text,
} from '../../components/ui/index.js';
import { useLocale } from '../../i18n/index.js';
import { formatMessage } from '../../lib/formatMessage.js';
import {
  JOB_COLUMN_ORDER,
  MAX_PAYLOAD_COLUMNS,
  isPayloadColumnId,
  normalizeJobColumns,
  payloadColumnId,
  type JobColumnId,
} from '../../lib/jobColumns.js';
import {
  PAYLOAD_KEY_LABELS_EXPORT_FILENAME,
  buildPayloadKeyLabelsExport,
  mergeAvailablePayloadKeys,
  mergeBuiltinColumnLabels,
  mergePayloadKeyLabels,
  normalizeBuiltinColumnLabels,
  normalizePayloadKeyLabels,
  parseImportedPayloadKeyLabels,
  parsePayloadKeyLabelPair,
  type BuiltinColumnLabels,
  type PayloadKeyLabels,
} from '../../lib/payloadKeyLabels.js';
import { saveOrDownloadJsonFile } from '../../utils/fileExport.js';
import type { CinemaFieldOption } from '../cinema/cinemaModel.js';
import './payloadKeyLabelsDialog.css';

export interface BuiltinColumnChoice {
  id: JobColumnId;
  defaultLabel: string;
}

export interface PayloadKeyLabelsSaveBundle {
  labels: PayloadKeyLabels;
  columnLabels: BuiltinColumnLabels;
  columns?: string[];
}

export interface PayloadKeyLabelsDialogProps {
  open: boolean;
  onClose: () => void;
  /** Currently saved key -> display label mappings. */
  labels: PayloadKeyLabels;
  /** Currently saved built-in column id -> custom header label mappings. */
  columnLabels?: BuiltinColumnLabels;
  /** Built-in table columns available on this page (for header renaming). */
  builtinColumnChoices?: readonly BuiltinColumnChoice[];
  /** Currently selected table column ids (for 1-click show-as-column & export/import). */
  columns?: readonly string[];
  /** Incoming payload keys discovered from the current queue scope. */
  incomingChoices: readonly CinemaFieldOption[];
  /** Persist the updated key labels (and optionally built-in column labels + selected columns). */
  onSave: (next: PayloadKeyLabels, bundle?: PayloadKeyLabelsSaveBundle) => void;
}

const DEFAULT_COLUMN_LABEL_KEYS: Record<JobColumnId, string> = {
  job: 'control.jobs.colJob',
  destination: 'control.jobs.colDestination',
  station: 'control.jobs.colStation',
  status: 'control.jobs.colStatus',
  received: 'control.jobs.colReceived',
  copies: 'control.jobs.detailCopies',
  template: 'control.jobs.detailTemplate',
  source: 'control.jobs.detailSource',
  runner: 'control.jobs.detailRunner',
  error: 'control.jobs.detailErrorCode',
  actions: 'control.jobs.colActions',
};

function findDraftKeyCaseInsensitive(draft: PayloadKeyLabels, key: string): string | undefined {
  if (Object.prototype.hasOwnProperty.call(draft, key)) return key;
  const lower = key.toLocaleLowerCase();
  return Object.keys(draft).find((entry) => entry.toLocaleLowerCase() === lower);
}

export function PayloadKeyLabelsDialog({
  open,
  onClose,
  labels,
  columnLabels = {},
  builtinColumnChoices,
  columns,
  incomingChoices,
  onSave,
}: PayloadKeyLabelsDialogProps) {
  const { t } = useLocale();
  const keyListId = useId();
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState<PayloadKeyLabels>(() => ({ ...labels }));
  const [columnLabelsDraft, setColumnLabelsDraft] = useState<BuiltinColumnLabels>(() => ({
    ...columnLabels,
  }));
  const [columnsDraft, setColumnsDraft] = useState<string[] | undefined>(() =>
    columns ? [...columns] : undefined,
  );
  const [columnsDirty, setColumnsDirty] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft({ ...labels });
    setColumnLabelsDraft({ ...columnLabels });
    setColumnsDraft(columns ? [...columns] : undefined);
    setColumnsDirty(false);
    setNewKey('');
    setNewLabel('');
    setNotice(null);
  }, [open, labels, columnLabels, columns]);

  const incomingByLower = useMemo(() => {
    const map = new Map<string, CinemaFieldOption>();
    for (const choice of incomingChoices) {
      map.set(choice.key.toLocaleLowerCase(), choice);
    }
    return map;
  }, [incomingChoices]);

  const resolvedBuiltinColumns = useMemo<readonly BuiltinColumnChoice[]>(
    () =>
      builtinColumnChoices ??
      JOB_COLUMN_ORDER.map((id) => ({
        id,
        defaultLabel: t(DEFAULT_COLUMN_LABEL_KEYS[id]),
      })),
    [builtinColumnChoices, t],
  );

  const allKeys = useMemo(
    () => mergeAvailablePayloadKeys(incomingChoices.map((choice) => choice.key), draft),
    [incomingChoices, draft],
  );

  const resolvePendingPair = (): { key: string; label: string } | null => {
    const trimmedKey = newKey.trim();
    const trimmedLabel = newLabel.trim();
    if (trimmedKey && trimmedLabel) {
      return { key: trimmedKey, label: trimmedLabel };
    }
    if (trimmedKey && !trimmedLabel) {
      return parsePayloadKeyLabelPair(trimmedKey);
    }
    return null;
  };

  const applyDraftMapping = (
    current: PayloadKeyLabels,
    rawKey: string,
    rawLabel: string,
  ): PayloadKeyLabels => {
    const key = rawKey.trim();
    if (!key) return current;
    const next: PayloadKeyLabels = {};
    const keyLower = key.toLocaleLowerCase();
    for (const [existingKey, existingLabel] of Object.entries(current)) {
      if (existingKey.toLocaleLowerCase() === keyLower) continue;
      next[existingKey] = existingLabel;
    }
    if (rawLabel.trim().length > 0) {
      // Prefer the incoming key's exact casing if this key already exists in the feed.
      const canonicalKey = incomingByLower.get(keyLower)?.key ?? key;
      next[canonicalKey] = rawLabel;
    }
    return next;
  };

  const handleAddMapping = () => {
    const pair = resolvePendingPair();
    if (!pair) return;
    setDraft((previous) => applyDraftMapping(previous, pair.key, pair.label));
    setNewKey('');
    setNewLabel('');
  };

  const handleEditRow = (key: string, nextValue: string) => {
    setDraft((previous) => {
      const existingKey = findDraftKeyCaseInsensitive(previous, key) ?? key;
      if (nextValue.length === 0) {
        const copy = { ...previous };
        delete copy[existingKey];
        return copy;
      }
      return { ...previous, [existingKey]: nextValue };
    });
  };

  const handleRemoveRow = (key: string) => {
    setDraft((previous) => {
      const keyLower = key.toLocaleLowerCase();
      const next: PayloadKeyLabels = {};
      for (const [existingKey, existingLabel] of Object.entries(previous)) {
        if (existingKey.toLocaleLowerCase() === keyLower) continue;
        next[existingKey] = existingLabel;
      }
      return next;
    });
  };

  const handleEditColumnLabel = (id: JobColumnId, nextValue: string) => {
    setColumnLabelsDraft((previous) => {
      if (nextValue.length === 0) {
        const copy = { ...previous };
        delete copy[id];
        return copy;
      }
      return { ...previous, [id]: nextValue };
    });
  };

  const handleRemoveColumnLabel = (id: JobColumnId) => {
    setColumnLabelsDraft((previous) => {
      const copy = { ...previous };
      delete copy[id];
      return copy;
    });
  };

  const handleTogglePayloadColumn = (key: string) => {
    if (!columnsDraft) return;
    const id = payloadColumnId(key);
    const idLower = id.toLocaleLowerCase();
    const exists = columnsDraft.some((entry) => entry.toLocaleLowerCase() === idLower);
    setColumnsDirty(true);
    if (exists) {
      setColumnsDraft((previous) =>
        previous ? previous.filter((entry) => entry.toLocaleLowerCase() !== idLower) : previous,
      );
      return;
    }
    const payloadCount = columnsDraft.filter((entry) => isPayloadColumnId(entry)).length;
    if (payloadCount >= MAX_PAYLOAD_COLUMNS) return;
    setColumnsDraft((previous) => (previous ? [...previous, id] : [id]));
  };

  const buildEffectiveBundle = (): PayloadKeyLabelsSaveBundle => {
    const pending = resolvePendingPair();
    const mergedLabels = pending ? applyDraftMapping(draft, pending.key, pending.label) : draft;
    return {
      labels: normalizePayloadKeyLabels(mergedLabels),
      columnLabels: normalizeBuiltinColumnLabels(columnLabelsDraft),
      ...(columnsDraft !== undefined && columnsDirty
        ? { columns: normalizeJobColumns(columnsDraft) }
        : {}),
    };
  };

  const handleSave = () => {
    const bundle = buildEffectiveBundle();
    onSave(bundle.labels, bundle);
    onClose();
  };

  const handleExport = async () => {
    const bundle = buildEffectiveBundle();
    const effectiveColumns = columnsDraft !== undefined ? normalizeJobColumns(columnsDraft) : undefined;
    const mappingCount =
      Object.keys(bundle.labels).length + Object.keys(bundle.columnLabels).length;
    if (mappingCount === 0 && (!effectiveColumns || effectiveColumns.length === 0)) return;

    setExporting(true);
    setNotice(null);
    try {
      const result = await saveOrDownloadJsonFile(
        PAYLOAD_KEY_LABELS_EXPORT_FILENAME,
        buildPayloadKeyLabelsExport(bundle.labels, {
          columnLabels: bundle.columnLabels,
          ...(effectiveColumns !== undefined ? { columns: effectiveColumns } : {}),
        }),
      );
      if (result.cancelled) return;
      if (result.success) {
        setNotice({
          tone: 'success',
          text: formatMessage(t('control.jobs.keyLabelsExportSuccess'), {
            count: mappingCount || effectiveColumns?.length || 0,
          }),
        });
      } else {
        setNotice({
          tone: 'error',
          text: formatMessage(t('control.jobs.keyLabelsExportFailed'), {
            message: result.message ?? t('common.error'),
          }),
        });
      }
    } catch (error) {
      setNotice({
        tone: 'error',
        text: formatMessage(t('control.jobs.keyLabelsExportFailed'), {
          message: error instanceof Error ? error.message : String(error),
        }),
      });
    } finally {
      setExporting(false);
    }
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setNotice(null);
    try {
      const text =
        typeof file.text === 'function'
          ? await file.text()
          : await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
              reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
              reader.readAsText(file, 'utf-8');
            });

      const parsed = parseImportedPayloadKeyLabels(text);
      if (!parsed.ok) {
        setNotice({
          tone: 'error',
          text:
            parsed.reason === 'empty'
              ? t('control.jobs.keyLabelsImportEmpty')
              : t('control.jobs.keyLabelsImportInvalid'),
        });
        return;
      }

      // Preserve incoming key casing where a detected key matches case-insensitively.
      const canonicalized: PayloadKeyLabels = {};
      for (const [key, label] of Object.entries(parsed.labels)) {
        const canonicalKey = incomingByLower.get(key.toLocaleLowerCase())?.key ?? key;
        canonicalized[canonicalKey] = label;
      }

      setDraft((previous) => mergePayloadKeyLabels(previous, canonicalized));
      if (Object.keys(parsed.columnLabels).length > 0) {
        setColumnLabelsDraft((previous) => mergeBuiltinColumnLabels(previous, parsed.columnLabels));
      }
      if (parsed.columns !== undefined && columnsDraft !== undefined) {
        setColumnsDraft(parsed.columns);
        setColumnsDirty(true);
      }
      setNotice({
        tone: 'success',
        text: formatMessage(t('control.jobs.keyLabelsImportSuccess'), { count: parsed.count }),
      });
    } catch {
      setNotice({
        tone: 'error',
        text: t('control.jobs.keyLabelsImportInvalid'),
      });
    }
  };

  const pendingPair = resolvePendingPair();
  const hasAnyMapped =
    Object.values(draft).some((value) => value.trim().length > 0) ||
    Object.values(columnLabelsDraft).some((value) => (value ?? '').trim().length > 0);
  const canExport =
    hasAnyMapped ||
    pendingPair !== null ||
    Boolean(columnsDraft && columnsDraft.some((entry) => isPayloadColumnId(entry)));
  const selectedPayloadColumnCount = columnsDraft
    ? columnsDraft.filter((entry) => isPayloadColumnId(entry)).length
    : 0;
  const customBuiltinColumnCount = Object.values(columnLabelsDraft).filter(
    (value) => (value ?? '').trim().length > 0,
  ).length;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('control.jobs.keyLabelsTitle')}
      closeLabel={t('common.close')}
      footer={
        <>
          <Button
            variant="secondary"
            disabled={!hasAnyMapped}
            onClick={() => {
              setDraft({});
              setColumnLabelsDraft({});
            }}
          >
            {t('control.jobs.keyLabelsClearAll')}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={handleSave}>
            {t('control.jobs.keyLabelsSave')}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <Text size="body" tone="muted" wrap>
          {t('control.jobs.keyLabelsHint')}
        </Text>

        <Stack gap="xs">
          <Inline gap="sm">
            <Button
              variant="secondary"
              size="sm"
              busy={exporting}
              disabled={!canExport}
              onClick={() => void handleExport()}
            >
              {t('control.jobs.keyLabelsExport')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => importInputRef.current?.click()}
            >
              {t('control.jobs.keyLabelsImport')}
            </Button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,.txt,application/json,text/plain"
              aria-label={t('control.jobs.keyLabelsImportInputAria')}
              className="ui-visually-hidden"
              onChange={(event) => void handleImportFile(event)}
            />
          </Inline>
          <Text size="label" tone="muted" wrap>
            {t('control.jobs.keyLabelsTransferHint')}
          </Text>
        </Stack>

        {notice && (
          <Alert
            tone={notice.tone}
            onDismiss={() => setNotice(null)}
            dismissLabel={t('error.dismiss')}
          >
            {notice.text}
          </Alert>
        )}

        <Stack gap="xs">
          <Text size="label" weight="semibold" tone="muted">
            {t('control.jobs.keyLabelsAddTitle')}
          </Text>
          <Grid columns={2} gap="sm">
            <FormField label={t('control.jobs.keyLabelsKeyField')}>
              {(control) => (
                <>
                  <Input
                    {...control}
                    list={keyListId}
                    value={newKey}
                    placeholder={t('control.jobs.keyLabelsKeyPlaceholder')}
                    onChange={(event) => setNewKey(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && pendingPair) {
                        event.preventDefault();
                        handleAddMapping();
                      }
                    }}
                  />
                  <datalist id={keyListId}>
                    {incomingChoices.map((choice) => (
                      <option key={choice.key} value={choice.key} />
                    ))}
                  </datalist>
                </>
              )}
            </FormField>
            <FormField label={t('control.jobs.keyLabelsLabelField')}>
              {(control) => (
                <Input
                  {...control}
                  value={newLabel}
                  placeholder={t('control.jobs.keyLabelsLabelPlaceholder')}
                  onChange={(event) => setNewLabel(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && pendingPair) {
                      event.preventDefault();
                      handleAddMapping();
                    }
                  }}
                />
              )}
            </FormField>
          </Grid>
          <Inline gap="sm">
            <Button
              variant="secondary"
              size="sm"
              disabled={!pendingPair}
              onClick={handleAddMapping}
            >
              {t('control.jobs.keyLabelsAddAction')}
            </Button>
          </Inline>
        </Stack>

        <Stack gap="xs">
          <Text size="label" weight="semibold" tone="muted">
            {t('control.jobs.keyLabelsListTitle')}
          </Text>
          {allKeys.length === 0 ? (
            <Text size="label" tone="muted" wrap>
              {t('control.jobs.keyLabelsEmpty')}
            </Text>
          ) : (
            <div className="wcj-key-labels-list">
              {allKeys.map((key) => {
                const incoming = incomingByLower.get(key.toLocaleLowerCase());
                const draftKey = findDraftKeyCaseInsensitive(draft, key);
                const currentValue = draftKey ? draft[draftKey] ?? '' : '';
                const hasValue = currentValue.trim().length > 0;
                const colIdLower = payloadColumnId(key).toLocaleLowerCase();
                const isColumnShown = Boolean(
                  columnsDraft?.some((entry) => entry.toLocaleLowerCase() === colIdLower),
                );
                return (
                  <div key={key} className="wcj-key-labels-row">
                    <div className="wcj-key-labels-meta">
                      <Inline gap="xs">
                        <Mono size="label" weight="semibold" wrap>
                          {key}
                        </Mono>
                        {incoming && incoming.count > 0 ? (
                          <Badge tone="info">
                            {formatMessage(t('control.jobs.keyLabelsBoundCount'), {
                              count: incoming.count,
                            })}
                          </Badge>
                        ) : (
                          <Badge tone="neutral">{t('control.jobs.keyLabelsWaiting')}</Badge>
                        )}
                      </Inline>
                      {incoming && incoming.sample && (
                        <Text size="label" tone="muted" wrap>
                          {incoming.sample}
                        </Text>
                      )}
                    </div>
                    <div className="wcj-key-labels-input">
                      <Input
                        aria-label={formatMessage(t('control.jobs.keyLabelsInputAria'), { key })}
                        placeholder={t('control.jobs.keyLabelsLabelPlaceholder')}
                        value={currentValue}
                        onChange={(event) => handleEditRow(key, event.target.value)}
                      />
                    </div>
                    <div className="wcj-key-labels-actions">
                      {columnsDraft !== undefined && (
                        <Checkbox
                          checked={isColumnShown}
                          disabled={
                            !isColumnShown && selectedPayloadColumnCount >= MAX_PAYLOAD_COLUMNS
                          }
                          aria-label={formatMessage(t('control.jobs.keyLabelsShowColumnAria'), {
                            key,
                          })}
                          label={t('control.jobs.keyLabelsShowColumn')}
                          onChange={() => handleTogglePayloadColumn(key)}
                        />
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!hasValue}
                        aria-label={formatMessage(t('control.jobs.keyLabelsRemoveAria'), { key })}
                        onClick={() => handleRemoveRow(key)}
                      >
                        {t('control.jobs.keyLabelsRemove')}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Stack>

        <CollapsibleSection
          title={
            customBuiltinColumnCount > 0
              ? `${t('control.jobs.keyLabelsColumnsTitle')} (${customBuiltinColumnCount})`
              : t('control.jobs.keyLabelsColumnsTitle')
          }
          defaultOpen={customBuiltinColumnCount > 0}
        >
          <Stack gap="sm">
            <Text size="label" tone="muted" wrap>
              {t('control.jobs.keyLabelsColumnsHint')}
            </Text>
            <div className="wcj-key-labels-list">
              {resolvedBuiltinColumns.map((column) => {
                const currentValue = columnLabelsDraft[column.id] ?? '';
                const hasValue = currentValue.trim().length > 0;
                return (
                  <div key={column.id} className="wcj-key-labels-row">
                    <div className="wcj-key-labels-meta">
                      <Text size="label" weight="semibold" wrap>
                        {column.defaultLabel}
                      </Text>
                      <Mono size="label" tone="muted">
                        {column.id}
                      </Mono>
                    </div>
                    <div className="wcj-key-labels-input">
                      <Input
                        aria-label={formatMessage(t('control.jobs.keyLabelsColumnInputAria'), {
                          column: column.defaultLabel,
                        })}
                        placeholder={formatMessage(t('control.jobs.keyLabelsColumnPlaceholder'), {
                          label: column.defaultLabel,
                        })}
                        value={currentValue}
                        onChange={(event) => handleEditColumnLabel(column.id, event.target.value)}
                      />
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!hasValue}
                      aria-label={formatMessage(t('control.jobs.keyLabelsRemoveAria'), {
                        key: column.defaultLabel,
                      })}
                      onClick={() => handleRemoveColumnLabel(column.id)}
                    >
                      {t('control.jobs.keyLabelsRemove')}
                    </Button>
                  </div>
                );
              })}
            </div>
          </Stack>
        </CollapsibleSection>
      </Stack>
    </Dialog>
  );
}
