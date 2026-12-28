import { useEffect, useRef, useState } from 'react';
import { hasPayloadPathWildcard } from '@printerops/shared';
import { Text } from '../../../components/ui/index.js';
import type { DynamicField } from '../model/types.js';
import type { Translate } from '../components/types.js';
import { PaperProfileIcon } from '../components/PaperProfileIcon.js';

const SAMPLE_JSON = `{
  "prescriptions": [
    { "drug_name": "Paracetamol" },
    { "drug_name": "Amoxicillin" },
    { "drug_name": "ORS" }
  ]
}`;

/**
 * Operator guide for fields whose key projects a runtime-sized array.
 *
 * Open when the paper is the context, and auto-opened for a selected wildcard
 * field so its readiness message (missing width / max-lines, or barcode/QR
 * misuse) is visible exactly where the operator is editing. Collapsing it is
 * remembered until the selection changes.
 */
export function DynamicArrayHelp({
  fields,
  selectedFieldId,
  onOpenFields,
  t,
}: {
  fields: DynamicField[];
  selectedFieldId: string | null;
  onOpenFields: () => void;
  t: Translate;
}) {
  const selected = selectedFieldId ? fields.find((field) => field.id === selectedFieldId) : undefined;
  const wildcard = selected ? hasPayloadPathWildcard(selected.key) : false;
  const machineReadable = selected?.type === 'barcode' || selected?.type === 'qrcode';
  const lines = selected?.maxLines ?? 1;
  const multiLineReady = Boolean(selected?.displayWidthMm) && lines > 1;
  const [open, setOpen] = useState(fields.length === 0 || (selectedFieldId !== null && wildcard));
  const previousSelection = useRef<string | null>(selectedFieldId);
  const previousFieldCount = useRef(fields.length);

  useEffect(() => {
    if (previousSelection.current === selectedFieldId) return;
    previousSelection.current = selectedFieldId;
    setOpen(selectedFieldId === null ? fields.length === 0 : wildcard);
  }, [selectedFieldId, wildcard, fields.length]);

  useEffect(() => {
    if (previousFieldCount.current === fields.length) return;
    previousFieldCount.current = fields.length;
    setOpen(fields.length === 0);
  }, [fields.length]);

  useEffect(() => {
    if (wildcard) setOpen(true);
  }, [wildcard]);

  const fieldName = selected?.label || selected?.key || '';
  const fieldKey = selected?.key || '';
  const fieldsLabel = t('page.paperProfiles.fieldsTitle');
  return (
    <details
      className="pp-studio__array-help"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <PaperProfileIcon name="info" />
        <Text as="span" size="label" weight="semibold">{t('page.paperProfiles.arrayHelpTitle')}</Text>
      </summary>
      <div className="pp-studio__array-help-body">
        <Text size="label" tone="muted">{t('page.paperProfiles.arrayHelpIntro')}</Text>
        {selected && wildcard && (
          <div
            className={`pp-studio__array-status${machineReadable ? ' is-warning' : multiLineReady ? ' is-ready' : ''}`}
            role="status"
          >
            {machineReadable
              ? t('page.paperProfiles.arrayHelpStatusBarcode').replace('{field}', fieldKey)
              : multiLineReady
                ? t('page.paperProfiles.arrayHelpStatusReady')
                  .replace('{field}', fieldName)
                  .replace('{lines}', String(lines))
                : t('page.paperProfiles.arrayHelpStatusSingle').replace('{field}', fieldName)}
          </div>
        )}
        <ol className="pp-studio__array-help-steps">
          <li>{t('page.paperProfiles.arrayHelpStepAdd').replace('{fields}', fieldsLabel)}</li>
          <li>
            {t('page.paperProfiles.arrayHelpStepKey')}
            <code>prescriptions[].drug_name</code>
            <code>prescriptions[*].drug_name</code>
            <span>{t('page.paperProfiles.arrayHelpStepIndexed')}</span>
            <code>prescriptions[0].drug_name</code>
          </li>
          <li>{t('page.paperProfiles.arrayHelpStepLines')}</li>
        </ol>
        <div className="pp-studio__array-help-example">
          <Text as="span" size="label" tone="muted">{t('page.paperProfiles.arrayHelpPayloadLabel')}</Text>
          <pre>{SAMPLE_JSON}</pre>
          <Text as="span" size="label" tone="muted">{t('page.paperProfiles.arrayHelpResultLabel')}</Text>
          <pre className="pp-studio__array-help-result">{'Paracetamol\nAmoxicillin\nORS'}</pre>
        </div>
        <Text size="label" tone="muted">{t('page.paperProfiles.arrayHelpEmpty')}</Text>
        <Text size="label" tone="muted">{t('page.paperProfiles.arrayHelpBarcode')}</Text>
        <Text size="label" tone="muted">{t('studio.repeatGroup.helpCrossReference')}</Text>
        <button type="button" className="pp-studio__link" onClick={onOpenFields}>
          <PaperProfileIcon name="plus" />
          <Text as="span" size="label">{t('page.paperProfiles.arrayHelpOpenFields').replace('{fields}', fieldsLabel)}</Text>
        </button>
      </div>
    </details>
  );
}
