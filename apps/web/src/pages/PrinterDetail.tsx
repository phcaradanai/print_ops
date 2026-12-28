import { useParams } from 'react-router-dom';
import { useCallback, useEffect, useState } from 'react';
import { evaluatePrinterReadiness } from '@printerops/domain';
import { apiFetch, apiFetchVoid } from '../api/client.js';
import { errorMessage } from '../api/errors.js';
import { useHasPermission } from '../api/session.js';
import { useLocale } from '../i18n/index.js';
import { useApiResource } from '../hooks/useApiResource.js';
import { useApiAction } from '../hooks/useApiAction.js';
import { useLivePrintEvents } from '../hooks/useLivePrintEvents.js';
import { PrinterHardwareVisual } from '../components/hardware/index.js';
import './printerDetailTwin.css';
import {
  Alert,
  Button,
  ErrorBanner,
  ErrorState,
  CardDetailItem,
  CardDetail,
  FormField,
  Freshness,
  Grid,
  Inline,
  LoadingState,
  Mono,
  PageLayout,
  Panel,
  Select,
  Stack,
  StatusIndicator,
  Switch,
  Text,
} from '../components/ui/index.js';

interface PrinterStatus {
  code: string;
  text?: string;
  lastSeenAt?: string;
  detected?: boolean;
  workOffline?: boolean | null;
  rawStatus?: string;
  rawState?: string;
}

interface Printer {
  id: string;
  code: string;
  name: string;
  protocol: string;
  connectionUri: string;
  maxCopiesPerJob?: number;
  location?: string;
  department?: string;
  status: PrinterStatus;
  metadata?: Record<string, unknown>;
}

/** Languages the direct TCP path can encode, matching the API route's enum. */
type PrinterLanguageDraft = '' | 'zpl' | 'tspl' | 'escpos';

const LANGUAGE_VALUES: readonly string[] = ['zpl', 'tspl', 'escpos'];

export default function PrinterDetail() {
  const { t } = useLocale();
  const { id } = useParams<{ id: string }>();
  const { activeJobsByPrinter, printerStatusOverrides } = useLivePrintEvents();
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [refreshedStatus, setRefreshedStatus] = useState<PrinterStatus | null>(null);
  const [draftLanguage, setDraftLanguage] = useState<PrinterLanguageDraft>('');
  const [draftProbe, setDraftProbe] = useState(false);
  const canEdit = useHasPermission('printer:update');

  const fetchPrinter = useCallback(() => apiFetch<Printer>(`/printers/${id}`), [id]);
  const printerResource = useApiResource(fetchPrinter, { enabled: Boolean(id) });
  const printer = printerResource.data ?? null;

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(timer);
  }, [message]);

  // A test print puts paper through a real device. The endpoint's response body
  // is intentionally not a frontend contract, so use the explicit void helper.
  const testPrint = useApiAction(async () => {
    await apiFetchVoid(`/printers/${id}/test-print`, { method: 'POST' });
    return true;
  });

  const refreshStatus = useApiAction(async () => {
    const status = await apiFetch<PrinterStatus>(`/printers/${id}/status`);
    setRefreshedStatus(status);
    // Re-read the printer instead of merging a partial status into local state:
    // the server is the source of truth for what it just observed.
    printerResource.refresh();
    return status;
  });

  // The language draft follows the server's copy whenever the printer refreshes,
  // so a save or a concurrent edit elsewhere never leaves stale values behind.
  const rawLanguage = typeof printer?.metadata?.['language'] === 'string'
    ? printer.metadata['language'] as string : '';
  const serverLanguage: PrinterLanguageDraft = LANGUAGE_VALUES.includes(rawLanguage)
    ? rawLanguage as PrinterLanguageDraft
    : '';
  const serverProbe = printer?.metadata?.['languageProbe'] === true;

  useEffect(() => {
    setRefreshedStatus(null);
  }, [id]);

  useEffect(() => {
    if (!printer) return;
    setDraftLanguage(serverLanguage);
    setDraftProbe(serverProbe);
  }, [printer, serverLanguage, serverProbe]);

  const languageDirty = draftLanguage !== serverLanguage || draftProbe !== serverProbe;

  /**
   * What this printer can actually print with the selected command language.
   *
   * An operator had no way to answer "why does printing work straight to the
   * printer but not through CUPS?", so the panel now states the capability of
   * each choice instead of only naming it. The CUPS branch matters most: the
   * command language is a *direct* (TCP) setting, and a raw CUPS queue cannot
   * translate PDF/HTML at all — it only forwards bytes.
   */
  const languageCapability = (() => {
    if (printer?.protocol === 'cups') {
      return t('page.printerDetail.language.capability.cups');
    }
    if (printer?.protocol !== 'raw-tcp-9100' && printer?.protocol !== 'raw_tcp_9100') {
      return t('page.printerDetail.language.capability.other');
    }
    if (draftLanguage === 'zpl') return t('page.printerDetail.language.capability.zpl');
    if (draftLanguage === 'escpos') return t('page.printerDetail.language.capability.escpos');
    if (draftLanguage === 'tspl') return t('page.printerDetail.language.capability.tspl');
    return t('page.printerDetail.language.capability.unset');
  })();
  // Warning only where the current choice cannot print the station's HTML/text
  // templates; a working choice must not look like a problem.
  const languageCapabilityTone: 'info' | 'warning' = printer?.protocol !== 'cups'
    && (draftLanguage === 'tspl' || draftLanguage === '')
    ? 'warning'
    : 'info';

  const saveLanguage = useApiAction(async () => {
    const updated = await apiFetch<Printer>(`/printers/${id}/metadata`, {
      method: 'PUT',
      body: JSON.stringify({
        // An empty draft is an explicit "unset" on the wire: null clears the key.
        language: draftLanguage === '' ? null : draftLanguage,
        languageProbe: draftProbe,
      }),
    });
    printerResource.refresh();
    return updated;
  });

  const runSaveLanguage = async () => {
    const ok = await saveLanguage.run();
    setMessage(
      ok
        ? { tone: 'ok', text: t('page.printerDetail.language.saved') }
        : { tone: 'error', text: `${t('page.printerDetail.language.saveFailed')} ${errorMessage(saveLanguage.getError())}` },
    );
  };

  const runTestPrint = async () => {
    const ok = await testPrint.run();
    setMessage(
      ok
        ? { tone: 'ok', text: t('page.printerDetail.testPrintSent') }
        : { tone: 'error', text: `${t('page.printerDetail.testPrintFailed')} ${errorMessage(testPrint.getError())}` },
    );
  };

  const runRefreshStatus = async () => {
    const ok = await refreshStatus.run();
    setMessage(
      ok
        ? { tone: 'ok', text: t('page.printerDetail.statusUpdated') }
        : { tone: 'error', text: `${t('page.printerDetail.statusFailed')} ${errorMessage(refreshStatus.getError())}` },
    );
  };

  if (printerResource.loading && !printer) {
    return (
      <PageLayout width="standard" title={t('page.printerDetail.title')} backTo="/printers">
        <LoadingState />
      </PageLayout>
    );
  }

  if (!printer) {
    return (
      <PageLayout width="standard" title={t('page.printerDetail.title')} backTo="/printers">
        <ErrorState
          error={printerResource.error ?? new Error(t('page.printerDetail.notFound'))}
          title={t('page.printerDetail.loadFailed')}
          onRetry={printerResource.refresh}
        />
      </PageLayout>
    );
  }

  const currentStatus = refreshedStatus ?? printer.status;
  const liveOverride = printerStatusOverrides[printer.id];
  const statusCode = liveOverride?.statusCode ?? currentStatus?.code ?? 'unknown';
  const activeJob = activeJobsByPrinter[printer.id] ?? null;
  const printerLanguage = typeof printer.metadata?.['language'] === 'string'
    ? printer.metadata['language'] as string
    : typeof printer.metadata?.['commandLanguage'] === 'string'
      ? printer.metadata['commandLanguage'] as string
      : '';
  const printerModel = typeof printer.metadata?.['model'] === 'string'
    ? printer.metadata['model'] as string
    : '';
  const readiness = evaluatePrinterReadiness({
    detected: currentStatus?.detected,
    statusCode: currentStatus?.code,
    rawStatus: currentStatus?.rawStatus,
    rawState: currentStatus?.rawState,
    workOffline: currentStatus?.workOffline,
  });

  return (
    <PageLayout
      width="standard"
      title={`${t('page.printerDetail.title')}: ${printer.name}`}
      backTo="/printers"
      actions={<Freshness
          lastSuccessAt={printerResource.lastSuccessAt}
          stale={printerResource.stale}
          refreshing={printerResource.refreshing}
          paused={printerResource.paused}
          onRefresh={printerResource.refresh}
        />}
      footer={
        <>
          <Button variant="secondary" onClick={() => runRefreshStatus()} busy={refreshStatus.pending}>
            {t('page.printerDetail.getStatus')}
          </Button>
          <Button
            onClick={() => runTestPrint()}
            busy={testPrint.pending}
            busyLabel={t('page.printerDetail.testPrintSending')}
            disabled={!readiness.ready}
            aria-describedby={!readiness.ready ? 'printer-test-print-status' : undefined}
          >
            {t('page.printerDetail.testPrint')}
          </Button>
        </>
      }
    >

      {printerResource.stale && printerResource.error != null && (
        <ErrorBanner
          error={printerResource.error}
          title={t('error.refresh.title')}
          onRetry={printerResource.refresh}
        />
      )}

      {message && (
        <Alert
          tone={message.tone === 'ok' ? 'success' : 'error'}
          onDismiss={() => setMessage(null)}
          dismissLabel={t('error.dismiss')}
        >
          {message.text}
        </Alert>
      )}

      {readiness.warning === 'unknown-status' && (
        <Alert tone="warning">
          {t('page.printerDetail.unknownStatusWarning')}
        </Alert>
      )}
      {readiness.warning === 'status-unavailable' && (
        <Alert tone="warning">
          {t('page.printerDetail.statusUnavailableWarning')}
        </Alert>
      )}
      {!readiness.ready && (
        <Alert tone="warning">
          <span id="printer-test-print-status">
            {t('page.printerDetail.testPrintBlocked')}
          </span>
        </Alert>
      )}

      <section className="printer-detail-twin" aria-label={t('page.printerDetail.twin.title')}>
        <div className="printer-detail-twin__visual">
          <PrinterHardwareVisual
            inference={{
              protocol: printer.protocol,
              language: printerLanguage,
              model: printerModel,
              name: printer.name,
            }}
            condition={statusCode}
            paperLabel={printer.code}
            activeJob={activeJob}
          />
        </div>
        <div className="printer-detail-twin__info">
          <h2 className="printer-detail-twin__title">{t('page.printerDetail.twin.title')}</h2>
          <div className="printer-detail-twin__chips">
            <StatusIndicator condition={statusCode} />
            <span className="printer-detail-twin__chip">{`${t('page.printerDetail.twin.protocolLabel')}: ${printer.protocol}`}</span>
            <span className="printer-detail-twin__chip">{printerLanguage ? printerLanguage.toUpperCase() : t('page.printerDetail.twin.languageUnset')}</span>
            {printer.location && <span className="printer-detail-twin__chip">{printer.location}</span>}
          </div>
          <div className="printer-detail-twin__uri">{printer.connectionUri}</div>
          <Inline gap="sm">
            <Button variant="secondary" size="sm" onClick={() => runRefreshStatus()} busy={refreshStatus.pending}>
              {t('page.printerDetail.getStatus')}
            </Button>
            <Button
              size="sm"
              onClick={() => runTestPrint()}
              busy={testPrint.pending}
              disabled={!readiness.ready}
            >
              {t('page.printerDetail.testPrint')}
            </Button>
          </Inline>
        </div>
      </section>

      <Grid columns={2}>
        <Panel title={t('page.printerDetail.configuration')}>
          <CardDetail>
            <CardDetailItem label={t('page.printers.code')}>
              <Mono weight="semibold">{printer.code}</Mono>
            </CardDetailItem>
            <CardDetailItem label={t('page.printers.protocol')}>{printer.protocol}</CardDetailItem>
            <CardDetailItem label={t('page.printerDetail.connectionUri')}>
              <Mono>{printer.connectionUri}</Mono>
            </CardDetailItem>
            <CardDetailItem label={t('page.printerDetail.department')}>
              {printer.department ?? t('common.noData')}
            </CardDetailItem>
            <CardDetailItem label={t('page.printers.location')}>
              {printer.location ?? t('common.noData')}
            </CardDetailItem>
          </CardDetail>
        </Panel>

        <Panel title={t('page.printerDetail.liveStatus')}>
          <Stack gap="md">
            {/* This page carried a third copy of the device-status colour map,
                disagreeing with the two on Printers and LocalDiagnostics. */}
            <Inline gap="lg">
              <StatusIndicator condition={statusCode} />
              <Text tone="muted">
                {t('page.printerDetail.lastSeen')}:{' '}
                {printer.status?.lastSeenAt
                  ? new Date(printer.status.lastSeenAt).toLocaleString()
                  : t('status.never')}
              </Text>
            </Inline>
            <Text as="p">
              {printer.status?.text ?? t('page.printerDetail.noExtendedStatus')}
            </Text>
          </Stack>
        </Panel>

        <Panel title={t('page.printerDetail.language.title')}>
          <Stack gap="md">
            <Text tone="muted" wrap>
              {t('page.printerDetail.language.description')}
            </Text>
            <FormField label={t('page.printerDetail.language.label')}>
              {(control) => (
                <Select
                  {...control}
                  value={draftLanguage}
                  disabled={!canEdit || saveLanguage.pending}
                  onChange={(e) => setDraftLanguage(e.target.value as PrinterLanguageDraft)}
                >
                  <option value="">{t('page.printerDetail.language.unset')}</option>
                  <option value="zpl">{t('page.printerDetail.language.zpl')}</option>
                  <option value="tspl">{t('page.printerDetail.language.tspl')}</option>
                  <option value="escpos">{t('page.printerDetail.language.escpos')}</option>
                </Select>
              )}
            </FormField>
            <Alert tone={languageCapabilityTone}>
              {languageCapability}
            </Alert>
            <Switch
              label={t('page.printerDetail.language.probe')}
              onLabel={t('status.enabled')}
              offLabel={t('status.disabled')}
              description={t('page.printerDetail.language.probeHint')}
              checked={draftProbe}
              disabled={!canEdit || saveLanguage.pending}
              onChange={(e) => setDraftProbe(e.target.checked)}
            />
            {canEdit && (
              <Inline>
                <Button
                  onClick={() => runSaveLanguage()}
                  busy={saveLanguage.pending}
                  busyLabel={t('page.printerDetail.language.saving')}
                  disabled={!languageDirty}
                >
                  {t('page.printerDetail.language.save')}
                </Button>
              </Inline>
            )}
          </Stack>
        </Panel>
      </Grid>
    </PageLayout>
  );
}
