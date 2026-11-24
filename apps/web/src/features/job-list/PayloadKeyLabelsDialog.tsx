/**
 * Dialog for mapping incoming payload keys to operator-friendly (e.g. Thai)
 * display labels, such as `drug_name = ชื่อยาภาษาไทย`.
 *
 * Pure presentation over a draft copy of the stored map: the page owns
 * persistence and passes the currently detected incoming keys so operators can
 * label every received key directly or pre-add keys that will bind as soon as
 * matching jobs arrive.
 */

import { useEffect, useId, useMemo, useState } from 'react';
import {
  Badge,
  Button,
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
  mergeAvailablePayloadKeys,
  normalizePayloadKeyLabels,
  parsePayloadKeyLabelPair,
  type PayloadKeyLabels,
} from '../../lib/payloadKeyLabels.js';
import type { CinemaFieldOption } from '../cinema/cinemaModel.js';
import './payloadKeyLabelsDialog.css';

export interface PayloadKeyLabelsDialogProps {
  open: boolean;
  onClose: () => void;
  /** Currently saved key -> display label mappings. */
  labels: PayloadKeyLabels;
  /** Incoming payload keys discovered from the current queue scope. */
  incomingChoices: readonly CinemaFieldOption[];
  /** Persist the updated key -> display label mappings. */
  onSave: (next: PayloadKeyLabels) => void;
}

function findDraftKeyCaseInsensitive(draft: PayloadKeyLabels, key: string): string | undefined {
  if (Object.prototype.hasOwnProperty.call(draft, key)) return key;
  const lower = key.toLocaleLowerCase();
  return Object.keys(draft).find((entry) => entry.toLocaleLowerCase() === lower);
}

export function PayloadKeyLabelsDialog({
  open,
  onClose,
  labels,
  incomingChoices,
  onSave,
}: PayloadKeyLabelsDialogProps) {
  const { t } = useLocale();
  const keyListId = useId();
  const [draft, setDraft] = useState<PayloadKeyLabels>(() => ({ ...labels }));
  const [newKey, setNewKey] = useState('');
  const [newLabel, setNewLabel] = useState('');

  useEffect(() => {
    if (!open) return;
    setDraft({ ...labels });
    setNewKey('');
    setNewLabel('');
  }, [open, labels]);

  const incomingByLower = useMemo(() => {
    const map = new Map<string, CinemaFieldOption>();
    for (const choice of incomingChoices) {
      map.set(choice.key.toLocaleLowerCase(), choice);
    }
    return map;
  }, [incomingChoices]);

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

  const handleSave = () => {
    const pending = resolvePendingPair();
    const merged = pending ? applyDraftMapping(draft, pending.key, pending.label) : draft;
    onSave(normalizePayloadKeyLabels(merged));
    onClose();
  };

  const pendingPair = resolvePendingPair();
  const hasAnyMapped = Object.values(draft).some((value) => value.trim().length > 0);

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
            onClick={() => setDraft({})}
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
                );
              })}
            </div>
          )}
        </Stack>
      </Stack>
    </Dialog>
  );
}
