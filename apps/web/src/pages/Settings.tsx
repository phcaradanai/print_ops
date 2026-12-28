import { useCallback, useEffect, useState } from 'react';
import { useLocale, type Locale } from '../i18n/index.js';
import { localizeReadinessText } from '../i18n/readinessMessages.js';
import { errorMessage } from '../api/errors.js';
import {
  apiDownload,
  apiFetch,
  getReadiness,
  getNatsRuntimeStatus,
  getRuntimeArchitecture,
  testNatsConnection,
  type NatsRuntimeStatus,
  type ReadinessState,
} from '../api/client.js';
import { useApiAction } from '../hooks/useApiAction.js';
import { useApiResource } from '../hooks/useApiResource.js';
import { SpatialStatStrip } from '../components/spatial/index.js';
import {
  type NatsSettings,
  DEFAULT_NATS_SETTINGS,
  enrollControlDevice,
  disconnectControlDevice,
  type ControlEnrollmentResult,
  isTauriAvailable,
} from '../tauri.js';
import {
  loadNatsSettings,
  persistNatsSettings,
  resolveNatsSettingsBackend,
  type NatsSettingsBackend,
} from '../natsSettings.js';

import type { ClientControlStatus } from '../App.js';
import { ServiceAccountSettings } from '../components/ServiceAccountSettings.js';
import {
  Alert,
  Badge,
  Button,
  CollapsibleSection,
  Dialog,
  StateBadge,
  Switch,
  ErrorBanner,
  CardDetailItem,
  CardDetail,
  FormField,
  Freshness,
  Inline,
  Input,
  LoadingState,
  Mono,
  PageLayout,
  Panel,
  RecordCard,
  RecordHeader,
  RecordList,
  Select,
  Stack,
  StatusIndicator,
  Text,
  type BadgeTone,
  type StatusTone,
} from '../components/ui/index.js';

// ----- workspace profile persistence -----

const WS_PROJECT_KEY = 'printops-workspace-project';
const WS_PATH_KEY = 'printops-workspace-path';
const API_KEY_STORAGE_KEY = 'printops-api-key';

/**
 * Readiness maps onto the shared device tones so the dot beside a component
 * means the same thing it means on Printers and Diagnostics. `NOT_CONFIGURED`
 * is deliberately not `down`: nothing is broken, the site simply has not set it
 * up, and painting that red sends operators looking for a fault that isn't there.
 */
const READINESS_TONE: Record<ReadinessState, StatusTone> = {
  READY: 'ok',
  DEGRADED: 'busy',
  NOT_CONFIGURED: 'unknown',
  UNAVAILABLE: 'down',
};

// Attention first: broken, then degraded, then unconfigured, then healthy.
const READINESS_ORDER: Record<ReadinessState, number> = { UNAVAILABLE: 0, DEGRADED: 1, NOT_CONFIGURED: 2, READY: 3 };

const READINESS_BADGE: Record<ReadinessState, BadgeTone> = {
  READY: 'success',
  DEGRADED: 'warning',
  NOT_CONFIGURED: 'neutral',
  UNAVAILABLE: 'danger',
};

function loadWorkspace(): { projectName: string; workspacePath: string; apiKey: string } {
  try {
    return {
      projectName: localStorage.getItem(WS_PROJECT_KEY) ?? '',
      workspacePath: localStorage.getItem(WS_PATH_KEY) ?? '',
      apiKey: localStorage.getItem(API_KEY_STORAGE_KEY) ?? '',
    };
  } catch {
    return { projectName: '', workspacePath: '', apiKey: '' };
  }
}

/**
 * Returns false when the browser refused to persist (private/partitioned mode).
 *
 * The guard itself is deliberate and stays — `localStorage` genuinely can throw
 * here. What changed is that it no longer lies: it used to swallow the failure
 * and return void, so the caller's own catch could never fire and the page
 * reported "Saved" over a write that never happened.
 */
function saveWorkspace(projectName: string, workspacePath: string, apiKey: string): boolean {
  try {
    localStorage.setItem(WS_PROJECT_KEY, projectName);
    localStorage.setItem(WS_PATH_KEY, workspacePath);
    if (apiKey.trim()) {
      localStorage.setItem(API_KEY_STORAGE_KEY, apiKey.trim());
    } else {
      localStorage.removeItem(API_KEY_STORAGE_KEY);
    }
    return true;
  } catch {
    return false;
  }
}

export default function Settings() {
  const { t, locale, setLocale } = useLocale();
  const fetchRuntimeArchitecture = useCallback(() => getRuntimeArchitecture(), []);
  const runtimeResource = useApiResource(fetchRuntimeArchitecture);
  const fetchReadiness = useCallback(() => getReadiness(), []);
  const readinessResource = useApiResource(fetchReadiness);

  // Language
  const [lang, setLang] = useState<Locale>(locale);

  // Workspace
  const [ws, setWs] = useState(loadWorkspace);
  const [wsDraft, setWsDraft] = useState(ws);
  const [wsDirty, setWsDirty] = useState(false);

  // Shared state
  const [message, setMessage] = useState<{
    text: string;
    kind: 'success' | 'error';
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  // Reset clears the stored X-Api-Key, so it restates the consequence first.
  const [confirmReset, setConfirmReset] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [downloadingSupport, setDownloadingSupport] = useState(false);

  // NATS client configuration. The API owns it in both builds; the desktop bridge
  // is only the fallback when the local API cannot answer (see src/natsSettings.ts).
  const [nats, setNats] = useState<NatsSettings>(DEFAULT_NATS_SETTINGS);
  const [natsDraft, setNatsDraft] = useState<NatsSettings>(DEFAULT_NATS_SETTINGS);
  const [natsDirty, setNatsDirty] = useState(false);
  const [natsLoading, setNatsLoading] = useState(true);
  const [natsBackend, setNatsBackend] = useState<NatsSettingsBackend | null>(null);
  const [natsSource, setNatsSource] = useState<'file' | 'env' | 'default' | null>(null);
  const [natsStatus, setNatsStatus] = useState<NatsRuntimeStatus | null>(null);
  const [natsTesting, setNatsTesting] = useState(false);
  const natsSupported = natsBackend === 'api' || natsBackend === 'desktop';
  // Web Control keeps its current (desktop) gating; NATS no longer uses it.
  const [desktopShell, setDesktopShell] = useState(false);

  // Web Control enrollment (desktop only)
  const [controlStatus, setControlStatus] = useState<ClientControlStatus | null>(null);
  const [controlPlaneUrl, setControlPlaneUrl] = useState('');
  const [enrollmentToken, setEnrollmentToken] = useState('');
  const [enrollmentResult, setEnrollmentResult] = useState<ControlEnrollmentResult | null>(null);
  const [switchControlOpen, setSwitchControlOpen] = useState(false);

  // The readiness disclosure opens itself while the check is failing; this
  // remembers that the operator closed it again, so the toggle stays usable.
  // The failure banner lives outside the disclosure, so closing it never hides
  // the reason the check failed.
  const [readinessFailureAcknowledged, setReadinessFailureAcknowledged] = useState(false);

  const readinessLabels: Record<string, string> = {
    desktopShell: t('settings.readiness.desktopShell'),
    localApi: t('settings.readiness.localApi'),
    database: t('settings.readiness.database'),
    localPrintWorker: t('settings.readiness.localPrintWorker'),
    discoveryRunner: t('settings.readiness.discoveryRunner'),
    selectedPrinter: t('settings.readiness.selectedPrinter'),
    natsCore: t('settings.readiness.natsCore'),
    jetStream: t('settings.readiness.jetStream'),
    stream: t('settings.readiness.stream'),
    durableConsumer: t('settings.readiness.durableConsumer'),
    httpCallback: t('settings.readiness.httpCallback'),
    natsCallback: t('settings.readiness.natsCallback'),
    callbackRetryQueue: t('settings.readiness.callbackRetryQueue'),
  };
  const readinessStateLabel = (state: ReadinessState) => t(`settings.readiness.state.${state}`);

  // Clear message after delay
  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(id);
  }, [message]);

  // Load NATS settings wherever they can be managed: the API in every build, with
  // the desktop bridge as the fallback when the local API does not answer.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const backend = await resolveNatsSettingsBackend();
      if (cancelled) return;
      setNatsBackend(backend);
      setDesktopShell(await isTauriAvailable());
      if (backend === 'unavailable') {
        setNatsLoading(false);
        return;
      }
      const loaded = await loadNatsSettings(backend).catch(() => null);
      if (cancelled) return;
      const value = loaded?.settings ?? DEFAULT_NATS_SETTINGS;
      setNatsSource(loaded?.source ?? null);
      setNats(value);
      setNatsDraft(value);
      setNatsLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!natsSupported) return;
    let cancelled = false;
    // Only a real status object is displayed: a proxy or an older API answering
    // with something else must not paint a fake "UNAVAILABLE" diagnostics card.
    const refresh = () => {
      void getNatsRuntimeStatus()
        .then((value) => {
          if (!cancelled && value && typeof value === 'object' && !Array.isArray(value)) setNatsStatus(value);
        })
        .catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 3000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [natsSupported]);

  // The local server restarts while an enrollment is applied, so the panel
  // re-reads the identity it actually holds rather than trusting the call
  // result alone.
  const refreshControlStatus = useCallback(async () => {
    try {
      const value = await apiFetch<ClientControlStatus>('/v1/control/client-status');
      if (value) setControlStatus(value);
    } catch {
      // The local server is unreachable while it restarts.
    }
  }, []);

  useEffect(() => {
    if (!desktopShell) return;
    void refreshControlStatus();
    const timer = window.setInterval(() => { void refreshControlStatus(); }, 5000);
    return () => window.clearInterval(timer);
  }, [desktopShell, refreshControlStatus]);

  // A cleared failure re-arms the next one: the following failure opens the
  // disclosure again instead of inheriting the operator's earlier dismissal.
  useEffect(() => {
    if (readinessResource.error == null) setReadinessFailureAcknowledged(false);
  }, [readinessResource.error]);

  const handleNatsTest = useCallback(async () => {
    setNatsTesting(true);
    try {
      const result = await testNatsConnection();
      setMessage({ text: result.ok ? t('settings.nats.testReady').replace('{ms}', String(result.durationMs)) : t('settings.nats.testFailed').replace('{stage}', result.stage).replace('{message}', result.message), kind: result.ok ? 'success' : 'error' });
    } catch (error) { setMessage({ text: errorMessage(error), kind: 'error' }); }
    finally { setNatsTesting(false); }
  }, []);

  // ---- handlers ----

  const handleLangChange = useCallback(
    (next: Locale) => {
      setLang(next);
      setLocale(next);
      setMessage({ text: t('settings.saved'), kind: 'success' });
    },
    [setLocale, t],
  );

  const handleWsChange = useCallback(
    (field: 'projectName' | 'workspacePath' | 'apiKey', value: string) => {
      const next = { ...wsDraft, [field]: value };
      setWsDraft(next);
      setWsDirty(
        next.projectName !== ws.projectName ||
          next.workspacePath !== ws.workspacePath ||
          next.apiKey !== ws.apiKey,
      );
    },
    [ws, wsDraft],
  );

  const handleWsSave = useCallback(() => {
    setSaving(true);
    const persisted = saveWorkspace(wsDraft.projectName, wsDraft.workspacePath, wsDraft.apiKey);
    if (persisted) {
      setWs(wsDraft);
      setWsDirty(false);
      setMessage({ text: t('settings.saved'), kind: 'success' });
    } else {
      setMessage({ text: t('settings.storageUnavailable'), kind: 'error' });
    }
    setSaving(false);
  }, [wsDraft, t]);

  const handleWsCancel = useCallback(() => {
    setWsDraft(ws);
    setWsDirty(false);
  }, [ws]);

  const handleReset = useCallback(() => {
    setResetting(true);
    setLocale('th');
    setLang('th');
    const defaults = { projectName: '', workspacePath: '', apiKey: '' };
    const persisted = saveWorkspace('', '', '');
    setWs(defaults);
    setWsDraft(defaults);
    setWsDirty(false);
    setMessage(
      persisted
        ? { text: t('settings.resetDone'), kind: 'success' }
        : { text: t('settings.storageUnavailable'), kind: 'error' },
    );
    setResetting(false);
  }, [setLocale, t]);

  // ---- NATS handlers ----

  const handleNatsChange = useCallback(
    (field: keyof NatsSettings, value: string | boolean) => {
      const next = { ...natsDraft, [field]: value };
      setNatsDraft(next);
      setNatsDirty(
        next.enabled !== nats.enabled ||
          next.url !== nats.url ||
          next.clientId !== nats.clientId ||
          next.subjectPrefix !== nats.subjectPrefix,
      );
    },
    [nats, natsDraft],
  );

  // Saving applies the new configuration to the running API: the server build
  // restarts its NATS intake in place, the desktop bridge restarts only the
  // backend process. Either way a successful resolve means the settings are
  // genuinely active, not just written to disk — which is why the button must
  // stay busy for the whole round trip. An API refusal is shown with the
  // server's own validation/authorisation message.
  const saveNats = useApiAction(async (settings: NatsSettings) => {
    const backend = natsBackend;
    if (!backend || backend === 'unavailable') {
      throw new Error(t('settings.nats.unavailable'));
    }
    const applied = await persistNatsSettings(backend, settings);
    // The API returns the status it applied; the desktop bridge restarts its
    // server instead, so re-read the status endpoint it just came back on.
    const live = applied ?? (await getNatsRuntimeStatus().catch(() => null));
    if (live) setNatsStatus(live);
    setNatsSource('file');
    return { settings, status: live };
  });
  const natsSaving = saveNats.pending;

  const handleNatsSave = useCallback(async () => {
    const applied = await saveNats.run(natsDraft);
    if (applied) {
      setNats(applied.settings);
      setNatsDirty(false);
      const notConnected = Boolean(applied.status?.enabled && !applied.status.connected);
      setMessage({
        text: notConnected ? t('settings.nats.notConnectedAfterSave') : t('settings.saved'),
        kind: notConnected ? 'error' : 'success',
      });
    } else {
      setMessage({
        text: `${t('settings.savedError')} ${errorMessage(saveNats.getError())}`,
        kind: 'error',
      });
    }
  }, [natsDraft, saveNats, t]);

  const handleNatsCancel = useCallback(() => {
    setNatsDraft(nats);
    setNatsDirty(false);
  }, [nats]);

  // ---- Web Control enrollment handlers ----

  const enroll = useApiAction(async (input: { controlPlaneUrl: string; enrollmentToken: string }) =>
    enrollControlDevice(input.controlPlaneUrl, input.enrollmentToken),
  );

  const disconnect = useApiAction(async () => {
    await disconnectControlDevice();
    return true;
  });

  const handleControlEnroll = useCallback(async () => {
    const result = await enroll.run({ controlPlaneUrl, enrollmentToken });
    if (result) {
      setEnrollmentResult(result);
      setEnrollmentToken('');
      setSwitchControlOpen(false);
      setMessage({ text: t('settings.control.enrolled'), kind: 'success' });
    } else {
      setMessage({
        text: `${t('settings.control.failed')} ${errorMessage(enroll.getError())}`,
        kind: 'error',
      });
    }
    await refreshControlStatus();
  }, [controlPlaneUrl, enrollmentToken, enroll, refreshControlStatus, t]);

  const handleControlDisconnect = useCallback(async () => {
    const ok = await disconnect.run();
    if (ok) {
      setEnrollmentResult(null);
      setEnrollmentToken('');
      setSwitchControlOpen(false);
      setMessage({ text: t('settings.control.disconnected'), kind: 'success' });
    } else {
      setMessage({
        text: `${t('settings.control.disconnectFailed')} ${errorMessage(disconnect.getError())}`,
        kind: 'error',
      });
    }
    await refreshControlStatus();
  }, [disconnect, refreshControlStatus, t]);

  const controlStateLabel = !controlStatus?.isEnrolled
    ? t('settings.control.state.notEnrolled')
    : controlStatus.visibleToControlPlane
      ? t('settings.control.state.online')
      : t('settings.control.state.registered');

  const localhostNats = /^(nats:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|$)/i.test(natsDraft.url.trim());

  // Aggregate readiness for the collapsed header. Each component carries a
  // sentence of explanation, and thirteen of them push the page's real controls
  // off the first screen — but whether anything is wrong is one fact, and it
  // must stay visible while the detail is folded away. Attention-first, same
  // order the expanded list uses.
  const readinessComponents = readinessResource.data
    ? Object.values(readinessResource.data.components)
    : [];
  const worstReadinessState = readinessComponents.reduce<ReadinessState | null>(
    (worst, component) => (
      worst === null || (READINESS_ORDER[component.state] ?? 9) < (READINESS_ORDER[worst] ?? 9)
        ? component.state
        : worst
    ),
    null,
  );
  const readinessFailed = readinessResource.error != null;
  const readinessLoading = readinessResource.data === undefined && !readinessFailed;
  // Forced open while failing, but the operator can still close it: the toggle
  // drives the same local flag, and the failure banner sits outside the
  // disclosure so the reason never leaves the screen.
  const readinessOpen = readinessFailed ? !readinessFailureAcknowledged : undefined;

  return (
    <PageLayout width="full" title={t('settings.title')} description={t('settings.subtitle')}>

      {message && (
        <Alert
          tone={message.kind === 'success' ? 'success' : 'error'}
          onDismiss={() => setMessage(null)}
          dismissLabel={t('error.dismiss')}
        >
          {message.text}
        </Alert>
      )}

      <Stack gap="xl">
        <SpatialStatStrip
          label={t('settings.spatial.title')}
          items={[
            {
              label: t('settings.spatial.overallState'),
              value: readinessComponents.length > 0
                ? `${readinessComponents.filter((c) => c.state === 'READY').length}/${readinessComponents.length}`
                : '—',
              tone: 'obsidian',
            },
            {
              label: t('settings.spatial.readyCount'),
              value: readinessComponents.filter((c) => c.state === 'READY').length,
              tone: 'ok',
            },
            {
              label: t('settings.spatial.attentionCount'),
              value: readinessComponents.filter((c) => c.state === 'UNAVAILABLE' || c.state === 'DEGRADED').length,
              tone: readinessComponents.some((c) => c.state === 'UNAVAILABLE' || c.state === 'DEGRADED') ? 'warn' : 'neutral',
            },
            {
              label: t('settings.spatial.activeLocale'),
              value: lang.toUpperCase(),
              tone: 'info',
            },
          ]}
        />

        <Panel title={t('settings.language')}>
          <FormField label={t('settings.language')}>
            {(control) => (
              <Select
                {...control}
                value={lang}
                onChange={(e) => handleLangChange(e.target.value as Locale)}
              >
                <option value="en">{t('settings.language.en')}</option>
                <option value="th">{t('settings.language.th')}</option>
              </Select>
            )}
          </FormField>
        </Panel>

        <Panel
          title={t('settings.system.title')}
          description={t('settings.system.description')}
          actions={
            <Freshness
              lastSuccessAt={runtimeResource.lastSuccessAt}
              stale={runtimeResource.stale}
              refreshing={runtimeResource.refreshing}
              paused={runtimeResource.paused}
              onRefresh={runtimeResource.refresh}
            />
          }
        >
          <Stack gap="lg">
            {runtimeResource.data === undefined && runtimeResource.error == null && <LoadingState />}
            {runtimeResource.error != null && (
              <ErrorBanner error={runtimeResource.error} onRetry={runtimeResource.refresh} />
            )}
            {runtimeResource.data && (
              <>
                {/* Was a bare '✓' glyph with no accessible name. The shared
                    indicator states the condition in words next to the dot. */}
                <Alert tone="success" title={t('settings.system.singleExecutor')}>
                  {t('settings.system.singleExecutorDetail')}
                </Alert>

                <CardDetail>
                  <CardDetailItem label={t('settings.system.runtime')}>
                    {runtimeResource.data.runtimeMode === 'packaged-windows-desktop'
                      ? t('settings.system.runtime.packaged')
                      : t('settings.system.runtime.server')}
                  </CardDetailItem>
                  <CardDetailItem label={t('settings.system.executorOwner')}>
                    {runtimeResource.data.executor.owner === 'api-local-worker'
                      ? t('settings.system.executor.api')
                      : t('settings.system.executor.external')}
                  </CardDetailItem>
                  <CardDetailItem label={t('settings.system.executorMode')}>
                    {runtimeResource.data.executor.mode === 'typescript-windows-spooler'
                      ? t('settings.system.executor.windowsSpooler')
                      : runtimeResource.data.executor.mode === 'typescript-cups'
                        ? t('settings.system.executor.cups')
                        : t('settings.system.executor.external')}
                  </CardDetailItem>
                  <CardDetailItem label={t('settings.system.discoveryOwner')}>
                    {t('settings.system.discovery.goRunner')}
                  </CardDetailItem>
                  <CardDetailItem label={t('settings.system.runnerClaims')}>
                    <StateBadge
                      value={runtimeResource.data.discovery.jobsEnabled}
                      onLabel={t('settings.system.runnerClaims.enabled')}
                      offLabel={t('settings.system.runnerClaims.disabled')}
                    />
                  </CardDetailItem>
                  <CardDetailItem label={t('settings.system.protocolScope')}>
                    {runtimeResource.data.supportedProductionProtocols.length
                      ? runtimeResource.data.supportedProductionProtocols.join(', ')
                      : t('common.noData')}
                  </CardDetailItem>
                </CardDetail>

                <Text as="p" tone="muted">
                  {t('settings.system.deferred')}{' '}
                  <Mono tone="muted">{runtimeResource.data.deferredProtocols.join(', ')}</Mono>
                </Text>

                {/* Readiness is thirteen components, each with a sentence of
                    explanation and often an operator instruction — the longest
                    block on the page and the one nobody re-reads once a station
                    is healthy. Summary first, evidence collapsed: the aggregate
                    state, the freshness line and a loading marker stay in the
                    header, the records fold away.

                    The failure banner sits above the disclosure, outside it, so
                    the reason for a failed check can never be folded out of
                    sight. The section still opens itself while failing, but the
                    toggle closes it — a disclosure that refuses to close is the
                    same noise problem in a different shape. */}
                {readinessFailed && (
                  <ErrorBanner error={readinessResource.error} onRetry={readinessResource.refresh} />
                )}

                <CollapsibleSection
                  title={t('settings.readiness.title')}
                  description={t('settings.readiness.description')}
                  actions={
                    <>
                      {readinessLoading && (
                        <Text as="span" size="label" tone="muted" role="status" aria-live="polite">
                          {t('common.loading')}
                        </Text>
                      )}
                      {worstReadinessState && (
                        <Badge tone={READINESS_BADGE[worstReadinessState]}>
                          {readinessStateLabel(worstReadinessState)}
                        </Badge>
                      )}
                      <Freshness
                        lastSuccessAt={readinessResource.lastSuccessAt}
                        stale={readinessResource.stale}
                        refreshing={readinessResource.refreshing}
                        paused={readinessResource.paused}
                        onRefresh={readinessResource.refresh}
                      />
                    </>
                  }
                  defaultOpen={false}
                  open={readinessOpen}
                  onToggle={readinessFailed
                    ? () => setReadinessFailureAcknowledged((acknowledged) => !acknowledged)
                    : undefined}
                >
                  {readinessLoading && <LoadingState />}
                  {readinessResource.data && (
                    <RecordList className="settings-readiness" aria-label={t('settings.readiness.title')}>
                      {Object.entries(readinessResource.data.components)
                        .sort(([, a], [, b]) => (READINESS_ORDER[a.state] ?? 9) - (READINESS_ORDER[b.state] ?? 9))
                        .map(([key, item]) => (
                        <RecordCard key={key}>
                          <Stack gap="xs">
                            <RecordHeader>
                              <StatusIndicator condition={item.state} tone={READINESS_TONE[item.state]}>
                                {readinessLabels[key] ?? key}
                              </StatusIndicator>
                              <Badge tone={READINESS_BADGE[item.state]}>{readinessStateLabel(item.state)}</Badge>
                            </RecordHeader>
                            <Text tone="muted">{localizeReadinessText(item.message, locale)}</Text>
                            {item.action && (
                              <Text size="label" tone="info">
                                {t('settings.readiness.action')} {localizeReadinessText(item.action, locale)}
                              </Text>
                            )}
                          </Stack>
                        </RecordCard>
                      ))}
                    </RecordList>
                  )}
                </CollapsibleSection>

                <Stack gap="sm">
                  <Inline gap="sm">
                    <Button
                      variant="secondary"
                      busy={backingUp}
                      busyLabel={t('common.loading')}
                      onClick={() => {
                        setBackingUp(true);
                        void apiDownload('/v1/system/database-backup', `printops-backup-${new Date().toISOString().slice(0, 10)}.db`)
                          .catch((cause) => setMessage({ text: errorMessage(cause), kind: 'error' }))
                          .finally(() => setBackingUp(false));
                      }}
                    >
                      {t('settings.database.backup')}
                    </Button>
                    <Button
                      variant="secondary"
                      busy={downloadingSupport}
                      busyLabel={t('common.loading')}
                      onClick={() => {
                        setDownloadingSupport(true);
                        void apiDownload('/v1/system/support-bundle', `printops-support-${new Date().toISOString().slice(0, 10)}.json`)
                          .catch((cause) => setMessage({ text: errorMessage(cause), kind: 'error' }))
                          .finally(() => setDownloadingSupport(false));
                      }}
                    >
                      {t('settings.support.download')}
                    </Button>
                  </Inline>
                  <Text as="p" size="label" tone="muted">{t('settings.database.backupHint')}</Text>
                  <Text as="p" size="label" tone="muted">{t('settings.support.hint')}</Text>
                </Stack>
              </>
            )}
          </Stack>
        </Panel>

        <Panel
          title={t('settings.workspace')}
          footer={
            <>
              {/* Reset clears the stored profile; it sits apart from the
                  Cancel/Save pair so it is never the button the eye lands on. */}
              <Button
                variant="secondary"
                className="settings-reset-action"
                disabled={saving}
                busy={resetting}
                busyLabel={t('common.loading')}
                onClick={() => setConfirmReset(true)}
              >
                {t('common.reset')}
              </Button>
              <Button
                variant="secondary"
                disabled={!wsDirty || saving || resetting}
                onClick={handleWsCancel}
              >
                {t('common.cancel')}
              </Button>
              <Button
                disabled={!wsDirty || resetting}
                busy={saving}
                busyLabel={t('common.loading')}
                onClick={handleWsSave}
              >
                {t('common.save')}
              </Button>
            </>
          }
        >
          <Stack gap="lg">
            <FormField label={t('settings.workspace.projectName')}>
              {(control) => (
                <Input
                  {...control}
                  type="text"
                  value={wsDraft.projectName}
                  placeholder={t('settings.workspace.projectNamePlaceholder')}
                  onChange={(e) => handleWsChange('projectName', e.target.value)}
                  disabled={saving || resetting}
                />
              )}
            </FormField>
            <FormField label={t('settings.workspace.workspacePath')}>
              {(control) => (
                <Input
                  {...control}
                  type="text"
                  value={wsDraft.workspacePath}
                  placeholder={t('settings.workspace.workspacePathPlaceholder')}
                  onChange={(e) => handleWsChange('workspacePath', e.target.value)}
                  disabled={saving || resetting}
                />
              )}
            </FormField>
            <FormField label={t('settings.workspace.apiKey')} hint={t('settings.workspace.apiKeyHint')}>
              {(control) => (
                <Input
                  {...control}
                  type="password"
                  autoComplete="off"
                  value={wsDraft.apiKey}
                  placeholder={t('settings.workspace.apiKeyPlaceholder')}
                  onChange={(e) => handleWsChange('apiKey', e.target.value)}
                  disabled={saving || resetting}
                />
              )}
            </FormField>
          </Stack>
        </Panel>

        {/* NATS print-intake configuration — available in every build */}
        <Panel title={t('settings.nats.title')}>
          {natsLoading && <LoadingState />}

          {!natsLoading && !natsSupported && (
            <Text as="p" tone="muted">{t('settings.nats.unavailable')}</Text>
          )}

          {!natsLoading && natsSupported && (
            <Stack gap="lg">
              <Text as="p" tone="muted">{t('settings.nats.description')}</Text>

              {natsSource && (
                <Text as="p" tone="muted">{t(`settings.nats.source.${natsSource}`)}</Text>
              )}

              {natsStatus && (
                <CardDetail aria-label={t('settings.nats.diagnostics')}>
                  <CardDetailItem label={t('settings.nats.state')}>{natsStatus.state}</CardDetailItem>
                  <CardDetailItem label={t('settings.nats.server')}>{natsStatus.server ?? t('common.noData')}</CardDetailItem>
                  <CardDetailItem label={t('settings.nats.intake')}>
                    {natsStatus.intakeReady ? t('settings.readiness.state.READY') : t('settings.readiness.state.UNAVAILABLE')}
                  </CardDetailItem>
                  <CardDetailItem label={t('settings.nats.callback')}>
                    {natsStatus.callbackPublishReady ? t('settings.readiness.state.READY') : t('settings.readiness.state.UNAVAILABLE')}
                  </CardDetailItem>
                  <CardDetailItem label={t('settings.nats.lastConnected')}>{natsStatus.lastConnectedAt ?? t('common.noData')}</CardDetailItem>
                  <CardDetailItem label={t('settings.nats.lastAttempt')}>{natsStatus.lastAttemptAt ?? t('common.noData')}</CardDetailItem>
                  <CardDetailItem label={t('settings.nats.nextRetry')}>{natsStatus.nextRetryAt ?? t('common.noData')}</CardDetailItem>
                  {natsStatus.lastErrorCode && (
                    <CardDetailItem label={t('settings.nats.lastError')}>
                      <Stack gap="xs">
                        <Text>{natsStatus.lastErrorStage}: {natsStatus.lastErrorCode}</Text>
                        <Text tone="muted">{natsStatus.lastErrorMessage}</Text>
                      </Stack>
                    </CardDetailItem>
                  )}
                </CardDetail>
              )}

              <Inline gap="sm">
                <Button variant="secondary" busy={natsTesting} busyLabel={t('settings.nats.testing')} onClick={() => handleNatsTest()}>
                  {t('settings.nats.testConnection')}
                </Button>
              </Inline>

              <Switch
                label={t('settings.nats.enabled')}
                onLabel={t('status.enabled')}
                offLabel={t('status.disabled')}
                checked={natsDraft.enabled}
                onChange={(e) => handleNatsChange('enabled', e.target.checked)}
                busy={natsSaving}
              />

              <FormField label={t('settings.nats.url')}>
                {(control) => (
                  <Input
                    {...control}
                    type="text"
                    value={natsDraft.url}
                    placeholder="nats://nats.example:4222"
                    onChange={(e) => handleNatsChange('url', e.target.value)}
                    disabled={natsSaving || !natsDraft.enabled}
                  />
                )}
              </FormField>

              {localhostNats && (
                <Alert tone="warning">
                  {t('settings.nats.localhostWarning')}
                </Alert>
              )}

              <FormField label={t('settings.nats.clientId')}>
                {(control) => (
                  <Input
                    {...control}
                    type="text"
                    value={natsDraft.clientId}
                    placeholder="pharmacy-counter-01"
                    onChange={(e) => handleNatsChange('clientId', e.target.value)}
                    disabled={natsSaving || !natsDraft.enabled}
                  />
                )}
              </FormField>

              <FormField label={t('settings.nats.subjectPrefix')}>
                {(control) => (
                  <Input
                    {...control}
                    type="text"
                    value={natsDraft.subjectPrefix}
                    placeholder="medisync.print.intake"
                    onChange={(e) => handleNatsChange('subjectPrefix', e.target.value)}
                    disabled={natsSaving || !natsDraft.enabled}
                  />
                )}
              </FormField>

              <Mono tone="muted">
                {natsDraft.enabled && natsDraft.clientId
                  ? `${natsDraft.subjectPrefix || 'medisync.print.intake'}.${natsDraft.clientId}`
                  : t('settings.nats.subjectPreviewDisabled')}
              </Mono>

              <Inline gap="sm">
                <Button
                  disabled={!natsDirty}
                  busy={natsSaving}
                  busyLabel={t('common.loading')}
                  onClick={() => handleNatsSave()}
                >
                  {t('settings.nats.apply')}
                </Button>
                <Button variant="secondary" disabled={!natsDirty || natsSaving} onClick={handleNatsCancel}>
                  {t('common.cancel')}
                </Button>
              </Inline>
            </Stack>
          )}
        </Panel>

        {/* Web Control enrollment / re-enrollment */}
        <Panel title={t('settings.control.title')}>
          <Stack gap="lg">
            <Text as="p" tone="muted">{t('settings.control.description')}</Text>

            {controlStatus && (
              <CardDetail aria-label={t('settings.control.status')}>
                <CardDetailItem label={t('settings.control.state')}>{controlStateLabel}</CardDetailItem>
                <CardDetailItem label={t('settings.control.deviceId')}>
                  {controlStatus.deviceId ?? enrollmentResult?.deviceId ?? t('common.noData')}
                </CardDetailItem>
                <CardDetailItem label={t('settings.control.broker')}>
                  {enrollmentResult?.natsUrl ?? controlStatus.controlPlane?.natsUrl ?? t('common.noData')}
                </CardDetailItem>
                <CardDetailItem label={t('settings.control.stream')}>
                  {enrollmentResult?.stream ?? controlStatus.controlPlane?.stream ?? t('common.noData')}
                </CardDetailItem>
              </CardDetail>
            )}

            {controlStatus?.isEnrolled && (
              <Inline gap="sm">
                <Button
                  variant="secondary"
                  disabled={enroll.pending || disconnect.pending}
                  onClick={() => setSwitchControlOpen((prev) => !prev)}
                >
                  {t('settings.control.switchButton')}
                </Button>
                <Button
                  variant="danger"
                  disabled={enroll.pending || disconnect.pending}
                  busy={disconnect.pending}
                  busyLabel={t('settings.control.disconnecting')}
                  onClick={() => void handleControlDisconnect()}
                >
                  {t('settings.control.disconnect')}
                </Button>
              </Inline>
            )}

            {(!controlStatus?.isEnrolled || switchControlOpen) && (
              <Stack gap="lg">
                {controlStatus?.isEnrolled && (
                  <Alert tone="info">{t('settings.control.switchHint')}</Alert>
                )}

                <FormField label={t('settings.control.address')} hint={t('settings.control.addressHint')}>
                  {(control) => (
                    <Input
                      {...control}
                      type="text"
                      value={controlPlaneUrl}
                      placeholder="https://control.example.com"
                      onChange={(e) => setControlPlaneUrl(e.target.value)}
                      disabled={enroll.pending || disconnect.pending}
                    />
                  )}
                </FormField>

                <FormField label={t('settings.control.token')} hint={t('settings.control.tokenHint')}>
                  {(control) => (
                    <Input
                      {...control}
                      type="password"
                      autoComplete="off"
                      value={enrollmentToken}
                      onChange={(e) => setEnrollmentToken(e.target.value)}
                      disabled={enroll.pending || disconnect.pending}
                    />
                  )}
                </FormField>

                <Inline gap="sm">
                  <Button
                    disabled={!controlPlaneUrl.trim() || !enrollmentToken.trim() || disconnect.pending}
                    busy={enroll.pending}
                    busyLabel={t('settings.control.connecting')}
                    onClick={() => void handleControlEnroll()}
                  >
                    {controlStatus?.isEnrolled
                      ? t('settings.control.switchConnect')
                      : t('settings.control.connect')}
                  </Button>
                  {switchControlOpen && (
                    <Button
                      variant="ghost"
                      disabled={enroll.pending}
                      onClick={() => {
                        setSwitchControlOpen(false);
                        setEnrollmentToken('');
                      }}
                    >
                      {t('common.cancel')}
                    </Button>
                  )}
                </Inline>
              </Stack>
            )}

            <Text as="p" tone="muted">{t('settings.control.restartNotice')}</Text>
          </Stack>
        </Panel>

        <ServiceAccountSettings />
      </Stack>
      <Dialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title={t('settings.resetConfirm')}
        footer={<>
          <Button variant="secondary" onClick={() => setConfirmReset(false)}>{t('common.cancel')}</Button>
          <Button variant="danger" onClick={() => { setConfirmReset(false); handleReset(); }}>{t('common.reset')}</Button>
        </>}
      >
        <Text>{t('settings.resetConfirmBody')}</Text>
      </Dialog>
    </PageLayout>
  );
}
