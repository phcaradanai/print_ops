import { useCallback, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ActionIcon } from '../components/ActionIcon.js';
import { ApiError, apiFetch, getRuntimeArchitecture, readFileBase64 } from '../api/client.js';
import { useHasPermission } from '../api/session.js';
import { useLocale } from '../i18n/index.js';
import { GuidedPrinterWizard } from '../components/printers/GuidedPrinterWizard.js';
import { PrinterVisualDeck } from '../components/printers/PrinterVisualDeck.js';
import { useApiResource } from '../hooks/useApiResource.js';
import { useApiAction } from '../hooks/useApiAction.js';
import { printerHealth } from '../lib/deviceHealth.js';
import {
  Alert,
  Badge,
  Button,
  CollapsibleSection,
  Inline,
  SearchField,
  DataCell,
  DataHead,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  Fieldset,
  Freshness,
  FormField,
  Input,
  LoadingState,
  Mono,
  PageLayout,
  Panel,
  RecordCard,
  RecordHeader,
  RecordList,
  ResourceToolbar,
  Select,
  SelectFilter,
  Stack,
  StateBadge,
  StatusIndicator,
  Tab,
  TabList,
  TabPanel,
  TableEmpty,
  Text,
} from '../components/ui/index.js';

interface Printer {
  id: string; code: string; name: string; location?: string;
  protocol: string; isActive: boolean;
  status?: { code: string; checkedAt: string };
  metadata?: Record<string, unknown>;
  allowedTemplates?: string[]; maxCopiesPerJob?: number;
}

interface CupsQueue {
  name: string;
  registered: boolean;
  deviceUri?: string;
}

/** A printer PrintOps found on the network before CUPS knew about it. */
interface CupsDevice {
  host: string;
  uri: string;
  secure: boolean;
  makeModel?: string;
  info?: string;
  formats: string[];
  driverless: boolean;
}

/** A host with no IPP service that still accepts a raw TCP connection. */
interface CupsRawTcpCandidate {
  host: string;
  deviceUri: string;
  port: number;
}

interface CupsScanReport {
  devices: CupsDevice[];
  failures: Array<{ host: string; error: string }>;
  /** Hosts a scan can only reach over raw TCP, offered as `socket://` queues. */
  rawTcpCandidates?: CupsRawTcpCandidate[];
}

type CupsReadinessCode = 'MISSING_FILTER' | 'INSECURE_FILTER' | 'STOPPED';

/** Device classes that can print directly, by the native language they speak. */
type DirectCheckLanguage = 'zpl' | 'tspl' | 'escpos' | 'unknown';

/** Status transport the checked device actually answered. */
type DirectCheckStatusChannel = 'snmp' | 'zpl-host-status' | 'escpos-realtime' | 'none';

/** What the operator must do so the device state can be verified, not just sent. */
type DirectCheckAdviceCode = 'VERIFIED' | 'ENABLE_SNMP' | 'USE_CUPS' | 'NOT_APPLICABLE';

/** `POST /printers/direct-check`: what PrintOps found at one printer address. */
interface DirectCheckResult {
  host: string;
  port: number;
  reachable: boolean;
  language: DirectCheckLanguage;
  model?: string;
  /** Every probe the adapter ran and what answered, in order. */
  evidence: string[];
  ippReachable: boolean;
  recommendedPath: 'DIRECT' | 'CUPS' | 'CUPS_OR_IPP' | 'UNREACHABLE';
  /** Answered status channel, or `none` when the device exposed none. */
  statusChannel?: DirectCheckStatusChannel;
  /** One status reading, when the channel answered. */
  statusSample?: { code: string; message: string };
  /** Actionable advice: verify, enable SNMP, use CUPS, or not applicable. */
  verificationAdvice?: { code: DirectCheckAdviceCode; message: string };
}

/** A driver (PPD) the CUPS server can install for a queue. */
interface CupsPpd {
  name: string;
  makeModel: string;
}

/** A PPD chosen on this machine; PrintOps sends its bytes to CUPS with the queue. */
interface CupsPpdUpload {
  fileName: string;
  contentBase64: string;
}

/** Mirror the server-side ceiling so an oversized driver fails before uploading. */
const MAX_PPD_UPLOAD_BYTES = 2 * 1024 * 1024;

interface CupsQueueCreation {
  queue: string;
  deviceUri: string;
  created: boolean;
  registered: boolean;
  printer: Printer;
  device: CupsDevice;
  readiness: { ready: boolean; reasons: string[]; code?: CupsReadinessCode };
}

interface CupsAdminStatus {
  configured: boolean;
  user?: string;
  source: 'file' | 'env' | 'none';
  /** The station's deployment owns the account (CUPS_ADMIN_USER), not this UI. */
  managed?: boolean;
}

/** `POST /printers/cups-admin/verify`: can the saved account still manage queues? */
interface CupsAdminVerification {
  configured: boolean;
  user?: string;
  ok: boolean;
  reason?: 'unauthorized' | 'http' | 'timeout' | 'unreachable' | 'missing';
  httpStatus?: number;
  message?: string;
}

/** Mirror the server-side default so the field starts with the same name. */
function suggestQueueName(host: string): string {
  const derived = `PRINT_${host.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`;
  return derived.slice(0, 127);
}

/** Queue name for a raw TCP device: the transport is in the name, not a driver. */
function suggestRawTcpQueueName(candidate: CupsRawTcpCandidate): string {
  const host = candidate.host.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return `tcp_${host}_${candidate.port}`.slice(0, 127);
}

/** The CUPS account exists but the scheduler refuses it for queue changes. */
function isCupsAdminRequired(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'CUPS_ADMIN_REQUIRED';
}

const fetchCupsQueues = () => apiFetch<CupsQueue[]>('/printers/cups-queues');
const fetchCupsServer = () => apiFetch<{ server: string }>('/printers/cups-server');
const fetchCupsAdmin = () => apiFetch<CupsAdminStatus>('/printers/cups-admin');

export default function Printers() {
  const { t } = useLocale();
  const fetchPrinters = useCallback(() => apiFetch<Printer[]>('/printers'), []);
  const navigate = useNavigate();
  const canCreatePrinter = useHasPermission('printer:create');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [search, setSearch] = useState('');
  const printersResource = useApiResource(fetchPrinters);
  const printers = printersResource.data ?? [];
  const runtime = useApiResource(getRuntimeArchitecture);
  const [cupsDialog, setCupsDialog] = useState<'closed' | 'connect' | 'help'>('closed');
  const cupsOpen = cupsDialog !== 'closed';
  const [queueName, setQueueName] = useState('');
  const [serverDraft, setServerDraft] = useState<string | null>(null);
  const [scanRange, setScanRange] = useState('');
  const [foundDevices, setFoundDevices] = useState<CupsDevice[] | null>(null);
  const [rawTcpCandidates, setRawTcpCandidates] = useState<CupsRawTcpCandidate[]>([]);
  const [deviceDrafts, setDeviceDrafts] = useState<Record<string, string>>({});
  const [adminUser, setAdminUser] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [manualUri, setManualUri] = useState('');
  const [manualQueue, setManualQueue] = useState('');
  const [manualPpd, setManualPpd] = useState('');
  const [ppdSearch, setPpdSearch] = useState('');
  const [uploadedPpd, setUploadedPpd] = useState<CupsPpdUpload | null>(null);
  const [ppdFileError, setPpdFileError] = useState<string | null>(null);
  const [cupsTab, setCupsTab] = useState<'add' | 'queues' | 'connection' | null>(null);
  const [cupsMode, setCupsMode] = useState<'scan' | 'address'>('scan');
  const [directHost, setDirectHost] = useState('');
  const cupsServer = useApiResource(fetchCupsServer, { enabled: cupsOpen });
  const cupsQueues = useApiResource(fetchCupsQueues, { enabled: cupsOpen });
  const cupsAdmin = useApiResource(fetchCupsAdmin, { enabled: cupsOpen });
  const availableQueues = (cupsQueues.data ?? []).filter((queue) => !queue.registered);
  const serverValue = serverDraft ?? cupsServer.data?.server ?? '';
  const serverChanged = serverDraft !== null && serverDraft.trim() !== cupsServer.data?.server;
  const adminStatus = cupsAdmin.data;
  const cupsServerSaved = Boolean((cupsServer.data?.server ?? '').trim());
  const cupsAdminSaved = Boolean(adminStatus?.configured);
  const cupsReady = cupsServerSaved && cupsAdminSaved;
  const activeCupsTab = cupsTab ?? (cupsReady ? 'add' : 'connection');
  const saveCupsServer = useApiAction(async (server: string) => {
    await apiFetch('/printers/cups-server', { method: 'PUT', body: JSON.stringify({ server }) });
    setQueueName('');
    setServerDraft(null);
    setCupsTab(null);
    cupsServer.refresh();
    cupsQueues.refresh();
    return true;
  });
  const importCupsQueue = useApiAction(async (name: string) => {
    await apiFetch<Printer>(`/printers/cups-queues/${encodeURIComponent(name)}`, { method: 'POST' });
    printersResource.refresh();
    setCupsDialog('closed');
  });
  // CUPS is the Linux spooler of this station, so PrintOps finds the device and
  // creates the queue itself: no lpadmin command on the host.
  const scanCupsDevices = useApiAction(async (targets: string) => {
    const report = await apiFetch<CupsScanReport>('/printers/cups-scan', {
      method: 'POST',
      body: JSON.stringify({ targets }),
    });
    setFoundDevices(report.devices);
    setRawTcpCandidates(report.rawTcpCandidates ?? []);
    setDeviceDrafts(Object.fromEntries(report.devices.map((device) => [device.host, suggestQueueName(device.host)])));
    return report;
  });
  const createCupsQueue = useApiAction(async (input: { host: string; queue: string }) => {
    const created = await apiFetch<CupsQueueCreation>('/printers/cups-queues', {
      method: 'POST',
      body: JSON.stringify({ host: input.host, queue: input.queue }),
    });
    printersResource.refresh();
    cupsQueues.refresh();
    setFoundDevices((current) => current?.filter((device) => device.host !== input.host) ?? null);
    return created;
  });
  // Drivers live on the CUPS host, so ask the server which PPDs it can install.
  const loadPpds = useApiAction(async (search: string) => {
    const report = await apiFetch<{ ppds: CupsPpd[] }>(
      `/printers/cups-ppds?search=${encodeURIComponent(search.trim())}&limit=100`,
    );
    return report.ppds;
  });
  // Create a queue for an address the scan cannot reach (Epson TM on escposack://).
  const createManualQueue = useApiAction(async () => {
    const created = await apiFetch<CupsQueueCreation>('/printers/cups-queues', {
      method: 'POST',
      body: JSON.stringify({
        deviceUri: manualUri.trim(),
        queue: manualQueue.trim() || undefined,
        // One driver source only: an uploaded PPD replaces the server list.
        ...(uploadedPpd ? { ppdFile: uploadedPpd } : { ppdName: manualPpd || undefined }),
      }),
    });
    printersResource.refresh();
    cupsQueues.refresh();
    return created;
  });
  /**
   * A host the scan could only reach over raw TCP is still a usable printer.
   * Switch to the address form with the socket:// URI and a queue name already
   * filled in, instead of leaving the operator at the "no IPP printer" message.
   */
  const useRawTcpAddress = (candidate: CupsRawTcpCandidate) => {
    createManualQueue.reset();
    setManualUri(candidate.deviceUri);
    setManualQueue(suggestRawTcpQueueName(candidate));
    setCupsMode('address');
  };
  /**
   * Ask an address whether it can print without CUPS. This talks to the device
   * itself (raw TCP 9100 and, failing that, port 631), so it works on a station
   * with no CUPS configured at all.
   */
  const checkDirectPrinter = useApiAction(async (host: string) => {
    return apiFetch<DirectCheckResult>('/printers/direct-check', {
      method: 'POST',
      body: JSON.stringify({ host: host.trim() }),
    });
  });
  /**
   * A device the check proved printable directly is added through the same
   * address flow the raw-TCP scan hint offers: the CUPS dialog opens on the
   * address form with the socket:// URI and a queue name prefilled.
   */
  const useDirectAddress = (verdict: DirectCheckResult) => {
    useRawTcpAddress({
      host: verdict.host,
      deviceUri: `socket://${verdict.host}:${verdict.port}`,
      port: verdict.port,
    });
    setCupsTab('add');
    setCupsDialog('connect');
  };
  const directLanguageLabel = (language: DirectCheckLanguage): string => {
    if (language === 'zpl') return t('page.printers.directLanguageZpl');
    if (language === 'tspl') return t('page.printers.directLanguageTspl');
    if (language === 'escpos') return t('page.printers.directLanguageEscpos');
    return t('page.printers.directLanguageUnknown');
  };
  const directVerdict = checkDirectPrinter.result;
  /** One clear recommendation line per verdict; the evidence stays below it. */
  const directVerdictTitle = (verdict: DirectCheckResult): string => {
    if (verdict.recommendedPath === 'DIRECT') {
      return t('page.printers.directResultDirect').replace('{language}', directLanguageLabel(verdict.language));
    }
    if (verdict.recommendedPath === 'UNREACHABLE') {
      return t('page.printers.directResultUnreachable').replace('{port}', String(verdict.port));
    }
    return t('page.printers.directResultIpp').replace('{port}', String(verdict.port));
  };
  const directChannelLabel = (channel: DirectCheckStatusChannel | undefined): string => {
    if (channel === 'snmp') return t('page.printers.directChannelSnmp');
    if (channel === 'zpl-host-status') return t('page.printers.directChannelZpl');
    if (channel === 'escpos-realtime') return t('page.printers.directChannelEscpos');
    return t('page.printers.directChannelNone');
  };
  /**
   * The check states whether a printed job can be verified, not just sent. The
   * advice line tells the operator the exact extra step, so "delivery only" is
   * never mistaken for a broken program.
   */
  const directStatusHeadline = (verdict: DirectCheckResult): string => {
    switch (verdict.verificationAdvice?.code) {
      case 'VERIFIED':
        return t('page.printers.directStatusVerified')
          .replace('{channel}', directChannelLabel(verdict.statusChannel));
      case 'USE_CUPS':
        return t('page.printers.directStatusCups');
      case 'NOT_APPLICABLE':
        return t('page.printers.directStatusUnchecked');
      case 'ENABLE_SNMP':
      default:
        return t('page.printers.directStatusNone');
    }
  };
  const directAdviceText = (verdict: DirectCheckResult): string => {
    switch (verdict.verificationAdvice?.code) {
      case 'VERIFIED':
        return t('page.printers.directAdviceVerified');
      case 'ENABLE_SNMP':
        return t('page.printers.directAdviceEnableSnmp');
      case 'USE_CUPS':
        return t('page.printers.directAdviceUseCups');
      case 'NOT_APPLICABLE':
        return t('page.printers.directAdviceNotApplicable');
      default:
        return '';
    }
  };
  /**
   * A queue can be created with a PPD that is not installed on the CUPS host:
   * PrintOps sends the driver bytes and CUPS installs them for the queue. The
   * file is read here so the dialog can show what will be sent and fail fast.
   */
  const choosePpdFile = useApiAction(async (file: File) => {
    setPpdFileError(null);
    createManualQueue.reset();
    const name = file.name.trim();
    if (!/\.ppd$/i.test(name)) {
      setUploadedPpd(null);
      setPpdFileError(t('page.printers.cupsPpdFileTypeError'));
      return undefined;
    }
    if (file.size > MAX_PPD_UPLOAD_BYTES) {
      setUploadedPpd(null);
      setPpdFileError(t('page.printers.cupsPpdFileTooLarge'));
      return undefined;
    }
    const contentBase64 = await readFileBase64(file);
    if (!contentBase64) {
      setUploadedPpd(null);
      setPpdFileError(t('page.printers.cupsPpdFileEmpty'));
      return undefined;
    }
    // Choosing a file clears the server-side driver choice.
    setManualPpd('');
    const selection = { fileName: name, contentBase64 };
    setUploadedPpd(selection);
    return selection;
  });
  const clearPpdUpload = () => {
    setUploadedPpd(null);
    setPpdFileError(null);
    choosePpdFile.reset();
  };
  const saveCupsAdmin = useApiAction(async () => {
    await apiFetch<CupsAdminStatus>('/printers/cups-admin', {
      method: 'PUT',
      body: JSON.stringify({ user: adminUser, password: adminPassword }),
    });
    setAdminPassword('');
    setCupsTab(null);
    cupsAdmin.refresh();
    return true;
  });
  /**
   * Read-only proof that the station's account can still manage queues. A
   * deployment-managed account cannot be re-saved, so this is the only way an
   * operator can tell a rejected account from a scheduler that is down — without
   * a terminal on the CUPS host.
   */
  const verifyCupsAdmin = useApiAction(async () => {
    return apiFetch<CupsAdminVerification>('/printers/cups-admin/verify', { method: 'POST' });
  });
  const adminManaged = adminStatus?.managed === true;
  /**
   * A byte-stream device (socket/escposack/lpd/usb) gets a `raw` queue unless the
   * operator picks a real PPD. A raw queue forwards whatever PrintOps sends
   * untouched, so the HTML/RAW_TEXT templates — which PrintOps turns into a PDF
   * for CUPS — reach the label printer as `%PDF-1.4…` and print nothing while
   * CUPS still reports the job completed. That silent failure is what this
   * warning exists for: the direct (TCP) printer path, or a vendor PPD, is the
   * working route for those templates.
   */
  const byteStreamDevice = /^(socket|escposack|lpd|usb):\/\//i.test(manualUri.trim());
  // An uploaded PPD installs a real driver, so it removes the raw-queue risk too.
  const rawQueueRisk = byteStreamDevice && !uploadedPpd && (manualPpd === '' || manualPpd === 'raw');
  const createdQueue = createCupsQueue.result;
  const readinessMessage = (code: CupsReadinessCode | undefined): string | undefined => {
    if (code === 'MISSING_FILTER') return t('page.printers.cupsReadinessMissingFilter');
    if (code === 'INSECURE_FILTER') return t('page.printers.cupsReadinessInsecureFilter');
    if (code === 'STOPPED') return t('page.printers.cupsReadinessStopped');
    return undefined;
  };

  // Health buckets are mutually exclusive and share lib/deviceHealth with the
  // dashboard attention strip: "ready" here is exactly what the strip counts
  // as not needing attention. An unknown or never-reported condition is NOT
  // ready — it needs eyes at the printer detail page.
  const [healthFilter, setHealthFilter] = useState<'ALL' | 'READY' | 'ATTENTION'>('ALL');
  const readyCount = printers.filter(
    (p) => printerHealth(p.isActive, p.status?.code) === 'ready',
  ).length;
  const attentionCount = printers.length - readyCount;
  const normalizedSearch = search.trim().toLowerCase();
  const visiblePrinters = printers.filter((p) => {
    if (healthFilter === 'READY' && printerHealth(p.isActive, p.status?.code) !== 'ready') return false;
    if (healthFilter === 'ATTENTION' && printerHealth(p.isActive, p.status?.code) !== 'attention') return false;
    if (!normalizedSearch) return true;
    return `${p.code} ${p.name ?? ''} ${p.location ?? ''}`.toLowerCase().includes(normalizedSearch);
  });
  const columns = {
    code: t('page.printers.code'),
    name: t('page.printers.name'),
    location: t('page.printers.location'),
    protocol: t('page.printers.protocol'),
    status: t('page.printers.status'),
    maxCopies: t('page.printers.maxCopies'),
    active: t('page.printers.active'),
    health: t('page.printers.filterHealth'),
  };

  return (
    <PageLayout
      title={t('page.printers.title')}
      description={t('page.printers.subtitle')}
      width="full"
      density="compact"
      actions={
        <Inline gap="sm">
          {runtime.data?.runtimeMode === 'linux-server' && (
            <Button onClick={() => {
              setQueueName('');
              setServerDraft(null);
              saveCupsServer.reset();
              importCupsQueue.reset();
              scanCupsDevices.reset();
              createCupsQueue.reset();
              saveCupsAdmin.reset();
              setFoundDevices(null);
              setRawTcpCandidates([]);
              setAdminPassword('');
              setUploadedPpd(null);
              setPpdFileError(null);
              setCupsTab(null);
              setCupsMode('scan');
              setCupsDialog('connect');
            }}>
              {t('page.printers.cupsImport')}
            </Button>
          )}
          <Button variant="secondary" onClick={() => navigate('/discovered-printers')}>
            <ActionIcon name="search" /> {t('page.printers.discover')}
          </Button>
          {canCreatePrinter && (
            <Button onClick={() => setWizardOpen(true)}>
              <ActionIcon name="plus" /> {t('page.printers.wizard.openButton')}
            </Button>
          )}
          <Freshness
            lastSuccessAt={printersResource.lastSuccessAt}
            stale={printersResource.stale}
            refreshing={printersResource.refreshing}
            onRefresh={printersResource.refresh}
          />
        </Inline>
      }
    >
      {cupsDialog === 'connect' && (
        <Dialog
          open
          title={t('page.printers.cupsImport')}
          onClose={() => {
            if (!importCupsQueue.pending && !saveCupsServer.pending && !saveCupsAdmin.pending
              && !createCupsQueue.pending && !createManualQueue.pending) setCupsDialog('closed');
          }}
        >
          <Stack gap="lg">
            <Panel tone="subtle" padding="md">
              <Stack gap="sm">
                <Inline gap="md" style={{ flexWrap: 'wrap' }}>
                  <StatusIndicator
                  tone={cupsServerSaved ? 'ok' : 'unknown'}
                  condition={cupsServerSaved ? serverValue : t('page.printers.cupsStatusServerMissing')}
                >
                  {cupsServerSaved
                    ? `${t('page.printers.cupsStatusServer')}: ${serverValue}`
                    : t('page.printers.cupsStatusServerMissing')}
                </StatusIndicator>
                  <StatusIndicator
                    tone={adminStatus?.configured ? 'ok' : 'unknown'}
                    condition={adminStatus?.configured ? 'saved' : 'missing'}
                  >
                    {adminStatus?.configured
                      ? t('page.printers.cupsStatusAdmin').replace('{user}', adminStatus.user ?? '')
                      : t('page.printers.cupsStatusAdminMissing')}
                  </StatusIndicator>
                </Inline>
                <Inline gap="sm">
                  <Button size="sm" variant="secondary" onClick={() => setCupsTab('connection')}>
                    {t('page.printers.cupsStatusEdit')}
                  </Button>
                </Inline>
              </Stack>
            </Panel>

            <TabList label={t('page.printers.cupsTabsLabel')}>
              <Tab selected={activeCupsTab === 'add'} panelId="cups-panel-add" onClick={() => setCupsTab('add')}>
                {t('page.printers.cupsTabAdd')}
              </Tab>
              <Tab selected={activeCupsTab === 'queues'} panelId="cups-panel-queues" onClick={() => setCupsTab('queues')}>
                {t('page.printers.cupsTabQueues')}
              </Tab>
              <Tab selected={activeCupsTab === 'connection'} panelId="cups-panel-connection" onClick={() => setCupsTab('connection')}>
                {t('page.printers.cupsTabConnection')}
              </Tab>
            </TabList>

            {activeCupsTab === 'add' && (
              <TabPanel active id="cups-panel-add">
                {!cupsReady ? (
                  <Alert
                    tone="info"
                    title={t('page.printers.cupsNeedSetupTitle')}
                    footer={<Button onClick={() => setCupsTab('connection')}>{t('page.printers.cupsNeedSetupAction')}</Button>}
                  >
                    {t('page.printers.cupsNeedSetupBody')}
                  </Alert>
                ) : (
                  <Stack gap="lg">
                    <Fieldset legend={t('page.printers.cupsAddModeLabel')} description={t('page.printers.cupsAddModeHint')}>
                      <Select value={cupsMode} aria-label={t('page.printers.cupsAddModeLabel')}
                        onChange={(event) => setCupsMode(event.target.value as 'scan' | 'address')}>
                        <option value="scan">{t('page.printers.cupsAddModeScan')}</option>
                        <option value="address">{t('page.printers.cupsAddModeAddress')}</option>
                      </Select>
                    </Fieldset>

                    {cupsMode === 'scan' ? (
                      <Stack gap="md">
                        <FormField label={t('page.printers.cupsFindRange')}>
                          {(control) => (
                            <Input {...control} value={scanRange} placeholder="192.168.10.1-192.168.10.60"
                              disabled={scanCupsDevices.pending}
                              onChange={(event) => {
                                scanCupsDevices.reset();
                                setScanRange(event.target.value);
                              }} />
                          )}
                        </FormField>
                        <Button size="lg" busy={scanCupsDevices.pending}
                          disabled={!scanRange.trim() || createCupsQueue.pending}
                          onClick={() => void scanCupsDevices.run(scanRange)}>
                          {t('page.printers.cupsFindAction')}
                        </Button>
                        <Text tone="muted" wrap>{t('page.printers.cupsFindActionHint')}</Text>
                        {scanCupsDevices.error != null && <ErrorState error={scanCupsDevices.error} />}
                        {foundDevices && foundDevices.length === 0 && rawTcpCandidates.length === 0 && (
                          <Text tone="muted" wrap>{t('page.printers.cupsFindEmpty')}</Text>
                        )}
                        {foundDevices && foundDevices.length === 0 && rawTcpCandidates.length > 0 && (
                          <RecordList>
                            {rawTcpCandidates.map((candidate) => (
                              <RecordCard key={candidate.host}>
                                <RecordHeader>
                                  <Text weight="semibold"><Mono>{candidate.host}</Mono></Text>
                                </RecordHeader>
                                <Text tone="muted" wrap>
                                  {t('page.printers.cupsFindRawTcp').replace('{uri}', candidate.deviceUri)}
                                </Text>
                                <Inline gap="sm">
                                  <Button variant="secondary" onClick={() => useRawTcpAddress(candidate)}>
                                    {t('page.printers.cupsFindRawTcpAction')}
                                  </Button>
                                </Inline>
                              </RecordCard>
                            ))}
                          </RecordList>
                        )}
                        {foundDevices && foundDevices.length > 0 && (
                          <RecordList>
                            {foundDevices.map((device) => (
                              <RecordCard key={device.host}>
                                <RecordHeader>
                                  <Text weight="semibold">{device.makeModel ?? device.info ?? device.host}</Text>
                                  <Badge tone={device.driverless ? 'info' : 'warning'}>
                                    {device.driverless
                                      ? t('page.printers.cupsDeviceDriverless')
                                      : t('page.printers.cupsDeviceRaw')}
                                  </Badge>
                                </RecordHeader>
                                <Text tone="muted" wrap>
                                  <Mono>{device.host}</Mono> · <Mono wrap>{device.uri}</Mono>
                                </Text>
                                <Inline gap="sm" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
                                  <div style={{ flex: '1 1 10rem', minWidth: 0 }}>
                                    <FormField label={t('page.printers.cupsDeviceQueue')}>
                                      {(control) => (
                                        <Input {...control} value={deviceDrafts[device.host] ?? ''}
                                          onChange={(event) => {
                                            createCupsQueue.reset();
                                            setDeviceDrafts((current) => ({ ...current, [device.host]: event.target.value }));
                                          }} />
                                      )}
                                    </FormField>
                                  </div>
                                  <Button busy={createCupsQueue.pending}
                                    disabled={!(deviceDrafts[device.host] ?? '').trim()}
                                    onClick={() => void createCupsQueue.run({
                                      host: device.host,
                                      queue: (deviceDrafts[device.host] ?? '').trim(),
                                    })}>
                                    {t('page.printers.cupsDeviceAdd')}
                                  </Button>
                                </Inline>
                              </RecordCard>
                            ))}
                          </RecordList>
                        )}
                        {createCupsQueue.error != null && (isCupsAdminRequired(createCupsQueue.error) ? (
                          <Alert tone="error" title={t('page.printers.cupsAdminRequiredTitle')}
                            footer={<Button onClick={() => setCupsTab('connection')}>{t('page.printers.cupsNeedSetupAction')}</Button>}>
                            {t('page.printers.cupsAdminRequiredBody')}
                          </Alert>
                        ) : <ErrorState error={createCupsQueue.error} />)}
                        {createdQueue && (
                          <>
                            <Alert tone={createdQueue.readiness.ready ? 'success' : 'warning'}>
                              {`${t('page.printers.cupsAdded').replace('{queue}', createdQueue.queue)}${
                                readinessMessage(createdQueue.readiness.code)
                                  ? ` ${readinessMessage(createdQueue.readiness.code)}`
                                  : ''
                              }`}
                            </Alert>
                            {createdQueue.readiness.reasons.length > 0 && (
                              <Alert tone="warning">
                                {t('page.printers.cupsReasons').replace('{reasons}', createdQueue.readiness.reasons.join(', '))}
                              </Alert>
                            )}
                          </>
                        )}
                      </Stack>
                    ) : (
                      <Stack gap="md">
                        <Text tone="muted" wrap>{t('page.printers.cupsAddHint')}</Text>
                        <Inline gap="sm" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
                          <div style={{ flex: '1 1 14rem', minWidth: 0 }}>
                            <FormField label={t('page.printers.cupsDeviceUri')}>
                              {(control) => (
                                <Input {...control} value={manualUri} placeholder="escposack://192.168.10.164:9100"
                                  disabled={createManualQueue.pending}
                                  onChange={(event) => {
                                    createManualQueue.reset();
                                    setManualUri(event.target.value);
                                  }} />
                              )}
                            </FormField>
                          </div>
                          <div style={{ flex: '1 1 10rem', minWidth: 0 }}>
                            <FormField label={t('page.printers.cupsManualQueue')}>
                              {(control) => (
                                <Input {...control} value={manualQueue} placeholder="epsonTM-L100"
                                  disabled={createManualQueue.pending}
                                  onChange={(event) => {
                                    createManualQueue.reset();
                                    setManualQueue(event.target.value);
                                  }} />
                              )}
                            </FormField>
                          </div>
                        </Inline>
                        <Button size="lg" busy={createManualQueue.pending}
                          disabled={!manualUri.trim()}
                          style={{ width: '100%' }}
                          onClick={() => void createManualQueue.run()}>
                          {t('page.printers.cupsAddAction')}
                        </Button>
                        <Text tone="muted" wrap>{t('page.printers.cupsAddAdminHint')}</Text>
                        <Stack gap="sm">
                          <Text weight="semibold">{t('page.printers.cupsDriver')}</Text>
                          <Text tone="muted" wrap>{t('page.printers.cupsDriverHint')}</Text>
                          {rawQueueRisk && (
                            <Alert tone="warning" title={t('page.printers.cupsRawQueueTitle')}>
                              {t('page.printers.cupsRawQueueBody')}
                            </Alert>
                          )}
                          <Inline gap="sm" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
                            <div style={{ flex: '1 1 10rem', minWidth: 0 }}>
                              <FormField label={t('page.printers.cupsDriverSearch')}>
                                {(control) => (
                                  <Input {...control} value={ppdSearch} placeholder="EPSON TM"
                                    disabled={loadPpds.pending}
                                    onChange={(event) => {
                                      loadPpds.reset();
                                      setPpdSearch(event.target.value);
                                    }} />
                                )}
                              </FormField>
                            </div>
                            <Button variant="secondary" busy={loadPpds.pending}
                              disabled={!ppdSearch.trim()}
                              onClick={() => void loadPpds.run(ppdSearch)}>
                              {t('page.printers.cupsDriverSearchAction')}
                            </Button>
                          </Inline>
                          <FormField label={t('page.printers.cupsDriverChoose')}>
                            {(control) => (
                              <Select {...control} value={manualPpd}
                                disabled={createManualQueue.pending}
                                onChange={(event) => {
                                  createManualQueue.reset();
                                  clearPpdUpload();
                                  setManualPpd(event.target.value);
                                }}>
                            <option value="">{t('page.printers.cupsDriverAuto')}</option>
                            <option value="raw">{t('page.printers.cupsDriverRaw')}</option>
                            <option value="everywhere">{t('page.printers.cupsDriverEverywhere')}</option>
                                {(loadPpds.result ?? []).map((ppd) => (
                                  <option key={ppd.name} value={ppd.name}>
                                    {ppd.makeModel ? `${ppd.makeModel} — ${ppd.name}` : ppd.name}
                                  </option>
                                ))}
                              </Select>
                            )}
                          </FormField>
                          <FormField
                            label={t('page.printers.cupsPpdUpload')}
                            hint={t('page.printers.cupsPpdUploadHint')}
                            error={ppdFileError ?? undefined}
                          >
                            {(control) => (
                              <Input {...control} type="file" accept=".ppd,application/vnd.cups-ppd"
                                disabled={createManualQueue.pending || choosePpdFile.pending}
                                onChange={(event) => {
                                  const file = event.target.files?.[0];
                                  event.target.value = '';
                                  if (file) void choosePpdFile.run(file);
                                }} />
                            )}
                          </FormField>
                          {uploadedPpd && (
                            <Inline gap="sm" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                              <Badge tone="info">{uploadedPpd.fileName}</Badge>
                              <Button size="sm" variant="ghost" onClick={clearPpdUpload}
                                disabled={createManualQueue.pending}>
                                {t('page.printers.cupsPpdUploadClear')}
                              </Button>
                            </Inline>
                          )}
                          {choosePpdFile.error != null && <ErrorState error={choosePpdFile.error} />}
                          {loadPpds.error != null && <ErrorState error={loadPpds.error} />}
                          {loadPpds.result && loadPpds.result.length === 0 && (
                            <Text tone="muted" wrap>{t('page.printers.cupsDriverEmpty')}</Text>
                          )}
                        </Stack>
                        {createManualQueue.error != null && (isCupsAdminRequired(createManualQueue.error) ? (
                          <Alert tone="error" title={t('page.printers.cupsAdminRequiredTitle')}
                            footer={<Button onClick={() => setCupsTab('connection')}>{t('page.printers.cupsNeedSetupAction')}</Button>}>
                            {t('page.printers.cupsAdminRequiredBody')}
                          </Alert>
                        ) : <ErrorState error={createManualQueue.error} />)}
                        {createManualQueue.result && (
                          <>
                            <Alert tone={createManualQueue.result.readiness.ready ? 'success' : 'warning'}>
                              {`${t('page.printers.cupsAdded').replace('{queue}', createManualQueue.result.queue)}${
                                readinessMessage(createManualQueue.result.readiness.code)
                                  ? ` ${readinessMessage(createManualQueue.result.readiness.code)}`
                                  : ''
                              }`}
                            </Alert>
                            {createManualQueue.result.readiness.reasons.length > 0 && (
                              <Alert tone="warning">
                                {t('page.printers.cupsReasons').replace('{reasons}', createManualQueue.result.readiness.reasons.join(', '))}
                              </Alert>
                            )}
                          </>
                        )}
                      </Stack>
                    )}
                  </Stack>
                )}
              </TabPanel>
            )}

            {activeCupsTab === 'queues' && (
              <TabPanel active id="cups-panel-queues">
                <Stack gap="md">
                  <Text tone="muted" wrap>{t('page.printers.cupsExistingHint')}</Text>
                  {cupsQueues.loading && <LoadingState />}
                  {cupsQueues.error != null && <ErrorState error={cupsQueues.error} onRetry={cupsQueues.refresh} />}
                  {cupsQueues.data && cupsQueues.error == null && (availableQueues.length === 0 ? (
                    <Text tone="muted" wrap>{t('page.printers.cupsEmpty')}</Text>
                  ) : (
                    <>
                      <FormField label={t('page.printers.cupsQueue')}>
                        {(control) => (
                          <Select {...control} value={queueName} onChange={(event) => setQueueName(event.target.value)}>
                            <option value="">{t('page.printers.cupsSelect')}</option>
                            {availableQueues.map((queue) => (
                              <option key={queue.name} value={queue.name}>
                                {queue.deviceUri ? `${queue.name} — ${queue.deviceUri}` : queue.name}
                              </option>
                            ))}
                          </Select>
                        )}
                      </FormField>
                      <Inline gap="sm">
                        <Button size="lg"
                          disabled={serverChanged || !availableQueues.some((queue) => queue.name === queueName)}
                          busy={importCupsQueue.pending}
                          onClick={() => void importCupsQueue.run(queueName)}>
                          {t('page.printers.cupsImportExisting')}
                        </Button>
                      </Inline>
                    </>
                  ))}
                  {importCupsQueue.error != null && <ErrorState error={importCupsQueue.error} />}
                </Stack>
              </TabPanel>
            )}

            <Inline gap="sm">
              <Button variant="ghost" onClick={() => setCupsDialog('help')}>
                {t('page.printers.cupsHelp')}
              </Button>
            </Inline>

            {activeCupsTab === 'connection' && (
              <TabPanel active id="cups-panel-connection">
                <Stack gap="lg">
                  <Fieldset legend={t('page.printers.cupsServer')} description={t('page.printers.cupsServerHint')}>
                    <FormField label={t('page.printers.cupsServerAddress')}>
                      {(control) => (
                        <Input {...control} value={serverValue} placeholder="cups:631"
                          disabled={saveCupsServer.pending || importCupsQueue.pending}
                          onChange={(event) => {
                            saveCupsServer.reset();
                            setServerDraft(event.target.value);
                          }} />
                      )}
                    </FormField>
                    <Inline gap="sm">
                      <Button variant="secondary"
                        disabled={!serverValue.trim() || serverValue.startsWith('/') || importCupsQueue.pending}
                        busy={saveCupsServer.pending} onClick={() => void saveCupsServer.run(serverValue)}>
                        {t('page.printers.cupsConnect')}
                      </Button>
                    </Inline>
                    {saveCupsServer.error != null && <ErrorState error={saveCupsServer.error} />}
                    {saveCupsServer.result && <Alert tone="success">{t('page.printers.cupsConnected')}</Alert>}
                    {cupsServer.error != null && <ErrorState error={cupsServer.error} onRetry={cupsServer.refresh} />}
                  </Fieldset>

                  <Fieldset legend={t('page.printers.cupsAdminTitle')} description={t('page.printers.cupsAdminHint')}>
                    {adminManaged ? (
                      <Alert tone="info" title={t('page.printers.cupsAdminManagedTitle')}>
                        {t('page.printers.cupsAdminManagedBody').replace('{user}', adminStatus?.user ?? '')}
                      </Alert>
                    ) : (
                      <>
                        <Text tone="muted" wrap>
                          {adminStatus?.configured
                            ? t('page.printers.cupsAdminActive').replace('{user}', adminStatus.user ?? '')
                            : t('page.printers.cupsAdminUnset')}
                        </Text>
                        <Inline gap="sm" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
                          <div style={{ flex: '1 1 10rem', minWidth: 0 }}>
                            <FormField label={t('page.printers.cupsAdminUser')}>
                              {(control) => (
                                <Input {...control} value={adminUser} autoComplete="username"
                                  onChange={(event) => {
                                    saveCupsAdmin.reset();
                                    setAdminUser(event.target.value);
                                  }} />
                              )}
                            </FormField>
                          </div>
                          <div style={{ flex: '1 1 10rem', minWidth: 0 }}>
                            <FormField label={t('page.printers.cupsAdminPassword')}>
                              {(control) => (
                                <Input {...control} type="password" value={adminPassword} autoComplete="current-password"
                                  onChange={(event) => {
                                    saveCupsAdmin.reset();
                                    setAdminPassword(event.target.value);
                                  }} />
                              )}
                            </FormField>
                          </div>
                        </Inline>
                        <Inline gap="sm">
                          <Button variant="secondary" busy={saveCupsAdmin.pending}
                            disabled={!adminUser.trim() || !adminPassword}
                            onClick={() => void saveCupsAdmin.run()}>
                            {t('page.printers.cupsAdminSave')}
                          </Button>
                        </Inline>
                        {saveCupsAdmin.error != null && (isCupsAdminRequired(saveCupsAdmin.error) ? (
                          <Alert tone="error" title={t('page.printers.cupsAdminRequiredTitle')}>
                            {t('page.printers.cupsAdminRequiredBody')}
                          </Alert>
                        ) : <ErrorState error={saveCupsAdmin.error} />)}
                        {saveCupsAdmin.result && <Alert tone="success">{t('page.printers.cupsAdminSaved')}</Alert>}
                      </>
                    )}
                    {/* One button for both account kinds: a managed account cannot
                        be re-saved, so this is the only in-app proof that CUPS
                        still accepts it for queue changes. */}
                    <Inline gap="sm">
                      <Button variant="secondary" busy={verifyCupsAdmin.pending}
                        disabled={!adminStatus?.configured}
                        onClick={() => void verifyCupsAdmin.run()}>
                        {t('page.printers.cupsAdminVerify')}
                      </Button>
                    </Inline>
                    {verifyCupsAdmin.error != null && <ErrorState error={verifyCupsAdmin.error} />}
                    {verifyCupsAdmin.result != null && (verifyCupsAdmin.result.ok ? (
                      <Alert tone="success">{t('page.printers.cupsAdminVerified')}</Alert>
                    ) : (
                      <Alert tone="error" title={t('page.printers.cupsAdminVerifyFailedTitle')}>
                        {verifyCupsAdmin.result.configured
                          ? t('page.printers.cupsAdminVerifyFailedBody')
                            .replace('{message}', verifyCupsAdmin.result.message ?? '')
                          : t('page.printers.cupsAdminVerifyMissing')}
                      </Alert>
                    ))}
                    {verifyCupsAdmin.result != null && !verifyCupsAdmin.result.ok && adminManaged && (
                      <Text tone="muted" wrap>{t('page.printers.cupsAdminVerifyManagedHint')}</Text>
                    )}
                  </Fieldset>
                </Stack>
              </TabPanel>
            )}
          </Stack>
        </Dialog>
      )}      {cupsDialog === 'help' && (
        <Dialog
          open
          title={t('page.printers.cupsHelp')}
          onClose={() => setCupsDialog('connect')}
          footer={<Button onClick={() => setCupsDialog('connect')}>{t('page.printers.cupsHelpBack')}</Button>}
        >
          <Stack as="ol" gap="md">
            <Text as="li" wrap>{t('page.printers.cupsHelpAdd')}</Text>
            <Text as="li" wrap>{t('page.printers.cupsHelpShare')}</Text>
            <Text as="li" wrap>{t('page.printers.cupsHelpAddress')}</Text>
            <Text as="li" wrap>{t('page.printers.cupsHelpRegister')}</Text>
          </Stack>
        </Dialog>
      )}

      {/* Direct printing needs no spooler, so this section stays available on a
          station without CUPS: it explains which device classes print natively
          and checks one address against the device itself.

          The device-class guide is reference material — a screenful of bullets
          nobody reads twice — so it lives behind the shared disclosure and is
          collapsed by default. The address check is what an operator came for,
          and it stays open in its own panel below. */}
      <CollapsibleSection
        title={t('page.printers.directTitle')}
        description={t('page.printers.directSubtitle')}
        defaultOpen={false}
      >
        <Stack gap="sm">
          <Text weight="semibold">{t('page.printers.directGuideDirectTitle')}</Text>
          <Stack as="ul" gap="xs">
            <Text as="li" wrap>{t('page.printers.directGuideZpl')}</Text>
            <Text as="li" wrap>{t('page.printers.directGuideTspl')}</Text>
            <Text as="li" wrap>{t('page.printers.directGuideEscpos')}</Text>
          </Stack>
          <Text weight="semibold">{t('page.printers.directGuideCupsTitle')}</Text>
          <Stack as="ul" gap="xs">
            <Text as="li" wrap>{t('page.printers.directGuideCupsPpd')}</Text>
            <Text as="li" wrap>{t('page.printers.directGuideCupsUsb')}</Text>
            <Text as="li" wrap>{t('page.printers.directGuideCupsIpp')}</Text>
            <Text as="li" wrap>{t('page.printers.directGuideCupsDocuments')}</Text>
          </Stack>
          <Text tone="muted" wrap>{t('page.printers.directGuideNote')}</Text>
        </Stack>
      </CollapsibleSection>

      <Panel
        title={t('page.printers.directCheckTitle')}
        tone="subtle"
        padding="lg"
      >
        <Stack gap="md">
          <Inline gap="sm" align="end" style={{ flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 14rem', minWidth: 0 }}>
              <FormField label={t('page.printers.directCheckLabel')} hint={t('page.printers.directCheckHint')}>
                {(control) => (
                  <Input {...control} value={directHost} placeholder="192.168.10.50"
                    disabled={checkDirectPrinter.pending}
                    onChange={(event) => {
                      checkDirectPrinter.reset();
                      setDirectHost(event.target.value);
                    }} />
                )}
              </FormField>
            </div>
            <Button busy={checkDirectPrinter.pending}
              disabled={!directHost.trim()}
              onClick={() => void checkDirectPrinter.run(directHost)}>
              {t('page.printers.directCheckAction')}
            </Button>
          </Inline>
          {checkDirectPrinter.error != null && <ErrorState error={checkDirectPrinter.error} />}
          {directVerdict && (
            <Stack gap="sm">
              <Inline gap="sm" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                <Mono weight="semibold">{`${directVerdict.host}:${directVerdict.port}`}</Mono>
                <Badge tone={directVerdict.recommendedPath === 'DIRECT'
                  ? 'success'
                  : directVerdict.recommendedPath === 'UNREACHABLE' ? 'warning' : 'info'}>
                  {directVerdict.recommendedPath}
                </Badge>
                <Text tone="muted">
                  {`${t('page.printers.directLanguage')}: ${directLanguageLabel(directVerdict.language)}`}
                </Text>
                {directVerdict.model && (
                  <Text tone="muted" wrap>{`${t('page.printers.directModel')}: ${directVerdict.model}`}</Text>
                )}
              </Inline>
              <Alert
                tone={directVerdict.recommendedPath === 'DIRECT'
                  ? 'success'
                  : directVerdict.recommendedPath === 'UNREACHABLE' ? 'warning' : 'info'}
                title={directVerdictTitle(directVerdict)}
                footer={directVerdict.recommendedPath === 'DIRECT' && runtime.data?.runtimeMode === 'linux-server'
                  ? (
                    <Inline gap="sm" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                      <Button variant="secondary" size="sm" onClick={() => useDirectAddress(directVerdict)}>
                        {t('page.printers.directUseAddress')}
                      </Button>
                      <Text size="label" tone="muted" wrap>{t('page.printers.directUseAddressHint')}</Text>
                    </Inline>
                  )
                  : undefined}
              />
              {directVerdict.verificationAdvice && (
                // What the check can prove: the answered status channel and
                // the exact step the operator needs when none answered.
                <Stack gap="xs">
                  <Text weight="semibold" wrap>{directStatusHeadline(directVerdict)}</Text>
                  <Text size="label" tone="muted" wrap>{directAdviceText(directVerdict)}</Text>
                </Stack>
              )}
              <Stack gap="xs">
                <Text size="label" tone="muted">{t('page.printers.directEvidence')}</Text>
                {directVerdict.evidence.map((line, index) => (
                  <Text key={`${index}-${line}`} size="label" tone="muted" wrap>{line}</Text>
                ))}
              </Stack>
            </Stack>
          )}
        </Stack>
      </Panel>

      {printersResource.loading && !printersResource.data ? (
        <LoadingState />
      ) : printersResource.error != null && !printersResource.data ? (
        <ErrorState
          error={printersResource.error}
          title={t('page.printers.failedToLoad')}
          onRetry={printersResource.refresh}
        />
      ) : (
        <>
          <PrinterVisualDeck printers={visiblePrinters} />
          <div className="ui-table-card">
          <ResourceToolbar ariaLabel={columns.health}>
            <SearchField
              label={t('page.printers.search')}
              placeholder={t('page.printers.searchPlaceholder')}
              value={search}
              onValueChange={setSearch}
            />
            <SelectFilter
              label={columns.health}
              value={healthFilter}
              onValueChange={(value) => setHealthFilter(value as 'ALL' | 'READY' | 'ATTENTION')}
            >
              <option value="ALL">{t('page.printers.filterAll')} ({printers.length})</option>
              <option value="READY">{t('page.printers.filterReady')} ({readyCount})</option>
              <option value="ATTENTION">{t('page.printers.filterAttention')} ({attentionCount})</option>
            </SelectFilter>
          </ResourceToolbar>
          <DataTable label={t('page.printers.title')} responsive>
          <thead>
            <tr>
              <DataHead>{columns.code}</DataHead>
              <DataHead>{columns.name}</DataHead>
              <DataHead>{columns.location}</DataHead>
              <DataHead>{columns.protocol}</DataHead>
              <DataHead>{columns.status}</DataHead>
              <DataHead>{columns.maxCopies}</DataHead>
              <DataHead>{columns.active}</DataHead>
            </tr>
          </thead>
          <tbody>
            {visiblePrinters.map((p) => (
              <tr key={p.id}>
                <DataCell label={columns.code}>
                  <Link className="ui-link" to={`/printers/${p.id}`}>
                    <Mono weight="semibold">{p.code}</Mono>
                  </Link>
                </DataCell>
                <DataCell label={columns.name}>
                  <Text weight="medium" tone="strong">{p.name}</Text>
                </DataCell>
                <DataCell label={columns.location}>
                  <Text tone="muted">{p.location ?? t('common.noData')}</Text>
                </DataCell>
                <DataCell label={columns.protocol}>
                  <Badge>{p.protocol}</Badge>
                </DataCell>
                {/* The dot colour came from a page-local hex map that
                    DiscoveredPrinters and LocalDiagnostics each duplicated with
                    different values. `StatusIndicator` owns the mapping and
                    always prints the condition as text next to the dot. */}
                <DataCell label={columns.status}>
                  {p.status ? <StatusIndicator condition={p.status.code} /> : <Text tone="muted">{t('common.noData')}</Text>}
                </DataCell>
                <DataCell label={columns.maxCopies}>
                  <Mono nowrap>{p.maxCopiesPerJob ?? t('common.noData')}</Mono>
                </DataCell>
                <DataCell label={columns.active}>
                  <StateBadge
                    value={p.isActive}
                    onLabel={t('status.active')}
                    offLabel={t('status.inactive')}
                  />
                </DataCell>
              </tr>
            ))}
            {visiblePrinters.length === 0 && (
              <TableEmpty columns={7}>
                <EmptyState
                  title={printers.length === 0 ? t('page.printers.noPrinters') : t('page.printers.noMatch')}
                />
              </TableEmpty>
            )}
          </tbody>
        </DataTable>
        </div>
        </>
      )}
      <GuidedPrinterWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCreated={() => printersResource.refresh()}
      />
    </PageLayout>
  );
}
