import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../../api/client.js';
import { errorMessage } from '../../api/errors.js';
import { useLocale } from '../../i18n/index.js';
import { PrinterHardwareVisual, type PrinterHardwareKind } from '../hardware/index.js';
import {
  Alert,
  Button,
  CardDetail,
  CardDetailItem,
  Dialog,
  FormField,
  Inline,
  Input,
  Mono,
  Select,
  Stack,
  Text,
} from '../ui/index.js';
import './GuidedPrinterWizard.css';

export type WizardPrinterKind = 'label' | 'receipt' | 'office';
export type WizardProtocol = 'raw_tcp_9100' | 'windows_spooler' | 'ipp' | 'cups';

export interface RegisteredPrinterSummary {
  id: string;
  code: string;
  name: string;
  protocol: string;
  connectionUri: string;
}

export function derivePrinterCode(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  return cleaned ? `PRN_${cleaned.slice(0, 24)}` : 'PRN_DEVICE_01';
}

export function composeWizardConnectionUri(protocol: WizardProtocol, rawAddress: string): string {
  const trimmed = rawAddress.trim();
  if (!trimmed) return '';
  if (protocol === 'raw_tcp_9100') {
    const cleanHost = trimmed.replace(/^tcp:\/\//i, '').replace(/:\d+$/, '');
    return `tcp://${cleanHost}:9100`;
  }
  if (protocol === 'windows_spooler') {
    return /^winspool:\/\//i.test(trimmed) ? trimmed : `winspool://${trimmed}`;
  }
  if (protocol === 'ipp') {
    return /^ipps?:\/\//i.test(trimmed) ? trimmed : `ipp://${trimmed}:631/ipp/print`;
  }
  return /^cups:\/\//i.test(trimmed) ? trimmed : `cups://${trimmed}`;
}

function hardwareKindForWizard(kind: WizardPrinterKind): PrinterHardwareKind {
  if (kind === 'receipt') return 'thermal-receipt';
  if (kind === 'office') return 'office-document';
  return 'thermal-label';
}

export function GuidedPrinterWizard({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (printer: RegisteredPrinterSummary) => void;
}) {
  const { t } = useLocale();
  const navigate = useNavigate();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [kind, setKind] = useState<WizardPrinterKind>('label');
  const [protocol, setProtocol] = useState<WizardProtocol>('raw_tcp_9100');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [location, setLocation] = useState('');
  const [address, setAddress] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<RegisteredPrinterSummary | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setKind('label');
    setProtocol('raw_tcp_9100');
    setName('');
    setCode('');
    setCodeTouched(false);
    setLocation('');
    setAddress('');
    setSubmitting(false);
    setError(null);
    setCreated(null);
  }, [open]);

  const chooseKind = (nextKind: WizardPrinterKind) => {
    setKind(nextKind);
    setError(null);
    if (nextKind === 'office') setProtocol('windows_spooler');
    else setProtocol('raw_tcp_9100');
  };

  const handleNameChange = (value: string) => {
    setName(value);
    if (!codeTouched) setCode(derivePrinterCode(value));
  };

  const resolvedUri = useMemo(
    () => composeWizardConnectionUri(protocol, address),
    [protocol, address],
  );
  const resolvedCode = code.trim() || derivePrinterCode(name);
  const languageHint = kind === 'receipt' ? 'escpos' : kind === 'label' ? 'zpl' : undefined;
  const isNetworkProtocol = protocol === 'raw_tcp_9100' || protocol === 'ipp';

  const handleNextFromStep2 = () => {
    if (!name.trim() || !address.trim()) {
      setError(t('page.printers.wizard.validationRequired'));
      return;
    }
    setError(null);
    setStep(3);
  };

  const handleSubmit = async () => {
    if (submitting || !name.trim() || !resolvedUri) return;
    setSubmitting(true);
    setError(null);
    try {
      const printer = await apiFetch<RegisteredPrinterSummary>('/printers', {
        method: 'POST',
        body: JSON.stringify({
          code: resolvedCode,
          name: name.trim(),
          protocol,
          connectionUri: resolvedUri,
          location: location.trim() || undefined,
          isActive: true,
          metadata: {
            printerKind: kind,
            ...(languageHint ? { language: languageHint } : {}),
          },
        }),
      });
      setCreated(printer);
      onCreated(printer);
    } catch (err) {
      setError(errorMessage(err, t('page.printers.wizard.registerError')));
    } finally {
      setSubmitting(false);
    }
  };

  const stepTitle = created
    ? t('page.printers.wizard.successTitle')
    : step === 1
      ? t('page.printers.wizard.step1Title')
      : step === 2
        ? t('page.printers.wizard.step2Title')
        : t('page.printers.wizard.step3Title');

  const stepDesc = created
    ? t('page.printers.wizard.successDesc')
    : step === 1
      ? t('page.printers.wizard.step1Desc')
      : step === 2
        ? t('page.printers.wizard.step2Desc')
        : t('page.printers.wizard.step3Desc');

  const footer = created ? (
    <Inline gap="sm">
      <Button variant="secondary" onClick={onClose}>
        {t('common.close')}
      </Button>
      <Button
        onClick={() => {
          onClose();
          navigate(`/printers/${created.id}`);
        }}
      >
        {t('page.printers.wizard.testPrintNow')}
      </Button>
    </Inline>
  ) : (
    <Inline gap="sm">
      <Button variant="secondary" onClick={step === 1 ? onClose : () => setStep((s) => (s === 3 ? 2 : 1))}>
        {step === 1 ? t('common.cancel') : t('page.printers.wizard.back')}
      </Button>
      {step === 1 && (
        <Button onClick={() => setStep(2)}>
          {t('page.printers.wizard.next')}
        </Button>
      )}
      {step === 2 && (
        <Button onClick={handleNextFromStep2}>
          {t('page.printers.wizard.next')}
        </Button>
      )}
      {step === 3 && (
        <Button busy={submitting} onClick={() => void handleSubmit()}>
          {t('page.printers.wizard.register')}
        </Button>
      )}
    </Inline>
  );

  return (
    <Dialog
      open={open}
      onClose={() => { if (!submitting) onClose(); }}
      title={t('page.printers.wizard.title')}
      closeLabel={t('common.close')}
      className="ui-dialog--wide"
      footer={footer}
    >
      <Stack gap="lg">
        <div className="printer-wiz__steps">
          <div>
            <h3 className="printer-wiz__step-title">{stepTitle}</h3>
            <p className="printer-wiz__step-desc">{stepDesc}</p>
          </div>
          {!created && (
            <span className="printer-wiz__step-pill">
              {t('page.printers.wizard.stepIndicator').replace('{current}', String(step))}
            </span>
          )}
        </div>

        {error && <Alert tone="error">{error}</Alert>}

        {created ? (
          <Stack gap="md">
            <Alert tone="success" title={created.name}>
              {created.connectionUri}
            </Alert>
            <PrinterHardwareVisual
              kind={hardwareKindForWizard(kind)}
              condition="ONLINE"
              paperLabel={created.code}
            />
          </Stack>
        ) : step === 1 ? (
          <div className="printer-wiz__kinds">
            <button
              type="button"
              className="printer-wiz__kind"
              aria-pressed={kind === 'label'}
              onClick={() => chooseKind('label')}
            >
              <PrinterHardwareVisual kind="thermal-label" condition="ONLINE" showStatusPill={false} compact />
              <span className="printer-wiz__kind-title">{t('page.printers.wizard.kindLabel')}</span>
              <span className="printer-wiz__kind-desc">{t('page.printers.wizard.kindLabelDesc')}</span>
            </button>

            <button
              type="button"
              className="printer-wiz__kind"
              aria-pressed={kind === 'receipt'}
              onClick={() => chooseKind('receipt')}
            >
              <PrinterHardwareVisual kind="thermal-receipt" condition="ONLINE" showStatusPill={false} compact />
              <span className="printer-wiz__kind-title">{t('page.printers.wizard.kindReceipt')}</span>
              <span className="printer-wiz__kind-desc">{t('page.printers.wizard.kindReceiptDesc')}</span>
            </button>

            <button
              type="button"
              className="printer-wiz__kind"
              aria-pressed={kind === 'office'}
              onClick={() => chooseKind('office')}
            >
              <PrinterHardwareVisual kind="office-document" condition="ONLINE" showStatusPill={false} compact />
              <span className="printer-wiz__kind-title">{t('page.printers.wizard.kindOffice')}</span>
              <span className="printer-wiz__kind-desc">{t('page.printers.wizard.kindOfficeDesc')}</span>
            </button>
          </div>
        ) : step === 2 ? (
          <div className="printer-wiz__split">
            <Stack gap="md">
              <FormField label={t('page.printers.wizard.protocolLabel')}>
                {(control) => (
                  <Select
                    {...control}
                    value={protocol}
                    onChange={(event) => setProtocol(event.target.value as WizardProtocol)}
                  >
                    <option value="raw_tcp_9100">{t('page.printers.wizard.protocolTcp')}</option>
                    <option value="windows_spooler">{t('page.printers.wizard.protocolWindows')}</option>
                    <option value="ipp">{t('page.printers.wizard.protocolIpp')}</option>
                    <option value="cups">{t('page.printers.wizard.protocolCups')}</option>
                  </Select>
                )}
              </FormField>

              <FormField label={t('page.printers.wizard.nameLabel')} required>
                {(control) => (
                  <Input
                    {...control}
                    value={name}
                    placeholder={t('page.printers.wizard.namePlaceholder')}
                    onChange={(event) => handleNameChange(event.target.value)}
                  />
                )}
              </FormField>

              <FormField label={t('page.printers.wizard.codeLabel')}>
                {(control) => (
                  <Input
                    {...control}
                    value={code}
                    placeholder="PRN_PHARM_01"
                    onChange={(event) => {
                      setCodeTouched(true);
                      setCode(event.target.value);
                    }}
                  />
                )}
              </FormField>

              <FormField label={t('page.printers.wizard.locationLabel')}>
                {(control) => (
                  <Input
                    {...control}
                    value={location}
                    placeholder={t('page.printers.wizard.locationPlaceholder')}
                    onChange={(event) => setLocation(event.target.value)}
                  />
                )}
              </FormField>

              <FormField
                label={
                  isNetworkProtocol
                    ? t('page.printers.wizard.addressLabelTcp')
                    : t('page.printers.wizard.addressLabelQueue')
                }
                required
              >
                {(control) => (
                  <Input
                    {...control}
                    value={address}
                    placeholder={
                      isNetworkProtocol
                        ? t('page.printers.wizard.addressPlaceholderTcp')
                        : t('page.printers.wizard.addressPlaceholderQueue')
                    }
                    onChange={(event) => setAddress(event.target.value)}
                  />
                )}
              </FormField>
            </Stack>

            <div className="printer-wiz__preview">
              <PrinterHardwareVisual
                kind={hardwareKindForWizard(kind)}
                condition="ONLINE"
                paperLabel={resolvedCode}
              />
              <Text size="label" tone="muted">{t('page.printers.wizard.uriPreview')}</Text>
              <div className="printer-wiz__uri-box">{resolvedUri || '—'}</div>
            </div>
          </div>
        ) : (
          <div className="printer-wiz__split">
            <CardDetail columns={1}>
              <CardDetailItem label={t('page.printers.wizard.nameLabel')}>
                <Text weight="semibold">{name.trim()}</Text>
              </CardDetailItem>
              <CardDetailItem label={t('page.printers.wizard.codeLabel')}>
                <Mono>{resolvedCode}</Mono>
              </CardDetailItem>
              <CardDetailItem label={t('page.printers.wizard.protocolLabel')}>
                <Mono>{protocol}</Mono>
              </CardDetailItem>
              <CardDetailItem label={t('page.printers.wizard.uriPreview')}>
                <Mono>{resolvedUri}</Mono>
              </CardDetailItem>
              <CardDetailItem label={t('page.printers.wizard.locationLabel')}>
                <Text>{location.trim() || t('common.noData')}</Text>
              </CardDetailItem>
            </CardDetail>

            <div className="printer-wiz__preview">
              <PrinterHardwareVisual
                kind={hardwareKindForWizard(kind)}
                condition="ONLINE"
                paperLabel={resolvedCode}
              />
            </div>
          </div>
        )}
      </Stack>
    </Dialog>
  );
}
